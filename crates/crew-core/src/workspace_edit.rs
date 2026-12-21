//! Writing to the workspace's description, rules and icon from a session: what the
//! tool, a confirmed card and an unattended change all do, so the three say the
//! same thing (`memory.rs` is the bot's own).
//!
//! What a workspace says is for everyone who works in it, so the chat line says
//! so: "Saved for the whole workspace: …" is the one moment the user can say "no,
//! not there" when the session decided where an order goes itself.
//!
//! The session that writes knows what it wrote: its `seen` moves with it
//! (`prompt_state::absorb_workspace_in`, in the transaction of the change itself), and every other session is told at its
//! next turn like any change of the workspace.

use crew_protocol::NoteKind;

use crate::memory::Applied;
use crate::prompts::Workspace;
use crate::rules::{self, Change, Done, Owner, Refused};
use crate::store::Store;
use crate::transcript::TranscriptHub;
use crate::workspace_icon::{self, Proposed};

/// What a refusal says, in the workspace's words (`Refused::say` is the bot's).
pub fn say(refused: &Refused) -> String {
    match refused {
        Refused::Unknown { id, ids } if ids.is_empty() => {
            format!("No rule {}: the workspace has none.", Owner::Workspace("").label(*id))
        }
        Refused::Unknown { id, ids } => format!(
            "No rule {}. The workspace's rules are {}.",
            Owner::Workspace("").label(*id),
            ids.iter().map(|id| Owner::Workspace("").label(*id)).collect::<Vec<_>>().join(", ")
        ),
        other => other.say(),
    }
}

/// The rule `id` of the workspace, or why there is none.
pub fn rule(store: &Store, workspace_id: &str, id: i64) -> Result<rules::Rule, Refused> {
    let all = rules::list(store, Owner::Workspace(workspace_id)).unwrap_or_default();
    all.iter()
        .find(|rule| rule.id == id)
        .cloned()
        .ok_or_else(|| Refused::Unknown { id, ids: all.iter().map(|rule| rule.id).collect() })
}

/// What a write came to when it did not simply happen.
enum Stop {
    /// What it was about is not what the agent saw.
    Stale,
    Refused(String),
}

/// How a write that was asked to check came out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Wrote {
    Applied(Applied),
    /// What it replaces was not what the agent saw, so nothing was touched.
    Stale,
}

impl Wrote {
    /// For a write that checked nothing: it cannot have gone stale.
    fn made(self) -> Result<Applied, String> {
        match self {
            Wrote::Applied(applied) => Ok(applied),
            Wrote::Stale => Err("It changed meanwhile".to_string()),
        }
    }
}

/// The digest of the `<workspace>` block as it is in `conn`, as [`crate::prompts::workspace_digest`] has it.
fn digest_in(conn: &rusqlite::Connection, workspace_id: &str) -> rusqlite::Result<String> {
    use rusqlite::OptionalExtension;
    let row: Option<(String, String)> = conn
        .query_row("SELECT name, description FROM workspaces WHERE id = ?1", [workspace_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    let Some((name, description)) = row else { return Ok(String::new()) };
    let workspace =
        Workspace { name, id: workspace_id.to_string(), description, rules: rules::read(conn, Owner::Workspace(workspace_id))? };
    Ok(crate::prompts::workspace_digest(Some(&workspace)))
}

/// `make`, which checks and changes the workspace, in one transaction with the digest before and after and what
/// `session_id` knows of it: the check is of what is there at that moment, and the session moves along only past its
/// own change, so one that lands meanwhile is still told as a note. Windows are told once it is committed.
fn moving<T>(
    store: &Store,
    session_id: &str,
    workspace_id: &str,
    make: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<Result<T, Stop>>,
) -> Result<Option<T>, String> {
    let made = store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let before = digest_in(&tx, workspace_id)?;
        let made = make(&tx)?;
        if made.is_ok() {
            let after = digest_in(&tx, workspace_id)?;
            crate::prompt_state::absorb_workspace_in(&tx, session_id, &before, &after)?;
            tx.commit()?;
        }
        Ok(made)
    })?;
    match made {
        Ok(made) => {
            store.workspace_changed(workspace_id);
            // A window open on the session re-reads it.
            store.session_changed(session_id);
            Ok(Some(made))
        }
        Err(Stop::Stale) => Ok(None),
        Err(Stop::Refused(why)) => Err(why),
    }
}

/// Replaces the workspace's description, if it is `expect` when given. Quiet: the chat's line is
/// [`write_description`]'s, or the card's own.
pub fn apply_description(
    store: &Store,
    session_id: &str,
    workspace_id: &str,
    body: &str,
    expect: Option<&str>,
) -> Result<Wrote, String> {
    let made = moving(store, session_id, workspace_id, |conn| {
        if let Some(expect) = expect {
            let now: String =
                conn.query_row("SELECT description FROM workspaces WHERE id = ?1", [workspace_id], |row| row.get(0))?;
            if now != expect {
                return Ok(Err(Stop::Stale));
            }
        }
        if let Err(why) = crate::central_registry::may_edit(conn) {
            return Ok(Err(Stop::Refused(why)));
        }
        conn.execute("UPDATE workspaces SET description = ?2 WHERE id = ?1", rusqlite::params![workspace_id, body.trim()])?;
        Ok(Ok(()))
    })?;
    Ok(match made {
        Some(()) => Wrote::Applied(Applied {
            answer: "Workspace description changed".into(),
            note: Some(format!("Workspace description changed: {}", crate::confirmations::quoted(Some(body)))),
            label: String::new(),
        }),
        None => Wrote::Stale,
    })
}

/// [`apply_description`] with nothing to check, and the chat says what it did.
pub fn write_description(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    workspace_id: &str,
    body: &str,
) -> Result<Applied, String> {
    tell(transcripts, session_id, apply_description(store, session_id, workspace_id, body, None)?.made()?)
}

/// Makes `change` in the workspace's rules; an edit or a remove goes through only if the rule still says `expect`,
/// when given. Quiet, like [`apply_description`].
pub fn apply_rule(
    store: &Store,
    session_id: &str,
    workspace_id: &str,
    change: Change,
    expect: Option<&str>,
) -> Result<Wrote, String> {
    let owner = Owner::Workspace(workspace_id);
    let done = moving(store, session_id, workspace_id, |conn| {
        if let (Some(expect), Change::Edit { id, .. } | Change::Remove(id)) = (expect, &change) {
            let there = rules::read(conn, owner)?.into_iter().find(|rule| rule.id == *id);
            if there.is_none_or(|rule| rule.body != expect) {
                return Ok(Err(Stop::Stale));
            }
        }
        if let Err(why) = crate::central_registry::may_edit(conn) {
            return Ok(Err(Stop::Refused(why)));
        }
        Ok(rules::apply_one(conn, owner, change)?.map_err(|refused| Stop::Refused(say(&refused))))
    })?;
    let Some(done) = done else { return Ok(Wrote::Stale) };
    let quoted = |rule: &rules::Rule| crate::confirmations::quoted(Some(&rule.body));
    let label = |rule: &rules::Rule| owner.label(rule.id);
    Ok(Wrote::Applied(match &done {
        Done::Added(rule) | Done::Owned(rule) => Applied {
            answer: format!("added {} to the workspace's rules", label(rule)),
            note: Some(format!("Saved for the whole workspace: {}", quoted(rule))),
            label: label(rule),
        },
        Done::Repeated(rule) => Applied { answer: format!("already {}", label(rule)), note: None, label: label(rule) },
        Done::Edited(rule) => Applied {
            answer: format!("edited {}", label(rule)),
            note: Some(format!("Workspace rule changed: {}", quoted(rule))),
            label: label(rule),
        },
        Done::Removed(rule) => Applied {
            answer: format!("removed {}", label(rule)),
            note: Some(format!("Removed from the workspace rules: {}", quoted(rule))),
            label: label(rule),
        },
    }))
}

/// [`apply_rule`] with nothing to check, and the chat says what it did.
pub fn write_rule(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    workspace_id: &str,
    change: Change,
) -> Result<Applied, String> {
    tell(transcripts, session_id, apply_rule(store, session_id, workspace_id, change, None)?.made()?)
}

/// Makes `icon` the workspace's, if the one it has is still `expect` when given. Quiet, like [`apply_description`].
/// No prompt says the icon, so there is nothing for the session to know.
pub fn apply_icon(
    store: &Store,
    session_id: &str,
    workspace_id: &str,
    icon: &Proposed,
    expect: Option<&str>,
) -> Result<Wrote, String> {
    if expect.is_some_and(|expect| workspace_icon::current(store, workspace_id).as_deref() != Ok(expect)) {
        return Ok(Wrote::Stale);
    }
    workspace_icon::apply(store, workspace_id, icon)?;
    store.workspace_changed(workspace_id);
    store.session_changed(session_id);
    Ok(Wrote::Applied(Applied {
        answer: "Workspace icon changed".into(),
        note: Some("Workspace icon changed".into()),
        label: String::new(),
    }))
}

/// [`apply_icon`] with nothing to check, and the chat says what it did.
pub fn write_icon(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    workspace_id: &str,
    icon: &Proposed,
) -> Result<Applied, String> {
    tell(transcripts, session_id, apply_icon(store, session_id, workspace_id, icon, None)?.made()?)
}

fn tell(transcripts: &TranscriptHub, session_id: &str, applied: Applied) -> Result<Applied, String> {
    if let Some(note) = &applied.note {
        transcripts.append_system(session_id, note, NoteKind::Note);
    }
    Ok(applied)
}
