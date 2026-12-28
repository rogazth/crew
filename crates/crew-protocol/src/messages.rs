use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Block, BlockRole};

/// A window of a transcript. `more` says whether older blocks exist before
/// `fromPos`, so the UI knows whether to keep a "load earlier" affordance.
/// `working`, `status` and `seq` are the live state of the session, so one
/// window is everything a chat needs to open.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MessagePage {
    pub blocks: Vec<Block>,
    #[ts(type = "number")]
    pub from_pos: i64,
    #[ts(type = "number")]
    pub to_pos: i64,
    pub more: bool,
    pub working: bool,
    pub status: String,
    /// The live event counter, so a client can order the transcript-apply
    /// events that arrive while the window is in flight.
    #[ts(type = "number")]
    pub seq: u64,
    /// The confirmation cards still waiting on the user that this page does not
    /// reach back to, so the chat can draw them at its foot all the same. Only
    /// the newest page carries them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waiting: Option<Vec<Block>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SearchHit {
    pub session_id: String,
    pub session_name: String,
    #[ts(type = "number")]
    pub pos: i64,
    pub id: String,
    pub role: BlockRole,
    #[ts(type = "number")]
    pub at: i64,
    /// The matching line with the hit marked, from FTS5's own snippet().
    pub snippet: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SearchQuery {
    pub query: String,
    /// Which workspace to stay inside. Absent searches every one of them, which
    /// only a caller that means it should ask for.
    #[serde(default)]
    #[ts(optional)]
    pub workspace_id: Option<String>,
    /// Empty means every session the workspace filter left.
    #[serde(default)]
    pub session_ids: Vec<String>,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub from: Option<i64>,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub to: Option<i64>,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub limit: Option<u32>,
    /// Skip this many hits. Paging a search is rare, so an offset beats a
    /// cursor that would have to encode a bm25 score.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub offset: Option<u32>,
    #[serde(default)]
    #[ts(optional)]
    pub sort: Option<SearchSort>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum SearchSort {
    /// What FTS5 thinks answers the query best.
    #[default]
    Relevance,
    Newest,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct TranscriptTail {
    pub session_id: String,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub limit: Option<u32>,
    /// Page backwards: the position the last page started at.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub before_pos: Option<i64>,
    /// False leaves out the steps of each subagent's call, which can weigh more than the rest of the chat. A window
    /// that says nothing gets them.
    #[serde(default)]
    #[ts(optional)]
    pub steps: Option<bool>,
    /// The page starts later than `limit` says once it weighs this much. It always has a block.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub max_bytes: Option<u32>,
}
