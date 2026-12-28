//! Tailscale on this machine: put there, and signed in to.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::PhoneAsk;

/// What every `tailscale_*` method answers, and what the `tailscale` event
/// says when it changes.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct TailscaleStatus {
    pub state: TailscaleState,
    /// What is being done about it, since somebody asked.
    pub step: Option<TailscaleStep>,
    /// What went wrong the last time, as it was said.
    pub problem: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum TailscaleState {
    /// It is not on this machine.
    #[default]
    Missing,
    /// It is, and does not answer, or is still starting.
    Quiet,
    SignedOut,
    /// Signed in, and an admin of the tailnet has to let this machine in.
    Unapproved,
    /// Signed in, and turned off.
    Off,
    On,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TailscaleStep {
    /// `percent`, where its size is known.
    Downloading { percent: Option<u8> },
    /// Its installer is open on the machine's screen, and waits for the person.
    Installer,
    /// It is being installed. `asks`: the system's own password dialog comes first.
    Installing { asks: bool },
    /// The machine can only be told to in a terminal: this, by hand.
    Command { command: String },
    /// It is there, and the system asks the person to allow it.
    Allowing,
    /// It is being connected.
    Connecting,
    /// Where to sign in. It goes on by itself once that is done.
    SignIn { url: String },
    /// `user` may not change Tailscale: `tailscale_allow` lets them, but where `ask` is `terminal`.
    Permission { user: String, ask: PhoneAsk, command: String },
}
