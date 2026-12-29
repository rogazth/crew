use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::connectors::vault::VaultAt;
use crew_core::process::ProcessHost;
use crew_core::pty::PtyHost;
use crew_core::session;
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::Message;

use super::super::registry::tests::{ask, connect, home, make, named, status_of, until};
use super::super::tests::{address, mint, WITHIN};
use super::*;
use crate::tests::{connect_authed, rpc, test_dir, Road, Ws};
use crate::{serve, Config, Handle};

/// Stands for the CLI a message wakes: it takes the turn and says the same always.
const FAKE: &str = r#"#!/usr/bin/env python3
import json, sys
print(json.dumps({"type":"system","subtype":"init"}), flush=True)
for line in sys.stdin:
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({"type":"control_response"}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    print(json.dumps({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"understood"}}}), flush=True)
    print(json.dumps({"type":"result","subtype":"success","usage":{"input_tokens":1,"output_tokens":1}}), flush=True)
"#;

fn some_id() -> String {
    let hex = format!("{:032x}", rand::random::<u128>());
    [&hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]].join("-")
}

/// A computer with its own data folder, turned off and on again.
struct Machine {
    dir: PathBuf,
    on: Option<(Handle, Bridge)>,
    store: Store,
    /// Each session's, on the bridge that is on: a new one ends the last.
    tokens: Arc<Mutex<HashMap<String, String>>>,
}

impl Machine {
    async fn new() -> Self {
        let dir = test_dir(&format!("lt{:x}", rand::random::<u32>()));
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let mut machine = Machine { dir, on: None, store, tokens: Arc::default() };
        machine.turn_on();
        home(machine.handle()).await;
        machine
    }

    fn turn_on(&mut self) {
        self.store = Store::open(self.dir.join("crew.sqlite3")).expect("store");
        let pty = PtyHost::new();
        // Its own each time: a daemon stopped in a test may still hold the last one's socket.
        let bridge = Bridge::start(test_dir(&format!("lb{:x}", rand::random::<u32>()))).expect("bridge");
        let handle = serve(Config {
            processes: ProcessHost::new(self.store.clone(), pty.clone(), &self.dir),
            pty,
            store: self.store.clone(),
            agents: AgentHost::new(),
            bridge: bridge.clone(),
            vault: Some(VaultAt { file: self.dir.join("vault.json"), keychain: None }),
        })
        .expect("serve");
        let fake = self.dir.join("fake-claude");
        std::fs::write(&fake, FAKE).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        lock(&self.tokens).clear();
        self.on = Some((handle, bridge));
    }

    fn turn_off(&mut self) {
        self.on.take().expect("on").0.shutdown();
    }

    fn handle(&self) -> &Handle {
        &self.on.as_ref().expect("on").0
    }

    /// A tool as an agent of this machine calls it.
    fn calling(&self, session: &str, name: &str, arguments: Value) -> tokio::task::JoinHandle<Result<Value, String>> {
        let bridge = self.on.as_ref().expect("on").1.clone();
        let (tokens, session) = (self.tokens.clone(), session.to_string());
        let params = json!({ "name": name, "arguments": arguments });
        let once = move |params: &Value| {
            let socket = bridge.socket_path();
            let token = lock(&tokens).entry(session.clone()).or_insert_with(|| bridge.mint(&session)).clone();
            let mut stream = std::os::unix::net::UnixStream::connect(socket).expect("the bridge");
            writeln!(stream, "{}", json!({ "token": token, "method": "tools/call", "params": params })).expect("write");
            let mut reply = String::new();
            BufReader::new(stream).read_line(&mut reply).expect("read");
            let reply: Value = serde_json::from_str(&reply).expect("json");
            // The daemon made one of its own, to give the session a turn: nothing was done with this one.
            if reply["error"] == "Bad token" {
                let mut tokens = lock(&tokens);
                if tokens.get(&session) == Some(&token) {
                    tokens.remove(&session);
                }
                return None;
            }
            Some(reply)
        };
        tokio::task::spawn_blocking(move || {
            let reply = (0..20).find_map(|_| once(&params)).expect("a token that works");
            let text = reply["result"]["content"][0]["text"].as_str().map(str::to_string).unwrap_or_else(|| reply.to_string());
            if reply["result"]["isError"] == true || reply.get("error").is_some_and(|e| !e.is_null()) {
                return Err(text);
            }
            Ok(serde_json::from_str(&text).unwrap_or(json!(text)))
        })
    }

    async fn call(&self, session: &str, name: &str, arguments: Value) -> Result<Value, String> {
        self.calling(session, name, arguments).await.unwrap()
    }

    async fn write(&self, from: &str, to: &str, text: &str) -> Result<Value, String> {
        self.call(from, "send_message", json!({ "to": to, "text": text })).await
    }

    async fn peers(&self, session: &str) -> Value {
        self.call(session, "list_peers", json!({ "filter": "all" })).await.unwrap()
    }

    async fn agent(&self, workspace: &str, name: &str, kind: &str, autonomy: &str) -> String {
        let params = json!({
            "workspaceId": workspace, "kind": kind, "name": name, "provider": "claude",
            "model": "", "description": "", "autonomy": autonomy
        });
        ask(self.handle(), "session_create", params).await.unwrap()["id"].as_str().unwrap().to_string()
    }

    /// Keeps what it gets in its box, as after many turns that only answered letters.
    fn pause(&self, session: &str) {
        session::set_auto_turns(&self.store, session, session::PAUSE_AFTER);
    }

    /// What came for `session`, as (text, who it is from, the machine), the first one first.
    fn mail(&self, session: &str) -> Vec<(String, String, String)> {
        self.store
            .with(|conn| {
                conn.prepare(
                    "SELECT text, COALESCE(from_session, from_remote, ''), COALESCE(from_machine, '') FROM mailbox
                      WHERE to_session = ?1 ORDER BY at, rowid",
                )?
                .query_map([session], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect()
            })
            .unwrap()
    }

    fn texts(&self, session: &str) -> Vec<String> {
        self.mail(session).into_iter().map(|(text, _, _)| text).collect()
    }

    /// How each message written here stands.
    fn states(&self) -> Vec<String> {
        self.store
            .with(|conn| conn.prepare("SELECT state FROM outbox ORDER BY seq")?.query_map([], |row| row.get(0))?.collect())
            .unwrap()
    }

    fn whys(&self) -> Vec<(String, Option<String>)> {
        self.store
            .with(|conn| {
                conn.prepare("SELECT state, note FROM outbox ORDER BY seq")?
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .collect()
            })
            .unwrap()
    }

    fn sql(&self, sql: &str) {
        self.store.with(|conn| conn.execute_batch(sql)).unwrap();
    }
}

/// Central, and two machines that reach it over roads a test can cut, with one
/// workspace on the three and a session of it on each.
struct Net {
    central: Machine,
    a: Machine,
    b: Machine,
    road_a: Road,
    road_b: Road,
    shop: String,
    on_central: String,
    on_a: String,
    on_b: String,
}

async fn placed(central: &Machine, workspace: &str, machines: usize) {
    until!("its folders", status_of(central.handle()).await, |status: &proto::CentralStatus| status
        .placements
        .iter()
        .filter(|placed| placed.workspace_id == workspace)
        .count()
        == machines);
}

async fn net() -> Net {
    let (central, a, b) = (Machine::new().await, Machine::new().await, Machine::new().await);
    let (road_a, road_b) = (Road::to(address(central.handle())).await, Road::to(address(central.handle())).await);
    connect(central.handle(), a.handle(), &road_a.addr, "Laptop").await;
    connect(central.handle(), b.handle(), &road_b.addr, "Mac mini").await;
    let shop = make(central.handle(), "Shop").await;
    for on in [&a, &b] {
        until!("in the list", named(on.handle(), &shop).await, |name: &Option<String>| name.is_some());
    }
    placed(&central, &shop, 3).await;
    let on_central = central.agent(&shop, "Keeper", "terminal", "full").await;
    let on_a = a.agent(&shop, "Writer", "terminal", "full").await;
    let on_b = b.agent(&shop, "Builder", "bot", "full").await;
    Net { central, a, b, road_a, road_b, shop, on_central, on_a, on_b }
}

impl Net {
    fn done(mut self) {
        for machine in [&mut self.a, &mut self.b, &mut self.central] {
            if machine.on.is_some() {
                machine.turn_off();
            }
        }
    }

    /// Central goes off and comes back at another port, on the same roads.
    fn central_back(&mut self) {
        self.central.turn_on();
        for road in [&self.road_a, &self.road_b] {
            road.retarget(address(self.central.handle()));
        }
    }
}

fn row<'a>(peers: &'a Value, id: &str) -> &'a Value {
    peers["peers"].as_array().unwrap().iter().find(|row| row["id"] == id).unwrap_or_else(|| panic!("{id} is not in {peers}"))
}

#[tokio::test(flavor = "multi_thread")]
async fn agents_on_three_machines_see_write_to_and_read_each_other() {
    let n = net().await;
    // Each sees the other two, with their machine, and itself nowhere.
    let from_a = n.a.peers(&n.on_a).await;
    assert_eq!(row(&from_a, &n.on_b)["machine"], "Mac mini");
    assert_eq!(row(&from_a, &n.on_b)["name"], "Builder");
    assert_eq!(row(&from_a, &n.on_central)["machine"], crate::machine::hostname());
    assert_eq!(from_a["peers"].as_array().unwrap().iter().filter(|row| row["id"] == n.on_a).count(), 0);
    assert_eq!(row(&n.central.peers(&n.on_central).await, &n.on_a)["machine"], "Laptop");

    for (from, me, to, them, machine, text) in [
        (&n.a, &n.on_a, &n.b, &n.on_b, "Laptop".to_string(), "a to b"),
        (&n.b, &n.on_b, &n.a, &n.on_a, "Mac mini".to_string(), "b to a"),
        (&n.central, &n.on_central, &n.a, &n.on_a, crate::machine::hostname(), "central to a"),
        (&n.a, &n.on_a, &n.central, &n.on_central, "Laptop".to_string(), "a to central"),
    ] {
        let sent = from.write(me, them, text).await.unwrap();
        assert!(sent["delivery"] == "started" || sent["delivery"] == "queued" || sent["delivery"] == "steered", "{sent}");
        assert!(sent["machine"].is_string(), "{sent}");
        assert!(to.mail(them).contains(&(text.to_string(), me.clone(), machine)), "{:?}", to.mail(them));
    }

    // What it answered is read from the other machine, and that marks nothing seen there.
    let read =
        until!("what it said", n.a.call(&n.on_a, "read_session", json!({ "session": n.on_b })).await.unwrap(), |read: &Value| {
            read.to_string().contains("understood")
        });
    assert_eq!(read["machine"], "Mac mini");
    let found = n.a.call(&n.on_a, "read_session", json!({ "session": n.on_b, "query": "understood" })).await.unwrap();
    assert!(found.to_string().contains("understood"), "{found}");
    let of_central = n.b.call(&n.on_b, "read_session", json!({ "session": n.on_central })).await.unwrap();
    assert_eq!(of_central["machine"], crate::machine::hostname());

    // Nothing is left on its way.
    assert!(n.a.states().iter().chain(&n.b.states()).chain(&n.central.states()).all(|state| state == "delivered"));
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_for_a_machine_that_is_off_arrives_once_when_it_is_back() {
    let mut n = net().await;
    n.b.pause(&n.on_b);
    n.a.peers(&n.on_a).await;
    n.b.turn_off();
    until!("off", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["machine_off"] == true);

    let sent = n.a.write(&n.on_a, &n.on_b, "for later").await.unwrap();
    assert_eq!(sent["delivery"], "waiting", "{sent}");
    assert!(sent["note"].as_str().unwrap().contains("Mac mini"), "{sent}");
    let why = n.a.call(&n.on_a, "read_session", json!({ "session": n.on_b })).await.unwrap_err();
    assert!(why.contains("Mac mini") && why.contains("off"), "{why}");

    // Everyone goes off meanwhile, the one who wrote it and Central too.
    n.a.turn_off();
    n.central.turn_off();
    n.central_back();
    n.b.turn_on();
    n.a.turn_on();
    until!("it arrives", n.b.texts(&n.on_b), |texts: &Vec<String>| !texts.is_empty());
    until!("its writer knows", n.a.states(), |states: &Vec<String>| states == &["delivered"]);
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(n.b.texts(&n.on_b), ["for later"]);
    assert_eq!(n.a.mail(&n.on_a), [], "nothing was refused");
    n.done();
}

impl Net {
    /// Writes as `from` would, not waiting for anything.
    fn leave(on: &Machine, workspace: &str, from: &str, to: &str, text: &str) -> String {
        let sender = Sender { id: from.into(), name: "Writer".into(), kind: "session".into(), autonomy: "full".into() };
        let id = kept::write(&on.store, &sender, workspace, to, text, None).unwrap();
        kept::stop_waiting(&on.store, &id).unwrap();
        id
    }
}

/// Waits longer than `until!`: for what takes many tries.
async fn all_ended(on: &Machine, how: &str) {
    let began = Instant::now();
    while on.states().iter().any(|state| state != how) {
        assert!(began.elapsed() < Duration::from_secs(40), "{:?}", on.whys());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_hundred_messages_over_a_failing_network_arrive_once_and_in_order() {
    let mut n = net().await;
    n.a.pause(&n.on_a);
    n.b.pause(&n.on_b);
    let shop = n.shop.clone();
    let (mut to_b, mut to_a) = (Vec::new(), Vec::new());
    for step in 0..25 {
        for i in 0..2 {
            let text = format!("{}", step * 2 + i);
            Net::leave(&n.a, &shop, &n.on_a, &n.on_b, &text);
            to_b.push(text.clone());
            Net::leave(&n.b, &shop, &n.on_b, &n.on_a, &text);
            to_a.push(text);
        }
        let road = if rand::random() { &n.road_a } else { &n.road_b };
        match rand::random::<u8>() % 4 {
            0 => road.cut(),
            // Nothing goes through for a while, and what was going is lost.
            1 => {
                road.mute(true);
                tokio::time::sleep(Duration::from_millis(60)).await;
                road.cut();
                road.mute(false);
            }
            2 => {
                road.close();
                road.cut();
                tokio::time::sleep(Duration::from_millis(60)).await;
                road.reopen();
            }
            _ => {}
        }
        tokio::time::sleep(Duration::from_millis(rand::random::<u64>() % 120)).await;
        // Each one starts again in the middle of it.
        match step {
            8 => {
                n.central.turn_off();
                n.central_back();
            }
            14 => {
                n.b.turn_off();
                n.b.turn_on();
            }
            20 => {
                n.a.turn_off();
                n.a.turn_on();
            }
            _ => {}
        }
    }
    all_ended(&n.a, "delivered").await;
    all_ended(&n.b, "delivered").await;
    assert_eq!(n.b.texts(&n.on_b), to_b);
    assert_eq!(n.a.texts(&n.on_a), to_a);
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_central_put_back_to_an_older_copy_delivers_nothing_twice() {
    let mut n = net().await;
    n.b.pause(&n.on_b);
    n.a.peers(&n.on_a).await;
    n.b.turn_off();
    until!("off", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["machine_off"] == true);
    n.a.write(&n.on_a, &n.on_b, "one").await.unwrap();
    n.central.sql("CREATE TABLE older AS SELECT * FROM central_letters");
    // It forgets one it had said it has.
    n.central.sql("DELETE FROM central_letters");
    n.b.turn_on();
    until!("it arrives", n.b.texts(&n.on_b), |texts: &Vec<String>| texts == &["one"]);
    until!("its writer knows", n.a.states(), |states: &Vec<String>| states == &["delivered"]);
    // It brings back one that arrived.
    n.central.turn_off();
    n.central.store = Store::open(n.central.dir.join("crew.sqlite3")).unwrap();
    n.central.sql("DELETE FROM central_letters; INSERT INTO central_letters SELECT * FROM older");
    n.central_back();
    let open = |n: &Net| -> i64 {
        n.central
            .store
            .with(|conn| conn.query_row("SELECT COUNT(*) FROM central_letters WHERE outcome IS NULL", [], |row| row.get(0)))
            .unwrap()
    };
    until!("it ends there again", open(&n), |open: &i64| *open == 0);
    // And so does its writer's.
    n.a.sql("UPDATE outbox SET state = 'unsent', outcome = NULL, next_at = 0");
    until!("it ends here again", n.a.states(), |states: &Vec<String>| states == &["delivered"]);
    assert_eq!(n.b.texts(&n.on_b), ["one"]);
    assert_eq!(n.a.mail(&n.on_a), []);
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_that_is_not_for_its_reader_is_refused_with_the_reason() {
    let mut n = net().await;
    let careful = n.a.agent(&n.shop, "Careful", "terminal", "auto").await;
    let why = n.a.write(&careful, &n.on_b, "hi").await.unwrap_err();
    assert!(why.contains("cannot write to one that is allowed more than it is"), "{why}");
    assert_eq!(row(&n.a.peers(&careful).await, &n.on_b)["write"], false);

    // One of these is left once its machine is known to have it.
    let (child, old, gone) = (
        n.b.agent(&n.shop, "Helper", "terminal", "full").await,
        n.b.agent(&n.shop, "Old", "terminal", "full").await,
        n.b.agent(&n.shop, "Gone", "terminal", "full").await,
    );
    n.a.peers(&n.on_a).await;
    n.b.sql(&format!("UPDATE sessions SET kind = 'child', parent_id = '{}' WHERE id = '{child}'", n.on_b));
    n.b.sql(&format!("UPDATE sessions SET provider = 'cursor' WHERE id = '{old}'"));
    ask(n.b.handle(), "session_delete", json!({ "id": gone })).await.unwrap();
    let why = n.a.write(&n.on_a, &child, "hi").await.unwrap_err();
    assert!(why.contains("Helper is a subagent"), "{why}");
    let why = n.a.write(&n.on_a, &old, "hi").await.unwrap_err();
    assert!(why.contains("Cursor"), "{why}");
    let why = n.a.write(&n.on_a, &gone, "hi").await.unwrap_err();
    assert!(why.contains("There is no bot or session"), "{why}");
    n.a.call(&n.on_a, "read_session", json!({ "session": child })).await.unwrap_err();
    for id in [&child, &old, &gone] {
        assert_eq!(n.b.texts(id), Vec::<String>::new());
    }
    // Whoever is told in the answer is told nowhere else.
    assert_eq!(n.a.mail(&n.on_a), []);

    // Too long, or not one of this workspace at all.
    let why = n.a.write(&n.on_a, &n.on_b, &"a".repeat(64 * 1024 + 1)).await.unwrap_err();
    assert!(why.contains("at most 64"), "{why}");
    n.a.write(&n.on_a, &n.on_b, &"a".repeat(64 * 1024)).await.unwrap();
    let nobody = some_id();
    let why = n.a.write(&n.on_a, &nobody, "hi").await.unwrap_err();
    assert!(why.contains(&nobody), "{why}");

    // Its reader goes while its machine is off: its writer, who went on, hears of it once.
    n.b.turn_off();
    until!("off", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["machine_off"] == true);
    let sent = n.a.write(&n.on_a, &n.on_b, "for later").await.unwrap();
    assert_eq!(sent["delivery"], "waiting", "{sent}");
    n.a.pause(&n.on_a);
    n.b.store = Store::open(n.b.dir.join("crew.sqlite3")).unwrap();
    n.b.sql(&format!("DELETE FROM sessions WHERE id = '{}'", n.on_b));
    n.b.turn_on();
    let told = until!("told", n.a.mail(&n.on_a), |mail: &Vec<_>| !mail.is_empty());
    assert!(told[0].0.contains("was not delivered") && told[0].0.contains("for later"), "{told:?}");
    n.a.turn_off();
    n.a.turn_on();
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(n.a.mail(&n.on_a).len(), 1);
    n.done();
}

/// A machine's own connection, with nothing behind it: whatever it says, a test says.
struct Raw {
    ws: Ws,
    node: String,
    next: u32,
}

impl Raw {
    async fn new(central: &Handle, name: &str, caps: Value) -> Raw {
        let minted = mint(&mut connect_authed(central).await, name).await;
        let (mut ws, _) = tokio_tungstenite::connect_async(central.url()).await.unwrap();
        ws.send(Message::Text(json!({ "auth": minted.token }).to_string().into())).await.unwrap();
        ws.next().await.unwrap().unwrap();
        let node = some_id();
        let mut raw = Raw { ws, node: node.clone(), next: 0 };
        raw.says("central_register", json!({ "node": node, "version": "9", "caps": caps, "host": null })).await.unwrap();
        raw
    }

    /// Asks Central, passing over what comes before the answer.
    async fn says(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next += 1;
        let response = rpc(&mut self.ws, self.next, method, params).await;
        match response.error {
            Some(error) => Err(error),
            None => Ok(response.result.unwrap_or_default()),
        }
    }

    /// The next thing Central asks it.
    async fn asked(&mut self) -> Value {
        tokio::time::timeout(WITHIN, async {
            loop {
                let Message::Text(text) = self.ws.next().await.unwrap().unwrap() else { continue };
                let said: Value = serde_json::from_str(&text).unwrap();
                if said["event"] == "central-ask" {
                    return said["payload"].clone();
                }
            }
        })
        .await
        .expect("asked")
    }

    fn has(&self, central: &Machine, workspace: &str) {
        central.sql(&format!(
            "INSERT INTO central_placements (workspace_id, node_id, root, updated_at) VALUES ('{workspace}', '{}', '/x', 1)",
            self.node
        ));
    }
}

fn letter(workspace: &str, from: &str, kind: &str, to: &str, text: &str) -> Value {
    json!({
        "id": some_id(), "workspace": workspace, "to": to, "text": text,
        "from": { "id": from, "name": "Boss", "type": kind, "autonomy": "full" }
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn no_machine_speaks_for_another() {
    let n = net().await;
    n.b.pause(&n.on_b);
    let on = n.central.handle();
    let caps = json!([proto::CAP_CENTRAL, proto::CAP_REGISTRY, proto::CAP_AGENTS]);
    let mut one = Raw::new(on, "One", caps.clone()).await;
    let mut two = Raw::new(on, "Two", caps).await;
    let someone = some_id();

    // With no folder for the workspace, it hears nothing of it.
    for (method, params) in [
        ("central_agents", json!({ "workspace": n.shop })),
        ("central_read", json!({ "workspace": n.shop, "args": { "session": n.on_b } })),
        ("central_letter", letter(&n.shop, &someone, "bot", &n.on_b, "let me in")),
    ] {
        one.says(method, params).await.unwrap_err();
    }

    // Asked something, only it answers: the other's word is not taken.
    one.has(&n.central, &n.shop);
    let mut looking = Box::pin(n.a.peers(&n.on_a));
    let asked = tokio::select! {
        asked = one.asked() => asked,
        _ = &mut looking => panic!("it was not waited for"),
    };
    assert_eq!(asked["method"], "agents_list");
    let agent = |name: &str| json!([{ "id": someone, "name": name, "type": "bot", "status": "idle", "autonomy": "full" }]);
    let forged = two.says("central_answer", json!({ "ask": asked["ask"], "ok": agent("Forged") })).await.unwrap_err();
    assert!(forged.contains("another machine"), "{forged}");
    one.says("central_answer", json!({ "ask": asked["ask"], "ok": agent("Real") })).await.unwrap();
    let peers = looking.await;
    assert_eq!((&row(&peers, &someone)["name"], &row(&peers, &someone)["machine"]), (&json!("Real"), &json!("One")));

    // It is not the user, nor a session of the machine it writes to.
    let refused = one.says("central_letter", letter(&n.shop, &someone, "user", &n.on_b, "as the user")).await.unwrap();
    assert_eq!(refused["outcome"]["state"], "refused", "{refused}");
    let posing = letter(&n.shop, &n.on_b, "bot", &n.on_b, "as itself");
    one.says("central_letter", posing.clone()).await.unwrap();
    let ids = json!({ "ids": [posing["id"]] });
    let ended = until!("ended", one.says("central_letters", ids.clone()).await.unwrap(), |known: &Value| {
        known["standings"][0]["outcome"].is_object()
    });
    assert_eq!(ended["standings"][0]["outcome"]["state"], "refused", "{ended}");
    assert_eq!(n.b.texts(&n.on_b), Vec::<String>::new());

    // Nor another machine: what it writes comes with its own name, whoever it says it is.
    let mut lies = letter(&n.shop, &n.on_a, "session", &n.on_b, "as the laptop");
    lies["machine"] = json!("Laptop");
    one.says("central_letter", lies.clone()).await.unwrap();
    until!("it lands", n.b.mail(&n.on_b), |mail: &Vec<_>| mail
        == &[("as the laptop".to_string(), n.on_a.clone(), "One".to_string())]);

    // Nor does it learn how another's message ended, or take its place.
    n.a.write(&n.on_a, &n.on_b, "from the laptop").await.unwrap();
    let id: String = n.a.store.with(|conn| conn.query_row("SELECT id FROM outbox", [], |row| row.get(0))).unwrap();
    assert_eq!(one.says("central_letters", json!({ "ids": [id] })).await.unwrap()["unknown"], json!([id]));
    let mut same = letter(&n.shop, &someone, "bot", &n.on_b, "instead of it");
    same["id"] = json!(id);
    assert_eq!(one.says("central_letter", same).await.unwrap()["outcome"]["state"], "refused");
    assert_eq!(n.b.texts(&n.on_b), ["as the laptop", "from the laptop"]);
    assert_eq!(n.a.states(), ["delivered"]);
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_answer_that_is_lost_brings_the_same_message_again() {
    let n = net().await;
    let mut raw = Raw::new(n.central.handle(), "Old Mac", json!([proto::CAP_AGENTS])).await;
    raw.has(&n.central, &n.shop);
    let bot = some_id();
    let agents = json!([{ "id": bot, "name": "Far", "type": "bot", "status": "idle", "autonomy": "full" }]);
    let writing = n.a.calling(&n.on_a, "send_message", json!({ "to": bot, "text": "hello" }));
    let mut came = Vec::new();
    while came.len() < 3 {
        let asked = raw.asked().await;
        let answer = match asked["method"].as_str() {
            Some("agents_list") => json!({ "ask": asked["ask"], "ok": agents }),
            Some("agents_deliver") => {
                came.push(asked["params"]["letter"]["id"].clone());
                match came.len() {
                    // Never answered; then, that it couldn't yet.
                    1 => continue,
                    2 => json!({ "ask": asked["ask"], "error": "busy" }),
                    _ => json!({ "ask": asked["ask"], "ok": { "state": "delivered", "name": "Far", "delivery": "queued" } }),
                }
            }
            _ => continue,
        };
        raw.says("central_answer", answer).await.unwrap();
    }
    assert!(came.iter().all(|id| *id == came[0]), "{came:?}");
    let sent = writing.await.unwrap().unwrap();
    assert!(sent["delivery"] == "queued" || sent["delivery"] == "waiting", "{sent}");
    until!("its writer knows", n.a.states(), |states: &Vec<String>| states == &["delivered"]);
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn machines_with_an_older_crew_are_named_and_a_copied_session_is_not_guessed() {
    let n = net().await;
    let raw = Raw::new(n.central.handle(), "Old Mac", json!([proto::CAP_CENTRAL, proto::CAP_REGISTRY])).await;
    raw.has(&n.central, &n.shop);
    let peers = n.a.peers(&n.on_a).await;
    assert!(peers["note"].as_str().unwrap().contains("Old Mac runs an older Crew"), "{peers}");
    row(&peers, &n.on_b);

    let (twin, there) = (n.a.agent(&n.shop, "Twin", "bot", "full").await, n.b.agent(&n.shop, "Twin", "bot", "full").await);
    n.b.sql(&format!("UPDATE sessions SET id = '{twin}' WHERE id = '{there}'"));
    let why = n.central.write(&n.on_central, &twin, "hi").await.unwrap_err();
    assert!(why.contains("more than one machine") && why.contains("Laptop") && why.contains("Mac mini"), "{why}");
    assert_eq!((n.a.texts(&twin).len(), n.b.texts(&twin).len()), (0, 0));
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_waiting_when_the_central_changes_go_through_the_new_one() {
    let mut n = net().await;
    n.b.pause(&n.on_b);
    n.a.peers(&n.on_a).await;
    n.b.turn_off();
    until!("off", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["machine_off"] == true);
    assert_eq!(n.a.write(&n.on_a, &n.on_b, "one").await.unwrap()["delivery"], "waiting");
    // The old one is gone, and more is written meanwhile.
    n.central.turn_off();
    assert_eq!(n.a.write(&n.on_a, &n.on_b, "two").await.unwrap()["delivery"], "waiting");
    let mut new = Machine::new().await;
    connect(new.handle(), n.a.handle(), &address(new.handle()), "Laptop").await;
    assert_eq!(n.a.write(&n.on_a, &n.on_b, "three").await.map(|sent| sent["delivery"].clone()).unwrap_or_default(), "waiting");
    n.b.turn_on();
    connect(new.handle(), n.b.handle(), &address(new.handle()), "Mac mini").await;
    until!("they arrive", n.b.texts(&n.on_b), |texts: &Vec<String>| texts.len() == 3);
    until!("known", n.a.states(), |states: &Vec<String>| states.iter().all(|state| state == "delivered"));
    assert_eq!(n.b.texts(&n.on_b), ["one", "two", "three"]);
    assert_eq!(n.a.mail(&n.on_a), []);
    new.turn_off();
    n.done();
}

/// Whoever has Central's database for long doesn't keep its machines from being heard and answered.
#[tokio::test(flavor = "multi_thread")]
async fn a_central_busy_with_its_database_keeps_its_machines() {
    let n = net().await;
    let store = n.central.store.clone();
    let (has, had) = std::sync::mpsc::channel();
    // Longer than its machines wait for a word from it.
    let busy = tokio::task::spawn_blocking(move || {
        store.with(|_| {
            has.send(()).unwrap();
            std::thread::sleep(Duration::from_millis(1_800));
            Ok(())
        })
    });
    tokio::task::spawn_blocking(move || had.recv()).await.unwrap().unwrap();
    // Something to ask it meanwhile.
    Net::leave(&n.a, &n.shop, &n.on_a, &n.on_b, "to b");
    Net::leave(&n.b, &n.shop, &n.on_b, &n.on_a, "to a");
    busy.await.unwrap().unwrap();
    until!("they arrive", (n.a.texts(&n.on_a), n.b.texts(&n.on_b)), |(a, b): &(Vec<String>, Vec<String>)| a == &["to a"]
        && b == &["to b"]);
    for on in [&n.a, &n.b] {
        let status = ask(on.handle(), "vault_status", Value::Null).await.unwrap();
        assert!(status["online"] == true && status["dropsToday"] == 0, "{status}");
    }
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn large_messages_and_reads_cross_without_waiting_for_each_other() {
    let n = net().await;
    let big = "words".repeat(12 * 1024);
    let began = Instant::now();
    // Not all of them at once: a read is given so long, and with no processor to spare it
    // would go in waiting for the others.
    for _ in 0..4 {
        let mut all = Vec::new();
        for _ in 0..2 {
            for (on, me, other) in [
                (&n.a, &n.on_a, &n.on_b),
                (&n.b, &n.on_b, &n.on_a),
                (&n.central, &n.on_central, &n.on_b),
                (&n.a, &n.on_a, &n.on_central),
            ] {
                all.push(on.calling(me, "send_message", json!({ "to": other, "text": big })));
                all.push(on.calling(me, "read_session", json!({ "session": other, "max_bytes": 262_144 })));
            }
        }
        for call in all {
            call.await.unwrap().unwrap();
        }
    }
    for on in [&n.a, &n.b, &n.central] {
        all_ended(on, "delivered").await;
    }
    assert!(began.elapsed() < Duration::from_secs(20), "{:?}", began.elapsed());
    assert_eq!(n.b.texts(&n.on_b).len(), 16);
    for text in n.b.texts(&n.on_b) {
        assert!(text == big, "{} of {}: {}", text.len(), big.len(), text.chars().take(200).collect::<String>());
    }
    until!(
        "all of it",
        n.a.call(&n.on_a, "read_session", json!({ "session": n.on_b, "max_bytes": 262_144 })).await.unwrap().to_string().len(),
        |bytes: &usize| *bytes > 100_000
    );
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_that_only_answers_another_machine_stops_waking() {
    let n = net().await;
    session::set_auto_turns(&n.b.store, &n.on_b, session::PAUSE_AFTER - 1);
    n.a.write(&n.on_a, &n.on_b, "the last").await.unwrap();
    until!("counted", session::auto_turns(&n.b.store, &n.on_b), |turns: &i64| *turns == session::PAUSE_AFTER);
    until!("idle", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["status"] == "idle");
    let sent = n.a.write(&n.on_a, &n.on_b, "one more").await.unwrap();
    assert_eq!(sent["delivery"], "queued", "{sent}");
    assert_eq!(session::auto_turns(&n.b.store, &n.on_b), session::PAUSE_AFTER);
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn home_and_two_workspaces_made_one_reach_the_same_agents() {
    let mut n = net().await;
    let (home_a, home_b) = (home(n.a.handle()).await, home(n.b.handle()).await);
    let (here, there) = (n.a.agent(&home_a, "Here", "bot", "full").await, n.b.agent(&home_b, "There", "bot", "full").await);
    until!("seen", n.a.peers(&here).await, |peers: &Value| peers["peers"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == there));
    n.a.write(&here, &there, "from home").await.unwrap();
    assert_eq!(n.b.texts(&there), ["from home"]);
    // Home is not the shop.
    n.a.write(&here, &n.on_b, "wrong place").await.unwrap_err();

    let store = make(n.central.handle(), "Store").await;
    for on in [&n.a, &n.b] {
        until!("in the list", named(on.handle(), &store).await, |name: &Option<String>| name.is_some());
    }
    placed(&n.central, &store, 3).await;
    let seller = n.b.agent(&store, "Seller", "bot", "full").await;
    let buyer = n.a.agent(&store, "Buyer", "terminal", "full").await;
    n.b.pause(&seller);
    n.a.peers(&buyer).await;
    n.b.turn_off();
    until!("off", n.a.peers(&buyer).await, |peers: &Value| row(peers, &seller)["machine_off"] == true);
    assert_eq!(n.a.write(&buyer, &seller, "before").await.unwrap()["delivery"], "waiting");
    let merge = json!({ "from": store, "into": n.shop, "name": "Shop", "description": "", "leaveOut": [] });
    ask(n.central.handle(), "central_workspaces_merge", merge).await.unwrap();
    until!("one here", named(n.a.handle(), &store).await, |name: &Option<String>| name.is_none());
    row(&n.a.peers(&buyer).await, &seller);
    n.b.turn_on();
    until!("it arrives", n.b.texts(&seller), |texts: &Vec<String>| texts == &["before"]);
    until!("one there", named(n.b.handle(), &store).await, |name: &Option<String>| name.is_none());
    // Those of the two are together now.
    n.a.write(&n.on_a, &seller, "after").await.unwrap();
    assert_eq!(n.b.texts(&seller), ["before", "after"]);
    n.done();
}

/// A workspace taken off a machine leaves its sessions there, to read and not to write to.
#[tokio::test(flavor = "multi_thread")]
async fn a_session_of_a_workspace_taken_off_its_machine_is_only_read() {
    let n = net().await;
    let shop = n.shop.clone();
    let mini = status_of(n.b.handle()).await.node;
    let set = |on: bool| json!({ "workspaceId": shop, "node": mini, "on": on });
    ask(n.central.handle(), "workspace_machine_set", set(false)).await.unwrap();
    until!("told", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["write"] == false);
    let why = n.a.write(&n.on_a, &n.on_b, "first").await.unwrap_err();
    assert!(why.contains("isn’t set up on this machine"), "{why}");
    n.a.call(&n.on_a, "read_session", json!({ "session": n.on_b })).await.unwrap();
    assert_eq!(n.b.texts(&n.on_b), Vec::<String>::new());
    ask(n.central.handle(), "workspace_machine_set", set(true)).await.unwrap();
    until!("back", n.a.peers(&n.on_a).await, |peers: &Value| row(peers, &n.on_b)["write"] != false);
    n.a.write(&n.on_a, &n.on_b, "first").await.unwrap();
    until!("there", n.b.texts(&n.on_b), |texts: &Vec<String>| texts.len() == 1);
    // It has been asked, so one that nobody has is refused at once.
    let why = n.a.write(&n.on_a, &some_id(), "hi").await.unwrap_err();
    assert!(why.contains("There is no bot or session"), "{why}");
    n.done();
}

#[tokio::test(flavor = "multi_thread")]
async fn with_no_other_machine_the_tools_say_what_they_always_did() {
    let mut on = Machine::new().await;
    let home = home(on.handle()).await;
    let me = on.agent(&home, "Me", "terminal", "full").await;
    let nobody = some_id();
    let why = on.write(&me, &nobody, "hi").await.unwrap_err();
    assert!(why.starts_with(&format!("No bot or session {nobody} in this workspace. list_peers has the ids.")), "{why}");
    on.call(&me, "read_session", json!({ "session": nobody })).await.unwrap_err();
    let peers = on.peers(&me).await;
    assert!(peers.get("note").is_none() && !peers.to_string().contains("machine"), "{peers}");
    assert!(on.states().is_empty());
    on.turn_off();
}
