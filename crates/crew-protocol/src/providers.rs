//! Jobs a machine's daemon runs on its own agent CLIs (install, update,
//! sign out) and the sign-in flows it hosts.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum ProviderJobAction {
    Install,
    Update,
    Reinstall,
    Uninstall,
    /// Sign out. Not offered for opencode, whose logout asks which account.
    Logout,
}

/// How a CLI is put on, or taken off, a machine.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum ProviderJobMethod {
    Npm,
    Brew,
    /// The vendor's install script.
    Script,
    /// The CLI's own updater (`claude update`, `opencode upgrade`). Update only.
    Native,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum ProviderJobPhase {
    Running,
    Done,
    Failed,
    Cancelled,
}

/// `provider_job_start`. Without `method`, an update uses the CLI's own
/// updater and the rest follow how the installed CLI got there (a first
/// install uses the vendor's script, or npm for Codex).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderJobStart {
    /// `claude`, `codex`, `opencode`, `grok`.
    pub provider: String,
    pub action: ProviderJobAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub method: Option<ProviderJobMethod>,
}

/// `provider_job_cancel`: kills the job's process group.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderJobCancel {
    pub id: String,
}

/// One job, as `provider_job_start` and `provider_job_list` answer and as the
/// `provider-job` event carries it on every change.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderJob {
    pub id: String,
    pub provider: String,
    pub action: ProviderJobAction,
    /// The method the job resolved to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub method: Option<ProviderJobMethod>,
    pub phase: ProviderJobPhase,
    /// What it is doing: `Uninstalling`, `Installing`, `Updating`, ...
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub step: Option<String>,
    /// The shell command now running, or the one that failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub command: Option<String>,
    /// The tail of its output (stdout and stderr), oldest first.
    pub last_lines: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    #[ts(type = "number")]
    pub started_at: i64,
}

/// `provider_login` / `provider_login_start` / `provider_login_cancel`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderRef {
    pub provider: String,
    /// `provider_login`: the account to sign in to; the default without one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub account: Option<String>,
    /// `provider_login_start`: the chat whose turn stopped on the login. It
    /// signs in to the account that chat's workspace runs on (unless `account`
    /// names one), and once signed in the chat goes on with what it was asked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_id: Option<String>,
    /// `provider_login_start`: the app runs on this daemon's machine, so the
    /// CLI's own listener can take the browser's redirect, with no code to
    /// copy. Without it the sign-in is the one that works from anywhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub same_machine: Option<bool>,
}

/// What to type in a terminal tab on the machine to sign in or out by hand.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderLoginCommand {
    pub provider: String,
    /// `claude auth login`.
    pub login: String,
    /// `claude auth logout`.
    pub logout: String,
}

/// A sign-in the daemon is waiting on: open `verification_url`, show
/// `user_code` when there is one; the `provider-login` event says how it ended.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderLoginFlow {
    pub provider: String,
    pub login_id: String,
    /// The device code to enter or check on the page (Codex, Grok); empty for
    /// the others. Claude's page gives a code to paste back instead.
    pub user_code: String,
    pub verification_url: String,
    /// The CLI opens the page in the machine's browser itself; otherwise the app opens it.
    #[serde(default)]
    pub opens_page: bool,
    /// The account it signs in to; absent for the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub account: Option<String>,
    /// It takes a code pasted back from the page (`provider_login_code`).
    #[serde(default)]
    pub takes_code: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum ProviderLoginPhase {
    Pending,
    Done,
    Failed,
    Cancelled,
}

/// The `provider-login` event: how a sign-in ended.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderLoginEvent {
    pub provider: String,
    pub login_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub account: Option<String>,
    pub phase: ProviderLoginPhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    /// The chat the sign-in was started from, to pick up once it is done.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderLoginCancel {
    pub login_id: String,
}

/// `provider_login_code`: the code the sign-in page showed, for a flow that `takes_code`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderLoginCode {
    pub login_id: String,
    pub code: String,
}

/// An account an agent CLI signs in to on one machine: the CLI's own, or one
/// Crew added with a config folder of its own (`CLAUDE_CONFIG_DIR`). A
/// workspace runs on one of them; on the default unless it picked another.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccount {
    /// `own` for the CLI's own; a uuid for one Crew added.
    pub id: String,
    pub provider: String,
    pub name: String,
    /// The config folder on the machine: `~/.claude` for the CLI's own.
    pub dir: String,
    /// The CLI's own account, in its own config folder.
    pub own: bool,
    /// Workspaces that picked no account run on it.
    pub default: bool,
    /// The workspaces that run on it.
    pub workspaces: Vec<String>,
    /// Who it is signed in as; absent when the CLI did not answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub status: Option<crate::ProviderAccount>,
}

/// `provider_accounts`: a provider's accounts on the machine, the CLI's own first.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccountsRequest {
    pub provider: String,
    /// Ask each CLI again instead of answering from the last half minute.
    #[serde(default)]
    pub refresh: bool,
}

/// `provider_account_create`: signs a new account in, in a config folder of its
/// own, and answers the sign-in's flow. It is added, called "Claude Code N", once
/// that sign-in succeeds; given up or failed, nothing of it is left.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccountCreate {
    pub provider: String,
    /// As in [`ProviderRef::same_machine`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub same_machine: Option<bool>,
}

/// `provider_account_rename`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccountRename {
    /// Whose own account `own` is.
    pub provider: String,
    pub id: String,
    pub name: String,
}

/// `provider_account_default`: the account workspaces that picked none run on.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccountDefault {
    pub provider: String,
    pub id: String,
}

/// `provider_account_remove` and `provider_account_logout`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentAccountRef {
    pub id: String,
}

/// `workspace_account_set`: the account a workspace's sessions run on (`own`
/// for the CLI's own); with none, it follows the default.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceAccountSet {
    pub workspace_id: String,
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub account_id: Option<String>,
}
