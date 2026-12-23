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

use crate::central_changes::{self, By, Change as Shared, Stop, Told};
use crate::memory::Applied;
use crate::prompts::Workspace;
use crate::rules::{self, Change, Owner, Refused};
use crate::store::Store;
use crate::transcript::TranscriptHub;
use crate::workspace_icon::{self, Choice, Proposed};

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
    let workspace = Workspace {
        name,
        id: workspace_id.to_string(),
        description,
        rules: rules::read(conn, Owner::Workspace(workspace_id))?,
        folders: crate::central_repos::told(conn, workspace_id)?,
    };
    Ok(crate::prompts::workspace_digest(Some(&workspace)))
}

/// `make`, which checks and changes the workspace, in one transaction with the digest before and after and what
/// `session_id` knows of it: the check is of what is there at that moment, and the session moves along only past its
/// own change, so one that lands meanwhile is still told as a note. Windows are told once it is committed.
fn moving<T>(
    store: &Store,
    session_id: &str,
    workspace_id: &str,
    make: impl FnOnce(&rusqlite::Connection) -> Result<T, Stop>,
) -> Result<Option<T>, String> {
    let made = store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let before = digest_in(&tx, workspace_id)?;
        let made = make(&tx);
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
        Err(stop) => Err(stop.say()),
    }
}

/// `change` made here, on the machine that keeps the workspace, and written in its history.
fn made(store: &Store, session_id: &str, workspace_id: &str, change: Shared) -> Result<Wrote, String> {
    let told = moving(store, session_id, workspace_id, |conn| {
        let made = central_changes::make_in(conn, workspace_id, &change, "")?;
        central_changes::log_in(conn, workspace_id, &By::session(conn, session_id)?, &change, &made)?;
        Ok(Told::made(&made))
    })?;
    Ok(told.map_or(Wrote::Stale, |told| Wrote::Applied(says(&change, &told))))
}

/// `change` as Central made it (`told`), here at once: what the session does next in the same turn finds it, ahead of
/// the whole list, which comes after.
pub fn mirror(store: &Store, session_id: &str, workspace_id: &str, change: &Shared, told: &Told) -> Result<Applied, String> {
    let image = match change {
        Shared::Icon { image: Some(image), .. } => Some(image.image()?),
        _ => None,
    };
    moving(store, session_id, workspace_id, |conn| {
        match (change, &told.rule) {
            (Shared::Description { text, .. }, _) => {
                conn.execute(
                    "UPDATE workspaces SET description = ?2 WHERE id = ?1",
                    rusqlite::params![workspace_id, text.trim()],
                )?;
            }
            (Shared::RuleAdd { .. } | Shared::RuleEdit { .. }, Some(rule)) => {
                central_changes::put_rule(conn, workspace_id, rule)?;
            }
            (Shared::RuleRemove { id, .. }, _) => {
                conn.execute(
                    "DELETE FROM workspace_rules WHERE workspace_id = ?1 AND number = ?2",
                    rusqlite::params![workspace_id, id],
                )?;
            }
            (Shared::Icon { choice, label, .. }, _) => {
                let node = crate::placement::node_id(conn)?;
                crate::central_icons::set_in(conn, workspace_id, Choice::parse(choice), label, image.as_ref(), &node)?;
            }
            (Shared::RuleAdd { .. } | Shared::RuleEdit { .. }, None) => {}
        }
        Ok(())
    })?;
    Ok(says(change, told))
}

/// What a change made says to the agent and in the chat, wherever it was made.
fn says(change: &Shared, told: &Told) -> Applied {
    let whole = |what: &str, detail: String| Applied {
        answer: format!("Workspace {what} changed"),
        note: Some(format!("Workspace {what} changed{detail}")),
        label: String::new(),
    };
    let (verb, start) = match change {
        Shared::Description { text, .. } => {
            return whole("description", format!(": {}", crate::confirmations::quoted(Some(text))));
        }
        Shared::Icon { .. } => return whole("icon", String::new()),
        Shared::RuleAdd { .. } => ("added", "Saved for the whole workspace"),
        Shared::RuleEdit { .. } => ("edited", "Workspace rule changed"),
        Shared::RuleRemove { .. } => ("removed", "Removed from the workspace rules"),
    };
    let label = told.rule.as_ref().map(|rule| Owner::Workspace("").label(rule.id)).unwrap_or_default();
    if told.repeated {
        return Applied { answer: format!("already {label}"), note: None, label };
    }
    let text = told.rule.as_ref().map(|rule| rule.text.as_str());
    let to = if verb == "added" { " to the workspace's rules" } else { "" };
    Applied {
        answer: format!("{verb} {label}{to}"),
        note: Some(format!("{start}: {}", crate::confirmations::quoted(text))),
        label,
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
    made(store, session_id, workspace_id, Shared::Description { text: body.into(), before: expect.map(str::to_string) })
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
    let before = expect.map(str::to_string);
    let change = match change {
        Change::Add { body, .. } => Shared::RuleAdd { text: body },
        Change::Edit { id, body } | Change::EditLearned { id, body } => Shared::RuleEdit { id, text: body, before },
        Change::Remove(id) | Change::RemoveLearned(id) => Shared::RuleRemove { id, before },
        Change::Own(_) => return Err("A workspace's rules are the user's already".into()),
    };
    // One the agent saw that is gone changed as much as one reworded.
    if let (Some(_), Shared::RuleEdit { id, .. } | Shared::RuleRemove { id, .. }) = (expect, &change) {
        if matches!(rule(store, workspace_id, *id), Err(Refused::Unknown { .. })) {
            return Ok(Wrote::Stale);
        }
    }
    made(store, session_id, workspace_id, change)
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
    let was = store.with(|conn| crate::central_icons::read_in(conn, workspace_id))?;
    workspace_icon::apply(store, workspace_id, icon)?;
    central_changes::log_icon(store, session_id, workspace_id, &icon.label, was)?;
    store.workspace_changed(workspace_id);
    store.session_changed(session_id);
    let change = Shared::Icon { choice: String::new(), label: String::new(), image: None, asset: String::new(), before: None };
    Ok(Wrote::Applied(says(&change, &Told::default())))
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

pub(crate) fn tell(transcripts: &TranscriptHub, session_id: &str, applied: Applied) -> Result<Applied, String> {
    if let Some(note) = &applied.note {
        transcripts.append_system(session_id, note, NoteKind::Note);
    }
    Ok(applied)
}
