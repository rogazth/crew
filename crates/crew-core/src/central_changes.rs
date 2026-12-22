//! What agents change of a workspace every machine shares: its description,
//! its rules and its icon. The machine that keeps the list makes each change,
//! wherever the agent runs, so rules are numbered in one place and two agents
//! never write over each other unseen.
//!
//! One with full autonomy has its change made at once; any other's waits in
//! `central_proposals` until the person decides, from a window. Every one made
//! is kept in `central_registry_log` with what it replaced, to be undone.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_icons::{self, EntryIcon};
use crate::central_registry::{global_id, local_id, may_edit, EntryRule};
use crate::placement;
use crate::rules::{self, Done, Origin, Owner};
use crate::store::{now_millis, read_state, Store};
use crate::workspace_edit;
use crate::workspace_icon::{Choice, Image};

/// How many changes each workspace's history keeps.
const KEPT: i64 = 100;
/// The longest rule another machine may send.
const RULE_MAX_CHARS: usize = 10_000;

pub(crate) fn migrate_v69(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS central_proposals (
           id           TEXT PRIMARY KEY,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           node_id      TEXT NOT NULL,
           session_id   TEXT NOT NULL,
           who          TEXT NOT NULL DEFAULT '',
           change       TEXT NOT NULL,
           state        TEXT NOT NULL,
           answer       TEXT,
           created_at   INTEGER NOT NULL,
           decided_at   INTEGER
         );
         CREATE INDEX IF NOT EXISTS central_proposals_node_idx ON central_proposals (node_id, state);
         CREATE TABLE IF NOT EXISTS central_registry_log (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           node_id      TEXT NOT NULL,
           session_id   TEXT NOT NULL,
           who          TEXT NOT NULL DEFAULT '',
           change       TEXT NOT NULL,
           before       TEXT NOT NULL,
           at           INTEGER NOT NULL,
           undone_at    INTEGER
         );
         CREATE INDEX IF NOT EXISTS central_registry_log_workspace_idx ON central_registry_log (workspace_id, id);",
    )
}

/* ── A change ─────────────────────────────────────────────────────────── */

/// All an agent may change of a workspace. `before` is what the agent saw
/// there: with another thing in its place by now, the change is not made.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    Description {
        text: String,
        #[serde(default)]
        before: Option<String>,
    },
    RuleAdd {
        text: String,
    },
    RuleEdit {
        id: i64,
        text: String,
        #[serde(default)]
        before: Option<String>,
    },
    RuleRemove {
        id: i64,
        #[serde(default)]
        before: Option<String>,
    },
    Icon {
        choice: String,
        /// Where the image comes from, as `workspace_icon::Proposed` has it.
        #[serde(default)]
        label: String,
        /// The image itself, on its way here only.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        image: Option<Sent>,
        /// The image once it is kept here, by its hash.
        #[serde(default, skip_serializing_if = "String::is_empty")]
        asset: String,
        #[serde(default)]
        before: Option<String>,
    },
}

/// An image on its way between machines: base64.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Sent {
    pub mime: String,
    pub data: String,
}

impl std::fmt::Debug for Sent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Sent({}, {} characters)", self.mime, self.data.len())
    }
}

impl Sent {
    pub fn of(image: &Image) -> Sent {
        Sent { mime: image.mime().into(), data: image.base64() }
    }

    pub fn image(&self) -> Result<Image, String> {
        Image::received(&self.mime, &self.data)
    }
}

impl Change {
    /// The change as it is kept, its image apart: what another machine sends is held to what the tools allow.
    fn received(self) -> Result<(Change, Option<Image>), String> {
        let long = |text: &str, most: usize| text.chars().count() > most;
        match &self {
            Change::Description { text, .. } if long(text, crate::tools::DESCRIPTION_MAX_CHARS) => {
                Err(format!("The most a description takes is {} characters", crate::tools::DESCRIPTION_MAX_CHARS))
            }
            Change::RuleAdd { text } | Change::RuleEdit { text, .. } if long(text, RULE_MAX_CHARS) => {
                Err(format!("The most a rule takes is {RULE_MAX_CHARS} characters"))
            }
            _ => Ok(()),
        }?;
        let Change::Icon { choice, label, image, before, .. } = self else { return Ok((self, None)) };
        let image = image.map(|sent| sent.image()).transpose()?;
        if image.is_none() && matches!(Choice::parse(&choice), Choice::Repo | Choice::Upload) {
            return Err("The image did not arrive".into());
        }
        // Whatever hash came along says nothing: the image does.
        let asset = image.as_ref().map(Image::sha256).unwrap_or_default();
        Ok((Change::Icon { choice, label, image: None, asset, before }, image))
    }
}

/// What was there, to put back.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Was {
    Description {
        text: String,
    },
    /// Nothing: the rule is new.
    RuleAdded {
        id: i64,
    },
    Rule {
        rule: EntryRule,
    },
    Icon {
        icon: EntryIcon,
    },
}

/// A change made.
pub(crate) struct Made {
    /// For one of the rules.
    pub rule: Option<Done>,
    /// None when what it asked for was already so.
    was: Option<Was>,
}

/// Why one wasn't.
#[derive(Debug)]
pub(crate) enum Stop {
    /// What it is about is not what the agent saw.
    Stale,
    Refused(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for Stop {
    fn from(error: rusqlite::Error) -> Self {
        Stop::Db(error)
    }
}

impl Stop {
    pub(crate) fn say(self) -> String {
        match self {
            Stop::Stale => "It changed meanwhile".into(),
            Stop::Refused(why) => why,
            Stop::Db(error) => error.to_string(),
        }
    }
}

/// Makes `change` in the workspace `here`. Nothing is written when it stops.
/// `node` is the machine an icon's image was read on.
pub(crate) fn make_in(conn: &Connection, here: &str, change: &Change, node: &str) -> Result<Made, Stop> {
    may_edit(conn).map_err(Stop::Refused)?;
    let owner = Owner::Workspace(here);
    let seen = |id: i64, before: &Option<String>| -> Result<Option<rules::Rule>, Stop> {
        let there = rules::read(conn, owner)?.into_iter().find(|rule| rule.id == id);
        match (&there, before) {
            (Some(rule), Some(before)) if rule.body != *before => Err(Stop::Stale),
            _ => Ok(there),
        }
    };
    let apply = |change| -> Result<Done, Stop> {
        rules::apply_one(conn, owner, change)?.map_err(|refused| Stop::Refused(workspace_edit::say(&refused)))
    };
    let was_rule = |rule: Option<rules::Rule>| rule.map(|rule| Was::Rule { rule: entry_rule(&rule) });
    match change {
        Change::Description { text, before } => {
            let now = description_in(conn, here)?;
            if before.as_ref().is_some_and(|before| *before != now) {
                return Err(Stop::Stale);
            }
            let text = text.trim();
            if text == now {
                return Ok(Made { rule: None, was: None });
            }
            conn.execute("UPDATE workspaces SET description = ?2 WHERE id = ?1", params![here, text])?;
            Ok(Made { rule: None, was: Some(Was::Description { text: now }) })
        }
        Change::RuleAdd { text } => {
            let done = apply(rules::Change::Add { body: text.clone(), origin: Origin::User })?;
            let was = if let Done::Added(rule) = &done { Some(Was::RuleAdded { id: rule.id }) } else { None };
            Ok(Made { rule: Some(done), was })
        }
        Change::RuleEdit { id, text, before } => {
            let was = was_rule(seen(*id, before)?);
            Ok(Made { rule: Some(apply(rules::Change::Edit { id: *id, body: text.clone() })?), was })
        }
        Change::RuleRemove { id, before } => {
            let was = was_rule(seen(*id, before)?);
            Ok(Made { rule: Some(apply(rules::Change::Remove(*id))?), was })
        }
        Change::Icon { choice, label, asset, before, .. } => {
            if read_state(conn, "home_workspace_id")?.as_deref() == Some(here) {
                return Err(Stop::Refused("Home always shows Crew's own icon".into()));
            }
            let icon = central_icons::read_in(conn, here)?;
            if before.as_ref().is_some_and(|before| *before != icon.says()) {
                return Err(Stop::Stale);
            }
            let image = central_icons::get_in(conn, asset)?;
            if image.is_none() && !asset.is_empty() {
                return Err(Stop::Refused("Its image is no longer here".into()));
            }
            central_icons::set_in(conn, here, Choice::parse(choice), label, image.as_ref(), node)?;
            Ok(Made { rule: None, was: Some(Was::Icon { icon }) })
        }
    }
}

fn description_in(conn: &Connection, here: &str) -> rusqlite::Result<String> {
    conn.query_row("SELECT description FROM workspaces WHERE id = ?1", [here], |row| row.get(0))
}

fn entry_rule(rule: &rules::Rule) -> EntryRule {
    EntryRule { id: rule.id, text: rule.body.clone(), created_at: rule.created_at, updated_at: rule.updated_at }
}

/// Who made a change: an agent's session, on which machine.
#[derive(Clone, Debug)]
pub(crate) struct By {
    pub node: String,
    pub session: String,
    pub who: String,
}

impl By {
    /// A session of this machine.
    pub(crate) fn session(conn: &Connection, id: &str) -> rusqlite::Result<By> {
        let who = conn.query_row("SELECT name FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional()?;
        Ok(By { node: placement::node_id(conn)?, session: id.into(), who: who.unwrap_or_default() })
    }
}

/// Writes the change down, if it did anything.
pub(crate) fn log_in(conn: &Connection, here: &str, by: &By, change: &Change, made: &Made) -> rusqlite::Result<()> {
    match &made.was {
        Some(was) => write_log(conn, here, by, change, was),
        None => Ok(()),
    }
}

/// [`log_in`] for an icon that replaced `was`, set from this machine's own files.
pub(crate) fn log_icon(store: &Store, session: &str, here: &str, label: &str, was: EntryIcon) -> Result<(), String> {
    store.with(|conn| {
        let now = central_icons::read_in(conn, here)?;
        if now == was {
            return Ok(());
        }
        let change = Change::Icon { choice: now.choice, label: label.into(), image: None, asset: now.asset, before: None };
        write_log(conn, here, &By::session(conn, session)?, &change, &Was::Icon { icon: was })
    })
}

fn write_log(conn: &Connection, here: &str, by: &By, change: &Change, was: &Was) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO central_registry_log (workspace_id, node_id, session_id, who, change, before, at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![here, by.node, by.session, by.who, json(change), json(was), now_millis()],
    )?;
    conn.execute(
        "DELETE FROM central_registry_log WHERE workspace_id = ?1 AND id NOT IN
           (SELECT id FROM central_registry_log WHERE workspace_id = ?1 ORDER BY id DESC LIMIT ?2)",
        params![here, KEPT],
    )?;
    Ok(())
}

fn json(what: &impl Serialize) -> String {
    serde_json::to_string(what).unwrap_or_default()
}

/* ── Asked from another machine ───────────────────────────────────────── */

/// What a machine asks for one of its agents.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Asking {
    /// Made by the machine that asks, so asking again is the same request.
    pub id: String,
    pub session_id: String,
    /// The session's name, for the history.
    #[serde(default)]
    pub who: String,
    /// On the way, as every machine knows it; before that, as this one does.
    pub workspace: String,
    pub change: Change,
    /// The agent has full autonomy: nobody is asked.
    #[serde(default)]
    pub auto: bool,
    /// Requests of the same agent this one takes the place of.
    #[serde(default)]
    pub replaces: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum State {
    #[default]
    Pending,
    Applied,
    Rejected,
    /// Not made: what it was about had changed.
    Stale,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Pending => "pending",
            State::Applied => "applied",
            State::Rejected => "rejected",
            State::Stale => "stale",
        }
    }

    fn parse(text: &str) -> State {
        match text {
            "applied" => State::Applied,
            "rejected" => State::Rejected,
            "stale" => State::Stale,
            _ => State::Pending,
        }
    }
}

/// How a request stands, for the machine that made it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Told {
    pub state: State,
    /// The rule it added or changed as it is now, or the one it removed as it was.
    #[serde(default)]
    pub rule: Option<EntryRule>,
    /// It asked for a rule that was already there: `rule`.
    #[serde(default)]
    pub repeated: bool,
    /// For one not made: the text it was about, as it is.
    #[serde(default)]
    pub now: Option<String>,
}

impl Told {
    fn just(state: State) -> Told {
        Told { state, ..Told::default() }
    }

    pub(crate) fn made(made: &Made) -> Told {
        let rule = made.rule.as_ref().map(|done| match done {
            Done::Added(rule) | Done::Repeated(rule) | Done::Edited(rule) | Done::Removed(rule) | Done::Owned(rule) => {
                entry_rule(rule)
            }
        });
        Told { state: State::Applied, rule, repeated: matches!(made.rule, Some(Done::Repeated(_))), now: None }
    }
}

/// The workspace `id` of the list, joined into another or not, as this machine
/// has it; None when `node` has no folder for it.
pub(crate) fn placed_on(conn: &Connection, node: &str, id: &str) -> rusqlite::Result<Option<String>> {
    let id = crate::central_join::now_of(conn, id)?;
    let placed = conn
        .prepare_cached("SELECT 1 FROM central_placements WHERE workspace_id = ?1 AND node_id = ?2")?
        .exists(params![id, node])?;
    if !placed {
        return Ok(None);
    }
    let here = local_id(conn, &id)?;
    let there = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1")?.exists([&here])?;
    Ok(there.then_some(here))
}

/// What came of a request, and the workspace here it changed.
pub struct Proposed {
    pub told: Told,
    pub changed: Option<String>,
}

/// A request from the machine `node`: made now for an agent with full
/// autonomy, else kept until someone decides. The same one again only says how it stands.
pub fn propose(store: &Store, node: &str, asking: Asking) -> Result<Proposed, String> {
    if asking.id.is_empty() || asking.id.len() > 64 || asking.session_id.len() > 64 {
        return Err("forbidden".into());
    }
    let (change, image) = asking.change.received()?;
    let by = By { node: node.into(), session: asking.session_id, who: asking.who.chars().take(200).collect() };
    let done = store.with_tx(|conn| {
        let done: Result<Proposed, Stop> = (|| {
            may_edit(conn).map_err(Stop::Refused)?;
            if let Some((theirs, told)) = recorded(conn, &asking.id)? {
                let own = theirs == node;
                return if own { Ok(Proposed { told, changed: None }) } else { Err(Stop::Refused("forbidden".into())) };
            }
            let Some(here) = placed_on(conn, node, &asking.workspace)? else { return Err(Stop::Refused("forbidden".into())) };
            if let Some(image) = &image {
                central_icons::put(conn, image)?;
            }
            for old in &asking.replaces {
                conn.execute("DELETE FROM central_proposals WHERE id = ?1 AND node_id = ?2 AND state = 'pending'", params![old, node])?;
            }
            let (told, changed) = if asking.auto {
                let made = make_in(conn, &here, &change, node)?;
                log_in(conn, &here, &by, &change, &made)?;
                (Told::made(&made), made.was.is_some().then(|| here.clone()))
            } else {
                still_so(conn, &here, &change)?;
                (Told::just(State::Pending), None)
            };
            let now = now_millis();
            conn.execute(
                "INSERT INTO central_proposals (id, workspace_id, node_id, session_id, who, change, state, answer, created_at, decided_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    asking.id,
                    here,
                    by.node,
                    by.session,
                    by.who,
                    json(&change),
                    told.state.as_str(),
                    json(&told),
                    now,
                    asking.auto.then_some(now)
                ],
            )?;
            sweep(conn, &here)?;
            Ok(Proposed { told, changed })
        })();
        // Dropped whole: a request that came to nothing leaves nothing.
        done.map_err(|stop| if matches!(stop, Stop::Stale) { STALE.to_string() } else { stop.say() })
    });
    match done {
        Ok(done) => Ok(done),
        Err(why) if why == STALE => {
            let now = store.with(|conn| match placed_on(conn, node, &asking.workspace)? {
                Some(here) => says_now(conn, &here, &change),
                None => Ok(None),
            })?;
            Ok(Proposed { told: Told { now, ..Told::just(State::Stale) }, changed: None })
        }
        Err(why) => Err(why),
    }
}

/// The text `change` is about, as it is.
fn says_now(conn: &Connection, here: &str, change: &Change) -> rusqlite::Result<Option<String>> {
    Ok(match change {
        Change::Description { .. } => Some(description_in(conn, here)?),
        Change::RuleEdit { id, .. } | Change::RuleRemove { id, .. } => {
            rules::read(conn, Owner::Workspace(here))?.into_iter().find(|rule| rule.id == *id).map(|rule| rule.body)
        }
        Change::RuleAdd { .. } | Change::Icon { .. } => None,
    })
}

/// `with_tx` undoes what an error leaves half done, and carries only text.
const STALE: &str = "\u{1}stale";

/// That a request that will wait is about what is there now.
fn still_so(conn: &Connection, here: &str, change: &Change) -> Result<(), Stop> {
    // Made and taken back: what would stop it later stops it now.
    conn.execute_batch("SAVEPOINT still_so")?;
    let made = make_in(conn, here, change, "");
    conn.execute_batch("ROLLBACK TO still_so; RELEASE still_so")?;
    made.map(|_| ())
}

/// The machine a request came from and how it stands.
fn recorded(conn: &Connection, id: &str) -> rusqlite::Result<Option<(String, Told)>> {
    conn.prepare_cached("SELECT node_id, state, answer FROM central_proposals WHERE id = ?1")?
        .query_row([id], |row| {
            let state = State::parse(&row.get::<_, String>(1)?);
            let told = row.get::<_, Option<String>>(2)?.and_then(|text| serde_json::from_str::<Told>(&text).ok());
            Ok((row.get(0)?, Told { state, ..told.unwrap_or(Told::just(state)) }))
        })
        .optional()
}

/// Old requests already decided: their machine heard long ago.
fn sweep(conn: &Connection, here: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM central_proposals WHERE workspace_id = ?1 AND state <> 'pending' AND id NOT IN
           (SELECT id FROM central_proposals WHERE workspace_id = ?1 AND state <> 'pending' ORDER BY decided_at DESC LIMIT ?2)",
        params![here, KEPT],
    )?;
    Ok(())
}

/// How the requests a machine still waits on stand.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Synced {
    /// The ones decided.
    #[serde(default)]
    pub decided: Vec<(String, Told)>,
    /// The ones never heard of here: the machine asks again.
    #[serde(default)]
    pub unknown: Vec<String>,
}

/// `node` waits on `waiting` and nothing else: any other of its requests was
/// answered or dropped there.
pub fn sync(store: &Store, node: &str, waiting: &[String]) -> Result<Synced, String> {
    store.with_tx(|conn| {
        let done: rusqlite::Result<Synced> = (|| {
            let pending: Vec<String> = conn
                .prepare("SELECT id FROM central_proposals WHERE node_id = ?1 AND state = 'pending'")?
                .query_map([node], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for id in pending.iter().filter(|id| !waiting.contains(id)) {
                conn.execute("DELETE FROM central_proposals WHERE id = ?1", [id])?;
            }
            let mut synced = Synced::default();
            for id in waiting {
                match recorded(conn, id)?.filter(|(theirs, _)| theirs == node) {
                    None => synced.unknown.push(id.clone()),
                    Some((_, told)) if told.state != State::Pending => synced.decided.push((id.clone(), told)),
                    Some(_) => {}
                }
            }
            Ok(synced)
        })();
        done.map_err(|e| e.to_string())
    })
}

/// What the person decided came to.
pub struct Decided {
    pub told: Told,
    /// The machine that asked.
    pub node: String,
    pub changed: Option<String>,
}

/// The person's word on a request that waits. One already decided stays as it is.
pub fn decide(store: &Store, id: &str, approve: bool) -> Result<Decided, String> {
    store.with_tx(|conn| {
        let done: Result<Decided, Stop> = (|| {
            may_edit(conn).map_err(Stop::Refused)?;
            let row = conn
                .query_row(
                    "SELECT workspace_id, node_id, session_id, who, change FROM central_proposals WHERE id = ?1 AND state = 'pending'",
                    [id],
                    |row| {
                        let by = By { node: row.get(1)?, session: row.get(2)?, who: row.get(3)? };
                        Ok((row.get::<_, String>(0)?, by, row.get::<_, String>(4)?))
                    },
                )
                .optional()?;
            let Some((here, by, change)) = row else {
                return match recorded(conn, id)? {
                    Some((node, told)) => Ok(Decided { told, node, changed: None }),
                    None => Err(Stop::Refused("This request is no longer waiting".into())),
                };
            };
            let (told, changed) = if approve {
                let change: Change =
                    serde_json::from_str(&change).map_err(|_| Stop::Refused("This request can't be read".into()))?;
                match make_in(conn, &here, &change, &by.node) {
                    Ok(made) => {
                        log_in(conn, &here, &by, &change, &made)?;
                        (Told::made(&made), made.was.is_some().then_some(here))
                    }
                    Err(Stop::Db(error)) => return Err(Stop::Db(error)),
                    // The rule it changed is gone, or says something else.
                    Err(_) => (Told::just(State::Stale), None),
                }
            } else {
                (Told::just(State::Rejected), None)
            };
            conn.execute(
                "UPDATE central_proposals SET state = ?2, answer = ?3, decided_at = ?4 WHERE id = ?1",
                params![id, told.state.as_str(), json(&told), now_millis()],
            )?;
            Ok(Decided { told, node: by.node, changed })
        })();
        done.map_err(Stop::say)
    })
}

/* ── The history ──────────────────────────────────────────────────────── */

/// One change an agent made, for the person to read and undo.
#[derive(Clone, Debug, PartialEq)]
pub struct Logged {
    pub id: i64,
    pub change: Change,
    /// The text it replaced: the description, or the rule's words.
    pub before: Option<String>,
    pub node: String,
    pub session: String,
    pub who: String,
    pub at: i64,
    pub undone: bool,
    /// Whether what it left is still there, so it can be taken back.
    pub undoable: bool,
}

struct Kept {
    here: String,
    change: Change,
    was: Was,
    logged: Logged,
}

const LOG_COLUMNS: &str = "id, workspace_id, node_id, session_id, who, change, before, at, undone_at";

fn logged(row: &rusqlite::Row) -> rusqlite::Result<Option<Kept>> {
    let (change, was): (String, String) = (row.get(5)?, row.get(6)?);
    // Written by a later version: not something this one can show or undo.
    let (Ok(change), Ok(was)) = (serde_json::from_str::<Change>(&change), serde_json::from_str::<Was>(&was)) else {
        return Ok(None);
    };
    let before = match &was {
        Was::Description { text } => Some(text.clone()),
        Was::Rule { rule } => Some(rule.text.clone()),
        Was::RuleAdded { .. } | Was::Icon { .. } => None,
    };
    let logged = Logged {
        id: row.get(0)?,
        change: change.clone(),
        before,
        node: row.get(2)?,
        session: row.get(3)?,
        who: row.get(4)?,
        at: row.get(7)?,
        undone: row.get::<_, Option<i64>>(8)?.is_some(),
        undoable: false,
    };
    Ok(Some(Kept { here: row.get(1)?, change, was, logged }))
}

/// The changes agents made to a workspace of this machine's, latest first.
pub fn history(store: &Store, workspace: &str) -> Result<Vec<Logged>, String> {
    store.with(|conn| {
        let all: Vec<Option<Kept>> = conn
            .prepare(&format!("SELECT {LOG_COLUMNS} FROM central_registry_log WHERE workspace_id = ?1 ORDER BY id DESC"))?
            .query_map([workspace], logged)?
            .collect::<rusqlite::Result<_>>()?;
        all.into_iter()
            .flatten()
            .map(|kept| {
                let undoable = !kept.logged.undone && may_edit(conn).is_ok() && left(conn, &kept)?;
                Ok(Logged { undoable, ..kept.logged })
            })
            .collect()
    })
}

/// Whether the workspace still has what the change left in it.
fn left(conn: &Connection, kept: &Kept) -> rusqlite::Result<bool> {
    let here = kept.here.as_str();
    let rules = || rules::read(conn, Owner::Workspace(here));
    Ok(match (&kept.change, &kept.was) {
        (Change::Description { text, .. }, Was::Description { .. }) => description_in(conn, here)? == text.trim(),
        (Change::RuleAdd { text }, Was::RuleAdded { id }) => {
            rules()?.iter().any(|rule| rule.id == *id && rule.body == rules::tidy(text))
        }
        (Change::RuleEdit { id, text, .. }, Was::Rule { .. }) => {
            rules()?.iter().any(|rule| rule.id == *id && rule.body == rules::tidy(text))
        }
        (Change::RuleRemove { .. }, Was::Rule { rule }) => !rules()?.iter().any(|now| now.id == rule.id || now.body == rule.text),
        (Change::Icon { choice, label, asset, .. }, Was::Icon { .. }) => {
            let now = central_icons::read_in(conn, here)?;
            // One that follows a file is the same icon with another image in it.
            now.choice == *choice
                && match Choice::parse(choice) {
                    Choice::Upload => now.asset == *asset,
                    Choice::Repo => now.path == *label,
                    Choice::Auto | Choice::Initials => true,
                }
        }
        _ => false,
    })
}

/// Puts back what a change replaced, while what it left is still there. The workspace it was in.
pub fn undo(store: &Store, id: i64) -> Result<String, String> {
    store.with_tx(|conn| {
        let done: Result<String, Stop> = (|| {
            may_edit(conn).map_err(Stop::Refused)?;
            let kept = conn
                .query_row(&format!("SELECT {LOG_COLUMNS} FROM central_registry_log WHERE id = ?1"), [id], logged)
                .optional()?
                .flatten();
            let Some(kept) = kept else { return Err(Stop::Refused("That change is no longer in the list".into())) };
            if kept.logged.undone {
                return Ok(kept.here);
            }
            if !left(conn, &kept)? {
                return Err(Stop::Refused("It changed again since, so there is nothing to undo".into()));
            }
            let here = kept.here.as_str();
            match &kept.was {
                Was::Description { text } => {
                    conn.execute("UPDATE workspaces SET description = ?2 WHERE id = ?1", params![here, text])?;
                }
                Was::RuleAdded { id } => {
                    conn.execute("DELETE FROM workspace_rules WHERE workspace_id = ?1 AND number = ?2", params![here, id])?;
                }
                Was::Rule { rule } => put_rule(conn, here, &EntryRule { updated_at: now_millis(), ..rule.clone() })?,
                Was::Icon { icon } => central_icons::write_in(conn, here, icon)?,
            }
            conn.execute("UPDATE central_registry_log SET undone_at = ?2 WHERE id = ?1", params![id, now_millis()])?;
            Ok(kept.here)
        })();
        done.map_err(Stop::say)
    })
}

/// The rule as it is said to be, number included.
pub(crate) fn put_rule(conn: &Connection, here: &str, rule: &EntryRule) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO workspace_rules (workspace_id, number, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (workspace_id, number) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at",
        params![here, rule.id, rule.text, rule.created_at, rule.updated_at],
    )?;
    conn.execute("UPDATE workspaces SET rules_made = MAX(rules_made, ?2) WHERE id = ?1", params![here, rule.id])?;
    Ok(())
}

/// `asking` with the workspace as every machine knows it.
pub fn outward(store: &Store, asking: Asking) -> Result<Asking, String> {
    let workspace = store.with(|conn| global_id(conn, &asking.workspace))?;
    Ok(Asking { workspace, ..asking })
}
