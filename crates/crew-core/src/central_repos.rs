//! The repositories of the workspaces every machine shares, as they are added
//! and taken out from any of them, and what each machine does by itself about
//! it (`docs/proposals/workspaces-multi-entorno.md`, 2.2 and 2.10).
//!
//! What machines say they have (`central_registry::place`) only ever adds to
//! the list. A person's word is a `RepoChange`: this machine's copy of the
//! list takes it at once, and Central hears it when it can. What was taken out
//! stays written (`central_repos_gone`), so a machine that hadn't heard says
//! it still has it and brings nothing back, and lets go of its own copy once
//! it hears (`let_go`). Of two words on one repository, the later one stands.
//!
//! `central_to_bring` is what this machine gets by itself: a workspace a
//! person put on it (`central_machines`), or a repository added since to one
//! with a folder here. It is this machine's own, and outlives a restart and Central
//! moving. All else waits for the person (`prepare_all`).

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_join;
use crate::central_machines;
use crate::central_registry::{self as list, EntryRepo};
use crate::placement::{self, Repo};
use crate::store::{has_column, now_millis, Store};

/// v72: what was taken out of the list, what Central has not heard yet, and
/// what this machine is to get by itself. `added_at` is of a repository someone
/// added to a workspace, zero for one the list has from its start or from
/// what a machine had.
pub(crate) fn migrate_v72(conn: &Connection) -> rusqlite::Result<()> {
    if !has_column(conn, "central_repos", "added_at")? {
        conn.execute_batch("ALTER TABLE central_repos ADD COLUMN added_at INTEGER NOT NULL DEFAULT 0;")?;
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS central_repos_gone (
           workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
           key          TEXT NOT NULL,
           folder_node  TEXT,
           folder_path  TEXT,
           at           INTEGER NOT NULL,
           PRIMARY KEY (workspace_id, key)
         );
         CREATE TABLE IF NOT EXISTS central_repo_changes (
           id           TEXT PRIMARY KEY,
           workspace_id TEXT NOT NULL,
           said         TEXT NOT NULL,
           at           INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS central_to_bring (
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           key          TEXT NOT NULL,
           PRIMARY KEY (workspace_id, key)
         );",
    )
}

/* ── What travels ─────────────────────────────────────────────────────── */

/// A repository someone added to a workspace, or took out of it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoChange {
    pub id: String,
    /// What it was added as, or what it was here: `folder_node` and
    /// `folder_path` say which folder, for one that had another key before.
    pub repo: EntryRepo,
    /// The other keys it goes by.
    #[serde(default)]
    pub also: Vec<String>,
    pub removed: bool,
    /// A machine had it when it joined, and no one added it now: it is in the
    /// list again, and no machine gets it by itself.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub found: bool,
    pub at: i64,
}

impl RepoChange {
    fn keys(&self) -> Vec<&str> {
        std::iter::once(&self.repo.key).chain(&self.also).map(String::as_str).collect()
    }
}

/// A repository taken out of a workspace, on every machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gone {
    pub workspace_id: String,
    pub key: String,
    #[serde(default)]
    pub folder_node: Option<String>,
    #[serde(default)]
    pub folder_path: Option<String>,
    pub at: i64,
}

pub(crate) fn gone_in(conn: &Connection, workspace: Option<&str>) -> rusqlite::Result<Vec<Gone>> {
    conn.prepare_cached(
        "SELECT workspace_id, key, folder_node, folder_path, at FROM central_repos_gone
         WHERE ?1 IS NULL OR workspace_id = ?1 ORDER BY workspace_id, key",
    )?
    .query_map([workspace], |row| {
        Ok(Gone {
            workspace_id: row.get(0)?,
            key: row.get(1)?,
            folder_node: row.get(2)?,
            folder_path: row.get(3)?,
            at: row.get(4)?,
        })
    })?
    .collect()
}

pub(crate) fn write_gone(conn: &Connection, gone: &Gone) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO central_repos_gone (workspace_id, key, folder_node, folder_path, at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (workspace_id, key) DO UPDATE SET at = MAX(at, excluded.at),
           folder_node = COALESCE(excluded.folder_node, folder_node), folder_path = COALESCE(excluded.folder_path, folder_path)",
        params![gone.workspace_id, gone.key, gone.folder_node, gone.folder_path, gone.at],
    )
    .map(drop)
}

/* ── The list ─────────────────────────────────────────────────────────── */

fn is_folder(node: &Option<String>, path: &Option<String>, at: Option<(&str, &str)>) -> bool {
    at.is_some_and(|(its_node, its_path)| node.as_deref() == Some(its_node) && path.as_deref() == Some(its_path))
}

/// Whether what a machine has under `keys`, in the folder `at`, was taken out
/// of the workspace and is not in it under another key either.
pub(crate) fn taken_out(conn: &Connection, workspace: &str, keys: &[&str], at: Option<(&str, &str)>) -> rusqlite::Result<bool> {
    let known = |key: &str| keys.contains(&key);
    Ok(gone_in(conn, Some(workspace))?.iter().any(|gone| known(&gone.key) || is_folder(&gone.folder_node, &gone.folder_path, at))
        && !list::repos_in(conn, Some(workspace))?
            .iter()
            .any(|repo| known(&repo.key) || is_folder(&repo.folder_node, &repo.folder_path, at)))
}

/// Brings the list here up to date with `change`. Whether it was not so already.
pub(crate) fn apply(conn: &Connection, change: &RepoChange) -> rusqlite::Result<bool> {
    let workspace = central_join::now_of(conn, &change.repo.workspace_id)?;
    if !conn.prepare_cached("SELECT 1 FROM central_workspaces WHERE id = ?1")?.exists([&workspace])? {
        return Ok(false);
    }
    let (repo, keys) = (&change.repo, change.keys());
    let at = repo.folder_node.as_deref().zip(repo.folder_path.as_deref());
    let there = list::repos_in(conn, Some(&workspace))?;
    let gone = gone_in(conn, Some(&workspace))?;
    if !change.removed {
        let out = |gone: &&Gone| keys.contains(&gone.key.as_str()) || is_folder(&gone.folder_node, &gone.folder_path, at);
        if gone.iter().filter(out).any(|gone| gone.at >= change.at) {
            return Ok(false);
        }
        for gone in gone.iter().filter(out) {
            conn.execute("DELETE FROM central_repos_gone WHERE workspace_id = ?1 AND key = ?2", params![workspace, gone.key])?;
        }
        let mut changed = gone.iter().any(|gone| out(&gone));
        let added_at = if change.found { 0 } else { change.at };
        let listed: Vec<&EntryRepo> = there.iter().filter(|other| keys.contains(&other.key.as_str())).collect();
        if listed.is_empty() {
            // Which folder it is says its key now.
            let entry = EntryRepo { workspace_id: workspace, folder_node: None, folder_path: None, added_at, ..repo.clone() };
            return list::add_repo(conn, &entry).map(|_| true);
        }
        // A machine that has it may have said so before the person's word came.
        for other in listed.into_iter().filter(|other| other.added_at < added_at) {
            conn.execute(
                "UPDATE central_repos SET added_at = ?3 WHERE workspace_id = ?1 AND key = ?2",
                params![workspace, other.key, added_at],
            )?;
            changed = true;
        }
        return Ok(changed);
    }
    if gone.iter().any(|gone| gone.key == repo.key && gone.at >= change.at) {
        return Ok(false);
    }
    // One listed under this very key is that one alone: another it also goes by may be there for itself.
    let itself = there.iter().any(|other| other.key == repo.key);
    let going: Vec<&EntryRepo> = there
        .iter()
        .filter(|other| {
            other.key == repo.key
                || (!itself && keys.contains(&other.key.as_str()))
                || is_folder(&other.folder_node, &other.folder_path, at)
        })
        .collect();
    if going.iter().any(|other| other.added_at >= change.at) {
        return Ok(false);
    }
    let as_gone = |repo: &EntryRepo| Gone {
        workspace_id: workspace.clone(),
        key: repo.key.clone(),
        folder_node: repo.folder_node.clone(),
        folder_path: repo.folder_path.clone(),
        at: change.at,
    };
    for other in going {
        conn.execute("DELETE FROM central_repos WHERE workspace_id = ?1 AND key = ?2", params![workspace, other.key])?;
        write_gone(conn, &as_gone(other))?;
    }
    write_gone(conn, &as_gone(repo))?;
    Ok(true)
}

/// A person's word on this machine: its list has it at once, and Central
/// hears of it when it can. One that left has its copy of the list still, and
/// it is what its workspaces are made ready from.
fn say(conn: &Connection, mut change: RepoChange) -> rusqlite::Result<()> {
    let follows = list::follows(conn)?.is_some();
    let keeps = !follows && list::keeps(conn)?;
    if keeps {
        list::publish(conn)?;
    }
    // Later than all this machine knows of it, whatever the clocks say.
    let workspace = &change.repo.workspace_id;
    let keys = change.keys();
    let gone = gone_in(conn, Some(workspace))?.into_iter().map(|gone| (gone.key, gone.at));
    let there = list::repos_in(conn, Some(workspace))?.into_iter().map(|repo| (repo.key, repo.added_at));
    let last = gone.chain(there).filter(|(key, _)| keys.contains(&key.as_str())).map(|(_, at)| at).max().unwrap_or(0);
    change.at = now_millis().max(last + 1);
    let changed = apply(conn, &change)?;
    if follows {
        wait_for_central(conn, &change)?;
    } else if keeps && changed {
        list::bump(conn)?;
    }
    Ok(())
}

fn wait_for_central(conn: &Connection, change: &RepoChange) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO central_repo_changes (id, workspace_id, said, at) VALUES (?1, ?2, ?3, ?4)",
        params![change.id, change.repo.workspace_id, serde_json::to_string(change).unwrap_or_default(), change.at],
    )
    .map(drop)
}

fn change_of(workspace: String, node: &str, repo: &Repo, removed: bool) -> RepoChange {
    let placed = list::placed(repo.clone());
    RepoChange {
        id: uuid::Uuid::new_v4().to_string(),
        repo: EntryRepo {
            workspace_id: workspace,
            key: placed.key,
            local_only: placed.url.is_none().then(|| node.to_string()),
            url: placed.url,
            name: placed.name,
            folder_node: placed.source.is_some().then(|| node.to_string()),
            folder_path: placed.source,
            added_at: 0,
        },
        also: placed.also,
        removed,
        found: false,
        at: 0,
    }
}

/// Adds to the workspace what `make` makes here: it is for every machine,
/// also if it had been taken out.
pub fn add(store: &Store, workspace: &str, make: impl FnOnce() -> Result<Repo, String>) -> Result<Repo, String> {
    // Until its word is written it still reads as taken out.
    let _one = placement::one_at_a_time();
    let repo = make()?;
    if let Err(why) = added(store, workspace, &repo) {
        placement::remove(store, workspace, &repo.key)?;
        return Err(why);
    }
    Ok(repo)
}

fn added(store: &Store, workspace: &str, repo: &Repo) -> Result<(), String> {
    record(store, workspace, repo, false)
}

fn record(store: &Store, workspace: &str, repo: &Repo, removed: bool) -> Result<(), String> {
    // It asks git where the folder comes from: not with the database held.
    let node = store.with(placement::node_id)?;
    let change = change_of(String::new(), &node, repo, removed);
    store.with_tx(|conn| {
        let done: rusqlite::Result<()> = (|| {
            let repo = EntryRepo { workspace_id: list::global_id(conn, workspace)?, ..change.repo };
            say(conn, RepoChange { repo, ..change })
        })();
        done.map_err(|e| e.to_string())
    })
}

/// Takes a repository out of the workspace on every machine, this one first:
/// its row and its link, and never its files. It may be on others only.
pub fn remove(store: &Store, workspace: &str, key: &str) -> Result<(), String> {
    let _one = placement::one_at_a_time();
    let here = placement::repos(store, workspace)?;
    let own =
        here.iter().find(|repo| repo.key == key).or_else(|| here.iter().find(|repo| repo.also.iter().any(|also| also == key)));
    if let Some(repo) = own {
        placement::may_remove(repo)?;
        // Its word first: stopping its git takes a while, and a restart meanwhile goes on from there (`let_go`).
        record(store, workspace, repo, true)?;
        return placement::remove(store, workspace, &repo.key);
    }
    store.with_tx(|conn| {
        let text = |e: rusqlite::Error| e.to_string();
        let shared = list::global_id(conn, workspace).map_err(text)?;
        let there = list::repos_in(conn, Some(&shared)).map_err(text)?.into_iter().find(|repo| repo.key == key);
        let repo = there.ok_or("Repository not found")?;
        let id = uuid::Uuid::new_v4().to_string();
        say(conn, RepoChange { id, repo, also: Vec::new(), removed: true, found: false, at: 0 }).map_err(text)
    })
}

/* ── Between a machine and Central ────────────────────────────────────── */

/// What Central has not heard yet, in the order it was said.
pub fn unsaid(store: &Store) -> Result<Vec<RepoChange>, String> {
    store.with(unsaid_in)
}

fn unsaid_in(conn: &Connection) -> rusqlite::Result<Vec<RepoChange>> {
    let said: Vec<String> = conn
        .prepare_cached("SELECT said FROM central_repo_changes ORDER BY at, rowid")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(said.iter().filter_map(|text| serde_json::from_str(text).ok()).collect())
}

/// Central has them.
pub fn heard(store: &Store, changes: &[RepoChange]) -> Result<(), String> {
    store.with(|conn| {
        for change in changes {
            conn.execute("DELETE FROM central_repo_changes WHERE id = ?1", [&change.id])?;
        }
        Ok(())
    })
}

/// Central hears what was changed on a machine, before what that machine has
/// (`place`). What was added is to come here too, where the workspace has a folder.
pub fn hear(store: &Store, changes: &[RepoChange]) -> Result<(), String> {
    if changes.is_empty() {
        return Ok(());
    }
    store.with_tx(|conn| {
        list::may_edit(conn)?;
        let done: rusqlite::Result<()> = (|| {
            let before = list::repos_in(conn, None)?;
            let mut moved = false;
            for change in changes {
                moved |= apply(conn, change)?;
            }
            if moved {
                bring_added(conn, &before)?;
                list::bump(conn)?;
            }
            Ok(())
        })();
        done.map_err(|e| e.to_string())
    })
}

/// Central's list was just copied over this machine's: what Central hasn't
/// heard is still so here, and so is what this one said while it kept the list
/// (`own_words`) and the next one didn't hear. A machine that only now `joins`
/// brings all it has, also what the others took out before.
pub(crate) fn copied(conn: &Connection, joins: bool, own: &[RepoChange]) -> rusqlite::Result<()> {
    if joins {
        forget_unsaid(conn)?;
        let node = placement::node_id(conn)?;
        for (workspace, repo) in going(conn, &node)? {
            say(conn, RepoChange { found: true, ..change_of(list::global_id(conn, &workspace)?, &node, &repo, false) })?;
        }
        return Ok(());
    }
    for change in own {
        if apply(conn, change)? {
            wait_for_central(conn, change)?;
        }
    }
    for change in unsaid_in(conn)? {
        apply(conn, &change)?;
    }
    Ok(())
}

/// What was added and taken out, as the machine that kept the list has it.
pub(crate) fn own_words(conn: &Connection) -> rusqlite::Result<Vec<RepoChange>> {
    let word = |repo: EntryRepo, removed: bool, at: i64| RepoChange {
        id: uuid::Uuid::new_v4().to_string(),
        repo,
        also: Vec::new(),
        removed,
        found: false,
        at,
    };
    let gone = gone_in(conn, None)?.into_iter().map(|gone| {
        let repo = EntryRepo {
            workspace_id: gone.workspace_id,
            key: gone.key,
            folder_node: gone.folder_node,
            folder_path: gone.folder_path,
            ..EntryRepo::default()
        };
        word(repo, true, gone.at)
    });
    let added = list::repos_in(conn, None)?.into_iter().filter(|repo| repo.added_at > 0).map(|repo| {
        let at = repo.added_at;
        word(repo, false, at)
    });
    Ok(gone.chain(added).collect())
}

/// This machine is the one that keeps the list now: it has all it had to say.
pub(crate) fn forget_unsaid(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM central_repo_changes", []).map(drop)
}

/// Its workspaces are this machine's alone from now on: a folder another one
/// has is no part of them.
pub(crate) fn stop(conn: &Connection) -> rusqlite::Result<()> {
    forget_unsaid(conn)?;
    conn.execute("DELETE FROM central_repos WHERE url IS NULL AND local_only <> ?1", [placement::node_id(conn)?])?;
    conn.execute_batch("DELETE FROM central_repos_gone; DELETE FROM central_to_bring; DELETE FROM central_machines;")
}

/// What was taken out of `old` is out of `new`, which it is part of now, but
/// what either still has.
pub(crate) fn join(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE OR IGNORE central_repos_gone SET workspace_id = ?2 WHERE workspace_id = ?1", params![old, new])?;
    conn.execute(
        "DELETE FROM central_repos_gone WHERE workspace_id = ?1
           AND key IN (SELECT key FROM central_repos WHERE workspace_id = ?1)",
        [new],
    )
    .map(drop)
}

/* ── Letting go of what was taken out ─────────────────────────────────── */

/// The repositories here that are no longer their workspace's, as (the workspace here, it).
fn going(conn: &Connection, node: &str) -> rusqlite::Result<Vec<(String, Repo)>> {
    let shared: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT id, COALESCE(global_id, id) FROM workspaces
             WHERE COALESCE(global_id, id) IN (SELECT workspace_id FROM central_repos_gone)",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut all = Vec::new();
    for (here, there) in shared {
        for repo in placement::repos_in(conn, &here)? {
            let keys: Vec<&str> = std::iter::once(&repo.key).chain(&repo.also).map(String::as_str).collect();
            if taken_out(conn, &there, &keys, Some((node, &repo.path)))? {
                all.push((here.clone(), repo));
            }
        }
    }
    Ok(all)
}

/// Takes out of the workspaces here what was taken out of them on any
/// machine; the files stay. The workspaces that changed.
pub fn let_go(store: &Store) -> Result<Vec<String>, String> {
    let _one = placement::one_at_a_time();
    let mut changed: Vec<String> = Vec::new();
    let mut kept: HashSet<(String, String)> = HashSet::new();
    // Read again for each: stopping one takes a while, and the next may have been added again meanwhile.
    while let Some((workspace, repo)) = store.with(|conn| {
        let going = going(conn, &placement::node_id(conn)?)?;
        Ok(going.into_iter().find(|(workspace, repo)| !kept.contains(&(workspace.clone(), repo.key.clone()))))
    })? {
        if let Err(error) = placement::remove(store, &workspace, &repo.key) {
            // It is asked again with the next change.
            tracing::warn!(workspace_id = %workspace, error = %crate::trace::error_text(&error), "central.repo_kept");
            kept.insert((workspace, repo.key));
            continue;
        }
        tracing::info!(workspace_id = %workspace, "central.repo_let_go");
        if !changed.contains(&workspace) {
            changed.push(workspace);
        }
    }
    Ok(changed)
}

/* ── What this machine gets by itself ─────────────────────────────────── */

/// `key` of `central_to_bring` for a whole workspace: its folder, and all in it.
const ALL: &str = "";

/// A person put the workspace on this machine: it waits for its folder, unless it has one.
pub(crate) fn bring_all(conn: &Connection, workspace: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO central_to_bring (workspace_id, key) SELECT id, ?2 FROM workspaces WHERE id = ?1 AND path = ''",
        params![workspace, ALL],
    )
    .map(drop)
}

/// The workspace was taken off this machine: nothing of it is to come.
pub(crate) fn bring_none(conn: &Connection, workspace: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM central_to_bring WHERE workspace_id = ?1", [workspace]).map(drop)
}

/// A repository was added to the workspace, which has a folder here. One
/// being got now under the same key is not this one: it waits anew.
fn bring_one(conn: &Connection, workspace: &str, key: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR REPLACE INTO central_to_bring (workspace_id, key)
         SELECT id, ?2 FROM workspaces WHERE id = ?1 AND path <> ''",
        params![workspace, key],
    )
    .map(drop)
}

/// The repositories someone added since `before`, the list as this machine
/// had it, are to come here too. Not what came with a machine that joined, or
/// from a workspace that became part of another.
pub(crate) fn bring_added(conn: &Connection, before: &[EntryRepo]) -> rusqlite::Result<()> {
    let had: HashSet<(&str, &str, i64)> =
        before.iter().map(|repo| (repo.workspace_id.as_str(), repo.key.as_str(), repo.added_at)).collect();
    for repo in list::repos_in(conn, None)? {
        if repo.added_at > 0 && !had.contains(&(repo.workspace_id.as_str(), repo.key.as_str(), repo.added_at)) {
            bring_one(conn, &list::local_id(conn, &repo.workspace_id)?, &repo.key)?;
        }
    }
    Ok(())
}

/// A workspace or a repository this machine is to get.
#[derive(Clone, Debug, PartialEq)]
pub struct Waiting {
    row: i64,
    pub workspace: String,
    key: String,
}

/// The next one to get, to say `brought` of when it is done.
pub fn next_to_bring(store: &Store) -> Result<Option<Waiting>, String> {
    store.with(|conn| {
        conn.query_row("SELECT rowid, workspace_id, key FROM central_to_bring ORDER BY rowid LIMIT 1", [], |row| {
            Ok(Waiting { row: row.get(0)?, workspace: row.get(1)?, key: row.get(2)? })
        })
        .optional()
    })
}

/// Makes the folder and the rows of what is to come, and says which
/// repositories are to be fetched (`placement::clone`): also one a stop cut
/// short, and never one that failed.
pub fn bring(store: &Store, waiting: &Waiting) -> Result<Vec<String>, String> {
    let workspace = waiting.workspace.as_str();
    let only = (waiting.key != ALL).then_some(waiting.key.as_str());
    let cut: Vec<String> = placement::repos(store, workspace)?
        .into_iter()
        .filter(|repo| repo.state == "no-access" && repo.error.as_deref() == Some(placement::INTERRUPTED))
        .filter(|repo| only.is_none_or(|key| repo.key == key))
        .map(|repo| repo.key)
        .collect();
    let mut to_fetch = list::prepare_missing(store, workspace, only)?;
    for key in cut {
        match placement::retry(store, workspace, &key) {
            Ok(repo) if repo.state == "cloning" => to_fetch.push(key),
            Ok(_) => {}
            // It stays as it was, and the others go on.
            Err(error) => {
                tracing::info!(workspace_id = %workspace, error = %crate::trace::error_text(&error), "central.retry_refused")
            }
        }
    }
    Ok(to_fetch)
}

/// Only of that one: the same repository may wait again since.
pub fn brought(store: &Store, waiting: &Waiting) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "DELETE FROM central_to_bring WHERE rowid = ?1 AND workspace_id = ?2 AND key = ?3",
            params![waiting.row, waiting.workspace, waiting.key],
        )
        .map(drop)
    })
}

/// The workspace was made ready here because a person asked: it waits no more.
pub fn made_ready(store: &Store, workspace: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("DELETE FROM central_to_bring WHERE workspace_id = ?1 AND key = ?2", params![workspace, ALL]).map(drop)
    })
}

/* ── What agents are told ─────────────────────────────────────────────── */

/// What a workspace works with, as its agents are told of it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Told {
    /// The names in the workspace's folder. One that holds that folder has no
    /// link in it, and goes by its path.
    pub here: Vec<String>,
    /// The folders another machine has, with no address to get them from.
    pub elsewhere: Vec<String>,
}

pub fn told(conn: &Connection, workspace: &str) -> rusqlite::Result<Told> {
    let node = placement::node_id(conn)?;
    let own = placement::repos_in(conn, workspace)?;
    let starts_in_own: bool =
        conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path = root")?.exists([workspace])?;
    let shared = list::global_id(conn, workspace)?;
    let mut machines = list::nodes(conn)?;
    for off in central_machines::off_in(conn, &shared)? {
        machines.remove(&off);
    }
    let elsewhere = list::repos_in(conn, Some(&shared))?
        .into_iter()
        .filter(|repo| {
            repo.url.is_none() && repo.local_only.as_ref().is_some_and(|other| *other != node && machines.contains(other))
        })
        .filter(|repo| !own.iter().any(|here| here.key == repo.key))
        .map(|repo| repo.name)
        .collect();
    let here = own
        .into_iter()
        .filter(|_| starts_in_own)
        .map(|repo| if repo.state == "overlap" { repo.path } else { repo.name })
        .collect();
    Ok(Told { here, elsewhere })
}

#[cfg(test)]
mod tests;
