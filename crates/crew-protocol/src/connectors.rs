//! Crew's connectors: remote MCP servers installed from Crew, each signed in
//! to once per account, with the grants in the vault and each account for
//! the workspaces picked (plan `2026-10-23-integrations.md`).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A remote MCP server installed from Crew, from the registry or a URL.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Connector {
    pub id: String,
    pub name: String,
    /// Its reverse-DNS name in the registry; `None` for one added by URL.
    pub registry_name: Option<String>,
    pub url: String,
    pub icon_url: Option<String>,
    /// The registry's text about it; empty for one added by URL.
    pub description: String,
    /// The domain that publishes it, or the URL's host for one added by URL.
    pub publisher: String,
    /// Why Crew can't sign in to it (no client registration, or no public
    /// clients), once a sign-in found out. It is then used through a CLI.
    pub refused: Option<String>,
    /// One Crew builds in (`google.gmail`), served by `crewd` itself; `None`
    /// for a remote MCP server.
    pub builtin: Option<String>,
    pub accounts: Vec<ConnectorAccount>,
    #[ts(type = "number")]
    pub created_at: i64,
}

/// One sign-in to a connector.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorAccount {
    pub id: String,
    pub connector_id: String,
    /// What the user calls it: who signed in, else "Account 2", until renamed.
    pub label: String,
    /// Who the service says signed in (`email`, else `name`), when it says.
    pub identity: Option<String>,
    pub state: AccountState,
    /// Why it is not connected, in one line, when it is not.
    pub error: Option<String>,
    /// The machine its sign-in stayed on, while the vault waits for it to come
    /// back on: its id in the window that changed the vault.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waiting_on: Option<String>,
    /// What that machine was called then, for whoever can't tell by the id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waiting_for: Option<String>,
    /// The workspaces it's for; `None` is every one, those added later too.
    /// A workspace no account of a connector is for doesn't get it.
    pub workspaces: Option<Vec<String>>,
    /// The server's tools as last listed, switched off ones included.
    pub tools: Vec<ConnectorTool>,
    pub tools_off: Vec<String>,
    #[ts(type = "number")]
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "kebab-case")]
pub enum AccountState {
    /// Its first sign-in has not finished.
    Pending,
    Connected,
    /// The grant was revoked or ran out: it needs a sign-in again.
    Expired,
    /// The service asked for more scope than the grant has.
    NeedsScope,
    /// The server could not be reached or answered with an error.
    Failed,
}

/// A tool as the server lists it, with what Crew shows beside it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorTool {
    pub name: String,
    pub title: Option<String>,
    pub description: String,
    /// The server's `readOnlyHint`.
    pub read_only: bool,
    /// The server's `destructiveHint`, read as MCP defines it: true unless the
    /// tool is read only or says otherwise.
    pub destructive: bool,
    /// About what its definition costs in context, in tokens.
    pub tokens: u32,
}

/// A connector Crew builds in, for a service with no MCP server of its own,
/// as Browse lists it before it is installed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BuiltinConnector {
    /// `google.gmail`.
    pub id: String,
    pub name: String,
    pub description: String,
    /// The API it calls, shown as its server: `gmail.googleapis.com`.
    pub server: String,
    pub icon_url: Option<String>,
    /// The sign-in it shares with its siblings (`google`): one account
    /// signed in to one of them is offered to the others.
    pub family: String,
    /// Why it can't be installed in this build (no OAuth client set up yet).
    pub unavailable: Option<String>,
    /// What each tool does, before anything is installed.
    pub tools: Vec<ConnectorTool>,
}

/// A machine using this vault, by the token the vault minted for it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMachine {
    pub id: String,
    pub name: String,
    #[ts(type = "number")]
    pub created_at: i64,
    /// When it last ran a tool on the vault.
    #[ts(type = "number | null")]
    pub last_call: Option<i64>,
}

/// Where this daemon's connectors' grants are: here, or on another machine
/// it uses.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultStatus {
    /// This daemon holds the grants (it is the vault); otherwise its calls run on the vault.
    pub holds: bool,
    /// The vault's machine, as the window named it, when this one uses it.
    pub vault_name: Option<String>,
    /// The vault's address, when this one uses it.
    pub vault_address: Option<String>,
    /// Whether the vault answers, when this one uses it.
    pub online: bool,
    #[ts(type = "number | null")]
    pub offline_since: Option<i64>,
    /// The vault refused this machine's token: it was revoked there, or the vault replaced.
    #[serde(default)]
    pub refused: bool,
    /// How often the connection to the vault dropped in the last day.
    #[serde(default)]
    pub drops_today: u32,
    /// Why it dropped last: silent, socket_error, close_frame...
    #[serde(default)]
    pub last_drop: Option<String>,
    /// The last ping to the vault, round trip.
    #[serde(default)]
    pub ping_ms: Option<u32>,
    /// Where this vault takes machines besides its own socket (this Mac's tailnet address).
    pub listening: Option<String>,
    /// The machines using this one, when it is the vault.
    pub machines: Vec<VaultMachine>,
    /// How many grants this daemon has to use: none once another machine took them.
    pub grants: u32,
    /// The move this vault gave its accounts to and hasn't seen the end of:
    /// it uses none of them until then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub moving: Option<VaultMoving>,
    /// The machine this vault took the place of while it was off, by the id the
    /// window gave: its accounts wait for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waiting_on: Option<String>,
}

/// A vault whose accounts are on their way to another machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMoving {
    /// The new vault's key for this move, which names it.
    pub key: String,
    /// The new vault's machine, as the window named it.
    pub to: String,
    #[ts(type = "number")]
    pub since: i64,
}

/// A machine ready to receive the accounts of one move.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMoveOpened {
    /// What the old vault seals the accounts to. Good for one move, two minutes.
    pub key: String,
    /// The accounts signed in here already: they need nothing from the old vault.
    /// None of Google's: the old one's sign-in may allow more of its apps.
    pub held: Vec<String>,
}

/// The old vault's accounts, sealed: only the machine that made the key opens them.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMoveSealed {
    pub bundle: String,
}

/// How a move ended on the machine that received it. `landed: false` is final:
/// the key is spent, and nothing sealed to it can be stored any more.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMoveSettled {
    pub landed: bool,
    /// Proof for the old vault that its accounts are stored.
    pub receipt: Option<String>,
}

/// A machine's token, minted by the vault, shown once.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultMinted {
    pub machine: VaultMachine,
    pub token: String,
}

/// Use the vault at `address` with `token` from now on.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultJoin {
    pub address: String,
    pub token: String,
    pub vault_name: String,
}

/* ── RPCs ─────────────────────────────────────────────────────────────── */

/// Install a connector: a registry server by name, or a URL.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorAdd {
    pub registry_name: Option<String>,
    /// The registry's entry as the window read it from this Mac's copy: a
    /// vault on another machine keeps no copy of the registry.
    #[serde(default)]
    #[ts(optional)]
    pub server: Option<crate::RegistryServer>,
    /// One Crew builds in, by its id (`google.gmail`).
    pub builtin: Option<String>,
    pub url: Option<String>,
    /// The name to show for one added by URL; the host otherwise.
    pub name: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorRef {
    pub connector_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AccountRef {
    pub account_id: String,
}

/// Start a sign-in: a new account of a connector, or an existing one again.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorConnect {
    pub connector_id: String,
    /// Sign this account in again; `None` adds an account.
    pub account_id: Option<String>,
    /// The new account's label; filled in from the service otherwise.
    pub label: Option<String>,
    /// Who to sign in as, when the service offers it (Google's "Continue as"):
    /// the identity of an account already signed in.
    pub login_hint: Option<String>,
    /// The workspaces a new account is for; `None` is every one.
    #[serde(default)]
    pub workspaces: Option<Vec<String>>,
}

/// `connector_key_set`: signs an account in with a key the person was given,
/// for a server with no sign-in of its own. No `Debug`: nothing prints the key.
#[derive(Serialize, Deserialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConnectorKeySet {
    pub connector_id: String,
    /// Another key for this account; `None` adds an account.
    pub account_id: Option<String>,
    /// Empty for a server that asks for nothing.
    pub key: String,
    /// The workspaces a new account is for; `None` is every one.
    #[serde(default)]
    pub workspaces: Option<Vec<String>>,
}

/// What the window opens for a sign-in, in the person's browser. Crew hears
/// the redirect to `redirect_uri` and hands its URL to `vault_callback`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SignIn {
    pub state: String,
    pub auth_url: String,
    pub redirect_uri: String,
    pub account_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct VaultCallback {
    pub state: String,
    /// The redirect the tab caught, whole: `http://127.0.0.1:…/callback?code=…&state=…`.
    pub url: String,
}

/// The window gave up on a sign-in (the tab was closed).
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SignInCancel {
    pub state: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AccountRename {
    pub account_id: String,
    pub label: String,
}

/// Which workspaces an account is for; `None` is every one, those added later too.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AccountWorkspaces {
    pub account_id: String,
    pub workspaces: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ToolSet {
    pub account_id: String,
    pub tool: String,
    pub on: bool,
}
