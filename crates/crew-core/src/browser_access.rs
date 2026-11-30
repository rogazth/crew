//! Whether a session may use the user's browser: their tabs and sign-ins.
//! The agents' own browser needs none of this.
//!
//! The user is asked once, and a yes is a grant: it lasts [`GRANT_MS`] after
//! the session last used their browser, and covers the session and every
//! subagent under it, never the one above it or a sibling. A no is not
//! remembered: it answers that one request, and the session's next use asks
//! again, as a question does. The agent is told not to ask again unless asked.
//!
//! A subagent whose parent runs with full autonomy asks that parent (the
//! router, which the turn host sets), which lets it in or denies it; the user
//! may answer it first. Any other session asks the user directly: one with
//! nobody above it, a parent that cannot decide it, or one that cannot be woken. A request waits on the user for as
//! long as it takes, as an approval does: it goes when they answer or when the
//! turn of the session that asked ends. One call waits at most what its caller
//! allows, then tells the agent to call again, which waits on the same
//! request. `browser.user_access` can say
//! `always` (never ask) or `never` (the user's browser is off).
//!
//! The user stopping a session on a tab bars it from that tab until they next
//! allow one of its requests.
//!
//! In memory only, as the leases: a restart forgets every grant.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use crew_protocol::{BrowserAccess, BrowserAccessRequest, BrowserGrant};

use crate::browser_leases::Holder;
use crate::store::{now_millis, Store};

pub const ACCESS_KEY: &str = "browser.user_access";

pub const GRANT_MS: i64 = 30 * 60_000;

pub const DECLINED: &str = "Declined by the user. Don't ask again unless they ask you to. Your own browser still works: open_tab without browser \"user\".";
/// What a subagent hears when its parent says no: who did is in the message.
pub fn declined_by(parent: &str) -> String {
    format!("Declined by {parent}, the session that started you. Don't ask again unless it tells you to. Your own browser still works: open_tab without browser \"user\".")
}
/// What the call that waited on the answer hears with a yes: how long the grant lasts, `grant_ms` past its last use.
pub fn granted(grant_ms: i64) -> String {
    format!("Granted; lapses after {} unused. Covers sessions you start.", crate::duration::minutes(grant_ms))
}
pub const NO_ANSWER: &str = "The user has not answered yet: your request to use their browser is still on their screen. Call this tool again, the same way, to keep waiting for their answer; do nothing else until then.";
pub const CANCELLED: &str = "Your turn ended before the user answered, so the request to use their browser was withdrawn.";
pub const OFF: &str = "The user's browser is off for this workspace. Use your own browser: open_tab without browser \"user\".";
pub const STOPPED: &str = "The user took this tab back and stopped you. Do not use their browser again unless they ask.";
pub const IN_CONTROL: &str = "The user has control of this tab. Wait until they hand it back; reading it (browser_snapshot, browser_screenshot, browser_activity) still works.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Ask,
    Always,
    Never,
}

/// The global setting, else `ask`. A workspace's own setting is gone: an old
/// `browser.user_access.<id>` value is never read.
pub fn mode(store: &Store) -> Mode {
    let value = crate::settings::get(store, ACCESS_KEY).ok().flatten().map(|value| value.trim().trim_matches('"').to_string());
    match value.as_deref() {
        Some("always") => Mode::Always,
        Some("never") => Mode::Never,
        _ => Mode::Ask,
    }
}

/// What a session wants of the user's browser, for the request the user sees.
#[derive(Clone, Debug, Default)]
pub struct Want {
    pub tab: Option<String>,
    pub title: String,
    pub url: String,
}

struct Grant {
    name: String,
    workspace_id: String,
    /// The tree the grant is in: a stop on any of its tabs takes it back.
    root: String,
    until: i64,
    /// The session has not heard [`granted`] yet.
    untold: bool,
}

struct Pending {
    request: BrowserAccessRequest,
    /// The top of the asking session's tree, for the tabs the user stopped it on.
    root: String,
}

#[derive(Default)]
struct State {
    /// By the session the grant was given to; it covers its subagents too.
    grants: HashMap<String, Grant>,
    /// A no the asking session has not heard yet, by session: what it hears
    /// (the user's no, or its parent's) once, on its next call. Set when the
    /// call that asked gave up before the answer came.
    refused: HashMap<String, String>,
    /// By the asking session: one request each at a time.
    pending: HashMap<String, Pending>,
    /// (root session, tab) pairs the user stopped.
    barred: HashSet<(String, String)>,
    seq: u64,
}

#[derive(Clone, Copy)]
struct Timings {
    grant: i64,
    /// The most one call waits on the user, whatever its own budget allows.
    call_wait: Option<Duration>,
}

type OnChange = Arc<dyn Fn(BrowserAccess) + Send + Sync>;
/// Where a new request goes first: its parent's id when the parent was told,
/// or `None` for the user.
type Router = Arc<dyn Fn(&BrowserAccessRequest) -> Option<String> + Send + Sync>;
/// A request left, whoever answered it or however it went.
type OnSettled = Arc<dyn Fn(&BrowserAccessRequest) + Send + Sync>;

/// Who answers a request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answerer<'a> {
    User,
    /// The session that started the asking one, by name.
    Parent(&'a str),
}

#[derive(Clone)]
pub struct Access {
    shared: Arc<(Mutex<State>, Condvar)>,
    on_change: Arc<Mutex<Option<OnChange>>>,
    router: Arc<Mutex<Option<Router>>>,
    on_settled: Arc<Mutex<Option<OnSettled>>>,
    timings: Arc<Mutex<Timings>>,
}

impl Default for Access {
    fn default() -> Self {
        Self::new()
    }
}

impl Access {
    pub fn new() -> Self {
        let state = State { seq: now_millis().max(0) as u64 * 1000, ..State::default() };
        Self {
            shared: Arc::new((Mutex::new(state), Condvar::new())),
            on_change: Arc::default(),
            router: Arc::default(),
            on_settled: Arc::default(),
            timings: Arc::new(Mutex::new(Timings { grant: GRANT_MS, call_wait: None })),
        }
    }

    /// Told every time the requests or grants change (not on a renewal).
    pub fn set_on_change(&self, f: impl Fn(BrowserAccess) + Send + Sync + 'static) {
        *lock(&self.on_change) = Some(Arc::new(f));
    }

    /// Where a new request goes first. Without one, every request is the user's.
    pub fn set_router(&self, f: impl Fn(&BrowserAccessRequest) -> Option<String> + Send + Sync + 'static) {
        *lock(&self.router) = Some(Arc::new(f));
    }

    /// Told when a request leaves, answered or withdrawn.
    pub fn set_on_settled(&self, f: impl Fn(&BrowserAccessRequest) + Send + Sync + 'static) {
        *lock(&self.on_settled) = Some(Arc::new(f));
    }

    /// For a test: how long a grant lasts.
    pub fn set_grant(&self, grant: Duration) {
        lock(&self.timings).grant = grant.as_millis() as i64;
    }

    /// For a test: the most one call waits on the user.
    pub fn set_call_wait(&self, wait: Duration) {
        lock(&self.timings).call_wait = Some(wait);
    }

    /// Whether the session, or one above it, holds a live grant now.
    pub fn granted(&self, store: &Store, holder: &Holder) -> bool {
        let Some(session) = holder.session_id.as_deref() else { return true };
        let chain = chain_of(store, session);
        let (lock_, _) = &*self.shared;
        let mut state = lock(lock_);
        expire(&mut state, now_millis());
        chain.iter().any(|id| state.grants.contains_key(id))
    }

    /// The request `session_id` waits on, if any.
    pub fn pending_of(&self, session_id: &str) -> Option<BrowserAccessRequest> {
        let (lock_, _) = &*self.shared;
        lock(lock_).pending.get(session_id).map(|pending| pending.request.clone())
    }

    /// Ok when `holder` may use the user's browser for `want`, asking first
    /// when it has to (its parent, or the user); the call waits for the answer.
    /// The first call to see a yes given to this session gets [`granted`] to
    /// pass on; a renewal, a grant above it and `always` get nothing.
    /// Waits at most `wait`, which the caller keeps below the time its own
    /// caller gives up: past it the call answers [`NO_ANSWER`] and the request
    /// stays up, for the agent's next call to wait on. An Allow that comes in
    /// between grants that next call; it never runs this one, which the agent
    /// has given up on.
    pub fn check(
        &self,
        store: &Store,
        workspace_id: &str,
        holder: &Holder,
        want: Want,
        wait: Duration,
    ) -> Result<Option<String>, String> {
        let Some(session) = holder.session_id.as_deref() else { return Ok(None) };
        let mode = mode(store);
        if mode == Mode::Never {
            return Err(OFF.into());
        }
        // Read before the lock: who is above the session.
        let chain = chain_of(store, session);
        let root = chain.last().cloned().unwrap_or_else(|| session.to_string());
        let timings = *lock(&self.timings);
        let wait = timings.call_wait.map_or(wait, |cap| cap.min(wait));
        let (lock_, cond) = &*self.shared;
        let mut state = lock(lock_);
        let now = now_millis();
        expire(&mut state, now);
        if want.tab.as_ref().is_some_and(|tab| state.barred.contains(&(root.clone(), tab.clone()))) {
            return Err(STOPPED.into());
        }
        if mode == Mode::Always {
            return Ok(None);
        }
        if let Some(id) = chain.iter().find(|id| state.grants.contains_key(*id)) {
            if let Some(grant) = state.grants.get_mut(id) {
                grant.until = now + timings.grant;
            }
            // A yes that came after the call that asked gave up: this one tells it.
            return Ok(tell(&mut state, id, session, timings.grant));
        }
        // A no that came after the call that asked gave up: this one hears it, and the next asks again.
        if let Some(message) = state.refused.remove(session) {
            return Err(message);
        }
        let id = match state.pending.get(session) {
            Some(pending) => pending.request.id.clone(),
            None => {
                let mut request = BrowserAccessRequest {
                    id: uuid::Uuid::new_v4().to_string(),
                    session_id: session.to_string(),
                    session_name: holder.label.clone(),
                    workspace_id: workspace_id.to_string(),
                    parent_id: None,
                    tab: want.tab.clone(),
                    title: want.title.clone(),
                    url: want.url.clone(),
                    created_at: now,
                };
                let id = request.id.clone();
                // Up on the user's screen only once it is known not to be the parent's.
                drop(state);
                let router = lock(&self.router).clone();
                request.parent_id = router.and_then(|route| route(&request));
                state = lock(lock_);
                tracing::info!(to_parent = request.parent_id.is_some(), "browser.access_asked");
                state.pending.insert(session.to_string(), Pending { request, root: root.clone() });
                let all = announce(&mut state, now_millis());
                drop(state);
                self.publish(all);
                state = lock(lock_);
                id
            }
        };
        let until = Instant::now() + wait;
        loop {
            let answered = if let Some(id) = chain.iter().find(|id| state.grants.contains_key(*id)) {
                Some(Ok(tell(&mut state, id, session, timings.grant)))
            } else {
                state.refused.remove(session).map(Err)
            };
            if let Some(result) = answered {
                // A yes above this session answers its own request too.
                if let Some(pending) = state.pending.remove(session) {
                    let all = announce(&mut state, now_millis());
                    drop(state);
                    self.publish(all);
                    self.settled(&pending.request);
                }
                return result;
            }
            // Gone without an answer: the turn that asked ended.
            let waiting = state.pending.get(session).is_some_and(|pending| pending.request.id == id);
            if !waiting {
                return Err(CANCELLED.into());
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                // The request stays up: it may still be answered, for the next call.
                return Err(NO_ANSWER.into());
            }
            state = cond.wait_timeout(state, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    /// An answer to a request: the user's, from any of its cards, or the
    /// asking session's parent's. A yes covers the asking session and those
    /// under it; the user's also lifts the tabs they stopped its tree on.
    pub fn answer(&self, request_id: &str, allow: bool, by: Answerer<'_>) -> Result<(), String> {
        let timings = *lock(&self.timings);
        let (lock_, cond) = &*self.shared;
        let mut state = lock(lock_);
        let now = now_millis();
        let session = state
            .pending
            .iter()
            .find(|(_, pending)| pending.request.id == request_id)
            .map(|(session, _)| session.clone())
            .ok_or("That request is no longer waiting.")?;
        let Some(pending) = state.pending.remove(&session) else { return Err("That request is no longer waiting.".into()) };
        if allow {
            let grant = Grant {
                name: pending.request.session_name.clone(),
                workspace_id: pending.request.workspace_id.clone(),
                root: pending.root.clone(),
                until: now + timings.grant,
                untold: true,
            };
            state.grants.insert(session.clone(), grant);
            if by == Answerer::User {
                state.barred.retain(|(root, _)| root != &pending.root);
            }
        } else {
            let message = match by {
                Answerer::User => DECLINED.to_string(),
                Answerer::Parent(name) => declined_by(name),
            };
            state.refused.insert(session, message);
        }
        tracing::info!(allow, by_parent = matches!(by, Answerer::Parent(_)), "browser.access_answered");
        let all = announce(&mut state, now);
        drop(state);
        cond.notify_all();
        self.publish(all);
        self.settled(&pending.request);
        Ok(())
    }

    /// The parent passes a request to the user: it goes up on their screen.
    pub fn escalate(&self, request_id: &str) -> Result<BrowserAccessRequest, String> {
        let (lock_, _) = &*self.shared;
        let mut state = lock(lock_);
        let pending = state
            .pending
            .values_mut()
            .find(|pending| pending.request.id == request_id)
            .ok_or("That request is no longer waiting.")?;
        pending.request.parent_id = None;
        let request = pending.request.clone();
        let all = announce(&mut state, now_millis());
        drop(state);
        self.publish(all);
        Ok(request)
    }

    /// `session_id`'s turn ended: a request it made goes, and a call still
    /// waiting on it is let go.
    pub fn cancel(&self, session_id: &str) {
        let (lock_, cond) = &*self.shared;
        let mut state = lock(lock_);
        // A no it never heard is no news to a later turn.
        state.refused.remove(session_id);
        let Some(pending) = state.pending.remove(session_id) else { return };
        tracing::info!("browser.access_withdrawn");
        let all = announce(&mut state, now_millis());
        drop(state);
        cond.notify_all();
        self.publish(all);
        self.settled(&pending.request);
    }

    /// The user withdraws a session's grant, or the one above it that it rides.
    pub fn revoke(&self, store: &Store, session_id: &str) {
        let chain = chain_of(store, session_id);
        let (lock_, _) = &*self.shared;
        let mut state = lock(lock_);
        let Some(id) = chain.iter().find(|id| state.grants.contains_key(*id)).cloned() else { return };
        state.grants.remove(&id);
        let all = announce(&mut state, now_millis());
        drop(state);
        self.publish(all);
    }

    /// The user stopped `session_id` on `tab`: every grant in its tree goes,
    /// and the tab is barred to the tree until the user next allows one of
    /// its requests.
    pub fn stop(&self, store: &Store, session_id: &str, tab: &str) {
        let root = root_of(store, session_id);
        let (lock_, _) = &*self.shared;
        let mut state = lock(lock_);
        state.grants.retain(|_, grant| grant.root != root);
        state.barred.insert((root, tab.to_string()));
        let all = announce(&mut state, now_millis());
        drop(state);
        self.publish(all);
    }

    pub fn list(&self) -> BrowserAccess {
        let (lock_, _) = &*self.shared;
        let mut state = lock(lock_);
        expire(&mut state, now_millis());
        build(&state)
    }

    fn publish(&self, all: BrowserAccess) {
        let hook = lock(&self.on_change).clone();
        if let Some(hook) = hook {
            hook(all);
        }
    }

    fn settled(&self, request: &BrowserAccessRequest) {
        let hook = lock(&self.on_settled).clone();
        if let Some(hook) = hook {
            hook(request);
        }
    }
}

/// The session, the one that started it, and so on up: whose grants it goes
/// by, nearest first.
fn chain_of(store: &Store, session_id: &str) -> Vec<String> {
    let mut chain = vec![session_id.to_string()];
    for _ in 0..8 {
        let at = chain.last().cloned().unwrap_or_default();
        match crate::session::get(store, at).ok().flatten().and_then(|row| row.parent_id) {
            Some(parent) if !chain.contains(&parent) => chain.push(parent),
            _ => break,
        }
    }
    chain
}

/// The top of a session's tree.
fn root_of(store: &Store, session_id: &str) -> String {
    chain_of(store, session_id).pop().unwrap_or_else(|| session_id.to_string())
}

/// [`granted`], the first time `session` sees the yes given to it, `id`'s.
fn tell(state: &mut State, id: &str, session: &str, grant_ms: i64) -> Option<String> {
    let grant = state.grants.get_mut(id).filter(|grant| id == session && grant.untold)?;
    grant.untold = false;
    Some(granted(grant_ms))
}

fn expire(state: &mut State, now: i64) {
    state.grants.retain(|_, grant| grant.until > now);
}

fn announce(state: &mut State, now: i64) -> BrowserAccess {
    expire(state, now);
    state.seq += 1;
    build(state)
}

fn build(state: &State) -> BrowserAccess {
    let mut requests: Vec<BrowserAccessRequest> = state.pending.values().map(|pending| pending.request.clone()).collect();
    requests.sort_by_key(|request| request.created_at);
    let mut grants: Vec<BrowserGrant> = state
        .grants
        .iter()
        .map(|(session, grant)| BrowserGrant {
            session_id: session.clone(),
            session_name: grant.name.clone(),
            workspace_id: grant.workspace_id.clone(),
            until: grant.until,
        })
        .collect();
    grants.sort_by(|a, b| a.session_id.cmp(&b.session_id));
    BrowserAccess { seq: state.seq, requests, grants }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
