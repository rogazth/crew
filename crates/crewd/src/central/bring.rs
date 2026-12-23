//! What a machine does by itself about the shared list: it gets ready the
//! workspaces put on it and the repositories added to the ones it has, one
//! copy at a time, and lets go of what was taken out or off it
//! (`crew_core::central_repos`, `crew_core::central_machines`). It never fetches or pulls in what it has.

use std::sync::atomic::Ordering;
use std::sync::Arc;

use crew_core::central_join as joining;
use crew_core::central_machines as machines;
use crew_core::central_repos as repos;
use crew_core::placement;
use crew_core::store::Store;
use crew_core::trace::error_text;

use super::prepare::ONE_AT_A_TIME;
use super::registry::Registry;

impl Registry {
    /// From once the daemon settled what its last run left half done: before
    /// that, a copy under way can't be told from one cut short.
    pub(crate) fn start_bringing(self: &Arc<Self>) {
        if self.settled.swap(true, Ordering::SeqCst) {
            return;
        }
        self.let_go();
        let registry = self.clone();
        tokio::spawn(async move {
            loop {
                let store = registry.store.clone();
                let (tell, done) = tokio::sync::oneshot::channel();
                // A thread of its own: a copy takes what it takes, and the daemon doesn't wait for it to stop.
                let bringing = registry.clone();
                std::thread::spawn(move || {
                    let _ = tell.send(bringing.bring_next(&store));
                });
                match done.await {
                    Ok(Ok(true)) => continue,
                    Ok(Ok(false)) => {}
                    Ok(Err(error)) => tracing::warn!(error = %error_text(&error), "central.not_brought"),
                    Err(_) => tracing::warn!("central.bringing_stopped"),
                }
                registry.to_bring.notified().await;
            }
        });
    }

    /// The list moved: what is to come is looked at again, and what was taken
    /// out goes now, also a copy under way. Cheap, from any thread.
    pub(super) fn repos_moved(self: &Arc<Self>) {
        self.to_bring.notify_one();
        if self.settled.load(Ordering::SeqCst) {
            self.let_go();
        }
    }

    fn let_go(self: &Arc<Self>) {
        let registry = self.clone();
        std::thread::spawn(move || registry.let_go_now());
    }

    fn let_go_now(&self) {
        let store = &self.store;
        if let Err(error) = self.leave() {
            tracing::warn!(error = %error_text(&error), "central.not_left");
        }
        match repos::let_go(store) {
            Ok(changed) => changed.iter().for_each(|id| store.workspace_changed(id)),
            Err(error) => tracing::warn!(error = %error_text(&error), "central.not_let_go"),
        }
    }

    /// The workspaces taken off this machine are let go of: first nothing more starts in them, then what runs stops.
    fn leave(&self) -> Result<(), String> {
        for id in machines::leaving(&self.store)? {
            if !machines::leave(&self.store, &id)? {
                continue;
            }
            if let Some(hands) = self.hands.get() {
                if let Err(error) = (hands.stop)(&id) {
                    tracing::warn!(workspace_id = %id, error = %error_text(&error), "central.left_running");
                }
            }
            self.store.workspace_changed(&id);
        }
        Ok(())
    }

    /// Gets the next workspace or repository waiting. Whether there was one.
    /// Whatever comes of it, it isn't tried again by itself: its row says why.
    fn bring_next(&self, store: &Store) -> Result<bool, String> {
        let Some(waiting) = repos::next_to_bring(store)? else { return Ok(false) };
        let id = waiting.workspace.clone();
        let to_fetch = {
            let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            repos::bring(store, &waiting)
        };
        // One may have been taken out just as it was being added.
        self.let_go_now();
        store.workspace_changed(&id);
        match to_fetch {
            Ok(to_fetch) => {
                for key in to_fetch {
                    // It may be part of another by now, and a repository of it taken out.
                    if let Err(error) = placement::clone(store, &joining::here_of(store, &id), &key) {
                        tracing::info!(workspace_id = %id, error = %error_text(&error), "central.repo_not_brought");
                    }
                }
            }
            Err(error) => tracing::warn!(workspace_id = %id, error = %error_text(&error), "central.not_made_ready"),
        }
        repos::brought(store, &waiting)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests;
