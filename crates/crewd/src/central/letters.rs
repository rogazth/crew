//! Messages between agents on different machines, on their way
//! (`docs/proposals/workspaces-multi-entorno.md`, C9a). What each machine
//! keeps of them is `crew_core::letters_remote`; this is who hands them to
//! whom. A machine hands its own to Central until each one ends, and Central
//! hands them to the machine they go to, asking it (`asks`). Central is one
//! more machine here, only that it asks itself with no connection between.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak};
use std::time::{Duration, Instant};

use crew_core::connectors::machines::{self, InFlight, RateLimit};
use crew_core::letters_remote::{
    self as kept, Carried, Everywhere, MachineAgents, Outcome, Outgoing, Posted, Progress, Sender, Standing,
};
use crew_core::placement;
use crew_core::session_tools::remote::Elsewhere;
use crew_core::session_tools::SessionTools;
use crew_core::store::{now_millis, Store};
use crew_core::trace::error_text;
use crew_protocol as proto;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{watch, Notify, Semaphore};

use super::asks::{Asked, Asks, Line};
use crate::vault::{Link, Sent, VaultHost, CALL_TIMEOUT};
use crate::{block, json, parse};

/// The event a machine hears when one of its messages moved.
pub(crate) const EVENT: &str = "central-letter";

const fn pick(real: u64, test: u64) -> Duration {
    Duration::from_millis(if cfg!(test) { test } else { real })
}

/// What a machine has to say who is on it.
const LIST_WAIT: Duration = pick(3_000, 1_000);
/// What a machine has to give what a session said.
const READ_WAIT: Duration = pick(10_000, 2_000);
/// What a machine has to say what became of a message.
const DELIVER_WAIT: Duration = pick(15_000, 1_500);
/// How long `send_message` waits for how a message ends.
const POST_WAIT: Duration = pick(5_000, 2_500);
/// How long an agent waits for a Central that isn't there.
const REACH_WAIT: Duration = pick(1_500, 400);
/// The first wait after a try that failed, doubled each time, and its limit.
const AGAIN: (Duration, Duration) = (pick(1_000, 50), pick(60_000, 500));
/// The same, to ask how one that Central has is doing. It tells on its own; this is for what got lost.
const ASK_AFTER: (Duration, Duration) = (pick(15_000, 300), pick(300_000, 1_000));
/// How often one for a machine that is off is looked at. It goes at once when that machine connects.
const OFF_WAIT: Duration = pick(300_000, 1_000);
/// The loops look again this soon at least, and this late at most.
const LOOK: (Duration, Duration) = (pick(250, 20), pick(60_000, 200));
const TIDY_EVERY: Duration = pick(6 * 3_600_000, 1_000);
/// How long one nobody seems to have looks for its reader: machines come one by one to a new Central.
const LOOKED_FOR: i64 = 24 * 60 * 60 * 1000;
/// The same while a machine never said who is on it: it may be the one, and a connection that fell comes back.
const HEARD_WITHIN: i64 = 60 * 1000;

/// Messages one session may write to other machines in a minute.
const PER_SESSION: usize = 60;
/// What one machine may ask in a minute, and at once.
const PER_MACHINE: usize = 600;
const AT_ONCE: usize = 32;
/// Questions of Central this machine works on at once.
const ANSWERING: usize = 16;
/// Messages asked about in one go.
const MOST_ASKED: usize = 200;

#[cfg(test)]
mod tests;

pub(crate) struct Letters {
    store: Store,
    asks: Arc<Asks>,
    tools: OnceLock<Arc<SessionTools>>,
    /// A message written here may go out.
    mine: Notify,
    /// One that Central has may.
    carry: Notify,
    /// Something is known of a message written here.
    came: watch::Sender<()>,
    /// The agents this machine is writing to now: one hand at a time for each, so they go in order.
    sending: Mutex<HashSet<String>>,
    /// The same at Central, for each writer's machine and agent.
    carrying: Mutex<HashSet<(String, String)>>,
    by_session: RateLimit,
    by_machine: RateLimit,
    running: InFlight,
    answering: Semaphore,
}

/// A machine that has a session.
struct Owner {
    node: String,
    name: String,
    /// The session's name and kind, by the last list.
    who: Option<(String, String)>,
}

enum Located {
    On(Owner),
    /// In more than one: a copied data folder.
    Many(Vec<String>),
    /// Nobody has it, and what is not known of the ones that couldn't say.
    Nobody {
        missing: Vec<String>,
        unheard: bool,
    },
}

#[derive(Serialize, Deserialize)]
struct Of {
    workspace: String,
    #[serde(default)]
    args: Value,
}

/// What Central asks a machine.
#[derive(Serialize, Deserialize, Default)]
struct Question {
    /// Every id the workspace has had.
    workspaces: Vec<String>,
    #[serde(default)]
    args: Value,
    /// The machine a message comes from.
    #[serde(default)]
    machine: String,
    #[serde(default)]
    letter: Option<Posted>,
}

#[derive(Serialize, Deserialize)]
struct AskedAbout {
    ids: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Known {
    standings: Vec<Standing>,
    /// Not here: Central was put back to an older copy, or is another one.
    unknown: Vec<String>,
}

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(|e| e.into_inner())
}

fn millis(wait: Duration) -> i64 {
    wait.as_millis() as i64
}

fn grown((first, most): (Duration, Duration), tries: i64) -> i64 {
    millis(most).min(millis(first) << tries.clamp(0, 16))
}

impl Letters {
    pub fn new(store: Store) -> Arc<Self> {
        Arc::new(Letters {
            store,
            asks: Arc::default(),
            tools: OnceLock::new(),
            mine: Notify::new(),
            carry: Notify::new(),
            came: watch::channel(()).0,
            sending: Mutex::default(),
            carrying: Mutex::default(),
            by_session: RateLimit::new(PER_SESSION),
            by_machine: RateLimit::new(PER_MACHINE),
            running: InFlight::new(AT_ONCE),
            answering: Semaphore::new(ANSWERING),
        })
    }

    /// What answers for this machine's own agents.
    pub fn set_tools(&self, tools: Arc<SessionTools>) {
        let _ = self.tools.set(tools);
    }

    pub fn asks(&self) -> &Arc<Asks> {
        &self.asks
    }

    async fn off<T: Send + 'static>(
        self: &Arc<Self>,
        work: impl FnOnce(&Letters) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let this = self.clone();
        block(move || work(&this)).await
    }

    fn own(&self) -> Result<String, String> {
        self.store.with(placement::node_id)
    }

    fn name_of(&self, node: &str) -> Result<Option<String>, String> {
        if node == self.own()? {
            return Ok(Some(crate::machine::hostname()));
        }
        kept::node_name(&self.store, node)
    }

    /// No machine uses this one as its Central.
    fn alone(&self) -> Result<bool, String> {
        self.store.with(|conn| Ok(machines::names(conn)?.is_empty()))
    }

    /* ── This machine, asked by Central ──────────────────────────────── */

    /// `central-ask`, on the connection to Central. Off the reading: what it
    /// answers may take a while, and Central may be asked at the same time.
    pub fn asked(self: Arc<Self>, link: Arc<Link>, payload: Value) {
        #[derive(Deserialize)]
        struct Ask {
            ask: String,
            method: String,
            #[serde(default)]
            params: Value,
        }
        let Ok(Ask { ask, method, params }) = serde_json::from_value(payload) else { return };
        tokio::spawn(async move {
            let Ok(_turn) = self.answering.acquire().await else { return };
            let said = self.off(move |this| this.answer(&method, params)).await;
            let answer = match said {
                Ok(ok) => json!({ "ask": ask, "ok": ok }),
                Err(error) => json!({ "ask": ask, "error": error }),
            };
            // Not taken, Central asks again: whatever it did here is written down.
            let _ = link.request("central_answer", answer, CALL_TIMEOUT).await;
        });
    }

    fn answer(&self, method: &str, params: Value) -> Result<Value, String> {
        let tools = self.tools.get().ok_or("It is starting")?;
        let asked: Question = parse(params)?;
        match method {
            "agents_list" => json(tools.agents_for(&asked.workspaces)?),
            "agents_read" => tools.read_for(&asked.workspaces, &asked.args),
            "agents_deliver" => {
                let letter = asked.letter.ok_or("There is no message")?;
                json(tools.deliver(&letter, &asked.workspaces, &asked.machine)?)
            }
            other => Err(format!("This Crew doesn't know {other}")),
        }
    }

    /* ── Central ─────────────────────────────────────────────────────── */

    /// Asks a machine, this one with no connection.
    async fn ask(self: &Arc<Self>, node: &str, method: &'static str, question: Question, wait: Duration) -> Asked {
        let params = json!(question);
        // Off this task: it may be the one that keeps a connection going.
        if self.off(Letters::own).await.is_ok_and(|own| own == node) {
            return match tokio::time::timeout(wait, self.off(move |this| this.answer(method, params))).await {
                Ok(answer) => Asked::Answer(answer),
                Err(_) => Asked::TimedOut,
            };
        }
        self.asks.ask(node, method, params, wait).await
    }

    /// A machine that takes messages connected: what waits for it goes now.
    pub fn is_on(&self, node: &str) {
        if let Err(error) = kept::node_is_on(&self.store, node) {
            tracing::warn!(error = %error_text(&error), "letters.not_due");
        }
        self.carry.notify_one();
    }

    /// The user removed a machine: what was going to it won't arrive.
    pub fn machine_removed(self: &Arc<Self>) {
        if let Err(error) = self.end_hopeless() {
            tracing::warn!(error = %error_text(&error), "letters.not_ended");
        }
    }

    fn end_hopeless(&self) -> Result<(), String> {
        let own = self.own()?;
        for (from, standing) in kept::end_hopeless(&self.store, &own)? {
            self.tell(&own, &from, standing);
        }
        Ok(())
    }

    /// This machine follows a Central from now on: it carries nobody's messages.
    pub fn carries_none(&self) {
        if let Err(error) = kept::carry_none(&self.store) {
            tracing::warn!(error = %error_text(&error), "letters.not_let_go");
        }
    }

    /// Tells the machine a message was written on how it stands.
    fn tell(&self, own: &str, from: &str, standing: Standing) {
        if from == own {
            return self.stood(&standing);
        }
        if let Ok(event) = proto::event(EVENT, &standing) {
            self.asks.tell(from, &event);
        }
    }

    /// What a machine asks of the others' agents.
    pub async fn peer_call(self: &Arc<Self>, line: &Line, method: &str, params: Value) -> Result<Value, String> {
        let node = line.node().ok_or("This machine hasn't said who it is")?;
        if !self.by_machine.allow(&node) {
            return Err("This machine is asking for too much at once. Try again in a minute".into());
        }
        let _running = self.running.enter(&node).ok_or("This machine is asking for too much at once. Try again in a moment")?;
        match method {
            "central_agents" => {
                let Of { workspace, .. } = parse(params)?;
                json(self.agents(&node, &workspace).await?)
            }
            "central_read" => {
                let Of { workspace, args } = parse(params)?;
                self.read(&node, &workspace, args).await
            }
            "central_letter" => {
                let letter: Posted = parse(params)?;
                json(self.take(&node, letter).await?)
            }
            "central_letters" => {
                let AskedAbout { ids } = parse(params)?;
                self.off(move |this| {
                    let mut known = Known { standings: Vec::new(), unknown: Vec::new() };
                    for id in ids.into_iter().take(MOST_ASKED) {
                        match kept::kept(&this.store, &node, &id)? {
                            Some(outcome) => known.standings.push(Standing { id, outcome, ..Default::default() }),
                            None => known.unknown.push(id),
                        }
                    }
                    json(known)
                })
                .await
            }
            other => Err(format!("{other} is not for this connection")),
        }
    }

    /// Only a machine with a folder for a workspace is told of it.
    fn may_ask(&self, node: &str, workspace: &str) -> Result<(), String> {
        let has = if node == self.own()? {
            kept::here(&self.store, workspace)?.is_some()
        } else {
            kept::has_workspace(&self.store, node, workspace)?
        };
        if has {
            Ok(())
        } else {
            Err("Your other machines don't have this workspace, or haven't heard of it yet.".into())
        }
    }

    /// The agents of every machine but `asker` in a workspace.
    async fn agents(self: &Arc<Self>, asker: &str, workspace: &str) -> Result<Everywhere, String> {
        let (who, of) = (asker.to_string(), workspace.to_string());
        let (own, ids, nodes, here) = self
            .off(move |this| {
                this.may_ask(&who, &of)?;
                let own = this.own()?;
                let ids = this.store.with(|conn| kept::ids_of(conn, &of))?;
                let nodes = kept::nodes_with(&this.store, &of, proto::CAP_AGENTS)?;
                let here = who != own && kept::here(&this.store, &of)?.is_some();
                Ok((own, ids, nodes, here))
            })
            .await?;
        let mut found = Everywhere::default();
        let question = || Question { workspaces: ids.clone(), ..Default::default() };
        if here {
            if let Asked::Answer(Ok(agents)) = self.ask(&own, "agents_list", question(), LIST_WAIT).await {
                let agents = serde_json::from_value(agents).map_err(|e| e.to_string())?;
                found.machines.push(MachineAgents { machine: crate::machine::hostname(), agents, off: false });
            }
        }
        // One with no folder for it yet is only asked: there is nothing to say if it can't be.
        let others = nodes
            .into_iter()
            .filter(|node| node.node != asker && node.node != own && (node.placed || node.able && self.asks.is_on(&node.node)));
        let said = join_all(others.map(|node| {
            let question = question();
            async move {
                if !node.able {
                    return (node, None);
                }
                let said = self.ask(&node.node, "agents_list", question, LIST_WAIT).await;
                (node, Some(said))
            }
        }))
        .await;
        for (node, said) in said {
            let name = node.name.clone();
            let (off, placed) = (matches!(said, Some(Asked::Off)), node.placed);
            let fresh = match said {
                None => {
                    found.missing.push(format!("{name} runs an older Crew: update it to reach its agents."));
                    continue;
                }
                Some(Asked::Answer(Ok(agents))) => serde_json::from_value::<Vec<kept::Agent>>(agents).ok(),
                // It has no such workspace: nobody there to look for.
                Some(Asked::Answer(Err(_))) if !placed => Some(Vec::new()),
                Some(_) => None,
            };
            let of = workspace.to_string();
            let agents = self
                .off(move |this| match fresh {
                    Some(agents) => {
                        kept::keep_agents(&this.store, &node.node, &of, &agents)?;
                        Ok((Some(agents), true))
                    }
                    None => Ok((kept::last_agents(&this.store, &node.node, &of)?, false)),
                })
                .await?;
            match agents {
                (Some(agents), fresh) => {
                    if !fresh && !off {
                        found.missing.push(format!("{name} didn't answer: its agents are the ones it last had."));
                    }
                    found.machines.push(MachineAgents { machine: name, agents, off });
                }
                (None, _) if !placed => {}
                (None, _) if off => found.missing.push(format!("{name} is off, and its agents are not known yet.")),
                (None, _) => found.missing.push(format!("{name} didn't answer: its agents are missing here.")),
            }
        }
        Ok(found)
    }

    /// Who has `session` in a workspace, by what Central knows without asking.
    /// Also, the machines never heard.
    fn known(&self, asker: &str, workspace: &str, session: &str) -> Result<(Vec<Owner>, Vec<String>), String> {
        let own = self.own()?;
        let mut owners = Vec::new();
        if asker != own {
            if let Some(row) = crew_core::session::get(&self.store, session.to_string())? {
                let kind = if row.kind == "bot" { "bot" } else { "session" };
                owners.push(Owner { node: own.clone(), name: crate::machine::hostname(), who: Some((row.name, kind.into())) });
            }
        }
        let mut unheard = Vec::new();
        for node in kept::nodes_with(&self.store, workspace, proto::CAP_AGENTS)? {
            if node.node == asker || node.node == own {
                continue;
            }
            match kept::last_agents(&self.store, &node.node, workspace)? {
                None if node.able && (node.placed || self.asks.is_on(&node.node)) => unheard.push(node.node),
                None => {}
                Some(agents) => {
                    if let Some(agent) = agents.into_iter().find(|agent| agent.id == session) {
                        owners.push(Owner { node: node.node, name: node.name, who: Some((agent.name, agent.kind)) });
                    }
                }
            }
        }
        Ok((owners, unheard))
    }

    async fn locate(self: &Arc<Self>, asker: &str, workspace: &str, session: &str) -> Result<Located, String> {
        let look = || {
            let (asker, workspace, session) = (asker.to_string(), workspace.to_string(), session.to_string());
            self.off(move |this| this.known(&asker, &workspace, &session))
        };
        let (mut owners, mut unheard) = look().await?;
        let mut missing = Vec::new();
        if owners.len() != 1 || unheard.iter().any(|node| self.asks.is_on(node)) {
            missing = self.agents(asker, workspace).await?.missing;
            (owners, unheard) = look().await?;
        }
        Ok(match owners.len() {
            1 => Located::On(owners.remove(0)),
            0 => Located::Nobody { missing, unheard: !unheard.is_empty() },
            _ => Located::Many(owners.into_iter().map(|owner| owner.name).collect()),
        })
    }

    /// `read_session` of a session on another machine.
    async fn read(self: &Arc<Self>, asker: &str, workspace: &str, args: Value) -> Result<Value, String> {
        let (who, of) = (asker.to_string(), workspace.to_string());
        let ids = self
            .off(move |this| {
                this.may_ask(&who, &of)?;
                this.store.with(|conn| kept::ids_of(conn, &of))
            })
            .await?;
        let session = args["session"].as_str().unwrap_or_default().trim().to_string();
        let owner = match self.locate(asker, workspace, &session).await? {
            Located::On(owner) => owner,
            Located::Many(names) => return Err(ambiguous(&session, &names)),
            Located::Nobody { missing, .. } => return Err(nobody(&session, &missing)),
        };
        let name = owner.name;
        match self.ask(&owner.node, "agents_read", Question { workspaces: ids, args, ..Default::default() }, READ_WAIT).await {
            Asked::Answer(Ok(mut read)) => {
                read["machine"] = json!(name);
                Ok(read)
            }
            Asked::Answer(Err(why)) => Err(why),
            Asked::Off => Err(format!("That session is on {name}, which is off. It can be read when {name} is on.")),
            Asked::Dropped | Asked::TimedOut => {
                Err(format!("That session is on {name}, which didn't answer in time. Try again."))
            }
        }
    }

    /// Takes a message to carry, or says how it ended. An error decides
    /// nothing: its machine keeps it, and brings it again.
    async fn take(self: &Arc<Self>, node: &str, letter: Posted) -> Result<Standing, String> {
        let node = node.to_string();
        let standing = self
            .off(move |this| {
                if let Some(outcome) = kept::kept(&this.store, &node, &letter.id)?.flatten() {
                    return Ok(Standing { id: letter.id, outcome: Some(outcome), ..Default::default() });
                }
                this.may_ask(&node, &letter.workspace)?;
                if let Some(outcome) = kept::keep(&this.store, &node, &letter)? {
                    return Ok(Standing { id: letter.id, outcome: Some(outcome), ..Default::default() });
                }
                if node != this.own()? && this.known(&node, &letter.workspace, &letter.from.id)?.0.is_empty() {
                    kept::has_agent(&this.store, &node, &letter.workspace, &letter.from)?;
                }
                // Where it goes, if that is known already: its writer needn't wait for a machine that is off.
                let (mut owners, _) = this.known(&node, &letter.workspace, &letter.to)?;
                let owner = (owners.len() == 1).then(|| owners.remove(0));
                Ok(this.waits(letter.id, owner.as_ref())?)
            })
            .await?;
        self.carry.notify_one();
        Ok(standing)
    }

    /// How a message on its way stands.
    fn waits(&self, id: String, owner: Option<&Owner>) -> Result<Standing, String> {
        let Some(owner) = owner else { return Ok(Standing { id, ..Default::default() }) };
        let (name, kind) = owner.who.clone().unzip();
        let off = owner.node != self.own()? && !self.asks.is_on(&owner.node);
        Ok(Standing { id, outcome: None, name, kind, machine: Some(owner.name.clone()), off })
    }

    /// One try to deliver the oldest message of a machine to an agent.
    async fn carry_one(self: &Arc<Self>, own: &str, one: Carried) -> Result<(), String> {
        let (id, from) = (one.letter.id.clone(), one.from_node.clone());
        let (workspace, to) = (one.letter.workspace.clone(), one.letter.to.clone());
        let refuse = |reason: String| self.ended(own, &from, &id, None, Outcome::Refused { reason });
        let owner = match &one.to_node {
            Some(node) => {
                let (of, session, asker, node) = (workspace.clone(), to.clone(), from.clone(), node.clone());
                self.off(move |this| {
                    let known = this.known(&asker, &of, &session)?.0.into_iter().find(|owner| owner.node == node);
                    let name = this.name_of(&node)?;
                    Ok(known.or_else(|| name.map(|name| Owner { node, name, who: None })))
                })
                .await?
            }
            None => match self.locate(&from, &workspace, &to).await? {
                Located::On(owner) => Some(owner),
                Located::Many(names) => return refuse(ambiguous(&to, &names)).await,
                Located::Nobody { unheard, .. }
                    if one.letter.late && now_millis() - one.at < LOOKED_FOR
                        || unheard && now_millis() - one.at < HEARD_WITHIN =>
                {
                    return self.later(&id, millis(if one.letter.late { OFF_WAIT } else { AGAIN.1 })).await;
                }
                Located::Nobody { missing, .. } => return refuse(nobody(&to, &missing)).await,
            },
        };
        // Its machine is gone from the list with no word yet: `end_hopeless` says so.
        let Some(owner) = owner else { return self.later(&id, millis(OFF_WAIT)).await };
        if owner.node != own && !self.asks.is_on(&owner.node) {
            self.tell_off(own, &from, &id, &owner).await?;
            self.later(&id, millis(OFF_WAIT)).await?;
            // It may have connected between the two.
            if self.asks.is_on(&owner.node) {
                self.later(&id, 0).await?;
            }
            return Ok(());
        }
        let (letter_id, node, asker) = (id.clone(), owner.node.clone(), from.clone());
        let of = workspace.clone();
        let (workspaces, machine) = self
            .off(move |this| {
                kept::going_to(&this.store, &letter_id, &node)?;
                let machine = this.name_of(&asker)?.ok_or("Its machine is gone")?;
                Ok((this.store.with(|conn| kept::ids_of(conn, &of))?, machine))
            })
            .await?;
        let question = Question { workspaces, machine, letter: Some(one.letter), ..Default::default() };
        let again = grown(AGAIN, one.tries);
        match self.ask(&owner.node, "agents_deliver", question, DELIVER_WAIT).await {
            Asked::Answer(Ok(outcome)) => match serde_json::from_value::<Outcome>(outcome) {
                Ok(outcome) => self.ended(own, &from, &id, Some(&owner), outcome).await,
                Err(error) => {
                    tracing::warn!(letter_id = %id, %error, "letters.answer_unread");
                    self.later(&id, again).await
                }
            },
            Asked::Off => {
                let never = id.clone();
                self.off(move |this| kept::never_left(&this.store, &never)).await?;
                self.later(&id, again).await
            }
            Asked::Answer(Err(why)) => {
                tracing::info!(letter_id = %id, why = %error_text(&why), "letters.not_yet");
                self.later(&id, again).await
            }
            Asked::Dropped | Asked::TimedOut => self.later(&id, again).await,
        }
    }

    async fn later(self: &Arc<Self>, id: &str, wait: i64) -> Result<(), String> {
        let id = id.to_string();
        self.off(move |this| kept::later(&this.store, &id, wait)).await
    }

    async fn tell_off(self: &Arc<Self>, own: &str, from: &str, id: &str, owner: &Owner) -> Result<(), String> {
        let standing = self.waits(id.to_string(), Some(owner))?;
        let (own, from) = (own.to_string(), from.to_string());
        self.off(move |this| {
            this.tell(&own, &from, standing);
            Ok(())
        })
        .await
    }

    async fn ended(
        self: &Arc<Self>,
        own: &str,
        from: &str,
        id: &str,
        owner: Option<&Owner>,
        outcome: Outcome,
    ) -> Result<(), String> {
        let (name, kind) = owner.and_then(|owner| owner.who.clone()).unzip();
        let machine = owner.map(|owner| owner.name.clone());
        let standing = Standing { id: id.to_string(), outcome: Some(outcome.clone()), name, kind, machine, off: false };
        let (own, from) = (own.to_string(), from.to_string());
        self.off(move |this| {
            if kept::end(&this.store, &standing.id, &outcome)? {
                tracing::info!(letter_id = %standing.id, delivered = matches!(outcome, Outcome::Delivered { .. }), "letters.ended");
                this.tell(&own, &from, standing);
            }
            Ok(())
        })
        .await
    }

    /* ── Where a message was written ─────────────────────────────────── */

    /// Central is there, and carries messages.
    pub fn central_is_on(&self) {
        if let Err(error) = kept::all_due(&self.store) {
            tracing::warn!(error = %error_text(&error), "letters.not_due");
        }
        self.mine.notify_one();
    }

    /// `central-letter`: how one of this machine's messages stands.
    pub fn stands(self: Arc<Self>, payload: Value) {
        let Ok(standing) = serde_json::from_value::<Standing>(payload) else { return };
        tokio::spawn(async move {
            let _ = self
                .off(move |this| {
                    this.stood(&standing);
                    Ok(())
                })
                .await;
        });
    }

    fn stood(&self, standing: &Standing) {
        match kept::stands(&self.store, standing) {
            Ok(ended) => self.wake(ended.told),
            Err(error) => tracing::warn!(error = %error_text(&error), "letters.standing_unwritten"),
        }
        self.came.send_replace(());
    }

    /// Sessions that were told of a message that wasn't delivered.
    fn wake(&self, told: impl IntoIterator<Item = String>) {
        let Some(tools) = self.tools.get() else { return };
        for session in told {
            self.store.mailbox_changed(&session);
            tools.wake(&session);
        }
    }

    /// Hands to Central, in order, what this machine wrote to one agent.
    async fn send_lane(self: &Arc<Self>, way: &Way, lane: Vec<Outgoing>) -> Result<(), String> {
        let mut taken = Vec::new();
        for Outgoing { mut letter, accepted } in lane {
            if accepted {
                taken.push(letter.id);
                continue;
            }
            let (id, which) = (letter.id.clone(), way.which.clone());
            letter.late |= self.off(move |this| kept::handing(&this.store, &id, &which)).await?;
            let id = letter.id.clone();
            let answer = match &way.link {
                None => self.take(&way.own, letter).await.map(Some),
                Some(link) => match link.request("central_letter", json!(letter), CALL_TIMEOUT).await {
                    Sent::Answer(answer) => answer.and_then(|said| parse::<Standing>(said)).map(Some),
                    Sent::Unsent | Sent::Dropped | Sent::TimedOut => Ok(None),
                },
            };
            match answer {
                // Only of the one it was asked about.
                Ok(Some(standing)) if standing.id == id => {
                    self.off(move |this| {
                        this.stood(&standing);
                        // Told by itself when it moves: this is for a word that gets lost.
                        kept::put_off(&this.store, &id, millis(ASK_AFTER.0), millis(ASK_AFTER.1), None)
                    })
                    .await?;
                }
                other => {
                    let why = other.err();
                    // The ones after it wait for it, or they would arrive first.
                    self.off(move |this| kept::put_off(&this.store, &id, millis(AGAIN.0), millis(AGAIN.1), why.as_deref()))
                        .await?;
                    break;
                }
            }
        }
        for ids in taken.chunks(MOST_ASKED) {
            self.ask_after(way, ids.to_vec()).await?;
        }
        Ok(())
    }

    /// Asks Central how the ones it has are doing.
    async fn ask_after(self: &Arc<Self>, way: &Way, ids: Vec<String>) -> Result<(), String> {
        let known = match &way.link {
            Some(link) => match link.request("central_letters", json!(AskedAbout { ids: ids.clone() }), CALL_TIMEOUT).await {
                Sent::Answer(Ok(said)) => parse::<Known>(said).ok(),
                _ => None,
            },
            None => {
                let (own, asked) = (way.own.clone(), ids.clone());
                let look = move |this: &Letters| {
                    let mut known = Known { standings: Vec::new(), unknown: Vec::new() };
                    for id in asked {
                        match kept::kept(&this.store, &own, &id)? {
                            Some(outcome) => known.standings.push(Standing { id, outcome, ..Default::default() }),
                            None => known.unknown.push(id),
                        }
                    }
                    Ok(known)
                };
                Some(self.off(look).await?)
            }
        };
        self.off(move |this| {
            for id in &ids {
                kept::put_off(&this.store, id, millis(ASK_AFTER.0), millis(ASK_AFTER.1), None)?;
            }
            let Some(known) = known else { return Ok(()) };
            for standing in known.standings.iter().filter(|one| one.outcome.is_some() && ids.contains(&one.id)) {
                this.stood(standing);
            }
            for id in known.unknown.iter().filter(|id| ids.contains(id)) {
                kept::forgotten(&this.store, id)?;
            }
            Ok(())
        })
        .await
    }

    fn tidy(&self, central: bool) {
        match kept::tidy(&self.store) {
            Ok(told) => self.wake(told),
            Err(error) => tracing::warn!(error = %error_text(&error), "letters.not_tidied"),
        }
        if central {
            if let Err(error) = self.end_hopeless() {
                tracing::warn!(error = %error_text(&error), "letters.not_ended");
            }
        }
    }
}

fn ambiguous(session: &str, machines: &[String]) -> String {
    format!("{session} is on more than one machine ({}), so it isn't clear which one it is for.", machines.join(", "))
}

fn nobody(session: &str, missing: &[String]) -> String {
    let rest: String = missing.iter().map(|one| format!(" {one}")).collect();
    format!("There is no bot or session {session} in this workspace, on any of your machines. list_peers has who is here.{rest}")
}

/* ── The two loops ────────────────────────────────────────────────────── */

/// How a message of this machine gets to Central.
struct Way {
    /// None: this machine is Central.
    link: Option<Arc<Link>>,
    own: String,
    which: String,
}

fn way(host: &VaultHost, letters: &Letters) -> Result<Option<Way>, String> {
    let own = letters.own()?;
    Ok(match host.link() {
        Some(link) if link.is_up() && link.carries() == Some(true) => Some(Way { which: link.which(), link: Some(link), own }),
        Some(_) => None,
        // With no machine left, its messages wait: it may be about to use another Central.
        None if letters.alone()? => None,
        None => Some(Way { link: None, which: format!("self {own}"), own }),
    })
}

/// Lets go of what it holds however its work ends.
struct Held<F: FnMut()>(F);

impl<F: FnMut()> Drop for Held<F> {
    fn drop(&mut self) {
        (self.0)();
    }
}

fn next_look(due: Option<i64>) -> Duration {
    due.map_or(LOOK.1, |ms| Duration::from_millis(ms.max(0) as u64).clamp(LOOK.0, LOOK.1))
}

/// From the daemon's start: carries messages whichever part this machine
/// plays, and gives its agents the way to the others.
pub(super) fn start(host: &Arc<VaultHost>) {
    let letters = host.central().letters.clone();
    let told = kept::nobody_waits(&letters.store).unwrap_or_else(|error| {
        tracing::warn!(error = %error_text(&error), "letters.start_unread");
        Vec::new()
    });
    for due in [kept::all_due(&letters.store), kept::all_heads(&letters.store)] {
        if let Err(error) = due {
            tracing::warn!(error = %error_text(&error), "letters.not_due");
        }
    }
    if let Some(tools) = letters.tools.get() {
        tools.set_elsewhere(Arc::new(Others { host: Arc::downgrade(host), runtime: tokio::runtime::Handle::current() }));
    }
    tokio::spawn(send_all(Arc::downgrade(host), letters.clone(), told));
    tokio::spawn(carry_all(Arc::downgrade(host), letters));
}

/// Hands this machine's messages to Central.
async fn send_all(host: Weak<VaultHost>, letters: Arc<Letters>, told: Vec<String>) {
    let _ = letters
        .off(move |this| {
            this.wake(told);
            Ok(())
        })
        .await;
    loop {
        let Some(here) = host.upgrade() else { return };
        let looked = letters
            .off(move |this| {
                let Some(way) = way(&here, this)? else {
                    return Ok((None, Vec::new(), kept::next_due(&this.store)?.map(|_| 5_000)));
                };
                let mut busy = lock(&this.sending);
                let lanes: Vec<_> =
                    kept::due(&this.store)?.into_iter().filter(|lane| busy.insert(lane[0].letter.to.clone())).collect();
                Ok((Some(Arc::new(way)), lanes, kept::next_due(&this.store)?))
            })
            .await;
        let wait = match looked {
            Ok((Some(way), lanes, due)) => {
                for lane in lanes {
                    let (this, way) = (letters.clone(), way.clone());
                    tokio::spawn(async move {
                        let to = lane[0].letter.to.clone();
                        let _held = Held(|| {
                            lock(&this.sending).remove(&to);
                            this.mine.notify_one();
                        });
                        if let Err(error) = this.send_lane(&way, lane).await {
                            tracing::warn!(error = %error_text(&error), "letters.not_sent");
                        }
                    });
                }
                next_look(due)
            }
            Ok((None, _, due)) => next_look(due),
            Err(error) => {
                tracing::warn!(error = %error_text(&error), "letters.unread");
                AGAIN.0
            }
        };
        let _ = tokio::time::timeout(wait, letters.mine.notified()).await;
    }
}

/// Central's part: delivers what the machines, this one too, gave it.
async fn carry_all(host: Weak<VaultHost>, letters: Arc<Letters>) {
    let mut tidied: Option<Instant> = None;
    loop {
        let Some(here) = host.upgrade() else { return };
        let tidy = tidied.is_none_or(|at| at.elapsed() >= TIDY_EVERY);
        if tidy {
            tidied = Some(Instant::now());
        }
        let looked = letters
            .off(move |this| {
                let central = here.link().is_none() && !this.alone()?;
                if tidy {
                    this.tidy(central);
                }
                if !central {
                    return Ok((String::new(), Vec::new(), None));
                }
                let mut busy = lock(&this.carrying);
                let heads = kept::heads(&this.store)?;
                let heads: Vec<_> =
                    heads.into_iter().filter(|one| busy.insert((one.from_node.clone(), one.letter.to.clone()))).collect();
                Ok((this.own()?, heads, kept::next_head(&this.store)?))
            })
            .await;
        let wait = match looked {
            Ok((own, heads, due)) => {
                for one in heads {
                    let (this, own) = (letters.clone(), own.clone());
                    tokio::spawn(async move {
                        let lane = (one.from_node.clone(), one.letter.to.clone());
                        let id = one.letter.id.clone();
                        let _held = Held(|| {
                            lock(&this.carrying).remove(&lane);
                            this.carry.notify_one();
                        });
                        let again = grown(AGAIN, one.tries);
                        if let Err(error) = this.carry_one(&own, one).await {
                            tracing::warn!(letter_id = %id, error = %error_text(&error), "letters.not_carried");
                            let _ = this.later(&id, again).await;
                        }
                    });
                }
                next_look(due)
            }
            Err(error) => {
                tracing::warn!(error = %error_text(&error), "letters.unread");
                AGAIN.0
            }
        };
        let _ = tokio::time::timeout(wait, letters.carry.notified()).await;
    }
}

/* ── What this machine's agents ask ───────────────────────────────────── */

struct Others {
    host: Weak<VaultHost>,
    runtime: tokio::runtime::Handle,
}

impl Others {
    fn host(&self) -> Option<(Arc<VaultHost>, Arc<Letters>)> {
        let host = self.host.upgrade()?;
        let letters = host.central().letters.clone();
        Some((host, letters))
    }

    /// Asks Central, whichever machine it is. None: there is no other machine.
    fn ask<F>(
        &self,
        workspace: &str,
        method: &str,
        args: Value,
        wait: Duration,
        here: impl FnOnce(Arc<Letters>, String, String) -> F,
    ) -> Option<Result<Value, String>>
    where
        F: std::future::Future<Output = Result<Value, String>>,
    {
        let (host, letters) = self.host()?;
        let of = match kept::everywhere(&letters.store, workspace) {
            Ok(of) => of,
            Err(error) => return Some(Err(error)),
        };
        // Called from the thread of the agent's own call, never from the runtime's.
        match host.link() {
            None if letters.alone().unwrap_or(true) => None,
            None => Some(letters.own().and_then(|own| self.runtime.block_on(here(letters.clone(), own, of)))),
            Some(link) => Some(self.runtime.block_on(async {
                let name = link.vault_name().to_string();
                let off = || format!("Your other machines can't be reached: {name}, which connects them, is off or offline.");
                if !link.wait_up(REACH_WAIT).await {
                    return Err(off());
                }
                if link.carries() == Some(false) {
                    return Err(older(&name));
                }
                match link.request(method, json!(Of { workspace: of, args }), wait).await {
                    Sent::Answer(answer) => answer,
                    Sent::Unsent => Err(off()),
                    Sent::Dropped | Sent::TimedOut => {
                        Err(format!("Your other machines can't be reached: {name} didn't answer in time."))
                    }
                }
            })),
        }
    }
}

fn older(name: &str) -> String {
    format!("Your other machines' agents can't be reached: {name}, which connects them, runs an older Crew. Update it.")
}

impl Elsewhere for Others {
    fn agents(&self, workspace: &str) -> Option<Result<Everywhere, String>> {
        let here = |letters: Arc<Letters>, own: String, of: String| async move { json(letters.agents(&own, &of).await?) };
        Some(self.ask(workspace, "central_agents", Value::Null, LIST_WAIT * 2, here)?.and_then(parse))
    }

    fn read(&self, workspace: &str, args: &Value) -> Option<Result<Value, String>> {
        let given = args.clone();
        let here = |letters: Arc<Letters>, own: String, of: String| async move { letters.read(&own, &of, given).await };
        // Past what finding it and reading it may take there.
        self.ask(workspace, "central_read", args.clone(), LIST_WAIT + READ_WAIT * 2, here)
    }

    fn post(
        &self,
        from: &Sender,
        workspace: &str,
        to: &str,
        text: &str,
        steer: Option<bool>,
    ) -> Option<Result<(String, Progress), String>> {
        let (host, letters) = self.host()?;
        let link = host.link();
        if link.is_none() && letters.alone().unwrap_or(true) {
            return None;
        }
        if let Some(link) = link.as_ref().filter(|link| link.carries() == Some(false)) {
            return Some(Err(older(link.vault_name())));
        }
        if !letters.by_session.allow(&from.id) {
            return Some(Err(format!(
                "You wrote {PER_SESSION} messages to other machines in a minute. This one was not sent: wait a little."
            )));
        }
        let mut came = letters.came.subscribe();
        let id = match kept::write(&letters.store, from, workspace, to, text, steer) {
            Ok(id) => id,
            Err(error) => return Some(Err(error)),
        };
        letters.mine.notify_one();
        let settled = || {
            let now = kept::progress(&letters.store, &id).ok().flatten();
            // Ended, or waiting for a machine that is off.
            now.is_none_or(|now| now.outcome.is_some() || (now.accepted && now.note.is_some()))
        };
        self.runtime.block_on(async {
            if let Some(link) = &link {
                if !link.wait_up(REACH_WAIT).await {
                    return;
                }
            }
            let _ = tokio::time::timeout(POST_WAIT, async {
                while !settled() {
                    if came.changed().await.is_err() {
                        return;
                    }
                }
            })
            .await;
        });
        let stands = kept::stop_waiting(&letters.store, &id);
        Some(stands.and_then(|stands| Ok((id, stands.ok_or("This session is gone")?))))
    }
}
