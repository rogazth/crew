//! Against the installed Chrome, with pages served from this process (and an
//! `openssl s_server` for the certificate case). Each test is skipped, with a
//! line saying so, on a machine without Chrome.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::identity::HIGH_ENTROPY_HINTS;
use super::*;

fn skip(why: &str) {
    let _ = writeln!(std::io::stderr(), "skipped: {why}");
}

/// The Chrome these tests run. On CI one has to be there: a suite that
/// passes by skipping every browser test would prove nothing. On a machine
/// without one, each test says it skipped (stable Rust cannot mark a test
/// ignored at run time).
fn chrome() -> Option<PathBuf> {
    let found = find_chrome().map(|found| found.path);
    if found.is_none() {
        assert!(std::env::var_os("CI").is_none(), "CI has no Google Chrome: install it, or set CREW_CHROME_PATH");
        skip("no Google Chrome is installed (set CREW_CHROME_PATH to use another)");
    }
    found
}

fn identity(chrome: &Path) -> Identity {
    static READ: OnceLock<Result<Identity, String>> = OnceLock::new();
    READ.get_or_init(|| Identity::of_binary(chrome, &std::env::temp_dir(), None)).clone().expect("read the browser's identity")
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir = crate::test_dir::root().join(format!("crew-agent-browser-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn options(chrome: &Path, profile: &Path, identity: Option<Identity>) -> BrowserOptions {
    BrowserOptions {
        launch: LaunchOptions::new(chrome.to_path_buf(), profile.to_path_buf()),
        identity,
        insecure_hosts: Vec::new(),
    }
}

fn wait_for(page: &Page, frame: Option<&Target>, expression: &str) -> Value {
    let until = Instant::now() + Duration::from_secs(15);
    loop {
        let value = match frame {
            Some(frame) => page.evaluate_in(frame, expression),
            None => page.evaluate(expression),
        };
        match value {
            Ok(value) if !value.is_null() && value != json!(false) && value != json!("") => return value,
            _ if Instant::now() > until => panic!("{expression} never held"),
            _ => thread::sleep(Duration::from_millis(50)),
        }
    }
}

fn json_of(page: &Page, frame: Option<&Target>, expression: &str) -> Value {
    serde_json::from_str(wait_for(page, frame, expression).as_str().unwrap()).unwrap()
}

// --- A small HTTP server -------------------------------------------------

struct Reply {
    status: u16,
    content_type: &'static str,
    body: String,
    headers: Vec<(String, String)>,
}

fn html(body: impl Into<String>) -> Option<Reply> {
    Some(Reply { status: 200, content_type: "text/html", body: body.into(), headers: Vec::new() })
}

fn script(body: impl Into<String>) -> Option<Reply> {
    Some(Reply { status: 200, content_type: "text/javascript", body: body.into(), headers: Vec::new() })
}

type Route = dyn Fn(&str) -> Option<Reply> + Send + Sync;

/// Requests as (path, lower-cased headers).
type Log = Arc<Mutex<Vec<(String, HashMap<String, String>)>>>;

struct Server {
    port: u16,
    log: Log,
    stop: Arc<AtomicBool>,
}

impl Server {
    fn start(route: Arc<Route>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let log: Log = Arc::default();
        let stop = Arc::new(AtomicBool::new(false));
        let (log2, stop2) = (log.clone(), stop.clone());
        thread::spawn(move || {
            for stream in listener.incoming() {
                if stop2.load(Ordering::Relaxed) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let (route, log) = (route.clone(), log2.clone());
                thread::spawn(move || answer(stream, &*route, &log));
            }
        });
        Self { port, log, stop }
    }

    fn requests(&self, prefix: &str) -> Vec<HashMap<String, String>> {
        self.log.lock().unwrap().iter().filter(|(path, _)| path.starts_with(prefix)).map(|(_, headers)| headers.clone()).collect()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

fn answer(mut stream: TcpStream, route: &Route, log: &Log) {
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
    let mut lines = head.lines();
    let path = lines.next().unwrap_or("").split(' ').nth(1).unwrap_or("/").to_string();
    let headers: HashMap<String, String> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_string()))
        .collect();
    log.lock().unwrap().push((path.clone(), headers));
    let reply =
        route(&path).unwrap_or(Reply { status: 404, content_type: "text/plain", body: "not found".into(), headers: Vec::new() });
    let mut out = format!(
        "HTTP/1.1 {} X\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n",
        reply.status,
        reply.content_type,
        reply.body.len()
    );
    for (name, value) in reply.headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    out.push_str(&reply.body);
    let _ = stream.write_all(out.as_bytes());
}

fn hints_js() -> String {
    serde_json::to_string(HIGH_ENTROPY_HINTS).unwrap()
}

// --- Identity ------------------------------------------------------------

#[test]
fn identity_is_headed_on_page_iframe_and_workers() {
    let Some(chrome) = chrome() else { return };
    let identity = identity(&chrome);
    let hints = hints_js();
    let frame_site = Server::start(Arc::new({
        let hints = hints.clone();
        move |path: &str| match path {
            "/frame" => html(format!(
                "<!doctype html><body><script>navigator.userAgentData.getHighEntropyValues({hints}).then(h =>
                   document.body.dataset.id = JSON.stringify({{ ua: navigator.userAgent, hints: h }}))</script>"
            )),
            _ => None,
        }
    }));
    let frame_port = frame_site.port;
    let site = Server::start(Arc::new(move |path: &str| {
        match path {
        "/identity" => html(format!(
            r#"<!doctype html><title>identity</title><body><iframe src="http://127.0.0.1:{frame_port}/frame"></iframe><script>
            const keys = {hints};
            navigator.userAgentData.getHighEntropyValues(keys).then(h => document.body.dataset.page =
              JSON.stringify({{ ua: navigator.userAgent, hints: h, webdriver: navigator.webdriver }}));
            const worker = new Worker('/worker.js');
            worker.onmessage = e => document.body.dataset.worker = JSON.stringify(e.data);
            navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(reg => {{
              const channel = new MessageChannel();
              channel.port1.onmessage = e => document.body.dataset.sw = JSON.stringify(e.data);
              reg.active.postMessage('id', [channel.port2]);
            }}).catch(e => document.body.dataset.sw = JSON.stringify({{ error: String(e) }}));
            </script>"#
        )),
        "/worker.js" => script(format!(
            "navigator.userAgentData.getHighEntropyValues({hints}).then(h => postMessage({{ ua: navigator.userAgent, hints: h }}))"
        )),
        "/sw.js" => script(format!(
            "self.addEventListener('install', () => self.skipWaiting());
             self.addEventListener('activate', e => e.waitUntil(clients.claim()));
             self.onmessage = e => navigator.userAgentData.getHighEntropyValues({hints}).then(h =>
               e.ports[0].postMessage({{ ua: navigator.userAgent, hints: h }}));"
        )),
        _ => None,
    }
    }));
    let dir = TempDir::new("identity");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity.clone()))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/identity", site.port)).unwrap();
    let frame = page.frame(&format!("127.0.0.1:{frame_port}"), Duration::from_secs(10)).expect("the iframe is out of process");

    let mut seen = vec![
        ("page", json_of(&page, None, "document.body.dataset.page")),
        ("worker", json_of(&page, None, "document.body.dataset.worker")),
        ("service worker", json_of(&page, None, "document.body.dataset.sw")),
        ("cross-site iframe", json_of(&page, Some(&frame), "document.body.dataset.id")),
    ];
    let _ = writeln!(
        std::io::stderr(),
        "{}",
        serde_json::to_string_pretty(&json!(seen.iter().map(|(w, r)| json!({ "where": w, "read": r })).collect::<Vec<_>>()))
            .unwrap()
    );
    assert_eq!(seen[0].1["webdriver"], false);
    for (where_, read) in seen.drain(..) {
        assert_eq!(read["ua"], identity.user_agent, "{where_}: {read}");
        for key in ["fullVersionList", "platformVersion", "architecture", "bitness", "brands"] {
            assert_eq!(read["hints"][key], identity.metadata[key], "{where_} {key}");
        }
        assert!(!read.to_string().to_ascii_lowercase().contains("headless"), "{where_}: {read}");
    }
    for path in ["/identity", "/worker.js", "/sw.js"] {
        for headers in site.requests(path) {
            assert_eq!(headers.get("user-agent"), Some(&identity.user_agent), "{path}");
            assert!(!headers.get("sec-ch-ua").cloned().unwrap_or_default().contains("Headless"), "{path}");
        }
    }
    assert_eq!(frame_site.requests("/frame")[0].get("user-agent"), Some(&identity.user_agent));
}

/// V8 reads an Error's `name` once per `console.log`, and once more with the
/// Runtime domain on: the page counts it.
#[test]
fn leaves_nothing_a_page_can_detect() {
    let Some(chrome) = chrome() else { return };
    let site = Server::start(Arc::new(|path: &str| match path {
        "/probe" => html(
            r#"<!doctype html><title>probe</title><button onclick="this.dataset.n = (+this.dataset.n || 0) + 1">Probe</button>
            <input aria-label="Field"><script>
            let iterations = 0, reads = 0;
            setInterval(() => {
              iterations++;
              const error = new Error('probe');
              Object.defineProperty(error, 'name', { configurable: true, get() { reads++; return 'Error'; } });
              console.log(error);
              document.body.dataset.probe = JSON.stringify({ iterations, reads, webdriver: navigator.webdriver, chrome: typeof window.chrome });
            }, 30);
            </script>"#,
        ),
        _ => None,
    }));
    let dir = TempDir::new("probe");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/probe", site.port)).unwrap();
    for round in 0..3 {
        let nodes = page.snapshot().unwrap();
        page.click(None, find(&nodes, "button", "Probe").unwrap()).unwrap();
        page.fill(None, find(&nodes, "textbox", "Field").unwrap(), &format!("round {round}")).unwrap();
        page.screenshot().unwrap();
        thread::sleep(Duration::from_millis(150));
    }
    let probe = json_of(&page, None, "document.body.dataset.probe");
    assert!(probe["iterations"].as_u64().unwrap() > 10, "{probe}");
    assert_eq!(probe["reads"], probe["iterations"], "a console preview was built: {probe}");
    assert_eq!(probe["webdriver"], false);
    assert_eq!(probe["chrome"], "object");
    assert!(browser.connection().send(None, "Runtime.enable", json!({})).is_err());
}

// --- Page primitives -----------------------------------------------------

const PHONE_MASK: &str = r#"<input id="phone" aria-label="Phone" inputmode="tel"><script>
  phone.addEventListener('input', () => {
    const d = phone.value.replace(/\D/g, '').slice(0, 10);
    phone.value = d.length > 6 ? `(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}` : d.length > 3 ? `(${d.slice(0,3)}) ${d.slice(3)}` : d;
  });
</script>"#;

fn checkout_sites() -> (Server, Server) {
    let card = Server::start(Arc::new(|path: &str| match path {
        "/card" => html(
            r#"<!doctype html><title>card</title><body><input id="cc" aria-label="Card number" autocomplete="cc-number"><script>
            let trusted = 0;
            cc.addEventListener('keydown', e => { if (e.isTrusted) trusted++; document.body.dataset.trusted = trusted; });
            cc.addEventListener('input', () => {
              const d = cc.value.replace(/\D/g, '').slice(0, 16);
              cc.value = d.replace(/(.{4})(?=.)/g, '$1 ');
            });
            </script>"#,
        ),
        _ => None,
    }));
    let card_port = card.port;
    let shop = Server::start(Arc::new(move |path: &str| match path {
        "/checkout" => html(format!(
            r#"<!doctype html><title>checkout</title><body style="margin:0">
            <h1>Checkout</h1>{PHONE_MASK}
            <button id="pay" onclick="if (event.isTrusted) this.dataset.clicks = (+this.dataset.clicks || 0) + 1">Pay now</button>
            <div style="height: 900px"></div>
            <iframe id="adyen" src="http://127.0.0.1:{card_port}/card" style="border: 7px solid #000; padding: 5px; width: 400px; height: 120px"></iframe>"#
        )),
        _ => None,
    }));
    (shop, card)
}

#[test]
fn snapshot_click_and_type_into_a_masked_input() {
    let Some(chrome) = chrome() else { return };
    let (shop, _card) = checkout_sites();
    let dir = TempDir::new("primitives");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/checkout", shop.port)).unwrap();

    let nodes = page.snapshot().unwrap();
    assert!(nodes.iter().any(|node| node.role == "heading" && node.name == "Checkout"));
    let pay = find(&nodes, "button", "Pay now").expect("the button is in the snapshot");
    page.click(None, pay).unwrap();
    page.click(None, pay).unwrap();
    assert_eq!(wait_for(&page, None, "document.getElementById('pay').dataset.clicks"), json!("2"));

    let phone = find(&nodes, "textbox", "Phone").unwrap();
    page.fill(None, phone, "5551234567").unwrap();
    assert_eq!(page.evaluate("phone.value").unwrap(), json!("(555) 123-4567"));
    page.fill(None, phone, "+1 (800) 555-0199 x").unwrap();
    assert_eq!(page.evaluate("phone.value").unwrap(), json!("(180) 055-5019"), "the mask keeps ten digits");
    let after = page.snapshot().unwrap();
    assert_eq!(
        after.iter().find(|node| node.name == "Phone").and_then(|node| node.value.clone()).as_deref(),
        Some("(180) 055-5019")
    );
}

#[test]
fn types_into_a_field_inside_a_cross_site_iframe() {
    let Some(chrome) = chrome() else { return };
    let (shop, card) = checkout_sites();
    let dir = TempDir::new("oopif");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/checkout", shop.port)).unwrap();
    let frame =
        page.frame(&format!("127.0.0.1:{}", card.port), Duration::from_secs(10)).expect("the card iframe is out of process");
    assert!(page.snapshot().unwrap().iter().all(|node| node.name != "Card number"), "the page's tree stops at the iframe");
    let nodes = page.snapshot_in(&frame).unwrap();
    let field = find(&nodes, "textbox", "Card number").expect("the card field is in the frame's tree");
    page.fill(Some(&frame), field, "4111111111111111").unwrap();
    assert_eq!(page.evaluate_in(&frame, "cc.value").unwrap(), json!("4111 1111 1111 1111"));
    assert_eq!(
        page.evaluate_in(&frame, "document.body.dataset.trusted").unwrap(),
        json!("18"),
        "select all, Backspace and 16 digits, all trusted"
    );
    assert_eq!(page.evaluate("document.activeElement.id").unwrap(), json!("adyen"));
}

fn png_size(png: &[u8]) -> (u32, u32) {
    assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
    let be = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap());
    (be(16), be(20))
}

#[test]
fn screenshot_is_a_png_of_the_viewport() {
    let Some(chrome) = chrome() else { return };
    let (shop, _card) = checkout_sites();
    let dir = TempDir::new("shot");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/checkout", shop.port)).unwrap();
    let png = page.screenshot().unwrap();
    assert_eq!(png_size(&png), (1280, 720));
    assert_eq!(page.evaluate("[innerWidth, innerHeight, screen.width, screen.height]").unwrap(), json!([1280, 720, 1920, 1080]));
}

#[test]
fn emulates_a_phone_on_the_page_and_its_workers() {
    let Some(chrome) = chrome() else { return };
    let identity = identity(&chrome);
    let site = Server::start(Arc::new(|path: &str| match path {
        "/m" => html(format!(
            "<!doctype html><meta name=viewport content='width=device-width'><title>m</title>{PHONE_MASK}<script>
            document.body.dataset.page = JSON.stringify({{ ua: navigator.userAgent, mobile: navigator.userAgentData.mobile,
              platform: navigator.userAgentData.platform, touch: 'ontouchstart' in window, points: navigator.maxTouchPoints,
              coarse: matchMedia('(pointer: coarse)').matches, width: innerWidth, dpr: devicePixelRatio }});
            const worker = new Worker('/w.js'); worker.onmessage = e => document.body.dataset.worker = JSON.stringify(e.data);
            </script>"
        )),
        "/w.js" => script("postMessage({ ua: navigator.userAgent, mobile: navigator.userAgentData.mobile })"),
        _ => None,
    }));
    let dir = TempDir::new("phone");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity.clone()))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.emulate_phone(390, 844, 3.0, &identity).unwrap();
    page.navigate(&format!("http://localhost:{}/m", site.port)).unwrap();
    let read = json_of(&page, None, "document.body.dataset.page");
    let phone = identity.mobile();
    assert_eq!(read["ua"], phone.user_agent);
    assert_eq!(read["mobile"], true);
    assert_eq!(read["platform"], "Android");
    assert_eq!(read["touch"], true);
    assert_eq!(read["points"], 5);
    assert_eq!(read["coarse"], true);
    assert_eq!(read["width"], 390);
    assert_eq!(read["dpr"], 3);
    let worker = json_of(&page, None, "document.body.dataset.worker");
    assert_eq!(worker["ua"], phone.user_agent);
    assert_eq!(worker["mobile"], true);
    assert_eq!(site.requests("/m")[0].get("user-agent"), Some(&phone.user_agent));
    assert_eq!(png_size(&page.screenshot().unwrap()), (1170, 2532));
    let phone_field = find(&page.snapshot().unwrap(), "textbox", "Phone").unwrap();
    page.fill(None, phone_field, "5551234567").unwrap();
    assert_eq!(page.evaluate("phone.value").unwrap(), json!("(555) 123-4567"));
}

// --- Certificates --------------------------------------------------------

struct TlsServer {
    port: u16,
    child: Child,
    _dir: TempDir,
}

impl TlsServer {
    /// A self-signed certificate, served by `openssl s_server -WWW` from a folder.
    fn start(files: &[(&str, &str)]) -> Option<Self> {
        let dir = TempDir::new("tls");
        for (name, body) in files {
            std::fs::write(dir.0.join(name), body).unwrap();
        }
        let made = Command::new("openssl")
            .args(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost"])
            .args(["-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", "key.pem", "-out", "cert.pem"])
            .current_dir(&dir.0)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if !made.is_ok_and(|status| status.success()) {
            skip("openssl could not make a certificate");
            return None;
        }
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Command::new("openssl")
            .args(["s_server", "-quiet", "-WWW", "-cert", "cert.pem", "-key", "key.pem", "-accept"])
            .arg(format!("127.0.0.1:{port}"))
            .current_dir(&dir.0)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let until = Instant::now() + Duration::from_secs(5);
        while TcpStream::connect(("127.0.0.1", port)).is_err() && Instant::now() < until {
            thread::sleep(Duration::from_millis(30));
        }
        Some(Self { port, child, _dir: dir })
    }
}

impl Drop for TlsServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn accepts_a_bad_certificate_only_for_allowed_hosts() {
    let Some(chrome) = chrome() else { return };
    let Some(tls) = TlsServer::start(&[
        ("secure.html", "<!doctype html><title>secure</title><p id=ok>secure ok</p>"),
        ("api.js", "document.body.dataset[document.currentScript.dataset.as] = 'loaded';"),
    ]) else {
        return;
    };
    let tls_port = tls.port;
    let site = Server::start(Arc::new(move |path: &str| match path {
        "/uses-api" => html(format!(
            r#"<!doctype html><title>api</title><body>
            <script data-as="allowed" src="https://localhost:{tls_port}/api.js"></script>
            <script data-as="refused" src="https://127.0.0.1:{tls_port}/api.js"></script>"#
        )),
        _ => None,
    }));
    let dir = TempDir::new("certs");
    let mut opts = options(&chrome, &dir.0, Some(identity(&chrome)));
    opts.insecure_hosts = vec![format!("localhost:{tls_port}")];
    let browser = Browser::launch(opts).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();

    page.navigate(&format!("https://localhost:{tls_port}/secure.html")).unwrap();
    assert_eq!(wait_for(&page, None, "document.getElementById('ok')?.textContent"), json!("secure ok"));
    let refused = page.navigate(&format!("https://127.0.0.1:{tls_port}/secure.html"));
    let landed = page.evaluate("document.getElementById('ok')?.textContent ?? null").unwrap_or(Value::Null);
    assert!(refused.is_err() || landed.is_null(), "a host off the list loaded: {refused:?}");

    page.navigate(&format!("http://localhost:{}/uses-api", site.port)).unwrap();
    assert_eq!(page.evaluate("document.body.dataset.allowed ?? null").unwrap(), json!("loaded"));
    assert_eq!(page.evaluate("document.body.dataset.refused ?? null").unwrap(), Value::Null);
    let log = page.activity().log;
    let said = |host: &str, outcome: &str| {
        log.iter().any(|line| {
            line["url"].as_str().is_some_and(|url| url.starts_with(&format!("https://{host}:{tls_port}/api.js")))
                && line["text"].as_str().is_some_and(|text| text.ends_with(outcome))
        })
    };
    assert!(said("localhost", "accepted") && said("127.0.0.1", "refused"), "{log:?}");
    let _ = writeln!(std::io::stderr(), "refused navigation: {refused:?}");
}

// --- Activity ------------------------------------------------------------

#[test]
fn reports_network_and_log_without_the_runtime_domain() {
    let Some(chrome) = chrome() else { return };
    let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let site = Server::start(Arc::new(move |path: &str| match path {
        "/noisy" => html(
            r#"<!doctype html><title>noisy</title><img src="/missing.png"><script>
            console.log('console-log-line'); console.error('console-error-line');
            setTimeout(() => { throw new Error('uncaught-error-line'); });
            Promise.reject(new Error('rejection-line'));
            fetch('/api/broken').then(r => document.body.dataset.status = r.status);
            fetch('http://127.0.0.1:CLOSED/refused').catch(() => document.body.dataset.refused = 'yes');
            </script>"#
                .replace("CLOSED", &closed.to_string()),
        ),
        _ => None,
    }));
    let dir = TempDir::new("activity");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
    page.navigate(&format!("http://localhost:{}/noisy", site.port)).unwrap();
    wait_for(&page, None, "document.body.dataset.refused");
    thread::sleep(Duration::from_millis(300));
    let activity = page.activity();
    let all = format!("{:?}", activity);
    let statuses: Vec<i64> = activity.requests.iter().filter_map(|line| line["status"].as_i64()).collect();
    assert!(statuses.iter().filter(|status| **status == 404).count() >= 2, "{all}");
    assert!(activity.requests.iter().any(|line| line["failed"].as_str().is_some_and(|text| text.contains("REFUSED"))), "{all}");
    for unseen in ["console-log-line", "console-error-line", "uncaught-error-line", "rejection-line"] {
        assert!(!all.contains(unseen), "{unseen} reached CDP without Runtime: {all}");
    }
    let _ = writeln!(std::io::stderr(), "log lines without Runtime: {:?}", activity.log);
}

// --- Contexts and persistence --------------------------------------------

fn login_site() -> Server {
    Server::start(Arc::new(|path: &str| {
        if let Some(who) = path.strip_prefix("/login?as=") {
            let mut reply =
                html(format!("<!doctype html><title>in</title><script>localStorage.setItem('who', '{who}')</script>"))?;
            reply.headers.push(("Set-Cookie".into(), format!("who={who}; Max-Age=3600; Path=/; SameSite=Lax")));
            return Some(reply);
        }
        match path {
            "/whoami" => html(
                "<!doctype html><title>whoami</title><body><script>
                document.body.dataset.me = JSON.stringify({ cookie: document.cookie, stored: localStorage.getItem('who') })</script>",
            ),
            _ => None,
        }
    }))
}

fn whoami(page: &Page, port: u16) -> Value {
    page.navigate(&format!("http://localhost:{port}/whoami")).unwrap();
    json_of(page, None, "document.body.dataset.me")
}

#[test]
fn two_roles_are_signed_in_at_once() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("roles");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let staff = browser.new_page("staff").unwrap();
    let customer = browser.new_page("customer").unwrap();
    assert_ne!(staff.target.context, customer.target.context);
    staff.navigate(&format!("http://localhost:{}/login?as=staff", site.port)).unwrap();
    customer.navigate(&format!("http://localhost:{}/login?as=customer", site.port)).unwrap();
    assert_eq!(whoami(&staff, site.port), json!({ "cookie": "who=staff", "stored": "staff" }));
    assert_eq!(whoami(&customer, site.port), json!({ "cookie": "who=customer", "stored": "customer" }));
    let second_staff = browser.new_page("staff").unwrap();
    assert_eq!(whoami(&second_staff, site.port)["cookie"], "who=staff");
    let fresh = browser.new_page(DEFAULT_CONTEXT).unwrap();
    assert_eq!(whoami(&fresh, site.port), json!({ "cookie": "", "stored": null }));
}

/// The measured answer to "does a named context survive a restart": no. The
/// profile's own context does, cookies and localStorage both.
#[test]
fn only_the_default_context_survives_a_restart() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("restart");
    let first = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let staff = first.new_page("staff").unwrap();
    staff.navigate(&format!("http://localhost:{}/login?as=staff", site.port)).unwrap();
    let own = first.new_page(DEFAULT_CONTEXT).unwrap();
    own.navigate(&format!("http://localhost:{}/login?as=owner", site.port)).unwrap();
    let staff_id = staff.target.context.clone().unwrap();
    first.close();

    let second = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let contexts = second.connection().send(None, "Target.getBrowserContexts", json!({})).unwrap();
    assert!(!contexts["browserContextIds"].as_array().unwrap().iter().any(|id| id == &json!(staff_id)), "{contexts}");
    let staff_again = second.new_page("staff").unwrap();
    assert_eq!(whoami(&staff_again, site.port), json!({ "cookie": "", "stored": null }));
    let own_again = second.new_page(DEFAULT_CONTEXT).unwrap();
    assert_eq!(whoami(&own_again, site.port), json!({ "cookie": "who=owner", "stored": "owner" }));
}

#[test]
fn a_saved_identity_comes_back_in_a_new_context_after_a_restart() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let origin = format!("http://localhost:{}", site.port);
    let dir = TempDir::new("saved");
    let first = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let staff = first.new_page("staff").unwrap();
    staff.navigate(&format!("{origin}/login?as=staff")).unwrap();
    let saved = first.save_state("staff", &[&origin]).unwrap();
    first.close();
    let file = dir.0.join("staff.json");
    std::fs::write(&file, serde_json::to_vec(&saved).unwrap()).unwrap();

    let second = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let before = site.requests("/").len();
    let saved: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    second.restore_state("staff", &saved).unwrap();
    assert_eq!(site.requests("/").len(), before, "restoring reached the server");
    let staff = second.new_page("staff").unwrap();
    assert_eq!(whoami(&staff, site.port), json!({ "cookie": "who=staff", "stored": "staff" }));
    let customer = second.new_page("customer").unwrap();
    assert_eq!(whoami(&customer, site.port), json!({ "cookie": "", "stored": null }));
}

// --- Lifetime ------------------------------------------------------------

fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

fn group_alive(pgid: u32) -> bool {
    unsafe { libc::kill(-(pgid as i32), 0) == 0 }
}

#[test]
fn close_leaves_no_process_behind() {
    let Some(chrome) = chrome() else { return };
    let dir = TempDir::new("close");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity(&chrome)))).unwrap();
    let _page = browser.new_page("staff").unwrap();
    let pid = browser.pid();
    assert!(group_alive(pid));
    let started = Instant::now();
    drop(browser);
    assert!(!alive(pid) && !group_alive(pid), "Chrome's group outlived its Browser");
    let _ = writeln!(std::io::stderr(), "closed in {} ms", started.elapsed().as_millis());
}

const HOLD_ENV: &str = "CREW_AGENT_BROWSER_HOLD";

/// Not a test: the process `chrome_quits_when_its_owner_is_killed` kills.
#[test]
#[ignore]
fn holder() {
    let Ok(dir) = std::env::var(HOLD_ENV) else { return };
    let Some(chrome) = chrome() else { return };
    let browser = Browser::launch(options(&chrome, Path::new(&dir).join("profile").as_path(), None)).unwrap();
    let _page = browser.new_page("staff").unwrap();
    std::fs::write(Path::new(&dir).join("pid.tmp"), browser.pid().to_string()).unwrap();
    std::fs::rename(Path::new(&dir).join("pid.tmp"), Path::new(&dir).join("pid")).unwrap();
    thread::sleep(Duration::from_secs(60));
}

#[test]
fn chrome_quits_when_its_owner_is_killed() {
    let Some(_) = chrome() else { return };
    let dir = TempDir::new("hold");
    struct Holder(Child);
    impl Drop for Holder {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut holder = Holder(
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "agent_browser::tests::holder", "--ignored", "--nocapture"])
            .env(HOLD_ENV, &dir.0)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let pid_file = dir.0.join("pid");
    let until = Instant::now() + Duration::from_secs(60);
    while !pid_file.exists() && Instant::now() < until {
        thread::sleep(Duration::from_millis(50));
    }
    let pid: u32 = std::fs::read_to_string(&pid_file).expect("the holder started Chrome").trim().parse().unwrap();
    assert!(alive(pid));
    let killed = Instant::now();
    let _ = holder.0.kill();
    let _ = holder.0.wait();
    while group_alive(pid) && killed.elapsed() < Duration::from_secs(10) {
        thread::sleep(Duration::from_millis(20));
    }
    let took = killed.elapsed();
    let left = group_alive(pid);
    if left {
        unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
    }
    assert!(!left, "Chrome's group outlived its owner by 10 s");
    let _ = writeln!(std::io::stderr(), "Chrome's group was gone {} ms after its owner was killed", took.as_millis());
}

// --- Measurements ----------------------------------------------------------

/// The pids in Chrome's group (it is the group leader).
fn group_pids(pgid: u32) -> Vec<u32> {
    let out = Command::new("ps").args(["-A", "-o", "pid=,pgid="]).output().unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let pid: u32 = parts.next()?.parse().ok()?;
            let group: u32 = parts.next()?.parse().ok()?;
            (group == pgid).then_some(pid)
        })
        .collect()
}

/// macOS `footprint`'s total over the given processes, in MB.
fn footprint_mb(pids: &[u32]) -> Option<f64> {
    let dir = TempDir::new("footprint");
    let json = dir.0.join("f.json");
    let mut command = Command::new("footprint");
    command.arg("-j").arg(&json);
    for pid in pids {
        command.args(["-p", &pid.to_string()]);
    }
    command.stdout(Stdio::null()).stderr(Stdio::null()).status().ok()?;
    let read: Value = serde_json::from_slice(&std::fs::read(&json).ok()?).ok()?;
    // Counts memory the processes share once, unlike a sum of each one's.
    Some(read["total footprint"].as_f64()? / 1_048_576.0)
}

/// Run on its own: `cargo test -p crew-core agent_browser::tests::measure -- --ignored --nocapture`.
#[test]
#[ignore]
fn measure() {
    let Some(chrome) = chrome() else { return };
    let identity = identity(&chrome);
    let site = Server::start(Arc::new(|path: &str| match path {
        "/plain" => html("<!doctype html><title>plain</title><p>first page"),
        _ => None,
    }));
    let mut colds = Vec::new();
    for round in 0..5 {
        let dir = TempDir::new("cold");
        let started = Instant::now();
        let browser = Browser::launch(options(&chrome, &dir.0, Some(identity.clone()))).unwrap();
        let page = browser.new_page(DEFAULT_CONTEXT).unwrap();
        page.navigate(&format!("http://localhost:{}/plain?{round}", site.port)).unwrap();
        colds.push(started.elapsed().as_millis());
    }
    let _ = writeln!(std::io::stderr(), "cold launch to a loaded first page (ms): {colds:?}");

    let dir = TempDir::new("footprint-run");
    let browser = Browser::launch(options(&chrome, &dir.0, Some(identity.clone()))).unwrap();
    for page in browser.pages() {
        page.close().unwrap();
    }
    let report = |what: &str, groups: &[u32]| {
        thread::sleep(Duration::from_secs(4));
        let pids: Vec<u32> = groups.iter().flat_map(|group| group_pids(*group)).collect();
        let _ =
            writeln!(std::io::stderr(), "{what}: {} processes, {:.0} MB", pids.len(), footprint_mb(&pids).unwrap_or(f64::NAN));
    };
    report("one Chrome, zero pages", &[browser.pid()]);
    let own = browser.new_page(DEFAULT_CONTEXT).unwrap();
    report("one Chrome, one blank page", &[browser.pid()]);
    own.close().unwrap();
    let staff = browser.new_page("staff").unwrap();
    let customer = browser.new_page("customer").unwrap();
    report("one Chrome, two contexts with a blank page each", &[browser.pid()]);
    staff.navigate(&format!("http://localhost:{}/plain", site.port)).unwrap();
    customer.navigate(&format!("http://localhost:{}/plain", site.port)).unwrap();
    report("same, each on a small localhost page", &[browser.pid()]);
    drop(browser);

    let dirs = [TempDir::new("per-identity-a"), TempDir::new("per-identity-b")];
    let browsers: Vec<Browser> =
        dirs.iter().map(|dir| Browser::launch(options(&chrome, &dir.0, Some(identity.clone()))).unwrap()).collect();
    let pids: Vec<u32> = browsers.iter().map(Browser::pid).collect();
    report("two Chromes (one per identity), a blank page each", &pids);
}

// --- Through the browser tools -------------------------------------------

fn own_tools(chrome: &Path, dir: &Path) -> crate::browser_tools::BrowserTools {
    own_tools_on(chrome, crate::store::Store::open(dir.join("crew.sqlite3")).unwrap())
}

fn own_tools_on(chrome: &Path, store: crate::store::Store) -> crate::browser_tools::BrowserTools {
    let tools = crate::browser_tools::BrowserTools::new(
        store,
        crate::browser_relay::BrowserRelay::new(),
        crate::browser_leases::Leases::new(),
    );
    let chrome = chrome.to_path_buf();
    tools.own().set_resolver(Arc::new(move || Some(chrome.clone())));
    tools
}

fn said(out: &Value) -> String {
    out.as_array().into_iter().flatten().filter_map(|block| block["text"].as_str()).collect::<Vec<_>>().join("\n")
}

fn uid_of(snapshot: &str, line: &str) -> String {
    let found = snapshot.lines().find(|l| l.contains(line)).unwrap_or_else(|| panic!("no {line} in\n{snapshot}"));
    found.trim().strip_prefix("uid=").unwrap().split(' ').next().unwrap().to_string()
}

#[test]
fn the_tools_drive_a_checkout_in_the_own_browser() {
    let Some(chrome) = chrome() else { return };
    let (shop, card) = checkout_sites();
    let dir = TempDir::new("own-tools");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args);

    let opened = said(&call("open_tab", json!({ "url": format!("http://localhost:{}/checkout", shop.port) })).unwrap());
    assert!(opened.contains("in your own browser"), "{opened}");
    let tab = opened.split_whitespace().nth(1).unwrap().to_string();
    assert!(tab.starts_with("agent:"), "{opened}");

    let shot = said(&call("browser_snapshot", json!({})).unwrap());
    let card_field = uid_of(&shot, "textbox \"Card number\"");
    let phone = uid_of(&shot, "textbox \"Phone\"");
    let pay = uid_of(&shot, "button \"Pay now\"");
    assert!(shot.contains("Iframe"), "{shot}");

    let filled = said(&call("browser_act", json!({ "action": "fill", "uid": phone, "value": "5551234567" })).unwrap());
    let mut lines = filled.lines();
    assert_eq!(lines.next(), Some("Filled textbox \"Phone\" with \"5551234567\"; it shows \"(555) 123-4567\"."));
    assert_eq!(lines.next(), Some("Changed on the page:"));
    assert!(filled.contains(&format!("uid={phone} textbox \"Phone\" value=\"(555) 123-4567\"")), "{filled}");
    assert!(!filled.contains("Pay now"), "only what changed: {filled}");
    let filled = said(&call("browser_act", json!({ "action": "fill", "uid": card_field, "value": "4111111111111111" })).unwrap());
    assert!(filled.contains("it shows \"4111 1111 1111 1111\""), "{filled}");
    let clicked = said(&call("browser_act", json!({ "action": "click", "uid": pay })).unwrap());
    assert!(clicked.starts_with("Clicked button \"Pay now\". Now at http://localhost:"), "{clicked}");
    let clicks = said(&call("browser_evaluate", json!({ "expression": "pay.dataset.clicks" })).unwrap());
    assert_eq!(clicks, "\"1\"");
    // Real keys reach the card field inside the cross-site frame.
    let frame = tools.own().tab(&tab).unwrap();
    assert_eq!(frame.opener.0, "s-ada");
    let _ = card;

    let image = call("browser_screenshot", json!({ "full_page": true })).unwrap();
    assert_eq!(image[0]["type"], "image");
    let network = said(&call("browser_activity", json!({ "kind": "network" })).unwrap());
    assert!(network.contains(&format!("GET 200 http://localhost:{}/checkout (Document)", shop.port)), "{network}");
    call("browser_evaluate", json!({ "expression": "console.log('hello', 42)" })).unwrap();
    let console = said(&call("browser_activity", json!({ "kind": "console" })).unwrap());
    assert!(console.contains("[log] hello 42"), "localhost is a dev host: {console}");
    let waited = call("browser_wait_for", json!({ "text": "Checkout", "timeout_s": 5 })).unwrap();
    assert_eq!(said(&waited), "\"Checkout\" is on the page.");
    let pressed = said(&call("browser_act", json!({ "action": "press", "key": "Tab" })).unwrap());
    assert!(pressed.starts_with("Pressed Tab. Now at"), "{pressed}");
    let stale = call("browser_act", json!({ "action": "click", "uid": "999_0" })).unwrap_err();
    assert!(stale.contains("no uid"), "{stale}");

    // Several actions in one call, on the uids of the first snapshot; the last lands on another page.
    let steps = json!([
        { "action": "fill", "uid": phone, "value": "" },
        { "action": "click", "uid": phone },
        { "action": "type", "text": "5" },
    ]);
    let did = said(&call("browser_act", json!({ "steps": steps })).unwrap());
    assert!(did.starts_with("1. Filled") && did.contains("\n2. Clicked") && did.contains("\n3. Typed 1 characters."), "{did}");
    assert!(did.contains(&format!("uid={phone} textbox \"Phone\" value=\"")), "{did}");
    call("browser_navigate", json!({ "action": "reload" })).unwrap();
    let old = call("browser_act", json!({ "action": "click", "uid": pay })).unwrap_err();
    assert!(old.starts_with("button \"Pay now\" was on the page before this one.\nAnother page now:\n"), "{old}");
    let pay = uid_of(old.split_once('\n').unwrap().1, "button \"Pay now\"");
    call("browser_act", json!({ "action": "click", "uid": pay })).expect("the answer's uids work");

    // The text to go, and what is there when the one awaited never comes.
    call("browser_evaluate", json!({ "expression": "setTimeout(() => document.body.append('Bye'), 300) && 1" })).unwrap();
    call("browser_wait_for", json!({ "text": "BYE", "timeout_s": 5 })).unwrap();
    call("browser_evaluate", json!({ "expression": "setTimeout(() => document.body.lastChild.remove(), 300) && 1" })).unwrap();
    let gone = call("browser_wait_for", json!({ "text": "Bye", "gone": true, "timeout_s": 5 })).unwrap();
    assert_eq!(said(&gone), "\"Bye\" is no longer on the page.");
    let never = call("browser_wait_for", json!({ "text": "Bye", "timeout_s": 1 })).unwrap_err();
    assert!(never.starts_with("\"Bye\" did not appear within 1 s. On the page now:\nuid="), "{never}");
    assert!(never.contains("button \"Pay now\""), "{never}");

    let listed = said(&call("list_tabs", json!({})).unwrap());
    assert!(listed.contains(&tab) && listed.contains("your own browser, in the background"), "{listed}");
    assert_eq!(said(&call("close_tab", json!({})).unwrap()), format!("Closed {tab}."));
    assert!(said(&call("list_tabs", json!({})).unwrap()).starts_with("No browser tabs"));
    tools.own().shutdown();
}

/// `*.spike.test` is a site out on the network as far as Crew can tell; the
/// resolver rule only points it at this machine.
fn spike_tools(chrome: &Path, dir: &Path) -> (crate::browser_tools::BrowserTools, crate::store::Store) {
    let store = crate::store::Store::open(dir.join("crew.sqlite3")).unwrap();
    let tools = own_tools_on(chrome, store.clone());
    tools.own().set_extra_args(vec!["--host-resolver-rules=MAP *.spike.test 127.0.0.1".into()]);
    (tools, store)
}

#[test]
fn a_bad_certificate_is_the_users_call_and_the_console_is_read_on_dev_hosts_only() {
    let Some(chrome) = chrome() else { return };
    let Some(tls) = TlsServer::start(&[("secure.html", "<!doctype html><title>secure</title><p id=ok>secure ok</p>")]) else {
        return;
    };
    let site = Server::start(Arc::new(|path: &str| match path.split('?').next().unwrap_or("") {
        "/plain" => html("<!doctype html><title>plain</title><script>console.log('page-line')</script>"),
        _ => None,
    }));
    let dir = TempDir::new("certs-tools");
    let (tools, store) = spike_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));

    // Loopback: accepted, as a dev server's own certificate.
    let opened = call("open_tab", json!({ "url": format!("https://localhost:{}/secure.html", tls.port) })).unwrap();
    assert!(opened.contains("\"secure\""), "{opened}");

    // Anywhere else, only once the user accepted it in their browser.
    let staging = format!("https://api.spike.test:{}/secure.html", tls.port);
    let refused = call("browser_navigate", json!({ "url": staging })).unwrap_err();
    assert!(refused.starts_with(&format!("Could not load {staging}: net::ERR_CERT_")), "{refused}");
    assert!(
        refused.ends_with(
            "Only the user can accept api.spike.test's certificate: once they do in Crew's browser, it works here too."
        ),
        "{refused}"
    );
    crate::settings::set(
        &store,
        crate::agent_browser::CERT_EXCEPTIONS_KEY,
        Some("[\"api.spike.test\"]"),
        crate::settings::GLOBAL,
    )
    .unwrap();
    let loaded = call("browser_navigate", json!({ "url": staging })).unwrap();
    assert_eq!(loaded, format!("Now at {staging} — \"secure\""));

    // A page out there keeps its console to itself.
    let shop = format!("http://shop.spike.test:{}/plain", site.port);
    call("browser_navigate", json!({ "url": shop })).unwrap();
    let console = call("browser_activity", json!({ "kind": "console" })).unwrap();
    assert!(console.starts_with("This page's own console is not read") && !console.contains("page-line"), "{console}");
    // Nor when the page itself leaves a read one for it.
    call("browser_navigate", json!({ "url": staging })).unwrap();
    call("browser_evaluate", json!({ "expression": format!("location.href = '{shop}?again'") })).unwrap();
    thread::sleep(Duration::from_millis(300));
    thread::sleep(Duration::from_millis(500));
    let console = call("browser_activity", json!({ "kind": "console" })).unwrap();
    assert!(!console.contains("page-line"), "{console}");
    // Named a dev host for this workspace, it is read.
    crate::settings::set(
        &store,
        &format!("{}.w1", crate::agent_browser::DEV_HOSTS_KEY),
        Some("[\"shop.spike.test\"]"),
        crate::settings::GLOBAL,
    )
    .unwrap();
    call("browser_navigate", json!({ "url": shop })).unwrap();
    let console = call("browser_activity", json!({ "kind": "console" })).unwrap();
    assert!(console.contains("[log] page-line"), "{console}");
    tools.own().shutdown();
}

#[test]
fn own_tabs_close_when_idle_and_with_their_session() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("idle-tools");
    let tools = own_tools(&chrome, &dir.0);
    tools.own().set_idle(Duration::from_millis(300), Duration::from_secs(600));
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let url = json!({ "url": format!("http://localhost:{}/whoami", site.port) });
    tools.call("w1", &ada, "open_tab", &url).unwrap();
    // Generous: under a loaded machine each round of the reaper is several CDP calls.
    let until = Instant::now() + Duration::from_secs(30);
    while !tools.own().tabs("w1").is_empty() {
        assert!(Instant::now() < until, "an idle tab stayed open");
        thread::sleep(Duration::from_millis(50));
    }
    tools.own().set_idle(Duration::from_secs(600), Duration::from_secs(600));
    tools.call("w1", &ada, "open_tab", &url).unwrap();
    assert_eq!(tools.own().tabs("w1").len(), 1);
    tools.session_gone("s-ada");
    assert!(tools.own().tabs("w1").is_empty());
    tools.own().shutdown();
}

/// A `crewd` that died without closing Chrome leaves its group on the list;
/// the next one's sweep ends it.
#[test]
fn a_crashed_daemons_chrome_is_swept() {
    let Some(chrome) = chrome() else { return };
    let dir = TempDir::new("sweep");
    let list = dir.0.join("agent-groups.json");
    let tools = own_tools(&chrome, &dir.0);
    tools.own().set_registry(Some(Arc::new(crate::agent_groups::Registry::new(list.clone()))));
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    tools.call("w1", &ada, "open_tab", &json!({ "url": "about:blank#x" })).unwrap_err();
    let site = login_site();
    tools.call("w1", &ada, "open_tab", &json!({ "url": format!("http://localhost:{}/whoami", site.port) })).unwrap();
    let pid = tools.own().pid().expect("running");
    let listed = std::fs::read_to_string(&list).unwrap();
    assert!(listed.contains(&format!("\"pgid\":{pid}")), "{listed}");
    crate::agent_groups::sweep(&list);
    let until = Instant::now() + Duration::from_secs(5);
    while group_alive(pid) {
        assert!(Instant::now() < until, "the sweep left Chrome's group running");
        thread::sleep(Duration::from_millis(20));
    }
    tools.own().shutdown();
}

/// A phone tab is the phone's size. A page wider than the phone makes
/// Chrome widen the layout viewport to fit it, as on a real phone: that, not
/// the window, is what a 400x866 reading is.
#[test]
fn a_mobile_tab_is_390_by_844() {
    let Some(chrome) = chrome() else { return };
    let site = Server::start(Arc::new(|path: &str| {
        match path {
        "/fits" => html("<!doctype html><meta name=viewport content='width=device-width, initial-scale=1'><div>fits</div>"),
        "/wide" => html("<!doctype html><meta name=viewport content='width=device-width, initial-scale=1'><div style='width:400px'>wide</div>"),
        _ => None,
    }
    }));
    let dir = TempDir::new("phone-tools");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));
    let size = "JSON.stringify([innerWidth, innerHeight, screen.width, screen.height, devicePixelRatio])";
    call("open_tab", json!({ "url": format!("http://localhost:{}/fits", site.port), "device": "mobile" })).unwrap();
    assert_eq!(call("browser_evaluate", json!({ "expression": size })).unwrap(), "\"[390,844,390,844,3]\"");
    // A second phone tab in the same jar, after a desktop one, is the same size.
    call("close_tab", json!({})).unwrap();
    call("open_tab", json!({ "url": format!("http://localhost:{}/fits", site.port) })).unwrap();
    call("open_tab", json!({ "url": format!("http://localhost:{}/fits", site.port), "device": "mobile" })).unwrap();
    assert_eq!(call("browser_evaluate", json!({ "expression": size })).unwrap(), "\"[390,844,390,844,3]\"");
    call("browser_navigate", json!({ "url": format!("http://localhost:{}/wide", site.port) })).unwrap();
    let wide = call("browser_evaluate", json!({ "expression": "innerWidth" })).unwrap();
    assert_eq!(wide, "408", "the 400px box and the body's 8px margin");
    tools.own().shutdown();
}

#[test]
fn list_tabs_names_who_opened_an_unnamed_jar_for_any_holder() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("names");
    let tools = own_tools(&chrome, &dir.0);
    let url = json!({ "url": format!("http://localhost:{}/whoami", site.port) });
    let user = crate::browser_leases::Holder::user();
    let james = crate::browser_leases::Holder::session("s-james", "James");
    tools.call("w1", &user, "open_tab", &url).unwrap();
    tools.call("w1", &james, "open_tab", &url).unwrap();
    let listed = said(&tools.call("w1", &user, "list_tabs", &json!({})).unwrap());
    assert!(listed.contains("private cookies of the user") && listed.contains("private cookies of James"), "{listed}");
    assert!(!listed.contains("'s own"), "{listed}");
    tools.own().shutdown();
}

/// No Chrome here: the first `open_tab` starts the download and says how far
/// it got rather than going quiet; it is not sent to the user's browser.
#[test]
fn a_machine_without_chrome_hears_that_it_is_downloading() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}/chrome.zip", listener.local_addr().unwrap().port());
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            thread::spawn(move || {
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf);
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: 50000000\r\n\r\n");
                for _ in 0..200 {
                    if stream.write_all(&[0u8; 65536]).is_err() {
                        return;
                    }
                    thread::sleep(Duration::from_millis(20));
                }
            });
        }
    });
    let dir = TempDir::new("download");
    let store = crate::store::Store::open(dir.0.join("crew.sqlite3")).unwrap();
    let tools = crate::browser_tools::BrowserTools::new(
        store,
        crate::browser_relay::BrowserRelay::new(),
        crate::browser_leases::Leases::new(),
    );
    tools.own().set_resolver(Arc::new(|| None));
    let pin = install::Pin {
        version: "1.0".into(),
        platform: "test".into(),
        bytes: 50_000_000,
        sha256: "0".repeat(64),
        executable: "chrome".into(),
        url,
    };
    tools.own().set_installer(Ok(install::Installer::new(dir.0.join("chrome"), pin)));
    tools.own().set_install_wait(Duration::from_millis(500));
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let said = tools.call("w1", &ada, "open_tab", &json!({ "url": "http://localhost:1/" })).unwrap_err();
    assert!(said.starts_with("Your own browser is being set up: Crew is downloading Chrome for the first time ("), "{said}");
    assert!(said.contains(" of 50 MB)"), "{said}");
}

/// `show_tab` carries what Chrome would send to the page and nothing else:
/// the host's and its parents' cookies, `Secure` ones only to https; never a
/// sibling's host-only cookie nor another site's.
#[test]
fn show_tab_carries_exactly_the_cookies_chrome_would_send_to_the_page() {
    let Some(chrome) = chrome() else { return };
    let Some(tls) = TlsServer::start(&[("x", "<!doctype html><title>x</title>")]) else { return };
    let site = Server::start(Arc::new(|_: &str| html("<!doctype html><title>x</title>")));
    let dir = TempDir::new("handoff");
    let (tools, store) = spike_tools(&chrome, &dir.0);
    tools.own().set_extra_args(vec!["--host-resolver-rules=MAP *.shop.test 127.0.0.1".into()]);
    crate::settings::set(&store, crate::agent_browser::CERT_EXCEPTIONS_KEY, Some("[\"a.shop.test\"]"), crate::settings::GLOBAL)
        .unwrap();
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let opened =
        said(&tools.call("w1", &ada, "open_tab", &json!({ "url": format!("http://a.shop.test:{}/x", site.port) })).unwrap());
    let tab = opened.split_whitespace().nth(1).unwrap().to_string();
    let (browser, jar) = tools.own().jar_of(&tab).unwrap();
    let cookie = |name: &str, place: Value| {
        let mut cookie = json!({ "name": name, "value": "v", "path": "/" });
        for (key, value) in place.as_object().unwrap() {
            cookie[key] = value.clone();
        }
        cookie
    };
    let jar_cookies = json!([
        cookie("host", json!({ "url": "http://a.shop.test/" })),
        cookie("parent", json!({ "domain": ".shop.test" })),
        cookie("sibling", json!({ "url": "http://b.shop.test/" })),
        cookie("other", json!({ "url": "http://other.test/" })),
        cookie("sec", json!({ "url": "https://a.shop.test/", "secure": true })),
    ]);
    let mut params = json!({ "cookies": jar_cookies });
    if let Some(id) = jar {
        params["browserContextId"] = json!(id);
    }
    browser.connection().send(None, "Storage.setCookies", params).unwrap();
    let names = |handoff: crate::agent_browser::Handoff| {
        let mut names: Vec<String> = handoff.cookies.into_iter().map(|cookie| cookie.name).collect();
        names.sort();
        names
    };
    assert_eq!(names(tools.own().handoff(&tab).unwrap()), ["host", "parent"]);
    tools.call("w1", &ada, "browser_navigate", &json!({ "url": format!("https://a.shop.test:{}/x", tls.port) })).unwrap();
    let handoff = tools.own().handoff(&tab).unwrap();
    assert_eq!(handoff.site, "a.shop.test");
    assert_eq!(names(handoff), ["host", "parent", "sec"]);
    tools.own().shutdown();
}

/// A named jar is kept on disk for the user alone, and goes with its
/// workspace; a session's unnamed jar is never written.
#[test]
fn saved_identities_are_private_and_go_with_their_workspace() {
    use std::os::unix::fs::PermissionsExt;
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("jars-on-disk");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let login = |identity: Option<&str>| {
        let mut args = json!({ "url": format!("http://localhost:{}/login?as=staff", site.port) });
        if let Some(name) = identity {
            args["identity"] = json!(name);
        }
        let opened = said(&tools.call("w1", &ada, "open_tab", &args).unwrap());
        tools.call("w1", &ada, "close_tab", &json!({ "tab": opened.split_whitespace().nth(1).unwrap() })).unwrap();
    };
    login(None);
    let saved = dir.0.join("agent-browser/identities");
    assert!(!saved.exists(), "an unnamed jar reached the disk");
    login(Some("staff"));
    let file = saved.join("w1/staff.json");
    assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(std::fs::metadata(saved.join("w1")).unwrap().permissions().mode() & 0o777, 0o700);
    assert!(std::fs::read_to_string(&file).unwrap().contains("who"), "the cookie is in it");
    tools.workspace_gone("w1");
    assert!(!saved.join("w1").exists());
    tools.own().shutdown();
}

// --- Review fixes ------------------------------------------------------------

fn tab_of(opened: &str) -> String {
    opened.split_whitespace().find(|word| word.starts_with("agent:")).expect(opened).trim_end_matches([',', '.']).to_string()
}

#[test]
fn a_dialog_is_answered_at_once_and_reported() {
    let Some(chrome) = chrome() else { return };
    let site = Server::start(Arc::new(|_: &str| {
        html(
            r#"<!doctype html><title>d</title>
            <button onclick="document.body.dataset.said = String(confirm('Delete everything?'))">Delete</button>
            <button onclick="alert('Saved'); document.body.dataset.alerted = 'yes'">Save</button>"#,
        )
    }));
    let dir = TempDir::new("dialogs");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));
    call("open_tab", json!({ "url": format!("http://localhost:{}/", site.port) })).unwrap();
    let shot = call("browser_snapshot", json!({})).unwrap();
    let started = Instant::now();
    let clicked = call("browser_act", json!({ "action": "click", "uid": uid_of(&shot, "button \"Delete\"") })).unwrap();
    assert!(started.elapsed() < Duration::from_secs(5), "the dialog held the click");
    assert!(clicked.contains("A confirm dialog appeared and was dismissed: \"Delete everything?\""), "{clicked}");
    assert_eq!(call("browser_evaluate", json!({ "expression": "document.body.dataset.said" })).unwrap(), "\"false\"");
    let clicked = call("browser_act", json!({ "action": "click", "uid": uid_of(&shot, "button \"Save\"") })).unwrap();
    assert!(clicked.contains("An alert dialog appeared and was accepted: \"Saved\""), "{clicked}");
    let console = call("browser_activity", json!({ "kind": "console" })).unwrap();
    assert!(console.contains("[dialog] confirm dismissed: Delete everything?"), "{console}");
    tools.own().shutdown();
}

/// Same-site frames share their page's process and session: their nodes are
/// in the snapshot, under their `<iframe>`, and act by uid, at any depth.
#[test]
fn same_site_frames_are_read_and_reached_at_any_depth() {
    let Some(chrome) = chrome() else { return };
    let card = Server::start(Arc::new(|path: &str| match path {
        "/card" => html(
            r#"<!doctype html><title>card</title><p>card frame</p>
            <iframe srcdoc="<p>deep text</p><input aria-label='Deep field'>"></iframe>"#,
        ),
        _ => None,
    }));
    let card_port = card.port;
    let site = Server::start(Arc::new(move |path: &str| match path {
        "/" => html(format!(
            r#"<!doctype html><title>frames</title>
            <iframe srcdoc="<p>srcdoc text</p><button onclick=&quot;document.body.dataset.hit='yes'&quot;>In srcdoc</button>"></iframe>
            <iframe src="/inner"></iframe>
            <iframe src="http://127.0.0.1:{card_port}/card"></iframe>"#
        )),
        "/inner" => html("<!doctype html><title>inner</title><input aria-label='Same field'>"),
        _ => None,
    }));
    let dir = TempDir::new("same-site");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));
    call("open_tab", json!({ "url": format!("http://localhost:{}/", site.port) })).unwrap();
    call("browser_wait_for", json!({ "text": "deep text", "timeout_s": 10 })).expect("wait_for reaches a frame in a frame");
    let shot = call("browser_snapshot", json!({})).unwrap();
    for name in ["button \"In srcdoc\"", "textbox \"Same field\"", "textbox \"Deep field\""] {
        assert!(shot.contains(name), "{name} missing:\n{shot}");
    }
    call("browser_act", json!({ "action": "click", "uid": uid_of(&shot, "button \"In srcdoc\"") })).unwrap();
    let filled =
        call("browser_act", json!({ "action": "fill", "uid": uid_of(&shot, "textbox \"Same field\""), "value": "same" }))
            .unwrap();
    assert!(filled.starts_with("Filled textbox \"Same field\" with \"same\"."), "{filled}");
    assert!(filled.contains("textbox \"Same field\" value=\"same\" focused"), "{filled}");
    let filled =
        call("browser_act", json!({ "action": "fill", "uid": uid_of(&shot, "textbox \"Deep field\""), "value": "deep" }))
            .unwrap();
    assert!(filled.starts_with("Filled textbox \"Deep field\" with \"deep\"."), "{filled}");
    let shot = call("browser_snapshot", json!({})).unwrap();
    assert!(
        shot.contains("textbox \"Deep field\" value=\"deep\"") && shot.contains("textbox \"Same field\" value=\"same\""),
        "{shot}"
    );
    tools.own().shutdown();
}

#[test]
fn two_opens_of_one_identity_at_once_share_its_jar() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("one-jar");
    let tools = own_tools(&chrome, &dir.0);
    let url = format!("http://localhost:{}/whoami", site.port);
    let opens: Vec<_> = ["s-ada", "s-bob"]
        .into_iter()
        .map(|who| {
            let (tools, url) = (tools.clone(), url.clone());
            thread::spawn(move || {
                let holder = crate::browser_leases::Holder::session(who, who);
                tab_of(&said(&tools.call("w1", &holder, "open_tab", &json!({ "url": url, "identity": "staff" })).unwrap()))
            })
        })
        .collect();
    let tabs: Vec<String> = opens.into_iter().map(|open| open.join().unwrap()).collect();
    let jars: Vec<Option<String>> = tabs.iter().map(|tab| tools.own().jar_of(tab).unwrap().1).collect();
    assert_eq!(jars[0], jars[1]);
    tools.own().shutdown();
}

/// A popup (`window.open`, an OAuth sign-in) is a tab of the session and jar
/// that opened it, named in the call that opened it and in the list.
#[test]
fn a_popup_is_a_tab_of_its_opener_and_goes_when_it_closes() {
    let Some(chrome) = chrome() else { return };
    let site = Server::start(Arc::new(|path: &str| match path {
        "/" => html(
            r#"<!doctype html><title>app</title>
            <button onclick="window.open('/auth', 'auth', 'width=400,height=500')">Sign in</button>
            <script>addEventListener('message', e => document.body.dataset.token = e.data)</script>"#,
        ),
        "/auth" => html(
            r#"<!doctype html><title>auth</title><button onclick="opener.postMessage('token-123', '*'); window.close()">Allow</button>"#,
        ),
        _ => None,
    }));
    let dir = TempDir::new("popup");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));
    let tab =
        tab_of(&call("open_tab", json!({ "url": format!("http://localhost:{}/", site.port), "identity": "staff" })).unwrap());
    let shot = call("browser_snapshot", json!({})).unwrap();
    let clicked = call("browser_act", json!({ "action": "click", "uid": uid_of(&shot, "button \"Sign in\"") })).unwrap();
    let popup = clicked
        .split_whitespace()
        .find(|word| word.starts_with("agent:") && !word.starts_with(&tab))
        .unwrap_or_else(|| panic!("no popup named: {clicked}"))
        .trim_end_matches([',', '.'])
        .to_string();
    let listed = call("list_tabs", json!({})).unwrap();
    assert!(listed.contains(&popup) && listed.contains("identity staff"), "{listed}");
    assert_eq!(tools.own().tab(&popup).unwrap().opener.0, "s-ada");
    call("browser_wait_for", json!({ "tab": popup, "text": "Allow", "timeout_s": 10 })).unwrap();
    let shot = call("browser_snapshot", json!({ "tab": popup })).unwrap();
    call("browser_act", json!({ "tab": popup, "action": "click", "uid": uid_of(&shot, "button \"Allow\"") })).unwrap();
    // The message reaches the opener a moment after the popup sent it.
    let until = Instant::now() + Duration::from_secs(5);
    while call("browser_evaluate", json!({ "tab": tab, "expression": "document.body.dataset.token" })).unwrap() != "\"token-123\""
    {
        assert!(Instant::now() < until, "the opener never got the token");
        thread::sleep(Duration::from_millis(50));
    }
    let until = Instant::now() + Duration::from_secs(10);
    while tools.own().tab(&popup).is_some() {
        assert!(Instant::now() < until, "the closed popup is still listed");
        thread::sleep(Duration::from_millis(50));
    }
    tools.own().shutdown();
}

/// The user closing a tab ends the call running on it, not 50 s later.
#[test]
fn closing_a_tab_ends_the_call_in_flight_on_it() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("in-flight");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let tab = tab_of(&said(
        &tools.call("w1", &ada, "open_tab", &json!({ "url": format!("http://localhost:{}/whoami", site.port) })).unwrap(),
    ));
    let waiting = {
        let (tools, ada) = (tools.clone(), ada.clone());
        thread::spawn(move || tools.call("w1", &ada, "browser_wait_for", &json!({ "text": "never", "timeout_s": 40 })))
    };
    thread::sleep(Duration::from_millis(500));
    let closed = Instant::now();
    tools.close_own_for_user(&tab).unwrap();
    let out = waiting.join().unwrap();
    assert!(closed.elapsed() < Duration::from_secs(3), "the call ran on for {:?}", closed.elapsed());
    assert_eq!(out.unwrap_err(), crate::agent_browser::USER_CLOSED);
    tools.own().shutdown();
}

#[test]
fn a_download_is_refused_and_said() {
    let Some(chrome) = chrome() else { return };
    let site = Server::start(Arc::new(|path: &str| match path {
        "/" => html(r#"<!doctype html><title>dl</title><a href="/file.csv" download>Get the file</a>"#),
        "/file.csv" => Some(Reply {
            status: 200,
            content_type: "text/csv",
            body: "a,b\n1,2\n".into(),
            headers: vec![("Content-Disposition".into(), "attachment; filename=file.csv".into())],
        }),
        _ => None,
    }));
    let dir = TempDir::new("download-deny");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    let call = |tool: &str, args: Value| tools.call("w1", &ada, tool, &args).map(|out| said(&out));
    call("open_tab", json!({ "url": format!("http://localhost:{}/", site.port) })).unwrap();
    let shot = call("browser_snapshot", json!({})).unwrap();
    let clicked = call("browser_act", json!({ "action": "click", "uid": uid_of(&shot, "link \"Get the file\"") })).unwrap();
    // A download starts after its click returns: told with that call, or with the next.
    thread::sleep(Duration::from_millis(500));
    let console = call("browser_activity", json!({ "kind": "console" })).unwrap();
    let told = format!("{clicked}\n{console}");
    assert_eq!(
        told.matches("Chrome refused to download file.csv: your own browser does not download files yet.").count(),
        1,
        "{told}"
    );
    assert!(console.contains("[download] refused file.csv"), "{console}");
    tools.own().shutdown();
}

#[test]
fn shutdown_does_not_wait_on_a_stuck_call() {
    let Some(chrome) = chrome() else { return };
    let site = login_site();
    let dir = TempDir::new("stuck");
    let tools = own_tools(&chrome, &dir.0);
    let ada = crate::browser_leases::Holder::session("s-ada", "Ada");
    tools
        .call("w1", &ada, "open_tab", &json!({ "url": format!("http://localhost:{}/whoami", site.port), "identity": "staff" }))
        .unwrap();
    let pid = tools.own().pid().unwrap();
    let busy = {
        let (tools, ada) = (tools.clone(), ada.clone());
        thread::spawn(move || tools.call("w1", &ada, "browser_wait_for", &json!({ "text": "never", "timeout_s": 40 })))
    };
    thread::sleep(Duration::from_millis(500));
    let started = Instant::now();
    tools.own().shutdown();
    assert!(started.elapsed() < Duration::from_secs(10), "shutdown took {:?}", started.elapsed());
    assert!(!group_alive(pid), "Chrome outlived the shutdown");
    let _ = busy.join();
}
