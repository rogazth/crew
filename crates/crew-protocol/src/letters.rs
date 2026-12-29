//! Letters between sessions as the window reads them: the threads, one per
//! pair, and what waits in a box.
//!
//! The user is a party too (they write to a bot's child, and start sessions
//! from the `crew` command line): a [`BotRef`] with kind `user` and an empty
//! id. Where a request names a party by id, `""` or `"user"` is the user.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::BotRef;

/// One letter: who wrote it to whom, and where it is in its life.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ThreadLetter {
    /// The id a transcript block (`letterId`) and a tool row's message
    /// detail (`letterId`) carry.
    pub id: String,
    /// Kind absent: a bot; `session`, `terminal`, or `user`. The id is empty
    /// for the user, and for a sender deleted since.
    pub from: BotRef,
    pub to: BotRef,
    #[ts(type = "\"message\" | \"report\" | \"question\" | \"approval\"")]
    pub kind: String,
    pub text: String,
    #[ts(type = "number")]
    pub at: i64,
    /// `pending` (waiting in the box), `claimed` (a turn carries it, or it was
    /// written into a running turn and not read yet), `delivered`, or
    /// `disposed` (set aside unread: answered some other way, or its reader
    /// exited).
    #[ts(type = "\"pending\" | \"claimed\" | \"delivered\" | \"disposed\"")]
    pub state: String,
    /// `waiting` (the user's queue holds it for the next turn), or `steering`:
    /// a running turn has taken it and has not read it yet. Kept apart from
    /// `state`, which is the box's own lifecycle.
    #[serde(default = "waiting")]
    #[ts(type = "\"waiting\" | \"steering\"")]
    pub queue: String,
    /// The files the user attached to a letter still in the box.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub files: Option<Vec<String>>,
    /// For a message to another machine: why it was refused, or what it still
    /// waits for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
}

fn waiting() -> String {
    "waiting".into()
}

/// A pair a session's Conversations menu lists.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ThreadPair {
    /// The other party, when the session asked about is one of the two.
    /// Otherwise one of the pair: the user, writing to the session's child.
    pub peer: BotRef,
    /// The second party, when the session asked about is not in the pair
    /// (the child the user wrote to); absent when it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub with: Option<BotRef>,
    /// The newest letter, its text cut to a preview.
    pub last: ThreadLetter,
    /// Letters in the thread, both ways.
    #[ts(type = "number")]
    pub count: i64,
}

/// A page of one pair's thread, oldest first.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ThreadPage {
    pub letters: Vec<ThreadLetter>,
    /// Older letters exist before the first one.
    pub more: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ThreadMessagesRequest {
    /// Either party, by session id; `""` or `"user"` is the user.
    pub a: String,
    pub b: String,
    /// A letter id: the page ends just before it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub before: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub limit: Option<u32>,
    /// The chat asking: the window routes the call to the daemon that holds
    /// it, since `a` and `b` may both be the user. Unused by crewd.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_id: Option<String>,
}

/// A session's box changed: a letter arrived, was handed to a turn, went
/// back, was delivered or set aside. Pushed as `mailbox-changed`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MailboxChanged {
    pub session_id: String,
}

/// A workspace's description or rules changed without its own window writing them (a session did, for the
/// user): a page that shows them reads again. Pushed as `workspace-changed`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceChanged {
    pub workspace_id: String,
}

/// What a subagent waits on has reached the user, who answers it in Crew: its
/// parent passed it on, or could not be woken to deal with it. Pushed as
/// `user-asked`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UserAsked {
    /// The parent, whose name it goes out under.
    pub session_id: String,
    /// The subagent, whose card it opens.
    pub subagent_id: String,
    /// `approval` or `question`.
    pub kind: String,
    pub text: String,
}

/// The user sent a message to a session, from any of their windows. It comes
/// as they send it, whether a turn reads it now or it waits. Pushed as
/// `user-wrote`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UserWrote {
    pub session_id: String,
    /// The one its window gave the message, which that window knows as its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub nonce: Option<String>,
}

/// The user has read a session up to `cursor`; absent, up to its last event.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionMarkSeen {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub cursor: Option<i64>,
}

/// Edits a letter the user still has in the queue: its text and its files.
/// Refused once a turn has taken the letter.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MailboxEdit {
    pub session_id: String,
    pub letter_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub files: Option<Vec<String>>,
}

/// The order of the user's queued letters, first to send to last. Ids the
/// queue does not hold are ignored; waiting letters it does not name keep
/// their place after the named ones.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MailboxReorder {
    pub session_id: String,
    pub letter_ids: Vec<String>,
}

/// Sets aside a letter the user still has in the queue, unread.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MailboxDispose {
    pub session_id: String,
    pub letter_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A letter from a daemon that predates the queue reads as waiting, with no files.
    #[test]
    fn a_letter_without_a_queue_state_is_waiting_with_no_files() {
        let raw = r#"{"id":"l1","from":{"id":"","name":"You"},"to":{"id":"b","name":"B"},
                      "kind":"message","text":"hi","at":1,"state":"pending"}"#;
        let letter: ThreadLetter = serde_json::from_str(raw).expect("letter");
        assert_eq!((letter.queue.as_str(), letter.files), ("waiting", None));
    }
}
