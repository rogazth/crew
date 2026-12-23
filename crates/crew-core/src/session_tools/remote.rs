//! The agents of other machines, for the three tools that reach them:
//! `list_peers`, `send_message` and `read_session`. One half is what an agent
//! here asks of [`Elsewhere`]; the other is what another machine's asks of this
//! one, once Central has brought it here.

use std::collections::HashMap;

use serde_json::{json, Value};

use super::{autonomy_rank, SessionTools};
use crate::caller::Caller;
use crate::letters_remote::{self as letters, Agent, Everywhere, Outcome, Posted, Progress, Sender};
use crate::mailbox::{self, Letter};
use crate::session::{self, Session};
use crew_protocol::BotRef;

/// Agents one machine tells of in a workspace.
const MOST_AGENTS: usize = 2_000;
/// What a search reads of a bot's description.
const DESCRIPTION_CHARS: usize = 1_000;

/// The way to the other machines, which the daemon has. Each answers None on a
/// Crew with no other machine, and the tools then say what they always did.
/// `workspace` is this machine's id for it.
pub trait Elsewhere: Send + Sync {
    fn agents(&self, workspace: &str) -> Option<Result<Everywhere, String>>;
    /// `args` as `read_session` takes them.
    fn read(&self, workspace: &str, args: &Value) -> Option<Result<Value, String>>;
    /// Sends a message, waiting a moment for how it ends: its id, and how it stands.
    fn post(
        &self,
        from: &Sender,
        workspace: &str,
        to: &str,
        text: &str,
        steer: Option<bool>,
    ) -> Option<Result<(String, Progress), String>>;
}

/// An agent on another machine, in the list.
#[derive(Clone)]
pub(super) struct There {
    pub machine: String,
    pub off: bool,
    pub agent: Agent,
}

impl There {
    /// As a local session that is none of these: only a busy one is listed unasked.
    pub fn is_busy(&self) -> bool {
        !self.off && !matches!(self.agent.status.as_str(), "idle" | "exited")
    }
}

/// The first line of a bot's description, short.
pub(super) fn about(description: &str) -> Option<String> {
    let line = description.trim().lines().next().filter(|line| !line.is_empty())?;
    let about: String = line.chars().take(100).collect();
    Some(if about.len() < line.len() { format!("{about}…") } else { about })
}

impl SessionTools {
    /// With the way to the other machines.
    pub fn set_elsewhere(&self, elsewhere: std::sync::Arc<dyn Elsewhere>) {
        let _ = self.elsewhere.set(elsewhere);
    }

    /* ── An agent here, about one elsewhere ──────────────────────────── */

    /// The other machines' agents in the caller's workspace, and what to say of the machines that couldn't be asked.
    pub(super) fn there(&self, caller: &Caller) -> Result<(Vec<There>, Option<String>), String> {
        let Some(said) = self.elsewhere.get().and_then(|way| way.agents(caller.workspace_id().ok()?)) else {
            return Ok((Vec::new(), None));
        };
        let everywhere = match said {
            Ok(everywhere) => everywhere,
            Err(why) => return Ok((Vec::new(), Some(why))),
        };
        let all = everywhere.machines.into_iter().flat_map(|one| {
            let (machine, off) = (one.machine, one.off);
            one.agents.into_iter().map(move |agent| There { machine: machine.clone(), off, agent })
        });
        Ok((all.collect(), (!everywhere.missing.is_empty()).then(|| everywhere.missing.join(" "))))
    }

    pub(super) fn there_row(&self, caller: &Caller, row: &There) -> Value {
        let agent = &row.agent;
        let mut out = json!({ "id": agent.id, "name": agent.name, "type": agent.kind });
        if !row.off {
            out["status"] = json!(agent.status);
        }
        out["machine"] = json!(row.machine);
        if row.off {
            out["machine_off"] = json!(true);
        }
        if let Some(by) = &agent.launched_by {
            out["launched_by"] = json!(by);
        }
        if let Some(worktree) = &agent.worktree {
            out["worktree"] = json!(worktree);
        }
        if let Some(about) = about(&agent.description).filter(|_| agent.kind == "bot") {
            out["about"] = json!(about);
        }
        let allowed = autonomy_rank(&agent.autonomy).unwrap_or(0) <= autonomy_rank(caller.autonomy()).unwrap_or(0);
        if matches!(caller, Caller::Child(_) | Caller::User { .. }) || agent.retired || !allowed {
            out["write"] = json!(false);
        }
        out
    }

    /// The way to `id` when nobody here has it: an id, and not one of another workspace of this machine.
    fn away(&self, id: &str) -> Option<&dyn Elsewhere> {
        let id = id.trim();
        let whole = uuid::Uuid::parse_str(id).is_ok();
        let here = session::get(&self.store, id.to_string()).ok()?.is_some();
        (whole && !here).then(|| self.elsewhere.get().map(|way| way.as_ref())).flatten()
    }

    /// `send_message` to an id nobody has here. `unknown` is what is said when no other machine could have it either.
    pub(super) fn send_away(
        &self,
        caller: &Caller,
        to: &str,
        text: Option<&str>,
        steer: Option<bool>,
        only_here: bool,
        unknown: String,
    ) -> Result<Value, String> {
        let Some(way) = self.away(to) else { return Err(unknown) };
        let to = to.trim();
        let workspace = caller.workspace_id()?;
        let me = match caller {
            Caller::Bot(me) | Caller::Terminal(me) | Caller::Routine { bot: me, .. } => me,
            Caller::Child(_) | Caller::User { .. } => {
                let there = way.agents(workspace).and_then(Result::ok).unwrap_or_default();
                let found = there.machines.iter().find_map(|one| one.agents.iter().find(|a| a.id == to).map(|a| (one, a)));
                let Some((machine, agent)) = found else { return Err(unknown) };
                let whom = format!("{} is on {}", agent.name, machine.machine);
                return Err(match caller {
                    Caller::User { .. } => format!("{whom}: open it there to write to it."),
                    _ => format!("{whom}, and a subagent writes only to this machine. Put it in your result: whoever started you can send it."),
                });
            }
        };
        let from = Sender {
            id: me.id.clone(),
            name: me.name.clone(),
            kind: if me.kind == "bot" { "bot" } else { "session" }.into(),
            autonomy: caller.autonomy().to_string(),
        };
        if only_here {
            return match way.agents(workspace) {
                None => Err(unknown),
                Some(_) => Err("answers and decision are for a subagent on this machine: send text.".into()),
            };
        }
        let Some(text) = text else { return Err("text is required".into()) };
        let Some(sent) = way.post(&from, workspace, to, text, steer) else { return Err(unknown) };
        let (id, stands) = sent?;
        let name = stands.name.clone().unwrap_or_else(|| to.to_string());
        let mut out = json!({ "to": name, "id": to });
        if let Some(machine) = &stands.machine {
            out["machine"] = json!(machine);
        }
        out["letter_id"] = json!(id);
        match stands.outcome {
            Some(Outcome::Refused { reason }) => return Err(format!("Not delivered: {reason}")),
            Some(Outcome::Delivered { name, delivery, waiting, note }) => {
                out["to"] = json!(name);
                out["delivery"] = json!(delivery);
                out["waiting"] = json!(waiting);
                out["note"] = json!(note);
            }
            None => {
                let why = match (&stands.note, stands.accepted) {
                    (Some(why), _) => why.trim_end_matches('.').to_string(),
                    (None, true) => "It was sent, and its machine has not confirmed it yet".into(),
                    (None, false) => "Your other machines can't be reached now".into(),
                };
                out["delivery"] = json!("waiting");
                out["note"] =
                    json!(format!("{why}. Crew keeps the message and delivers it once: don't send it again. If it can't be delivered, a message tells you."));
            }
        }
        Ok(out)
    }

    /// `read_session` of an id nobody has here.
    pub(super) fn read_away(&self, caller: &Caller, id: &str, args: &Value, unknown: String) -> Result<Value, String> {
        let Some(way) = self.away(id) else { return Err(unknown) };
        way.read(caller.workspace_id()?, args).unwrap_or(Err(unknown))
    }

    /* ── One elsewhere, about an agent here ──────────────────────────── */

    /// Someone from another machine, as whoever may ask of `row` here: no
    /// parent of anything, and allowed what `autonomy` says.
    fn stranger(row: &Session, id: &str, autonomy: &str) -> Caller {
        Caller::Terminal(Session {
            id: id.to_string(),
            kind: "terminal".into(),
            autonomy: autonomy.to_string(),
            parent_id: None,
            ..row.clone()
        })
    }

    /// Something was left in a session's mailbox: it reads it when it can.
    pub fn wake(&self, session: &str) {
        self.turns.wake(session);
    }

    /// The bots and sessions here of a workspace the others know by `ids`.
    pub fn agents_for(&self, ids: &[String]) -> Result<Vec<Agent>, String> {
        let mut found: Vec<String> = Vec::new();
        for id in ids {
            if let Some(here) = letters::here(&self.store, id)?.filter(|here| !found.contains(here)) {
                found.push(here);
            }
        }
        if found.is_empty() {
            return Err("It doesn't have this workspace yet".into());
        }
        let mut agents = Vec::new();
        for workspace in found {
            let folder = crate::workspace::get(&self.store, workspace.clone())?.and_then(|row| row.branch_base.path);
            let rows: Vec<Session> =
                session::list(&self.store, workspace)?.into_iter().filter(|row| row.kind != "child").collect();
            let branches: HashMap<String, Option<String>> = match &folder {
                Some(folder) if rows.iter().any(|row| row.worktree.is_some()) => {
                    crate::worktree::branches(folder).into_iter().collect()
                }
                _ => HashMap::new(),
            };
            agents.extend(rows.iter().map(|row| Agent {
                id: row.id.clone(),
                name: row.name.clone(),
                kind: if row.kind == "bot" { "bot" } else { "session" }.into(),
                // Nobody on another machine answers what it asks.
                status: match self.peer_status(&Self::stranger(row, "", "auto"), row).as_str() {
                    "question" | "approval" => "waiting_for_user".into(),
                    other => other.to_string(),
                },
                autonomy: row.autonomy.clone(),
                description: row.description.chars().take(DESCRIPTION_CHARS).collect(),
                launched_by: row.launched_by.as_deref().map(|by| self.who(Some(by))),
                worktree:
                    row.worktree.as_deref().map(|path| branches.get(path).cloned().flatten().unwrap_or_else(|| path.to_string())),
                retired: session::refuse_closed(&self.store, row).is_err(),
            }));
        }
        agents.truncate(MOST_AGENTS);
        Ok(agents)
    }

    /// `read_session` for an agent on another machine, of a bot or session of the workspace the others know by `ids`.
    pub fn read_for(&self, ids: &[String], args: &Value) -> Result<Value, String> {
        let id = args.get("session").and_then(Value::as_str).unwrap_or_default().trim().to_string();
        let row = session::get(&self.store, id.clone())?.filter(|row| row.kind != "child");
        let row = match row {
            Some(row) if self.store.with(|conn| letters::same_workspace(conn, &row.workspace_id, ids))? == Some(true) => row,
            _ => return Err(format!("No session {id} in this workspace. list_peers has who is here.")),
        };
        let mut out = self.read(&Self::stranger(&row, "", "auto"), args)?;
        // How to answer it is for its own machine.
        if matches!(out["status"].as_str(), Some("question" | "approval")) {
            out["status"] = json!("waiting_for_user");
            out["note"] = json!("It is waiting for the user in Crew, on its own machine.");
        }
        Ok(out)
    }

    /// A message from an agent on `machine`, once, however many times it
    /// comes: it lands with a note of how it ended, which is what a second one
    /// gets. An error is nothing decided: it can be sent again.
    pub fn deliver(&self, letter: &Posted, ids: &[String], machine: &str) -> Result<Outcome, String> {
        let from = letter.from.as_ref(machine);
        let target = session::get(&self.store, letter.to.clone())?;
        let refusal = self.refuses(letter, target.as_ref(), ids)?;
        let ready = target.as_ref().map(|target| Outcome::Delivered {
            name: target.name.clone(),
            delivery: "queued".into(),
            waiting: 0,
            note: format!("{} has it in its mailbox and reads it when it can.", target.name),
        });
        let (outcome, landed) = self.store.with_tx(|conn| {
            let work = || -> rusqlite::Result<(Outcome, bool)> {
                if let Some(seen) = letters::seen(conn, &letter.id)? {
                    return Ok((seen, false));
                }
                let mine = conn.prepare_cached("SELECT 1 FROM sessions WHERE id = ?1")?.exists([&letter.from.id])?;
                let there = conn.prepare_cached("SELECT 1 FROM sessions WHERE id = ?1")?.exists([&letter.to])?;
                let outcome = match (refusal, ready) {
                    _ if mine => Outcome::refused("Its sender has the id of a session on the machine it was sent to"),
                    (Some(why), _) => Outcome::refused(why),
                    (None, Some(ready)) if there => ready,
                    (None, _) => Outcome::refused(gone(&letter.to)),
                };
                let lands = matches!(outcome, Outcome::Delivered { .. });
                if lands {
                    let mut row = Letter::new(&letter.to, &from, &letter.text, mailbox::MESSAGE, None);
                    row.id = letter.id.clone();
                    mailbox::insert(conn, &row)?;
                }
                letters::mark_seen(conn, &letter.id, &outcome)?;
                Ok((outcome, lands))
            };
            work().map_err(|e| e.to_string())
        })?;
        let Some(target) = target.filter(|_| landed) else { return Ok(outcome) };
        tracing::info!(letter_id = %letter.id, to_session = %target.id, from = %letter.from.id, bytes = letter.text.len(), "mailbox.from_another_machine");
        self.store.mailbox_changed(&target.id);
        // It is in the box whatever happens from here on.
        let handed = match self.hand_over(&target, &from, &letter.text, letter.steer, Some(&letter.id)) {
            Ok(handed) => handed,
            Err(error) => {
                tracing::warn!(letter_id = %letter.id, error = %crate::trace::error_text(&error), "mailbox.not_handed_over");
                return Ok(outcome);
            }
        };
        let outcome = Outcome::Delivered {
            name: target.name,
            delivery: handed["delivery"].as_str().unwrap_or("queued").to_string(),
            waiting: handed["waiting"].as_i64().unwrap_or_default(),
            note: handed["note"].as_str().unwrap_or_default().to_string(),
        };
        let _ = self.store.with(|conn| letters::mark_seen(conn, &letter.id, &outcome));
        Ok(outcome)
    }

    /// Why a message from another machine is not for `target`, by what `send` asks of one from here.
    fn refuses(&self, letter: &Posted, target: Option<&Session>, ids: &[String]) -> Result<Option<String>, String> {
        if !matches!(letter.from.kind.as_str(), "bot" | "session") || uuid::Uuid::parse_str(&letter.from.id).is_err() {
            return Ok(Some("Only a bot or a session writes to another machine".into()));
        }
        if letter.text.len() > letters::MOST_BYTES || letter.text.trim().is_empty() {
            return Ok(Some("Its text is empty or too long".into()));
        }
        let Some(target) = target else { return Ok(Some(gone(&letter.to))) };
        match self.store.with(|conn| letters::same_workspace(conn, &target.workspace_id, ids))? {
            Some(true) => {}
            Some(false) => return Ok(Some(gone(&letter.to))),
            None => return Err("It doesn't have this workspace yet".into()),
        }
        if target.kind == "child" {
            return Ok(Some(format!("{} is a subagent, which only its own machine writes to", target.name)));
        }
        let writer = Self::stranger(target, &letter.from.id, &letter.from.autonomy);
        Ok(session::refuse_closed(&self.store, target).and_then(|()| self.may_send(&writer, target)).err())
    }
}

fn gone(id: &str) -> String {
    format!("There is no bot or session {id} in this workspace. list_peers has who is here")
}

/// Who wrote a message is a session, the user or another machine's.
pub(super) fn is_user(from: &BotRef) -> bool {
    from.kind.as_deref() == Some("user")
}
