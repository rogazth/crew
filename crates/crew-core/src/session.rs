use std::path::Path;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::claude_title;
use crate::provider_session::{self, ClaudeDirs};
use crate::store::{now_millis, set_order, Store};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub workspace_id: String,
    pub kind: String,
    pub name: String,
    pub provider: String,
    pub model: String,
    /// The model's reasoning effort ("low" … "max"); empty is the CLI's own setting.
    #[serde(default)]
    pub effort: String,
    /// Codex's service tier (`default`, `fast`, `flex`, `ultrafast`); empty is the CLI's own.
    #[serde(default)]
    pub service_tier: String,
    pub provider_session_id: Option<String>,
    pub description: String,
    pub notifications: bool,
    /// What the provider may do without asking: "auto" lets it run what its
    /// own reviewer deems routine and asks for the rest, "full" lets it run
    /// unattended.
    pub autonomy: String,
    /// "idle" | "working" | "needs-input" | "error". Set by the runtime, never by the UI.
    pub status: String,
    /// Absolute path of the git worktree it runs in; `None` is the workspace
    /// folder, the main checkout.
    pub worktree: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// The bot whose turns this session runs; `None` for a terminal and for
    /// a child. A bot's session shares the bot's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    /// Who started it: the session that called `start_session`. `None` is the
    /// user, or nobody.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// How far its transcript had got at its last event, in blocks: the
    /// cursor `read_session` counts in.
    #[serde(default)]
    pub cursor: i64,
    /// The session that started it with `start_session`: a top-level
    /// session, nobody's child. It records who launched it and grants nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launched_by: Option<String>,
    /// `launched_by`'s name now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launched_by_name: Option<String>,
    /// `parent_id`'s name now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_name: Option<String>,
    /// How far the user has read it, in `cursor` positions.
    #[serde(default)]
    pub user_seen: i64,
    /// Its event at `cursor`: the last one it had.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_event: Option<LastEvent>,
    /// Turns in a row that other sessions' letters started and that did
    /// nothing but answer them (see [`PAUSE_AFTER`]).
    #[serde(default)]
    pub auto_turns: i64,
    /// Whether it has had [`PAUSE_AFTER`] of them: other sessions' letters
    /// keep landing in its mailbox but no longer wake it, until something
    /// else does.
    #[serde(default)]
    pub paused: bool,
    /// How many changes it asked for wait on the user's confirmation.
    #[serde(default)]
    pub pending_confirms: i64,
    /// When it carries on by itself: its plan's 5-hour limit cut its turn. Told
    /// also when it is not, so a window drops the time it had.
    #[serde(default)]
    pub limit_until: Option<i64>,
    /// When it asked to be woken (`wake_me`).
    #[serde(default)]
    pub wakes_at: Option<i64>,
    /// The folder it started in, when its workspace starts sessions in another
    /// one now (see [`cwd`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// The last thing said in its chat. Read by [`list`] and [`get_listed`], which the windows hear; `None`
    /// from every other query.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_message: Option<crew_protocol::LastMessage>,
    /// The turn a subagent is on. Read as `last_message` is.
    #[serde(default)]
    pub turn: Option<crew_protocol::SessionTurn>,
    /// The tokens all of a subagent's turns read and wrote. Read as `last_message` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens: Option<u64>,
}

/// How many turns in a row other sessions' letters may start in a session that
/// does nothing but answer them: past these, two agents are talking in a loop,
/// and only something else wakes it. Work has no limit: any tool that does not
/// write to a session starts the count over (see [`worked`]), as do the user, a
/// wake it asked for and its own subagents.
pub const PAUSE_AFTER: i64 = 30;

/// Where a session's count of those turns is kept.
const AUTO_TURNS_KEY: &str = "auto_turns:";

/// How many turns in a row have only answered letters in `session_id`.
pub fn auto_turns(store: &Store, session_id: &str) -> i64 {
    crate::store::get(store, format!("{AUTO_TURNS_KEY}{session_id}"))
        .ok()
        .flatten()
        .and_then(|value| value.parse().ok())
        .unwrap_or(0)
}

/// Sets the count, and tells whoever shows the session.
pub fn set_auto_turns(store: &Store, session_id: &str, count: i64) {
    let key = format!("{AUTO_TURNS_KEY}{session_id}");
    let _ = if count <= 0 { crate::store::delete(store, key) } else { crate::store::set(store, key, count.to_string()) };
    store.session_changed(session_id);
}

/// `session_id` did something other than write to a session, or something other
/// than another session's letter woke it.
pub fn worked(store: &Store, session_id: &str) {
    if auto_turns(store, session_id) > 0 {
        set_auto_turns(store, session_id, 0);
    }
}

/// Whether other sessions' letters no longer wake `session_id`.
pub fn paused(store: &Store, session_id: &str) -> bool {
    auto_turns(store, session_id) >= PAUSE_AFTER
}

/// Whether a turn a letter from `from` starts in `session_id` counts toward
/// its pause, and waits while it is paused. The user's does not, nor one from
/// a subagent under it, at any depth: that is the work it handed out coming
/// back, not two sessions answering each other. A subagent and its parent that keep
/// answering each other still stop, as the parent's letters count on the
/// subagent's side.
pub fn counts_toward_pause(store: &Store, session_id: &str, from: &crew_protocol::BotRef) -> bool {
    // Another machine's says whose subagent it is, and is not believed.
    from.kind.as_deref() != Some("user")
        && (from.machine.is_some()
            || from.id.is_empty()
            || !crate::browser_access::chain_of(store, &from.id).iter().skip(1).any(|above| above == session_id))
}

/// A session's last event as a chip reads it (see [`LastEvent::kind`]).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LastEvent {
    /// `report`, `stopped`, `question`, `approval`, `failed` or `exited`.
    pub kind: String,
    pub at: i64,
    pub cursor: i64,
    /// For a question or an approval: `parent`, whoever was asked. Rows of an older crewd may say `user`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asks_of: Option<String>,
    /// For an approval: the id its card answers with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<i64>,
    /// For an approval: what it wants to do, in a line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// What `session_events` holds at the session's cursor, as
/// [`SESSION_COLUMNS`] reads it.
#[derive(Deserialize)]
struct EventRow {
    kind: String,
    #[serde(default)]
    outcome: String,
    /// The request's own kind, for a session that needs input.
    #[serde(default)]
    asks: Option<String>,
    #[serde(default)]
    asks_of: Option<String>,
    #[serde(default)]
    request_id: Option<i64>,
    #[serde(default)]
    title: Option<String>,
    at: i64,
}

impl LastEvent {
    fn read(raw: Option<String>, cursor: i64) -> Option<Self> {
        let row: EventRow = serde_json::from_str(&raw?).ok()?;
        let kind = match (row.kind.as_str(), row.outcome.as_str(), row.asks.as_deref()) {
            ("turn", "stopped", _) => "stopped",
            ("turn", _, _) => "report",
            ("needs-input", _, Some("question")) => "question",
            ("needs-input", _, _) => "approval",
            ("error", _, _) => "failed",
            ("exited", _, _) => "exited",
            _ => return None,
        };
        let asking = row.kind == "needs-input";
        Some(Self {
            kind: kind.into(),
            at: row.at,
            cursor,
            asks_of: row.asks_of.filter(|_| asking),
            request_id: row.request_id.filter(|_| asking),
            title: row.title.filter(|title| asking && !title.trim().is_empty()),
        })
    }
}

/// Aliased on `s`, with the bot it runs for on `b` (see [`SESSIONS`]), so a
/// join can read a session at an offset and whatever it joined at
/// `SESSION_COLUMN_COUNT`. A bot's identity is the bot's: its name,
/// description, notifications and autonomy come from `bots`, and the
/// session's own columns hold them only for a session with no bot.
pub const SESSION_COLUMNS: &str = "s.id, s.workspace_id, s.kind, COALESCE(b.name, s.name), s.provider, s.model,
                                   s.provider_session_id, COALESCE(b.description, s.description),
                                   COALESCE(b.notifications, s.notifications),
                                   s.status, s.created_at, s.updated_at, COALESCE(b.autonomy, s.autonomy), s.worktree,
                                   s.bot_id, s.parent_id, s.cursor, s.effort, s.service_tier, s.launched_by,
                                   (SELECT COALESCE(hb.name, h.name) FROM sessions h LEFT JOIN bots hb ON hb.id = h.bot_id
                                     WHERE h.id = s.launched_by),
                                   (SELECT COALESCE(pb.name, p.name) FROM sessions p LEFT JOIN bots pb ON pb.id = p.bot_id
                                     WHERE p.id = s.parent_id),
                                   s.user_seen,
                                   (SELECT json_object('kind', e.kind, 'outcome', e.outcome,
                                                       'asks', json_extract(e.request, '$.kind'),
                                                       'asks_of', json_extract(e.request, '$.asks_of'),
                                                       'request_id', json_extract(e.request, '$.request_id'),
                                                       'title', COALESCE(json_extract(e.request, '$.title'),
                                                                         json_extract(e.request, '$.tool')),
                                                       'at', e.at)
                                      FROM session_events e WHERE e.session_id = s.id AND e.cursor = s.cursor),
                                   COALESCE((SELECT CAST(value AS INTEGER) FROM app_state
                                              WHERE key = 'auto_turns:' || s.id), 0),
                                   (SELECT COUNT(*) FROM confirmations c
                                     WHERE c.session_id = s.id AND c.state = 'pending')
                                   + (SELECT COUNT(*) FROM app_state
                                       WHERE key >= 'ask_card:' || s.id || ':' AND key < 'ask_card:' || s.id || ';'),
                                   (SELECT CAST(value AS INTEGER) FROM app_state WHERE key = 'limit_until:' || s.id),
                                   (SELECT json_extract(value, '$.at') FROM app_state WHERE key = 'wake:' || s.id),
                                   (SELECT NULLIF(NULLIF(s.cwd, ''), NULLIF(wf.path, '')) FROM workspaces wf
                                     WHERE wf.id = s.workspace_id)";
pub const SESSION_COLUMN_COUNT: usize = 29;

/// What [`SESSION_COLUMNS`] reads from.
pub const SESSIONS: &str = "sessions s LEFT JOIN bots b ON b.id = s.bot_id";

pub fn row_to_session(row: &rusqlite::Row, at: usize) -> rusqlite::Result<Session> {
    let provider: String = row.get(at + 4)?;
    let model = or_default_model(&provider, row.get(at + 5)?);
    let effort = or_default_effort(&provider, row.get(at + 17)?);
    let service_tier = or_default_service_tier(&provider, row.get(at + 18)?);
    Ok(Session {
        id: row.get(at)?,
        workspace_id: row.get(at + 1)?,
        kind: row.get(at + 2)?,
        name: row.get(at + 3)?,
        provider,
        model,
        provider_session_id: row.get(at + 6)?,
        description: row.get(at + 7)?,
        notifications: row.get::<_, i64>(at + 8)? != 0,
        autonomy: row.get(at + 12)?,
        status: row.get(at + 9)?,
        created_at: row.get(at + 10)?,
        updated_at: row.get(at + 11)?,
        worktree: row.get(at + 13)?,
        bot_id: row.get(at + 14)?,
        parent_id: row.get(at + 15)?,
        cursor: row.get(at + 16)?,
        effort,
        service_tier,
        launched_by: row.get(at + 19)?,
        launched_by_name: row.get(at + 20)?,
        parent_name: row.get(at + 21)?,
        user_seen: row.get(at + 22)?,
        last_event: LastEvent::read(row.get(at + 23)?, row.get(at + 16)?),
        auto_turns: row.get(at + 24)?,
        paused: row.get::<_, i64>(at + 24)? >= PAUSE_AFTER,
        pending_confirms: row.get(at + 25)?,
        limit_until: row.get(at + 26)?,
        wakes_at: row.get(at + 27)?,
        folder: row.get(at + 28)?,
        last_message: None,
        turn: None,
        tokens: None,
    })
}

/// Providers Crew drove once and no longer does. A session left on one stays,
/// read only: its transcript is Crew's own and shows in full, and nothing new
/// reaches it (see [`refuse_retired`]).
const RETIRED_PROVIDERS: [&str; 1] = ["cursor"];

/// What anything sent to a Cursor session is told.
pub const CURSOR_RETIRED: &str =
    "Cursor is no longer available. It is now Grok Build: start a new session with Grok to keep going.";

/// Whether `provider` is one Crew no longer drives.
pub fn is_retired_provider(provider: &str) -> bool {
    RETIRED_PROVIDERS.contains(&provider)
}

/// Why nothing can be sent to a session of `provider`, when it is retired.
pub fn retired_refusal(provider: &str) -> Option<String> {
    match provider {
        "cursor" => Some(CURSOR_RETIRED.into()),
        other if is_retired_provider(other) => {
            Some(format!("{other} is no longer available. Start a new session to keep going."))
        }
        _ => None,
    }
}

/// The one check every write to a session goes through (a turn, a message,
/// a queued or steered letter, a send now, an interrupt, a restart): a
/// session on a retired provider refuses it, read only.
pub fn refuse_retired(session: &Session) -> Result<(), String> {
    match retired_refusal(&session.provider) {
        Some(refusal) => Err(refusal),
        None => Ok(()),
    }
}

/// The one check for work to go on in a session: `refuse_retired`, and its
/// workspace is on this machine. The chat of one taken off it
/// (`central_machines`) is read only until it is back.
pub fn refuse_closed(store: &Store, session: &Session) -> Result<(), String> {
    refuse_retired(session)?;
    if crate::workspace::not_here_yet(store, &session.workspace_id)? {
        return Err(crate::workspace::NOT_HERE_YET.into());
    }
    Ok(())
}

/// A row written without a model runs its provider's default. Codex, opencode
/// and Grok use the one their CLI has selected; Claude's is fixed.
fn or_default_model(provider: &str, model: String) -> String {
    if model.is_empty() {
        crate::tools::unnamed_model(provider)
    } else {
        model
    }
}

fn or_default_effort(provider: &str, effort: String) -> String {
    if effort.is_empty() {
        crate::tools::unnamed_effort(provider)
    } else {
        effort
    }
}

/// A blank tier is Codex's configured one. Anything else is what the row stored.
fn or_default_service_tier(provider: &str, tier: String) -> String {
    if tier.is_empty() {
        crate::tools::unnamed_service_tier(provider)
    } else if tier == "priority" {
        "fast".into()
    } else {
        tier
    }
}

/// Migration 36 added an `archived` column; archiving is gone, and migration 37
/// takes the column out again where it is.
pub const MIGRATION_V36: &str = "ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;";
pub const MIGRATION_V37: &str = "ALTER TABLE sessions DROP COLUMN archived;";

/// Migration 38: every provider session is a chat, so `sessions.view` goes. A
/// terminal-view session of Claude, Codex or opencode carries on the same
/// conversation over the provider's protocol (its id is Crew's own, or the one
/// its CLI named), so it needs no change. A Cursor terminal's chat was made by
/// `cursor-agent create-chat`, which ACP cannot load: it is marked as a child
/// Cursor chat was in migration 27, so its next message opens a new
/// conversation and says so.
pub const MIGRATION_V38: &str = "
    INSERT OR REPLACE INTO app_state (key, value)
    SELECT 'cursor:acp-note:' || id, provider_session_id FROM sessions
     WHERE kind = 'terminal' AND view = 'terminal' AND provider = 'cursor'
       AND COALESCE(provider_session_id, '') <> '';
    UPDATE sessions SET provider_session_id = NULL
     WHERE kind = 'terminal' AND view = 'terminal' AND provider = 'cursor'
       AND provider_session_id IS NOT NULL;
    DELETE FROM app_state WHERE key = 'sessions:view';
    ALTER TABLE sessions DROP COLUMN view;";

/// Migration 63: what the user typed in a session's composer and never sent
/// (the window keeps it in `app_state` under `draft:session:<id>`) goes with
/// the session's row. A trigger and not a line beside each DELETE, so it holds
/// for every way a row goes: deleted by id, swept as a run, or taken by the
/// foreign key when its workspace or its bot goes. (A terminal with a draft is
/// not disposable, so the sweep of those never gets here with one.)
/// It runs in the statement that deletes the row, so in its transaction.
pub const MIGRATION_V63: &str = "
    CREATE TRIGGER IF NOT EXISTS sessions_draft_ad AFTER DELETE ON sessions BEGIN
      DELETE FROM app_state WHERE key = 'draft:session:' || old.id;
    END;";

/// The sessions of a workspace the sidebar shows.
pub fn list(store: &Store, workspace_id: String) -> Result<Vec<Session>, String> {
    store.with(|conn| {
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {SESSION_COLUMNS} FROM {SESSIONS}
             WHERE s.workspace_id = ?1 AND s.kind <> 'routine'
             ORDER BY s.sort_order ASC, s.created_at ASC"
        ))?;
        let rows = stmt.query_map(params![workspace_id], |row| row_to_session(row, 0))?;
        let mut sessions = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        crate::last_message::fill(store, conn, &mut sessions)?;
        let turns = store.live_turns();
        sessions.iter_mut().for_each(|session| session.turn = turns.get(&session.id).cloned());
        Ok(sessions)
    })
}

/// Every session in every workspace. The startup sweep needs it; screens do not.
pub fn list_all(store: &Store) -> Result<Vec<Session>, String> {
    store.with(|conn| {
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {SESSION_COLUMNS} FROM {SESSIONS} WHERE s.kind <> 'routine' ORDER BY s.created_at ASC"
        ))?;
        let rows = stmt.query_map([], |row| row_to_session(row, 0))?;
        rows.collect()
    })
}

pub fn list_busy(store: &Store) -> Result<Vec<Session>, String> {
    store.with(|conn| {
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {SESSION_COLUMNS} FROM {SESSIONS}
             WHERE s.status IN ('working', 'needs-input')
             ORDER BY s.updated_at ASC"
        ))?;
        let rows = stmt.query_map([], |row| row_to_session(row, 0))?;
        rows.collect()
    })
}

pub fn get(store: &Store, id: String) -> Result<Option<Session>, String> {
    store.with(|conn| {
        conn.prepare_cached(&format!("SELECT {SESSION_COLUMNS} FROM {SESSIONS} WHERE s.id = ?1"))?
            .query_row(params![id], |row| row_to_session(row, 0))
            .optional()
    })
}

/// [`get`], with its last message and its turn: for the windows, which show it. The daemon's own reads have no use for it.
pub fn get_listed(store: &Store, id: String) -> Result<Option<Session>, String> {
    let Some(mut session) = get(store, id)? else { return Ok(None) };
    store.with(|conn| crate::last_message::fill(store, conn, std::slice::from_mut(&mut session)))?;
    session.turn = store.live_turns().get(&session.id).cloned();
    Ok(Some(session))
}

/// Whether a session started a child that is in the middle of a turn: its
/// report is on the way, so the session's process stays up for it. An idle
/// child does not count: a message resumes it, and its parent, whenever.
pub fn has_working_children(store: &Store, parent: &str) -> Result<bool, String> {
    store.with(|conn| {
        conn.prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE parent_id = ?1 AND status IN ('starting', 'working', 'needs-input'))",
        )?
        .query_row(params![parent], |row| row.get(0))
    })
}

/// The folder a session works in: its worktree while that folder exists, or
/// else the folder it started in (`sessions.cwd`, set when it was made), or
/// else its workspace's own folder. A worktree removed outside Crew keeps its
/// path on the row: made again, it is the session's again. The folder it
/// started in is fixed: Claude keeps a conversation by folder, so a session
/// that moved would not find its own.
pub fn cwd(store: &Store, session: &Session) -> Result<String, String> {
    if let Some(worktree) = session.worktree.as_deref().filter(|path| Path::new(path).is_dir()) {
        return Ok(worktree.to_string());
    }
    let id = session.id.clone();
    let started: Option<String> = store.with(|conn| {
        conn.query_row(
            "SELECT COALESCE(NULLIF(s.cwd, ''), NULLIF(w.root, ''), w.path)
             FROM sessions s JOIN workspaces w ON w.id = s.workspace_id WHERE s.id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
    })?;
    if let Some(folder) = started {
        return Ok(folder);
    }
    crate::workspace::get(store, session.workspace_id.clone())?
        .map(|workspace| workspace.path)
        .ok_or_else(|| "Workspace not found".to_string())
}

/// Makes `id` start in the folder `from` started in, which its workspace may
/// have left since: a session told to work where another does.
pub fn start_where(store: &Store, id: &str, from: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            &format!(
                "UPDATE sessions SET cwd = (SELECT {STARTED_IN} FROM sessions s JOIN workspaces w ON w.id = s.workspace_id
                                            WHERE s.id = ?2)
                 WHERE id = ?1 AND workspace_id = (SELECT workspace_id FROM sessions WHERE id = ?2)"
            ),
            params![id, from],
        )
    })?;
    Ok(())
}

/// The workspace's own folder, for a session that still works in the one its
/// workspace had before (`placement::start_in_own_folders`): where its next
/// conversation starts. None for one that is there already, has a worktree, or
/// came with another workspace (`central_join`), whose folder it goes on in.
/// Once the old folder is gone there is nothing to go on in, whatever it was.
pub(crate) fn own_folder_ahead(store: &Store, session: &Session) -> Result<Option<String>, String> {
    if session.worktree.is_some() {
        return Ok(None);
    }
    let folders: Option<(String, String)> = store.with(|conn| {
        conn.prepare_cached(
            "SELECT s.cwd, w.root FROM sessions s JOIN workspaces w ON w.id = s.workspace_id
             WHERE s.id = ?1 AND COALESCE(w.root, '') <> '' AND w.path = w.root
               AND COALESCE(s.cwd, '') <> '' AND s.cwd <> w.root",
        )?
        .query_row(params![session.id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
    })?;
    Ok(folders.and_then(|(cwd, root)| {
        let cwd = Path::new(&cwd);
        let anothers = Path::new(&root).parent().is_some_and(|workspaces| cwd.starts_with(workspaces));
        (!anothers || !cwd.is_dir()).then_some(root)
    }))
}

/// Its next conversations start in `folder`, and go on there.
pub(crate) fn move_to(store: &Store, id: &str, folder: &str) -> Result<(), String> {
    store.with(|conn| conn.execute("UPDATE sessions SET cwd = ?2 WHERE id = ?1", params![id, folder]))?;
    tracing::info!(session_id = %id, "session.moved_to_own_folder");
    store.session_changed(id);
    Ok(())
}

/// The SQL for the folder a session row starts in, beside `s` and `w`.
pub const STARTED_IN: &str = "COALESCE(NULLIF(s.cwd, ''), NULLIF(w.root, ''), w.path)";

/// `cwd` for a row read along with its workspace's folder.
pub fn folder(worktree: Option<&str>, workspace: String) -> String {
    match worktree {
        Some(path) if Path::new(path).is_dir() => path.to_string(),
        _ => workspace,
    }
}

#[allow(clippy::too_many_arguments)]
pub fn create(
    store: &Store,
    workspace_id: String,
    kind: String,
    name: String,
    provider: String,
    model: String,
    description: String,
    autonomy: String,
) -> Result<Session, String> {
    create_in_worktree(store, workspace_id, kind, name, provider, model, description, autonomy, None)
}

#[allow(clippy::too_many_arguments)]
pub fn create_in_worktree(
    store: &Store,
    workspace_id: String,
    kind: String,
    name: String,
    provider: String,
    model: String,
    description: String,
    autonomy: String,
    worktree: Option<String>,
) -> Result<Session, String> {
    if kind != "bot" && kind != "terminal" {
        return Err(format!("Unknown session kind: {kind}"));
    }
    insert(store, workspace_id, kind, name, provider, model, description, autonomy, worktree, None)
}

/// A session started for `parent` (a session id; `None` is the user): a
/// provider CLI Crew drives turn by turn, with no bot behind it. It starts
/// as `starting`, until its first turn does.
#[allow(clippy::too_many_arguments)]
pub fn create_child(
    store: &Store,
    workspace_id: String,
    name: String,
    provider: String,
    model: String,
    autonomy: String,
    worktree: Option<String>,
    parent: Option<String>,
) -> Result<Session, String> {
    insert(store, workspace_id, "child".into(), name, provider, model, String::new(), autonomy, worktree, parent)
}

/// Record that `by` launched the session.
pub fn set_launched_by(store: &Store, id: &str, by: &str) -> Result<(), String> {
    store.with(|conn| conn.prepare_cached("UPDATE sessions SET launched_by = ?2 WHERE id = ?1")?.execute(params![id, by]))?;
    Ok(())
}

/// The row, and for a bot the bot it runs for, under the same id: the
/// identity goes to `bots`, the CLI to `sessions`.
#[allow(clippy::too_many_arguments)]
fn insert(
    store: &Store,
    workspace_id: String,
    kind: String,
    name: String,
    provider: String,
    model: String,
    description: String,
    autonomy: String,
    worktree: Option<String>,
    parent: Option<String>,
) -> Result<Session, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Name is required".into());
    }
    if crate::workspace::not_here_yet(store, &workspace_id)? {
        return Err(crate::workspace::NOT_HERE_YET.into());
    }
    let now = now_millis();
    let id = uuid::Uuid::new_v4().to_string();
    let session = Session {
        bot_id: (kind == "bot").then(|| id.clone()),
        id,
        workspace_id,
        status: if kind == "child" { "starting".into() } else { "idle".into() },
        kind,
        name,
        model: or_default_model(&provider, model),
        effort: or_default_effort(&provider, String::new()),
        service_tier: or_default_service_tier(&provider, String::new()),
        provider,
        provider_session_id: None,
        description,
        notifications: true,
        autonomy: autonomy_or_default(autonomy),
        worktree: worktree.filter(|path| !path.is_empty()),
        created_at: now,
        updated_at: now,
        parent_id: parent,
        cursor: 0,
        launched_by: None,
        launched_by_name: None,
        auto_turns: 0,
        paused: false,
        pending_confirms: 0,
        limit_until: None,
        wakes_at: None,
        folder: None,
        last_message: None,
        turn: None,
        tokens: None,
        parent_name: None,
        user_seen: 0,
        last_event: None,
    };

    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        if session.bot_id.is_some() {
            tx.execute(
                "INSERT INTO bots
                   (id, workspace_id, name, description, notifications, autonomy, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    session.id,
                    session.workspace_id,
                    session.name,
                    session.description,
                    session.notifications,
                    session.autonomy,
                    session.created_at,
                    session.updated_at
                ],
            )?;
        }
        tx.execute(
            "INSERT INTO sessions
               (id, workspace_id, kind, name, provider, model, description,
                notifications, created_at, updated_at, sort_order, autonomy, worktree,
                status, bot_id, parent_id, cwd)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16,
                     (SELECT path FROM workspaces WHERE id = ?2))",
            params![
                session.id,
                session.workspace_id,
                session.kind,
                session.name,
                session.provider,
                session.model,
                session.description,
                session.notifications,
                session.created_at,
                session.updated_at,
                session.created_at,
                session.autonomy,
                session.worktree,
                session.status,
                session.bot_id,
                session.parent_id
            ],
        )?;
        tx.commit()
    })?;

    tracing::info!(
        session_id = %session.id,
        kind = %session.kind,
        provider = %session.provider,
        parent_id = session.parent_id.as_deref(),
        worktree = session.worktree.is_some(),
        "session.created"
    );
    // Read back for what the row derives from others: its parent's name.
    Ok(get(store, session.id.clone())?.unwrap_or(session))
}

#[allow(clippy::too_many_arguments)]
pub fn update(
    store: &Store,
    id: String,
    name: String,
    provider: String,
    model: String,
    description: String,
    notifications: bool,
    autonomy: String,
) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Name is required".into());
    }
    let autonomy = autonomy_or_default(autonomy);
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let now = now_millis();
        // The identity is the bot's when there is one; the session keeps its
        // CLI, and its name as the label it is listed under.
        let bot = tx.execute(
            "UPDATE bots SET name = ?2, description = ?3, notifications = ?4, autonomy = ?5, updated_at = ?6
             WHERE id = ?1",
            params![id, name, description, notifications, autonomy, now],
        )?;
        if bot > 0 {
            tx.execute(
                "UPDATE sessions
                 SET name = ?2, provider = ?3, model = ?4, updated_at = ?5,
                     provider_session_id = CASE WHEN provider = ?3 THEN provider_session_id END,
                     provider_title = CASE WHEN provider = ?3 THEN provider_title END
                 WHERE id = ?1",
                params![id, name, provider, model, now],
            )?;
        } else {
            tx.execute(
                "UPDATE sessions
                 SET name = ?2, provider = ?3, model = ?4, description = ?5,
                     notifications = ?6, updated_at = ?7, autonomy = ?8,
                     provider_session_id = CASE WHEN provider = ?3 THEN provider_session_id END,
                     provider_title = CASE WHEN provider = ?3 THEN provider_title END
                 WHERE id = ?1",
                params![id, name, provider, model, description, notifications, now, autonomy],
            )?;
        }
        tx.commit()
    })?;
    Ok(())
}

/// The autonomies a session can have, least to most.
pub const AUTONOMIES: [&str; 2] = ["auto", "full"];

/// Full stays full; anything else is auto. `ask` and `edits`, which Crew
/// no longer has, come in from older rows and older machines: never more.
fn autonomy_or_default(value: String) -> String {
    if value.trim() == "full" {
        "full".into()
    } else {
        "auto".into()
    }
}

/// What the composer's chips change: the model, its effort, its service tier
/// and what it may do alone. The provider stays; the autonomy is the bot's
/// when there is one.
pub fn set_options(
    store: &Store,
    id: String,
    model: String,
    effort: String,
    service_tier: String,
    autonomy: String,
) -> Result<(), String> {
    let autonomy = autonomy_or_default(autonomy);
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let now = now_millis();
        tx.execute(
            "UPDATE bots SET autonomy = ?2, updated_at = ?3 WHERE id = (SELECT bot_id FROM sessions WHERE id = ?1)",
            params![id, autonomy, now],
        )?;
        tx.execute(
            "UPDATE sessions SET model = ?2, effort = ?3, service_tier = ?4, autonomy = ?5, updated_at = ?6 WHERE id = ?1",
            params![id, model, effort, service_tier, autonomy, now],
        )?;
        tx.commit()
    })?;
    Ok(())
}

/// A terminal session nobody has talked to yet runs another provider's CLI:
/// the old one's conversation id goes with it, and a name that only said which
/// CLI it ran says the new one. Whether it has a conversation is the caller's
/// to check, since only the CLI's own history can say.
pub fn switch_provider(
    store: &Store,
    id: String,
    provider: String,
    model: String,
    effort: String,
    service_tier: String,
    autonomy: String,
) -> Result<(), String> {
    let row = get(store, id.clone())?.ok_or("Session not found")?;
    refuse_closed(store, &row)?;
    if row.kind != "terminal" {
        return Err("Only a session's provider can be switched".into());
    }
    if !crate::tools::provider_names().contains(&provider.as_str()) {
        return Err(format!("Unknown provider {provider}"));
    }
    let name = if row.provider != provider && is_placeholder_name(&row.name, &row.provider) {
        PLACEHOLDER_NAME.to_string()
    } else {
        row.name
    };
    let autonomy = autonomy_or_default(autonomy);
    let model = or_default_model(&provider, model);
    store.with(|conn| {
        conn.execute(
            "UPDATE sessions
             SET provider = ?2, model = ?3, effort = ?4, service_tier = ?5, autonomy = ?6, name = ?7,
                 provider_session_id = NULL, provider_title = NULL, updated_at = ?8
             WHERE id = ?1",
            params![id, provider, model, effort, service_tier, autonomy, name, now_millis()],
        )
    })?;
    Ok(())
}

/// What a new session is called until its provider, or the user, names it.
pub const PLACEHOLDER_NAME: &str = "New session";

pub fn rename(store: &Store, id: String, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Name is required".into());
    }
    store.with(|conn| {
        let now = now_millis();
        conn.execute("UPDATE bots SET name = ?2, updated_at = ?3 WHERE id = ?1", params![id, name, now])?;
        conn.execute("UPDATE sessions SET name = ?2, updated_at = ?3 WHERE id = ?1", params![id, name, now])
    })?;
    Ok(())
}

/// Adopts the name the provider gave the session each time it changes: its
/// first title, a `/rename`, a fresh one after `/clear`. A name typed in Crew
/// stands until the provider comes up with another. Returns the adopted name.
pub fn sync_title(store: &Store, id: String) -> Result<Option<String>, String> {
    sync_title_in(store, id, ClaudeDirs::from_env().claude.as_deref())
}

/// [`sync_title`] with Claude's own config folder at `claude_default`.
pub fn sync_title_in(store: &Store, id: String, claude_default: Option<&Path>) -> Result<Option<String>, String> {
    let row = get(store, id)?.ok_or("Session not found")?;
    if row.kind != "terminal" {
        return Ok(None);
    }
    let Ok(cwd) = cwd(store, &row) else {
        return Ok(None);
    };
    let claude = crate::agent_accounts::session_claude_dir(store, &row.id).or_else(|| claude_default.map(Path::to_path_buf));
    match provider_title(&row, &cwd, claude.as_deref()) {
        Some(title) => adopt_title(store, &row, title),
        None => Ok(None),
    }
}

/// Adopts `title`, the name the provider has just answered with. Claude answers
/// before it has written the conversation down, so its transcript cannot
/// be read for it yet.
pub fn adopt_answered_title(store: &Store, id: String, title: String) -> Result<Option<String>, String> {
    let row = get(store, id)?.ok_or("Session not found")?;
    adopt_title(store, &row, title)
}

/// `claude` is the config folder its Claude conversation is in.
fn provider_title(row: &Session, cwd: &str, claude: Option<&Path>) -> Option<String> {
    let bound = row.provider_session_id.as_deref();
    match row.provider.as_str() {
        "claude" => {
            let transcript = provider_session::claude_transcript(claude?, cwd, bound.unwrap_or(&row.id));
            claude_title::read(&transcript.to_string_lossy())
        }
        other => provider_session::title(other, bound?),
    }
}

fn adopt_title(store: &Store, row: &Session, title: String) -> Result<Option<String>, String> {
    let last = provider_title_of(store, &row.id)?;
    if last.as_deref() == Some(title.as_str()) {
        return Ok(None);
    }
    // With nothing seen yet, a name other than the placeholder may predate the
    // tracking and be one the user typed.
    let adopt = (last.is_some() || is_placeholder_name(&row.name, &row.provider)) && row.name != title;
    store.with(|conn| {
        if adopt {
            conn.execute(
                "UPDATE sessions SET provider_title = ?2, name = ?2, updated_at = ?3 WHERE id = ?1",
                params![row.id, title, now_millis()],
            )
        } else {
            conn.execute("UPDATE sessions SET provider_title = ?2 WHERE id = ?1", params![row.id, title])
        }
    })?;
    Ok(adopt.then_some(title))
}

/// `New session`, or the `claude`, `claude 2`, … older sessions were given: what Crew names a
/// session before its provider does.
pub(crate) fn is_placeholder_name(name: &str, provider: &str) -> bool {
    if name == PLACEHOLDER_NAME {
        return true;
    }
    match name.strip_prefix(provider) {
        Some("") => true,
        Some(rest) => rest.strip_prefix(' ').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())),
        None => false,
    }
}

/// A bot goes with its session, and its session with it: deleting either
/// id deletes both, with the transcript, the mailbox, the routines, the rules
/// and the bot's folder.
pub fn delete(store: &Store, id: String) -> Result<(), String> {
    let folder = crate::bot_folder::get(store, &id)?;
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        delete_runs_of(&tx, &id)?;
        tx.execute("DELETE FROM bots WHERE id = ?1", params![id])?;
        tx.execute("DELETE FROM sessions WHERE id = ?1", params![id])?;
        tx.commit()
    })?;
    if let Some(folder) = folder {
        crate::bot_folder::remove(&folder);
    }
    tracing::info!(session_id = %id, "session.deleted");
    Ok(())
}

/// The sessions that ran in a worktree about to stop existing: they would
/// otherwise start their next turn in a folder that is gone.
pub fn in_worktree(store: &Store, worktree: &str) -> Result<Vec<String>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT id FROM sessions WHERE worktree = ?1")?
            .query_map(params![worktree], |row| row.get(0))?
            .collect()
    })
}

pub fn set_provider_session(store: &Store, id: String, provider_session_id: String) -> Result<(), String> {
    store.with(|conn| {
        conn.prepare_cached("UPDATE sessions SET provider_session_id = ?2, updated_at = ?3 WHERE id = ?1")?.execute(params![
            id,
            provider_session_id,
            now_millis()
        ])
    })?;
    Ok(())
}

/// Lets go of the provider conversation a session carried on: its next turn starts another.
pub fn clear_provider_session(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.prepare_cached("UPDATE sessions SET provider_session_id = NULL, updated_at = ?2 WHERE id = ?1")?
            .execute(params![id, now_millis()])
    })?;
    Ok(())
}

/// The runtime owns this; the UI only renders whatever the last writer left.
pub fn set_status(store: &Store, id: String, status: String) -> Result<(), String> {
    const KNOWN: [&str; 7] = ["starting", "idle", "working", "needs-input", "done", "error", "exited"];
    if !KNOWN.contains(&status.as_str()) {
        return Err(format!("Unknown session status: {status}"));
    }
    let previous = store.with(|conn| {
        let previous: Option<String> = conn
            .prepare_cached("SELECT status FROM sessions WHERE id = ?1")?
            .query_row(params![id], |row| row.get(0))
            .optional()?;
        conn.prepare_cached("UPDATE sessions SET status = ?2, updated_at = ?3 WHERE id = ?1")?.execute(params![
            id,
            status,
            now_millis()
        ])?;
        Ok(previous)
    })?;
    if previous.as_deref() != Some(status.as_str()) {
        tracing::info!(session_id = %id, from = previous.as_deref().unwrap_or("none"), to = %status, "session.status");
    }
    Ok(())
}

/// A turn that already started must keep its status, so only a finished or a
/// failed one is cleared. Every other window, and the menu bar, hears it.
pub fn mark_read(store: &Store, id: String) -> Result<(), String> {
    let cleared = store.with(|conn| {
        conn.prepare_cached("UPDATE sessions SET status = 'idle' WHERE id = ?1 AND status IN ('done', 'error')")?
            .execute(params![id])
    })?;
    if cleared > 0 {
        store.session_changed(&id);
    }
    Ok(())
}

/// The user has read the session up to `cursor`, or up to its last event.
/// Never moves back, like the owner's `seen`. Answers the row as it is now.
pub fn mark_user_seen(store: &Store, id: String, cursor: Option<i64>) -> Result<Option<Session>, String> {
    let moved = store.with(|conn| {
        conn.prepare_cached("UPDATE sessions SET user_seen = MAX(user_seen, COALESCE(?2, cursor)) WHERE id = ?1 AND user_seen < COALESCE(?2, cursor)")?
            .execute(params![id, cursor])
    })?;
    if moved > 0 {
        store.session_changed(&id);
    }
    get(store, id)
}

pub fn reorder(store: &Store, ids: Vec<String>) -> Result<(), String> {
    store.with(|conn| set_order(conn, "sessions", &ids))
}

/// A terminal nobody named, nothing was said in, and nothing is typed in and
/// waiting to be sent: dropping it loses nothing.
pub fn is_disposable(store: &Store, id: String) -> Result<bool, String> {
    is_disposable_in(store, id, &ClaudeDirs::from_env())
}

fn is_disposable_in(store: &Store, id: String, dirs: &ClaudeDirs) -> Result<bool, String> {
    let Some(session) = get(store, id)? else { return Ok(false) };
    let Ok(cwd) = cwd(store, &session) else {
        return Ok(false);
    };
    loses_nothing(store, &session, &cwd, dirs)
}

/// The one answer the window's question and the sweep both go by, so a session
/// one of them would keep is never one the other drops.
fn loses_nothing(store: &Store, session: &Session, cwd: &str, dirs: &ClaudeDirs) -> Result<bool, String> {
    let claude = crate::agent_accounts::session_claude_dir(store, &session.id).or_else(|| dirs.claude.clone());
    Ok(disposable(session, cwd, dirs.home.as_deref(), claude.as_deref())
        && !has_transcript(store, &session.id)?
        && !has_draft(store, &session.id)?)
}

/// Whether anything was said in the session: Crew kept it, or its provider
/// holds a conversation bound to it. A session for which neither is true can
/// still move to another provider.
pub fn has_conversation(store: &Store, id: &str) -> Result<bool, String> {
    let bound = get(store, id.to_string())?.ok_or("Session not found")?.provider_session_id.is_some();
    Ok(bound || has_transcript(store, id)?)
}

/// Whether Crew keeps anything said in the session. A session's
/// conversation is in Crew's transcript as well as in the provider's own
/// store, which not every provider's can be read for.
fn has_transcript(store: &Store, id: &str) -> Result<bool, String> {
    Ok(store.with(|conn| crate::messages::count(conn, id))? > 0)
}

/// The `app_state` key, before a session's id, of what the user typed in its
/// composer and has not sent. The window writes it and takes it away once the
/// composer is empty; the trigger of migration 63 names the same key.
const DRAFT_KEY: &str = "draft:session:";

/// Whether the window keeps a draft for the session. The row counts, whatever
/// is in it: what a draft looks like is the window's to say.
fn has_draft(store: &Store, id: &str) -> Result<bool, String> {
    store.with(|conn| conn.prepare_cached("SELECT 1 FROM app_state WHERE key = ?1")?.exists(params![format!("{DRAFT_KEY}{id}")]))
}

/// Deletes the disposable terminals no tab holds: the ones closed before the
/// window checked, or left behind by a crash. A tab restored on launch still
/// needs its row, so those wait for the tab to close. One with a draft is not
/// disposable: the row's deletion would take the draft with it.
pub fn sweep_disposable(store: &Store) -> Result<usize, String> {
    sweep_disposable_in(store, &ClaudeDirs::from_env())
}

fn sweep_disposable_in(store: &Store, dirs: &ClaudeDirs) -> Result<usize, String> {
    let (terminals, tabs) = store.with(|conn| {
        let terminals = conn
            .prepare(&format!(
                "SELECT {SESSION_COLUMNS}, {STARTED_IN} FROM {SESSIONS}
                 JOIN workspaces w ON w.id = s.workspace_id
                 WHERE s.kind = 'terminal'"
            ))?
            .query_map([], |row| {
                let session = row_to_session(row, 0)?;
                let cwd = folder(session.worktree.as_deref(), row.get(SESSION_COLUMN_COUNT)?);
                Ok((session, cwd))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let tabs = conn
            .prepare("SELECT value FROM app_state WHERE key LIKE 'tabs:%'")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok((terminals, tabs))
    })?;
    let open: Vec<String> = tabs.iter().flat_map(|raw| tab_sessions(raw)).collect();
    let mut swept = 0;
    for (session, cwd) in terminals {
        if !open.contains(&session.id) && loses_nothing(store, &session, &cwd, dirs)? {
            delete(store, session.id)?;
            swept += 1;
        }
    }
    Ok(swept)
}

/// Where Settings keeps how many days a session may sit untouched; absent keeps them forever.
pub const RETENTION_KEY: &str = "sessions:retention";

pub fn retention_days(store: &Store) -> Result<Option<u32>, String> {
    let raw = crate::settings::get(store, RETENTION_KEY)?;
    Ok(raw.and_then(|raw| raw.trim().parse::<u32>().ok()).filter(|days| *days > 0))
}

/// The retention the daemon may act on by itself: none on a copy no client has
/// confirmed lately, which may be one the user has since changed. Waiting only
/// keeps old sessions a little longer.
pub fn retention_to_act_on(store: &Store) -> Result<Option<u32>, String> {
    let confirmed = crate::settings::confirmed_within(store, crate::store::now_millis(), crate::settings::CONFIRM_FOR_MS)?;
    if confirmed {
        retention_days(store)
    } else {
        Ok(None)
    }
}

/// Where Settings keeps the access every session and bot runs with. Setting it
/// applies it to all of them; a session changed afterwards keeps its own until
/// the next time it is set.
pub const ACCESS_KEY: &str = "sessions:access";

/// The old switch that overrode every session's access. `bypass_to_access` retires it.
const BYPASS_KEY: &str = "sessions:bypass-permissions";

/// Gives every session and bot `level`, which every CLI has, and returns
/// the ones that changed. Being given access is not activity: `updated_at` stays,
/// or an idle session would outlive what Delete inactive sessions promises.
pub fn set_access_everywhere(store: &Store, level: &str) -> Result<Vec<Session>, String> {
    let level = autonomy_or_default(level.to_string());
    let moved: Vec<(String, String)> = list_all(store)?
        .into_iter()
        .filter_map(|session| (session.autonomy != level).then(|| (session.id, level.clone())))
        .collect();
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        for (id, autonomy) in &moved {
            tx.execute(
                "UPDATE bots SET autonomy = ?2 WHERE id = (SELECT bot_id FROM sessions WHERE id = ?1)",
                params![id, autonomy],
            )?;
            tx.execute("UPDATE sessions SET autonomy = ?2 WHERE id = ?1", params![id, autonomy])?;
        }
        tx.commit()
    })?;
    let mut changed = Vec::with_capacity(moved.len());
    for (id, _) in moved {
        changed.extend(get_listed(store, id)?);
    }
    Ok(changed)
}

/// Whoever had the old switch on keeps running without asking: it becomes full
/// access for everything that exists, and the choice in Settings.
pub fn bypass_to_access(store: &Store) -> Result<(), String> {
    if crate::settings::get(store, BYPASS_KEY)?.is_none_or(|raw| raw.trim() != "on") {
        return Ok(());
    }
    crate::settings::set(store, ACCESS_KEY, Some("full"), crate::settings::GLOBAL)?;
    set_access_everywhere(store, "full")?;
    crate::settings::set(store, BYPASS_KEY, None, crate::settings::GLOBAL)?;
    Ok(())
}

/// Crew had four autonomies and keeps two. What asked for every tool, or let
/// only edits through, becomes auto: the provider's reviewer asks for the
/// risky rest. Settings' choice moves with them.
pub fn retire_ask_and_edits(store: &Store) -> Result<(), String> {
    if crate::settings::get(store, ACCESS_KEY)?.is_some_and(|raw| matches!(raw.trim(), "ask" | "edits")) {
        crate::settings::set(store, ACCESS_KEY, Some("auto"), crate::settings::GLOBAL)?;
    }
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("UPDATE bots SET autonomy = 'auto' WHERE autonomy IN ('ask', 'edits')", [])?;
        tx.execute("UPDATE sessions SET autonomy = 'auto' WHERE autonomy IN ('ask', 'edits')", [])?;
        tx.commit()
    })
}

// ---- the conversation of a routine's run ---------------------------------------------------------

/// A routine's run has a conversation of its own: a hidden row, made for the run and gone when it ends
/// (`keep_run` has the one exception).
/// Its id starts with this, so the daemon can tell its events from a session's without a read.
pub const RUN_PREFIX: &str = "run-";

/// The bot a session is: its own id for a bot, the bot a routine's run is for for a run.
pub fn bot_of(session: &Session) -> &str {
    session.bot_id.as_deref().unwrap_or(&session.id)
}

/// Whether a session is launched as a bot: a bot, or a routine's run, which is the bot in a conversation of
/// its own. What a bot is not given (the user's settings, skills and commands) a run is not given either.
pub fn runs_as_bot(session: &Session) -> bool {
    session.kind == "bot" || session.kind == "routine"
}

pub fn is_run_id(id: &str) -> bool {
    id.starts_with(RUN_PREFIX)
}

/// The hidden session a routine's run happens in. It is the bot (its name, description, memory,
/// autonomy and tools come from `bots` through `bot_id`) on the provider, model and folder the bot has
/// now (its workspace's own, when the bot has yet to move there), with nothing of the bot's own conversation. No list reads it (`kind` is `routine`), and it has
/// no parent, so no subagent's report reaches it.
pub fn create_run(store: &Store, owner: &Session, run_id: &str, routine_id: &str) -> Result<Session, String> {
    let id = format!("{RUN_PREFIX}{run_id}");
    let now = now_millis();
    let bot = owner.bot_id.clone().unwrap_or_else(|| owner.id.clone());
    let ahead = own_folder_ahead(store, owner)?;
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO sessions
               (id, workspace_id, kind, name, provider, model, description, notifications, created_at,
                updated_at, sort_order, autonomy, worktree, status, bot_id, effort, service_tier, cwd)
             VALUES (?1, ?2, 'routine', ?3, ?4, ?5, '', 0, ?6, ?6, ?6, ?7, ?8, 'idle', ?9, ?10, ?11,
                     COALESCE(?13, (SELECT cwd FROM sessions WHERE id = ?12)))",
            params![
                id,
                owner.workspace_id,
                owner.name,
                owner.provider,
                owner.model,
                now,
                owner.autonomy,
                owner.worktree,
                bot,
                owner.effort,
                owner.service_tier,
                owner.id,
                ahead
            ],
        )?;
        // Which routine it is for: what lets a tool of the run find the notes it may write.
        tx.execute(
            "INSERT OR REPLACE INTO app_state (key, value) VALUES (?1, ?2)",
            params![format!("{RUN_ROUTINE_KEY}{id}"), routine_id],
        )?;
        tx.commit()
    })?;
    tracing::info!(session_id = %id, bot_id = %bot, routine_id, "session.run_created");
    get(store, id.clone())?.ok_or_else(|| "The run's conversation was not written.".to_string())
}

const RUN_ROUTINE_KEY: &str = "routine_run:";

/// The routine a run's hidden session is for.
pub fn routine_of_run(store: &Store, id: &str) -> Option<String> {
    store
        .with(|conn| {
            conn.prepare_cached("SELECT value FROM app_state WHERE key = ?1")?
                .query_row(params![format!("{RUN_ROUTINE_KEY}{id}")], |row| row.get(0))
                .optional()
        })
        .ok()
        .flatten()
}

/// The run's conversation, once it is over: its transcript and everything that hangs on its id.
pub fn delete_run(store: &Store, id: &str) -> Result<(), String> {
    if !is_run_id(id) {
        return Ok(());
    }
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM app_state WHERE key = ?1", params![format!("{RUN_ROUTINE_KEY}{id}")])?;
        tx.execute("DELETE FROM sessions WHERE id = ?1", params![id])?;
        tx.commit()
    })?;
    Ok(())
}

/// `app_state`: the routine of a run that is over and whose conversation stays, by the run's session.
const KEPT_RUN_KEY: &str = "routine_run_kept:";

/// A run stopped at its limit: its conversation stays, until its routine or its bot goes, or as many newer
/// ones stay as a routine's history has lines.
pub fn keep_run(store: &Store, id: &str) -> Result<(), String> {
    let Some(routine_id) = routine_of_run(store, id) else { return Ok(()) };
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM app_state WHERE key = ?1", params![format!("{RUN_ROUTINE_KEY}{id}")])?;
        tx.execute(
            "INSERT OR REPLACE INTO app_state (key, value) VALUES (?1, ?2)",
            params![format!("{KEPT_RUN_KEY}{id}"), routine_id],
        )?;
        drop_kept_runs(&tx, &routine_id, crate::routine::MAX_RUNS)?;
        tx.commit()
    })
}

/// Whether a run's session is the conversation of one that is over.
pub fn is_kept_run(store: &Store, id: &str) -> bool {
    crate::store::get(store, format!("{KEPT_RUN_KEY}{id}")).is_ok_and(|kept| kept.is_some())
}

/// Deletes the kept conversations of a routine's runs, less its `newest` ones.
pub fn drop_kept_runs(tx: &rusqlite::Connection, routine_id: &str, newest: usize) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM sessions WHERE id IN (
           SELECT s.id FROM sessions s JOIN app_state k ON k.key = ?1 || s.id
           WHERE k.value = ?2 ORDER BY s.created_at DESC, s.rowid DESC LIMIT -1 OFFSET ?3)",
        params![KEPT_RUN_KEY, routine_id, newest as i64],
    )?;
    forget_gone_runs(tx)
}

/// The marks of kept runs whose conversation has gone, whichever way it went.
fn forget_gone_runs(tx: &rusqlite::Connection) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM app_state WHERE key LIKE ?1 || '%' AND substr(key, length(?1) + 1) NOT IN (SELECT id FROM sessions)",
        params![KEPT_RUN_KEY],
    )?;
    Ok(())
}

/// What a bot's deletion leaves: the conversations of its runs still going.
fn delete_runs_of(tx: &rusqlite::Connection, bot_id: &str) -> rusqlite::Result<()> {
    tx.execute("DELETE FROM sessions WHERE kind = 'routine' AND bot_id = ?1", params![bot_id])?;
    Ok(())
}

/// Runs a daemon that stopped left behind: nothing drives them, and nothing reads them. The ones kept on
/// purpose stay while their routine does.
pub fn sweep_runs(store: &Store) -> Result<usize, String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM app_state WHERE key LIKE 'routine_run:%'", [])?;
        let swept = tx.execute(
            "DELETE FROM sessions WHERE kind = 'routine' AND id NOT IN (
               SELECT substr(k.key, length(?1) + 1) FROM app_state k JOIN routines r ON r.id = k.value
               WHERE k.key LIKE ?1 || '%')",
            params![KEPT_RUN_KEY],
        )?;
        forget_gone_runs(&tx)?;
        tx.commit()?;
        Ok(swept)
    })
}

/// The sessions last touched before `before`, less the ones deleting would
/// cost something: a bot's history is its memory, a routine goes with its
/// session, a tab would open onto nothing, and anything but idle still has a
/// turn, a question or an unread answer in it. A process still running is the
/// caller's to spare.
pub fn stale(store: &Store, before: i64) -> Result<Vec<String>, String> {
    let (ids, tabs) = store.with(|conn| {
        let ids = conn
            .prepare(
                "SELECT id FROM sessions
                 WHERE updated_at < ?1 AND status = 'idle' AND kind NOT IN ('bot', 'routine')
                   AND id NOT IN (SELECT session_id FROM routines)
                 ORDER BY updated_at ASC",
            )?
            .query_map(params![before], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let tabs = conn
            .prepare("SELECT value FROM app_state WHERE key LIKE 'tabs:%'")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok((ids, tabs))
    })?;
    let open: Vec<String> = tabs.iter().flat_map(|raw| tab_sessions(raw)).collect();
    Ok(ids.into_iter().filter(|id| !open.contains(id)).collect())
}

/// What was said counts wherever it was kept: where the session works now, and
/// the worktree it worked in before that folder went away.
fn disposable(session: &Session, cwd: &str, home: Option<&Path>, claude: Option<&Path>) -> bool {
    session.kind == "terminal"
        && is_placeholder_name(&session.name, &session.provider)
        && folders(session, cwd).into_iter().all(|folder| {
            !provider_session::has_conversation(
                home,
                claude,
                &session.provider,
                &session.id,
                session.provider_session_id.as_deref(),
                folder,
            )
        })
}

fn folders<'a>(session: &'a Session, cwd: &'a str) -> Vec<&'a str> {
    let gone = session.worktree.as_deref().filter(|path| *path != cwd);
    [Some(cwd), gone].into_iter().flatten().collect()
}

pub(crate) fn provider_title_of(store: &Store, id: &str) -> Result<Option<String>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT provider_title FROM sessions WHERE id = ?1")?.query_row(params![id], |row| row.get(0))
    })
}

/// The session ids in a `tabs:<workspace>` entry the window saved. One it can
/// no longer parse holds nothing, same as the window reads it.
fn tab_sessions(raw: &str) -> Vec<String> {
    let Ok(state) = serde_json::from_str::<serde_json::Value>(raw) else { return Vec::new() };
    state
        .get("tabs")
        .and_then(|tabs| tabs.as_array())
        .into_iter()
        .flatten()
        .filter_map(|tab| tab.get("sessionId")?.as_str().map(str::to_string))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn world() -> (Store, String) {
        let dir = crate::test_dir::root().join(format!("crew-session-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).expect("root");
        let workspace = crate::workspace::create(&store, "w".into(), root.to_string_lossy().into()).expect("workspace");
        (store, workspace.id)
    }

    fn bot(store: &Store, workspace: &str, name: &str, autonomy: &str) -> Result<Session, String> {
        create(store, workspace.to_string(), "bot".into(), name.into(), "claude".into(), "m".into(), "".into(), autonomy.into())
    }

    fn adopt(store: &Store, id: &str, title: &str) -> Option<String> {
        let row = get(store, id.into()).expect("get").expect("row");
        adopt_title(store, &row, title.into()).expect("adopt")
    }

    fn name_of(store: &Store, id: &str) -> String {
        get(store, id.into()).expect("get").expect("row").name
    }

    #[test]
    fn each_new_provider_title_is_adopted() {
        let (store, workspace) = world();
        let s = terminal(&store, &workspace, "claude 3", "claude");
        assert_eq!(adopt(&store, &s.id, "Generated").as_deref(), Some("Generated"));
        assert_eq!(adopt(&store, &s.id, "Generated"), None);
        rename(&store, s.id.clone(), "Mine".into()).expect("rename");
        assert_eq!(adopt(&store, &s.id, "Generated"), None);
        assert_eq!(name_of(&store, &s.id), "Mine");
        assert_eq!(adopt(&store, &s.id, "Renamed in claude").as_deref(), Some("Renamed in claude"));
    }

    #[test]
    fn a_title_answered_before_the_transcript_exists_is_adopted_once() {
        let (store, workspace) = world();
        let s = terminal(&store, &workspace, PLACEHOLDER_NAME, "claude");
        let answered = adopt_answered_title(&store, s.id.clone(), "Historia del cobre".into()).expect("adopt");
        assert_eq!(answered.as_deref(), Some("Historia del cobre"));
        assert_eq!(name_of(&store, &s.id), "Historia del cobre");
        // The transcript, written later, holds the same name: nothing changes.
        assert_eq!(adopt(&store, &s.id, "Historia del cobre"), None);
    }

    #[test]
    fn a_name_from_before_tracking_stands_until_the_title_changes() {
        let (store, workspace) = world();
        let s = terminal(&store, &workspace, "Typed by hand", "claude");
        assert_eq!(adopt(&store, &s.id, "Generated"), None);
        assert_eq!(name_of(&store, &s.id), "Typed by hand");
        assert_eq!(adopt(&store, &s.id, "After /clear").as_deref(), Some("After /clear"));
    }

    #[test]
    fn a_session_without_a_model_runs_its_providers_default() {
        let (store, workspace) = world();
        let s = terminal(&store, &workspace, "claude 1", "claude");
        // A row from before Crew always named them: no model, no effort.
        set_options(&store, s.id.clone(), String::new(), String::new(), String::new(), "ask".into()).expect("options");
        let read = get(&store, s.id).expect("get").expect("row");
        assert_eq!((read.model.as_str(), read.effort.as_str(), read.service_tier.as_str()), ("claude-opus-5-5", "high", ""));
        let new = create(
            &store,
            workspace.clone(),
            "terminal".into(),
            "codex 1".into(),
            "codex".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("codex");
        assert_eq!(new.model, crate::tools::unnamed_model("codex"));
        assert_eq!(new.effort, crate::tools::unnamed_effort("codex"));
        assert_eq!(new.service_tier, crate::tools::unnamed_service_tier("codex"));
        assert!(!new.model.is_empty());
        let open = create(
            &store,
            workspace,
            "terminal".into(),
            "opencode 1".into(),
            "opencode".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("opencode");
        assert_eq!(open.model, crate::tools::unnamed_model("opencode"));
        assert!(!open.model.is_empty());
    }

    #[test]
    fn switching_a_new_sessions_provider_renames_it_and_forgets_the_old_cli() {
        let (store, workspace) = world();
        let s = terminal(&store, &workspace, "claude 2", "claude");
        set_provider_session(&store, s.id.clone(), "claude-1".into()).expect("bind");
        switch_provider(&store, s.id.clone(), "codex".into(), String::new(), String::new(), String::new(), "full".into())
            .expect("switch");
        let read = get(&store, s.id.clone()).expect("get").expect("row");
        assert_eq!((read.provider.as_str(), read.name.as_str(), read.autonomy.as_str()), ("codex", "New session", "full"));
        assert_eq!(read.provider_session_id, None);
        // A name typed by hand stays whatever runs under it.
        rename(&store, s.id.clone(), "Mine".into()).expect("rename");
        switch_provider(&store, s.id.clone(), "grok".into(), String::new(), String::new(), String::new(), "ask".into())
            .expect("switch");
        assert_eq!(name_of(&store, &s.id), "Mine");
        assert!(switch_provider(
            &store,
            s.id.clone(),
            "gemini".into(),
            String::new(),
            String::new(),
            String::new(),
            "ask".into()
        )
        .is_err());
        let b = bot(&store, &workspace, "b", "ask").expect("bot");
        assert!(switch_provider(&store, b.id, "codex".into(), String::new(), String::new(), String::new(), "ask".into()).is_err());
    }

    #[test]
    fn placeholder_names_are_the_provider_and_a_number() {
        assert!(is_placeholder_name("New session", "claude"));
        assert!(!is_placeholder_name("New session 2", "claude"));
        assert!(is_placeholder_name("claude", "claude"));
        assert!(is_placeholder_name("claude 13", "claude"));
        assert!(!is_placeholder_name("claude 1a", "claude"));
        assert!(!is_placeholder_name("claude 2 notes", "claude"));
        assert!(!is_placeholder_name("claude ", "claude"));
        assert!(!is_placeholder_name("claudette", "claude"));
        assert!(!is_placeholder_name("codex 2", "claude"));
    }

    #[test]
    fn switching_provider_drops_the_old_providers_session() {
        let (store, workspace) = world();
        let a = bot(&store, &workspace, "a", "ask").expect("a");
        let b = bot(&store, &workspace, "b", "ask").expect("b");
        set_provider_session(&store, a.id.clone(), "claude-1".into()).expect("bind");
        set_provider_session(&store, b.id.clone(), "claude-2".into()).expect("bind");

        let edit = |provider: &str| {
            update(&store, a.id.clone(), "a".into(), provider.into(), "".into(), "".into(), true, "ask".into()).expect("update");
            get(&store, a.id.clone()).expect("get").expect("row").provider_session_id
        };
        assert_eq!(edit("claude").as_deref(), Some("claude-1"));
        assert_eq!(edit("codex"), None);
    }

    #[test]
    fn a_bot_needs_a_name_and_a_kind_crew_knows() {
        let (store, workspace) = world();
        assert!(bot(&store, &workspace, "   ", "ask").is_err_and(|e| e.contains("Name is required")));
        let wrong_kind = create(
            &store,
            workspace.clone(),
            "robot".into(),
            "Planner".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        );
        assert!(wrong_kind.is_err_and(|e| e.contains("Unknown session kind")));
    }

    /// Anything but "full" is "auto": a typo in autonomy, or a level Crew no
    /// longer has, must not be the thing that lets an agent run unattended.
    #[test]
    fn autonomy_falls_back_to_auto() {
        let (store, workspace) = world();
        assert_eq!(bot(&store, &workspace, "A", "full").unwrap().autonomy, "full");
        assert_eq!(bot(&store, &workspace, "B", "ask").unwrap().autonomy, "auto");
        assert_eq!(bot(&store, &workspace, "C", "FULL").unwrap().autonomy, "auto");
        assert_eq!(bot(&store, &workspace, "D", "").unwrap().autonomy, "auto");
        assert_eq!(bot(&store, &workspace, "E", "edits").unwrap().autonomy, "auto");
    }

    /// The runtime owns status. A value the UI invented would render as nothing
    /// and, worse, read as "not working" to everything that asks.
    #[test]
    fn reading_clears_only_a_finished_or_failed_turn_and_keeps_its_place() {
        let (store, workspace) = world();
        let made = bot(&store, &workspace, "Planner", "ask").expect("bot");
        set_status(&store, made.id.clone(), "done".into()).expect("done");
        let finished = get(&store, made.id.clone()).unwrap().unwrap().updated_at;
        mark_read(&store, made.id.clone()).expect("read");
        let read = get(&store, made.id.clone()).unwrap().unwrap();
        assert_eq!((read.status.as_str(), read.updated_at), ("idle", finished));
        set_status(&store, made.id.clone(), "error".into()).expect("error");
        mark_read(&store, made.id.clone()).expect("read");
        assert_eq!(get(&store, made.id.clone()).unwrap().unwrap().status, "idle");
        set_status(&store, made.id.clone(), "working".into()).expect("working");
        mark_read(&store, made.id.clone()).expect("read");
        assert_eq!(get(&store, made.id).unwrap().unwrap().status, "working");
    }

    /// The menu bar lists what waits on the user; reading a session in the
    /// window has to reach it then, not at its next sweep.
    #[test]
    fn reading_a_finished_turn_is_heard_once() {
        let (store, workspace) = world();
        let made = bot(&store, &workspace, "Planner", "ask").expect("bot");
        set_status(&store, made.id.clone(), "done".into()).expect("done");
        let heard = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = heard.clone();
        store.set_listener(std::sync::Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                log.lock().unwrap().push(id.to_string());
            }
        }));
        mark_read(&store, made.id.clone()).expect("read");
        mark_read(&store, made.id.clone()).expect("read again");
        assert_eq!(*heard.lock().unwrap(), [made.id]);
    }

    #[test]
    fn only_the_statuses_the_runtime_writes_are_accepted() {
        let (store, workspace) = world();
        let made = bot(&store, &workspace, "Planner", "ask").expect("bot");
        for status in ["idle", "working", "needs-input", "done", "error"] {
            set_status(&store, made.id.clone(), status.into()).expect(status);
        }
        assert!(set_status(&store, made.id.clone(), "busy".into()).is_err());
        assert_eq!(get(&store, made.id).unwrap().unwrap().status, "error");
    }

    #[test]
    fn a_session_lists_only_in_its_own_workspace() {
        let (store, workspace) = world();
        let other = {
            let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
            std::fs::create_dir_all(&root).expect("root");
            crate::workspace::create(&store, "other".into(), root.to_string_lossy().into()).expect("workspace").id
        };
        bot(&store, &workspace, "Planner", "ask").expect("bot");
        bot(&store, &other, "Stranger", "ask").expect("bot");

        let names: Vec<String> = list(&store, workspace).unwrap().into_iter().map(|s| s.name).collect();
        assert_eq!(names, vec!["Planner"]);
        assert_eq!(list_all(&store).unwrap().len(), 2, "the sweep missed a workspace");
    }

    fn terminal(store: &Store, workspace: &str, name: &str, provider: &str) -> Session {
        create(store, workspace.to_string(), "terminal".into(), name.into(), provider.into(), "m".into(), "".into(), "ask".into())
            .expect("terminal")
    }

    fn age(store: &Store, id: &str, updated_at: i64) {
        store
            .with(|conn| conn.execute("UPDATE sessions SET updated_at = ?2 WHERE id = ?1", params![id, updated_at]))
            .expect("age");
    }

    #[test]
    fn stale_spares_the_recent_the_busy_the_open_the_scheduled_and_every_bot() {
        let (store, workspace) = world();
        let old = terminal(&store, &workspace, "Old", "codex");
        let recent = terminal(&store, &workspace, "Recent", "codex");
        let busy = terminal(&store, &workspace, "Busy", "codex");
        let unread = terminal(&store, &workspace, "Unread", "codex");
        let open = terminal(&store, &workspace, "Open", "codex");
        let scheduled = terminal(&store, &workspace, "Nightly", "codex");
        let idle_bot = bot(&store, &workspace, "Keeper", "ask").expect("bot");
        set_status(&store, busy.id.clone(), "working".into()).expect("busy");
        set_status(&store, unread.id.clone(), "done".into()).expect("unread");
        for id in [&old.id, &busy.id, &unread.id, &open.id, &scheduled.id, &idle_bot.id] {
            age(&store, id, 1_000);
        }
        age(&store, &recent.id, 5_000);
        crate::store::set(
            &store,
            format!("tabs:{workspace}"),
            format!(r#"{{"tabs":[{{"kind":"session","sessionId":"{}"}}],"activeId":null}}"#, open.id),
        )
        .expect("tabs");
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO routines (id, session_id, prompt, schedule, created_at, updated_at)
                     VALUES ('r', ?1, 'p', 's', 0, 0)",
                    params![scheduled.id],
                )
            })
            .expect("routine");

        assert_eq!(stale(&store, 2_000).unwrap(), vec![old.id]);
    }

    #[test]
    fn retention_reads_whole_days_and_nothing_else() {
        let (store, _) = world();
        assert_eq!(retention_days(&store).unwrap(), None);
        for (raw, days) in [("30", Some(30)), ("0", None), ("never", None), (" 7 ", Some(7))] {
            crate::settings::set(&store, RETENTION_KEY, Some(raw), crate::settings::GLOBAL).expect("set");
            assert_eq!(retention_days(&store).unwrap(), days, "{raw}");
        }
    }

    #[test]
    fn the_daemon_acts_on_retention_only_once_a_client_has_confirmed_it() {
        let (store, _) = world();
        crate::settings::set(&store, RETENTION_KEY, Some("30"), crate::settings::GLOBAL).expect("set");
        assert_eq!(retention_to_act_on(&store).unwrap(), None);
        crate::settings::merge(&store, &[]).expect("confirm");
        assert_eq!(retention_to_act_on(&store).unwrap(), Some(30));
    }

    #[test]
    fn access_reaches_every_session_and_is_not_activity() {
        let (store, ws) = world();
        let make = |kind: &str, provider: &str| {
            create(&store, ws.clone(), kind.into(), provider.into(), provider.into(), "m".into(), "".into(), "auto".into())
                .expect("session")
        };
        let claude = make("terminal", "claude");
        let opencode = make("terminal", "opencode");
        let bot = make("bot", "grok");
        age(&store, &claude.id, 1000);

        let changed = set_access_everywhere(&store, "full").expect("set");
        let ids: Vec<&str> = changed.iter().map(|row| row.id.as_str()).collect();
        for id in [&claude.id, &opencode.id, &bot.id] {
            assert!(ids.contains(&id.as_str()), "every CLI has full: {ids:?}");
        }
        let read = |id: &str| get(&store, id.to_string()).unwrap().unwrap();
        assert_eq!(read(&opencode.id).autonomy, "full");
        assert_eq!(read(&bot.id).autonomy, "full", "a bot's own access moves too");
        assert_eq!(read(&claude.id).updated_at, 1000);

        assert!(set_access_everywhere(&store, "full").expect("again").is_empty(), "nothing left to change");
    }

    /// Ask and edits are gone: what had them, and Settings' choice, become auto.
    #[test]
    fn ask_and_edits_become_auto_once() {
        let (store, ws) = world();
        let make = |name: &str| {
            create(&store, ws.clone(), "terminal".into(), name.into(), "claude".into(), "m".into(), "".into(), "auto".into())
                .expect("session")
        };
        let (asker, editor, full) = (make("A"), make("E"), make("F"));
        store
            .with(|conn| {
                conn.execute("UPDATE sessions SET autonomy = 'ask' WHERE id = ?1", params![asker.id])?;
                conn.execute("UPDATE sessions SET autonomy = 'edits' WHERE id = ?1", params![editor.id])?;
                conn.execute("UPDATE sessions SET autonomy = 'full' WHERE id = ?1", params![full.id])?;
                Ok(())
            })
            .expect("old rows");
        crate::settings::set(&store, ACCESS_KEY, Some("edits"), crate::settings::GLOBAL).expect("set");

        retire_ask_and_edits(&store).expect("migrate");
        let read = |id: &str| get(&store, id.to_string()).unwrap().unwrap().autonomy;
        assert_eq!((read(&asker.id), read(&editor.id), read(&full.id)), ("auto".into(), "auto".into(), "full".into()));
        assert_eq!(crate::settings::get(&store, ACCESS_KEY).unwrap().as_deref(), Some("auto"));
        retire_ask_and_edits(&store).expect("again: nothing to do");
    }

    #[test]
    fn the_old_bypass_switch_becomes_full_access_once() {
        let (store, ws) = world();
        let asker = create(&store, ws, "terminal".into(), "A".into(), "claude".into(), "m".into(), "".into(), "auto".into())
            .expect("session");
        bypass_to_access(&store).expect("off: nothing to do");
        assert_eq!(get(&store, asker.id.clone()).unwrap().unwrap().autonomy, "auto");

        crate::settings::set(&store, BYPASS_KEY, Some("on"), crate::settings::GLOBAL).expect("set");
        bypass_to_access(&store).expect("migrate");
        assert_eq!(get(&store, asker.id.clone()).unwrap().unwrap().autonomy, "full");
        assert_eq!(crate::settings::get(&store, ACCESS_KEY).unwrap().as_deref(), Some("full"));
        assert_eq!(crate::settings::get(&store, BYPASS_KEY).unwrap(), None);
    }

    #[test]
    fn only_placeholder_names_read_as_unnamed() {
        assert!(is_placeholder_name("New session", "codex"));
        assert!(is_placeholder_name("codex", "codex"));
        assert!(is_placeholder_name("codex 12", "codex"));
        assert!(!is_placeholder_name("codex 2b", "codex"));
        assert!(!is_placeholder_name("codex ", "codex"));
        assert!(!is_placeholder_name("codexer", "codex"));
        assert!(!is_placeholder_name("Refactor", "codex"));
    }

    #[test]
    fn the_sweep_keeps_what_was_named_spoken_in_or_open() {
        let (store, workspace) = world();
        let empty = terminal(&store, &workspace, "codex", "codex");
        // What a new session is called since sessions stopped taking the provider's name.
        let fresh = terminal(&store, &workspace, PLACEHOLDER_NAME, "claude");
        let named = terminal(&store, &workspace, "Refactor", "codex");
        let spoken = terminal(&store, &workspace, "codex 2", "codex");
        set_provider_session(&store, spoken.id.clone(), "rollout".into()).expect("bind");
        let open = terminal(&store, &workspace, "codex 3", "codex");
        // A provider whose files Crew does not read counts as spoken, so it stays.
        let unread = terminal(&store, &workspace, "other", "other");
        let planner = bot(&store, &workspace, "codex", "ask").expect("bot");
        crate::store::set(
            &store,
            format!("tabs:{workspace}"),
            format!(r#"{{"tabs":[{{"kind":"session","sessionId":"{}"}}],"activeId":null}}"#, open.id),
        )
        .expect("tabs");

        assert!(is_disposable(&store, empty.id.clone()).unwrap());
        assert!(is_disposable(&store, fresh.id.clone()).unwrap());
        assert_eq!(sweep_disposable(&store).unwrap(), 2);
        assert!(get(&store, empty.id).unwrap().is_none());
        assert!(get(&store, fresh.id).unwrap().is_none());
        for kept in [named.id, spoken.id, open.id, unread.id, planner.id] {
            assert!(get(&store, kept).unwrap().is_some());
        }
    }

    /// What was said in a session is in Crew's transcript, which the
    /// provider's own store does not always show.
    #[test]
    fn a_session_with_a_transcript_of_its_own_is_never_swept() {
        let (store, workspace) = world();
        let silent = terminal(&store, &workspace, "codex", "codex");
        let chat = terminal(&store, &workspace, "codex", "codex");
        let hub = crate::transcript::TranscriptHub::new(store.clone());
        hub.append_user(&chat.id, "hi", false, None, None);
        hub.flush(&chat.id);

        assert!(is_disposable(&store, silent.id.clone()).unwrap());
        assert!(!is_disposable(&store, chat.id.clone()).unwrap());
        assert_eq!(sweep_disposable(&store).unwrap(), 1);
        assert!(get(&store, silent.id).unwrap().is_none());
        assert!(get(&store, chat.id).unwrap().is_some());
    }

    /// A session left on a provider Crew no longer drives has nothing Crew can
    /// read of its CLI's conversation, so it counts as spoken and stays for
    /// the user to read, move or delete.
    #[test]
    fn a_cursor_session_is_never_swept() {
        let (store, workspace) = world();
        let left = terminal(&store, &workspace, "cursor", "cursor");
        assert!(!is_disposable(&store, left.id.clone()).unwrap());
        assert_eq!(sweep_disposable(&store).unwrap(), 0);
        assert!(get(&store, left.id).unwrap().is_some());
    }

    /// Cursor is retired: its sessions refuse anything sent to them with one
    /// message, and cannot move to another provider either. The others pass.
    #[test]
    fn a_retired_providers_session_is_read_only() {
        assert!(is_retired_provider("cursor"));
        assert!(!crate::tools::provider_names().iter().any(|id| is_retired_provider(id)), "no retired provider is offered");
        assert_eq!(retired_refusal("cursor").as_deref(), Some(CURSOR_RETIRED));
        assert_eq!(retired_refusal("grok"), None);
        let (store, workspace) = world();
        let left = terminal(&store, &workspace, "cursor", "cursor");
        assert_eq!(refuse_retired(&left).unwrap_err(), CURSOR_RETIRED);
        assert!(refuse_retired(&terminal(&store, &workspace, "grok", "grok")).is_ok());
        let refused =
            switch_provider(&store, left.id.clone(), "grok".into(), String::new(), String::new(), String::new(), "ask".into());
        assert_eq!(refused.unwrap_err(), CURSOR_RETIRED);
        assert_eq!(get(&store, left.id).unwrap().unwrap().provider, "cursor");
    }

    fn branched(store: &Store, workspace: &str, tree: &str) -> Session {
        create_in_worktree(
            store,
            workspace.to_string(),
            "bot".into(),
            "Branched".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
            Some(tree.into()),
        )
        .expect("bot")
    }

    fn a_folder() -> String {
        let dir = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).expect("dir");
        dir.to_string_lossy().into_owned()
    }

    #[test]
    fn a_session_works_in_its_worktree_or_else_the_workspace_folder() {
        let (store, workspace) = world();
        let root = crate::workspace::get(&store, workspace.clone()).unwrap().unwrap().path;
        let main = bot(&store, &workspace, "Main", "ask").expect("bot");
        let tree = a_folder();
        let branched = branched(&store, &workspace, &tree);

        assert_eq!(main.worktree, None);
        assert_eq!(cwd(&store, &main).unwrap(), root);
        let read = get(&store, branched.id.clone()).unwrap().unwrap();
        assert_eq!(read.worktree.as_deref(), Some(tree.as_str()), "the worktree did not survive a read");
        assert_eq!(cwd(&store, &read).unwrap(), tree);
        let listed = list(&store, workspace).unwrap();
        assert_eq!(listed.iter().filter(|s| s.worktree.is_some()).count(), 1);
    }

    /// Removed outside Crew, a worktree leaves its sessions to the workspace
    /// folder, not to whatever folder a process would fall back to. The row
    /// keeps the path, so the worktree made again is theirs again.
    #[test]
    fn a_session_whose_worktree_is_gone_works_in_the_workspace_folder() {
        let (store, workspace) = world();
        let root = crate::workspace::get(&store, workspace.clone()).unwrap().unwrap().path;
        let tree = a_folder();
        let session = branched(&store, &workspace, &tree);

        std::fs::remove_dir(&tree).expect("remove");
        let read = get(&store, session.id.clone()).unwrap().unwrap();
        assert_eq!(cwd(&store, &read).unwrap(), root);
        assert_eq!(folder(read.worktree.as_deref(), root.clone()), root);
        assert_eq!(read.worktree.as_deref(), Some(tree.as_str()), "the row forgot its worktree");

        std::fs::create_dir_all(&tree).expect("again");
        assert_eq!(cwd(&store, &read).unwrap(), tree);
    }

    /// An empty path from the window is no path, not a folder named "".
    #[test]
    fn an_empty_worktree_is_the_workspace_folder() {
        let (store, workspace) = world();
        let made = create_in_worktree(
            &store,
            workspace,
            "terminal".into(),
            "claude".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
            Some(String::new()),
        )
        .expect("terminal");
        assert_eq!(made.worktree, None);
    }

    #[test]
    fn only_the_sessions_in_a_worktree_are_found_in_it() {
        let (store, workspace) = world();
        let make = |name: &str, worktree: Option<&str>| {
            create_in_worktree(
                &store,
                workspace.clone(),
                "bot".into(),
                name.into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "ask".into(),
                worktree.map(Into::into),
            )
            .expect("bot")
            .id
        };
        let a = make("A", Some("/wt/feat"));
        let b = make("B", Some("/wt/feat"));
        make("C", Some("/wt/other"));
        make("D", None);

        let mut found = in_worktree(&store, "/wt/feat").unwrap();
        found.sort();
        let mut wanted = vec![a, b];
        wanted.sort();
        assert_eq!(found, wanted);
    }

    #[test]
    fn deleting_a_workspace_takes_its_sessions_with_it() {
        let (store, workspace) = world();
        let made = bot(&store, &workspace, "Planner", "ask").expect("bot");

        crate::workspace::delete(&store, workspace).expect("delete");

        assert!(get(&store, made.id).unwrap().is_none(), "an orphaned session survived");
    }

    fn draft(store: &Store, id: &str) -> String {
        let key = format!("draft:session:{id}");
        crate::store::set(store, key.clone(), "typed".into()).expect("draft");
        key
    }

    fn kept(store: &Store, key: &str) -> bool {
        crate::store::get(store, key.to_string()).expect("get").is_some()
    }

    /// What was typed and never sent in a session nobody can open again is not
    /// kept. Another session's draft, and the start screen's, are untouched.
    #[test]
    fn a_deleted_session_takes_its_draft_and_no_other() {
        let (store, workspace) = world();
        let gone = terminal(&store, &workspace, "Refactor", "claude");
        let other = terminal(&store, &workspace, "Review", "claude");
        let (lost, stays) = (draft(&store, &gone.id), draft(&store, &other.id));
        let start = format!("draft:start:{workspace}");
        crate::store::set(&store, start.clone(), "typed".into()).expect("start");

        delete(&store, gone.id).expect("delete");

        assert!(!kept(&store, &lost), "the draft outlived its session");
        assert!(kept(&store, &stays), "another session's draft went too");
        assert!(kept(&store, &start), "the start screen's draft went too");
    }

    /// The draft goes however the row does: with the bot it belongs to, or as a
    /// run that is over or was left behind.
    #[test]
    fn a_draft_goes_with_its_session_whichever_way_the_session_goes() {
        let (store, workspace) = world();
        let planner = bot(&store, &workspace, "Planner", "ask").expect("bot");
        let its_run = create_run(&store, &planner, "r1", "routine").expect("run");
        let lasting = bot(&store, &workspace, "Lasting", "ask").expect("bot");
        let over = create_run(&store, &lasting, "r2", "routine").expect("run");
        let left = create_run(&store, &lasting, "r3", "routine").expect("run");
        let [of_planner, of_its_run, of_lasting, of_over, of_left] =
            [&planner, &its_run, &lasting, &over, &left].map(|session| draft(&store, &session.id));

        // The bot's row takes its session and its runs through the foreign key.
        delete(&store, planner.id).expect("delete");
        assert!(!kept(&store, &of_planner), "the draft outlived its bot");
        assert!(!kept(&store, &of_its_run), "the draft outlived the run of a bot that is gone");

        delete_run(&store, &over.id).expect("delete run");
        assert!(!kept(&store, &of_over), "the draft outlived a run that is over");
        assert!(kept(&store, &of_left));
        sweep_runs(&store).expect("sweep runs");
        assert!(!kept(&store, &of_left), "the draft outlived a run left behind");
        assert!(kept(&store, &of_lasting), "a session still there lost its draft");
    }

    /// Typed in, a session is not one whose deletion loses nothing: closing its
    /// tab and starting the daemon again would take the text with the row. The
    /// draft sent or cleared, it is disposable again.
    #[test]
    fn a_session_with_a_draft_is_not_disposable_until_the_draft_is_gone() {
        let (store, workspace) = world();
        let typed_in = terminal(&store, &workspace, PLACEHOLDER_NAME, "claude");
        let untouched = terminal(&store, &workspace, PLACEHOLDER_NAME, "claude");
        let its_draft = draft(&store, &typed_in.id);

        assert!(!is_disposable(&store, typed_in.id.clone()).unwrap(), "the window was told its draft may go");
        assert!(is_disposable(&store, untouched.id.clone()).unwrap());
        assert_eq!(sweep_disposable(&store).unwrap(), 1);
        assert!(get(&store, untouched.id).unwrap().is_none(), "a session with nothing in it was kept");
        assert!(get(&store, typed_in.id.clone()).unwrap().is_some(), "the sweep took a session with a draft");
        assert_eq!(crate::store::get(&store, its_draft.clone()).unwrap().as_deref(), Some("typed"), "the draft was lost");

        crate::store::delete(&store, its_draft).expect("cleared");
        assert!(is_disposable(&store, typed_in.id.clone()).unwrap());
        assert_eq!(sweep_disposable(&store).unwrap(), 1);
        assert!(get(&store, typed_in.id).unwrap().is_none(), "the session outlived its draft");
    }
}
