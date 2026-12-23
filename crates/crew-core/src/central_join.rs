//! Joining two workspaces of the list that are the same one, made on two
//! machines before they shared it. The machine that keeps the list decides
//! (`join`); each of the others does the same to its own rows when it copies
//! the list (`fold`). One id stays, and the other goes on meaning it
//! (`central_workspaces_merged`).
//!
//! Nothing of either is lost: sessions, bots, commands and repositories move
//! to the one that stays, and no folder is touched. A machine that has a folder
//! for both keeps the one of the workspace that stays, and what ran in the
//! other goes on running there.

use std::collections::{BTreeSet, HashMap};

use rusqlite::{params, Connection, OptionalExtension};

use crate::central_icons;
use crate::central_registry::{self, may_edit};
use crate::placement;
use crate::process;
use crate::rules::{self, Origin, Owner};
use crate::store::{now_millis, read_state, write_state, Store};

/// The suggestions the person said no to.
const DISMISSED_KEY: &str = "central:join:dismissed";
const HOME_KEY: &str = "home_workspace_id";
const ACTIVE_KEY: &str = "active_workspace_id";

/* ── Which one an id means ────────────────────────────────────────────── */

/// The workspace `id` is by now, for one joined into another; else `id`.
pub fn now_of(conn: &Connection, id: &str) -> rusqlite::Result<String> {
    let into: Option<String> = conn
        .prepare_cached("SELECT new_id FROM central_workspaces_merged WHERE old_id = ?1")?
        .query_row([id], |row| row.get(0))
        .optional()?;
    Ok(into.unwrap_or_else(|| id.to_string()))
}

/// This machine's row for `id`, one joined into another since included.
pub fn here_of(store: &Store, id: &str) -> String {
    store
        .with(|conn| {
            let there = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1")?.exists([id])?;
            if there {
                return Ok(id.to_string());
            }
            central_registry::local_id(conn, &now_of(conn, id)?)
        })
        .unwrap_or_else(|_| id.to_string())
}

/// Each workspace here with the ids it had before others were joined into it, as (here, before).
pub fn old_ids(store: &Store) -> Result<Vec<(String, String)>, String> {
    store.with(|conn| {
        let mut all = Vec::new();
        let mut there = conn.prepare("SELECT 1 FROM workspaces WHERE id = ?1")?;
        for (old, new) in merged_in(conn)? {
            let here = central_registry::local_id(conn, &new)?;
            if there.exists([&here])? && !there.exists([&old])? {
                all.push((here, old));
            }
        }
        Ok(all)
    })
}

pub(crate) fn merged_in(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    conn.prepare("SELECT old_id, new_id FROM central_workspaces_merged ORDER BY old_id")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// `old` means `new` from now on, and so does whatever meant `old`.
pub(crate) fn mark_merged(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    if old == new {
        return Ok(());
    }
    conn.execute(
        "INSERT OR REPLACE INTO central_workspaces_merged (old_id, new_id, at) VALUES (?1, ?2, ?3)",
        params![old, new, now_millis()],
    )?;
    conn.execute("UPDATE central_workspaces_merged SET new_id = ?2 WHERE new_id = ?1", params![old, new])?;
    Ok(())
}

/* ── Which ones look the same ─────────────────────────────────────────── */

/// Pairs of workspaces with a repository in common, under any of its
/// addresses (a fork and what it came from), the older one second. Not two one machine has
/// folders for: someone made both there on purpose.
pub fn suggestions(store: &Store) -> Result<Vec<(String, String)>, String> {
    store.with(|conn| {
        let mut keys: HashMap<String, BTreeSet<String>> = HashMap::new();
        let mut nodes: HashMap<String, BTreeSet<String>> = HashMap::new();
        for repo in central_registry::repos_in(conn, None)? {
            keys.entry(repo.workspace_id).or_default().insert(repo.key);
        }
        for placement in central_registry::placements_in(conn)? {
            nodes.entry(placement.workspace_id.clone()).or_default().insert(placement.node);
            let of = keys.entry(placement.workspace_id).or_default();
            of.extend(placement.repos.into_iter().flat_map(|repo| std::iter::once(repo.key).chain(repo.also)));
        }
        let oldest_first: Vec<String> = conn
            .prepare("SELECT id FROM central_workspaces WHERE home = 0 ORDER BY created_at, id")?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let dismissed = dismissed_in(conn)?;
        let none = BTreeSet::new();
        let shared = |a: &str, b: &str| {
            let (a, b) = (keys.get(a).unwrap_or(&none), keys.get(b).unwrap_or(&none));
            a.intersection(b).any(|key| !key.starts_with("local:") && !key.starts_with("folder:"))
        };
        let mut pairs = Vec::new();
        for (at, into) in oldest_first.iter().enumerate() {
            for from in &oldest_first[at + 1..] {
                let apart = nodes.get(into).unwrap_or(&none).is_disjoint(nodes.get(from).unwrap_or(&none));
                if apart && shared(into, from) && !dismissed.contains(&pair(from, into)) {
                    pairs.push((from.clone(), into.clone()));
                }
            }
        }
        Ok(pairs)
    })
}

fn pair(a: &str, b: &str) -> String {
    if a < b {
        format!("{a} {b}")
    } else {
        format!("{b} {a}")
    }
}

fn dismissed_in(conn: &Connection) -> rusqlite::Result<BTreeSet<String>> {
    Ok(read_state(conn, DISMISSED_KEY)?.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default())
}

/// Those two are not the same one: not suggested again.
pub fn dismiss(store: &Store, a: &str, b: &str) -> Result<(), String> {
    store.with(|conn| {
        let mut all = dismissed_in(conn)?;
        all.insert(pair(a, b));
        write_state(conn, DISMISSED_KEY, Some(&serde_json::to_string(&all).unwrap_or_default()))
    })
}

/* ── Joining ──────────────────────────────────────────────────────────── */

/// The connector accounts on in only one of the two: joined, it is on for the sessions of the other as well.
pub fn gaining(store: &Store, from: &str, into: &str) -> Result<Vec<(String, String)>, String> {
    store.with(|conn| {
        conn.prepare(
            "SELECT account_id, MIN(scope_id) FROM connector_bindings
             WHERE scope_kind = 'workspace' AND is_on = 1 AND scope_id IN (?1, ?2)
               AND account_id NOT IN (SELECT account_id FROM connector_bindings WHERE scope_kind = 'everywhere' AND is_on = 1)
             GROUP BY account_id HAVING COUNT(DISTINCT scope_id) = 1 ORDER BY account_id",
        )?
        .query_map([from, into], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
    })
}

/// What the person chose for the one workspace.
pub struct Join {
    /// The one that goes, and the one that stays, as this machine knows them.
    pub from: String,
    pub into: String,
    pub name: String,
    pub description: String,
    /// The icon is the one of `from`.
    pub icon_of_from: bool,
    /// Accounts on in only one of the two that are to be off in the one that stays.
    pub leave_out: Vec<String>,
}

/// Makes `from` part of `into`. Only the machine that keeps the list.
pub fn join(store: &Store, join: &Join) -> Result<(), String> {
    central_registry::refresh(store)?;
    let gaining: Vec<String> = gaining(store, &join.from, &join.into)?.into_iter().map(|(account, _)| account).collect();
    store.with_tx(|conn| {
        may_edit(conn)?;
        let (from, into) = (join.from.as_str(), join.into.as_str());
        let name = join.name.trim();
        if name.is_empty() {
            return Err("Workspace name is required".into());
        }
        if from == into {
            return Err("Pick two different workspaces".into());
        }
        let text = |e: rusqlite::Error| e.to_string();
        let home = read_state(conn, HOME_KEY).map_err(text)?.unwrap_or_default();
        for id in [from, into] {
            if id == home {
                return Err("Home can't be joined with another workspace".into());
            }
            if !conn
                .prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1")
                .and_then(|mut stmt| stmt.exists([id]))
                .map_err(text)?
            {
                return Err("That workspace is no longer in the list".into());
            }
        }
        if copying(conn, from).map_err(text)? {
            return Err("A repository of it is still being copied. Try again when it's done".into());
        }
        let done: rusqlite::Result<()> = (|| {
            conn.execute(
                "UPDATE workspaces SET name = ?2, description = ?3 WHERE id = ?1",
                params![into, name, join.description.trim()],
            )?;
            // One both have is told by its words, so it stays once.
            for rule in rules::read(conn, Owner::Workspace(from))? {
                let change = rules::Change::Add { body: rule.body, origin: Origin::User };
                let _ = rules::apply_one(conn, Owner::Workspace(into), change)?;
            }
            if join.icon_of_from {
                let icon = central_icons::read_in(conn, from)?;
                conn.execute(
                    "UPDATE workspaces SET icon_upload = (SELECT icon_upload FROM workspaces WHERE id = ?2) WHERE id = ?1",
                    params![into, from],
                )?;
                central_icons::write_in(conn, into, &icon)?;
            }
            for account in join.leave_out.iter().filter(|account| gaining.contains(account)) {
                conn.execute(
                    "DELETE FROM connector_bindings WHERE account_id = ?1 AND scope_kind = 'workspace' AND scope_id IN (?2, ?3)",
                    params![account, from, into],
                )?;
            }
            central_registry::rebind(conn, from, into)?;
            let there = |id: &str| central_registry::global_id(conn, id);
            let (old, new) = (there(from)?, there(into)?);
            central_registry::join_lists(conn, &old, &new)?;
            mark_merged(conn, &old, &new)?;
            fold(conn, from, into)?;
            central_registry::publish(conn)?;
            Ok(())
        })();
        done.map_err(text)
    })
}

fn copying(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    conn.prepare_cached("SELECT 1 FROM placement_repos WHERE workspace_id = ?1 AND state = 'cloning'")?.exists([id])
}

struct Folder {
    path: String,
    root: String,
    slug: String,
}

fn folder(conn: &Connection, id: &str) -> rusqlite::Result<Folder> {
    conn.query_row("SELECT path, COALESCE(root, ''), COALESCE(slug, '') FROM workspaces WHERE id = ?1", [id], |row| {
        Ok(Folder { path: row.get(0)?, root: row.get(1)?, slug: row.get(2)? })
    })
}

/// Everything this machine has in `old` is in `new`, and `old` is gone. The
/// connectors of `old` are the caller's to move: on a machine that follows, they are Central's to say.
pub(crate) fn fold(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    let (was, now) = (folder(conn, old)?, folder(conn, new)?);
    // One taken off this machine has no `path`, and its `root` is still where it was (`central_machines::leave`).
    let started = |folder: &Folder| if folder.root.is_empty() { folder.path.clone() } else { folder.root.clone() };
    let moves = now.path.is_empty() && (!was.path.is_empty() || now.root.is_empty());
    // What ran in the folder that is no longer its workspace's says so itself from now on.
    let (loses, folder) = if moves { (new, &now) } else { (old, &was) };
    if !started(folder).is_empty() {
        conn.execute(
            "UPDATE sessions SET cwd = ?2 WHERE workspace_id = ?1 AND COALESCE(cwd, '') = ''",
            params![loses, started(folder)],
        )?;
        process::pin_cwds(conn, loses, &if folder.path.is_empty() { started(folder) } else { folder.path.clone() })?;
    }
    keep_branch_repo(conn, old, new, !now.path.is_empty())?;
    rename_commands(conn, old, new)?;
    for table in
        ["sessions", "bots", "processes", "library_files", "browser_history", "central_proposals", "central_registry_log"]
    {
        conn.execute(&format!("UPDATE {table} SET workspace_id = ?2 WHERE workspace_id = ?1"), params![old, new])?;
    }
    // One both have stays as `new` has it; the other's row goes with `old`, and its folder stays on disk.
    for table in ["workspace_accounts", "placement_repos"] {
        conn.execute(&format!("UPDATE OR IGNORE {table} SET workspace_id = ?2 WHERE workspace_id = ?1"), params![old, new])?;
    }
    move_state(conn, old, new)?;
    // A folder half made is finished as the one that stays; with one of its own, there is nothing to finish.
    let half_made = |id: &str| format!("{}{id}", central_registry::PREPARING_KEY);
    if moves && read_state(conn, &half_made(old))?.is_some() {
        write_state(conn, &half_made(new), Some("1"))?;
    }
    write_state(conn, &half_made(old), None)?;
    conn.execute("DELETE FROM connector_bindings WHERE scope_kind = 'workspace' AND scope_id = ?1", [old])?;
    // What was still to come here by itself (`central_to_bring`) goes with it: joining brings nothing by itself.
    conn.execute("DELETE FROM workspaces WHERE id = ?1", [old])?;
    if moves && !started(&was).is_empty() {
        conn.execute(
            "UPDATE workspaces SET path = ?2, root = ?3, slug = ?4 WHERE id = ?1",
            params![new, was.path, was.root, was.slug],
        )?;
    }
    Ok(())
}

/// The repository the branches of `old` come from is not lost with its row: with the repositories of
/// both together, nothing else says which one it was. The one that stays keeps its own, its only one
/// counting as such while it has a folder here. Asked before any repository moves.
fn keep_branch_repo(conn: &Connection, old: &str, new: &str, here: bool) -> rusqlite::Result<()> {
    let Some(theirs) = placement::branch_repo(conn, old)? else { return Ok(()) };
    if placement::branch_repo(conn, new)?.is_none() {
        let own: Vec<String> = conn
            .prepare_cached("SELECT key FROM placement_repos WHERE workspace_id = ?1")?
            .query_map([new], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let kept = match own.as_slice() {
            [only] if here => only,
            _ => &theirs,
        };
        placement::set_branch_repo(conn, new, Some(kept))?;
    }
    placement::forget(conn, old)
}

/// Two commands of one workspace are never called the same: one of `old`'s that would be gets a number.
fn rename_commands(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    let names = |id: &str| -> rusqlite::Result<Vec<(String, String)>> {
        conn.prepare_cached("SELECT id, name FROM processes WHERE workspace_id = ?1")?
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect()
    };
    let moving = names(old)?;
    let mut taken: BTreeSet<String> = names(new)?.into_iter().chain(moving.iter().cloned()).map(|(_, name)| name).collect();
    let theirs: BTreeSet<String> = names(new)?.into_iter().map(|(_, name)| name).collect();
    for (id, name) in moving.into_iter().filter(|(_, name)| theirs.contains(name)) {
        let free = (2..).map(|n| format!("{name} ({n})")).find(|name| !taken.contains(name)).unwrap_or(name);
        conn.execute("UPDATE processes SET name = ?2 WHERE id = ?1", params![id, free])?;
        taken.insert(free);
    }
    Ok(())
}

/// What a window keeps of the workspace: the one that stays keeps its own, and takes what it had none of.
fn move_state(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    if read_state(conn, ACTIVE_KEY)?.as_deref() == Some(old) {
        write_state(conn, ACTIVE_KEY, Some(new))?;
    }
    let keys: Vec<String> = conn
        .prepare("SELECT key FROM app_state WHERE instr(key, ?1) > 0")?
        .query_map([old], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let copying = placement::COPY_KEY;
    for key in keys {
        let known = ["tabs:", "worktree:", "start:", "session_order:", "draft:start:", "browser.dev_hosts.", copying].iter().any(
            |kind| {
                key.strip_prefix(kind)
                    .and_then(|rest| rest.strip_prefix(old))
                    .is_some_and(|rest| rest.is_empty() || rest.starts_with(['@', ':']))
            },
        );
        if known {
            conn.execute("UPDATE OR IGNORE app_state SET key = ?2 WHERE key = ?1", params![key, key.replacen(old, new, 1)])?;
            conn.execute("DELETE FROM app_state WHERE key = ?1", [&key])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
