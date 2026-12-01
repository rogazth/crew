//! Writing to the workspace's description and rules from a session: what the
//! tool, a confirmed card and an unattended change all do, so the three say the
//! same thing (`memory.rs` is the bot's own).
//!
//! What a workspace says is for everyone who works in it, so the chat line says
//! so: "Saved for the whole workspace: …" is the one moment the user can say "no,
//! not there" when the session decided where an order goes itself.
//!
//! The session that writes knows what it wrote: its `seen` moves with it
//! (`prompt_state::absorb_workspace`), and every other session is told at its
//! next turn like any change of the workspace.

use crew_protocol::NoteKind;

use crate::memory::Applied;
use crate::prompts::Workspace;
use crate::rules::{self, Change, Done, Owner, Refused};
use crate::store::Store;
use crate::transcript::TranscriptHub;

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
    all.iter().find(|rule| rule.id == id).cloned().ok_or_else(|| Refused::Unknown { id, ids: all.iter().map(|rule| rule.id).collect() })
}

/// `make`, which changes the workspace, and then what `session_id` knows of it: it moves along only
/// if it was up to date, so a change made meanwhile is still told as a note.
fn moving<T>(store: &Store, session_id: &str, workspace_id: &str, make: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let digest = || crate::prompts::workspace_digest(Workspace::read(store, workspace_id).as_ref());
    let before = digest();
    let made = make()?;
    crate::prompt_state::absorb_workspace(store, session_id, &before, &digest());
    // A window open on the session re-reads it.
    store.session_changed(session_id);
    Ok(made)
}

/// Replaces the workspace's description. Quiet: the chat's line is [`write_description`]'s, or the card's own.
pub fn apply_description(store: &Store, session_id: &str, workspace_id: &str, body: &str) -> Result<Applied, String> {
    moving(store, session_id, workspace_id, || crate::workspace::set_description(store, workspace_id, body))?;
    Ok(Applied {
        answer: "Workspace description changed".into(),
        note: Some(format!("Workspace description changed: {}", crate::confirmations::quoted(Some(body)))),
        label: String::new(),
    })
}

/// [`apply_description`], and the chat says what it did.
pub fn write_description(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    workspace_id: &str,
    body: &str,
) -> Result<Applied, String> {
    tell(transcripts, session_id, apply_description(store, session_id, workspace_id, body)?)
}

/// Makes `change` in the workspace's rules. Quiet, like [`apply_description`].
pub fn apply_rule(store: &Store, session_id: &str, workspace_id: &str, change: Change) -> Result<Applied, String> {
    let owner = Owner::Workspace(workspace_id);
    let done = moving(store, session_id, workspace_id, || {
        let done = rules::apply(store, owner, vec![change])?.map_err(|refused| say(&refused))?;
        done.into_iter().next().ok_or_else(|| "Nothing was changed".to_string())
    })?;
    let quoted = |rule: &rules::Rule| crate::confirmations::quoted(Some(&rule.body));
    let label = |rule: &rules::Rule| owner.label(rule.id);
    Ok(match &done {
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
    })
}

/// [`apply_rule`], and the chat says what it did.
pub fn write_rule(
    store: &Store,
    transcripts: &TranscriptHub,
    session_id: &str,
    workspace_id: &str,
    change: Change,
) -> Result<Applied, String> {
    tell(transcripts, session_id, apply_rule(store, session_id, workspace_id, change)?)
}

fn tell(transcripts: &TranscriptHub, session_id: &str, applied: Applied) -> Result<Applied, String> {
    if let Some(note) = &applied.note {
        transcripts.append_system(session_id, note, NoteKind::Note);
    }
    Ok(applied)
}
