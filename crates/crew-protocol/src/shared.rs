//! What windows ask Central about the workspaces every machine shares: the
//! changes agents made or want to make, and joining two that are one.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// `central_proposal_decide`: the person's word on what an agent of any
/// machine asked to change. `id` is the card's. Answers how the card ended.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralProposalDecide {
    pub id: String,
    pub approve: bool,
}

/// `central_registry_log`: the changes agents made to a workspace, latest first.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralRegistryLog {
    pub workspace_id: String,
}

/// `central_registry_undo`: puts back what one of them replaced.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralRegistryUndo {
    #[ts(type = "number")]
    pub id: i64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum WorkspaceChangeKind {
    Description,
    RuleAdd,
    RuleEdit,
    RuleRemove,
    Icon,
}

/// One change an agent made to a workspace.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceChange {
    #[ts(type = "number")]
    pub id: i64,
    pub kind: WorkspaceChangeKind,
    /// What it says since: the description, or the rule.
    pub text: Option<String>,
    /// What it said before.
    pub before: Option<String>,
    /// The session's name when it made it.
    pub who: String,
    pub session_id: String,
    pub node: String,
    /// The machine's name; none for one no longer connected.
    pub machine: Option<String>,
    #[ts(type = "number")]
    pub at: i64,
    pub undone: bool,
    /// What it left is still there, so it can be taken back.
    pub undoable: bool,
}

/// Two workspaces that look like the same one, `from` the newer. Also what
/// `central_join_dismiss` and `central_join_preview` take, and
/// `workspaces-joined` pushes once they are one on the machine that says it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralJoinPair {
    pub from: String,
    pub into: String,
}

/// An account that is on in only one of the two (`workspace_id`), and with
/// them joined is on for what ran in the other.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralJoinGain {
    pub account_id: String,
    pub workspace_id: String,
}

/// `central_workspaces_merge`: `from` becomes part of `into`, called and described so.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralWorkspacesMerge {
    pub from: String,
    pub into: String,
    pub name: String,
    pub description: String,
    /// The icon is the one of `from`.
    #[serde(default)]
    pub icon_of_from: bool,
    /// Accounts of `central_join_preview` that are to be off in the one that stays.
    #[serde(default)]
    pub leave_out: Vec<String>,
}
