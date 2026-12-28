//! `workspace_prepare`: gets a workspace of the list ready on this machine
//! because a person wants it here (`docs/proposals/workspaces-multi-entorno.md`).
//! It reads this machine's own copy of the list, so it works while Central is off.

use std::sync::Mutex;

use crew_core::placement;
use crew_core::store::Store;
use crew_core::workspace::{self, Workspace};
use crew_protocol::Id;
use serde_json::Value;

use crate::{block, json, parse, Hosts};

/// Two windows can ask for the same one at once, and each would start its clones.
pub(super) static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

pub(crate) async fn dispatch(hosts: &Hosts, params: Value) -> Result<Value, String> {
    let Id { id } = parse(params)?;
    let store = hosts.store.clone();
    json(block(move || run(&store, &id)).await?)
}

/// Its folder and its repositories, the ones still to fetch under way, also
/// for a workspace that had its folder and not all it works with. Asked
/// again, nothing is added twice, and the copies that failed are tried again.
pub(crate) fn run(store: &Store, id: &str) -> Result<Workspace, String> {
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    // Before `prepare`: what it starts now is not yet a failure to retry.
    let failed: Vec<String> = placement::repos(store, id)?
        .into_iter()
        .filter(|repo| matches!(repo.origin.as_str(), "cloned" | "imported"))
        .filter(|repo| matches!(repo.state.as_str(), "no-access" | "missing"))
        .map(|repo| repo.key)
        .collect();
    crew_core::central_machines::wanted_here(store, id)?;
    let made = super::registry::prepare_all(store, id);
    // One that failed isn't tried again by itself either: whoever asked is told.
    crew_core::central_repos::made_ready(store, id)?;
    made?;
    for key in failed {
        match placement::retry(store, id, &key) {
            Ok(repo) if repo.state == "cloning" => crate::start_clone(store.clone(), id.to_string(), key),
            Ok(_) => {}
            // It stays as it was, and the others go on.
            Err(error) => {
                tracing::info!(workspace_id = %id, error = %crew_core::trace::error_text(&error), "central.retry_refused")
            }
        }
    }
    store.workspace_changed(id);
    workspace::get(store, id.to_string())?.ok_or_else(|| "Workspace not found".to_string())
}

#[cfg(test)]
mod tests;
