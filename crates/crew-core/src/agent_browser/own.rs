//! The agents' own browser as a place tabs live, beside the user's: one
//! Chrome per daemon, started on the first `open_tab` that wants it, with a
//! cookie jar (a Chrome context) per workspace and identity. The browser
//! tools reach it in-process; `browser_tools` stays the gate that decides who
//! may call (workspace, lease, timeout), so this only does the call.
//!
//! What an agent sees is the window's: the same tool names, uids, snapshot
//! text and wording (`electron/browser/agent-tools.ts`). What differs: an
//! out-of-process iframe's nodes are in the snapshot and act by uid, keys are
//! real key events, and a screenshot never waits for a window to draw.
//!
//! Jars. An unnamed identity is the calling session's alone and goes with it.
//! A named one ("staff") is the workspace's, shared by its sessions, and
//! outlives Chrome: its cookies and the localStorage of the origins its tabs
//! visited are saved when one of its tabs closes and before Chrome quits, and
//! put back the first time it is used in the next Chrome. Chrome's default
//! context holds no page.
//!
//! Lifetime. A tab closes itself [`TAB_IDLE`] after its last call, and when its
//! session is deleted. Chrome quits [`BROWSER_IDLE`] after its last tab.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use super::browser::{Browser, BrowserOptions, Policy, Target};
use super::identity::Identity;
use super::keys;
use super::launch::LaunchOptions;
use super::page::Page;
use super::snapshot::{self, FrameTree, UidTarget};
use crate::agent_groups::Registry;
use crate::store::Store;

/// Tab ids of this browser; the user's are `browser:<uuid>`.
pub const TAB_PREFIX: &str = "agent:";
/// Hostnames whose invalid certificate the user accepted in their own
/// browser: a JSON array of lowercase names, in the global settings.
pub const CERT_EXCEPTIONS_KEY: &str = "browser.cert_exceptions";
/// `browser.dev_hosts.<workspace id>`: a JSON array of the hosts, beyond
/// loopback and private networks, whose pages get their console read.
pub const DEV_HOSTS_KEY: &str = "browser.dev_hosts";

pub const TAB_IDLE: Duration = Duration::from_secs(10 * 60);
pub const BROWSER_IDLE: Duration = Duration::from_secs(5 * 60);

const LOAD_WAIT: Duration = Duration::from_secs(30);
/// A click that starts a navigation is answered once the new page has loaded, up to this.
const SETTLE: Duration = Duration::from_secs(10);
const SETTLE_START: Duration = Duration::from_millis(200);
const EVAL_MAX: usize = 20_000;
const FULL_PAGE_MAX: f64 = 16_384.0;
const PHONE: (u32, u32, f64) = (390, 844, 3.0);
const PREVIEW_WIDTH: f64 = 1280.0;
/// Tabs the user closed that are remembered to say so; past this the list starts over.
const CLOSED_KEPT: usize = 1000;
/// Origins a named jar keeps localStorage for.
const ORIGINS_KEPT: usize = 200;
/// How long `open_tab` waits on a first download before it says how far it got.
const INSTALL_WAIT: Duration = Duration::from_secs(20);
const PREVIEW_QUALITY: u32 = 70;
const PREVIEW_WAIT: Duration = Duration::from_secs(3);

pub type Resolver = Arc<dyn Fn() -> Option<PathBuf> + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Device {
    Desktop,
    Mobile,
}

impl Device {
    pub fn parse(name: Option<&str>) -> Result<Self, String> {
        match name.unwrap_or("desktop") {
            "desktop" => Ok(Self::Desktop),
            "mobile" => Ok(Self::Mobile),
            other => Err(format!("device is desktop or mobile, not {other}")),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
        }
    }
}

/// Why a tab did not open here.
#[derive(Debug)]
pub enum OpenError {
    /// This machine has no Chrome to run, or it would not start.
    Unavailable(String),
    /// Chrome is being downloaded; a later call will find it.
    Downloading(String),
    Failed(String),
}

/// A tab as `list_tabs` shows it.
#[derive(Clone, Debug)]
pub struct OwnTab {
    pub id: String,
    pub workspace_id: String,
    pub url: String,
    pub title: String,
    pub identity: Option<String>,
    pub device: Device,
    /// The holder key and name of the session that opened it.
    pub opener: (String, String),
}

struct Tab {
    info: OwnTab,
    /// The jar: the Chrome context it lives in.
    context: String,
    page: Page,
    /// The Chrome it was opened in; a tab outlives no restart.
    browser: Weak<Browser>,
    /// One call at a time, and the uids of the last snapshot.
    calls: Mutex<Uids>,
    last_call: Mutex<Instant>,
    /// The same moment for clients, in milliseconds since the epoch.
    last_used_at: std::sync::atomic::AtomicI64,
    /// The last note about its page the agent was told.
    notes_told: AtomicU64,
}

/// The uids of a tab's last snapshot.
type Uids = HashMap<String, UidTarget>;

struct Running {
    browser: Arc<Browser>,
    /// Named jars already put back in this Chrome.
    restored: HashSet<String>,
    empty_since: Option<Instant>,
}

struct Inner {
    store: Store,
    dir: PathBuf,
    resolver: Mutex<Resolver>,
    registry: Mutex<Option<Arc<Registry>>>,
    running: Mutex<Option<Running>>,
    tabs: Mutex<HashMap<String, Arc<Tab>>>,
    /// Origins each named jar's tabs visited, so a save knows whose
    /// localStorage to keep.
    origins: Mutex<HashMap<String, HashSet<String>>>,
    snapshots: AtomicU64,
    idle: Mutex<(Duration, Duration)>,
    extra_args: Mutex<Vec<String>>,
    reaping: AtomicBool,
    stopped: AtomicBool,
    restoring: Mutex<()>,
    /// Opens under way: Chrome does not quit for want of tabs meanwhile.
    opening: std::sync::atomic::AtomicUsize,
    /// Chrome for Testing, for a machine with no Chrome; `Err` says what to
    /// install instead where there is no build to download.
    installer: Mutex<Result<super::install::Installer, String>>,
    install_wait: Mutex<Duration>,
    /// Told the whole list whenever a tab comes, goes, or changes URL, title or loading.
    on_change: Mutex<Option<TabsListener>>,
    seq: AtomicU64,
    /// Tabs the user closed, and who had opened them: their next call hears why.
    closed_by_user: Mutex<HashMap<String, String>>,
}

pub type TabsListener = Arc<dyn Fn(crew_protocol::AgentBrowserTabs) + Send + Sync>;

/// What the user closed a session's tab for.
pub const USER_CLOSED: &str = "The user closed this tab to stop you. Do not open it again unless they ask.";

/// A page handed from the agents' browser to the user's.
pub struct Handoff {
    pub url: String,
    /// The page's host, whose cookies go along.
    pub site: String,
    pub cookies: Vec<crew_protocol::ImportedCookie>,
}

#[derive(Clone)]
pub struct OwnBrowser {
    inner: Arc<Inner>,
}

impl OwnBrowser {
    /// Its profile and saved identities go in `dir`.
    pub fn new(store: Store, dir: PathBuf) -> Self {
        let resolver: Resolver = Arc::new(|| super::find_chrome().map(|found| found.path));
        Self {
            inner: Arc::new(Inner {
                store,
                dir: dir.clone(),
                resolver: Mutex::new(resolver),
                registry: Mutex::new(None),
                running: Mutex::new(None),
                tabs: Mutex::new(HashMap::new()),
                origins: Mutex::new(HashMap::new()),
                snapshots: AtomicU64::new(0),
                idle: Mutex::new((TAB_IDLE, BROWSER_IDLE)),
                extra_args: Mutex::new(Vec::new()),
                reaping: AtomicBool::new(false),
                stopped: AtomicBool::new(false),
                opening: std::sync::atomic::AtomicUsize::new(0),
                restoring: Mutex::new(()),
                install_wait: Mutex::new(INSTALL_WAIT),
                installer: Mutex::new(super::install::pin().map(|pin| super::install::Installer::new(dir.join("chrome"), pin))),
                on_change: Mutex::new(None),
                seq: AtomicU64::new(crate::store::now_millis().max(0) as u64 * 1000),
                closed_by_user: Mutex::new(HashMap::new()),
            }),
        }
    }

    /// What a machine with no Chrome downloads; `Err` for none (a test's, or a
    /// platform with no build), which is said as given.
    pub fn set_installer(&self, installer: Result<super::install::Installer, String>) {
        *lock(&self.inner.installer) = installer;
    }

    /// How long `open_tab` waits on a first download before it says how far it got.
    pub fn set_install_wait(&self, wait: Duration) {
        *lock(&self.inner.install_wait) = wait;
    }

    /// Where Chrome comes from; a test passes one that finds none.
    pub fn set_resolver(&self, resolver: Resolver) {
        *lock(&self.inner.resolver) = resolver;
    }

    /// The daemon's list of process groups, so a sweep after a crash ends
    /// what Chrome left behind.
    pub fn set_registry(&self, registry: Option<Arc<Registry>>) {
        *lock(&self.inner.registry) = registry;
    }

    /// More Chrome switches for the next start, such as a test's `--host-resolver-rules`.
    pub fn set_extra_args(&self, args: Vec<String>) {
        *lock(&self.inner.extra_args) = args;
    }

    /// How long a tab and then Chrome wait unused before they close.
    pub fn set_idle(&self, tab: Duration, browser: Duration) {
        *lock(&self.inner.idle) = (tab, browser);
    }

    pub fn is_tab(tab: &str) -> bool {
        tab.starts_with(TAB_PREFIX)
    }

    pub fn has(&self, tab: &str) -> bool {
        lock(&self.inner.tabs).contains_key(tab)
    }

    /// Chrome's pid while it runs.
    pub fn pid(&self) -> Option<u32> {
        lock(&self.inner.running).as_ref().filter(|running| running.browser.alive()).map(|running| running.browser.pid())
    }

    pub fn tab(&self, tab: &str) -> Option<OwnTab> {
        lock(&self.inner.tabs).get(tab).map(|tab| tab.info.clone())
    }

    /// The tabs of a workspace, with where each one is now.
    pub fn tabs(&self, workspace_id: &str) -> Vec<OwnTab> {
        let tabs: Vec<Arc<Tab>> =
            lock(&self.inner.tabs).values().filter(|tab| tab.info.workspace_id == workspace_id).cloned().collect();
        let mut out: Vec<OwnTab> = tabs
            .iter()
            .map(|tab| {
                let (url, title) = tab.page.location();
                // Chrome's error page takes the host for its title.
                let title = if tab.page.failed() { "(could not load)".to_string() } else { title };
                OwnTab { url, title, ..tab.info.clone() }
            })
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    pub fn open(
        &self,
        workspace_id: &str,
        opener: (&str, &str),
        url: &str,
        identity: Option<&str>,
        device: Device,
    ) -> Result<(String, Value), OpenError> {
        let identity = identity.map(identity_name).transpose().map_err(OpenError::Failed)?;
        self.inner.opening.fetch_add(1, Ordering::AcqRel);
        let opened = self.open_in(workspace_id, opener, url, identity.as_deref(), device);
        self.inner.opening.fetch_sub(1, Ordering::AcqRel);
        opened
    }

    fn open_in(
        &self,
        workspace_id: &str,
        opener: (&str, &str),
        url: &str,
        identity: Option<&str>,
        device: Device,
    ) -> Result<(String, Value), OpenError> {
        let browser = self.running()?;
        let context = match identity {
            Some(name) => format!("{workspace_id}/identity/{name}"),
            None => format!("{workspace_id}/session/{}", opener.0),
        };
        if let Some(name) = identity {
            // One restore at a time: a second open of the jar waits until it is filled.
            let _restoring = lock(&self.inner.restoring);
            self.restore(&browser, workspace_id, name, &context).map_err(OpenError::Failed)?;
        }
        let page = browser.new_page(&context).map_err(OpenError::Failed)?;
        let page_notes = page.notes_seen();
        if device == Device::Mobile {
            let desktop = browser
                .identity()
                .ok_or_else(|| OpenError::Failed("The browser has no identity to emulate a phone with.".into()))?;
            page.emulate_phone(PHONE.0, PHONE.1, PHONE.2, &desktop).map_err(OpenError::Failed)?;
        }
        let id = format!("{TAB_PREFIX}{}", uuid::Uuid::new_v4());
        let tab = Arc::new(Tab {
            info: OwnTab {
                id: id.clone(),
                workspace_id: workspace_id.to_string(),
                url: url.to_string(),
                title: String::new(),
                identity: identity.map(String::from),
                device,
                opener: (opener.0.to_string(), opener.1.to_string()),
            },
            context,
            page,
            browser: Arc::downgrade(&browser),
            calls: Mutex::new(Uids::default()),
            last_call: Mutex::new(Instant::now()),
            last_used_at: std::sync::atomic::AtomicI64::new(crate::store::now_millis()),
            notes_told: AtomicU64::new(page_notes),
        });
        lock(&self.inner.tabs).insert(id.clone(), tab.clone());
        self.note_busy();
        self.announce();
        let _calls = lock(&tab.calls);
        let text = match tab.page.load(url, LOAD_WAIT) {
            Ok(loaded) => {
                let (now, title) = tab.page.location();
                let still = if loaded { String::new() } else { format!(" It is still loading after {} s.", LOAD_WAIT.as_secs()) };
                let bare = browser
                    .without_sandbox()
                    .map(|why| format!(" Chrome runs without its sandbox on this machine: {why}."))
                    .unwrap_or_default();
                format!(
                    "Opened {id} at {now} — \"{title}\" in your own browser, in the background. It is yours; browser_snapshot reads it.{still}{bare}"
                )
            }
            Err(error) => format!("Opened {id}, but {}", self.load_failure(url, &error)),
        };
        self.visited(&tab);
        Ok((id, json!([{ "type": "text", "text": text }])))
    }

    /// One tool call on one of these tabs, after the gate let it through.
    pub fn call(&self, tab_id: &str, tool: &str, args: &Value) -> Result<Value, String> {
        let tab = lock(&self.inner.tabs).get(tab_id).cloned().ok_or_else(|| format!("There is no tab {tab_id}."))?;
        if tab.browser.upgrade().is_none_or(|browser| !browser.alive()) {
            self.forget(tab_id);
            return Err(format!("{tab_id} closed when its browser stopped. open_tab makes a new one."));
        }
        let mut calls = lock(&tab.calls);
        if self.closed_by_user(tab_id).is_some() {
            return Err(USER_CLOSED.into());
        }
        *lock(&tab.last_call) = Instant::now();
        let target = tab.page.target.target_id.clone();
        let popups = tab.browser.upgrade().map_or(0, |browser| browser.popups_of(&target).len());
        tab.page.set_busy(true);
        let out = self.perform(&tab, &mut calls, tool, args);
        tab.page.set_busy(false);
        // The user closed it while this ran: that, not what the call ran into, is the answer.
        if self.closed_by_user(tab_id).is_some() {
            return Err(USER_CLOSED.into());
        }
        self.visited(&tab);
        *lock(&tab.last_call) = Instant::now();
        tab.last_used_at.store(crate::store::now_millis(), Ordering::Relaxed);
        if !tab.page.gone() {
            // A script may have changed the title with no load to say so.
            tab.page.refresh();
        }
        // What happened to the page on its own and was not told yet: during
        // this call, or late for the last one (a download starts after its click returns).
        let told = tab.notes_told.load(Ordering::Relaxed);
        let mut said: Vec<String> = tab.page.notes_after(told);
        tab.notes_told.store(tab.page.notes_seen().max(told), Ordering::Relaxed);
        said.extend(self.popups_since(&tab, popups));
        if said.is_empty() {
            return out;
        }
        let said = said.join("\n");
        match out {
            Ok(Value::Array(mut blocks)) => {
                blocks.push(json!({ "type": "text", "text": said }));
                Ok(Value::Array(blocks))
            }
            Ok(other) => Ok(other),
            Err(error) => Err(format!("{error}\n{said}")),
        }
    }

    /// The popups a tab's page opened since it had opened `before`, as lines
    /// naming their new tabs. A popup's tab is set up as it attaches, so this
    /// waits a moment for one that is not yet.
    fn popups_since(&self, tab: &Tab, before: usize) -> Vec<String> {
        let Some(browser) = tab.browser.upgrade() else { return Vec::new() };
        let opened: Vec<String> = browser.popups_of(&tab.page.target.target_id).into_iter().skip(before).collect();
        let until = Instant::now() + Duration::from_secs(3);
        let mut lines = Vec::new();
        for target in opened {
            loop {
                let found = lock(&self.inner.tabs)
                    .values()
                    .find(|other| other.page.target.target_id == target)
                    .map(|other| other.info.id.clone());
                if let Some(id) = found {
                    lines.push(format!("It opened {id}, a new tab of yours with the same cookies: list_tabs shows it."));
                    break;
                }
                if Instant::now() >= until {
                    break;
                }
                thread::sleep(Duration::from_millis(25));
            }
        }
        lines
    }

    /// A page another of these tabs opened: a tab of the same session and
    /// jar, set up as its opener's was.
    fn adopt_popup(&self, browser: &Arc<Browser>, target: Target, opener_target: &str) {
        let opener = lock(&self.inner.tabs).values().find(|tab| tab.page.target.target_id == opener_target).cloned();
        let Some(opener) = opener else { return };
        let Ok(page) = browser.page(&target.target_id, Duration::from_secs(5)) else { return };
        if opener.info.device == Device::Mobile {
            if let Some(desktop) = browser.identity() {
                let _ = page.emulate_phone(PHONE.0, PHONE.1, PHONE.2, &desktop);
            }
        }
        let id = format!("{TAB_PREFIX}{}", uuid::Uuid::new_v4());
        let page_notes = page.notes_seen();
        let tab = Arc::new(Tab {
            info: OwnTab { id: id.clone(), url: target.url.clone(), title: String::new(), ..opener.info.clone() },
            context: opener.context.clone(),
            page,
            browser: Arc::downgrade(browser),
            calls: Mutex::new(Uids::default()),
            last_call: Mutex::new(Instant::now()),
            last_used_at: std::sync::atomic::AtomicI64::new(crate::store::now_millis()),
            notes_told: AtomicU64::new(page_notes),
        });
        lock(&self.inner.tabs).insert(id, tab);
        self.note_busy();
        self.announce();
    }

    /// A page that went on its own (a popup that closed itself): its tab goes.
    fn page_gone(&self, target: &str) {
        let gone: Vec<String> = lock(&self.inner.tabs)
            .values()
            .filter(|tab| tab.page.target.target_id == target)
            .map(|tab| tab.info.id.clone())
            .collect();
        if gone.is_empty() {
            return;
        }
        lock(&self.inner.tabs).retain(|id, _| !gone.contains(id));
        self.note_empty();
        self.announce();
    }

    /// Why a tab that is gone went, when it was the user who closed it.
    pub fn closed_by_user(&self, tab_id: &str) -> Option<&'static str> {
        lock(&self.inner.closed_by_user).contains_key(tab_id).then_some(USER_CLOSED)
    }

    /// The user closes a tab, to stop whoever drives it.
    /// Does not wait for a call running on it: that call ends with [`USER_CLOSED`].
    pub fn close_by_user(&self, tab_id: &str) -> Result<(), String> {
        let tab = lock(&self.inner.tabs).remove(tab_id).ok_or_else(|| format!("There is no tab {tab_id}."))?;
        {
            let mut closed = lock(&self.inner.closed_by_user);
            // Ids are never reused; past the cap the list starts over.
            if closed.len() >= CLOSED_KEPT {
                closed.clear();
            }
            closed.insert(tab_id.to_string(), tab.info.opener.0.clone());
        }
        // Its jar is kept when nothing is running on it; a busy one keeps what it last saved.
        if let (Some(name), Ok(_calls)) = (&tab.info.identity, tab.calls.try_lock()) {
            if let Some(browser) = tab.browser.upgrade().filter(|browser| browser.alive()) {
                self.save(&browser, &tab.info.workspace_id, name, &tab.context);
            }
        }
        let _ = tab.page.close();
        self.note_empty();
        self.announce();
        Ok(())
    }

    /// The user closes every tab a session opened here. How many.
    pub fn close_session_by_user(&self, session_id: &str) -> usize {
        let theirs: Vec<String> = lock(&self.inner.tabs)
            .values()
            .filter(|tab| tab.info.opener.0 == session_id)
            .map(|tab| tab.info.id.clone())
            .collect();
        theirs.iter().filter(|tab| self.close_by_user(tab).is_ok()).count()
    }

    /// Every tab, for a window to show, from what Chrome last reported: no page is asked.
    pub fn listing(&self) -> crew_protocol::AgentBrowserTabs {
        let tabs: Vec<Arc<Tab>> = lock(&self.inner.tabs).values().cloned().collect();
        let mut out: Vec<crew_protocol::AgentBrowserTab> = tabs
            .iter()
            .map(|tab| {
                let state =
                    tab.browser.upgrade().and_then(|browser| browser.page_state(&tab.page.target.target_id)).unwrap_or_default();
                let user = tab.info.opener.0 == crate::browser_leases::Holder::user().key;
                crew_protocol::AgentBrowserTab {
                    tab: tab.info.id.clone(),
                    workspace_id: tab.info.workspace_id.clone(),
                    session_id: (!user).then(|| tab.info.opener.0.clone()),
                    session_name: if user { "you".into() } else { tab.info.opener.1.clone() },
                    identity: tab.info.identity.clone(),
                    device: tab.info.device.name().into(),
                    url: if state.url.is_empty() { tab.info.url.clone() } else { state.url },
                    title: state.title,
                    loading: state.loading,
                    last_used_at: tab.last_used_at.load(Ordering::Relaxed),
                }
            })
            .collect();
        out.sort_by(|a, b| a.tab.cmp(&b.tab));
        crew_protocol::AgentBrowserTabs { seq: self.inner.seq.load(Ordering::Relaxed), tabs: out }
    }

    /// A tab's Chrome and the id of its jar, for a test that fills the jar.
    #[cfg(test)]
    pub(crate) fn jar_of(&self, tab_id: &str) -> Option<(Arc<Browser>, Option<String>)> {
        let tab = lock(&self.inner.tabs).get(tab_id).cloned()?;
        let browser = tab.browser.upgrade()?;
        let id = browser.context(&tab.context).ok()?.id;
        Some((browser, id))
    }

    pub fn set_on_change(&self, listener: TabsListener) {
        *lock(&self.inner.on_change) = Some(listener);
    }

    fn announce(&self) {
        let Some(listener) = lock(&self.inner.on_change).clone() else { return };
        self.inner.seq.fetch_add(1, Ordering::Relaxed);
        listener(self.listing());
    }

    /// What a tab shows now, as a JPEG at most [`PREVIEW_WIDTH`] wide. It
    /// does not wait for the agent's call on the tab, nor count as its use.
    pub fn preview(&self, tab_id: &str) -> Result<crew_protocol::AgentBrowserPreview, String> {
        let tab = lock(&self.inner.tabs).get(tab_id).cloned().ok_or_else(|| format!("There is no tab {tab_id}."))?;
        let (jpeg, width, height) = tab.page.preview(PREVIEW_WIDTH, PREVIEW_QUALITY, PREVIEW_WAIT)?;
        Ok(crew_protocol::AgentBrowserPreview {
            data: base64::engine::general_purpose::STANDARD.encode(jpeg),
            mime_type: "image/jpeg".into(),
            width,
            height,
        })
    }

    /// The page's URL and exactly the cookies Chrome would send to it: the
    /// host's own and its parents' on a dot boundary, by path and `Secure`.
    /// No list of public suffixes is needed: Chrome refuses a cookie set on
    /// one, so a parent's cookie is always the site's own. Host-only cookies
    /// of a sibling (`auth.example.com` for a page on `app.example.com`) stay
    /// behind: carrying them would take a guess at where a site ends.
    pub fn handoff(&self, tab_id: &str) -> Result<Handoff, String> {
        let tab = lock(&self.inner.tabs).get(tab_id).cloned().ok_or_else(|| format!("There is no tab {tab_id}."))?;
        let browser = tab
            .browser
            .upgrade()
            .filter(|browser| browser.alive())
            .ok_or_else(|| format!("{tab_id} closed when its browser stopped."))?;
        let (url, _) = tab.page.location();
        let host = url::Url::parse(&url)
            .ok()
            .filter(|parsed| matches!(parsed.scheme(), "http" | "https"))
            .and_then(|parsed| parsed.host_str().map(str::to_ascii_lowercase))
            .ok_or_else(|| format!("{tab_id} is not on a web page ({url}), so there is nothing to show."))?;
        // The page's own context answers; the Network domain is already on
        // for every page and is not one a page can detect.
        let matched =
            browser.connection().send(Some(&tab.page.target.session), "Network.getCookies", json!({ "urls": [url] }))?;
        let cookies = matched["cookies"].as_array().into_iter().flatten().filter_map(imported).collect();
        Ok(Handoff { url, site: host, cookies })
    }

    /// Closes a tab, keeping its named jar first.
    pub fn close(&self, tab_id: &str) -> Result<(), String> {
        let tab = lock(&self.inner.tabs).remove(tab_id).ok_or_else(|| format!("There is no tab {tab_id}."))?;
        let _calls = lock(&tab.calls);
        if let Some(name) = &tab.info.identity {
            if let Some(browser) = tab.browser.upgrade().filter(|browser| browser.alive()) {
                self.save(&browser, &tab.info.workspace_id, name, &tab.context);
            }
        }
        let _ = tab.page.close();
        self.note_empty();
        self.announce();
        Ok(())
    }

    /// The session is gone: its tabs close, and its own jar goes with them.
    pub fn session_gone(&self, session_id: &str) {
        let mine: Vec<String> = lock(&self.inner.tabs)
            .values()
            .filter(|tab| tab.info.opener.0 == session_id)
            .map(|tab| tab.info.id.clone())
            .collect();
        let contexts: HashSet<String> = lock(&self.inner.tabs)
            .values()
            .filter(|tab| tab.info.opener.0 == session_id && tab.info.identity.is_none())
            .map(|tab| tab.context.clone())
            .collect();
        for tab in mine {
            let _ = self.close(&tab);
        }
        if let Some(running) = lock(&self.inner.running).as_ref() {
            for context in contexts {
                running.browser.close_context(&context);
            }
        }
    }

    /// The workspace was deleted: its tabs close, its jars go, and its saved
    /// identities (cookies and localStorage on disk) are deleted.
    pub fn workspace_gone(&self, workspace_id: &str) {
        self.close_workspace(workspace_id);
        let saved = self.jar_file(workspace_id, "x");
        if let Some(dir) = saved.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The workspace's tabs close and its jars go. What is saved on disk stays.
    pub fn close_workspace(&self, workspace_id: &str) {
        let tabs: Vec<Arc<Tab>> =
            lock(&self.inner.tabs).values().filter(|tab| tab.info.workspace_id == workspace_id).cloned().collect();
        let mut contexts = HashSet::new();
        for tab in tabs {
            lock(&self.inner.tabs).remove(&tab.info.id);
            let _calls = lock(&tab.calls);
            let _ = tab.page.close();
            contexts.insert(tab.context.clone());
        }
        let prefix = format!("{workspace_id}/");
        lock(&self.inner.origins).retain(|context, _| !context.starts_with(&prefix));
        if let Some(running) = lock(&self.inner.running).as_mut() {
            for context in &contexts {
                running.browser.close_context(context);
            }
            running.restored.retain(|context| !context.starts_with(&prefix));
        }
        self.note_empty();
        self.announce();
    }

    /// Workspace `old` is part of `new` now: its saved identities are there,
    /// but for a name both have, and its tabs close as any idle one does.
    pub fn workspace_joined(&self, old: &str, new: &str) {
        let tabs: Vec<Arc<Tab>> = lock(&self.inner.tabs).values().filter(|tab| tab.info.workspace_id == old).cloned().collect();
        for tab in tabs {
            let Some(name) = &tab.info.identity else { continue };
            if let Some(browser) = tab.browser.upgrade().filter(|browser| browser.alive()) {
                self.save(&browser, old, name, &tab.context);
            }
        }
        let folder = |id| self.jar_file(id, "x").parent().map(PathBuf::from);
        if let (Some(from), Some(into)) = (folder(old), folder(new)) {
            for file in std::fs::read_dir(&from).into_iter().flatten().flatten() {
                let to = into.join(file.file_name());
                use std::os::unix::fs::DirBuilderExt;
                let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&into);
                if !to.exists() {
                    if let Err(error) = std::fs::rename(file.path(), &to) {
                        tracing::warn!(%error, "agent_browser.identity_not_moved");
                    }
                }
            }
        }
        self.workspace_gone(old);
    }

    /// The daemon is stopping: named jars are kept, then Chrome quits.
    /// A tab with a call stuck on it is not waited for: its jar keeps what
    /// it last saved, and Chrome is closed (killed, past a few seconds) under it.
    pub fn shutdown(&self) {
        self.inner.stopped.store(true, Ordering::Release);
        let tabs: Vec<Arc<Tab>> = lock(&self.inner.tabs).drain().map(|(_, tab)| tab).collect();
        for tab in tabs {
            let (Some(name), Ok(_calls)) = (&tab.info.identity, tab.calls.try_lock()) else { continue };
            if let Some(browser) = tab.browser.upgrade().filter(|browser| browser.alive()) {
                self.save(&browser, &tab.info.workspace_id, name, &tab.context);
            }
        }
        if let Some(running) = lock(&self.inner.running).take() {
            running.browser.close();
        }
    }

    fn forget(&self, tab_id: &str) {
        lock(&self.inner.tabs).remove(tab_id);
        self.note_empty();
        self.announce();
    }

    // ---- Chrome ---------------------------------------------------------------

    /// The running Chrome, started when there is none.
    fn running(&self) -> Result<Arc<Browser>, OpenError> {
        if let Some(live) = self.live() {
            return Ok(live);
        }
        // Found (or downloaded) with no lock held: a first download takes a while.
        let chrome = self.chrome()?;
        let mut running = lock(&self.inner.running);
        // Another call may have started one meanwhile.
        if let Some(live) = running.as_mut().filter(|live| live.browser.alive()) {
            live.empty_since = None;
            return Ok(live.browser.clone());
        }
        self.launch(&mut running, chrome)
    }

    /// The running Chrome, if it still runs; one that stopped is let go, and its tabs with it.
    fn live(&self) -> Option<Arc<Browser>> {
        let mut running = lock(&self.inner.running);
        if let Some(live) = running.as_mut().filter(|live| live.browser.alive()) {
            live.empty_since = None;
            return Some(live.browser.clone());
        }
        if running.take().is_some() {
            lock(&self.inner.tabs).retain(|_, tab| tab.browser.upgrade().is_some_and(|browser| browser.alive()));
        }
        None
    }

    fn chrome(&self) -> Result<PathBuf, OpenError> {
        let resolver = lock(&self.inner.resolver).clone();
        let chrome = match resolver() {
            Some(chrome) => chrome,
            None => {
                let installer = lock(&self.inner.installer).clone();
                let installer =
                    installer.map_err(|why| OpenError::Unavailable(format!("Google Chrome is not installed here. {why}")))?;
                let wait = *lock(&self.inner.install_wait);
                match installer.ensure(wait) {
                    super::install::Status::Ready(chrome) => chrome,
                    super::install::Status::Downloading(received, total) => {
                        return Err(OpenError::Downloading(super::install::downloading(received, total)));
                    }
                    super::install::Status::Failed(why) => {
                        return Err(OpenError::Unavailable(format!(
                            "Google Chrome is not installed here, and downloading it failed: {why}"
                        )));
                    }
                }
            }
        };
        Ok(chrome)
    }

    fn launch(&self, running: &mut Option<Running>, chrome: PathBuf) -> Result<Arc<Browser>, OpenError> {
        std::fs::create_dir_all(&self.inner.dir).map_err(|e| OpenError::Unavailable(e.to_string()))?;
        let scratch = self.inner.dir.join("tmp");
        let _ = std::fs::create_dir_all(&scratch);
        let identity = Identity::of_binary(&chrome, &scratch, Some(&self.inner.dir.join("identity.json")))
            .map_err(|e| OpenError::Unavailable(format!("Chrome would not start: {e}")))?;
        let mut launch = LaunchOptions::new(chrome, self.inner.dir.join("profile"));
        launch.registry = lock(&self.inner.registry).clone();
        launch.extra_args = lock(&self.inner.extra_args).clone();
        let browser = Browser::launch(BrowserOptions { launch, identity: Some(identity), insecure_hosts: Vec::new() })
            .map_err(|e| OpenError::Unavailable(format!("Chrome would not start: {e}")))?;
        // Chrome's own first tab is in the default context, which holds no page here.
        for page in browser.pages() {
            let _ = page.close();
        }
        browser.set_policy(self.policy());
        let weak = Arc::downgrade(&self.inner);
        browser.set_page_listener(Arc::new(move |target| {
            let Some(inner) = weak.upgrade() else { return };
            let ours = lock(&inner.tabs).values().any(|tab| tab.page.target.target_id == target);
            if ours {
                OwnBrowser { inner }.announce();
            }
        }));
        let browser = Arc::new(browser);
        let (weak, weak_browser) = (Arc::downgrade(&self.inner), Arc::downgrade(&browser));
        browser.set_target_listener(Arc::new(move |event| {
            let (Some(inner), Some(browser)) = (weak.upgrade(), weak_browser.upgrade()) else { return };
            let own = OwnBrowser { inner };
            match event {
                super::browser::TargetEvent::Popup(target, opener) => own.adopt_popup(&browser, target, &opener),
                super::browser::TargetEvent::Gone(target) => own.page_gone(&target),
            }
        }));
        tracing::info!(pid = browser.pid(), "agent_browser.started");
        *running = Some(Running { browser: browser.clone(), restored: HashSet::new(), empty_since: None });
        self.start_reaper();
        Ok(browser)
    }

    fn policy(&self) -> Policy {
        let (console, certificate) = (Arc::downgrade(&self.inner), Arc::downgrade(&self.inner));
        Policy {
            console: Arc::new(move |page, url| {
                let Some(inner) = console.upgrade() else { return false };
                let Some(host) = url::Url::parse(url).ok().and_then(|url| url.host_str().map(str::to_ascii_lowercase)) else {
                    return false;
                };
                let workspace = lock(&inner.tabs)
                    .values()
                    .find(|tab| tab.page.target.target_id == page)
                    .map(|tab| tab.info.workspace_id.clone());
                is_local(&host)
                    || cert_exceptions(&inner.store).contains(&host)
                    || workspace.is_some_and(|workspace| dev_hosts(&inner.store, &workspace).contains(&host))
            }),
            certificate: Arc::new(move |_page, host, _port| {
                let Some(inner) = certificate.upgrade() else { return false };
                is_loopback(host) || cert_exceptions(&inner.store).contains(&host.to_ascii_lowercase())
            }),
        }
    }

    fn note_busy(&self) {
        if let Some(running) = lock(&self.inner.running).as_mut() {
            running.empty_since = None;
        }
    }

    fn note_empty(&self) {
        let empty = lock(&self.inner.tabs).is_empty();
        if let Some(running) = lock(&self.inner.running).as_mut() {
            if empty && running.empty_since.is_none() {
                running.empty_since = Some(Instant::now());
            }
        }
    }

    /// Closes idle tabs, then an idle Chrome. A thread that ends with the host.
    fn start_reaper(&self) {
        if self.inner.reaping.swap(true, Ordering::AcqRel) {
            return;
        }
        let weak = Arc::downgrade(&self.inner);
        thread::Builder::new()
            .name("agent-browser-reaper".into())
            .spawn(move || loop {
                let tick = match weak.upgrade() {
                    Some(inner) => {
                        let (tab, browser) = *lock(&inner.idle);
                        (tab.min(browser) / 4).clamp(Duration::from_millis(100), Duration::from_secs(15))
                    }
                    None => return,
                };
                thread::sleep(tick);
                let Some(inner) = weak.upgrade() else { return };
                if inner.stopped.load(Ordering::Acquire) {
                    return;
                }
                OwnBrowser { inner }.reap();
            })
            .ok();
    }

    fn reap(&self) {
        let (tab_idle, browser_idle) = *lock(&self.inner.idle);
        let idle: Vec<String> = lock(&self.inner.tabs)
            .values()
            .filter(|tab| tab.calls.try_lock().is_ok() && lock(&tab.last_call).elapsed() > tab_idle)
            .map(|tab| tab.info.id.clone())
            .collect();
        for tab in idle {
            tracing::info!("agent_browser.tab_idle");
            let _ = self.close(&tab);
        }
        self.note_empty();
        let mut running = lock(&self.inner.running);
        let opening = self.inner.opening.load(Ordering::Acquire) > 0;
        let quit = running.as_ref().is_some_and(|live| {
            !live.browser.alive() || (!opening && live.empty_since.is_some_and(|since| since.elapsed() > browser_idle))
        });
        if quit && lock(&self.inner.tabs).is_empty() {
            if let Some(live) = running.take() {
                tracing::info!(pid = live.browser.pid(), "agent_browser.idle_quit");
                live.browser.close();
            }
        }
    }

    // ---- named jars ---------------------------------------------------------

    fn jar_file(&self, workspace_id: &str, name: &str) -> PathBuf {
        let safe = |text: &str| {
            text.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect::<String>()
        };
        self.inner.dir.join("identities").join(safe(workspace_id)).join(format!("{}.json", safe(name)))
    }

    fn restore(&self, browser: &Arc<Browser>, workspace_id: &str, name: &str, context: &str) -> Result<(), String> {
        {
            let mut running = lock(&self.inner.running);
            let Some(live) = running.as_mut() else { return Ok(()) };
            if !live.restored.insert(context.to_string()) {
                return Ok(());
            }
        }
        let Ok(bytes) = std::fs::read(self.jar_file(workspace_id, name)) else { return Ok(()) };
        let saved: Value = serde_json::from_slice(&bytes).map_err(|e| format!("The saved identity {name} is unreadable: {e}"))?;
        lock(&self.inner.origins)
            .entry(context.to_string())
            .or_default()
            .extend(saved["origins"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from));
        browser.restore_state(context, &saved["state"])
    }

    fn save(&self, browser: &Browser, workspace_id: &str, name: &str, context: &str) {
        let origins: Vec<String> =
            lock(&self.inner.origins).get(context).map(|set| set.iter().cloned().collect()).unwrap_or_default();
        let refs: Vec<&str> = origins.iter().map(String::as_str).collect();
        match browser.save_state(context, &refs) {
            Ok(state) => {
                let file = self.jar_file(workspace_id, name);
                if let Some(dir) = file.parent() {
                    use std::os::unix::fs::DirBuilderExt;
                    let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir);
                }
                let body = json!({ "origins": origins, "state": state });
                if let Err(e) = write_private(&file, &serde_json::to_vec(&body).unwrap_or_default()) {
                    tracing::warn!(error = %e, "agent_browser.save_failed");
                }
            }
            Err(e) => tracing::warn!(error = %crate::trace::error_text(&e), "agent_browser.save_failed"),
        }
    }

    fn visited(&self, tab: &Tab) {
        if tab.info.identity.is_none() {
            return;
        }
        let (url, _) = tab.page.location();
        if let Some(origin) = web_origin(&url) {
            let mut origins = lock(&self.inner.origins);
            let kept = origins.entry(tab.context.clone()).or_default();
            if kept.len() < ORIGINS_KEPT || kept.contains(&origin) {
                kept.insert(origin);
            }
        }
    }

    // ---- the tools ------------------------------------------------------------

    fn perform(&self, tab: &Tab, uids: &mut Uids, tool: &str, args: &Value) -> Result<Value, String> {
        let page = &tab.page;
        match tool {
            "browser_navigate" => self.navigate(tab, args),
            "browser_snapshot" => {
                let shot = self.snapshot(page, uids)?;
                *uids = shot.uids;
                Ok(text(if shot.text.is_empty() { "The page is empty.".to_string() } else { shot.text }))
            }
            "browser_click" | "browser_hover" => {
                let node = target(page, uids, str_arg(args, "uid"))?;
                let frame = page.frame_of(&node.session).map_err(|e| node_error(&e, &node.label))?;
                if tool == "browser_hover" {
                    page.hover(frame.as_ref(), node.backend_id).map_err(|e| node_error(&e, &node.label))?;
                    return Ok(text(format!("Hovering over {}.", node.label)));
                }
                let events = page.watch();
                page.click(frame.as_ref(), node.backend_id).map_err(|e| node_error(&e, &node.label))?;
                page.settle(&events, SETTLE_START, SETTLE);
                Ok(text(format!("Clicked {}. Now at {}", node.label, page.location().0)))
            }
            "browser_fill" => self.fill(page, uids, args),
            "browser_attach" => {
                let node = target(page, uids, str_arg(args, "uid"))?;
                let files = args["files"].as_array().map_or(0, Vec::len);
                page_conn(page)
                    .send(
                        Some(&node.session),
                        "DOM.setFileInputFiles",
                        json!({ "backendNodeId": node.backend_id, "files": args["files"] }),
                    )
                    .map_err(|e| node_error(&e, &node.label))?;
                Ok(text(format!("Attached {files} file{} to {}.", if files == 1 { "" } else { "s" }, node.label)))
            }
            "browser_type" => {
                let typed = str_arg(args, "text");
                if typed.is_empty() {
                    return Err("text is required.".into());
                }
                page.type_text(&typed.replace("\r\n", "\n"))?;
                Ok(text(format!("Typed {} characters.", typed.chars().count())))
            }
            "browser_press" => {
                let key = str_arg(args, "key");
                let chord = keys::parse_chord(key, cfg!(target_os = "macos"))?;
                let events = page.watch();
                page.press_chord(&chord)?;
                page.settle(&events, SETTLE_START, SETTLE);
                Ok(text(format!("Pressed {key}. Now at {}", page.location().0)))
            }
            "browser_screenshot" => {
                let png =
                    if args["full_page"] == json!(true) { page.screenshot_full(FULL_PAGE_MAX)? } else { page.screenshot()? };
                let data = base64::engine::general_purpose::STANDARD.encode(png);
                Ok(json!([{ "type": "image", "data": data, "mimeType": "image/png" }]))
            }
            "browser_wait_for" => wait_for(page, args),
            "browser_console" => Ok(text(console(page))),
            "browser_network" => {
                let lines = network_lines(&page.activity().requests);
                Ok(text(if lines.is_empty() {
                    "No requests since you started driving this tab.".into()
                } else {
                    lines.join("\n")
                }))
            }
            "browser_evaluate" => evaluate(page, args),
            other => Err(format!("Unknown browser tool \"{other}\".")),
        }
    }

    fn navigate(&self, tab: &Tab, args: &Value) -> Result<Value, String> {
        let page = &tab.page;
        let url = str_arg(args, "url");
        let action = str_arg(args, "action");
        if !url.is_empty() {
            match page.load(url, LOAD_WAIT) {
                Ok(true) => {}
                Ok(false) => {
                    let (now, title) = page.location();
                    return Ok(text(format!(
                        "{url} is still loading after {} s. Now at {now} — \"{title}\"",
                        LOAD_WAIT.as_secs()
                    )));
                }
                Err(error) => return Err(format!("Could not load {}", self.load_failure(url, &error))),
            }
        } else if action == "back" || action == "forward" {
            if !page.go(if action == "back" { -1 } else { 1 }, LOAD_WAIT)? {
                return Ok(text(format!("There is no page to go {action} to. Still at {}", page.location().0)));
            }
        } else if action == "reload" {
            page.reload(LOAD_WAIT)?;
        } else {
            return Err("Give a url, or an action: back, forward or reload.".into());
        }
        let (now, title) = page.location();
        Ok(text(format!("Now at {now} — \"{title}\"")))
    }

    /// `url: <Chromium's code>`, and for a certificate this browser refused,
    /// who can change that.
    fn load_failure(&self, url: &str, error: &str) -> String {
        let host = url::Url::parse(url).ok().and_then(|url| url.host_str().map(str::to_ascii_lowercase));
        match host {
            Some(host) if error.contains("ERR_CERT_") => format!(
                "{error}. Only the user can accept {host}'s certificate: once they do in Crew's browser, it works here too."
            ),
            _ => error.to_string(),
        }
    }

    fn snapshot(&self, page: &Page, before: &Uids) -> Result<snapshot::Snapshot, String> {
        let conn = page_conn(page);
        let mut trees = Vec::new();
        let outside: HashSet<String> = page.frames().into_iter().map(|frame| frame.target_id).collect();
        session_trees(conn, &page.target.session, None, &outside, &mut trees)?;
        // Out-of-process frames, parents before the frames they hold.
        let mut frames = page.frames();
        let depth = |frame: &Target, all: &[Target]| {
            let mut depth = 0;
            let mut parent = frame.parent.clone();
            while let Some(at) = parent.and_then(|session| all.iter().find(|other| other.session == session)) {
                depth += 1;
                parent = at.parent.clone();
            }
            depth
        };
        let all = frames.clone();
        frames.sort_by_key(|frame| depth(frame, &all));
        for frame in frames {
            let Some(parent) = frame.parent.as_deref() else { continue };
            let Ok(owner) = conn.send(Some(parent), "DOM.getFrameOwner", json!({ "frameId": frame.target_id })) else { continue };
            let Some(backend) = owner["backendNodeId"].as_i64() else { continue };
            // The `<iframe>` is in one of the parent session's trees: its own or a same-site frame's.
            let Some(parent_tree) = trees.iter().position(|tree| tree.session == parent && holds(tree, backend)) else {
                continue;
            };
            let _ = session_trees(conn, &frame.session, Some((parent_tree, backend)), &outside, &mut trees);
        }
        let number = self.inner.snapshots.fetch_add(1, Ordering::Relaxed) + 1;
        Ok(snapshot::format(&trees, number, before))
    }

    fn fill(&self, page: &Page, uids: &Uids, args: &Value) -> Result<Value, String> {
        let node = target(page, uids, str_arg(args, "uid"))?;
        let value = match &args["value"] {
            Value::String(value) => value.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        };
        let frame = page.frame_of(&node.session).map_err(|e| node_error(&e, &node.label))?;
        let conn = page_conn(page);
        // A select has no text to type into: pick the option by its label or value, as a person would.
        let picked = call_on(
            conn,
            &node,
            "function (wanted) {
                if (!(this instanceof HTMLSelectElement)) return null;
                const option = [...this.options].find((o) => o.label === wanted || o.value === wanted || o.text.trim() === wanted.trim());
                if (!option) return { missing: [...this.options].map((o) => o.label) };
                this.value = option.value;
                this.dispatchEvent(new Event('input', { bubbles: true }));
                this.dispatchEvent(new Event('change', { bubbles: true }));
                return { chose: option.label };
            }",
            json!([{ "value": value }]),
        )?;
        if let Some(missing) = picked["missing"].as_array() {
            let names: Vec<&str> = missing.iter().filter_map(Value::as_str).collect();
            return Err(format!("{} has no option \"{value}\". It has: {}.", node.label, names.join(", ")));
        }
        if let Some(chose) = picked["chose"].as_str() {
            return Ok(text(format!("Chose \"{chose}\" in {}.", node.label)));
        }
        page.fill_at(frame.as_ref(), node.frame.as_deref(), node.backend_id, &value).map_err(|e| node_error(&e, &node.label))?;
        let read = "function () { return this.isContentEditable ? this.textContent : this.value; }";
        let mut shown = call_on(conn, &node, read, json!([]))?;
        // A field keys cannot write (a date, a color) gets its value through
        // the element's own setter, which frameworks watch.
        if shown.as_str().is_some_and(str::is_empty) && !value.is_empty() {
            call_on(
                conn,
                &node,
                "function (value) {
                    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), 'value')?.set;
                    if (setter) setter.call(this, value); else this.value = value;
                    this.dispatchEvent(new Event('input', { bubbles: true }));
                    this.dispatchEvent(new Event('change', { bubbles: true }));
                }",
                json!([{ "value": value }]),
            )?;
            shown = call_on(conn, &node, read, json!([]))?;
        }
        match shown.as_str() {
            Some(shown) if shown != value => Ok(text(format!("Filled {} with \"{value}\"; it shows \"{shown}\".", node.label))),
            _ => Ok(text(format!("Filled {} with \"{value}\".", node.label))),
        }
    }
}

fn page_conn(page: &Page) -> &super::Connection {
    page.connection()
}

fn ax_nodes(conn: &super::Connection, session: &str, frame: Option<&str>) -> Result<Vec<Value>, String> {
    let params = match frame {
        Some(frame) => json!({ "frameId": frame }),
        None => json!({}),
    };
    let tree = conn.send(Some(session), "Accessibility.getFullAXTree", params)?;
    Ok(tree["nodes"].as_array().cloned().unwrap_or_default())
}

fn holds(tree: &FrameTree, backend: i64) -> bool {
    tree.nodes.iter().any(|node| node["backendDOMNodeId"].as_i64() == Some(backend))
}

/// A session's main frame's tree, under `owner`, and the tree of each
/// same-site frame in it, each under its `<iframe>`. `outside` are frames of
/// other processes, which their own sessions read.
fn session_trees(
    conn: &super::Connection,
    session: &str,
    owner: Option<(usize, i64)>,
    outside: &HashSet<String>,
    trees: &mut Vec<FrameTree>,
) -> Result<(), String> {
    let main = trees.len();
    let document = super::page::document(conn, session).unwrap_or_default();
    trees.push(FrameTree {
        session: session.to_string(),
        frame: None,
        document: document.clone(),
        nodes: ax_nodes(conn, session, None)?,
        owner,
    });
    let mut index: HashMap<String, usize> = HashMap::new();
    for (frame, parent) in super::page::child_frames(conn, session) {
        if outside.contains(&frame) {
            continue;
        }
        let Ok(found) = conn.send(Some(session), "DOM.getFrameOwner", json!({ "frameId": frame })) else { continue };
        let Some(backend) = found["backendNodeId"].as_i64() else { continue };
        let Ok(nodes) = ax_nodes(conn, session, Some(&frame)) else { continue };
        let near = index.get(&parent).copied().unwrap_or(main);
        let parent_tree = if holds(&trees[near], backend) {
            near
        } else {
            match (main..trees.len()).find(|&at| holds(&trees[at], backend)) {
                Some(at) => at,
                None => continue,
            }
        };
        index.insert(frame.clone(), trees.len());
        trees.push(FrameTree {
            session: session.to_string(),
            frame: Some(frame),
            document: document.clone(),
            nodes,
            owner: Some((parent_tree, backend)),
        });
    }
    Ok(())
}

/// Calls `function` on the uid's node in its frame's isolated world.
fn call_on(conn: &super::Connection, node: &UidTarget, function: &str, arguments: Value) -> Result<Value, String> {
    let world = super::page::world_in(conn, &node.session, node.frame.as_deref()).map_err(|e| node_error(&e, &node.label))?;
    let resolved = conn
        .send(Some(&node.session), "DOM.resolveNode", json!({ "backendNodeId": node.backend_id, "executionContextId": world }))
        .map_err(|e| node_error(&e, &node.label))?;
    let object = resolved["object"]["objectId"].as_str().ok_or_else(|| node_error("No node", &node.label))?.to_string();
    let out = conn.send(
        Some(&node.session),
        "Runtime.callFunctionOn",
        json!({ "objectId": object, "functionDeclaration": function, "arguments": arguments, "returnByValue": true, "awaitPromise": true }),
    );
    let _ = conn.post(Some(&node.session), "Runtime.releaseObject", json!({ "objectId": object }));
    let out = out?;
    if let Some(details) = out.get("exceptionDetails") {
        return Err(details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or("exception").to_string());
    }
    Ok(out["result"]["value"].clone())
}

fn target(page: &Page, uids: &Uids, uid: &str) -> Result<UidTarget, String> {
    if uid.trim().is_empty() {
        return Err("uid is required: take a browser_snapshot and pass one of its uids.".into());
    }
    if snapshot::parse_uid(uid).is_none() {
        return Err(format!("\"{uid}\" is not a uid. They look like 3_12 and come from browser_snapshot."));
    }
    let node = uids
        .get(uid.trim())
        .cloned()
        .ok_or_else(|| format!("There is no uid {uid} in the last snapshot. Take a new snapshot."))?;
    // In another document the same number is another element, or none.
    if super::page::document(page_conn(page), &node.session).is_some_and(|now| now != node.document) {
        return Err(format!("{} was on the page before this one. Take a new snapshot.", node.label));
    }
    Ok(node)
}

/// CDP's own words for a node that went away, turned into what to do about it.
fn node_error(error: &str, label: &str) -> String {
    let lower = error.to_ascii_lowercase();
    if ["no node", "could not find node", "does not belong", "not found", "frame is gone"].iter().any(|said| lower.contains(said))
    {
        return format!("{label} is no longer in the page. Take a new snapshot.");
    }
    if ["box model", "not visible", "no box"].iter().any(|said| lower.contains(said)) {
        return format!("{label} is not visible, so it cannot be clicked. Take a new snapshot, or scroll to it.");
    }
    error.to_string()
}

/// Text as it is compared: a page draws it in capitals or breaks it in lines for
/// its looks, and whoever waits for it read it another way.
fn plain(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Until the text is on the page or, with `gone`, until it no longer is.
fn wait_for(page: &Page, args: &Value) -> Result<Value, String> {
    let wanted = str_arg(args, "text");
    let gone = args["gone"] == json!(true);
    let sought = plain(wanted);
    let seconds = args["timeout_s"].as_u64().unwrap_or(10);
    let until = Instant::now() + Duration::from_secs(seconds);
    loop {
        if page.gone() {
            return Err(super::page::TAB_GONE.into());
        }
        let bodies = page.evaluate_everywhere("document.body ? document.body.innerText : null");
        let shown = bodies
            .iter()
            .any(|body| body.as_ref().ok().and_then(Value::as_str).is_some_and(|body| plain(body).contains(&sought)));
        // A page between two documents answers nothing, which is not the text having gone.
        let read = bodies.first().is_some_and(|body| body.as_ref().is_ok_and(Value::is_string));
        if shown && !gone {
            return Ok(text(format!("\"{wanted}\" is on the page.")));
        }
        if gone && read && !shown {
            return Ok(text(format!("\"{wanted}\" is no longer on the page.")));
        }
        if Instant::now() >= until {
            let did = if gone { "did not go away" } else { "did not appear" };
            return Err(format!("\"{wanted}\" {did} within {seconds} s."));
        }
        thread::sleep(Duration::from_millis(250));
    }
}

/// In the page's own world, as the window's does: a script that reads the
/// page's globals needs that.
fn evaluate(page: &Page, args: &Value) -> Result<Value, String> {
    let expression = str_arg(args, "expression");
    if expression.trim().is_empty() {
        return Err("expression is required.".into());
    }
    let out = page.connection().send(
        Some(&page.target.session),
        "Runtime.evaluate",
        json!({ "expression": expression, "awaitPromise": true, "returnByValue": true, "userGesture": true }),
    )?;
    if let Some(details) = out.get("exceptionDetails") {
        return Err(details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or("exception").to_string());
    }
    let result = &out["result"];
    let body = if result["type"] == "undefined" {
        "undefined".to_string()
    } else if let Some(value) = result.get("value") {
        serde_json::to_string_pretty(value).unwrap_or_default()
    } else {
        result["description"].as_str().or(result["type"].as_str()).unwrap_or("").to_string()
    };
    if body.chars().count() > EVAL_MAX {
        let cut: String = body.chars().take(EVAL_MAX).collect();
        return Ok(text(format!("{cut}\n… cut at {EVAL_MAX} characters.")));
    }
    Ok(text(body))
}

fn console(page: &Page) -> String {
    let activity = page.activity();
    let lines: Vec<String> = activity.console.into_iter().collect();
    if activity.console_read {
        return if lines.is_empty() {
            "Nothing in the console since you started driving this tab.".into()
        } else {
            lines.join("\n")
        };
    }
    let note = "This page's own console is not read: Crew reads it only on dev hosts (loopback, a private network, a host in \
the workspace's browser.dev_hosts, or one whose certificate the user accepted), because a site can tell when it is read. \
Here you get Chrome's own messages (failed loads, blocked requests), and browser_activity network lists every request.";
    if lines.is_empty() {
        format!("{note}\nChrome reported nothing on this page.")
    } else {
        format!("{note}\n{}", lines.join("\n"))
    }
}

/// method, URL, resource type, status, failure.
type Request = (String, String, String, Option<i64>, Option<String>);

/// `GET 200 https://… (Document)`, one request a line, as the window writes them.
fn network_lines(raw: &std::collections::VecDeque<Value>) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    let mut requests: HashMap<String, Request> = HashMap::new();
    for line in raw {
        let Some(id) = line["id"].as_str() else { continue };
        // Bytes in the page, not a request on the network.
        if line["url"].as_str().is_some_and(|url| url.starts_with("data:")) {
            continue;
        }
        if let Some(method) = line["method"].as_str() {
            if !requests.contains_key(id) {
                order.push(id.to_string());
            }
            let kind = line["type"].as_str().unwrap_or("").to_string();
            requests.insert(id.to_string(), (method.into(), line["url"].as_str().unwrap_or("").into(), kind, None, None));
        } else if let Some(known) = requests.get_mut(id) {
            if let Some(status) = line["status"].as_i64() {
                known.3 = Some(status);
            }
            if line["canceled"] == json!(true) {
                known.4 = Some("canceled".into());
            } else if let Some(failed) = line["failed"].as_str() {
                known.4 = Some(failed.to_string());
            }
        }
    }
    order
        .iter()
        .filter_map(|id| requests.get(id))
        .map(|(method, url, kind, status, failed)| {
            let outcome = match (failed, status) {
                (Some(failed), _) => format!("failed: {failed}"),
                (None, Some(status)) => status.to_string(),
                (None, None) => "pending".into(),
            };
            let kind = if kind.is_empty() { String::new() } else { format!(" ({kind})") };
            format!("{method} {outcome} {url}{kind}")
        })
        .collect()
}

/// A CDP `Storage.Cookie` in the shape the window's cookie import takes.
fn imported(cookie: &Value) -> Option<crew_protocol::ImportedCookie> {
    use crew_protocol::CookieSameSite;
    Some(crew_protocol::ImportedCookie {
        host: cookie["domain"].as_str()?.to_string(),
        name: cookie["name"].as_str()?.to_string(),
        value: cookie["value"].as_str()?.to_string(),
        path: cookie["path"].as_str().unwrap_or("/").to_string(),
        secure: cookie["secure"] == json!(true),
        http_only: cookie["httpOnly"] == json!(true),
        same_site: match cookie["sameSite"].as_str() {
            Some("Strict") => CookieSameSite::Strict,
            Some("Lax") => CookieSameSite::Lax,
            Some("None") => CookieSameSite::NoRestriction,
            _ => CookieSameSite::Unspecified,
        },
        expires: (cookie["session"] != json!(true)).then(|| cookie["expires"].as_f64().map(|at| at as i64)).flatten(),
    })
}

fn text(body: impl Into<String>) -> Value {
    json!([{ "type": "text", "text": body.into() }])
}

fn str_arg<'a>(args: &'a Value, name: &str) -> &'a str {
    args.get(name).and_then(Value::as_str).unwrap_or("")
}

/// An identity's name as its jar and file are named: lowercase, so "Staff"
/// and "staff" are one identity and one file.
fn identity_name(name: &str) -> Result<String, String> {
    let name = name.trim().to_ascii_lowercase();
    let fine = (1..=32).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if fine {
        Ok(name)
    } else {
        Err(format!("identity is 1 to 32 of a-z, 0-9, - and _, such as staff or customer; not \"{name}\""))
    }
}

fn web_origin(url: &str) -> Option<String> {
    let url = url::Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

pub fn is_loopback(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if host == "localhost" || host.ends_with(".localhost") {
        return true;
    }
    host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// Loopback, or an address of a private network: where the user's own dev and staging servers answer.
pub fn is_local(host: &str) -> bool {
    if is_loopback(host) {
        return true;
    }
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    match bare.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => ip.is_private() || ip.is_link_local(),
        Ok(std::net::IpAddr::V6(ip)) => (ip.segments()[0] & 0xfe00) == 0xfc00 || (ip.segments()[0] & 0xffc0) == 0xfe80,
        Err(_) => bare.ends_with(".local") || bare.ends_with(".internal"),
    }
}

fn host_list(store: &Store, key: &str) -> HashSet<String> {
    let raw = crate::settings::get(store, key).ok().flatten().unwrap_or_default();
    let list: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
    list.into_iter().map(|host| host.trim().to_ascii_lowercase()).filter(|host| !host.is_empty()).collect()
}

/// The hosts the user accepted an invalid certificate from, read each time
/// so a new one applies at once.
pub fn cert_exceptions(store: &Store) -> HashSet<String> {
    host_list(store, CERT_EXCEPTIONS_KEY)
}

pub fn dev_hosts(store: &Store, workspace_id: &str) -> HashSet<String> {
    host_list(store, &format!("{DEV_HOSTS_KEY}.{workspace_id}"))
}

/// Readable by the user alone: it holds session cookies.
fn write_private(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = file.with_extension("tmp");
    let mut out = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
    out.write_all(bytes)?;
    std::fs::rename(tmp, file)
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn local_hosts_are_loopback_and_private_networks() {
        for host in ["localhost", "app.localhost", "127.0.0.1", "[::1]", "10.0.0.5", "192.168.1.20", "172.16.3.4", "mac.local"] {
            assert!(is_local(host), "{host}");
        }
        for host in ["example.com", "8.8.8.8", "172.32.0.1", "staging.example.com"] {
            assert!(!is_local(host), "{host}");
        }
        assert!(is_loopback("localhost") && is_loopback("127.0.0.1") && !is_loopback("10.0.0.5"));
    }

    #[test]
    fn requests_read_as_one_line_each() {
        let raw: std::collections::VecDeque<Value> = [
            json!({ "id": "1", "method": "GET", "url": "http://a/", "type": "Document" }),
            json!({ "id": "2", "method": "POST", "url": "http://a/api", "type": "Fetch" }),
            json!({ "id": "1", "status": 200, "url": "http://a/" }),
            json!({ "id": "2", "failed": "net::ERR_CONNECTION_REFUSED", "canceled": false }),
            json!({ "id": "3", "method": "GET", "url": "http://a/slow", "type": "" }),
        ]
        .into();
        assert_eq!(
            network_lines(&raw),
            [
                "GET 200 http://a/ (Document)",
                "POST failed: net::ERR_CONNECTION_REFUSED http://a/api (Fetch)",
                "GET pending http://a/slow"
            ]
        );
    }

    #[test]
    fn an_identity_is_a_short_plain_name_and_one_name_is_one_file() {
        assert_eq!(identity_name("Staff").as_deref(), Ok("staff"));
        assert_eq!(identity_name("qa-admin_2").as_deref(), Ok("qa-admin_2"));
        for bad in ["", "../x", ".hidden", "a b", "a.b", "staff/x", &"x".repeat(33)] {
            assert!(identity_name(bad).unwrap_err().starts_with("identity is 1 to 32 of a-z, 0-9, - and _"), "{bad}");
        }
    }
}
