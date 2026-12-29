//! The browser tools, one function each: who is calling (their workspace and
//! a [`Holder`]) and the tool's arguments in, an array of MCP content blocks
//! out. As a [`ToolFamily`] they are listed to every kind of caller.
//!
//! What is decided here: which tab a call is about, whether the caller may
//! touch it (its own workspace only), and the lease. A tab lives in one of two
//! browsers, and what a tool does to its page happens there: the agents' own
//! (`agent:<uuid>`, in this daemon, see `agent_browser`) or the user's
//! (`browser:<uuid>`, in Electron main, reached through the relay).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crew_protocol::{BrowserCaller, BrowserPageRef};
use serde_json::{json, Value};

use crate::agent_browser::{Device, OpenError, OwnBrowser, OwnTab, TAB_PREFIX};
use crate::browser::{self, OpenPage};
use crate::browser_access::{self, Access, Want};
use crate::browser_leases::{Holder, Leases};
use crate::browser_relay::{gone_message, Asker, BrowserRelay, Failed};
use crate::caller::Caller;
use crate::store::{now_millis, Store};
use crate::tools::{cli, Audience, Tool, ToolFamily, ToolOutput};

/// Mounting a cold tab can take 15 s before the tool even starts.
const CALL_TIMEOUT: Duration = Duration::from_secs(35);
/// A mount, then up to 30 s for the page to load (main's `LOAD_WAIT_MS`).
const LOAD_TIMEOUT: Duration = Duration::from_secs(55);
/// `browser_wait_for` waits this long by default, and never longer than the cap.
const WAIT_DEFAULT_S: u64 = 10;
const WAIT_MAX_S: u64 = 50;
/// The most steps one `browser_act` takes.
const STEPS_MAX: usize = 10;
/// What each step after the first adds to the call: a click that loads a page waits up to 10 s for it.
const STEP_TIMEOUT: Duration = Duration::from_secs(12);
/// Reading the page again once they are done.
const LOOK_TIMEOUT: Duration = Duration::from_secs(15);
/// A page that has not changed yet is read once more after this long.
const LOOK_AGAIN: Duration = Duration::from_millis(400);
/// How much of the page an action or a wait that failed says back.
const CHANGES_MAX: usize = 5000;
const PAGE_MAX: usize = 3000;
/// A tab `open_tab` made is known before the window has saved its strip.
const OPENED_GRACE_MS: i64 = 30_000;

/// Said to a caller without full autonomy. It runs whatever script it is
/// given, in pages that may be signed in with cookies imported from the
/// user's own browser; the rest of the tools only do what a person could.
pub const EVALUATE_NEEDS_FULL: &str = "browser_evaluate runs any script in the page, which may be signed in with the user's own accounts, so it is only for sessions with full autonomy. Ask the user to raise your autonomy to full if you need it; the other browser tools work as they are.";

/// The most one call waits on the user's answer to use their browser, for a
/// CLI known to let Crew's calls run 65 minutes (`providers::claude::MCP_TIMEOUT_MS`,
/// Codex's and opencode's the same). Past it the call says to call again.
const USER_WAIT_LONG: Duration = Duration::from_secs(50 * 60);
/// The same for a CLI whose own limit Crew does not know (Grok): under
/// the minute most MCP clients give a call.
const USER_WAIT_SHORT: Duration = Duration::from_secs(45);

/// How long crewd waits on the window for `tool`, or `None` when it is not a
/// browser tool. Whoever waits on crewd (the MCP shim, the `crew` commands) goes by
/// this too, plus a margin, so crewd's own answer, a timeout included, always
/// reaches them before they give up. The wait on the user comes first, out of
/// this budget: see [`user_wait`].
pub fn budget(tool: &str, args: &Value) -> Option<Duration> {
    match tool {
        "open_tab" | "browser_navigate" | "show_tab" => Some(LOAD_TIMEOUT),
        "browser_wait_for" => Some(CALL_TIMEOUT + Duration::from_secs(wait_secs(args))),
        "browser_act" => {
            let more = steps(args).map_or(0, |steps| steps.len().clamp(1, STEPS_MAX) - 1);
            Some(CALL_TIMEOUT + STEP_TIMEOUT * more as u32 + LOOK_TIMEOUT)
        }
        _ if is_browser_tool(tool) => Some(CALL_TIMEOUT),
        _ => None,
    }
}

/// How long `tool` may wait on the user before its own budget starts, or
/// `None` when it never asks them: every browser tool may, as the tab it
/// names (or the last one) may be theirs.
pub fn user_wait(tool: &str) -> Option<Duration> {
    is_browser_tool(tool).then_some(USER_WAIT_LONG)
}

fn wait_secs(args: &Value) -> u64 {
    args.get("timeout_s").and_then(Value::as_u64).unwrap_or(WAIT_DEFAULT_S).clamp(1, WAIT_MAX_S)
}

/// The steps of a `browser_act`, when it gives any: some models send an empty list for an argument they leave out.
fn steps(args: &Value) -> Option<&Vec<Value>> {
    args.get("steps").and_then(Value::as_array).filter(|steps| !steps.is_empty())
}

fn tab_prop() -> Value {
    json!({ "type": "string", "description": "A tab id from list_tabs. Defaults to the last tab you used." })
}

fn with_tab(mut properties: Value, required: &[&str]) -> Value {
    properties["tab"] = tab_prop();
    json!({ "type": "object", "properties": properties, "required": required })
}

/// What `browser_act` does, by its `action`, and the window's name for each:
/// the window still takes one call per action.
const ACTS: [(&str, &str); 6] = [
    ("click", "browser_click"),
    ("hover", "browser_hover"),
    ("fill", "browser_fill"),
    ("type", "browser_type"),
    ("press", "browser_press"),
    ("attach", "browser_attach"),
];

/// What `browser_activity` reads, by its `kind`, and the window's name for each.
const ACTIVITY: [(&str, &str); 2] = [("console", "browser_console"), ("network", "browser_network")];

/// The arguments each action of `browser_act` needs.
fn act_needs(action: &str) -> &'static [&'static str] {
    match action {
        "click" | "hover" => &["uid"],
        "fill" => &["uid", "value"],
        "type" => &["text"],
        "press" => &["key"],
        "attach" => &["uid", "files"],
        _ => &[],
    }
}

/// Every browser tool, for bots, terminals, children and the user alike.
pub fn catalog() -> Vec<Tool> {
    [
        Tool {
            name: "list_tabs",
            description: "List this workspace's browser tabs in both browsers: id, title, URL, which browser it is in, its identity, and who is using it.",
            schema: json!({ "type": "object", "properties": {} }),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "list").alias(&["ls"]).eg("crew tabs list")],
        },
        Tool {
            name: "open_tab",
            description: "Open a tab at a URL. By default in your own browser, in the background, where the user does not see it; browser \"user\" opens it in the user's browser instead.",
            schema: json!({
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "http(s) URL." },
                    "browser": { "type": "string", "enum": ["own", "user"], "description": "own (default): yours, in the background. user: the user's, with their sign-ins." },
                    "identity": { "type": "string", "description": "Own browser: a named cookie jar shared by this workspace's sessions and kept across restarts, e.g. staff or customer. Unnamed, the jar is yours alone." },
                    "device": { "type": "string", "enum": ["desktop", "mobile"], "description": "Own browser: mobile is a phone's screen, touch and user agent." }
                },
                "required": ["url"]
            }),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "open").pos(&["url"]).eg(
                "crew tabs open http://localhost:5173\n  crew tabs open http://localhost:5173/admin --identity staff\n  crew tabs open https://example.com --browser user",
            )],
        },
        Tool {
            name: "close_tab",
            description: "Close a tab you opened, in either browser.",
            schema: with_tab(json!({}), &[]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "close").eg("crew tabs close --tab agent:5f0c…")],
        },
        Tool {
            name: "show_tab",
            description: "Move a page from your own browser to the user's, signed in as you were: use it when they ask to see a page you have, or you need them to do something on it. Your tab closes, and you hold the new one.",
            schema: with_tab(json!({}), &[]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "show").eg("crew tabs show --tab agent:5f0c…")],
        },
        Tool {
            name: "release_tab",
            description: "Let go of a tab you hold without closing it, so someone else can drive it. One left alone frees itself after two minutes.",
            schema: with_tab(json!({}), &[]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "release").eg("crew tabs release --tab 12")],
        },
        Tool {
            name: "browser_navigate",
            description: "Load a URL in the tab, or go back, forward, or reload.",
            schema: with_tab(
                json!({
                    "url": { "type": "string" },
                    "action": { "type": "string", "enum": ["back", "forward", "reload"] }
                }),
                &[],
            ),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "navigate").pos(&["url"]).alias(&["go"]).eg("crew tabs navigate http://localhost:5173/login\n  crew tabs navigate --action back")],
        },
        Tool {
            name: "browser_snapshot",
            description: "Read the page as an accessibility tree: roles, names and values, with a uid on each element you can act on. An element keeps its uid while the page is open.",
            schema: with_tab(json!({}), &[]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "snapshot").eg("crew tabs snapshot --tab 12")],
        },
        Tool {
            name: "browser_act",
            description: "Act on the page: click or hover an element, fill a text field, text area or select with value (replacing what is there), type text key by key into whatever has focus, press a key or chord (Enter, ArrowDown, Meta+A, Control+Shift+K), or attach files to a field. It answers what changed on the page: no browser_snapshot needed.",
            schema: with_tab(
                json!({
                    "action": { "type": "string", "enum": ACTS.map(|(action, _)| action) },
                    "uid": { "type": "string", "description": "click, hover, fill, attach: the element, from browser_snapshot." },
                    "value": { "type": "string", "description": "fill: the new value." },
                    "text": { "type": "string", "description": "type: what to type." },
                    "key": { "type": "string", "description": "press: a key or chord." },
                    "files": { "type": "array", "items": { "type": "string" }, "description": "attach: workspace paths." },
                    "steps": {
                        "type": "array",
                        "maxItems": STEPS_MAX,
                        "items": { "type": "object" },
                        "description": "Instead of action: several in order, each an object with action and its fields. It stops at the first that fails."
                    }
                }),
                &[],
            ),
            audience: Audience::EVERYONE,
            cli: vec![
                cli("tabs", "click").sets("action", "click").about("Click an element from the last snapshot.").pos(&["uid"]).flags(&["tab"]).eg("crew tabs click 4_17"),
                cli("tabs", "hover").sets("action", "hover").about("Move the mouse over an element from the last snapshot.").pos(&["uid"]).flags(&["tab"]).eg("crew tabs hover 4_17"),
                cli("tabs", "fill").sets("action", "fill").about("Replace the value of a text field, text area or select from the last snapshot.").rest(&["uid", "value"]).flags(&["tab"]).eg("crew tabs fill 4_9 ada@example.com"),
                cli("tabs", "type").sets("action", "type").about("Type text into whatever has focus in the page, key by key.").rest(&["text"]).flags(&["tab"]).eg("crew tabs type hello world"),
                cli("tabs", "press").sets("action", "press").about("Press a key or a chord: Enter, Tab, Escape, Meta+A.").pos(&["key"]).flags(&["tab"]).eg("crew tabs press Enter\n  crew tabs press Meta+A"),
                cli("tabs", "attach").sets("action", "attach").about("Give a file field files of the workspace.").pos(&["uid", "files"]).flags(&["tab"]).eg("crew tabs attach 4_9 docs/cv.pdf"),
            ],
        },
        Tool {
            name: "browser_screenshot",
            description: "A PNG of the tab: what is in view, or the whole page. The result also gives the path of a saved copy.",
            schema: with_tab(json!({ "full_page": { "type": "boolean" } }), &[]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "screenshot").eg("crew tabs screenshot --full-page")],
        },
        Tool {
            name: "browser_wait_for",
            description: "Wait until some text shows up in the page, or with gone until it leaves it.",
            schema: with_tab(
                json!({
                    "text": { "type": "string" },
                    "gone": { "type": "boolean" },
                    "timeout_s": { "type": "integer", "minimum": 1, "maximum": WAIT_MAX_S }
                }),
                &["text"],
            ),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "wait").rest(&["text"]).eg("crew tabs wait Signed in --timeout-s 20")],
        },
        Tool {
            name: "browser_activity",
            description: "What the tab did since you started driving it: kind console is its console messages and uncaught errors (in your own browser, only on dev hosts); kind network its requests, with method, status and URL.",
            schema: with_tab(
                json!({ "kind": { "type": "string", "enum": ACTIVITY.map(|(kind, _)| kind) } }),
                &["kind"],
            ),
            audience: Audience::EVERYONE,
            cli: vec![
                cli("tabs", "console").sets("kind", "console").about("The tab's console messages and uncaught errors since you started driving it.").flags(&["tab"]).eg("crew tabs console"),
                cli("tabs", "network").sets("kind", "network").about("The tab's network requests since you started driving it: method, status and URL.").flags(&["tab"]).eg("crew tabs network --json"),
            ],
        },
        Tool {
            name: "browser_evaluate",
            description: "Run a JavaScript expression in the page and get its value back as JSON. Promises are awaited.",
            schema: with_tab(json!({ "expression": { "type": "string" } }), &["expression"]),
            audience: Audience::EVERYONE,
            cli: vec![cli("tabs", "eval").rest(&["expression"]).eg("crew tabs eval document.title")],
        },
    ]
    .into()
}

pub fn is_browser_tool(name: &str) -> bool {
    catalog().iter().any(|tool| tool.name == name)
}

fn text(body: impl Into<String>) -> Value {
    json!([{ "type": "text", "text": body.into() }])
}

fn arg<'a>(args: &'a Value, name: &str) -> Option<&'a str> {
    args.get(name).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn web_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

#[derive(Clone)]
pub struct BrowserTools {
    store: Store,
    relay: BrowserRelay,
    leases: Leases,
    own: OwnBrowser,
    /// Which sessions may use the user's browser.
    access: Access,
    /// Tabs of the user's browser a session opened, and whose holder key:
    /// only those a session may close.
    openers: Arc<Mutex<HashMap<String, String>>>,
    /// What each tab's driver last read of it, by holder key: what an action's answer is compared with.
    seen: Arc<Mutex<HashMap<String, (String, String)>>>,
    /// When each session first used the browser in the turn it is in: what tells
    /// the window that one it stopped has begun another.
    turns: Arc<Mutex<HashMap<String, std::time::Instant>>>,
    /// Tabs `open_tab` made, until the window's strip has them, and the host each went to.
    opened: Arc<Mutex<HashMap<String, (Located, i64)>>>,
}

/// A page, and the host that shows it: `None` for one in this daemon's own
/// strips, which the default host shows.
#[derive(Clone, Debug)]
struct Located {
    page: OpenPage,
    host: Option<u64>,
}

impl BrowserTools {
    pub fn new(store: Store, relay: BrowserRelay, leases: Leases) -> Self {
        let dir = match store.dir() {
            Some(dir) => dir.join("agent-browser"),
            None => crate::paths::tmp("agent-browser"),
        };
        let own = OwnBrowser::new(store.clone(), dir);
        close_screenshots(&store);
        Self {
            store,
            relay,
            leases,
            own,
            access: Access::new(),
            openers: Arc::default(),
            seen: Arc::default(),
            turns: Arc::default(),
            opened: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn access(&self) -> &Access {
        &self.access
    }

    /// The user stops whoever drives `tab`: the lease goes, the session's
    /// grant goes, and their browser is barred to it until its next turn, or
    /// until they allow one of its requests. What "take back" does.
    pub fn stop_tab(&self, tab: &str) {
        let now = now_millis();
        // Its lease may have lapsed already: the last session to hold it is the one stopped.
        if let Some(session) = self.leases.last_holder(tab).and_then(|holder| holder.session_id) {
            self.access.stop(&self.store, &session);
        }
        self.leases.force_release(tab, now);
        // What it is doing there now ends too, and the window drops it.
        self.relay.cancel_tab(tab, browser_access::STOPPED);
    }

    /// The user takes back the leave of a session, which stops it, and all in
    /// its tree, on every tab of theirs.
    pub fn revoke(&self, session_id: &str) {
        self.access.stop(&self.store, session_id);
        let root = browser_access::root_of(&self.store, session_id);
        for lease in self.leases.list(now_millis()).leases {
            let theirs = lease.session_id.is_some_and(|id| browser_access::root_of(&self.store, &id) == root);
            if theirs && !lease.tab.starts_with(TAB_PREFIX) {
                self.leases.force_release(&lease.tab, now_millis());
                self.relay.cancel_tab(&lease.tab, browser_access::STOPPED);
            }
        }
    }

    /// Whose call this is, for the window's own list of whom the user let in. None is the user's own.
    fn asker(&self, holder: &Holder) -> Option<Asker> {
        let session = holder.session_id.clone()?;
        let began = *lock(&self.turns).entry(session.clone()).or_insert_with(std::time::Instant::now);
        let mut parents = browser_access::chain_of(&self.store, &session);
        parents.remove(0);
        let caller = BrowserCaller {
            session_id: session,
            name: holder.label.clone(),
            parents,
            turn_ms: began.elapsed().as_millis() as u64,
        };
        Some(Asker { caller, wait: self.user_wait_for(holder) })
    }

    /// A session's turn ended: it lets go of the user's tabs, and a request
    /// it left on their screen goes.
    pub fn turn_ended(&self, session_id: &str) {
        lock(&self.turns).remove(session_id);
        self.leases.release_user_tabs(session_id, now_millis());
        self.access.turn_ended(&self.store, session_id);
        self.relay.cancel_asking(session_id, browser_access::CANCELLED);
    }

    /// Ok when `holder` may use the user's browser for `want`. With no window
    /// connected there is nobody to ask, and the call says so on its own.
    /// Asking waits on the user, as long as the session's CLI lets one call run.
    /// A yes the session had not heard of comes with [`browser_access::granted`],
    /// for the call's answer.
    fn user_access(&self, workspace_id: &str, holder: &Holder, want: Want) -> Result<Option<String>, String> {
        if holder.session_id.is_some()
            && !self.relay.has_host()
            && browser_access::mode(&self.store) != browser_access::Mode::Never
        {
            return Err(self.user_error(self.relay.no_host().to_string()));
        }
        self.access.check(&self.store, workspace_id, holder, want, self.user_wait_for(holder))
    }

    /// How long `holder`'s CLI lets a call wait on the user.
    fn user_wait_for(&self, holder: &Holder) -> Duration {
        let provider = holder
            .session_id
            .as_ref()
            .and_then(|id| crate::session::get(&self.store, id.clone()).ok().flatten())
            .map(|row| row.provider);
        match provider.as_deref() {
            Some("claude" | "codex" | "opencode") => USER_WAIT_LONG,
            _ => USER_WAIT_SHORT,
        }
    }

    /// The agents' own browser.
    pub fn own(&self) -> &OwnBrowser {
        &self.own
    }

    /// A deleted workspace's tabs of the agents' browser close, and its saved identities go.
    pub fn workspace_gone(&self, workspace_id: &str) {
        self.own.workspace_gone(workspace_id);
    }

    /// The workspace is no longer on this machine: its tabs close, and what they saved stays.
    pub fn workspace_left(&self, workspace_id: &str) {
        self.own.close_workspace(workspace_id);
    }

    /// Workspace `old` was joined into `new`: what the agents' browser saved for it goes there.
    pub fn workspace_joined(&self, old: &str, new: &str) {
        self.own.workspace_joined(old, new);
    }

    /// A deleted session's tabs in its own browser close, and its jar goes.
    pub fn session_gone(&self, session_id: &str) {
        self.own.session_gone(session_id);
        self.access.session_gone(session_id);
        lock(&self.openers).retain(|_, opener| opener != session_id);
        lock(&self.seen).retain(|_, (key, _)| key != session_id);
        lock(&self.turns).remove(session_id);
    }

    pub fn relay(&self) -> &BrowserRelay {
        &self.relay
    }

    pub fn leases(&self) -> &Leases {
        &self.leases
    }

    /// Who a caller is to a tab's lease: a session by its id and name, or the user.
    pub fn holder(caller: &Caller) -> Holder {
        match caller.session() {
            Some(session) => Holder::session(&session.id, &session.name),
            None => Holder::user(),
        }
    }

    /// Any browser tool by name, for a gateway that dispatches on it.
    pub fn call(&self, workspace_id: &str, holder: &Holder, tool: &str, args: &Value) -> Result<Value, String> {
        match tool {
            "list_tabs" => self.list_tabs(workspace_id, holder, args),
            "open_tab" => self.open_tab(workspace_id, holder, args),
            "release_tab" => self.release_tab(workspace_id, holder, args),
            "close_tab" => self.close_tab(workspace_id, holder, args),
            "show_tab" => self.show_tab(workspace_id, holder, args),
            "browser_navigate" => self.navigate(workspace_id, holder, args),
            "browser_wait_for" => self.wait_for(workspace_id, holder, args),
            "browser_act" => self.act(workspace_id, holder, args),
            "browser_activity" => self.activity(workspace_id, holder, args),
            "browser_snapshot" => self.snapshot(workspace_id, holder, args),
            "browser_screenshot" | "browser_evaluate" => self.drive(workspace_id, holder, tool, args),
            _ => Err(format!("Unknown browser tool \"{tool}\"")),
        }
    }

    pub fn list_tabs(&self, workspace_id: &str, holder: &Holder, _args: &Value) -> Result<Value, String> {
        let now = now_millis();
        let mut pages = self.pages_of(workspace_id, now)?;
        // Off for agents: the user's tabs are not theirs to see either.
        if holder.session_id.is_some() && browser_access::mode(&self.store) == browser_access::Mode::Never {
            pages.clear();
        }
        // A session's private tabs are nobody else's business.
        let own: Vec<OwnTab> = self
            .own
            .tabs(workspace_id)
            .into_iter()
            .filter(|tab| holder.session_id.is_none() || tab.identity.is_some() || tab.opener.0 == holder.key)
            .collect();
        let all = pages.len();
        pages.retain(|located| self.may_see(holder, &located.page));
        // Of the others it hears how many there are, and not where.
        let hidden = all - pages.len();
        if pages.is_empty() && own.is_empty() {
            if hidden > 0 {
                return Ok(text(hidden_tabs(hidden, true)));
            }
            if self.relay.is_remote() && !self.relay.has_host() {
                return Ok(text(format!("No browser tabs here. {}", self.relay.no_host())));
            }
            return Ok(text("No browser tabs in this workspace. open_tab makes one."));
        }
        let default = self.leases.last_tab(&holder.key);
        let who = |tab: &str| match self.leases.holder_of(tab, now) {
            Some(lease) if lease.session_id.as_deref() == holder.session_id.as_deref() && lease.holder == holder.label => {
                format!("yours for ~{} s", secs(lease.until - now))
            }
            Some(lease) => format!("in use by {}, free in ~{} s", lease.holder, secs(lease.until - now)),
            None => "free".into(),
        };
        let line = |id: &str, title: &str, url: &str, place: String| {
            let title = if title.is_empty() { "(untitled)" } else { title };
            let url = if url.is_empty() { "about:blank" } else { url };
            let mark = if default.as_deref() == Some(id) { " (default)" } else { "" };
            format!("{id}{mark}  \"{title}\"  {url}  [{}]  {place}", who(id))
        };
        let mut lines: Vec<String> = own
            .iter()
            .map(|tab| {
                let mut place = String::from("your own browser, in the background");
                match &tab.identity {
                    Some(name) => place.push_str(&format!(", identity {name}")),
                    None => place.push_str(&format!(", private cookies of {}", opener_name(&tab.opener))),
                }
                if tab.device == Device::Mobile {
                    place.push_str(", mobile");
                }
                line(&tab.id, &tab.title, &tab.url, place)
            })
            .collect();
        // With more than one Mac, each tab says whose it is.
        let named = self.relay.host_count() > 1;
        lines.extend(pages.iter().map(|Located { page, host }| {
            let place = match host.and_then(|host| self.relay.host_name(host)) {
                Some(name) if named => format!("the user's browser on {name}"),
                _ => "the user's browser".into(),
            };
            // One it opened, that went on to a site it has no leave for.
            if page.url.is_empty() && page.seen_by.is_some() {
                return line(&page.page_id, "(ask to see)", "(another site)", place);
            }
            line(&page.page_id, &page.title, &page.url, place)
        }));
        if hidden > 0 {
            lines.push(hidden_tabs(hidden, false));
        }
        Ok(text(match self.remote_note() {
            Some(note) if !pages.is_empty() => format!("{note}\n{}", lines.join("\n")),
            _ => lines.join("\n"),
        }))
    }

    /// Whether `holder` is told of a page of the user's: one it opened, or one
    /// on a site the user let it, or one above it, use. The window says which;
    /// an older one does not, and there any leave is for them all.
    fn may_see(&self, holder: &Holder, page: &OpenPage) -> bool {
        let Some(session) = holder.session_id.as_deref() else { return page.seen_by.is_none() };
        if lock(&self.openers).get(&page.page_id).is_some_and(|key| *key == holder.key) {
            return true;
        }
        match &page.seen_by {
            Some(sessions) => browser_access::chain_of(&self.store, session).iter().any(|id| sessions.contains(id)),
            None => browser_access::mode(&self.store) == browser_access::Mode::Always || self.access.granted(&self.store, holder),
        }
    }

    /// On a remote machine, one line on what these tabs are: a Mac's, over the
    /// network, so a browser of this machine's own is quicker when there is one.
    fn remote_note(&self) -> Option<String> {
        if !self.relay.is_remote() {
            return None;
        }
        let at = match self.relay.default_host().and_then(|host| self.relay.host_name(host)) {
            Some(name) if self.relay.host_count() == 1 => name,
            _ => "the user's Macs".into(),
        };
        Some(format!(
            "Crew's browser on {at}, over the network: slower than a browser on this machine; prefer one here unless the user asked for Crew's."
        ))
    }

    pub fn open_tab(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let url = arg(args, "url").ok_or("url is required")?;
        if !web_url(url) {
            return Err(format!("Only http(s) pages open in Crew's browser, not {url}"));
        }
        let identity = arg(args, "identity");
        let device = Device::parse(arg(args, "device"))?;
        match arg(args, "browser").unwrap_or("own") {
            "user" if identity.is_some() || device != Device::Desktop => {
                Err("identity and device are for your own browser; the user's browser has the user's own sign-ins.".into())
            }
            "user" => self.open_user(workspace_id, holder, url, &Budget::of("open_tab", args)),
            "own" => {
                match self.own.open(workspace_id, (&holder.key, &holder.label), url, identity, device) {
                    Ok((tab, out)) => {
                        self.leases.claim(&tab, workspace_id, holder, now_millis())?;
                        Ok(out)
                    }
                    // Never left without a browser where there was one: the user's, as before.
                    Err(OpenError::Unavailable(why)) => {
                        let note = format!(
                        "Your own browser cannot run here ({why}), so this tab is in the user's browser, where they see it{}.",
                        if identity.is_some() || device != Device::Desktop { ", without the identity or device you asked for" } else { "" }
                    );
                        let out = self
                            .open_user(workspace_id, holder, url, &Budget::of("open_tab", args))
                            .map_err(|error| format!("{note} {error}"))?;
                        Ok(with_note(out, &note))
                    }
                    Err(OpenError::Failed(error) | OpenError::Downloading(error)) => Err(error),
                }
            }
            other => Err(format!("browser is own or user, not {other}")),
        }
    }

    /// A tab in the user's browser, on the Mac they were at last.
    fn open_user(&self, workspace_id: &str, holder: &Holder, url: &str, budget: &Budget) -> Result<Value, String> {
        self.open_user_with(workspace_id, holder, url, None, budget).map(|(_, out)| out)
    }

    /// A tab in the user's browser, and its id. `cookies` go into the user's
    /// browser before the page loads.
    fn open_user_with(
        &self,
        workspace_id: &str,
        holder: &Holder,
        url: &str,
        cookies: Option<&[crew_protocol::ImportedCookie]>,
        budget: &Budget,
    ) -> Result<(String, Value), String> {
        let now = now_millis();
        let tab = format!("browser:{}", uuid::Uuid::new_v4());
        let page = OpenPage {
            page_id: tab.clone(),
            context: workspace_id.to_string(),
            workspace_id: workspace_id.to_string(),
            url: url.to_string(),
            title: String::new(),
            seen_by: None,
        };
        // It opens on the Mac the user was at last.
        let host = self.relay.default_host().ok_or_else(|| self.user_error(self.relay.no_host().to_string()))?;
        let granted = self.user_access(
            workspace_id,
            holder,
            Want { url: url.to_string(), signs_in: cookies.is_some(), ..Want::default() },
        )?;
        // The page's own time starts once the user has said yes.
        let budget = &budget.restart();
        // Taken before it exists, so the window pins it from the first moment.
        self.leases.claim(&tab, workspace_id, holder, now)?;
        let located = Located { page: page.clone(), host: Some(host) };
        self.opened().insert(tab.clone(), (located, now));
        if holder.session_id.is_some() {
            lock(&self.openers).insert(tab.clone(), holder.key.clone());
        }
        let mut args = json!({ "url": url });
        if let Some(cookies) = cookies {
            args["cookies"] = json!(cookies);
        }
        match self.relay.call_for(self.asker(holder), Some(host), &tab, "open_tab", args, Some(page_ref(&page)), budget.left()) {
            Ok(out) if self.relay.is_remote() => {
                let name = self.relay.host_name(host).unwrap_or_else(|| "the Mac".into());
                let note =
                    format!("It is in Crew on {name}, over the network: each call is slower than a browser on this machine.");
                Ok((tab, noted(with_note(out, &note), granted)))
            }
            Ok(out) => Ok((tab, noted(out, granted))),
            // No window heard of it, or the user's did not let it be, so there is no tab.
            Err(Failed { why, refused }) if refused || why == self.relay.no_host() || !self.relay.is_host(host) => {
                self.tab_closed(&tab);
                lock(&self.openers).remove(&tab);
                Err(self.user_error(why))
            }
            // The window may have made the tab anyway, or be making it still:
            // it stays the caller's, and is named, so no tab is left open that
            // the agent never heard of.
            Err(Failed { why, .. }) => {
                Err(format!("{why} The tab is {tab} and it is yours; it may still come up: list_tabs shows whether it did."))
            }
        }
    }

    /// The window closed `tab`: its lease goes, nobody's calls default to it
    /// any more, and a tab `open_tab` made is no longer taken on trust, so
    /// the agent's next call does not bring it back.
    pub fn tab_closed(&self, tab: &str) {
        self.opened().remove(tab);
        self.leases.forget_tab(tab, now_millis());
    }

    /// Moves a page from the agents' browser to the user's: a new tab there at
    /// its URL, with its site's cookies, and the agent's tab closed. A session
    /// needs the user's leave, as for any use of their browser, and keeps the
    /// new tab under its lease; the user needs none and holds no lease.
    pub fn show_tab(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let tab = self.tab_for(holder, args)?;
        if !OwnBrowser::is_tab(&tab) {
            self.page(workspace_id, &tab, now_millis())?;
            return Err(format!("{tab} is already in the user's browser."));
        }
        let budget = Budget::of("show_tab", args);
        self.own_tab_for(workspace_id, &tab, holder)?;
        self.leases.claim(&tab, workspace_id, holder, now_millis())?;
        let handoff = self.own.handoff(&tab)?;
        let (shown, out) = self.open_user_with(workspace_id, holder, &handoff.url, Some(&handoff.cookies), &budget)?;
        let _ = self.own.close(&tab);
        self.leases.forget_tab(&tab, now_millis());
        let mine = holder.session_id.is_some();
        if !mine {
            self.leases.release(&shown, holder, now_millis());
        }
        let note = format!(
            "{tab} is now {shown} in the user's browser, with {} cookie{} of {}; cookies the user already had for it are kept, and yours were not set over them. {tab} is closed.{}",
            handoff.cookies.len(),
            if handoff.cookies.len() == 1 { "" } else { "s" },
            handoff.site,
            if mine { " You hold the new tab: release_tab when you are done with it." } else { "" }
        );
        Ok(with_note(out, &note))
    }

    /// The user's "open in my browser" on a tab of the agents' browser.
    pub fn show_tab_for_user(&self, tab: &str) -> Result<Value, String> {
        let workspace = self.own.tab(tab).map(|own| own.workspace_id).ok_or_else(|| no_tab(tab))?;
        // The user's word is over the agent's lease: the page is theirs to take.
        self.leases.force_release(tab, now_millis());
        self.show_tab(&workspace, &Holder::user(), &json!({ "tab": tab }))
    }

    /// The user closes a tab of the agents' browser: its lease goes, and its
    /// session hears on its next call that the user closed it.
    pub fn close_own_for_user(&self, tab: &str) -> Result<(), String> {
        self.own.close_by_user(tab)?;
        // The lease goes, and the tab stays the session's default, so its next call hears why.
        self.leases.force_release(tab, now_millis());
        Ok(())
    }

    /// The same for every tab a session has there. How many.
    pub fn close_session_own_for_user(&self, session_id: &str) -> usize {
        let tabs: Vec<String> = self
            .own
            .listing()
            .tabs
            .into_iter()
            .filter(|tab| tab.session_id.as_deref() == Some(session_id))
            .map(|tab| tab.tab)
            .collect();
        let count = self.own.close_session_by_user(session_id);
        for tab in tabs {
            self.leases.force_release(&tab, now_millis());
        }
        count
    }

    /// Closes a tab the caller opened. A session may not close the user's
    /// own tabs; the user may close any.
    pub fn close_tab(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let tab = self.tab_for(holder, args)?;
        let now = now_millis();
        if let Some(own) = self.own_tab(workspace_id, &tab) {
            self.own_tab_for(workspace_id, &tab, holder)?;
            if holder.session_id.is_some() && own.opener.0 != holder.key {
                return Err(format!("{tab} was opened by {}; release_tab lets go of it.", own.opener.1));
            }
            self.leases.claim(&tab, workspace_id, holder, now)?;
            self.own.close(&tab)?;
            self.leases.forget_tab(&tab, now_millis());
            return Ok(text(format!("Closed {tab}.")));
        }
        let Located { page, host } = self.page(workspace_id, &tab, now)?;
        let opener = lock(&self.openers).get(&tab).cloned();
        if holder.session_id.is_some() && opener.as_deref() != Some(holder.key.as_str()) {
            return Err(format!("{tab} is the user's tab, so it stays open; release_tab lets go of it."));
        }
        if holder.session_id.is_some() && self.leases.under_control(&tab, now) {
            return Err(browser_access::IN_CONTROL.into());
        }
        let held = self.leases.holder_of(&tab, now).is_some();
        self.leases.claim(&tab, workspace_id, holder, now)?;
        let want = Want { tab: Some(tab.clone()), title: page.title.clone(), url: page.url.clone(), signs_in: false };
        let granted = match self.user_access(workspace_id, holder, want) {
            Ok(granted) => granted,
            Err(error) => {
                self.leases.release(&tab, holder, now_millis());
                return Err(error);
            }
        };
        // The wait may have outlasted the lease: taken again, and the call's time starts now.
        self.leases.claim(&tab, workspace_id, holder, now_millis())?;
        let budget = Budget::of("close_tab", args);
        self.relay
            .call_for(self.asker(holder), host, &tab, "close_tab", json!({}), Some(page_ref(&page)), budget.left())
            .map_err(|failed| self.not_run(&tab, holder, held, failed))?;
        self.tab_closed(&tab);
        lock(&self.openers).remove(&tab);
        lock(&self.seen).remove(&tab);
        Ok(noted(text(format!("Closed {tab}.")), granted))
    }

    pub fn release_tab(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let tab = self.tab_for(holder, args)?;
        if OwnBrowser::is_tab(&tab) && self.own_tab(workspace_id, &tab).is_some() {
            self.own_tab_for(workspace_id, &tab, holder)?;
        } else {
            self.page(workspace_id, &tab, now_millis())?;
        }
        if self.leases.release(&tab, holder, now_millis()) {
            Ok(text(format!("Released {tab}.")))
        } else {
            Ok(text(format!("You were not holding {tab}.")))
        }
    }

    pub fn navigate(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        match (arg(args, "url"), arg(args, "action")) {
            (Some(url), _) if !web_url(url) => Err(format!("Only http(s) pages open in Crew's browser, not {url}")),
            (Some(_), _) | (None, Some("back" | "forward" | "reload")) => {
                self.drive(workspace_id, holder, "browser_navigate", args)
            }
            (None, Some(other)) => Err(format!("action is back, forward or reload, not {other}")),
            (None, None) => Err("Give a url, or an action: back, forward or reload".into()),
        }
    }

    pub fn wait_for(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        if arg(args, "text").is_none() {
            return Err("text is required".into());
        }
        let mut args = args.clone();
        let secs = wait_secs(&args);
        args["timeout_s"] = json!(secs);
        self.drive(workspace_id, holder, "browser_wait_for", &args).map_err(|error| {
            // Any other error may be the tab taken from the caller: not theirs to read.
            if !error.contains(&format!("within {secs} s.")) {
                return error;
            }
            match self.look(workspace_id, holder, &args, LOOK_TIMEOUT) {
                Some(look) => look.noted(format!("{error} On the page now:\n{}", clipped(&look.page, PAGE_MAX))),
                None => error,
            }
        })
    }

    pub fn snapshot(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let out = self.drive(workspace_id, holder, "browser_snapshot", args)?;
        self.saw(holder, args, first_text(&out));
        Ok(out)
    }

    /// Keeps what `holder` just read of the tab, and gives back what it had read before.
    fn saw(&self, holder: &Holder, args: &Value, page: &str) -> Option<String> {
        let tab = self.tab_for(holder, args).ok()?;
        let last = lock(&self.seen).insert(tab, (holder.key.clone(), page.to_string()));
        last.filter(|(key, _)| *key == holder.key).map(|(_, page)| page)
    }

    /// The tab's page, read for an answer.
    fn look(&self, workspace_id: &str, holder: &Holder, args: &Value, within: Duration) -> Option<Look> {
        let args = args.get("tab").map_or_else(|| json!({}), |tab| json!({ "tab": tab }));
        let out = self.drive_within(workspace_id, holder, "browser_snapshot", &args, Some(within)).ok()?;
        let page = first_text(&out).to_string();
        let notes = out.as_array().map(|blocks| texts(&json!(blocks[1.min(blocks.len())..]))).unwrap_or_default();
        Some(Look { before: self.saw(holder, &args, &page), page, notes })
    }

    /// `browser_act`: one action, or its `steps` in order up to the first that
    /// fails, and then what changed on the page since the caller last read it.
    pub fn act(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let mut steps: Vec<Value> = match steps(args) {
            None => vec![args.clone()],
            Some(_) if arg(args, "action").is_some() => return Err("Give action or steps, not both".into()),
            Some(steps) if steps.len() > STEPS_MAX => return Err(format!("steps takes up to {STEPS_MAX}")),
            Some(steps) => steps.clone(),
        };
        let many = steps.len() > 1;
        for step in &mut steps {
            if arg(step, "action") == Some("attach") {
                let files = step["files"].as_array().cloned().unwrap_or_default();
                step["files"] = json!(crate::attach::find(&self.store, workspace_id, holder.session_id.as_deref(), &files)?);
            }
        }
        // All of them before any: half a form is worse than none.
        let mut calls = Vec::new();
        for (at, step) in steps.iter().enumerate() {
            let call = act_call(step).map_err(|e| if many { format!("Step {}: {e}", at + 1) } else { e })?;
            let mut step = step.clone();
            match args.get("tab") {
                Some(tab) => step["tab"] = tab.clone(),
                None => drop(step.as_object_mut().and_then(|step| step.remove("tab"))),
            }
            calls.push((call, step));
        }
        let mut until = None;
        let mut done: Vec<String> = Vec::new();
        let mut failed = None;
        for (at, (call, step)) in calls.iter().enumerate() {
            let left = until.map(|until: std::time::Instant| until.saturating_duration_since(std::time::Instant::now()));
            let out = match left {
                Some(left) if left.is_zero() => Err("the time of this call ran out.".into()),
                left => self.drive_within(workspace_id, holder, call, step, left.map(|left| left.min(CALL_TIMEOUT))),
            };
            // The first may have waited on the user, out of this call's time.
            until.get_or_insert_with(|| std::time::Instant::now() + STEP_TIMEOUT * (calls.len() - 1) as u32);
            match out {
                Ok(out) => done.push(if many { format!("{}. {}", at + 1, texts(&out)) } else { texts(&out) }),
                Err(error) => {
                    failed = Some(if many { format!("Step {} of {} failed: {error}", at + 1, calls.len()) } else { error });
                    break;
                }
            }
        }
        let did = done.join("\n");
        let Some(error) = failed else {
            let changed = self.changed(workspace_id, holder, args, true);
            return Ok(text([Some(did), changed].into_iter().flatten().collect::<Vec<_>>().join("\n")));
        };
        // What it did before that stands, and so does a page that is no longer the one read.
        let mut lines = vec![error];
        if !did.is_empty() {
            lines.push(format!("Done before it:\n{did}"));
        }
        if !did.is_empty() || lines[0].contains(NEW_SNAPSHOT) {
            if let Some(changed) = self.changed(workspace_id, holder, args, false) {
                lines[0] = lines[0].replace(NEW_SNAPSHOT, "");
                lines.push(changed);
            }
        }
        Err(lines.join("\n"))
    }

    /// What is on the page now that was not when `holder` last read it, or
    /// `None` when it never did, or the page cannot be read. `patient` gives a
    /// page that has not changed a moment to.
    fn changed(&self, workspace_id: &str, holder: &Holder, args: &Value, patient: bool) -> Option<String> {
        let tab = self.tab_for(holder, args).ok()?;
        if lock(&self.seen).get(&tab).is_none_or(|(key, _)| *key != holder.key) {
            return None;
        }
        let began = std::time::Instant::now();
        let mut look = self.look(workspace_id, holder, args, LOOK_TIMEOUT)?;
        let before = look.before.take()?;
        if look.page == before && patient {
            std::thread::sleep(LOOK_AGAIN);
            let left = LOOK_TIMEOUT.saturating_sub(began.elapsed());
            if let Some(again) = self.look(workspace_id, holder, args, left) {
                look = Look { notes: look.noted(again.notes), ..again };
            }
        }
        Some(look.noted(changes(&before, &look.page)))
    }

    /// `browser_activity`: the console or the network, by `kind`.
    pub fn activity(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        let kinds = || ACTIVITY.map(|(kind, _)| kind).join(" or ");
        let kind = arg(args, "kind").ok_or_else(|| format!("kind is required: {}", kinds()))?;
        let (_, call) =
            ACTIVITY.iter().find(|(name, _)| *name == kind).ok_or_else(|| format!("kind is {}, not {kind}", kinds()))?;
        self.drive(workspace_id, holder, call, args)
    }

    pub fn screenshot(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        self.drive(workspace_id, holder, "browser_screenshot", args)
    }

    pub fn evaluate(&self, workspace_id: &str, holder: &Holder, args: &Value) -> Result<Value, String> {
        self.drive(workspace_id, holder, "browser_evaluate", args)
    }

    /// Resolves the tab, checks it is the caller's to touch, takes or renews
    /// the lease, and hands the call to the window for as long as its budget.
    fn drive(&self, workspace_id: &str, holder: &Holder, tool: &str, args: &Value) -> Result<Value, String> {
        self.drive_within(workspace_id, holder, tool, args, None)
    }

    /// [`Self::drive`] as a part of a longer call, with what is left of its time.
    fn drive_within(
        &self,
        workspace_id: &str,
        holder: &Holder,
        tool: &str,
        args: &Value,
        within: Option<Duration>,
    ) -> Result<Value, String> {
        let now = now_millis();
        let tab = self.tab_for(holder, args)?;
        if OwnBrowser::is_tab(&tab) {
            self.own_tab_for(workspace_id, &tab, holder)?;
            if holder.session_id.is_some() && INPUT_TOOLS.contains(&tool) && self.leases.under_control(&tab, now) {
                return Err(browser_access::IN_CONTROL.into());
            }
            self.leases.claim(&tab, workspace_id, holder, now)?;
            return self.own.call(&tab, tool, args);
        }
        let Located { page, host } = self.page(workspace_id, &tab, now)?;
        if holder.session_id.is_some() && INPUT_TOOLS.contains(&tool) && self.leases.under_control(&tab, now) {
            return Err(browser_access::IN_CONTROL.into());
        }
        let held = self.leases.holder_of(&tab, now).is_some();
        self.leases.claim(&tab, workspace_id, holder, now)?;
        let want = Want { tab: Some(tab.clone()), title: page.title.clone(), url: page.url.clone(), signs_in: false };
        let granted = match self.user_access(workspace_id, holder, want) {
            Ok(granted) => granted,
            Err(error) => {
                self.leases.release(&tab, holder, now_millis());
                return Err(error);
            }
        };
        // The wait may have outlasted the lease: taken again, and the call's time starts now.
        self.leases.claim(&tab, workspace_id, holder, now_millis())?;
        let budget = within.map_or_else(|| Budget::of(tool, args), Budget::new);
        let mut args = args.clone();
        if tool == "browser_attach" {
            args["files"] = crate::attach::contents(args["files"].as_array().map_or(&[], Vec::as_slice))?;
        }
        self.relay
            .call_for(self.asker(holder), host, &tab, tool, args, Some(page_ref(&page)), budget.left())
            .map(|out| noted(out, granted))
            .map_err(|failed| self.not_run(&tab, holder, held, failed))
    }

    /// Why a call on `tab` came to nothing. One the window did not let run
    /// never got to the tab, and unless `held` already keeps it from nobody.
    fn not_run(&self, tab: &str, holder: &Holder, held: bool, Failed { why, refused }: Failed) -> String {
        if refused && !held {
            self.leases.release(tab, holder, now_millis());
        }
        self.user_error(why)
    }

    /// The user's browser is not there: what to do instead.
    fn user_error(&self, error: String) -> String {
        if error == self.relay.no_host() {
            format!("{error} Or open the page in your own browser: open_tab without browser \"user\".")
        } else {
            error
        }
    }

    /// A tab of the agents' own browser that `holder` may use: in its
    /// workspace, not closed by the user, and, when its jar is a session's
    /// own (no identity), that session's alone, lease or not.
    fn own_tab_for(&self, workspace_id: &str, tab: &str, holder: &Holder) -> Result<OwnTab, String> {
        if let Some(why) = self.own.closed_by_user(tab) {
            return Err(why.into());
        }
        let own = self.own_tab(workspace_id, tab).ok_or_else(|| no_tab(tab))?;
        if holder.session_id.is_some() && own.identity.is_none() && own.opener.0 != holder.key {
            let name = opener_name(&own.opener);
            return Err(format!("{tab} is {name}'s, with {name}'s own cookies: only {name} can use it."));
        }
        Ok(own)
    }

    /// A tab of the agents' own browser, if it is in this workspace.
    fn own_tab(&self, workspace_id: &str, tab: &str) -> Option<OwnTab> {
        self.own.tab(tab).filter(|own| own.workspace_id == workspace_id)
    }

    fn tab_for(&self, holder: &Holder, args: &Value) -> Result<String, String> {
        arg(args, "tab")
            .map(|given| self.tab_id(given))
            .or_else(|| self.leases.last_tab(&holder.key))
            .ok_or_else(|| "Name a tab: list_tabs shows this workspace's tabs, and open_tab makes one.".into())
    }

    /// A tab id as each browser keeps it: `agent:<uuid>` or `browser:<uuid>`.
    /// Models pass the bare uuid often enough that it is taken for the same tab.
    fn tab_id(&self, given: &str) -> String {
        if given.starts_with("browser:") || given.starts_with(TAB_PREFIX) {
            return given.to_string();
        }
        let own = format!("{TAB_PREFIX}{given}");
        if self.own.has(&own) {
            own
        } else {
            format!("browser:{given}")
        }
    }

    /// The page, if it is in the caller's workspace. A page elsewhere reads the
    /// same as one that does not exist: its URL is none of this caller's business.
    fn page(&self, workspace_id: &str, tab: &str, now: i64) -> Result<Located, String> {
        // What a window saved here is of an older one, once one that says its pages itself is connected.
        let kept = if self.relay.is_guarded() { None } else { browser::find_page(&self.store, tab)? };
        let saved = match kept {
            Some(page) => Some(Located { page, host: None }),
            None => self
                .relay
                .hosted_pages()
                .into_iter()
                .find(|hosted| hosted.page.page_id == tab)
                .map(|hosted| Located { page: hosted.page, host: Some(hosted.host) }),
        };
        let found = match saved {
            // The strip has it now, and is the word on it from here: once the
            // user closes it there, it is gone.
            Some(located) => {
                self.opened().remove(tab);
                Some(located)
            }
            None => self.fresh_opened(now).remove(tab),
        };
        match found {
            Some(located) if located.page.workspace_id == workspace_id => Ok(located),
            // A tab of a Mac that went away: the agent hears why, not that it never was.
            Some(_) => Err(no_tab(tab)),
            None => match self.relay.gone_with(tab) {
                Some(name) => Err(gone_message(tab, &name)),
                None => Err(no_tab(tab)),
            },
        }
    }

    fn pages_of(&self, workspace_id: &str, now: i64) -> Result<Vec<Located>, String> {
        let kept = if self.relay.is_guarded() { Vec::new() } else { browser::workspace_pages(&self.store, workspace_id)? };
        let mut pages: Vec<Located> = kept.into_iter().map(|page| Located { page, host: None }).collect();
        for hosted in self.relay.hosted_pages() {
            if hosted.page.workspace_id == workspace_id && !pages.iter().any(|known| known.page.page_id == hosted.page.page_id) {
                pages.push(Located { page: hosted.page, host: Some(hosted.host) });
            }
        }
        self.opened().retain(|id, _| !pages.iter().any(|known| &known.page.page_id == id));
        for (id, located) in self.fresh_opened(now) {
            if located.page.workspace_id == workspace_id && !pages.iter().any(|known| known.page.page_id == id) {
                pages.push(located);
            }
        }
        Ok(pages)
    }

    /// The tabs `open_tab` made recently enough that the window may not have
    /// saved them yet; older ones are dropped, since a strip that still lacks
    /// them has closed them, and those of a window that went went with it.
    fn fresh_opened(&self, now: i64) -> HashMap<String, Located> {
        let mut opened = self.opened();
        opened.retain(|_, (located, at)| now - *at < OPENED_GRACE_MS && located.host.is_none_or(|host| self.relay.is_host(host)));
        opened.iter().map(|(id, (located, _))| (id.clone(), located.clone())).collect()
    }

    fn opened(&self) -> std::sync::MutexGuard<'_, HashMap<String, (Located, i64)>> {
        self.opened.lock().unwrap_or_else(|e| e.into_inner())
    }
}

impl ToolFamily for BrowserTools {
    fn catalog(&self) -> Vec<Tool> {
        catalog()
    }

    /// Scoped to the caller's workspace; the answer goes out as the blocks
    /// the page gave, so a screenshot reaches the model as an image.
    fn run(&self, caller: &Caller, name: &str, args: &Value) -> Result<ToolOutput, String> {
        // Navigating and opening tabs stay open to everyone: they go where a
        // person could click to, while a script reads and does anything the
        // signed-in page can.
        if name == "browser_evaluate" && !caller.full_autonomy() {
            return Err(EVALUATE_NEEDS_FULL.into());
        }
        let workspace_id = caller.workspace_id()?;
        let out = self.call(workspace_id, &Self::holder(caller), name, args)?;
        let mut blocks = match out {
            Value::Array(blocks) => blocks,
            other => vec![json!({ "type": "text", "text": other.to_string() })],
        };
        if name == "browser_screenshot" {
            if let Some(note) = self.keep_screenshot(workspace_id, &blocks) {
                blocks.push(json!({ "type": "text", "text": note }));
            }
        }
        Ok(ToolOutput::Content(blocks))
    }
}

/// Where a workspace's screenshots go: `.crew/screenshots` in its own folder, beside
/// its bots' folders (see `placement::own_folder`). Not the data dir: on a Mac
/// its path has spaces, and a path with spaces is neither a link nor an image
/// in Markdown.
pub fn screenshots(store: &Store, workspace_id: &str) -> Option<std::path::PathBuf> {
    let folder = store.with(|conn| crate::placement::own_folder(conn, workspace_id)).ok()??;
    Some(crate::placement::own_dir(&folder, "screenshots"))
}

/// A screenshot shows what the person is signed in to: its folder is theirs
/// alone. One behind a link is a folder of theirs, and keeps what they gave it.
fn keep_private(dir: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let link = |path: &std::path::Path| path.symlink_metadata().is_ok_and(|found| found.is_symlink());
        if dir.is_dir() && !link(dir) && !dir.parent().is_some_and(link) {
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
    }
}

/// The ones earlier builds made were open to whoever else is on the computer.
fn close_screenshots(store: &Store) {
    let ids = store.with(|conn| {
        conn.prepare("SELECT id FROM workspaces")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()
    });
    for dir in ids.iter().flatten().filter_map(|id| screenshots(store, id)) {
        keep_private(&dir);
    }
}

impl BrowserTools {
    /// Puts the screenshot in `blocks` in a folder of its own: the image
    /// block alone reaches only the model, and a reply needs a path to show it. The note says where, or nothing when there was no image to keep
    /// or nowhere to put it.
    ///
    /// The row that shows the call's result keeps the same image in `media`,
    /// so it is saved there and this is a clone of it: its bytes are stored
    /// once where the disk can, and an agent that edits its own changes no other.
    fn keep_screenshot(&self, workspace_id: &str, blocks: &[Value]) -> Option<String> {
        let block = blocks.iter().find(|block| block["type"] == "image")?;
        let dir = screenshots(&self.store, workspace_id)?;
        let image = crate::media::save(block["mimeType"].as_str().unwrap_or("image/png"), block["data"].as_str()?, None)?;
        let image = std::path::Path::new(&image.path);
        let name = format!("{}.{}", uuid::Uuid::new_v4(), image.extension()?.to_string_lossy());
        std::fs::create_dir_all(&dir).ok()?;
        keep_private(&dir);
        let path = dir.join(name);
        crate::library::copy_as(image, &path).ok()?;
        let path = path.display();
        Some(format!("Saved to {path}"))
    }
}

/// Who opened an own-browser tab, as a list line names them.
fn opener_name(opener: &(String, String)) -> String {
    if opener.0 == Holder::user().key {
        "the user".into()
    } else {
        opener.1.clone()
    }
}

/// The calls that act on a page; the user's control of a tab stops these and lets reads through.
const INPUT_TOOLS: &[&str] = &[
    "browser_click",
    "browser_hover",
    "browser_fill",
    "browser_type",
    "browser_press",
    "browser_attach",
    "browser_navigate",
    "browser_evaluate",
];

/// What is left of a call's time before its caller (the MCP shim, `crew`)
/// gives up on it. Waiting on the user is outside it: the caller allows for
/// that wait on top ([`user_wait`]), and the budget starts once they said yes.
struct Budget {
    total: Duration,
    until: std::time::Instant,
}

impl Budget {
    fn of(tool: &str, args: &Value) -> Self {
        Self::new(budget(tool, args).unwrap_or(CALL_TIMEOUT))
    }

    fn new(total: Duration) -> Self {
        Self { total, until: std::time::Instant::now() + total }
    }

    /// The same budget again from now, after a wait on the user.
    fn restart(&self) -> Self {
        Self { total: self.total, until: std::time::Instant::now() + self.total }
    }

    fn left(&self) -> Duration {
        self.until.saturating_duration_since(std::time::Instant::now()).max(Duration::from_secs(5))
    }
}

/// A tab's page, read by Crew to answer a call.
struct Look {
    /// What the caller had read of it before.
    before: Option<String>,
    page: String,
    /// What the browser had to say besides, such as a popup that opened late.
    notes: String,
}

impl Look {
    /// `said`, and those notes after it.
    fn noted(&self, said: String) -> String {
        [said.as_str(), self.notes.as_str()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n")
    }
}

/// How both browsers end an error a fresh snapshot answers.
const NEW_SNAPSHOT: &str = " Take a new snapshot.";

/// The window's name for one action, once its own arguments are there.
fn act_call(args: &Value) -> Result<&'static str, String> {
    let actions = || ACTS.map(|(action, _)| action).join(", ");
    let action = arg(args, "action").ok_or_else(|| format!("action is required: one of {}", actions()))?;
    let (_, call) =
        ACTS.iter().find(|(name, _)| *name == action).ok_or_else(|| format!("action is one of {}, not {action}", actions()))?;
    // `value` may be empty: filling a field with nothing clears it.
    let missing: Vec<&str> = act_needs(action)
        .iter()
        .copied()
        .filter(|name| match *name {
            "value" => args.get("value").and_then(Value::as_str).is_none(),
            "files" => args.get("files").and_then(Value::as_array).is_none_or(Vec::is_empty),
            _ => arg(args, name).is_none(),
        })
        .collect();
    if !missing.is_empty() {
        return Err(format!("{action} needs {}", missing.join(" and ")));
    }
    Ok(call)
}

/// A snapshot's own text: notes about the page come after it.
fn first_text(out: &Value) -> &str {
    out[0]["text"].as_str().unwrap_or_default()
}

fn texts(out: &Value) -> String {
    out.as_array().into_iter().flatten().filter_map(|block| block["text"].as_str()).collect::<Vec<_>>().join("\n")
}

/// As many whole lines as fit in `max` characters, and how many were left out.
fn clipped(page: &str, max: usize) -> String {
    let mut size = 0;
    let kept: Vec<&str> = page
        .lines()
        .take_while(|line| {
            size += line.chars().count() + 1;
            size <= max
        })
        .collect();
    match page.lines().count() - kept.len() {
        0 => page.to_string(),
        left => format!("{}\n… {left} more lines: browser_snapshot reads them.", kept.join("\n")),
    }
}

/// A line's uid: "3_7" of `  uid=3_7 button "Go"`.
fn line_uid(line: &str) -> Option<&str> {
    line.trim_start().strip_prefix("uid=")?.split(' ').next()
}

/// How a snapshot marks the element the keyboard goes to.
const FOCUSED: &str = " focused";

/// What `now` has that `before` did not, as its own lines, uids included, and
/// what is gone. Another page altogether is given as it is.
fn changes(before: &str, now: &str) -> String {
    if before.lines().next().and_then(line_uid) != now.lines().next().and_then(line_uid) {
        return format!("Another page now:\n{}", clipped(now, CHANGES_MAX));
    }
    // Focus moving is told by the element that has it now, not by the one that had it, nor by the page around it.
    let still = |line: &str| line.trim_start().replacen(FOCUSED, "", 1);
    let was: std::collections::HashSet<&str> = before.lines().map(str::trim_start).collect();
    let was_still: std::collections::HashSet<String> = before.lines().map(still).collect();
    let took_focus = |line: &str| line.contains(FOCUSED) && !line.contains(" RootWebArea") && !was.contains(line.trim_start());
    let new: Vec<&str> = now.lines().filter(|line| took_focus(line) || !was_still.contains(&still(line))).collect();
    let uids: std::collections::HashSet<&str> = now.lines().filter_map(line_uid).collect();
    let gone: Vec<&str> = before
        .lines()
        .filter(|line| line_uid(line).is_some_and(|uid| !uids.contains(uid)))
        .filter_map(|line| line.trim_start().split_once(' ').map(|(_, what)| what))
        .collect();
    let mut out = Vec::new();
    if !new.is_empty() {
        out.push(format!("Changed on the page:\n{}", clipped(&new.join("\n"), CHANGES_MAX)));
    }
    if !gone.is_empty() {
        const NAMED: usize = 5;
        let named = gone.iter().take(NAMED).copied().collect::<Vec<_>>().join(", ");
        let more = if gone.len() > NAMED { format!(" and {} more", gone.len() - NAMED) } else { String::new() };
        out.push(format!("No longer there: {named}{more}."));
    }
    if out.is_empty() {
        return "Nothing changed on the page.".into();
    }
    out.join("\n")
}

fn no_tab(tab: &str) -> String {
    format!("There is no tab {tab} in this workspace. list_tabs shows the ones there are.")
}

/// [`with_note`], when there is one.
fn noted(out: Value, note: Option<String>) -> Value {
    match note {
        Some(note) => with_note(out, &note),
        None => out,
    }
}

/// A line after a tool's own answer.
fn with_note(out: Value, note: &str) -> Value {
    match out {
        Value::Array(mut blocks) => {
            blocks.push(json!({ "type": "text", "text": note }));
            Value::Array(blocks)
        }
        other => other,
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a list says of the user's tabs the caller may not see.
fn hidden_tabs(count: usize, alone: bool) -> String {
    let some = match (count, alone) {
        (1, true) => "The user has 1 tab here, on a site".to_string(),
        (1, false) => "The user has 1 more, on a site".to_string(),
        (_, true) => format!("The user has {count} tabs here, on sites"),
        (_, false) => format!("The user has {count} more, on sites"),
    };
    format!("{some} you may not see. For one of them, open its address with open_tab and browser \"user\": once they let you use that site, this lists their tabs of it.")
}

fn page_ref(page: &OpenPage) -> BrowserPageRef {
    BrowserPageRef { context: page.context.clone(), url: page.url.clone(), title: page.title.clone() }
}

fn secs(ms: i64) -> i64 {
    (ms.max(0) + 999) / 1000
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;

    /// Sessions here use the user's browser without being asked; asking is
    /// `crates/crewd/tests/user_browser_access.rs`'s.
    fn store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-browser-tools-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        crate::settings::set(&store, crate::browser_access::ACCESS_KEY, Some("always"), crate::settings::GLOBAL).expect("always");
        store
    }

    fn strip(store: &Store, context: &str, ids: &[&str]) {
        let tabs: Vec<Value> = ids
            .iter()
            .map(|id| json!({ "id": id, "kind": "browser", "url": "http://localhost:5173/", "title": "App" }))
            .collect();
        crate::store::set(store, format!("tabs:{context}"), json!({ "tabs": tabs, "activeId": null }).to_string())
            .expect("strip");
    }

    /// Tools over a relay whose host answers every call with the tool's name,
    /// and a log of the calls it saw.
    fn tools(store: Store) -> (BrowserTools, mpsc::Receiver<Value>) {
        answering(store, |payload| Ok(json!([{ "type": "text", "text": payload["tool"] }])))
    }

    /// Tools over a relay whose host answers every call with `outcome`.
    fn answering(
        store: Store,
        outcome: impl Fn(&Value) -> Result<Value, String> + Send + Sync + 'static,
    ) -> (BrowserTools, mpsc::Receiver<Value>) {
        let relay = BrowserRelay::new();
        let (seen_tx, seen) = mpsc::channel();
        let answer = relay.clone();
        let seen_tx = Mutex::new(seen_tx);
        let outcome = Arc::new(outcome);
        relay.set_sender(Arc::new(move |client, _event, payload| {
            let _ = seen_tx.lock().unwrap().send(payload.clone());
            let answer = answer.clone();
            let outcome = outcome.clone();
            thread::spawn(move || {
                let id = payload["callId"].as_u64().unwrap();
                answer.resolve(client, id, outcome(&payload)).unwrap();
            });
            true
        }));
        relay.register_host(1, crate::browser_relay::Hello::default());
        (no_chrome(BrowserTools::new(store, relay, Leases::new())), seen)
    }

    /// Tools whose own browser finds no Chrome, so these tests never start one.
    fn no_chrome(tools: BrowserTools) -> BrowserTools {
        tools.own().set_resolver(Arc::new(|| None));
        tools.own().set_installer(Err("This test downloads nothing.".into()));
        tools
    }

    fn session(workspace_id: &str, autonomy: &str) -> Caller {
        Caller::Bot(crate::session::Session {
            id: format!("s-{autonomy}"),
            workspace_id: workspace_id.into(),
            kind: "bot".into(),
            name: "Ada".into(),
            provider: "claude".into(),
            model: String::new(),
            effort: String::new(),
            service_tier: String::new(),
            provider_session_id: None,
            description: String::new(),
            notifications: false,
            autonomy: autonomy.into(),
            status: "idle".into(),
            worktree: None,
            created_at: 0,
            updated_at: 0,
            bot_id: None,
            parent_id: None,
            cursor: 0,
            launched_by: None,
            launched_by_name: None,
            auto_turns: 0,
            paused: false,
            pending_confirms: 0,
            limit_until: None,
            wakes_at: None,
            folder: None,
            parent_name: None,
            user_seen: 0,
            last_event: None,
            last_message: None,
            turn: None,
            tokens: None,
        })
    }

    fn body(out: &Value) -> &str {
        out[0]["text"].as_str().unwrap_or_default()
    }

    #[test]
    fn a_caller_drives_only_its_own_workspace_tabs() {
        let store = store();
        strip(&store, "w1", &["browser:mine"]);
        strip(&store, "w2", &["browser:theirs"]);
        let (tools, _) = tools(store);
        let ada = Holder::session("s-ada", "Ada");
        let out = tools.snapshot("w1", &ada, &json!({ "tab": "browser:mine" })).expect("own tab");
        assert_eq!(body(&out), "browser_snapshot");
        let error = tools.snapshot("w1", &ada, &json!({ "tab": "browser:theirs" })).expect_err("elsewhere");
        assert!(error.contains("no tab browser:theirs in this workspace"), "{error}");
    }

    #[test]
    fn a_worktree_strip_belongs_to_its_workspace() {
        let store = store();
        strip(&store, "w1@/tmp/feat", &["browser:tree"]);
        let (tools, seen) = tools(store);
        tools.snapshot("w1", &Holder::user(), &json!({ "tab": "browser:tree" })).expect("same workspace");
        assert_eq!(seen.recv().unwrap()["page"]["context"], "w1@/tmp/feat");
    }

    #[test]
    fn the_last_tab_used_is_the_default() {
        let store = store();
        strip(&store, "w1", &["browser:a", "browser:b"]);
        let (tools, seen) = tools(store);
        let ada = Holder::session("s-ada", "Ada");
        assert!(tools.snapshot("w1", &ada, &json!({})).expect_err("no tab yet").contains("list_tabs"));
        tools.snapshot("w1", &ada, &json!({ "tab": "browser:b" })).expect("b");
        tools.act("w1", &ada, &json!({ "action": "click", "uid": "1_2" })).expect("defaults to b");
        let calls: Vec<Value> = seen.try_iter().collect();
        assert_eq!(calls[1]["tab"], "browser:b");
        assert_eq!(calls[1]["tool"], "browser_click");
    }

    #[test]
    fn a_tab_in_use_is_refused_until_released() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, _) = tools(store);
        let ada = Holder::session("s-ada", "Ada");
        let bob = Holder::session("s-bob", "Bob");
        tools.snapshot("w1", &ada, &json!({ "tab": "browser:a" })).expect("ada takes it");
        let error = tools.snapshot("w1", &bob, &json!({ "tab": "browser:a" })).expect_err("taken");
        assert!(error.starts_with("Tab browser:a is in use by Ada"), "{error}");
        let listed = tools.list_tabs("w1", &bob, &json!({})).expect("list");
        assert!(body(&listed).contains("in use by Ada"), "{}", body(&listed));
        tools.release_tab("w1", &ada, &json!({})).expect("release the default");
        tools.snapshot("w1", &bob, &json!({ "tab": "browser:a" })).expect("free now");
    }

    #[test]
    fn open_tab_is_known_before_the_window_saves_it() {
        let (tools, seen) = tools(store());
        let ada = Holder::session("s-ada", "Ada");
        assert!(tools.open_tab("w1", &ada, &json!({ "url": "file:///etc/passwd" })).is_err());
        tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect("opened");
        let opened = seen.recv().unwrap();
        assert_eq!(opened["tool"], "open_tab");
        assert_eq!(opened["page"]["context"], "w1");
        let tab = opened["tab"].as_str().unwrap().to_string();
        // The next call needs no tab: the new one is the default, and it is found.
        tools.snapshot("w1", &ada, &json!({})).expect("drives the new tab");
        assert_eq!(seen.recv().unwrap()["tab"], tab.as_str());
        assert!(body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).contains(&tab));
        // Not from another workspace.
        assert!(tools.snapshot("w2", &ada, &json!({ "tab": tab })).is_err());
    }

    /// A tab the window may have made is never left open without the agent
    /// knowing its id: the error names it, and it stays the agent's.
    #[test]
    fn an_open_tab_that_fails_in_the_window_still_names_the_tab() {
        let (tools, seen) = answering(store(), |_| Err("Tab did not come up within 15 s; try again.".into()));
        let ada = Holder::session("s-ada", "Ada");
        let error =
            tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect_err("failed");
        let tab = seen.recv().unwrap()["tab"].as_str().unwrap().to_string();
        assert!(error.contains(&format!("The tab is {tab}")), "{error}");
        assert!(body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).contains(&tab));
        assert_eq!(tools.leases().last_tab("s-ada"), Some(tab));
    }

    #[test]
    fn an_open_tab_no_window_heard_of_is_forgotten() {
        let tools = no_chrome(BrowserTools::new(store(), BrowserRelay::new(), Leases::new()));
        let ada = Holder::session("s-ada", "Ada");
        let error =
            tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect_err("no host");
        assert!(error.starts_with(crate::browser_relay::NO_HOST), "{error}");
        assert!(error.contains("open the page in your own browser"), "{error}");
        // Without Chrome here either, the agent hears both.
        let error = tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/" })).expect_err("neither");
        assert!(
            error.starts_with("Your own browser cannot run here") && error.contains(crate::browser_relay::NO_HOST),
            "{error}"
        );
        assert!(body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).starts_with("No browser tabs"));
        assert_eq!(tools.leases().last_tab("s-ada"), None);
    }

    /// The user closing a tab the agent opened a moment ago is final: the
    /// agent's next call, with or without the tab's id, does not bring it back.
    #[test]
    fn a_tab_the_user_closed_does_not_come_back() {
        let store = store();
        let (tools, seen) = tools(store.clone());
        let ada = Holder::session("s-ada", "Ada");
        tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect("opened");
        let tab = seen.recv().unwrap()["tab"].as_str().unwrap().to_string();
        tools.tab_closed(&tab);
        assert!(tools.snapshot("w1", &ada, &json!({})).expect_err("no default").contains("Name a tab"));
        assert!(tools.snapshot("w1", &ada, &json!({ "tab": tab })).expect_err("closed").contains("no tab"));
        assert!(tools.leases().list(now_millis()).leases.is_empty());

        // Closed in a strip that had it, before any notice arrived: the strip says so.
        tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect("opened");
        let tab = seen.recv().unwrap()["tab"].as_str().unwrap().to_string();
        strip(&store, "w1", &[&tab]);
        tools.snapshot("w1", &ada, &json!({})).expect("in the strip");
        strip(&store, "w1", &[]);
        assert!(tools.snapshot("w1", &ada, &json!({ "tab": tab })).expect_err("closed").contains("no tab"));
    }

    /// With no window there is nobody to ask: the gate says so itself, so a
    /// window connecting a moment later can never get an ungated call.
    #[test]
    fn with_no_window_the_gate_lets_no_session_through() {
        let store = store();
        crate::settings::set(&store, crate::browser_access::ACCESS_KEY, Some("ask"), crate::settings::GLOBAL).unwrap();
        let tools = no_chrome(BrowserTools::new(store, BrowserRelay::new(), Leases::new()));
        let ada = Holder::session("s-ada", "Ada");
        let error = tools.user_access("w1", &ada, Want::default()).expect_err("nobody to ask");
        assert!(error.starts_with(crate::browser_relay::NO_HOST), "{error}");
        assert!(tools.user_access("w1", &Holder::user(), Want::default()).is_ok(), "the user needs no grant");
    }

    /// Stopping a session on a tab whose lease already ran out still bars it.
    #[test]
    fn stopping_a_lapsed_holder_still_bars_it() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, _) = tools(store);
        let ada = Holder::session("s-ada", "Ada");
        tools.snapshot("w1", &ada, &json!({ "tab": "browser:a" })).expect("drives it");
        // Its lease ran out long ago.
        tools.leases().release("browser:a", &ada, now_millis());
        tools.stop_tab("browser:a");
        let error = tools.snapshot("w1", &ada, &json!({ "tab": "browser:a" })).expect_err("barred");
        assert_eq!(error, crate::browser_access::STOPPED);
    }

    #[test]
    fn a_stop_is_for_every_tab_until_its_next_turn() {
        let store = store();
        strip(&store, "w1", &["browser:a", "browser:b"]);
        let (tools, _) = tools(store);
        let ada = Holder::session("s-ada", "Ada");
        let reads = |tab: &str| tools.snapshot("w1", &ada, &json!({ "tab": tab }));
        reads("browser:a").expect("drives it");
        reads("browser:b").expect("and another");
        tools.revoke("s-ada");
        assert!(tools.leases().list(now_millis()).leases.is_empty(), "it holds none");
        assert_eq!(reads("browser:a").unwrap_err(), browser_access::STOPPED);
        assert_eq!(reads("browser:b").unwrap_err(), browser_access::STOPPED);
        tools.turn_ended("s-ada");
        reads("browser:b").expect("in its next turn");
    }

    #[test]
    fn evaluate_needs_full_autonomy_and_the_rest_do_not() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, _) = tools(store);
        let ask = session("w1", "ask");
        let run = |caller: &Caller, name: &str, args: Value| ToolFamily::run(&tools, caller, name, &args).map(|_| ());
        let error =
            run(&ask, "browser_evaluate", json!({ "tab": "browser:a", "expression": "document.cookie" })).expect_err("ask");
        assert_eq!(error, EVALUATE_NEEDS_FULL);
        run(&ask, "browser_navigate", json!({ "tab": "browser:a", "url": "https://example.com" })).expect("navigates");
        run(&ask, "open_tab", json!({ "url": "https://example.com", "browser": "user" })).expect("opens");
        tools.leases().release_all("s-ask", now_millis());
        run(&session("w1", "full"), "browser_evaluate", json!({ "tab": "browser:a", "expression": "1" })).expect("full autonomy");
        tools.leases().release_all("s-full", now_millis());
        let me = Caller::User { workspace_id: Some("w1".into()) };
        run(&me, "browser_evaluate", json!({ "tab": "browser:a", "expression": "1" })).expect("the user");
    }

    /// The window may take a mount and a page load on one call; crewd waits
    /// longer than that, and the wait a model asked for on top.
    #[test]
    fn every_browser_tool_has_a_budget_that_covers_the_window() {
        let mount_and_load = Duration::from_secs(15 + 30);
        assert!(budget("open_tab", &json!({})).unwrap() > mount_and_load);
        assert!(budget("browser_navigate", &json!({})).unwrap() > mount_and_load);
        assert_eq!(budget("browser_wait_for", &json!({ "timeout_s": 50 })), Some(Duration::from_secs(85)));
        assert_eq!(budget("browser_wait_for", &json!({ "timeout_s": 900 })), Some(Duration::from_secs(85)));
        assert!(catalog().iter().all(|tool| budget(tool.name, &json!({})).is_some()));
        assert_eq!(budget("wait_for_log", &json!({ "timeout_s": 5 })), None);
    }

    #[test]
    fn without_the_window_the_call_says_to_open_crew() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let tools = no_chrome(BrowserTools::new(store, BrowserRelay::new(), Leases::new()));
        let error = tools.snapshot("w1", &Holder::user(), &json!({ "tab": "browser:a" })).expect_err("no host");
        assert!(error.starts_with(crate::browser_relay::NO_HOST), "{error}");
        assert!(error.ends_with("open_tab without browser \"user\"."), "{error}");
    }

    #[test]
    fn navigate_takes_a_web_url_or_a_history_step() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, _) = tools(store);
        let me = Holder::user();
        assert!(tools.navigate("w1", &me, &json!({ "tab": "browser:a", "url": "javascript:alert(1)" })).is_err());
        assert!(tools.navigate("w1", &me, &json!({ "tab": "browser:a", "action": "sideways" })).is_err());
        assert!(tools.navigate("w1", &me, &json!({ "tab": "browser:a", "action": "back" })).is_ok());
        assert!(tools.navigate("w1", &me, &json!({ "tab": "browser:a", "url": "https://example.com" })).is_ok());
    }

    #[test]
    fn every_tool_in_the_catalog_dispatches() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, _) = tools(store);
        let me = Holder::user();
        for spec in catalog() {
            let args = json!({ "tab": "browser:a", "url": "https://example.com", "browser": "user", "text": "x", "uid": "1_1",
                "value": "v", "key": "Enter", "expression": "1", "action": "click", "kind": "console" });
            let out = tools.call("w1", &me, spec.name, &args);
            // A tab of the user's browser has nowhere to be moved to.
            if spec.name == "show_tab" {
                assert_eq!(out, Err("browser:a is already in the user's browser.".into()));
                continue;
            }
            assert!(out.is_ok(), "{}: {out:?}", spec.name);
        }
        assert!(tools.call("w1", &me, "browser_teleport", &json!({})).is_err());
    }

    #[test]
    fn the_family_lists_every_browser_tool_for_everyone() {
        let (tools, _) = tools(store());
        let names: Vec<&str> = ToolFamily::catalog(&tools).iter().map(|tool| tool.name).collect();
        assert_eq!(
            names,
            [
                "list_tabs",
                "open_tab",
                "close_tab",
                "show_tab",
                "release_tab",
                "browser_navigate",
                "browser_snapshot",
                "browser_act",
                "browser_screenshot",
                "browser_wait_for",
                "browser_activity",
                "browser_evaluate",
            ]
        );
        assert!(catalog().iter().all(|tool| tool.audience == Audience::EVERYONE));
    }

    /// One tool per verb family for the model; one call per action for the
    /// window, which is where each is carried out.
    #[test]
    fn act_and_activity_check_their_arguments_and_reach_the_window_by_action() {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let (tools, seen) = tools(store);
        let me = Holder::user();
        let tab = |more: Value| {
            let mut args = more;
            args["tab"] = json!("browser:a");
            args
        };
        for (args, call) in [
            (json!({ "action": "click", "uid": "1_1" }), "browser_click"),
            (json!({ "action": "hover", "uid": "1_1" }), "browser_hover"),
            (json!({ "action": "fill", "uid": "1_1", "value": "" }), "browser_fill"),
            (json!({ "action": "type", "text": "hi" }), "browser_type"),
            (json!({ "action": "press", "key": "Enter" }), "browser_press"),
        ] {
            tools.act("w1", &me, &tab(args)).expect(call);
            assert_eq!(seen.recv().unwrap()["tool"], call);
        }
        for (kind, call) in [("console", "browser_console"), ("network", "browser_network")] {
            tools.activity("w1", &me, &tab(json!({ "kind": kind }))).expect(call);
            assert_eq!(seen.recv().unwrap()["tool"], call);
        }
        let refused = |args: Value| tools.act("w1", &me, &tab(args)).expect_err("refused");
        assert!(refused(json!({})).contains("action is required: one of click, hover, fill, type, press"));
        assert!(refused(json!({ "action": "drag" })).contains("not drag"));
        assert_eq!(refused(json!({ "action": "click" })), "click needs uid");
        assert_eq!(refused(json!({ "action": "fill" })), "fill needs uid and value");
        assert_eq!(refused(json!({ "action": "press", "text": "Enter" })), "press needs key");
        let refused = tools.activity("w1", &me, &tab(json!({ "kind": "storage" }))).expect_err("refused");
        assert_eq!(refused, "kind is console or network, not storage");
        assert!(seen.try_recv().is_err(), "nothing refused reached the window");
    }

    /// A window whose page is what `page` holds, and whose actions all work but on uid 1_9.
    fn with_page(pages: &[&str]) -> (BrowserTools, mpsc::Receiver<Value>) {
        let store = store();
        strip(&store, "w1", &["browser:a"]);
        let pages: Mutex<std::collections::VecDeque<String>> = Mutex::new(pages.iter().map(|page| page.to_string()).collect());
        answering(store, move |payload| match payload["tool"].as_str().unwrap() {
            "browser_snapshot" => {
                let mut pages = pages.lock().unwrap();
                let page = if pages.len() > 1 { pages.pop_front().unwrap() } else { pages[0].clone() };
                Ok(json!([{ "type": "text", "text": page }]))
            }
            "browser_wait_for" => Err("\"Saved\" did not appear within 1 s.".into()),
            _ if payload["args"]["uid"] == "1_9" => Err("There is no uid 1_9 in the last snapshot. Take a new snapshot.".into()),
            tool => Ok(json!([{ "type": "text", "text": format!("Did {tool}.") }])),
        })
    }

    const FORM: &str = "uid=1_0 RootWebArea \"Sign up\"\n  uid=1_1 textbox \"Email\"\n  uid=1_2 button \"Send\"";

    #[test]
    fn an_action_answers_what_changed_since_the_page_was_last_read() {
        let sent = "uid=1_0 RootWebArea \"Sign up\"\n  uid=1_1 textbox \"Email\" value=\"ada@x.co\"\n  uid=2_2 status \"Sent\"";
        let next = "uid=3_0 RootWebArea \"Welcome\"\n  uid=3_1 heading \"Hello\"";
        let (tools, seen) = with_page(&[FORM, sent, sent, sent, next]);
        let (me, ada) = (Holder::user(), BrowserTools::holder(&session("w1", "auto")));
        let act = |args: Value| tools.act("w1", &me, &args).map(|out| body(&out).to_string());
        let press = json!({ "tab": "browser:a", "action": "press", "key": "Enter" });
        assert_eq!(act(press.clone()).unwrap(), "Did browser_press.", "nobody read the page before it");
        assert_eq!(seen.try_iter().count(), 1);

        tools.call("w1", &me, "browser_snapshot", &json!({ "tab": "browser:a" })).unwrap();
        assert_eq!(
            act(json!({ "tab": "browser:a", "action": "click", "uid": "1_2" })).unwrap(),
            "Did browser_click.\nChanged on the page:\n  uid=1_1 textbox \"Email\" value=\"ada@x.co\"\n  uid=2_2 status \"Sent\"\nNo longer there: button \"Send\"."
        );
        assert_eq!(act(press.clone()).unwrap(), "Did browser_press.\nNothing changed on the page.");
        assert_eq!(act(press.clone()).unwrap(), format!("Did browser_press.\nAnother page now:\n{next}"));

        // What one caller read is not what another did.
        tools.release_tab("w1", &me, &json!({ "tab": "browser:a" })).unwrap();
        let hers = tools.act("w1", &ada, &press).unwrap();
        assert_eq!(body(&hers), "Did browser_press.");
    }

    #[test]
    fn steps_run_in_order_up_to_the_first_that_fails() {
        let filled = FORM.replace("\"Email\"", "\"Email\" value=\"ada@x.co\"");
        let (tools, seen) = with_page(&[FORM, &filled]);
        let me = Holder::user();
        let act =
            |steps: Value| tools.act("w1", &me, &json!({ "tab": "browser:a", "steps": steps })).map(|out| body(&out).to_string());
        let fill = json!({ "action": "fill", "uid": "1_1", "value": "ada@x.co" });
        let send = json!({ "action": "click", "uid": "1_2" });
        let lost = json!({ "action": "click", "uid": "1_9" });

        assert_eq!(act(json!([fill, { "action": "click" }])).unwrap_err(), "Step 2: click needs uid");
        assert_eq!(act(Value::Array(vec![fill.clone(); 11])).unwrap_err(), "steps takes up to 10");
        let both = json!({ "tab": "browser:a", "action": "click", "uid": "1_2", "steps": [fill] });
        assert_eq!(tools.act("w1", &me, &both).unwrap_err(), "Give action or steps, not both");
        assert_eq!(seen.try_iter().count(), 0, "nothing was done");

        assert_eq!(act(json!([fill, send])).unwrap(), "1. Did browser_fill.\n2. Did browser_click.");
        let calls: Vec<Value> = seen.try_iter().collect();
        assert_eq!(
            calls.iter().map(|call| call["tool"].as_str().unwrap()).collect::<Vec<_>>(),
            ["browser_fill", "browser_click"]
        );

        tools.snapshot("w1", &me, &json!({ "tab": "browser:a" })).unwrap();
        assert_eq!(
            act(json!([fill, lost, send])).unwrap_err(),
            "Step 2 of 3 failed: There is no uid 1_9 in the last snapshot.\nDone before it:\n1. Did browser_fill.\nChanged on the page:\n  uid=1_1 textbox \"Email\" value=\"ada@x.co\""
        );
        let calls: Vec<Value> = seen.try_iter().collect();
        assert_eq!(calls.iter().filter(|call| call["tool"] == "browser_click").count(), 1, "the third never ran");
        assert!(budget("browser_act", &json!({ "steps": vec![fill; 10] })).unwrap() < Duration::from_secs(180));
    }

    #[test]
    fn a_wait_that_runs_out_says_what_is_on_the_page() {
        let (tools, _) = with_page(&[FORM]);
        let wait = json!({ "tab": "browser:a", "text": "Saved", "timeout_s": 1 });
        let error = tools.wait_for("w1", &Holder::user(), &wait).unwrap_err();
        assert_eq!(error, format!("\"Saved\" did not appear within 1 s. On the page now:\n{FORM}"));
    }

    #[test]
    fn focus_is_told_by_the_element_that_took_it() {
        let before = "uid=1_0 RootWebArea \"App\" focused\n  uid=1_1 button \"One\" focused\n  uid=1_2 button \"Two\"";
        let now = "uid=1_0 RootWebArea \"App\"\n  uid=1_1 button \"One\"\n  uid=1_2 button \"Two\" focused";
        assert_eq!(changes(before, now), "Changed on the page:\n  uid=1_2 button \"Two\" focused");
        assert_eq!(changes(now, &now.replace(" focused", "")), "Nothing changed on the page.");
    }

    #[test]
    fn a_long_answer_is_cut_at_a_whole_line() {
        let page = (0..100).map(|i| format!("uid=1_{i} link \"Post\"")).collect::<Vec<_>>().join("\n");
        let cut = clipped(&page, 60);
        assert_eq!(
            cut,
            "uid=1_0 link \"Post\"\nuid=1_1 link \"Post\"\nuid=1_2 link \"Post\"\n… 97 more lines: browser_snapshot reads them."
        );
        assert_eq!(clipped(&page, 10_000), page);
    }

    #[test]
    fn the_user_without_a_workspace_is_told_to_name_one() {
        let (tools, _) = tools(store());
        let error =
            ToolFamily::run(&tools, &Caller::User { workspace_id: None }, "list_tabs", &json!({})).err().expect("no workspace");
        assert!(error.starts_with("No workspace"), "{error}");
    }

    #[cfg(unix)]
    #[test]
    fn a_screenshots_folder_from_before_is_closed_to_others_and_a_linked_one_is_left() {
        use std::os::unix::fs::PermissionsExt as _;
        let store = store();
        let base = crate::paths::tmp(&format!("shots-{}", uuid::Uuid::new_v4()));
        let (kept, linked, theirs) = (base.join("kept"), base.join("linked"), base.join("theirs"));
        let shots = kept.join(".crew/screenshots");
        for folder in [&shots, &theirs, &linked.join(".crew")] {
            std::fs::create_dir_all(folder).expect("folder");
        }
        std::fs::write(shots.join("old.png"), b"shot").expect("an old one");
        std::os::unix::fs::symlink(&theirs, linked.join(".crew/screenshots")).expect("link");
        let mode = |path: &std::path::Path| std::fs::metadata(path).expect("there").permissions().mode() & 0o777;
        for folder in [&shots, &theirs] {
            std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o775)).expect("chmod");
        }
        let file = mode(&shots.join("old.png"));
        for (id, root) in [("w1", &kept), ("w2", &linked)] {
            store
                .with(|conn| {
                    conn.execute(
                        "INSERT INTO workspaces (id, name, slug, path, root, created_at, sort_order) VALUES (?1, ?1, ?1, ?2, ?2, 0, 0)",
                        [id, &root.to_string_lossy()],
                    )
                })
                .expect("workspace");
        }
        let _tools = BrowserTools::new(store.clone(), BrowserRelay::new(), Leases::new());
        assert_eq!(mode(&shots), 0o700);
        assert_eq!(mode(&shots.join("old.png")), file);
        assert_eq!(mode(&theirs), 0o775);
        std::fs::remove_dir_all(base).expect("swept");
    }

    #[test]
    fn a_screenshot_goes_out_as_an_image_block_not_as_text() {
        let store = store();
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO workspaces (id, name, path, created_at, sort_order) VALUES ('w1', 'Work', '/work', 0, 0)",
                    [],
                )
            })
            .expect("workspace");
        strip(&store, "w1", &["browser:a"]);
        let relay = BrowserRelay::new();
        let answer = relay.clone();
        relay.set_sender(Arc::new(move |client, _event, payload| {
            let answer = answer.clone();
            thread::spawn(move || {
                let id = payload["callId"].as_u64().unwrap();
                let image = json!([{ "type": "image", "data": "iVBORw0KGgo=", "mimeType": "image/png" }]);
                answer.resolve(client, id, Ok(image)).unwrap();
            });
            true
        }));
        relay.register_host(1, crate::browser_relay::Hello::default());
        let family = no_chrome(BrowserTools::new(store.clone(), relay, Leases::new()));
        let toolbox = crate::tools::Toolbox::default();
        toolbox.register(Arc::new(family));
        let transcripts = crate::transcript::TranscriptHub::new(store.clone());
        let host = crate::tools::Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let me = Caller::User { workspace_id: Some("w1".into()) };
        let call = json!({ "name": "browser_screenshot", "arguments": { "tab": "browser:a" } });
        let out = crate::tools::handle(&host, &me, "tools/call", call).expect("call");
        assert_eq!(out["content"][0], json!({ "type": "image", "data": "iVBORw0KGgo=", "mimeType": "image/png" }));
        assert!(out.get("isError").is_none());
        // The same PNG, on disk, for a reply to show with `![…](path)`.
        let note = out["content"][1]["text"].as_str().expect("a note with the path");
        let path = note.strip_prefix("Saved to ").expect("path");
        assert!(path.starts_with(screenshots(&store, "w1").expect("w1").to_str().unwrap()), "{note}");
        assert_eq!(std::fs::read(path).expect("saved"), b"\x89PNG\r\n\x1a\n");
        // Its folder is the person's alone.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let folder = screenshots(&store, "w1").expect("w1");
            assert_eq!(std::fs::metadata(folder).expect("made").permissions().mode() & 0o777, 0o700);
        }
        // An agent that draws on its screenshot changes its own, not the one the chat shows.
        let shown = crate::media::save("image/png", "iVBORw0KGgo=", None).expect("the same image");
        use std::io::Write as _;
        std::fs::OpenOptions::new().write(true).open(path).expect("open").write_all(b"drawn on").expect("edit");
        assert_eq!(std::fs::read(shown.path).expect("the chat's"), b"\x89PNG\r\n\x1a\n");
        // The bare uuid names the same tab.
        let call = json!({ "name": "browser_screenshot", "arguments": { "tab": "a" } });
        let out = crate::tools::handle(&host, &me, "tools/call", call).expect("call");
        assert!(out.get("isError").is_none(), "{out}");
    }

    fn hosted(id: &str, workspace: &str, title: &str) -> OpenPage {
        OpenPage {
            page_id: id.into(),
            context: workspace.into(),
            workspace_id: workspace.into(),
            url: "http://localhost:5173/".into(),
            title: title.into(),
            seen_by: None,
        }
    }

    /// Tools whose window keeps its own list of whom the user let in.
    fn guarded(pages: Vec<OpenPage>) -> (BrowserTools, mpsc::Receiver<Value>) {
        let store = store();
        // What an older window left behind says nothing any more.
        strip(&store, "w1", &["browser:old"]);
        let (tools, seen) = tools(store);
        tools.relay().register_host(1, crate::browser_relay::Hello { name: String::new(), acks: false, guards: true });
        tools.relay().set_pages(1, pages).unwrap();
        (tools, seen)
    }

    #[test]
    fn a_list_has_the_tabs_the_window_shows_the_caller_and_counts_the_rest() {
        let unseen =
            |id: &str| OpenPage { url: String::new(), title: String::new(), seen_by: Some(vec![]), ..hosted(id, "w1", "") };
        let seen_by_ada = OpenPage { seen_by: Some(vec!["s-ada".into()]), ..hosted("browser:a", "w1", "App") };
        let (tools, seen) = guarded(vec![seen_by_ada, unseen("browser:b"), unseen("browser:c")]);
        let list = |holder: &Holder| body(&tools.list_tabs("w1", holder, &json!({})).unwrap()).to_string();
        let (ada, bob) = (Holder::session("s-ada", "Ada"), Holder::session("s-bob", "Bob"));
        let hers = list(&ada);
        assert!(hers.contains("browser:a") && hers.contains("The user has 2 more, on sites you may not see."), "{hers}");
        assert!(!hers.contains("browser:b") && !hers.contains("browser:old"), "{hers}");
        for other in [&bob, &Holder::user()] {
            let theirs = list(other);
            assert!(theirs.starts_with("The user has 3 tabs here, on sites you may not see."), "{theirs}");
            assert!(!theirs.contains("5173") && !theirs.contains("App"), "{theirs}");
        }
        // One it opened is on its list wherever it went, without saying where.
        tools.open_tab("w1", &bob, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect("opened");
        let tab = seen.recv().unwrap()["tab"].as_str().unwrap().to_string();
        tools.relay().set_pages(1, vec![unseen(&tab)]).unwrap();
        assert!(list(&bob).contains(&format!("{tab} (default)  \"(ask to see)\"")), "{}", list(&bob));
        assert!(!list(&ada).contains(&tab));
    }

    #[test]
    fn a_call_says_whose_it_is_and_since_when_its_turn_uses_the_browser() {
        let (tools, seen) = guarded(vec![hosted("browser:a", "w1", "App")]);
        let ada = Holder::session("s-ada", "Ada");
        let call = |holder: &Holder| {
            tools.snapshot("w1", holder, &json!({ "tab": "browser:a" })).expect("drives it");
            seen.recv().unwrap()["caller"].clone()
        };
        let first = call(&ada);
        assert_eq!((&first["sessionId"], &first["name"], &first["parents"]), (&json!("s-ada"), &json!("Ada"), &json!([])));
        thread::sleep(Duration::from_millis(60));
        assert!(call(&ada)["turnMs"].as_u64().unwrap() >= 60);
        tools.turn_ended("s-ada");
        assert!(call(&ada)["turnMs"].as_u64().unwrap() < 60);
        tools.turn_ended("s-ada");
        assert_eq!(call(&Holder::user()), Value::Null, "the user's own names nobody");
    }

    /// A remote machine's tools: no strips of its own, two Macs connected,
    /// each answering a call with its own client id.
    fn remote_tools() -> (BrowserTools, mpsc::Receiver<Value>) {
        let (tools, seen) = answering(store(), |payload| Ok(json!([{ "type": "text", "text": payload["tab"] }])));
        let relay = tools.relay().clone();
        relay.set_remote(true);
        relay.client_gone(1);
        relay.register_host(7, crate::browser_relay::Hello { name: "Ada's Mac".into(), acks: false, guards: false });
        relay.register_host(9, crate::browser_relay::Hello { name: "Studio".into(), acks: false, guards: false });
        relay.set_pages(7, vec![hosted("browser:a", "w1", "App"), hosted("browser:x", "w2", "Other")]).unwrap();
        relay.set_pages(9, vec![hosted("browser:b", "w1", "Docs")]).unwrap();
        (tools, seen)
    }

    #[test]
    fn a_remote_lists_and_drives_the_tabs_each_mac_reported() {
        let (tools, seen) = remote_tools();
        let ada = Holder::session("s-ada", "Ada");
        let list = body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).to_string();
        assert!(list.starts_with("Crew's browser on the user's Macs, over the network"), "{list}");
        assert!(list.contains("browser:a") && list.contains("on Ada's Mac"), "{list}");
        assert!(list.contains("browser:b") && list.contains("on Studio"), "{list}");
        assert!(!list.contains("browser:x"), "another workspace's tab: {list}");
        tools.snapshot("w1", &ada, &json!({ "tab": "browser:b" })).expect("drives b");
        assert_eq!(seen.recv().unwrap()["tab"], "browser:b");
        // Another workspace's tab is not there for this caller.
        let error = tools.snapshot("w1", &ada, &json!({ "tab": "browser:x" })).unwrap_err();
        assert!(error.contains("There is no tab browser:x"), "{error}");
        // A new tab opens on the Mac the user was at last.
        tools.relay().focus(7);
        let out = tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).expect("opened");
        let opened = seen.recv().unwrap();
        assert_eq!(opened["tool"], "open_tab");
        // It says where the tab went, and that it is far.
        let note = out.as_array().and_then(|blocks| blocks.last()).and_then(|block| block["text"].as_str()).unwrap_or_default();
        assert!(note.starts_with("It is in Crew on Ada's Mac, over the network"), "{out}");
    }

    #[test]
    fn a_tab_whose_mac_went_away_says_so() {
        let (tools, _seen) = remote_tools();
        let ada = Holder::session("s-ada", "Ada");
        tools.relay().client_gone(7);
        let error = tools.snapshot("w1", &ada, &json!({ "tab": "browser:a" })).unwrap_err();
        assert!(error.contains("browser:a was on Ada's Mac, which is no longer connected"), "{error}");
        // The other Mac's tab still works, and the list is down to it.
        tools.snapshot("w1", &ada, &json!({ "tab": "browser:b" })).expect("b is still there");
        let list = body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).to_string();
        assert!(list.starts_with("Crew's browser on Studio, over the network"), "{list}");
        assert!(!list.contains("browser:a") && !list.contains("  on "), "{list}");
        tools.relay().client_gone(9);
        let list = body(&tools.list_tabs("w1", &ada, &json!({})).unwrap()).to_string();
        assert!(list.contains("No Mac with Crew open is connected"), "{list}");
        let error = tools.open_tab("w1", &ada, &json!({ "url": "http://localhost:3000/", "browser": "user" })).unwrap_err();
        assert!(error.starts_with(crate::browser_relay::NO_HOST_REMOTE), "{error}");
        let held: Vec<String> = tools.leases().list(now_millis()).leases.into_iter().map(|lease| lease.tab).collect();
        assert_eq!(held, ["browser:b"], "the failed open claimed nothing");
    }
}
