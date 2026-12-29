//! The vault between machines (plan `2026-10-23-integrations.md`, phase 3).
//!
//! One daemon holds the grants: the vault. Every other one sends it its tool
//! calls over a socket it opens to the vault, never the other way round. No
//! account's token crosses that socket (plan `2026-11-02-vault-calls.md`):
//!
//! - **The vault** takes machines' connections on its own socket (`crewd serve`
//!   on a remote) or, when it is this Mac, on a listener of its own on the
//!   tailnet address (`vault_listen`), which takes nothing but machines'
//!   tokens. A machine's connection can run a tool and read the
//!   config, and hears when the config changes; nothing else of the daemon
//!   reaches it.
//! - **A member** keeps its link (`<data>/vault-link.json`, 0600: the vault's
//!   address, its machine token and the vault's name), replaces its copy of
//!   the config each time the vault's changes, and sends its calls there
//!   (`Connectors::set_link`). It reconnects on its own, and while it can't,
//!   a call says the vault is offline.
//! - **A change of vault** takes the accounts along (`central::moving`): the
//!   old vault stops using them and seals them, the new one opens them, and
//!   the window between the two only carries. Never do both use them. An old
//!   vault that is off keeps its accounts until it is back, and they wait.
//!   `vault_start` and `vault_retire` sign everything out instead.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crew_core::connectors::flow::Connectors;
use crew_core::connectors::machines::{self, InFlight, RateLimit, RelayError, VaultLink};
use crew_core::fault;
use crew_core::store::{self as app_state, Store};
use crew_protocol::{self as proto, Request, VaultMachine, VaultMinted, VaultStatus};
use futures_util::future::BoxFuture;
use futures_util::stream::FuturesUnordered;
use futures_util::{FutureExt, SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch, Notify};
use tokio_tungstenite::tungstenite::Message;

use crate::central::asks::{self, write_all, Line, Written};
use crate::central::letters::{self, Letters};
use crate::central::proposals;
use crate::central::registry::{self, Registry};
use crate::central::{self, Central};
use crate::crossed::{Counted, Crossed};

/// Calls one machine may make in a minute: there for runaway loops.
const CALLS_PER_MINUTE: usize = 600;
/// Calls one machine may have running at once.
const CALLS_IN_FLIGHT: usize = 32;
/// A short request to the vault that takes longer than this is the vault being away.
pub(crate) const CALL_TIMEOUT: Duration = Duration::from_secs(15);
/// How long a machine waits for a tool's answer: past a remote call's 300 s,
/// and short of the shim's 320 s, so the answer or this error reaches it first.
const TOOL_ANSWER_TIMEOUT: Duration = Duration::from_secs(315);
const STATE_LISTEN: &str = "vault:listen";

/// How often a member pings its vault. Nothing else crosses an idle link, and
/// a link that died quietly (a sleep, a dropped route) is only noticed by
/// what fails to come back.
const PING_EVERY: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(15) };
/// A member hearing nothing from its vault for this long gives the connection up.
const SILENCE_LIMIT: Duration = if cfg!(test) { Duration::from_secs(1) } else { Duration::from_secs(30) };
/// What a vault allows a member that pings, before it gives the connection up.
const PEER_SILENCE_LIMIT: Duration = if cfg!(test) { Duration::from_millis(1500) } else { Duration::from_secs(45) };
/// How long a member's socket may take to close: a dead network never says it did.
const CLOSE_TIMEOUT: Duration = if cfg!(test) { Duration::from_millis(500) } else { Duration::from_secs(5) };
/// After this Mac slept, how long the vault has to answer a ping.
const WAKE_CHECK: Duration = Duration::from_secs(5);
/// The wait after a first failed try to reach the vault, doubled at each next one...
const RETRY_FIRST: Duration = if cfg!(test) { Duration::from_millis(100) } else { Duration::from_secs(1) };
/// ...to this at most.
const RETRY_MOST: Duration = if cfg!(test) { Duration::from_millis(1500) } else { Duration::from_secs(15) };
/// A connection that lasted this long was healthy: the next try is at once.
const HEALTHY: Duration = Duration::from_secs(30);
/// A vault that refused this machine's token is tried again only this often.
const RETRY_REFUSED: Duration = Duration::from_secs(60);
/// How long a call waits for a link that dropped a moment ago to come back.
const WAIT_FOR_LINK: Duration = if cfg!(test) { Duration::from_secs(3) } else { Duration::from_secs(60) };
/// A link down longer than this is not coming back soon: a call waits less on it.
const LONG_DROP: Duration = Duration::from_secs(120);
const WAIT_FOR_LONG_DROP: Duration = if cfg!(test) { Duration::from_millis(500) } else { Duration::from_secs(10) };
/// How long a vault keeps a finished call's answer for a member that lost it on the way.
const KEEP_ANSWERS: Duration = Duration::from_secs(600);
/// The most those answers may weigh together.
const KEEP_ANSWERS_BYTES: usize = 64 << 20;
/// A ping slower than this is worth a line in the log.
const SLOW_PING: Duration = Duration::from_secs(1);

/// How a member reaches its vault, kept in `<data>/vault-link.json`.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LinkConfig {
    address: String,
    token: String,
    vault_name: String,
}

pub struct VaultHost {
    store: Store,
    connectors: Arc<Connectors>,
    data_dir: Option<PathBuf>,
    link: Mutex<Option<Arc<Link>>>,
    listener: Mutex<Option<(String, tokio::task::JoinHandle<()>)>>,
    /// Held while the listener opens: the daemon's start and the window may both ask.
    opening: tokio::sync::Mutex<()>,
    limit: RateLimit,
    running: InFlight,
    /// Bumped on every change of the config: machines' connections tell theirs.
    changes: watch::Receiver<u64>,
    /// This run of the daemon, told to members: an answer it kept exists only in this one.
    boot: String,
    /// Calls members sent, by their id: running, or their answer kept a while.
    calls: Arc<Mutex<Calls>>,
    central: Arc<Central>,
}

/// What came of the work beside a member's connection.
enum Did {
    /// The answer to a request, and whether the connection ends with it.
    Answered(proto::Response, bool),
    /// It is still one of the vault's machines, and may be told this.
    Stays(Option<String>),
    /// Its token is no longer good.
    Revoked,
}

impl VaultHost {
    pub fn new(store: Store, connectors: Arc<Connectors>, data_dir: Option<PathBuf>, changes: watch::Receiver<u64>) -> Arc<Self> {
        Arc::new(VaultHost {
            central: Central::new(store.clone()),
            store,
            connectors,
            data_dir,
            link: Mutex::new(None),
            listener: Mutex::new(None),
            opening: tokio::sync::Mutex::new(()),
            limit: RateLimit::new(CALLS_PER_MINUTE),
            running: InFlight::new(CALLS_IN_FLIGHT),
            changes,
            boot: format!("{:016x}", rand::random::<u64>()),
            calls: Arc::new(Mutex::new(Calls::default())),
        })
    }

    /// This run of the daemon, the same for every client: its hello carries it.
    pub fn boot(&self) -> &str {
        &self.boot
    }

    pub fn central(&self) -> &Central {
        &self.central
    }

    pub(crate) fn connectors(&self) -> &Arc<Connectors> {
        &self.connectors
    }

    /// This machine's link to its Central, on any machine but Central.
    pub(crate) fn link(&self) -> Option<Arc<Link>> {
        lock(&self.link).clone()
    }

    /// At the daemon's start: the link it kept, or the listener it had.
    pub fn resume(self: &Arc<Self>) {
        self.watch_workspaces();
        self.resume_move();
        if let Some(config) = self.read_link() {
            self.start_link(config);
            return;
        }
        self.central.register_self();
        if let Err(e) = self.connectors.end_waits_signed_in() {
            tracing::warn!(error = %e, "vault.waits_unread");
        }
        // This machine holds the grants: a sign-in the last run began never lands.
        match self.connectors.forget_unfinished_sign_ins() {
            Ok(0) => {}
            Ok(forgot) => tracing::info!(forgot, "vault.unfinished_sign_ins_forgotten"),
            Err(e) => tracing::warn!(error = %e, "vault.unfinished_sign_ins_unread"),
        }
        if let Ok(Some(addr)) = app_state::get(&self.store, STATE_LISTEN.into()) {
            let host = self.clone();
            tokio::spawn(async move {
                if let Err(e) = host.listen(addr.clone()).await {
                    tracing::warn!(%addr, error = %e, "vault.listen_failed");
                }
            });
        }
    }

    fn link_file(&self) -> Option<PathBuf> {
        self.data_dir.as_ref().map(|d| d.join("vault-link.json"))
    }

    fn read_link(&self) -> Option<LinkConfig> {
        let bytes = std::fs::read(self.link_file()?).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    fn write_link(&self, config: Option<&LinkConfig>) -> Result<(), String> {
        let Some(file) = self.link_file() else { return Ok(()) };
        match config {
            None => match std::fs::remove_file(&file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            },
            Some(config) => {
                use std::io::Write;
                use std::os::unix::fs::OpenOptionsExt;
                let tmp = file.with_extension("json.tmp");
                let mut out = std::fs::OpenOptions::new()
                    .write(true)
                    .create(true)
                    .truncate(true)
                    .mode(0o600)
                    .open(&tmp)
                    .map_err(|e| e.to_string())?;
                out.write_all(&serde_json::to_vec(config).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
                std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
            }
        }
    }

    fn start_link(self: &Arc<Self>, config: LinkConfig) {
        let link = Link::start(config, self.store.clone(), self.connectors.clone(), &self.central);
        self.connectors.set_link(Some(link.clone() as Arc<dyn VaultLink>));
        self.central.letters.carries_none();
        if let Some(old) = self.link.lock().unwrap_or_else(|e| e.into_inner()).replace(link) {
            old.stop();
        }
    }

    fn stop_link(&self) {
        if let Some(old) = self.link.lock().unwrap_or_else(|e| e.into_inner()).take() {
            old.stop();
        }
        self.connectors.set_link(None);
    }

    /* ── The window's calls (the user's token) ───────────────────────── */

    pub fn status(&self) -> Result<VaultStatus, String> {
        let link = self.link.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let listening = self.listener.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|(addr, _)| addr.clone());
        let grants = self.connectors.grant_count()? as u32;
        Ok(match link {
            Some(link) => {
                let state = link.snapshot();
                VaultStatus {
                    holds: false,
                    vault_name: Some(link.config.vault_name.clone()),
                    vault_address: Some(link.config.address.clone()),
                    online: state.online,
                    offline_since: state.offline_since,
                    refused: state.refused,
                    drops_today: state.drops_in_a_day(),
                    last_drop: state.last_drop.clone(),
                    ping_ms: state.ping_ms,
                    listening,
                    machines: Vec::new(),
                    grants,
                    moving: None,
                    waiting_on: None,
                }
            }
            None => VaultStatus {
                holds: true,
                vault_name: None,
                vault_address: None,
                online: true,
                offline_since: None,
                refused: false,
                drops_today: 0,
                last_drop: None,
                ping_ms: None,
                listening,
                machines: machines::machines(&self.store)?,
                grants,
                moving: self.connectors.moving()?,
                waiting_on: self.connectors.waits_for()?,
            },
        })
    }

    pub fn mint(&self, name: &str) -> Result<VaultMinted, String> {
        if self.link.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
            return Err("Your main machine is another one".into());
        }
        let (machine, token) = machines::mint(&self.store, name)?;
        tracing::info!(machine = %name, id = %machine.id, "vault.machine_minted");
        Ok(VaultMinted { machine, token })
    }

    pub fn revoke(&self, id: &str) -> Result<(), String> {
        machines::revoke(&self.store, id)?;
        self.central.cut_revoked();
        self.central.letters.machine_removed();
        tracing::info!(%id, "vault.machine_revoked");
        Ok(())
    }

    /// Takes machines on `addr` too (this Mac's tailnet address), and again after a restart.
    /// The window asks each time a machine comes online: already there, it stays as it is.
    pub async fn listen(self: &Arc<Self>, addr: String) -> Result<(), String> {
        let _opening = self.opening.lock().await;
        if lock(&self.listener).as_ref().is_some_and(|(at, task)| *at == addr && !task.is_finished()) {
            return Ok(());
        }
        let at = central::listen_addresses(&addr).await?;
        let listener = TcpListener::bind(&at[..]).await.map_err(|e| format!("Couldn't listen on {addr}: {e}"))?;
        let host = self.clone();
        let task = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                // As the daemon's own socket does: a member that slept or left the
                // tailnet is let go instead of held open.
                let _ = stream.set_nodelay(true);
                crate::notice_dead_peer(&stream);
                let host = host.clone();
                tokio::spawn(async move { host.serve_listener(stream).await });
            }
        });
        if let Some((_, old)) = self.listener.lock().unwrap_or_else(|e| e.into_inner()).replace((addr.clone(), task)) {
            old.abort();
        }
        app_state::set(&self.store, STATE_LISTEN.into(), addr)?;
        Ok(())
    }

    pub fn unlisten(&self) -> Result<(), String> {
        if let Some((_, task)) = self.listener.lock().unwrap_or_else(|e| e.into_inner()).take() {
            task.abort();
        }
        app_state::delete(&self.store, STATE_LISTEN.into())
    }

    /// From now on this machine's calls run on the vault at `address`.
    pub fn join(self: &Arc<Self>, join: proto::VaultJoin) -> Result<(), String> {
        self.connectors.may_let_go()?;
        let config = LinkConfig { address: join.address, token: join.token, vault_name: join.vault_name };
        self.write_link(Some(&config))?;
        self.unlisten()?;
        machines::revoke_all(&self.store)?;
        machines::forget_self(&self.store)?;
        self.central.cut_revoked();
        self.start_link(config);
        self.connectors.stop_all_waiting()?;
        self.connectors.forget_leaving()
    }

    /// Uses no other vault: this machine holds its own grants again (none, until an account signs in).
    pub fn leave(&self) -> Result<(), String> {
        self.write_link(None)?;
        self.stop_link();
        self.leave_list();
        // A vault its accounts left is free to be one again.
        if self.connectors.may_let_go().is_ok() {
            self.connectors.forget_leaving()?;
        }
        self.central.register_self();
        Ok(())
    }

    /// Refuses a change to the connectors on a member: its copy is the vault's,
    /// replaced whole at the vault's next change, and a sign-in here would keep
    /// a grant no call ever uses, since every call runs on the vault.
    pub fn owns_config(&self) -> Result<(), String> {
        match self.link.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            Some(link) => Err(format!("Your main machine is {}. Change its connectors there.", link.config.vault_name)),
            None => Ok(()),
        }
    }

    /// This machine becomes the vault with every account signed out. `config` is
    /// the old vault's, when it could give it.
    pub async fn start(&self, config: Option<machines::Snapshot>) -> Result<(), String> {
        self.connectors.may_let_go()?;
        self.leave()?;
        self.connectors.run(move |c| async move { c.start_empty(config).await }).await
    }

    /// The vault's config, for a new one to start from. It holds no grant.
    pub fn config(&self) -> Result<machines::Snapshot, String> {
        machines::snapshot(&self.store)
    }

    /// No machine reaches this one for its calls any more.
    pub(crate) fn stop_serving(&self) -> Result<(), String> {
        machines::revoke_all(&self.store)?;
        self.central.cut_revoked();
        self.unlisten()
    }

    /// This machine is no longer the vault: no machine reaches it for calls, and
    /// its grants are deleted, given back to their services first with `revoke`.
    /// That ends a move too: given back, no machine can use them.
    pub async fn retire(&self, revoke: bool) -> Result<usize, String> {
        if !revoke {
            self.connectors.may_let_go()?;
        }
        self.stop_serving()?;
        let retired = self.connectors.run(move |c| async move { c.retire_grants(revoke).await }).await?;
        if revoke {
            self.connectors.forget_leaving()?;
        }
        tracing::info!(retired, revoke, "vault.retired");
        Ok(retired)
    }

    /* ── Peers: machines calling ──────────────────────────────────────── */

    /// The machine a token is, other than the daemon's own.
    pub fn peer_of(&self, token: &str) -> Option<VaultMachine> {
        // A member holds no one's grants: its old tokens reach nothing.
        if self.link.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
            return None;
        }
        machines::machine_of(&self.store, token).ok().flatten()
    }

    /// The tailnet listener: a WebSocket with a machine's token, nothing else.
    async fn serve_listener(self: Arc<Self>, stream: TcpStream) {
        let Some(ws) = crate::http::accept_socket_only(stream).await else { return };
        let crossed = ws.get_ref().crossed();
        let (mut sink, mut source) = ws.split();
        let Some(Ok(Message::Text(text))) = source.next().await else { return };
        let Ok(proto::Auth { auth }) = serde_json::from_str::<proto::Auth>(text.as_ref()) else { return };
        let Some(peer) = self.peer_of(&auth) else {
            tracing::warn!(reason = "wrong_token", "vault.peer.refused");
            let _ = sink.close().await;
            return;
        };
        self.serve_peer(peer, sink, source, crossed).await;
    }

    /// A peer's connection, once its token said who it is.
    pub(crate) async fn serve_peer<S, R>(self: Arc<Self>, peer: VaultMachine, mut sink: S, mut source: R, crossed: Crossed)
    where
        S: futures_util::Sink<Message> + Unpin,
        R: futures_util::Stream<Item = Result<Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
    {
        let hello = proto::event("hello", central::hello(&self.store, &self.boot));
        let Ok(hello) = hello.and_then(|event| serde_json::to_string(&event)) else { return };
        if !sent(&mut sink, hello).await {
            return;
        }
        let began = Instant::now();
        tracing::info!(machine = %peer.name, "vault.peer.connected");
        let mut changes = self.changes.clone();
        let mut revocations = self.central.revocations();
        let mut list = self.central.registry.revisions();
        let mut decided = self.central.registry.decisions();
        // Revoked since its token was read, it goes at once.
        revocations.mark_changed();
        let mut seat = self.central.arrive(&peer);
        // Written beside the reading: were this end to wait to be read while the other does too,
        // each with something large, neither would ever read.
        let (out, mut queue) = mpsc::unbounded_channel::<Message>();
        let its = self.central.letters.asks().line(out.clone());
        let line = &its;
        let writing = AtomicBool::new(false);
        // Each request runs beside the others, so a slow call holds up neither
        // the next call nor the config. Its work is on the connectors' runtime:
        // it finishes even when this connection doesn't. What reads the database
        // is here too, never in the loop: while someone else has it, nothing
        // would be read or written, nor a ping answered, and the member would
        // take this for a dead vault.
        let this = &*self;
        let peer = &peer;
        let mut running = FuturesUnordered::<BoxFuture<Did>>::new();
        // A member that pings is held to it: silence past the limit is a
        // member gone without a word. One that never pinged (an older Crew)
        // is left to the socket's keepalive, as before.
        let mut pinging = false;
        let mut heard = Instant::now();
        let mut writer = Box::pin(write_all(&mut sink, &mut queue, &writing, &crossed, PEER_SILENCE_LIMIT));
        let say = |text: String| drop(out.send(Message::Text(text.into())));
        let reason = loop {
            let silence = tokio::time::sleep_until((heard + PEER_SILENCE_LIMIT).into());
            tokio::select! {
                written = &mut writer => match written {
                    // It read that it is a copy.
                    Written::Closed => break "copy",
                    Written::Ended | Written::Failed(_) | Written::Stuck => break "write_failed",
                },
                changed = changes.changed() => {
                    if changed.is_err() {
                        break "revoked";
                    }
                    let Ok(event) = proto::event("vault-config", Value::Null).and_then(|e| serde_json::to_string(&e)) else { break "unwritable" };
                    running.push(this.if_known(peer, Some(event)).boxed());
                }
                // Now, not at its next request: it may make none for hours.
                Ok(()) = revocations.changed() => running.push(this.if_known(peer, None).boxed()),
                Ok(()) = list.changed() => {
                    let rev = *list.borrow_and_update();
                    let event = proto::event(central::registry::EVENT, proto::CentralRegistry { rev });
                    let Ok(event) = event.and_then(|e| serde_json::to_string(&e)) else { break "unwritable" };
                    say(event);
                }
                // Of its own agents' requests only.
                Ok(done) = decided.recv() => {
                    let event = proto::event(central::proposals::EVENT, &done);
                    let Ok(event) = event.and_then(|e| serde_json::to_string(&e)) else { break "unwritable" };
                    let (registry, machine) = (this.central.registry.clone(), peer.clone());
                    running.push(
                        async move {
                            let its = crate::block(move || Ok(registry.is_of(&machine, &done))).await.unwrap_or(false);
                            Did::Stays(its.then_some(event))
                        }
                        .boxed(),
                    );
                }
                msg = source.next() => {
                    let msg = match msg {
                        Some(Ok(msg)) => msg,
                        Some(Err(_)) => break "socket_error",
                        None => break "socket_closed",
                    };
                    heard = Instant::now();
                    seat.heard();
                    let text = match msg {
                        Message::Text(text) => text,
                        Message::Close(_) => break "close_frame",
                        Message::Ping(_) => {
                            pinging = true;
                            continue;
                        }
                        _ => continue,
                    };
                    let Ok(request) = serde_json::from_str::<Request>(text.as_ref()) else { break "unreadable" };
                    running.push(async move {
                        // A token is checked at each request, not only on connecting:
                        // a revoked machine's open connection stops here.
                        if !this.still_known(peer).await {
                            return Did::Revoked;
                        }
                        let answer = fault::contained(this.peer_call(peer, line, &request.method, request.params)).await;
                        match answer.unwrap_or_else(|| Err(fault::FAILED.into())) {
                            // Another machine's token: told so, it is let go.
                            Ok(value) => {
                                let copy = request.method == "central_register" && value["copy"] == true;
                                Did::Answered(proto::ok(request.id, value), copy)
                            }
                            Err(error) => Did::Answered(proto::err(request.id, error), false),
                        }
                    }.boxed());
                }
                Some(did) = running.next(), if !running.is_empty() => match did {
                    Did::Answered(answer, copy) => {
                        let Ok(text) = serde_json::to_string(&answer) else { break "unwritable" };
                        say(text);
                        if copy {
                            let _ = out.send(Message::Close(None));
                        }
                    }
                    Did::Stays(event) => {
                        if let Some(event) = event {
                            say(event);
                        }
                    }
                    Did::Revoked => break "revoked",
                },
                _ = silence, if pinging => {
                    // Something large is on its way in: the rest of it is what it says.
                    if crossed.came() > heard {
                        heard = crossed.came();
                        continue;
                    }
                    break "silent";
                }
            }
        };
        tracing::info!(machine = %peer.name, reason, up_ms = began.elapsed().as_millis() as u64, pending = running.len(), "vault.peer.closed");
        // It is gone already: a goodbye the network doesn't take can't keep it online,
        // nor whoever waits for its answer waiting.
        drop(running);
        drop(its);
        drop(seat);
        drop(writer);
        let _ = tokio::time::timeout(CLOSE_TIMEOUT, sink.close()).await;
    }

    async fn still_known(&self, machine: &VaultMachine) -> bool {
        if self.link.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
            return false;
        }
        let (store, id) = (self.store.clone(), machine.id.clone());
        crate::block(move || machines::is_known(&store, &id)).await.unwrap_or(false)
    }

    /// Something to tell a machine that is still one of its own.
    async fn if_known(&self, machine: &VaultMachine, event: Option<String>) -> Did {
        if self.still_known(machine).await {
            Did::Stays(event)
        } else {
            Did::Revoked
        }
    }

    async fn peer_call(&self, machine: &VaultMachine, line: &Line, method: &str, params: Value) -> Result<Value, String> {
        match method {
            "vault_config" => {
                let store = self.store.clone();
                let snap = tokio::task::spawn_blocking(move || machines::snapshot(&store)).await.map_err(|e| e.to_string())??;
                serde_json::to_value(snap).map_err(|e| e.to_string())
            }
            "vault_session" => Ok(json!({ "boot": self.boot })),
            "vault_call" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Ask {
                    account_id: String,
                    tool: String,
                    #[serde(default)]
                    arguments: Value,
                    /// The member's id for the call: sent again after a drop, it
                    /// finds the call instead of running it twice.
                    #[serde(default)]
                    call_id: Option<String>,
                }
                let ask: Ask = serde_json::from_value(params).map_err(|e| e.to_string())?;
                let key = ask.call_id.clone().map(|id| (machine.id.clone(), id));
                if let Some(found) = key.as_ref().and_then(|key| lock(&self.calls).find(key)) {
                    tracing::info!(machine = %machine.name, call_id = ?ask.call_id, tool = %ask.tool, "vault.peer.call_resumed");
                    return found.answer().await;
                }
                if !self.limit.allow(&machine.id) {
                    tracing::warn!(machine = %machine.name, "vault.peer.too_many_calls");
                    return Err("Too many calls from this machine in a minute; wait a moment and try again.".into());
                }
                let Some(counted) = self.running.enter(&machine.id) else {
                    tracing::warn!(machine = %machine.name, "vault.peer.too_many_running");
                    return Err("Too many calls running from this machine; wait for one to end and try again.".into());
                };
                let (done, answer) = watch::channel(None);
                if let Some(key) = &key {
                    lock(&self.calls).start(key.clone(), answer.clone());
                }
                let (connectors, calls, store) = (self.connectors.clone(), self.calls.clone(), self.store.clone());
                let (machine_id, machine_name) = (machine.id.clone(), machine.name.clone());
                // The call and its answer's keeping are a task of their own: both
                // finish when the connection that asked doesn't.
                tokio::spawn(async move {
                    let began = Instant::now();
                    let (account, tool, call_id) = (ask.account_id.clone(), ask.tool.clone(), ask.call_id.clone());
                    let result = connectors
                        .run(move |c| async move {
                            let _counted = counted;
                            Ok(c.call_for_machine(&ask.account_id, &ask.tool, ask.arguments).await)
                        })
                        .await;
                    // Never the arguments or the answer: only who called what.
                    let outcome = match &result {
                        Ok(answer) if answer["isError"] == true => "failed",
                        Ok(_) => "ok",
                        Err(_) => "refused",
                    };
                    tracing::info!(machine = %machine_name, ?call_id, %tool, %account, outcome, ms = began.elapsed().as_millis() as u64, "vault.peer.call");
                    let _ = machines::called(&store, &machine_id);
                    if let Some(key) = key {
                        lock(&calls).finish(key, &result);
                    }
                    let _ = done.send(Some(result));
                });
                Found::Running(answer).answer().await
            }
            "vault_tools_refresh" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Ask {
                    account_id: String,
                }
                if !self.limit.allow(&machine.id) {
                    return Err("Too many calls from this machine in a minute".into());
                }
                let Ask { account_id } = serde_json::from_value(params).map_err(|e| e.to_string())?;
                let connectors = self.connectors.clone();
                // Not waited for: a change comes back as `vault-config`.
                tokio::spawn(async move {
                    let _ = connectors.run(move |c| async move { c.tools_for_shim(&account_id).await }).await;
                });
                Ok(Value::Null)
            }
            central if central.starts_with("central_") => self.central.peer_call(machine, line, central, params).await,
            other => Err(format!("{other} is not for this connection")),
        }
    }
}

/// Whether a member took `text`. Nothing it says is read meanwhile, so it gets
/// what its silence would: once the socket's buffer is full, a dead network
/// takes nothing and gives no error.
async fn sent<S: futures_util::Sink<Message> + Unpin>(sink: &mut S, text: String) -> bool {
    matches!(tokio::time::timeout(PEER_SILENCE_LIMIT, sink.send(Message::Text(text.into()))).await, Ok(Ok(())))
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/* ── Calls kept on the vault ──────────────────────────────────────────── */

type CallAnswer = Option<Result<Value, String>>;
/// A call, by the machine that sent it and its id for it.
type CallKey = (String, String);

/// The calls members sent with an id: the running ones, and the answers of the
/// finished ones for a while, so a member whose connection dropped gets its
/// answer when it asks again instead of running the call twice. In memory
/// only: a vault that restarts keeps none, and says so with its new boot.
#[derive(Default)]
struct Calls {
    running: HashMap<CallKey, watch::Receiver<CallAnswer>>,
    /// The answer, when it came, and what it weighs.
    done: HashMap<CallKey, (Result<Value, String>, Instant, usize)>,
    order: VecDeque<CallKey>,
    bytes: usize,
}

enum Found {
    Running(watch::Receiver<CallAnswer>),
    Done(Result<Value, String>),
}

impl Found {
    async fn answer(self) -> Result<Value, String> {
        match self {
            Found::Done(answer) => answer,
            Found::Running(mut rx) => match rx.wait_for(Option::is_some).await {
                Ok(answer) => answer.clone().unwrap_or_else(|| Err("The call ended without an answer".into())),
                Err(_) => Err("The call ended without an answer".into()),
            },
        }
    }
}

impl Calls {
    fn find(&mut self, key: &CallKey) -> Option<Found> {
        self.prune();
        if let Some((answer, _, _)) = self.done.get(key) {
            return Some(Found::Done(answer.clone()));
        }
        self.running.get(key).map(|rx| Found::Running(rx.clone()))
    }

    fn start(&mut self, key: CallKey, rx: watch::Receiver<CallAnswer>) {
        self.running.insert(key, rx);
    }

    fn finish(&mut self, key: CallKey, answer: &Result<Value, String>) {
        self.running.remove(&key);
        let size = match answer {
            Ok(value) => value.to_string().len(),
            Err(line) => line.len(),
        };
        self.bytes += size;
        self.done.insert(key.clone(), (answer.clone(), Instant::now(), size));
        self.order.push_back(key);
        self.prune();
    }

    /// Drops the oldest answers: past their time, or past the bytes they may weigh.
    fn prune(&mut self) {
        while let Some(key) = self.order.front() {
            let expired = self.done.get(key).is_none_or(|(_, at, _)| at.elapsed() > KEEP_ANSWERS);
            if !expired && self.bytes <= KEEP_ANSWERS_BYTES {
                break;
            }
            let key = self.order.pop_front().expect("front");
            if let Some((_, _, size)) = self.done.remove(&key) {
                self.bytes -= size;
            }
        }
    }
}

/* ── Calling the vault ────────────────────────────────────────────────── */

type Ws = tokio_tungstenite::WebSocketStream<Counted<TcpStream>>;

/// An authenticated connection to the vault.
struct Peer {
    sink: futures_util::stream::SplitSink<Ws, Message>,
    source: futures_util::stream::SplitStream<Ws>,
    crossed: Crossed,
    /// The vault's run, when it says: an older vault keeps no answers to find again.
    boot: Option<String>,
    /// Whether it asks who this machine is (`central_register`); an older one doesn't.
    central: bool,
    /// Whether it keeps the list of workspaces for the machines that use it.
    registry: bool,
    /// Whether it carries messages between machines.
    agents: bool,
}

/// Why a connection to the vault ended, or never began; the reason goes to the log.
#[derive(Debug)]
struct Ended {
    reason: &'static str,
    detail: String,
}

impl Ended {
    fn new(reason: &'static str, detail: impl Into<String>) -> Self {
        Ended { reason, detail: detail.into() }
    }

    fn copy(config: &LinkConfig) -> Self {
        Ended::new("copy", format!("another machine uses the same token for {}", config.vault_name))
    }

    /// Trying again soon changes nothing: this machine has to be connected again.
    fn is_refusal(&self) -> bool {
        matches!(self.reason, "refused" | "copy")
    }
}

impl Peer {
    async fn connect(address: &str, token: &str) -> Result<Self, Ended> {
        let url = format!("ws://{address}");
        let stream = tokio::time::timeout(CALL_TIMEOUT, TcpStream::connect(address))
            .await
            .map_err(|_| Ended::new("unreachable", format!("{address} didn't answer")))?
            .map_err(|e| Ended::new("unreachable", format!("Couldn't reach {address}: {e}")))?;
        // A dead route is found by the probes even with nothing to send.
        let _ = stream.set_nodelay(true);
        crate::notice_dead_peer(&stream);
        let (ws, _) = tokio::time::timeout(CALL_TIMEOUT, tokio_tungstenite::client_async(url, Counted::new(stream)))
            .await
            .map_err(|_| Ended::new("unreachable", format!("{address} didn't open the connection")))?
            .map_err(|e| Ended::new("unreachable", format!("Couldn't open the connection to {address}: {e}")))?;
        let crossed = ws.get_ref().crossed();
        let (mut sink, mut source) = ws.split();
        let send = |e: tokio_tungstenite::tungstenite::Error| Ended::new("socket_error", e.to_string());
        sink.send(Message::Text(json!({ "auth": token }).to_string().into())).await.map_err(send)?;
        // The hello; a refused token is closed with a close frame instead.
        let (central, registry, agents) = match tokio::time::timeout(CALL_TIMEOUT, source.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => {
                let can = |cap| central::says_it_can(text.as_ref(), cap);
                (can(proto::CAP_CENTRAL), can(proto::CAP_REGISTRY), can(proto::CAP_AGENTS))
            }
            Ok(Some(Ok(Message::Close(_)))) => {
                return Err(Ended::new("refused", format!("{address} refused this machine's token")))
            }
            Ok(Some(Ok(other))) => return Err(Ended::new("unreadable", format!("{address} said {other:?} instead of hello"))),
            Ok(Some(Err(e))) => return Err(Ended::new("socket_error", e.to_string())),
            Ok(None) => return Err(Ended::new("socket_closed", format!("{address} closed before its hello"))),
            Err(_) => return Err(Ended::new("no_hello", format!("{address} didn't say hello"))),
        };
        // Which run of the vault this is: request 0, answered before anything else is asked.
        let ask = json!({ "id": 0, "method": "vault_session", "params": null }).to_string();
        sink.send(Message::Text(ask.into())).await.map_err(send)?;
        let boot = loop {
            match tokio::time::timeout(CALL_TIMEOUT, source.next()).await {
                Ok(Some(Ok(Message::Text(text)))) => {
                    let value: Value = serde_json::from_str(text.as_ref()).unwrap_or_default();
                    if value["id"] == 0 {
                        // An older vault answers that it has no such method.
                        break value["result"]["boot"].as_str().map(str::to_string);
                    }
                }
                Ok(Some(Ok(Message::Close(_)) | Err(_)) | None) => {
                    return Err(Ended::new("socket_closed", format!("{address} closed before it said which run it is")));
                }
                Ok(Some(Ok(_))) => {}
                Err(_) => return Err(Ended::new("no_hello", format!("{address} didn't say which run it is"))),
            }
        };
        Ok(Peer { sink, source, crossed, boot, central, registry, agents })
    }
}

/// What a member knows of its link, for the window and for its calls.
#[derive(Clone)]
pub struct LinkState {
    pub online: bool,
    pub offline_since: Option<i64>,
    /// The vault refused this machine's token: it was revoked, or the vault replaced.
    pub refused: bool,
    /// The vault's run on the open connection.
    boot: Option<String>,
    /// When the connection dropped after it was up, in the last day.
    drops: VecDeque<i64>,
    pub last_drop: Option<String>,
    pub ping_ms: Option<u32>,
}

impl LinkState {
    pub fn drops_in_a_day(&self) -> u32 {
        let since = app_state::now_millis() - 24 * 3600 * 1000;
        self.drops.iter().filter(|&&t| t >= since).count() as u32
    }
}

/// How a request on the link ended.
pub(crate) enum Sent {
    Answer(Result<Value, String>),
    /// No connection to send it on.
    Unsent,
    /// Sent, and the connection dropped before its answer.
    Dropped,
    /// Sent, and no answer within the time it had.
    TimedOut,
}

/// What came of saying who this machine is.
#[derive(Debug, PartialEq, Eq)]
enum Introduced {
    /// The vault knows this machine by its id.
    Known,
    /// It doesn't, for this connection at least.
    Unknown,
    /// Another machine uses this one's token: the data folder is a copy of its.
    Copy,
}

/// A member's link to its vault: one connection kept open, the config copied
/// over each time it changes, tool calls sent on it. A call that finds the
/// link down waits a moment for it; one whose connection drops is asked for
/// again by its id, which the vault answers without running it twice.
pub struct Link {
    config: LinkConfig,
    out: Mutex<Option<mpsc::UnboundedSender<Message>>>,
    waiting: Mutex<HashMap<u32, oneshot::Sender<Value>>>,
    next: AtomicU32,
    state: Mutex<LinkState>,
    /// Whether the link is up, for calls waiting on it.
    up: watch::Sender<bool>,
    /// A call that needs the link: the next try is now, not after the wait.
    kick: Notify,
    /// The config last copied, so a reconnection with nothing new changes nothing.
    copied: Mutex<Option<u64>>,
    /// One copy at a time: each asks after the last one landed, so an older
    /// config answered late never replaces a newer one.
    syncing: tokio::sync::Mutex<()>,
    task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Stopped for good (the vault changed or was left): no call waits on it.
    stopped: AtomicBool,
    registry: Arc<Registry>,
    /// Whether Central, on this connection, knows this machine and keeps the list with it.
    listed: AtomicBool,
    letters: Arc<Letters>,
    /// Whether Central carries messages between machines, as it said when last connected. None: not known yet.
    carries: Mutex<Option<bool>>,
}

impl Link {
    fn start(config: LinkConfig, store: Store, connectors: Arc<Connectors>, central: &Central) -> Arc<Link> {
        let link = Arc::new(Link {
            config,
            out: Mutex::new(None),
            waiting: Mutex::new(HashMap::new()),
            next: AtomicU32::new(0),
            state: Mutex::new(LinkState {
                online: false,
                offline_since: Some(app_state::now_millis()),
                refused: false,
                boot: None,
                drops: VecDeque::new(),
                last_drop: None,
                ping_ms: None,
            }),
            up: watch::channel(false).0,
            kick: Notify::new(),
            copied: Mutex::new(None),
            syncing: tokio::sync::Mutex::new(()),
            task: Mutex::new(None),
            stopped: AtomicBool::new(false),
            registry: central.registry.clone(),
            listed: AtomicBool::new(false),
            letters: central.letters.clone(),
            carries: Mutex::new(None),
        });
        let run = link.clone();
        let task = tokio::spawn(async move { run.run(store, connectors).await });
        *lock(&link.task) = Some(task);
        link
    }

    /// Ends the link for good. The task is aborted, so `went_down` won't run:
    /// the link is marked down here, and a call waiting on it, or about to
    /// try it again, hears at once instead of trying a link that is gone.
    fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        if let Some(task) = lock(&self.task).take() {
            task.abort();
        }
        let mut state = lock(&self.state);
        if state.online {
            state.offline_since = Some(app_state::now_millis());
        }
        state.online = false;
        state.boot = None;
        drop(state);
        lock(&self.out).take();
        // Whoever waits on an answer that can't come now hears at once.
        lock(&self.waiting).clear();
        // Wakes the calls waiting for the link to come up: it won't.
        self.up.send_replace(false);
    }

    pub(crate) fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub(crate) fn is_listed(&self) -> bool {
        self.listed.load(Ordering::SeqCst)
    }

    /// Whether Central carries messages between machines. None: it was never reached.
    pub(crate) fn carries(&self) -> Option<bool> {
        *lock(&self.carries)
    }

    /// Whether Central knows this machine and is there now.
    pub(crate) fn is_up(&self) -> bool {
        *self.up.borrow()
    }

    pub fn snapshot(&self) -> LinkState {
        lock(&self.state).clone()
    }

    fn went_up(&self, boot: Option<String>) {
        let mut state = lock(&self.state);
        state.online = true;
        state.offline_since = None;
        state.refused = false;
        state.boot = boot;
        drop(state);
        self.up.send_replace(true);
    }

    fn went_down(&self, was_up: bool, ended: &Ended) {
        let mut state = lock(&self.state);
        if state.online || state.offline_since.is_none() {
            state.offline_since = Some(app_state::now_millis());
        }
        state.online = false;
        state.boot = None;
        state.refused = ended.is_refusal();
        if state.refused {
            state.last_drop = Some(ended.reason.to_string());
        } else if was_up {
            let now = app_state::now_millis();
            state.drops.push_back(now);
            while state.drops.front().is_some_and(|&t| t < now - 24 * 3600 * 1000) {
                state.drops.pop_front();
            }
            state.last_drop = Some(ended.reason.to_string());
        }
        drop(state);
        self.up.send_replace(false);
        lock(&self.out).take();
        lock(&self.waiting).clear();
    }

    /// Connects, copies the config, and keeps at it. A try after a healthy
    /// connection is at once; each one that fails waits longer, to `RETRY_MOST`.
    async fn run(self: Arc<Self>, store: Store, connectors: Arc<Connectors>) {
        let mut failed: u32 = 0;
        loop {
            let began = Instant::now();
            let (was_up, ended) = self.session(&store, &connectors).await;
            let up_for = began.elapsed();
            let pending = lock(&self.waiting).len();
            self.went_down(was_up, &ended);
            if was_up {
                tracing::warn!(vault = %self.config.vault_name, reason = ended.reason, detail = %ended.detail,
                    up_ms = up_for.as_millis() as u64, pending, "vault.link.closed");
            } else {
                tracing::warn!(vault = %self.config.vault_name, reason = ended.reason, detail = %ended.detail, attempt = failed + 1, "vault.link.failed");
            }
            failed = if was_up && up_for >= HEALTHY { 0 } else { failed + 1 };
            let wait = if ended.is_refusal() { RETRY_REFUSED } else { retry_wait(failed) };
            if !wait.is_zero() {
                tracing::debug!(vault = %self.config.vault_name, attempt = failed, in_ms = wait.as_millis() as u64, "vault.link.retry");
                tokio::select! {
                    _ = tokio::time::sleep(wait) => {}
                    _ = self.kick.notified() => {}
                }
            }
        }
    }

    /// One connection, from its opening to its end: whether it was up, and why it ended.
    async fn session(self: &Arc<Self>, store: &Store, connectors: &Arc<Connectors>) -> (bool, Ended) {
        let began = Instant::now();
        let peer = match Peer::connect(&self.config.address, &self.config.token).await {
            Ok(peer) => peer,
            Err(ended) => return (false, ended),
        };
        let (mut sink, mut source, crossed) = (peer.sink, peer.source, peer.crossed);
        let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
        *lock(&self.out) = Some(tx);
        tracing::info!(vault = %self.config.vault_name, connect_ms = began.elapsed().as_millis() as u64,
            boot = ?peer.boot, "vault.link.connected");
        self.listed.store(false, Ordering::SeqCst);
        *lock(&self.carries) = Some(peer.agents);
        self.went_up(peer.boot);
        let mut introduced = !peer.central;
        let mut introduce = std::pin::pin!(self.introduce(store));
        tokio::spawn(self.clone().sync(store.clone(), connectors.clone()));
        let mut ping = tokio::time::interval(PING_EVERY);
        ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping.tick().await;
        // The vault must say something, a pong at least, before this. Counted from `heard`.
        let mut heard = Instant::now();
        let mut deadline = heard + SILENCE_LIMIT;
        let mut pinged: Option<Instant> = None;
        // The wall clock moves on while this Mac sleeps; the timers here don't.
        let mut wall = std::time::SystemTime::now();
        // Beside the reading, as on the other end (`serve_peer`).
        let writing = AtomicBool::new(false);
        let mut writer = Box::pin(write_all(&mut sink, &mut rx, &writing, &crossed, PEER_SILENCE_LIMIT));
        let mut ended = loop {
            tokio::select! {
                came = &mut introduce, if !introduced => {
                    introduced = true;
                    if came == Introduced::Copy {
                        break Ended::copy(&self.config);
                    }
                    if came == Introduced::Known && peer.agents {
                        self.letters.central_is_on();
                    }
                    if came == Introduced::Known && peer.registry {
                        self.listed.store(true, Ordering::SeqCst);
                        tokio::spawn(self.registry.clone().follow(self.clone(), true));
                    }
                }
                written = &mut writer => break match written {
                    Written::Failed(error) => Ended::new("write_failed", error.to_string()),
                    Written::Stuck => Ended::new("write_failed", "it took too long to be sent"),
                    Written::Closed | Written::Ended => Ended::new("stopped", "the link was stopped"),
                },
                msg = source.next() => {
                    let msg = match msg {
                        Some(Ok(msg)) => msg,
                        Some(Err(e)) => break Ended::new("socket_error", e.to_string()),
                        None => break Ended::new("socket_closed", format!("{} closed the connection", self.config.vault_name)),
                    };
                    heard = Instant::now();
                    deadline = heard + SILENCE_LIMIT;
                    match msg {
                        Message::Text(text) => self.heard(text.as_ref(), store, connectors),
                        Message::Pong(_) => {
                            if let Some(at) = pinged.take() {
                                let took = at.elapsed();
                                lock(&self.state).ping_ms = Some(took.as_millis() as u32);
                                if took > SLOW_PING {
                                    tracing::info!(vault = %self.config.vault_name, ping_ms = took.as_millis() as u64, "vault.link.slow_ping");
                                }
                            }
                        }
                        Message::Close(_) => break Ended::new("close_frame", format!("{} closed the connection", self.config.vault_name)),
                        _ => {}
                    }
                }
                _ = ping.tick() => {
                    let now = std::time::SystemTime::now();
                    let slept = now.duration_since(wall).unwrap_or_default() > PING_EVERY * 2 + Duration::from_secs(5);
                    wall = now;
                    if slept {
                        // Whatever the socket thinks, the route may be gone: the vault answers soon or the link starts over.
                        tracing::info!(vault = %self.config.vault_name, "vault.link.woke");
                        heard = Instant::now();
                        deadline = deadline.min(heard + WAKE_CHECK);
                    }
                    // Behind something large, a ping would only time how long that takes.
                    if !writing.load(Ordering::Relaxed) {
                        pinged.get_or_insert_with(Instant::now);
                        if let Some(out) = lock(&self.out).as_ref() {
                            let _ = out.send(Message::Ping(Vec::new().into()));
                        }
                    }
                }
                _ = tokio::time::sleep_until(deadline.into()) => {
                    // It can't answer what is still being sent; the writer gives up on its own on one that takes nothing.
                    if writing.load(Ordering::Relaxed) {
                        deadline = Instant::now() + SILENCE_LIMIT;
                        continue;
                    }
                    // Nor is it silent while something large comes in: it is only a message once all of it is here.
                    if crossed.came() > heard {
                        heard = crossed.came();
                        deadline = heard + SILENCE_LIMIT;
                        continue;
                    }
                    break Ended::new("silent", format!("{} answered nothing for a while", self.config.vault_name));
                }
            }
        };
        drop(writer);
        // The vault lets a copy go right after telling it, and that can be seen first.
        if !introduced && introduce.now_or_never() == Some(Introduced::Copy) {
            ended = Ended::copy(&self.config);
        }
        let _ = sink.close().await;
        (true, ended)
    }

    /// A frame from the vault: a change of config, or an answer.
    fn heard(self: &Arc<Self>, text: &str, store: &Store, connectors: &Arc<Connectors>) {
        let Ok(value) = serde_json::from_str::<Value>(text) else { return };
        if value["event"].as_str() == Some("vault-config") {
            tokio::spawn(self.clone().sync(store.clone(), connectors.clone()));
            return;
        }
        if matches!(value["event"].as_str(), Some(registry::EVENT | proposals::EVENT)) {
            if self.is_listed() {
                tokio::spawn(self.registry.clone().follow(self.clone(), false));
            }
            return;
        }
        if value["event"].as_str() == Some(asks::ASK) {
            self.letters.clone().asked(self.clone(), value["payload"].clone());
            return;
        }
        if value["event"].as_str() == Some(letters::EVENT) {
            self.letters.clone().stands(value["payload"].clone());
            return;
        }
        if let Some(id) = value["id"].as_u64() {
            if let Some(waiter) = lock(&self.waiting).remove(&(id as u32)) {
                let _ = waiter.send(value);
            }
        }
    }

    /// Says who this machine is. One whose data folder was copied from another
    /// machine shares its id, and takes a new one: once per connection, so a
    /// vault that always refuses doesn't keep it changing.
    async fn introduce(&self, store: &Store) -> Introduced {
        for renewed in [false, true] {
            let report = match central::report(store) {
                Ok(report) => report,
                Err(error) => {
                    tracing::warn!(%error, "vault.link.no_node_id");
                    break;
                }
            };
            match self.request("central_register", json!(report), CALL_TIMEOUT).await {
                Sent::Answer(Ok(answer)) if answer["renew"] == true && !renewed => {
                    match store.with(|conn| crew_core::placement::renew_node_id(conn, &report.node)) {
                        Ok(node) => tracing::info!(old = %report.node, %node, "vault.link.node_id_renewed"),
                        Err(error) => {
                            tracing::warn!(%error, "vault.link.node_id_kept");
                            break;
                        }
                    }
                }
                Sent::Answer(Ok(answer)) if answer["renew"] == true => {
                    tracing::warn!(node = %report.node, "vault.link.node_id_refused");
                    break;
                }
                Sent::Answer(Ok(answer)) if answer["copy"] == true => return Introduced::Copy,
                Sent::Answer(Ok(_)) => return Introduced::Known,
                Sent::Answer(Err(error)) => {
                    tracing::warn!(%error, "vault.link.register_refused");
                    break;
                }
                _ => break,
            }
        }
        Introduced::Unknown
    }

    /// Copies the vault's config, unless it is the one already copied.
    async fn sync(self: Arc<Self>, store: Store, connectors: Arc<Connectors>) {
        let _turn = self.syncing.lock().await;
        match self.request("vault_config", Value::Null, CALL_TIMEOUT).await {
            Sent::Answer(Ok(value)) => {
                use std::hash::{Hash, Hasher};
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                value.to_string().hash(&mut hasher);
                let hash = hasher.finish();
                if *lock(&self.copied) == Some(hash) {
                    return;
                }
                match serde_json::from_value::<machines::Snapshot>(value) {
                    Ok(snap) => {
                        let done = tokio::task::spawn_blocking(move || machines::import(&store, &snap)).await;
                        if matches!(done, Ok(Ok(()))) {
                            *lock(&self.copied) = Some(hash);
                            connectors.notify();
                        }
                    }
                    Err(e) => tracing::warn!(error = %e, "vault.link.config_unreadable"),
                }
            }
            Sent::Answer(Err(e)) => tracing::warn!(error = %e, "vault.link.config_refused"),
            _ => {}
        }
    }

    /// A request on the open connection, waiting `wait` at most for its answer.
    pub(crate) async fn request(&self, method: &str, params: Value, wait: Duration) -> Sent {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        let Some(out) = lock(&self.out).clone() else { return Sent::Unsent };
        lock(&self.waiting).insert(id, tx);
        let text = json!({ "id": id, "method": method, "params": params }).to_string();
        if out.send(Message::Text(text.into())).is_err() {
            lock(&self.waiting).remove(&id);
            return Sent::Unsent;
        }
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(answer)) => Sent::Answer(match answer["ok"].as_bool() {
                Some(true) => Ok(answer["result"].clone()),
                _ => Err(answer["error"].as_str().unwrap_or("Your main machine refused").to_string()),
            }),
            Ok(Err(_)) => Sent::Dropped,
            Err(_) => {
                lock(&self.waiting).remove(&id);
                Sent::TimedOut
            }
        }
    }

    /// Its Central's name.
    pub(crate) fn vault_name(&self) -> &str {
        &self.config.vault_name
    }

    /// Which Central this is, among those a machine may have used.
    pub(crate) fn which(&self) -> String {
        format!("{} {}", self.config.vault_name, self.config.address)
    }

    /// Waits for the link to be up, `most` at most, and asks it to try now.
    pub(crate) async fn wait_up(&self, most: Duration) -> bool {
        let stopped = || self.stopped.load(Ordering::SeqCst);
        if stopped() {
            return false;
        }
        if *self.up.borrow() {
            return true;
        }
        self.kick.notify_one();
        let mut up = self.up.subscribe();
        let came = tokio::time::timeout(most, up.wait_for(|up| *up || stopped())).await.is_ok_and(|seen| seen.is_ok());
        came && !stopped()
    }

    /// How long a call that finds the link down waits for it: a while for a
    /// drop of a moment, a little for one that has lasted.
    fn patience(&self) -> Duration {
        let since = lock(&self.state).offline_since;
        let down_for = since.map(|t| (app_state::now_millis() - t).max(0) as u64).unwrap_or(0);
        if Duration::from_millis(down_for) > LONG_DROP {
            WAIT_FOR_LONG_DROP
        } else {
            WAIT_FOR_LINK
        }
    }

    fn refused_line(&self) -> String {
        if lock(&self.state).last_drop.as_deref() == Some("copy") {
            return format!(
                "Another machine already uses this connection to {}. Connect this one to it again in \
                 Settings › Devices, so it gets its own.",
                self.config.vault_name
            );
        }
        format!(
            "{} no longer lets this machine use its accounts. Connect to it again in Settings › Devices.",
            self.config.vault_name
        )
    }

    /// A tool call on the vault. One that was sent and whose connection
    /// dropped is sent again by its id once the link is back: the same run of
    /// the vault answers it without running it twice. A vault that restarted
    /// in between knows nothing of it, so only a call that changes nothing
    /// (`repeatable`) is sent once more; any other may have run.
    async fn call_on_vault(&self, account_id: &str, tool: &str, arguments: Value, repeatable: bool) -> Result<Value, RelayError> {
        let began = Instant::now();
        let call_id = format!("{:016x}", rand::random::<u64>());
        let params = json!({ "accountId": account_id, "tool": tool, "arguments": arguments, "callId": call_id });
        // The vault's run it was last sent to, once it was sent.
        let mut sent_to: Option<Option<String>> = None;
        let mut repeated = false;
        let mut resumed = 0u32;
        let outcome = loop {
            // A vault that refused this machine won't take it back by waiting.
            if sent_to.is_none() && lock(&self.state).refused {
                break Err(RelayError::Refused(self.refused_line()));
            }
            let left = TOOL_ANSWER_TIMEOUT.saturating_sub(began.elapsed());
            if left.is_zero() {
                break Err(if sent_to.is_some() { RelayError::Lost } else { RelayError::Offline });
            }
            let wait = if sent_to.is_some() { WAIT_FOR_LINK } else { self.patience() };
            if !self.wait_up(wait.min(left)).await {
                if lock(&self.state).refused {
                    break Err(RelayError::Refused(self.refused_line()));
                }
                break Err(if sent_to.is_some() { RelayError::Lost } else { RelayError::Offline });
            }
            let boot = lock(&self.state).boot.clone();
            if let Some(before) = &sent_to {
                let same_run = before.is_some() && *before == boot;
                if !same_run {
                    if !repeatable || repeated {
                        break Err(RelayError::Lost);
                    }
                    repeated = true;
                }
                resumed += 1;
            }
            let left = TOOL_ANSWER_TIMEOUT.saturating_sub(began.elapsed());
            match self.request("vault_call", params.clone(), left).await {
                Sent::Answer(answer) => break answer.map_err(RelayError::Refused),
                // The link went down between the wait and the send: nothing
                // left. `went_down` lowers `up` before it drops the sender, so
                // the next wait waits; a stopped link ends at the wait.
                Sent::Unsent => continue,
                Sent::Dropped => sent_to = Some(boot),
                Sent::TimedOut => break Err(RelayError::Lost),
            }
        };
        let label = match &outcome {
            Ok(_) => "ok",
            Err(RelayError::Offline) => "offline",
            Err(RelayError::Lost) => "lost",
            Err(RelayError::Refused(_)) => "refused",
        };
        tracing::info!(vault = %self.config.vault_name, %call_id, tool, outcome = label, resumed,
            ms = began.elapsed().as_millis() as u64, "vault.call");
        outcome
    }
}

/// How long to wait before the next try, after `failed` tries in a row
/// failed: at once after a healthy connection, then 1 s, 2 s, 4 s... up
/// to `RETRY_MOST`, each a fifth more or less so machines don't try together.
fn retry_wait(failed: u32) -> Duration {
    if failed == 0 {
        return Duration::ZERO;
    }
    let base = (RETRY_FIRST * (1u32 << (failed - 1).min(4))).min(RETRY_MOST);
    base.mul_f64(rand::random_range(0.8..1.2))
}

impl VaultLink for Link {
    fn call<'a>(
        &'a self,
        account_id: &'a str,
        tool: &'a str,
        arguments: Value,
        repeatable: bool,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, RelayError>> + Send + 'a>> {
        Box::pin(self.call_on_vault(account_id, tool, arguments, repeatable))
    }

    fn refresh_tools(&self, account_id: &str) {
        // No one waits: the answer finds no waiter and is dropped.
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        if let Some(out) = lock(&self.out).as_ref() {
            let text = json!({ "id": id, "method": "vault_tools_refresh", "params": { "accountId": account_id } }).to_string();
            let _ = out.send(Message::Text(text.into()));
        }
    }

    fn vault_name(&self) -> String {
        self.config.vault_name.clone()
    }

    fn offline_since(&self) -> Option<i64> {
        lock(&self.state).offline_since
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_try_after_a_healthy_connection_is_at_once_and_the_wait_grows_to_its_most() {
        assert_eq!(retry_wait(0), Duration::ZERO);
        let first = retry_wait(1);
        assert!(first >= RETRY_FIRST.mul_f64(0.8) && first <= RETRY_FIRST.mul_f64(1.2), "{first:?}");
        for failed in 5..40 {
            let wait = retry_wait(failed);
            assert!(wait <= RETRY_MOST.mul_f64(1.2) && wait >= RETRY_MOST.mul_f64(0.8), "{failed}: {wait:?}");
        }
    }

    fn key(id: &str) -> (String, String) {
        ("machine".into(), id.into())
    }

    #[tokio::test]
    async fn a_call_asked_again_is_found_running_or_answered_and_never_run_twice() {
        let mut calls = Calls::default();
        assert!(calls.find(&key("a")).is_none(), "unknown: it never arrived");
        let (tx, rx) = watch::channel(None);
        calls.start(key("a"), rx);
        let Some(Found::Running(rx)) = calls.find(&key("a")) else { panic!("running") };
        let waiting = tokio::spawn(Found::Running(rx).answer());
        let answer = Ok(json!({ "content": [] }));
        calls.finish(key("a"), &answer);
        tx.send(Some(answer.clone())).unwrap();
        assert_eq!(waiting.await.unwrap(), answer);
        let Some(found) = calls.find(&key("a")) else { panic!("kept") };
        assert_eq!(found.answer().await, answer);
        assert!(calls.find(&key("b")).is_none());
    }

    /// A vault that says hello and its run, then hands each request it reads to the test.
    async fn fake_vault() -> (String, mpsc::UnboundedReceiver<Value>, mpsc::UnboundedSender<Message>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let (heard, asked) = mpsc::unbounded_channel();
        let (say, mut said) = mpsc::unbounded_channel::<Message>();
        tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let ws = tokio_tungstenite::accept_async(stream).await.unwrap();
            let (mut sink, mut source) = ws.split();
            let _auth = source.next().await;
            sink.send(Message::Text(json!({ "hello": true }).to_string().into())).await.unwrap();
            loop {
                tokio::select! {
                    // Every frame is read, pings too, so the link hears its pongs.
                    Some(Ok(message)) = source.next() => {
                        let Message::Text(text) = message else { continue };
                        let value: Value = serde_json::from_str(text.as_ref()).unwrap();
                        if value["id"] == 0 {
                            let run = json!({ "id": 0, "ok": true, "result": { "boot": "run" } });
                            sink.send(Message::Text(run.to_string().into())).await.unwrap();
                        } else if value["method"].is_string() {
                            let _ = heard.send(value);
                        }
                    }
                    Some(message) = said.recv() => { let _ = sink.send(message).await; }
                    else => break,
                }
            }
        });
        (address, asked, say)
    }

    #[tokio::test]
    async fn a_config_change_heard_while_one_is_copied_is_asked_for_after_it() {
        let dir = crew_core::test_dir::root().join(format!("crewd-vault-sync-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let grants = Arc::new(crew_core::connectors::vault::MemoryVault::default());
        let connectors = Connectors::new(store.clone(), grants, Arc::new(|| {})).unwrap();
        let (address, mut asked, say) = fake_vault().await;
        let config = LinkConfig { address, token: "t".into(), vault_name: "vault".into() };
        let link = Link::start(config, store.clone(), connectors, &Central::new(store));
        let first = tokio::time::timeout(Duration::from_secs(5), asked.recv()).await.unwrap().unwrap();
        assert_eq!(first["method"], "vault_config");
        // The config changes while the first copy is still on its way.
        say.send(Message::Text(json!({ "event": "vault-config", "payload": null }).to_string().into())).unwrap();
        let early = tokio::time::timeout(Duration::from_millis(300), asked.recv()).await;
        assert!(early.is_err(), "asked again before the first copy landed: {early:?}");
        let answer = json!({ "id": first["id"], "ok": false, "error": "not now" });
        say.send(Message::Text(answer.to_string().into())).unwrap();
        let second = tokio::time::timeout(Duration::from_secs(5), asked.recv()).await.unwrap().unwrap();
        assert_eq!(second["method"], "vault_config");
        link.stop();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn kept_answers_stay_under_their_bytes() {
        let mut calls = Calls::default();
        let big = Ok(Value::String("x".repeat(KEEP_ANSWERS_BYTES / 3)));
        for id in ["a", "b", "c", "d"] {
            calls.finish(key(id), &big);
        }
        assert!(calls.bytes <= KEEP_ANSWERS_BYTES);
        assert!(calls.find(&key("a")).is_none(), "the oldest went first");
        assert!(calls.find(&key("d")).is_some());
    }
}
