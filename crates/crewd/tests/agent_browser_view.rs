//! The user looking at the agents' own browser: its tabs and a preview of
//! one, closing a tab to stop an agent, and moving a page to the user's
//! browser with its site's cookies. A fake window is the browser host and
//! records what each `open_tab` brought. Skipped, with a line saying so, on a
//! machine without Google Chrome.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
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

const USER_CLOSED: &str = "The user closed this tab to stop you. Do not open it again unless they ask.";

fn has_chrome() -> bool {
    let found = crew_core::agent_browser::find_chrome().is_some();
    // On CI one has to be there: skipping every browser test would prove nothing.
    assert!(found || std::env::var_os("CI").is_none(), "CI has no Google Chrome: install it, or set CREW_CHROME_PATH");
    if !found {
        let _ = writeln!(std::io::stderr(), "skipped: no Google Chrome is installed");
    }
    found
}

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
    let dir = crew_core::test_dir::root().join(format!("cav-{name}-{}-{nanos}", std::process::id()));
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
    // Asking for the user's browser is `user_browser_access.rs`'s to test.
    crew_core::settings::set(&store, "browser.user_access", Some("always"), crew_core::settings::GLOBAL).expect("always");
    Daemon { handle, bridge, store, workspace, dir }
}

impl Daemon {
    fn session(&self, name: &str) -> (String, String) {
        let session = crew_core::session::create(
            &self.store,
            self.workspace.clone(),
            "terminal".into(),
            name.into(),
            "claude".into(),
            String::new(),
            String::new(),
            "full".into(),
        )
        .expect("session");
        (session.id.clone(), self.bridge.mint(&session.id))
    }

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
    if result["isError"] == true {
        Err(text.lines().next().unwrap_or_default().to_string())
    } else {
        Ok(text)
    }
}

fn tab_in(text: &str) -> String {
    text.split_whitespace()
        .find(|word| word.starts_with("agent:") || word.starts_with("browser:"))
        .expect(text)
        .trim_end_matches([',', '.'])
        .to_string()
}

/// A window: a client that hears every event, and (when it hosts) answers
/// each browser call with the tool's name, keeping the calls it got.
struct Window {
    out: mpsc::UnboundedSender<Message>,
    events: mpsc::UnboundedReceiver<Value>,
    calls: mpsc::UnboundedReceiver<Value>,
    replies: mpsc::UnboundedReceiver<Value>,
    next: u64,
}

impl Window {
    async fn open(handle: &Handle, host: bool) -> Self {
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
        let (events_tx, events) = mpsc::unbounded_channel();
        let (calls_tx, calls) = mpsc::unbounded_channel();
        let (replies_tx, replies) = mpsc::unbounded_channel();
        let answer = out.clone();
        tokio::spawn(async move {
            while let Some(Ok(message)) = source.next().await {
                let Message::Text(text) = message else { continue };
                let value: Value = serde_json::from_str(&text).expect("json");
                if value["event"] == "browser-call" {
                    let call = value["payload"].clone();
                    let result = json!([{ "type": "text", "text": format!("{} done", call["tool"].as_str().unwrap_or("")) }]);
                    let reply = json!({ "id": 9000 + call["callId"].as_u64().unwrap_or(0), "method": "browser_result",
                                        "params": { "callId": call["callId"], "ok": true, "result": result } });
                    let _ = answer.send(Message::Text(reply.to_string().into()));
                    let _ = calls_tx.send(call);
                } else if value.get("event").is_some() {
                    let _ = events_tx.send(value);
                } else if value["id"].as_u64().is_some_and(|id| id < 9000) {
                    let _ = replies_tx.send(value);
                }
            }
        });
        out.send(Message::Text(json!({ "auth": handle.token() }).to_string().into())).expect("auth");
        let mut window = Window { out, events, calls, replies, next: 1 };
        if host {
            window.request("browser_host_register", json!({})).await.expect("host");
        }
        window
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next;
        self.next += 1;
        self.out.send(Message::Text(json!({ "id": id, "method": method, "params": params }).to_string().into())).expect("send");
        loop {
            let reply = tokio::time::timeout(Duration::from_secs(60), self.replies.recv()).await.expect("reply").expect("open");
            if reply["id"] == id {
                return match reply["ok"].as_bool() {
                    Some(true) => Ok(reply["result"].clone()),
                    _ => Err(reply["error"].as_str().unwrap_or_default().to_string()),
                };
            }
        }
    }

    /// The next `agent-browser-tabs` whose list `wanted` accepts.
    async fn tabs_where(&mut self, wanted: impl Fn(&Value) -> bool) -> Value {
        loop {
            let event = tokio::time::timeout(Duration::from_secs(15), self.events.recv()).await.expect("event").expect("open");
            if event["event"] == "agent-browser-tabs" && wanted(&event["payload"]["tabs"]) {
                return event["payload"].clone();
            }
        }
    }
}

// --- Pages -----------------------------------------------------------------

type Route = dyn Fn(&str) -> Option<(String, Vec<(String, String)>)> + Send + Sync;

fn serve_pages(route: Arc<Route>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = listener.local_addr().expect("addr").port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let route = route.clone();
            std::thread::spawn(move || answer(stream, &*route));
        }
    });
    port
}

fn answer(mut stream: TcpStream, route: &Route) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match stream.read(&mut byte) {
            Ok(1) => head.push(byte[0]),
            _ => return,
        }
    }
    let head = String::from_utf8_lossy(&head);
    let path = head.lines().next().unwrap_or("").split(' ').nth(1).unwrap_or("/").to_string();
    let (status, body, headers) = match route(&path) {
        Some((body, headers)) => (200, body, headers),
        None => (404, "not found".to_string(), Vec::new()),
    };
    let mut out =
        format!("HTTP/1.1 {status} X\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    out.push_str(&body);
    let _ = stream.write_all(out.as_bytes());
}

/// `/login` signs in with a cookie of its site; `/` is a plain page.
fn site() -> u16 {
    serve_pages(Arc::new(|path: &str| match path {
        "/login" => Some((
            "<!doctype html><title>Signed in</title><p>in".into(),
            vec![("Set-Cookie".into(), "session=s3cret; Max-Age=3600; Path=/".into())],
        )),
        "/slow" => Some(("<!doctype html><title>Slow</title><p>slow".into(), Vec::new())),
        _ => Some(("<!doctype html><title>Home</title><p>home".into(), Vec::new())),
    }))
}

// --- Tests -----------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn the_user_sees_an_agents_tabs_and_previews_and_closes_one() {
    if !has_chrome() {
        return;
    }
    let daemon = daemon("view");
    let port = site();
    let mut window = Window::open(&daemon.handle, false).await;
    let (ada_id, ada) = daemon.session("Ada");

    let opened = daemon
        .call(&ada, "open_tab", json!({ "url": format!("http://localhost:{port}/"), "identity": "staff" }))
        .await
        .expect("open");
    let tab = tab_in(&opened);
    let listed = window.tabs_where(|tabs| tabs[0]["title"] == "Home").await;
    let row = &listed["tabs"][0];
    assert_eq!(
        (row["tab"].as_str(), row["sessionId"].as_str(), row["sessionName"].as_str()),
        (Some(tab.as_str()), Some(ada_id.as_str()), Some("Ada"))
    );
    assert_eq!((row["identity"].as_str(), row["device"].as_str()), (Some("staff"), Some("desktop")));
    assert_eq!(row["url"], format!("http://localhost:{port}/"));
    let listed = window.request("agent_browser_tabs", json!({})).await.expect("list");
    assert_eq!(listed["tabs"][0]["tab"], tab.as_str());
    // A navigation is announced with its new title.
    daemon.call(&ada, "browser_navigate", json!({ "url": format!("http://localhost:{port}/login") })).await.expect("go");
    window.tabs_where(|tabs| tabs[0]["title"] == "Signed in").await;
    let used = window.request("agent_browser_tabs", json!({})).await.expect("list")["tabs"][0]["lastUsedAt"].clone();

    // A preview while the agent is busy on the tab, quick, and not a use of it.
    let busy = {
        let (socket, token) = (daemon.bridge.socket_path(), ada.clone());
        tokio::task::spawn_blocking(move || {
            call(&socket, &token, "browser_wait_for", json!({ "text": "never there", "timeout_s": 4 }))
        })
    };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let started = Instant::now();
    let preview = window.request("agent_browser_preview", json!({ "tab": tab })).await.expect("preview");
    assert!(started.elapsed() < Duration::from_secs(2), "the preview waited for the agent: {:?}", started.elapsed());
    let jpeg = base64::engine::general_purpose::STANDARD.decode(preview["data"].as_str().unwrap()).expect("base64");
    assert_eq!(&jpeg[..2], b"\xFF\xD8");
    assert_eq!(
        (preview["mimeType"].as_str(), preview["width"].as_u64(), preview["height"].as_u64()),
        (Some("image/jpeg"), Some(1280), Some(720))
    );
    assert!(busy.await.expect("join").is_err(), "the wait ran out");
    let after = window.request("agent_browser_tabs", json!({})).await.expect("list")["tabs"][0]["lastUsedAt"].clone();
    assert!(after.as_i64() > used.as_i64(), "the agent's wait was a use");
    window.request("agent_browser_preview", json!({ "tab": tab })).await.expect("preview");
    let again = window.request("agent_browser_tabs", json!({})).await.expect("list")["tabs"][0]["lastUsedAt"].clone();
    assert_eq!(again, after, "a preview is not a use");

    // The user closes it: the agent hears why.
    window.request("agent_browser_close", json!({ "tab": tab })).await.expect("close");
    window.tabs_where(|tabs| tabs.as_array().is_some_and(Vec::is_empty)).await;
    assert_eq!(daemon.call(&ada, "browser_snapshot", json!({ "tab": tab })).await, Err(USER_CLOSED.into()));
    assert_eq!(daemon.call(&ada, "browser_snapshot", json!({})).await, Err(USER_CLOSED.into()), "nor as its default tab");

    // Or every tab of a session at once.
    for _ in 0..2 {
        daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{port}/") })).await.expect("open");
    }
    assert_eq!(window.request("agent_browser_close_session", json!({ "sessionId": ada_id })).await.expect("close"), 2);
    assert!(daemon.call(&ada, "list_tabs", json!({})).await.expect("list").starts_with("No browser tabs"));
}

#[tokio::test(flavor = "multi_thread")]
async fn show_tab_moves_the_page_with_its_sites_cookies_only() {
    if !has_chrome() {
        return;
    }
    let daemon = daemon("show");
    let port = site();
    let (_, ada) = daemon.session("Ada");

    // Signed in on localhost and on 127.0.0.1, another site, in one jar.
    let elsewhere =
        daemon.call(&ada, "open_tab", json!({ "url": format!("http://127.0.0.1:{port}/login") })).await.expect("open");
    daemon.call(&ada, "close_tab", json!({ "tab": tab_in(&elsewhere) })).await.expect("close");
    let opened = daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{port}/login") })).await.expect("open");
    let tab = tab_in(&opened);

    // No window: the usual answer, and the agent keeps its tab.
    let refused = daemon.call(&ada, "show_tab", json!({ "tab": tab })).await.expect_err("no window");
    assert!(refused.starts_with("Open Crew to use the browser."), "{refused}");

    let mut window = Window::open(&daemon.handle, true).await;
    let shown = daemon.call(&ada, "show_tab", json!({ "tab": tab })).await.expect("shown");
    let call = tokio::time::timeout(Duration::from_secs(5), window.calls.recv()).await.expect("call").expect("open");
    assert_eq!(call["tool"], "open_tab");
    assert_eq!(call["args"]["url"], format!("http://localhost:{port}/login"));
    let cookies = call["args"]["cookies"].as_array().cloned().unwrap_or_default();
    assert_eq!(cookies.len(), 1, "{cookies:?}");
    let cookie = &cookies[0];
    assert_eq!(
        (cookie["host"].as_str(), cookie["name"].as_str(), cookie["value"].as_str()),
        (Some("localhost"), Some("session"), Some("s3cret"))
    );
    assert_eq!(
        (cookie["path"].as_str(), cookie["secure"].as_bool(), cookie["httpOnly"].as_bool()),
        (Some("/"), Some(false), Some(false))
    );
    assert!(cookie["expires"].as_i64().is_some_and(|at| at > 0), "{cookie}");
    let new = shown.split_whitespace().find(|word| word.starts_with("browser:")).expect(&shown).to_string();
    assert!(shown.contains(&format!("{tab} is now {new} in the user's browser, with 1 cookie of localhost")), "{shown}");
    assert!(shown.contains("cookies the user already had for it are kept, and yours were not set over them"), "{shown}");
    let leases = window.request("browser_leases_list", json!({})).await.expect("leases");
    assert_eq!(leases["leases"][0]["tab"], new.as_str(), "the agent holds the new tab");
    assert_eq!(leases["leases"][0]["holder"], "Ada");
    assert!(window.request("agent_browser_tabs", json!({})).await.expect("list")["tabs"].as_array().unwrap().is_empty());

    // From the user, with no lease left behind.
    let opened = daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{port}/") })).await.expect("open");
    let tab = tab_in(&opened);
    daemon.call(&ada, "release_tab", json!({ "tab": tab })).await.expect("release");
    window.request("browser_lease_release", json!({ "tab": new })).await.expect("take back");
    window.request("agent_browser_show", json!({ "tab": tab })).await.expect("shown by the user");
    let call = tokio::time::timeout(Duration::from_secs(5), window.calls.recv()).await.expect("call").expect("open");
    assert_eq!(call["args"]["url"], format!("http://localhost:{port}/"));
    let leases = window.request("browser_leases_list", json!({})).await.expect("leases");
    assert_eq!(leases["leases"], json!([]), "{leases}");
}
