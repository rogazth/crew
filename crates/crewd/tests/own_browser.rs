//! The agents' own browser through the daemon, with no window connected:
//! sessions call the tools over the bridge as their CLIs do, and the pages
//! come from servers in this test. Skipped, with a line saying so, on a
//! machine without Google Chrome.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crew_core::agent::AgentHost;
use crew_core::bridge::Bridge;
use crew_core::pty::PtyHost;
use crew_core::store::Store;
use crewd::{serve, Config, Handle};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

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

fn has_chrome() -> bool {
    let found = crew_core::agent_browser::find_chrome().is_some();
    // On CI one has to be there: skipping every browser test would prove nothing.
    assert!(found || std::env::var_os("CI").is_none(), "CI has no Google Chrome: install it, or set CREW_CHROME_PATH");
    if !found {
        let _ = writeln!(std::io::stderr(), "skipped: no Google Chrome is installed");
    }
    found
}

fn daemon(name: &str) -> Daemon {
    // Short: the bridge's socket path has to fit in SUN_LEN.
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|at| at.subsec_nanos()).unwrap_or(0);
    let dir = crew_core::test_dir::root().join(format!("cob-{name}-{}-{nanos}", std::process::id()));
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
    /// A session of the workspace and the token its CLI would hold.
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
        let token = self.bridge.mint(&session.id);
        (session.id, token)
    }

    /// A tool call as the MCP shim makes it: the text it answered, or its error.
    fn call(&self, token: &str, tool: &str, args: Value) -> Result<String, String> {
        call(&self.bridge, token, tool, args)
    }
}

fn call(bridge: &Bridge, token: &str, tool: &str, args: Value) -> Result<String, String> {
    let mut stream = UnixStream::connect(bridge.socket_path()).expect("bridge");
    let request = json!({ "token": token, "method": "tools/call", "params": { "name": tool, "arguments": args } });
    writeln!(stream, "{request}").expect("write");
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).expect("read");
    let reply: Value = serde_json::from_str(&line).expect("json");
    let result = reply.get("result").unwrap_or_else(|| panic!("{reply}"));
    let text: Vec<String> = result["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|block| match block["type"].as_str() {
            Some("image") => format!("[image {}]", block["mimeType"].as_str().unwrap_or("")),
            _ => block["text"].as_str().unwrap_or("").to_string(),
        })
        .collect();
    let text = text.join("\n");
    if result["isError"] == true {
        Err(text)
    } else {
        Ok(text)
    }
}

fn tab_in(opened: &str) -> String {
    opened
        .split_whitespace()
        .find(|word| word.starts_with("agent:") || word.starts_with("browser:"))
        .expect(opened)
        .trim_end_matches([',', '.'])
        .to_string()
}

fn uid_of(snapshot: &str, line: &str) -> String {
    let found = snapshot.lines().find(|l| l.contains(line)).unwrap_or_else(|| panic!("no {line} in\n{snapshot}"));
    found.trim().strip_prefix("uid=").expect("uid").split(' ').next().expect("uid").to_string()
}

// --- Pages ---------------------------------------------------------------

type Route = dyn Fn(&str) -> Option<(String, Vec<(String, String)>)> + Send + Sync;

/// An HTTP server on 127.0.0.1, one thread per request.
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
    let mut out = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n",
        body.len()
    );
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    out.push_str(&body);
    let _ = stream.write_all(out.as_bytes());
}

fn page(body: &str) -> Option<(String, Vec<(String, String)>)> {
    Some((body.to_string(), Vec::new()))
}

/// A checkout on localhost with a masked phone field, and its card field in
/// an iframe on 127.0.0.1: another site, so another process.
fn checkout() -> u16 {
    let card = serve_pages(Arc::new(|path: &str| match path {
        "/card" => page(
            r#"<!doctype html><title>card</title><input id="cc" aria-label="Card number"><script>
            cc.addEventListener('input', () => { const d = cc.value.replace(/\D/g, '').slice(0, 16); cc.value = d.replace(/(.{4})(?=.)/g, '$1 '); });
            </script>"#,
        ),
        _ => None,
    }));
    serve_pages(Arc::new(move |path: &str| match path {
        "/checkout" => page(&format!(
            r#"<!doctype html><title>Checkout</title><h1>Checkout</h1>
            <input id="phone" aria-label="Phone"><script>
            phone.addEventListener('input', () => {{ const d = phone.value.replace(/\D/g, '').slice(0, 10);
              phone.value = d.length > 6 ? `(${{d.slice(0,3)}}) ${{d.slice(3,6)}}-${{d.slice(6)}}` : d; }});
            </script>
            <button onclick="fetch('/api/pay').then(() => document.title = 'Paid')">Pay now</button>
            <iframe src="http://127.0.0.1:{card}/card" style="width: 400px; height: 120px"></iframe>"#
        )),
        _ => None,
    }))
}

fn login_site() -> u16 {
    serve_pages(Arc::new(|path: &str| {
        if let Some(who) = path.strip_prefix("/login?as=") {
            return Some((
                format!("<!doctype html><title>in</title><script>localStorage.setItem('who', '{who}')</script>"),
                vec![("Set-Cookie".into(), format!("who={who}; Max-Age=3600; Path=/"))],
            ));
        }
        match path {
            "/whoami" => page(
                "<!doctype html><title>whoami</title><body><script>
                document.title = 'me:' + document.cookie + ';' + localStorage.getItem('who')</script>",
            ),
            _ => None,
        }
    }))
}

fn whoami(daemon: &Daemon, token: &str, port: u16, identity: Option<&str>) -> String {
    let mut args = json!({ "url": format!("http://localhost:{port}/whoami") });
    if let Some(name) = identity {
        args["identity"] = json!(name);
    }
    let opened = daemon.call(token, "open_tab", args).expect("open");
    let me = daemon.call(token, "browser_evaluate", json!({ "expression": "document.title" })).expect("title");
    daemon.call(token, "close_tab", json!({ "tab": tab_in(&opened) })).expect("close");
    me
}

// --- Tests ---------------------------------------------------------------

#[test]
fn with_no_window_an_agent_tests_a_checkout_in_its_own_browser() {
    if !has_chrome() {
        return;
    }
    let daemon = daemon("flow");
    let shop = checkout();
    let (_, ada) = daemon.session("Ada");

    let opened = daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{shop}/checkout") })).expect("open");
    assert!(opened.contains("in your own browser, in the background"), "{opened}");
    let tab = tab_in(&opened);
    assert!(tab.starts_with("agent:"), "{opened}");

    let snapshot = daemon.call(&ada, "browser_snapshot", json!({})).expect("snapshot");
    let phone = uid_of(&snapshot, "textbox \"Phone\"");
    let card = uid_of(&snapshot, "textbox \"Card number\"");
    let pay = uid_of(&snapshot, "button \"Pay now\"");

    let filled =
        daemon.call(&ada, "browser_act", json!({ "action": "fill", "uid": phone, "value": "5551234567" })).expect("phone");
    let mut lines = filled.lines();
    assert_eq!(lines.next(), Some("Filled textbox \"Phone\" with \"5551234567\"; it shows \"(555) 123-4567\"."));
    assert_eq!(lines.next(), Some("Changed on the page:"), "{filled}");
    let filled =
        daemon.call(&ada, "browser_act", json!({ "action": "fill", "uid": card, "value": "4111111111111111" })).expect("card");
    assert!(filled.contains("it shows \"4111 1111 1111 1111\".\n"), "{filled}");
    daemon.call(&ada, "browser_act", json!({ "action": "click", "uid": pay })).expect("pay");
    daemon.call(&ada, "browser_wait_for", json!({ "text": "Checkout", "timeout_s": 5 })).expect("wait");

    let shot = daemon.call(&ada, "browser_screenshot", json!({})).expect("screenshot");
    assert!(shot.starts_with("[image image/png]"), "{shot}");
    let network = daemon.call(&ada, "browser_activity", json!({ "kind": "network" })).expect("network");
    assert!(network.contains(&format!("GET 200 http://localhost:{shop}/checkout (Document)")), "{network}");
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        let network = daemon.call(&ada, "browser_activity", json!({ "kind": "network" })).expect("network");
        if network.contains(&format!("GET 404 http://localhost:{shop}/api/pay (Fetch)")) {
            break;
        }
        assert!(Instant::now() < until, "the click's request never showed: {network}");
        std::thread::sleep(Duration::from_millis(100));
    }

    let listed = daemon.call(&ada, "list_tabs", json!({})).expect("list");
    assert!(listed.contains(&tab) && listed.contains("your own browser, in the background"), "{listed}");
    assert_eq!(daemon.call(&ada, "close_tab", json!({})).expect("close"), format!("Closed {tab}."));
    assert!(daemon.call(&ada, "list_tabs", json!({})).expect("list").starts_with("No browser tabs"));
}

#[test]
fn unnamed_jars_are_each_sessions_own_and_a_named_one_outlives_chrome() {
    if !has_chrome() {
        return;
    }
    let daemon = daemon("jars");
    // Chrome quits a moment after its last tab, so the named jar has to come back from disk.
    daemon.handle.browser().own().set_idle(Duration::from_secs(600), Duration::from_millis(300));
    let site = login_site();
    let (_, ada) = daemon.session("Ada");
    let (_, bob) = daemon.session("Bob");

    let opened = daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{site}/login?as=ada") })).expect("ada");
    assert_eq!(whoami(&daemon, &ada, site, None), "\"me:who=ada;ada\"");
    assert_eq!(whoami(&daemon, &bob, site, None), "\"me:;null\"", "Bob's unnamed jar is not Ada's");
    daemon.call(&ada, "close_tab", json!({ "tab": tab_in(&opened) })).expect("close");

    let opened = daemon
        .call(&ada, "open_tab", json!({ "url": format!("http://localhost:{site}/login?as=staff"), "identity": "staff" }))
        .expect("staff");
    let first = daemon.handle.browser().own().pid().expect("running");
    daemon.call(&ada, "close_tab", json!({ "tab": tab_in(&opened) })).expect("close");
    let until = Instant::now() + Duration::from_secs(10);
    while daemon.handle.browser().own().pid().is_some() {
        assert!(Instant::now() < until, "Chrome did not quit with no tabs");
        std::thread::sleep(Duration::from_millis(50));
    }
    // Bob, in the same workspace, signs in as staff in a new Chrome.
    assert_eq!(whoami(&daemon, &bob, site, Some("staff")), "\"me:who=staff;staff\"");
    assert_ne!(daemon.handle.browser().own().pid(), Some(first));
}

#[test]
fn the_users_browser_with_no_app_says_what_to_do_instead() {
    let daemon = daemon("nouser");
    let (_, ada) = daemon.session("Ada");
    let error = daemon.call(&ada, "open_tab", json!({ "url": "http://localhost:1/", "browser": "user" })).expect_err("no app");
    assert_eq!(
        error.lines().next().unwrap_or_default(),
        "Open Crew to use the browser. Or open the page in your own browser: open_tab without browser \"user\"."
    );
}

#[test]
fn a_second_session_is_refused_a_tab_another_holds() {
    if !has_chrome() {
        return;
    }
    let daemon = daemon("lease");
    let site = login_site();
    let (_, ada) = daemon.session("Ada");
    let (_, bob) = daemon.session("Bob");
    // A tab of Ada's private jar is hers alone, lease or not.
    let tab = tab_in(&daemon.call(&ada, "open_tab", json!({ "url": format!("http://localhost:{site}/whoami") })).expect("open"));
    let private = format!("{tab} is Ada's, with Ada's own cookies: only Ada can use it.");
    for released in [false, true] {
        if released {
            daemon.call(&ada, "release_tab", json!({})).expect("release");
        }
        for tool in ["browser_snapshot", "show_tab", "close_tab", "release_tab"] {
            let refused = daemon.call(&bob, tool, json!({ "tab": tab })).expect_err("private");
            assert_eq!(refused.lines().next(), Some(private.as_str()), "{tool}");
        }
    }
    assert!(!daemon.call(&bob, "list_tabs", json!({})).expect("list").contains(&tab));
    // A named identity's tab is the workspace's: refused while held, free once released.
    let shared = tab_in(
        &daemon
            .call(&ada, "open_tab", json!({ "url": format!("http://localhost:{site}/whoami"), "identity": "staff" }))
            .expect("open"),
    );
    let refused = daemon.call(&bob, "browser_snapshot", json!({ "tab": shared })).expect_err("held");
    assert!(refused.starts_with(&format!("Tab {shared} is in use by Ada")), "{refused}");
    let refused = daemon.call(&bob, "close_tab", json!({ "tab": shared })).expect_err("not his");
    assert!(refused.contains("was opened by Ada"), "{refused}");
    daemon.call(&ada, "release_tab", json!({ "tab": shared })).expect("release");
    daemon.call(&bob, "browser_snapshot", json!({ "tab": shared })).expect("free now");
}

/// No Chrome here: `open_tab` goes to the user's browser as it always did, and says so.
#[tokio::test(flavor = "multi_thread")]
async fn without_chrome_a_tab_opens_in_the_users_browser() {
    let daemon = daemon("fallback");
    daemon.handle.browser().own().set_resolver(Arc::new(|| None));
    daemon.handle.browser().own().set_installer(Err("This test downloads nothing.".into()));
    // Being asked for the user's browser is `user_browser_access.rs`'s to test.
    crew_core::settings::set(&daemon.store, "browser.user_access", Some("always"), crew_core::settings::GLOBAL).expect("always");
    let (_, ada) = daemon.session("Ada");
    let (mut host, _) = connect_async(daemon.handle.url()).await.expect("connect");
    host.send(Message::Text(json!({ "auth": daemon.handle.token() }).to_string().into())).await.expect("auth");
    host.send(Message::Text(json!({ "id": 1, "method": "browser_host_register", "params": {} }).to_string().into()))
        .await
        .expect("register");
    loop {
        let message =
            tokio::time::timeout(Duration::from_secs(10), host.next()).await.expect("registered").expect("open").expect("ws");
        let Message::Text(text) = message else { continue };
        if serde_json::from_str::<Value>(&text).expect("json")["id"] == 1 {
            break;
        }
    }

    let bridge = daemon.bridge.clone();
    let token = ada.clone();
    let opening =
        tokio::task::spawn_blocking(move || call(&bridge, &token, "open_tab", json!({ "url": "http://localhost:5173/" })));
    // The window gets the call and answers it.
    let opened = loop {
        let message = tokio::time::timeout(Duration::from_secs(10), host.next()).await.expect("call").expect("open").expect("ws");
        let Message::Text(text) = message else { continue };
        let value: Value = serde_json::from_str(&text).expect("json");
        if value["event"] == "browser-call" {
            break value["payload"].clone();
        }
    };
    assert_eq!(opened["tool"], "open_tab");
    let answer = json!({ "id": 2, "method": "browser_result", "params": { "callId": opened["callId"], "ok": true,
                         "result": [{ "type": "text", "text": "Opened in the window." }] } });
    host.send(Message::Text(answer.to_string().into())).await.expect("answer");
    let out = opening.await.expect("join").expect("opened");
    assert!(out.starts_with("Opened in the window.\nYour own browser cannot run here"), "{out}");
}

/// A self-signed site served by `openssl s_server -WWW`, killed on drop.
struct Tls {
    port: u16,
    child: std::process::Child,
    dir: std::path::PathBuf,
}

impl Drop for Tls {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn tls_site() -> Option<Tls> {
    let dir =
        crew_core::test_dir::root().join(format!("cob-tls-{}-{}", std::process::id(), Instant::now().elapsed().subsec_nanos()));
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(dir.join("index.html"), "<!doctype html><title>staging</title><p>staging ok").ok()?;
    let quiet = || std::process::Stdio::null();
    let made = std::process::Command::new("openssl")
        .args(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=api.spike.test"])
        .args(["-keyout", "key.pem", "-out", "cert.pem"])
        .current_dir(&dir)
        .stdout(quiet())
        .stderr(quiet())
        .status()
        .ok()?;
    if !made.success() {
        return None;
    }
    let port = TcpListener::bind("127.0.0.1:0").ok()?.local_addr().ok()?.port();
    let child = std::process::Command::new("openssl")
        .args(["s_server", "-quiet", "-WWW", "-cert", "cert.pem", "-key", "key.pem", "-accept"])
        .arg(format!("127.0.0.1:{port}"))
        .current_dir(&dir)
        .stdin(quiet())
        .stdout(quiet())
        .stderr(quiet())
        .spawn()
        .ok()?;
    let until = Instant::now() + Duration::from_secs(5);
    while TcpStream::connect(("127.0.0.1", port)).is_err() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(30));
    }
    Some(Tls { port, child, dir })
}

/// The user's exception arrives as a row another process wrote (the window's
/// settings sync), while the tab already shows the refusal.
#[test]
fn a_certificate_the_user_accepted_elsewhere_loads_here() {
    if !has_chrome() {
        return;
    }
    let Some(tls) = tls_site() else {
        let _ = writeln!(std::io::stderr(), "skipped: openssl could not serve a test site");
        return;
    };
    let daemon = daemon("certs");
    daemon.handle.browser().own().set_extra_args(vec!["--host-resolver-rules=MAP *.spike.test 127.0.0.1".into()]);
    let (_, ada) = daemon.session("Ada");
    let url = format!("https://api.spike.test:{}/index.html", tls.port);
    let refused = daemon.call(&ada, "open_tab", json!({ "url": url })).expect("open");
    assert!(refused.contains("Only the user can accept api.spike.test's certificate"), "{refused}");
    let listed = daemon.call(&ada, "list_tabs", json!({})).expect("list");
    assert!(!listed.contains("\"api.spike.test\""), "the failed page passes for a loaded one: {listed}");

    let other = rusqlite_free_write(&daemon.dir, "browser.cert_exceptions", "[\"api.spike.test\"]");
    assert!(other, "could not write the row");
    let loaded = daemon.call(&ada, "browser_navigate", json!({ "url": url })).expect("navigate");
    assert_eq!(loaded, format!("Now at {url} — \"staging\""));

    // A later failure is told as itself, not as the certificate refused before.
    let port = tls.port;
    drop(tls);
    let failed = daemon.call(&ada, "browser_navigate", json!({ "url": format!("https://api.spike.test:{port}/other.html") }));
    let failed = failed.expect_err("the site is gone");
    assert!(failed.contains("net::ERR_CONNECTION_REFUSED") && !failed.contains("certificate"), "{failed}");
    let listed = daemon.call(&ada, "list_tabs", json!({})).expect("list");
    assert!(listed.contains("\"(could not load)\""), "{listed}");
}

/// A settings row written through a connection of its own, as another process would.
fn rusqlite_free_write(dir: &std::path::Path, key: &str, value: &str) -> bool {
    let store = Store::open(dir.join("crew.sqlite3")).expect("second connection");
    crew_core::settings::set(&store, key, Some(value), crew_core::settings::GLOBAL).is_ok()
}
