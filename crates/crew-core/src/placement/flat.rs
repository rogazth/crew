//! Earlier builds kept a workspace's clones and links in `repos/`, and Crew's
//! own things in `worktrees/`, `scratch/` and `bots/`, all in its root. Now
//! the clones and links are in the root itself, and Crew's things in `.crew/`.
//!
//! Only what nothing refers to moves. A clone some session, process, open tab
//! or git worktree has a path in stays where it is, with a link in the root,
//! and is looked at again at the next start. An old folder goes only once it
//! is empty: a worktree or a bot's folder in it goes on working by its path.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};

use super::{linked_at, next_free, old_repos, repos, Repo};
use crate::store::{read_state, write_state, Store};

/// Set once the workspaces with the old folders were noted: one made later never had them.
const NOTED_KEY: &str = "placement:flat";
/// A workspace that may still have them.
const PENDING_KEY: &str = "placement:old-folders:";
/// Where a clone is being moved to, written before it is and taken back with its row's new path.
const MOVING_KEY: &str = "placement:moving:";

/// The ones beside `repos/`, which is what says a workspace still has them.
const OLD: [&str; 3] = ["worktrees", "scratch", "bots"];

/// At startup, before crewd takes any request: takes the workspaces out of
/// the old folders, as far as each can. Stopped anywhere, the next start goes
/// on. How many clones moved.
pub fn lay_out(store: &Store) -> Result<usize, String> {
    note(store)?;
    let pending: Vec<(String, String)> = store.with(|conn| {
        conn.prepare(
            "SELECT w.id, w.root FROM workspaces w JOIN app_state s ON s.key = ?1 || w.id
             WHERE COALESCE(w.root, '') <> '' ORDER BY w.created_at",
        )?
        .query_map([PENDING_KEY], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
    })?;
    let mut moved = 0;
    for (id, root) in pending {
        match lay_one_out(store, &id, Path::new(&root)) {
            Ok(0) => {}
            Ok(here) => {
                moved += here;
                tracing::info!(workspace_id = %id, moved = here, "placement.laid_out");
                store.workspace_changed(&id);
            }
            Err(why) => tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&why), "placement.not_laid_out"),
        }
    }
    Ok(moved)
}

fn note(store: &Store) -> Result<(), String> {
    store.with_tx(|conn| {
        let write = || -> rusqlite::Result<()> {
            if read_state(conn, NOTED_KEY)?.is_some() {
                return Ok(());
            }
            let ids: Vec<String> = conn
                .prepare("SELECT id FROM workspaces WHERE COALESCE(root, '') <> ''")?
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for id in ids {
                write_state(conn, &format!("{PENDING_KEY}{id}"), Some("1"))?;
            }
            write_state(conn, NOTED_KEY, Some("1"))
        };
        write().map_err(|e| e.to_string())
    })
}

/// Forgets what is kept here of a workspace that goes.
pub(super) fn forget(conn: &Connection, workspace_id: &str) -> rusqlite::Result<()> {
    write_state(conn, &format!("{PENDING_KEY}{workspace_id}"), None)?;
    conn.execute("DELETE FROM app_state WHERE substr(key, 1, length(?1)) = ?1", [moving_key(workspace_id, "")])?;
    Ok(())
}

fn moving_key(workspace_id: &str, key: &str) -> String {
    format!("{MOVING_KEY}{workspace_id}:{key}")
}

fn lay_one_out(store: &Store, id: &str, root: &Path) -> Result<usize, String> {
    let old = old_repos(root);
    let is_dir = |path: &Path| std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir());
    let mut moved = 0;
    if is_dir(&old) {
        // Before the clones: one can be named as one of these.
        for sub in OLD {
            drop_empty(&root.join(sub));
        }
        for repo in repos(store, id)? {
            let folder = PathBuf::from(&repo.path);
            if !matches!(repo.origin.as_str(), "cloned" | "imported") || folder.parent() != Some(old.as_path()) {
                continue;
            }
            match move_out(store, id, root, &repo, &folder) {
                Ok(done) => moved += usize::from(done),
                Err(why) => {
                    tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&why), "placement.clone_not_moved")
                }
            }
        }
        super::ensure(store, id)?;
        drop_old_links(store, id, root, &old)?;
        drop_empty(&old);
    }
    if !is_dir(&old) {
        store.with(|conn| write_state(conn, &format!("{PENDING_KEY}{id}"), None))?;
    }
    Ok(moved)
}

/// Removes a folder of an earlier build with nothing in it but what Finder leaves.
fn drop_empty(folder: &Path) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    if entries.flatten().any(|entry| entry.file_name() != ".DS_Store") {
        return;
    }
    let _ = std::fs::remove_file(folder.join(".DS_Store"));
    let _ = std::fs::remove_dir(folder);
}

/// One clone to the root, unless something has a path in it. Whether it moved.
fn move_out(store: &Store, id: &str, root: &Path, repo: &Repo, folder: &Path) -> Result<bool, String> {
    let there = |path: &Path| std::fs::symlink_metadata(path).is_ok();
    let moving = moving_key(id, &repo.key);
    // Stopped between its rename and its row: only the row is left.
    let begun = store.with(|conn| read_state(conn, &moving))?.map(PathBuf::from);
    if let Some(dest) = begun.filter(|dest| dest.parent() == Some(root)) {
        if !there(folder) && dest.is_dir() {
            settle(store, id, repo, &dest)?;
            return Ok(true);
        }
    }
    let gone = !there(folder);
    let movable = match repo.state.as_str() {
        "ready" => !gone && !in_use(store, id, root, folder)?,
        // Nothing of it to move: only where its next copy goes.
        "no-access" | "missing" => gone,
        _ => false,
    };
    if !movable {
        return Ok(false);
    }
    // The link `ensure` made to it while it was in use, whose name it takes.
    if linked_at(root, repo).is_ok() {
        std::fs::remove_file(root.join(&repo.name)).map_err(|e| e.to_string())?;
    }
    let names: Vec<String> =
        repos(store, id)?.into_iter().filter(|other| other.key != repo.key).map(|other| other.name).collect();
    let dest = root.join(next_free(&repo.name, |name| names.iter().any(|taken| taken == name) || there(&root.join(name))));
    store.with(|conn| write_state(conn, &moving, Some(&dest.to_string_lossy())))?;
    if !gone {
        if let Err(error) = std::fs::rename(folder, &dest) {
            store.with(|conn| write_state(conn, &moving, None))?;
            return Err(format!("{}: {error}", folder.display()));
        }
    }
    settle(store, id, repo, &dest)?;
    Ok(!gone)
}

fn settle(store: &Store, id: &str, repo: &Repo, dest: &Path) -> Result<(), String> {
    let name = dest.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    store.with_tx(|conn| {
        conn.execute(
            "UPDATE placement_repos SET path = ?4, name = ?5 WHERE workspace_id = ?1 AND key = ?2 AND path = ?3",
            params![id, repo.key, repo.path, dest.to_string_lossy(), name],
        )
        .and_then(|_| write_state(conn, &moving_key(id, &repo.key), None))
        .map_err(|e| e.to_string())
    })
}

/// The links in the old folder whose folder has its link in the root. One a
/// path was written through stays.
fn drop_old_links(store: &Store, id: &str, root: &Path, old: &Path) -> Result<(), String> {
    let all = repos(store, id)?;
    for entry in std::fs::read_dir(old).into_iter().flatten().flatten() {
        let link = entry.path();
        let Ok(target) = std::fs::read_link(&link) else { continue };
        let Some(repo) = all.iter().find(|repo| Path::new(&repo.path) == target) else { continue };
        let replaced = linked_at(root, repo).is_ok() || repo.state == "overlap";
        if replaced && !in_use(store, id, root, &link)? {
            if let Err(error) = std::fs::remove_file(&link) {
                tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&error.to_string()), "placement.link_kept");
            }
        }
    }
    Ok(())
}

/// Whether something kept has a path in `folder`: a session, a process, a
/// saved tab, another workspace that links to it, or a worktree of it.
fn in_use(store: &Store, id: &str, root: &Path, folder: &Path) -> Result<bool, String> {
    if std::fs::read_dir(folder.join(".git/worktrees")).is_ok_and(|mut trees| trees.next().is_some())
        && !std::fs::symlink_metadata(folder).is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Ok(true);
    }
    // As it was written, and as git and the providers say it; what a link leads to is not in it.
    let mut spelled = vec![folder.to_path_buf()];
    if let (Ok(parent), Some(name)) = (folder.parent().unwrap_or(folder).canonicalize(), folder.file_name()) {
        spelled.push(parent.join(name));
    }
    let holds = |path: &str| !path.is_empty() && spelled.iter().any(|at| Path::new(path).starts_with(at));
    let relative = folder.strip_prefix(root).unwrap_or(folder).to_string_lossy().into_owned();
    store.with(|conn| {
        let sessions: Vec<(Option<String>, Option<String>)> = conn
            .prepare("SELECT cwd, worktree FROM sessions")?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        if sessions.iter().any(|(cwd, tree)| [cwd, tree].into_iter().flatten().any(|path| holds(path))) {
            return Ok(true);
        }
        let processes: Vec<(String, String, bool)> = conn
            .prepare("SELECT cwd, command, workspace_id = ?1 FROM processes")?
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<Result<_, _>>()?;
        if processes.iter().any(|(cwd, command, own)| {
            // A relative one is read from the workspace's folder when it has several repositories.
            holds(cwd.trim())
                || (*own && (Path::new(cwd.trim()).starts_with(&relative) || command.contains(&relative)))
                || spelled.iter().any(|at| command.contains(&*at.to_string_lossy()))
        }) {
            return Ok(true);
        }
        let linked: Vec<String> = conn
            .prepare("SELECT path FROM placement_repos WHERE workspace_id <> ?1")?
            .query_map([id], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        if linked.iter().any(|path| holds(path)) {
            return Ok(true);
        }
        let tabs: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM app_state WHERE (key = ?1 OR substr(key, 1, length(?1) + 1) = ?1 || '@' OR key = ?2)
                   AND (instr(value, ?3 || '/') > 0 OR instr(value, ?3 || '\"') > 0 OR value = ?3) LIMIT 1",
                params![format!("tabs:{id}"), format!("worktree:{id}"), folder.to_string_lossy()],
                |row| row.get(0),
            )
            .optional()?;
        Ok(tabs.is_some())
    })
}

#[cfg(test)]
mod tests;
