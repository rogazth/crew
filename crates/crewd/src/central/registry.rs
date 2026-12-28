//! The list of workspaces every machine has: Central keeps it, and each
//! machine that connects to it follows (`crew_core::central_registry`). A
//! machine with no other one connected, and no Central, does nothing here.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock, Weak};
use std::time::Duration;

use crew_core::central_join as joining;
use crew_core::central_machines::{self as placed, Word};
use crew_core::central_registry::{self as list, Answer, Applied, At, Entry, EntryRepo, Placement, Snapshot};
use crew_core::central_repos::{self as repos, RepoChange};
use crew_core::connectors::machines;
use crew_core::placement;
use crew_core::store::Store;
use crew_core::transcript::TranscriptHub;
use crew_core::workspace;
use crew_protocol::{self as proto, NodeStatus, VaultMachine};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{watch, Notify};

use super::proposals::Agents;
use super::Central;
use crate::vault::{Link, Sent, VaultHost, CALL_TIMEOUT};
use crate::{block, json, parse, Hosts};

/// The event a machine, and every window, hears when the list moved.
pub(crate) const EVENT: &str = "central-registry";
/// Changes come several at a time (a workspace, then its folders): one word for them all.
const SETTLE: Duration = if cfg!(test) { Duration::from_millis(20) } else { Duration::from_millis(300) };
/// How many times a machine says again what it has when it changed meanwhile.
const TRIES: usize = 5;

#[cfg(test)]
pub(super) mod tests;

/// What the list needs of the rest of the daemon.
pub(crate) struct Hands {
    /// Lets go of what runs in a workspace the list no longer has, and forgets it here.
    pub forget: Box<dyn Fn(&str) -> Result<(), String> + Send + Sync>,
    /// Stops what runs in a workspace taken off this machine, which stays here to read.
    pub stop: Box<dyn Fn(&str) -> Result<(), String> + Send + Sync>,
    pub tell: Box<dyn Fn(&str, Value) + Send + Sync>,
    /// Accounts moved to another workspace: every machine and window hears of it.
    pub connectors_changed: Box<dyn Fn() + Send + Sync>,
    /// A workspace became part of another: what is kept by its id goes with it.
    pub joined: Box<dyn Fn(&str, &str) + Send + Sync>,
    /// Where an agent's card is answered.
    pub transcripts: TranscriptHub,
}

pub(super) type Told = (Vec<Placement>, Vec<Word>);

pub(crate) struct Registry {
    pub(super) store: Store,
    pub(super) hands: OnceLock<Hands>,
    /// Something in this machine's workspaces changed.
    touched: Notify,
    /// The list's revision, for the machines connected to this one.
    rev: watch::Sender<i64>,
    /// One conversation with Central at a time.
    pub(super) turn: tokio::sync::Mutex<()>,
    /// Held while Central's list is written here, and to stop following it:
    /// a list that arrives late never lands on a machine that left.
    writing: Mutex<()>,
    /// The folders last told to Central on this connection, and what was said of this machine.
    told: Mutex<Option<Told>>,
    watching: AtomicBool,
    /// Something may be waiting to come here by itself (`bring`).
    pub(super) to_bring: Notify,
    /// What the last run left half done is settled: this one may bring and let go.
    pub(super) settled: AtomicBool,
    /// What agents ask to change, and the icons.
    pub(super) agents: Agents,
    pub edge: Arc<Edge>,
}

impl Registry {
    pub fn new(store: Store) -> Arc<Self> {
        let edge = Arc::new(Edge::default());
        edge.read(&store);
        Arc::new(Registry {
            edge,
            store,
            hands: OnceLock::new(),
            touched: Notify::new(),
            rev: watch::channel(0).0,
            turn: tokio::sync::Mutex::new(()),
            writing: Mutex::new(()),
            told: Mutex::new(None),
            watching: AtomicBool::new(false),
            to_bring: Notify::new(),
            settled: AtomicBool::new(false),
            agents: Agents::default(),
        })
    }

    pub fn set_hands(&self, hands: Hands) {
        let _ = self.hands.set(hands);
    }

    /// A workspace here changed, or its folders did. Cheap, from any thread.
    pub fn touched(&self) {
        self.touched.notify_one();
    }

    pub fn revisions(&self) -> watch::Receiver<i64> {
        self.rev.subscribe()
    }

    pub(super) fn tell(&self, event: &str, payload: Value) {
        if let Some(hands) = self.hands.get() {
            (hands.tell)(event, payload);
        }
    }

    /// Work on the store, off the runtime.
    pub(super) async fn off<T: Send + 'static>(
        self: &Arc<Self>,
        work: impl FnOnce(&Registry) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let this = self.clone();
        block(move || work(&this)).await
    }

    /* ── Central's side ──────────────────────────────────────────────── */

    /// Brings the list up to date with this machine, and tells of it if it moved.
    fn keep(&self) -> Result<(), String> {
        let shared = self.store.with(|conn| Ok(list::follows(conn)?.is_none() && !list::others(conn)?.is_empty()))?;
        if !shared {
            return Ok(());
        }
        self.settle_icons();
        let rev = list::refresh(&self.store)?;
        if self.rev.send_if_modified(|told| std::mem::replace(told, rev) != rev) {
            self.tell(EVENT, json!(proto::CentralRegistry { rev }));
        }
        Ok(())
    }

    /// A machine's request about the list.
    pub async fn peer_call(self: &Arc<Self>, machine: &VaultMachine, method: &str, params: Value) -> Result<Value, String> {
        match method {
            "central_registry" => {
                #[derive(Deserialize)]
                struct Ask {
                    #[serde(default)]
                    at: At,
                    /// All it had, from a machine whose copy is of another list.
                    #[serde(default)]
                    contribute: Option<Vec<Entry>>,
                }
                let ask: Ask = parse(params)?;
                self.off(move |this| {
                    let at = match &ask.contribute {
                        None => ask.at,
                        Some(theirs) => {
                            let rebound = list::contribute(&this.store, &ask.at, theirs)?;
                            if let Some(hands) = this.hands.get().filter(|_| rebound) {
                                (hands.connectors_changed)();
                            }
                            for entry in theirs {
                                let id = if entry.home { workspace::home(&this.store)?.id } else { entry.id.clone() };
                                this.store.workspace_changed(&id);
                            }
                            // From before its first word: it hears it all.
                            list::refresh(&this.store)?;
                            At { rev: 0, ..list::at(&this.store)? }
                        }
                    };
                    let answer = list::answer(&this.store, &crate::machine::hostname(), &at)?;
                    // Asking may be what brought the list up to date: the others hear of it too.
                    this.touched();
                    Ok(match answer {
                        Answer::Unchanged => json!({ "unchanged": true }),
                        Answer::Join => json!({ "join": true }),
                        Answer::Whole(whole) => json!({ "list": whole }),
                    })
                })
                .await
            }
            "central_placements" => {
                #[derive(Deserialize)]
                struct Items {
                    items: Vec<Placement>,
                    /// What its people added and took out since, before `items` came to be.
                    #[serde(default)]
                    changes: Vec<RepoChange>,
                    /// The workspaces they put on that machine, or took off it, on itself.
                    #[serde(default)]
                    words: Vec<Word>,
                }
                let Items { items, changes, words } = parse(params)?;
                let id = machine.id.clone();
                let registry = self.clone();
                self.off(move |this| {
                    let node = machines::status(&this.store, &id, true)?
                        .and_then(|status| status.node)
                        .ok_or("This machine hasn't said who it is")?;
                    repos::hear(&this.store, &changes)?;
                    placed::hear(&this.store, &node, &words)?;
                    list::place(&this.store, &node, &items)?;
                    this.touched();
                    if !changes.is_empty() {
                        registry.repos_moved();
                    }
                    Ok(json!({ "heard": true }))
                })
                .await
            }
            // Only a person edits the list, from a window: a machine follows
            // it, and asks for what its agents change of a workspace it has.
            other => {
                if let Some(answer) = self.peer_change(machine, other, params).await {
                    return answer;
                }
                tracing::warn!(machine = %machine.name, method = %other, "central.registry.forbidden");
                Err("forbidden".into())
            }
        }
    }

    /* ── A machine's side ────────────────────────────────────────────── */

    /// Takes the list as Central has it now, and says what folders are here.
    /// On a connection's `first` time, whatever Central heard before.
    pub async fn follow(self: Arc<Self>, link: Arc<Link>, first: bool) {
        let turn = self.turn.lock().await;
        if first {
            *self.told() = None;
        }
        let mut unknown = self.hear_decided(&link, first).await;
        // One that joins now has asked Central for nothing yet.
        let joins = first && !self.off(|this| Ok(this.store.with(list::follows)?.is_some())).await.unwrap_or(false);
        for _ in 0..TRIES {
            match self.pull(&link).await {
                Ok(true) => break,
                // It changed while it was being said: from the top.
                Ok(false) => continue,
                Err(error) => {
                    tracing::warn!(error = %crew_core::trace::error_text(&error), "central.registry.not_followed");
                    return;
                }
            }
        }
        if let Err(error) = self.off(|this| this.agents.looked.heard(&this.store)).await {
            tracing::warn!(error = %crew_core::trace::error_text(&error), "central.icons.not_heard");
        }
        drop(turn);
        self.say_folders(&link).await;
        if joins {
            unknown = self.waiting().await;
        }
        self.ask_again(&link, unknown).await;
        // Its images take what they take: the list doesn't wait for them.
        tokio::spawn(async move { self.share_icons(&link).await });
    }

    async fn pull(self: &Arc<Self>, link: &Arc<Link>) -> Result<bool, String> {
        let at = self
            .off(|this| {
                // Its own list may have moved since it was last looked at, on a machine that kept one.
                if this.store.with(list::follows)?.is_none() {
                    list::refresh(&this.store)?;
                }
                list::at(&this.store)
            })
            .await?;
        let mut said: Option<Vec<Entry>> = None;
        let mut answer = ask(link, "central_registry", json!({ "at": at })).await?;
        if answer["join"] == true {
            self.send_icons(link).await?;
            let all = self.off(|this| list::contribution(&this.store)).await?;
            answer = ask(link, "central_registry", json!({ "at": at, "contribute": all })).await?;
            said = Some(all);
        }
        if answer["unchanged"] == true {
            return Ok(true);
        }
        let whole: Snapshot = serde_json::from_value(answer["list"].take()).map_err(|e| e.to_string())?;
        let link = link.clone();
        let taken = self.off(move |this| this.take(&link, &whole, said.as_deref())).await?;
        self.repos_moved();
        Ok(taken)
    }

    /// Makes Central's list this machine's. Whether it could: false if this
    /// machine changed since it said what it had.
    fn take(&self, link: &Link, whole: &Snapshot, said: Option<&[Entry]>) -> Result<bool, String> {
        let _writing = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        if link.is_stopped() {
            return Ok(true);
        }
        let Some(gone) = list::gone(&self.store, whole, said)? else { return Ok(false) };
        for id in &gone {
            if let Some(hands) = self.hands.get() {
                (hands.forget)(id)?;
            }
        }
        match list::apply(&self.store, whole, said)? {
            Applied::Stale => Ok(false),
            Applied::Done { changed, renamed, joined } => {
                tracing::info!(rev = whole.at.rev, changed = changed.len(), gone = gone.len(), "central.registry.followed");
                if renamed || !joined.is_empty() {
                    self.edge.read(&self.store);
                }
                for (old, new) in &joined {
                    self.joined(old, new);
                }
                for id in &changed {
                    self.store.workspace_changed(id);
                }
                self.tell(EVENT, json!(proto::CentralRegistry { rev: whole.at.rev }));
                Ok(true)
            }
        }
    }

    /// Tells Central which workspaces have a folder here, unless it was the last thing said.
    async fn say_folders(self: &Arc<Self>, link: &Arc<Link>) {
        if !link.is_listed() {
            return;
        }
        let _turn = self.turn.lock().await;
        self.say_folders_now(link).await;
    }

    /// The same, for who holds `turn`.
    pub(super) async fn say_folders_now(self: &Arc<Self>, link: &Link) {
        let said = self
            .off(|this| {
                let follows = this.store.with(list::follows)?.is_some();
                // Read first: what changes meanwhile is told next, never what is already in `items` alone.
                let folders = (list::placements(&this.store)?, placed::own_words(&this.store)?);
                Ok((follows, repos::unsaid(&this.store)?, folders))
            })
            .await;
        let Ok((true, changes, items)) = said else { return };
        if changes.is_empty() && self.told().as_ref() == Some(&items) {
            return;
        }
        match ask(link, "central_placements", json!({ "items": items.0, "words": items.1, "changes": changes })).await {
            Ok(answer) => {
                *self.told() = Some(items);
                // An older Crew there doesn't know of them: it hears them once it does.
                if answer["heard"] == true && !changes.is_empty() {
                    if let Err(error) = self.off(move |this| repos::heard(&this.store, &changes)).await {
                        tracing::warn!(error = %crew_core::trace::error_text(&error), "central.registry.said_again");
                    }
                }
            }
            Err(error) => tracing::info!(%error, "central.registry.folders_unsaid"),
        }
    }

    /// A person added a repository to a workspace here, or took one out: every
    /// window reads the list again, whether Central heard or not.
    pub(crate) fn repos_changed(self: &Arc<Self>, id: &str) {
        self.store.workspace_changed(id);
        self.repos_moved();
        if let Ok(at) = list::at(&self.store) {
            self.tell(EVENT, json!(proto::CentralRegistry { rev: at.rev }));
        }
    }

    /// This machine no longer uses its Central. One that takes its place
    /// (`takes_over`) keeps the list from where it was; any other goes on
    /// with all it has as its own.
    fn left(&self, takes_over: bool) -> Result<(), String> {
        let _writing = self.writing.lock().unwrap_or_else(|e| e.into_inner());
        *self.told() = None;
        if takes_over {
            return list::take_over(&self.store);
        }
        if list::stop_following(&self.store)? {
            self.edge.read(&self.store);
        }
        self.tell(EVENT, json!(proto::CentralRegistry { rev: 0 }));
        Ok(())
    }

    pub(super) fn told(&self) -> std::sync::MutexGuard<'_, Option<Told>> {
        self.told.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub(super) async fn ask(link: &Link, method: &str, params: Value) -> Result<Value, String> {
    match link.request(method, params, CALL_TIMEOUT).await {
        Sent::Answer(answer) => answer,
        Sent::Unsent | Sent::Dropped => Err("Your main computer is off".into()),
        Sent::TimedOut => Err("Your main computer didn't answer".into()),
    }
}

impl VaultHost {
    /// From the daemon's start: what changes in this machine's workspaces
    /// reaches the other machines, whichever part it plays by then.
    pub(crate) fn watch_workspaces(self: &Arc<Self>) {
        let registry = self.central().registry.clone();
        if registry.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        self.carry_requests();
        super::letters::start(self);
        let host: Weak<VaultHost> = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                registry.touched.notified().await;
                tokio::time::sleep(SETTLE).await;
                let Some(host) = host.upgrade() else { return };
                match host.link() {
                    Some(link) => {
                        registry.say_folders(&link).await;
                        registry.share_icons(&link).await;
                    }
                    None => {
                        if let Err(error) = registry.off(|this| this.keep()).await {
                            tracing::warn!(error = %crew_core::trace::error_text(&error), "central.registry.not_kept");
                        }
                    }
                }
            }
        });
    }

    /// The part of `leave` that is the list's.
    pub(crate) fn leave_list(&self) {
        // This machine is the next Central: the connectors landed here from the one there was, or it is
        // off and this one takes its place.
        let connectors = self.connectors();
        let takes_over = matches!(connectors.landing_waits(), Ok(Some(false))) || matches!(connectors.wait_waits(), Ok(true));
        if let Err(error) = self.central().registry.left(takes_over) {
            tracing::warn!(error = %crew_core::trace::error_text(&error), "central.registry.not_left");
        }
    }
}

impl Central {
    /// The machines that use this one, and this one: on or off, and since when.
    pub fn nodes(&self) -> Result<Vec<NodeStatus>, String> {
        let mut all = vec![NodeStatus {
            machine_id: "self".into(),
            node: Some(self.store.with(placement::node_id)?),
            name: crate::machine::hostname(),
            version: Some(env!("CARGO_PKG_VERSION").into()),
            online: true,
            last_seen: Some(crew_core::store::now_millis()),
        }];
        for machine in machines::machines(&self.store)? {
            let online = self.lock().contains_key(&machine.id);
            all.extend(machines::status(&self.store, &machine.id, online)?);
        }
        Ok(all)
    }
}

/// Before something runs in a workspace of this machine: one a stop left half
/// way is finished. One that isn't here is refused: which machines a workspace
/// is on is for a person to say (`central_machines`), and nothing puts it on one by itself.
pub(crate) fn finish(store: &Store, id: &str) -> Result<(), String> {
    if workspace::not_here_yet(store, id)? {
        return Err(workspace::NOT_HERE_YET.into());
    }
    prepare_with(store, id, list::prepare)
}

/// Gives a workspace its folder on this machine, and starts bringing in what it lacks.
pub(super) fn prepare_all(store: &Store, id: &str) -> Result<(), String> {
    prepare_with(store, id, |store, id| list::prepare_missing(store, id, None))
}

fn prepare_with(store: &Store, id: &str, make: impl Fn(&Store, &str) -> Result<Vec<String>, String>) -> Result<(), String> {
    let was_here = !workspace::not_here_yet(store, id)?;
    let to_fetch = make(store, id)?;
    if !was_here {
        store.workspace_changed(id);
    }
    for key in to_fetch {
        crate::start_clone(store.clone(), id.to_string(), key);
    }
    Ok(())
}

/// A window's `central_*`.
pub(crate) async fn dispatch(hosts: &Hosts, method: &str, params: Value) -> Result<Value, String> {
    let store = hosts.store.clone();
    match method {
        "central_nodes" => {
            if hosts.vault.link().is_some() {
                return json(Vec::<NodeStatus>::new());
            }
            json(hosts.vault.central().nodes()?)
        }
        "central_status" => json(block(move || status(&store)).await?),
        "central_sources" => {
            let proto::CentralSources { repos } = parse(params)?;
            json(block(move || repos.iter().map(|source| source_of(&store, source)).collect::<Result<Vec<_>, _>>()).await?)
        }
        "central_workspace_create" => {
            let proto::CentralWorkspaceCreate { name, repos, machines } = parse(params)?;
            let registry = hosts.vault.central().registry.clone();
            json(
                block(move || {
                    let repos: Vec<EntryRepo> = repos
                        .into_iter()
                        .map(|repo| EntryRepo {
                            workspace_id: String::new(),
                            key: repo.key,
                            url: repo.url,
                            name: repo.name,
                            local_only: repo.local_only,
                            folder_node: repo.folder_node,
                            folder_path: repo.folder_path,
                            added_at: 0,
                        })
                        .collect();
                    let made = list::create(&store, &name, &repos, &machines)?;
                    store.workspace_changed(&made.id);
                    registry.repos_moved();
                    Ok(made)
                })
                .await?,
            )
        }
        "workspace_machine_set" => {
            let proto::WorkspaceMachineSet { workspace_id, node, on } = parse(params)?;
            let registry = hosts.vault.central().registry.clone();
            block(move || {
                placed::set(&store, &workspace_id, &node, on)?;
                registry.repos_changed(&workspace_id);
                Ok(())
            })
            .await?;
            Ok(Value::Null)
        }
        other => super::proposals::dispatch(hosts, other, params).await,
    }
}

fn status(store: &Store) -> Result<proto::CentralStatus, String> {
    let machine = |node: &str, name: &str| proto::CentralMachine { node: node.into(), name: name.into() };
    let node = store.with(placement::node_id)?;
    let (follows, others) = store.with(|conn| Ok((list::follows(conn)?.is_some(), machines::names(conn)?)))?;
    let (placements, copied) = list::places(store)?;
    let machines: Vec<_> = if follows {
        copied.iter().filter(|other| !other.awaited).map(|other| machine(&other.node, &other.name)).collect()
    } else {
        let own = (!others.is_empty()).then(|| machine(&node, &crate::machine::hostname()));
        own.into_iter().chain(others.iter().map(|(node, name)| machine(node, name))).collect()
    };
    Ok(proto::CentralStatus {
        node,
        // Central is the first of its own list.
        central: machines.first().cloned(),
        machines,
        placements: placements
            .into_iter()
            .map(|placed| proto::CentralPlacement {
                workspace_id: placed.workspace_id,
                node: placed.node,
                root: placed.root,
                repos: placed
                    .repos
                    .into_iter()
                    .map(|repo| proto::CentralPlacedRepo {
                        key: repo.key,
                        also: repo.also,
                        name: repo.name,
                        state: repo.state,
                        error: repo.error,
                        origin: repo.origin,
                        path: repo.path,
                    })
                    .collect(),
            })
            .collect(),
        words: placed::words(store)?
            .into_iter()
            .map(|word| proto::CentralWord { workspace_id: word.workspace_id, node: word.node, on: word.on })
            .collect(),
        workspaces: listed(store)?,
    })
}

/// What the list says each workspace works with, in the order it has them.
fn listed(store: &Store) -> Result<Vec<proto::CentralWorkspaceRepos>, String> {
    let mut all: Vec<proto::CentralWorkspaceRepos> = Vec::new();
    for repo in list::listed_repos(store)? {
        if all.last().is_none_or(|last| last.workspace_id != repo.workspace_id) {
            all.push(proto::CentralWorkspaceRepos { workspace_id: repo.workspace_id.clone(), repos: Vec::new() });
        }
        if let Some(last) = all.last_mut() {
            last.repos.push(proto::CentralRepo {
                key: repo.key,
                name: repo.name,
                url: repo.url,
                local_only: repo.local_only,
                folder_node: repo.folder_node,
                folder_path: repo.folder_path,
            });
        }
    }
    Ok(all)
}

/// What a source picked on this machine is for the others.
fn source_of(store: &Store, source: &proto::RepoSource) -> Result<proto::CentralRepo, String> {
    let found = crate::inspect(source)?;
    let node = store.with(placement::node_id)?;
    let url = match (&source.url, &source.path) {
        (Some(url), _) => Some(url.trim().to_string()),
        (_, Some(path)) if found.key.is_some() => crew_core::repo_key::address(std::path::Path::new(path.trim())),
        _ => None,
    };
    let here = || node.clone();
    Ok(proto::CentralRepo {
        // One with no address is known by its folder until it is copied.
        key: found.key.unwrap_or_else(|| format!("folder:{:032x}", rand::random::<u128>())),
        name: found.name,
        local_only: url.is_none().then(here),
        folder_node: source.path.is_some().then(here),
        folder_path: source.path.as_deref().map(|path| path.trim().to_string()),
        url,
    })
}

/// This machine's workspace ids as the others have them (D3), for the one
/// place a window's words pass: nothing past it, on either side, sees the
/// other's.
#[derive(Default)]
pub(crate) struct Edge(RwLock<Ids>);

#[derive(Default)]
struct Ids {
    /// (the one here, the one every machine shares), of those that differ.
    now: Vec<(String, String)>,
    /// What a window may still say, from before the list changed them.
    before: Vec<(String, String)>,
}

impl Edge {
    pub(super) fn read(&self, store: &Store) {
        let (Ok(now), Ok(joined)) = (list::ids(store), joining::old_ids(store)) else { return };
        let mut ids = self.0.write().unwrap_or_else(|e| e.into_inner());
        let old = std::mem::replace(&mut ids.now, now);
        // A window may still have open a workspace that became part of another.
        let gone: Vec<_> =
            old.into_iter().chain(joined).filter(|pair| !ids.now.contains(pair) && !ids.before.contains(pair)).collect();
        ids.before.extend(gone);
    }

    pub fn out(&self, text: String) -> String {
        let ids = self.0.read().unwrap_or_else(|e| e.into_inner());
        ids.now.iter().fold(text, |text, (here, there)| swap(text, here, there))
    }

    pub fn back(&self, text: String) -> String {
        let ids = self.0.read().unwrap_or_else(|e| e.into_inner());
        ids.now.iter().chain(&ids.before).fold(text, |text, (here, there)| swap(text, there, here))
    }
}

/// `text` with one id in place of another, except inside a path: a folder keeps its name.
fn swap(text: String, from: &str, to: &str) -> String {
    let mut rest = match text.find(from) {
        None => return text,
        Some(_) => text.as_str(),
    };
    let mut done = String::with_capacity(text.len());
    while let Some(at) = rest.find(from) {
        let kept = rest[..at].ends_with('/');
        done.push_str(&rest[..at]);
        done.push_str(if kept { from } else { to });
        rest = &rest[at + from.len()..];
    }
    done + rest
}
