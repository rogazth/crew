use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc as std_mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crew_core::agent::{AgentEvents, AgentHost};
use crew_core::bridge::{Bearer, Bridge, ToolHost};
use crew_core::browser_leases::{Holder, Leases};
use crew_core::browser_relay::BrowserRelay;
use crew_core::browser_tools::BrowserTools;
use crew_core::caller::Caller;
use crew_core::central_repos;
use crew_core::connectors::{self, flow::Connectors};
use crew_core::fault;
use crew_core::file_search;
use crew_core::files;
use crew_core::mailbox;
use crew_core::messages;
use crew_core::phone::Phone;
use crew_core::placement;
use crew_core::process::{ProcessEvents, ProcessHost, ProcessPatch, RunRequest};
use crew_core::process_tools::ProcessTools;
use crew_core::provider_session;
use crew_core::pty::{PtyEvents, PtyHost, SpawnOptions};
use crew_core::remote;
use crew_core::routine;
use crew_core::scheduler::Scheduler;
use crew_core::session;
use crew_core::session_tools::SessionTools;
use crew_core::settings;
use crew_core::store::{self as app_state, Store};
use crew_core::tailscale::Setup as Tailscale;
use crew_core::tools::{self, Toolbox};
use crew_core::transcript::TranscriptEvents;
use crew_core::turns::{TurnHost, PIN_CAP, RELEASE_AFTER};
use crew_core::workspace;
use crew_core::workspace_icon;
use crew_core::worktree;
use crew_protocol::{
    self as proto, Auth, BotRules, BotRulesSave, DaemonInfo, Id, IdName, IdStatus, Ids, Key, KeyValue, ListProjectFiles, Name,
    NamePath, Names, OptionalId, PathArg, PathBytes, PathContents, PtyAck, PtyAttach, PtyAttached, PtyKill, PtyResize, PtySpawn,
    PtyWrite, RemoteEnv, RepoSource, Request, RoutineRunNow, RoutineUpsert, SearchQuery, SessionCreate, SessionCreated,
    SessionId, SessionOptions, SessionUpdate, SessionUpdated, SessionsDeleted, SessionsRetention, TempFile, TranscriptApply,
    TranscriptTail, TurnAnswer, TurnRespond, TurnStart, TurnStarted, WorkspaceCreateNew, WorkspaceId, WorkspacePreviewAsk,
    WorkspaceProfile, WorkspaceProfileSave, WorkspaceRepoAdd, WorkspaceRepoKey, WorktreeAdd, WorktreeRemove,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::Message;
use tracing::Instrument;

mod app_watch;
mod central;
mod crossed;
mod http;
pub mod lock;
pub mod machine;
mod methods;
mod socks;
mod stall;
pub mod trace;
mod vault;
mod worktree_watch;

pub struct Config {
    pub pty: PtyHost,
    pub store: Store,
    pub agents: AgentHost,
    pub bridge: Bridge,
    /// Built on the same store and PTY host. Nothing in it starts on its own.
    pub processes: ProcessHost,
    /// Where Crew's grants are kept: the login keychain or `<data>/vault.json`.
    /// `None` keeps them in memory, for a test.
    pub vault: Option<connectors::vault::VaultAt>,
}

#[derive(Clone)]
struct Hosts {
    hub: Arc<Hub>,
    pty: PtyHost,
    processes: ProcessHost,
    store: Store,
    bridge: Bridge,
    turns: TurnHost,
    scheduler: Scheduler,
    /// Browser tabs agents drive: the leases, and the relay to Electron main.
    browser: BrowserTools,
    /// `daemon_shutdown`: the main thread stops the daemon as it would on a signal.
    exit: std_mpsc::Sender<()>,
    /// Sessions started with `start_session`: the tools, and the reaper of idle ones.
    children: Arc<SessionTools>,
    /// `crewd serve` only. Zero on the window's daemon.
    socks_port: u16,
    connectors: Arc<Connectors>,
    /// Where the grants are: here, or another machine this one leases from.
    vault: Arc<vault::VaultHost>,
    /// Installs, updates and sign-outs of this machine's agent CLIs, and the Codex device-code sign-in.
    provider_jobs: crew_core::provider_job::ProviderJobs,
    provider_logins: crew_core::provider_login::ProviderLogins,
    /// This machine's page on the person's tailnet.
    phone: Phone,
    tailscale: Tailscale,
    /// What each workspace's repo offered as its icon when last looked at.
    icons: Arc<workspace_icon::Looks>,
    /// The `turn_start`s being answered now, so a repeat of one gets the same answer.
    sends: Sends,
    /// The repos whose worktrees a window listed, watched for changes made outside it.
    worktrees: Arc<worktree_watch::WorktreeWatch>,
}

/// What a workspace may have running, or kept, outside its rows.
struct InWorkspaces {
    store: Store,
    processes: ProcessHost,
    icons: Arc<workspace_icon::Looks>,
    browser: BrowserTools,
    turns: TurnHost,
}

impl InWorkspaces {
    fn of(hosts: &Hosts) -> Self {
        InWorkspaces {
            store: hosts.store.clone(),
            processes: hosts.processes.clone(),
            icons: hosts.icons.clone(),
            browser: hosts.browser.clone(),
            turns: hosts.turns.clone(),
        }
    }

    /// Lets go of what runs in a workspace about to go: its rows would go with
    /// it, but not its processes, nor the CLIs its sessions keep between turns,
    /// nor what its repo offered, nor the identities its agents saved (cookies on disk).
    fn release(&self, id: &str) -> Result<(), String> {
        self.processes.forget_workspace(id);
        self.icons.forget(id);
        self.browser.workspace_gone(id);
        for session in session::list(&self.store, id.to_string())? {
            self.turns.release(&session.id);
        }
        Ok(())
    }

    /// Stops what runs in a workspace just taken off this machine. All of it stays as it is, to read.
    fn stop(&self, id: &str) -> Result<(), String> {
        self.processes.stop_workspace(id);
        self.browser.workspace_left(id);
        for session in session::list(&self.store, id.to_string())? {
            self.turns.stop(&session.id)?;
            self.turns.release(&session.id);
        }
        Ok(())
    }
}

impl Hosts {
    fn registry_hands(&self) -> central::registry::Hands {
        let (running, leaving) = (InWorkspaces::of(self), InWorkspaces::of(self));
        let (told, connectors) = (self.hub.clone(), self.connectors.clone());
        let (icons, browser) = (self.icons.clone(), self.browser.clone());
        central::registry::Hands {
            forget: Box::new(move |id| {
                running.release(id)?;
                workspace::forget(&running.store, id.to_string())?;
                running.store.workspace_changed(id);
                Ok(())
            }),
            stop: Box::new(move |id| leaving.stop(id)),
            tell: Box::new(move |event, payload| told.emit(event, payload)),
            connectors_changed: Box::new(move || connectors.notify()),
            joined: Box::new(move |old, new| {
                icons.forget(old);
                browser.workspace_joined(old, new);
            }),
            transcripts: self.turns.transcripts().clone(),
        }
    }
}

/// Where the daemon listens and the token a client has to bring.
pub struct Listen {
    pub addr: String,
    pub token: String,
    /// Keep trying an address that is not up yet: a tailnet IP appears some
    /// time after boot, and a service should wait for it rather than die.
    pub wait_for_addr: bool,
}

impl Listen {
    /// The window's own daemon: loopback, any port, a token for this run.
    pub fn local() -> Self {
        Self { addr: "127.0.0.1:0".into(), token: random_token(), wait_for_addr: false }
    }
}

pub struct Handle {
    pub info: DaemonInfo,
    shutdown: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    exit_requests: Mutex<Option<std_mpsc::Receiver<()>>>,
    turns: TurnHost,
    scheduler: Scheduler,
    browser: BrowserTools,
}

impl Handle {
    pub fn url(&self) -> &str {
        &self.info.url
    }

    pub fn token(&self) -> &str {
        &self.info.token
    }

    pub fn shutdown(&self) {
        self.scheduler.stop();
        self.browser.own().shutdown();
        self.turns.transcripts().flush_all();
        if let Some(tx) = self.shutdown.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(());
        }
    }

    /// Where `daemon_shutdown` lands, from the window or from the user's
    /// `crew`. It only asks: whoever runs the daemon stops it, in the same
    /// order as for a signal. Taken once.
    pub fn exit_requests(&self) -> Option<std_mpsc::Receiver<()>> {
        self.exit_requests.lock().unwrap_or_else(|e| e.into_inner()).take()
    }

    /// A session's status as a turn sets it, for a test of what a turn's end does.
    #[doc(hidden)]
    pub fn set_session_status(&self, session_id: &str, status: &str) {
        self.turns.transcripts().set_status(session_id, status, None);
    }

    /// The browser tools, for a test that sets where Chrome comes from.
    pub fn browser(&self) -> &BrowserTools {
        &self.browser
    }

    pub fn override_agent_binary(&self, name: &str, path: impl Into<String>) {
        self.turns.override_binary(name, path);
    }

    /// Reads which servers each provider CLI has on this machine, a moment
    /// from now, so the startup is not held up by five CLIs.
    pub fn read_provider_servers(&self) {
        self.turns.provider_servers().start(Duration::from_secs(5));
    }
}

/// `<data-dir>/daemon.json`: how the `crew` CLI, or anything else that did
/// not launch this daemon, finds it and speaks to it as the user.
pub fn daemon_file_path(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join("daemon.json")
}

/// Written to a temporary file created 0600 and renamed over, so a reader never
/// sees half of it and the tokens are never readable by anyone else, not even
/// for the moment between a create and a chmod.
pub fn write_daemon_file(dir: &std::path::Path, file: &proto::DaemonFile) -> Result<std::path::PathBuf, String> {
    use std::io::Write as _;
    use std::os::unix::fs::OpenOptionsExt;
    let path = daemon_file_path(dir);
    let temp = dir.join(format!("daemon.json.{}", std::process::id()));
    let body = serde_json::to_vec_pretty(file).map_err(|e| e.to_string())?;
    let written = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&temp)
        .and_then(|mut out| out.write_all(&body))
        .and_then(|_| std::fs::rename(&temp, &path));
    if let Err(error) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("{}: {error}", path.display()));
    }
    Ok(path)
}

/// Only if it is still ours: a second daemon on the same data dir may have
/// written its own since, and removing that would strand its CLI.
pub fn remove_daemon_file(dir: &std::path::Path, url: &str) {
    let path = daemon_file_path(dir);
    let ours = std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<proto::DaemonFile>(&bytes).ok())
        .is_some_and(|file| file.url == url);
    if ours {
        let _ = std::fs::remove_file(path);
    }
}

/// What a thread of its own lets pile up for a client before it waits.
const OUT_CAP: usize = 1024;
/// Room past that for code on the runtime, which never waits: the replies and
/// events a window gets while an agent keeps its queue at `OUT_CAP`.
const OUT_ROOM: usize = 16 * OUT_CAP;
const SEND_WAIT: Duration = Duration::from_secs(5);
const SEND_POLL: Duration = Duration::from_millis(5);

enum Outgoing {
    Text(String),
    Binary(Vec<u8>),
    Pong(Vec<u8>),
}

struct Hub {
    clients: Mutex<HashMap<u64, mpsc::Sender<Outgoing>>>,
    /// The streams each client attached, and so gets the frames of. Only
    /// those: a window watching one terminal has no use for another's bytes,
    /// and ones it never asked for would be painted as if they were the start
    /// of the stream it attaches next.
    pty_attached: Mutex<HashMap<u64, HashSet<u32>>>,
    /// Clients that only hear `browser-*` events: Electron main's browser
    /// host has no use for transcripts and statuses, and would pay for them.
    quiet: Mutex<HashSet<u64>>,
    next: AtomicU64,
    /// Told when the last client watching a terminal goes.
    unwatch: std::sync::OnceLock<Box<dyn Fn(u32) + Send + Sync>>,
    /// Told when a session's turn ends, to let go of the user's tabs it holds.
    turn_end: std::sync::OnceLock<BrowserTools>,
}

impl Hub {
    fn new() -> Self {
        Self {
            clients: Mutex::new(HashMap::new()),
            pty_attached: Mutex::new(HashMap::new()),
            quiet: Mutex::new(HashSet::new()),
            next: AtomicU64::new(1),
            unwatch: std::sync::OnceLock::new(),
            turn_end: std::sync::OnceLock::new(),
        }
    }

    fn subscribe(&self) -> (u64, mpsc::Receiver<Outgoing>) {
        let (tx, rx) = mpsc::channel(OUT_ROOM);
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.clients.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
        (id, rx)
    }

    fn contains(&self, id: u64) -> bool {
        self.clients.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&id)
    }

    fn watch_pty(&self, id: u64, stream_id: u32) {
        self.pty_attached.lock().unwrap_or_else(|e| e.into_inner()).entry(id).or_default().insert(stream_id);
    }

    fn unsubscribe(&self, id: u64) {
        self.clients.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        let orphaned: Vec<u32> = {
            let mut attached = self.pty_attached.lock().unwrap_or_else(|e| e.into_inner());
            let mine = attached.remove(&id).unwrap_or_default();
            mine.into_iter().filter(|stream| !attached.values().any(|streams| streams.contains(stream))).collect()
        };
        self.quiet.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        if let Some(unwatch) = self.unwatch.get() {
            for stream in orphaned {
                unwatch(stream);
            }
        }
    }

    fn hush(&self, id: u64) {
        self.quiet.lock().unwrap_or_else(|e| e.into_inner()).insert(id);
    }

    /// One event to one client. False when that client is gone.
    fn send_event(&self, id: u64, event: &str, payload: Value) -> bool {
        let connected = self.clients.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&id);
        if !connected {
            return false;
        }
        let Ok(event) = proto::event(event, payload) else {
            return false;
        };
        let Ok(text) = serde_json::to_string(&event) else {
            return false;
        };
        self.send(id, Outgoing::Text(text));
        true
    }

    fn send(&self, id: u64, msg: Outgoing) {
        let tx = self.clients.lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned();
        let Some(tx) = tx else {
            return;
        };
        if !send_wait(&tx, msg) {
            // Too far behind (or already gone): the window reconnects and replays.
            if !tx.is_closed() {
                tracing::warn!(client_id = id, queued = tx.max_capacity() - tx.capacity(), "conn.dropped");
            }
            self.unsubscribe(id);
        }
    }

    fn broadcast(&self, msg: Outgoing, to_quiet: bool) {
        let quiet = self.quiet.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ids: Vec<u64> = self
            .clients
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .keys()
            .copied()
            .filter(|id| to_quiet || !quiet.contains(id))
            .collect();
        for id in ids {
            self.send(
                id,
                match &msg {
                    Outgoing::Text(text) => Outgoing::Text(text.clone()),
                    Outgoing::Binary(bytes) => Outgoing::Binary(bytes.clone()),
                    Outgoing::Pong(payload) => Outgoing::Pong(payload.clone()),
                },
            );
        }
    }

    fn emit(&self, event: &str, payload: impl serde::Serialize) {
        let to_quiet = event.starts_with("browser-");
        let Ok(event) = proto::event(event, payload) else {
            return;
        };
        let Ok(text) = serde_json::to_string(&event) else {
            return;
        };
        self.broadcast(Outgoing::Text(text), to_quiet);
    }
}

/// Queues one message for a client; false when it is gone or too far behind.
/// A thread of its own, a terminal's reader or an agent's, waits a while once
/// `OUT_CAP` are queued, which slows what it reads to what the window can take.
/// Code on the runtime never waits: a worker parked here holds back the writer
/// that would make room and the timer that would end the wait, and once every
/// worker was parked on a window that slept the daemon froze for good. It has
/// the room past `OUT_CAP` instead, so a reply to a window a streaming agent
/// keeps busy goes through; past that room the client is dropped, and its
/// window reconnects and replays.
fn send_wait(tx: &mpsc::Sender<Outgoing>, msg: Outgoing) -> bool {
    if tokio::runtime::Handle::try_current().is_err() {
        let deadline = Instant::now() + SEND_WAIT;
        while tx.max_capacity() - tx.capacity() >= OUT_CAP {
            if tx.is_closed() || Instant::now() >= deadline {
                return false;
            }
            thread::sleep(SEND_POLL);
        }
    }
    tx.try_send(msg).is_ok()
}

impl PtyEvents for Hub {
    fn data(&self, stream_id: u32, bytes: &[u8]) {
        let mut frame = Vec::with_capacity(4 + bytes.len());
        frame.extend_from_slice(&stream_id.to_le_bytes());
        frame.extend_from_slice(bytes);
        let ids: Vec<u64> = self
            .pty_attached
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|(_, streams)| streams.contains(&stream_id))
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.send(id, Outgoing::Binary(frame.clone()));
        }
    }

    fn exit(&self, id: &str, code: Option<i32>) {
        self.emit("pty-exit", proto::PtyExit { id: id.to_string(), code });
    }

    fn resync(&self, id: &str) {
        self.emit("pty-resync", proto::PtyResync { id: id.to_string() });
    }
}

impl ProcessEvents for Hub {
    fn changed(&self, process: &proto::Process) {
        self.emit("process-changed", process);
    }

    fn removed(&self, workspace_id: &str, id: &str) {
        self.emit("process-removed", proto::ProcessRemoved { workspace_id: workspace_id.to_string(), id: id.to_string() });
    }
}

impl TranscriptEvents for Hub {
    fn apply(&self, session_id: &str, seq: u64, event: &crew_protocol::HarnessEvent) {
        // A routine's run is nobody's tab: no window has its conversation open.
        if crew_core::session::is_run_id(session_id) {
            return;
        }
        self.emit("transcript-apply", TranscriptApply { session_id: session_id.to_string(), seq, event: event.clone() });
    }

    fn status(&self, session_id: &str, status: &str, provider_session_id: Option<&str>, updated_at: i64) {
        if crew_core::session::is_run_id(session_id) {
            return;
        }
        // A turn ended (done, stopped or failed): the user's tabs go back to them.
        // Only sessions whose turns Crew runs get here; one whose CLI runs on its
        // own (a terminal the user drives) has no turns, and its lease running
        // out (`browser_leases::TTL_MS`, two minutes) is the only release.
        if !matches!(status, "starting" | "working" | "needs-input") {
            if let Some(browser) = self.turn_end.get() {
                browser.turn_ended(session_id);
            }
        }
        self.emit(
            "session-status",
            proto::SessionStatusEvent {
                session_id: session_id.to_string(),
                status: status.to_string(),
                provider_session_id: provider_session_id.map(str::to_string),
                updated_at,
            },
        );
    }

    fn turn(&self, session_id: &str, turn: Option<&proto::SessionTurn>) {
        self.emit("session-turn", proto::SessionTurnEvent { session_id: session_id.to_string(), turn: turn.cloned() });
    }
}

impl crew_core::scheduler::RoutineEvents for Hub {
    /// A run started, skipped or ended. The screen re-reads; the payload would
    /// only be a row it is about to ask for anyway.
    fn routines_changed(&self) {
        self.emit("routines-changed", serde_json::json!({}));
    }
}

struct AgentFanout {
    turns: TurnHost,
}

/// The daemon side of the tool bridge. Host handles live here: a family of
/// tools that needs one (the process host, the browser channel) gets a clone
/// when it is built in `serve` and registered on `toolbox`.
struct ToolDispatch {
    store: crew_core::store::Store,
    transcripts: crew_core::transcript::TranscriptHub,
    scheduler: Scheduler,
    hub: Arc<Hub>,
    /// Shared with `turns`, so what is registered here is also named on the
    /// tool sheet in a bot's prompt.
    toolbox: Toolbox,
    exit: std_mpsc::Sender<()>,
    connectors: Arc<Connectors>,
    /// Asked whether the user wrote in a session's running turn.
    turns: TurnHost,
    /// The packaged app, opened again if it goes without quitting.
    app: app_watch::AppWatch,
}

impl ToolHost for ToolDispatch {
    fn resolve(&self, bearer: &Bearer, workspace: Option<&str>) -> Result<Caller, String> {
        Caller::resolve(&self.store, bearer, workspace)
    }

    fn handle(&self, caller: &Caller, method: &str, params: Value) -> Result<Value, String> {
        // `crew daemon stop`. Only the user's token: a session that could stop
        // the daemon could stop every other session with it.
        if method == "daemon/shutdown" {
            if caller.kind() != crew_core::caller::CallerKind::User {
                tracing::warn!(target: "daemon", caller = ?caller.kind(), "daemon.shutdown_refused");
                return Err("Only the user can stop Crew's daemon.".into());
            }
            tracing::info!(target: "daemon", via = "cli", "daemon.shutdown_requested");
            let _ = self.exit.send(());
            return Ok(Value::Null);
        }
        // The app's main process, which asks to be opened again if it is
        // killed. The user's token only, as above: what it runs is the
        // command it is handed.
        if method == "app/watch" || method == "app/unwatch" {
            if caller.kind() != crew_core::caller::CallerKind::User {
                return Err("Only the Crew app can ask for that.".into());
            }
            return if method == "app/watch" { self.app.watch(&params) } else { self.app.unwatch(&params) };
        }
        // The hook of a conversation Claude compacted asks for the notes it took.
        if let Some(answer) = self.turns.compact_hook(caller, method, &params) {
            return answer;
        }
        if let Some(name) = params.get(crew_core::mcp::CONNECTOR_PARAM).and_then(Value::as_str).map(str::to_string) {
            return self.connector(Some(caller), &name, method, params);
        }
        self.with_host(|host| tools::handle(host, caller, method, params))
    }

    /// A call through opencode's shared server: the bridge has already said
    /// which session it is, or that it is the host token alone.
    fn handle_opencode(&self, caller: Option<&Caller>, method: &str, params: Value) -> Result<Value, String> {
        if let Some(name) = params.get(crew_core::mcp::CONNECTOR_PARAM).and_then(Value::as_str).map(str::to_string) {
            return self.connector(caller, &name, method, params);
        }
        self.with_host(|host| tools::handle_opencode(host, caller, method, params))
    }
}

impl ToolDispatch {
    /// A call from a connector's shim. Which account `name` means is worked
    /// out from the session the token is, never from the name alone (rule
    /// 5): a name the session does not have on lists nothing and calls
    /// nothing. Without a session (opencode's shared server listing) it is
    /// the workspace's, and each call is still checked against its session.
    fn connector(&self, caller: Option<&Caller>, name: &str, method: &str, mut params: Value) -> Result<Value, String> {
        let workspace = params.get(crew_core::mcp::CONNECTOR_WORKSPACE_PARAM).and_then(Value::as_str).map(str::to_string);
        if let Some(map) = params.as_object_mut() {
            map.remove(crew_core::mcp::CONNECTOR_PARAM);
            map.remove(crew_core::mcp::CONNECTOR_WORKSPACE_PARAM);
        }
        let session = match caller {
            Some(
                Caller::Bot(session) | Caller::Terminal(session) | Caller::Child(session) | Caller::Routine { bot: session, .. },
            ) => Some(session),
            _ => None,
        };
        let server = match caller {
            Some(
                Caller::Bot(session) | Caller::Terminal(session) | Caller::Child(session) | Caller::Routine { bot: session, .. },
            ) => connectors::resolve(&self.store, session, name)?,
            Some(Caller::User { .. }) => return Err("Connectors answer sessions, not the user's own calls.".into()),
            None if method == "tools/list" => match workspace {
                Some(workspace) => {
                    connectors::bound_servers_for_workspace(&self.store, &workspace)?.into_iter().find(|s| s.name == name)
                }
                None => None,
            },
            None => return Err("A connector call has to come from a session.".into()),
        };
        match method {
            "tools/list" => {
                let tools = match &server {
                    Some(server) => self.connectors.block_on(self.connectors.tools_for_shim(&server.account_id))?,
                    None => Vec::new(),
                };
                Ok(serde_json::json!({ "tools": tools }))
            }
            "tools/call" => {
                let Some(server) = server else {
                    return Ok(serde_json::json!({
                        "content": [{ "type": "text", "text": format!("{name} is not on for this session in Crew.") }],
                        "isError": true,
                    }));
                };
                let tool = params.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                let mut arguments = params.get("arguments").cloned().unwrap_or_else(|| serde_json::json!({}));
                // A built-in's files come from and go to the session's folder.
                let folder = match session {
                    Some(session) if server.connector_id.starts_with("builtin:") => {
                        Some(connectors::local_files::session_folder(&self.store, session)?)
                    }
                    _ => None,
                };
                if let Some(folder) = &folder {
                    if let Err(line) = connectors::local_files::read_paths(&mut arguments, folder) {
                        return Ok(serde_json::json!({ "content": [{ "type": "text", "text": line }], "isError": true }));
                    }
                }
                let mut answer = self.connectors.block_on(self.connectors.call(&server.account_id, &tool, arguments));
                if let Some(folder) = &folder {
                    connectors::local_files::write_saved(&mut answer, folder);
                }
                Ok(answer)
            }
            other => Err(format!("A connector's server has no {other}")),
        }
    }

    fn with_host<R>(&self, run: impl FnOnce(&tools::Host<'_>) -> R) -> R {
        let on_created = |created: &crew_core::session::Session| {
            self.hub.emit(
                "session-created",
                SessionCreated {
                    session: proto_session(created),
                    // A terminal a tool makes is a handoff: the window opens
                    // its tab and starts its CLI.
                    open: created.kind == "terminal",
                },
            );
        };
        let host = tools::Host {
            store: &self.store,
            transcripts: &self.transcripts,
            on_created: &on_created,
            greet: &|created, by| {
                if !greetings_on() {
                    return false;
                }
                // A greeting that cannot start does not undo the bot.
                self.turns.greet(created, Some(by), None).unwrap_or_else(|error| {
                    tracing::warn!(session_id = %created.id, %error, "bot.greeting_not_started");
                    false
                })
            },
            on_routines: &|| self.scheduler.arm(),
            toolbox: &self.toolbox,
            user_turn: &|id| self.turns.user_wrote_this_turn(id),
        };
        run(&host)
    }
}

/// Whether a new bot says hello first: `CREW_NO_GREETING=1` keeps every one quiet (tests that count turns).
fn greetings_on() -> bool {
    std::env::var_os("CREW_NO_GREETING").is_none_or(|value| value != "1")
}

/// A bot's memory, after writing the user's edit when given. Only a bot has
/// one. What the user adds here is theirs; `own` makes learned entries theirs.
fn bot_rules(store: &Store, id: &str, save: Option<BotRulesSave>) -> Result<BotRules, String> {
    use crew_core::rules::Owner;
    let row = session::get(store, id.to_string())?.filter(|row| row.kind == "bot").ok_or_else(|| format!("No bot {id}"))?;
    let owner = Owner::Bot(&row.id);
    if let Some(BotRulesSave { add, edit, remove, own, .. }) = save {
        save_rules(store, owner, add, edit, remove, own.unwrap_or_default())?;
        // A dialog open on this bot, here or in another window, reads the list again.
        store.session_changed(&row.id);
    }
    Ok(BotRules { rules: listed_rules(store, owner)? })
}

/// A workspace's description and rules, after writing the user's edit when
/// given.
fn workspace_profile(store: &Store, id: &str, save: Option<WorkspaceProfileSave>) -> Result<WorkspaceProfile, String> {
    use crew_core::rules::Owner;
    let row = workspace::get(store, id.to_string())?.ok_or_else(|| format!("No workspace {id}"))?;
    let owner = Owner::Workspace(&row.id);
    if let Some(WorkspaceProfileSave { description, add, edit, remove, .. }) = save {
        save_rules(store, owner, add, edit, remove, Vec::new())?;
        if let Some(description) = description {
            workspace::set_description(store, &row.id, &description)?;
        }
    }
    Ok(WorkspaceProfile { description: workspace::description(store, &row.id)?, rules: listed_rules(store, owner)? })
}

/// A workspace's icon as the window draws it. Its repo is looked at only when
/// what it shows or what it offers needs it, and again only once what it
/// found is old, unless `look`. The image the window says it has (`have`)
/// is not sent again.
fn workspace_icon_of(
    store: &Store,
    looks: &workspace_icon::Looks,
    id: &str,
    look: bool,
    choices: bool,
    have: Option<&str>,
) -> Result<proto::WorkspaceIcon, String> {
    use workspace_icon::Choice;
    let row = workspace::get(store, id.to_string())?.ok_or_else(|| format!("No workspace {id}"))?;
    let kept = workspace_icon::kept(store, &row.id)?;
    let root = std::path::Path::new(&row.path);
    let upload = workspace_icon::upload_file(store, &row.id);
    let needs_repo = choices || look || workspace_icon::wants_repo(&kept) || (kept.choice == Choice::Upload && upload.is_none());
    let found = if needs_repo { looks.found(&row.id, root, look) } else { Vec::new() };
    let shown = workspace_icon::image(store, &row.id, root, &found)?;
    let stamp = shown.as_ref().map(workspace_icon::Image::stamp);
    let image = shown.filter(|_| have.is_none() || have != stamp.as_deref()).map(|image| image.data_url());
    let (found, uploaded) = if choices {
        let found = found
            .iter()
            .filter_map(|found| {
                let image = workspace_icon::repo_image(root, &found.path)?;
                Some(proto::IconFile { path: found.path.clone(), image: image.data_url() })
            })
            .collect();
        (found, upload.and_then(|path| workspace_icon::read_image(&path)).map(|image| image.data_url()))
    } else {
        (Vec::new(), None)
    };
    let choice = match kept.choice {
        Choice::Auto => proto::IconChoice::Auto,
        Choice::Repo => proto::IconChoice::Repo,
        Choice::Upload => proto::IconChoice::Upload,
        Choice::Initials => proto::IconChoice::Initials,
    };
    Ok(proto::WorkspaceIcon { choice, path: (kept.choice == Choice::Repo).then_some(kept.path), image, stamp, found, uploaded })
}

/// `window_snapshot`: each part is read as the call that reads it alone does.
/// What changes while it is read is told by an event that reaches the window
/// before the answer, which then asks for that part again.
fn window_snapshot(store: &Store, processes: &ProcessHost) -> Result<Value, String> {
    let workspaces = workspace::list(store)?;
    let (mut sessions, mut services) = (BTreeMap::new(), BTreeMap::new());
    for row in &workspaces {
        sessions.insert(row.id.clone(), session::list(store, row.id.clone())?);
        services.insert(row.id.clone(), processes.list(&row.id)?);
    }
    Ok(serde_json::json!({
        "workspaces": workspaces,
        "sessions": sessions,
        "processes": services,
        "settings": settings::list(store)?,
    }))
}

/// Side by side: one whose repo has to be looked at does not hold the others up.
async fn workspace_icons(hosts: &Hosts, asked: Vec<proto::WorkspaceIconGet>) -> proto::WorkspaceIcons {
    let mut reads = tokio::task::JoinSet::new();
    for get in asked {
        let (store, looks) = (hosts.store.clone(), hosts.icons.clone());
        let read = move || {
            let icon = workspace_icon_of(
                &store,
                &looks,
                &get.id,
                get.look.unwrap_or(false),
                get.choices.unwrap_or(false),
                get.have.as_deref(),
            )?;
            Ok((get.id, icon))
        };
        reads.spawn(block(read).in_current_span());
    }
    let mut icons = BTreeMap::new();
    while let Some(read) = reads.join_next().await {
        if let Ok(Ok((id, icon))) = read {
            icons.insert(id, icon);
        }
    }
    proto::WorkspaceIcons { icons }
}

/// The user's choice of icon: a new upload is kept and chosen; any other choice is kept as it is.
fn workspace_icon_set(
    store: &Store,
    looks: &workspace_icon::Looks,
    set: proto::WorkspaceIconSet,
) -> Result<proto::WorkspaceIcon, String> {
    use workspace_icon::Choice;
    let choice = match set.choice {
        proto::IconChoice::Auto => Choice::Auto,
        proto::IconChoice::Repo => Choice::Repo,
        proto::IconChoice::Upload => Choice::Upload,
        proto::IconChoice::Initials => Choice::Initials,
    };
    match set.upload {
        Some(upload) if choice == Choice::Upload => {
            // Refused before it is decoded: base64 is four characters for three bytes.
            if upload.data.len() > workspace_icon::MAX_UPLOAD / 3 * 4 + 8 {
                return Err("The image is over 2 MB".into());
            }
            workspace_icon::upload(store, &set.id, &upload.mime, &workspace_icon::decode(&upload.data)?)?
        }
        _ => workspace_icon::choose(store, &set.id, choice, set.path.as_deref())?,
    }
    workspace_icon_of(store, looks, &set.id, false, true, None)
}

/// The user's edit of the rules, by id, whole or not at all. A rule removed
/// meanwhile (by the bot, or in another window) is not the user's to edit or
/// remove any more; nor is an id that names no rule.
fn save_rules(
    store: &Store,
    owner: crew_core::rules::Owner,
    add: Vec<String>,
    edit: Vec<proto::RuleEdit>,
    remove: Vec<String>,
    own: Vec<String>,
) -> Result<(), String> {
    use crew_core::rules::{self, Change};
    let there: Vec<i64> = rules::list(store, owner)?.into_iter().map(|rule| rule.id).collect();
    let known = |label: &str| owner.parse(label).filter(|id| there.contains(id));
    let changes: Vec<Change> = remove
        .iter()
        .filter_map(|label| known(label))
        .map(Change::Remove)
        .chain(edit.into_iter().filter_map(|edit| Some(Change::Edit { id: known(&edit.id)?, body: edit.body })))
        .chain(own.iter().filter_map(|label| known(label)).map(Change::Own))
        .chain(
            add.into_iter().filter(|body| !body.trim().is_empty()).map(|body| Change::Add { body, origin: rules::Origin::User }),
        )
        .collect();
    rules::apply(store, owner, changes)?.map_err(|refused| refused.say())?;
    Ok(())
}

fn listed_rules(store: &Store, owner: crew_core::rules::Owner) -> Result<Vec<proto::Rule>, String> {
    Ok(crew_core::rules::list(store, owner)?
        .into_iter()
        .map(|rule| match owner {
            // A workspace's rules are the user's and carry no origin or date.
            crew_core::rules::Owner::Workspace(_) => {
                proto::Rule { id: owner.label(rule.id), body: rule.body, origin: None, created_at: None }
            }
            crew_core::rules::Owner::Bot(_) => proto::Rule {
                id: owner.label(rule.id),
                body: rule.body,
                origin: Some(match rule.origin {
                    crew_core::rules::Origin::User => proto::RuleOrigin::User,
                    crew_core::rules::Origin::Learned => proto::RuleOrigin::Learned,
                    crew_core::rules::Origin::Dreaming => proto::RuleOrigin::Dreaming,
                }),
                created_at: Some(rule.created_at),
            },
        })
        .collect())
}

fn proto_session(row: &crew_core::session::Session) -> proto::Session {
    proto::Session {
        id: row.id.clone(),
        workspace_id: row.workspace_id.clone(),
        kind: row.kind.clone(),
        name: row.name.clone(),
        provider: row.provider.clone(),
        model: row.model.clone(),
        effort: row.effort.clone(),
        service_tier: row.service_tier.clone(),
        provider_session_id: row.provider_session_id.clone(),
        description: row.description.clone(),
        notifications: row.notifications,
        autonomy: row.autonomy.clone(),
        status: row.status.clone(),
        worktree: row.worktree.clone(),
        created_at: row.created_at,
        updated_at: row.updated_at,
        bot_id: row.bot_id.clone(),
        parent_id: row.parent_id.clone(),
        cursor: row.cursor,
        launched_by: row.launched_by.clone(),
        launched_by_name: row.launched_by_name.clone(),
        parent_name: row.parent_name.clone(),
        user_seen: row.user_seen,
        last_event: row.last_event.as_ref().map(|event| proto::SessionLastEvent {
            kind: event.kind.clone(),
            at: event.at,
            cursor: event.cursor,
            asks_of: event.asks_of.clone(),
            request_id: event.request_id,
            title: event.title.clone(),
        }),
        paused: row.paused,
        pending_confirms: row.pending_confirms,
        limit_until: row.limit_until,
        wakes_at: row.wakes_at,
        folder: row.folder.clone(),
        last_message: row.last_message.clone(),
        turn: row.turn.clone(),
        tokens: row.tokens,
    }
}

impl AgentEvents for AgentFanout {
    fn lines(&self, event: &str, session_id: &str, lines: Vec<String>) {
        self.turns.on_agent_lines(event, session_id, lines);
    }

    fn exit(&self, session_id: &str, code: Option<i32>, _pid: u32) {
        self.turns.on_agent_exit(session_id, code);
    }
}

/// A key that holds a tab strip, whose browser tabs main reports to the machines.
fn is_strip(key: &str) -> bool {
    key.starts_with("tabs:") && key != "tabs:scope"
}

pub fn serve(config: Config) -> Result<Handle, String> {
    serve_on(config, Listen::local())
}

pub fn serve_on(mut config: Config, listen: Listen) -> Result<Handle, String> {
    let token = listen.token.clone();
    let hub = Arc::new(Hub::new());
    // A box that changed, and a row whose derived fields did (a child's last
    // event, how far the user read it), reach every window.
    let heard = hub.clone();
    let rows = config.store.clone();
    let shared: Arc<std::sync::OnceLock<Arc<central::registry::Registry>>> = Arc::default();
    let registry = shared.clone();
    config.store.set_listener(Arc::new(move |what| match what {
        crew_core::store::Changed::Mailbox(id) => {
            heard.emit("mailbox-changed", proto::MailboxChanged { session_id: id.to_string() })
        }
        crew_core::store::Changed::Workspace(id) => {
            heard.emit("workspace-changed", proto::WorkspaceChanged { workspace_id: id.to_string() });
            // The other machines hear of it too.
            if let Some(registry) = registry.get() {
                registry.touched();
            }
        }
        crew_core::store::Changed::Session(id) => {
            if let Ok(Some(row)) = session::get_listed(&rows, id.to_string()) {
                heard.emit("session-updated", SessionUpdated { session: proto_session(&row) });
            }
        }
        crew_core::store::Changed::UserAsked { session, subagent, kind, text } => heard.emit(
            "user-asked",
            proto::UserAsked {
                session_id: session.to_string(),
                subagent_id: subagent.to_string(),
                kind: kind.to_string(),
                text: text.to_string(),
            },
        ),
        crew_core::store::Changed::UserWrote { session, nonce } => {
            heard.emit("user-wrote", proto::UserWrote { session_id: session.to_string(), nonce: nonce.map(Into::into) })
        }
    }));
    let transcripts = crew_core::transcript::TranscriptHub::new(config.store.clone());
    transcripts.set_events(hub.clone());
    // Cards an earlier build left for an agent's own memory or description are made now.
    crew_core::confirmations::settle_own(&config.store, &transcripts);
    let turns = TurnHost::new(config.agents.clone(), config.store.clone(), transcripts.clone(), config.bridge.clone());
    // What a turn left running in the background reaches every window.
    let tray = hub.clone();
    turns.background().set_listener(Arc::new(move |list| tray.emit("background-changed", list)));
    // So does a change in what a plan has spent.
    let plans = hub.clone();
    turns.usage().set_listener(Arc::new(move |snapshot| plans.emit("usage-changed", snapshot)));
    // A session's `/` menu changing reaches every window.
    let menu = hub.clone();
    turns.commands().set_listener(Arc::new(move |change| menu.emit("commands-changed", change)));
    // So does a change in which of its MCP servers work.
    let servers = hub.clone();
    turns.mcp_status().set_listener(Arc::new(move |change| servers.emit("mcp-changed", change)));
    // And every provider's servers on this machine, the whole list after any
    // change: it is short.
    let inventory = hub.clone();
    turns.provider_servers().set_listener(Arc::new(move |lists| inventory.emit("provider-servers", lists)));
    // Claude's fast mode is the account's, so every window hears a change. One
    // from before accounts had their own takes any for the machine's: it hears
    // the default's alone.
    let (fast_mode, accounts) = (hub.clone(), config.store.clone());
    provider_session::set_claude_fast_mode_listener(move |dir, mode| {
        if crew_core::agent_accounts::workspace_claude(&accounts, "").is_ok_and(|default| default.as_deref() == dir) {
            fast_mode.emit("fast-mode-changed", mode);
        }
        if let Ok(account_id) = crew_core::agent_accounts::account_of(&accounts, "claude", dir) {
            fast_mode.emit("account-fast-mode-changed", proto::AccountFastMode { account_id, mode: mode.clone() });
        }
    });
    let leases = Leases::new();
    let browser = BrowserTools::new(config.store.clone(), BrowserRelay::new(), leases.clone());
    // Chrome's group goes on the list a sweep reads after a crash.
    browser.own().set_registry(config.agents.registry());
    // `crewd serve`: the browser is on whichever Macs connect, and says so when none is.
    browser.relay().set_remote(listen.wait_for_addr);
    let to_client = hub.clone();
    browser.relay().set_sender(Arc::new(move |client, event, payload| to_client.send_event(client, event, payload)));
    let to_all = hub.clone();
    leases.set_on_change(move |all| to_all.emit("browser-leases", all));
    let to_all = hub.clone();
    browser.access().set_on_change(move |all| to_all.emit("browser-access", all));
    let to_all = hub.clone();
    browser.own().set_on_change(Arc::new(move |all| to_all.emit("agent-browser-tabs", all)));
    let _ = hub.turn_end.set(browser.clone());
    turns.attach_browser_access(browser.access());
    config.pty.set_events(hub.clone());
    let _ = hub.unwatch.set(Box::new(config.pty.unwatcher()));
    config.agents.set_events(Arc::new(AgentFanout { turns: turns.clone() }));
    let scheduler = Scheduler::new(config.store.clone(), turns.clone());
    scheduler.set_events(hub.clone());
    // Tool families register here, with the host handles they need.
    let toolbox = turns.toolbox();
    let (exit_tx, exit_rx) = std_mpsc::channel();
    let made = hub.clone();
    let children = Arc::new(SessionTools::new(
        turns.clone(),
        Arc::new(move |created: &crew_core::session::Session| {
            // A terminal it makes is a handoff (`start_session` with owner
            // user): the window opens its tab and starts its CLI on the prompt.
            made.emit("session-created", SessionCreated { session: proto_session(created), open: created.kind == "terminal" });
        }),
    ));
    toolbox.register(children.clone());
    toolbox.register(Arc::new(ProcessTools::new(config.processes.clone(), config.store.clone())));
    toolbox.register(Arc::new(browser.clone()));
    // `gws`, for Google's apps, and the link to a vault elsewhere are kept in the data dir.
    let data_dir = config.vault.as_ref().and_then(|at| at.file.parent()).map(|dir| dir.to_path_buf());
    let tools_dir = data_dir.as_ref().map(|dir| dir.join("bin"));
    let tailscale_dir = match &data_dir {
        Some(dir) => dir.join("tailscale-download"),
        None => crew_core::paths::tmp("tailscale-download"),
    };
    let app = app_watch::AppWatch::new(data_dir.as_deref());
    let vault: Arc<dyn connectors::vault::VaultStore> = match config.vault.take() {
        Some(at) => connectors::vault::open(at),
        None => Arc::new(connectors::vault::MemoryVault::default()),
    };
    // Every window hears the whole list again after any change: it is short.
    // The machines leasing from this one hear that it changed.
    let (told, listed) = (hub.clone(), config.store.clone());
    let (bump, changes) = tokio::sync::watch::channel(0u64);
    let connectors = Connectors::new(
        config.store.clone(),
        vault,
        Arc::new(move || {
            if let Ok(list) = connectors::list(&listed) {
                told.emit("connectors", list);
            }
            bump.send_modify(|n| *n += 1);
        }),
    )?;
    let vault_host = vault::VaultHost::new(config.store.clone(), connectors.clone(), data_dir, changes);
    let _ = shared.set(vault_host.central().registry.clone());
    let nodes = hub.clone();
    vault_host.central().set_listener(move |status| nodes.emit("node-status", status));
    if let Some(dir) = tools_dir {
        connectors.set_gws(connectors::gws::Gws::kept_in(dir));
    }
    // A release may ask an app for more than its grant holds.
    connectors.check_google_scopes();
    // What the crewd before this one watched: an app killed with it opens again.
    app.resume();
    config.bridge.set_handler(Arc::new(ToolDispatch {
        store: config.store.clone(),
        transcripts,
        scheduler: scheduler.clone(),
        hub: hub.clone(),
        toolbox,
        exit: exit_tx.clone(),
        connectors: connectors.clone(),
        turns: turns.clone(),
        app,
    }));

    // What a subagent asked before the restart it asks again as it carries on:
    // the old letter would wake its parent for nothing.
    if let Err(error) = crew_core::mailbox::dispose_asks(&config.store) {
        tracing::warn!(error = %crew_core::trace::error_text(&error), "mailbox.asks_dispose_failed");
    }
    turns.sweep_cards();
    // Before any turn starts, so none starts on an autonomy Crew no longer has.
    if let Err(error) = session::retire_ask_and_edits(&config.store) {
        tracing::warn!(error = %crew_core::trace::error_text(&error), "settings.autonomy_migration_failed");
    }
    // A letter left waiting for an idle bot is invisible until someone
    // messages it: only the end of a turn looks in a box.
    turns.deliver_waiting();
    // A session somebody started, caught mid-turn by the restart, carries on:
    // its parent is still waiting for its report.
    turns.resume_interrupted();

    // Before the window can list them, or it would show rows already gone.
    let _ = session::sweep_disposable(&config.store);
    // What a provider named while the daemon was down; after that, names come with turns.
    turns.adopt_titles();
    if let Err(error) = session::bypass_to_access(&config.store) {
        tracing::warn!(error = %crew_core::trace::error_text(&error), "settings.bypass_migration_failed");
    }

    let (ready_tx, ready_rx) = std_mpsc::channel();
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel();
    config.processes.set_events(hub.clone());
    let provider_jobs = crew_core::provider_job::ProviderJobs::new();
    let job_events = hub.clone();
    provider_jobs.set_listener(Arc::new(move |job| job_events.emit("provider-job", job)));
    let phone = Phone::new();
    let phone_events = hub.clone();
    phone.set_listener(move |status| phone_events.emit("phone", status));
    let tailscale = Tailscale::new(tailscale_dir);
    let tailscale_events = hub.clone();
    tailscale.set_listener(move |status| tailscale_events.emit("tailscale", status));
    let provider_logins = crew_core::provider_login::ProviderLogins::new();
    let login_events = hub.clone();
    let login_store = config.store.clone();
    let login_turns = turns.clone();
    provider_logins.set_listener(Arc::new(move |event| {
        // An account being added is one only once its sign-in succeeds.
        let mut event = event.clone();
        let ended = event.phase != proto::ProviderLoginPhase::Pending;
        if let Some(id) = event.account.clone().filter(|_| ended) {
            let signed_in = event.phase == proto::ProviderLoginPhase::Done;
            if let Some(Err(error)) = crew_core::agent_accounts::settle(&login_store, &id, signed_in) {
                if signed_in {
                    event.phase = proto::ProviderLoginPhase::Failed;
                    event.error = Some(error);
                }
            }
        }
        login_events.emit("provider-login", &event);
        // The chat it was started from goes on, and every other one the login
        // stopped, as a terminal's login does once it exits clean.
        if let Some(session_id) = event.session_id.as_deref().filter(|_| event.phase == proto::ProviderLoginPhase::Done) {
            if let Err(error) = login_turns.session_signed_in(session_id) {
                tracing::warn!(%error, %session_id, "provider_login.resume");
            }
        }
    }));
    let hosts = Hosts {
        hub: hub.clone(),
        pty: config.pty,
        processes: config.processes,
        store: config.store,
        bridge: config.bridge,
        turns: turns.clone(),
        scheduler: scheduler.clone(),
        browser,
        exit: exit_tx,
        children,
        socks_port: 0,
        connectors,
        vault: vault_host,
        provider_jobs,
        provider_logins,
        phone,
        tailscale,
        icons: Arc::new(workspace_icon::Looks::default()),
        sends: Sends::default(),
        worktrees: {
            let changed = hub.clone();
            Arc::new(worktree_watch::WorktreeWatch::new(move |path| {
                changed.emit("worktrees-changed", proto::WorktreesChanged { path: path.to_string() })
            }))
        },
    };
    hosts.vault.central().registry.set_hands(hosts.registry_hands());
    // `update_session` deletes: what only the daemon holds is
    // let go as `delete_session` does, and every window forgets the rows.
    let handle_browser = hosts.browser.clone();
    let (bridge, tabs, gone) = (hosts.bridge.clone(), hosts.browser.clone(), hosts.hub.clone());
    hosts.children.set_retirement(crew_core::session_tools::Retirement {
        release: Arc::new(move |id| {
            bridge.revoke(id);
            tabs.leases().release_all(id, app_state::now_millis());
            tabs.session_gone(id);
        }),
        gone: Arc::new(move |ids| gone.emit("sessions-deleted", SessionsDeleted { ids: ids.to_vec() })),
    });
    hosts.vault.central().letters.set_tools(hosts.children.clone());

    thread::Builder::new()
        .name("crewd".into())
        .spawn(move || {
            let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
                Ok(runtime) => runtime,
                Err(error) => {
                    let _ = ready_tx.send(Err(error.to_string()));
                    return;
                }
            };
            runtime.block_on(run(hosts, hub, listen, ready_tx, stop_rx));
        })
        .map_err(|e| e.to_string())?;

    let url = ready_rx.recv().map_err(|e| e.to_string())??;
    Ok(Handle {
        info: DaemonInfo { url, token },
        shutdown: Mutex::new(Some(stop_tx)),
        exit_requests: Mutex::new(Some(exit_rx)),
        turns,
        scheduler,
        browser: handle_browser,
    })
}

async fn bind(listen: &Listen) -> std::io::Result<TcpListener> {
    let mut wait = Duration::from_millis(500);
    loop {
        match TcpListener::bind(&listen.addr).await {
            Err(error)
                if listen.wait_for_addr
                    && matches!(error.kind(), std::io::ErrorKind::AddrNotAvailable | std::io::ErrorKind::AddrInUse) =>
            {
                tracing::warn!(addr = %listen.addr, error = %crew_core::trace::error_text(&error.to_string()), retry_in_ms = wait.as_millis() as u64, "daemon.bind_retry");
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(Duration::from_secs(10));
            }
            bound => return bound,
        }
    }
}

fn socks_addr(ws: std::net::SocketAddr) -> Option<std::net::SocketAddr> {
    let port = ws.port().checked_add(1)?;
    Some(std::net::SocketAddr::new(ws.ip(), port))
}

async fn run(
    mut hosts: Hosts,
    hub: Arc<Hub>,
    listen: Listen,
    ready_tx: std_mpsc::Sender<Result<String, String>>,
    mut stop_rx: tokio::sync::oneshot::Receiver<()>,
) {
    let token = listen.token.clone();
    hosts.vault.resume();
    let listener = match bind(&listen).await {
        Ok(listener) => listener,
        Err(error) => {
            let _ = ready_tx.send(Err(error.to_string()));
            return;
        }
    };
    let addr = match listener.local_addr() {
        Ok(addr) => addr,
        Err(error) => {
            let _ = ready_tx.send(Err(error.to_string()));
            return;
        }
    };
    let _ = ready_tx.send(Ok(format!("ws://{addr}")));
    if listen.wait_for_addr {
        if let Some(socks_at) = socks_addr(addr) {
            match TcpListener::bind(socks_at).await {
                Ok(listener) => {
                    hosts.socks_port = socks_at.port();
                    let token = token.clone();
                    tokio::spawn(socks::run(listener, token));
                }
                Err(error) => {
                    tracing::warn!(addr = %socks_at, error = %crew_core::trace::error_text(&error.to_string()), "socks.bind_failed")
                }
            }
        }
    }
    machine::start_sampler();
    tokio::spawn(stall::watch("daemon", stall::TICK, stall::STALL_AT));
    hosts.turns.set_runtime(tokio::runtime::Handle::current());
    hosts.turns.transcripts().set_runtime(tokio::runtime::Handle::current());
    // Routines are the daemon's to fire: a standing order outlives the window.
    hosts.scheduler.set_runtime(tokio::runtime::Handle::current());
    let scheduler = hosts.scheduler.clone();
    tokio::task::spawn_blocking(move || scheduler.arm());
    // A copy cut short when crewd stopped, marked failed before any request is
    // taken: a retry that came first would find it still `cloning`. One write.
    // Then, while requests are taken, each workspace's folder made where it is
    // missing and its repos' folders checked (see `placement::ensure_all`),
    // which never touches a copy in progress.
    let store = hosts.store.clone();
    let settled = tokio::task::spawn_blocking(move || {
        // Home in a folder of its own before anything reads its root.
        if let Err(error) = placement::home_in_own_folder(&store) {
            tracing::warn!(error = %error, "placement.home_not_moved");
        }
        let settled = placement::settle_interrupted(&store);
        // Every workspace in its own before a session, a terminal or a process starts in one.
        if let Err(error) = placement::start_in_own_folders(&store) {
            tracing::warn!(error = %error, "placement.start_in_own_folders_failed");
        }
        // Out of the folders an earlier build kept them in, while nothing runs in one yet.
        if let Err(error) = placement::lay_out(&store) {
            tracing::warn!(error = %error, "placement.lay_out_failed");
        }
        settled
    })
    .await;
    if let Ok(Err(error)) = settled {
        tracing::warn!(error = %error, "placement.settle_interrupted_failed");
    }
    // From here on, what waits for this machine in the shared list comes by itself.
    hosts.vault.central().registry.start_bringing();
    let store = hosts.store.clone();
    tokio::task::spawn_blocking(move || {
        if let Err(error) = placement::ensure_all(&store) {
            tracing::warn!(error = %error, "placement.ensure_all_failed");
        }
        // GitHub CLI may have moved while crewd was stopped.
        placement::renew_helpers_if_moved(&store);
    });
    // A lease nobody renews runs out on its own; this is how the window hears
    // it did, and unpins the tab.
    let leases = hosts.browser.leases().clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tick.tick().await;
            leases.sweep(app_state::now_millis());
        }
    });
    // An idle process is let go; its session stays, and the next message
    // resumes it on its conversation.
    let turns = hosts.turns.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(RELEASE_EVERY);
        loop {
            every.tick().await;
            let turns = turns.clone();
            let _ = tokio::task::spawn_blocking(move || turns.release_idle(RELEASE_AFTER, PIN_CAP)).await;
        }
    });
    // A chat nobody has asked for in a while leaves memory; whoever asks next reads it again.
    let transcripts = hosts.turns.transcripts().clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(REST_EVERY);
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            every.tick().await;
            let transcripts = transcripts.clone();
            let _ = tokio::task::spawn_blocking(move || transcripts.tidy(REST_AFTER)).await;
        }
    });
    // The first tick waits: a choice made while this daemon was down reaches it
    // through a client, and that client gets the time to connect before anything goes.
    let expiring = hosts.clone();
    tokio::spawn(async move {
        let first = tokio::time::Instant::now() + EXPIRE_GRACE;
        let mut every = tokio::time::interval_at(first, EXPIRE_EVERY);
        loop {
            every.tick().await;
            let store = expiring.store.clone();
            if let Ok(Some(days)) = block(move || session::retention_to_act_on(&store)).await {
                if let Err(error) = expire_sessions(&expiring, days).await {
                    tracing::warn!(error = %crew_core::trace::error_text(&error.to_string()), "sessions.expire_failed");
                }
            }
        }
    });
    // Bots tidy their memory once a night (see `crew_core::dreaming`): this tick finds the ones
    // due, which is also what makes a machine that slept through 3 AM run it when it wakes.
    let dreaming = hosts.turns.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval_at(tokio::time::Instant::now() + DREAM_GRACE, DREAM_EVERY);
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            every.tick().await;
            let turns = dreaming.clone();
            let _ = tokio::task::spawn_blocking(move || turns.dream_due()).await;
        }
    });

    loop {
        tokio::select! {
            _ = &mut stop_rx => break,
            accepted = listener.accept() => {
                let Ok((stream, _)) = accepted else { break };
                // Nagle holds each small write (a keystroke's echo, a reply
                // behind another) until the last one is acked: one extra round
                // trip per burst to a remote window.
                let _ = stream.set_nodelay(true);
                notice_dead_peer(&stream);
                let hosts = hosts.clone();
                let hub = hub.clone();
                let token = token.clone();
                tokio::spawn(async move {
                    handle_socket(stream, hosts, hub, token).await;
                });
            }
        }
    }
    hosts.scheduler.stop();
    hosts.turns.transcripts().flush_all();
}

/// How long a window may go without answering before its socket is given up.
const PEER_TIMEOUT: Duration = Duration::from_secs(60);

/// A Mac that sleeps, or drops off the tailnet, never closes its socket: the
/// daemon would go on attached to a window that is not there, holding each
/// terminal it watched to that window's credit. Keepalive probes find a peer
/// that answers nothing, and the user timeout one that leaves what was sent
/// unacknowledged; either ends the socket, and the terminals run free.
pub(crate) fn notice_dead_peer(stream: &TcpStream) {
    use std::os::fd::AsRawFd;
    let fd = stream.as_raw_fd();
    let set = |level: libc::c_int, name: libc::c_int, value: libc::c_int| unsafe {
        libc::setsockopt(
            fd,
            level,
            name,
            (&value as *const libc::c_int).cast(),
            std::mem::size_of::<libc::c_int>() as libc::socklen_t,
        )
    };
    set(libc::SOL_SOCKET, libc::SO_KEEPALIVE, 1);
    #[cfg(target_os = "linux")]
    {
        set(libc::IPPROTO_TCP, libc::TCP_KEEPIDLE, 20);
        set(libc::IPPROTO_TCP, libc::TCP_KEEPINTVL, 10);
        set(libc::IPPROTO_TCP, libc::TCP_KEEPCNT, 4);
        set(libc::IPPROTO_TCP, libc::TCP_USER_TIMEOUT, PEER_TIMEOUT.as_millis() as libc::c_int);
    }
    #[cfg(target_os = "macos")]
    {
        set(libc::IPPROTO_TCP, libc::TCP_KEEPALIVE, 20);
        set(libc::IPPROTO_TCP, libc::TCP_KEEPINTVL, 10);
        set(libc::IPPROTO_TCP, libc::TCP_KEEPCNT, 4);
    }
}

async fn handle_socket(stream: TcpStream, hosts: Hosts, hub: Arc<Hub>, token: String) {
    let peer = stream.peer_addr().map(|addr| addr.ip().to_string()).unwrap_or_default();
    let Some(ws) = http::accept(stream, &token).await else {
        tracing::debug!(%peer, "conn.not_a_window");
        return;
    };
    let crossed = ws.get_ref().crossed();
    let (mut sink, mut source) = ws.split();
    let first = source.next().await;
    let Some(Ok(Message::Text(text))) = first else {
        tracing::warn!(%peer, reason = "no_auth_frame", "conn.auth_failed");
        let _ = sink.close().await;
        return;
    };
    let Ok(Auth { auth }) = serde_json::from_str::<Auth>(text.as_ref()) else {
        tracing::warn!(%peer, reason = "unreadable_auth_frame", "conn.auth_failed");
        let _ = sink.close().await;
        return;
    };
    if auth != token {
        // Another machine using this vault.
        match hosts.vault.peer_of(&auth) {
            Some(machine) => hosts.vault.clone().serve_peer(machine, sink, source, crossed).await,
            None => {
                tracing::warn!(%peer, reason = "wrong_token", "conn.auth_failed");
                let _ = sink.close().await;
            }
        }
        return;
    }
    let hello = proto::Hello {
        methods: Some(methods::METHODS.iter().map(ToString::to_string).collect()),
        ..central::hello(&hosts.store, hosts.vault.boot())
    };
    let hello = proto::event("hello", hello);
    let Ok(hello) = hello.and_then(|event| serde_json::to_string(&event)) else {
        return;
    };
    if sink.send(Message::Text(hello.into())).await.is_err() {
        return;
    }

    // The one place where this machine's workspace ids become the ones every machine shares (D3).
    let edge = hosts.vault.central().registry.edge.clone();
    let to_window = edge.clone();
    let (client_id, mut outgoing) = hub.subscribe();
    // Every line from this connection's tasks carries `client_id`.
    let span = tracing::info_span!("conn", client_id);
    let opened = Instant::now();
    tracing::info!(parent: &span, %peer, "conn.accepted");
    replay_busy_sessions(&hosts, &hub, client_id);
    // A request to use the user's browser made before this window connected.
    if let Ok(access) = serde_json::to_value(hosts.browser.access().list()) {
        hub.send_event(client_id, "browser-access", access);
    }
    if let Ok(tabs) = serde_json::to_value(hosts.browser.own().listing()) {
        hub.send_event(client_id, "agent-browser-tabs", tabs);
    }
    let writer = tokio::spawn(async move {
        while let Some(msg) = outgoing.recv().await {
            let sent = match msg {
                Outgoing::Text(text) => sink.send(Message::Text(to_window.out(text).into())).await,
                Outgoing::Binary(bytes) => sink.send(Message::Binary(bytes.into())).await,
                Outgoing::Pong(payload) => sink.send(Message::Pong(payload.into())).await,
            };
            if sent.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });

    let pty_in: Arc<Mutex<HashMap<u32, mpsc::Sender<Vec<u8>>>>> = Arc::new(Mutex::new(HashMap::new()));
    // The last call on each terminal: the next one on it waits for it to finish.
    let mut pty_last: HashMap<String, oneshot::Receiver<()>> = HashMap::new();

    let mut closed = "stream_ended".to_string();
    while let Some(msg) = source.next().await {
        let msg = match msg {
            Ok(msg) => msg,
            Err(error) => {
                closed = format!("socket_error: {error}");
                break;
            }
        };
        match msg {
            Message::Text(text) => {
                let text = edge.back(text.to_string());
                let hosts = hosts.clone();
                let hub = hub.clone();
                // Calls run concurrently, except those on one terminal, which run
                // in the order sent: a respawn is a kill then a spawn, and a kill
                // that ran second would take the new process with it.
                let turn = pty_target(text.as_ref()).map(|id| {
                    if pty_last.len() > 64 {
                        pty_last.retain(|_, rx| matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Empty)));
                    }
                    let (done, rx) = oneshot::channel::<()>();
                    (pty_last.insert(id, rx), done)
                });
                let span = span.clone();
                tokio::spawn(
                    async move {
                        let _done = match turn {
                            Some((before, done)) => {
                                if let Some(before) = before {
                                    let _ = before.await;
                                }
                                Some(done)
                            }
                            None => None,
                        };
                        let reply = fault::contained(handle_text(&hosts, &hub, client_id, text.as_ref())).await;
                        if let Some(reply) = reply.unwrap_or_else(|| Some(encode(&proto::err(id_of(&text), fault::FAILED)))) {
                            hub.send(client_id, Outgoing::Text(reply));
                        }
                    }
                    .instrument(span),
                );
            }
            Message::Binary(bytes) => {
                if bytes.len() < 4 {
                    continue;
                }
                let stream_id = u32::from_le_bytes(bytes[..4].try_into().unwrap());
                if stream_id == UPLOAD_STREAM {
                    let hub = hub.clone();
                    tokio::spawn(
                        async move {
                            let req_id = bytes.get(4..8).map_or(0, |id| u32::from_le_bytes(id.try_into().unwrap()));
                            let reply = fault::contained(handle_piece(client_id, bytes)).await;
                            if let Some(reply) = reply.unwrap_or_else(|| Some(encode(&proto::err(req_id, fault::FAILED)))) {
                                hub.send(client_id, Outgoing::Text(reply));
                            }
                        }
                        .instrument(span.clone()),
                    );
                    continue;
                }
                enqueue_pty_input(&pty_in, &hosts, &hub, stream_id, bytes[4..].to_vec());
            }
            Message::Close(_) => {
                closed = "client_closed".to_string();
                break;
            }
            Message::Ping(payload) => {
                hub.send(client_id, Outgoing::Pong(payload.to_vec()));
            }
            Message::Pong(_) | Message::Frame(_) => {}
        }
    }

    // Taken off the hub already: it fell behind (`conn.dropped`) and the writer ended.
    if !hub.contains(client_id) {
        closed = "dropped_behind".to_string();
    }
    tracing::info!(parent: &span, reason = %crew_core::trace::error_text(&closed), duration_ms = opened.elapsed().as_millis() as u64, "conn.closed");
    hub.unsubscribe(client_id);
    hosts.browser.relay().client_gone(client_id);
    writer.abort();
}

fn replay_busy_sessions(hosts: &Hosts, hub: &Hub, client_id: u64) {
    let Ok(rows) = session::list_busy(&hosts.store) else {
        return;
    };
    let updated_at = app_state::now_millis();
    for row in rows {
        if row.status != "working" && row.status != "needs-input" {
            continue;
        }
        let Ok(event) = proto::event(
            "session-status",
            proto::SessionStatusEvent {
                session_id: row.id,
                status: row.status,
                provider_session_id: row.provider_session_id,
                updated_at,
            },
        ) else {
            continue;
        };
        let Ok(text) = serde_json::to_string(&event) else {
            continue;
        };
        hub.send(client_id, Outgoing::Text(text));
    }
}

fn enqueue_pty_input(
    pty_in: &Mutex<HashMap<u32, mpsc::Sender<Vec<u8>>>>,
    hosts: &Hosts,
    hub: &Arc<Hub>,
    stream_id: u32,
    data: Vec<u8>,
) {
    let mut map = pty_in.lock().unwrap_or_else(|e| e.into_inner());
    let data = match map.get(&stream_id) {
        None => data,
        Some(tx) => match tx.try_send(data) {
            Ok(()) => return,
            Err(mpsc::error::TrySendError::Full(_)) => {
                drop(map);
                emit_pty_error(hub, &hosts.pty, stream_id, "Terminal is not accepting input");
                return;
            }
            // Its drain gave up on a stream that ended. Stream ids start over
            // with the daemon, so a new terminal can come to hold this one: it
            // gets a queue of its own rather than the dead one's refusal.
            Err(mpsc::error::TrySendError::Closed(data)) => {
                map.remove(&stream_id);
                data
            }
        },
    };
    let (tx, rx) = mpsc::channel(32);
    if tx.try_send(data).is_err() {
        drop(map);
        emit_pty_error(hub, &hosts.pty, stream_id, "Terminal is not accepting input");
        return;
    }
    map.insert(stream_id, tx);
    drop(map);
    let host = hosts.pty.clone();
    let hub = hub.clone();
    tokio::spawn(async move {
        drain_pty_input(host, hub, stream_id, rx).await;
    });
}

async fn drain_pty_input(host: PtyHost, hub: Arc<Hub>, stream_id: u32, mut rx: mpsc::Receiver<Vec<u8>>) {
    while let Some(data) = rx.recv().await {
        let writer = host.clone();
        let result = tokio::task::spawn_blocking(move || writer.write_stream(stream_id, &data)).await;
        let error = match result {
            Ok(Ok(())) => continue,
            Ok(Err(error)) => error,
            Err(error) => error.to_string(),
        };
        emit_pty_error(&hub, &host, stream_id, error);
        break;
    }
}

fn emit_pty_error(hub: &Hub, host: &PtyHost, stream_id: u32, error: impl Into<String>) {
    let id = host.session_of_stream(stream_id).unwrap_or_else(|| stream_id.to_string());
    let error = error.into();
    tracing::warn!(%id, stream_id, error = %crew_core::trace::error_text(&error), "pty.input_failed");
    hub.emit("pty-error", proto::PtyError { id, error: error.into() });
}

/// The request `text` is, for the answer to one that failed half way.
fn id_of(text: &str) -> u32 {
    serde_json::from_str::<Request>(text).map_or(0, |request| request.id)
}

/// The terminal a `pty_*` call is about.
fn pty_target(text: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Target {
        method: String,
        params: TargetId,
    }
    #[derive(Deserialize)]
    struct TargetId {
        id: String,
    }
    if !text.contains("\"pty_") {
        return None;
    }
    let target = serde_json::from_str::<Target>(text).ok()?;
    target.method.starts_with("pty_").then_some(target.params.id)
}

/// The stream id of a binary frame that carries a piece of an upload rather than
/// terminal input. Terminals' stream ids start at 1 (`next_stream` in
/// crew-core's pty.rs), so 0 never names one.
const UPLOAD_STREAM: u32 = 0;

/// An upload piece's frame: stream id (u32), request id (u32), offset (u64),
/// the upload id's length (u8), the id (ASCII), then the bytes. Little endian.
/// The answer is the ordinary response to that request id. A frame too short
/// to carry a request id cannot be answered and is dropped.
async fn handle_piece(client_id: u64, frame: tokio_tungstenite::tungstenite::Bytes) -> Option<String> {
    let req_id = u32::from_le_bytes(frame.get(4..8)?.try_into().ok()?);
    let span = rpc_span(client_id, req_id, "upload_piece", None);
    let started = Instant::now();
    let result = async {
        let header = frame.get(..17).ok_or("Upload piece is too short")?;
        let offset = u64::from_le_bytes(header[8..16].try_into().unwrap());
        let start = 17 + header[16] as usize;
        let id = frame.get(17..start).ok_or("Upload piece is too short")?;
        let id = std::str::from_utf8(id).map_err(|_| "Upload id is not text")?.to_string();
        block(move || files::write_piece(&id, offset, &frame[start..])).await
    }
    .instrument(span.clone())
    .await;
    span.in_scope(|| rpc_done("upload_piece", started, result.as_ref().err()));
    Some(encode(&match result {
        Ok(()) => proto::ok(req_id, Value::Null),
        Err(error) => proto::err(req_id, error),
    }))
}

async fn handle_text(hosts: &Hosts, hub: &Arc<Hub>, client_id: u64, text: &str) -> Option<String> {
    let request = match serde_json::from_str::<Request>(text) {
        Ok(request) => request,
        Err(error) => return Some(encode(&proto::err(0, format!("Bad request: {error}")))),
    };
    if request.method == "pty_attach" {
        let span = rpc_span(client_id, request.id, "pty_attach", None);
        attach_pty(hosts, hub, client_id, request.id, request.params).instrument(span).await;
        return None;
    }
    // These speak for the connection itself, so they need to know which one it is.
    if request.method == "browser_host_register" {
        let hello = parse::<proto::BrowserHostRegister>(request.params).unwrap_or_default();
        hub.hush(client_id);
        let hello = crew_core::browser_relay::Hello { name: hello.name, acks: hello.acks, guards: hello.guards };
        hosts.browser.relay().register_host(client_id, hello);
        let leases = hosts.browser.leases().list(app_state::now_millis());
        return Some(encode(&match json(leases) {
            Ok(value) => proto::ok(request.id, value),
            Err(error) => proto::err(request.id, error),
        }));
    }
    if request.method == "browser_ack" {
        if let Ok(ack) = parse::<proto::BrowserAck>(request.params) {
            match ack.asking {
                Some(on) => hosts.browser.relay().asking(client_id, ack.call_id, on),
                None => hosts.browser.relay().ack(client_id, ack.call_id),
            }
        }
        return None;
    }
    if request.method == "browser_host_focus" {
        hosts.browser.relay().focus(client_id);
        return Some(encode(&proto::ok(request.id, Value::Null)));
    }
    if request.method == "browser_host_pages" {
        let result = parse::<proto::BrowserHostPages>(request.params).and_then(|list| {
            let pages = list
                .pages
                .into_iter()
                .map(|page| crew_core::browser::OpenPage {
                    workspace_id: crew_core::browser::workspace_of(&page.context).to_string(),
                    page_id: page.page_id,
                    context: page.context,
                    url: page.url,
                    title: page.title,
                    seen_by: page.seen_by,
                })
                .collect();
            hosts.browser.relay().set_pages(client_id, pages)
        });
        return Some(encode(&match result {
            Ok(()) => proto::ok(request.id, Value::Null),
            Err(error) => proto::err(request.id, error),
        }));
    }
    if request.method == "browser_result" {
        let result = parse::<proto::BrowserResult>(request.params).and_then(|answer| {
            if answer.refused == Some(true) {
                return hosts.browser.relay().refuse(client_id, answer.call_id, answer.error.unwrap_or_default());
            }
            let outcome = if answer.ok {
                Ok(answer.result.unwrap_or(Value::Null))
            } else {
                Err(answer.error.unwrap_or_else(|| "The browser tool failed".into()))
            };
            hosts.browser.relay().resolve(client_id, answer.call_id, outcome)
        });
        return Some(encode(&match result {
            Ok(()) => proto::ok(request.id, Value::Null),
            Err(error) => proto::err(request.id, error),
        }));
    }
    let span = rpc_span(client_id, request.id, &request.method, session_of(&request.params));
    let started = Instant::now();
    let result = dispatch(hosts, request.method.as_str(), request.params).instrument(span.clone()).await;
    span.in_scope(|| rpc_done(&request.method, started, result.as_ref().err()));
    Some(encode(&match result {
        Ok(value) => proto::ok(request.id, value),
        Err(error) => proto::err(request.id, error),
    }))
}

/// Calls the window makes all the time: keystrokes, resizes, flow-control acks, pings, polls
/// and the reads behind a screen opening. One INFO line each would bury the rest of
/// the trace (a typing user makes dozens a second), so they are DEBUG unless they fail
/// or take long. `pty_write` carries the user's keystrokes: no call's params are ever recorded.
const HOT_METHODS: &[&str] = &[
    "pty_write",
    "pty_resize",
    "pty_ack",
    "pty_info",
    "pty_list",
    "ping",
    "machine_metrics",
    "daemon_info",
    "state_get",
    "state_set",
    "state_keys",
    "session_mark_seen",
    "session_mark_read",
    "transcript_tail",
    "background_list",
    "process_log_tail",
    "upload_chunk",
    "upload_begin",
    "upload_piece",
    "upload_finish",
    "upload_abort",
    "read_file_range",
    "path_exists",
    "path_is_file",
    "list_folder",
    "dir_list",
    "list_project_files",
    "search_files",
    "workspace_icon_get",
    "workspace_icons_get",
    "workspace_repo_inspect",
    "workspace_root_preview",
    "github_status",
    "github_repos",
    "github_search",
    "browser_pages_list",
    "browser_leases_list",
    "browser_ack",
    "browser_result",
    "browser_host_focus",
    "browser_host_pages",
    "usage_read",
    "mailbox_pending",
    "routine_runs",
];

/// A hot call slower than this is worth a line anyway.
const SLOW_CALL: Duration = Duration::from_secs(1);

fn is_hot(method: &str) -> bool {
    HOT_METHODS.contains(&method)
}

/// One span per call: `client_id` and `method`, so whatever the call does is
/// found by either. Hot calls get a DEBUG one, which costs nothing unless asked for.
fn rpc_span(client_id: u64, req_id: u32, method: &str, session_id: Option<&str>) -> tracing::Span {
    if is_hot(method) {
        tracing::debug_span!("rpc", client_id, req_id, method, session_id)
    } else {
        tracing::info_span!("rpc", client_id, req_id, method, session_id)
    }
}

/// The session a call is about, so `crew trace --session` finds the call. It is
/// the one thing read out of a call's params, and only when it has the shape of
/// an id (at most 64 of `A-Za-z0-9-_`); anything else is ignored, never cut or quoted.
fn session_of(params: &Value) -> Option<&str> {
    let id = params.get("sessionId").or_else(|| params.get("session_id"))?.as_str()?;
    let shaped = !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    shaped.then_some(id)
}

/// `rpc.done` or `rpc.failed`, with the method, how long it took and, for a failure, why.
fn rpc_done(method: &str, started: Instant, error: Option<&String>) {
    let duration_ms = crew_core::trace::ms(started.elapsed());
    match error {
        Some(error) => {
            let error = match method {
                "browser_tool" => crew_core::trace::tool_error_text(method, error),
                _ => crew_core::trace::error_text(error),
            };
            tracing::warn!(method, duration_ms, %error, "rpc.failed")
        }
        None if !is_hot(method) || started.elapsed() >= SLOW_CALL => tracing::info!(method, duration_ms, "rpc.done"),
        None => tracing::debug!(method, duration_ms, "rpc.done"),
    }
}

async fn attach_pty(hosts: &Hosts, hub: &Arc<Hub>, client_id: u64, req_id: u32, params: Value) {
    let PtyAttach { id, from } = match parse(params) {
        Ok(value) => value,
        Err(error) => {
            hub.send(client_id, Outgoing::Text(encode(&proto::err(req_id, error))));
            return;
        }
    };
    let host = hosts.pty.clone();
    let hub_c = hub.clone();
    let result = block(move || {
        let attached = host.attach(&id, from, |attached, stream_id, tail| {
            hub_c.watch_pty(client_id, stream_id);
            let value = match serde_json::to_value(PtyAttached {
                start: attached.start,
                emitted: attached.emitted,
                stream: Some(stream_id),
                ended: None,
            }) {
                Ok(value) => value,
                Err(error) => {
                    hub_c.send(client_id, Outgoing::Text(encode(&proto::err(req_id, error.to_string()))));
                    return;
                }
            };
            hub_c.send(client_id, Outgoing::Text(encode(&proto::ok(req_id, value))));
            if !tail.is_empty() {
                let mut frame = Vec::with_capacity(4 + tail.len());
                frame.extend_from_slice(&stream_id.to_le_bytes());
                frame.extend_from_slice(tail);
                hub_c.send(client_id, Outgoing::Binary(frame));
            }
        });
        let Some(code) = attached.as_ref().err().and_then(|_| host.ended(&id)) else { return attached.map(|_| ()) };
        let over = PtyAttached { start: from, emitted: from, stream: None, ended: Some(proto::PtyEnded { code }) };
        hub_c.send(client_id, Outgoing::Text(encode(&proto::ok(req_id, json(over)?))));
        Ok(())
    })
    .await;
    if let Err(error) = result {
        hub.send(client_id, Outgoing::Text(encode(&proto::err(req_id, error))));
    }
}

/// Runs `work` on the blocking pool. A `tracing` span is per thread, so the
/// caller's (connection, request) is carried over by hand. A panic in it is an
/// error for whoever asked, and nobody else's.
async fn block<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let span = tracing::Span::current();
    tokio::task::spawn_blocking(move || span.in_scope(|| fault::contain(work)).unwrap_or_else(|_| Err(fault::FAILED.into())))
        .await
        .map_err(|e| e.to_string())?
}

async fn delete_session(hosts: &Hosts, id: String) -> Result<(), String> {
    let store = hosts.store.clone();
    // A turn still running would write into a transcript that is gone.
    if hosts.turns.is_running(&id) {
        let turns = hosts.turns.clone();
        let running = id.clone();
        block(move || turns.stop(&running)).await?;
    }
    // A child keeps its CLI between turns: with no turn to stop, it is still up.
    let turns = hosts.turns.clone();
    let kept = id.clone();
    block(move || {
        turns.release(&kept);
        Ok(())
    })
    .await?;
    // A process that outlived that still has a token in its environment;
    // a session that no longer exists should not still be able to call.
    hosts.bridge.revoke(&id);
    hosts.browser.leases().release_all(&id, app_state::now_millis());
    let (tabs, closing) = (hosts.browser.clone(), id.clone());
    block(move || {
        tabs.session_gone(&closing);
        Ok(())
    })
    .await?;
    let gone = id.clone();
    let turns = hosts.turns.clone();
    block(move || {
        turns.holder_gone(&id);
        session::delete(&store, id)
    })
    .await?;
    // Its background entries went with its row; the board in memory goes too.
    hosts.turns.transcripts().forget(&gone);
    hosts.turns.background().forget(&gone);
    hosts.turns.mcp_status().forget(&gone);
    Ok(())
}

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// How often the daemon lets go of sessions Settings no longer keeps.
const EXPIRE_EVERY: Duration = Duration::from_secs(60 * 60);
const EXPIRE_GRACE: Duration = Duration::from_secs(15 * 60);

/// How often the daemon looks for a bot whose memory is due its night's tidy-up, and
/// how long after it starts the first look is.
const DREAM_EVERY: Duration = Duration::from_secs(10 * 60);
const DREAM_GRACE: Duration = Duration::from_secs(5 * 60);

/// How often idle processes are looked at.
const RELEASE_EVERY: Duration = Duration::from_secs(20);

/// How often chats at rest are looked for, and how long one stays in memory after the last time
/// it was asked for: longer than `DREAM_EVERY`, whose look would read every bot's again each time.
const REST_EVERY: Duration = Duration::from_secs(60);
const REST_AFTER: Duration = Duration::from_secs(15 * 60);

fn stale_before(days: u32) -> i64 {
    app_state::now_millis() - i64::from(days) * DAY_MS
}

/// Deletes the sessions untouched for `days`, spares any whose process still
/// runs, and tells every window which went.
async fn expire_sessions(hosts: &Hosts, days: u32) -> Result<Vec<String>, String> {
    let store = hosts.store.clone();
    let stale = block(move || session::stale(&store, stale_before(days))).await?;
    let mut gone = Vec::new();
    for id in stale.into_iter().filter(|id| !hosts.turns.is_running(id)) {
        delete_session(hosts, id.clone()).await?;
        gone.push(id);
    }
    if !gone.is_empty() {
        hosts.hub.emit("sessions-deleted", SessionsDeleted { ids: gone.clone() });
    }
    Ok(gone)
}

/// A choice of access, made here or arriving from another machine, reaches
/// every session on this one and every window showing them.
async fn apply_access(hosts: &Hosts, rows: &[proto::SettingRow]) -> Result<(), String> {
    let Some(level) = rows.iter().find(|row| row.key == session::ACCESS_KEY).and_then(|row| row.value.clone()) else {
        return Ok(());
    };
    let store = hosts.store.clone();
    block(move || {
        let changed = session::set_access_everywhere(&store, &level)?;
        // As a list has them: a row read any other way would take their turn off the windows.
        changed.iter().for_each(|row| store.session_changed(&row.id));
        Ok(())
    })
    .await
}

/// What a send was answered, once it was.
type SendAnswer = watch::Receiver<Option<Result<TurnStarted, String>>>;

/// The sends with an id that are being answered now, by session and id.
#[derive(Clone, Default)]
struct Sends(Arc<Mutex<HashMap<(String, String), SendAnswer>>>);

/// Runs `start` once for its `nonce`, however many times the window asks: a
/// socket that drops mid-send makes it ask again. A repeat that comes while the
/// first is still starting waits for its answer, since that one may be refused;
/// one that comes after it was taken is answered with where the session is now.
async fn start_once(
    sends: &Sends,
    store: &Store,
    session_id: String,
    nonce: String,
    start: impl FnOnce() -> Result<TurnStarted, String> + Send + 'static,
) -> Result<TurnStarted, String> {
    let key = (session_id, nonce);
    let first = {
        let mut running = fault::lock(&sends.0);
        match running.get(&key) {
            Some(answer) => Err(answer.clone()),
            None => {
                let (tell, answer) = watch::channel(None);
                running.insert(key.clone(), answer);
                Ok(tell)
            }
        }
    };
    let tell = match first {
        Ok(tell) => tell,
        Err(mut answer) => {
            let answer = answer.wait_for(Option::is_some).await.ok().and_then(|answer| answer.clone());
            return answer.unwrap_or_else(|| Err("The message was not sent".into()));
        }
    };
    let result = {
        let (store, (session_id, nonce)) = (store.clone(), key.clone());
        block(move || {
            if !messages::claim_nonce(&store, &session_id, &nonce)? {
                let working =
                    session::get(&store, session_id)?.is_some_and(|row| row.status == "working" || row.status == "needs-input");
                return Ok(TurnStarted { working, delivery: None, letter_id: None });
            }
            let started = fault::contain(start).unwrap_or_else(|_| Err(fault::FAILED.into()));
            if started.is_err() {
                // The send was refused, so the id must not count as spent: the
                // retry has to run, not be answered with the turn that never was.
                let _ = messages::release_nonce(&store, &session_id, &nonce);
            } else {
                let _ = messages::keep_nonce(&store, &session_id, &nonce);
            }
            started
        })
        .await
    };
    // Off the list first: whoever asks from here on finds the id spent, or free again.
    fault::lock(&sends.0).remove(&key);
    tell.send_replace(Some(result.clone()));
    result
}

fn json(value: impl serde::Serialize) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// The provider and model a session runs, to tell whether a save changed them.
fn model_of(store: &Store, id: &str) -> Option<(String, String)> {
    session::get(store, id.to_string()).ok().flatten().map(|row| (row.provider, row.model))
}

/// Told to a window from before folders were linked, which still offers to bring one in.
const BRING_IN_GONE: &str = "Crew works with your folder where it is now, so there is nothing to bring in. \
     This window is from an older version: update Crew, or quit it and open it again.";

async fn dispatch(hosts: &Hosts, method: &str, params: Value) -> Result<Value, String> {
    #[cfg(test)]
    tests::provoke(hosts, method).await;
    match method {
        "pty_spawn" => {
            let PtySpawn { id, cwd, command, cols, rows, reuse, dark, anywhere, workspace_id } = parse(params)?;
            let host = hosts.pty.clone();
            let store = hosts.store.clone();
            json(
                block(move || {
                    let workspace = workspace_id.or_else(|| workspace::holding(&store, &cwd));
                    let options = SpawnOptions { dark, workspace, ..SpawnOptions::default() };
                    // A CLI signing in, or a shell to repair one, does as well in the home folder.
                    let stays = reuse == Some(true) && host.is_live(&id);
                    if command.is_empty() && anywhere != Some(true) && !stays {
                        workspace::open_terminal_in(&store, &cwd)?;
                    }
                    if reuse == Some(true) {
                        host.open(id, cwd, command, cols, rows, options)
                    } else {
                        host.spawn_with(id, cwd, command, cols, rows, options)
                    }
                })
                .await?,
            )
        }
        "pty_info" => {
            let proto::Id { id } = parse(params)?;
            let host = hosts.pty.clone();
            let at = block(move || host.at_work(&id)).await?;
            json(proto::PtyInfo { program: at.program, folder: at.folder, busy: at.busy })
        }
        "pty_list" => {
            let host = hosts.pty.clone();
            let listed = block(move || Ok(host.list())).await?;
            let entry = |row: crew_core::pty::PtyEntry| proto::PtyEntry {
                id: row.id,
                pid: row.pid,
                workspace_id: row.workspace,
                started_at: row.started_at,
                unattended_since: row.unattended_since,
                program: row.at_work.program,
                folder: row.at_work.folder,
                busy: row.at_work.busy,
            };
            json(listed.into_iter().map(entry).collect::<Vec<_>>())
        }
        "pty_write" => {
            let PtyWrite { id, data } = parse(params)?;
            let host = hosts.pty.clone();
            block(move || host.write(&id, data.as_bytes())).await?;
            Ok(Value::Null)
        }
        "pty_resize" => {
            let PtyResize { id, cols, rows } = parse(params)?;
            let host = hosts.pty.clone();
            block(move || host.resize(&id, cols, rows)).await?;
            Ok(Value::Null)
        }
        "pty_ack" => {
            let PtyAck { id, processed } = parse(params)?;
            let host = hosts.pty.clone();
            block(move || {
                host.ack(&id, processed);
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        "pty_kill" => {
            let PtyKill { id } = parse(params)?;
            let host = hosts.pty.clone();
            block(move || {
                host.kill(&id);
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        "workspace_list" => {
            let store = hosts.store.clone();
            json(block(move || workspace::list(&store)).await?)
        }
        "workspace_home" => {
            let store = hosts.store.clone();
            json(block(move || workspace::home(&store)).await?)
        }
        "workspace_create" => {
            let NamePath { name, path } = parse(params)?;
            let store = hosts.store.clone();
            let made = block(move || {
                let made = workspace::create(&store, name, path)?;
                // The other windows add it to their rail.
                store.workspace_changed(&made.id);
                Ok::<_, String>(made)
            })
            .await?;
            json(made)
        }
        "workspace_create_new" => {
            let WorkspaceCreateNew { name, repos } = parse(params)?;
            let store = hosts.store.clone();
            let made = block(move || {
                // Every source checked before anything is made: a typo leaves no half workspace.
                for source in &repos {
                    inspect(source)?;
                }
                let made = workspace::create_new(&store, name)?;
                for source in &repos {
                    match add_repo(&store, &made.id, source) {
                        Ok(repo) if repo.state == "cloning" => start_clone(store.clone(), made.id.clone(), repo.key),
                        Ok(_) => {}
                        // Two sources for one repository: the first stays.
                        Err(error) => tracing::warn!(workspace_id = %made.id, error = %error, "workspace.repo_skipped"),
                    }
                }
                store.workspace_changed(&made.id);
                workspace::get(&store, made.id)?.ok_or_else(|| "The workspace was not saved".to_string())
            })
            .await?;
            json(made)
        }
        "workspace_root_preview" => {
            let WorkspacePreviewAsk { name, repos } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || placement::preview(&store, &name, &repos)).await?)
        }
        "github_status" => {
            let crew_protocol::GithubAsk { refresh, .. } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || Ok(renewing(&store, crew_core::github::status(refresh.unwrap_or(false))))).await?)
        }
        "github_repos" => {
            let crew_protocol::GithubAsk { refresh, .. } = parse(params)?;
            let store = hosts.store.clone();
            json(
                block(move || {
                    let found = crew_core::github::repos(refresh.unwrap_or(false));
                    renewing(&store, found.status.clone());
                    Ok(found)
                })
                .await?,
            )
        }
        "github_search" => {
            let crew_protocol::GithubSearchAsk { query, .. } = parse(params)?;
            json(block(move || crew_core::github::search(&query)).await?)
        }
        "workspace_machine_set" => central::registry::dispatch(hosts, method, params).await,
        "workspace_prepare" => central::prepare::dispatch(hosts, params).await,
        "workspace_repo_inspect" => {
            let source: RepoSource = parse(params)?;
            json(block(move || inspect(&source)).await?)
        }
        "workspace_repo_add" => {
            let WorkspaceRepoAdd { id, source } = parse(params)?;
            let store = hosts.store.clone();
            let registry = hosts.vault.central().registry.clone();
            let repo = block(move || {
                central::registry::finish(&store, &id)?;
                let repo = central_repos::add(&store, &id, || add_repo(&store, &id, &source))?;
                if repo.state == "cloning" {
                    start_clone(store.clone(), id.clone(), repo.key.clone());
                }
                registry.repos_changed(&id);
                Ok(repo)
            })
            .await?;
            json(repo)
        }
        // Folders were copied in before they were linked: a window open since then still offers it.
        "workspace_bring_in" => Err(BRING_IN_GONE.into()),
        "workspace_repo_remove" => {
            let WorkspaceRepoKey { id, key } = parse(params)?;
            let store = hosts.store.clone();
            let registry = hosts.vault.central().registry.clone();
            block(move || {
                central_repos::remove(&store, &id, &key)?;
                registry.repos_changed(&id);
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        "workspace_repo_retry" => {
            let WorkspaceRepoKey { id, key } = parse(params)?;
            let store = hosts.store.clone();
            let repo = block(move || {
                let repo = placement::retry(&store, &id, &key)?;
                // A finished copy whose folder came back is taken back, not copied.
                if repo.state == "cloning" {
                    start_clone(store.clone(), id.clone(), key);
                }
                store.workspace_changed(&id);
                Ok(repo)
            })
            .await?;
            json(repo)
        }
        "workspace_rename" => {
            let IdName { id, name } = parse(params)?;
            let store = hosts.store.clone();
            block(move || {
                workspace::rename(&store, id.clone(), name)?;
                // Every window shows the name, and one still reading the list would show the old one.
                store.workspace_changed(&id);
                Ok::<_, String>(())
            })
            .await?;
            Ok(Value::Null)
        }
        "workspace_delete" => {
            let Id { id } = parse(params)?;
            let running = InWorkspaces::of(hosts);
            block(move || {
                let store = &running.store;
                // A refusal stops nothing: what runs in it is let go only once it can go.
                workspace::check_removable(store, &id)?;
                running.release(&id)?;
                workspace::delete(store, id.clone())?;
                // The other windows drop it from their rail.
                store.workspace_changed(&id);
                Ok::<_, String>(())
            })
            .await?;
            Ok(Value::Null)
        }
        "workspace_reorder" => {
            let Ids { ids } = parse(params)?;
            let store = hosts.store.clone();
            block(move || workspace::reorder(&store, ids)).await?;
            Ok(Value::Null)
        }
        "active_workspace_get" => {
            let store = hosts.store.clone();
            json(block(move || workspace::active_get(&store)).await?)
        }
        "active_workspace_set" => {
            let OptionalId { id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || workspace::active_set(&store, id)).await?;
            Ok(Value::Null)
        }
        "window_snapshot" => {
            let (store, processes) = (hosts.store.clone(), hosts.processes.clone());
            block(move || window_snapshot(&store, &processes)).await
        }
        "session_list" => {
            let WorkspaceId { workspace_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || session::list(&store, workspace_id)).await?)
        }
        "session_get" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || session::get_listed(&store, id)).await?)
        }
        "session_create" => {
            let p: SessionCreate = parse(params)?;
            if let Some(refusal) = session::retired_refusal(&p.provider) {
                return Err(refusal);
            }
            let store = hosts.store.clone();
            let row = block(move || {
                // A window that meant another computer gets told, not a session on this one.
                if let Some(node) = &p.node {
                    if *node != store.with(placement::node_id)? {
                        return Err("This session was meant for another machine".to_string());
                    }
                }
                central::registry::finish(&store, &p.workspace_id)?;
                let mut row = session::create_in_worktree(
                    &store,
                    p.workspace_id,
                    p.kind,
                    p.name,
                    p.provider,
                    p.model,
                    p.description,
                    p.autonomy,
                    p.worktree,
                )?;
                let effort = p.effort.clone().unwrap_or_default();
                let tier = p.service_tier.clone().unwrap_or_default();
                if !effort.is_empty() || !tier.is_empty() {
                    session::set_options(
                        &store,
                        row.id.clone(),
                        row.model.clone(),
                        effort.clone(),
                        tier.clone(),
                        row.autonomy.clone(),
                    )?;
                    if !effort.is_empty() {
                        row.effort = effort;
                    }
                    if !tier.is_empty() {
                        row.service_tier = tier;
                    }
                }
                Ok::<_, String>(row)
            })
            .await?;
            // Every window lists it, whoever made it; the one that asked already has it.
            hosts.hub.emit("session-created", SessionCreated { session: proto_session(&row), open: false });
            if let Some(greet) = p.greet.filter(|_| greetings_on()) {
                let (turns, bot) = (hosts.turns.clone(), row.clone());
                // A greeting that cannot start does not undo the bot.
                if let Err(error) = block(move || turns.greet(&bot, None, greet.locale.as_deref())).await {
                    tracing::warn!(session_id = %row.id, %error, "bot.greeting_not_started");
                }
            }
            json(row)
        }
        "session_set_options" => {
            let p: SessionOptions = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            let id = p.id.clone();
            let row = block(move || {
                let before = model_of(&store, &id);
                session::set_options(&store, p.id, p.model, p.effort, p.service_tier, p.autonomy)?;
                if before != model_of(&store, &id) {
                    turns.model_changed(&id);
                }
                session::get_listed(&store, id)
            })
            .await?;
            // Every window's composer shows the same chips.
            if let Some(row) = row {
                hosts.hub.emit("session-updated", SessionUpdated { session: proto_session(&row) });
            }
            Ok(Value::Null)
        }
        // A session nobody has talked to yet moves to another CLI: the one
        // it kept ends here, and its next turn starts the new one.
        "session_switch_provider" => {
            let p: proto::SessionSwitchProvider = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            let row = block(move || {
                // A retired provider's session says so first: it is read only, talked to or not.
                if let Some(row) = session::get(&store, p.id.clone())? {
                    session::refuse_closed(&store, &row)?;
                }
                if session::has_conversation(&store, &p.id)? {
                    return Err("This session already has a conversation; start a new session for another provider".into());
                }
                turns.release(&p.id);
                session::switch_provider(&store, p.id.clone(), p.provider, p.model, p.effort, p.service_tier, p.autonomy)?;
                turns.model_changed(&p.id);
                session::get_listed(&store, p.id)
            })
            .await?;
            if let Some(row) = row {
                hosts.hub.emit("session-updated", SessionUpdated { session: proto_session(&row) });
            }
            Ok(Value::Null)
        }
        "session_update" => {
            let p: SessionUpdate = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            let row = block(move || {
                let before = model_of(&store, &p.id);
                session::update(&store, p.id.clone(), p.name, p.provider, p.model, p.description, p.notifications, p.autonomy)?;
                if before != model_of(&store, &p.id) {
                    turns.model_changed(&p.id);
                }
                session::get_listed(&store, p.id)
            })
            .await?;
            // A bot moved to another CLI from its composer: every window shows the new chips.
            if let Some(row) = row {
                hosts.hub.emit("session-updated", SessionUpdated { session: proto_session(&row) });
            }
            Ok(Value::Null)
        }
        "bot_rules_get" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || bot_rules(&store, &id, None)).await?)
        }
        // The user's edit, by id: what the bot wrote meanwhile is another
        // rule, and stays.
        "bot_rules_save" => {
            let save: BotRulesSave = parse(params)?;
            let store = hosts.store.clone();
            let id = save.id.clone();
            json(block(move || bot_rules(&store, &id, Some(save))).await?)
        }
        "library_list" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || Ok(proto::Library { files: crew_core::library::shown(&store, &id)? })).await?)
        }
        "library_workspace" => {
            let ask: proto::LibraryAsk = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::library::workspace(&store, &ask)).await?)
        }
        "library_keep" => {
            let ask: proto::LibraryKeep = parse(params)?;
            let store = hosts.store.clone();
            let was = block(move || crew_core::library::keep(&store, &ask)).await?;
            if !was.files.is_empty() {
                hosts.hub.emit("library-changed", proto::LibraryChanged { workspace_id: was.workspace_id.clone() });
            }
            json(was)
        }
        "library_undo" => {
            let was: proto::LibraryUndo = parse(params)?;
            let workspace_id = was.workspace_id.clone();
            let store = hosts.store.clone();
            let files = block(move || crew_core::library::undo(&store, &was)).await?;
            if !files.is_empty() {
                hosts.hub.emit("library-changed", proto::LibraryChanged { workspace_id });
            }
            json(proto::LibraryUndone { files })
        }
        "library_place" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || Ok(proto::LibraryPlace { pos: crew_core::library::place_of(&store, &id)? })).await?)
        }
        "workspace_icons_get" => {
            let proto::WorkspaceIconsGet { icons } = parse(params)?;
            json(workspace_icons(hosts, icons).await)
        }
        "workspace_icon_get" => {
            let get: proto::WorkspaceIconGet = parse(params)?;
            let (store, looks) = (hosts.store.clone(), hosts.icons.clone());
            json(
                block(move || {
                    workspace_icon_of(
                        &store,
                        &looks,
                        &get.id,
                        get.look.unwrap_or(false),
                        get.choices.unwrap_or(false),
                        get.have.as_deref(),
                    )
                })
                .await?,
            )
        }
        "workspace_icon_set" => {
            let set: proto::WorkspaceIconSet = parse(params)?;
            let (store, looks) = (hosts.store.clone(), hosts.icons.clone());
            json(
                block(move || {
                    let id = set.id.clone();
                    let now = workspace_icon_set(&store, &looks, set)?;
                    // The other windows and machines draw it too.
                    store.workspace_changed(&id);
                    Ok(now)
                })
                .await?,
            )
        }
        "workspace_profile_get" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || workspace_profile(&store, &id, None)).await?)
        }
        // The user's edit, in the workspace's settings: the rules by id.
        "workspace_profile_save" => {
            let save: WorkspaceProfileSave = parse(params)?;
            let store = hosts.store.clone();
            let id = save.id.clone();
            json(
                block(move || {
                    let saved = workspace_profile(&store, &id, Some(save))?;
                    store.workspace_changed(&id);
                    Ok(saved)
                })
                .await?,
            )
        }
        "session_rename" => {
            let IdName { id, name } = parse(params)?;
            let store = hosts.store.clone();
            block(move || session::rename(&store, id, name)).await?;
            Ok(Value::Null)
        }
        "session_delete" => {
            let Id { id } = parse(params)?;
            delete_session(hosts, id.clone()).await?;
            hosts.hub.emit("sessions-deleted", SessionsDeleted { ids: vec![id] });
            Ok(Value::Null)
        }
        "sessions_stale" => {
            let SessionsRetention { days } = parse(params)?;
            let store = hosts.store.clone();
            let stale = block(move || session::stale(&store, stale_before(days))).await?;
            json(stale.iter().filter(|id| !hosts.turns.is_running(id)).count())
        }
        "sessions_expire" => {
            let SessionsRetention { days } = parse(params)?;
            json(expire_sessions(hosts, days).await?)
        }
        "session_is_disposable" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || session::is_disposable(&store, id)).await?)
        }
        "session_reorder" => {
            let Ids { ids } = parse(params)?;
            let store = hosts.store.clone();
            block(move || session::reorder(&store, ids)).await?;
            Ok(Value::Null)
        }
        "session_set_status" => {
            let IdStatus { id, status } = parse(params)?;
            let store = hosts.store.clone();
            block(move || session::set_status(&store, id, status)).await?;
            Ok(Value::Null)
        }
        // The daemon adopts names as turns end and tells every window; a
        // window from before that still asks.
        "session_sync_title" => {
            let Id { id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.adopt_title(&id)).await?)
        }
        "session_mark_seen" => {
            let proto::SessionMarkSeen { id, cursor } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || session::mark_user_seen(&store, id, cursor)).await?)
        }
        "thread_pairs" => {
            let SessionId { session_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || mailbox::pairs(&store, &session_id)).await?)
        }
        "thread_messages" => {
            let proto::ThreadMessagesRequest { a, b, before, limit, .. } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || mailbox::thread(&store, &a, &b, before.as_deref(), limit)).await?)
        }
        "mailbox_pending" => {
            let SessionId { session_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || mailbox::pending(&store, &session_id)).await?)
        }
        // The user's queue. Each change is heard as `mailbox-changed`, the event
        // that has the window read `mailbox_pending` again.
        "mailbox_edit" => {
            let proto::MailboxEdit { session_id, letter_id, text, files } = parse(params)?;
            let store = hosts.store.clone();
            block(move || {
                let files = files.map(|files| crew_core::library::received_paths(&store, &session_id, files)).transpose()?;
                mailbox::edit(&store, &session_id, &letter_id, &text, files)
            })
            .await?;
            Ok(Value::Null)
        }
        "mailbox_reorder" => {
            let proto::MailboxReorder { session_id, letter_ids } = parse(params)?;
            let store = hosts.store.clone();
            block(move || mailbox::reorder(&store, &session_id, &letter_ids)).await?;
            Ok(Value::Null)
        }
        "mailbox_dispose" => {
            let proto::MailboxDispose { session_id, letter_id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || mailbox::dispose_users(&store, &session_id, &letter_id)).await?;
            Ok(Value::Null)
        }
        // The user's answer to a card an agent's change waits on: the change is made, or not, against
        // what is there now, and the card says how it ended.
        "confirm_answer" => {
            let proto::ConfirmAnswer { session_id, confirm_id, apply } = parse(params)?;
            let store = hosts.store.clone();
            let transcripts = hosts.turns.transcripts().clone();
            let answered =
                block(move || crew_core::confirmations::answer_in(&store, &transcripts, &session_id, &confirm_id, apply)).await?;
            // Central may hold the same request as waiting.
            hosts.vault.tell_answered();
            json(answered)
        }
        "session_mark_read" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || session::mark_read(&store, id)).await?;
            Ok(Value::Null)
        }
        "routine_list_for_session" => {
            let SessionId { session_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || routine::list_for_session(&store, session_id)).await?)
        }
        "routine_list" => {
            let store = hosts.store.clone();
            json(block(move || routine::list(&store)).await?)
        }
        "routine_upsert" => {
            let p: RoutineUpsert = parse(params)?;
            let store = hosts.store.clone();
            let row = block(move || {
                routine::save(&store, p.id, p.session_id, p.name, p.enabled, p.prompt, p.schedule, p.next_run_at, p.created_by)
            })
            .await?;
            let scheduler = hosts.scheduler.clone();
            // Part of the request that saved the routine.
            let span = tracing::Span::current();
            tokio::task::spawn_blocking(move || span.in_scope(|| scheduler.arm()));
            json(row)
        }
        "routine_delete" => {
            let Id { id } = parse(params)?;
            let scheduler = hosts.scheduler.clone();
            // Stops a run still going, so its report never lands in the bot's chat.
            block(move || scheduler.delete(id)).await?;
            Ok(Value::Null)
        }
        "routine_runs" => {
            let proto::RoutineRuns { routine_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || routine::runs(&store, &routine_id)).await?)
        }
        "routine_run_now" => {
            let RoutineRunNow { routine_id } = parse(params)?;
            let scheduler = hosts.scheduler.clone();
            block(move || scheduler.run_now(routine_id)).await?;
            Ok(Value::Null)
        }
        "state_get" => {
            let Key { key } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || app_state::get(&store, key)).await?)
        }
        "state_set" => {
            let KeyValue { key, value } = parse(params)?;
            let store = hosts.store.clone();
            let strip = is_strip(&key);
            block(move || app_state::set(&store, key, value)).await?;
            if strip {
                hosts.hub.emit("browser-pages-changed", Value::Null);
            }
            Ok(Value::Null)
        }
        "state_keys" => {
            #[derive(Deserialize)]
            struct Prefix {
                prefix: String,
            }
            let Prefix { prefix } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || app_state::keys(&store, prefix)).await?)
        }
        "state_delete" => {
            let Key { key } = parse(params)?;
            let store = hosts.store.clone();
            let strip = is_strip(&key);
            block(move || app_state::delete(&store, key)).await?;
            if strip {
                hosts.hub.emit("browser-pages-changed", Value::Null);
            }
            Ok(Value::Null)
        }
        "settings_get" => {
            let Key { key } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || settings::get(&store, &key)).await?)
        }
        "settings_list" => {
            let store = hosts.store.clone();
            json(block(move || settings::list(&store)).await?)
        }
        "settings_set" => {
            let proto::SettingSet { key, value, scope } = parse(params)?;
            let store = hosts.store.clone();
            let row = block(move || settings::set(&store, &key, value.as_deref(), &scope)).await?;
            hosts.hub.emit("settings-changed", proto::SettingsChanged { rows: vec![row.clone()] });
            apply_access(hosts, std::slice::from_ref(&row)).await?;
            json(row)
        }
        "settings_merge" => {
            let proto::SettingsMerge { rows } = parse(params)?;
            let store = hosts.store.clone();
            let taken = block(move || settings::merge(&store, &rows)).await?;
            if !taken.is_empty() {
                hosts.hub.emit("settings-changed", proto::SettingsChanged { rows: taken.clone() });
            }
            apply_access(hosts, &taken).await?;
            json(taken)
        }
        // Every browser tab in this Mac's strips, for main to tell each machine its own.
        "browser_pages_list" => {
            let store = hosts.store.clone();
            let pages = block(move || crew_core::browser::open_pages(&store)).await?;
            json(
                pages
                    .into_iter()
                    .map(|page| proto::BrowserHostPage {
                        page_id: page.page_id,
                        context: page.context,
                        url: page.url,
                        title: page.title,
                        seen_by: None,
                    })
                    .collect::<Vec<_>>(),
            )
        }
        "list_project_files" => {
            let ListProjectFiles { cwd } = parse(params)?;
            json(block(move || files::list(&cwd)).await?)
        }
        "list_folder" => {
            let PathArg { path } = parse(params)?;
            json(block(move || files::list_folder(&path)).await?)
        }
        "search_files" => {
            let request: proto::SearchFiles = parse(params)?;
            json(block(move || file_search::search(&request)).await?)
        }
        "worktree_list" => {
            let PathArg { path } = parse(params)?;
            let watch = hosts.worktrees.clone();
            json(
                block(move || {
                    let listed = worktree::list(&path);
                    watch.follow(&path, &listed);
                    Ok::<_, String>(listed)
                })
                .await?,
            )
        }
        "worktree_add" => {
            let WorktreeAdd { path, branch, workspace_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || workspace::add_worktree(&store, &path, &branch, workspace_id.as_deref())).await?)
        }
        "worktree_remove" => {
            let WorktreeRemove { path, repo, force } = parse(params)?;
            let store = hosts.store.clone();
            let processes = hosts.processes.clone();
            let doomed = block(move || {
                // Once git's checks pass and before it removes: a dev server still writing into it could leave
                // files behind that make the removal fail, and a refused removal keeps its servers and their logs.
                let listed = worktree::remove_then(repo.as_deref().unwrap_or(&path), &path, force, |listed| {
                    processes.forget_worktree(&path);
                    if listed != path {
                        processes.forget_worktree(listed);
                    }
                })?;
                // Stored as the window had it, which is how git lists it; the
                // path asked for is looked up too, in case they differ.
                let mut ids = session::in_worktree(&store, &listed)?;
                if listed != path {
                    ids.extend(session::in_worktree(&store, &path)?);
                }
                Ok::<_, String>(ids)
            })
            .await?;
            for id in doomed {
                delete_session(hosts, id).await?;
            }
            Ok(Value::Null)
        }
        "read_text_file" => {
            let PathArg { path } = parse(params)?;
            json(block(move || files::read_text(&path)).await?)
        }
        "write_text_file" => {
            let PathContents { path, contents, expect } = parse(params)?;
            json(block(move || files::write_text(&path, &contents, expect.as_deref())).await?)
        }
        "path_exists" => {
            let PathArg { path } = parse(params)?;
            Ok(Value::from(files::exists(&path)))
        }
        "path_is_file" => {
            let PathArg { path } = parse(params)?;
            Ok(Value::from(files::is_file(&path)))
        }
        "read_file_base64" => {
            let PathArg { path } = parse(params)?;
            json(block(move || files::read_base64(&path)).await?)
        }
        "create_file_base64" => {
            let PathBytes { path, base64_contents } = parse(params)?;
            block(move || files::create_base64(&path, &base64_contents)).await?;
            Ok(Value::Null)
        }
        "write_temp_file" => {
            let TempFile { extension, base64_contents, name } = parse(params)?;
            json(block(move || files::write_temp(&extension, &base64_contents, name.as_deref())).await?)
        }
        "upload_chunk" => {
            let proto::UploadChunk { id, extension, offset, base64_contents } = parse(params)?;
            json(block(move || files::write_chunk(&id, &extension, offset, &base64_contents)).await?)
        }
        "upload_begin" => {
            let proto::UploadBegin { id } = parse(params)?;
            block(move || files::begin_upload(&id)).await?;
            Ok(Value::Null)
        }
        "upload_finish" => {
            let proto::UploadFinish { id, extension, size, name } = parse(params)?;
            json(block(move || files::finish_upload(&id, &extension, size, name.as_deref())).await?)
        }
        "upload_abort" => {
            let Id { id } = parse(params)?;
            block(move || files::abort_upload(&id)).await?;
            Ok(Value::Null)
        }
        "read_file_range" => {
            let proto::FileRange { path, offset, length } = parse(params)?;
            json(block(move || files::read_range(&path, offset, length)).await?)
        }
        "ping" => Ok(Value::Null),
        "remote_list" => {
            let store = hosts.store.clone();
            json(block(move || remote::list(&store)).await?)
        }
        "remote_upsert" => {
            let env: RemoteEnv = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || remote::upsert(&store, env)).await?)
        }
        "remote_delete" => {
            let Id { id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || remote::delete(&store, &id)).await?;
            Ok(Value::Null)
        }
        "daemon_info" => {
            let store = hosts.store.clone();
            let socks_port = hosts.socks_port;
            let mut info = block(move || {
                let mut info = machine::info(session::list_busy(&store)?.len() as u32);
                info.node_id = Some(store.with(placement::node_id)?);
                Ok(info)
            })
            .await?;
            if socks_port != 0 {
                info.socks_port = Some(socks_port);
            }
            json(info)
        }
        "machine_metrics" => {
            let proto::MachineMetricsQuery { since } = parse(params)?;
            json(machine::metrics(since))
        }
        "dir_list" => {
            let proto::DirList { path } = parse(params)?;
            json(block(move || machine::dir_list(&path)).await?)
        }
        "dir_create" => {
            let proto::DirList { path } = parse(params)?;
            json(block(move || machine::dir_create(&path)).await?)
        }
        "agent_resolve_claude" => json(block(AgentHost::resolve_claude).await?),
        "agent_resolve" => {
            let Name { name } = parse(params)?;
            json(block(move || AgentHost::resolve(&name)).await?)
        }
        "agent_installed" => {
            let Names { names } = parse(params)?;
            json(block(move || Ok::<_, String>(AgentHost::installed(names))).await?)
        }
        "provider_status" => {
            let proto::ProviderStatusRequest { refresh, providers } = parse(params)?;
            json(block(move || Ok::<_, String>(crew_core::provider_status::some(providers.as_deref(), refresh))).await?)
        }
        "provider_job_start" => {
            let request: proto::ProviderJobStart = parse(params)?;
            let jobs = hosts.provider_jobs.clone();
            json(block(move || jobs.start(request)).await?)
        }
        "provider_job_cancel" => {
            let proto::ProviderJobCancel { id } = parse(params)?;
            let jobs = hosts.provider_jobs.clone();
            json(block(move || jobs.cancel(&id)).await?)
        }
        "provider_job_list" => json(hosts.provider_jobs.list()),
        "provider_login" => {
            let proto::ProviderRef { provider, account, .. } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::agent_accounts::login_command(&store, &provider, account.as_deref())).await?)
        }
        "provider_accounts" => {
            let proto::AgentAccountsRequest { provider, refresh } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::agent_accounts::list(&store, &provider, refresh)).await?)
        }
        "provider_account_create" => {
            let proto::AgentAccountCreate { provider, same_machine } = parse(params)?;
            let here = same_machine.unwrap_or(false);
            let (store, logins) = (hosts.store.clone(), hosts.provider_logins.clone());
            json(
                block(move || {
                    let (id, dir) = crew_core::agent_accounts::begin(&provider)?;
                    logins.start_claude(Some(dir), Some(id.clone()), here).inspect_err(|_| {
                        crew_core::agent_accounts::settle(&store, &id, false);
                    })
                })
                .await?,
            )
        }
        "provider_account_rename" => {
            let proto::AgentAccountRename { provider, id, name } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::agent_accounts::rename(&store, &provider, &id, &name)).await?;
            Ok(Value::Null)
        }
        "provider_account_remove" => {
            let proto::AgentAccountRef { id } = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            block(move || {
                for workspace in crew_core::agent_accounts::remove(&store, &id)? {
                    release_claude(&store, &turns, &workspace);
                }
                Ok::<_, String>(())
            })
            .await?;
            Ok(Value::Null)
        }
        "provider_account_default" => {
            let proto::AgentAccountDefault { provider, id } = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            block(move || {
                for workspace in crew_core::agent_accounts::set_default(&store, &provider, &id)? {
                    release_claude(&store, &turns, &workspace);
                }
                Ok::<_, String>(())
            })
            .await?;
            Ok(Value::Null)
        }
        "provider_account_logout" => {
            let proto::AgentAccountRef { id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::agent_accounts::logout(&store, &id)).await?;
            Ok(Value::Null)
        }
        "workspace_account_set" => {
            let proto::WorkspaceAccountSet { workspace_id, provider, account_id } = parse(params)?;
            let store = hosts.store.clone();
            let turns = hosts.turns.clone();
            block(move || {
                crew_core::agent_accounts::set_workspace(&store, &workspace_id, &provider, account_id.as_deref())?;
                release_claude(&store, &turns, &workspace_id);
                Ok::<_, String>(())
            })
            .await?;
            Ok(Value::Null)
        }
        "provider_login_start" => {
            let proto::ProviderRef { provider, account, session_id, same_machine } = parse(params)?;
            let here = same_machine.unwrap_or(false);
            let (logins, store) = (hosts.provider_logins.clone(), hosts.store.clone());
            let flow = block(move || {
                let flow = match provider.as_str() {
                    "codex" => logins.start_codex(here),
                    "grok" => logins.start_grok(here),
                    "claude" => {
                        // From a chat: the account its workspace runs on, which may not be the default.
                        let account = match (account, &session_id) {
                            (None, Some(id)) => crew_core::session::get(&store, id.clone())?
                                .map(|session| {
                                    crew_core::agent_accounts::workspace_account(&store, &session.workspace_id, "claude")
                                })
                                .transpose()?
                                .flatten(),
                            (account, _) => account,
                        };
                        let account = account.filter(|id| id != crew_core::agent_accounts::OWN);
                        let dir = account
                            .as_deref()
                            .map(|id| crew_core::agent_accounts::account_dir(&store, id))
                            .transpose()?
                            .flatten();
                        logins.start_claude(dir, account, here)
                    }
                    _ => Err(format!("{provider} signs in through a terminal; there is no in-app flow")),
                }?;
                if let Some(id) = &session_id {
                    logins.for_session(&flow.login_id, id);
                }
                Ok::<_, String>(flow)
            })
            .await?;
            json(flow)
        }
        "provider_login_code" => {
            let proto::ProviderLoginCode { login_id, code } = parse(params)?;
            let logins = hosts.provider_logins.clone();
            block(move || logins.submit_code(&login_id, &code)).await?;
            Ok(Value::Null)
        }
        "provider_login_cancel" => {
            let proto::ProviderLoginCancel { login_id } = parse(params)?;
            json(hosts.provider_logins.cancel(&login_id))
        }
        "phone_status" | "phone_on" | "phone_off" | "phone_connect" | "phone_allow" => {
            let phone = hosts.phone.clone();
            let ask = match method {
                "phone_on" => Phone::on,
                "phone_off" => Phone::off,
                "phone_connect" => Phone::connect,
                "phone_allow" => Phone::allow,
                _ => Phone::status,
            };
            json(block(move || Ok::<_, String>(ask(&phone))).await?)
        }
        "tailscale_status" | "tailscale_install" | "tailscale_connect" | "tailscale_allow" | "tailscale_cancel" => {
            let tailscale = hosts.tailscale.clone();
            let ask = match method {
                "tailscale_install" => Tailscale::install,
                "tailscale_connect" => Tailscale::connect,
                "tailscale_allow" => Tailscale::allow,
                "tailscale_cancel" => Tailscale::cancel,
                _ => Tailscale::status,
            };
            json(block(move || Ok::<_, String>(ask(&tailscale))).await?)
        }
        "agent_models" => {
            let proto::AgentModels { provider } = parse(params)?;
            let models = match provider.as_str() {
                "claude" => block(|| Ok::<_, String>(provider_session::claude_models())).await?,
                "codex" => block(|| Ok::<_, String>(provider_session::codex_models())).await?,
                "opencode" => block(|| Ok::<_, String>(provider_session::opencode_models())).await?,
                "grok" => block(|| Ok::<_, String>(provider_session::grok_models())).await?,
                _ => Vec::new(),
            };
            json(models)
        }
        "usage_read" => {
            let p: proto::UsageRead = parse(params)?;
            let usage = hosts.turns.usage().clone();
            json(
                block(move || {
                    if p.refresh.unwrap_or(false) {
                        usage.refresh();
                    }
                    usage.snapshot()
                })
                .await?,
            )
        }
        "agent_fast_mode" => {
            let workspace = parse::<Option<proto::AgentFastMode>>(params)?.and_then(|p| p.workspace_id).unwrap_or_default();
            let store = hosts.store.clone();
            json(
                block(move || {
                    let dir = crew_core::agent_accounts::workspace_claude(&store, &workspace)?;
                    let account_id = crew_core::agent_accounts::account_of(&store, "claude", dir.as_deref())?;
                    let mode = provider_session::claude_fast_mode(dir.as_deref());
                    Ok::<_, String>(proto::AccountFastMode { account_id, mode })
                })
                .await?,
            )
        }
        "turn_start" => {
            let p: TurnStart = parse(params)?;
            let turns = hosts.turns.clone();
            let nonce = p.nonce.clone().map(|nonce| (p.session_id.clone(), nonce));
            // The window's own: a letter id is the daemon's to give.
            let start = move || turns.start_by_user(p);
            json(match nonce {
                Some((session_id, nonce)) => start_once(&hosts.sends, &hosts.store, session_id, nonce, start).await?,
                None => block(start).await?,
            })
        }
        "background_list" => {
            let SessionId { session_id } = parse(params)?;
            json(hosts.turns.background_list(&session_id))
        }
        "mcp_list" => {
            let SessionId { session_id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.mcp_list(&session_id)).await?)
        }
        "mcp_login" => {
            let proto::McpServerRequest { session_id, name } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.mcp_login(&session_id, &name)).await?)
        }
        "mcp_reconnect" => {
            let proto::McpServerRequest { session_id, name } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.mcp_reconnect(&session_id, &name)).await?)
        }
        "mcp_toggle" => {
            let proto::McpToggle { session_id, name, enabled } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.mcp_toggle(&session_id, &name, enabled)).await?)
        }
        // The servers of this daemon's own CLIs, wherever the window is.
        "provider_servers_list" => {
            let refresh = parse::<proto::ProviderServersList>(params).is_ok_and(|list| list.refresh);
            let servers = hosts.turns.provider_servers();
            if refresh {
                servers.refresh_all();
            }
            json(servers.list())
        }
        "provider_server_off" => {
            let proto::ProviderServerOff { provider, name, off } = parse(params)?;
            let servers = hosts.turns.provider_servers().clone();
            json(block(move || servers.set_off(&provider, &name, off).map(|()| servers.list())).await?)
        }
        "provider_server_remove" => {
            let proto::ProviderServerRef { provider, name } = parse(params)?;
            let servers = hosts.turns.provider_servers().clone();
            block(move || servers.remove(&provider, &name)).await?;
            Ok(Value::Null)
        }
        "provider_server_sign_in" => {
            let proto::ProviderServerRef { provider, name } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.provider_server_sign_in(&provider, &name)).await?)
        }
        "provider_server_callback" => {
            let proto::ProviderServerCallback { state, url } = parse(params)?;
            let servers = hosts.turns.provider_servers().clone();
            json(block(move || servers.callback(&state, &url).map(|()| servers.list())).await?)
        }
        "provider_server_sign_in_status" => {
            let proto::SignInCancel { state } = parse(params)?;
            json(hosts.turns.provider_servers().status(&state))
        }
        "provider_server_sign_in_cancel" => {
            let proto::SignInCancel { state } = parse(params)?;
            hosts.turns.provider_servers().cancel(&state);
            Ok(Value::Null)
        }
        "commands_list" => {
            let proto::CommandsList { session_id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.commands_list(&session_id)).await?)
        }
        "commands_reload" => {
            let proto::CommandsReload { session_id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.commands_reload(&session_id)).await?)
        }
        "session_restart" => {
            let proto::SessionRestart { session_id, force, signed_in } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || {
                if signed_in.unwrap_or(false) {
                    turns.session_signed_in(&session_id)
                } else {
                    turns.session_restart(&session_id, force.unwrap_or(false))
                }
            })
            .await?;
            Ok(Value::Null)
        }
        "background_output" => {
            let proto::BackgroundRequest { session_id, id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.background_output(&session_id, &id)).await?)
        }
        "background_stop" => {
            let proto::BackgroundRequest { session_id, id } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || turns.background_stop(&session_id, &id)).await?;
            Ok(Value::Null)
        }
        "background_clear" => {
            let proto::BackgroundClear { session_id, ids, hide } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || {
                turns.background_clear(&session_id, ids.as_deref(), hide.as_deref().unwrap_or_default());
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        "session_context" => {
            let SessionId { session_id } = parse(params)?;
            json(hosts.turns.context(&session_id))
        }
        // Paused after too many turns that only answered letters: it listens to them again.
        "session_resume" => {
            let SessionId { session_id } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || {
                turns.resume(&session_id);
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        "turn_stop" => {
            let SessionId { session_id } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || turns.stop(&session_id)).await?;
            Ok(Value::Null)
        }
        "turn_send_now" => {
            let proto::TurnSendNow { session_id, letter_id } = parse(params)?;
            let turns = hosts.turns.clone();
            json(block(move || turns.send_now(&session_id, &letter_id)).await?)
        }
        "turn_respond" => {
            let TurnRespond { session_id, request_id, decision } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || turns.respond(&session_id, request_id, decision)).await?;
            Ok(Value::Null)
        }
        "turn_answer" => {
            let TurnAnswer { session_id, request_id, answers } = parse(params)?;
            let turns = hosts.turns.clone();
            block(move || turns.answer(&session_id, request_id, answers)).await?;
            Ok(Value::Null)
        }
        "transcript_tail" => {
            let ask: TranscriptTail = parse(params)?;
            let turns = hosts.turns.clone();
            let store = hosts.store.clone();
            json(
                block(move || {
                    let mut page = turns.transcripts().light_page(&ask)?;
                    // The newest page also names the cards waiting on the user that it does not reach back to.
                    if ask.before_pos.is_none() {
                        let held: Vec<&str> =
                            page.blocks.iter().filter_map(|block| block.confirm.as_ref().map(|card| card.id.as_str())).collect();
                        let mut outside: Vec<_> = crew_core::confirmations::pending_cards(&store, &ask.session_id)?
                            .into_iter()
                            .filter(|card| card.confirm.as_ref().is_some_and(|card| !held.contains(&card.id.as_str())))
                            .collect();
                        let asked = |block: &crew_protocol::Block| block.approval.as_ref().map(|card| card.request_id);
                        let shown: Vec<_> = page.blocks.iter().filter_map(asked).collect();
                        outside.extend(
                            turns
                                .open_cards(&ask.session_id)
                                .into_iter()
                                .filter(|card| asked(card).is_some_and(|id| !shown.contains(&id))),
                        );
                        page.waiting = (!outside.is_empty()).then_some(outside);
                    }
                    Ok(page)
                })
                .await?,
            )
        }
        "messages_search" => {
            let query: SearchQuery = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || messages::search(&store, query)).await?)
        }
        "browser_history_visit" => {
            let proto::HistoryVisit { url, title, workspace_id } = parse(params)?;
            let store = hosts.store.clone();
            let now = app_state::now_millis();
            block(move || crew_core::browser::visit(&store, &url, &title, workspace_id.as_deref(), now)).await?;
            Ok(Value::Null)
        }
        "browser_history_title" => {
            let proto::HistoryTitle { url, title } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::browser::set_title(&store, &url, &title)).await?;
            Ok(Value::Null)
        }
        "browser_history_suggest" => {
            let proto::HistorySuggest { text, limit } = parse(params)?;
            let store = hosts.store.clone();
            let now = app_state::now_millis();
            json(block(move || crew_core::browser::suggest(&store, &text, limit, now)).await?)
        }
        "registry_search" => {
            let proto::RegistrySearch { text, limit } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::registry::search(&store, &text, limit)).await?)
        }
        "registry_status" => {
            let store = hosts.store.clone();
            json(block(move || crew_core::registry::status(&store)).await?)
        }
        "registry_match" => {
            let proto::RegistryMatch { urls } = parse(params)?;
            let store = hosts.store.clone();
            let found = block(move || crew_core::registry::match_urls(&store, &urls)).await?;
            json(found.into_iter().map(|(url, server)| proto::RegistryMatched { url, server }).collect::<Vec<_>>())
        }
        "link_preview" => {
            #[derive(Deserialize)]
            struct Link {
                url: String,
            }
            let Link { url } = parse(params)?;
            json(crew_core::link_preview::preview(&url).await)
        }
        "connectors_list" => {
            let store = hosts.store.clone();
            json(block(move || connectors::list(&store)).await?)
        }
        "vault_status" => json(hosts.vault.status()?),
        "vault_mint" => {
            #[derive(Deserialize)]
            struct Name {
                name: String,
            }
            let Name { name } = parse(params)?;
            json(hosts.vault.mint(&name)?)
        }
        "vault_revoke" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Machine {
                machine_id: String,
            }
            let Machine { machine_id } = parse(params)?;
            hosts.vault.revoke(&machine_id)?;
            Ok(Value::Null)
        }
        "vault_listen" => {
            #[derive(Deserialize)]
            struct Addr {
                address: String,
            }
            let Addr { address } = parse(params)?;
            hosts.vault.listen(address).await?;
            Ok(Value::Null)
        }
        "vault_unlisten" => {
            hosts.vault.unlisten()?;
            Ok(Value::Null)
        }
        "vault_join" => {
            hosts.vault.join(parse(params)?)?;
            Ok(Value::Null)
        }
        "vault_leave" => {
            hosts.vault.leave()?;
            Ok(Value::Null)
        }
        "vault_config" => json(hosts.vault.config()?),
        "vault_start" => {
            #[derive(Deserialize)]
            struct Start {
                #[serde(default)]
                config: Option<connectors::machines::Snapshot>,
            }
            let Start { config } = parse(params)?;
            hosts.vault.start(config).await?;
            Ok(Value::Null)
        }
        "vault_retire" => {
            #[derive(Deserialize)]
            struct Retire {
                revoke: bool,
            }
            let Retire { revoke } = parse(params)?;
            json(serde_json::json!({ "grants": hosts.vault.retire(revoke).await? }))
        }
        _ if method.starts_with("central_") => central::registry::dispatch(hosts, method, params).await,
        _ if method.starts_with("vault_move_") => central::moving::dispatch(hosts, method, params).await,
        "builtin_list" => json(connectors::builtin::Builtin::all().map(|b| b.listing()).collect::<Vec<_>>()),
        "connector_add" => {
            hosts.vault.owns_config()?;
            let add: proto::ConnectorAdd = parse(params)?;
            if let Some(id) = add.builtin.clone().filter(|id| !id.is_empty()) {
                let store = hosts.store.clone();
                let connector = block(move || connectors::builtin::install(&store, &id)).await?;
                hosts.connectors.notify();
                return json(connector);
            }
            let store = hosts.store.clone();
            let added = block(move || connector_to_add(&store, add)).await?;
            let store = hosts.store.clone();
            let connector = block(move || connectors::add(&store, added)).await?;
            hosts.connectors.notify();
            json(connector)
        }
        "connector_remove" => {
            hosts.vault.owns_config()?;
            let proto::ConnectorRef { connector_id } = parse(params)?;
            json(hosts.connectors.run(move |c| async move { c.remove_connector(&connector_id).await }).await?)
        }
        "connector_connect" => {
            hosts.vault.owns_config()?;
            let req: proto::ConnectorConnect = parse(params)?;
            json(hosts.connectors.run(move |c| async move { c.connect(req).await }).await?)
        }
        "connector_key_set" => {
            hosts.vault.owns_config()?;
            let req: proto::ConnectorKeySet = parse(params)?;
            json(hosts.connectors.run(move |c| async move { c.set_key(req).await }).await?)
        }
        "vault_callback" => {
            hosts.vault.owns_config()?;
            let proto::VaultCallback { state, url } = parse(params)?;
            json(hosts.connectors.run(move |c| async move { c.callback(&state, &url).await }).await?)
        }
        "sign_in_cancel" => {
            let proto::SignInCancel { state } = parse(params)?;
            hosts.connectors.cancel(&state);
            Ok(Value::Null)
        }
        "account_rename" => {
            hosts.vault.owns_config()?;
            let proto::AccountRename { account_id, label } = parse(params)?;
            let store = hosts.store.clone();
            block(move || connectors::rename(&store, &account_id, &label)).await?;
            hosts.connectors.notify();
            Ok(Value::Null)
        }
        "account_remove" => {
            hosts.vault.owns_config()?;
            let proto::AccountRef { account_id } = parse(params)?;
            json(hosts.connectors.run(move |c| async move { c.remove_account(&account_id).await }).await?)
        }
        "account_refresh" => {
            let proto::AccountRef { account_id } = parse(params)?;
            json(
                hosts
                    .connectors
                    .run(move |c| async move {
                        c.list_tools(&account_id).await?;
                        c.account(&account_id)
                    })
                    .await?,
            )
        }
        "account_workspaces_set" => {
            hosts.vault.owns_config()?;
            let proto::AccountWorkspaces { account_id, workspaces } = parse(params)?;
            let store = hosts.store.clone();
            block(move || connectors::set_workspaces(&store, &account_id, workspaces.as_deref())).await?;
            hosts.connectors.notify();
            Ok(Value::Null)
        }
        "tool_set" => {
            hosts.vault.owns_config()?;
            let proto::ToolSet { account_id, tool, on } = parse(params)?;
            let store = hosts.store.clone();
            block(move || connectors::set_tool(&store, &account_id, &tool, on)).await?;
            hosts.connectors.notify();
            Ok(Value::Null)
        }
        "browser_history_list" => {
            let proto::HistoryList { text, before, limit } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::browser::list(&store, text.as_deref(), before, limit)).await?)
        }
        "browser_history_delete" => {
            let proto::UrlKey { url_key } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::browser::delete(&store, &url_key)).await?;
            Ok(Value::Null)
        }
        "browser_history_clear" => {
            let proto::HistoryClear { since } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::browser::clear(&store, since)).await?;
            Ok(Value::Null)
        }
        "browser_page_save" => {
            let proto::PageSave { page_id, entries_json, active_index } = parse(params)?;
            let store = hosts.store.clone();
            let now = app_state::now_millis();
            block(move || crew_core::browser::page_save(&store, &page_id, &entries_json, active_index, now)).await?;
            Ok(Value::Null)
        }
        "browser_page_get" => {
            let proto::PageId { page_id } = parse(params)?;
            let store = hosts.store.clone();
            json(block(move || crew_core::browser::page_get(&store, &page_id)).await?)
        }
        "browser_page_delete" => {
            let proto::PageId { page_id } = parse(params)?;
            let store = hosts.store.clone();
            block(move || crew_core::browser::page_delete(&store, &page_id)).await?;
            Ok(Value::Null)
        }
        // "Quit Crew and Stop Everything". Answered before the daemon goes, so
        // the window hears it was heard.
        "daemon_shutdown" => {
            tracing::info!(target: "daemon", via = "window", "daemon.shutdown_requested");
            let _ = hosts.exit.send(());
            Ok(Value::Null)
        }
        "browser_leases_list" => json(hosts.browser.leases().list(app_state::now_millis())),
        // The user takes a tab back from the agent driving it.
        "browser_lease_release" | "browser_tab_stop" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            hosts.browser.stop_tab(&tab);
            Ok(Value::Null)
        }
        // The user drives a tab an agent holds; the agent waits, reading only.
        "browser_tab_take_control" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            json(hosts.browser.leases().take_control(&tab, app_state::now_millis()))
        }
        "browser_tab_hand_back" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            json(hosts.browser.leases().hand_back(&tab, app_state::now_millis()))
        }
        "browser_access_list" => json(hosts.browser.access().list()),
        // The agents' own browser, which only the daemon shows: its tabs, a
        // look at one, and the user stopping it or taking a page.
        "agent_browser_tabs" => json(hosts.browser.own().listing()),
        "agent_browser_preview" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            let browser = hosts.browser.clone();
            json(block(move || browser.own().preview(&tab)).await?)
        }
        "agent_browser_close" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            let browser = hosts.browser.clone();
            block(move || browser.close_own_for_user(&tab)).await?;
            Ok(Value::Null)
        }
        "agent_browser_close_session" => {
            let proto::SessionId { session_id } = parse(params)?;
            let browser = hosts.browser.clone();
            json(block(move || Ok(browser.close_session_own_for_user(&session_id))).await?)
        }
        "agent_browser_show" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            let browser = hosts.browser.clone();
            block(move || browser.show_tab_for_user(&tab)).await
        }
        "browser_access_answer" => {
            let proto::BrowserAccessAnswer { request_id, allow } = parse(params)?;
            hosts.browser.access().answer(&request_id, allow)?;
            Ok(Value::Null)
        }
        "browser_grant_revoke" => {
            let proto::BrowserGrantRevoke { session_id } = parse(params)?;
            hosts.browser.revoke(&session_id);
            Ok(Value::Null)
        }
        // The user closed a tab: no agent's next call may bring it back.
        "browser_tab_closed" => {
            let proto::BrowserTabArg { tab, .. } = parse(params)?;
            hosts.browser.tab_closed(&tab);
            Ok(Value::Null)
        }
        "browser_tool" => {
            let proto::BrowserToolRun { workspace_id, tool, args } = parse(params)?;
            let browser = hosts.browser.clone();
            block(move || browser.call(&workspace_id, &Holder::user(), &tool, &args)).await
        }
        "browser_cookie_sources" => json(block(|| Ok(crew_core::cookie_import::sources())).await?),
        "browser_cookies_read" => {
            let proto::CookieSourceId { source_id } = parse(params)?;
            json(block(move || crew_core::cookie_import::read(&source_id)).await?)
        }
        method if method.starts_with("process_") => process_rpc(hosts, method, params).await,
        _ => Err(format!("Unknown method: {method}")),
    }
}

/// The window's side of the process manager. It is the user at the keyboard:
/// `created_by` stays empty.
async fn process_rpc(hosts: &Hosts, method: &str, params: Value) -> Result<Value, String> {
    let host = hosts.processes.clone();
    match method {
        "process_list" => {
            let WorkspaceId { workspace_id } = parse(params)?;
            json(block(move || host.list(&workspace_id)).await?)
        }
        "process_create" => {
            let proto::ProcessCreate { workspace_id, name, command, cwd, env, auto_restart } = parse(params)?;
            let spec =
                proto::ProcessSpec { name, command, cwd: cwd.unwrap_or_default(), env: env.unwrap_or_default(), auto_restart };
            json(block(move || host.create(&workspace_id, spec, None)).await?)
        }
        "process_update" => {
            let proto::ProcessUpdate { workspace_id, id, name, command, cwd, env, auto_restart } = parse(params)?;
            let patch = ProcessPatch { name, command, cwd, env, auto_restart };
            json(block(move || host.update(&workspace_id, &id, patch)).await?)
        }
        "process_reorder" => {
            let proto::ProcessReorder { workspace_id, ids } = parse(params)?;
            block(move || host.reorder(&workspace_id, &ids)).await?;
            Ok(Value::Null)
        }
        "process_log_tail" => {
            let proto::ProcessLogTail { workspace_id, id, worktree, max_bytes } = parse(params)?;
            json(block(move || host.log_tail_raw(&workspace_id, &id, worktree.as_deref(), max_bytes)).await?)
        }
        // The window is the user: what it starts, nobody's session started.
        "process_start" | "process_restart" => {
            let proto::ProcessStart { workspace_id, id, worktree, env } = parse(params)?;
            let request = RunRequest { worktree, env, started_by: None };
            let restart = method == "process_restart";
            block(move || {
                json(if restart { host.restart(&workspace_id, &id, request)? } else { host.start(&workspace_id, &id, request)? })
            })
            .await
        }
        _ => {
            let proto::ProcessRef { workspace_id, id, worktree } = parse(params)?;
            let method = method.to_string();
            block(move || match method.as_str() {
                "process_delete" => host.delete(&workspace_id, &id).map(|()| Value::Null),
                "process_stop" => json(host.stop(&workspace_id, &id, worktree.as_deref())?),
                "process_pause" => json(host.pause(&workspace_id, &id, worktree.as_deref())?),
                "process_resume" => json(host.resume(&workspace_id, &id, worktree.as_deref())?),
                other => Err(format!("Unknown method: {other}")),
            })
            .await
        }
    }
}

/// What a connector is installed with: the registry's row for a registry
/// name, or a URL the user typed, checked before anything is fetched from it.
fn connector_to_add(store: &Store, add: proto::ConnectorAdd) -> Result<connectors::NewConnector, String> {
    if let Some(name) = add.registry_name.filter(|n| !n.is_empty()) {
        let known = crew_core::registry::server(store, &name)?;
        let server = known.or(add.server.filter(|s| s.name == name)).ok_or_else(|| format!("{name} is not in the registry"))?;
        crew_core::connectors::net::check_url(&server.remote_url)?;
        return Ok(connectors::NewConnector {
            name: registry_display_name(&server),
            registry_name: Some(server.name),
            url: server.remote_url,
            icon_url: server.icon_url,
            description: server.description,
            publisher: server.publisher,
        });
    }
    let url = add.url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()).ok_or("Give a registry server or a URL")?;
    let parsed = crew_core::connectors::net::check_url(&url)?;
    let host = parsed.host_str().unwrap_or_default().to_string();
    Ok(connectors::NewConnector {
        name: add.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| host.clone()),
        registry_name: None,
        url,
        icon_url: None,
        description: String::new(),
        publisher: host,
    })
}

/// "Notion" for `com.notion/mcp` titled "Notion MCP": the title without the
/// protocol's name, else the namespace's own word.
fn registry_display_name(server: &proto::RegistryServer) -> String {
    let title = server.title.as_deref().map(|t| {
        let t = t.trim();
        let lower = t.to_ascii_lowercase();
        let cut = ["mcp server", "mcp"].iter().find_map(|suffix| lower.ends_with(suffix).then(|| t.len() - suffix.len()));
        t[..cut.unwrap_or(t.len())].trim().to_string()
    });
    if let Some(title) = title.filter(|t| !t.is_empty()) {
        return title;
    }
    let (namespace, slug) = server.name.split_once('/').unwrap_or((&server.name, ""));
    let word = match namespace.strip_prefix("io.github.") {
        Some(_) => slug.trim_start_matches("mcp-").trim_end_matches("-server").trim_end_matches("-mcp").to_string(),
        None => namespace.split('.').nth(1).unwrap_or(slug).to_string(),
    };
    let mut chars = word.chars();
    chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or(word)
}

fn parse<T: for<'de> Deserialize<'de>>(params: Value) -> Result<T, String> {
    serde_json::from_value(params).map_err(|e| e.to_string())
}

fn encode(value: &impl serde::Serialize) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| r#"{"id":0,"ok":false,"error":"encode"}"#.into())
}

pub fn random_token() -> String {
    let mut bytes = [0u8; 16];
    rand::fill(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Lets go of the Claude processes a workspace keeps between turns, so the
/// next turn starts on the account it runs on now. One mid-turn finishes on
/// the account it started with.
fn release_claude(store: &crew_core::store::Store, turns: &crew_core::turns::TurnHost, workspace_id: &str) {
    let Ok(sessions) = session::list(store, workspace_id.to_string()) else { return };
    for session in sessions.iter().filter(|session| session.provider == "claude") {
        if !turns.is_running(&session.id) {
            turns.release(&session.id);
        }
    }
}

/// What a repo source would be added as: an address to clone or a folder to link, not both.
fn inspect(source: &RepoSource) -> Result<placement::Inspected, String> {
    match (source.url.as_deref(), source.path.as_deref()) {
        (Some(url), None) => placement::inspect_url(url),
        (None, Some(path)) => placement::inspect_folder(path),
        _ => Err("Give an address or a folder".into()),
    }
}

fn add_repo(store: &Store, workspace_id: &str, source: &RepoSource) -> Result<placement::Repo, String> {
    match (source.url.as_deref(), source.path.as_deref()) {
        (Some(url), None) => placement::add_clone(store, workspace_id, url),
        (None, Some(path)) => placement::link(store, workspace_id, path),
        _ => Err("Give an address or a folder".into()),
    }
}

/// Clones on a thread of its own: git takes as long as it takes, and the
/// window hears how it went from `workspace-changed`.
/// `status`, after the clones of github.com that ask an older GitHub CLI
/// path were pointed at the one it found ready, if that one changed
/// (`placement::renew_helpers_if_moved`).
fn renewing(store: &Store, status: crew_protocol::GithubStatus) -> crew_protocol::GithubStatus {
    if status.state == "ready" {
        placement::renew_helpers_if_moved(store);
    }
    status
}

fn start_clone(store: Store, workspace_id: String, key: String) {
    std::thread::spawn(move || {
        if let Err(error) = placement::clone(&store, &workspace_id, &key) {
            tracing::warn!(workspace_id = %workspace_id, error = %error, "placement.clone_failed");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crew_core::store::Store;
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::WebSocketStream;

    pub(crate) type Ws = WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

    pub(crate) fn test_dir(name: &str) -> std::path::PathBuf {
        let dir = crew_core::test_dir::root().join(format!("crewd-{name}-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        dir
    }

    /// A window from before accounts had their own fast mode asks with no
    /// params, and reads the answer as it did.
    #[test]
    fn a_fast_mode_is_asked_for_with_a_workspace_or_with_nothing() {
        let workspace = |params| parse::<Option<proto::AgentFastMode>>(params).unwrap().and_then(|p| p.workspace_id);
        assert_eq!(workspace(Value::Null), None);
        assert_eq!(workspace(serde_json::json!({})), None);
        assert_eq!(workspace(serde_json::json!({ "workspaceId": "w" })).as_deref(), Some("w"));
        let mode = proto::FastMode { availability: proto::FastModeAvailability::Available, reason: None };
        let answer = serde_json::to_value(proto::AccountFastMode { account_id: "own".into(), mode }).unwrap();
        assert_eq!(answer, serde_json::json!({ "accountId": "own", "availability": "available" }));
    }

    fn test_serve(dir: &std::path::Path) -> Handle {
        test_serve_bridged(dir).0
    }

    /// The trace of this test binary, to files and to memory ([`crew_core::trace::capture`]):
    /// a process has one subscriber, so every test that wants a line shares this one.
    /// The directory holding the files is returned.
    pub(crate) fn traced() -> &'static std::path::Path {
        static DIR: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();
        DIR.get_or_init(|| {
            let dir = crew_core::test_dir::shared("crewd-trace-shared");
            std::fs::create_dir_all(&dir).expect("dir");
            std::env::set_var("CREW_TRACE", "trace");
            trace::init(&dir).expect("trace");
            dir
        })
    }

    /// The bridge too, for a test that has to hold a session's token. Nothing
    /// hands one out over the wire: it is minted when a turn starts, and a test
    /// that never runs a turn has to ask the bridge itself.
    pub(crate) fn test_serve_bridged(dir: &std::path::Path) -> (Handle, Bridge) {
        let bridge = Bridge::start(dir.to_path_buf()).expect("bridge");
        let pty = PtyHost::new();
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let handle = serve(Config {
            processes: ProcessHost::new(store.clone(), pty.clone(), dir),
            pty,
            store,
            agents: AgentHost::new(),
            bridge: bridge.clone(),
            vault: None,
        })
        .expect("serve");
        (handle, bridge)
    }

    pub(crate) async fn connect_authed(handle: &Handle) -> Ws {
        let (mut ws, _) = connect_async(handle.url()).await.expect("connect");
        ws.send(Message::Text(serde_json::to_string(&Auth { auth: handle.token().to_string() }).unwrap().into()))
            .await
            .expect("auth");
        ws
    }

    fn spawn_req(id: u32, pty: &str) -> Request {
        Request {
            id,
            method: "pty_spawn".into(),
            params: serde_json::to_value(PtySpawn {
                id: pty.into(),
                cwd: std::env::temp_dir().to_string_lossy().into_owned(),
                command: vec!["/bin/sh".into()],
                cols: 80,
                rows: 24,
                reuse: None,
                dark: None,
                anywhere: None,
                workspace_id: None,
            })
            .unwrap(),
        }
    }

    async fn send_json(ws: &mut Ws, value: &impl serde::Serialize) {
        ws.send(Message::Text(serde_json::to_string(value).unwrap().into())).await.expect("send");
    }

    fn fill(hub: &Hub, id: u64, count: usize) {
        for _ in 0..count {
            hub.send(id, Outgoing::Pong(Vec::new()));
        }
    }

    fn subscribed(hub: &Hub, id: u64) -> bool {
        hub.clients.lock().unwrap().contains_key(&id)
    }

    /// A window that stops reading, a Mac that sleeps, never parks a worker:
    /// enough of them waiting on it froze the daemon for good.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_client_behind_is_dropped_without_parking_the_runtime() {
        let hub = Hub::new();
        let (id, _rx) = hub.subscribe();
        fill(&hub, id, OUT_ROOM);
        let started = Instant::now();
        hub.send(id, Outgoing::Pong(Vec::new()));
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(!subscribed(&hub, id));
    }

    /// An agent streaming faster than a remote window reads keeps the queue at
    /// its share; the reply to the window's next call still goes through, it
    /// does not drop the window, which then flashed "offline" as it reconnected.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_reply_to_a_client_a_reader_keeps_busy_is_queued() {
        let hub = Arc::new(Hub::new());
        let (id, _rx) = hub.subscribe();
        let reader = hub.clone();
        thread::spawn(move || fill(&reader, id, OUT_CAP)).join().unwrap();
        hub.send(id, Outgoing::Pong(Vec::new()));
        assert!(subscribed(&hub, id));
    }

    /// A terminal's reader waits for the window to catch up rather than drop it.
    #[test]
    fn a_reader_thread_waits_for_a_client_behind_to_catch_up() {
        let hub = Hub::new();
        let (id, mut rx) = hub.subscribe();
        fill(&hub, id, OUT_CAP);
        let reader = thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            rx.blocking_recv();
            rx
        });
        hub.send(id, Outgoing::Pong(Vec::new()));
        assert!(subscribed(&hub, id));
        drop(reader.join());
    }

    /// A copy cut short by the last crewd is marked failed before any request
    /// is taken: a retry sent the moment the window connects finds it so.
    #[tokio::test]
    async fn a_copy_cut_short_is_settled_before_the_first_request() {
        let dir = test_dir("ensure-first");
        {
            let store = Store::open(dir.join("crew.sqlite3")).expect("store");
            let workspace = crew_core::workspace::create_new(&store, "Cut short".into()).expect("workspace");
            placement::add_clone(&store, &workspace.id, "https://example.invalid/acme/cut.git").expect("clone row");
        }
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let (id, key): (String, String) = store
            .with(|conn| {
                conn.query_row("SELECT workspace_id, key FROM placement_repos", [], |row| Ok((row.get(0)?, row.get(1)?)))
            })
            .expect("row");
        drop(store);
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let retry = Request { id: 1, method: "workspace_repo_retry".into(), params: serde_json::json!({ "id": id, "key": key }) };
        send_json(&mut ws, &retry).await;
        let answer = wait_response(&mut ws, 1).await;
        assert!(answer.error.is_none(), "{:?}", answer.error);
    }

    #[tokio::test]
    async fn pty_echoes_hi_over_the_stream() {
        let dir = test_dir("pty");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        send_json(&mut ws, &spawn_req(1, "t")).await;

        let stream_id = wait_response(&mut ws, 1).await.result.and_then(|v| v.as_u64()).expect("stream") as u32;
        let attached = attach_pty(&mut ws, 2, "t", 0).await;
        assert_eq!(attached.start, 0);
        let mut frame = Vec::from(stream_id.to_le_bytes());
        frame.extend_from_slice(b"echo hi\n");
        ws.send(Message::Binary(frame.into())).await.expect("write");

        let output = wait_bytes(&mut ws, b"hi").await;
        assert!(output.windows(2).any(|w| w == b"hi"), "output: {output:?}");
        handle.shutdown();
    }

    fn upload_piece(req_id: u32, id: &str, offset: u64, bytes: &[u8]) -> Message {
        let mut frame = Vec::from(UPLOAD_STREAM.to_le_bytes());
        frame.extend_from_slice(&req_id.to_le_bytes());
        frame.extend_from_slice(&offset.to_le_bytes());
        frame.push(id.len() as u8);
        frame.extend_from_slice(id.as_bytes());
        frame.extend_from_slice(bytes);
        Message::Binary(frame.into())
    }

    /// Pieces sent side by side land where they belong whatever order they
    /// arrive in, and one sent twice changes nothing.
    #[tokio::test]
    async fn an_upload_in_binary_pieces_lands_whole() {
        let dir = test_dir("upload-pieces");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let id = format!("t-pieces-{}", std::process::id());
        let begin = Request { id: 1, method: "upload_begin".into(), params: serde_json::json!({ "id": id }) };
        send_json(&mut ws, &begin).await;
        assert!(wait_response(&mut ws, 1).await.error.is_none());

        ws.send(upload_piece(4, &id, 8, b"ces!")).await.unwrap();
        ws.send(upload_piece(3, &id, 4, b" pie")).await.unwrap();
        ws.send(upload_piece(2, &id, 0, b"all ")).await.unwrap();
        ws.send(upload_piece(5, &id, 4, b" pie")).await.unwrap();
        // Their answers come in whatever order the writes end.
        let mut waiting = vec![2, 3, 4, 5];
        while !waiting.is_empty() {
            let answer = wait_one_of(&mut ws, &waiting).await;
            assert!(answer.error.is_none(), "piece {}: {:?}", answer.id, answer.error);
            waiting.retain(|id| *id != answer.id);
        }

        let finish = |req_id: u32, size: u64| {
            let params = serde_json::json!({ "id": id, "extension": "txt", "size": size });
            Request { id: req_id, method: "upload_finish".into(), params }
        };
        send_json(&mut ws, &finish(6, 13)).await;
        assert_eq!(wait_response(&mut ws, 6).await.error.as_deref(), Some("Upload is incomplete: 12 of 13 bytes arrived"));
        send_json(&mut ws, &finish(7, 12)).await;
        let path = wait_response(&mut ws, 7).await.result.and_then(|v| v.as_str().map(String::from)).expect("path");
        assert_eq!(std::fs::read(&path).unwrap(), b"all  pieces!");
        let _ = std::fs::remove_file(&path);
        handle.shutdown();
    }

    /// Stream id 0 is an upload's: it is answered as a call and never written
    /// to a terminal, which would answer with a `pty-error`.
    #[tokio::test]
    async fn a_frame_on_stream_zero_never_reaches_a_terminal() {
        let dir = test_dir("upload-stream");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        ws.send(Message::Binary(Vec::from([0u8; 6]).into())).await.unwrap();
        let mut short = Vec::from([0u8; 4]);
        short.extend_from_slice(&9u32.to_le_bytes());
        ws.send(Message::Binary(short.into())).await.unwrap();
        ws.send(upload_piece(10, "never-begun", 0, b"echo hi\n")).await.unwrap();
        for _ in 0..2 {
            let answer = wait_one_of(&mut ws, &[9, 10]).await;
            let want = if answer.id == 9 { "Upload piece is too short" } else { "Upload was not started" };
            assert_eq!(answer.error.as_deref(), Some(want));
        }

        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(300);
        while let Ok(Some(Ok(msg))) = tokio::time::timeout_at(deadline, ws.next()).await {
            if let Message::Text(text) = msg {
                assert!(!text.contains("pty-error"), "reached a terminal: {text}");
            }
        }
        handle.shutdown();
    }

    /// A window watching one terminal gets that terminal's frames and no
    /// other's: bytes from a stream it has not attached would be painted as
    /// the start of that stream once it did.
    #[tokio::test(flavor = "multi_thread")]
    async fn pty_frames_go_only_to_clients_attached_to_that_stream() {
        let dir = test_dir("pty-route");
        let handle = test_serve(&dir);
        let mut quiet = connect_authed(&handle).await;
        send_json(&mut quiet, &spawn_req(1, "mine")).await;
        let mine = wait_response(&mut quiet, 1).await.result.and_then(|v| v.as_u64()).expect("stream") as u32;
        attach_pty(&mut quiet, 2, "mine", 0).await;

        let mut busy = connect_authed(&handle).await;
        send_json(&mut busy, &spawn_req(1, "theirs")).await;
        let theirs = wait_response(&mut busy, 1).await.result.and_then(|v| v.as_u64()).expect("stream") as u32;
        attach_pty(&mut busy, 2, "theirs", 0).await;
        let mut frame = Vec::from(theirs.to_le_bytes());
        frame.extend_from_slice(b"echo from-theirs\n");
        busy.send(Message::Binary(frame.into())).await.expect("write");
        wait_bytes(&mut busy, b"from-theirs").await;

        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(500);
        while let Ok(Some(Ok(msg))) = tokio::time::timeout_at(deadline, quiet.next()).await {
            if let Message::Binary(bytes) = msg {
                let stream = u32::from_le_bytes(bytes[..4].try_into().unwrap());
                assert_eq!(stream, mine, "a frame of a stream this client never attached");
            }
        }
        handle.shutdown();
    }

    /// A window that remounts a terminal sends kill and spawn back to back
    /// without waiting; the new process has to survive the kill sent before it.
    #[tokio::test]
    async fn a_respawn_sent_right_after_a_kill_survives_it() {
        let dir = test_dir("respawn-order");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        for round in 0..20u32 {
            let pty = format!("t{round}");
            let req = round * 10;
            send_json(&mut ws, &spawn_req(req + 1, &pty)).await;
            send_json(&mut ws, &Request { id: req + 2, method: "pty_kill".into(), params: serde_json::json!({ "id": pty }) })
                .await;
            send_json(&mut ws, &spawn_req(req + 3, &pty)).await;
            let respawn = wait_response(&mut ws, req + 3).await;
            assert!(respawn.ok, "{}", respawn.error.unwrap_or_default());
            let attach =
                Request { id: req + 4, method: "pty_attach".into(), params: serde_json::json!({ "id": pty, "from": 0 }) };
            send_json(&mut ws, &attach).await;
            let attached = wait_response(&mut ws, req + 4).await;
            assert!(attached.ok, "round {round}: the respawned terminal is gone: {}", attached.error.unwrap_or_default());
        }
        handle.shutdown();
    }

    /// A window away when a terminal finished hears how, and one it never had is an error.
    #[tokio::test]
    async fn the_running_terminals_can_be_listed_and_asked_what_they_run() {
        let dir = test_dir("pty-list");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let spawn = serde_json::json!({ "id": "t", "cwd": dir.to_string_lossy(), "command": ["/bin/sh", "-c", "sleep 30"],
            "cols": 80, "rows": 24, "workspaceId": "w1" });
        rpc(&mut ws, 2, "pty_spawn", spawn).await;
        let listed = rpc(&mut ws, 3, "pty_list", serde_json::json!({})).await.result.expect("list");
        assert_eq!((listed[0]["id"].as_str(), listed[0]["workspaceId"].as_str()), (Some("t"), Some("w1")), "{listed}");
        assert!(listed[0]["unattendedSince"].is_i64() && listed[0]["startedAt"].is_i64(), "{listed}");
        let info = rpc(&mut ws, 4, "pty_info", serde_json::json!({ "id": "t" })).await.result.expect("info");
        assert!(info["folder"].is_string() && info["busy"].is_boolean(), "{info}");
        let gone = rpc(&mut ws, 5, "pty_info", serde_json::json!({ "id": "none" })).await;
        assert!(!gone.ok);
        rpc(&mut ws, 6, "pty_kill", serde_json::json!({ "id": "t" })).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pty_attach_says_a_terminal_ended_while_nobody_listened() {
        let dir = test_dir("pty-ended");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        send_json(&mut ws, &spawn_req(1, "t")).await;
        wait_response(&mut ws, 1).await;
        rpc(&mut ws, 2, "pty_write", serde_json::json!({ "id": "t", "data": "exit 4\n" })).await;
        drop(ws);

        let mut back = connect_authed(&handle).await;
        let mut ended = None;
        for id in 1..200 {
            ended = attach_pty(&mut back, id, "t", 7).await.ended;
            if ended.is_some() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert_eq!(ended.expect("it ended").code, Some(4));
        let never = rpc(&mut back, 900, "pty_attach", serde_json::json!({ "id": "never", "from": 0 })).await;
        assert_eq!(never.error.as_deref(), Some("Terminal is not running"));
        handle.shutdown();
    }

    #[tokio::test]
    async fn slow_rpc_does_not_delay_pty_ack() {
        let dir = test_dir("slow-rpc");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        send_json(&mut ws, &spawn_req(1, "t")).await;
        let spawn = wait_response(&mut ws, 1).await;
        assert!(spawn.ok, "{}", spawn.error.unwrap_or_default());

        let fifo = dir.join("block");
        assert!(std::process::Command::new("mkfifo").arg(&fifo).status().expect("mkfifo").success());

        send_json(&mut ws, &Request { id: 2, method: "read_text_file".into(), params: serde_json::json!({ "path": fifo }) })
            .await;
        send_json(
            &mut ws,
            &Request { id: 3, method: "pty_ack".into(), params: serde_json::json!({ "id": "t", "processed": 0 }) },
        )
        .await;

        let first = wait_one_of(&mut ws, &[2, 3]).await;
        assert_eq!(first.id, 3, "pty_ack must finish while read_text_file is blocked");
        assert!(first.ok, "{}", first.error.unwrap_or_default());

        std::fs::write(&fifo, "ok").expect("unblock");
        let slow = wait_response(&mut ws, 2).await;
        assert!(slow.ok, "{}", slow.error.unwrap_or_default());
        handle.shutdown();
    }

    #[tokio::test]
    async fn ping_is_answered_with_a_pong() {
        let dir = test_dir("ping");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        ws.send(Message::Ping(b"crew".to_vec().into())).await.expect("ping");
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(2);
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("pong timeout").expect("closed").expect("ws");
            if let Message::Pong(payload) = msg {
                assert_eq!(payload.as_ref(), b"crew");
                handle.shutdown();
                return;
            }
        }
    }

    #[tokio::test]
    async fn pty_attach_after_wrap_keeps_flow_control() {
        let dir = test_dir("pty-wrap");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        send_json(
            &mut ws,
            &Request {
                id: 1,
                method: "pty_spawn".into(),
                params: serde_json::to_value(PtySpawn {
                    id: "t".into(),
                    cwd: std::env::temp_dir().to_string_lossy().into_owned(),
                    command: vec!["/usr/bin/yes".into()],
                    cols: 80,
                    rows: 24,
                    reuse: None,
                    dark: None,
                    anywhere: None,
                    workspace_id: None,
                })
                .unwrap(),
            },
        )
        .await;
        let spawn = wait_response(&mut ws, 1).await;
        assert!(spawn.ok, "{}", spawn.error.unwrap_or_default());
        attach_pty(&mut ws, 2, "t", 0).await;
        drain_and_ack(&mut ws, "t", 10, 300 * 1024).await;
        drop(ws);
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;

        let mut ws = connect_authed(&handle).await;
        let attached = attach_pty(&mut ws, 1, "t", 1000).await;
        assert!(attached.start > 1000, "start={} from=1000", attached.start);
        assert!(attached.emitted >= attached.start);

        let replay = next_binary(&mut ws).await;
        assert_eq!(replay.len() as u64, attached.emitted - attached.start);

        // Acking what it is sent, as xterm does, the window gets more: the
        // reader refills. What was flushed as the attach ran is acked too.
        let mut processed = attached.start + replay.len() as u64;
        let mut refilled = 0u64;
        let mut req = 2;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        while refilled < 128 * 1024 {
            send_json(
                &mut ws,
                &Request { id: req, method: "pty_ack".into(), params: serde_json::json!({ "id": "t", "processed": processed }) },
            )
            .await;
            req += 1;
            let msg = tokio::time::timeout_at(deadline, ws.next())
                .await
                .expect("reader did not refill the window")
                .expect("closed")
                .expect("ws");
            if let Message::Binary(bytes) = msg {
                let n = bytes.len().saturating_sub(4) as u64;
                refilled += n;
                processed += n;
            }
        }

        // And once it stops acking, it is held to the window again.
        let extra = collect_bytes(&mut ws, std::time::Duration::from_secs(1)).await;
        assert!(extra <= 256 * 1024 + 64 * 1024, "flow control disabled: extra={extra}");
        handle.shutdown();
    }

    // The window closes, or its Mac sleeps, while a CLI works: the CLI goes on
    // instead of stopping at the credit that window will never give.
    #[tokio::test]
    async fn a_terminal_runs_on_once_its_window_is_gone() {
        let dir = test_dir("pty-unwatched");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let params = serde_json::to_value(PtySpawn {
            id: "t".into(),
            cwd: std::env::temp_dir().to_string_lossy().into_owned(),
            command: vec!["/usr/bin/yes".into()],
            cols: 80,
            rows: 24,
            reuse: None,
            dark: None,
            anywhere: None,
            workspace_id: None,
        })
        .unwrap();
        let spawn = rpc(&mut ws, 1, "pty_spawn", params).await;
        assert!(spawn.ok, "{}", spawn.error.unwrap_or_default());
        // Watched and never acked: held at the window's limit.
        attach_pty(&mut ws, 2, "t", 0).await;
        tokio::time::sleep(std::time::Duration::from_millis(600)).await;
        drop(ws);
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;

        let mut ws = connect_authed(&handle).await;
        let attached = attach_pty(&mut ws, 1, "t", 0).await;
        assert!(attached.emitted > 1024 * 1024, "the terminal stopped once its window went: emitted={}", attached.emitted);
        handle.shutdown();
    }

    #[tokio::test]
    async fn pty_attach_during_flood_is_ordered() {
        let dir = test_dir("pty-live-attach");
        let handle = test_serve(&dir);
        let mut producer = connect_authed(&handle).await;
        send_json(
            &mut producer,
            &Request {
                id: 1,
                method: "pty_spawn".into(),
                params: serde_json::to_value(PtySpawn {
                    id: "t".into(),
                    cwd: std::env::temp_dir().to_string_lossy().into_owned(),
                    command: vec![
                        "/usr/bin/python3".into(),
                        "-c".into(),
                        "import sys\ni=0\nwhile True:\n    sys.stdout.buffer.write(bytes([48+(i%10)])); i+=1\n    if i&4095==0: sys.stdout.flush()".into(),
                    ],
                    cols: 80,
                    rows: 24,
                    reuse: None,
                    dark: None,
                    anywhere: None,
                    workspace_id: None,
                })
                .unwrap(),
            },
        )
        .await;
        let spawn = wait_response(&mut producer, 1).await;
        assert!(spawn.ok, "{}", spawn.error.unwrap_or_default());
        attach_pty(&mut producer, 2, "t", 0).await;
        let producer_ack = tokio::spawn(async move {
            ack_forever(&mut producer, "t", 100).await;
        });
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;

        let mut ws = connect_authed(&handle).await;
        let attached = attach_pty(&mut ws, 1, "t", 0).await;
        let mut bytes = Vec::new();
        let mut processed = attached.start;
        let mut req = 2u32;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        while bytes.len() < 64 * 1024 {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("counter timeout").expect("closed").expect("ws");
            if let Message::Binary(frame) = msg {
                if frame.len() >= 4 {
                    let chunk = &frame[4..];
                    bytes.extend_from_slice(chunk);
                    processed += chunk.len() as u64;
                    req += 1;
                    send_json(
                        &mut ws,
                        &Request {
                            id: req,
                            method: "pty_ack".into(),
                            params: serde_json::json!({ "id": "t", "processed": processed }),
                        },
                    )
                    .await;
                }
            }
        }
        assert_digit_run(&bytes);
        handle.shutdown();
        drop(producer_ack);
    }

    /// opencode's server, as the real `crewd --mcp --defer-tools` process speaks it over a real
    /// bridge: the first list is a core and the search, a search from a bound session answers
    /// what it loaded and owes the client a `list_changed`, and the next list has those tools.
    #[tokio::test]
    async fn opencodes_server_lists_a_core_and_loads_the_rest_on_a_search() {
        use std::io::{BufRead, BufReader, Write};
        let dir = test_dir("opencode-defer");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let (_workspace, bot, _terminal) = seed_terminal(&mut ws, dir.to_str().unwrap()).await;
        let run = bridge.opencode().start_run();
        bridge.opencode().bind(&run.run_id, "ses_1", &bot).expect("bind");
        let info = bridge.info().expect("info");
        // The binary this package builds, in a folder above the test's own.
        let test = std::env::current_exe().expect("exe");
        let exe = test.ancestors().map(|dir| dir.join("crewd")).find(|file| file.is_file()).expect("crewd is built");
        let (socket, token) = (info.socket_path.clone(), run.host_token.clone());
        let lines = tokio::task::spawn_blocking(move || {
            let mut shim = std::process::Command::new(exe)
                .args(["--mcp", "--defer-tools"])
                .env("CREW_SOCKET", socket)
                .env("CREW_TOKEN", token)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .expect("spawn crewd --mcp");
            let mut stdin = shim.stdin.take().expect("stdin");
            let mut out = BufReader::new(shim.stdout.take().expect("stdout"));
            let mut ask = |request: serde_json::Value, replies: usize| -> Vec<serde_json::Value> {
                writeln!(stdin, "{request}").expect("write");
                (0..replies)
                    .map(|_| {
                        let mut line = String::new();
                        out.read_line(&mut line).expect("read");
                        serde_json::from_str(line.trim()).unwrap_or_else(|_| panic!("not JSON: {line:?}"))
                    })
                    .collect()
            };
            let mut all = Vec::new();
            all.extend(ask(serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }), 1));
            all.extend(ask(serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }), 1));
            // The answer, then the notice behind it.
            all.extend(ask(
                serde_json::json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                    "params": { "name": "tool_search", "arguments": { "query": "open a browser tab" }, "_meta": { "ai.opencode/sessionID": "ses_1" } } }),
                2,
            ));
            all.extend(ask(serde_json::json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/list" }), 1));
            drop(stdin);
            let _ = shim.wait();
            all
        })
        .await
        .expect("shim");
        let names = |reply: &serde_json::Value| -> Vec<String> {
            reply["result"]["tools"]
                .as_array()
                .expect("tools")
                .iter()
                .filter_map(|tool| tool["name"].as_str())
                .map(str::to_string)
                .collect()
        };
        assert_eq!(lines[0]["result"]["capabilities"]["tools"]["listChanged"], true, "{}", lines[0]);
        let first = names(&lines[1]);
        assert!(
            first.contains(&"tool_search".to_string())
                && first.contains(&"send_message".to_string())
                && !first.contains(&"open_tab".to_string()),
            "{first:?}"
        );
        let said = lines[2]["result"]["content"][0]["text"].as_str().unwrap_or("");
        assert!(said.contains("open_tab: "), "{}", lines[2]);
        assert!(lines[2]["result"].get("_meta").is_none(), "the model reads the text only: {}", lines[2]);
        assert_eq!(lines[3], serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }));
        let later = names(&lines[4]);
        assert!(later.contains(&"open_tab".to_string()) && later.len() > first.len(), "{later:?}");
        handle.shutdown();
    }

    #[tokio::test]
    async fn list_peers_runs_without_a_window() {
        let dir = test_dir("tool-headless");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let info = bridge.info().expect("info");
        drop(ws);
        let payload = serde_json::json!({
            "token": bridge.mint(&session_id),
            "method": "tools/call",
            "params": { "name": "list_peers", "arguments": {} }
        });
        let reply = unix_call(&info.socket_path, &payload);
        let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
        // Nobody else is here: the bot is not its own peer.
        assert!(reply["result"]["isError"].is_null() && text == "{\"peers\":[]}", "reply: {reply}");
        handle.shutdown();
    }

    /// `crew daemon stop` speaks as the user; an agent that could stop the
    /// daemon would stop every other session with it. The window asks over
    /// its own socket. Either only asks: the request lands where `main` waits.
    #[tokio::test]
    async fn only_the_user_and_the_window_can_ask_the_daemon_to_stop() {
        use crew_core::trace::capture;
        traced();
        let dir = test_dir("shutdown");
        let (handle, bridge) = test_serve_bridged(&dir);
        let requests = handle.exit_requests().expect("requests");
        assert!(handle.exit_requests().is_none(), "taken once");
        let mut ws = connect_authed(&handle).await;
        let bot = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let socket = bridge.info().expect("info").socket_path;

        let refused = unix_call(&socket, &serde_json::json!({ "token": bridge.mint(&bot), "method": "daemon/shutdown" }));
        assert!(refused["error"].as_str().is_some_and(|e| e.contains("Only the user")), "{refused}");
        assert!(requests.try_recv().is_err(), "a bot asked and was heard");

        let asked = unix_call(&socket, &serde_json::json!({ "token": bridge.user_token(), "method": "daemon/shutdown" }));
        assert!(asked.get("error").is_none(), "{asked}");
        requests.recv_timeout(Duration::from_secs(2)).expect("the user's request");

        let reply = rpc(&mut ws, 900, "daemon_shutdown", serde_json::json!({})).await;
        assert!(reply.ok, "{:?}", reply.error);
        requests.recv_timeout(Duration::from_secs(2)).expect("the window's request");
        // Each way of asking, and the one refused, is a line saying so.
        let vias: Vec<_> =
            capture::all("daemon.shutdown_requested").iter().filter_map(|e| e.get("via").map(String::from)).collect();
        assert!(vias.iter().any(|v| v == "cli") && vias.iter().any(|v| v == "window"), "{vias:?}");
        let refused = capture::all("daemon.shutdown_refused");
        assert!(refused.iter().any(|e| e.get("caller") == Some("Bot") && e.level == tracing::Level::WARN), "{refused:?}");
        handle.shutdown();
    }

    /// The token is the identity. An agent's shell inherits CREW_SOCKET and
    /// CREW_TOKEN, and used to be able to name any session on the request and
    /// be believed — which, with a child inheriting its creator's autonomy, is
    /// how an `ask` bot would have had a `full` one built for it.
    #[tokio::test]
    async fn a_token_speaks_only_for_the_session_it_was_minted_for() {
        let dir = test_dir("tool-identity");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let mine = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let info = bridge.info().expect("info");
        drop(ws);

        // The old shape of the request, with somebody else's id on it.
        let forged = serde_json::json!({
            "token": bridge.mint(&mine),
            "sessionId": "somebody-else",
            "method": "whoami",
        });
        let reply = unix_call(&info.socket_path, &forged);
        assert_eq!(reply["result"]["sessionId"].as_str(), Some(mine.as_str()), "the id on the wire was believed: {reply}");

        // And a token nobody minted is nobody.
        let stranger = serde_json::json!({
            "token": "not-a-token-anybody-minted",
            "method": "tools/call",
            "params": { "name": "list_peers", "arguments": {} }
        });
        let reply = unix_call(&info.socket_path, &stranger);
        assert_eq!(reply["error"].as_str(), Some("Bad token"), "reply: {reply}");
        handle.shutdown();
    }

    /// The window asks a bot it made to speak first. Nothing else does: a create without `greet`, a session that is
    /// not a bot, or a daemon told not to greet.
    #[tokio::test]
    async fn session_create_with_greet_starts_a_new_bots_first_turn() {
        let dir = test_dir("greet");
        let handle = test_serve(&dir);
        handle.override_agent_binary("claude", write_fake_claude(&dir).to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let cwd = dir.to_string_lossy().into_owned();
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": cwd })).await.result.expect("ws"),
        )
        .expect("workspace");
        let mut id = 1;
        let mut make = |kind: &str, greet: bool| {
            id += 10;
            let mut params = serde_json::json!({
                "workspaceId": workspace.id, "kind": kind, "name": format!("{kind}{id}"), "provider": "claude",
                "model": "", "description": "", "autonomy": "full"
            });
            if greet {
                params["greet"] = serde_json::json!({ "locale": "es-CL" });
            }
            (id, params)
        };
        let cases = [
            ("bot", true, false, true),
            ("bot", false, false, false),
            ("terminal", true, false, false),
            ("bot", true, true, false),
        ];
        for (kind, greet, silenced, greeted) in cases {
            let (id, params) = make(kind, greet);
            if silenced {
                std::env::set_var("CREW_NO_GREETING", "1");
            }
            let made: proto::Session =
                serde_json::from_value(rpc(&mut ws, id, "session_create", params).await.result.expect("session"))
                    .expect("session");
            std::env::remove_var("CREW_NO_GREETING");
            let tail =
                rpc(&mut ws, id + 1, "transcript_tail", serde_json::json!({ "sessionId": made.id })).await.result.expect("tail");
            assert_eq!(tail.to_string().contains("<first_message>"), greeted, "{kind} greet={greet} silenced={silenced}: {tail}");
        }
        handle.shutdown();
    }

    #[tokio::test]
    async fn create_bot_emits_session_created() {
        let dir = test_dir("tool-created");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let info = bridge.info().expect("info");
        let payload = serde_json::json!({
            "token": bridge.mint(&session_id),
            "method": "tools/call",
            "params": { "name": "create_bot", "arguments": { "name": "B", "description": "does B", "model": "claude-sonnet-5-5", "effort": "low" } }
        });
        let reply = unix_call(&info.socket_path, &payload);
        let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
        assert!(text.contains("\"name\": \"B\"") || text.contains("\"name\":\"B\""), "reply: {reply}");
        let event = wait_event(&mut ws, "session-created").await;
        let created: proto::SessionCreated = serde_json::from_value(event.payload).expect("created");
        assert_eq!(created.session.name, "B");
        handle.shutdown();
    }

    /// The bot sheet shows the row the window loaded; a description the bot
    /// rewrote reaches it as `session-updated`, from this daemon or a remote one.
    #[tokio::test]
    async fn update_description_emits_session_updated() {
        let dir = test_dir("tool-description");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let info = bridge.info().expect("info");
        let payload = serde_json::json!({
            "token": bridge.mint(&session_id),
            "method": "tools/call",
            "params": { "name": "update_description", "arguments": { "text": "You keep the notes." } }
        });
        let reply = unix_call(&info.socket_path, &payload);
        assert!(reply["result"]["isError"].as_bool() != Some(true), "reply: {reply}");
        let event = wait_event(&mut ws, "session-updated").await;
        let updated: proto::SessionUpdated = serde_json::from_value(event.payload).expect("updated");
        assert_eq!(
            (updated.session.id.as_str(), updated.session.description.as_str()),
            (session_id.as_str(), "You keep the notes.")
        );
        handle.shutdown();
    }

    /// What a bot learns with `memory` is what the sheet reads, with who wrote it and when;
    /// the user's edit from the sheet goes by id (the bot's entry written meanwhile
    /// stays), what the user adds there is theirs, and "own" makes a learned
    /// entry theirs.
    #[tokio::test]
    async fn the_bot_sheet_reads_and_writes_the_memory_the_bot_keeps() {
        let dir = test_dir("bot-rules");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        let info = bridge.info().expect("info");
        let learn = |content: &str| {
            serde_json::json!({
                "token": bridge.mint(&session_id),
                "method": "tools/call",
                "params": { "name": "memory", "arguments": { "action": "add", "origin": "learned", "content": content } }
            })
        };
        let reply = unix_call(&info.socket_path, &learn("The staging deploy needs the VPN"));
        assert!(reply["result"]["isError"].as_bool() != Some(true), "reply: {reply}");
        let read = rpc(&mut ws, 50, "bot_rules_get", serde_json::json!({ "id": session_id })).await;
        let rules: BotRules = serde_json::from_value(read.result.expect("rules")).expect("rules");
        assert_eq!(rules.rules.len(), 1);
        let first = rules.rules[0].clone();
        assert_eq!((first.id.as_str(), first.body.as_str()), ("m1", "The staging deploy needs the VPN"));
        assert_eq!(first.origin, Some(proto::RuleOrigin::Learned));
        assert!(first.created_at.is_some_and(|at| at > 0), "{first:?}");

        // The bot learns another while the sheet is open; the sheet's save
        // edits the first (still learned), adds one (the user's), and the bot's stays.
        unix_call(&info.socket_path, &learn("Tests live in spec/"));
        let save = serde_json::json!({
            "id": session_id,
            "edit": [{ "id": "r1", "body": "Staging needs the VPN" }],
            "add": ["Never push to master", " "]
        });
        let saved: BotRules =
            serde_json::from_value(rpc(&mut ws, 51, "bot_rules_save", save).await.result.expect("saved")).unwrap();
        let rows: Vec<(&str, &str, Option<proto::RuleOrigin>)> =
            saved.rules.iter().map(|rule| (rule.id.as_str(), rule.body.as_str(), rule.origin)).collect();
        assert_eq!(
            rows,
            [
                ("m1", "Staging needs the VPN", Some(proto::RuleOrigin::Learned)),
                ("m2", "Tests live in spec/", Some(proto::RuleOrigin::Learned)),
                ("m3", "Never push to master", Some(proto::RuleOrigin::User)),
            ]
        );
        let again = rpc(&mut ws, 52, "bot_rules_get", serde_json::json!({ "id": session_id })).await;
        assert_eq!(serde_json::from_value::<BotRules>(again.result.expect("rules")).unwrap(), saved);

        // "Make it yours": only that changes, and an id that is not there is dropped.
        let own = serde_json::json!({ "id": session_id, "own": ["m2", "m100", "nope"] });
        let owned: BotRules =
            serde_json::from_value(rpc(&mut ws, 53, "bot_rules_save", own).await.result.expect("owned")).unwrap();
        assert_eq!(owned.rules[1].origin, Some(proto::RuleOrigin::User));
        assert_eq!(owned.rules[1].body, "Tests live in spec/");
        assert_eq!(owned.rules[0].origin, Some(proto::RuleOrigin::Learned));

        // The user's own edit of a learned entry is held to no cap, however long it becomes.
        let long_edit = serde_json::json!({ "id": session_id, "edit": [{ "id": "m1", "body": "y".repeat(9_000) }] });
        let edited: BotRules =
            serde_json::from_value(rpc(&mut ws, 56, "bot_rules_save", long_edit).await.result.expect("edited")).unwrap();
        assert_eq!(edited.rules[0].body.len(), 9_000);
        assert_eq!(edited.rules[0].origin, Some(proto::RuleOrigin::Learned));

        let removed = serde_json::json!({ "id": session_id, "remove": ["r1", "r100", "nope"] });
        let left: BotRules =
            serde_json::from_value(rpc(&mut ws, 54, "bot_rules_save", removed).await.result.expect("removed")).unwrap();
        assert_eq!(left.rules.len(), 2);
        // The user's have no cap: as many as they want.
        let long = serde_json::json!({ "id": session_id, "add": ["x".repeat(20_000)] });
        assert!(rpc(&mut ws, 55, "bot_rules_save", long).await.result.is_some(), "the user's entries have no cap");
        handle.shutdown();
    }

    /// A card the user answers over the wire makes the change against what is there, tells
    /// every window how it ended, and a second answer finds it settled.
    #[tokio::test]
    async fn confirm_answer_applies_a_pending_change_and_tells_the_window() {
        let dir = std::fs::canonicalize(test_dir("confirm-answer")).expect("dir");
        let (session_id, confirm_id) = {
            let store = Store::open(dir.join("crew.sqlite3")).expect("store");
            let made = workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
            workspace::set_description(&store, &made.id, "You keep the notes.").expect("description");
            let bot = session::create(
                &store,
                made.id,
                "bot".into(),
                "Home".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "auto".into(),
            )
            .expect("bot");
            let transcripts = crew_core::transcript::TranscriptHub::new(store.clone());
            // A card for the workspace: what an agent changes of its own is made at once and asks nobody.
            let request = crew_core::confirmations::Request {
                kind: proto::ConfirmKind::WorkspaceDescription,
                action: "set".into(),
                target: None,
                body: Some("You keep the release notes.".into()),
                before: Some("You keep the notes.".into()),
            };
            let id = crew_core::confirmations::request(&store, &transcripts, &bot.id, request).expect("request");
            // Lines after the card push it out of a short page.
            transcripts.append_system(&bot.id, "one", proto::NoteKind::Note);
            transcripts.append_system(&bot.id, "two", proto::NoteKind::Note);
            transcripts.flush(&bot.id);
            (bot.id, id)
        };
        let (handle, _bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        // Another window, to hear what the answer tells everyone.
        let mut watcher = connect_authed(&handle).await;
        let _ = rpc(&mut watcher, 1, "ping", serde_json::json!({})).await;
        // A page of the transcript that does not reach the card still names it as waiting.
        let tail = rpc(&mut ws, 5, "transcript_tail", serde_json::json!({ "sessionId": session_id, "limit": 1 })).await;
        let tail = tail.result.expect("page");
        assert_eq!(tail["blocks"].as_array().map(Vec::len), Some(1));
        assert_eq!(tail["waiting"][0]["confirm"]["id"], confirm_id, "{tail}");
        // One that reaches it does not say it twice.
        let whole = rpc(&mut ws, 7, "transcript_tail", serde_json::json!({ "sessionId": session_id })).await;
        assert!(whole.result.expect("page").get("waiting").is_none());
        // An answer from the wrong session is refused and leaves the card waiting.
        let wrong = serde_json::json!({ "sessionId": "someone-else", "confirmId": confirm_id, "apply": true });
        assert!(rpc(&mut ws, 6, "confirm_answer", wrong).await.error.is_some());
        let params = serde_json::json!({ "sessionId": session_id, "confirmId": confirm_id, "apply": true });
        let answered = rpc(&mut ws, 1, "confirm_answer", params.clone()).await;
        assert_eq!(answered.result, Some(serde_json::json!("applied")), "{answered:?}");
        let event = wait_event(&mut watcher, "transcript-apply").await;
        assert_eq!(event.payload["event"]["type"], "confirm.resolved", "{event:?}");
        assert_eq!(event.payload["event"]["state"], "applied");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let bot = session::get(&store, session_id.clone()).expect("read").expect("bot");
        assert_eq!(workspace::description(&store, &bot.workspace_id).unwrap(), "You keep the release notes.");
        // A second click, or a second window: nothing moves, the state comes back.
        let again = rpc(
            &mut ws,
            3,
            "confirm_answer",
            serde_json::json!({ "sessionId": session_id, "confirmId": confirm_id, "apply": false }),
        )
        .await;
        assert_eq!(again.result, Some(serde_json::json!("applied")));
        handle.shutdown();
    }

    /// A workspace made from a name starts in a folder of its own, clones
    /// what it was given in the background and links what was already there.
    /// A source that names nothing makes nothing.
    #[tokio::test]
    async fn a_new_workspace_clones_and_links_its_repos_in_its_own_folder() {
        let dir = test_dir("workspace-new");
        let git = |cwd: &std::path::Path, args: &[&str]| {
            let ok = std::process::Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main"])
                .args(args)
                .current_dir(cwd)
                .output()
                .expect("git");
            assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
        };
        let remote = dir.join("remotes/shop");
        let mine = dir.join("mine");
        for folder in [&remote, &mine] {
            std::fs::create_dir_all(folder).unwrap();
            git(folder, &["init", "-q"]);
            std::fs::write(folder.join("README.md"), "hi").unwrap();
            git(folder, &["add", "."]);
            git(folder, &["commit", "-qm", "one"]);
        }
        let url = format!("file://{}", remote.display());
        let (handle, _bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;

        let bad = serde_json::json!({ "name": "Shop", "repos": [{ "url": url }, { "path": dir.join("nope") }] });
        assert!(rpc(&mut ws, 1, "workspace_create_new", bad).await.error.is_some());
        let listed = rpc(&mut ws, 2, "workspace_list", serde_json::json!({})).await.result.unwrap();
        assert_eq!(listed.as_array().map(Vec::len), Some(0), "nothing made for a source that is not there");

        let inspected = rpc(&mut ws, 3, "workspace_repo_inspect", serde_json::json!({ "url": url })).await.result.unwrap();
        assert_eq!(inspected["name"], "shop");
        assert_eq!(inspected["origin"], "cloned");

        let made = serde_json::json!({ "name": "Shop", "repos": [{ "url": url }, { "path": mine }] });
        let made: proto::Workspace =
            serde_json::from_value(rpc(&mut ws, 4, "workspace_create_new", made).await.result.unwrap()).unwrap();
        assert_eq!(made.path, made.root, "its sessions start in its own folder");
        let names: Vec<_> = made.repos.iter().map(|repo| (repo.name.as_str(), repo.origin.as_str())).collect();
        assert_eq!(names, [("shop", "cloned"), ("mine", "local")]);

        let mut done = None;
        for n in 0..200 {
            let listed: Vec<proto::Workspace> =
                serde_json::from_value(rpc(&mut ws, 10 + n, "workspace_list", serde_json::json!({})).await.result.unwrap())
                    .unwrap();
            if listed[0].repos.iter().all(|repo| repo.state != "cloning") {
                done = Some(listed[0].repos.clone());
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let done = done.expect("the clone finished");
        assert!(done.iter().all(|repo| repo.state == "ready"), "{done:?}");
        let root = std::path::Path::new(&made.root);
        assert!(root.join("shop/README.md").exists());
        assert_eq!(std::fs::read_link(root.join("mine")).unwrap(), mine.canonicalize().unwrap(), "a link to the folder");

        let removed = serde_json::json!({ "id": made.id, "key": made.repos[1].key });
        assert!(rpc(&mut ws, 300, "workspace_repo_remove", removed).await.error.is_none());
        assert!(mine.join("README.md").exists(), "the user's folder stays");
        handle.shutdown();
    }

    /// A workspace's settings write its description and its rules, by id
    /// (`w1`), and read back what they wrote.
    #[tokio::test]
    async fn a_workspaces_settings_keep_its_description_and_rules() {
        let dir = test_dir("workspace-profile");
        let (handle, _bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let created =
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": dir.to_str().unwrap() })).await;
        let workspace: proto::Workspace = serde_json::from_value(created.result.expect("workspace")).unwrap();
        let empty = rpc(&mut ws, 2, "workspace_profile_get", serde_json::json!({ "id": workspace.id })).await;
        let empty: WorkspaceProfile = serde_json::from_value(empty.result.expect("profile")).unwrap();
        assert_eq!((empty.description.as_str(), empty.rules.len()), ("", 0));

        let save = serde_json::json!({
            "id": workspace.id,
            "description": "  The client's site.  ",
            "add": ["Commits in English", "Never push"]
        });
        let saved: WorkspaceProfile =
            serde_json::from_value(rpc(&mut ws, 3, "workspace_profile_save", save).await.result.expect("saved")).unwrap();
        assert_eq!(saved.description, "The client's site.");
        let ids: Vec<&str> = saved.rules.iter().map(|rule| rule.id.as_str()).collect();
        assert_eq!(ids, ["w1", "w2"]);

        let edit =
            serde_json::json!({ "id": workspace.id, "edit": [{ "id": "w2", "body": "Never push to main" }], "remove": ["w1"] });
        let edited: WorkspaceProfile =
            serde_json::from_value(rpc(&mut ws, 4, "workspace_profile_save", edit).await.result.expect("edited")).unwrap();
        assert_eq!(edited.description, "The client's site.", "a save without a description keeps it");
        assert_eq!(
            edited.rules,
            [proto::Rule { id: "w2".into(), body: "Never push to main".into(), origin: None, created_at: None }]
        );
        handle.shutdown();
    }

    /// A workspace's icon: the repo's best image unless the user picks another
    /// file, uploads one (kept in the data dir, not the repo) or wants the
    /// initials; the choice is read back as it was written.
    #[tokio::test]
    async fn a_workspaces_icon_is_found_in_its_repo_and_the_choice_is_kept() {
        let dir = test_dir("workspace-icon");
        let repo = dir.join("repo");
        let png = |size: u32| {
            let mut b = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
            b.extend_from_slice(b"IHDR");
            b.extend_from_slice(&size.to_be_bytes());
            b.extend_from_slice(&size.to_be_bytes());
            b
        };
        std::fs::create_dir_all(repo.join("public")).unwrap();
        std::fs::write(repo.join("public/logo512.png"), png(512)).unwrap();
        std::fs::write(repo.join("public/logo192.png"), png(192)).unwrap();
        let (handle, _bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let created =
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": repo.to_str().unwrap() })).await;
        let workspace: proto::Workspace = serde_json::from_value(created.result.expect("workspace")).unwrap();
        let get = |id: u32, choices: bool| {
            let params = serde_json::json!({ "id": workspace.id, "choices": choices });
            (id, params)
        };

        let (n, params) = get(2, true);
        let auto: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, n, "workspace_icon_get", params).await.result.unwrap()).unwrap();
        assert_eq!(auto.choice, proto::IconChoice::Auto);
        let paths: Vec<&str> = auto.found.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["public/logo512.png", "public/logo192.png"]);
        assert_eq!(auto.image.as_deref(), Some(auto.found[0].image.as_str()), "the best is shown");

        let pick = serde_json::json!({ "id": workspace.id, "choice": "repo", "path": "public/logo192.png" });
        let picked: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, 3, "workspace_icon_set", pick).await.result.unwrap()).unwrap();
        assert_eq!((picked.choice, picked.path.as_deref()), (proto::IconChoice::Repo, Some("public/logo192.png")));
        assert_eq!(picked.image.as_deref(), Some(picked.found[1].image.as_str()));
        let escape = serde_json::json!({ "id": workspace.id, "choice": "repo", "path": "../crew.sqlite3" });
        assert!(rpc(&mut ws, 4, "workspace_icon_set", escape).await.error.is_some(), "nothing out of the repo");

        use base64::Engine;
        let data = base64::engine::general_purpose::STANDARD.encode(png(64));
        let upload =
            serde_json::json!({ "id": workspace.id, "choice": "upload", "upload": { "mime": "image/png", "data": data } });
        let uploaded: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, 5, "workspace_icon_set", upload).await.result.unwrap()).unwrap();
        assert_eq!(uploaded.choice, proto::IconChoice::Upload);
        assert_eq!(uploaded.image, uploaded.uploaded);
        assert!(dir.join("workspace-icons").join(format!("{}.png", workspace.id)).is_file(), "kept in the data dir");
        assert!(
            !std::fs::read_dir(&repo).unwrap().flatten().any(|e| e.file_name().to_string_lossy().contains(&workspace.id)),
            "not in the repo"
        );

        let initials = serde_json::json!({ "id": workspace.id, "choice": "initials" });
        rpc(&mut ws, 6, "workspace_icon_set", initials).await.result.expect("initials");
        let (n, params) = get(7, false);
        let rail: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, n, "workspace_icon_get", params).await.result.unwrap()).unwrap();
        assert_eq!((rail.choice, rail.image, rail.found.len(), rail.uploaded), (proto::IconChoice::Initials, None, 0, None));
        let back = serde_json::json!({ "id": workspace.id, "choice": "upload" });
        let back: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, 8, "workspace_icon_set", back).await.result.unwrap()).unwrap();
        assert_eq!(back.image, uploaded.image, "the upload is kept to go back to");

        // The rail says what it draws: the same image comes back by its stamp alone.
        let stamp = back.stamp.clone().expect("a stamp");
        let have = serde_json::json!({ "id": workspace.id, "have": stamp });
        let same: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, 9, "workspace_icon_get", have).await.result.unwrap()).unwrap();
        assert_eq!((same.image, same.stamp.as_deref()), (None, Some(stamp.as_str())));
        let stale = serde_json::json!({ "id": workspace.id, "have": "0000" });
        let fresh: proto::WorkspaceIcon =
            serde_json::from_value(rpc(&mut ws, 10, "workspace_icon_get", stale).await.result.unwrap()).unwrap();
        assert_eq!(fresh.image, uploaded.image, "another stamp gets the image");

        let missing = serde_json::json!({ "id": workspace.id, "choice": "repo", "path": "public/gone.png" });
        assert!(rpc(&mut ws, 11, "workspace_icon_set", missing).await.error.is_some(), "only a file that is there");
        let huge = "A".repeat(workspace_icon::MAX_UPLOAD / 3 * 4 + 16);
        let huge = serde_json::json!({ "id": workspace.id, "choice": "upload", "upload": { "mime": "image/png", "data": huge } });
        assert!(rpc(&mut ws, 12, "workspace_icon_set", huge).await.error.is_some(), "refused before it is decoded");
        handle.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The whole of a connector on this Mac: installed by URL, signed in
    /// through the redirect Crew would catch, its tools listed with the
    /// destructive one off, and then reached by a session through its shim's
    /// calls, which the daemon answers for the account that name means for
    /// that session and no other.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_connector_signs_in_once_and_answers_a_session_through_its_shim() {
        use crew_core::connectors::{fake_server, net};
        net::allow_insecure_for_tests();
        let fake = fake_server::start(fake_server::Options::default()).await;
        let dir = test_dir("connector");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;

        let added = rpc(&mut ws, 60, "connector_add", serde_json::json!({ "url": fake.mcp_url, "name": "Fake" })).await;
        let connector: proto::Connector = serde_json::from_value(added.result.expect("added")).unwrap();
        let started = rpc(&mut ws, 61, "connector_connect", serde_json::json!({ "connectorId": connector.id })).await;
        let sign_in: proto::SignIn = serde_json::from_value(started.result.expect("sign in")).unwrap();
        // What the tab would do: follow the page to its redirect, and stop there.
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        assert!(caught.starts_with(&sign_in.redirect_uri), "{caught}");
        let landed = rpc(&mut ws, 62, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": caught })).await;
        let account: proto::ConnectorAccount = serde_json::from_value(landed.result.expect("landed")).unwrap();
        assert_eq!(account.state, proto::AccountState::Connected);
        assert_eq!(account.identity.as_deref(), Some("ada@example.com"));
        assert_eq!(account.tools_off, ["delete_page"]);
        let replay = rpc(&mut ws, 63, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": "x" })).await;
        assert!(replay.result.is_none(), "a sign-in lands once");

        let info = bridge.info().expect("info");
        let token = bridge.mint(&session_id);
        let shim = |method: &str, params: serde_json::Value| {
            let socket = info.socket_path.clone();
            let payload = serde_json::json!({ "token": token, "method": method, "params": params });
            std::thread::spawn(move || unix_call(&socket, &payload)).join().unwrap()
        };
        let listed = shim("tools/list", serde_json::json!({ "_crewConnector": "fake_crew" }));
        let names: Vec<&str> =
            listed["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["search", "create_page"], "{listed}");
        let called = shim(
            "tools/call",
            serde_json::json!({ "_crewConnector": "fake_crew", "name": "search", "arguments": { "text": "hi" } }),
        );
        assert_eq!(called["result"]["structuredContent"]["arguments"]["text"], "hi", "{called}");
        let off =
            shim("tools/call", serde_json::json!({ "_crewConnector": "fake_crew", "name": "delete_page", "arguments": {} }));
        assert_eq!(off["result"]["isError"], true, "{off}");
        let other = shim("tools/call", serde_json::json!({ "_crewConnector": "notion", "name": "search", "arguments": {} }));
        assert!(other["result"]["content"][0]["text"].as_str().unwrap().contains("not on for this session"), "{other}");
        assert_eq!(account.workspaces, None, "signed in without saying where, it's for every workspace");
        // For another workspace only: the session lists nothing and calls nothing.
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = session::get(&store, session_id.clone()).unwrap().unwrap().workspace_id;
        let elsewhere = serde_json::json!({ "accountId": account.id, "workspaces": ["elsewhere"] });
        assert!(rpc(&mut ws, 64, "account_workspaces_set", elsewhere).await.error.is_none());
        let listed = shim("tools/list", serde_json::json!({ "_crewConnector": "fake_crew" }));
        assert_eq!(listed["result"]["tools"], serde_json::json!([]), "{listed}");
        let here = serde_json::json!({ "accountId": account.id, "workspaces": [workspace] });
        assert!(rpc(&mut ws, 66, "account_workspaces_set", here).await.error.is_none());
        let listed = shim("tools/list", serde_json::json!({ "_crewConnector": "fake_crew" }));
        assert_eq!(listed["result"]["tools"].as_array().map(Vec::len), Some(2), "{listed}");
        // No call from the window's own token: connectors answer sessions.
        let theirs = rpc(&mut ws, 65, "account_remove", serde_json::json!({ "accountId": account.id })).await;
        assert!(theirs.error.is_none());
        assert!(fake.requests().iter().any(|r| r.path.contains("revoke")), "disconnecting revokes at the service");
        handle.shutdown();
    }

    /// Two daemons, the way two machines would be: the second sends its calls
    /// to the first, its sessions calling a connector the first signed in; then
    /// the second becomes the vault with everything signed out: no token
    /// crosses, and the first gives its grants back and keeps nothing. How the
    /// accounts go along instead is in `central::moving`.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_machine_calls_through_the_vault_and_then_becomes_it_without_a_token() {
        use crew_core::connectors::{fake_server, net};
        net::allow_insecure_for_tests();
        let fake = fake_server::start(fake_server::Options::default()).await;
        let (dir_a, dir_b) = (test_dir("vault-a"), test_dir("vault-b"));
        let (a, _) = test_serve_bridged(&dir_a);
        let (b, bridge_b) = test_serve_bridged(&dir_b);
        let mut wa = connect_authed(&a).await;
        let mut wb = connect_authed(&b).await;
        let session_id = seed_bot(&mut wb, dir_b.to_str().unwrap()).await;
        let addr = |h: &Handle| h.url().trim_start_matches("ws://").trim_end_matches('/').to_string();

        let added = rpc(&mut wa, 1, "connector_add", serde_json::json!({ "url": fake.mcp_url, "name": "Fake" })).await;
        let connector: proto::Connector = serde_json::from_value(added.result.expect("added")).unwrap();
        let started = rpc(&mut wa, 2, "connector_connect", serde_json::json!({ "connectorId": connector.id })).await;
        let sign_in: proto::SignIn = serde_json::from_value(started.result.expect("sign in")).unwrap();
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        let landed = rpc(&mut wa, 3, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": caught })).await;
        let account: proto::ConnectorAccount = serde_json::from_value(landed.result.expect("landed")).unwrap();

        // B joins A with a token A minted for it.
        let minted = rpc(&mut wa, 4, "vault_mint", serde_json::json!({ "name": "devbox" })).await;
        let minted: proto::VaultMinted = serde_json::from_value(minted.result.expect("minted")).unwrap();
        let join = serde_json::json!({ "address": addr(&a), "token": minted.token, "vaultName": "this Mac" });
        assert!(rpc(&mut wb, 5, "vault_join", join).await.error.is_none());
        let mut copied = false;
        for _ in 0..100 {
            let list = rpc(&mut wb, 6, "connectors_list", Value::Null).await.result.unwrap_or_default();
            if list.as_array().is_some_and(|l| !l.is_empty()) {
                copied = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(copied, "B copied A's connectors");
        let status: proto::VaultStatus =
            serde_json::from_value(rpc(&mut wb, 7, "vault_status", Value::Null).await.result.unwrap()).unwrap();
        assert!(!status.holds && status.online && status.grants == 0, "{status:?}");

        // B's copy is A's: a sign-in or a change made on B is refused, so no
        // grant lands where no call uses it and no account vanishes at A's next change.
        let again = serde_json::json!({ "connectorId": connector.id, "accountId": account.id });
        let refused = rpc(&mut wb, 70, "connector_connect", again).await;
        assert!(refused.error.as_deref().is_some_and(|e| e.contains("Your main machine is this Mac")), "{:?}", refused.error);
        let refused = rpc(&mut wb, 71, "connector_add", serde_json::json!({ "url": fake.mcp_url, "name": "Other" })).await;
        assert!(refused.error.is_some(), "a member adds no connector");
        let refused = rpc(&mut wb, 72, "account_remove", serde_json::json!({ "accountId": account.id })).await;
        assert!(refused.error.is_some(), "a member removes no account");
        let refused = rpc(&mut wb, 73, "vault_callback", serde_json::json!({ "state": "s", "url": "u" })).await;
        assert!(refused.error.as_deref().is_some_and(|e| e.contains("Your main machine is")), "{:?}", refused.error);

        // A session on B calls the connector: the call runs on A.
        let info = bridge_b.info().expect("info");
        let token = bridge_b.mint(&session_id);
        let call = |text: &str| {
            let socket = info.socket_path.clone();
            let payload = serde_json::json!({ "token": token, "method": "tools/call",
                "params": { "_crewConnector": "fake_crew", "name": "search", "arguments": { "text": text } } });
            std::thread::spawn(move || unix_call(&socket, &payload)).join().unwrap()
        };
        let called = call("hi");
        assert_eq!(called["result"]["structuredContent"]["arguments"]["text"], "hi", "{called}");
        let status: proto::VaultStatus =
            serde_json::from_value(rpc(&mut wa, 8, "vault_status", Value::Null).await.result.unwrap()).unwrap();
        assert!(status.holds && status.machines[0].last_call.is_some(), "{status:?}");

        // A machine's token runs tools; it reads nothing else of the daemon,
        // and no method answers a token.
        let (mut peer, _) = connect_async(a.url()).await.expect("connect");
        peer.send(Message::Text(serde_json::json!({ "auth": minted.token }).to_string().into())).await.unwrap();
        let _hello = peer.next().await;
        let other = rpc(&mut peer, 9, "connectors_list", Value::Null).await;
        assert!(other.error.unwrap().contains("not for this connection"));
        let lease = rpc(&mut peer, 80, "vault_lease", serde_json::json!({ "accountId": account.id })).await;
        assert!(lease.error.unwrap().contains("not for this connection"));

        // A slow call holds up nothing else on the connection.
        let ask = |id: u32, method: &str, params: Value| {
            serde_json::json!({ "id": id, "method": method, "params": params }).to_string()
        };
        let slow = serde_json::json!({ "accountId": account.id, "tool": "search", "arguments": { "delayMs": 1500 } });
        peer.send(Message::Text(ask(81, "vault_call", slow).into())).await.unwrap();
        peer.send(Message::Text(ask(82, "vault_config", Value::Null).into())).await.unwrap();
        let mut order = Vec::new();
        let mut frames = String::new();
        while order.len() < 2 {
            let Some(Ok(Message::Text(text))) =
                tokio::time::timeout(Duration::from_secs(10), peer.next()).await.expect("an answer")
            else {
                panic!("closed")
            };
            frames.push_str(text.as_ref());
            let answer: Value = serde_json::from_str(text.as_ref()).unwrap();
            if let Some(id) = answer["id"].as_u64() {
                order.push(id);
            }
        }
        assert_eq!(order, [82, 81], "the config came first");

        // The grant's tokens never crossed: not in a frame, not on B's disk.
        let bearer = fake
            .requests()
            .iter()
            .rev()
            .find_map(|r| r.header("authorization").map(str::to_string))
            .expect("the fake was called");
        let access_token = bearer.trim_start_matches("Bearer ").to_string();
        assert!(!frames.contains(&access_token), "a frame held the access token");
        let mut files = vec![dir_b.clone()];
        while let Some(path) = files.pop() {
            if path.is_dir() {
                files.extend(std::fs::read_dir(&path).unwrap().flatten().map(|e| e.path()));
            } else if let Ok(bytes) = std::fs::read(&path) {
                assert!(
                    !bytes.windows(access_token.len()).any(|w| w == access_token.as_bytes()),
                    "{path:?} held the access token"
                );
            }
        }

        // Revoking a machine stops what it already has open, at its next request.
        let spare = rpc(&mut wa, 90, "vault_mint", serde_json::json!({ "name": "spare" })).await;
        let spare: proto::VaultMinted = serde_json::from_value(spare.result.expect("minted")).unwrap();
        let (mut open, _) = connect_async(a.url()).await.expect("connect");
        open.send(Message::Text(serde_json::json!({ "auth": spare.token }).to_string().into())).await.unwrap();
        let _hello = open.next().await;
        assert!(rpc(&mut open, 91, "vault_config", Value::Null).await.error.is_none(), "known, it answers");
        assert!(rpc(&mut wa, 92, "vault_revoke", serde_json::json!({ "machineId": spare.machine.id })).await.error.is_none());
        open.send(Message::Text(serde_json::json!({ "id": 93, "method": "vault_config", "params": null }).to_string().into()))
            .await
            .unwrap();
        let mut answered = false;
        while let Ok(Some(Ok(msg))) = tokio::time::timeout(Duration::from_secs(5), open.next()).await {
            answered |= matches!(&msg, Message::Text(text) if text.contains("\"id\":93"));
        }
        assert!(!answered, "a revoked machine's connection answers nothing more");

        // The accounts move only when the window carries them: a machine that
        // calls its vault can't ask for them, nor say that they arrived.
        for (id, own) in ["open", "seal", "land", "settle", "done", "abort"].into_iter().enumerate() {
            let asked = serde_json::json!({ "key": "x", "to": "x", "from": "x", "bundle": "x", "receipt": "x" });
            let refused = rpc(&mut peer, 100 + id as u32, &format!("vault_move_{own}"), asked).await;
            assert!(refused.error.is_some_and(|e| e.contains("not for this connection")), "vault_move_{own}");
        }
        // The user can: the machine that will be the vault answers a key, and no account's token.
        let opened = rpc(&mut wb, 110, "vault_move_open", Value::Null).await.result.expect("a key");
        assert!(opened["key"].as_str().is_some_and(|key| !key.is_empty()) && opened["held"] == serde_json::json!([]), "{opened}");

        // Giving the accounts up instead: B becomes the vault from A's config, with no grant; A gives its back.
        let config = rpc(&mut wa, 10, "vault_config", Value::Null).await.result.expect("config");
        assert!(!config.to_string().contains(&access_token), "the config holds no token");
        assert!(rpc(&mut wb, 11, "vault_start", serde_json::json!({ "config": config })).await.error.is_none());
        let retired = rpc(&mut wa, 12, "vault_retire", serde_json::json!({ "revoke": true })).await;
        assert_eq!(retired.result.expect("retired")["grants"], 1);
        let status: proto::VaultStatus =
            serde_json::from_value(rpc(&mut wa, 13, "vault_status", Value::Null).await.result.unwrap()).unwrap();
        assert!(status.grants == 0 && status.machines.is_empty(), "A keeps nothing: {status:?}");
        let status: proto::VaultStatus =
            serde_json::from_value(rpc(&mut wb, 14, "vault_status", Value::Null).await.result.unwrap()).unwrap();
        assert!(status.holds && status.grants == 0, "B holds nothing yet: {status:?}");
        assert!(fake.requests().iter().any(|r| r.path == "/revoke" && r.body.contains("refresh_token")), "A gave its grant back");
        let list: Vec<proto::Connector> =
            serde_json::from_value(rpc(&mut wb, 15, "connectors_list", Value::Null).await.result.unwrap()).unwrap();
        assert_eq!(list[0].accounts[0].state, proto::AccountState::Expired, "{list:?}");
        let refused = call("before");
        assert!(
            refused["result"]["content"][0]["text"].as_str().unwrap_or_default().contains("needs a sign-in again"),
            "{refused}"
        );

        // The account signs in again on B, and B calls with its own grant.
        let again = serde_json::json!({ "connectorId": connector.id, "accountId": account.id });
        let started = rpc(&mut wb, 16, "connector_connect", again).await;
        let sign_in: proto::SignIn = serde_json::from_value(started.result.expect("sign in")).unwrap();
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        assert!(rpc(&mut wb, 17, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": caught }))
            .await
            .error
            .is_none());
        let called = call("after");
        assert_eq!(called["result"]["structuredContent"]["arguments"]["text"], "after", "B calls with its own grant: {called}");
        let _ = account;
        a.shutdown();
        b.shutdown();
    }

    /// A call sent to a vault that goes away before it answers says it may have
    /// run, and isn't tried again; the next one says the vault is offline.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_the_vault_never_answered_says_it_may_have_run() {
        use crew_core::connectors::{fake_server, net};
        net::allow_insecure_for_tests();
        let fake = fake_server::start(fake_server::Options::default()).await;
        let (dir_a, dir_b) = (test_dir("lost-a"), test_dir("lost-b"));
        let (a, _) = test_serve_bridged(&dir_a);
        let (b, bridge_b) = test_serve_bridged(&dir_b);
        let mut wa = connect_authed(&a).await;
        let mut wb = connect_authed(&b).await;
        let session_id = seed_bot(&mut wb, dir_b.to_str().unwrap()).await;
        let added = rpc(&mut wa, 1, "connector_add", serde_json::json!({ "url": fake.mcp_url, "name": "Fake" })).await;
        let connector: proto::Connector = serde_json::from_value(added.result.expect("added")).unwrap();
        let started = rpc(&mut wa, 2, "connector_connect", serde_json::json!({ "connectorId": connector.id })).await;
        let sign_in: proto::SignIn = serde_json::from_value(started.result.expect("sign in")).unwrap();
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        assert!(rpc(&mut wa, 3, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": caught }))
            .await
            .error
            .is_none());
        let minted = rpc(&mut wa, 4, "vault_mint", serde_json::json!({ "name": "devbox" })).await;
        let minted: proto::VaultMinted = serde_json::from_value(minted.result.expect("minted")).unwrap();
        let address = a.url().trim_start_matches("ws://").trim_end_matches('/').to_string();
        let join = serde_json::json!({ "address": address, "token": minted.token, "vaultName": "the Mac" });
        assert!(rpc(&mut wb, 5, "vault_join", join).await.error.is_none());
        for _ in 0..100 {
            let list = rpc(&mut wb, 6, "connectors_list", Value::Null).await.result.unwrap_or_default();
            if list.as_array().is_some_and(|l| !l.is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let info = bridge_b.info().expect("info");
        let token = bridge_b.mint(&session_id);
        let call = move |arguments: Value| {
            let payload = serde_json::json!({ "token": token, "method": "tools/call",
                "params": { "_crewConnector": "fake_crew", "name": "create_page", "arguments": arguments } });
            let socket = info.socket_path.clone();
            std::thread::spawn(move || unix_call(&socket, &payload))
        };
        let tool_calls = || fake.requests().iter().filter(|r| r.body.contains("tools/call")).count();

        let running = call(serde_json::json!({ "delayMs": 30000 }));
        for _ in 0..100 {
            if tool_calls() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_eq!(tool_calls(), 1, "the call reached the service");
        // The vault goes away with the call running.
        a.shutdown();
        let lost = tokio::task::spawn_blocking(move || running.join().unwrap()).await.unwrap();
        let line = lost["result"]["content"][0]["text"].as_str().unwrap_or_default();
        assert!(line.contains("during create_page. It may have run"), "{lost}");
        assert_eq!(tool_calls(), 1, "not tried again");

        let call_again = call.clone();
        let mut offline = String::new();
        for _ in 0..100 {
            let call_again = call_again.clone();
            let answered = tokio::task::spawn_blocking(move || call_again(serde_json::json!({})).join().unwrap()).await.unwrap();
            offline = answered["result"]["content"][0]["text"].as_str().unwrap_or_default().to_string();
            if offline.contains("couldn't reach") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(offline.contains("couldn't reach the Mac, where this account is signed in since"), "{offline}");
        assert!(offline.contains("Nothing was sent"), "{offline}");
        assert_eq!(tool_calls(), 1, "nothing was sent");
        b.shutdown();
    }

    /// A road between two machines the test can cut: `cut` drops every open
    /// connection, `close` refuses new ones until `open`, `mute` keeps the
    /// connections open and carries nothing, the way a route that died does.
    pub(crate) struct Road {
        pub(crate) addr: String,
        target: Arc<std::sync::Mutex<String>>,
        conns: Arc<std::sync::Mutex<Vec<tokio::task::JoinHandle<()>>>>,
        open: Arc<std::sync::atomic::AtomicBool>,
        muted: Arc<std::sync::atomic::AtomicBool>,
        slow: Arc<std::sync::atomic::AtomicBool>,
    }

    impl Road {
        pub(crate) async fn to(target: String) -> Road {
            use std::sync::atomic::{AtomicBool, Ordering};
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap().to_string();
            let conns: Arc<std::sync::Mutex<Vec<tokio::task::JoinHandle<()>>>> = Default::default();
            let (open, muted) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicBool::new(false)));
            let slow = Arc::new(AtomicBool::new(false));
            let s = slow.clone();
            let target = Arc::new(std::sync::Mutex::new(target));
            let (c, o, m, t) = (conns.clone(), open.clone(), muted.clone(), target.clone());
            tokio::spawn(async move {
                while let Ok((inbound, _)) = listener.accept().await {
                    if !o.load(Ordering::SeqCst) {
                        drop(inbound);
                        continue;
                    }
                    let (target, m, s) = (t.lock().unwrap().clone(), m.clone(), s.clone());
                    c.lock().unwrap().push(tokio::spawn(async move {
                        let Ok(outbound) = tokio::net::TcpStream::connect(&target).await else { return };
                        let (ri, wi) = inbound.into_split();
                        let (ro, wo) = outbound.into_split();
                        let pipe = |m: Arc<AtomicBool>, s: Arc<AtomicBool>| {
                            move |mut r: tokio::net::tcp::OwnedReadHalf, mut w: tokio::net::tcp::OwnedWriteHalf| async move {
                                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                                let mut buf = vec![0u8; 65536];
                                loop {
                                    let Ok(n) = r.read(&mut buf).await else { return };
                                    if n == 0 {
                                        return;
                                    }
                                    if m.load(Ordering::SeqCst) {
                                        continue;
                                    }
                                    for piece in buf[..n].chunks(4096) {
                                        if s.load(Ordering::SeqCst) {
                                            tokio::time::sleep(Duration::from_millis(40)).await;
                                        }
                                        if w.write_all(piece).await.is_err() {
                                            return;
                                        }
                                    }
                                }
                            }
                        };
                        let (up, down) = (pipe(m.clone(), Default::default()), pipe(m, s));
                        tokio::select! {
                            _ = up(ri, wo) => {}
                            _ = down(ro, wi) => {}
                        }
                    }));
                }
            });
            Road { addr, target, conns, open, muted, slow }
        }
        pub(crate) fn retarget(&self, to: String) {
            *self.target.lock().unwrap() = to;
        }
        pub(crate) fn cut(&self) {
            for conn in self.conns.lock().unwrap().drain(..) {
                conn.abort();
            }
        }
        pub(crate) fn close(&self) {
            self.open.store(false, std::sync::atomic::Ordering::SeqCst);
        }
        pub(crate) fn reopen(&self) {
            self.open.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        /// Some 100 KB a second from the target, for as long as it is so.
        pub(crate) fn slow(&self, slow: bool) {
            self.slow.store(slow, std::sync::atomic::Ordering::SeqCst);
        }
        pub(crate) fn mute(&self, muted: bool) {
            self.muted.store(muted, std::sync::atomic::Ordering::SeqCst);
        }
    }

    /// A vault A with the fake signed in, and B using it through a road the
    /// test can cut. Returns the call B's sessions make, by tool and arguments.
    async fn vault_over_a_road(
        name: &str,
    ) -> (
        Handle,
        Handle,
        Road,
        crew_core::connectors::fake_server::FakeServer,
        impl Fn(&str, Value) -> Value + Clone,
        Ws,
        std::path::PathBuf,
    ) {
        use crew_core::connectors::{fake_server, net};
        net::allow_insecure_for_tests();
        let fake = fake_server::start(fake_server::Options::default()).await;
        let (dir_a, dir_b) = (test_dir(&format!("{name}-a")), test_dir(&format!("{name}-b")));
        let a = vault_on_file(&dir_a);
        let (b, bridge_b) = test_serve_bridged(&dir_b);
        let mut wa = connect_authed(&a).await;
        let mut wb = connect_authed(&b).await;
        let session_id = seed_bot(&mut wb, dir_b.to_str().unwrap()).await;
        let added = rpc(&mut wa, 1, "connector_add", serde_json::json!({ "url": fake.mcp_url, "name": "Fake" })).await;
        let connector: proto::Connector = serde_json::from_value(added.result.expect("added")).unwrap();
        let started = rpc(&mut wa, 2, "connector_connect", serde_json::json!({ "connectorId": connector.id })).await;
        let sign_in: proto::SignIn = serde_json::from_value(started.result.expect("sign in")).unwrap();
        let answer = net::client().get(&sign_in.auth_url).send().await.expect("authorize");
        let caught = answer.headers()["location"].to_str().unwrap().to_string();
        assert!(rpc(&mut wa, 3, "vault_callback", serde_json::json!({ "state": sign_in.state, "url": caught }))
            .await
            .error
            .is_none());
        let minted = rpc(&mut wa, 4, "vault_mint", serde_json::json!({ "name": "devbox" })).await;
        let minted: proto::VaultMinted = serde_json::from_value(minted.result.expect("minted")).unwrap();
        let road = Road::to(a.url().trim_start_matches("ws://").trim_end_matches('/').to_string()).await;
        let join = serde_json::json!({ "address": road.addr, "token": minted.token, "vaultName": "falcon" });
        assert!(rpc(&mut wb, 5, "vault_join", join).await.error.is_none());
        for _ in 0..100 {
            let list = rpc(&mut wb, 6, "connectors_list", Value::Null).await.result.unwrap_or_default();
            if list.as_array().is_some_and(|l| !l.is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let info = bridge_b.info().expect("info");
        let token = bridge_b.mint(&session_id);
        let call = move |tool: &str, arguments: Value| {
            let payload = serde_json::json!({ "token": token, "method": "tools/call",
                "params": { "_crewConnector": "fake_crew", "name": tool, "arguments": arguments } });
            unix_call(&info.socket_path, &payload)
        };
        (a, b, road, fake, call, wb, dir_a)
    }

    /// A daemon whose grants are on a file in `dir`, so another one started
    /// there after it, the way a restart does, has them.
    fn vault_on_file(dir: &std::path::Path) -> Handle {
        let pty = PtyHost::new();
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        serve(Config {
            processes: ProcessHost::new(store.clone(), pty.clone(), dir),
            pty,
            store,
            agents: AgentHost::new(),
            // Its own each time: a daemon stopped in a test may still hold the last one's socket.
            bridge: Bridge::start(test_dir(&format!("vb{:x}", rand::random::<u32>()))).expect("bridge"),
            vault: Some(crew_core::connectors::vault::VaultAt { file: dir.join("vault.json"), keychain: None }),
        })
        .expect("serve")
    }

    /// The vault stops and starts again, at a new address the road leads to.
    async fn restart_vault(a: Handle, dir: &std::path::Path, road: &Road) -> Handle {
        a.shutdown();
        tokio::time::sleep(Duration::from_millis(200)).await;
        let again = vault_on_file(dir);
        road.retarget(again.url().trim_start_matches("ws://").trim_end_matches('/').to_string());
        again
    }

    fn line(answer: &Value) -> String {
        answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_string()
    }

    async fn status_of(ws: &mut Ws) -> proto::VaultStatus {
        serde_json::from_value(rpc(ws, 50, "vault_status", Value::Null).await.result.unwrap()).unwrap()
    }

    /// A call whose connection drops while it runs is found again on the
    /// same vault once the link is back: it answers, and ran once.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_cut_off_while_it_runs_is_answered_after_the_link_comes_back_and_runs_once() {
        let (a, b, road, fake, call, _wb, _) = vault_over_a_road("resume").await;
        let tool_calls = || fake.requests().iter().filter(|r| r.body.contains("tools/call")).count();
        let c = call.clone();
        let running = std::thread::spawn(move || c("create_page", serde_json::json!({ "delayMs": 1500 })));
        for _ in 0..100 {
            if tool_calls() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(tool_calls(), 1, "the call reached the service");
        road.cut();
        let answered = tokio::task::spawn_blocking(move || running.join().unwrap()).await.unwrap();
        assert_eq!(answered["result"]["structuredContent"]["arguments"]["delayMs"], 1500, "{answered}");
        assert_eq!(tool_calls(), 1, "it ran once");
        a.shutdown();
        b.shutdown();
    }

    /// A call that finds the link down waits for it a moment instead of failing.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_waits_for_a_link_that_dropped_a_moment_ago() {
        let (a, b, road, _fake, call, mut wb, _) = vault_over_a_road("wait").await;
        road.close();
        road.cut();
        for _ in 0..100 {
            if !status_of(&mut wb).await.online {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let down = status_of(&mut wb).await;
        assert!(!down.online && down.drops_today == 1, "{down:?}");
        let c = call.clone();
        let waiting = std::thread::spawn(move || c("search", serde_json::json!({ "text": "x" })));
        tokio::time::sleep(Duration::from_millis(800)).await;
        road.reopen();
        let answered = tokio::task::spawn_blocking(move || waiting.join().unwrap()).await.unwrap();
        assert_eq!(answered["result"]["structuredContent"]["arguments"]["text"], "x", "{answered}");
        assert!(status_of(&mut wb).await.online);
        a.shutdown();
        b.shutdown();
    }

    /// A route that dies without a word is noticed by the pings, and the link
    /// starts over on its own.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_that_goes_silent_is_given_up_and_comes_back() {
        let (a, b, road, _fake, call, mut wb, _) = vault_over_a_road("silent").await;
        road.mute(true);
        let mut dropped = None;
        for _ in 0..200 {
            let status = status_of(&mut wb).await;
            if !status.online {
                dropped = Some(status);
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let dropped = dropped.expect("the silence was noticed");
        assert_eq!(dropped.last_drop.as_deref(), Some("silent"), "{dropped:?}");
        road.mute(false);
        road.cut();
        let answered = tokio::task::spawn_blocking(move || call("search", serde_json::json!({ "text": "back" }))).await.unwrap();
        assert_eq!(answered["result"]["structuredContent"]["arguments"]["text"], "back", "{answered}");
        let mut status = status_of(&mut wb).await;
        for _ in 0..100 {
            if status.ping_ms.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
            status = status_of(&mut wb).await;
        }
        assert!(status.online && status.ping_ms.is_some() && status.drops_today == 1, "{status:?}");
        a.shutdown();
        b.shutdown();
    }

    /// What takes longer to come in than a silent vault is allowed is not a
    /// silent vault: the link stays up, and the answer gets there.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_answer_that_comes_in_slowly_keeps_its_link() {
        let (a, b, road, _fake, call, mut wb, _) = vault_over_a_road("slow").await;
        road.slow(true);
        let text = "words".repeat(40 * 1024);
        let sent = text.clone();
        let began = Instant::now();
        let answered = tokio::task::spawn_blocking(move || call("search", serde_json::json!({ "text": sent }))).await.unwrap();
        assert!(answered["result"]["structuredContent"]["arguments"]["text"] == text, "all of it came");
        assert!(began.elapsed() > Duration::from_millis(1_500), "past what a silence may last: {:?}", began.elapsed());
        let status = status_of(&mut wb).await;
        assert!(status.online && status.drops_today == 0, "{status:?}");
        a.shutdown();
        b.shutdown();
    }

    /// A call running when the machine leaves its vault (or joins another)
    /// ends at once saying it may have run, instead of trying a link that is
    /// gone over and over.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_running_when_the_link_stops_ends_at_once() {
        let (a, b, _road, fake, call, mut wb, _) = vault_over_a_road("stopped").await;
        let tool_calls = || fake.requests().iter().filter(|r| r.body.contains("tools/call")).count();
        let c = call.clone();
        let running = std::thread::spawn(move || c("create_page", serde_json::json!({ "delayMs": 5000 })));
        for _ in 0..100 {
            if tool_calls() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(tool_calls(), 1, "the call reached the service");
        assert!(rpc(&mut wb, 70, "vault_leave", Value::Null).await.error.is_none());
        let ended = tokio::time::timeout(Duration::from_secs(3), tokio::task::spawn_blocking(move || running.join().unwrap()))
            .await
            .expect("the call ended when the link stopped")
            .unwrap();
        assert!(line(&ended).contains("during create_page. It may have run"), "{ended}");
        a.shutdown();
        b.shutdown();
    }

    /// A machine the vault no longer knows hears so, instead of "offline" forever.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_machine_the_vault_revoked_is_told_to_connect_again() {
        let (a, b, _road, _fake, call, mut wb, _) = vault_over_a_road("revoked").await;
        let mut wa = connect_authed(&a).await;
        let status: proto::VaultStatus =
            serde_json::from_value(rpc(&mut wa, 60, "vault_status", Value::Null).await.result.unwrap()).unwrap();
        let id = status.machines[0].id.clone();
        assert!(rpc(&mut wa, 61, "vault_revoke", serde_json::json!({ "machineId": id })).await.error.is_none());
        // Its open connection ends at its next request; the next one is refused.
        let c = call.clone();
        let _ = tokio::task::spawn_blocking(move || c("search", serde_json::json!({ "text": "x" }))).await.unwrap();
        let mut refused = None;
        for _ in 0..200 {
            let status = status_of(&mut wb).await;
            if status.refused {
                refused = Some(status);
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let refused = refused.expect("refused");
        assert!(!refused.online, "{refused:?}");
        let began = std::time::Instant::now();
        let answered = tokio::task::spawn_blocking(move || call("search", serde_json::json!({}))).await.unwrap();
        assert!(line(&answered).contains("no longer lets this machine use its accounts"), "{answered}");
        assert!(began.elapsed() < Duration::from_secs(1), "said at once");
        a.shutdown();
        b.shutdown();
    }

    /// A vault that restarts while a call runs knows nothing of it: a call
    /// that changes things says it may have run; one that only reads is sent
    /// again and answers.
    #[tokio::test(flavor = "multi_thread")]
    async fn after_a_vault_restart_only_a_call_that_reads_is_sent_again() {
        let (a, b, road, fake, call, _wb, dir_a) = vault_over_a_road("restart").await;
        let tool_calls = || fake.requests().iter().filter(|r| r.body.contains("tools/call")).count();
        // The fake's `search` says it only reads; `create_page` doesn't.
        let c = call.clone();
        let writing = std::thread::spawn(move || c("create_page", serde_json::json!({ "delayMs": 1500 })));
        for _ in 0..100 {
            if tool_calls() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let a = restart_vault(a, &dir_a, &road).await;
        road.cut();
        let lost = tokio::task::spawn_blocking(move || writing.join().unwrap()).await.unwrap();
        assert!(line(&lost).contains("during create_page. It may have run"), "{lost}");
        let c = call.clone();
        let reading = std::thread::spawn(move || c("search", serde_json::json!({ "text": "r", "delayMs": 1500 })));
        let before = tool_calls();
        for _ in 0..100 {
            if tool_calls() == before + 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let a = restart_vault(a, &dir_a, &road).await;
        road.cut();
        let answered = tokio::task::spawn_blocking(move || reading.join().unwrap()).await.unwrap();
        assert_eq!(answered["result"]["structuredContent"]["arguments"]["text"], "r", "{answered}");
        a.shutdown();
        b.shutdown();
    }

    /// A workspace with one bot and one terminal session in it.
    async fn seed_terminal(ws: &mut Ws, cwd: &str) -> (String, String, String) {
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": cwd })).await.result.expect("ws"),
        )
        .expect("workspace");
        let mut ids = Vec::new();
        for (id, kind) in [(2, "bot"), (3, "terminal")] {
            let session: proto::Session = serde_json::from_value(
                rpc(
                    ws,
                    id,
                    "session_create",
                    serde_json::json!({
                        "workspaceId": workspace.id,
                        "kind": kind,
                        "name": kind,
                        "provider": "claude",
                        "model": "",
                        "description": "",
                        "autonomy": "ask"
                    }),
                )
                .await
                .result
                .expect("session"),
            )
            .expect("session");
            ids.push(session.id);
        }
        (workspace.id, ids.remove(0), ids.remove(0))
    }

    fn list_peers_as(socket: &str, token: &str) -> serde_json::Value {
        unix_call(
            socket,
            &serde_json::json!({
                "token": token,
                "method": "tools/call",
                "params": { "name": "list_peers", "arguments": {} }
            }),
        )
    }

    /// A Claude that answers each message "hello", and takes a second and a
    /// half over one that says SLEEP.
    fn write_fake_claude_slow(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-slow");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, sys, time
print(json.dumps({"type":"system","subtype":"init"}), flush=True)
for line in sys.stdin:
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({"type":"control_response"}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    if "SLEEP" in rec["message"]["content"][-1]["text"]:
        time.sleep(1.5)
    print(json.dumps({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}}), flush=True)
    print(json.dumps({"type":"result","subtype":"success","usage":{"input_tokens":1,"output_tokens":1}}), flush=True)
"#,
        )
        .expect("fake claude");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    /// A Claude that answers `initialize` with two commands and `reload_skills`
    /// with the skill among them: what the daemon starts to read a menu.
    fn write_fake_claude_menu(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-menu");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, sys, time
def answer(rec, body):
    print(json.dumps({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": body}}), flush=True)
first = json.loads(sys.stdin.readline())
second = json.loads(sys.stdin.readline())
answer(first, {"commands": [{"name": "prototype", "description": "Build a prototype", "argumentHint": ""}, {"name": "compact", "description": "Free up context", "argumentHint": "<hint>", "builtin": True}]})
answer(second, {"skills": [{"name": "prototype"}]})
time.sleep(600)
"#,
        )
        .expect("fake claude");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    /// `commands_list` answers a session's menu, Crew's actions first and then
    /// what its provider's CLI lists in the folder, skills told from commands;
    /// the window hears the read as `commands-changed`, and a bot's menu has
    /// the skills but none of the commands.
    #[tokio::test]
    async fn commands_list_answers_a_sessions_menu_and_the_window_hears_it_change() {
        let dir = test_dir("commands-list");
        let handle = test_serve(&dir);
        handle.override_agent_binary("claude", write_fake_claude_menu(&dir).to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": dir.to_string_lossy() }))
                .await
                .result
                .expect("ws"),
        )
        .expect("workspace");
        let make = |id: u32, kind: &str| {
            let params = serde_json::json!({
                "workspaceId": workspace.id, "kind": kind, "name": "n", "provider": "claude",
                "model": "", "description": "", "autonomy": "ask"
            });
            (id, params)
        };
        let mut sessions = Vec::new();
        for (id, kind) in [(2, "terminal"), (3, "bot")] {
            let (id, params) = make(id, kind);
            let made = rpc(&mut ws, id, "session_create", params).await;
            let session: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");
            sessions.push(session.id);
        }

        send_json(
            &mut ws,
            &Request { id: 4, method: "commands_list".into(), params: serde_json::json!({ "sessionId": sessions[0] }) },
        )
        .await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        let (mut response, mut pushed) = (None, None);
        while response.is_none() || pushed.is_none() {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("rpc timeout").expect("closed").expect("ws");
            let Message::Text(text) = msg else { continue };
            if let Ok(reply) = serde_json::from_str::<proto::Response>(text.as_ref()) {
                if reply.id == 4 {
                    response = Some(reply);
                }
            } else if let Ok(event) = serde_json::from_str::<proto::Event>(text.as_ref()) {
                if event.event == "commands-changed" {
                    pushed = Some(serde_json::from_value::<proto::CommandsChanged>(event.payload).expect("push"));
                }
            }
        }
        let response = response.unwrap();
        assert!(response.ok, "{:?}", response.error);
        let catalog: proto::CommandCatalog = serde_json::from_value(response.result.expect("catalog")).expect("catalog");
        let kinds: Vec<_> = catalog.entries.iter().map(|entry| (entry.name.as_str(), entry.kind.as_str())).collect();
        assert_eq!(&kinds[kinds.len() - 2..], [("compact", "command"), ("prototype", "skill")], "{kinds:?}");
        assert!(kinds.contains(&("model", "crew")) && kinds.contains(&("reload", "crew")), "{kinds:?}");
        let pushed = pushed.unwrap();
        assert_eq!(pushed.session_id, sessions[0]);
        assert_eq!(pushed.catalog, catalog);

        let bot = rpc(&mut ws, 5, "commands_list", serde_json::json!({ "sessionId": sessions[1] })).await;
        let bot: proto::CommandCatalog = serde_json::from_value(bot.result.expect("catalog")).expect("catalog");
        let provided: Vec<_> = bot.entries.iter().filter(|entry| entry.kind != "crew").map(|entry| entry.name.as_str()).collect();
        assert_eq!(provided, ["prototype"], "{bot:?}");
        let unknown = rpc(&mut ws, 6, "commands_list", serde_json::json!({ "sessionId": "nobody" })).await;
        assert!(!unknown.ok);
        handle.shutdown();
    }

    /// `commands_reload` reads the session's menu again and answers it, and
    /// `session_restart` answers nothing, with or without `force`; both refuse
    /// a session that does not exist.
    #[tokio::test]
    async fn commands_reload_answers_the_menu_and_session_restart_answers_nothing() {
        let dir = test_dir("commands-reload");
        let handle = test_serve(&dir);
        handle.override_agent_binary("claude", write_fake_claude_menu(&dir).to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": dir.to_string_lossy() }))
                .await
                .result
                .expect("ws"),
        )
        .expect("workspace");
        let params = serde_json::json!({
            "workspaceId": workspace.id, "kind": "terminal", "name": "n", "provider": "claude",
            "model": "", "description": "", "autonomy": "ask"
        });
        let made = rpc(&mut ws, 2, "session_create", params).await;
        let session: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");

        let reloaded = rpc(&mut ws, 3, "commands_reload", serde_json::json!({ "sessionId": session.id })).await;
        assert!(reloaded.ok, "{:?}", reloaded.error);
        let catalog: proto::CommandCatalog = serde_json::from_value(reloaded.result.expect("catalog")).expect("catalog");
        let kinds: Vec<_> = catalog.entries.iter().map(|entry| (entry.name.as_str(), entry.kind.as_str())).collect();
        assert_eq!(&kinds[kinds.len() - 2..], [("compact", "command"), ("prototype", "skill")], "{kinds:?}");

        for (id, params) in [
            (4, serde_json::json!({ "sessionId": session.id })),
            (5, serde_json::json!({ "sessionId": session.id, "force": true })),
        ] {
            let restarted = rpc(&mut ws, id, "session_restart", params).await;
            assert!(restarted.ok, "{:?}", restarted.error);
        }
        for (id, method) in [(6, "commands_reload"), (7, "session_restart")] {
            let unknown = rpc(&mut ws, id, method, serde_json::json!({ "sessionId": "nobody" })).await;
            assert!(!unknown.ok, "{method} took a session that does not exist");
        }
        handle.shutdown();
    }

    /// A Cursor session is read only: switching it says why, whether or not
    /// anything was said in it, and no new one can be made.
    #[tokio::test]
    async fn a_cursor_session_cannot_switch_and_none_is_made() {
        let dir = test_dir("retired-switch");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": dir.to_string_lossy() }))
                .await
                .result
                .expect("ws"),
        )
        .expect("workspace");
        let params = |provider: &str| {
            serde_json::json!({
                "workspaceId": workspace.id, "kind": "terminal", "name": "x", "provider": provider,
                "model": "", "description": "", "autonomy": "ask"
            })
        };
        let refused = rpc(&mut ws, 2, "session_create", params("cursor")).await;
        assert_eq!(refused.error.as_deref(), Some(session::CURSOR_RETIRED));
        let made = rpc(&mut ws, 3, "session_create", params("claude")).await;
        let row: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");
        handle
            .turns
            .store()
            .with(|conn| {
                conn.execute("UPDATE sessions SET provider = 'cursor', provider_session_id = 'chat-1' WHERE id = ?1", [&row.id])
            })
            .expect("left on cursor");
        let switch = serde_json::json!({
            "id": row.id, "provider": "grok", "model": "", "effort": "", "serviceTier": "", "autonomy": "ask"
        });
        let switched = rpc(&mut ws, 4, "session_switch_provider", switch).await;
        assert_eq!(switched.error.as_deref(), Some(session::CURSOR_RETIRED), "not the conversation refusal");
        handle.shutdown();
    }

    /// `mcp_list` answers a session's servers as its provider last said them,
    /// and the window hears a change as `mcp-changed`; `mcp_login` answers
    /// what the user does to sign in, `mcp_reconnect` asks the running CLI,
    /// and Grok, whose servers Crew does not read, is not reported. All
    /// three refuse a session that does not exist.
    #[tokio::test]
    async fn mcp_list_login_and_reconnect_answer_a_sessions_servers() {
        let dir = test_dir("mcp-status");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": dir.to_string_lossy() }))
                .await
                .result
                .expect("ws"),
        )
        .expect("workspace");
        let mut sessions = Vec::new();
        for (id, provider) in [(2, "claude"), (3, "grok")] {
            let params = serde_json::json!({
                "workspaceId": workspace.id, "kind": "terminal", "name": provider, "provider": provider,
                "model": "", "description": "", "autonomy": "ask"
            });
            let made = rpc(&mut ws, id, "session_create", params).await;
            let session: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");
            sessions.push(session.id);
        }

        let before = rpc(&mut ws, 4, "mcp_list", serde_json::json!({ "sessionId": sessions[0] })).await;
        let before: proto::McpStatus = serde_json::from_value(before.result.expect("status")).expect("status");
        assert_eq!(before, proto::McpStatus { servers: Vec::new(), reported: false });

        let servers = vec![
            proto::McpServer { name: "docs".into(), state: proto::McpState::Connected, error: None, sign_in: None },
            proto::McpServer { name: "sentry".into(), state: proto::McpState::NeedsAuth, error: None, sign_in: None },
        ];
        handle.turns.mcp_status().learn(&sessions[0], servers.clone());
        let heard = wait_event(&mut ws, "mcp-changed").await;
        let pushed: proto::McpChanged = serde_json::from_value(heard.payload).expect("push");
        assert_eq!(pushed.session_id, sessions[0]);
        assert_eq!(pushed.status, proto::McpStatus { servers: servers.clone(), reported: true });
        let listed = rpc(&mut ws, 5, "mcp_list", serde_json::json!({ "sessionId": sessions[0] })).await;
        let listed: proto::McpStatus = serde_json::from_value(listed.result.expect("status")).expect("status");
        assert_eq!(listed, pushed.status);

        let named = |session: &str, name: &str| serde_json::json!({ "sessionId": session, "name": name });
        let login = rpc(&mut ws, 6, "mcp_login", named(&sessions[0], "sentry")).await;
        assert!(login.ok, "{:?}", login.error);
        assert_eq!(
            login.result.expect("sign-in"),
            serde_json::json!({ "kind": "terminal", "command": ["claude", "mcp", "login", "sentry"] })
        );
        let unlisted = rpc(&mut ws, 7, "mcp_login", named(&sessions[0], "nothing")).await;
        assert!(!unlisted.ok);
        let down = rpc(&mut ws, 8, "mcp_reconnect", named(&sessions[0], "sentry")).await;
        assert!(!down.ok, "no CLI is running, so there is nothing to reconnect");

        let grok = rpc(&mut ws, 9, "mcp_list", serde_json::json!({ "sessionId": sessions[1] })).await;
        let grok: proto::McpStatus = serde_json::from_value(grok.result.expect("status")).expect("status");
        assert_eq!(grok, proto::McpStatus { servers: Vec::new(), reported: false });
        for (id, method) in [(10, "mcp_list"), (11, "mcp_login"), (12, "mcp_reconnect")] {
            let unknown = rpc(&mut ws, id, method, named("nobody", "x")).await;
            assert!(!unknown.ok, "{method} took a session that does not exist");
        }
        handle.shutdown();
    }

    /// A Grok whose `mcp list --json` says `a` and `b`, and whose `mcp
    /// disable` and `enable` keep what is off in a file beside it.
    fn write_fake_grok_mcp(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("grok");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, os, sys
state = os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), "grok-off")
off = open(state).read().split() if os.path.exists(state) else []
args = sys.argv[1:]
if args[:2] == ["mcp", "list"]:
    print(json.dumps([{"name": n, "command": "npx", "args": [n], "env": {"KEY": "secret"}, "enabled": n not in off, "scope": "user"} for n in ["a", "b"]]))
elif args[:2] == ["mcp", "disable"]:
    open(state, "w").write(" ".join(sorted(set(off + [args[2]]))))
    print("Disabled MCP server '%s'." % args[2])
elif args[:2] == ["mcp", "enable"]:
    open(state, "w").write(" ".join(n for n in off if n != args[2]))
    print("Enabled MCP server '%s'." % args[2])
"#,
        )
        .expect("fake grok");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    /// The lists, once a read of `provider` has landed and `done` holds.
    async fn provider_lists_until(
        ws: &mut Ws,
        id: &mut u32,
        provider: &str,
        done: impl Fn(&proto::ProviderInventory) -> bool,
    ) -> Vec<proto::ProviderInventory> {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(20);
        loop {
            *id += 1;
            let listed = rpc(ws, *id, "provider_servers_list", serde_json::json!({ "refresh": false })).await;
            let lists: Vec<proto::ProviderInventory> = serde_json::from_value(listed.result.expect("lists")).expect("lists");
            if lists.iter().any(|list| list.provider == provider && !list.checking && list.checked_at.is_some() && done(list)) {
                return lists;
            }
            assert!(tokio::time::Instant::now() < deadline, "{provider} never landed: {lists:?}");
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    /// `provider_servers_list` answers the lists it has at once and reads them
    /// again on `refresh`; `provider_server_off` keeps what is off and, for
    /// Grok, runs Grok's own disable. A provider whose CLI is not there is
    /// listed as not installed. The window hears each change as
    /// `provider-servers`.
    #[tokio::test]
    async fn provider_servers_are_listed_and_turned_off_in_crew() {
        let dir = test_dir("provider-servers");
        let _ = std::fs::remove_file(dir.join("grok-off"));
        let handle = test_serve(&dir);
        for name in ["claude", "codex", "opencode"] {
            handle.override_agent_binary(name, dir.join("missing").to_string_lossy());
        }
        handle.override_agent_binary("grok", write_fake_grok_mcp(&dir).to_string_lossy());
        let mut ws = connect_authed(&handle).await;

        let first = rpc(&mut ws, 1, "provider_servers_list", serde_json::json!({ "refresh": false })).await;
        let lists: Vec<proto::ProviderInventory> = serde_json::from_value(first.result.expect("lists")).expect("lists");
        let providers: Vec<_> = lists.iter().map(|list| list.provider.as_str()).collect();
        assert_eq!(providers, ["claude", "codex", "opencode", "grok"]);
        assert!(lists.iter().all(|list| list.checked_at.is_none() && !list.checking), "nothing is read unasked here");

        let refreshed = rpc(&mut ws, 2, "provider_servers_list", serde_json::json!({ "refresh": true })).await;
        assert!(refreshed.ok, "{:?}", refreshed.error);
        let heard = wait_event(&mut ws, "provider-servers").await;
        let pushed: Vec<proto::ProviderInventory> = serde_json::from_value(heard.payload).expect("push");
        assert_eq!(pushed.len(), 4);
        let mut id = 10;
        let lists = provider_lists_until(&mut ws, &mut id, "grok", |list| list.servers.len() == 2).await;
        let grok = lists.iter().find(|list| list.provider == "grok").unwrap();
        assert!(grok.installed);
        assert_eq!(grok.servers[0].target, "npx a");
        assert!(!serde_json::to_string(&grok.servers).unwrap().contains("secret"), "an env value reached a row");
        let claude = lists.iter().find(|list| list.provider == "claude").unwrap();
        assert!(!claude.installed && claude.servers.is_empty() && claude.error.is_none(), "{claude:?}");

        let off =
            rpc(&mut ws, 3, "provider_server_off", serde_json::json!({ "provider": "grok", "name": "a", "off": true })).await;
        assert!(off.ok, "{:?}", off.error);
        assert_eq!(std::fs::read_to_string(dir.join("grok-off")).unwrap(), "a", "Grok's own disable ran");
        let lists =
            provider_lists_until(&mut ws, &mut id, "grok", |list| list.servers.iter().any(|s| s.name == "a" && s.off_in_crew))
                .await;
        let grok = lists.iter().find(|list| list.provider == "grok").unwrap();
        assert_eq!(
            grok.servers.iter().map(|s| (s.name.as_str(), s.off_in_crew)).collect::<Vec<_>>(),
            [("a", true), ("b", false)]
        );
        let on =
            rpc(&mut ws, 4, "provider_server_off", serde_json::json!({ "provider": "grok", "name": "a", "off": false })).await;
        assert!(on.ok, "{:?}", on.error);
        assert_eq!(std::fs::read_to_string(dir.join("grok-off")).unwrap(), "");
        let claude_off =
            rpc(&mut ws, 5, "provider_server_off", serde_json::json!({ "provider": "claude", "name": "context7", "off": true }))
                .await;
        assert!(claude_off.ok, "{:?}", claude_off.error);
        let crew =
            rpc(&mut ws, 6, "provider_server_off", serde_json::json!({ "provider": "claude", "name": "crew", "off": true }))
                .await;
        assert!(!crew.ok, "Crew's own server is never off");

        let grok_sign_in =
            rpc(&mut ws, 7, "provider_server_sign_in", serde_json::json!({ "provider": "grok", "name": "a" })).await;
        assert!(!grok_sign_in.ok, "a command server has no sign-in");
        let unknown =
            rpc(&mut ws, 8, "provider_server_sign_in", serde_json::json!({ "provider": "nobody", "name": "figma" })).await;
        assert!(!unknown.ok, "no such provider");
        let stray = serde_json::json!({ "state": "nope", "url": "http://127.0.0.1:17899/callback?code=x&state=nope" });
        assert!(!rpc(&mut ws, 9, "provider_server_callback", stray).await.ok, "no sign-in waits for it");
        assert!(rpc(&mut ws, 10, "provider_server_sign_in_cancel", serde_json::json!({ "state": "nope" })).await.ok);
        let toggle =
            rpc(&mut ws, 11, "mcp_toggle", serde_json::json!({ "sessionId": "nobody", "name": "x", "enabled": false })).await;
        assert!(!toggle.ok, "no such session");
        handle.shutdown();
    }

    /// A request whose change to the user's queue the window hears of, as
    /// `mailbox-changed`: the event is broadcast by the handler, so either it
    /// or the response can reach the socket first.
    async fn request_until_queue_changes(ws: &mut Ws, id: u32, method: &str, params: Value) -> proto::Response {
        send_json(ws, &Request { id, method: method.into(), params }).await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let (mut response, mut heard) = (None, false);
        while response.is_none() || !heard {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("rpc timeout").expect("closed").expect("ws");
            let Message::Text(text) = msg else {
                continue;
            };
            if let Ok(reply) = serde_json::from_str::<proto::Response>(text.as_ref()) {
                if reply.id == id {
                    // A refusal changes nothing, so nothing is heard.
                    heard |= !reply.ok;
                    response = Some(reply);
                }
            } else if serde_json::from_str::<proto::Event>(text.as_ref()).is_ok_and(|event| event.event == "mailbox-changed") {
                heard = true;
            }
        }
        response.unwrap()
    }

    /// What the window's queue shows as waiting, first to go first.
    async fn waiting_texts(ws: &mut Ws, id: u32, session_id: &str) -> Vec<String> {
        let pending: Vec<proto::ThreadLetter> = serde_json::from_value(
            rpc(ws, id, "mailbox_pending", serde_json::json!({ "sessionId": session_id })).await.result.expect("pending"),
        )
        .expect("letters");
        pending.into_iter().filter(|letter| letter.queue == "waiting").map(|letter| letter.text).collect()
    }

    /// The user's queue over the wire: a message sent while a turn works is
    /// queued and answers how, the window hears each change to the queue, and
    /// Send now stops the turn for the queue to go as the next one.
    #[tokio::test]
    async fn the_user_queue_is_edited_reordered_and_sent_over_the_wire() {
        let dir = test_dir("user-queue");
        let handle = test_serve(&dir);
        handle.override_agent_binary("claude", write_fake_claude_slow(&dir).to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let cwd = dir.to_string_lossy().into_owned();
        let workspace: proto::Workspace = serde_json::from_value(
            rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": cwd })).await.result.expect("ws"),
        )
        .expect("workspace");
        let session: proto::Session = serde_json::from_value(
            rpc(
                &mut ws,
                2,
                "session_create",
                serde_json::json!({
                    "workspaceId": workspace.id, "kind": "terminal", "name": "mine", "provider": "claude",
                    "model": "", "description": "", "autonomy": "full", "view": "chat"
                }),
            )
            .await
            .result
            .expect("session"),
        )
        .expect("session");
        let send =
            |text: &str, mode: &str| serde_json::json!({ "sessionId": session.id, "cwd": cwd, "text": text, "mode": mode });

        let first: TurnStarted =
            serde_json::from_value(rpc(&mut ws, 3, "turn_start", send("SLEEP", "auto")).await.result.expect("started"))
                .expect("started");
        assert_eq!(first.delivery.as_deref(), Some("started"));
        let mut letters = Vec::new();
        for (id, text) in [(4, "two"), (5, "three"), (6, "four")] {
            let queued: TurnStarted =
                serde_json::from_value(rpc(&mut ws, id, "turn_start", send(text, "queue")).await.result.expect("queued"))
                    .expect("queued");
            assert_eq!(queued.delivery.as_deref(), Some("queued"), "{text}");
            letters.push(queued.letter_id.expect("letter"));
        }
        assert_eq!(waiting_texts(&mut ws, 7, &session.id).await, ["two", "three", "four"]);

        let reordered = request_until_queue_changes(
            &mut ws,
            8,
            "mailbox_reorder",
            serde_json::json!({ "sessionId": session.id, "letterIds": [letters[2], letters[0]] }),
        )
        .await;
        assert!(reordered.ok, "{:?}", reordered.error);
        let edited = request_until_queue_changes(
            &mut ws,
            9,
            "mailbox_edit",
            serde_json::json!({ "sessionId": session.id, "letterId": letters[0], "text": "two, edited", "files": ["/tmp/a.md"] }),
        )
        .await;
        assert!(edited.ok, "{:?}", edited.error);
        let dropped = request_until_queue_changes(
            &mut ws,
            10,
            "mailbox_dispose",
            serde_json::json!({ "sessionId": session.id, "letterId": letters[1] }),
        )
        .await;
        assert!(dropped.ok, "{:?}", dropped.error);
        assert_eq!(waiting_texts(&mut ws, 11, &session.id).await, ["four", "two, edited"]);
        // The turn's own message is not the user's to edit.
        let own = request_until_queue_changes(
            &mut ws,
            12,
            "mailbox_edit",
            serde_json::json!({ "sessionId": session.id, "letterId": first.letter_id, "text": "x" }),
        )
        .await;
        assert!(!own.ok && own.error.as_deref().is_some_and(|error| error.contains("already took")), "{:?}", own.error);

        let now: TurnStarted = serde_json::from_value(
            request_until_queue_changes(
                &mut ws,
                13,
                "turn_send_now",
                serde_json::json!({ "sessionId": session.id, "letterId": letters[0] }),
            )
            .await
            .result
            .expect("sent"),
        )
        .expect("sent");
        assert_eq!(now.letter_id.as_deref(), Some(letters[0].as_str()));
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut req = 20u32;
        let snap = loop {
            let snap = transcript_of(&mut ws, req, &session.id).await;
            req += 1;
            let users = snap.blocks.iter().filter(|block| block.role == proto::BlockRole::User).count();
            if users == 3 && !snap.working {
                break snap;
            }
            assert!(tokio::time::Instant::now() < deadline, "the queue never went over: {:?}", snap.blocks);
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        };
        let said: Vec<&str> =
            snap.blocks.iter().filter(|block| block.role == proto::BlockRole::User).map(|block| block.text.as_str()).collect();
        assert_eq!(said, ["SLEEP", "two, edited", "four"], "Send now puts its letter at the head");
        assert!(waiting_texts(&mut ws, req, &session.id).await.is_empty());
        handle.shutdown();
    }

    /// The token in daemon.json speaks as the user, in the workspace the call
    /// names by a path inside it.
    #[tokio::test]
    async fn the_user_token_calls_in_the_workspace_it_names() {
        let dir = test_dir("user-token");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let cwd = dir.to_string_lossy().into_owned();
        let (workspace, bot, _) = seed_terminal(&mut ws, &cwd).await;
        let socket = bridge.info().expect("info").socket_path;
        for named in [cwd.clone(), workspace.clone()] {
            let reply = unix_call(
                &socket,
                &serde_json::json!({
                    "token": bridge.user_token(),
                    "workspace": named,
                    "method": "tools/call",
                    "params": { "name": "list_peers", "arguments": {} }
                }),
            );
            let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
            assert!(text.contains(&bot), "{named}: {reply}");
        }
        let reply = list_peers_as(&socket, &bridge.user_token());
        let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
        assert!(text.contains("--workspace"), "{reply}");
        handle.shutdown();
    }

    /// The process tools are registered: listed to a bot, and answering
    /// with the process the window made, in the caller's workspace.
    #[tokio::test]
    async fn list_processes_answers_over_the_bridge() {
        let dir = test_dir("process-tools");
        let (handle, bridge) = test_serve_bridged(&dir);
        let mut ws = connect_authed(&handle).await;
        let cwd = dir.to_string_lossy().into_owned();
        let (workspace, bot, _) = seed_terminal(&mut ws, &cwd).await;
        let created = rpc(
            &mut ws,
            4,
            "process_create",
            serde_json::json!({ "workspaceId": workspace, "name": "web", "command": "sleep 30" }),
        )
        .await;
        assert!(created.ok, "{:?}", created.error);
        let socket = bridge.info().expect("info").socket_path;
        let token = bridge.mint(&bot);

        let listed = unix_call(&socket, &serde_json::json!({ "token": token, "method": "tools/catalog" }));
        assert!(listed["result"]["tools"].to_string().contains("list_processes"), "{listed}");
        for (token, workspace) in [(token.clone(), None), (bridge.user_token(), Some(workspace.clone()))] {
            let reply = unix_call(
                &socket,
                &serde_json::json!({
                    "token": token,
                    "workspace": workspace,
                    "method": "tools/call",
                    "params": { "name": "list_processes", "arguments": {} }
                }),
            );
            let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
            let rows: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
            assert_eq!(rows[0]["name"], "web", "{reply}");
            assert_eq!(rows[0]["created_by"], "the user", "{reply}");
        }

        // The bot runs on auto: a new command no one reviewed is the user's to add, so it is refused.
        let reply = unix_call(
            &socket,
            &serde_json::json!({
                "token": token,
                "method": "tools/call",
                "params": { "name": "save_process", "arguments": { "name": "api", "command": "sleep 30" } }
            }),
        );
        let text = reply["result"]["content"][0]["text"].as_str().unwrap_or("");
        assert_eq!(reply["result"]["isError"], true, "{reply}");
        assert!(text.starts_with("With auto autonomy you cannot create a process"), "{reply}");
        handle.shutdown();
    }

    #[test]
    fn daemon_json_is_private_and_goes_with_its_daemon() {
        use std::os::unix::fs::PermissionsExt;
        let dir = test_dir(&format!("daemon-file-{}", random_token()));
        let file = proto::DaemonFile {
            url: "ws://127.0.0.1:1".into(),
            token: "t".into(),
            socket: "/s".into(),
            user_token: "u".into(),
            version: "0".into(),
            pid: Some(7),
        };
        let path = write_daemon_file(&dir, &file).expect("write");
        let mode = std::fs::metadata(&path).expect("meta").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let read: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("json");
        assert_eq!(read["userToken"], "u");
        assert_eq!(read["socket"], "/s");
        // Somebody else's file stays.
        remove_daemon_file(&dir, "ws://127.0.0.1:2");
        assert!(path.exists());
        remove_daemon_file(&dir, &file.url);
        assert!(!path.exists());
    }

    fn unix_call(path: &str, payload: &serde_json::Value) -> serde_json::Value {
        let mut stream = std::os::unix::net::UnixStream::connect(path).expect("unix");
        use std::io::{BufRead, Write};
        writeln!(stream, "{payload}").expect("write");
        let mut reply = String::new();
        std::io::BufReader::new(stream).read_line(&mut reply).expect("read");
        serde_json::from_str(&reply).expect("json")
    }

    fn write_fake_claude(dir: &std::path::Path) -> std::path::PathBuf {
        write_fake_claude_script(dir, false, false)
    }

    /// A claude that asks to run a command made of the prompt it was given, so an approval
    /// request holds what the user typed.
    fn write_fake_claude_approval_echo(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-approval-echo");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, sys
print(json.dumps({"type":"system","subtype":"init"}), flush=True)
for line in sys.stdin:
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({"type":"control_response"}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    print(json.dumps({"type":"control_request","request_id":"c1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"echo " + line}}}), flush=True)
    for answer in sys.stdin:
        try:
            if json.loads(answer).get("type") == "control_response":
                break
        except Exception:
            continue
    print(json.dumps({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"done " + line}}}), flush=True)
    print(json.dumps({"type":"result","subtype":"success","usage":{"input_tokens":1,"output_tokens":1}}), flush=True)
"#,
        )
        .expect("fake claude");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    fn write_fake_claude_approval(dir: &std::path::Path) -> std::path::PathBuf {
        write_fake_claude_script(dir, true, false)
    }

    fn write_fake_claude_approval_tool(dir: &std::path::Path) -> std::path::PathBuf {
        write_fake_claude_script(dir, true, true)
    }

    fn write_fake_claude_script(dir: &std::path::Path, approval: bool, after_tool: bool) -> std::path::PathBuf {
        let path = dir.join(if after_tool {
            "fake-claude-approval-tool"
        } else if approval {
            "fake-claude-approval"
        } else {
            "fake-claude"
        });
        let wait_approval = if approval { "True" } else { "False" };
        let emit_tool = if after_tool { "True" } else { "False" };
        std::fs::write(
            &path,
            format!(
                r#"#!/usr/bin/env python3
import json, sys, time
WAIT_APPROVAL = {wait_approval}
EMIT_TOOL = {emit_tool}
print(json.dumps({{"type":"system","subtype":"init"}}), flush=True)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({{"type":"control_response"}}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    if WAIT_APPROVAL:
        print(json.dumps({{
            "type": "control_request",
            "request_id": "c1",
            "request": {{"subtype": "can_use_tool", "tool_name": "Bash", "input": {{"command": "ls"}}}}
        }}), flush=True)
        for line2 in sys.stdin:
            try:
                rec2 = json.loads(line2)
            except Exception:
                continue
            if rec2.get("type") == "control_response":
                break
        if EMIT_TOOL:
            print(json.dumps({{
                "type": "stream_event",
                "event": {{
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {{"command": "ls"}}}}
                }}
            }}), flush=True)
    time.sleep(0.25)
    print(json.dumps({{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"hello"}}}}}}), flush=True)
    print(json.dumps({{"type":"result","subtype":"success","usage":{{"input_tokens":1,"output_tokens":1}}}}), flush=True)
"#
            ),
        )
        .expect("fake claude");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    fn write_fake_claude_hang_init(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-hang-init");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import time
time.sleep(60)
"#,
        )
        .expect("fake claude hang");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    fn write_fake_claude_error(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-error");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, sys
print(json.dumps({"type":"system","subtype":"init"}), flush=True)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({"type":"control_response"}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    print(json.dumps({"type":"result","subtype":"error","is_error":True,"result":"Claude exploded"}), flush=True)
"#,
        )
        .expect("fake claude error");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    fn write_fake_codex_failed(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-codex-failed");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
# A `codex app-server` whose turn fails, for the paths Crew drives.
import json, sys
def out(m): print(json.dumps(m), flush=True)
for line in sys.stdin:
    m = json.loads(line)
    rid, method = m.get("id"), m.get("method")
    if rid is None:
        continue
    if method == "initialize":
        out({"id": rid, "result": {}})
    elif method == "thread/start":
        out({"id": rid, "result": {"thread": {"id": "thr-1"}}})
    elif method == "turn/start":
        out({"id": rid, "result": {"turn": {"id": "turn-1", "status": "inProgress"}}})
        out({"method": "turn/completed", "params": {"threadId": "thr-1", "turn": {"id": "turn-1", "status": "failed", "error": {"message": "Codex exploded"}}}})
"#,
        )
        .expect("fake codex");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    async fn seed_bot(ws: &mut Ws, cwd: &str) -> String {
        seed_bot_provider(ws, cwd, "claude").await
    }

    async fn seed_bot_provider(ws: &mut Ws, cwd: &str, provider: &str) -> String {
        send_json(
            ws,
            &Request { id: 1, method: "workspace_create".into(), params: serde_json::json!({ "name": "w", "path": cwd }) },
        )
        .await;
        let workspace: proto::Workspace =
            serde_json::from_value(wait_response(ws, 1).await.result.expect("ws")).expect("workspace");
        send_json(
            ws,
            &Request {
                id: 2,
                method: "session_create".into(),
                params: serde_json::json!({
                    "workspaceId": workspace.id,
                    "kind": "bot",
                    "name": "A",
                    "provider": provider,
                    "model": "m",
                    "description": "",
                    "autonomy": "ask"
                }),
            },
        )
        .await;
        let session: proto::Session =
            serde_json::from_value(wait_response(ws, 2).await.result.expect("session")).expect("session");
        session.id
    }

    #[tokio::test]
    async fn turn_survives_disconnect() {
        let dir = test_dir("turn-disconnect");
        let handle = test_serve(&dir);
        let fake = write_fake_claude(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        send_json(
            &mut ws,
            &Request {
                id: 3,
                method: "turn_start".into(),
                params: serde_json::json!({
                    "sessionId": session_id,
                    "cwd": dir.to_string_lossy(),
                    "text": "hi"
                }),
            },
        )
        .await;
        let started = wait_response(&mut ws, 3).await;
        assert!(started.ok, "{}", started.error.unwrap_or_default());
        drop(ws);
        let mut ws = connect_authed(&handle).await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut req = 1u32;
        let snap = loop {
            let snap = transcript_of(&mut ws, req, &session_id).await;
            req += 1;
            if !snap.working {
                break snap;
            }
            assert!(tokio::time::Instant::now() < deadline, "turn still working after disconnect");
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        };
        assert!(snap.blocks.iter().any(|b| b.role == proto::BlockRole::Assistant && b.text.contains("hello")));
        handle.shutdown();
    }

    #[tokio::test]
    async fn turn_respond_unblocks_approval() {
        let dir = test_dir("turn-approval");
        let handle = test_serve(&dir);
        let fake = write_fake_claude_approval(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        send_json(
            &mut ws,
            &Request {
                id: 3,
                method: "turn_start".into(),
                params: serde_json::json!({
                    "sessionId": session_id,
                    "cwd": dir.to_string_lossy(),
                    "text": "hi"
                }),
            },
        )
        .await;
        assert!(wait_response(&mut ws, 3).await.ok);
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut request_id = None;
        while request_id.is_none() {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("approval timeout").expect("closed").expect("ws");
            if let Message::Text(text) = msg {
                if let Ok(event) = serde_json::from_str::<proto::Event>(text.as_ref()) {
                    if event.event == "transcript-apply" {
                        if let Ok(apply) = serde_json::from_value::<proto::TranscriptApply>(event.payload) {
                            if let crew_protocol::HarnessEvent::ApprovalRequested { request_id: id, .. } = apply.event {
                                request_id = Some(id);
                            }
                        }
                    }
                }
            }
        }
        send_json(
            &mut ws,
            &Request {
                id: 4,
                method: "turn_respond".into(),
                params: serde_json::json!({
                    "sessionId": session_id,
                    "requestId": request_id.unwrap(),
                    "decision": "allow"
                }),
            },
        )
        .await;
        assert!(wait_response(&mut ws, 4).await.ok);
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        let snap = transcript_of(&mut ws, 5, &session_id).await;
        let approval = snap.blocks.iter().find(|b| b.approval.is_some());
        let row = approval.expect("approval block").approval.as_ref().expect("approval");
        assert_eq!(row.decided, Some(proto::ApprovalDecision::Allow));
        handle.shutdown();
    }

    #[tokio::test]
    async fn allowed_tool_row_keeps_decided() {
        let dir = test_dir("turn-approval-tool");
        let handle = test_serve(&dir);
        let fake = write_fake_claude_approval_tool(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        start_turn(&mut ws, 3, &session_id, dir.to_str().unwrap()).await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut request_id = None;
        while request_id.is_none() {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("approval timeout").expect("closed").expect("ws");
            if let Message::Text(text) = msg {
                if let Ok(event) = serde_json::from_str::<proto::Event>(text.as_ref()) {
                    if event.event == "transcript-apply" {
                        if let Ok(apply) = serde_json::from_value::<proto::TranscriptApply>(event.payload) {
                            if let crew_protocol::HarnessEvent::ApprovalRequested { request_id: id, .. } = apply.event {
                                request_id = Some(id);
                            }
                        }
                    }
                }
            }
        }
        send_json(
            &mut ws,
            &Request {
                id: 4,
                method: "turn_respond".into(),
                params: serde_json::json!({
                    "sessionId": session_id,
                    "requestId": request_id.unwrap(),
                    "decision": "allow"
                }),
            },
        )
        .await;
        assert!(wait_response(&mut ws, 4).await.ok);
        wait_status(&mut ws, &session_id, "done").await;
        let snap = transcript_of(&mut ws, 5, &session_id).await;
        let tool = snap.blocks.iter().find(|b| b.role == proto::BlockRole::Tool).expect("folded tool row");
        assert_eq!(tool.approval.as_ref().and_then(|row| row.decided.clone()), Some(proto::ApprovalDecision::Allow));
        handle.shutdown();
    }

    async fn start_turn(ws: &mut Ws, id: u32, session_id: &str, cwd: &str) {
        send_json(
            ws,
            &Request {
                id,
                method: "turn_start".into(),
                params: serde_json::json!({
                    "sessionId": session_id,
                    "cwd": cwd,
                    "text": "hi"
                }),
            },
        )
        .await;
        assert!(wait_response(ws, id).await.ok);
    }

    async fn wait_status(ws: &mut Ws, session_id: &str, want: &str) -> proto::SessionStatusEvent {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("status timeout").expect("closed").expect("ws");
            if let Some(status) = status_in(&msg, session_id, want) {
                return status;
            }
        }
    }

    fn status_in(msg: &Message, session_id: &str, want: &str) -> Option<proto::SessionStatusEvent> {
        let Message::Text(text) = msg else {
            return None;
        };
        let event = serde_json::from_str::<proto::Event>(text.as_ref()).ok()?;
        if event.event != "session-status" {
            return None;
        }
        let status = serde_json::from_value::<proto::SessionStatusEvent>(event.payload).ok()?;
        (status.session_id == session_id && status.status == want).then_some(status)
    }

    /// Send a request whose work ends in `want`, and wait for both. The status
    /// event is broadcast by the turn thread and the response is written by the
    /// handler, so either can reach the socket first; waiting for the response
    /// alone would read past, and drop, a status that beat it.
    async fn request_until_status(ws: &mut Ws, request: &Request, session_id: &str, want: &str) -> proto::Response {
        send_json(ws, request).await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut response = None;
        let mut reached = false;
        while response.is_none() || !reached {
            let msg = tokio::time::timeout_at(deadline, ws.next())
                .await
                .expect(if response.is_none() { "rpc timeout" } else { "status timeout" })
                .expect("closed")
                .expect("ws");
            if status_in(&msg, session_id, want).is_some() {
                reached = true;
            } else if let Message::Text(text) = &msg {
                if let Ok(reply) = serde_json::from_str::<proto::Response>(text.as_ref()) {
                    if reply.id == request.id {
                        response = Some(reply);
                    }
                }
            }
        }
        response.unwrap()
    }

    /// `start_turn` for a turn that ends on its own, waiting until it has.
    async fn start_turn_until(ws: &mut Ws, id: u32, session_id: &str, cwd: &str, want: &str) {
        let request = Request {
            id,
            method: "turn_start".into(),
            params: serde_json::json!({
                "sessionId": session_id,
                "cwd": cwd,
                "text": "hi"
            }),
        };
        assert!(request_until_status(ws, &request, session_id, want).await.ok);
    }

    async fn transcript_of(ws: &mut Ws, id: u32, session_id: &str) -> proto::MessagePage {
        send_json(ws, &Request { id, method: "transcript_tail".into(), params: serde_json::json!({ "sessionId": session_id }) })
            .await;
        serde_json::from_value(wait_response(ws, id).await.result.expect("page")).expect("page")
    }

    fn system_errors(snap: &proto::MessagePage) -> Vec<&str> {
        snap.blocks.iter().filter(|b| b.role == proto::BlockRole::System).map(|b| b.text.as_str()).collect()
    }

    #[tokio::test]
    async fn stop_during_claude_init_ends_idle() {
        let dir = test_dir("turn-stop-init");
        let handle = test_serve(&dir);
        let fake = write_fake_claude_hang_init(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        start_turn(&mut ws, 3, &session_id, dir.to_str().unwrap()).await;
        let stop = Request { id: 4, method: "turn_stop".into(), params: serde_json::json!({ "sessionId": session_id }) };
        assert!(request_until_status(&mut ws, &stop, &session_id, "idle").await.ok);
        let snap = transcript_of(&mut ws, 5, &session_id).await;
        assert_eq!(snap.status, "idle");
        assert!(!snap.working);
        let systems: Vec<&str> =
            snap.blocks.iter().filter(|b| b.role == proto::BlockRole::System).map(|b| b.text.as_str()).collect();
        assert_eq!(systems, vec!["Stopped"]);
        handle.shutdown();
    }

    #[tokio::test]
    async fn claude_is_error_fails_the_turn() {
        let dir = test_dir("turn-claude-error");
        let handle = test_serve(&dir);
        let fake = write_fake_claude_error(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;
        start_turn_until(&mut ws, 3, &session_id, dir.to_str().unwrap(), "error").await;
        let snap = transcript_of(&mut ws, 4, &session_id).await;
        assert_eq!(snap.status, "error");
        let errors = system_errors(&snap);
        assert_eq!(errors, vec!["Claude exploded"]);
        handle.shutdown();
    }

    #[tokio::test]
    async fn codex_turn_failed_fails_the_turn() {
        let dir = test_dir("turn-codex-failed");
        let handle = test_serve(&dir);
        let fake = write_fake_codex_failed(&dir);
        handle.override_agent_binary("codex", fake.to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot_provider(&mut ws, dir.to_str().unwrap(), "codex").await;
        start_turn_until(&mut ws, 3, &session_id, dir.to_str().unwrap(), "error").await;
        let snap = transcript_of(&mut ws, 4, &session_id).await;
        assert_eq!(snap.status, "error");
        let errors = system_errors(&snap);
        assert_eq!(errors, vec!["Codex exploded"]);
        handle.shutdown();
    }

    #[tokio::test]
    async fn second_client_sees_user_block_before_delta() {
        let dir = test_dir("turn-two-clients");
        let handle = test_serve(&dir);
        let fake = write_fake_claude(&dir);
        handle.override_agent_binary("claude", fake.to_string_lossy().into_owned());
        let mut starter = connect_authed(&handle).await;
        let mut watcher = connect_authed(&handle).await;
        let session_id = seed_bot(&mut starter, dir.to_str().unwrap()).await;
        start_turn(&mut starter, 3, &session_id, dir.to_str().unwrap()).await;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut saw_user = false;
        loop {
            let msg =
                tokio::time::timeout_at(deadline, watcher.next()).await.expect("apply timeout").expect("closed").expect("ws");
            let Message::Text(text) = msg else {
                continue;
            };
            let Ok(event) = serde_json::from_str::<proto::Event>(text.as_ref()) else {
                continue;
            };
            if event.event != "transcript-apply" {
                continue;
            }
            let Ok(apply) = serde_json::from_value::<proto::TranscriptApply>(event.payload) else {
                continue;
            };
            if apply.session_id != session_id {
                continue;
            }
            match apply.event {
                crew_protocol::HarnessEvent::UserMessage { text, .. } => {
                    assert_eq!(text, "hi");
                    saw_user = true;
                }
                crew_protocol::HarnessEvent::MessageDelta { .. } => {
                    assert!(saw_user, "watcher saw a delta before the user block");
                    break;
                }
                _ => {}
            }
        }
        assert!(saw_user);
        handle.shutdown();
    }

    async fn attach_pty(ws: &mut Ws, id: u32, pty: &str, from: u64) -> proto::PtyAttached {
        send_json(ws, &Request { id, method: "pty_attach".into(), params: serde_json::json!({ "id": pty, "from": from }) }).await;
        let response = wait_response(ws, id).await;
        assert!(response.ok, "{}", response.error.unwrap_or_default());
        serde_json::from_value(response.result.expect("attach result")).expect("PtyAttached")
    }

    async fn drain_and_ack(ws: &mut Ws, pty: &str, mut req: u32, want: usize) -> u64 {
        let mut got = 0usize;
        let mut processed = 0u64;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        while got < want {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("drain timeout").expect("closed").expect("ws");
            if let Message::Binary(bytes) = msg {
                if bytes.len() >= 4 {
                    let n = bytes.len() - 4;
                    got += n;
                    processed += n as u64;
                    req += 1;
                    send_json(
                        ws,
                        &Request {
                            id: req,
                            method: "pty_ack".into(),
                            params: serde_json::json!({ "id": pty, "processed": processed }),
                        },
                    )
                    .await;
                }
            }
        }
        processed
    }

    async fn ack_forever(ws: &mut Ws, pty: &str, mut req: u32) {
        let mut processed = 0u64;
        while let Some(Ok(msg)) = ws.next().await {
            if let Message::Binary(bytes) = msg {
                if bytes.len() >= 4 {
                    processed += (bytes.len() - 4) as u64;
                    req += 1;
                    send_json(
                        ws,
                        &Request {
                            id: req,
                            method: "pty_ack".into(),
                            params: serde_json::json!({ "id": pty, "processed": processed }),
                        },
                    )
                    .await;
                }
            }
        }
    }

    async fn next_binary(ws: &mut Ws) -> Vec<u8> {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("binary timeout").expect("closed").expect("ws");
            if let Message::Binary(bytes) = msg {
                if bytes.len() >= 4 {
                    return bytes[4..].to_vec();
                }
            }
        }
    }

    async fn collect_bytes(ws: &mut Ws, duration: std::time::Duration) -> usize {
        let deadline = tokio::time::Instant::now() + duration;
        let mut got = 0usize;
        loop {
            match tokio::time::timeout_at(deadline, ws.next()).await {
                Ok(Some(Ok(Message::Binary(bytes)))) if bytes.len() >= 4 => {
                    got += bytes.len() - 4;
                }
                Ok(Some(Ok(_))) => {}
                _ => break,
            }
        }
        got
    }

    fn assert_digit_run(bytes: &[u8]) {
        assert!(bytes.len() >= 2, "need a run to check order");
        for window in bytes.windows(2) {
            let step = (i16::from(window[1]) - i16::from(window[0]) + 10) % 10;
            assert_eq!(step, 1, "unordered or duplicate bytes around {window:?}");
        }
    }

    async fn wait_event(ws: &mut Ws, name: &str) -> proto::Event {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("event timeout").expect("closed").expect("ws");
            if let Message::Text(text) = msg {
                if let Ok(event) = serde_json::from_str::<proto::Event>(text.as_ref()) {
                    if event.event == name {
                        return event;
                    }
                }
            }
        }
    }

    async fn wait_response(ws: &mut Ws, id: u32) -> proto::Response {
        wait_one_of(ws, &[id]).await
    }

    async fn wait_one_of(ws: &mut Ws, ids: &[u32]) -> proto::Response {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("rpc timeout").expect("closed").expect("ws");
            if let Message::Text(text) = msg {
                if let Ok(response) = serde_json::from_str::<proto::Response>(text.as_ref()) {
                    if ids.contains(&response.id) {
                        return response;
                    }
                }
            }
        }
    }

    async fn wait_bytes(ws: &mut Ws, needle: &[u8]) -> Vec<u8> {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut acc = Vec::new();
        loop {
            let msg = tokio::time::timeout_at(deadline, ws.next()).await.expect("stream timeout").expect("closed").expect("ws");
            if let Message::Binary(bytes) = msg {
                if bytes.len() >= 4 {
                    acc.extend_from_slice(&bytes[4..]);
                }
                if acc.windows(needle.len()).any(|w| w == needle) {
                    return acc;
                }
            }
        }
    }

    /// The nonce is written before the turn is attempted, so a `turn_start`
    /// that *failed* has still burned its id. The client's retry — the whole
    /// reason the nonce exists — is answered with a success it never got.
    #[tokio::test]
    async fn a_retry_after_a_failed_turn_start_is_not_swallowed() {
        let dir = test_dir("nonce-retry");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        send_json(
            &mut ws,
            &Request {
                id: 1,
                method: "workspace_create".into(),
                params: serde_json::json!({ "name": "w", "path": dir.to_string_lossy() }),
            },
        )
        .await;
        let _workspace: proto::Workspace =
            serde_json::from_value(wait_response(&mut ws, 1).await.result.expect("ws")).expect("workspace");
        // A session that does not exist: `TurnHost::start` refuses it outright,
        // which is the same shape of refusal as "Turn already running".
        let send = serde_json::json!({
            "sessionId": "no-such-session",
            "cwd": dir.to_string_lossy(),
            "text": "hi",
            "nonce": "n-1"
        });
        send_json(&mut ws, &Request { id: 3, method: "turn_start".into(), params: send.clone() }).await;
        let first = wait_response(&mut ws, 3).await;
        assert!(!first.ok, "the first send should have failed");

        // The client never got a turn, so it replays the same Enter.
        send_json(&mut ws, &Request { id: 4, method: "turn_start".into(), params: send }).await;
        let retry = wait_response(&mut ws, 4).await;
        assert!(!retry.ok, "the retry was answered with success ({:?}) although no turn ever ran", retry.result);
    }

    /// The window asks again when the socket drops under a send, which may be
    /// while the first is still starting: told it went, it would drop the words
    /// of a message that is then refused.
    #[tokio::test]
    async fn a_repeat_of_a_send_still_starting_gets_its_answer() {
        let dir = test_dir("nonce-race");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let made = workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
        let session = session::create(
            &store,
            made.id,
            "terminal".into(),
            "x".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "full".into(),
        )
        .expect("session")
        .id;
        let sends = Sends::default();
        let started = |working| TurnStarted { working, delivery: None, letter_id: None };
        let race = |nonce: &'static str, answer: Result<TurnStarted, String>| {
            let (sends, store, session) = (sends.clone(), store.clone(), session.clone());
            async move {
                let (began, begun) = oneshot::channel::<()>();
                let (go, wait) = std_mpsc::channel::<()>();
                let first = tokio::spawn({
                    let (sends, store, session) = (sends.clone(), store.clone(), session.clone());
                    async move {
                        start_once(&sends, &store, session, nonce.into(), move || {
                            let _ = began.send(());
                            let _ = wait.recv();
                            answer
                        })
                        .await
                    }
                });
                begun.await.expect("the first is starting");
                let second =
                    tokio::spawn(
                        async move { start_once(&sends, &store, session, nonce.into(), || panic!("it ran twice")).await },
                    );
                tokio::time::sleep(Duration::from_millis(100)).await;
                assert!(!second.is_finished(), "the repeat was answered before the first");
                go.send(()).unwrap();
                (first.await.unwrap(), second.await.unwrap())
            }
        };

        let (first, second) = race("refused", Err("No".into())).await;
        assert_eq!((first.unwrap_err(), second.unwrap_err()), ("No".to_string(), "No".to_string()));
        // Refused, its id is free: pressing Enter again runs.
        assert!(start_once(&sends, &store, session.clone(), "refused".into(), move || Ok(started(true))).await.unwrap().working);

        let (first, second) = race("taken", Ok(started(true))).await;
        assert!(first.unwrap().working && second.unwrap().working);
        // Taken, a later repeat does not run it again.
        assert!(!start_once(&sends, &store, session.clone(), "taken".into(), || panic!("it ran twice")).await.unwrap().working);
        assert!(sends.0.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn two_floods_never_cross_streams() {
        let dir = test_dir("pty-cross");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let script = |mark: char| {
            format!(
                "import sys,threading\ndef rd():\n    for l in sys.stdin:\n        sys.stdout.write('IN'+l.strip()+'\\n'); sys.stdout.flush()\nthreading.Thread(target=rd,daemon=True).start()\nwhile True:\n    sys.stdout.write('{mark}'*200+'\\n'); sys.stdout.flush()\n"
            )
        };
        let mut streams = HashMap::new();
        for (req, (pty, mark)) in [("a", 'P'), ("b", 'Q')].into_iter().enumerate() {
            let req = req as u32 + 1;
            send_json(
                &mut ws,
                &Request {
                    id: req,
                    method: "pty_spawn".into(),
                    params: serde_json::to_value(PtySpawn {
                        id: pty.into(),
                        cwd: std::env::temp_dir().to_string_lossy().into_owned(),
                        command: vec!["/usr/bin/python3".into(), "-c".into(), script(mark)],
                        cols: 80,
                        rows: 24,
                        reuse: None,
                        dark: None,
                        anywhere: None,
                        workspace_id: None,
                    })
                    .unwrap(),
                },
            )
            .await;
            let stream = wait_response(&mut ws, req).await.result.and_then(|v| v.as_u64()).expect("stream") as u32;
            streams.insert(stream, pty);
        }
        // Not waited for: what came meanwhile would be thrown away unacked, and a flood that is not acked stops.
        let attaches = HashMap::from([(11, "a"), (12, "b")]);
        for (id, pty) in &attaches {
            let params = serde_json::json!({ "id": pty, "from": 0 });
            send_json(&mut ws, &Request { id: *id, method: "pty_attach".into(), params }).await;
        }
        let mut got: HashMap<&str, Vec<u8>> = HashMap::new();
        let mut processed: HashMap<&str, u64> = HashMap::new();
        let mut req = 100u32;
        // One can flood long before the other has started: until both heard what was typed.
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(60);
        let mut sent = 0;
        let mut heard: HashSet<&str> = HashSet::new();
        while heard.len() < 2 || got.values().map(Vec::len).sum::<usize>() < 8 * 1024 * 1024 {
            let Ok(Some(Ok(msg))) = tokio::time::timeout_at(deadline, ws.next()).await else { break };
            if let Message::Text(text) = &msg {
                let answer = serde_json::from_str::<proto::Response>(text.as_ref()).ok();
                if let Some((pty, answer)) = answer.and_then(|answer| Some((*attaches.get(&answer.id)?, answer))) {
                    let attached: proto::PtyAttached = serde_json::from_value(answer.result.expect("attached")).unwrap();
                    processed.insert(pty, attached.start);
                }
            }
            let Message::Binary(frame) = msg else { continue };
            let stream = u32::from_le_bytes(frame[..4].try_into().unwrap());
            let pty = streams[&stream];
            let all = got.entry(pty).or_default();
            let new = all.len().saturating_sub(3);
            all.extend_from_slice(&frame[4..]);
            if all[new..].windows(4).any(|w| w == if pty == "a" { b"INxa" } else { b"INyb" }) {
                heard.insert(pty);
            }
            let done = processed.entry(pty).or_default();
            *done += (frame.len() - 4) as u64;
            req += 1;
            send_json(
                &mut ws,
                &Request { id: req, method: "pty_ack".into(), params: serde_json::json!({ "id": pty, "processed": *done }) },
            )
            .await;
            if sent < 200 && req % 20 == 0 {
                for (s, p) in &streams {
                    let tag = if *p == "a" { "xa" } else { "yb" };
                    let mut f = Vec::from(s.to_le_bytes());
                    f.extend_from_slice(format!("{tag}{sent}\n").as_bytes());
                    ws.send(Message::Binary(f.into())).await.unwrap();
                }
                sent += 1;
            }
        }
        let a = &got["a"];
        let b = &got["b"];
        assert!(!a.contains(&b'Q') && !a.windows(2).any(|w| w == b"yb"), "b leaked into a");
        assert!(!b.contains(&b'P') && !b.windows(2).any(|w| w == b"xa"), "a leaked into b");
        assert!(a.windows(4).any(|w| w == b"INxa") && b.windows(4).any(|w| w == b"INyb"), "input did not arrive");
        handle.shutdown();
    }

    pub(crate) async fn rpc(ws: &mut Ws, id: u32, method: &str, params: Value) -> proto::Response {
        send_json(ws, &Request { id, method: method.into(), params }).await;
        wait_response(ws, id).await
    }

    fn git(dir: &std::path::Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=crew", "-c", "user.email=crew@test", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .expect("git");
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    /// Calls that panic, for the tests: in the call itself, and on a thread that has the database.
    pub(super) async fn provoke(hosts: &Hosts, method: &str) {
        match method {
            "test_panic" => {
                tokio::task::yield_now().await;
                panic!("provoked");
            }
            "test_panic_store" => {
                let store = hosts.store.clone();
                let answer: Result<(), String> = block(move || store.with(|_| panic!("provoked"))).await;
                assert_eq!(answer, Err(fault::FAILED.to_string()));
            }
            _ => {}
        }
    }

    /// Step 9 of the performance plan: whoever made the call hears it failed, and everything else goes on.
    #[tokio::test]
    async fn a_call_that_panics_ends_only_itself() {
        let dir = test_dir("fault");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let mut other = connect_authed(&handle).await;
        send_json(&mut other, &spawn_req(1, "goes-on")).await;
        assert!(wait_response(&mut other, 1).await.ok);

        for (id, method) in [(2, "test_panic"), (3, "test_panic_store")] {
            let failed = rpc(&mut ws, id, method, Value::Null).await;
            assert!(!failed.ok, "{method}");
        }
        assert_eq!(rpc(&mut ws, 4, "test_panic", Value::Null).await.error.as_deref(), Some(fault::FAILED));
        // The same connection, the database, and another window's terminal.
        let set = rpc(&mut ws, 5, "state_set", serde_json::json!({ "key": "k", "value": "v" })).await;
        assert!(set.ok, "{:?}", set.error);
        let listed = rpc(&mut other, 6, "pty_list", serde_json::json!({})).await.result.expect("list");
        assert!(listed.to_string().contains("goes-on"), "{listed}");
        rpc(&mut other, 7, "pty_kill", serde_json::json!({ "id": "goes-on" })).await;
        handle.shutdown();
    }

    /// A terminal's folder that is gone: the workspace's own is made again, any other is refused in words,
    /// and never opened somewhere else. A sign-in's command, or a shell to repair one, still opens.
    #[tokio::test]
    async fn a_terminal_never_opens_in_another_folder_without_a_word() {
        let dir = std::fs::canonicalize(test_dir("pty-gone")).expect("dir");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let made = rpc(&mut ws, 1, "workspace_create_new", serde_json::json!({ "name": "Pty gone", "repos": [] }))
            .await
            .result
            .expect("workspace");
        let root = made["root"].as_str().expect("root").to_string();
        std::fs::remove_dir_all(&root).expect("removed");
        let shell = |id: &str, cwd: &str| serde_json::json!({ "id": id, "cwd": cwd, "command": [], "cols": 80, "rows": 24, "reuse": true });
        let opened = rpc(&mut ws, 2, "pty_spawn", shell("own", &root)).await;
        assert!(opened.ok, "{:?}", opened.error);
        assert!(std::path::Path::new(&root).is_dir());

        let gone = dir.join("unplugged");
        std::fs::create_dir_all(&gone).unwrap();
        let gone = gone.to_string_lossy().into_owned();
        assert!(rpc(&mut ws, 3, "pty_spawn", shell("live", &gone)).await.ok);
        std::fs::remove_dir(&gone).unwrap();
        assert!(rpc(&mut ws, 4, "pty_spawn", shell("live", &gone)).await.ok, "one still running is the window's again");
        let refused = rpc(&mut ws, 5, "pty_spawn", shell("new", &gone)).await;
        assert!(refused.error.is_some_and(|error| error.contains("can’t be found") && error.contains(&gone)));
        let mut repair = shell("repair", &gone);
        repair["anywhere"] = serde_json::json!(true);
        assert!(rpc(&mut ws, 6, "pty_spawn", repair).await.ok);
        let mut sign_in = shell("sign-in", &gone);
        sign_in["command"] = serde_json::json!(["/bin/sh", "-c", "true"]);
        assert!(rpc(&mut ws, 7, "pty_spawn", sign_in).await.ok);

        // A window from before folders were linked still offers to bring one in.
        let bring = rpc(&mut ws, 8, "workspace_bring_in", serde_json::json!({ "id": made["id"] })).await;
        assert!(bring.error.is_some_and(|error| error.contains("update Crew") && !error.contains("Unknown")));
        handle.shutdown();
    }

    /// A session's background entries outlive a daemon: the one that was
    /// running when it stopped comes back stopped, and `background_clear`
    /// takes the finished ones off the list, the named or all, telling every
    /// window as any other change of the list does.
    #[tokio::test]
    async fn background_clear_takes_finished_entries_off_a_list_that_survived_a_restart() {
        let dir = std::fs::canonicalize(test_dir("background-clear")).expect("dir");
        let session = {
            let store = Store::open(dir.join("crew.sqlite3")).expect("store");
            let made = workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
            let session = session::create(
                &store,
                made.id,
                "terminal".into(),
                "x".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("session");
            for (position, (id, state)) in [("done", "completed"), ("was-running", "running")].into_iter().enumerate() {
                let entry = serde_json::json!({ "id": id, "command": "make", "kind": "shell", "startedAt": 1, "state": state });
                store
                    .with(|conn| {
                        conn.execute(
                            "INSERT INTO background_entries (session_id, position, id, entry_json) VALUES (?1, ?2, ?3, ?4)",
                            (&session.id, position as i64, id, entry.to_string()),
                        )
                    })
                    .expect("seed");
            }
            session.id
        };
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;

        let listed = rpc(&mut ws, 1, "background_list", serde_json::json!({ "sessionId": session })).await;
        let list: proto::BackgroundList = serde_json::from_value(listed.result.expect("list")).expect("list");
        let states: Vec<_> = list.commands.iter().map(|row| (row.id.as_str(), row.state)).collect();
        assert_eq!(states, [("done", proto::BackgroundState::Completed), ("was-running", proto::BackgroundState::Stopped)]);
        assert_eq!(list.commands[1].stop_note.as_deref(), Some("Crew restarted"));

        // The push comes before the answer to the call that caused it.
        let params = serde_json::json!({ "sessionId": session, "ids": ["done"] });
        send_json(&mut ws, &Request { id: 2, method: "background_clear".into(), params }).await;
        let heard = wait_event(&mut ws, "background-changed").await;
        let named = wait_response(&mut ws, 2).await;
        assert!(named.ok, "{:?}", named.error);
        let list: proto::BackgroundList = serde_json::from_value(heard.payload).expect("list");
        let ids: Vec<_> = list.commands.iter().map(|row| row.id.as_str()).collect();
        assert_eq!(ids, ["was-running"]);

        // The ended children and runs the panel hides ride along, and are told too.
        let params = serde_json::json!({ "sessionId": session, "hide": ["session:c1@5"] });
        send_json(&mut ws, &Request { id: 3, method: "background_clear".into(), params }).await;
        let heard = wait_event(&mut ws, "background-changed").await;
        assert!(wait_response(&mut ws, 3).await.ok);
        let list: proto::BackgroundList = serde_json::from_value(heard.payload).expect("list");
        assert!(list.commands.is_empty(), "{list:?}");
        assert_eq!(list.hidden, ["session:c1@5"]);
        let listed = rpc(&mut ws, 4, "background_list", serde_json::json!({ "sessionId": session })).await;
        let list: proto::BackgroundList = serde_json::from_value(listed.result.expect("list")).expect("list");
        assert_eq!(list.hidden, ["session:c1@5"], "a window that loads later hears them too");
        handle.shutdown();
    }

    /// Removing a worktree takes the sessions that ran in it, and only those;
    /// refused for unsaved work, it takes nothing.
    #[tokio::test]
    async fn removing_a_worktree_takes_its_sessions_with_it() {
        let dir = std::fs::canonicalize(test_dir("worktree-remove")).expect("dir");
        let repo = dir.join(format!("repo-{}", random_token()));
        std::fs::create_dir_all(&repo).expect("repo");
        git(&repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("a.txt"), "a\n").expect("file");
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-q", "-m", "init"]);
        let tree = repo.with_extension("feat");
        git(&repo, &["worktree", "add", "-q", "-b", "feat", &tree.to_string_lossy()]);
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;

        let listed = rpc(&mut ws, 1, "worktree_list", serde_json::json!({ "path": repo })).await;
        let listed = listed.result.expect("list");
        assert_eq!(listed.as_array().map(Vec::len), Some(2), "{listed}");
        let feat = listed[1]["path"].as_str().expect("path").to_string();
        for field in ["add", "del", "dirty"] {
            assert_eq!(listed[1][field], 0, "{field} in {listed}");
        }
        let made = rpc(&mut ws, 2, "workspace_create", serde_json::json!({ "name": "w", "path": repo })).await;
        let workspace: proto::Workspace = serde_json::from_value(made.result.expect("ws")).expect("workspace");
        let mut ids = Vec::new();
        for (n, worktree) in [(3, Some(feat.clone())), (4, None)] {
            let made = rpc(
                &mut ws,
                n,
                "session_create",
                serde_json::json!({
                    "workspaceId": workspace.id, "kind": "bot", "name": "A", "provider": "claude",
                    "model": "m", "description": "", "autonomy": "ask", "worktree": worktree
                }),
            )
            .await;
            let session: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");
            assert_eq!(session.worktree, worktree);
            ids.push(session.id);
        }

        // A dev server's log in it, as the process manager keeps it on disk.
        let slug = crew_core::process::pty_id("web", Some(&feat)).rsplit(':').next().expect("slug").to_string();
        let log = dir.join("logs").join("web").join(slug);
        std::fs::create_dir_all(&log).expect("log dir");
        std::fs::write(log.join("output.log"), "listening\n").expect("log");

        std::fs::write(tree.join("a.txt"), "changed\n").expect("edit");
        let refused = rpc(&mut ws, 5, "worktree_remove", serde_json::json!({ "path": feat, "force": false })).await;
        assert!(refused.error.unwrap_or_default().contains("uncommitted"), "unsaved work was thrown away");
        let kept = rpc(&mut ws, 6, "session_get", serde_json::json!({ "id": ids[0] })).await;
        assert!(kept.result.is_some_and(|row| !row.is_null()), "a refused removal still took the session");
        assert!(log.join("output.log").is_file(), "a refused removal deleted its processes' logs");

        let removed = rpc(&mut ws, 7, "worktree_remove", serde_json::json!({ "path": feat, "force": true })).await;
        assert!(removed.ok, "{}", removed.error.unwrap_or_default());
        assert!(!tree.exists());
        assert!(!log.exists(), "the removed worktree's logs stayed");
        let gone = rpc(&mut ws, 8, "session_get", serde_json::json!({ "id": ids[0] })).await;
        assert!(gone.ok && gone.result.is_none_or(|row| row.is_null()), "the worktree's session outlived it");
        let main = rpc(&mut ws, 9, "session_get", serde_json::json!({ "id": ids[1] })).await;
        assert!(main.result.is_some_and(|row| !row.is_null()), "the main checkout's session went too");
        let main_removal = rpc(&mut ws, 10, "worktree_remove", serde_json::json!({ "path": repo, "force": true })).await;
        assert!(main_removal.error.unwrap_or_default().contains("main checkout"));
        handle.shutdown();
    }

    /// A worktree's strip is deleted with it, not saved empty: the same path may come back.
    #[tokio::test]
    async fn a_deleted_state_key_reads_as_never_set() {
        let dir = test_dir("state-delete");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        for (n, key) in [(1, "tabs:w@/tmp/feat"), (2, "tabs:w")] {
            let set = rpc(&mut ws, n, "state_set", serde_json::json!({ "key": key, "value": "{}" })).await;
            assert!(set.ok, "{}", set.error.unwrap_or_default());
        }

        let deleted = rpc(&mut ws, 3, "state_delete", serde_json::json!({ "key": "tabs:w@/tmp/feat" })).await;
        assert!(deleted.ok, "{}", deleted.error.unwrap_or_default());
        let gone = rpc(&mut ws, 4, "state_get", serde_json::json!({ "key": "tabs:w@/tmp/feat" })).await;
        assert!(gone.ok && gone.result.is_none_or(|value| value.is_null()), "the deleted key still reads");
        let kept = rpc(&mut ws, 5, "state_get", serde_json::json!({ "key": "tabs:w" })).await;
        assert_eq!(kept.result, Some(serde_json::json!("{}")), "a neighbouring key went too");
        let again = rpc(&mut ws, 6, "state_delete", serde_json::json!({ "key": "tabs:w@/tmp/feat" })).await;
        assert!(again.ok, "deleting a missing key is not an error");
        handle.shutdown();
    }

    /// What the window kept of a composer goes when nothing can show it again: a session's draft with
    /// the session, a workspace's start draft and its sessions' drafts with the workspace.
    #[tokio::test]
    async fn a_draft_goes_with_the_session_or_the_workspace_it_was_typed_in() {
        let dir = test_dir("drafts");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let mut n = 0;
        let mut next = || {
            n += 1;
            n
        };
        let mut workspaces = Vec::new();
        for name in ["gone", "kept"] {
            let folder = dir.join(name);
            std::fs::create_dir_all(&folder).expect("folder");
            let params = serde_json::json!({ "name": name, "path": folder.to_str().unwrap() });
            let made = rpc(&mut ws, next(), "workspace_create", params).await;
            let workspace: proto::Workspace = serde_json::from_value(made.result.expect("ws")).expect("workspace");
            workspaces.push(workspace.id);
        }
        // Two sessions in the workspace that goes, one in the workspace that stays.
        let mut sessions = Vec::new();
        for workspace in [&workspaces[0], &workspaces[0], &workspaces[1]] {
            let params = serde_json::json!({
                "workspaceId": workspace, "kind": "bot", "name": "A", "provider": "claude",
                "model": "m", "description": "", "autonomy": "ask"
            });
            let made = rpc(&mut ws, next(), "session_create", params).await;
            let session: proto::Session = serde_json::from_value(made.result.expect("session")).expect("session");
            sessions.push(session.id);
        }
        let start = |workspace: &str| format!("draft:start:{workspace}");
        let typed = |session: &str| format!("draft:session:{session}");
        let mut keys: Vec<String> = workspaces.iter().map(|id| start(id)).chain(sessions.iter().map(|id| typed(id))).collect();
        keys.sort();
        for key in &keys {
            let set = rpc(&mut ws, next(), "state_set", serde_json::json!({ "key": key, "value": "typed" })).await;
            assert!(set.ok, "{}", set.error.unwrap_or_default());
        }

        let read = rpc(&mut ws, next(), "transcript_tail", serde_json::json!({ "sessionId": sessions[0] })).await;
        assert!(read.ok && handle.turns.transcripts().holds(&sessions[0]));
        let deleted = rpc(&mut ws, next(), "session_delete", serde_json::json!({ "id": sessions[0] })).await;
        assert!(deleted.ok, "{}", deleted.error.unwrap_or_default());
        assert!(!handle.turns.transcripts().holds(&sessions[0]), "its chat is still in memory");
        let left = rpc(&mut ws, next(), "state_keys", serde_json::json!({ "prefix": "draft:" })).await;
        keys.retain(|key| *key != typed(&sessions[0]));
        assert_eq!(left.result, Some(serde_json::json!(keys)), "only the deleted session's draft goes");

        let removed = rpc(&mut ws, next(), "workspace_delete", serde_json::json!({ "id": workspaces[0] })).await;
        assert!(removed.ok, "{}", removed.error.unwrap_or_default());
        let left = rpc(&mut ws, next(), "state_keys", serde_json::json!({ "prefix": "draft:" })).await;
        let mut kept = vec![typed(&sessions[2]), start(&workspaces[1])];
        kept.sort();
        assert_eq!(left.result, Some(serde_json::json!(kept)), "only the removed workspace's drafts go");
        handle.shutdown();
    }

    /// A removal crewd refuses lets go of nothing first: the processes of the workspace it kept are still there.
    #[tokio::test]
    async fn a_refused_workspace_removal_keeps_its_processes() {
        let dir = test_dir("workspace-delete-refused");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let home = rpc(&mut ws, 1, "workspace_home", serde_json::json!({})).await;
        let home: proto::Workspace = serde_json::from_value(home.result.expect("home")).expect("workspace");
        let made = rpc(
            &mut ws,
            2,
            "process_create",
            serde_json::json!({ "workspaceId": home.id, "name": "web", "command": "sleep 30" }),
        )
        .await;
        assert!(made.ok, "{:?}", made.error);

        let refused = rpc(&mut ws, 3, "workspace_delete", serde_json::json!({ "id": home.id })).await;
        assert!(refused.error.unwrap_or_default().contains("Home cannot be removed"));
        let listed = rpc(&mut ws, 4, "process_list", serde_json::json!({ "workspaceId": home.id })).await;
        let listed = listed.result.expect("list");
        assert_eq!(listed.as_array().map(Vec::len), Some(1), "the refused removal took its processes: {listed}");
        handle.shutdown();
    }

    #[tokio::test]
    async fn the_snapshot_says_what_each_list_says() {
        let dir = test_dir("snapshot");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let mut ids = Vec::new();
        for (n, name) in ["one", "two"].into_iter().enumerate() {
            let folder = dir.join(name);
            std::fs::create_dir_all(&folder).expect("folder");
            let made = rpc(&mut ws, n as u32 + 1, "workspace_create", serde_json::json!({ "name": name, "path": folder })).await;
            let id = made.result.expect("workspace")["id"].as_str().expect("id").to_string();
            let chat = serde_json::json!({ "workspaceId": id, "kind": "terminal", "name": "chat", "provider": "claude", "model": "", "description": "", "autonomy": "auto" });
            let made = rpc(&mut ws, n as u32 + 10, "session_create", chat).await;
            assert!(made.ok, "{:?}", made.error);
            let service = serde_json::json!({ "workspaceId": id, "name": "web", "command": "true", "cwd": "", "env": {}, "autoRestart": false });
            let made = rpc(&mut ws, n as u32 + 20, "process_create", service).await;
            assert!(made.ok, "{:?}", made.error);
            ids.push(id);
        }

        let all = rpc(&mut ws, 30, "window_snapshot", serde_json::json!({})).await.result.expect("snapshot");
        serde_json::from_value::<proto::WindowSnapshot>(all.clone()).expect("as the window is told");
        for (n, id) in ids.iter().enumerate() {
            let of = serde_json::json!({ "workspaceId": id });
            let sessions = rpc(&mut ws, n as u32 + 40, "session_list", of.clone()).await.result.expect("sessions");
            assert_eq!(sessions.as_array().map(Vec::len), Some(1));
            assert_eq!(all["sessions"][id], sessions);
            let processes = rpc(&mut ws, n as u32 + 50, "process_list", of).await.result.expect("processes");
            assert_eq!(processes.as_array().map(Vec::len), Some(1));
            assert_eq!(all["processes"][id], processes);
        }
        for (part, method) in [("workspaces", "workspace_list"), ("settings", "settings_list")] {
            assert_eq!(all[part], rpc(&mut ws, 60, method, serde_json::json!({})).await.result.expect(method));
        }

        let asked = serde_json::json!({ "icons": [{ "id": ids[0] }, { "id": ids[1] }, { "id": "none" }] });
        let icons = rpc(&mut ws, 70, "workspace_icons_get", asked).await.result.expect("icons");
        let icons = serde_json::from_value::<proto::WorkspaceIcons>(icons).expect("icons").icons;
        assert_eq!(
            icons.keys().collect::<std::collections::BTreeSet<_>>(),
            ids.iter().collect(),
            "one that is not there is left out"
        );
        handle.shutdown();
    }

    /// Making, renaming and removing a workspace reach every window, so one that read the list a moment
    /// before does not keep showing it as it was.
    #[tokio::test]
    async fn workspace_changes_are_told_to_every_window() {
        let dir = test_dir("workspace-told");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let mut other = connect_authed(&handle).await;
        let folder = dir.join("w");
        std::fs::create_dir_all(&folder).expect("folder");
        let told = |event: proto::Event| -> String {
            serde_json::from_value::<proto::WorkspaceChanged>(event.payload).expect("payload").workspace_id
        };

        let made = rpc(&mut ws, 1, "workspace_create", serde_json::json!({ "name": "w", "path": folder })).await;
        let workspace: proto::Workspace = serde_json::from_value(made.result.expect("ws")).expect("workspace");
        assert_eq!(told(wait_event(&mut other, "workspace-changed").await), workspace.id, "made");
        let renamed = rpc(&mut ws, 2, "workspace_rename", serde_json::json!({ "id": workspace.id, "name": "x" })).await;
        assert!(renamed.ok, "{:?}", renamed.error);
        assert_eq!(told(wait_event(&mut other, "workspace-changed").await), workspace.id, "renamed");
        let removed = rpc(&mut ws, 3, "workspace_delete", serde_json::json!({ "id": workspace.id })).await;
        assert!(removed.ok, "{:?}", removed.error);
        assert_eq!(told(wait_event(&mut other, "workspace-changed").await), workspace.id, "removed");
        handle.shutdown();
    }

    #[tokio::test]
    async fn usage_read_answers_with_the_stored_readings_and_no_cli() {
        let dir = test_dir("usage-read");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let read = rpc(&mut ws, 1, "usage_read", serde_json::json!({})).await;
        assert!(read.ok, "{}", read.error.unwrap_or_default());
        assert_eq!(read.result, Some(serde_json::json!({ "readings": [], "tokens": [] })));
        handle.shutdown();
    }
    /// A fake `claude` that answers by repeating what it was sent, so the
    /// marker is in the prompt, the provider's output and the transcript.
    fn write_fake_claude_echo(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("fake-claude-echo");
        std::fs::write(
            &path,
            r#"#!/usr/bin/env python3
import json, sys
print(json.dumps({"type":"system","subtype":"init"}), flush=True)
for line in sys.stdin:
    try:
        rec = json.loads(line)
    except Exception:
        continue
    if rec.get("type") == "control_request":
        print(json.dumps({"type":"control_response"}), flush=True)
        continue
    if rec.get("type") != "user":
        continue
    print(json.dumps({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"echo " + line}}}), flush=True)
    sys.stderr.write("stderr " + line)
    print(json.dumps({"type":"result","subtype":"success","usage":{"input_tokens":1,"output_tokens":1}}), flush=True)
"#,
        )
        .expect("fake claude");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        path
    }

    /// The privacy rule of the trace, held to a run: a prompt, a provider reply,
    /// a keystroke and a tool call each carry a marker through the daemon, at
    /// the most verbose level there is, and no file under `trace/` has it.
    #[tokio::test]
    async fn nothing_a_user_typed_or_a_model_said_reaches_the_trace_files() {
        const MARKER: &str = "CANARY-5d1e9f3a7c2b";
        let dir = test_dir("trace-canary");
        let trace_dir = traced().to_path_buf();
        let (handle, bridge) = test_serve_bridged(&dir);
        handle.override_agent_binary("claude", write_fake_claude_echo(&dir).to_string_lossy().into_owned());
        let mut ws = connect_authed(&handle).await;
        let session_id = seed_bot(&mut ws, dir.to_str().unwrap()).await;

        // A prompt, and a reply that repeats it.
        let started = rpc(
            &mut ws,
            10,
            "turn_start",
            serde_json::json!({ "sessionId": session_id, "cwd": dir.to_string_lossy(), "text": format!("please {MARKER}") }),
        )
        .await;
        assert!(started.ok, "{:?}", started.error);
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut req = 100u32;
        let page = loop {
            let page = transcript_of(&mut ws, req, &session_id).await;
            req += 1;
            if !page.working && page.blocks.iter().any(|b| b.role == proto::BlockRole::Assistant) {
                break page;
            }
            assert!(tokio::time::Instant::now() < deadline, "the turn did not end");
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        };
        assert!(page.blocks.iter().any(|b| b.text.contains(MARKER)), "the fake did not repeat the prompt");

        // A keystroke, echoed back by the shell.
        let spawn = spawn_req(20, "canary-pty");
        let spawned = rpc(&mut ws, 20, &spawn.method, spawn.params).await;
        assert!(spawned.ok, "{:?}", spawned.error);
        let wrote =
            rpc(&mut ws, 21, "pty_write", serde_json::json!({ "id": "canary-pty", "data": format!("echo {MARKER}\n") })).await;
        assert!(wrote.ok, "{:?}", wrote.error);
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let killed = rpc(&mut ws, 22, "pty_kill", serde_json::json!({ "id": "canary-pty" })).await;
        assert!(killed.ok);

        // Tool calls whose arguments carry it: one that works, one that is refused.
        let socket = bridge.info().expect("info").socket_path;
        let token = bridge.mint(&session_id);
        for (name, arguments) in [
            ("save_process", serde_json::json!({ "name": MARKER, "command": format!("echo {MARKER}") })),
            ("update_description", serde_json::json!({ "description": MARKER, "extra": MARKER })),
            ("no_such_tool", serde_json::json!({ "x": MARKER })),
            ("read_logs", serde_json::json!({ "process": MARKER, "grep": MARKER })),
        ] {
            let reply = unix_call(
                &socket,
                &serde_json::json!({ "token": token, "method": "tools/call", "params": { "name": name, "arguments": arguments } }),
            );
            assert!(reply.get("result").is_some() || reply.get("error").is_some(), "{reply}");
        }
        // A letter between two sessions, a session's title, a subagent's name and prompt, and an
        // approval request that holds the marker: each is something a family of lines is about.
        let other_dir = dir.clone();
        handle.override_agent_binary("claude", write_fake_claude_approval_echo(&dir).to_string_lossy().into_owned());
        let workspaces = rpc(&mut ws, 39, "workspace_list", serde_json::json!({})).await;
        let workspace = workspaces.result.expect("workspaces")[0]["id"].as_str().expect("id").to_string();
        let made = rpc(
            &mut ws,
            38,
            "session_create",
            serde_json::json!({
                "workspaceId": workspace, "kind": "bot", "name": "B", "provider": "claude",
                "model": "m", "description": "", "autonomy": "ask"
            }),
        )
        .await;
        assert!(made.ok, "{:?}", made.error);
        let second = made.result.expect("session")["id"].as_str().expect("id").to_string();
        let renamed =
            rpc(&mut ws, 40, "session_rename", serde_json::json!({ "id": second, "name": format!("title {MARKER}") })).await;
        assert!(renamed.ok, "{:?}", renamed.error);
        let asked = rpc(
            &mut ws,
            41,
            "turn_start",
            serde_json::json!({ "sessionId": second, "cwd": other_dir.to_string_lossy(), "text": format!("run {MARKER}") }),
        )
        .await;
        assert!(asked.ok, "{:?}", asked.error);
        let raised = crew_core::trace::capture::expect("request.raised", "session_id", &second);
        let request_id: u64 = raised.get("request_id").expect("request id").parse().expect("number");
        let decided = rpc(
            &mut ws,
            42,
            "turn_respond",
            serde_json::json!({ "sessionId": second, "requestId": request_id, "decision": "allow" }),
        )
        .await;
        assert!(decided.ok, "{:?}", decided.error);
        crew_core::trace::capture::expect("approval.decided", "session_id", &second);
        for (name, arguments) in [
            ("send_message", serde_json::json!({ "to": second, "text": format!("letter {MARKER}") })),
            (
                "delegate",
                serde_json::json!({ "prompt": format!("subagent {MARKER}"), "name": format!("name {MARKER}"), "provider": "claude", "model": "claude-sonnet-5-5", "effort": "low" }),
            ),
        ] {
            let reply = unix_call(
                &socket,
                &serde_json::json!({ "token": token, "method": "tools/call", "params": { "name": name, "arguments": arguments } }),
            );
            assert!(reply.get("result").is_some() || reply.get("error").is_some(), "{reply}");
        }
        // A call whose params name a session with something that is not an id.
        let polluted =
            rpc(&mut ws, 30, "no_such_method_canary", serde_json::json!({ "sessionId": format!("not an id {MARKER}") })).await;
        assert!(!polluted.ok);
        drop(ws);
        handle.shutdown();
        trace::flush();

        let mut seen = String::new();
        let mut files = 0;
        for entry in std::fs::read_dir(trace_dir.join(trace::DIR)).expect("trace dir").flatten() {
            let text = std::fs::read_to_string(entry.path()).expect("read");
            assert!(
                !text.contains(MARKER),
                "{} holds the marker:\n{}",
                entry.path().display(),
                text.lines().filter(|l| l.contains(MARKER)).collect::<Vec<_>>().join("\n")
            );
            files += 1;
            seen.push_str(&text);
        }
        assert!(files >= 2, "the files are there");
        // Not an empty pass: the boundaries it is about did write.
        for line in
            ["turn.start", "turn.end", "tool.call", "rpc.done", "rpc.failed", "pty.spawn", "conn.accepted", "session.status"]
        {
            assert!(seen.contains(line), "no {line} in the trace:\n{seen}");
        }
    }

    /// `crew trace --session` finds a call by the session its params name, and a
    /// param that is not shaped like an id is not written down at all.
    #[tokio::test]
    async fn an_rpc_line_carries_the_session_its_params_name_when_that_is_an_id() {
        use crew_core::trace::capture;
        traced();
        let dir = test_dir("rpc-session");
        let handle = test_serve(&dir);
        let mut ws = connect_authed(&handle).await;
        let session = format!("rpc-sess-{}_A1", std::process::id());
        let snake = rpc(&mut ws, 1, "no_such_method_snake", serde_json::json!({ "session_id": session })).await;
        let camel = rpc(&mut ws, 2, "no_such_method_camel", serde_json::json!({ "sessionId": session })).await;
        let spaced = rpc(&mut ws, 3, "no_such_method_spaced", serde_json::json!({ "sessionId": "has a space" })).await;
        let long = rpc(&mut ws, 4, "no_such_method_long", serde_json::json!({ "sessionId": "a".repeat(65) })).await;
        let number = rpc(&mut ws, 5, "no_such_method_number", serde_json::json!({ "sessionId": 7, "text": "private" })).await;
        let other = rpc(&mut ws, 6, "no_such_method_other", serde_json::json!({ "id": "a-pty", "text": "private" })).await;
        for reply in [&snake, &camel, &spaced, &long, &number, &other] {
            assert!(!reply.ok);
        }
        let failed = |method: &str| capture::expect("rpc.failed", "method", method);
        assert_eq!(failed("no_such_method_snake").get("session_id"), Some(session.as_str()));
        assert_eq!(failed("no_such_method_camel").get("session_id"), Some(session.as_str()));
        for method in ["no_such_method_spaced", "no_such_method_long", "no_such_method_number", "no_such_method_other"] {
            let line = failed(method);
            assert_eq!(line.get("session_id"), None, "{method}: {line:?}");
            assert!(line.fields.values().all(|v| !v.contains("private") && !v.contains("has a space")), "{line:?}");
        }
        // The same goes for a call that works.
        let ok = rpc(&mut ws, 7, "mailbox_pending", serde_json::json!({ "sessionId": session })).await;
        assert!(ok.ok, "{:?}", ok.error);
        let done = capture::expect("rpc.done", "method", "mailbox_pending");
        assert_eq!(done.get("session_id"), Some(session.as_str()));
        handle.shutdown();
    }

    /// What goes wrong between the window and the daemon is a line each time: a client that
    /// cannot prove who it is, one that falls too far behind, keystrokes with nowhere to go.
    #[tokio::test]
    async fn a_connection_that_fails_leaves_a_warning_saying_how() {
        use crew_core::trace::capture;
        traced();
        let dir = test_dir("conn-failures");
        let handle = test_serve(&dir);
        let count = |reason: &str| capture::all("conn.auth_failed").iter().filter(|e| e.get("reason") == Some(reason)).count();
        let before = (count("wrong_token"), count("unreadable_auth_frame"), count("no_auth_frame"));

        // Wrong token; a frame that is not an auth frame; nothing said at all.
        let (mut wrong, _) = connect_async(handle.url()).await.expect("connect");
        wrong.send(Message::Text(r#"{"auth":"not-the-token-SECRET-TOKEN"}"#.into())).await.expect("send");
        let (mut garbled, _) = connect_async(handle.url()).await.expect("connect");
        garbled.send(Message::Text("not json at all".into())).await.expect("send");
        let (mut silent, _) = connect_async(handle.url()).await.expect("connect");
        silent.close(None).await.expect("close");
        let deadline = Instant::now() + Duration::from_secs(5);
        while (count("wrong_token"), count("unreadable_auth_frame"), count("no_auth_frame"))
            < (before.0 + 1, before.1 + 1, before.2 + 1)
        {
            assert!(Instant::now() < deadline, "not all three were traced: {:?}", capture::all("conn.auth_failed"));
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        for event in capture::all("conn.auth_failed") {
            assert_eq!(event.level, tracing::Level::WARN);
            assert!(event.fields.values().all(|v| !v.contains("SECRET-TOKEN")), "{event:?}");
        }

        // Keystrokes for a terminal that is not there.
        let mut ws = connect_authed(&handle).await;
        let mut frame = Vec::from(987_654u32.to_le_bytes());
        frame.extend_from_slice(b"KEYSTROKES-SECRET");
        ws.send(Message::Binary(frame.into())).await.expect("write");
        let failed = capture::expect("pty.input_failed", "id", "987654");
        assert_eq!(failed.level, tracing::Level::WARN);
        assert!(failed.fields.values().all(|v| !v.contains("KEYSTROKES")), "{failed:?}");

        // A client whose queue is full is let go, and the line says how deep it was.
        let hub = Hub::new();
        let (id, _held) = hub.subscribe();
        for _ in 0..OUT_ROOM + 8 {
            hub.send(id, Outgoing::Pong(Vec::new()));
        }
        let dropped = capture::expect("conn.dropped", "client_id", &id.to_string());
        assert_eq!(dropped.level, tracing::Level::WARN);
        assert!(dropped.get("queued").is_some_and(|q| q.parse::<usize>().unwrap() > 0), "{dropped:?}");
        assert!(!hub.contains(id), "the client was not unsubscribed");
        handle.shutdown();
    }
}
