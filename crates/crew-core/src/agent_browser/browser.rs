//! One launched Chrome: its targets, its named contexts, and the setup every
//! page, iframe and worker gets before its first script runs.
//!
//! Auto-attach with `waitForDebuggerOnStart` holds each new target paused.
//! The target thread configures it with posts and lets it run last; CDP runs a
//! session's commands in order, so the identity is in place before any script.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::cdp::Event;
use super::identity::Identity;
use super::launch::{self, ChromeProcess, LaunchOptions};
use super::page::{Activity, Page};
use super::Connection;

/// The profile's own context: the one whose cookies are on disk.
pub const DEFAULT_CONTEXT: &str = "default";

/// Fetch's pattern for the documents a page loads, before they are sent.
fn documents() -> Value {
    json!({ "urlPattern": "*", "resourceType": "Document", "requestStage": "Request" })
}

fn auto_attach() -> Value {
    json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true })
}
const ACTIVITY_KEPT: usize = 1500;
const NOTES_KEPT: usize = 50;

#[derive(Clone)]
pub struct BrowserOptions {
    pub launch: LaunchOptions,
    /// Pages, iframes and workers read this, unless a page emulates a phone.
    pub identity: Option<Identity>,
    /// `host` or `host:port` whose certificate errors are accepted; any other
    /// host's are refused, as Chrome would.
    pub insecure_hosts: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Target {
    pub session: String,
    pub target_id: String,
    /// `page`, `iframe`, `worker`, `service_worker`, `shared_worker`, ...
    pub kind: String,
    pub context: Option<String>,
    pub url: String,
    /// The session that auto-attached it; `None` for top-level targets.
    pub parent: Option<String>,
}

/// (page target id, top-level URL) → read its console.
pub type ConsoleRule = Arc<dyn Fn(&str, &str) -> bool + Send + Sync>;
/// (page target id, host, port) → accept a bad certificate.
pub type CertificateRule = Arc<dyn Fn(&str, &str, u16) -> bool + Send + Sync>;

/// What the browser's owner decides for each page.
#[derive(Clone)]
pub struct Policy {
    /// Whether a page (its target id and top-level URL) has its console read.
    /// Reading it takes `Runtime.enable`, which the page can detect.
    pub console: ConsoleRule,
    /// Whether a page (its target id) accepts a bad certificate from this host and port.
    pub certificate: CertificateRule,
}

#[derive(Default)]
pub(crate) struct State {
    policy: Mutex<Option<Policy>>,
    /// Page sessions with `Runtime` on.
    console_on: Mutex<HashSet<String>>,
    /// The host each read page was allowed for: a console line is kept only
    /// while the page is still there, which needs no settings read per line.
    read_for: Mutex<HashMap<String, String>>,
    identity: Option<Identity>,
    targets: Mutex<HashMap<String, Target>>,
    /// Sessions whose setup Chrome has acknowledged.
    ready: Mutex<HashSet<String>>,
    attached: Condvar,
    /// Pages whose identity differs from the browser's, by target id.
    overrides: Mutex<HashMap<String, Identity>>,
    contexts: Mutex<HashMap<String, String>>,
    insecure_hosts: Mutex<HashSet<String>>,
    activity: Mutex<HashMap<String, Activity>>,
    /// The number of the last event the target thread finished with.
    handled: std::sync::atomic::AtomicU64,
    /// Each page's URL, title and whether it is loading, by target id, as
    /// Chrome last reported them: read without asking Chrome.
    pages: Mutex<HashMap<String, PageState>>,
    on_page: Mutex<Option<PageListener>>,
    on_target: Mutex<Option<TargetListener>>,
    /// Popups each page opened, by the page's target id.
    popups: Mutex<HashMap<String, Vec<String>>>,
    notes: std::sync::atomic::AtomicU64,
    /// Pages a tool call is running on.
    busy: Mutex<HashSet<String>>,
}

/// A page that came or went without the owner asking for it.
pub enum TargetEvent {
    /// A page another opened (`window.open`, `target=_blank`): it, and its opener's target id.
    Popup(Target, String),
    Gone(String),
}

pub type TargetListener = Arc<dyn Fn(TargetEvent) + Send + Sync>;

/// Told a page's target id when its URL, title or loading changed.
pub type PageListener = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Clone, Debug, Default)]
pub struct PageState {
    pub url: String,
    pub title: String,
    pub loading: bool,
}

pub struct Browser {
    process: ChromeProcess,
    conn: Connection,
    state: Arc<State>,
    product: String,
    viewport: (u32, u32),
    no_sandbox: Option<String>,
    closed: AtomicBool,
}

/// A named set of cookies and storage, isolated from every other.
#[derive(Clone, Debug)]
pub struct Context {
    pub name: String,
    /// `None` for [`DEFAULT_CONTEXT`].
    pub id: Option<String>,
}

impl Browser {
    pub fn launch(options: BrowserOptions) -> Result<Self, String> {
        let mut launch_options = options.launch.clone();
        if launch_options.user_agent.is_none() {
            launch_options.user_agent = options.identity.as_ref().map(|identity| identity.user_agent.clone());
        }
        let (process, pipe) = launch::spawn(&launch_options)?;
        let conn = Connection::new(pipe.to_chrome, pipe.from_chrome);
        let events = conn.events();
        // A first start on a machine can take long (font caches, a scan of the binary).
        let version = match conn.send_timeout(None, "Browser.getVersion", json!({}), Duration::from_secs(60)) {
            Ok(version) => version,
            Err(err) => {
                conn.close();
                process.stop(Duration::from_secs(2));
                let output = process.output();
                // Its last lines say why; the whole log goes to no agent.
                let lines: Vec<&str> = output.lines().collect();
                let tail = lines[lines.len().saturating_sub(3)..].join("\n");
                return Err(launch::explain_failure(&output).unwrap_or_else(|| format!("Chrome did not start: {err}\n{tail}")));
            }
        };
        let state = Arc::new(State {
            identity: options.identity,
            insecure_hosts: Mutex::new(options.insecure_hosts.into_iter().map(|host| host.to_ascii_lowercase()).collect()),
            ..State::default()
        });
        let worker = TargetWorker { conn: conn.clone(), state: state.clone() };
        thread::Builder::new()
            .name("agent-browser-targets".into())
            .spawn(move || worker.run(events))
            .map_err(|e| e.to_string())?;
        conn.send(None, "Target.setAutoAttach", auto_attach())?;
        // Titles and URLs as they change, without asking each page.
        conn.send(None, "Target.setDiscoverTargets", json!({ "discover": true }))?;
        let _ = conn.send(None, "Browser.setDownloadBehavior", json!({ "behavior": "deny", "eventsEnabled": true }));
        let product = version["product"].as_str().unwrap_or("").to_string();
        Ok(Self {
            process,
            conn,
            state,
            product,
            viewport: launch_options.viewport,
            no_sandbox: launch_options.no_sandbox.clone(),
            closed: AtomicBool::new(false),
        })
    }

    /// Why this Chrome runs without its sandbox, if it does.
    pub fn without_sandbox(&self) -> Option<&str> {
        self.no_sandbox.as_deref()
    }

    pub fn product(&self) -> &str {
        &self.product
    }

    pub fn pid(&self) -> u32 {
        self.process.pid()
    }

    pub fn connection(&self) -> &Connection {
        &self.conn
    }

    pub fn targets(&self) -> Vec<Target> {
        lock(&self.state.targets).values().cloned().collect()
    }

    /// Whether Chrome is still there to drive.
    pub fn alive(&self) -> bool {
        !self.closed.load(Ordering::Acquire) && !self.conn.is_closed() && self.process.running()
    }

    pub fn identity(&self) -> Option<Identity> {
        self.state.identity.clone()
    }

    /// What Chrome last said of a page, without asking it.
    pub fn page_state(&self, target_id: &str) -> Option<PageState> {
        lock(&self.state.pages).get(target_id).cloned()
    }

    pub fn set_target_listener(&self, listener: TargetListener) {
        *lock(&self.state.on_target) = Some(listener);
    }

    /// The popups `target_id` has opened so far.
    pub fn popups_of(&self, target_id: &str) -> Vec<String> {
        lock(&self.state.popups).get(target_id).cloned().unwrap_or_default()
    }

    pub fn set_page_listener(&self, listener: PageListener) {
        *lock(&self.state.on_page) = Some(listener);
    }

    pub fn set_policy(&self, policy: Policy) {
        *lock(&self.state.policy) = Some(policy);
    }

    /// Drops a context and everything in it: its pages, cookies and storage.
    pub fn close_context(&self, name: &str) {
        let Some(id) = lock(&self.state.contexts).remove(name) else { return };
        let _ = self.conn.send(None, "Target.disposeBrowserContext", json!({ "browserContextId": id }));
    }

    /// The named context, created on first use. Contexts made here are
    /// Chrome's off-the-record ones: they live only as long as this process.
    pub fn context(&self, name: &str) -> Result<Context, String> {
        if name == DEFAULT_CONTEXT {
            return Ok(Context { name: name.into(), id: None });
        }
        // Held while Chrome makes it, so two opens of one name share one context.
        let mut contexts = lock(&self.state.contexts);
        if let Some(id) = contexts.get(name) {
            return Ok(Context { name: name.into(), id: Some(id.clone()) });
        }
        let made = self.conn.send_timeout(
            None,
            "Target.createBrowserContext",
            json!({ "disposeOnDetach": false }),
            Duration::from_secs(10),
        )?;
        let id = made["browserContextId"].as_str().ok_or("Chrome made no context.")?.to_string();
        // Downloads have nowhere safe to go yet: refused, and said.
        let _ = self.conn.send_timeout(
            None,
            "Browser.setDownloadBehavior",
            json!({ "behavior": "deny", "browserContextId": id, "eventsEnabled": true }),
            Duration::from_secs(10),
        );
        contexts.insert(name.into(), id.clone());
        Ok(Context { name: name.into(), id: Some(id) })
    }

    pub fn new_page(&self, context: &str) -> Result<Page, String> {
        let context = self.context(context)?;
        let mut params = json!({ "url": "about:blank" });
        if let Some(id) = &context.id {
            params["browserContextId"] = json!(id);
        }
        let made = self.conn.send(None, "Target.createTarget", params)?;
        let target_id = made["targetId"].as_str().ok_or("Chrome made no page.")?.to_string();
        let page = self.page(&target_id, Duration::from_secs(10))?;
        self.fit(&page)?;
        Ok(page)
    }

    /// Sizes the page's window so the page itself is the launch's viewport:
    /// a tab made with `Target.createTarget` gets less of the window than the
    /// first one (1280x776 against 1280x720 at `--window-size=1280,863`,
    /// Chrome 158 on macOS).
    fn fit(&self, page: &Page) -> Result<(), String> {
        let inner = page.evaluate("[innerWidth, innerHeight]")?;
        let (width, height) = (inner[0].as_i64().unwrap_or(0), inner[1].as_i64().unwrap_or(0));
        let (want_width, want_height) = (self.viewport.0 as i64, self.viewport.1 as i64);
        if (width, height) == (want_width, want_height) {
            return Ok(());
        }
        let window = self.conn.send(None, "Browser.getWindowForTarget", json!({ "targetId": page.target.target_id }))?;
        let bounds = &window["bounds"];
        let outer = |key: &str| bounds[key].as_i64().unwrap_or(0);
        self.conn.send(
            None,
            "Browser.setWindowBounds",
            json!({ "windowId": window["windowId"], "bounds": {
                "width": outer("width") + want_width - width, "height": outer("height") + want_height - height } }),
        )?;
        Ok(())
    }

    /// The page with this target id, once it is attached and set up.
    pub fn page(&self, target_id: &str, timeout: Duration) -> Result<Page, String> {
        let until = Instant::now() + timeout;
        let mut targets = lock(&self.state.targets);
        loop {
            let found = targets.values().find(|target| target.target_id == target_id && target.kind == "page");
            if let Some(target) = found.filter(|target| lock(&self.state.ready).contains(&target.session)) {
                return Ok(Page::new(self.conn.clone(), self.state.clone(), target.clone()));
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(format!("Page {target_id} was not attached within {} ms.", timeout.as_millis()));
            }
            targets = self.state.attached.wait_timeout(targets, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    pub fn pages(&self) -> Vec<Page> {
        let targets: Vec<Target> = lock(&self.state.targets).values().filter(|target| target.kind == "page").cloned().collect();
        targets.into_iter().map(|target| Page::new(self.conn.clone(), self.state.clone(), target)).collect()
    }

    pub fn allow_insecure_host(&self, host: &str) {
        lock(&self.state.insecure_hosts).insert(host.to_ascii_lowercase());
    }

    /// A context's cookies, and the localStorage of `origins`, to give a
    /// later context with [`Browser::restore_state`].
    pub fn save_state(&self, context: &str, origins: &[&str]) -> Result<Value, String> {
        let context = self.context(context)?;
        let mut params = json!({});
        if let Some(id) = &context.id {
            params["browserContextId"] = json!(id);
        }
        let cookies = self.conn.send(None, "Storage.getCookies", params)?["cookies"].take();
        let mut storage = serde_json::Map::new();
        if !origins.is_empty() {
            let page = self.new_page(&context.name)?;
            for origin in origins {
                page.open_origin_offline(origin)?;
                let items = page.evaluate("JSON.stringify(Object.entries(localStorage))")?;
                let items: Value = serde_json::from_str(items.as_str().unwrap_or("[]")).unwrap_or(json!([]));
                storage.insert(origin.to_string(), items);
            }
            page.close()?;
        }
        Ok(json!({ "cookies": cookies, "localStorage": storage }))
    }

    /// Puts what [`Browser::save_state`] returned into `context`. Reaches no
    /// server: each origin is opened on a page this side answers itself.
    pub fn restore_state(&self, context: &str, saved: &Value) -> Result<(), String> {
        let context = self.context(context)?;
        let cookies: Vec<Value> = saved["cookies"].as_array().into_iter().flatten().map(cookie_param).collect();
        if !cookies.is_empty() {
            let mut params = json!({ "cookies": cookies });
            if let Some(id) = &context.id {
                params["browserContextId"] = json!(id);
            }
            self.conn.send(None, "Storage.setCookies", params)?;
        }
        let storage = saved["localStorage"].as_object().cloned().unwrap_or_default();
        if !storage.is_empty() {
            let page = self.new_page(&context.name)?;
            for (origin, items) in storage {
                page.open_origin_offline(&origin)?;
                let script = format!(
                    "for (const [k, v] of {}) localStorage.setItem(k, v); localStorage.length",
                    serde_json::to_string(&items).unwrap_or("[]".into())
                );
                page.evaluate(&script)?;
            }
            page.close()?;
        }
        Ok(())
    }

    /// Asks Chrome to quit, then makes sure it and its helpers did.
    pub fn close(&self) {
        if self.closed.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self.conn.send_timeout(None, "Browser.close", json!({}), Duration::from_secs(5));
        self.conn.close();
        self.process.stop(Duration::from_secs(5));
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        self.close();
    }
}

/// `Storage.getCookies` gives `Cookie`s; `setCookies` takes `CookieParam`s.
fn cookie_param(cookie: &Value) -> Value {
    let mut param = serde_json::Map::new();
    for key in [
        "name",
        "value",
        "domain",
        "path",
        "secure",
        "httpOnly",
        "sameSite",
        "priority",
        "sourceScheme",
        "sourcePort",
        "partitionKey",
    ] {
        if let Some(value) = cookie.get(key).filter(|value| !value.is_null()) {
            param.insert(key.into(), value.clone());
        }
    }
    if cookie["session"] != json!(true) {
        if let Some(expires) = cookie.get("expires") {
            param.insert("expires".into(), expires.clone());
        }
    }
    Value::Object(param)
}

struct TargetWorker {
    conn: Connection,
    state: Arc<State>,
}

impl TargetWorker {
    fn run(self, events: mpsc::Receiver<Arc<Event>>) {
        for event in events {
            let seq = event.seq;
            match event.method.as_str() {
                "Target.attachedToTarget" => self.attached(&event),
                "Target.detachedFromTarget" => {
                    if let Some(session) = event.params["sessionId"].as_str() {
                        let gone = lock(&self.state.targets).remove(session);
                        if let Some(page) = gone.filter(|target| target.kind == "page") {
                            self.state.target_event(TargetEvent::Gone(page.target_id));
                        }
                        lock(&self.state.ready).remove(session);
                        lock(&self.state.console_on).remove(session);
                        lock(&self.state.read_for).remove(session);
                    }
                }
                "Page.frameNavigated" => self.navigated(&event),
                "Page.frameStartedNavigating" => self.leaving(&event),
                "Runtime.consoleAPICalled" | "Runtime.exceptionThrown" => self.console(&event),
                "Fetch.requestPaused" => self.document(&event),
                "Target.targetInfoChanged" | "Target.targetCreated" => self.page_info(&event),
                "Target.targetDestroyed" => {
                    if let Some(id) = event.params["targetId"].as_str() {
                        lock(&self.state.pages).remove(id);
                    }
                }
                "Page.frameStartedLoading" | "Page.frameStoppedLoading" => self.loading(&event),
                "Security.certificateError" => self.certificate_error(&event),
                "Network.requestWillBeSent" | "Network.responseReceived" | "Network.loadingFailed" | "Log.entryAdded" => {
                    self.record(&event)
                }
                "Page.javascriptDialogOpening" => self.dialog(&event),
                "Browser.downloadWillBegin" => self.download(&event),
                _ => {}
            }
            self.state.handled.store(seq, Ordering::Release);
        }
    }

    /// Listed at once, so its own frames and workers find their page. A page
    /// is handed out (`ready`) only once Chrome has answered its setup: a
    /// navigation sent before the identity override was acknowledged could
    /// commit in a new renderer without it (seen under load, Chrome 158).
    /// One thread per target, so a slow one holds no other back.
    fn attached(&self, event: &Event) {
        let info = &event.params["targetInfo"];
        let Some(session) = event.params["sessionId"].as_str().map(String::from) else { return };
        let target = Target {
            session: session.clone(),
            target_id: info["targetId"].as_str().unwrap_or("").to_string(),
            kind: info["type"].as_str().unwrap_or("").to_string(),
            context: info["browserContextId"].as_str().map(String::from),
            url: info["url"].as_str().unwrap_or("").to_string(),
            parent: event.session.clone(),
        };
        let opener = info["openerId"].as_str().filter(|_| target.kind == "page").map(String::from);
        if let Some(opener) = &opener {
            // A popup reads as the page that opened it: a phone's opens a phone's.
            let inherited = lock(&self.state.overrides).get(opener).cloned();
            if let Some(identity) = inherited {
                lock(&self.state.overrides).insert(target.target_id.clone(), identity);
            }
            lock(&self.state.popups).entry(opener.clone()).or_default().push(target.target_id.clone());
        }
        let identity = {
            let mut targets = lock(&self.state.targets);
            targets.insert(session.clone(), target.clone());
            let page = page_of(&targets, &session).map(|page| page.target_id.clone());
            page.and_then(|page| lock(&self.state.overrides).get(&page).cloned()).or_else(|| self.state.identity.clone())
        };
        let (conn, state) = (self.conn.clone(), self.state.clone());
        thread::spawn(move || {
            let s = Some(session.as_str());
            let mut setup: Vec<(&str, Value)> = Vec::new();
            match target.kind.as_str() {
                "page" | "iframe" => {
                    setup.push(("Page.enable", json!({})));
                    setup.push(("Network.enable", json!({})));
                    setup.push(("Log.enable", json!({})));
                    if let Some(identity) = &identity {
                        setup.push(("Emulation.setUserAgentOverride", identity.override_params()));
                    }
                    if target.kind == "page" {
                        setup.push(("Security.enable", json!({})));
                        setup.push(("Security.setOverrideCertificateErrors", json!({ "override": true })));
                    }
                }
                "worker" | "shared_worker" | "service_worker" => {
                    if let Some(identity) = &identity {
                        setup.push(("Network.setUserAgentOverride", identity.override_params()));
                        setup.push(("Emulation.setUserAgentOverride", identity.override_params()));
                    }
                }
                _ => {}
            }
            if target.kind != "other" {
                setup.push(("Target.setAutoAttach", auto_attach()));
            }
            // A worker held at its start answers some commands only once it
            // runs (a service worker's Network.setUserAgentOverride, Chrome
            // 158), and it cannot change renderer, so its setup is posted:
            // the session runs it in order before the worker's first line.
            let documents = matches!(target.kind.as_str(), "page" | "iframe");
            for (method, params) in setup {
                let sent = if documents {
                    conn.send_timeout(s, method, params, Duration::from_secs(10)).map(|_| ())
                } else {
                    conn.post(s, method, params)
                };
                // A target may be gone already.
                if let Err(err) = sent {
                    tracing::debug!(kind = %target.kind, method, %err, "agent_browser.setup");
                }
            }
            let _ = conn.post(s, "Runtime.runIfWaitingForDebugger", json!({}));
            lock(&state.ready).insert(session);
            if let Some(opener) = opener {
                state.target_event(TargetEvent::Popup(target.clone(), opener));
            }
            // Under the lock `Browser::page` checks with, so its wait cannot miss this.
            let _targets = lock(&state.targets);
            state.attached.notify_all();
        });
    }

    fn navigated(&self, event: &Event) {
        let frame = &event.params["frame"];
        if frame.get("parentId").is_some_and(|parent| !parent.is_null()) {
            return;
        }
        let Some(session) = &event.session else { return };
        let url = frame["url"].as_str().unwrap_or("").to_string();
        let page = {
            let mut targets = lock(&self.state.targets);
            let Some(target) = targets.get_mut(session) else { return };
            target.url = url.clone();
            (target.kind == "page").then(|| target.target_id.clone())
        };
        if let Some(page) = page {
            let wanted = self.console_wanted(&page, &url);
            if wanted {
                self.state.read_for_host(session, &url);
            }
            self.set_console(session, wanted);
        }
    }

    /// A page leaving for another document: its console stops being read
    /// before the next one can look, unless that one may be read too.
    fn leaving(&self, event: &Event) {
        let Some(session) = &event.session else { return };
        let page =
            lock(&self.state.targets).get(session).filter(|target| target.kind == "page").map(|target| target.target_id.clone());
        let Some(page) = page.filter(|page| event.params["frameId"].as_str() == Some(page)) else { return };
        if !self.console_wanted(&page, event.params["url"].as_str().unwrap_or("")) {
            self.set_console(session, false);
        }
    }

    fn console_wanted(&self, page: &str, url: &str) -> bool {
        self.state.console_wanted(page, url)
    }

    /// A dialog would hold the page, and every call on it, until answered:
    /// it is answered at once, as a careful person would. An alert or a
    /// leave-page prompt is accepted; a confirm or a prompt is dismissed.
    fn dialog(&self, event: &Event) {
        let Some(session) = event.session.as_deref() else { return };
        let kind = event.params["type"].as_str().unwrap_or("dialog").to_string();
        let accept = matches!(kind.as_str(), "alert" | "beforeunload");
        let _ = self.conn.post(Some(session), "Page.handleJavaScriptDialog", json!({ "accept": accept }));
        let message = event.params["message"].as_str().unwrap_or("").to_string();
        let done = if accept { "accepted" } else { "dismissed" };
        let article = if kind.starts_with(['a', 'e', 'i', 'o', 'u']) { "An" } else { "A" };
        let page = page_of(&lock(&self.state.targets), session).map(|page| page.target_id.clone());
        if let Some(page) = page {
            self.state.note(
                &page,
                format!("[dialog] {kind} {done}: {message}"),
                format!("{article} {kind} dialog appeared and was {done}: \"{message}\"."),
            );
        }
    }

    /// A download the page started, refused (see `Browser::context`): the page
    /// whose frame it came from hears so.
    fn download(&self, event: &Event) {
        let name = event.params["suggestedFilename"].as_str().unwrap_or("a file").to_string();
        let url = event.params["url"].as_str().unwrap_or("");
        let frame = event.params["frameId"].as_str().unwrap_or("");
        let page = lock(&self.state.targets)
            .values()
            .find(|target| target.kind == "page" && target.target_id == frame)
            .map(|target| target.target_id.clone());
        // A frame inside a page: the page a call is running on is the likely one.
        let Some(page) = page.or_else(|| self.state.busy_page()) else { return };
        self.state.note(
            &page,
            format!("[download] refused {name} ({url})"),
            format!("Chrome refused to download {name}: your own browser does not download files yet."),
        );
    }

    fn page_info(&self, event: &Event) {
        let info = &event.params["targetInfo"];
        if info["type"] != "page" {
            return;
        }
        let Some(id) = info["targetId"].as_str() else { return };
        let (url, title) = (info["url"].as_str().unwrap_or("").to_string(), info["title"].as_str().unwrap_or("").to_string());
        let changed = {
            let mut pages = lock(&self.state.pages);
            let page = pages.entry(id.to_string()).or_default();
            let changed = page.url != url || page.title != title;
            (page.url, page.title) = (url, title);
            changed
        };
        if changed {
            self.page_changed(id);
        }
    }

    /// A page's own frame starting or stopping a load.
    fn loading(&self, event: &Event) {
        let Some(id) = event.params["frameId"].as_str() else { return };
        let loading = event.method == "Page.frameStartedLoading";
        let changed = {
            let mut pages = lock(&self.state.pages);
            match pages.get_mut(id) {
                Some(page) if page.loading != loading => {
                    page.loading = loading;
                    true
                }
                _ => false,
            }
        };
        if changed {
            self.page_changed(id);
        }
        // Chrome reports a new title with no event of its own (158): read it
        // once the page has loaded, off this thread.
        if !loading {
            let (conn, state, id) = (self.conn.clone(), self.state.clone(), id.to_string());
            thread::spawn(move || state.refresh_page(&conn, &id));
        }
    }

    fn page_changed(&self, id: &str) {
        self.state.page_changed(id);
    }

    /// A document a read page asked for: reading stops before it is fetched
    /// when its page may not be read. `open_offline` answers its own.
    fn document(&self, event: &Event) {
        let Some(session) = event.session.as_deref() else { return };
        let url = event.params["request"]["url"].as_str().unwrap_or("");
        if url.contains("/__crew_") {
            return;
        }
        let go_on = || {
            let _ = self.conn.post(Some(session), "Fetch.continueRequest", json!({ "requestId": event.params["requestId"] }));
        };
        // Paused just as reading stopped (`Fetch.disable` still on its way):
        // a paused request is always let go, or its page would hang.
        if !lock(&self.state.console_on).contains(session) {
            return go_on();
        }
        let page =
            lock(&self.state.targets).get(session).filter(|target| target.kind == "page").map(|target| target.target_id.clone());
        let main = page.as_deref().is_some_and(|page| event.params["frameId"].as_str() == Some(page));
        if main && !self.console_wanted(page.as_deref().unwrap_or(""), url) {
            lock(&self.state.console_on).remove(session);
            // Bounded: this thread lets every other paused request go too.
            let _ = self.conn.send_detectable_within(Some(session), "Runtime.disable", Duration::from_secs(3));
            go_on();
            let _ = self.conn.post(Some(session), "Fetch.disable", json!({}));
            return;
        }
        go_on();
    }

    fn set_console(&self, session: &str, on: bool) {
        self.state.switch_console(&self.conn, session, on, false);
    }

    /// `[level] message (source:line)`, as the window writes a console line.
    fn console(&self, event: &Event) {
        let Some(session) = &event.session else { return };
        // Already in flight when reading stopped, or replayed from a document
        // that may not be read: not this page's to give.
        if !lock(&self.state.console_on).contains(session) {
            return;
        }
        let now = lock(&self.state.targets).get(session).and_then(|target| host_of(&target.url)).map(|(host, _)| host);
        if now.is_none() || lock(&self.state.read_for).get(session.as_str()) != now.as_ref() {
            return;
        }
        let p = &event.params;
        let at = |url: &Value, line: &Value| {
            url.as_str().filter(|url| !url.is_empty()).map(|url| format!(" ({url}:{})", line.as_i64().unwrap_or(0) + 1))
        };
        let line = if event.method == "Runtime.exceptionThrown" {
            let details = &p["exceptionDetails"];
            let text = details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or("error");
            format!("[error] {text}{}", at(&details["url"], &details["lineNumber"]).unwrap_or_default())
        } else {
            let level = match p["type"].as_str().unwrap_or("log") {
                "info" => "log",
                other => other,
            };
            let message = p["args"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|arg| match &arg["value"] {
                    Value::String(text) => text.clone(),
                    Value::Null => arg["unserializableValue"]
                        .as_str()
                        .or(arg["description"].as_str())
                        .or(arg["type"].as_str())
                        .unwrap_or("")
                        .to_string(),
                    other => other.to_string(),
                })
                .collect::<Vec<_>>()
                .join(" ");
            let frame = &p["stackTrace"]["callFrames"][0];
            format!("[{level}] {message}{}", at(&frame["url"], &frame["lineNumber"]).unwrap_or_default())
        };
        let page = page_of(&lock(&self.state.targets), session).map(|page| page.target_id.clone());
        let Some(page) = page else { return };
        let mut activity = lock(&self.state.activity);
        let console = &mut activity.entry(page).or_default().console;
        console.push_back(line);
        if console.len() > ACTIVITY_KEPT {
            console.pop_front();
        }
    }

    /// Only a page's session gets these, for its own frames and subresources.
    fn certificate_error(&self, event: &Event) {
        let Some(id) = event.params["eventId"].as_i64() else { return };
        let url = event.params["requestURL"].as_str().unwrap_or("");
        let page = event
            .session
            .as_deref()
            .and_then(|session| page_of(&lock(&self.state.targets), session).map(|page| page.target_id.clone()));
        let policy = lock(&self.state.policy).clone();
        let allowed = host_of(url).is_some_and(|(host, port)| {
            let listed = {
                let hosts = lock(&self.state.insecure_hosts);
                hosts.contains(&host) || hosts.contains(&format!("{host}:{port}"))
            };
            listed || policy.as_ref().is_some_and(|policy| (policy.certificate)(page.as_deref().unwrap_or(""), &host, port))
        });
        tracing::info!(allowed, kind = event.params["errorType"].as_str().unwrap_or(""), "agent_browser.certificate_error");
        let action = if allowed { "continue" } else { "cancel" };
        let _ = self.conn.post(
            event.session.as_deref(),
            "Security.handleCertificateError",
            json!({ "eventId": id, "action": action }),
        );
        // The refused request only reads as net::ERR_ABORTED, so the reason goes in the page's log.
        if let Some(page) = page {
            let kind = event.params["errorType"].as_str().unwrap_or("");
            let line = json!({ "source": "security", "level": if allowed { "warning" } else { "error" },
                               "text": format!("{kind} certificate {}", if allowed { "accepted" } else { "refused" }),
                               "url": url, "kind": kind, "accepted": allowed, "at": crate::store::now_millis() });
            let mut activity = lock(&self.state.activity);
            let log = &mut activity.entry(page).or_default().log;
            log.push_back(line);
            if log.len() > ACTIVITY_KEPT {
                log.pop_front();
            }
        }
    }

    fn record(&self, event: &Event) {
        let Some(session) = &event.session else { return };
        let page = {
            let targets = lock(&self.state.targets);
            page_of(&targets, session).map(|page| page.target_id.clone())
        };
        let Some(page) = page else { return };
        let mut activity = lock(&self.state.activity);
        let entry = activity.entry(page).or_default();
        let p = &event.params;
        // Chrome's own lines (a failed load, a blocked request) belong in the
        // console as a person sees it, read or not.
        if event.method == "Log.entryAdded" {
            let item = &p["entry"];
            let at = item["url"].as_str().filter(|url| !url.is_empty()).map(|url| format!(" ({url})")).unwrap_or_default();
            entry.console.push_back(format!(
                "[{}] {}{at}",
                item["level"].as_str().unwrap_or("log"),
                item["text"].as_str().unwrap_or("")
            ));
            if entry.console.len() > ACTIVITY_KEPT {
                entry.console.pop_front();
            }
        }
        let (list, line): (&mut VecDeque<Value>, Value) = match event.method.as_str() {
            "Network.requestWillBeSent" => (
                &mut entry.requests,
                json!({ "id": p["requestId"], "method": p["request"]["method"], "url": p["request"]["url"], "type": p["type"] }),
            ),
            "Network.responseReceived" => (
                &mut entry.requests,
                json!({ "id": p["requestId"], "status": p["response"]["status"], "url": p["response"]["url"] }),
            ),
            "Network.loadingFailed" => (
                &mut entry.requests,
                json!({ "id": p["requestId"], "failed": p["errorText"], "blocked": p["blockedReason"], "canceled": p["canceled"] }),
            ),
            "Log.entryAdded" => (
                &mut entry.log,
                json!({ "source": p["entry"]["source"], "level": p["entry"]["level"], "text": p["entry"]["text"], "url": p["entry"]["url"] }),
            ),
            _ => (&mut entry.log, json!({ "dialog": p["type"], "message": p["message"] })),
        };
        list.push_back(line);
        if list.len() > ACTIVITY_KEPT {
            list.pop_front();
        }
    }
}

/// The top-level page a session belongs to, through its parents.
pub(crate) fn page_of<'a>(targets: &'a HashMap<String, Target>, session: &str) -> Option<&'a Target> {
    let mut at = targets.get(session)?;
    for _ in 0..16 {
        if at.kind == "page" {
            return Some(at);
        }
        at = targets.get(at.parent.as_deref()?)?;
    }
    None
}

impl State {
    pub(crate) fn targets(&self) -> std::sync::MutexGuard<'_, HashMap<String, Target>> {
        lock(&self.targets)
    }

    fn target_event(&self, event: TargetEvent) {
        let listener = lock(&self.on_target).clone();
        if let Some(listener) = listener {
            listener(event);
        }
    }

    /// A line for the page's console, and a note for the call it happens during.
    fn note(&self, page: &str, console: String, said: String) {
        let seq = self.notes.fetch_add(1, Ordering::Relaxed) + 1;
        let mut activity = lock(&self.activity);
        let entry = activity.entry(page.to_string()).or_default();
        entry.console.push_back(console);
        if entry.console.len() > ACTIVITY_KEPT {
            entry.console.pop_front();
        }
        entry.notes.push_back((seq, said));
        if entry.notes.len() > NOTES_KEPT {
            entry.notes.pop_front();
        }
    }

    /// The latest note's number, for a call to tell which notes came during it.
    pub(crate) fn notes_seen(&self) -> u64 {
        self.notes.load(Ordering::Relaxed)
    }

    /// The page a call is running on now, when there is one only.
    fn busy_page(&self) -> Option<String> {
        let busy = lock(&self.busy);
        (busy.len() == 1).then(|| busy.iter().next().cloned()).flatten()
    }

    pub(crate) fn set_busy(&self, page: &str, busy: bool) {
        let mut pages = lock(&self.busy);
        if busy {
            pages.insert(page.to_string());
        } else {
            pages.remove(page);
        }
    }

    fn page_changed(&self, id: &str) {
        let listener = lock(&self.on_page).clone();
        if let Some(listener) = listener {
            listener(id);
        }
    }

    /// Asks Chrome for a page's URL and title, and tells the listener when they changed.
    pub(crate) fn refresh_page(&self, conn: &Connection, id: &str) {
        let Ok(info) = conn.send_timeout(None, "Target.getTargetInfo", json!({ "targetId": id }), Duration::from_secs(5)) else {
            return;
        };
        let info = &info["targetInfo"];
        let (url, title) = (info["url"].as_str().unwrap_or("").to_string(), info["title"].as_str().unwrap_or("").to_string());
        let changed = {
            let mut pages = lock(&self.pages);
            let Some(page) = pages.get_mut(id) else { return };
            let changed = page.url != url || page.title != title;
            (page.url, page.title) = (url, title);
            changed
        };
        if changed {
            self.page_changed(id);
        }
    }

    /// Records the host a page's console is read for.
    pub(crate) fn read_for_host(&self, session: &str, url: &str) {
        if let Some((host, _)) = host_of(url) {
            lock(&self.read_for).insert(session.to_string(), host);
        }
    }

    pub(crate) fn console_read(&self, session: &str) -> bool {
        lock(&self.console_on).contains(session)
    }

    pub(crate) fn console_wanted(&self, page: &str, url: &str) -> bool {
        let policy = lock(&self.policy).clone();
        policy.is_some_and(|policy| (policy.console)(page, url))
    }

    /// Turns a page's console reading on or off; `wait` holds until Chrome
    /// has it, for a navigation about to start.
    pub(crate) fn switch_console(&self, conn: &Connection, session: &str, on: bool, wait: bool) {
        let changed = {
            let mut sessions = lock(&self.console_on);
            if on {
                sessions.insert(session.to_string())
            } else {
                sessions.remove(session)
            }
        };
        if !changed {
            return;
        }
        let method = if on { "Runtime.enable" } else { "Runtime.disable" };
        if wait {
            let _ = conn.send_detectable(Some(session), method);
        } else {
            let _ = conn.post_detectable(Some(session), method);
        }
        // While it is read, every document the page asks for waits for
        // `TargetWorker::document` to decide, so a page that sends itself
        // elsewhere cannot run a line there with `Runtime` still on.
        if on {
            let _ = conn.post(Some(session), "Fetch.enable", json!({ "patterns": [documents()] }));
        } else {
            let _ = conn.post(Some(session), "Fetch.disable", json!({}));
        }
    }

    pub(crate) fn set_override(&self, page: &str, identity: Identity) {
        lock(&self.overrides).insert(page.to_string(), identity);
    }

    /// Waits (briefly) until the target thread has handled every event the
    /// pipe delivered so far: what a call's answer came after is then in the
    /// activity it reads.
    pub(crate) fn caught_up(&self, conn: &Connection) {
        let delivered = conn.delivered();
        let until = Instant::now() + Duration::from_secs(1);
        while self.handled.load(Ordering::Acquire) < delivered && Instant::now() < until {
            thread::sleep(Duration::from_millis(2));
        }
    }

    pub(crate) fn activity(&self, page: &str, session: &str) -> Activity {
        let mut activity = lock(&self.activity).get(page).cloned().unwrap_or_default();
        activity.console_read = lock(&self.console_on).contains(session);
        activity
    }
}

fn host_of(url: &str) -> Option<(String, u16)> {
    let url = url::Url::parse(url).ok()?;
    Some((url.host_str()?.to_ascii_lowercase(), url.port_or_known_default()?))
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
