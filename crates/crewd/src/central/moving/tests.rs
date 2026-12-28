//! A vault moving between two daemons, with a service that rotates its refresh
//! tokens and signs an account out when it sees an old one: two machines using
//! the same account can't go unnoticed.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::time::Duration;

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::connectors::fake_server::{self, FakeServer};
use crew_core::connectors::net;
use crew_core::connectors::vault::{FileVault, VaultAt, VaultStore};
use crew_core::process::ProcessHost;
use crew_core::pty::PtyHost;
use crew_core::store::Store;
use crew_protocol::{
    AccountState, Connector, ConnectorAccount, Session, SignIn, VaultMoveOpened, VaultMoveSettled, VaultStatus, Workspace,
};
use futures_util::SinkExt;
use serde_json::{json, Value};

use crate::tests::{connect_authed, rpc, test_dir, Ws};
use crate::{serve, Config, Handle};

/// A machine that can be turned off and on.
struct Machine {
    name: &'static str,
    dir: PathBuf,
    /// The bot whose calls the tests make.
    bot: String,
    on: Option<(Handle, Bridge, Ws)>,
}

impl Machine {
    async fn new(name: &'static str) -> Self {
        let dir = test_dir(&format!("mv{:x}", rand::random::<u32>()));
        std::fs::create_dir_all(dir.join("vault")).unwrap();
        let mut machine = Machine { name, dir, bot: String::new(), on: None };
        machine.turn_on().await;
        let path = machine.dir.to_string_lossy().into_owned();
        let workspace: Workspace = machine.get("workspace_create", json!({ "name": "w", "path": path })).await;
        let bot = json!({ "workspaceId": workspace.id, "kind": "bot", "name": "A", "provider": "claude", "model": "m",
            "description": "", "autonomy": "ask" });
        machine.bot = machine.get::<Session>("session_create", bot).await.id;
        machine
    }

    fn vault_file(&self) -> PathBuf {
        self.dir.join("vault/vault.json")
    }

    async fn turn_on(&mut self) {
        let pty = PtyHost::new();
        let store = Store::open(self.dir.join("crew.sqlite3")).expect("store");
        // Its own each time: a daemon stopped in a test may still hold the last one's socket.
        let bridge = Bridge::start(test_dir(&format!("mb{:x}", rand::random::<u32>()))).expect("bridge");
        let handle = serve(Config {
            processes: ProcessHost::new(store.clone(), pty.clone(), &self.dir),
            pty,
            store,
            agents: AgentHost::new(),
            bridge: bridge.clone(),
            vault: Some(VaultAt { file: self.vault_file(), keychain: None }),
        })
        .expect("serve");
        let window = connect_authed(&handle).await;
        self.on = Some((handle, bridge, window));
    }

    fn turn_off(&mut self) {
        self.on.take().expect("on").0.shutdown();
    }

    async fn restart(&mut self) {
        self.turn_off();
        self.turn_on().await;
    }

    async fn ask(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let window = &mut self.on.as_mut().expect("on").2;
        let answer = rpc(window, rand::random(), method, params).await;
        match answer.error {
            Some(error) => Err(error),
            None => Ok(answer.result.unwrap_or_default()),
        }
    }

    async fn get<T: serde::de::DeserializeOwned>(&mut self, method: &str, params: Value) -> T {
        let answer = self.ask(method, params).await.unwrap_or_else(|e| panic!("{method} on {}: {e}", self.name));
        serde_json::from_value(answer).unwrap()
    }

    async fn status(&mut self) -> VaultStatus {
        self.get("vault_status", Value::Null).await
    }

    async fn account(&mut self, id: &str) -> ConnectorAccount {
        let list: Vec<Connector> = self.get("connectors_list", Value::Null).await;
        list.into_iter().flat_map(|c| c.accounts).find(|a| a.id == id).expect("the account")
    }

    async fn add(&mut self, fake: &FakeServer, name: &str) -> ConnectorAccount {
        let connector: Connector = self.get("connector_add", json!({ "url": fake.mcp_url, "name": name })).await;
        self.sign_in(json!({ "connectorId": connector.id })).await
    }

    async fn sign_in(&mut self, what: Value) -> ConnectorAccount {
        let sign_in: SignIn = self.get("connector_connect", what).await;
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        self.get("vault_callback", json!({ "state": sign_in.state, "url": caught })).await
    }

    /// A session of this machine calling the account's tool, as a CLI does.
    async fn call(&mut self, account: &ConnectorAccount, arguments: Value) -> Value {
        let list: Vec<Connector> = self.get("connectors_list", Value::Null).await;
        let connector = list.iter().find(|c| c.accounts.iter().any(|a| a.id == account.id)).expect("the connector");
        let slug = connector.name.to_lowercase();
        self.calling(&slug, arguments).await.unwrap()
    }

    /// The call under way, for what happens meanwhile.
    fn calling(&self, slug: &str, arguments: Value) -> tokio::task::JoinHandle<Value> {
        let bridge = &self.on.as_ref().expect("on").1;
        let (socket, token) = (bridge.socket_path(), bridge.mint(&self.bot));
        let server = format!("{slug}{}", crew_core::connectors::SERVER_SUFFIX);
        let params = json!({ "_crewConnector": server, "name": "search", "arguments": arguments });
        tokio::task::spawn_blocking(move || {
            let mut stream = std::os::unix::net::UnixStream::connect(socket).expect("the bridge");
            writeln!(stream, "{}", json!({ "token": token, "method": "tools/call", "params": params })).expect("write");
            let mut reply = String::new();
            BufReader::new(stream).read_line(&mut reply).expect("read");
            serde_json::from_str(&reply).expect("json")
        })
    }

    fn grants(&self) -> Vec<String> {
        let mut keys: Vec<String> = FileVault::new(self.vault_file()).all().unwrap().into_keys().collect();
        keys.sort();
        keys
    }

    fn refresh_token(&self, key: &str) -> String {
        FileVault::new(self.vault_file()).get(key).unwrap().expect("a grant").refresh_token.unwrap()
    }
}

fn worked(answer: &Value) -> bool {
    answer["result"]["structuredContent"]["arguments"]["text"].is_string() && answer["result"]["isError"] != true
}

fn told(answer: &Value) -> &str {
    answer["result"]["content"][0]["text"].as_str().unwrap_or_default()
}

fn refreshes(fake: &FakeServer) -> usize {
    fake.requests().iter().filter(|r| r.path == "/token" && r.body.contains("grant_type=refresh_token")).count()
}

fn revocations(fake: &FakeServer) -> usize {
    fake.requests().iter().filter(|r| r.path.contains("revoke")).count()
}

/// Every call refreshes first: a token lives less than Crew wants left of one.
async fn service() -> FakeServer {
    net::allow_insecure_for_tests();
    fake_server::start(fake_server::Options { access_ttl: Duration::from_secs(45), ..Default::default() }).await
}

/// The first half: the box is out, and the old vault froze.
async fn seal(old: &mut Machine, new: &mut Machine, late: bool) -> (String, String) {
    let opened: VaultMoveOpened = new.get("vault_move_open", Value::Null).await;
    let skip = if late { opened.held.clone() } else { Vec::new() };
    let sealed = old.ask("vault_move_seal", json!({ "key": opened.key, "to": new.name, "skip": skip })).await.unwrap();
    (opened.key, sealed["bundle"].as_str().unwrap().to_string())
}

async fn land(old: &Machine, new: &mut Machine, key: &str, bundle: &str, late: bool) -> Result<String, String> {
    let land = json!({ "key": key, "bundle": bundle, "from": old.name, "late": late });
    let settled: VaultMoveSettled = serde_json::from_value(new.ask("vault_move_land", land).await?).unwrap();
    assert!(settled.landed);
    Ok(settled.receipt.unwrap())
}

async fn move_all(old: &mut Machine, new: &mut Machine, late: bool) {
    let (key, bundle) = seal(old, new, late).await;
    let receipt = land(old, new, &key, &bundle, late).await.unwrap();
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn the_accounts_go_along_and_the_old_vault_keeps_none() {
    let (fake, other, third) = (service().await, service().await, service().await);
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let first = old.add(&fake, "One").await;
    let second = old.add(&other, "Two").await;
    // The machine that becomes the vault had an account of its own.
    let own = new.add(&third, "Mine").await;
    let own_token = new.refresh_token(&own.id);
    let moved_token = old.refresh_token(&first.id);

    let (key, bundle) = seal(&mut old, &mut new, false).await;
    assert!(!bundle.contains(&moved_token), "sealed");
    let before = refreshes(&fake);
    for account in [&first, &second] {
        let refused = old.call(account, json!({ "text": "mid move" })).await;
        assert!(told(&refused).contains("moving to cloud") && told(&refused).contains("safe to try again"), "{refused}");
        assert!(old.ask("account_refresh", json!({ "accountId": account.id })).await.is_err());
    }
    assert_eq!(refreshes(&fake), before, "the old vault uses no account once the box is out");

    let receipt = land(&old, &mut new, &key, &bundle, false).await.unwrap();
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
    assert!(old.grants().is_empty());
    assert_eq!(new.grants().len(), 2, "the old vault's accounts, and none kept aside: {:?}", new.grants());
    assert!(third.is_revoked(&own_token), "its own account was given back");
    assert!(!fake.is_revoked(&moved_token), "a moved one never is");
    for account in [&first, &second] {
        assert_eq!(new.account(&account.id).await.state, AccountState::Connected);
        let answer = new.call(account, json!({ "text": "after" })).await;
        assert!(worked(&answer), "with no sign-in: {answer}");
        assert!(worked(&new.call(account, json!({ "text": "again" })).await));
    }
    let status = old.status().await;
    assert!(status.grants == 0 && status.moving.is_none(), "{status:?}");

    // The old one uses the new one from here, as any machine.
    let minted = new.ask("vault_mint", json!({ "name": "studio" })).await.unwrap();
    let address = new.on.as_ref().unwrap().0.url().trim_start_matches("ws://").trim_end_matches('/').to_string();
    old.ask("vault_join", json!({ "address": address, "token": minted["token"], "vaultName": "cloud" })).await.unwrap();
    let answer = old.call(&first, json!({ "text": "through the new vault" })).await;
    assert!(worked(&answer), "{answer}");

    // And back: the machine it left can be the vault again.
    move_all(&mut new, &mut old, false).await;
    assert!(new.grants().is_empty() && old.grants().len() == 2);
    assert!(worked(&old.call(&first, json!({ "text": "home" })).await));
    assert_eq!(revocations(&fake) + revocations(&other), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_call_running_when_the_move_starts_ends_first() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let running = old.calling("one", json!({ "text": "slow", "delayMs": 1200 }));
    let calls = |fake: &FakeServer| fake.requests().iter().filter(|r| r.body.contains("delayMs")).count();
    for _ in 0..250 {
        if calls(&fake) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(calls(&fake) > 0, "the call is running");
    move_all(&mut old, &mut new, false).await;
    assert!(running.is_finished(), "the accounts were sealed after it ended");
    let answer = running.await.unwrap();
    assert!(worked(&answer), "{answer}");
    assert!(worked(&new.call(&account, json!({ "text": "after" })).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_answer_lost_leaves_the_old_vault_frozen_until_the_window_knows() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let (key, bundle) = seal(&mut old, &mut new, false).await;
    // It landed, and the window never heard.
    land(&old, &mut new, &key, &bundle, false).await.unwrap();

    old.restart().await;
    let before = refreshes(&fake);
    let refused = old.call(&account, json!({ "text": "x" })).await;
    assert!(told(&refused).contains("moving to cloud"), "still frozen after a restart: {refused}");
    assert_eq!(old.status().await.moving.expect("still moving").key, key);
    for (method, params) in [
        ("vault_retire", json!({ "revoke": false })),
        ("vault_start", json!({ "config": null })),
        ("vault_join", json!({ "address": "127.0.0.1:1", "token": "t", "vaultName": "x" })),
        ("vault_move_seal", json!({ "key": key, "to": "other" })),
        ("vault_move_done", json!({ "receipt": "made up" })),
        ("vault_move_abort", json!({ "key": "another" })),
        ("connector_connect", json!({ "connectorId": account.connector_id })),
        ("account_remove", json!({ "accountId": account.id })),
    ] {
        assert!(old.ask(method, params).await.is_err(), "{method} while it moves");
    }
    assert_eq!(old.grants().len(), 1, "nothing lost its accounts");
    assert_eq!(refreshes(&fake), before);

    // Tried again, the window asks the new one first.
    new.restart().await;
    let settled: VaultMoveSettled = new.get("vault_move_settle", json!({ "key": key })).await;
    assert!(settled.landed);
    let receipt = settled.receipt.unwrap();
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.expect("the same receipt again is fine");
    assert!(old.grants().is_empty());
    assert!(worked(&new.call(&account, json!({ "text": "after" })).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn accounts_that_couldnt_be_saved_go_on_where_they_were() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let other = service().await;
    let own = new.add(&other, "Mine").await;
    let (key, bundle) = seal(&mut old, &mut new, false).await;
    let vault_dir = new.dir.join("vault");
    std::fs::set_permissions(&vault_dir, std::fs::Permissions::from_mode(0o500)).unwrap();
    assert!(land(&old, &mut new, &key, &bundle, false).await.is_err());
    std::fs::set_permissions(&vault_dir, std::fs::Permissions::from_mode(0o700)).unwrap();

    let settled: VaultMoveSettled = new.get("vault_move_settle", json!({ "key": key })).await;
    assert!(!settled.landed);
    assert!(land(&old, &mut new, &key, &bundle, false).await.is_err(), "the answer stays true: the key is spent");
    old.ask("vault_move_abort", json!({ "key": key })).await.unwrap();
    assert!(old.status().await.moving.is_none());
    assert!(worked(&old.call(&account, json!({ "text": "back" })).await));
    assert!(worked(&new.call(&own, json!({ "text": "mine" })).await), "the new one is as it was");
    assert_eq!(new.grants(), vec![own.id.clone()]);

    // And the next try goes through.
    move_all(&mut old, &mut new, false).await;
    assert!(worked(&new.call(&account, json!({ "text": "after" })).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_box_still_on_its_way_finds_no_key_once_the_window_asked() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let (key, bundle) = seal(&mut old, &mut new, false).await;
    let settled: VaultMoveSettled = new.get("vault_move_settle", json!({ "key": key })).await;
    assert!(!settled.landed);
    old.ask("vault_move_abort", json!({ "key": key })).await.unwrap();
    // It gets there now, late, when the old vault uses its accounts again.
    assert!(land(&old, &mut new, &key, &bundle, false).await.is_err());
    assert!(new.grants().is_empty());
    assert!(worked(&old.call(&account, json!({ "text": "x" })).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_box_opens_once_and_only_with_its_key() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let mut other = Machine::new("other").await;
    old.add(&fake, "One").await;
    let (key, bundle) = seal(&mut old, &mut new, false).await;
    assert!(land(&old, &mut other, &key, &bundle, false).await.is_err(), "a machine that made no key");
    let theirs: VaultMoveOpened = other.get("vault_move_open", Value::Null).await;
    assert!(land(&old, &mut other, &theirs.key, &bundle, false).await.is_err(), "sealed to another key");
    assert!(other.grants().is_empty());
    let receipt = land(&old, &mut new, &key, &bundle, false).await.unwrap();
    assert!(land(&old, &mut new, &key, &bundle, false).await.is_err(), "a second time");
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_old_vault_that_left_before_the_last_step_lets_go_when_it_is_back() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let (key, bundle) = seal(&mut old, &mut new, false).await;
    let receipt = land(&old, &mut new, &key, &bundle, false).await.unwrap();
    old.turn_off();
    assert!(worked(&new.call(&account, json!({ "text": "meanwhile" })).await), "the new vault doesn't wait for it");
    old.turn_on().await;
    assert_eq!(old.status().await.moving.expect("frozen meanwhile").to, "cloud");
    assert_eq!(old.grants().len(), 1);
    old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
    assert!(old.grants().is_empty());
    assert_eq!(revocations(&fake), 0);
    assert!(worked(&new.call(&account, json!({ "text": "after" })).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_vault_that_was_off_brings_its_accounts_when_it_is_back() {
    let (fake, other) = (service().await, service().await);
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let waits = old.add(&fake, "One").await;
    let again = old.add(&other, "Two").await;
    let config = old.ask("vault_config", Value::Null).await.unwrap();
    old.turn_off();

    new.ask("vault_move_wait", json!({ "config": config, "from": "studio", "name": "studio" })).await.unwrap();
    assert!(new.status().await.holds);
    for account in [&waits, &again] {
        let account = new.account(&account.id).await;
        assert_eq!(account.waiting_for.as_deref(), Some("studio"));
        assert_eq!(account.waiting_on.as_deref(), Some("studio"));
    }
    let held = new.call(&waits, json!({ "text": "x" })).await;
    assert!(told(&held).contains("on hold") && told(&held).contains("studio"), "{held}");
    assert!(new.account(&waits.id).await.waiting_for.is_some(), "a call doesn't end the wait");
    new.restart().await;
    assert!(new.account(&waits.id).await.waiting_for.is_some(), "nor does a restart");

    // One is signed in again here: that one is the new vault's from then on.
    new.sign_in(json!({ "connectorId": again.connector_id, "accountId": again.id })).await;
    let fresh = new.refresh_token(&again.id);

    old.turn_on().await;
    assert!(worked(&old.call(&waits, json!({ "text": "still its own" })).await));
    move_all(&mut old, &mut new, true).await;
    assert!(old.grants().is_empty());
    assert_eq!(revocations(&fake) + revocations(&other), 0, "deleted, never given back");
    assert_eq!(new.refresh_token(&again.id), fresh, "the one signed in again stays");
    for account in [&waits, &again] {
        let now = new.account(&account.id).await;
        assert_eq!((now.state, now.waiting_for), (AccountState::Connected, None));
        assert!(worked(&new.call(account, json!({ "text": "after" })).await));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_isnt_coming_back_is_no_longer_waited_for() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let config = old.ask("vault_config", Value::Null).await.unwrap();
    old.turn_off();
    new.ask("vault_move_wait", json!({ "config": config, "from": "studio", "name": "studio" })).await.unwrap();
    new.ask("vault_move_forget", json!({ "from": "studio" })).await.unwrap();
    let now = new.account(&account.id).await;
    assert_eq!((now.state, now.waiting_for), (AccountState::Expired, None));
    assert!(told(&new.call(&account, json!({ "text": "x" })).await).contains("needs a sign-in again"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_move_given_up_before_its_box_left_freezes_nothing() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let running = old.calling("one", json!({ "text": "slow", "delayMs": 1500 }));
    let opened: VaultMoveOpened = new.get("vault_move_open", Value::Null).await;
    // The window that asked for the box is gone before it is sealed.
    let mut gone = connect_authed(&old.on.as_ref().unwrap().0).await;
    let ask = json!({ "id": 1, "method": "vault_move_seal", "params": { "key": opened.key, "to": "cloud" } });
    gone.send(tokio_tungstenite::tungstenite::Message::Text(ask.to_string().into())).await.unwrap();
    for _ in 0..250 {
        if told(&old.call(&account, json!({ "text": "x" })).await).contains("moving to cloud") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let settled: VaultMoveSettled = new.get("vault_move_settle", json!({ "key": opened.key })).await;
    assert!(!settled.landed);
    old.ask("vault_move_abort", json!({ "key": opened.key })).await.unwrap();
    assert!(worked(&running.await.unwrap()));
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(old.status().await.moving.is_none());
    assert!(worked(&old.call(&account, json!({ "text": "x" })).await));
    assert!(old.ask("vault_move_seal", json!({ "key": opened.key, "to": "cloud" })).await.is_err(), "a late one seals nothing");
}

/// Both machines stop after each step of the way there and of the way back,
/// and no window joined the old one to the new in between.
#[tokio::test(flavor = "multi_thread")]
async fn restarts_all_the_way_there_and_back_lose_nothing() {
    let fake = service().await;
    let (mut a, mut b) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = a.add(&fake, "One").await;
    for there in [true, false] {
        let (old, new) = if there { (&mut a, &mut b) } else { (&mut b, &mut a) };
        // Stopped with the box out: its key is gone, so nothing lands and the old one goes on.
        let (key, bundle) = seal(old, new, false).await;
        old.restart().await;
        new.restart().await;
        assert!(land(old, new, &key, &bundle, false).await.is_err());
        let settled: VaultMoveSettled = new.get("vault_move_settle", json!({ "key": key })).await;
        assert!(!settled.landed);
        old.ask("vault_move_abort", json!({ "key": key })).await.unwrap();
        assert!(worked(&old.call(&account, json!({ "text": "still here" })).await));

        let (key, bundle) = seal(old, new, false).await;
        old.restart().await;
        let receipt = land(old, new, &key, &bundle, false).await.unwrap();
        new.restart().await;
        old.restart().await;
        assert_eq!((old.grants().len(), new.grants().len()), (1, 1), "the old one keeps its copy, frozen, until told");
        assert!(told(&old.call(&account, json!({ "text": "x" })).await).contains("moving to"));
        old.ask("vault_move_done", json!({ "receipt": receipt })).await.unwrap();
        old.restart().await;
        new.restart().await;
        assert!(old.grants().is_empty() && new.grants().len() == 1);
        assert!(worked(&new.call(&account, json!({ "text": "after" })).await));
    }
    assert_eq!(revocations(&fake), 0);
}

/// The daemon stopped with the grants on its disk and before the line that
/// says they landed: they are the old vault's, and no one gives them back.
#[tokio::test(flavor = "multi_thread")]
async fn grants_that_never_landed_are_deleted_and_not_given_back() {
    let fake = service().await;
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let account = old.add(&fake, "One").await;
    let token = old.refresh_token(&account.id);
    let grant = FileVault::new(old.vault_file()).get(&account.id).unwrap().unwrap();
    new.turn_off();
    FileVault::new(new.vault_file()).put(&format!("arriving:{}", account.id), &grant).unwrap();
    new.turn_on().await;
    assert!(new.grants().is_empty(), "swept at its start: {:?}", new.grants());
    new.ask("vault_start", json!({ "config": null })).await.unwrap();
    assert!(new.grants().is_empty());
    assert!(!fake.is_revoked(&token));
    assert!(worked(&old.call(&account, json!({ "text": "x" })).await));
}

/// The window asks again to take the place of a machine that is off: its
/// answer was lost, or the daemon stopped on the way.
#[tokio::test(flavor = "multi_thread")]
async fn taking_the_place_of_a_machine_that_is_off_can_be_asked_again() {
    let (fake, other) = (service().await, service().await);
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let waits = old.add(&fake, "One").await;
    let again = old.add(&other, "Two").await;
    let config = old.ask("vault_config", Value::Null).await.unwrap();
    old.turn_off();

    // Written down, and stopped before it did any of it.
    new.turn_off();
    let line = json!({ "from": "a1", "name": "studio", "config": config, "ready": false }).to_string();
    crew_core::store::set(&Store::open(new.dir.join("crew.sqlite3")).unwrap(), "vault:waiting".into(), line).unwrap();
    new.turn_on().await;
    for _ in 0..250 {
        if new.status().await.waiting_on.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(new.status().await.waiting_on.as_deref(), Some("a1"));
    assert_eq!(new.account(&waits.id).await.waiting_on.as_deref(), Some("a1"));

    // Asked again, it leaves alone what was signed in since.
    new.sign_in(json!({ "connectorId": again.connector_id, "accountId": again.id })).await;
    let fresh = new.refresh_token(&again.id);
    new.ask("account_rename", json!({ "accountId": waits.id, "label": "Work" })).await.unwrap();
    new.ask("vault_move_wait", json!({ "config": config, "from": "a1", "name": "studio" })).await.unwrap();
    assert_eq!(new.refresh_token(&again.id), fresh);
    assert_eq!(new.account(&again.id).await.waiting_on, None);
    let held = new.account(&waits.id).await;
    assert_eq!(held.label, "Work", "the config of then isn't taken again");
    assert_eq!((held.waiting_on.as_deref(), held.waiting_for.as_deref()), (Some("a1"), Some("studio")));
    assert_eq!(revocations(&fake) + revocations(&other), 0);
}

/// The old vault got an account after the last copy of its config the new one
/// has, and went off: the new one can't say it is missing, and still gets it.
#[tokio::test(flavor = "multi_thread")]
async fn an_account_added_before_the_old_vault_went_off_isnt_lost() {
    let (fake, other, third) = (service().await, service().await, service().await);
    let (mut old, mut new) = (Machine::new("studio").await, Machine::new("cloud").await);
    let known = old.add(&fake, "One").await;
    let gone = old.add(&third, "Three").await;
    let config = old.ask("vault_config", Value::Null).await.unwrap();
    let unheard = old.add(&other, "Two").await;
    old.turn_off();

    new.ask("vault_move_wait", json!({ "config": config, "from": "studio", "name": "studio" })).await.unwrap();
    new.ask("connector_remove", json!({ "connectorId": gone.connector_id })).await.unwrap();
    new.restart().await;
    old.turn_on().await;
    move_all(&mut old, &mut new, true).await;
    new.restart().await;

    // The old one uses the new one from here, and deletes what it had left.
    let minted = new.ask("vault_mint", json!({ "name": "studio" })).await.unwrap();
    let address = new.on.as_ref().unwrap().0.url().trim_start_matches("ws://").trim_end_matches('/').to_string();
    old.ask("vault_join", json!({ "address": address, "token": minted["token"], "vaultName": "cloud" })).await.unwrap();
    assert!(old.grants().is_empty());
    for account in [&known, &unheard] {
        let now = new.account(&account.id).await;
        assert_eq!((now.state, now.waiting_on), (AccountState::Connected, None));
        assert!(worked(&new.call(account, json!({ "text": "after" })).await));
    }
    assert!(worked(&old.call(&unheard, json!({ "text": "through the new vault" })).await));
    let list: Vec<Connector> = new.get("connectors_list", Value::Null).await;
    assert!(list.iter().all(|c| c.id != gone.connector_id), "removed there, it doesn't come back");
    assert_eq!(new.grants().len(), 2);
    assert_eq!(revocations(&fake) + revocations(&other), 0);
}

impl Machine {
    /// Uses `central` from here on, and has its list.
    async fn follow(&mut self, central: &mut Machine) {
        let minted = central.ask("vault_mint", json!({ "name": self.name })).await.unwrap();
        let address = central.on.as_ref().unwrap().0.url().trim_start_matches("ws://").trim_end_matches('/').to_string();
        let join = json!({ "address": address, "token": minted["token"], "vaultName": central.name });
        self.ask("vault_join", join).await.unwrap();
        self.until("has the list", |status| !status["central"].is_null()).await;
    }

    async fn until(&mut self, what: &str, so: impl Fn(&Value) -> bool) {
        let mut status = Value::Null;
        for _ in 0..500 {
            status = self.ask("central_status", Value::Null).await.unwrap();
            if so(&status) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("{}: not {what}: {status}", self.name);
    }

    async fn node(&mut self) -> String {
        self.ask("central_status", Value::Null).await.unwrap()["node"].as_str().unwrap().into()
    }

    fn list(&self) -> Option<String> {
        let store = Store::open(self.dir.join("crew.sqlite3")).unwrap();
        crew_core::central_registry::at(&store).unwrap().registry
    }
}

fn said(status: &Value, id: &str, node: &str) -> Option<bool> {
    let words = status["words"].as_array().unwrap();
    words.iter().find(|word| word["workspaceId"] == id && word["node"] == node).map(|word| word["on"].as_bool().unwrap())
}

/// Central is off and another takes its place, also stopped before it did any
/// of it: the list is the one there was, for the machines that come later and
/// for the one that kept it.
#[tokio::test(flavor = "multi_thread")]
async fn the_list_goes_on_when_the_place_taken_is_of_one_that_is_off() {
    for cut in [false, true] {
        let (mut old, mut new, mut desk) =
            (Machine::new("studio").await, Machine::new("cloud").await, Machine::new("desk").await);
        new.follow(&mut old).await;
        desk.follow(&mut old).await;
        let nodes = [old.node().await, new.node().await, desk.node().await];
        desk.turn_off();
        let make = json!({ "name": "Shop", "repos": [], "machines": nodes });
        let shop = old.get::<Workspace>("central_workspace_create", make).await.id;
        new.until("told of the shop", |status| said(status, &shop, &nodes[2]) == Some(true)).await;
        let list = old.list();
        old.turn_off();

        if cut {
            new.turn_off();
            let line = json!({ "from": "a1", "name": "studio", "config": null, "ready": false }).to_string();
            crew_core::store::set(&Store::open(new.dir.join("crew.sqlite3")).unwrap(), "vault:waiting".into(), line).unwrap();
            new.turn_on().await;
            for _ in 0..250 {
                if new.status().await.waiting_on.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        } else {
            new.ask("vault_move_wait", json!({ "config": null, "from": "a1", "name": "studio" })).await.unwrap();
        }
        assert_eq!(new.status().await.waiting_on.as_deref(), Some("a1"));
        assert_eq!(new.list(), list, "the same list, cut: {cut}");
        // Said while neither of the others is there.
        new.ask("workspace_machine_set", json!({ "workspaceId": shop, "node": nodes[0], "on": false })).await.unwrap();
        new.restart().await;

        desk.turn_on().await;
        desk.follow(&mut new).await;
        let placed = |status: &Value, node: &str| {
            status["placements"].as_array().unwrap().iter().any(|one| one["workspaceId"] == shop && one["node"] == node)
        };
        desk.until("has the shop", |status| placed(status, &nodes[2])).await;

        old.turn_on().await;
        old.follow(&mut new).await;
        old.until("without the shop", |status| !placed(status, &nodes[0]) && said(status, &shop, &nodes[0]) == Some(false)).await;
        for machine in [&mut old, &mut new, &mut desk] {
            assert_eq!(machine.list(), list);
            let shops: Vec<Workspace> = machine.get("workspace_list", json!({})).await;
            assert_eq!(shops.iter().filter(|one| one.name == "Shop").count(), 1, "{}", machine.name);
        }
    }
}
