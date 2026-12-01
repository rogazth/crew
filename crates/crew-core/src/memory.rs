//! Writing to a bot's memory (`rules.rs` holds the entries): what the tool,
//! a confirmed card and an unattended change all do, so the three say the same
//! thing and tell the window the same way.
//!
//! The chat line says what changed: an entry of the user's saved, changed or
//! removed, or what the bot learned. A learned one is a `Note` too, not a quiet
//! line: nobody asks the user before it, and that line is the one moment they
//! can say "no, not that".

use crew_protocol::NoteKind;

use crate::rules::{self, Change, Done, Owner};
use crate::store::Store;
use crate::transcript::TranscriptHub;

/// One change made: what the tool answers the bot, and what the chat says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Applied {
    /// One line: `added m5`, `already m5`, `edited m2`, `removed m3`.
    pub answer: String,
    /// The line for the chat, when there is something to tell the user.
    pub note: Option<String>,
    /// The entry's label: for an add, what it was given.
    pub label: String,
}

/// Makes `change` in `bot_id`'s memory and tells the windows. Quiet: the chat's
/// line is [`write`]'s, or the card's own.
pub fn apply(store: &Store, bot_id: &str, change: Change) -> Result<Applied, String> {
    let learned = matches!(&change, Change::Add { origin, .. } if origin.learned());
    let done = rules::apply(store, Owner::Bot(bot_id), vec![change])?.map_err(|refused| refused.say())?;
    let done = done.into_iter().next().ok_or_else(|| "Nothing was changed".to_string())?;
    let quoted = |rule: &rules::Rule| crate::confirmations::quoted(Some(&rule.body));
    let applied = match &done {
        Done::Added(rule) => Applied {
            answer: format!("added {}", rules::label(rule.id)),
            note: Some(if learned { format!("Learned: {}", quoted(rule)) } else { format!("Saved to memory: {}", quoted(rule)) }),
            label: rules::label(rule.id),
        },
        Done::Repeated(rule) => {
            Applied { answer: format!("already {}", rules::label(rule.id)), note: None, label: rules::label(rule.id) }
        }
        Done::Owned(rule) => Applied {
            answer: format!("added {}", rules::label(rule.id)),
            note: Some(format!("Saved to memory: {}", quoted(rule))),
            label: rules::label(rule.id),
        },
        Done::Edited(rule) => Applied {
            answer: format!("edited {}", rules::label(rule.id)),
            note: Some(format!("Memory changed: {}", quoted(rule))),
            label: rules::label(rule.id),
        },
        Done::Removed(rule) => Applied {
            answer: format!("removed {}", rules::label(rule.id)),
            note: Some(format!("Removed from memory: {}", quoted(rule))),
            label: rules::label(rule.id),
        },
    };
    // What the bot did itself, it knows: the next turn does not tell it as a change.
    match &done {
        Done::Added(rule) | Done::Owned(rule) | Done::Edited(rule) => {
            crate::prompt_state::absorb_rule(store, bot_id, rule.id, Some(crate::prompts::rule_digest(rule)))
        }
        Done::Removed(rule) => crate::prompt_state::absorb_rule(store, bot_id, rule.id, None),
        Done::Repeated(_) => {}
    }
    // A dialog open on this bot re-reads its list; the tool used to say nothing.
    store.session_changed(bot_id);
    Ok(applied)
}

/// [`apply`], and the chat says what it did.
pub fn write(store: &Store, transcripts: &TranscriptHub, bot_id: &str, change: Change) -> Result<Applied, String> {
    let applied = apply(store, bot_id, change)?;
    if let Some(note) = &applied.note {
        transcripts.append_system(bot_id, note, NoteKind::Note);
    }
    Ok(applied)
}
