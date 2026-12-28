//! Messages to agents on other machines (`docs/proposals/workspaces-multi-entorno.md`, C9a).
//!
//! The machine a message is written on keeps it (`outbox`) until it knows how
//! it ended: delivered, or refused with a reason. Until then it hands it to
//! Central again and again, always under the same id. Central keeps its own
//! copy on the way (`central_letters`) and does the same with the machine it
//! goes to, which writes down how each one ended with the message itself
//! (`letters_seen`), so one that comes twice gets the same answer and is read
//! once. This module is what the three of them keep; the way between is crewd's.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_join::{merged_in, now_of};
use crate::central_registry::{global_id, local_id};
use crate::mailbox::{self, Letter};
use crate::store::{now_millis, Store};
use crew_protocol::BotRef;

/// The longest message to another machine, in bytes.
pub const MOST_BYTES: usize = 64 * 1024;
/// Messages that may be on their way to one agent.
pub const MOST_WAITING: i64 = 200;
/// A message nobody could deliver is given up on after this long.
const GIVEN_UP: i64 = 30 * 24 * 60 * 60 * 1000;
/// Past this, whoever wrote a message isn't waiting to hear that nobody has its reader.
const LATE: i64 = 60 * 1000;
/// How long how it ended is kept: past `GIVEN_UP`, so one that comes back late is still known.
const REMEMBERED: i64 = 37 * 24 * 60 * 60 * 1000;

/// v70: `outbox` is what was written here, `letters_seen` how what came here
/// ended, and the `central_*` two are Central's: what goes through it, and the
/// agents each machine last said it has.
pub(crate) fn migrate_v70(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS outbox (
           seq           INTEGER PRIMARY KEY AUTOINCREMENT,
           id            TEXT NOT NULL UNIQUE,
           to_session    TEXT NOT NULL,
           to_name       TEXT NOT NULL DEFAULT '',
           to_kind       TEXT NOT NULL DEFAULT 'bot',
           to_machine    TEXT,
           workspace_id  TEXT NOT NULL,
           from_session  TEXT NOT NULL,
           from_name     TEXT NOT NULL,
           from_kind     TEXT NOT NULL,
           from_autonomy TEXT NOT NULL,
           text          TEXT NOT NULL,
           steer         INTEGER,
           at            INTEGER NOT NULL,
           state         TEXT NOT NULL DEFAULT 'unsent',
           outcome       TEXT,
           note          TEXT,
           sent_to       TEXT,
           unsure        INTEGER NOT NULL DEFAULT 0,
           awaited       INTEGER NOT NULL DEFAULT 0,
           tries         INTEGER NOT NULL DEFAULT 0,
           next_at       INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS outbox_from_idx ON outbox (from_session, at);
         CREATE INDEX IF NOT EXISTS outbox_to_idx ON outbox (to_session, at);
         CREATE INDEX IF NOT EXISTS outbox_open_idx ON outbox (seq) WHERE state IN ('unsent', 'accepted');
         CREATE TABLE IF NOT EXISTS letters_seen (
           id      TEXT PRIMARY KEY,
           outcome TEXT NOT NULL,
           at      INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS central_letters (
           seq          INTEGER PRIMARY KEY AUTOINCREMENT,
           id           TEXT NOT NULL UNIQUE,
           from_node    TEXT NOT NULL,
           to_node      TEXT,
           to_session   TEXT NOT NULL,
           workspace_id TEXT NOT NULL,
           letter       TEXT NOT NULL,
           at           INTEGER NOT NULL,
           outcome      TEXT,
           tries        INTEGER NOT NULL DEFAULT 0,
           next_at      INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS central_letters_open_idx ON central_letters (from_node, to_session, seq) WHERE outcome IS NULL;
         CREATE TABLE IF NOT EXISTS central_agents (
           node_id      TEXT NOT NULL,
           workspace_id TEXT NOT NULL,
           agents       TEXT NOT NULL,
           at           INTEGER NOT NULL,
           PRIMARY KEY (node_id, workspace_id)
         );",
    )
}

/* ── What travels ─────────────────────────────────────────────────────── */

/// Who wrote a message, as its own machine says.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Sender {
    pub id: String,
    pub name: String,
    /// `bot` or `session`; nothing else writes to another machine.
    #[serde(rename = "type")]
    pub kind: String,
    pub autonomy: String,
}

impl Sender {
    /// How the machine it wrote to names it.
    pub fn as_ref(&self, machine: &str) -> BotRef {
        BotRef {
            kind: (self.kind == "session").then(|| "terminal".to_string()),
            machine: Some(machine.to_string()),
            ..BotRef::bot(&self.id, &self.name)
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Posted {
    pub id: String,
    /// The workspace's id for every machine.
    pub workspace: String,
    pub from: Sender,
    pub to: String,
    pub text: String,
    /// None: its writer didn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steer: Option<bool>,
    /// It took a while to get to this Central, or another one had it before:
    /// the machine it goes to may not be connected here yet.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub late: bool,
}

/// How a message ended. Nothing changes it after.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Outcome {
    /// It is in the reader's mailbox, or in its turn already: `delivery`,
    /// `waiting` and `note` are what `send_message` says on that machine.
    Delivered {
        name: String,
        delivery: String,
        #[serde(default)]
        waiting: i64,
        #[serde(default)]
        note: String,
    },
    Refused {
        reason: String,
    },
}

impl Outcome {
    pub fn refused(reason: impl Into<String>) -> Self {
        Outcome::Refused { reason: reason.into() }
    }
}

/// Where a message stands at Central.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Standing {
    pub id: String,
    /// None while it is on its way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<Outcome>,
    /// Who it goes to and where, once Central knows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    /// That machine is off: nothing more is known until it is on.
    #[serde(default)]
    pub off: bool,
}

/// A bot or a session of another machine, as it says it is.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Agent {
    pub id: String,
    pub name: String,
    /// `bot` or `session`.
    #[serde(rename = "type")]
    pub kind: String,
    pub status: String,
    pub autonomy: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launched_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    /// On a provider Crew no longer has: read only.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub retired: bool,
}

/// What Central knows of the agents on one machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct MachineAgents {
    pub machine: String,
    pub agents: Vec<Agent>,
    /// The machine is off, and this is what it last said.
    #[serde(default)]
    pub off: bool,
}

/// `central_agents`: every other machine's.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Everywhere {
    pub machines: Vec<MachineAgents>,
    /// The machines that could not be asked, each with why.
    #[serde(default)]
    pub missing: Vec<String>,
}

/* ── Where a message was written ──────────────────────────────────────── */

/// A message on its way, as this machine keeps it.
#[derive(Clone, Debug)]
pub struct Outgoing {
    pub letter: Posted,
    /// Central has it, and it is not known yet how it ended.
    pub accepted: bool,
}

fn encode(outcome: &Outcome) -> String {
    serde_json::to_string(outcome).unwrap_or_default()
}

fn decode(text: Option<String>) -> Option<Outcome> {
    serde_json::from_str(&text?).ok()
}

/// Writes a message down before anything is sent. Whoever wrote it waits for
/// how it ends (`stop_waiting`).
pub fn write(store: &Store, from: &Sender, workspace: &str, to: &str, text: &str, steer: Option<bool>) -> Result<String, String> {
    if text.len() > MOST_BYTES {
        return Err(format!(
            "This message is {} KB, and one to another machine takes at most {}. Send it in parts.",
            text.len().div_ceil(1024),
            MOST_BYTES / 1024
        ));
    }
    let id = uuid::Uuid::new_v4().to_string();
    store.with_tx(|conn| {
        let waiting: i64 = conn
            .prepare_cached("SELECT COUNT(*) FROM outbox WHERE to_session = ?1 AND state IN ('unsent', 'accepted')")
            .and_then(|mut found| found.query_row([to], |row| row.get(0)))
            .map_err(|e| e.to_string())?;
        if waiting >= MOST_WAITING {
            return Err(format!("{MOST_WAITING} messages already wait to reach {to}. This one was not sent."));
        }
        // Who it goes to, if another message already told.
        let known: Option<(String, String, Option<String>)> = conn
            .prepare_cached(
                "SELECT to_name, to_kind, to_machine FROM outbox WHERE to_session = ?1 AND to_name <> '' ORDER BY seq DESC LIMIT 1",
            )
            .and_then(|mut found| found.query_row([to], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).optional())
            .map_err(|e| e.to_string())?;
        let (name, kind, machine) = known.unwrap_or_else(|| (String::new(), "bot".into(), None));
        conn.execute(
            "INSERT INTO outbox (id, to_session, to_name, to_kind, to_machine, workspace_id, from_session, from_name, from_kind,
                                 from_autonomy, text, steer, at, awaited)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 1)",
            params![
                id,
                to,
                name,
                kind,
                machine,
                global_id(conn, workspace).map_err(|e| e.to_string())?,
                from.id,
                from.name,
                if from.kind == "bot" { "bot" } else { "terminal" },
                from.autonomy,
                text,
                steer,
                now_millis()
            ],
        )
        .map_err(|e| e.to_string())
    })?;
    tracing::info!(letter_id = %id, to_session = %to, from = %from.id, bytes = text.len(), "outbox.written");
    store.mailbox_changed(&from.id);
    Ok(id)
}

/// Every message to one agent that has not ended and is due, oldest first:
/// one that Central doesn't have holds back the ones after it.
pub fn due(store: &Store) -> Result<Vec<Vec<Outgoing>>, String> {
    let now = now_millis();
    store.with(|conn| {
        let open: Vec<(Outgoing, i64)> = conn
            .prepare_cached(
                "SELECT o.id, o.workspace_id, o.from_session, o.from_name, o.from_kind, o.from_autonomy, o.to_session, o.text,
                        o.steer, o.state, o.next_at, s.workspace_id, o.unsure OR o.at < ?1
                   FROM outbox o LEFT JOIN sessions s ON s.id = o.from_session
                  WHERE o.state IN ('unsent', 'accepted') ORDER BY o.seq",
            )?
            .query_map([now - LATE], |row| {
                let kind: String = row.get(4)?;
                let letter = Posted {
                    id: row.get(0)?,
                    // Where its writer is by now: its workspace may have been joined into another,
                    // or have another id since this machine started to use another Central.
                    workspace: match row.get::<_, Option<String>>(11)? {
                        Some(here) => global_id(conn, &here)?,
                        None => now_of(conn, &row.get::<_, String>(1)?)?,
                    },
                    from: Sender {
                        id: row.get(2)?,
                        name: row.get(3)?,
                        kind: if kind == "bot" { kind } else { "session".into() },
                        autonomy: row.get(5)?,
                    },
                    to: row.get(6)?,
                    text: row.get(7)?,
                    steer: row.get(8)?,
                    late: row.get(12)?,
                };
                Ok((Outgoing { letter, accepted: row.get::<_, String>(9)? == "accepted" }, row.get(10)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        // For each agent: what goes now, and whether one that waits for its time holds back the rest.
        let mut lanes: Vec<(String, Vec<Outgoing>, bool)> = Vec::new();
        for (out, next_at) in open {
            let at = lanes.iter().position(|(to, ..)| *to == out.letter.to).unwrap_or_else(|| {
                lanes.push((out.letter.to.clone(), Vec::new(), false));
                lanes.len() - 1
            });
            let (_, lane, held) = &mut lanes[at];
            if *held {
                continue;
            }
            if next_at <= now {
                lane.push(out);
            } else if !out.accepted {
                *held = true;
            }
        }
        Ok(lanes.into_iter().map(|(_, lane, _)| lane).filter(|lane| !lane.is_empty()).collect())
    })
}

/// How long until the next message is due; None with nothing on its way.
pub fn next_due(store: &Store) -> Result<Option<i64>, String> {
    // One held back by another is due when that one is.
    let at: Option<i64> = store.with(|conn| {
        conn.query_row(
            "SELECT MIN((SELECT MAX(e.next_at) FROM outbox e
                          WHERE e.to_session = o.to_session AND (e.seq = o.seq OR (e.seq < o.seq AND e.state = 'unsent'))))
               FROM outbox o WHERE o.state IN ('unsent', 'accepted')",
            [],
            |row| row.get(0),
        )
    })?;
    Ok(at.map(|at| (at - now_millis()).max(0)))
}

/// Tries every message again now: the way to Central is open.
pub fn all_due(store: &Store) -> Result<(), String> {
    store
        .with(|conn| conn.execute("UPDATE outbox SET next_at = 0, tries = 0 WHERE state IN ('unsent', 'accepted')", []).map(drop))
}

/// It is about to be handed to `central`. True when another one had it, and may have delivered it already.
pub fn handing(store: &Store, id: &str, central: &str) -> Result<bool, String> {
    store.with(|conn| {
        conn.query_row(
            "UPDATE outbox SET unsure = unsure OR (sent_to IS NOT NULL AND sent_to <> ?2), sent_to = ?2 WHERE id = ?1 RETURNING unsure",
            [id, central],
            |row| row.get(0),
        )
    })
}

/// Looked at again in a while, longer each time. `why` is what keeps it from Central, if anything does.
pub fn put_off(store: &Store, id: &str, first: i64, most: i64, why: Option<&str>) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "UPDATE outbox SET tries = tries + 1, next_at = ?2 + MIN(?4, ?3 << MIN(tries, 16)), note = COALESCE(?5, note)
              WHERE id = ?1 AND state IN ('unsent', 'accepted')",
            params![id, now_millis(), first, most, why],
        )
        .map(drop)
    })
}

/// Central doesn't have it (it was put back to an older copy): it is sent again.
pub fn forgotten(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE outbox SET state = 'unsent', next_at = 0, unsure = 1 WHERE id = ?1 AND state = 'accepted'", [id])
            .map(drop)
    })
}

/// A message ended here, and what it leaves to do.
#[derive(Debug, Default, PartialEq)]
pub struct Ended {
    /// The session told that its message was refused: it has a letter to read.
    pub told: Option<String>,
}

/// Takes what Central says of one of this machine's messages. How it ended is
/// written once: whatever comes after changes nothing.
pub fn stands(store: &Store, standing: &Standing) -> Result<Ended, String> {
    let (ended, from) = store.with_tx(|conn| settle(conn, standing).map_err(|e| e.to_string()))?;
    if let Some(from) = from {
        store.mailbox_changed(&from);
    }
    Ok(ended)
}

fn settle(conn: &Connection, standing: &Standing) -> rusqlite::Result<(Ended, Option<String>)> {
    let open: Option<(String, bool, bool)> = conn
        .prepare_cached("SELECT from_session, awaited, unsure FROM outbox WHERE id = ?1 AND state IN ('unsent', 'accepted')")?
        .query_row([&standing.id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .optional()?;
    let Some((from, awaited, unsure)) = open else { return Ok((Ended::default(), None)) };
    let kind = standing.kind.as_deref().map(|kind| if kind == "bot" { "bot" } else { "terminal" });
    conn.execute(
        "UPDATE outbox SET to_name = COALESCE(?2, to_name), to_kind = COALESCE(?3, to_kind), to_machine = COALESCE(?4, to_machine)
          WHERE id = ?1",
        params![standing.id, standing.name, kind, standing.machine],
    )?;
    let mut ended = Ended::default();
    match &standing.outcome {
        None => {
            let note = standing.off.then(|| match &standing.machine {
                Some(machine) => format!("Waiting for {machine}, which is off"),
                None => "Waiting for its machine, which is off".to_string(),
            });
            conn.execute("UPDATE outbox SET state = 'accepted', note = ?2 WHERE id = ?1", params![standing.id, note])?;
        }
        Some(outcome) => {
            let outcome = &match outcome {
                Outcome::Refused { reason } if unsure => Outcome::refused(format!(
                    "{} It had been sent once before with no word back, so it may have arrived.",
                    sentence(reason)
                )),
                other => other.clone(),
            };
            let (state, note) = match outcome {
                Outcome::Delivered { .. } => ("delivered", None),
                Outcome::Refused { reason } => ("refused", Some(reason.as_str())),
            };
            conn.execute(
                "UPDATE outbox SET state = ?2, outcome = ?3, note = ?4 WHERE id = ?1",
                params![standing.id, state, encode(outcome), note],
            )?;
            tracing::info!(letter_id = %standing.id, state, "outbox.ended");
            if state == "refused" && !awaited {
                ended.told = tell_refused(conn, &standing.id)?;
            }
        }
    }
    Ok((ended, Some(from)))
}

/// Tells whoever wrote a message, once, that it was refused after they
/// stopped waiting for it. The session told, unless it is gone or read only.
fn tell_refused(conn: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    let (from, to, name, machine, reason, text): (String, String, String, Option<String>, Option<String>, String) = conn
        .query_row("SELECT from_session, to_session, to_name, to_machine, note, text FROM outbox WHERE id = ?1", [id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?))
        })?;
    let there = conn.prepare_cached("SELECT 1 FROM sessions WHERE id = ?1")?.exists([&from])?;
    if !there || mailbox::closed_target(conn, &from)?.is_some() {
        return Ok(None);
    }
    let whom = match (name.is_empty(), machine) {
        (true, _) => to,
        (false, None) => format!("{name} ({to})"),
        (false, Some(machine)) => format!("{name} ({to}) on {machine}"),
    };
    let start: String = text.chars().take(160).collect();
    let cut = if start.len() < text.len() { "…" } else { "" };
    let said = format!(
        "Your message to {whom} was not delivered: {} It began: \"{start}{cut}\"",
        sentence(reason.as_deref().unwrap_or("no reason was given"))
    );
    let crew = BotRef { kind: Some("crew".into()), ..BotRef::bot("", "Crew") };
    mailbox::insert(conn, &Letter::new(&from, &crew, &said, mailbox::MESSAGE, None))?;
    Ok(Some(from))
}

fn sentence(text: &str) -> String {
    let text = text.trim();
    if text.ends_with(['.', '!', '?']) {
        text.to_string()
    } else {
        format!("{text}.")
    }
}

/// Where a message stands, as its writer is told.
#[derive(Clone, Debug, PartialEq)]
pub struct Progress {
    pub outcome: Option<Outcome>,
    pub accepted: bool,
    /// What it waits for, when that is known.
    pub note: Option<String>,
    pub name: Option<String>,
    pub machine: Option<String>,
}

fn progress_in(conn: &Connection, id: &str) -> rusqlite::Result<Option<Progress>> {
    conn.prepare_cached("SELECT outcome, state, note, to_name, to_machine FROM outbox WHERE id = ?1")?
        .query_row([id], |row| {
            Ok(Progress {
                outcome: decode(row.get(0)?),
                accepted: row.get::<_, String>(1)? != "unsent",
                note: row.get(2)?,
                name: Some(row.get::<_, String>(3)?).filter(|name| !name.is_empty()),
                machine: row.get(4)?,
            })
        })
        .optional()
}

pub fn progress(store: &Store, id: &str) -> Result<Option<Progress>, String> {
    store.with(|conn| progress_in(conn, id))
}

/// Its writer goes on without knowing how it ended, unless that came just
/// now: from here on a refusal reaches them as a message.
pub fn stop_waiting(store: &Store, id: &str) -> Result<Option<Progress>, String> {
    store.with_tx(|conn| {
        conn.execute("UPDATE outbox SET awaited = 0 WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
        progress_in(conn, id).map_err(|e| e.to_string())
    })
}

/// After a start: nobody waits for what was written before it. Whoever was
/// told is told now, once.
pub fn nobody_waits(store: &Store) -> Result<Vec<String>, String> {
    store.with_tx(|conn| {
        let work = || -> rusqlite::Result<Vec<String>> {
            let unsaid: Vec<String> = conn
                .prepare("SELECT id FROM outbox WHERE awaited = 1 AND state = 'refused' ORDER BY seq")?
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            let mut told = Vec::new();
            for id in unsaid {
                told.extend(tell_refused(conn, &id)?);
            }
            conn.execute("UPDATE outbox SET awaited = 0 WHERE awaited = 1", [])?;
            Ok(told)
        };
        work().map_err(|e| e.to_string())
    })
}

/// Gives up on what nobody delivered in a month, and lets go of what ended
/// long ago. The sessions told.
pub fn tidy(store: &Store) -> Result<Vec<String>, String> {
    let now = now_millis();
    let late: Vec<(String, bool)> = store.with(|conn| {
        conn.prepare("SELECT id, state = 'accepted' FROM outbox WHERE state IN ('unsent', 'accepted') AND at < ?1 ORDER BY seq")?
            .query_map([now - GIVEN_UP], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect()
    })?;
    let mut told = Vec::new();
    for (id, accepted) in late {
        // One Central took may have arrived: only that nothing was heard is true.
        let reason =
            if accepted { "30 days went by with no word of whether it arrived." } else { "It could not be sent in 30 days." };
        let standing = Standing { id, outcome: Some(Outcome::refused(reason)), ..Default::default() };
        told.extend(stands(store, &standing)?.told);
    }
    store.with(|conn| {
        conn.execute("DELETE FROM letters_seen WHERE at < ?1", [now - REMEMBERED])?;
        conn.execute("DELETE FROM central_letters WHERE outcome IS NOT NULL AND at < ?1", [now - REMEMBERED])?;
        // What a session wrote is part of its conversation for as long as it is here.
        conn.execute(
            "DELETE FROM outbox WHERE state IN ('delivered', 'refused') AND at < ?1
                AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = outbox.from_session)",
            [now - REMEMBERED],
        )
    })?;
    Ok(told)
}

/* ── Where it is read ─────────────────────────────────────────────────── */

/// How a message that already came ended.
pub(crate) fn seen(conn: &Connection, id: &str) -> rusqlite::Result<Option<Outcome>> {
    let text =
        conn.prepare_cached("SELECT outcome FROM letters_seen WHERE id = ?1")?.query_row([id], |row| row.get(0)).optional()?;
    Ok(decode(text))
}

pub(crate) fn mark_seen(conn: &Connection, id: &str, outcome: &Outcome) -> rusqlite::Result<()> {
    conn.prepare_cached("INSERT INTO letters_seen (id, outcome, at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET outcome = excluded.outcome")?
        .execute(params![id, encode(outcome), now_millis()])
        .map(drop)
}

/// Whether the workspace `here` is the one the others call by any of `ids`.
/// None when this machine has none of them: it hasn't heard of it yet.
pub(crate) fn same_workspace(conn: &Connection, here: &str, ids: &[String]) -> rusqlite::Result<Option<bool>> {
    let mine = now_of(conn, &global_id(conn, here)?)?;
    let mut known = false;
    for id in ids {
        let now = now_of(conn, id)?;
        if now == mine || *id == mine {
            return Ok(Some(true));
        }
        known |= conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1")?.exists([local_id(conn, &now)?])?;
    }
    Ok(known.then_some(false))
}

/* ── Central ──────────────────────────────────────────────────────────── */

/// Every id a workspace has had, the one it has now first.
pub fn ids_of(conn: &Connection, workspace: &str) -> rusqlite::Result<Vec<String>> {
    let now = now_of(conn, workspace)?;
    let mut all = vec![now.clone()];
    all.extend(merged_in(conn)?.into_iter().filter(|(_, new)| *new == now).map(|(old, _)| old));
    Ok(all)
}

/// The machines Central has, as (id, name): its own row aside.
fn machines(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    crate::connectors::machines::names(conn)
}

/// What Central keeps of a message: it goes to `to_node` once that is known.
#[derive(Clone, Debug)]
pub struct Carried {
    pub letter: Posted,
    pub from_node: String,
    pub to_node: Option<String>,
    /// Times it was sent to that machine, with no answer.
    pub tries: i64,
    /// When it came to Central.
    pub at: i64,
}

/// Keeps a message to carry it, or says how it ended if it already did. The
/// first machine an id came from is its own.
pub fn keep(store: &Store, node: &str, letter: &Posted) -> Result<Option<Outcome>, String> {
    let whole = [&letter.id, &letter.to, &letter.from.id].iter().all(|id| uuid::Uuid::parse_str(id).is_ok());
    if !whole || letter.text.trim().is_empty() || letter.text.len() > MOST_BYTES || letter.from.name.len() > 1024 {
        return Ok(Some(Outcome::refused("Your main computer couldn't read this message")));
    }
    if !matches!(letter.from.kind.as_str(), "bot" | "session") {
        return Ok(Some(Outcome::refused("Only a bot or a session writes to another machine")));
    }
    store.with_tx(|conn| {
        let work = || -> rusqlite::Result<Option<Outcome>> {
            let kept: Option<(String, Option<String>)> = conn
                .prepare_cached("SELECT from_node, outcome FROM central_letters WHERE id = ?1")?
                .query_row([&letter.id], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional()?;
            if let Some((from, outcome)) = kept {
                if from != node {
                    return Ok(Some(Outcome::refused("Another machine already sent a message with that id")));
                }
                return Ok(decode(outcome));
            }
            let waiting: i64 = conn
                .prepare_cached("SELECT COUNT(*) FROM central_letters WHERE to_session = ?1 AND outcome IS NULL")?
                .query_row([&letter.to], |row| row.get(0))?;
            let outcome = (waiting >= MOST_WAITING).then(|| Outcome::refused(format!("{MOST_WAITING} messages already wait to reach it")));
            conn.prepare_cached(
                "INSERT INTO central_letters (id, from_node, to_session, workspace_id, letter, at, outcome) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?
            .execute(params![
                letter.id,
                node,
                letter.to,
                now_of(conn, &letter.workspace)?,
                if outcome.is_some() { String::new() } else { serde_json::to_string(letter).unwrap_or_default() },
                now_millis(),
                outcome.as_ref().map(encode),
            ])?;
            Ok(outcome)
        };
        work().map_err(|e| e.to_string())
    })
}

/// How each of a machine's messages stands here: None for one not here, and
/// `Some(None)` for one on its way.
pub fn kept(store: &Store, node: &str, id: &str) -> Result<Option<Option<Outcome>>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT outcome FROM central_letters WHERE id = ?1 AND from_node = ?2")?
            .query_row([id, node], |row| Ok(decode(row.get(0)?)))
            .optional()
    })
}

const CARRIED: &str = "SELECT letter, from_node, to_node, tries, workspace_id, at FROM central_letters";

fn carried(row: &rusqlite::Row) -> rusqlite::Result<(Option<Posted>, Carried)> {
    let letter: Option<Posted> = serde_json::from_str(&row.get::<_, String>(0)?).ok();
    let blank = Posted {
        id: String::new(),
        workspace: String::new(),
        from: Sender { id: String::new(), name: String::new(), kind: String::new(), autonomy: String::new() },
        to: String::new(),
        text: String::new(),
        steer: None,
        late: false,
    };
    let mut found = Carried {
        letter: letter.clone().unwrap_or(blank),
        from_node: row.get(1)?,
        to_node: row.get(2)?,
        tries: row.get(3)?,
        at: row.get(5)?,
    };
    found.letter.workspace = row.get(4)?;
    Ok((letter, found))
}

/// The oldest message of each writer's machine to each agent, when it is due:
/// the ones after it wait for it, so they arrive in order.
pub fn heads(store: &Store) -> Result<Vec<Carried>, String> {
    store.with(|conn| {
        conn.prepare_cached(&format!(
            "{CARRIED} m WHERE outcome IS NULL AND next_at <= ?1
                AND NOT EXISTS (SELECT 1 FROM central_letters e
                                 WHERE e.outcome IS NULL AND e.from_node = m.from_node AND e.to_session = m.to_session AND e.seq < m.seq)
              ORDER BY seq"
        ))?
        .query_map([now_millis()], carried)?
        .filter_map(|row| row.map(|(letter, found)| letter.map(|_| found)).transpose())
        .collect()
    })
}

/// How long until the next message is due here.
pub fn next_head(store: &Store) -> Result<Option<i64>, String> {
    let at: Option<i64> = store.with(|conn| {
        conn.query_row(
            "SELECT MIN(next_at) FROM central_letters m WHERE outcome IS NULL
                AND NOT EXISTS (SELECT 1 FROM central_letters e
                                 WHERE e.outcome IS NULL AND e.from_node = m.from_node AND e.to_session = m.to_session AND e.seq < m.seq)",
            [],
            |row| row.get(0),
        )
    })?;
    Ok(at.map(|at| (at - now_millis()).max(0)))
}

/// It is about to be sent to `node`. From here on it goes nowhere else: that
/// machine may have it.
pub fn going_to(store: &Store, id: &str, node: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE central_letters SET to_node = ?2, tries = tries + 1 WHERE id = ?1 AND outcome IS NULL", [id, node])
            .map(drop)
    })
}

/// That machine never had it: what it was about to be sent over is gone.
pub fn never_left(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE central_letters SET tries = MAX(tries - 1, 0) WHERE id = ?1 AND outcome IS NULL", [id]).map(drop)
    })
}

/// Tries it again after `wait`.
pub fn later(store: &Store, id: &str, wait: i64) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "UPDATE central_letters SET next_at = ?2 WHERE id = ?1 AND outcome IS NULL",
            params![id, now_millis() + wait],
        )
        .map(drop)
    })
}

/// What waits for `node`, or for a machine not known yet, is due now: it connected.
pub fn node_is_on(store: &Store, node: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE central_letters SET next_at = 0 WHERE outcome IS NULL AND (to_node = ?1 OR to_node IS NULL)", [node])
            .map(drop)
    })
}

/// Everything here is due now: after a start.
pub fn all_heads(store: &Store) -> Result<(), String> {
    store.with(|conn| conn.execute("UPDATE central_letters SET next_at = 0 WHERE outcome IS NULL", []).map(drop))
}

/// A message ended here. Its text goes: only its writer keeps it. False when
/// it had already ended.
pub fn end(store: &Store, id: &str, outcome: &Outcome) -> Result<bool, String> {
    store.with(|conn| {
        conn.execute(
            "UPDATE central_letters SET outcome = ?2, letter = '' WHERE id = ?1 AND outcome IS NULL",
            params![id, encode(outcome)],
        )
        .map(|n| n > 0)
    })
}

/// Ends what can't go on: its writer's machine or its reader's was removed,
/// or a month went by. Each as (the writer's machine, how it stands).
pub fn end_hopeless(store: &Store, own: &str) -> Result<Vec<(String, Standing)>, String> {
    let given_up = now_millis() - GIVEN_UP;
    let found: Vec<(String, String, Option<String>, bool, i64)> = store.with(|conn| {
        let known: Vec<String> = machines(conn)?.into_iter().map(|(node, _)| node).collect();
        let gone = |node: &str| node != own && !known.iter().any(|other| other == node);
        let all: Vec<(String, String, Option<String>, bool, i64)> = conn
            .prepare_cached("SELECT id, from_node, to_node, tries > 0, at FROM central_letters WHERE outcome IS NULL")?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(all
            .into_iter()
            .filter(|(_, from, to, _, at)| gone(from) || to.as_deref().is_some_and(gone) || *at < given_up)
            .collect())
    })?;
    let mut ended = Vec::new();
    for (id, from, _, tried, at) in found {
        // One that machine was sent may be in its mailbox: saying it was not delivered could be false.
        let reason = match (at < given_up, tried) {
            (true, false) => "It could not be delivered in 30 days.",
            (true, true) => "30 days went by with no word of whether it arrived.",
            (false, false) => "Its machine was removed from Crew before it could be delivered.",
            (false, true) => "Its machine was removed from Crew before it said whether the message arrived.",
        };
        let outcome = Outcome::refused(reason);
        if end(store, &id, &outcome)? {
            ended.push((from, Standing { id, outcome: Some(outcome), ..Default::default() }));
        }
    }
    Ok(ended)
}

/// This machine carries nobody's messages now: another one does. Its own are
/// in `outbox`, and each of the others' in theirs.
pub fn carry_none(store: &Store) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("DELETE FROM central_letters", [])?;
        conn.execute("DELETE FROM central_agents", []).map(drop)
    })
}

/// Keeps what a machine said it has in a workspace.
pub fn keep_agents(store: &Store, node: &str, workspace: &str, agents: &[Agent]) -> Result<(), String> {
    let text = serde_json::to_string(agents).map_err(|e| e.to_string())?;
    store.with(|conn| {
        for id in ids_of(conn, workspace)? {
            conn.execute("DELETE FROM central_agents WHERE node_id = ?1 AND workspace_id = ?2", [node, &id])?;
        }
        conn.execute(
            "INSERT INTO central_agents (node_id, workspace_id, agents, at) VALUES (?1, ?2, ?3, ?4)",
            params![node, now_of(conn, workspace)?, text, now_millis()],
        )
        .map(drop)
    })
}

/// Someone wrote from a machine after it last said who it has: they can be answered while it is off.
/// A machine that never said is still asked, or the rest of its agents would be unknown.
pub fn has_agent(store: &Store, node: &str, workspace: &str, from: &Sender) -> Result<(), String> {
    let Some(mut agents) = last_agents(store, node, workspace)? else { return Ok(()) };
    if agents.iter().any(|agent| agent.id == from.id) {
        return Ok(());
    }
    agents.push(Agent {
        id: from.id.clone(),
        name: from.name.clone(),
        kind: from.kind.clone(),
        status: "idle".into(),
        autonomy: from.autonomy.clone(),
        description: String::new(),
        launched_by: None,
        worktree: None,
        retired: false,
    });
    keep_agents(store, node, workspace, &agents)
}

/// What a machine last said it has in a workspace. None if it never did.
pub fn last_agents(store: &Store, node: &str, workspace: &str) -> Result<Option<Vec<Agent>>, String> {
    store.with(|conn| {
        // Under each id the workspace had: one may have been joined into it since.
        let mut said: Option<Vec<Agent>> = None;
        for id in ids_of(conn, workspace)? {
            let text: Option<String> = conn
                .prepare_cached("SELECT agents FROM central_agents WHERE node_id = ?1 AND workspace_id = ?2")?
                .query_row([node, &id], |row| row.get(0))
                .optional()?;
            if let Some(agents) = text.and_then(|text| serde_json::from_str::<Vec<Agent>>(&text).ok()) {
                said.get_or_insert_default().extend(agents);
            }
        }
        Ok(said)
    })
}

/// A machine Central knows, for the messages.
#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub node: String,
    pub name: String,
    /// It runs a Crew that takes messages from other machines.
    pub able: bool,
    /// It has said it has a folder for the workspace. One without can have
    /// sessions all the same: the folder is made with the first message.
    pub placed: bool,
}

/// The machines other than Central, as they stand for a workspace. The lists of
/// the ones that were removed go.
pub fn nodes_with(store: &Store, workspace: &str, cap: &str) -> Result<Vec<Node>, String> {
    store.with(|conn| {
        conn.execute(
            "DELETE FROM central_agents WHERE node_id NOT IN (SELECT node_id FROM vault_machines WHERE node_id IS NOT NULL)",
            [],
        )?;
        let id = now_of(conn, workspace)?;
        conn.prepare_cached(
            "SELECT m.node_id, m.name, m.caps, p.node_id IS NOT NULL FROM vault_machines m
               LEFT JOIN central_placements p ON p.node_id = m.node_id AND p.workspace_id = ?1
              WHERE m.token_hash IS NOT NULL AND m.node_id IS NOT NULL ORDER BY m.created_at",
        )?
        .query_map([id], |row| {
            let caps: Option<String> = row.get(2)?;
            let caps: Vec<String> = caps.and_then(|caps| serde_json::from_str(&caps).ok()).unwrap_or_default();
            Ok(Node { node: row.get(0)?, name: row.get(1)?, able: caps.iter().any(|one| one == cap), placed: row.get(3)? })
        })?
        .collect()
    })
}

/// The name of a machine Central knows.
pub fn node_name(store: &Store, node: &str) -> Result<Option<String>, String> {
    store.with(|conn| Ok(machines(conn)?.into_iter().find(|(id, _)| id == node).map(|(_, name)| name)))
}

/// Whether `node` has a folder for a workspace, by what the list says.
pub fn has_workspace(store: &Store, node: &str, workspace: &str) -> Result<bool, String> {
    store.with(|conn| {
        let id = now_of(conn, workspace)?;
        conn.prepare_cached("SELECT 1 FROM central_placements WHERE workspace_id = ?1 AND node_id = ?2")?
            .exists([id.as_str(), node])
    })
}

/// This machine's own row for a workspace the others know as `id`. None when
/// it has none.
pub fn here(store: &Store, id: &str) -> Result<Option<String>, String> {
    store.with(|conn| {
        let here = local_id(conn, &now_of(conn, id)?)?;
        let there = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1")?.exists([&here])?;
        Ok(there.then_some(here))
    })
}

/// A workspace's id for every machine.
pub fn everywhere(store: &Store, here: &str) -> Result<String, String> {
    store.with(|conn| global_id(conn, here))
}
