//! What an agent on any machine changes of a workspace they all share
//! (`crew_core::central_changes`), the icons they all show
//! (`crew_core::central_icons`), and joining two workspaces that are one
//! (`crew_core::central_join`): the part between machines, and the windows'.
//!
//! A machine that follows Central asks it for each change and waits for the
//! answer. With Central off nothing is changed, here or there, and nothing is
//! left to be sent later.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use crew_core::central_changes::{self as changes, Asking, Change, Sent as Picture, State, Synced, Told};
use crew_core::central_icons::{self as icons, Looked};
use crew_core::central_join::{self as joining, Join};
use crew_core::central_registry as list;
use crew_core::confirmations;
use crew_core::connectors::machines;
use crew_core::memory::Applied;
use crew_core::placement;
use crew_core::store::Store;
use crew_core::workspace_edit;
use crew_protocol::{self as proto, ConfirmState, VaultMachine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::broadcast;

use super::registry::{ask, Registry};
use crate::vault::{Link, Sent, VaultHost, CALL_TIMEOUT};
use crate::{json, parse, Hosts};

/// The event a machine hears when a request of one of its agents was decided.
pub(crate) const EVENT: &str = "central-proposal";
/// The event a window hears when two workspaces became one here.
const JOINED: &str = "workspaces-joined";
/// How long an agent's request waits for Central to come back: a drop of a
/// moment passes, and a machine that is off is said to be.
const PATIENCE: Duration = if cfg!(test) { Duration::from_millis(700) } else { Duration::from_secs(8) };
/// How long a connection takes to say who each one is, at most.
const INTRODUCED: Duration = if cfg!(test) { Duration::from_secs(2) } else { Duration::from_secs(5) };
const FORBIDDEN: &str = "forbidden";

#[cfg(test)]
mod tests;

/// A request decided, for the machine that made it.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Decided {
    #[serde(skip)]
    pub node: String,
    pub id: String,
    pub state: State,
}

pub(crate) struct Agents {
    /// Central may have requests of this machine's that no longer wait here.
    asked: AtomicBool,
    decided: broadcast::Sender<Decided>,
    pub(super) looked: Looked,
    /// One look at the images at a time.
    fetching: tokio::sync::Mutex<()>,
}

impl Default for Agents {
    fn default() -> Self {
        Agents {
            asked: AtomicBool::new(true),
            decided: broadcast::channel(64).0,
            looked: Looked::default(),
            fetching: tokio::sync::Mutex::new(()),
        }
    }
}

fn node_of(store: &Store, machine: &str) -> Result<String, String> {
    machines::status(store, machine, true)?
        .and_then(|status| status.node)
        .ok_or_else(|| "This machine hasn't said who it is".into())
}

/* ── Central's side ───────────────────────────────────────────────────── */

impl Registry {
    pub fn decisions(&self) -> broadcast::Receiver<Decided> {
        self.agents.decided.subscribe()
    }

    pub fn is_of(&self, machine: &VaultMachine, done: &Decided) -> bool {
        node_of(&self.store, &machine.id).is_ok_and(|node| node == done.node)
    }

    /// What a machine may ask beyond the list itself. None for what it may not.
    pub(super) async fn peer_change(
        self: &Arc<Self>,
        machine: &VaultMachine,
        method: &str,
        params: Value,
    ) -> Option<Result<Value, String>> {
        let id = machine.id.clone();
        let done = match method {
            "central_propose" => {
                // Any other kind of change is not an agent's to ask for.
                let Ok(asking) = serde_json::from_value::<Asking>(params) else { return None };
                self.off(move |this| {
                    let node = node_of(&this.store, &id)?;
                    let done = changes::propose(&this.store, &node, asking)?;
                    if let Some(workspace) = &done.changed {
                        this.store.workspace_changed(workspace);
                    }
                    json(done.told)
                })
                .await
            }
            "central_proposals_sync" => {
                #[derive(Deserialize)]
                struct Waiting {
                    waiting: Vec<String>,
                }
                let Ok(Waiting { waiting }) = parse(params) else { return None };
                self.off(move |this| json(changes::sync(&this.store, &node_of(&this.store, &id)?, &waiting)?)).await
            }
            "central_asset" => {
                #[derive(Deserialize)]
                struct Wanted {
                    sha256: String,
                }
                let Ok(Wanted { sha256 }) = parse(params) else { return None };
                self.off(move |this| json(icons::get(&this.store, &sha256)?.as_ref().map(Picture::of))).await
            }
            "central_asset_add" => {
                let Ok(picture) = parse::<Picture>(params) else { return None };
                self.off(move |this| json(icons::receive(&this.store, &picture.image()?)?)).await
            }
            "central_icon_seen" => {
                #[derive(Deserialize)]
                struct Seen {
                    workspace: String,
                    image: Picture,
                }
                let Ok(Seen { workspace, image }) = parse(params) else { return None };
                self.off(move |this| {
                    let node = node_of(&this.store, &id)?;
                    if let Some(here) = icons::seen_on(&this.store, &node, &workspace, &image.image()?)? {
                        this.store.workspace_changed(&here);
                    }
                    Ok(Value::Null)
                })
                .await
            }
            _ => return None,
        };
        // Told apart in the log, like what it may not ask at all.
        match done {
            Err(why) if why == FORBIDDEN => None,
            done => Some(done),
        }
    }

    /// The images of this machine's own icons, before the list that names them goes out.
    pub(super) fn settle_icons(&self) {
        if let Err(error) = icons::settle(&self.store, &self.agents.looked, true) {
            tracing::warn!(error = %crew_core::trace::error_text(&error), "central.icons.not_settled");
        }
    }

    /* ── A machine's side ────────────────────────────────────────────── */

    /// What Central decided of the requests that wait here; the ones it
    /// never heard of. Under `turn`, before the list: a rule approved is in both.
    pub(super) async fn hear_decided(self: &Arc<Self>, link: &Link, first: bool) -> Vec<String> {
        let waiting =
            self.off(|this| Ok((this.store.with(list::follows)?.is_some(), confirmations::waiting(&this.store)?))).await;
        let Ok((true, waiting)) = waiting else { return Vec::new() };
        if !first && waiting.is_empty() && !self.agents.asked.load(Ordering::SeqCst) {
            return Vec::new();
        }
        self.agents.asked.store(!waiting.is_empty(), Ordering::SeqCst);
        let answer = ask(link, "central_proposals_sync", json!({ "waiting": waiting })).await;
        let synced = match answer.and_then(|answer| serde_json::from_value::<Synced>(answer).map_err(|e| e.to_string())) {
            Ok(synced) => synced,
            Err(error) => {
                self.agents.asked.store(true, Ordering::SeqCst);
                tracing::info!(%error, "central.proposals.not_heard");
                return Vec::new();
            }
        };
        for (id, told) in synced.decided {
            self.hear(id, told).await;
        }
        synced.unknown
    }

    async fn hear(self: &Arc<Self>, id: String, told: Told) {
        let heard = self.off(move |this| match this.hands.get() {
            Some(hands) => confirmations::hear(&this.store, &hands.transcripts, &id, &told),
            None => Ok(()),
        });
        if let Err(error) = heard.await {
            tracing::warn!(error = %crew_core::trace::error_text(&error), "central.proposals.not_answered");
        }
    }

    /// Asks Central for the requests that wait here and it knows nothing of:
    /// they were made before this machine followed it, or it is another one now.
    pub(super) async fn ask_again(self: &Arc<Self>, link: &Link, waiting: Vec<String>) {
        if waiting.is_empty() {
            return;
        }
        let _turn = self.turn.lock().await;
        for id in waiting {
            let one = id.clone();
            let asking = self.off(move |this| {
                let Some(hands) = this.hands.get() else { return Ok(None) };
                let asking = confirmations::again(&this.store, &hands.transcripts, &one)?;
                asking.map(|asking| changes::outward(&this.store, asking)).transpose()
            });
            let asking = match asking.await {
                Ok(Some(asking)) => asking,
                Ok(None) => continue,
                Err(error) => {
                    tracing::warn!(error = %crew_core::trace::error_text(&error), "central.proposals.not_asked");
                    continue;
                }
            };
            let told = match link.request("central_propose", json!(asking), CALL_TIMEOUT).await {
                Sent::Answer(Ok(told)) => serde_json::from_value(told).unwrap_or_default(),
                // It can't be made there: the card says so instead of waiting for ever.
                Sent::Answer(Err(error)) => {
                    tracing::info!(%error, "central.proposals.refused");
                    Told { state: State::Stale, ..Told::default() }
                }
                _ => return,
            };
            self.agents.asked.store(true, Ordering::SeqCst);
            self.hear(id, told).await;
        }
    }

    pub(super) async fn waiting(self: &Arc<Self>) -> Vec<String> {
        self.off(|this| confirmations::waiting(&this.store)).await.unwrap_or_default()
    }

    /// The images this machine's workspaces use, sent before the workspaces themselves.
    pub(super) async fn send_icons(self: &Arc<Self>, link: &Link) -> Result<(), String> {
        let shown = self
            .off(|this| {
                this.settle_icons();
                icons::shown(&this.store)
            })
            .await?;
        for image in &shown {
            match link.request("central_asset_add", json!(Picture::of(image)), CALL_TIMEOUT).await {
                Sent::Answer(Ok(_)) => {}
                // Its workspace goes without it, and its file is looked at again later.
                Sent::Answer(Err(error)) => tracing::info!(%error, "central.icons.refused"),
                _ => return Err("Your main computer is off".into()),
            }
        }
        Ok(())
    }

    /// Brings in the images that are not here yet, and says what this
    /// machine's own files are now, for the icons that follow one.
    pub(super) async fn share_icons(self: &Arc<Self>, link: &Link) {
        if !link.is_listed() {
            return;
        }
        let _one = self.agents.fetching.lock().await;
        if let Err(error) = self.icons_with(link).await {
            // Looked at again when it is back.
            self.agents.looked.forget();
            tracing::info!(error = %crew_core::trace::error_text(&error), "central.icons.not_shared");
        }
    }

    async fn icons_with(self: &Arc<Self>, link: &Link) -> Result<(), String> {
        let (follows, missing) =
            self.off(|this| Ok((this.store.with(list::follows)?.is_some(), icons::missing(&this.store)?))).await?;
        if !follows {
            return Ok(());
        }
        for sha in missing {
            let came = ask(link, "central_asset", json!({ "sha256": sha })).await?;
            let Ok(Some(picture)) = serde_json::from_value::<Option<Picture>>(came) else { continue };
            self.off(move |this| {
                let image = picture.image()?;
                if image.sha256() != sha {
                    return Err("Your main computer sent another image".into());
                }
                icons::receive(&this.store, &image)?;
                for workspace in icons::showing(&this.store, &sha)? {
                    this.store.workspace_changed(&workspace);
                }
                Ok(())
            })
            .await?;
        }
        for seen in self.off(|this| icons::look(&this.store, &this.agents.looked, true)).await? {
            let said = json!({ "workspace": seen.workspace, "image": Picture::of(&seen.image) });
            match link.request("central_icon_seen", said, CALL_TIMEOUT).await {
                Sent::Answer(Ok(_)) => {
                    self.agents.looked.said(&seen);
                    // Kept here too, so it isn't asked back for.
                    self.off(move |this| icons::receive(&this.store, &seen.image)).await?;
                }
                Sent::Answer(Err(error)) => tracing::info!(%error, "central.icons.unsaid"),
                _ => return Err("Your main computer is off".into()),
            }
        }
        Ok(())
    }

    /// Two workspaces are one here now: what is kept by the old id goes to the other's.
    pub(super) fn joined(&self, old: &str, new: &str) {
        if let Some(hands) = self.hands.get() {
            (hands.joined)(old, new);
        }
        // Said first: a window learns which one it is now before its list loses the old one.
        self.tell(JOINED, json!(proto::CentralJoinPair { from: old.into(), into: new.into() }));
        self.store.workspace_changed(old);
        self.store.workspace_changed(new);
    }
}

impl VaultHost {
    /// From the daemon's start: an agent's change on a machine that follows Central goes there.
    pub(super) fn carry_requests(self: &Arc<Self>) {
        let (host, runtime) = (Arc::downgrade(self), tokio::runtime::Handle::current());
        self.central().registry.store.set_central(Arc::new(move |asking| {
            let host = host.upgrade().ok_or("Crew is closing. Nothing was changed")?;
            // Called from the thread of the agent's own call, never from the runtime's.
            runtime.block_on(host.carry(asking))
        }));
    }

    /// Takes `asking` to Central, and makes here what it made there.
    async fn carry(self: &Arc<Self>, asking: Asking) -> Result<(Told, Option<Applied>), String> {
        let registry = self.central().registry.clone();
        let link = self.link().ok_or("Your main computer can't be reached. Nothing was changed")?;
        let name = link.vault_name().to_string();
        let off =
            || format!("{name} is off, and it keeps what your computers share. Nothing was changed. Try again when it's on");
        if !link.wait_up(PATIENCE).await {
            return Err(off());
        }
        let began = Instant::now();
        while !link.is_listed() {
            if began.elapsed() > INTRODUCED {
                let updated = link.snapshot().online;
                return Err(if updated { format!("Nothing was changed: update Crew on {name} first") } else { off() });
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let turn = registry.turn.lock().await;
        let (session, here, change) = (asking.session_id.clone(), asking.workspace.clone(), asking.change.clone());
        let auto = asking.auto;
        let asking = json!(registry.off(move |this| changes::outward(&this.store, asking)).await?);
        let send = || link.request("central_propose", asking.clone(), CALL_TIMEOUT);
        let mut answer = send().await;
        if matches!(&answer, Sent::Answer(Err(why)) if why == FORBIDDEN) {
            // The workspace may have got its folder here a moment ago: said, it is asked once more.
            *registry.told() = None;
            registry.say_folders_now(&link).await;
            answer = send().await;
        }
        // It may have been made: the same request says so, and makes nothing twice.
        if matches!(answer, Sent::Dropped | Sent::TimedOut) && link.wait_up(PATIENCE).await {
            answer = send().await;
        }
        let told: Told = match answer {
            Sent::Answer(Ok(told)) => serde_json::from_value(told).map_err(|e| e.to_string())?,
            Sent::Answer(Err(why)) if why == FORBIDDEN => {
                return Err(format!("{name} doesn't let this computer change this workspace"))
            }
            Sent::Answer(Err(why)) => return Err(why),
            Sent::Unsent => return Err(off()),
            Sent::Dropped | Sent::TimedOut => {
                return Err(format!(
                    "{name} went off before it answered. Look at the workspace before you ask for this again: it may be changed"
                ))
            }
        };
        if !auto {
            registry.agents.asked.store(true, Ordering::SeqCst);
        }
        let applied = if told.state == State::Applied {
            let made = told.clone();
            Some(registry.off(move |this| workspace_edit::mirror(&this.store, &session, &here, &change, &made)).await?)
        } else {
            None
        };
        drop(turn);
        tokio::spawn(registry.follow(link, false));
        Ok((told, applied))
    }

    /// Something here was answered that Central may still hold as waiting.
    pub(crate) fn tell_answered(&self) {
        if let Some(link) = self.link().filter(|link| link.is_listed()) {
            tokio::spawn(self.central().registry.clone().follow(link, false));
        }
    }
}

/* ── What a window asks ───────────────────────────────────────────────── */

pub(super) async fn dispatch(hosts: &Hosts, method: &str, params: Value) -> Result<Value, String> {
    let registry = hosts.vault.central().registry.clone();
    match method {
        "central_proposal_decide" => {
            let proto::CentralProposalDecide { id, approve } = parse(params)?;
            registry
                .off(move |this| {
                    let done = changes::decide(&this.store, &id, approve)?;
                    if let Some(workspace) = &done.changed {
                        this.store.workspace_changed(workspace);
                    }
                    let _ = this.agents.decided.send(Decided { node: done.node, id, state: done.told.state });
                    json(match done.told.state {
                        State::Pending => ConfirmState::Pending,
                        State::Applied => ConfirmState::Applied,
                        State::Rejected => ConfirmState::Declined,
                        State::Stale => ConfirmState::Stale,
                    })
                })
                .await
        }
        "central_registry_log" => {
            let proto::CentralRegistryLog { workspace_id } = parse(params)?;
            registry.off(move |this| json(history(&this.store, &workspace_id)?)).await
        }
        "central_registry_undo" => {
            let proto::CentralRegistryUndo { id } = parse(params)?;
            registry
                .off(move |this| {
                    let workspace = changes::undo(&this.store, id)?;
                    this.store.workspace_changed(&workspace);
                    Ok(Value::Null)
                })
                .await
        }
        "central_join_suggestions" => {
            registry
                .off(|this| {
                    // Only the machine that keeps the list can join two of it.
                    if this.store.with(list::follows)?.is_some() {
                        return json(Vec::<proto::CentralJoinPair>::new());
                    }
                    let pairs = joining::suggestions(&this.store)?;
                    json(pairs.into_iter().map(|(from, into)| proto::CentralJoinPair { from, into }).collect::<Vec<_>>())
                })
                .await
        }
        "central_join_dismiss" => {
            let proto::CentralJoinPair { from, into } = parse(params)?;
            registry.off(move |this| json(joining::dismiss(&this.store, &from, &into)?)).await
        }
        "central_join_preview" => {
            let proto::CentralJoinPair { from, into } = parse(params)?;
            registry
                .off(move |this| {
                    let gaining = joining::gaining(&this.store, &from, &into)?;
                    json(
                        gaining
                            .into_iter()
                            .map(|(account_id, workspace_id)| proto::CentralJoinGain { account_id, workspace_id })
                            .collect::<Vec<_>>(),
                    )
                })
                .await
        }
        "central_workspaces_merge" => {
            let ask: proto::CentralWorkspacesMerge = parse(params)?;
            registry
                .off(move |this| {
                    let join = Join {
                        from: ask.from,
                        into: ask.into,
                        name: ask.name,
                        description: ask.description,
                        icon_of_from: ask.icon_of_from,
                        leave_out: ask.leave_out,
                    };
                    joining::join(&this.store, &join)?;
                    tracing::info!(from = %join.from, into = %join.into, "central.workspaces_joined");
                    this.edge.read(&this.store);
                    this.joined(&join.from, &join.into);
                    if let Some(hands) = this.hands.get() {
                        (hands.connectors_changed)();
                    }
                    Ok(Value::Null)
                })
                .await
        }
        other => Err(format!("Unknown method: {other}")),
    }
}

/// The changes agents made to a workspace, with the name of the machine each one ran on.
fn history(store: &Store, workspace: &str) -> Result<Vec<proto::WorkspaceChange>, String> {
    use proto::WorkspaceChangeKind as Kind;
    let (own, names) = store.with(|conn| Ok((placement::node_id(conn)?, machines::names(conn)?)))?;
    let all = changes::history(store, workspace)?;
    Ok(all
        .into_iter()
        .map(|logged| {
            let (kind, text) = match logged.change {
                Change::Description { text, .. } => (Kind::Description, Some(text)),
                Change::RuleAdd { text } => (Kind::RuleAdd, Some(text)),
                Change::RuleEdit { text, .. } => (Kind::RuleEdit, Some(text)),
                Change::RuleRemove { .. } => (Kind::RuleRemove, None),
                Change::Icon { .. } => (Kind::Icon, None),
            };
            let machine = if logged.node == own {
                Some(crate::machine::hostname())
            } else {
                names.iter().find(|(node, _)| *node == logged.node).map(|(_, name)| name.clone())
            };
            proto::WorkspaceChange {
                id: logged.id,
                kind,
                text,
                before: logged.before,
                who: logged.who,
                session_id: logged.session,
                node: logged.node,
                machine,
                at: logged.at,
                undone: logged.undone,
                undoable: logged.undoable,
            }
        })
        .collect())
}
