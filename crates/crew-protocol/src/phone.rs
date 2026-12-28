//! This machine on the person's phone: its page published on their tailnet.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What `phone_status`, `phone_on`, `phone_off`, `phone_connect` and
/// `phone_allow` answer, and what the `phone` event says when it changes.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct PhoneStatus {
    /// It was turned on, whether it can be opened yet or not.
    pub on: bool,
    /// A phone can open it now.
    pub ready: bool,
    /// Something is being done about it.
    pub busy: bool,
    /// `https://machine.tailnet.ts.net`, where this machine has a name.
    pub address: Option<String>,
    /// Who this machine is signed in to Tailscale as: the only one let in.
    pub account: Option<String>,
    /// What it waits for. It goes on by itself once it has it.
    pub needs: Option<PhoneNeed>,
    /// What went wrong, as it was said.
    pub problem: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PhoneNeed {
    /// Tailscale is not on this machine.
    Install,
    /// It is, and does not answer.
    Start,
    /// It is signed out. `url`: where to sign in, once `phone_connect` asked for it.
    SignIn { url: Option<String> },
    /// It was turned off: `phone_connect` turns it on.
    Connect,
    /// The tailnet has HTTPS or Serve off. `url`: where it is turned on, if it was said. `admin`: it takes an admin of the tailnet, and who is
    /// signed in is not one.
    Https { url: Option<String>, admin: bool },
    /// `user` may not change Tailscale: `phone_allow` lets them, but where `ask` is `terminal`.
    Permission { user: String, ask: PhoneAsk, command: String },
    /// Every port it could have opens something else. `by`: what the first one does.
    Taken { by: String },
    /// Nothing serves the page on this machine.
    Page,
}

/// How this machine lets its owner change Tailscale.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum PhoneAsk {
    /// At once: its `sudo` asks for no password.
    Now,
    /// In the system's own password dialog, on its screen.
    Dialog,
    /// It has neither: `command`, by hand.
    Terminal,
}
