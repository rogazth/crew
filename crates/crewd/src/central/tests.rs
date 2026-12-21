use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::process::ProcessHost;
use crew_core::pty::PtyHost;

use super::*;
use crate::tests::{connect_authed, rpc, test_dir, test_serve_bridged, Road, Ws};
use crate::{serve, Config, Handle};

const WITHIN: Duration = Duration::from_secs(5);

fn address(handle: &Handle) -> String {
    handle.url().trim_start_matches("ws://").trim_end_matches('/').to_string()
}

fn fresh_dir(name: &str) -> std::path::PathBuf {
    test_dir(&format!("central-{name}-{:x}", rand::random::<u32>()))
}

/// A daemon, and the store it runs on, to look at what it wrote.
fn daemon(name: &str) -> (Handle, Store) {
    let dir = fresh_dir(name);
    let pty = PtyHost::new();
    let store = Store::open(dir.join("crew.sqlite3")).expect("store");
    let handle = serve(Config {
        processes: ProcessHost::new(store.clone(), pty.clone(), &dir),
        pty,
        store: store.clone(),
        agents: AgentHost::new(),
        bridge: Bridge::start(dir).expect("bridge"),
        vault: None,
    })
    .expect("serve");
    (handle, store)
}

/// The next `node-status` that `wanted` takes, within the time a machine has to appear.
async fn status_that(window: &mut Ws, what: &str, wanted: impl Fn(&NodeStatus) -> bool) -> NodeStatus {
    let mut last = None;
    let found = tokio::time::timeout(WITHIN, async {
        while let Some(Ok(message)) = window.next().await {
            let Message::Text(text) = message else { continue };
            let value: Value = serde_json::from_str(text.as_ref()).unwrap();
            if value["event"] != "node-status" {
                continue;
            }
            let status: NodeStatus = serde_json::from_value(value["payload"].clone()).unwrap();
            if wanted(&status) {
                return Some(status);
            }
            last = Some(status);
        }
        None
    })
    .await;
    found.ok().flatten().unwrap_or_else(|| panic!("no status: {what}; the last was {last:?}"))
}

async fn mint(window: &mut Ws, name: &str) -> proto::VaultMinted {
    let minted = rpc(window, 1, "vault_mint", json!({ "name": name })).await;
    serde_json::from_value(minted.result.expect("minted")).unwrap()
}

async fn join(window: &mut Ws, address: &str, token: &str) {
    let join = json!({ "address": address, "token": token, "vaultName": "central" });
    assert!(rpc(window, 2, "vault_join", join).await.error.is_none());
}

async fn node_of(window: &mut Ws) -> String {
    let info = rpc(window, 3, "daemon_info", Value::Null).await.result.expect("info");
    info["nodeId"].as_str().expect("a node id").to_string()
}

fn last_seen(store: &Store, machine: &str) -> Option<i64> {
    machines::status(store, machine, true).unwrap().expect("its row").last_seen
}

/// Central, a window on it that hears events, another for requests, and a
/// machine that joined it through a road the test can cut.
struct Pair {
    central: Handle,
    store: Store,
    events: Ws,
    window: Ws,
    member: Handle,
    member_window: Ws,
    machine: proto::VaultMachine,
    road: Road,
}

async fn pair(name: &str) -> Pair {
    let (central, store) = daemon(&format!("{name}-a"));
    let (member, _) = test_serve_bridged(&fresh_dir(&format!("{name}-b")));
    let events = connect_authed(&central).await;
    let mut window = connect_authed(&central).await;
    let mut member_window = connect_authed(&member).await;
    let minted = mint(&mut window, "devbox").await;
    let road = Road::to(address(&central)).await;
    join(&mut member_window, &road.addr, &minted.token).await;
    Pair { central, store, events, window, member, member_window, machine: minted.machine, road }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_shows_online_moves_its_last_seen_and_goes_when_the_network_does() {
    let mut p = pair("status").await;
    let node = node_of(&mut p.member_window).await;
    let known = status_that(&mut p.events, "online and known", |s| s.online && s.node.is_some()).await;
    assert_eq!((known.machine_id.as_str(), known.name.as_str()), (p.machine.id.as_str(), "devbox"));
    assert_eq!((known.node.as_deref(), known.version.as_deref()), (Some(node.as_str()), Some(env!("CARGO_PKG_VERSION"))));

    let first = last_seen(&p.store, &p.machine.id).expect("seen");
    let began = Instant::now();
    while last_seen(&p.store, &p.machine.id).unwrap() <= first {
        assert!(began.elapsed() < WITHIN, "a machine that only pings is still heard from");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    // The route dies without a word: only silence says so.
    p.road.mute(true);
    p.road.close();
    let gone = status_that(&mut p.events, "offline", |s| !s.online).await;
    assert_eq!(gone.node.as_deref(), Some(node.as_str()));
    assert!(gone.last_seen.unwrap() >= first && gone.last_seen.unwrap() <= now_millis(), "{gone:?}");

    p.road.cut();
    p.road.mute(false);
    p.road.reopen();
    let back = status_that(&mut p.events, "back", |s| s.online).await;
    assert_eq!(back.node.as_deref(), Some(node.as_str()), "known from its first moment back");
    p.member.shutdown();
    p.central.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn revoking_a_machine_ends_what_it_has_open_at_once() {
    let mut p = pair("revoke").await;
    status_that(&mut p.events, "online", |s| s.online && s.node.is_some()).await;
    assert!(rpc(&mut p.window, 4, "vault_revoke", json!({ "machineId": p.machine.id })).await.error.is_none());
    let gone = status_that(&mut p.events, "offline", |s| !s.online).await;
    assert_eq!(gone.machine_id, p.machine.id);
    // The machine hears it too, with no call of its own.
    let began = Instant::now();
    loop {
        let status = rpc(&mut p.member_window, 5, "vault_status", Value::Null).await.result.unwrap();
        if status["online"] == false && status["refused"] == true {
            break;
        }
        assert!(began.elapsed() < WITHIN, "{status}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    p.member.shutdown();
    p.central.shutdown();
}

/// Someone copied a machine's data folder to another one: both say the same id.
#[tokio::test(flavor = "multi_thread")]
async fn a_copied_data_folder_takes_an_id_of_its_own() {
    let mut p = pair("copy").await;
    let first = status_that(&mut p.events, "the first", |s| s.online && s.node.is_some()).await.node.unwrap();
    let dir = fresh_dir("copy-c");
    {
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        store.with(|conn| crew_core::store::write_state(conn, "node:id", Some(&first))).unwrap();
    }
    let (copy, _) = test_serve_bridged(&dir);
    let mut copy_window = connect_authed(&copy).await;
    assert_eq!(node_of(&mut copy_window).await, first);
    let minted = mint(&mut p.window, "copy").await;
    join(&mut copy_window, &address(&p.central), &minted.token).await;
    let known = status_that(&mut p.events, "the copy", |s| s.machine_id == minted.machine.id && s.node.is_some()).await;
    assert_ne!(known.node.as_deref(), Some(first.as_str()));
    assert_eq!(known.node, Some(node_of(&mut copy_window).await), "it kept the new one");
    assert_eq!(node_of(&mut p.member_window).await, first, "the first kept its own");
    copy.shutdown();
    p.member.shutdown();
    p.central.shutdown();
}

/// Central's own data folder copied: it is a machine of its own, so the copy is told apart.
#[tokio::test(flavor = "multi_thread")]
async fn central_holds_its_own_id_and_lists_only_the_others() {
    let mut p = pair("self").await;
    let own = node_of(&mut p.window).await;
    status_that(&mut p.events, "online", |s| s.online && s.node.is_some()).await;
    let (kind, token): (String, Option<String>) = p
        .store
        .with(|conn| {
            conn.query_row("SELECT kind, token_hash FROM vault_machines WHERE node_id = ?1", [&own], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
        })
        .expect("its own row");
    assert_eq!((kind.as_str(), token), ("node", None));
    let status = rpc(&mut p.window, 6, "vault_status", Value::Null).await.result.unwrap();
    let names: Vec<_> = status["machines"].as_array().unwrap().iter().map(|m| m["name"].clone()).collect();
    assert_eq!(names, ["devbox"]);
    p.member.shutdown();
    p.central.shutdown();
}

/// A machine on an older Crew says nothing of itself: it works, and shows as connected.
#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_never_says_who_it_is_still_connects() {
    let (central, _) = daemon("old");
    let mut events = connect_authed(&central).await;
    let mut window = connect_authed(&central).await;
    let minted = mint(&mut window, "old").await;
    let (mut old, _) = connect_async(central.url()).await.unwrap();
    old.send(Message::Text(json!({ "auth": minted.token }).to_string().into())).await.unwrap();
    let Some(Ok(Message::Text(hello))) = old.next().await else { panic!("no hello") };
    assert!(answers_register(hello.as_ref()));
    assert!(rpc(&mut old, 7, "vault_config", Value::Null).await.error.is_none());
    let on = status_that(&mut events, "online", |s| s.online).await;
    assert_eq!((on.name.as_str(), on.node), ("old", None));
    let other = rpc(&mut old, 8, "central_push", Value::Null).await;
    assert_eq!(other.error.as_deref(), Some("central_push is not for this connection"));
    drop(old);
    status_that(&mut events, "offline", |s| !s.online).await;
    central.shutdown();
}

#[test]
fn only_a_vault_that_says_so_is_told_who_this_machine_is() {
    assert!(!answers_register(r#"{"event":"hello","payload":{"protocol":1,"version":"0.13.0","boot":"b"}}"#));
    assert!(!answers_register("not json"));
    assert!(answers_register(r#"{"event":"hello","payload":{"protocol":1,"version":"0.14.0","caps":["x","central-v1"]}}"#));
}

#[tokio::test]
async fn machines_connect_on_this_machine_or_its_tailnet_address_only() {
    for ok in ["127.0.0.1:0", "localhost:0", "[::1]:0", "100.64.0.1:4190", "100.127.255.254:4190", "[fd7a:115c:a1e0::1]:4190"] {
        assert!(listen_addresses(ok).await.is_ok(), "{ok}");
    }
    let open = [
        "0.0.0.0:4190",
        "[::]:4190",
        "8.8.8.8:4190",
        "192.168.1.20:4190",
        "10.0.0.4:4190",
        "100.63.255.255:4190",
        "100.128.0.1:4190",
        "[2001:db8::1]:4190",
        "[::ffff:8.8.8.8]:4190",
    ];
    for address in open {
        let refused = listen_addresses(address).await.unwrap_err();
        assert!(refused.contains(address) && refused.contains("Tailscale"), "{refused}");
    }
}

/// Refused, the listener it had stays, and the address is not kept for the next start.
#[tokio::test(flavor = "multi_thread")]
async fn a_refused_address_changes_nothing() {
    let (daemon, _) = test_serve_bridged(&fresh_dir("listen"));
    let mut window = connect_authed(&daemon).await;
    assert!(rpc(&mut window, 9, "vault_listen", json!({ "address": "127.0.0.1:0" })).await.error.is_none());
    assert!(rpc(&mut window, 10, "vault_listen", json!({ "address": "0.0.0.0:0" })).await.error.is_some());
    let status = rpc(&mut window, 11, "vault_status", Value::Null).await.result.unwrap();
    assert_eq!(status["listening"], "127.0.0.1:0");
    daemon.shutdown();
}
