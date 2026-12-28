//! Which machines a workspace is on
//! (`docs/proposals/workspaces-multi-entorno.md`, 2.11).
//!
//! Every machine has every workspace's name, rules and list of repositories.
//! Its folders are only where a person put it: each `Word` is the last thing
//! someone said of one workspace on one machine, and of two the later one
//! stands. The machine it is about does the rest by itself, also one that was
//! off by then: it gets the workspace ready (`central_repos::bring_all`), or
//! lets go of it (`leaving`, `leave`). A workspace with a folder on a machine
//! and no word of it is there: it was from before anyone chose.
//!
//! Letting go deletes nothing. `workspaces.path` goes empty, as for one that
//! never had a folder here, and `root` stays, so it is the same folder again
//! if the workspace comes back.

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_join;
use crate::central_registry as list;
use crate::placement;
use crate::store::{now_millis, read_state, write_state, Store};

const HOME_WORKSPACE_KEY: &str = "home_workspace_id";
const LAST_ONE: &str = "It has to be on at least one machine. Add another one first.";

/// v74: what a person said of a workspace on a machine.
pub(crate) fn migrate_v74(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS central_machines (
           workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
           node_id      TEXT NOT NULL,
           is_on        INTEGER NOT NULL,
           at           INTEGER NOT NULL,
           PRIMARY KEY (workspace_id, node_id)
         );",
    )
}

/// The workspace is on the machine, or not, since someone said so.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub workspace_id: String,
    pub node: String,
    pub on: bool,
    pub at: i64,
}

pub(crate) fn words_in(conn: &Connection) -> rusqlite::Result<Vec<Word>> {
    conn.prepare_cached("SELECT workspace_id, node_id, is_on, at FROM central_machines ORDER BY workspace_id, node_id")?
        .query_map([], |row| Ok(Word { workspace_id: row.get(0)?, node: row.get(1)?, on: row.get(2)?, at: row.get(3)? }))?
        .collect()
}

pub fn words(store: &Store) -> Result<Vec<Word>, String> {
    store.with(words_in)
}

/// What was said of this machine, for Central to hear.
pub fn own_words(store: &Store) -> Result<Vec<Word>, String> {
    store.with(own_words_in)
}

pub(crate) fn own_words_in(conn: &Connection) -> rusqlite::Result<Vec<Word>> {
    let node = placement::node_id(conn)?;
    Ok(words_in(conn)?.into_iter().filter(|word| word.node == node).collect())
}

fn word_of(conn: &Connection, workspace: &str, node: &str) -> rusqlite::Result<Option<(bool, i64)>> {
    conn.prepare_cached("SELECT is_on, at FROM central_machines WHERE workspace_id = ?1 AND node_id = ?2")?
        .query_row([workspace, node], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
}

/// Writes `word` down, unless a later one is there or its workspace isn't. Whether it did.
pub(crate) fn write(conn: &Connection, word: &Word) -> rusqlite::Result<bool> {
    let workspace = central_join::now_of(conn, &word.workspace_id)?;
    let known = conn.prepare_cached("SELECT 1 FROM central_workspaces WHERE id = ?1")?.exists([&workspace])?;
    if !known || word_of(conn, &workspace, &word.node)?.is_some_and(|(_, at)| at >= word.at) {
        return Ok(false);
    }
    conn.execute(
        "INSERT OR REPLACE INTO central_machines (workspace_id, node_id, is_on, at) VALUES (?1, ?2, ?3, ?4)",
        params![workspace, word.node, word.on, word.at],
    )?;
    Ok(true)
}

/// Says it now, later than all this machine knows of it, whatever the clocks say.
pub(crate) fn say(conn: &Connection, workspace: &str, node: &str, on: bool) -> rusqlite::Result<bool> {
    let last = word_of(conn, workspace, node)?.map_or(0, |(_, at)| at);
    write(conn, &Word { workspace_id: workspace.into(), node: node.into(), on, at: now_millis().max(last + 1) })
}

/// The machines a workspace is on: the ones someone put it on, and the ones
/// that have a folder for it and no one said otherwise.
fn on_in(conn: &Connection, workspace: &str) -> rusqlite::Result<HashSet<String>> {
    let words: Vec<Word> = words_in(conn)?.into_iter().filter(|word| word.workspace_id == workspace).collect();
    let mut on: HashSet<String> = list::placements_in(conn)?
        .into_iter()
        .filter(|placement| placement.workspace_id == workspace)
        .map(|placement| placement.node)
        .collect();
    // This machine's own folder is what it is now, said or not.
    let own = placement::node_id(conn)?;
    let here = list::local_id(conn, workspace)?;
    if conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path <> ''")?.exists([here])? {
        on.insert(own);
    }
    for word in words {
        if word.on {
            on.insert(word.node);
        } else {
            on.remove(&word.node);
        }
    }
    Ok(on)
}

/// The machines someone took the workspace off.
pub(crate) fn off_in(conn: &Connection, workspace: &str) -> rusqlite::Result<HashSet<String>> {
    Ok(words_in(conn)?.into_iter().filter(|word| word.workspace_id == workspace && !word.on).map(|word| word.node).collect())
}

/// Puts a workspace on a machine, or takes it off. The machine that keeps the
/// list says it of any; the others only of themselves, also while Central is off.
pub fn set(store: &Store, workspace: &str, node: &str, on: bool) -> Result<(), String> {
    store.with_tx(|conn| {
        let text = |e: rusqlite::Error| e.to_string();
        let own = placement::node_id(conn).map_err(text)?;
        let follows = list::follows(conn).map_err(text)?;
        if let Some(central) = follows.as_ref().filter(|_| node != own) {
            return Err(format!("{central} keeps what your computers share, and says where each workspace is"));
        }
        let home = read_state(conn, HOME_WORKSPACE_KEY).map_err(text)?;
        if home.as_deref() == Some(workspace) {
            return Err("Home is on every machine".into());
        }
        if follows.is_none() && list::keeps(conn).map_err(text)? {
            list::publish(conn).map_err(text)?;
        }
        let shared = list::global_id(conn, workspace).map_err(text)?;
        let machines = list::nodes(conn).map_err(text)?;
        if node != own && !machines.contains(node) {
            return Err("That machine is no longer one of yours".into());
        }
        let known =
            conn.prepare_cached("SELECT 1 FROM central_workspaces WHERE id = ?1").and_then(|mut stmt| stmt.exists([&shared]));
        if !known.map_err(text)? {
            return Err("This workspace is only on this machine".into());
        }
        if !on {
            let mut left = on_in(conn, &shared).map_err(text)?;
            left.retain(|other| other != node && (*other == own || machines.contains(other)));
            if left.is_empty() {
                return Err(LAST_ONE.into());
            }
        }
        let done: rusqlite::Result<()> = (|| {
            say(conn, &shared, node, on)?;
            if follows.is_none() {
                list::bump(conn)?;
            }
            settle(conn)
        })();
        done.map_err(text)
    })?;
    store.to_disk()
}

/// Someone asked for the workspace on this very machine, where it is not: it
/// is their word, and stands over an earlier one that took it off.
pub fn wanted_here(store: &Store, workspace: &str) -> Result<(), String> {
    store.with_tx(|conn| {
        let done: rusqlite::Result<()> = (|| {
            let away = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path = ''")?.exists([workspace])?;
            let (shared, node) = (list::global_id(conn, workspace)?, placement::node_id(conn)?);
            let off = word_of(conn, &shared, &node)?.is_some_and(|(on, _)| !on);
            if (away || off) && say(conn, &shared, &node, true)? && list::follows(conn)?.is_none() {
                list::bump(conn)?;
            }
            // Said and not made ready, a stop in between would leave it to nobody.
            crate::central_repos::bring_all(conn, workspace)
        })();
        done.map_err(|e| e.to_string())
    })?;
    store.to_disk()
}

/// Central hears what was said on `node`, of itself.
pub fn hear(store: &Store, node: &str, words: &[Word]) -> Result<(), String> {
    store.with_tx(|conn| {
        list::may_edit(conn)?;
        let done: rusqlite::Result<()> = (|| {
            let mut moved = false;
            for word in words.iter().filter(|word| word.node == node) {
                moved |= write(conn, word)?;
            }
            if moved {
                list::bump(conn)?;
            }
            Ok(())
        })();
        done.map_err(|e| e.to_string())
    })
}

/// What was said of this machine is to be done: a workspace put on it waits
/// for its folder, and one taken off it no longer does.
pub(crate) fn settle(conn: &Connection) -> rusqlite::Result<()> {
    for word in own_words_in(conn)? {
        let here = list::local_id(conn, &word.workspace_id)?;
        if word.on {
            crate::central_repos::bring_all(conn, &here)?;
        } else {
            crate::central_repos::bring_none(conn, &here)?;
        }
    }
    Ok(())
}

/// What was said of `old` is said of `new`, which it is part of now: the one
/// that stays is on every machine either was.
pub(crate) fn join(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    let off = off_in(conn, new)?;
    for node in on_in(conn, old)? {
        let said = word_of(conn, old, &node)?.is_some_and(|(on, _)| on);
        if off.contains(&node) || (said && word_of(conn, new, &node)?.is_none()) {
            say(conn, new, &node, true)?;
        }
    }
    conn.execute("DELETE FROM central_machines WHERE workspace_id = ?1", [old]).map(drop)
}

/// A machine disconnected for good. Whether anything was said of it.
pub(crate) fn forget_but(conn: &Connection, known: &HashSet<String>) -> rusqlite::Result<bool> {
    let mut gone: Vec<String> = words_in(conn)?.into_iter().map(|word| word.node).filter(|node| !known.contains(node)).collect();
    gone.dedup();
    for node in &gone {
        conn.execute("DELETE FROM central_machines WHERE node_id = ?1", [node])?;
    }
    Ok(!gone.is_empty())
}

/// The workspaces with a folder here that were taken off this machine.
pub fn leaving(store: &Store) -> Result<Vec<String>, String> {
    store.with(|conn| {
        let home = read_state(conn, HOME_WORKSPACE_KEY)?;
        let mut all = Vec::new();
        for word in own_words_in(conn)?.into_iter().filter(|word| !word.on) {
            let here = list::local_id(conn, &word.workspace_id)?;
            let placed = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path <> ''")?.exists([&here])?;
            if placed && home.as_ref() != Some(&here) {
                all.push(here);
            }
        }
        Ok(all)
    })
}

/// The workspace is no longer on this machine, unless it was put back
/// meanwhile. Its folder, its chats and all it had stay; nothing starts in it
/// from here on, and what still runs is the caller's to stop. Whether it left.
pub fn leave(store: &Store, id: &str) -> Result<bool, String> {
    let _one = placement::one_at_a_time();
    let left = store.with_tx(|conn| {
        let done: rusqlite::Result<bool> = (|| {
            let (shared, node) = (list::global_id(conn, id)?, placement::node_id(conn)?);
            if word_of(conn, &shared, &node)?.is_none_or(|(on, _)| on) {
                return Ok(false);
            }
            conn.execute("UPDATE workspaces SET root = COALESCE(NULLIF(root, ''), path), path = '' WHERE id = ?1", [id])?;
            // What it was half way through is begun again if it comes back.
            conn.execute(
                "UPDATE placement_repos SET state = 'no-access', error = ?2
                 WHERE workspace_id = ?1 AND state = 'cloning' AND origin = 'cloned'",
                params![id, placement::INTERRUPTED],
            )?;
            write_state(conn, &format!("{}{id}", list::PREPARING_KEY), None)?;
            crate::central_repos::bring_none(conn, id)?;
            Ok(true)
        })();
        done.map_err(|e| e.to_string())
    })?;
    if left {
        tracing::info!(workspace_id = %id, "central.workspace_left");
    }
    Ok(left)
}

#[cfg(test)]
mod tests;
