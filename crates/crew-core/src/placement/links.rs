//! A folder of the user's that a workspace links to is theirs to move, unplug
//! and give another remote. What Crew says of it is looked at again when the
//! workspace is read, so a folder that comes back works without a restart.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;

use rusqlite::{params, Connection};

use super::{already_in, branch_repo, describe, describe_chosen, ensure, node_id, row_to_repo, set_branch_repo, Repo};
use crate::store::{now_millis, Store};

/// How long a disk may take to say whether a folder is there. One that is
/// slower (a network drive whose server is gone) is left as it was.
const WITHIN: Duration = Duration::from_secs(1);

/// The folders some thread is still asking about, past `WITHIN`: nobody asks
/// again until it answers, so a drive that hangs holds one thread and not one
/// for every read.
fn asking() -> std::sync::MutexGuard<'static, HashSet<PathBuf>> {
    static ASKING: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    ASKING.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

/// Whether there is a folder at `path`, or `None` when its disk doesn't answer.
pub(super) fn is_there(path: &Path) -> Option<bool> {
    if !asking().insert(path.to_path_buf()) {
        return None;
    }
    let (tell, told) = mpsc::channel();
    let asked = path.to_path_buf();
    let started = std::thread::Builder::new().name("folder-check".into()).spawn(move || {
        let there = asked.is_dir();
        asking().remove(&asked);
        let _ = tell.send(there);
    });
    if started.is_err() {
        asking().remove(path);
        return Some(path.is_dir());
    }
    told.recv_timeout(WITHIN).ok()
}

/// Looks at the folders `workspace` links to, or every workspace's: one that
/// went is `missing`, and one that is back is `ready`, as what it is now.
pub fn look_again(store: &Store, workspace: Option<&str>) -> Result<(), String> {
    look(store, workspace, false)
}

/// `look_again`, at startup: the ones that never went are also known by the
/// remotes they have now.
pub(super) fn look_at_all(store: &Store) -> Result<(), String> {
    look(store, None, true)
}

fn look(store: &Store, workspace: Option<&str>, remotes: bool) -> Result<(), String> {
    let rows: Vec<(String, Repo)> = store.with(|conn| {
        conn.prepare_cached(
            "SELECT key, also, name, path, origin, state, url, error, workspace_id FROM placement_repos
             WHERE origin IN ('linked', 'local', 'folder') AND state IN ('ready', 'missing')
               AND (?1 IS NULL OR workspace_id = ?1)",
        )?
        .query_map(params![workspace], |row| Ok((row.get(8)?, row_to_repo(row)?)))?
        .collect()
    })?;
    let mut changed: Vec<String> = Vec::new();
    for (id, repo) in rows {
        let Some(there) = is_there(Path::new(&repo.path)) else { continue };
        let did = match (repo.state.as_str(), there) {
            ("ready", false) => went(store, &id, &repo)?,
            ("missing", true) => came_back(store, &id, &repo)?,
            ("ready", true) if remotes && repo.origin != "folder" => known_as_now(store, &id, &repo)?,
            _ => false,
        };
        if did && !changed.contains(&id) {
            changed.push(id);
        }
    }
    if changed.is_empty() {
        return Ok(());
    }
    // Told apart from the read that found it: whoever listens may read the workspaces again.
    let store = store.clone();
    std::thread::spawn(move || changed.iter().for_each(|id| store.workspace_changed(id)));
    Ok(())
}

fn went(store: &Store, workspace_id: &str, repo: &Repo) -> Result<bool, String> {
    let marked = store.with(|conn| {
        conn.execute(
            "UPDATE placement_repos SET state = 'missing', error = NULL, checked_at = ?4
             WHERE workspace_id = ?1 AND key = ?2 AND path = ?3 AND state = 'ready'",
            params![workspace_id, repo.key, repo.path, now_millis()],
        )
    })?;
    if marked > 0 {
        tracing::info!(workspace_id, "placement.folder_went");
    }
    Ok(marked > 0)
}

/// One that is back. A folder Crew had never seen (it was away when its
/// workspace moved to its own folder) is known only now, as `describe` would
/// have known it then.
fn came_back(store: &Store, workspace_id: &str, repo: &Repo) -> Result<bool, String> {
    let folder = Path::new(&repo.path);
    let first = store.with(|conn| branch_repo(conn, workspace_id))?.as_deref() == Some(&repo.key);
    let found = if repo.origin == "folder" {
        let node = store.with_tx(|conn| node_id(conn).map_err(|e| e.to_string()))?;
        let (key, also, origin, _) = if first { describe(folder, &node) } else { describe_chosen(folder, &node) };
        match origin {
            "folder" => Known::same(repo),
            _ => Known { key, also, origin },
        }
    } else {
        Known::from_remotes(repo, crate::repo_key::remotes(folder))
    };
    let back = settle(store, workspace_id, repo, found, |conn, now| {
        if first && now.origin == "folder" {
            // No repository after all: its processes ran in it, and go on there.
            crate::process::pin_cwds(conn, workspace_id, &repo.path)?;
            set_branch_repo(conn, workspace_id, None)?;
        }
        Ok(())
    })?;
    if back {
        tracing::info!(workspace_id, "placement.folder_back");
        ensure(store, workspace_id)?;
    }
    Ok(back)
}

fn known_as_now(store: &Store, workspace_id: &str, repo: &Repo) -> Result<bool, String> {
    let found = Known::from_remotes(repo, crate::repo_key::remotes(Path::new(&repo.path)));
    if found == Known::same(repo) {
        return Ok(false);
    }
    settle(store, workspace_id, repo, found, |_, _| Ok(()))
}

/// What a linked folder is known by.
#[derive(PartialEq)]
struct Known {
    key: String,
    also: Vec<String>,
    origin: &'static str,
}

impl Known {
    fn same(repo: &Repo) -> Known {
        let origin = match repo.origin.as_str() {
            "linked" => "linked",
            "local" => "local",
            _ => "folder",
        };
        Known { key: repo.key.clone(), also: repo.also.clone(), origin }
    }

    /// A repository by the remotes it has now. It keeps its key while one of
    /// them is it, and all it had when git says nothing: that is no reason to
    /// take it for another one.
    fn from_remotes(repo: &Repo, mut remotes: Vec<String>) -> Known {
        if remotes.is_empty() {
            return Known::same(repo);
        }
        let at = remotes.iter().position(|key| *key == repo.key).unwrap_or(0);
        Known { key: remotes.remove(at), also: remotes, origin: "linked" }
    }
}

/// Writes it, only while its row still says what was read. Two repos of one
/// workspace are never known by the same remote: a link another one has the
/// remote of is a repository of this machine alone.
fn settle(
    store: &Store,
    workspace_id: &str,
    repo: &Repo,
    mut found: Known,
    then: impl FnOnce(&Connection, &Known) -> rusqlite::Result<()>,
) -> Result<bool, String> {
    store.with_tx(|conn| {
        let write = || -> rusqlite::Result<bool> {
            if found.key != repo.key {
                let keys: Vec<&str> = std::iter::once(&found.key).chain(&found.also).map(String::as_str).collect();
                if already_in(conn, workspace_id, &keys, Some(&repo.key))?.is_some() {
                    let node = node_id(conn)?;
                    let key = if repo.origin == "local" { repo.key.clone() } else { crate::repo_key::local(&node) };
                    found = Known { key, also: Vec::new(), origin: "local" };
                }
            }
            if repo.state == "ready" && found == Known::same(repo) {
                return Ok(false);
            }
            let written = conn.execute(
                "UPDATE placement_repos SET key = ?5, also = ?6, origin = ?7, state = 'ready', error = NULL, checked_at = ?8
                 WHERE workspace_id = ?1 AND key = ?2 AND path = ?3 AND state = ?4",
                params![
                    workspace_id,
                    repo.key,
                    repo.path,
                    repo.state,
                    found.key,
                    serde_json::to_string(&found.also).unwrap_or_else(|_| "[]".into()),
                    found.origin,
                    now_millis()
                ],
            )?;
            if written == 0 {
                return Ok(false);
            }
            if found.key != repo.key && branch_repo(conn, workspace_id)?.as_deref() == Some(&repo.key) {
                set_branch_repo(conn, workspace_id, Some(&found.key))?;
            }
            then(conn, &found)?;
            Ok(true)
        };
        write().map_err(|e| e.to_string())
    })
}

/// Takes the workspace's links out of its folder, for one that is going:
/// each link itself, never what it leads to, and only one that is still the
/// one Crew made.
pub(crate) fn unlink_all(store: &Store, workspace_id: &str) -> Result<(), String> {
    let Ok(root) = store.with(|conn| Ok(super::root_of(conn, workspace_id)))? else { return Ok(()) };
    for repo in super::repos(store, workspace_id)?.iter() {
        if super::linked_at(&root, repo).is_ok() {
            let link = root.join(&repo.name);
            if let Err(error) = std::fs::remove_file(&link) {
                tracing::warn!(workspace_id, error = %crate::trace::error_text(&error.to_string()), "placement.link_kept");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
