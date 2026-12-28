//! The system prompt a conversation started with, and what it has been told since.
//!
//! A provider caches the prompt it was given, and a conversation carries on
//! while that is cheap. So a session keeps the text its conversation began
//! with and hands that same text to every process or turn that carries the
//! conversation on. What the user changes afterwards (a bot's description and
//! rules, the workspace's) reaches the session as a note at the start of its
//! next turn, with only what changed (see [`crate::prompts::description_update`]).
//!
//! A row per session: the text, the conversation it holds for, what the
//! session knows of the user's parts (`seen`), and what those parts were when
//! the text was written (`base`). `seen` is moved by the notes a turn sends
//! and by what a bot changes itself with its own tools; it goes back to `base`
//! when the conversation loses the notes (a compaction, a new conversation
//! under the same text).

use rusqlite::{params, OptionalExtension};

use crate::prompts::Parts;
use crate::store::{now_millis, Store};

pub const MIGRATION_V59: &str = "
CREATE TABLE IF NOT EXISTS session_prompts (
  session_id   TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  conversation TEXT,
  text         TEXT NOT NULL,
  seen         TEXT NOT NULL,
  base         TEXT NOT NULL,
  updated_at   INTEGER NOT NULL
);";

/// What a provider's compaction says in the chat (`HarnessEvent::SessionNote`):
/// the transcript hub reads it to say the notes are gone from the conversation.
pub const COMPACTED: &str = "Context compacted";

/// A session's prompt as it was written.
#[derive(Clone, Debug, PartialEq)]
pub struct Frozen {
    /// The provider conversation the text was given to; None until it is
    /// known (a first turn binds it).
    pub conversation: Option<String>,
    /// The system prompt; empty when the session is given none.
    pub text: String,
    /// What the session knows of the user's parts.
    pub seen: Parts,
    /// The user's parts as `text` has them.
    pub base: Parts,
}

fn parse(text: String) -> Parts {
    serde_json::from_str(&text).unwrap_or_default()
}

fn write(parts: &Parts) -> String {
    serde_json::to_string(parts).unwrap_or_else(|_| "{}".into())
}

pub fn get(store: &Store, session_id: &str) -> Option<Frozen> {
    store
        .with(|conn| {
            conn.query_row(
                "SELECT conversation, text, seen, base FROM session_prompts WHERE session_id = ?1",
                params![session_id],
                |row| {
                    Ok(Frozen {
                        conversation: row.get::<_, Option<String>>(0)?.filter(|id| !id.is_empty()),
                        text: row.get(1)?,
                        seen: parse(row.get(2)?),
                        base: parse(row.get(3)?),
                    })
                },
            )
            .optional()
        })
        .ok()
        .flatten()
}

pub fn put(store: &Store, session_id: &str, frozen: &Frozen) {
    let _ = store.with(|conn| {
        conn.execute(
            "INSERT INTO session_prompts (session_id, conversation, text, seen, base, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (session_id) DO UPDATE SET
               conversation = ?2, text = ?3, seen = ?4, base = ?5, updated_at = ?6",
            params![session_id, frozen.conversation, frozen.text, write(&frozen.seen), write(&frozen.base), now_millis()],
        )
        .map(|_| ())
    });
}

pub fn clear(store: &Store, session_id: &str) {
    let _ = store.with(|conn| conn.execute("DELETE FROM session_prompts WHERE session_id = ?1", params![session_id]).map(|_| ()));
}

/// What the session knows now: the notes of this turn are in its message.
pub fn set_seen(store: &Store, session_id: &str, seen: &Parts) {
    let _ = store.with(|conn| {
        conn.execute(
            "UPDATE session_prompts SET seen = ?2, updated_at = ?3 WHERE session_id = ?1",
            params![session_id, write(seen), now_millis()],
        )
        .map(|_| ())
    });
}

/// The session was handed the notes of `changes`: what it knows moves to `now`
/// for those parts alone, so what its own tools changed meanwhile (`absorb_*`) stays.
pub fn mark_seen(store: &Store, session_id: &str, now: &Parts, changes: &Changes) {
    update_seen(store, session_id, |seen| {
        if changes.name {
            seen.name = now.name.clone();
        }
        if changes.description {
            seen.description = now.description.clone();
        }
        if changes.workspace {
            seen.workspace = now.workspace.clone();
        }
        if changes.text {
            seen.untold = false;
        }
        for id in changes.added.iter().chain(&changes.edited) {
            if let Some(digest) = now.rules.get(id) {
                seen.rules.insert(*id, digest.clone());
            }
        }
        for id in &changes.removed {
            seen.rules.remove(id);
        }
    });
}

/// Reads the row's `seen`, changes it and writes it back in one step: a bot's
/// tools run in the middle of a turn, beside whatever else writes it.
fn update_seen(store: &Store, session_id: &str, change: impl FnOnce(&mut Parts)) {
    let _ = store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        update_seen_in(&tx, session_id, change)?;
        tx.commit()
    });
}

/// [`update_seen`] on a connection that is already in a transaction of its own.
fn update_seen_in(conn: &rusqlite::Connection, session_id: &str, change: impl FnOnce(&mut Parts)) -> rusqlite::Result<()> {
    let seen: Option<String> = conn
        .query_row("SELECT seen FROM session_prompts WHERE session_id = ?1", params![session_id], |row| row.get(0))
        .optional()?;
    if let Some(seen) = seen {
        let mut seen = parse(seen);
        change(&mut seen);
        conn.execute(
            "UPDATE session_prompts SET seen = ?2, updated_at = ?3 WHERE session_id = ?1",
            params![session_id, write(&seen), now_millis()],
        )?;
    }
    Ok(())
}

/// The provider bound `conversation` to the session. A row with none takes it
/// (the first turn). One for another conversation, the CLI having moved on
/// under the same process (`/clear`), keeps its text and moves to the new
/// conversation, which has none of the notes: `seen` goes back to `base`.
pub fn bind(store: &Store, session_id: &str, conversation: &str) {
    if conversation.is_empty() {
        return;
    }
    let _ = store.with(|conn| {
        conn.execute(
            "UPDATE session_prompts
             SET seen = CASE WHEN conversation IS NULL OR conversation = '' THEN seen ELSE base END,
                 conversation = ?2, updated_at = ?3
             WHERE session_id = ?1 AND (conversation IS NULL OR conversation != ?2)",
            params![session_id, conversation, now_millis()],
        )
        .map(|_| ())
    });
}

/// The conversation lost what it was told after the text was written (a
/// compaction): the next turn says again what changed since the text.
pub fn resend(store: &Store, session_id: &str) {
    let _ = store.with(|conn| {
        conn.execute(
            "UPDATE session_prompts SET seen = base, updated_at = ?2 WHERE session_id = ?1",
            params![session_id, now_millis()],
        )
        .map(|_| ())
    });
}

/// Sessions whose compaction the hook has handed the notes back for, until
/// that compaction is noted.
static HANDED_BACK: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// The compaction that is about to be noted had its notes handed back by the
/// `SessionStart` hook: the conversation has them, so it is not told again.
pub fn handed_back(session_id: &str) {
    let mut held = HANDED_BACK.lock().unwrap_or_else(|e| e.into_inner());
    if !held.iter().any(|id| id == session_id) {
        held.push(session_id.to_string());
    }
}

/// Whether the compaction being noted was one the hook handed the notes back
/// for. Asked once per compaction.
pub fn take_handed_back(session_id: &str) -> bool {
    let mut held = HANDED_BACK.lock().unwrap_or_else(|e| e.into_inner());
    let before = held.len();
    held.retain(|id| id != session_id);
    held.len() != before
}

/// A bot changed its own description: it knows, so it is not told.
pub fn absorb_description(store: &Store, session_id: &str, description: &str) {
    let digest = crate::prompts::description_digest(description);
    update_seen(store, session_id, |seen| seen.description = digest);
}

/// A session changed the workspace's description or rules itself: it knows, so it is not told, if
/// it knew the workspace as it was (`before`). One that did not is told the whole block as a note.
/// Inside the transaction that made the change, so a change that lands between is never absorbed.
pub fn absorb_workspace_in(conn: &rusqlite::Connection, session_id: &str, before: &str, after: &str) -> rusqlite::Result<()> {
    update_seen_in(conn, session_id, |seen| {
        if seen.workspace == before {
            seen.workspace = after.to_string();
        }
    })
}

/// A bot added or edited one of its rules (`digest`), or removed it (None).
pub fn absorb_rule(store: &Store, session_id: &str, rule_id: i64, digest: Option<String>) {
    update_seen(store, session_id, |seen| match digest {
        Some(digest) => {
            seen.rules.insert(rule_id, digest);
        }
        None => {
            seen.rules.remove(&rule_id);
        }
    });
}

/// What differs between what a session knows and what is so now.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Changes {
    /// The text itself was written again, and the conversation has only read the earlier one.
    pub text: bool,
    pub name: bool,
    pub description: bool,
    pub workspace: bool,
    pub added: Vec<i64>,
    pub edited: Vec<i64>,
    pub removed: Vec<i64>,
}

impl Changes {
    pub fn is_empty(&self) -> bool {
        *self == Changes::default()
    }
}

/// Which parts of `now` differ from `seen`. For a session that has no name,
/// description or rules in its parts (a subagent's), those never differ.
pub fn diff(seen: &Parts, now: &Parts) -> Changes {
    let mut changes = Changes {
        text: seen.untold && !now.untold,
        name: seen.name != now.name,
        description: seen.description != now.description,
        workspace: seen.workspace != now.workspace,
        ..Changes::default()
    };
    for (id, digest) in &now.rules {
        match seen.rules.get(id) {
            None => changes.added.push(*id),
            Some(known) if known != digest => changes.edited.push(*id),
            Some(_) => {}
        }
    }
    changes.removed = seen.rules.keys().filter(|id| !now.rules.contains_key(id)).copied().collect();
    changes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (Store, String) {
        let dir = crate::test_dir::root().join(format!("crew-prompt-state-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let root = dir.join("w");
        std::fs::create_dir_all(&root).expect("root");
        let workspace = crate::workspace::create(&store, "w".into(), root.to_string_lossy().into()).expect("workspace");
        let session = crate::session::create(
            &store,
            workspace.id,
            "bot".into(),
            "Lead".into(),
            "claude".into(),
            "claude-opus-5".into(),
            "".into(),
            "ask".into(),
        )
        .expect("session");
        (store, session.id)
    }

    fn parts(description: &str, rules: &[(i64, &str)]) -> Parts {
        Parts {
            name: "n".into(),
            description: description.into(),
            workspace: "w".into(),
            rules: rules.iter().map(|(id, digest)| (*id, digest.to_string())).collect(),
            untold: false,
        }
    }

    fn frozen(conversation: Option<&str>) -> Frozen {
        Frozen {
            conversation: conversation.map(str::to_string),
            text: "the prompt".into(),
            seen: parts("d1", &[(1, "a")]),
            base: parts("d1", &[(1, "a")]),
        }
    }

    #[test]
    fn a_diff_names_what_changed_and_nothing_else() {
        let seen = parts("d1", &[(1, "a"), (2, "b"), (3, "c")]);
        assert!(diff(&seen, &seen.clone()).is_empty());
        assert_eq!(
            diff(&seen, &Parts { description: "d2".into(), ..seen.clone() }),
            Changes { description: true, ..Changes::default() }
        );
        assert_eq!(diff(&seen, &Parts { name: "m".into(), ..seen.clone() }), Changes { name: true, ..Changes::default() });
        assert_eq!(
            diff(&seen, &Parts { workspace: "x".into(), ..seen.clone() }),
            Changes { workspace: true, ..Changes::default() }
        );
        let now = parts("d1", &[(1, "a"), (2, "B"), (4, "d")]);
        assert_eq!(diff(&seen, &now), Changes { added: vec![4], edited: vec![2], removed: vec![3], ..Changes::default() });
    }

    #[test]
    fn a_row_is_kept_bound_moved_and_cleared() {
        let (store, id) = store();
        assert_eq!(get(&store, &id), None);
        put(&store, &id, &frozen(None));
        assert_eq!(get(&store, &id), Some(frozen(None)));
        // The first turn binds a conversation: the row takes it.
        let mut moved = frozen(None);
        moved.seen = parts("d2", &[(1, "a")]);
        put(&store, &id, &moved);
        bind(&store, &id, "c1");
        let row = get(&store, &id).expect("row");
        assert_eq!(
            (row.conversation.as_deref(), row.seen.description.as_str()),
            (Some("c1"), "d2"),
            "adopting keeps what was seen"
        );
        // The same id again changes nothing.
        bind(&store, &id, "c1");
        assert_eq!(get(&store, &id).expect("row").seen.description, "d2");
        // The CLI moved to another conversation under the same text: it has
        // none of the notes, so what it knows goes back to the text's.
        bind(&store, &id, "c2");
        let row = get(&store, &id).expect("row");
        assert_eq!(
            (row.conversation.as_deref(), row.seen.description.as_str(), row.text.as_str()),
            (Some("c2"), "d1", "the prompt")
        );
        clear(&store, &id);
        assert_eq!(get(&store, &id), None);
    }

    #[test]
    fn a_compaction_sends_again_what_the_text_does_not_say() {
        let (store, id) = store();
        let mut row = frozen(Some("c1"));
        row.seen = parts("d2", &[(1, "a"), (5, "e")]);
        put(&store, &id, &row);
        resend(&store, &id);
        assert_eq!(get(&store, &id).expect("row").seen, row.base);
    }

    #[test]
    fn what_a_bot_changes_itself_is_absorbed_in_one_step() {
        let (store, id) = store();
        put(&store, &id, &frozen(Some("c1")));
        absorb_description(&store, &id, "  a new job ");
        absorb_rule(&store, &id, 2, Some("b".into()));
        absorb_rule(&store, &id, 1, None);
        let seen = get(&store, &id).expect("row").seen;
        assert_eq!(seen.description, crate::prompts::description_digest("a new job"));
        assert_eq!(seen.rules.into_iter().collect::<Vec<_>>(), [(2, "b".to_string())]);
        // No row, nothing to do.
        absorb_description(&store, "nobody", "x");
        assert_eq!(get(&store, "nobody"), None);
    }
}
