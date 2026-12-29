use std::pin::Pin;
use std::task::{Context, Poll};

use futures_util::{SinkExt, StreamExt};
use tokio::io::AsyncWriteExt;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::process::ProcessHost;
use crew_core::pty::PtyHost;

use super::*;
use crate::crossed::{Counted, Crossed};
use crate::tests::{connect_authed, rpc, test_dir, test_serve_bridged, Road, Ws};
use crate::{serve, Config, Handle};

pub(super) const WITHIN: Duration = Duration::from_secs(5);

pub(super) fn address(handle: &Handle) -> String {
    handle.url().trim_start_matches("ws://").trim_end_matches('/').to_string()
}

fn fresh_dir(name: &str) -> std::path::PathBuf {
    test_dir(&format!("central-{name}-{:x}", rand::random::<u32>()))
}

/// A daemon, and the store it runs on, to look at what it wrote.
pub(super) fn daemon(name: &str) -> (Handle, Store) {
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

pub(super) async fn mint(window: &mut Ws, name: &str) -> proto::VaultMinted {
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
    token: String,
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
    Pair { central, store, events, window, member, member_window, machine: minted.machine, token: minted.token, road }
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

/// A socket whose network died: it takes `takes` messages, and then nothing,
/// with no error. It never closes either.
struct DeadAfter {
    takes: usize,
}

impl futures_util::Sink<Message> for DeadAfter {
    type Error = ();
    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), ()>> {
        if self.takes > 0 {
            Poll::Ready(Ok(()))
        } else {
            Poll::Pending
        }
    }
    fn start_send(mut self: Pin<&mut Self>, _: Message) -> Result<(), ()> {
        self.takes -= 1;
        Ok(())
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), ()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), ()>> {
        Poll::Pending
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_socket_that_takes_nothing_more_doesnt_keep_a_machine_online() {
    let store = Store::open(fresh_dir("stuck").join("crew.sqlite3")).unwrap();
    let grants = Arc::new(crew_core::connectors::vault::MemoryVault::default());
    let connectors = crew_core::connectors::flow::Connectors::new(store.clone(), grants, Arc::new(|| {})).unwrap();
    let (_changed, changes) = watch::channel(0);
    let host = crate::vault::VaultHost::new(store, connectors, None, changes);
    let (tell, mut told) = tokio::sync::mpsc::unbounded_channel();
    host.central().set_listener(move |status| {
        let _ = tell.send(status.online);
    });
    let (machine, _) = host.mint("devbox").map(|minted| (minted.machine, minted.token)).unwrap();
    let ask = Message::Text(json!({ "id": 1, "method": "vault_session", "params": null }).to_string().into());

    // Its answer is stuck on the way: the hello was the last thing it took.
    let source = futures_util::stream::iter([Ok(ask)]).chain(futures_util::stream::pending());
    let stuck = tokio::spawn(host.clone().serve_peer(machine.clone(), DeadAfter { takes: 1 }, source, Crossed::new()));
    assert_eq!(told.recv().await, Some(true));
    let left = tokio::time::timeout(WITHIN, told.recv()).await;
    assert_eq!(left, Ok(Some(false)), "given up like one that went silent");
    assert!(tokio::time::timeout(WITHIN, stuck).await.is_ok(), "the connection ends");

    // It left, and only the goodbye is stuck: offline before that is given up.
    let closing =
        tokio::spawn(host.clone().serve_peer(machine, DeadAfter { takes: 1 }, futures_util::stream::empty(), Crossed::new()));
    assert_eq!(told.recv().await, Some(true));
    assert_eq!(tokio::time::timeout(WITHIN, told.recv()).await, Ok(Some(false)));
    assert!(!closing.is_finished(), "told before the socket closed");
    assert!(tokio::time::timeout(WITHIN, closing).await.is_ok(), "the connection ends");
}

/// A machine that pings and then sends something large is heard while it comes in, though it is no message yet.
#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_sends_something_large_is_not_silent_meanwhile() {
    let store = Store::open(fresh_dir("large").join("crew.sqlite3")).unwrap();
    let grants = Arc::new(crew_core::connectors::vault::MemoryVault::default());
    let connectors = crew_core::connectors::flow::Connectors::new(store.clone(), grants, Arc::new(|| {})).unwrap();
    let (_changed, changes) = watch::channel(0);
    let host = crate::vault::VaultHost::new(store, connectors, None, changes);
    let (machine, _) = host.mint("devbox").map(|minted| (minted.machine, minted.token)).unwrap();
    let (near, mut far) = tokio::io::duplex(64);
    let mut near = Counted::new(near);
    let crossed = near.crossed();
    tokio::spawn(async move { tokio::io::copy(&mut near, &mut tokio::io::sink()).await });
    let source = futures_util::stream::iter([Ok(Message::Ping(Vec::new().into()))]).chain(futures_util::stream::pending());
    let sink = futures_util::sink::drain().sink_map_err(|_| ());
    let served = tokio::spawn(host.serve_peer(machine, sink, source, crossed));
    // Longer than a silence may last.
    for _ in 0..25 {
        far.write_all(b"a").await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!served.is_finished(), "it was given up while something came in");
    }
    assert!(tokio::time::timeout(WITHIN, served).await.is_ok(), "nothing more came: it is given up");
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

/// A data folder copied with its connection in it: the copy says the same token and the same id.
#[tokio::test(flavor = "multi_thread")]
async fn a_copy_with_the_same_token_is_let_go_and_the_first_stays() {
    let mut p = pair("token").await;
    let first = status_that(&mut p.events, "the first", |s| s.online && s.node.is_some()).await.node.unwrap();
    let dir = fresh_dir("token-c");
    {
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        store.with(|conn| crew_core::store::write_state(conn, "node:id", Some(&first))).unwrap();
    }
    let (copy, _) = test_serve_bridged(&dir);
    let mut copy_window = connect_authed(&copy).await;
    join(&mut copy_window, &address(&p.central), &p.token).await;
    let began = Instant::now();
    loop {
        let status = rpc(&mut copy_window, 5, "vault_status", Value::Null).await.result.unwrap();
        if status["refused"] == true {
            assert_eq!((&status["online"], &status["lastDrop"]), (&json!(false), &json!("copy")), "{status}");
            break;
        }
        assert!(began.elapsed() < WITHIN, "{status}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let status = rpc(&mut p.member_window, 6, "vault_status", Value::Null).await.result.unwrap();
    assert_eq!((&status["online"], &status["dropsToday"]), (&json!(true), &json!(0)), "the first never dropped: {status}");

    // Connected again, it comes with a token of its own, and takes an id of its own.
    let minted = mint(&mut p.window, "copy").await;
    join(&mut copy_window, &address(&p.central), &minted.token).await;
    let known = status_that(&mut p.events, "the copy", |s| s.machine_id == minted.machine.id && s.node.is_some()).await;
    assert_ne!(known.node, Some(first));
    copy.shutdown();
    p.member.shutdown();
    p.central.shutdown();
}

/// Its old row still here, the machine is the same one: it keeps its id, and the old row goes.
#[tokio::test(flavor = "multi_thread")]
async fn a_machine_added_again_under_another_name_is_still_itself() {
    if machines::host(&daemon("again-host").1).is_none() {
        return; // A computer with no id of its own can't tell.
    }
    let mut p = pair("again").await;
    let node = status_that(&mut p.events, "the first time", |s| s.online && s.node.is_some()).await.node.unwrap();
    let minted = mint(&mut p.window, "studio").await;
    join(&mut p.member_window, &p.road.addr, &minted.token).await;
    let again = status_that(&mut p.events, "again", |s| s.machine_id == minted.machine.id && s.node.is_some()).await;
    assert_eq!((again.node.as_deref(), again.name.as_str()), (Some(node.as_str()), "studio"));
    assert_eq!(node_of(&mut p.member_window).await, node);
    let status = rpc(&mut p.window, 6, "vault_status", Value::Null).await.result.unwrap();
    let names: Vec<_> = status["machines"].as_array().unwrap().iter().map(|m| m["name"].clone()).collect();
    assert_eq!(names, ["studio"]);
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
    assert!(says_it_can(hello.as_ref(), proto::CAP_CENTRAL));
    assert!(rpc(&mut old, 7, "vault_config", Value::Null).await.error.is_none());
    let on = status_that(&mut events, "online", |s| s.online).await;
    assert_eq!((on.name.as_str(), on.node), ("old", None));
    let other = rpc(&mut old, 8, "central_push", Value::Null).await;
    assert_eq!(other.error.as_deref(), Some("forbidden"));
    drop(old);
    status_that(&mut events, "offline", |s| !s.online).await;
    central.shutdown();
}

#[test]
fn only_a_vault_that_says_so_is_told_who_this_machine_is() {
    assert!(!says_it_can(r#"{"event":"hello","payload":{"protocol":1,"version":"0.13.0","boot":"b"}}"#, proto::CAP_CENTRAL));
    assert!(!says_it_can("not json", proto::CAP_CENTRAL));
    assert!(says_it_can(
        r#"{"event":"hello","payload":{"protocol":1,"version":"0.14.0","caps":["x","central-v1"]}}"#,
        proto::CAP_CENTRAL
    ));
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

/// The window asks each time a machine comes online: refused the second time, no other machine could join.
#[tokio::test(flavor = "multi_thread")]
async fn asked_again_for_the_address_it_listens_on_it_stays_there() {
    let (daemon, _) = test_serve_bridged(&fresh_dir("listen-again"));
    let mut window = connect_authed(&daemon).await;
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().to_string();
    for id in 9..12 {
        let answer = rpc(&mut window, id, "vault_listen", json!({ "address": free })).await;
        assert!(answer.error.is_none(), "{:?}", answer.error);
        assert!(tokio::net::TcpStream::connect(&free).await.is_ok(), "machines reach it");
    }
    daemon.shutdown();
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
