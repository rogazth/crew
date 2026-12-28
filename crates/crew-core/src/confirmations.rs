//! A change to the workspace an agent asks for, kept until the user confirms it
//! in the chat.
//!
//! What an agent changes of its own (its description, its memory) is not asked:
//! it is made at once whatever its autonomy, and the only barrier is in code
//! (`rules::typed_by_user`: an entry of the user's is touched only in a turn the
//! user wrote in). The card is for what the workspace says, which every agent
//! that works in it reads. Kinds `Description` and `Memory` stay in the table
//! only for rows an earlier build left pending: [`settle_own`] answers them.
//!
//! Not blocking: the tool that asks answers at once that the change is
//! pending, and the change is made when the user presses the button, against
//! what is there then (`answer` applies it only if the text it was about is
//! still the one the agent saw). Nothing expires: a card the user does not
//! want is discarded with its button, and one a routine left stays where
//! the sidebar can point at it.
//!
//! The card is a `system` line of the agent's transcript with a
//! [`BlockConfirm`]: a model that reads the session, search and every other
//! reader take it as a note, and only the window draws it as a card. The row
//! here is the truth; the block follows it (the row is written first).
//!
//! The agent hears how each one ended at the start of a later turn
//! ([`untold`] and [`told`]), never in the turn that asked.

use crew_protocol::{BlockConfirm, ConfirmKind, ConfirmState, HarnessEvent, NoteKind};
use rusqlite::{params, OptionalExtension};

use crate::caller::Caller;
use crate::central_changes::{Asking, Change, Sent, State, Told};
use crate::central_registry;
use crate::memory;
use crate::prompts::tag;
use crate::rules;
use crate::session;
use crate::store::{now_millis, Store};
use crate::transcript::TranscriptHub;
use crate::workspace_edit;
use crate::workspace_icon::{self, Proposed};

pub const MIGRATION_V58: &str = "
CREATE TABLE IF NOT EXISTS confirmations (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  body       TEXT,
  before     TEXT,
  state      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  told_at    INTEGER
);
CREATE INDEX IF NOT EXISTS confirmations_session_idx ON confirmations (session_id, state);";

/// One answer or one request at a time. An answer reads the row, revalidates
/// and applies, then writes the state: two windows, or a request that
/// replaces the card being answered, must not interleave in between. Not
/// `store.with`: the reads and writes the change makes take that themselves.
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn locked() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// What an agent asks for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Proposal {
    /// The workspace's description, replaced.
    WorkspaceDescription { body: String },
    /// A new rule of the workspace's.
    WorkspaceRuleAdd { body: String },
    /// Rule `id` of the workspace's, reworded.
    WorkspaceRuleEdit { id: i64, body: String },
    /// Rule `id` of the workspace's, dropped.
    WorkspaceRuleRemove { id: i64 },
    /// The workspace's icon, with the image it comes to.
    WorkspaceIcon(Proposed),
}

/// The request as it is stored and shown, whatever it is about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Request {
    pub kind: ConfirmKind,
    pub action: String,
    pub target: Option<String>,
    pub body: Option<String>,
    /// What it would replace, read when the agent asked.
    pub before: Option<String>,
}

/// One confirmation, as the table holds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub id: String,
    pub session_id: String,
    pub request: Request,
    pub state: ConfirmState,
}

/// How a request ended, for the agent that made it.
pub type Outcome = Row;

/// What `ask` did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Asked {
    /// The agent has full autonomy: it was done now. The text says what.
    Applied(String),
    /// It waits on the user. The id is the card's.
    Pending(String),
}

/// What the tool that asked answers while it waits: the only thing the agent
/// sees in the turn that asked.
pub fn pending_answer(kind: ConfirmKind) -> serde_json::Value {
    let note = match kind {
        ConfirmKind::Description | ConfirmKind::WorkspaceDescription | ConfirmKind::WorkspaceIcon => "Not applied yet: the user has a card in the chat to confirm it. Tell them in one line; you will be told what they chose.",
        // What a bot says next is "done, saved" unless it is told plainly that it is not.
        ConfirmKind::Memory | ConfirmKind::WorkspaceRules => "Not saved yet: the user has a card in the chat to confirm it. Tell them in one line; you will be told what they chose.",
    };
    serde_json::json!({ "pending": true, "note": note })
}

fn state_str(state: ConfirmState) -> &'static str {
    match state {
        ConfirmState::Pending => "pending",
        ConfirmState::Applied => "applied",
        ConfirmState::Declined => "declined",
        ConfirmState::Stale => "stale",
        ConfirmState::Replaced => "replaced",
    }
}

fn state_from(raw: &str) -> ConfirmState {
    match raw {
        "applied" => ConfirmState::Applied,
        "declined" => ConfirmState::Declined,
        "stale" => ConfirmState::Stale,
        "replaced" => ConfirmState::Replaced,
        _ => ConfirmState::Pending,
    }
}

fn kind_str(kind: ConfirmKind) -> &'static str {
    match kind {
        ConfirmKind::Description => "description",
        ConfirmKind::Memory => "memory",
        ConfirmKind::WorkspaceDescription => "workspace_description",
        ConfirmKind::WorkspaceRules => "workspace_rules",
        ConfirmKind::WorkspaceIcon => "workspace_icon",
    }
}

fn kind_from(raw: &str) -> ConfirmKind {
    match raw {
        "memory" => ConfirmKind::Memory,
        "workspace_description" => ConfirmKind::WorkspaceDescription,
        "workspace_rules" => ConfirmKind::WorkspaceRules,
        "workspace_icon" => ConfirmKind::WorkspaceIcon,
        _ => ConfirmKind::Description,
    }
}

const COLUMNS: &str = "id, session_id, kind, action, target, body, before, state";

fn row_of(row: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: row.get(0)?,
        session_id: row.get(1)?,
        request: Request {
            kind: kind_from(&row.get::<_, String>(2)?),
            action: row.get(3)?,
            target: row.get(4)?,
            body: row.get(5)?,
            before: row.get(6)?,
        },
        state: state_from(&row.get::<_, String>(7)?),
    })
}

/// The row of one confirmation.
pub fn get(store: &Store, id: &str) -> Result<Option<Row>, String> {
    store.with(|conn| {
        conn.prepare_cached(&format!("SELECT {COLUMNS} FROM confirmations WHERE id = ?1"))?
            .query_row(params![id], row_of)
            .optional()
    })
}

/// The ones of `session_id` that wait on the user, oldest first.
pub fn pending(store: &Store, session_id: &str) -> Result<Vec<Row>, String> {
    store.with(|conn| {
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {COLUMNS} FROM confirmations WHERE session_id = ?1 AND state = 'pending' ORDER BY created_at, rowid"
        ))?;
        let rows = stmt.query_map(params![session_id], row_of)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

/// The cards that wait on the user, as blocks, for a window whose page of the
/// transcript does not reach back to them: it draws them at the foot all the
/// same. Built from the rows, so they are there whatever the page.
pub fn pending_cards(store: &Store, session_id: &str) -> Result<Vec<crew_protocol::Block>, String> {
    Ok(pending(store, session_id)?
        .into_iter()
        .map(|row| {
            let mut block = crate::blocks::new_block(crew_protocol::BlockRole::System, requested_text(&row.request));
            block.kind = Some(NoteKind::Note);
            block.confirm = Some(card(store, row.id, &row.request));
            block
        })
        .collect())
}

/// A request as the window draws it while it waits. An icon's `target` is the copy of the image it proposes.
fn card(store: &Store, id: String, request: &Request) -> BlockConfirm {
    let copy = request.target.as_deref().filter(|_| request.kind == ConfirmKind::WorkspaceIcon);
    BlockConfirm {
        id,
        kind: request.kind,
        action: request.action.clone(),
        target: request.target.clone(),
        body: request.body.clone(),
        before: request.before.clone(),
        image: copy.and_then(|name| workspace_icon::proposed_file(store, name)).map(|path| path.to_string_lossy().into_owned()),
        state: ConfirmState::Pending,
    }
}

/// Drops the copies of proposed icons no card waits on any more.
fn sweep_icons(store: &Store) {
    let waiting = store.with(|conn| {
        conn.prepare_cached(
            "SELECT target FROM confirmations WHERE state = 'pending' AND kind = 'workspace_icon' AND target IS NOT NULL",
        )?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()
    });
    if let Ok(waiting) = waiting {
        workspace_icon::sweep_proposed(store, &waiting);
    }
}

impl Proposal {
    fn request(&self, before: Option<String>) -> Request {
        let workspace = |action: &str, id: Option<i64>, body: Option<&String>| Request {
            kind: ConfirmKind::WorkspaceRules,
            action: action.into(),
            target: id.map(|id| rules::Owner::Workspace("").label(id)),
            body: body.cloned(),
            before: before.clone(),
        };
        match self {
            Proposal::WorkspaceDescription { body } => Request {
                kind: ConfirmKind::WorkspaceDescription,
                action: "set".into(),
                target: None,
                body: Some(body.clone()),
                before,
            },
            Proposal::WorkspaceRuleAdd { body } => workspace("add", None, Some(body)),
            Proposal::WorkspaceRuleEdit { id, body } => workspace("edit", Some(*id), Some(body)),
            Proposal::WorkspaceRuleRemove { id } => workspace("remove", Some(*id), None),
            Proposal::WorkspaceIcon(icon) => Request {
                kind: ConfirmKind::WorkspaceIcon,
                action: icon.choice.as_str().into(),
                target: icon.image.as_ref().map(workspace_icon::Image::file_name),
                body: Some(icon.label.clone()).filter(|label| !label.is_empty()),
                before,
            },
        }
    }

    /// What it replaces, as it is now. A new rule replaces nothing.
    fn current(&self, store: &Store, session_id: &str) -> Result<Option<String>, String> {
        let workspace = || workspace_of(store, session_id);
        match self {
            Proposal::WorkspaceDescription { .. } => Ok(Some(crate::workspace::description(store, &workspace()?)?)),
            Proposal::WorkspaceRuleAdd { .. } => Ok(None),
            Proposal::WorkspaceRuleEdit { id, .. } | Proposal::WorkspaceRuleRemove { id } => Ok(Some(
                crate::workspace_edit::rule(store, &workspace()?, *id)
                    .map_err(|refused| crate::workspace_edit::say(&refused))?
                    .body,
            )),
            Proposal::WorkspaceIcon(_) => Ok(Some(workspace_icon::current(store, &workspace()?)?)),
        }
    }
}

/// The workspace `session_id` works in.
fn workspace_of(store: &Store, session_id: &str) -> Result<String, String> {
    Ok(session::get(store, session_id.to_string())?
        .ok_or_else(|| "This session no longer exists in Crew".to_string())?
        .workspace_id)
}

/// An entry of `session_id`'s memory, or why there is none.
fn entry(store: &Store, session_id: &str, id: i64) -> Result<rules::Rule, rules::Refused> {
    let all = rules::list(store, rules::Owner::Bot(session_id)).unwrap_or_default();
    all.iter()
        .find(|rule| rule.id == id)
        .cloned()
        .ok_or_else(|| rules::Refused::Unknown { id, ids: all.iter().map(|rule| rule.id).collect() })
}

/// An agent asks for a change to the workspace.
///
/// With full autonomy it is made at once; without, a row waits, a card goes in
/// its chat, and the window is told (a banner, and the sidebar's mark). A
/// request for what another one still waiting is about replaces it: the old
/// card says so and the agent is not told, it already asked again.
///
/// On a machine that follows Central, Central makes the change, or keeps the
/// request until the user decides: nothing waits here that it doesn't know of.
pub fn ask(store: &Store, transcripts: &TranscriptHub, caller: &Caller, proposal: Proposal) -> Result<Asked, String> {
    let session = caller.session().ok_or_else(|| "Only an agent's own session asks the user to confirm".to_string())?;
    let central = store.with(central_registry::follows)?.is_some();
    if caller.full_autonomy() && !central {
        return apply_now(store, transcripts, &session.id, &proposal).map(Asked::Applied);
    }
    let before = proposal.current(store, &session.id)?;
    let icon = match &proposal {
        Proposal::WorkspaceIcon(icon) => icon.image.as_ref(),
        _ => None,
    };
    let request = proposal.request(before);
    if caller.full_autonomy() {
        let id = uuid::Uuid::new_v4().to_string();
        let asking = Asking { auto: true, ..asking(store, id, &session.id, &request, icon)? };
        let (told, applied) = store.ask_central(asking)?;
        let applied = applied.ok_or_else(|| not_made(&request, &told))?;
        return workspace_edit::tell(transcripts, &session.id, applied).map(|applied| Asked::Applied(applied.answer));
    }
    request_with(store, transcripts, &session.id, request, icon, central).map(Asked::Pending)
}

/// `request` as Central takes it.
fn asking(
    store: &Store,
    id: String,
    session_id: &str,
    request: &Request,
    icon: Option<&workspace_icon::Image>,
) -> Result<Asking, String> {
    let session =
        session::get(store, session_id.to_string())?.ok_or_else(|| "This session no longer exists in Crew".to_string())?;
    let (text, before) = (request.body.clone().unwrap_or_default(), request.before.clone());
    let rule = || {
        let label = request.target.as_deref();
        label.and_then(|label| rules::Owner::Workspace("").parse(label)).ok_or_else(|| "That rule is no longer there".to_string())
    };
    let change = match (request.kind, request.action.as_str()) {
        (ConfirmKind::WorkspaceDescription, _) => Change::Description { text, before },
        (ConfirmKind::WorkspaceRules, "add") => Change::RuleAdd { text },
        (ConfirmKind::WorkspaceRules, "edit") => Change::RuleEdit { id: rule()?, text, before },
        (ConfirmKind::WorkspaceRules, _) => Change::RuleRemove { id: rule()?, before },
        (ConfirmKind::WorkspaceIcon, choice) => {
            Change::Icon { choice: choice.into(), label: text, image: icon.map(Sent::of), asset: String::new(), before }
        }
        (kind, _) => return Err(format!("{} is not your main computer's to change", kind_str(kind))),
    };
    let (session_id, who, workspace) = (session.id, session.name, session.workspace_id);
    Ok(Asking { id, session_id, who, workspace, change, auto: false, replaces: Vec::new() })
}

/// Why Central made nothing of a request: someone changed the same thing first.
fn not_made(request: &Request, told: &Told) -> String {
    let now = told.now.as_deref().map(|now| format!(" It says now: {}", quoted(Some(now)))).unwrap_or_default();
    format!("Not changed: {} changed on another machine first.{now}", changed(request))
}

/// A change made unattended. What it answers is what the tool says to the agent.
fn apply_now(store: &Store, transcripts: &TranscriptHub, session_id: &str, proposal: &Proposal) -> Result<String, String> {
    match proposal {
        Proposal::WorkspaceDescription { body } => {
            workspace_edit::write_description(store, transcripts, session_id, &workspace_of(store, session_id)?, body)
                .map(|done| done.answer)
        }
        Proposal::WorkspaceRuleAdd { body } => {
            workspace_rule(store, transcripts, session_id, rules::Change::Add { body: body.clone(), origin: rules::Origin::User })
        }
        Proposal::WorkspaceRuleEdit { id, body } => {
            workspace_rule(store, transcripts, session_id, rules::Change::Edit { id: *id, body: body.clone() })
        }
        Proposal::WorkspaceRuleRemove { id } => workspace_rule(store, transcripts, session_id, rules::Change::Remove(*id)),
        Proposal::WorkspaceIcon(icon) => {
            workspace_edit::write_icon(store, transcripts, session_id, &workspace_of(store, session_id)?, icon)
                .map(|done| done.answer)
        }
    }
}

/// What an earlier build left waiting on the user for an agent's own description or memory: those
/// are made at once now, so each is answered as applied (or stale, if what it was about changed
/// since). Run once at startup; a no-op when none is there. The copies of icons whose session went are
/// dropped then too.
pub fn settle_own(store: &Store, transcripts: &TranscriptHub) {
    let ids: Vec<String> = store
        .with(|conn| {
            conn.prepare("SELECT id FROM confirmations WHERE state = 'pending' AND kind IN ('description', 'memory') ORDER BY created_at, rowid")?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .unwrap_or_default();
    for id in ids {
        if let Err(error) = answer(store, transcripts, &id, true) {
            tracing::warn!(confirm_id = %id, error = %crate::trace::error_text(&error), "confirmations.settle_failed");
        }
    }
    let _guard = locked();
    sweep_icons(store);
}

fn workspace_rule(store: &Store, transcripts: &TranscriptHub, session_id: &str, change: rules::Change) -> Result<String, String> {
    workspace_edit::write_rule(store, transcripts, session_id, &workspace_of(store, session_id)?, change).map(|done| done.answer)
}

/// The part of `ask` that does not depend on what is asked: the row, the
/// replacement, the card and the announcement. Returns the card's id.
pub fn request(store: &Store, transcripts: &TranscriptHub, session_id: &str, request: Request) -> Result<String, String> {
    request_with(store, transcripts, session_id, request, None, false)
}

/// [`request`], with the image of an icon, copied before anything says it waits. For `central`, it waits there too
/// before anyone hears of it: with Central off there is no card nobody could press.
fn request_with(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    request: Request,
    icon: Option<&workspace_icon::Image>,
    central: bool,
) -> Result<String, String> {
    let mut guard = locked();
    if let Some(icon) = icon {
        workspace_icon::keep_proposed(store, icon)?;
    }
    // The same thing asked again while it waits is the card already there: its id comes back.
    if let Some(same) = pending(store, session_id)?.into_iter().find(|row| row.request == request) {
        return Ok(same.id);
    }
    let id = uuid::Uuid::new_v4().to_string();
    // An `add` is a new thing every time and never takes another's place.
    let replaced: Vec<Row> = if request.action == "add" {
        Vec::new()
    } else {
        pending(store, session_id)?
            .into_iter()
            .filter(|row| {
                let same = row.request.target == request.target || request.kind == ConfirmKind::WorkspaceIcon;
                row.request.kind == request.kind && row.request.action != "add" && same
            })
            .collect()
    };
    let insert = |conn: &rusqlite::Connection| {
        conn.execute(
            "INSERT INTO confirmations (id, session_id, kind, action, target, body, before, state, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8)",
            params![
                id,
                session_id,
                kind_str(request.kind),
                request.action,
                request.target,
                request.body,
                request.before,
                now_millis()
            ],
        )
    };
    if central {
        store.with(insert)?;
        // Not held while Central answers: what it decides of others comes in meanwhile.
        drop(guard);
        let replaces = replaced.iter().map(|old| old.id.clone()).collect();
        let told = asking(store, id.clone(), session_id, &request, icon)
            .and_then(|asking| store.ask_central(Asking { replaces, ..asking }))
            .and_then(|(told, _)| if told.state == State::Stale { Err(not_made(&request, &told)) } else { Ok(told) });
        guard = locked();
        if let Err(why) = told {
            store.with(|conn| conn.execute("DELETE FROM confirmations WHERE id = ?1", [&id]))?;
            sweep_icons(store);
            return Err(why);
        }
    }
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        for old in &replaced {
            tx.execute(
                "UPDATE confirmations SET state = 'replaced', decided_at = ?2, told_at = ?2 WHERE id = ?1 AND state = 'pending'",
                params![old.id, now_millis()],
            )?;
        }
        if !central {
            insert(&tx)?;
        }
        tx.commit()
    })?;
    sweep_icons(store);
    drop(guard);
    for old in replaced {
        let state = ConfirmState::Replaced;
        transcripts.apply(
            session_id,
            HarnessEvent::ConfirmResolved { confirm_id: old.id.clone(), state, text: resolved_text(&old.request, state) },
        );
    }
    let card = card(store, id.clone(), &request);
    transcripts.apply(
        session_id,
        HarnessEvent::SystemMessage {
            text: requested_text(&request),
            letter_id: None,
            kind: Some(NoteKind::Note),
            confirm: Some(card),
        },
    );
    // The sidebar's mark and the banner. The banner names the bot already, so the
    // text is only what it wants.
    store.session_changed(session_id);
    store.user_asked(session_id, session_id, "confirm", &banner(&request));
    Ok(id)
}

/// The user's answer to a card. Only one that still waits is acted on: an
/// answer to one already settled (a double click, a second window) changes
/// nothing and comes back with the state it has, and the card is told again so
/// a window that missed it catches up.
pub fn answer(store: &Store, transcripts: &TranscriptHub, id: &str, apply: bool) -> Result<ConfirmState, String> {
    decide(store, transcripts, None, id, apply)
}

/// [`answer`] for a window: the card must be in the session it says it answers in.
pub fn answer_in(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    id: &str,
    apply: bool,
) -> Result<ConfirmState, String> {
    decide(store, transcripts, Some(session_id), id, apply)
}

fn decide(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: Option<&str>,
    id: &str,
    apply: bool,
) -> Result<ConfirmState, String> {
    let _one_at_a_time = locked();
    let row = get(store, id)?.ok_or_else(|| "That confirmation no longer exists".to_string())?;
    if session_id.is_some_and(|session| session != row.session_id) {
        return Err("That confirmation is not in this session".to_string());
    }
    if row.state != ConfirmState::Pending {
        resolve_card(transcripts, &row, row.state);
        return Ok(row.state);
    }
    if apply && shared(row.request.kind) {
        if let Some(central) = store.with(central_registry::follows)? {
            return Err(format!("{central} keeps what your computers share. Approve this while {central} is on."));
        }
    }
    let (state, made) = if !apply { (ConfirmState::Declined, None) } else { revalidate_and_apply(store, &row)? };
    settle(store, transcripts, &row, state, made)
}

/// Whether a request of this kind is about what every machine shares.
fn shared(kind: ConfirmKind) -> bool {
    matches!(kind, ConfirmKind::WorkspaceDescription | ConfirmKind::WorkspaceRules | ConfirmKind::WorkspaceIcon)
}

/// The requests that wait on the user, for a machine that follows Central to ask how they stand there.
pub fn waiting(store: &Store) -> Result<Vec<String>, String> {
    store.with(|conn| {
        conn.prepare(
            "SELECT id FROM confirmations WHERE state = 'pending'
             AND kind IN ('workspace_description', 'workspace_rules', 'workspace_icon') ORDER BY created_at, rowid",
        )?
        .query_map([], |row| row.get(0))?
        .collect()
    })
}

/// A request that waits, to be asked of Central again: it has none of that name. None when it no longer can be, and
/// then it is answered so.
pub fn again(store: &Store, transcripts: &TranscriptHub, id: &str) -> Result<Option<Asking>, String> {
    let Some(row) = get(store, id)?.filter(|row| row.state == ConfirmState::Pending) else { return Ok(None) };
    match kept_icon(store, &row) {
        Ok(icon) => asking(store, row.id.clone(), &row.session_id, &row.request, icon.as_ref()).map(Some),
        Err(()) => {
            let _one_at_a_time = locked();
            settle(store, transcripts, &row, ConfirmState::Stale, None).map(|_| None)
        }
    }
}

/// The image a waiting request proposes; an error when its copy is gone.
fn kept_icon(store: &Store, row: &Row) -> Result<Option<workspace_icon::Image>, ()> {
    match row.request.target.as_deref().filter(|_| row.request.kind == ConfirmKind::WorkspaceIcon) {
        Some(name) => workspace_icon::read_proposed(store, name).map(Some).ok_or(()),
        None => Ok(None),
    }
}

/// What Central says became of a request of this machine's.
pub fn hear(store: &Store, transcripts: &TranscriptHub, id: &str, told: &Told) -> Result<(), String> {
    let _one_at_a_time = locked();
    let Some(row) = get(store, id)?.filter(|row| row.state == ConfirmState::Pending) else { return Ok(()) };
    let (state, made) = match told.state {
        State::Pending => return Ok(()),
        State::Rejected => (ConfirmState::Declined, None),
        State::Stale => (ConfirmState::Stale, None),
        State::Applied => {
            // Without its copy an icon comes with the list, a moment later.
            let made = match kept_icon(store, &row) {
                Ok(icon) => {
                    let asking = asking(store, row.id.clone(), &row.session_id, &row.request, icon.as_ref())?;
                    let applied = workspace_edit::mirror(store, &row.session_id, &asking.workspace, &asking.change, told)?;
                    Some(applied.label).filter(|_| row.request.action == "add")
                }
                Err(()) => None,
            };
            (ConfirmState::Applied, made)
        }
    };
    settle(store, transcripts, &row, state, made).map(|_| ())
}

/// Writes down how `row` ended, and tells who shows it. Under [`LOCK`].
fn settle(
    store: &Store,
    transcripts: &TranscriptHub,
    row: &Row,
    state: ConfirmState,
    made: Option<String>,
) -> Result<ConfirmState, String> {
    let id = row.id.as_str();
    // The row first: it is the truth, and the card follows it. A new entry
    // keeps the id it was given, which is what the agent is told later.
    let changed = store.with(|conn| {
        conn.execute(
            "UPDATE confirmations SET state = ?2, decided_at = ?3, target = COALESCE(?4, target) WHERE id = ?1 AND state = 'pending'",
            params![id, state_str(state), now_millis(), made],
        )
    })?;
    if changed == 0 {
        // Another window answered between the read and the write.
        return Ok(get(store, id)?.map(|row| row.state).unwrap_or(state));
    }
    if row.request.kind == ConfirmKind::WorkspaceIcon {
        sweep_icons(store);
    }
    resolve_card(transcripts, row, state);
    // What was applied is not told again as a change: `set_description` and `memory::apply`
    // move what the agent has seen (`prompt_state::absorb_*`), and it hears the outcome as a
    // `<confirmation>` instead.
    store.session_changed(&row.session_id);
    Ok(state)
}

fn resolve_card(transcripts: &TranscriptHub, row: &Row, state: ConfirmState) {
    transcripts.apply(
        &row.session_id,
        HarnessEvent::ConfirmResolved { confirm_id: row.id.clone(), state, text: resolved_text(&row.request, state) },
    );
}

/// Makes the change if what it is about is still what the agent saw. The
/// second is the label a new memory entry was given.
fn revalidate_and_apply(store: &Store, row: &Row) -> Result<(ConfirmState, Option<String>), String> {
    let body = row.request.body.clone().unwrap_or_default();
    match (row.request.kind, row.request.action.as_str()) {
        (ConfirmKind::Description, "set") => {
            let now = session::get(store, row.session_id.clone())?
                .ok_or_else(|| "The session this was asked in no longer exists".to_string())?
                .description;
            if Some(&now) != row.request.before.as_ref() {
                return Ok((ConfirmState::Stale, None));
            }
            set_description(store, &row.session_id, &body)?;
            Ok((ConfirmState::Applied, None))
        }
        (ConfirmKind::Memory, "add") => {
            let done = memory::apply(store, &row.session_id, rules::Change::Add { body, origin: rules::Origin::User })?;
            Ok((ConfirmState::Applied, Some(done.label)))
        }
        (ConfirmKind::Memory, action @ ("edit" | "remove")) => {
            let Some(id) = row.request.target.as_deref().and_then(rules::parse_label) else {
                return Ok((ConfirmState::Stale, None));
            };
            // Still the entry the agent saw, word for word: the user may have
            // changed it, or taken it out, in the window since.
            match entry(store, &row.session_id, id) {
                Ok(now) if Some(&now.body) == row.request.before.as_ref() => {}
                _ => return Ok((ConfirmState::Stale, None)),
            }
            let change = if action == "edit" { rules::Change::Edit { id, body } } else { rules::Change::Remove(id) };
            memory::apply(store, &row.session_id, change)?;
            Ok((ConfirmState::Applied, None))
        }
        (ConfirmKind::WorkspaceDescription, "set") => {
            // Compared with what is there and made in one transaction: the window may write meanwhile.
            let workspace = workspace_of(store, &row.session_id)?;
            let before = row.request.before.clone().unwrap_or_default();
            Ok(match workspace_edit::apply_description(store, &row.session_id, &workspace, &body, Some(&before))? {
                workspace_edit::Wrote::Applied(_) => (ConfirmState::Applied, None),
                workspace_edit::Wrote::Stale => (ConfirmState::Stale, None),
            })
        }
        (ConfirmKind::WorkspaceRules, "add") => {
            let workspace = workspace_of(store, &row.session_id)?;
            let change = rules::Change::Add { body, origin: rules::Origin::User };
            Ok(match workspace_edit::apply_rule(store, &row.session_id, &workspace, change, None)? {
                workspace_edit::Wrote::Applied(done) => (ConfirmState::Applied, Some(done.label)),
                workspace_edit::Wrote::Stale => (ConfirmState::Stale, None),
            })
        }
        (ConfirmKind::WorkspaceRules, action @ ("edit" | "remove")) => {
            let Some(id) = row.request.target.as_deref().and_then(|label| rules::Owner::Workspace("").parse(label)) else {
                return Ok((ConfirmState::Stale, None));
            };
            let workspace = workspace_of(store, &row.session_id)?;
            // Still the rule the agent saw, word for word, checked where it is made.
            let change = if action == "edit" { rules::Change::Edit { id, body } } else { rules::Change::Remove(id) };
            let before = row.request.before.clone().unwrap_or_default();
            Ok(match workspace_edit::apply_rule(store, &row.session_id, &workspace, change, Some(&before))? {
                workspace_edit::Wrote::Applied(_) => (ConfirmState::Applied, None),
                workspace_edit::Wrote::Stale => (ConfirmState::Stale, None),
            })
        }
        (ConfirmKind::WorkspaceIcon, action) => {
            // Without the copy there is no saying what the user saw.
            let Ok(image) = kept_icon(store, row) else { return Ok((ConfirmState::Stale, None)) };
            let icon = Proposed { choice: workspace_icon::Choice::parse(action), label: body, image };
            let workspace = workspace_of(store, &row.session_id)?;
            Ok(match workspace_edit::apply_icon(store, &row.session_id, &workspace, &icon, row.request.before.as_deref())? {
                workspace_edit::Wrote::Applied(_) => (ConfirmState::Applied, None),
                workspace_edit::Wrote::Stale => (ConfirmState::Stale, None),
            })
        }
        (kind, action) => Err(format!("Confirming {action} on {} is not available", kind_str(kind))),
    }
}

/// Replaces a session's description and tells the windows holding the row it loaded.
pub fn set_description(store: &Store, session_id: &str, body: &str) -> Result<(), String> {
    let now = session::get(store, session_id.to_string())?.ok_or_else(|| "This session no longer exists in Crew".to_string())?;
    session::update(
        store,
        now.id.clone(),
        now.name.clone(),
        now.provider.clone(),
        now.model.clone(),
        body.to_string(),
        now.notifications,
        now.autonomy.clone(),
    )?;
    // The window's sheet and lists hold the row they loaded; this is what tells
    // them, on whichever machine the daemon runs, that it changed.
    store.session_changed(session_id);
    // The agent wrote it, or the user confirmed what it asked for, and the outcome tells it: it is
    // not told again as a change of its instructions (`prompt_state`).
    crate::prompt_state::absorb_description(store, session_id, body);
    Ok(())
}

/// The ones that ended without the agent having heard: applied, declined or
/// stale, never `replaced` (it asked again) and never one still waiting.
pub fn untold(store: &Store, session_id: &str) -> Vec<Outcome> {
    store
        .with(|conn| {
            let mut stmt = conn.prepare_cached(&format!(
                "SELECT {COLUMNS} FROM confirmations
                  WHERE session_id = ?1 AND state IN ('applied', 'declined', 'stale') AND told_at IS NULL
                  ORDER BY decided_at, rowid"
            ))?;
            let rows = stmt.query_map(params![session_id], row_of)?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
        .unwrap_or_default()
}

/// The agent was told these.
pub fn told(store: &Store, ids: &[String]) {
    let now = now_millis();
    let _ = store.with(|conn| {
        for id in ids {
            conn.execute("UPDATE confirmations SET told_at = ?2 WHERE id = ?1 AND told_at IS NULL", params![id, now])?;
        }
        Ok(())
    });
}

/// What the agent reads at the start of a turn about how each one ended: one
/// `<confirmation>` per outcome. The quoted text goes through `tag::body`, so
/// what was asked cannot end the note early.
pub fn render(outcomes: &[Outcome]) -> String {
    outcomes
        .iter()
        .map(|outcome| {
            let kind = kind_str(outcome.request.kind);
            let (name, line) = match (outcome.state, outcome.request.kind) {
                (ConfirmState::Applied, ConfirmKind::Description) => {
                    ("applied", "The user confirmed your new description. It is in place.".to_string())
                }
                (ConfirmState::Applied, ConfirmKind::Memory) => {
                    let done = match (outcome.request.action.as_str(), outcome.request.target.as_deref()) {
                        ("add", Some(id)) => format!("It is saved as {id}."),
                        _ => "It is done.".to_string(),
                    };
                    ("applied", format!("The user confirmed {}. {done}", asked(&outcome.request)))
                }
                (ConfirmState::Applied, ConfirmKind::WorkspaceDescription) => (
                    "applied",
                    "The user confirmed the new workspace description. It is in place for everyone who works here.".to_string(),
                ),
                (ConfirmState::Applied, ConfirmKind::WorkspaceRules) => {
                    let done = match (outcome.request.action.as_str(), outcome.request.target.as_deref()) {
                        ("add", Some(id)) => format!("It is saved as {id} in the workspace's rules."),
                        _ => "It is done.".to_string(),
                    };
                    ("applied", format!("The user confirmed {}. {done}", asked(&outcome.request)))
                }
                (ConfirmState::Applied, ConfirmKind::WorkspaceIcon) => {
                    ("applied", "The user confirmed the workspace's new icon. It is in place.".to_string())
                }
                (ConfirmState::Stale, _) => (
                    "stale",
                    format!(
                        "Not applied: {} changed before the user answered. Ask again only if it still matters.",
                        changed(&outcome.request)
                    ),
                ),
                (_, _) => (
                    "declined",
                    format!("The user declined {}. Don't ask again unless they bring it up.", asked(&outcome.request)),
                ),
            };
            tag::block(tag::CONFIRMATION, &[("kind", kind), ("outcome", name)], &tag::body(&line))
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// What was asked, as a phrase that follows "the user declined".
fn asked(request: &Request) -> String {
    match (request.kind, request.action.as_str()) {
        (ConfirmKind::Description, _) => format!("your new description: {}", quoted(request.body.as_deref())),
        (ConfirmKind::Memory, "add") => format!("saving to your memory: {}", quoted(request.body.as_deref())),
        (ConfirmKind::Memory, "edit") => format!("changing {}", request.target.as_deref().unwrap_or("a memory entry")),
        (ConfirmKind::Memory, _) => {
            format!("removing {} from your memory", request.target.as_deref().unwrap_or("a memory entry"))
        }
        (ConfirmKind::WorkspaceDescription, _) => {
            format!("the new workspace description: {}", quoted(request.body.as_deref()))
        }
        (ConfirmKind::WorkspaceRules, "add") => format!("saving to the workspace's rules: {}", quoted(request.body.as_deref())),
        (ConfirmKind::WorkspaceRules, "edit") => {
            format!("changing {}", request.target.as_deref().unwrap_or("a workspace rule"))
        }
        (ConfirmKind::WorkspaceRules, _) => {
            format!("removing {} from the workspace's rules", request.target.as_deref().unwrap_or("a workspace rule"))
        }
        (ConfirmKind::WorkspaceIcon, _) => format!("changing the workspace's icon to {}", icon_named(request)),
    }
}

/// What a stale request found different.
fn changed(request: &Request) -> String {
    match request.kind {
        ConfirmKind::Description => "your description".into(),
        ConfirmKind::Memory => request.target.clone().unwrap_or_else(|| "your memory".into()),
        ConfirmKind::WorkspaceDescription => "the workspace's description".into(),
        ConfirmKind::WorkspaceRules => request.target.clone().unwrap_or_else(|| "the workspace's rules".into()),
        ConfirmKind::WorkspaceIcon => "the workspace's icon".into(),
    }
}

/// The icon asked for, in words.
fn icon_named(request: &Request) -> String {
    match (request.action.as_str(), request.body.as_deref()) {
        ("auto", Some(label)) => format!("the best image in it ({label})"),
        (_, Some(label)) => label.into(),
        _ => "its initials".into(),
    }
}

pub(crate) fn quoted(text: Option<&str>) -> String {
    let text = text.unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = text.chars().take(240).collect();
    if clipped.chars().count() < text.chars().count() {
        format!("\"{clipped}…\"")
    } else {
        format!("\"{clipped}\"")
    }
}

/// The line a model that reads the session sees while the card waits.
fn requested_text(request: &Request) -> String {
    let what = match (request.kind, request.action.as_str()) {
        (ConfirmKind::Description, _) => format!("change its description to {}", quoted(request.body.as_deref())),
        (ConfirmKind::Memory, "add") => format!("save to memory: {}", quoted(request.body.as_deref())),
        (ConfirmKind::Memory, "edit") => {
            format!("change {} to {}", request.target.as_deref().unwrap_or("a memory entry"), quoted(request.body.as_deref()))
        }
        (ConfirmKind::Memory, _) => {
            format!("remove {} from memory", request.target.as_deref().unwrap_or("a memory entry"))
        }
        (ConfirmKind::WorkspaceDescription, _) => {
            format!("change the workspace's description to {}", quoted(request.body.as_deref()))
        }
        (ConfirmKind::WorkspaceRules, "add") => format!("save for the whole workspace: {}", quoted(request.body.as_deref())),
        (ConfirmKind::WorkspaceRules, "edit") => {
            format!("change workspace rule {} to {}", request.target.as_deref().unwrap_or("?"), quoted(request.body.as_deref()))
        }
        (ConfirmKind::WorkspaceRules, _) => format!("remove workspace rule {}", request.target.as_deref().unwrap_or("?")),
        (ConfirmKind::WorkspaceIcon, _) => format!("change the workspace's icon to {}", icon_named(request)),
    };
    format!("Waiting for the user to confirm: {what}")
}

/// The line a model that reads the session sees once the card is settled.
fn resolved_text(request: &Request, state: ConfirmState) -> String {
    let body = quoted(request.body.as_deref());
    match state {
        ConfirmState::Pending => requested_text(request),
        ConfirmState::Applied => match (request.kind, request.action.as_str()) {
            (ConfirmKind::Description, _) => format!("Description changed: {body}"),
            (ConfirmKind::Memory, "add") => format!("Saved to memory: {body}"),
            (ConfirmKind::Memory, "edit") => format!("Memory changed: {body}"),
            (ConfirmKind::Memory, _) => format!("Removed from memory: {}", quoted(request.before.as_deref())),
            (ConfirmKind::WorkspaceDescription, _) => format!("Workspace description changed: {body}"),
            (ConfirmKind::WorkspaceRules, "add") => format!("Saved for the whole workspace: {body}"),
            (ConfirmKind::WorkspaceRules, "edit") => format!("Workspace rule changed: {body}"),
            (ConfirmKind::WorkspaceRules, _) => {
                format!("Removed from the workspace rules: {}", quoted(request.before.as_deref()))
            }
            (ConfirmKind::WorkspaceIcon, _) => "Workspace icon changed".into(),
        },
        ConfirmState::Declined => {
            let what = requested_text(request);
            format!("The user declined: {}", what.trim_start_matches("Waiting for the user to confirm: "))
        }
        ConfirmState::Stale => "Not applied: it changed before the user answered.".into(),
        ConfirmState::Replaced => "Replaced by a newer request.".into(),
    }
}

/// What the banner says (the bot's name is its title).
fn banner(request: &Request) -> String {
    match (request.kind, request.action.as_str()) {
        (ConfirmKind::Description, _) => "Wants to change its description".into(),
        (ConfirmKind::Memory, "add") => "Wants to remember something".into(),
        (ConfirmKind::Memory, "edit") => "Wants to change a memory".into(),
        (ConfirmKind::Memory, _) => "Wants to forget something".into(),
        (ConfirmKind::WorkspaceDescription, _) => "Wants to change the workspace's description".into(),
        (ConfirmKind::WorkspaceRules, "add") => "Wants to save a rule for the whole workspace".into(),
        (ConfirmKind::WorkspaceRules, "edit") => "Wants to change a workspace rule".into(),
        (ConfirmKind::WorkspaceRules, _) => "Wants to remove a workspace rule".into(),
        (ConfirmKind::WorkspaceIcon, _) => "Wants to change the workspace's icon".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crew_protocol::Block;

    struct World {
        store: Store,
        transcripts: TranscriptHub,
        bot: session::Session,
    }

    fn world(autonomy: &str) -> World {
        let dir = crate::test_dir::root().join(format!("crew-confirm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace").id;
        crate::workspace::set_description(&store, &workspace, "You keep the notes.").expect("description");
        let bot = session::create(
            &store,
            workspace,
            "bot".into(),
            "Home".into(),
            "claude".into(),
            "claude-opus-5-5".into(),
            "You keep the notes.".into(),
            autonomy.into(),
        )
        .expect("bot");
        let transcripts = TranscriptHub::new(store.clone());
        World { store, transcripts, bot }
    }

    impl World {
        fn caller(&self) -> Caller {
            Caller::from_session(session::get(&self.store, self.bot.id.clone()).unwrap().unwrap())
        }

        fn ask(&self, body: &str) -> Asked {
            ask(&self.store, &self.transcripts, &self.caller(), Proposal::WorkspaceDescription { body: body.into() })
                .expect("ask")
        }

        fn description(&self) -> String {
            crate::workspace::description(&self.store, &self.bot.workspace_id).unwrap()
        }

        fn cards(&self) -> Vec<Block> {
            self.transcripts.window(&self.bot.id, None, None).blocks.into_iter().filter(|block| block.confirm.is_some()).collect()
        }

        fn pending_id(&self) -> String {
            match self.ask("A new description.") {
                Asked::Pending(id) => id,
                other => panic!("{other:?}"),
            }
        }
    }

    fn memory_add(body: &str) -> Request {
        Request { kind: ConfirmKind::Memory, action: "add".into(), target: None, body: Some(body.into()), before: None }
    }

    #[test]
    fn a_change_without_full_waits_for_the_user() {
        let w = world("auto");
        let Asked::Pending(id) = w.ask("You keep the release notes.") else { panic!("it applied") };
        // Nothing moved.
        assert_eq!(w.description(), "You keep the notes.");
        let row = get(&w.store, &id).unwrap().expect("row");
        assert_eq!(row.state, ConfirmState::Pending);
        assert_eq!(row.request.before.as_deref(), Some("You keep the notes."));
        assert_eq!(pending(&w.store, &w.bot.id).unwrap().len(), 1);
        // One card, a note to everyone who reads the session.
        let cards = w.cards();
        assert_eq!(cards.len(), 1);
        let card = cards[0].confirm.as_ref().unwrap();
        assert_eq!(
            (card.id.as_str(), card.state, card.kind),
            (id.as_str(), ConfirmState::Pending, ConfirmKind::WorkspaceDescription)
        );
        assert_eq!(cards[0].kind, Some(NoteKind::Note));
        assert!(cards[0].text.starts_with("Waiting for the user to confirm: "), "{}", cards[0].text);
        // The sidebar's mark.
        assert_eq!(session::get(&w.store, w.bot.id.clone()).unwrap().unwrap().pending_confirms, 1);
    }

    #[test]
    fn confirming_applies_against_what_is_there_now() {
        let w = world("auto");
        let Asked::Pending(id) = w.ask("You keep the release notes.") else { panic!() };
        assert_eq!(answer(&w.store, &w.transcripts, &id, true).unwrap(), ConfirmState::Applied);
        assert_eq!(w.description(), "You keep the release notes.");
        assert_eq!(w.cards()[0].confirm.as_ref().unwrap().state, ConfirmState::Applied);
        assert!(w.cards()[0].text.starts_with("Workspace description changed"), "{}", w.cards()[0].text);

        // The user edits it in the window between the ask and the answer.
        let Asked::Pending(id) = w.ask("You keep the changelog.") else { panic!() };
        crate::workspace::set_description(&w.store, &w.bot.workspace_id, "Mine now.").unwrap();
        assert_eq!(answer(&w.store, &w.transcripts, &id, true).unwrap(), ConfirmState::Stale);
        assert_eq!(w.description(), "Mine now.", "a stale one touches nothing");
        assert!(w.cards().last().unwrap().text.starts_with("Not applied"), "{}", w.cards().last().unwrap().text);
    }

    #[test]
    fn declining_changes_nothing() {
        let w = world("auto");
        let id = w.pending_id();
        assert_eq!(answer(&w.store, &w.transcripts, &id, false).unwrap(), ConfirmState::Declined);
        assert_eq!(w.description(), "You keep the notes.");
        let card = &w.cards()[0];
        assert_eq!(card.confirm.as_ref().unwrap().state, ConfirmState::Declined);
        assert!(card.text.starts_with("The user declined: "), "{}", card.text);
        assert_eq!(session::get(&w.store, w.bot.id.clone()).unwrap().unwrap().pending_confirms, 0);
    }

    #[test]
    fn full_autonomy_applies_at_once_and_shows_no_card() {
        let w = world("full");
        let Asked::Applied(text) = w.ask("You keep the release notes.") else { panic!("it waited") };
        assert_eq!(text, "Workspace description changed");
        assert_eq!(w.description(), "You keep the release notes.");
        assert!(pending(&w.store, &w.bot.id).unwrap().is_empty());
        assert!(w.cards().is_empty());
    }

    #[test]
    fn a_new_request_replaces_the_pending_one_and_two_adds_both_wait() {
        let w = world("auto");
        let first = w.pending_id();
        let Asked::Pending(second) = w.ask("A different description.") else { panic!() };
        assert_ne!(first, second);
        assert_eq!(get(&w.store, &first).unwrap().unwrap().state, ConfirmState::Replaced);
        assert_eq!(pending(&w.store, &w.bot.id).unwrap().iter().map(|row| row.id.clone()).collect::<Vec<_>>(), [second.clone()]);
        let cards = w.cards();
        assert_eq!(cards[0].confirm.as_ref().unwrap().state, ConfirmState::Replaced);
        assert_eq!(cards[1].confirm.as_ref().unwrap().state, ConfirmState::Pending);
        // The agent asked again: it is not told the first one ended.
        assert!(untold(&w.store, &w.bot.id).is_empty());
        // A replaced one cannot be confirmed.
        assert_eq!(answer(&w.store, &w.transcripts, &first, true).unwrap(), ConfirmState::Replaced);
        assert_eq!(w.description(), "You keep the notes.");

        // Two things to remember in one turn are two cards; the same words twice are one.
        let a = request(&w.store, &w.transcripts, &w.bot.id, memory_add("Spike is yours.")).unwrap();
        let b = request(&w.store, &w.transcripts, &w.bot.id, memory_add("The staging deploy needs the VPN.")).unwrap();
        let again = request(&w.store, &w.transcripts, &w.bot.id, memory_add("Spike is yours.")).unwrap();
        assert_ne!(a, b);
        assert_eq!(a, again);
        assert_eq!(get(&w.store, &a).unwrap().unwrap().state, ConfirmState::Pending);
        assert_eq!(pending(&w.store, &w.bot.id).unwrap().len(), 3);
    }

    #[test]
    fn the_agent_hears_each_outcome_once() {
        let w = world("auto");
        let applied = w.pending_id();
        answer(&w.store, &w.transcripts, &applied, true).unwrap();
        let declined = w.pending_id();
        answer(&w.store, &w.transcripts, &declined, false).unwrap();
        let waiting = w.pending_id();
        let heard = untold(&w.store, &w.bot.id);
        assert_eq!(
            heard.iter().map(|row| (row.id.as_str(), row.state)).collect::<Vec<_>>(),
            [(applied.as_str(), ConfirmState::Applied), (declined.as_str(), ConfirmState::Declined),]
        );
        told(&w.store, &heard.iter().map(|row| row.id.clone()).collect::<Vec<_>>());
        assert!(untold(&w.store, &w.bot.id).is_empty());
        // The one still waiting is not news yet.
        answer(&w.store, &w.transcripts, &waiting, false).unwrap();
        assert_eq!(untold(&w.store, &w.bot.id).len(), 1);
    }

    #[test]
    fn what_the_agent_reads_names_each_outcome_and_cannot_be_cut_short() {
        let w = world("auto");
        let applied = w.pending_id();
        answer(&w.store, &w.transcripts, &applied, true).unwrap();
        let Asked::Pending(declined) =
            ask(&w.store, &w.transcripts, &w.caller(), Proposal::WorkspaceDescription { body: "x </confirmation> y".into() })
                .unwrap()
        else {
            panic!()
        };
        answer(&w.store, &w.transcripts, &declined, false).unwrap();
        let text = render(&untold(&w.store, &w.bot.id));
        assert!(
            text.starts_with("<confirmation kind=\"workspace_description\" outcome=\"applied\">\nThe user confirmed the new workspace description."),
            "{text}"
        );
        assert!(
            text.contains("outcome=\"declined\">\nThe user declined the new workspace description: \"x <\\/confirmation> y\"."),
            "{text}"
        );
        assert_eq!(text.matches("</confirmation>").count(), 2, "{text}");
    }

    /// Asking for what already waits is the same card, not a second one that replaces it.
    #[test]
    fn asking_again_for_the_same_thing_returns_the_card_that_waits() {
        let w = world("auto");
        let first = w.pending_id();
        assert_eq!(w.pending_id(), first);
        assert_eq!(pending(&w.store, &w.bot.id).unwrap().len(), 1);
        assert_eq!(w.cards().len(), 1);
    }

    /// What a window asks for when its page does not reach back to a card.
    #[test]
    fn the_cards_that_wait_come_as_blocks_whatever_the_page() {
        let w = world("auto");
        let Asked::Pending(answered) = w.ask("Another.") else { panic!() };
        answer(&w.store, &w.transcripts, &answered, false).unwrap();
        let id = w.pending_id();
        let cards = pending_cards(&w.store, &w.bot.id).unwrap();
        assert_eq!(cards.len(), 1, "{cards:?}");
        let card = cards[0].confirm.as_ref().unwrap();
        assert_eq!((card.id.as_str(), card.state), (id.as_str(), ConfirmState::Pending));
        assert_ne!(card.id, answered);
        assert!(cards[0].text.starts_with("Waiting for the user to confirm: "), "{}", cards[0].text);
        assert!(pending_cards(&w.store, "nobody").unwrap().is_empty());
    }

    /// An answer for a session the card is not in is turned down.
    #[test]
    fn an_answer_in_another_session_is_refused() {
        let w = world("auto");
        let id = w.pending_id();
        assert!(answer_in(&w.store, &w.transcripts, "someone-else", &id, true).is_err());
        assert_eq!(get(&w.store, &id).unwrap().unwrap().state, ConfirmState::Pending);
        assert_eq!(answer_in(&w.store, &w.transcripts, &w.bot.id, &id, true).unwrap(), ConfirmState::Applied);
    }

    /// Two windows answer at once, one applying and one declining: one wins whole, and the
    /// description and the row agree on it.
    #[test]
    fn two_windows_answering_at_once_leave_one_outcome() {
        for round in 0..20 {
            let w = world("auto");
            let id = w.pending_id();
            let (a, b) = std::thread::scope(|scope| {
                let apply = scope.spawn(|| answer(&w.store, &w.transcripts, &id, true).unwrap());
                let decline = scope.spawn(|| answer(&w.store, &w.transcripts, &id, false).unwrap());
                (apply.join().unwrap(), decline.join().unwrap())
            });
            let row = get(&w.store, &id).unwrap().unwrap();
            assert_eq!(a, b, "both are told the same outcome (round {round})");
            assert_eq!(row.state, a);
            let applied = w.description() == "A new description.";
            assert_eq!(applied, row.state == ConfirmState::Applied, "the description and the row disagree (round {round})");
            assert_eq!(w.cards().len(), 1);
            assert_eq!(w.cards()[0].confirm.as_ref().unwrap().state, row.state);
        }
    }

    /// A request that replaces the card being answered waits its turn: the answer is whole
    /// before the card is replaced, or the card is replaced and the answer finds it so.
    #[test]
    fn a_replacing_request_and_an_answer_at_once_do_not_cross() {
        for round in 0..20 {
            let w = world("auto");
            let first = w.pending_id();
            let second = std::thread::scope(|scope| {
                let answering = scope.spawn(|| answer(&w.store, &w.transcripts, &first, true).unwrap());
                let asking = scope.spawn(|| w.ask("A different description."));
                answering.join().unwrap();
                match asking.join().unwrap() {
                    Asked::Pending(id) => id,
                    other => panic!("{other:?}"),
                }
            });
            let row = get(&w.store, &first).unwrap().unwrap();
            let applied = w.description() == "A new description.";
            assert_eq!(
                applied,
                row.state == ConfirmState::Applied,
                "round {round}: {:?} with the description {:?}",
                row.state,
                w.description()
            );
            assert!(matches!(row.state, ConfirmState::Applied | ConfirmState::Replaced));
            assert_eq!(get(&w.store, &second).unwrap().unwrap().state, ConfirmState::Pending);
        }
    }

    /// Nobody there (a routine's turn): it stays, and nothing expires it.
    #[test]
    fn a_routine_turn_leaves_it_pending() {
        let w = world("auto");
        let id = w.pending_id();
        w.store.with(|conn| conn.execute("UPDATE confirmations SET created_at = 1", [])).unwrap();
        assert_eq!(get(&w.store, &id).unwrap().unwrap().state, ConfirmState::Pending);
        assert_eq!(session::get(&w.store, w.bot.id.clone()).unwrap().unwrap().pending_confirms, 1);
        assert!(untold(&w.store, &w.bot.id).is_empty());
    }

    /// A second click, or a second window, finds it settled and changes nothing.
    #[test]
    fn answering_twice_is_harmless() {
        let w = world("auto");
        let id = w.pending_id();
        assert_eq!(answer(&w.store, &w.transcripts, &id, true).unwrap(), ConfirmState::Applied);
        assert_eq!(answer(&w.store, &w.transcripts, &id, false).unwrap(), ConfirmState::Applied);
        assert_eq!(w.description(), "A new description.");
        assert!(answer(&w.store, &w.transcripts, "nope", true).is_err());
    }

    /// The card is a block of the transcript, saved like the others.
    #[test]
    fn a_pending_card_survives_a_restart() {
        let w = world("auto");
        let id = w.pending_id();
        w.transcripts.flush(&w.bot.id);
        let again = TranscriptHub::new(w.store.clone());
        let cards: Vec<Block> =
            again.window(&w.bot.id, None, None).blocks.into_iter().filter(|block| block.confirm.is_some()).collect();
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].confirm.as_ref().unwrap().id, id);
        assert_eq!(cards[0].confirm.as_ref().unwrap().state, ConfirmState::Pending);
        // And it is answered on what was saved.
        answer(&w.store, &again, &id, true).unwrap();
        assert_eq!(
            again.window(&w.bot.id, None, None).blocks.last().unwrap().confirm.as_ref().unwrap().state,
            ConfirmState::Applied
        );
    }

    /// A card an earlier build left for the bot's own description or memory is made when the
    /// daemon starts; one for the workspace stays where it waits.
    #[test]
    fn settling_applies_the_cards_for_a_bots_own_description_and_memory_and_leaves_the_workspace_ones() {
        let w = world("auto");
        let own = |kind, action: &str, body: &str, before: Option<&str>| Request {
            kind,
            action: action.into(),
            target: None,
            body: Some(body.into()),
            before: before.map(str::to_string),
        };
        let description = request(
            &w.store,
            &w.transcripts,
            &w.bot.id,
            own(ConfirmKind::Description, "set", "You keep the release notes.", Some("You keep the notes.")),
        )
        .unwrap();
        let memory =
            request(&w.store, &w.transcripts, &w.bot.id, own(ConfirmKind::Memory, "add", "Spike is yours.", None)).unwrap();
        let workspace = w.pending_id();
        settle_own(&w.store, &w.transcripts);
        assert_eq!(get(&w.store, &description).unwrap().unwrap().state, ConfirmState::Applied);
        assert_eq!(get(&w.store, &memory).unwrap().unwrap().state, ConfirmState::Applied);
        assert_eq!(get(&w.store, &workspace).unwrap().unwrap().state, ConfirmState::Pending);
        assert_eq!(session::get(&w.store, w.bot.id.clone()).unwrap().unwrap().description, "You keep the release notes.");
        let entries = rules::list(&w.store, rules::Owner::Bot(&w.bot.id)).unwrap();
        assert_eq!(entries.iter().map(|rule| rule.body.as_str()).collect::<Vec<_>>(), ["Spike is yours."]);
        // Nothing of the bot's own is left waiting, and the cards say how they ended.
        assert_eq!(pending(&w.store, &w.bot.id).unwrap().len(), 1);
        assert!(w.cards().iter().filter(|card| card.confirm.as_ref().unwrap().state == ConfirmState::Applied).count() == 2);
    }
}
