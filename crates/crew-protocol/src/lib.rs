use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

mod background;
mod blocks;
mod commands;
mod connectors;
mod files;
mod letters;
mod mcp;
mod messages;
mod phone;
mod processes;
mod provider_servers;
mod providers;
mod sessions;
mod shared;
mod tailscale;
mod turns;
mod usage;
pub use background::*;
pub use blocks::*;
pub use commands::*;
pub use connectors::*;
pub use files::*;
pub use letters::*;
pub use mcp::*;
pub use messages::*;
pub use phone::*;
pub use processes::*;
pub use provider_servers::*;
pub use providers::*;
pub use sessions::*;
pub use shared::*;
pub use tailscale::*;
pub use turns::*;
pub use usage::*;

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Auth {
    pub auth: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Request {
    pub id: u32,
    pub method: String,
    #[ts(type = "unknown")]
    pub params: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Response {
    pub id: u32,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "unknown")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Event {
    pub event: String,
    #[ts(type = "unknown")]
    pub payload: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct DaemonInfo {
    pub url: String,
    pub token: String,
}

/// `<data-dir>/daemon.json`, mode 0600: how something that did not launch the
/// daemon finds it. `url` and `token` are the window's WebSocket, `socket` is
/// the tool bridge, and `userToken` speaks on that bridge as the user rather
/// than as a session. Written once the daemon is up, removed when it stops
/// cleanly, so a file left behind means one that died.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DaemonFile {
    pub url: String,
    pub token: String,
    pub socket: String,
    pub user_token: String,
    pub version: String,
    /// The daemon's own process, for `crew daemon stop`. Optional so a file a
    /// daemon without it wrote still reads.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
}

/// Bumped when a client and a daemon from different builds can no longer
/// understand each other. A client compares a remote's against its own daemon's.
pub const PROTOCOL: u32 = 1;

/// The daemon's first message after a good `auth`, sent as the `hello` event.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Hello {
    pub protocol: u32,
    pub version: String,
    /// Changes each time the daemon starts. Stream ids start over with it, so
    /// a client that finds a new one drops what it queued for the old ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub boot: Option<String>,
    /// The machine's id, the same across restarts. An older daemon says none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub node: Option<String>,
    /// What this daemon can do that another build might not (`CAP_CENTRAL`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<String>>")]
    pub caps: Vec<String>,
    /// All a window can ask of it (`crewd/src/methods.rs`). One up to 0.13.1
    /// does not say, and neither does a daemon to another machine's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub methods: Option<Vec<String>>,
}

/// In `Hello::caps`: it knows the machines that connect to it by their id
/// (`central_register`).
pub const CAP_CENTRAL: &str = "central-v1";
/// In `Hello::caps`: it keeps the list of workspaces for the machines that
/// connect to it (`central_registry`), or follows one. The second one takes
/// what agents ask to change, the icons, and workspaces that were joined.
pub const CAP_REGISTRY: &str = "registry-v2";
/// In `Hello::caps`: its bots and sessions take messages from other machines'
/// (`central_letter`), and it answers what Central asks it (`central-ask`).
pub const CAP_AGENTS: &str = "agents-v1";
/// In `Hello::caps`: a workspace is on the machines someone put it on
/// (`workspace_machine_set`).
pub const CAP_MACHINES: &str = "workspace-machines-v1";

/// `node-status`: a machine that uses this one connected, said who it is, or went.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct NodeStatus {
    /// Its row here, as in `VaultMachine`.
    pub machine_id: String,
    /// The id it gave itself. None for one on an older Crew.
    pub node: Option<String>,
    pub name: String,
    pub version: Option<String>,
    pub online: bool,
    /// When this machine last heard from it, by this machine's clock.
    #[ts(type = "number | null")]
    pub last_seen: Option<i64>,
}

/// `central_status`: who keeps the list of workspaces, and which machines
/// have each one's folder. A machine that isn't Central answers with its copy
/// of the list, also while Central is off.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralStatus {
    /// The machine answering.
    pub node: String,
    /// The one that keeps the list. None: this machine's workspaces are its own.
    pub central: Option<CentralMachine>,
    pub machines: Vec<CentralMachine>,
    pub placements: Vec<CentralPlacement>,
    /// What each workspace works with, as the list has it: what every machine that gets it ready brings, and the folders
    /// that are only on one. A workspace with none is not here.
    #[serde(default)]
    pub workspaces: Vec<CentralWorkspaceRepos>,
    /// The machines someone put each workspace on, or took it off. One with a
    /// folder there and no word is on it.
    #[serde(default)]
    pub words: Vec<CentralWord>,
}

/// What a person last said of a workspace on a machine. It is so there once the machine hears.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralWord {
    pub workspace_id: String,
    pub node: String,
    pub on: bool,
}

/// `workspace_machine_set`: puts a workspace on a machine, or takes it off,
/// leaving all it has there. Central is told of any machine, and each machine of itself.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceMachineSet {
    pub workspace_id: String,
    pub node: String,
    pub on: bool,
}

/// The repositories and folders of a workspace of the list.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralWorkspaceRepos {
    pub workspace_id: String,
    pub repos: Vec<CentralRepo>,
}

/// A machine, by the id it gave itself (`Hello::node`) and the name it has on Central.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralMachine {
    pub node: String,
    pub name: String,
}

/// A workspace that has its folder on a machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralPlacement {
    pub workspace_id: String,
    pub node: String,
    pub root: String,
    /// What it has there by now, and how each came out.
    #[serde(default)]
    pub repos: Vec<CentralPlacedRepo>,
}

/// A repository or folder of a workspace on one machine: `state`, `origin` and
/// `error` are `WorkspaceRepo`'s.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralPlacedRepo {
    pub key: String,
    /// The keys of its other remotes.
    pub also: Vec<String>,
    pub name: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    pub origin: String,
    pub path: String,
}

/// A repository of a workspace no machine has yet: where each one gets it.
/// `central_sources` makes them on the machine whose folders the person picked,
/// and `central_workspace_create` takes them on Central.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CentralRepo {
    pub key: String,
    pub name: String,
    pub url: Option<String>,
    /// The one machine it is on, when it has no address to clone it from.
    pub local_only: Option<String>,
    pub folder_node: Option<String>,
    pub folder_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralSources {
    pub repos: Vec<RepoSource>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralWorkspaceCreate {
    pub name: String,
    #[serde(default)]
    pub repos: Vec<CentralRepo>,
    /// The machines it is made for, by their ids: each gets it ready by itself.
    #[serde(default)]
    pub machines: Vec<String>,
}

/// `central-registry`: the list of workspaces, or where their folders are, changed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct CentralRegistry {
    #[ts(type = "number")]
    pub rev: i64,
}

/// The machine a daemon runs on, for Settings' health line.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MachineInfo {
    pub version: String,
    pub protocol: u32,
    /// `Ubuntu 24.04.1 LTS`, `macOS 14.6`.
    pub os: String,
    pub arch: String,
    pub hostname: String,
    pub home: String,
    pub cpus: u32,
    /// The one-minute load average: over `cpus`, the machine is saturated.
    pub load: f64,
    #[ts(type = "number")]
    pub memory_total: u64,
    /// Memory the OS can hand out without swapping.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub memory_available: Option<u64>,
    /// Sessions mid-turn or waiting on an answer.
    pub agents_running: u32,
    /// The agent CLIs found on the daemon's PATH.
    pub installed: Vec<String>,
    /// The opencode Crew runs, as it prints its version (`opencode v2.0.26`),
    /// or why it runs none: a 1.x install is not one, and the line says how
    /// to get 2.x.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub opencode: Option<String>,
    /// The SOCKS port beside `crewd serve`, for a remote workspace's browser.
    /// Absent on the window's own daemon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub socks_port: Option<u16>,
    /// The machine's id, as in `Hello::node`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub node_id: Option<String>,
}

/// One reading of the machine's load, kept by the daemon so a chart opens with history.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MachineSample {
    /// Milliseconds since the epoch.
    #[ts(type = "number")]
    pub at: u64,
    /// All cores together, 0 to 100, averaged over the interval since the last sample.
    pub cpu_percent: f32,
    /// Bytes in use (total minus what the OS can hand out).
    #[ts(type = "number")]
    pub mem_used: u64,
    #[ts(type = "number")]
    pub mem_total: u64,
}

/// `machine_metrics`: the samples the daemon has kept, oldest first.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct MachineMetricsQuery {
    /// Only samples taken after this time (ms since the epoch).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub since: Option<u64>,
}

/// Asks a daemon for its agent CLIs' state. `refresh` skips the cached
/// latest-version and account lookups; `providers` limits the answer to those ids.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderStatusRequest {
    #[serde(default)]
    pub refresh: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub providers: Option<Vec<String>>,
}

/// Who a CLI is signed in as. `signed_in` is None when the CLI did not say.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderAccount {
    pub signed_in: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub email: Option<String>,
    /// `max`, `pro`, `ChatGPT`, whatever the CLI calls the plan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub plan: Option<String>,
}

/// One agent CLI on one machine.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProviderStatus {
    /// Crew's provider id: `claude`, `codex`, `opencode`, `grok`.
    pub id: String,
    /// The CLI's name on PATH.
    pub binary: String,
    pub installed: bool,
    /// The resolved binary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub path: Option<String>,
    /// The bare version, `2.1.42`; the CLI's own line when it has no number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub version: Option<String>,
    /// The newest release; absent when it could not be looked up (offline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub latest: Option<String>,
    pub update_available: bool,
    /// The ways this machine can install the CLI: only those whose tool (npm,
    /// brew, curl) is there, and only those the CLI ships through.
    #[serde(default)]
    pub methods: Vec<ProviderJobMethod>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub account: Option<ProviderAccount>,
    /// Why the CLI cannot run, when it is there but unusable (opencode 1.x).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
}

/// A machine the window reaches. The token that opens it is not here: the
/// window keeps that in the keychain.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RemoteEnv {
    pub id: String,
    pub name: String,
    /// The address crewd listens on: the machine's tailnet IP.
    pub host: String,
    pub port: u16,
    /// Empty when `ssh` names the user, in ~/.ssh/config.
    pub user: String,
    /// What `ssh` is given to reach the machine: a Host from ~/.ssh/config, or
    /// an address. Empty means `host`.
    #[serde(default)]
    pub ssh: String,
}

/// One setting as a daemon keeps it: `settings` in crew-core says what the
/// columns mean. A null value is the default, chosen at that revision.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SettingRow {
    pub key: String,
    pub value: Option<String>,
    pub scope: String,
    #[ts(type = "number")]
    pub revision: i64,
    pub origin: String,
}

/// `settings_set`: a choice made on this daemon.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SettingSet {
    pub key: String,
    pub value: Option<String>,
    pub scope: String,
}

/// `settings_merge`: rows from the other copies. Empty still confirms this daemon.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SettingsMerge {
    pub rows: Vec<SettingRow>,
}

/// `settings-changed`: rows that just changed on the daemon that sends it.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SettingsChanged {
    pub rows: Vec<SettingRow>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct DirList {
    /// Absolute, or starting with `~`.
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    /// It holds a `.git`: opening it makes a workspace rather than entering it.
    pub repo: bool,
}

/// The folders in a folder, for picking a workspace on a machine with no Finder.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct DirListing {
    /// The folder listed, where it really is: absolute, with no `..` nor link
    /// left in it, and through the home as the machine calls it.
    pub path: String,
    pub repo: bool,
    pub entries: Vec<DirEntry>,
    /// There are more than what is listed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub more: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtySpawn {
    pub id: String,
    pub cwd: String,
    pub command: Vec<String>,
    pub cols: u16,
    pub rows: u16,
    /// Keep a live process under this id instead of replacing it: a window
    /// opening again (a reload, an update) finds the terminal it left.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reuse: Option<bool>,
    /// Whether the window paints the terminal dark. It becomes COLORFGBG, which
    /// CLIs fall back to when their OSC 11 query outlives a remote round trip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dark: Option<bool>,
    /// A shell that does as well in the home folder, when `cwd` is gone: one
    /// opened to repair something. Any other one is refused, and says so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub anywhere: Option<bool>,
    /// The workspace it is opened for, for `pty_list`. Without it crewd goes by the folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub workspace_id: Option<String>,
}

/// The answer of `pty_info`: what a terminal's shell is at.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyInfo {
    /// The program that has the terminal; null while the shell itself waits.
    pub program: Option<String>,
    /// The shell's folder.
    pub folder: Option<String>,
    /// Anything but the shell runs in it: in front, in the background or stopped.
    pub busy: bool,
}

/// One running terminal, as `pty_list` gives it.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyEntry {
    pub id: String,
    pub pid: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub workspace_id: Option<String>,
    #[ts(type = "number")]
    pub started_at: i64,
    /// Since when no window has watched it; null while one does.
    #[ts(type = "number | null")]
    pub unattended_since: Option<i64>,
    pub program: Option<String>,
    pub folder: Option<String>,
    pub busy: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyWrite {
    pub id: String,
    pub data: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyResize {
    pub id: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyAck {
    pub id: String,
    #[ts(type = "number")]
    pub processed: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyKill {
    pub id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyAttach {
    pub id: String,
    #[ts(type = "number")]
    pub from: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyAttached {
    #[ts(type = "number")]
    pub start: u64,
    #[ts(type = "number")]
    pub emitted: u64,
    /// The stream its bytes come on, new for a terminal started again. Daemons
    /// before this did not send it.
    #[serde(default)]
    pub stream: Option<u32>,
    /// Its process ended on its own while nobody was told, and nothing runs
    /// under this id: there is no stream and nothing to replay.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ended: Option<PtyEnded>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct PtyEnded {
    pub code: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyExit {
    pub id: String,
    pub code: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PtyError {
    pub id: String,
    pub error: String,
}

pub fn ok(id: u32, result: Value) -> Response {
    Response { id, ok: true, result: Some(result), error: None }
}

pub fn err(id: u32, error: impl Into<String>) -> Response {
    Response { id, ok: false, result: None, error: Some(error.into()) }
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ToolCall {
    #[ts(type = "number")]
    pub id: u64,
    pub session_id: String,
    pub method: String,
    #[ts(type = "unknown")]
    pub params: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Id {
    pub id: String,
}

/// The user's answer to a confirmation card: `apply` makes the change, otherwise it is discarded.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ConfirmAnswer {
    /// The session the card is in: how a window reaches the machine that holds it.
    pub session_id: String,
    pub confirm_id: String,
    pub apply: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct OptionalId {
    pub id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Ids {
    pub ids: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct IdName {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct NamePath {
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Name {
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Names {
    pub names: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceId {
    pub workspace_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionId {
    pub session_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionCreate {
    pub workspace_id: String,
    pub kind: String,
    pub name: String,
    pub provider: String,
    pub model: String,
    /// The model's reasoning effort; empty or absent is the CLI's own setting.
    #[serde(default)]
    #[ts(optional)]
    pub effort: Option<String>,
    /// Codex's service tier; empty or absent is the CLI's own.
    #[serde(default)]
    #[ts(optional)]
    pub service_tier: Option<String>,
    pub description: String,
    pub autonomy: String,
    /// The git worktree the session runs in; absent means the workspace folder.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub worktree: Option<String>,
    /// Sent by the window for a bot the user just made: it speaks first. Absent, the chat waits for the user.
    #[serde(default)]
    #[ts(optional)]
    pub greet: Option<Greet>,
    /// The machine it is meant for (`Hello.node`): the id of a workspace no
    /// longer says which one, as several have it.
    #[serde(default)]
    #[ts(optional)]
    pub node: Option<String>,
}

/// What a new bot's first message is written with, beyond what its prompt says.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Greet {
    /// The window's system locale: the last resort for the language.
    #[serde(default)]
    #[ts(optional)]
    pub locale: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct SessionUpdate {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub model: String,
    pub description: String,
    pub notifications: bool,
    pub autonomy: String,
}

/// A bot's rules, as the bot sheet shows them: each by its id, oldest
/// first.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct BotRules {
    pub rules: Vec<Rule>,
}

/// One entry of a bot's memory (`m3`), or one rule the user wrote about how
/// everyone works in a workspace (`w3`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Rule {
    /// Its id within its bot or workspace: `m3`, `w3`.
    pub id: String,
    pub body: String,
    /// Who wrote a bot's entry. A workspace's rules are the user's and say nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub origin: Option<RuleOrigin>,
    /// When a bot's entry was made, in epoch milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub created_at: Option<i64>,
}

/// Who wrote an entry of a bot's memory.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub enum RuleOrigin {
    User,
    Learned,
    Dreaming,
}

/// `library_list`: the files that went through a conversation, the last one
/// first. A bot's are those of all its sessions.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Library {
    pub files: Vec<LibraryFile>,
}

/// One file of a conversation's library.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryFile {
    /// Its id, as the agents' `library` tool says it: `f3`.
    pub id: String,
    pub name: String,
    pub path: String,
    #[ts(type = "number")]
    pub size: u64,
    /// When it was last sent, in epoch milliseconds.
    #[ts(type = "number")]
    pub sent_at: i64,
    /// Whether the user gave it, and not the agent.
    pub given: bool,
}

/// `library_workspace`: a page of the files of all of a workspace's
/// conversations on a machine, the last one first. File types are extensions,
/// lowercase and without the dot: the window says what kind each is.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryAsk {
    pub workspace_id: String,
    /// `next` of the page before this one.
    #[serde(default)]
    #[ts(optional)]
    pub before: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub limit: Option<u32>,
    /// Looked for in the names of files and of who made them.
    #[serde(default)]
    #[ts(optional)]
    pub query: Option<String>,
    /// Only files of these types.
    #[serde(default)]
    #[ts(optional)]
    pub only: Option<Vec<String>>,
    /// None of these types.
    #[serde(default)]
    #[ts(optional)]
    pub except: Option<Vec<String>>,
    /// Only those of one `LibrarySource`, or `you`: the ones the user gave.
    #[serde(default)]
    #[ts(optional)]
    pub from: Option<String>,
}

/// What `library_workspace` answers.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceLibrary {
    pub files: Vec<WorkspaceFile>,
    /// Asks for the files after these, as `before`; null when there are none.
    pub next: Option<String>,
    /// The types there are in the whole library, however it was asked for.
    pub types: Vec<String>,
    /// Who there are files from, the last first.
    pub sources: Vec<LibrarySource>,
}

/// A bot, across its sessions, or a chat with what it started. `you` is the user's own.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibrarySource {
    pub id: String,
    pub name: String,
    pub bot: bool,
}

/// One file of a workspace's library.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceFile {
    pub id: String,
    pub name: String,
    pub path: String,
    #[ts(type = "number")]
    pub size: u64,
    #[ts(type = "number")]
    pub sent_at: i64,
    /// Whether the user gave it, and not an agent.
    pub given: bool,
    /// The `LibrarySource` it went through.
    pub from: String,
    /// The conversation it came in; null when that one is gone or is not one to open.
    pub session_id: Option<String>,
    /// It is no longer on the disk.
    pub missing: bool,
    /// Its days do not end it. An older crewd leaves this and `expires_at` out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kept: Option<bool>,
    /// When its days end, in epoch milliseconds; none for one that is kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub expires_at: Option<i64>,
}

/// `library_keep`: for the days of some files not to end them, or to. One let
/// go of has all its days again from now, so none goes at once.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryKeep {
    pub workspace_id: String,
    pub files: Vec<String>,
    pub keep: bool,
}

/// What `library_keep` answers, and `library_undo` takes: the files that
/// changed, as they were.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryUndo {
    pub workspace_id: String,
    /// Empty: there are no folders yet.
    #[serde(default)]
    pub folders: Vec<String>,
    pub files: Vec<LibraryFileWas>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryFileWas {
    pub id: String,
    /// Null: there are no folders yet.
    #[serde(default)]
    pub folder: Option<String>,
    /// With none, it is left as it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kept: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub expires_at: Option<i64>,
}

/// What `library_undo` answers: the files it put back.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryUndone {
    pub files: Vec<String>,
}

/// `library-changed`: something was done to a workspace's files.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryChanged {
    pub workspace_id: String,
}

/// `library_place`: where in its conversation a file came, for going there.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct LibraryPlace {
    /// The message's position, as `messages_page` counts; null when none names it.
    #[ts(type = "number | null")]
    pub pos: Option<i64>,
}

/// What the user wrote about a workspace for every session and bot in it:
/// its description and its rules, oldest first.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceProfile {
    pub description: String,
    pub rules: Vec<Rule>,
}

/// `workspace_profile_save`: the user's edit of a workspace's profile, in its
/// settings, applied whole or not at all. The description, when given,
/// replaces the one there; the rules go by id (`w3`).
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceProfileSave {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub description: Option<String>,
    #[serde(default)]
    pub add: Vec<String>,
    #[serde(default)]
    pub edit: Vec<RuleEdit>,
    #[serde(default)]
    pub remove: Vec<String>,
}

/// What a workspace's icon is: the best image its repo offers (`auto`), a
/// file in the repo the user picked (`repo`), the image they uploaded
/// (`upload`), or none, for its initials (`initials`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum IconChoice {
    Auto,
    Repo,
    Upload,
    Initials,
}

/// `workspace_icon_get`: a workspace's icon, asked of the daemon that holds
/// the workspace, which looks in its repo.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceIconGet {
    pub id: String,
    /// Look in the repo again now, not only once what it found last is old.
    #[serde(default)]
    #[ts(optional)]
    pub look: Option<bool>,
    /// With what there is to pick from (`found`, `uploaded`), for its settings;
    /// without, only what it shows, for the rail.
    #[serde(default)]
    #[ts(optional)]
    pub choices: Option<bool>,
    /// The `stamp` of the image the window already draws: the same one again
    /// comes back without its bytes.
    #[serde(default)]
    #[ts(optional)]
    pub have: Option<String>,
}

/// A workspace's icon as the user chose it, and what it shows.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceIcon {
    pub choice: IconChoice,
    /// The repo's file picked, relative to the workspace, when `choice` is `repo`.
    pub path: Option<String>,
    /// What it shows, as a data URL; none for its initials, or when it is the
    /// image the window said it has (`have`), which `stamp` then names.
    pub image: Option<String>,
    /// What tells the image shown from another: a hash of its bytes; none for its initials.
    pub stamp: Option<String>,
    /// With `choices`: the repo's images, best first.
    pub found: Vec<IconFile>,
    /// With `choices`: the image uploaded last, as a data URL, kept to go back to.
    pub uploaded: Option<String>,
}

/// `workspace_icons_get`: the icons of several workspaces, in one answer.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceIconsGet {
    pub icons: Vec<WorkspaceIconGet>,
}

/// By workspace. One whose icon could not be read is not there.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceIcons {
    pub icons: BTreeMap<String, WorkspaceIcon>,
}

/// `window_snapshot`: what a window reads as it connects, in one answer. Each
/// part is what the call that reads it alone answers (`session_list` of each
/// workspace, `process_list`, `workspace_list`, `settings_list`).
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WindowSnapshot {
    pub workspaces: Vec<Workspace>,
    /// By workspace, as the next one.
    pub sessions: BTreeMap<String, Vec<Session>>,
    pub processes: BTreeMap<String, Vec<Process>>,
    pub settings: Vec<SettingRow>,
}

/// One of the repo's images: its path relative to the workspace, and itself as a data URL.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct IconFile {
    pub path: String,
    pub image: String,
}

/// `workspace_icon_set`: the user's choice of icon. `repo` takes `path`;
/// `upload` takes `upload` for a new image, or none to go back to the last one.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceIconSet {
    pub id: String,
    pub choice: IconChoice,
    #[serde(default)]
    #[ts(optional)]
    pub path: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub upload: Option<IconUpload>,
}

/// An image the user uploaded: its type and its bytes in base64.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct IconUpload {
    pub mime: String,
    pub data: String,
}

/// `bot_rules_save`: the user's edit of a bot's memory in the bot sheet, by
/// id (`m3`), applied whole or not at all. An edit or a removal of a rule the
/// bot removed meanwhile is dropped.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct BotRulesSave {
    pub id: String,
    /// New entries: the user's, whoever types them.
    #[serde(default)]
    pub add: Vec<String>,
    #[serde(default)]
    pub edit: Vec<RuleEdit>,
    #[serde(default)]
    pub remove: Vec<String>,
    /// Learned entries that become the user's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub own: Option<Vec<String>>,
}

/// A rule's new text.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct RuleEdit {
    pub id: String,
    pub body: String,
}

/// What a session's composer changes: its model, effort, service tier and autonomy.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionOptions {
    pub id: String,
    pub model: String,
    pub effort: String,
    /// Codex's service tier; empty is the CLI's own. `default` is Standard.
    #[serde(default)]
    pub service_tier: String,
    pub autonomy: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct IdStatus {
    pub id: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct IdBlocks {
    pub id: String,
    pub blocks_json: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RoutineUpsert {
    pub id: Option<String>,
    pub session_id: String,
    pub name: String,
    pub enabled: bool,
    pub prompt: String,
    pub schedule: String,
    #[ts(optional, type = "number")]
    pub next_run_at: Option<i64>,
    pub created_by: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RoutineRunNow {
    pub routine_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RoutineRuns {
    pub routine_id: String,
}

/// One run of a routine, as `routine_runs` lists it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RoutineRunRecord {
    pub id: String,
    #[ts(type = "number")]
    pub started_at: i64,
    /// Null while it runs.
    #[ts(type = "number | null")]
    pub finished_at: Option<i64>,
    #[ts(type = "\"running\" | \"ok\" | \"error\" | \"skipped\"")]
    pub status: String,
    #[ts(type = "\"schedule\" | \"manual\"")]
    pub trigger: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    /// What the run told the user; absent when it said nothing, or its report is no longer kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub report: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct Key {
    pub key: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct KeyValue {
    pub key: String,
    pub value: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct ListProjectFiles {
    pub cwd: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct PathArg {
    pub path: String,
}

/// A new worktree of the repo whose main checkout is `path`, on `branch`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorktreeAdd {
    pub path: String,
    pub branch: String,
    /// The workspace it is for, whose folder it goes in: several can link to
    /// one repository. Without it, the first that has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub workspace_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorktreeRemove {
    pub path: String,
    /// Any checkout of the same repo, where git runs: a worktree whose folder
    /// is gone cannot be asked about itself. The path's own when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub repo: Option<String>,
    /// Discards uncommitted changes; without it a dirty worktree is refused.
    #[serde(default)]
    pub force: bool,
}

/// The worktrees of the repo a window listed at `path` changed on disk: one
/// made or removed with git, locked or unlocked, or its folder deleted.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorktreesChanged {
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct PathContents {
    pub path: String,
    pub contents: String,
    /// Write only if the file still has the text of this stamp (`stampOf` in
    /// `src/lib/fileText.ts`); empty, only if there is no file. A daemon that
    /// does not know it writes anyway, and answers null.
    #[serde(default)]
    #[ts(optional)]
    pub expect: Option<String>,
}

/// What `write_text_file` answers when it did not fail.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WroteText {
    /// The file was not the one expected: it is as it was, and nothing was written.
    pub conflict: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct TempFile {
    pub extension: String,
    pub base64_contents: String,
    /// The file's own, when it came with one: what it goes by from here on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
}

/// One piece of a file too big for a single message. `id` names the upload,
/// `offset` is where the piece starts; the first piece (offset 0) begins the file.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UploadChunk {
    pub id: String,
    pub extension: String,
    #[ts(type = "number")]
    pub offset: u64,
    pub base64_contents: String,
}

/// Starts an upload whose pieces come as binary frames, in any order, or starts it over.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UploadBegin {
    pub id: String,
}

/// Ends an upload: `size` is how big the file is, so a missing piece is caught.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UploadFinish {
    pub id: String,
    pub extension: String,
    #[ts(type = "number")]
    pub size: u64,
    /// The file's own, when it came with one: what it goes by from here on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
}

/// `length` bytes of the file at `path`, from `offset`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct FileRange {
    pub path: String,
    #[ts(type = "number")]
    pub offset: u64,
    #[ts(type = "number")]
    pub length: u64,
}

/// Bytes for a new file at `path`; the daemon never overwrites one that exists.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PathBytes {
    pub path: String,
    pub base64_contents: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionLine {
    pub session_id: String,
    pub line: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub path: String,
    #[ts(type = "number")]
    pub created_at: i64,
    /// Home: the window's own workspace, not a project the user opened.
    #[serde(default)]
    pub home: bool,
    /// Its name as a folder name, fixed when it was made.
    #[serde(default)]
    pub slug: String,
    /// Its own folder on this machine: `path` for Home, and for a workspace
    /// made from a name alone. One opened on a folder of the user's keeps
    /// `path` there, and this folder beside it.
    #[serde(default)]
    pub root: String,
    /// The repositories it works with, in the order they were added.
    #[serde(default)]
    pub repos: Vec<WorkspaceRepo>,
    /// The repository its branches come from, or why it has none. Missing
    /// from a machine whose Crew is older: there, `path`.
    #[serde(default)]
    #[ts(optional)]
    pub branch_base: Option<BranchBase>,
    /// While it has no folder here: how many repositories getting it ready
    /// would bring. Missing when none would.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub to_copy: Option<u32>,
}

/// The repository a workspace's branches come from, or why it has none:
/// one of the two is set. Opened on a folder of the user's, it is that
/// folder; made in a folder of its own, its one ready repository.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BranchBase {
    pub path: Option<String>,
    /// Why it has none, in words for the person: "Branches across several
    /// repositories are coming soon."
    pub blocked: Option<String>,
}

/// A repository of a workspace.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct WorkspaceRepo {
    /// Which repository it is, the same on every machine: `github.com/acme/shop`,
    /// or for one with no remote, `local:` or `folder:` and where it is.
    pub key: String,
    /// The keys of its other remotes: a fork's upstream, say.
    pub also: Vec<String>,
    /// Its name in the workspace's folder.
    pub name: String,
    /// Where it is on this machine.
    pub path: String,
    /// `cloned` (Crew cloned it), `imported` (an earlier Crew copied it from a
    /// folder of the user's: `url` is that folder), or, for a folder of the
    /// user's it links to: `linked` (a repo), `local` (a repo with no remote)
    /// or `folder` (no repo at all).
    pub origin: String,
    /// `ready`, `cloning` (a clone or copy under way), `no-access` (the copy failed: see `error`),
    /// `missing` (its folder is gone) or `overlap` (a folder that holds the
    /// workspace's own, `error` = `holds`, or is inside it, `inside`).
    pub state: String,
    /// The address it was cloned from, without any name or password in it.
    pub url: Option<String>,
    /// Why the copy failed, in git's words, credentials taken out.
    pub error: Option<String>,
}

/// A repository to add: an address to clone, or a folder to link.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct RepoSource {
    #[serde(default)]
    #[ts(optional)]
    pub url: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub path: Option<String>,
}

/// What `workspace_repo_inspect` says a source would be added as.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RepoInspected {
    pub name: String,
    /// `None` for a folder with no remote: its key depends on the machine.
    pub key: Option<String>,
    pub origin: String,
}

/// Whether GitHub CLI (`gh`) on a machine can list the person's
/// repositories: `missing` (not installed), `signed-out` (no session for
/// github.com), `unreachable` (GitHub didn't answer in time), or `ready`,
/// with the account it is signed in as.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubStatus {
    pub state: String,
    pub login: Option<String>,
}

/// `github_status`, `github_repos`: on the machine of `workspace_id` (this
/// one when none). `refresh` asks again instead of what was found before.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubAsk {
    #[serde(default)]
    #[ts(optional)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub refresh: Option<bool>,
}

/// `github_search`: repositories on GitHub that match `query`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubSearchAsk {
    #[serde(default)]
    #[ts(optional)]
    pub workspace_id: Option<String>,
    pub query: String,
}

/// A repository on GitHub: `owner/name`, its line, whether it is private,
/// when it was last pushed to (RFC 3339), and its address.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubRepo {
    pub full_name: String,
    pub description: Option<String>,
    pub private: bool,
    pub pushed_at: Option<String>,
    pub url: String,
}

/// An account or organization whose repositories couldn't be listed, and why.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubOwnerFailed {
    pub owner: String,
    pub error: String,
}

/// `github_repos`: the person's repositories and their organizations', the
/// most recently pushed first; those of an owner that failed are missing, and
/// `failed` says which. `truncated`: the owners with more repositories than
/// one list holds, whose others only a search finds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct GithubRepos {
    pub status: GithubStatus,
    pub repos: Vec<GithubRepo>,
    pub failed: Vec<GithubOwnerFailed>,
    #[serde(default)]
    pub truncated: Vec<String>,
}

/// `workspace_root_preview`: a workspace's name, and the repos it would be
/// made with, in the order they would be added.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspacePreviewAsk {
    pub name: String,
    #[serde(default)]
    pub repos: Vec<RepoSource>,
}

/// Where a new workspace would go, and the folder name each of its repos
/// would get in the workspace's folder (`-2`, `-3`, … when two share one); `None` for a
/// source that can't be added.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspacePreview {
    pub root: String,
    pub names: Vec<Option<String>>,
}

/// `workspace_create_new`: a workspace in a folder of its own, with its repos.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceCreateNew {
    pub name: String,
    #[serde(default)]
    pub repos: Vec<RepoSource>,
}

/// `workspace_repo_add`: a repository for a workspace that is already made.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceRepoAdd {
    pub id: String,
    #[serde(flatten)]
    pub source: RepoSource,
}

/// `workspace_repo_remove` and `workspace_repo_retry`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct WorkspaceRepoKey {
    pub id: String,
    pub key: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub workspace_id: String,
    pub kind: String,
    pub name: String,
    pub provider: String,
    pub model: String,
    pub effort: String,
    /// Codex's service tier (`default`, `fast`, `flex`, `ultrafast`). Empty is the CLI's own.
    #[serde(default)]
    pub service_tier: String,
    pub provider_session_id: Option<String>,
    pub description: String,
    pub notifications: bool,
    pub autonomy: String,
    pub status: String,
    /// The git worktree it runs in; `None` is the workspace folder.
    pub worktree: Option<String>,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number")]
    pub updated_at: i64,
    /// The bot whose turns it runs; absent for a terminal and a child.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub bot_id: Option<String>,
    /// The session that started it with `start_session`; absent when the user
    /// did, or nobody.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent_id: Option<String>,
    /// How far its transcript had got at its last event.
    #[serde(default)]
    #[ts(type = "number")]
    pub cursor: i64,
    /// The session that started it with `start_session`: an independent
    /// session of the user's. It records who launched it and grants nothing;
    /// absent for any other.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub launched_by: Option<String>,
    /// `launched_by`'s name now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub launched_by_name: Option<String>,
    /// `parent_id`'s name now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent_name: Option<String>,
    /// How far the user has read it, in the same positions as `cursor`:
    /// `cursor > userSeen` is an event the user has not looked at.
    #[serde(default)]
    #[ts(type = "number")]
    pub user_seen: i64,
    /// The last thing it did that its parent hears of (a child's events);
    /// absent before its first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_event: Option<SessionLastEvent>,
    /// Whether other sessions' letters no longer wake it: many turns in a row
    /// did nothing but answer them, as in a loop. Anything else resumes it.
    #[serde(default)]
    pub paused: bool,
    /// What waits on the user on a card in its chat: changes it asked for, and
    /// what its subagents asked to do and it could not allow by itself.
    /// While there are any, the sidebar reads it as needing the user.
    #[serde(default)]
    #[ts(type = "number")]
    pub pending_confirms: i64,
    /// When it carries on by itself: its plan's 5-hour limit cut its turn.
    /// Null while none does, so a window drops the time it had.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub limit_until: Option<i64>,
    /// When it asked to be woken, null when it did not.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub wakes_at: Option<i64>,
    /// The folder it works in, when its workspace starts sessions in another
    /// one now: a conversation goes on where it began.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folder: Option<String>,
    /// The last thing said in its chat; absent before the first, and from a daemon that predates it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_message: Option<LastMessage>,
    /// For a subagent, the turn it is on: when it began and its step. Null while it is on none, so a window
    /// drops the one it had; absent from a daemon that predates it. Its changes come as `session-turn`.
    #[serde(default)]
    #[ts(optional, type = "SessionTurn | null")]
    pub turn: Option<SessionTurn>,
    /// For a subagent, the tokens all its turns read and wrote; absent before one ends that says, and from a
    /// daemon that predates it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub tokens: Option<u64>,
}

/// A subagent's turn, as a list shows it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionTurn {
    /// When it began. What arrives while it goes, and what it stops to ask, are part of it.
    #[ts(type = "number")]
    pub started_at: i64,
    /// The step it is at, or the last one while the next has not begun; absent before the first. A block of
    /// its chat with only what names it: a call without its output, and no text for one that thinks or writes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub step: Option<Block>,
}

/// A chat's last message, as a list shows it under a name.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct LastMessage {
    /// One line of at most 140 characters, without markdown marks.
    pub text: String,
    #[ts(type = "number")]
    pub at: i64,
    /// `user` or `agent`.
    #[ts(type = "\"user\" | \"agent\"")]
    pub from: String,
}

/// A session's last event, as a chip reads it. With the status: `working`
/// is the status; otherwise this says whether it reported, failed, asks a
/// question, waits for the user's approval, was stopped or exited.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SessionLastEvent {
    /// `report` (a turn ended), `stopped` (a turn was stopped), `question`,
    /// `approval` (waiting for its parent), `failed` or `exited`.
    #[ts(type = "\"report\" | \"stopped\" | \"question\" | \"approval\" | \"failed\" | \"exited\"")]
    pub kind: String,
    #[ts(type = "number")]
    pub at: i64,
    /// Its position: the session's `cursor` when it is the last one.
    #[ts(type = "number")]
    pub cursor: i64,
    /// For a question or an approval, whoever was asked: the parent, always.
    /// `user` comes only from an older daemon, which asked the user in the
    /// subagent's own chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "\"user\" | \"parent\"")]
    pub asks_of: Option<String>,
    /// For an approval: the id its card answers with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub request_id: Option<i64>,
    /// For an approval: what it wants to do, in a line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Routine {
    pub id: String,
    pub session_id: String,
    pub name: String,
    pub enabled: bool,
    pub prompt: String,
    pub schedule: String,
    #[ts(optional, type = "number")]
    pub last_run_at: Option<i64>,
    #[ts(optional, type = "number")]
    pub next_run_at: Option<i64>,
    pub runs_json: String,
    pub created_by: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ScheduledRoutine {
    pub routine: Routine,
    pub session: Session,
    pub cwd: String,
    /// The zone of the machine whose clock it runs on; absent when it has no name, or from an older daemon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time_zone: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct AgentBinary {
    pub path: String,
}

/// `agent_models`: the provider whose CLI is asked for its models.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct AgentModels {
    pub provider: String,
}

/// One service tier a model advertises, besides Standard.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct ListedTier {
    pub id: String,
    pub label: String,
}

/// One model a provider's CLI lists for this account, as it spells it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ListedModel {
    pub id: String,
    pub label: String,
    /// Codex service tiers besides Standard. An empty list advertised none;
    /// absent means this listing does not speak of tiers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tiers: Option<Vec<ListedTier>>,
    /// Reasoning efforts this model takes, least to most. Absent when the
    /// listing puts the effort in the id, or does not speak of efforts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub efforts: Option<Vec<String>>,
    /// The effort this model runs when none is named.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub default_effort: Option<String>,
}

/// Whether this account can use Claude's fast mode, as Crew shows it. `reason`
/// is the CLI's own reason when it hid the mode.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct FastMode {
    pub availability: FastModeAvailability,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reason: Option<String>,
}

/// `agent_fast_mode`: the account a workspace runs on; the default one when no
/// workspace is named, or with no params, as a window from before it sends.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentFastMode {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub workspace_id: Option<String>,
}

/// What `agent_fast_mode` answers, and `account-fast-mode-changed` carries for
/// every account. `fast-mode-changed` carries only the default account's.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AccountFastMode {
    pub account_id: String,
    #[serde(flatten)]
    pub mode: FastMode,
}

/// `hidden` leaves the toggle out; `cooldown` keeps it, after a rate limit, and
/// `unknown` is not yet known: only `available` and `cooldown` show it.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum FastModeAvailability {
    Available,
    Cooldown,
    Hidden,
    Unknown,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ProjectFile {
    pub name: String,
    pub path: String,
    pub relative: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct FileBytes {
    pub mime: String,
    pub data: String,
}

pub fn event(event: impl Into<String>, payload: impl Serialize) -> Result<Event, serde_json::Error> {
    Ok(Event { event: event.into(), payload: serde_json::to_value(payload)? })
}

/// One row of browser history: every visit to the same normalized URL lands
/// here, with the exact URL of the latest one.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistoryEntry {
    pub url_key: String,
    pub url: String,
    /// Lowercase, without the port or a leading `www.`: what typing matches.
    pub host: String,
    pub title: String,
    #[ts(type = "number")]
    pub visit_count: i64,
    #[ts(type = "number")]
    pub last_visited_at: i64,
    /// The workspace of the latest visit. It may since have been removed.
    pub workspace_id: Option<String>,
}

/// A browser tab's back/forward stack, kept so a tab that was discarded or
/// closed comes back with more than its URL.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PageSnapshot {
    pub page_id: String,
    /// The renderer's own JSON; the daemon only stores it.
    pub entries_json: String,
    #[ts(type = "number")]
    pub active_index: i64,
    #[ts(type = "number")]
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistoryVisit {
    pub url: String,
    pub title: String,
    #[serde(default)]
    #[ts(optional)]
    pub workspace_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistoryTitle {
    pub url: String,
    pub title: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistorySuggest {
    pub text: String,
    pub limit: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistoryList {
    #[serde(default)]
    #[ts(optional)]
    pub text: Option<String>,
    /// Page backwards: only rows visited strictly before this moment.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub before: Option<i64>,
    pub limit: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct UrlKey {
    pub url_key: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct HistoryClear {
    /// Only what was visited from this moment on. Absent clears everything.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub since: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PageSave {
    pub page_id: String,
    pub entries_json: String,
    #[ts(type = "number")]
    pub active_index: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PageId {
    pub page_id: String,
}

/// A browser profile on this Mac whose cookies can be copied into Crew's pages.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CookieSource {
    /// `<browser id>/<profile folder>`: what `browser_cookies_read` takes back.
    pub id: String,
    pub browser: String,
    pub profile: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CookieSourceId {
    pub source_id: String,
}

/// One decrypted cookie, in the shape Electron's `cookies.set` wants it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ImportedCookie {
    /// As the source stored it: a leading dot means the cookie also covers subdomains.
    pub host: String,
    pub name: String,
    pub value: String,
    pub path: String,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: CookieSameSite,
    /// Seconds since the Unix epoch. Absent for a cookie that ends with the browser session.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub expires: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "snake_case")]
pub enum CookieSameSite {
    Unspecified,
    NoRestriction,
    Lax,
    Strict,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CookieRead {
    pub cookies: Vec<ImportedCookie>,
    /// Rows left out: expired, undecryptable, or partitioned.
    pub skipped: u32,
    /// Rows on Google's and YouTube's domains, left out because Google binds them to the browser
    /// that holds them. Only a sign-in in Crew brings those over.
    #[serde(default)]
    pub google: u32,
}

/// Where a tab an agent drives sits, so the window can mount it when it is
/// cold or its workspace was never opened.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserPageRef {
    /// The tab strip: the workspace id, or `<workspace>@<worktree path>`.
    pub context: String,
    pub url: String,
    pub title: String,
}

/// crewd → the browser host (Electron main), as the `browser-call` event: run
/// one tool on one tab and answer with `browser_result`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserCall {
    #[ts(type = "number")]
    pub call_id: u64,
    pub tab: String,
    pub tool: String,
    #[ts(type = "unknown")]
    pub args: Value,
    #[serde(default)]
    #[ts(optional)]
    pub page: Option<BrowserPageRef>,
    /// Milliseconds since the epoch past which crewd has stopped waiting and
    /// told the caller the call failed. A call still queued behind the tab's
    /// earlier ones by then is skipped, not run late.
    #[ts(type = "number")]
    pub deadline: i64,
    /// The same budget from when the call was sent, for a host whose clock is
    /// not this machine's: a remote's deadline means nothing on a Mac that is
    /// a few seconds off.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub timeout_ms: Option<u64>,
    /// The session that asks. The host keeps its own list of whom the user let
    /// in and goes by this: it refuses a call that names nobody.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub caller: Option<BrowserCaller>,
}

/// The session a `browser-call` is for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserCaller {
    pub session_id: String,
    pub name: String,
    /// Whoever started it, and so on up: leave that one of them has covers it.
    pub parents: Vec<String>,
    /// Milliseconds since its turn first used the browser: one the user stopped
    /// may ask again in a turn that began after.
    #[ts(type = "number")]
    pub turn_ms: u64,
}

/// The host's answer to one `browser-call`. `result` is an array of MCP
/// content blocks (text or image).
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserResult {
    #[ts(type = "number")]
    pub call_id: u64,
    pub ok: bool,
    #[serde(default)]
    #[ts(optional, type = "unknown")]
    pub result: Option<Value>,
    #[serde(default)]
    #[ts(optional)]
    pub error: Option<String>,
    /// The host did not let it run: nothing was done, and a tab it was to open is not there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub refused: Option<bool>,
}

/// Who is driving a tab, and until when unless they call again.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserLease {
    pub tab: String,
    pub workspace_id: String,
    /// What the holder is called: a bot's or a terminal's name, or "you".
    pub holder: String,
    /// The session behind it, for its face; none when it is the user.
    #[serde(default)]
    #[ts(optional)]
    pub session_id: Option<String>,
    /// Milliseconds since the epoch, as of the list it came in. Renewals are
    /// not announced, so this only says the lease lasts at least that long:
    /// a lease is over when a newer list leaves it out, not at `until`.
    #[ts(type = "number")]
    pub until: i64,
    /// `own`: the agents' browser in the daemon; `user`: the window's tabs.
    /// Absent from a daemon older than this field.
    #[serde(default)]
    #[ts(optional)]
    pub browser: Option<String>,
    /// The user took control: the holder may read the tab but not act on it
    /// until the user hands it back, or until `until`. Absent means false.
    #[serde(default)]
    #[ts(optional)]
    pub user_control: Option<bool>,
}

/// Every lease there is, as the `browser-leases` event and `browser_leases_list`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserLeases {
    /// Higher is newer, across daemon restarts too. Lists can arrive out of
    /// order (an event overtaking a reply, two changes racing to the hub), so
    /// a client drops any list numbered below the newest it has kept.
    #[ts(type = "number")]
    pub seq: u64,
    pub leases: Vec<BrowserLease>,
}

/// A session waiting for the user to let it use their browser.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserAccessRequest {
    /// What `browser_access_answer` answers.
    pub id: String,
    pub session_id: String,
    pub session_name: String,
    pub workspace_id: String,
    /// The session that started the asking one, while the request waits on
    /// it. Only an older Crew asks a session first: here it is the user's to answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent_id: Option<String>,
    /// The chat at the top, for a subagent's request: where the user is asked.
    /// A yes covers `sessionId` and what is under it, not that chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub asked_in: Option<String>,
    /// The tab it wants to read or drive; none when it wants to open one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tab: Option<String>,
    #[serde(default)]
    pub title: String,
    /// The tab's page, or the page it wants to open.
    pub url: String,
    /// The page comes from the session's own browser, with its sign-in to that site.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub signs_in: Option<bool>,
    #[ts(type = "number")]
    pub created_at: i64,
}

/// A session the user let use their browser, and for how long without using it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserGrant {
    /// The session that was let in; the subagents under it use the same grant.
    pub session_id: String,
    pub session_name: String,
    pub workspace_id: String,
    /// Milliseconds since the epoch. Each use renews it unannounced, as a lease.
    #[ts(type = "number")]
    pub until: i64,
}

/// Every pending request and grant, as the `browser-access` event and `browser_access_list`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserAccess {
    /// Higher is newer; a client keeps the newest it has seen.
    #[ts(type = "number")]
    pub seq: u64,
    pub requests: Vec<BrowserAccessRequest>,
    pub grants: Vec<BrowserGrant>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserAccessAnswer {
    pub request_id: String,
    pub allow: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserGrantRevoke {
    pub session_id: String,
}

/// A tab of the agents' own browser, which runs in the daemon and nobody sees.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentBrowserTab {
    /// `agent:<uuid>`.
    pub tab: String,
    pub workspace_id: String,
    /// The session that opened it; none when the user did, from `crew`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_id: Option<String>,
    pub session_name: String,
    /// The named cookie jar it uses; none for the session's private one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub identity: Option<String>,
    /// `desktop` or `mobile`.
    pub device: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
    /// When the agent last called a tool on it, in milliseconds since the epoch.
    #[ts(type = "number")]
    pub last_used_at: i64,
}

/// Every tab of the agents' own browser, as the `agent-browser-tabs` event
/// and `agent_browser_tabs`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentBrowserTabs {
    /// Higher is newer; a client keeps the newest it has seen.
    #[ts(type = "number")]
    pub seq: u64,
    pub tabs: Vec<AgentBrowserTab>,
}

/// What a tab of the agents' own browser shows now.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AgentBrowserPreview {
    /// Base64 JPEG.
    pub data: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserTabArg {
    pub tab: String,
    /// The tab's workspace, so the window sends this to the daemon that holds it.
    #[serde(default)]
    #[ts(optional)]
    pub workspace_id: Option<String>,
}

/// Electron main, registering as a browser host on its own connection.
#[derive(Serialize, Deserialize, Clone, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserHostRegister {
    /// The Mac's name, which a machine with several hosts shows by each tab.
    #[serde(default)]
    pub name: String,
    /// It answers each `browser-call` with `browser_ack` as it arrives.
    #[serde(default)]
    pub acks: bool,
    /// It keeps its own list of whom the user let in: it says which sessions
    /// may see each page (`BrowserHostPage::seen_by`), and asks the user itself
    /// where that list does not have the caller.
    #[serde(default)]
    pub guards: bool,
}

/// A browser tab in one of this Mac's strips: what `browser_pages_list`
/// lists, and what a host reports to a remote machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserHostPage {
    pub page_id: String,
    /// The strip: the workspace id, or `<workspace>@<worktree path>`.
    pub context: String,
    /// Empty, and the title too, for a page no session here may see.
    pub url: String,
    pub title: String,
    /// The sessions the user let see the page's site. None: the host keeps no such list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub seen_by: Option<Vec<String>>,
}

/// Every tab a host shows for this machine's workspaces, replacing the last list.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserHostPages {
    pub pages: Vec<BrowserHostPage>,
}

/// The host has a `browser-call` and is working on it.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserAck {
    #[ts(type = "number")]
    pub call_id: u64,
    /// The host waits on the user before it runs the call, or no longer does:
    /// that wait is outside the call's own time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub asking: Option<bool>,
}

/// A browser tool run as the user, from the window or `crew`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BrowserToolRun {
    pub workspace_id: String,
    pub tool: String,
    #[serde(default)]
    #[ts(type = "unknown")]
    pub args: Value,
}

#[cfg(test)]
mod hello_tests {
    use super::*;

    #[test]
    fn a_hello_reads_with_and_without_what_newer_builds_say() {
        let old: Hello = serde_json::from_str(r#"{"protocol":1,"version":"0.13.0","boot":"b"}"#).unwrap();
        assert_eq!((old.node, old.caps), (None, vec![]));
        let new = Hello {
            protocol: PROTOCOL,
            version: "0.14.0".into(),
            boot: None,
            node: Some("n".into()),
            caps: vec![CAP_CENTRAL.into()],
            methods: None,
        };
        let text = serde_json::to_string(&new).unwrap();
        assert_eq!(text, r#"{"protocol":1,"version":"0.14.0","node":"n","caps":["central-v1"]}"#);
        let back: Hello = serde_json::from_str(&text).unwrap();
        assert_eq!((back.node.as_deref(), back.caps), (Some("n"), vec!["central-v1".to_string()]));
    }
}
