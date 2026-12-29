//! Who may use the user's browser, over the wire: sessions call the tools
//! over the bridge as their CLIs do, and a fake window (registered as the
//! browser host) shows the user's tabs, sees the access requests and answers
//! them as the user would. No Chrome needed, except for the own-tab half of
//! the turn-end test.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::time::Duration;

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::pty::PtyHost;
use crew_core::store::Store;
use crewd::{serve, Config, Handle};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

const DECLINED: &str = "Declined by the user. Don't ask again unless they ask you to. Your own browser still works: open_tab without browser \"user\".";
/// What the call that waited hears with a yes, for a grant of `GRANT_MS` (30 minutes) and one under a minute.
const GRANTED: &str = "Granted; lapses after 30 minutes unused. Covers sessions you start.";
const GRANTED_SHORT: &str = "Granted; lapses after under a minute unused. Covers sessions you start.";
const NO_ANSWER: &str = "The user has not answered yet: your request to use their browser is still on their screen. Call this tool again, the same way, to keep waiting for their answer; do nothing else until then.";
const CANCELLED: &str = "Your turn ended before the user answered, so the request to use their browser was withdrawn.";
const OFF: &str = "The user's browser is off for this workspace. Use your own browser: open_tab without browser \"user\".";
const STOPPED: &str = "The user took this tab back and stopped you. Do not use their browser again unless they ask.";
const IN_CONTROL: &str = "The user has control of this tab. Wait until they hand it back; reading it (browser_snapshot, browser_screenshot, browser_activity) still works.";

struct Daemon {
    handle: Handle,
    bridge: Bridge,
    store: Store,
    workspace: String,
    dir: std::path::PathBuf,
}

impl Drop for Daemon {
    fn drop(&mut self) {
        self.handle.shutdown();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn daemon(name: &str) -> Daemon {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|at| at.subsec_nanos()).unwrap_or(0);
    // Short: the bridge's socket path has to fit in SUN_LEN.
    let dir = crew_core::test_dir::root().join(format!("cua-{name}-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("dir");
    let pty = PtyHost::new();
    let store = Store::open(dir.join("crew.sqlite3")).expect("store");
    let bridge = Bridge::start(dir.clone()).expect("bridge");
    let handle = serve(Config {
        processes: crew_core::process::ProcessHost::new(store.clone(), pty.clone(), &dir),
        pty,
        store: store.clone(),
        agents: AgentHost::new(),
        bridge: bridge.clone(),
        vault: None,
    })
    .expect("serve");
    let workspace = crew_core::workspace::create(&store, "Shop".into(), dir.display().to_string()).expect("workspace").id;
    Daemon { handle, bridge, store, workspace, dir }
}

impl Daemon {
    fn session(&self, name: &str) -> (String, String) {
        self.session_with(name, "full")
    }

    fn session_with(&self, name: &str, autonomy: &str) -> (String, String) {
        let session = crew_core::session::create(
            &self.store,
            self.workspace.clone(),
            "terminal".into(),
            name.into(),
            "claude".into(),
            String::new(),
            String::new(),
            autonomy.into(),
        )
        .expect("session");
        (session.id.clone(), self.bridge.mint(&session.id))
    }

    fn child(&self, parent: &str, name: &str) -> (String, String) {
        self.child_with(parent, name, "full")
    }

    fn child_with(&self, parent: &str, name: &str, autonomy: &str) -> (String, String) {
        let session = crew_core::session::create_child(
            &self.store,
            self.workspace.clone(),
            name.into(),
            "claude".into(),
            String::new(),
            autonomy.into(),
            None,
            Some(parent.into()),
        )
        .expect("child");
        (session.id.clone(), self.bridge.mint(&session.id))
    }

    fn setting(&self, key: &str, value: &str) {
        crew_core::settings::set(&self.store, key, Some(value), crew_core::settings::GLOBAL).expect("setting");
    }

    /// A tool call from a session's CLI, off the async runtime: it may wait on the user.
    async fn call(&self, token: &str, tool: &str, args: Value) -> Result<String, String> {
        let (socket, token, tool) = (self.bridge.socket_path(), token.to_string(), tool.to_string());
        tokio::task::spawn_blocking(move || call(&socket, &token, &tool, args)).await.expect("join")
    }
}

fn call(socket: &str, token: &str, tool: &str, args: Value) -> Result<String, String> {
    let mut stream = UnixStream::connect(socket).expect("bridge");
    let request = json!({ "token": token, "method": "tools/call", "params": { "name": tool, "arguments": args } });
    writeln!(stream, "{request}").expect("write");
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).expect("read");
    let reply: Value = serde_json::from_str(&line).expect("json");
    let result = reply.get("result").unwrap_or_else(|| panic!("{reply}"));
    let text: Vec<&str> = result["content"].as_array().into_iter().flatten().filter_map(|b| b["text"].as_str()).collect();
    let text = text.join("\n");
    // A refusal carries the arguments the tool takes on a line of its own.
    let first = text.lines().next().unwrap_or_default().to_string();
    if result["isError"] == true {
        Err(first)
    } else {
        Ok(text)
    }
}

/// The window: it shows `browser:a` in the workspace's strip, is the browser
/// host (answering each call with the tool's name), and hears every
/// `browser-access` and `browser-leases` the daemon announces.
struct Window {
    out: mpsc::UnboundedSender<Message>,
    access: mpsc::UnboundedReceiver<Value>,
    leases: mpsc::UnboundedReceiver<Value>,
    calls: mpsc::UnboundedReceiver<Value>,
    replies: mpsc::UnboundedReceiver<Value>,
    others: mpsc::UnboundedReceiver<Value>,
    next: u64,
}

impl Window {
    async fn open(handle: &Handle, workspace: &str) -> Self {
        let (ws, _) = connect_async(handle.url()).await.expect("connect");
        let (mut sink, mut source) = ws.split();
        let (out, mut outgoing) = mpsc::unbounded_channel::<Message>();
        tokio::spawn(async move {
            while let Some(message) = outgoing.recv().await {
                if sink.send(message).await.is_err() {
                    break;
                }
            }
        });
        let (access_tx, access) = mpsc::unbounded_channel();
        let (leases_tx, leases) = mpsc::unbounded_channel();
        let (calls_tx, calls) = mpsc::unbounded_channel();
        let (replies_tx, replies) = mpsc::unbounded_channel();
        let (others_tx, others) = mpsc::unbounded_channel();
        let answer = out.clone();
        tokio::spawn(async move {
            while let Some(Ok(message)) = source.next().await {
                let Message::Text(text) = message else { continue };
                let value: Value = serde_json::from_str(&text).expect("json");
                match value["event"].as_str() {
                    // A wait the window never answers: what a stop has to end.
                    Some("browser-call") if value["payload"]["tool"] == "browser_wait_for" => {
                        let _ = calls_tx.send(value["payload"].clone());
                    }
                    Some("browser-call") => {
                        let call = value["payload"].clone();
                        let result = json!([{ "type": "text", "text": call["tool"] }]);
                        let reply = json!({ "id": 9000 + call["callId"].as_u64().unwrap_or(0), "method": "browser_result",
                                            "params": { "callId": call["callId"], "ok": true, "result": result } });
                        let _ = answer.send(Message::Text(reply.to_string().into()));
                        let _ = calls_tx.send(call);
                    }
                    Some("browser-access") => {
                        let _ = access_tx.send(value["payload"].clone());
                    }
                    Some("browser-leases") => {
                        let _ = leases_tx.send(value["payload"].clone());
                    }
                    _ if value.get("ok").is_some() && value["id"].as_u64().is_some_and(|id| id < 9000) => {
                        let _ = replies_tx.send(value);
                    }
                    Some(_) => {
                        let _ = others_tx.send(value);
                    }
                    _ => {}
                }
            }
        });
        out.send(Message::Text(json!({ "auth": handle.token() }).to_string().into())).expect("auth");
        let mut window = Window { out, access, leases, calls, replies, others, next: 1 };
        let strip =
            json!({ "tabs": [{ "id": "browser:a", "kind": "browser", "url": "http://localhost:5173/", "title": "App" }] });
        window.request("state_set", json!({ "key": format!("tabs:{workspace}"), "value": strip.to_string() })).await;
        window.request("browser_host_register", json!({})).await;
        window
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next;
        self.next += 1;
        let message = json!({ "id": id, "method": method, "params": params });
        self.out.send(Message::Text(message.to_string().into())).expect("send");
        loop {
            let reply = tokio::time::timeout(Duration::from_secs(10), self.replies.recv()).await.expect("reply").expect("open");
            if reply["id"] == id {
                assert_eq!(reply["ok"], true, "{method}: {reply}");
                return reply["result"].clone();
            }
        }
    }

    /// The next request the daemon announces as pending.
    async fn asked(&mut self) -> Value {
        loop {
            let all = tokio::time::timeout(Duration::from_secs(10), self.access.recv()).await.expect("asked").expect("open");
            if let Some(request) = all["requests"].as_array().and_then(|requests| requests.first()) {
                return request.clone();
            }
        }
    }

    /// The newest list's request from `session`, once there is one.
    async fn asked_for_session(&mut self, session: &str) -> Value {
        loop {
            let all = tokio::time::timeout(Duration::from_secs(10), self.access.recv()).await.expect("asked").expect("open");
            let requests = all["requests"].as_array().cloned().unwrap_or_default();
            if let Some(request) = requests.into_iter().find(|request| request["sessionId"] == session) {
                return request;
            }
        }
    }

    /// The request for `url`, among any others on the user's screen.
    async fn asked_for(&mut self, url: &str) -> Value {
        loop {
            let all = tokio::time::timeout(Duration::from_secs(10), self.access.recv()).await.expect("asked").expect("open");
            let requests = all["requests"].as_array().cloned().unwrap_or_default();
            if let Some(request) = requests.into_iter().find(|request| request["url"] == url) {
                return request;
            }
        }
    }

    async fn answer(&mut self, request: &Value, allow: bool) {
        self.request("browser_access_answer", json!({ "requestId": request["id"], "allow": allow })).await;
    }

    /// Whether answering `request` was refused, as one no longer waiting is.
    async fn answer_fails(&mut self, request: &Value) -> bool {
        let id = self.next;
        self.next += 1;
        let params = json!({ "requestId": request["id"], "allow": true });
        let message = json!({ "id": id, "method": "browser_access_answer", "params": params });
        self.out.send(Message::Text(message.to_string().into())).expect("send");
        loop {
            let reply = tokio::time::timeout(Duration::from_secs(10), self.replies.recv()).await.expect("reply").expect("open");
            if reply["id"] == id {
                return reply["ok"] != true;
            }
        }
    }

    /// No request was announced for a moment.
    async fn not_asked(&mut self) {
        while let Ok(Some(all)) = tokio::time::timeout(Duration::from_millis(300), self.access.recv()).await {
            assert_eq!(all["requests"], json!([]), "asked: {all}");
        }
    }

    fn drain_calls(&mut self) -> Vec<Value> {
        let mut seen = Vec::new();
        while let Ok(call) = self.calls.try_recv() {
            seen.push(call);
        }
        seen
    }
}

fn snapshot() -> Value {
    json!({ "tab": "browser:a" })
}

#[tokio::test(flavor = "multi_thread")]
async fn asking_once_grants_a_while_and_a_subagent_rides_its_parents_grant() {
    let daemon = daemon("grant");
    daemon.handle.browser().access().set_grant(Duration::from_millis(1500));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");

    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = window.asked().await;
    assert_eq!((request["sessionId"].as_str(), request["sessionName"].as_str()), (Some(ada_id.as_str()), Some("Ada")));
    assert_eq!((request["tab"].as_str(), request["url"].as_str()), (Some("browser:a"), Some("http://localhost:5173/")));
    assert_eq!(request["workspaceId"], daemon.workspace.as_str());
    window.answer(&request, true).await;
    assert_eq!(asking.await.expect("join"), Ok(format!("browser_snapshot\n{GRANTED_SHORT}")));
    let listed = window.request("browser_access_list", json!({})).await;
    assert_eq!(listed["grants"][0]["sessionId"], ada_id.as_str());

    // Granted: no asking, and each use renews it past its first expiry, without telling it again.
    for _ in 0..3 {
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert_eq!(daemon.call(&ada, "browser_snapshot", snapshot()).await, Ok("browser_snapshot".into()));
    }
    window.not_asked().await;
    // A subagent of Ada's rides her grant.
    let (_, helper) = daemon.child(&ada_id, "Helper");
    daemon.call(&ada, "release_tab", json!({})).await.expect("release");
    assert_eq!(daemon.call(&helper, "browser_snapshot", snapshot()).await, Ok("browser_snapshot".into()), "rides it, untold");
    window.not_asked().await;
    daemon.call(&helper, "release_tab", json!({})).await.expect("release");

    // Unused, it runs out, and the next call asks again.
    tokio::time::sleep(Duration::from_millis(1700)).await;
    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = window.asked().await;
    window.answer(&request, false).await;
    assert_eq!(asking.await.expect("join"), Err(DECLINED.into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_no_answers_one_request_and_silence_is_not_a_no() {
    let daemon = daemon("deny");
    daemon.handle.browser().access().set_grant(Duration::from_secs(60));
    daemon.handle.browser().access().set_call_wait(Duration::from_millis(800));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    let (bob_id, bob) = daemon.session("Bob");

    // Nobody answers Bob: his call says to call again, and his request stays up.
    assert_eq!(daemon.call(&bob, "browser_snapshot", snapshot()).await, Err(NO_ANSWER.into()));
    let bobs = window.asked().await;

    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || {
            call(&socket, &token, "open_tab", json!({ "url": "http://localhost:5173/x", "browser": "user" }))
        })
    };
    // Bob's request is still up: Ada's comes beside it.
    let request = window.asked_for("http://localhost:5173/x").await;
    assert!(request.get("tab").is_none(), "{request}");
    window.answer(&request, false).await;
    assert_eq!(asking.await.expect("join"), Err(DECLINED.into()));
    let listed = window.request("browser_access_list", json!({})).await;
    let ids: Vec<&Value> = listed["requests"].as_array().map(|all| all.iter().map(|r| &r["id"]).collect()).unwrap_or_default();
    assert_eq!(ids, [&bobs["id"]], "only Bob's request, still unanswered, is up");

    // A no is not remembered: asking again asks the user again.
    let again = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = loop {
        let request = window.asked_for_session(&ada_id).await;
        if request["id"] != listed["requests"][0]["id"] && request["url"] == "http://localhost:5173/" {
            break request;
        }
    };
    window.answer(&request, false).await;
    assert_eq!(again.await.expect("join"), Err(DECLINED.into()));

    // A no that comes after Bob's call gave up is his next call's answer, once; the one after asks again.
    window.answer(&bobs, false).await;
    assert_eq!(daemon.call(&bob, "browser_snapshot", snapshot()).await, Err(DECLINED.into()));
    assert_eq!(daemon.call(&bob, "browser_snapshot", snapshot()).await, Err(NO_ANSWER.into()));
    let listed = window.request("browser_access_list", json!({})).await;
    let up: Vec<&Value> = listed["requests"].as_array().map(|all| all.iter().collect()).unwrap_or_default();
    assert!(up.len() == 1 && up[0]["sessionId"] == bob_id.as_str() && up[0]["id"] != bobs["id"], "a new request: {listed}");
    assert!(window.drain_calls().is_empty(), "nothing reached the user's browser");
}

#[tokio::test(flavor = "multi_thread")]
async fn always_never_and_the_user_himself() {
    let daemon = daemon("modes");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (_, ada) = daemon.session("Ada");

    daemon.setting("browser.user_access", "always");
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("no asking");
    window.not_asked().await;
    daemon.call(&ada, "release_tab", json!({})).await.expect("release");

    // An old per-workspace value is ignored: only the global setting counts.
    daemon.setting(&format!("browser.user_access.{}", daemon.workspace), "always");
    daemon.setting("browser.user_access", "never");
    assert_eq!(daemon.call(&ada, "browser_snapshot", snapshot()).await, Err(OFF.into()));
    assert_eq!(
        daemon.call(&ada, "open_tab", json!({ "url": "http://localhost:5173/", "browser": "user" })).await,
        Err(OFF.into())
    );
    let listed = daemon.call(&ada, "list_tabs", json!({})).await.expect("list");
    assert!(!listed.contains("browser:a"), "{listed}");

    // The user, through the window or `crew --as-user`, needs no grant.
    let out = window
        .request("browser_tool", json!({ "workspaceId": daemon.workspace, "tool": "browser_snapshot", "args": snapshot() }))
        .await;
    assert_eq!(out[0]["text"], "browser_snapshot");
    window.not_asked().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_a_session_bars_it_until_its_next_turn() {
    let daemon = daemon("stop");
    daemon.setting("browser.user_access", "always");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("drives it");
    // "Take back" is a stop.
    window.request("browser_lease_release", json!({ "tab": "browser:a" })).await;
    assert_eq!(daemon.call(&ada, "browser_snapshot", snapshot()).await, Err(STOPPED.into()));
    assert_eq!(
        daemon.call(&ada, "browser_act", json!({ "tab": "browser:a", "action": "click", "uid": "1_1" })).await,
        Err(STOPPED.into())
    );
    let leases = window.request("browser_leases_list", json!({})).await;
    assert_eq!(leases["leases"], json!([]), "the stopped session holds nothing");
    // Nor any other of their tabs.
    let open = json!({ "url": "http://localhost:5173/", "browser": "user" });
    assert_eq!(daemon.call(&ada, "open_tab", open).await, Err(STOPPED.into()));
    // Another session may take it.
    let (_, bob) = daemon.session("Bob");
    daemon.call(&bob, "browser_snapshot", snapshot()).await.expect("bob");
    daemon.call(&bob, "release_tab", json!({})).await.expect("release");
    // Taking its leave back is a stop too, and its next turn starts anew.
    daemon.handle.set_session_status(&ada_id, "idle");
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("in its next turn");
    window.request("browser_grant_revoke", json!({ "sessionId": ada_id })).await;
    assert_eq!(daemon.call(&ada, "browser_snapshot", snapshot()).await, Err(STOPPED.into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_user_takes_control_and_hands_back() {
    let daemon = daemon("control");
    daemon.setting("browser.user_access", "always");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("drives it");

    assert_eq!(window.request("browser_tab_take_control", json!({ "tab": "browser:a" })).await, true);
    let leases = loop {
        let all = tokio::time::timeout(Duration::from_secs(5), window.leases.recv()).await.expect("leases").expect("open");
        if all["leases"][0]["userControl"] == true {
            break all;
        }
    };
    assert_eq!(leases["leases"][0]["browser"], "user");
    assert_eq!(leases["leases"][0]["sessionId"], ada_id.as_str());
    let act = json!({ "tab": "browser:a", "action": "click", "uid": "1_1" });
    assert_eq!(daemon.call(&ada, "browser_act", act.clone()).await, Err(IN_CONTROL.into()));
    assert_eq!(
        daemon.call(&ada, "browser_navigate", json!({ "tab": "browser:a", "url": "http://localhost:5173/b" })).await,
        Err(IN_CONTROL.into())
    );
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("reads still work");
    let (_, bob) = daemon.session("Bob");
    assert!(daemon
        .call(&bob, "browser_snapshot", snapshot())
        .await
        .expect_err("still Ada's")
        .starts_with("Tab browser:a is in use by Ada"));

    assert_eq!(window.request("browser_tab_hand_back", json!({ "tab": "browser:a" })).await, true);
    daemon.call(&ada, "browser_act", act).await.expect("hers again");
}

/// A turn that ends lets go of the user's tabs, not of the session's own browser's.
#[tokio::test(flavor = "multi_thread")]
async fn a_turn_ending_releases_only_the_users_tabs() {
    let daemon = daemon("turn");
    daemon.setting("browser.user_access", "always");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    let chrome = crew_core::agent_browser::find_chrome().is_some();
    assert!(chrome || std::env::var_os("CI").is_none(), "CI has no Google Chrome: install it, or set CREW_CHROME_PATH");
    daemon.handle.set_session_status(&ada_id, "working");
    daemon.call(&ada, "browser_snapshot", snapshot()).await.expect("user tab");
    if chrome {
        daemon.call(&ada, "open_tab", json!({ "url": "about:blank" })).await.expect_err("not a web url");
        daemon.call(&ada, "open_tab", json!({ "url": "http://127.0.0.1:9/" })).await.expect("own tab");
    }
    let held = |all: &Value| {
        all["leases"]
            .as_array()
            .map(|leases| leases.iter().map(|l| l["tab"].as_str().unwrap_or("").to_string()).collect::<Vec<_>>())
            .unwrap_or_default()
    };
    let before = held(&window.request("browser_leases_list", json!({})).await);
    assert!(before.contains(&"browser:a".to_string()), "{before:?}");

    daemon.handle.set_session_status(&ada_id, "idle");
    let after = held(&window.request("browser_leases_list", json!({})).await);
    assert!(!after.contains(&"browser:a".to_string()), "{after:?}");
    if chrome {
        assert!(after.iter().any(|tab| tab.starts_with("agent:")), "the own tab is still held: {after:?}");
    } else {
        let _ = writeln!(std::io::stderr(), "no Chrome: only the user's half of the turn-end test ran");
    }
}

/// Pending requests reach a window that connects after they were made.
#[tokio::test(flavor = "multi_thread")]
async fn a_window_that_connects_late_sees_the_pending_request() {
    let daemon = daemon("late");
    daemon.handle.browser().access().set_grant(Duration::from_secs(60));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (_, ada) = daemon.session("Ada");
    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = window.asked().await;
    let (late, _) = connect_async(daemon.handle.url()).await.expect("connect");
    let (mut sink, mut source) = late.split();
    sink.send(Message::Text(json!({ "auth": daemon.handle.token() }).to_string().into())).await.expect("auth");
    let seen = loop {
        let Some(Ok(Message::Text(text))) = tokio::time::timeout(Duration::from_secs(5), source.next()).await.expect("event")
        else {
            continue;
        };
        let value: Value = serde_json::from_str(&text).expect("json");
        if value["event"] == "browser-access" {
            break value["payload"].clone();
        }
    };
    assert_eq!(seen["requests"][0]["id"], request["id"]);
    window.answer(&request, true).await;
    asking.await.expect("join").expect("allowed");
}

/// The MCP shim gives up on a call at its budget plus a margin. A call that
/// waited on the user stops waiting before that, and an Allow that comes
/// later grants the next call: it never runs the one the agent gave up on.
#[tokio::test(flavor = "multi_thread")]
async fn a_late_allow_never_runs_the_stale_call() {
    let daemon = daemon("late-allow");
    let access = daemon.handle.browser().access().clone();
    access.set_grant(Duration::from_secs(60));
    access.set_call_wait(Duration::from_secs(1));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (_, ada) = daemon.session("Ada");
    let link = crew_core::mcp::Link::new(daemon.bridge.socket_path(), ada.clone(), None);
    let act = json!({ "name": "browser_act", "arguments": { "tab": "browser:a", "action": "click", "uid": "1_1" } });
    let started = std::time::Instant::now();
    let out = tokio::task::spawn_blocking(move || link.call("tools/call", act)).await.expect("join").expect("answered");
    assert!(started.elapsed() < Duration::from_secs(5), "it waited {:?}", started.elapsed());
    assert_eq!(out["isError"], true);
    assert_eq!(out["content"][0]["text"].as_str().unwrap_or("").lines().next(), Some(NO_ANSWER));
    // Still on the user's screen, and they allow it now.
    let request = window.asked().await;
    let listed = window.request("browser_access_list", json!({})).await;
    assert_eq!(listed["requests"][0]["id"], request["id"], "the request outlived the call");
    window.answer(&request, true).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(window.drain_calls().is_empty(), "the click the agent gave up on ran");
    // The next call uses the grant, with no new request, and is the one told of it.
    let told = daemon.call(&ada, "browser_snapshot", snapshot()).await;
    assert_eq!(told, Ok("browser_snapshot\nGranted; lapses after 1 minute unused. Covers sessions you start.".into()));
    let calls = window.drain_calls();
    assert_eq!(calls.iter().map(|call| call["tool"].as_str().unwrap_or("")).collect::<Vec<_>>(), ["browser_snapshot"]);
}

/// Only the user lets a session in. A parent passes on the leave it has and
/// none that it does not, whatever its autonomy: neither by a decision nor by
/// having started it.
#[tokio::test(flavor = "multi_thread")]
async fn a_parent_passes_on_only_the_leave_it_has() {
    for autonomy in ["full", "auto"] {
        let daemon = daemon(&format!("parent-{autonomy}"));
        daemon.handle.browser().access().set_call_wait(Duration::from_secs(20));
        let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
        let (ada_id, ada) = daemon.session_with("Ada", autonomy);
        let (helper_id, helper) = daemon.child_with(&ada_id, "Helper", autonomy);
        let (_, other) = daemon.child(&ada_id, "Other");
        let asking = |token: &str| {
            let (socket, token) = (daemon.bridge.socket_path(), token.to_string());
            tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
        };

        let hers = asking(&helper);
        let request = window.asked_for_session(&helper_id).await;
        assert!(request.get("parentId").is_none(), "it went to its parent: {request}");
        let letters = crew_core::mailbox::pending(&daemon.store, &ada_id).expect("letters");
        assert!(!letters.iter().any(|letter| letter.kind == "approval"), "{letters:?}");
        let refused = daemon.call(&ada, "send_message", json!({ "to": helper_id, "decision": "allow" })).await;
        assert!(refused.as_ref().is_err_and(|e| e.contains("only the user gives")), "{refused:?}");
        assert!(!hers.is_finished(), "nobody has answered yet");
        window.answer(&request, true).await;
        assert_eq!(hers.await.expect("join"), Ok(format!("browser_snapshot\n{GRANTED}")));
        daemon.call(&helper, "release_tab", json!({})).await.expect("release");

        // The helper's is not Ada's. Ada's own is for all she starts.
        let hers = asking(&ada);
        let request = window.asked_for_session(&ada_id).await;
        window.answer(&request, true).await;
        hers.await.expect("join").expect("hers");
        daemon.call(&ada, "release_tab", json!({})).await.expect("release");
        assert_eq!(daemon.call(&other, "browser_snapshot", snapshot()).await, Ok("browser_snapshot".into()));
        window.not_asked().await;
    }
}

/// The user is asked in the chat at the top, however deep the subagent, and
/// the yes is still only the one's who asked.
#[tokio::test(flavor = "multi_thread")]
async fn a_subagent_asks_in_the_chat_at_the_top_and_only_it_gets_the_leave() {
    let daemon = daemon("asked-in");
    daemon.handle.browser().access().set_call_wait(Duration::from_secs(20));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    let (mid_id, mid) = daemon.child(&ada_id, "Middle");
    let (leaf_id, leaf) = daemon.child(&mid_id, "Leaf");
    let (other_id, other) = daemon.child(&ada_id, "Other");
    let asking = |token: &str| {
        let (socket, token) = (daemon.bridge.socket_path(), token.to_string());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let access = daemon.handle.browser().access().clone();
    let its = asking(&leaf);
    let request = window.asked_for_session(&leaf_id).await;
    assert_eq!(request["askedIn"], ada_id.as_str(), "{request}");
    assert!(access.asked_in(&ada_id) && !access.asked_in(&leaf_id) && !access.asked_in(&mid_id));
    window.answer(&request, true).await;
    its.await.expect("join").expect("allowed");
    daemon.call(&leaf, "release_tab", json!({})).await.expect("release");
    for (id, token) in [(&mid_id, &mid), (&other_id, &other), (&ada_id, &ada)] {
        let its = asking(token);
        let request = window.asked_for_session(id).await;
        let shown = request.get("askedIn").and_then(Value::as_str);
        assert_eq!(shown, (id != &ada_id).then_some(ada_id.as_str()), "{request}");
        window.answer(&request, false).await;
        its.await.expect("join").expect_err("the leaf's leave covered it");
    }
    assert!(!access.asked_in(&ada_id));
}

/// A request waits as long as the turn that made it: when the turn ends,
/// it leaves the user's screen and the call waiting on it is let go.
#[tokio::test(flavor = "multi_thread")]
async fn a_turn_ending_withdraws_its_request() {
    let daemon = daemon("withdraw");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (ada_id, ada) = daemon.session("Ada");
    daemon.handle.set_session_status(&ada_id, "working");
    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = window.asked().await;
    // Waiting on the user is not the turn ending.
    daemon.handle.set_session_status(&ada_id, "needs-input");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!asking.is_finished(), "the call stopped waiting while the turn went on");
    daemon.handle.set_session_status(&ada_id, "idle");
    assert_eq!(asking.await.expect("join"), Err(CANCELLED.into()));
    let listed = window.request("browser_access_list", json!({})).await;
    assert_eq!(listed["requests"].as_array().map(Vec::len), Some(0), "{listed}");
    assert!(window.answer_fails(&request).await, "the withdrawn request still took an answer");
    assert!(window.drain_calls().is_empty(), "nothing reached the user's browser");
}

/// Without the user's leave, a session hears how many tabs they have, and not where.
#[tokio::test(flavor = "multi_thread")]
async fn without_a_grant_the_users_tabs_are_only_counted() {
    let daemon = daemon("count-only");
    daemon.handle.browser().access().set_grant(Duration::from_secs(60));
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let strip = json!({ "tabs": [{ "id": "browser:a", "kind": "browser", "url": "https://bank.example/accounts?id=7", "title": "My Bank" }] });
    window.request("state_set", json!({ "key": format!("tabs:{}", daemon.workspace), "value": strip.to_string() })).await;
    let (_, ada) = daemon.session("Ada");
    let listed = daemon.call(&ada, "list_tabs", json!({})).await.expect("list");
    assert!(listed.starts_with("The user has 1 tab here, on a site you may not see."), "{listed}");
    assert!(!listed.contains("bank") && !listed.contains("Bank") && !listed.contains("browser:a"), "{listed}");
    let asking = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || call(&socket, &token, "browser_snapshot", snapshot()))
    };
    let request = window.asked().await;
    window.answer(&request, true).await;
    asking.await.expect("join").expect("allowed");
    let listed = daemon.call(&ada, "list_tabs", json!({})).await.expect("list");
    assert!(listed.contains("My Bank") && listed.contains("https://bank.example/accounts?id=7"), "{listed}");
}

/// Stopping a session on a tab ends its call in flight there at once, and
/// tells the window to drop it.
#[tokio::test(flavor = "multi_thread")]
async fn a_stop_ends_the_call_in_flight() {
    let daemon = daemon("stop-flight");
    daemon.setting("browser.user_access", "always");
    let mut window = Window::open(&daemon.handle, &daemon.workspace).await;
    let (_, ada) = daemon.session("Ada");
    let waiting = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || {
            call(&socket, &token, "browser_wait_for", json!({ "tab": "browser:a", "text": "x", "timeout_s": 40 }))
        })
    };
    let sent = tokio::time::timeout(Duration::from_secs(5), window.calls.recv()).await.expect("call").expect("open");
    let stopped = std::time::Instant::now();
    window.request("browser_tab_stop", json!({ "tab": "browser:a" })).await;
    assert_eq!(waiting.await.expect("join"), Err(STOPPED.into()));
    assert!(stopped.elapsed() < Duration::from_secs(2), "{:?}", stopped.elapsed());
    let cancel = loop {
        let event = tokio::time::timeout(Duration::from_secs(5), window.others.recv()).await.expect("cancel").expect("open");
        if event["event"] == "browser-call-cancel" {
            break event["payload"].clone();
        }
    };
    assert_eq!(cancel, json!({ "callId": sent["callId"] }));
}
