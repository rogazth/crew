//! The calls a window makes to take the accounts from one vault to the next
//! (`docs/proposals/workspaces-multi-entorno.md`, 3.9). The window only
//! carries: the accounts go through it sealed. What keeps them from being lost
//! or used twice is in `crew_core::connectors::flow::moving`.
//!
//! They answer to the user's own token. A machine's connection to its vault
//! has a list of its own (`VaultHost::peer_call`) and none of these are on it.

use crew_core::connectors::machines::Snapshot;
use crew_protocol::VaultMoveSettled;
use serde::Deserialize;
use serde_json::Value;

use crate::vault::VaultHost;
use crate::{json, parse, Hosts};

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Seal {
    key: String,
    /// The new vault, as the user calls it.
    to: String,
    #[serde(default)]
    skip: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Land {
    key: String,
    bundle: String,
    /// The old vault, by its id in the window.
    from: String,
    /// The old vault was off when this one took its place, and is back.
    #[serde(default)]
    late: bool,
}

#[derive(Deserialize)]
struct OfKey {
    key: String,
}

#[derive(Deserialize)]
struct Done {
    receipt: String,
}

#[derive(Deserialize)]
struct Wait {
    #[serde(default)]
    config: Option<Snapshot>,
    /// The old vault's id in the window, and what it is called.
    from: String,
    name: String,
}

#[derive(Deserialize)]
struct Forget {
    from: String,
}

pub(crate) async fn dispatch(hosts: &Hosts, method: &str, params: Value) -> Result<Value, String> {
    let connectors = &hosts.connectors;
    match method {
        "vault_move_open" => json(connectors.run(|c| async move { c.move_open().await }).await?),
        "vault_move_seal" => {
            let Seal { key, to, skip } = parse(params)?;
            let sealed = connectors.run(move |c| async move { c.move_seal(&key, &to, &skip).await }).await;
            match &sealed {
                Ok(_) => tracing::info!("vault.move.sealed"),
                Err(e) => tracing::warn!(error = %e, "vault.move.seal_failed"),
            }
            json(sealed?)
        }
        "vault_move_land" => {
            let Land { key, bundle, from, late } = parse(params)?;
            let stored = connectors.run(move |c| async move { c.move_store(&key, &bundle, &from, late).await }).await;
            match &stored {
                Ok(_) => tracing::info!(late, "vault.move.stored"),
                Err(e) => tracing::warn!(error = %e, late, "vault.move.store_failed"),
            }
            let receipt = stored?;
            hosts.vault.take_in().await?;
            json(VaultMoveSettled { landed: true, receipt: Some(receipt) })
        }
        "vault_move_settle" => {
            let OfKey { key } = parse(params)?;
            let settled = connectors.run(move |c| async move { c.move_settle(&key).await }).await?;
            hosts.vault.take_in().await?;
            json(settled)
        }
        "vault_move_done" => {
            let Done { receipt } = parse(params)?;
            if connectors.move_done(&receipt)? {
                hosts.vault.stop_serving()?;
            }
            tracing::info!("vault.move.done");
            Ok(Value::Null)
        }
        "vault_move_abort" => {
            let OfKey { key } = parse(params)?;
            connectors.move_abort(&key)?;
            tracing::info!("vault.move.aborted");
            Ok(Value::Null)
        }
        "vault_move_wait" => {
            let Wait { config, from, name } = parse(params)?;
            // Asked again: the config of then would undo what changed here since.
            if hosts.vault.link().is_none() && connectors.waits_for()?.as_ref() == Some(&from) {
                return Ok(Value::Null);
            }
            connectors.may_let_go()?;
            connectors.will_wait(config, &from, &name)?;
            hosts.vault.take_place().await?;
            tracing::info!("vault.move.waiting");
            Ok(Value::Null)
        }
        "vault_move_forget" => {
            let Forget { from } = parse(params)?;
            hosts.vault.owns_config()?;
            connectors.stop_waiting(&from)?;
            Ok(Value::Null)
        }
        other => Err(format!("Unknown method {other}")),
    }
}

impl VaultHost {
    /// Accounts that landed here make this machine the vault, unless it
    /// already was and they came late.
    async fn take_in(&self) -> Result<(), String> {
        let connectors = self.connectors();
        let Some(late) = connectors.landing_waits()? else { return Ok(()) };
        if !late {
            self.leave()?;
        }
        connectors.run(|c| async move { c.move_apply().await }).await
    }

    /// This machine becomes the vault in the place of one that is off.
    async fn take_place(&self) -> Result<(), String> {
        self.leave()?;
        self.connectors().run(|c| async move { c.start_waiting().await }).await
    }

    /// At the daemon's start, before it takes up its part again: a move cut
    /// half way goes on from what the disk says.
    pub(crate) fn resume_move(self: &std::sync::Arc<Self>) {
        let connectors = self.connectors();
        match connectors.finish_leaving() {
            Ok(false) => {}
            Ok(true) => tracing::info!("vault.move.done"),
            Err(e) => tracing::warn!(error = %e, "vault.move.finish_failed"),
        }
        match connectors.landing_waits() {
            Ok(None) => {
                // No line says they landed: they are the old vault's.
                if let Err(e) = connectors.sweep_aside() {
                    tracing::warn!(error = %e, "vault.move.sweep_failed");
                }
                return self.resume_wait();
            }
            Ok(Some(late)) => {
                if !late {
                    if let Err(e) = self.leave() {
                        tracing::warn!(error = %e, "vault.move.leave_failed");
                    }
                }
            }
            Err(e) => {
                tracing::warn!(error = %e, "vault.move.unread");
                return;
            }
        }
        let host = self.clone();
        tokio::spawn(async move {
            if let Err(e) = host.take_in().await {
                tracing::warn!(error = %e, "vault.move.take_in_failed");
            }
        });
    }

    fn resume_wait(self: &std::sync::Arc<Self>) {
        match self.connectors().wait_waits() {
            Ok(false) => return,
            Ok(true) => {}
            Err(e) => return tracing::warn!(error = %e, "vault.move.unread"),
        }
        if let Err(e) = self.leave() {
            tracing::warn!(error = %e, "vault.move.leave_failed");
        }
        let host = self.clone();
        tokio::spawn(async move {
            if let Err(e) = host.take_place().await {
                tracing::warn!(error = %e, "vault.move.wait_failed");
            }
        });
    }
}
