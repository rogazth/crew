//! The list of workspaces every machine shares (`docs/proposals/workspaces-multi-entorno.md`,
//! 2.2 and 2.7): Central keeps it, and each machine using it holds a copy.
//!
//! A workspace has one id for everyone (`workspaces.global_id`), which is its
//! own `id` on the machine that made it. Only Home differs: every machine made
//! its own, and they are one, under the id Central's has. The rest of Crew
//! goes on with `workspaces.id`; ids are translated where a window's messages
//! come and go, and in what this module reads and writes.
//!
//! On Central, `workspaces` and `workspace_rules` are what is edited, as on a
//! machine alone, and `publish` brings the `central_*` tables up to date with
//! them, counting revisions. On the others those tables are Central's, copied
//! whole, and `apply` brings `workspaces` up to date with them.
//!
//! A workspace on the list with no folder here is a row whose `path` is empty,
//! until `prepare` gives it one.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_icons::{self, EntryIcon};
use crate::central_join;
use crate::central_machines::{self, Word};
use crate::central_repos::{self, Gone};
use crate::placement;
use crate::rules::{self, Owner};
use crate::store::{now_millis, read_state, write_state, Store};
use crate::workspace_icon::Choice;

const HOME_WORKSPACE_KEY: &str = "home_workspace_id";
/// Which list this is: a new one each time a machine starts keeping its own.
const LIST_KEY: &str = "central:registry";
/// Which machine's turn at keeping it (`take_over`).
const ERA_KEY: &str = "central:era";
/// The revision the era began at.
const BASE_KEY: &str = "central:base";
const REV_KEY: &str = "central:rev";
/// The name of the machine that keeps the list, while this one follows it.
const FOLLOWS_KEY: &str = "central:follows";
/// Every machine's id and name, as Central last said. On the one that took
/// its place, those it has yet to hear from (`awaited`).
const MACHINES_KEY: &str = "central:machines";
/// A workspace whose folder `prepare` made and whose repos it is still adding.
pub(crate) const PREPARING_KEY: &str = "central:preparing:";

/// v67: the list and its copy. `folder_node` and `folder_path` are the folder
/// a repo is to be copied from, on the one machine that has it. No two
/// workspaces share a folder, and any number have none here. A machine's
/// `host` tells it from a copy of its data folder on another computer
/// (`connectors::machines::register`).
pub(crate) fn migrate_v67(conn: &Connection) -> rusqlite::Result<()> {
    if !crate::store::has_column(conn, "workspaces", "global_id")? {
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN global_id TEXT;")?;
    }
    if !crate::store::has_column(conn, "workspaces", "rev")? {
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;")?;
    }
    if crate::store::has_table(conn, "vault_machines")? && !crate::store::has_column(conn, "vault_machines", "host")? {
        conn.execute_batch("ALTER TABLE vault_machines ADD COLUMN host TEXT;")?;
    }
    conn.execute_batch(
        "DROP INDEX IF EXISTS workspaces_path_idx;
         CREATE UNIQUE INDEX workspaces_path_idx ON workspaces (path) WHERE path <> '';
         CREATE UNIQUE INDEX IF NOT EXISTS workspaces_global_idx ON workspaces (global_id) WHERE global_id IS NOT NULL;
         CREATE TABLE IF NOT EXISTS central_workspaces (
           id          TEXT PRIMARY KEY,
           slug        TEXT NOT NULL UNIQUE,
           name        TEXT NOT NULL,
           description TEXT NOT NULL DEFAULT '',
           home        INTEGER NOT NULL DEFAULT 0,
           rev         INTEGER NOT NULL,
           created_at  INTEGER NOT NULL,
           updated_at  INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS central_workspace_rules (
           workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
           id           INTEGER NOT NULL,
           text         TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           updated_at   INTEGER NOT NULL,
           PRIMARY KEY (workspace_id, id)
         );
         CREATE TABLE IF NOT EXISTS central_repos (
           workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
           key          TEXT NOT NULL,
           url          TEXT,
           name         TEXT NOT NULL,
           local_only   TEXT,
           folder_node  TEXT,
           folder_path  TEXT,
           position     INTEGER NOT NULL,
           PRIMARY KEY (workspace_id, key)
         );
         CREATE TABLE IF NOT EXISTS central_placements (
           workspace_id TEXT NOT NULL REFERENCES central_workspaces(id) ON DELETE CASCADE,
           node_id      TEXT NOT NULL,
           root         TEXT NOT NULL,
           repos        TEXT NOT NULL DEFAULT '[]',
           updated_at   INTEGER NOT NULL,
           PRIMARY KEY (workspace_id, node_id)
         );
         CREATE TABLE IF NOT EXISTS central_workspaces_merged (
           old_id TEXT PRIMARY KEY,
           new_id TEXT NOT NULL,
           at     INTEGER NOT NULL
         );",
    )
}

/* ── What travels ─────────────────────────────────────────────────────── */

/// A workspace as every machine has it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// Its `workspaces.id` on the machine that says this, when it isn't `id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub home: bool,
    #[serde(default)]
    pub rev: i64,
    pub created_at: i64,
    #[serde(default)]
    pub rules: Vec<EntryRule>,
    /// The last number a rule of it was given, so none is given twice.
    #[serde(default)]
    pub rules_made: i64,
    /// None from a machine that doesn't share icons yet.
    #[serde(default)]
    pub icon: Option<EntryIcon>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryRule {
    pub id: i64,
    pub text: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// A repository of a workspace, wherever it is prepared.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryRepo {
    #[serde(default)]
    pub workspace_id: String,
    pub key: String,
    #[serde(default)]
    pub url: Option<String>,
    pub name: String,
    /// The one machine that has it, for one with no address to copy it from.
    #[serde(default)]
    pub local_only: Option<String>,
    #[serde(default)]
    pub folder_node: Option<String>,
    #[serde(default)]
    pub folder_path: Option<String>,
    /// When someone added it to a workspace there was; zero for any other.
    #[serde(default)]
    pub added_at: i64,
}

/// A workspace prepared on a machine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    pub workspace_id: String,
    /// Empty from the machine itself: Central knows whose connection it is.
    #[serde(default)]
    pub node: String,
    pub root: String,
    #[serde(default)]
    pub repos: Vec<PlacedRepo>,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlacedRepo {
    pub key: String,
    #[serde(default)]
    pub also: Vec<String>,
    pub name: String,
    /// Where another machine can clone it from.
    #[serde(default)]
    pub url: Option<String>,
    /// The folder it was copied from.
    #[serde(default)]
    pub source: Option<String>,
    pub path: String,
    pub origin: String,
    pub state: String,
    /// Why it isn't there, in what git said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Machine {
    pub node: String,
    pub name: String,
    /// It hasn't connected yet to the one that keeps the list now.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub awaited: bool,
}

/// Which list, and up to where.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct At {
    /// None: the machine has not taken any list yet.
    #[serde(default)]
    pub registry: Option<String>,
    #[serde(default)]
    pub era: String,
    #[serde(default)]
    pub rev: i64,
}

/// The whole list, as Central has it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub at: At,
    /// The machine that keeps it.
    pub central: Machine,
    pub workspaces: Vec<Entry>,
    pub repos: Vec<EntryRepo>,
    pub placements: Vec<Placement>,
    pub machines: Vec<Machine>,
    /// The workspaces joined into another, as (it, the one it is now).
    #[serde(default)]
    pub merged: Vec<(String, String)>,
    /// The repositories taken out of a workspace.
    #[serde(default)]
    pub gone: Vec<Gone>,
    /// Which machines each workspace was put on, or taken off.
    #[serde(default)]
    pub words: Vec<Word>,
}

/* ── Reading ──────────────────────────────────────────────────────────── */

/// The name of the machine that keeps the list, when this one follows it.
pub fn follows(conn: &Connection) -> rusqlite::Result<Option<String>> {
    read_state(conn, FOLLOWS_KEY)
}

/// Refuses a change to what the machines share on one that only follows:
/// Central's next word would undo it.
pub fn may_edit(conn: &Connection) -> Result<(), String> {
    match follows(conn).map_err(|e| e.to_string())? {
        None => Ok(()),
        Some(central) => {
            Err(format!("{central} keeps what your machines share. Change it in Crew's window while that machine is on."))
        }
    }
}

/// Each workspace whose id for the others isn't its own here, as (here, there).
pub fn ids(store: &Store) -> Result<Vec<(String, String)>, String> {
    store.with(ids_in)
}

fn ids_in(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    conn.prepare("SELECT id, global_id FROM workspaces WHERE global_id IS NOT NULL AND global_id <> id")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// `id` as the other machines know it, or as this one does (`local_id`); any
/// other text as it is.
pub fn global_id(conn: &Connection, id: &str) -> rusqlite::Result<String> {
    Ok(ids_in(conn)?.into_iter().find(|(here, _)| here == id).map_or_else(|| id.to_string(), |(_, there)| there))
}

pub fn local_id(conn: &Connection, id: &str) -> rusqlite::Result<String> {
    Ok(ids_in(conn)?.into_iter().find(|(_, there)| there == id).map_or_else(|| id.to_string(), |(here, _)| here))
}

/// This machine's workspaces, as the others would have them.
fn entries(conn: &Connection) -> rusqlite::Result<Vec<Entry>> {
    let home = read_state(conn, HOME_WORKSPACE_KEY)?;
    let mut all: Vec<Entry> = conn
        .prepare(&format!(
            "SELECT id, COALESCE(global_id, id), slug, name, description, rev, created_at, rules_made, {}
                 FROM workspaces ORDER BY sort_order ASC, created_at ASC",
            central_icons::COLUMNS
        ))?
        .query_map([], |row| {
            let (here, id): (String, String) = (row.get(0)?, row.get(1)?);
            Ok(Entry {
                home: home.as_deref() == Some(here.as_str()),
                local: (here != id).then_some(here),
                id,
                slug: row.get(2)?,
                name: row.get(3)?,
                description: row.get(4)?,
                rev: row.get(5)?,
                created_at: row.get(6)?,
                rules: Vec::new(),
                rules_made: row.get(7)?,
                icon: Some(central_icons::from_row(row, 8)?),
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    for entry in &mut all {
        entry.rules = rules::read(conn, Owner::Workspace(entry.local.as_deref().unwrap_or(&entry.id)))?
            .into_iter()
            .map(|rule| EntryRule { id: rule.id, text: rule.body, created_at: rule.created_at, updated_at: rule.updated_at })
            .collect();
    }
    Ok(all)
}

/// What this machine brings to a list it hasn't taken before: all it has.
pub fn contribution(store: &Store) -> Result<Vec<Entry>, String> {
    // Every machine has a Home, also one no window ever opened.
    crate::workspace::home(store)?;
    store.with(entries)
}

pub fn at(store: &Store) -> Result<At, String> {
    store.with(at_in)
}

fn at_in(conn: &Connection) -> rusqlite::Result<At> {
    Ok(At {
        registry: read_state(conn, LIST_KEY)?,
        era: read_state(conn, ERA_KEY)?.unwrap_or_default(),
        rev: number(conn, REV_KEY)?,
    })
}

fn number(conn: &Connection, key: &str) -> rusqlite::Result<i64> {
    Ok(read_state(conn, key)?.and_then(|text| text.parse().ok()).unwrap_or(0))
}

/// The machines this one shares its workspaces with, itself aside or not; none on its own.
pub(crate) fn nodes(conn: &Connection) -> rusqlite::Result<HashSet<String>> {
    let all = if follows(conn)?.is_some() { said_machines(conn)? } else { others(conn)? };
    Ok(all.into_iter().map(|machine| machine.node).collect())
}

fn said_machines(conn: &Connection) -> rusqlite::Result<Vec<Machine>> {
    Ok(read_state(conn, MACHINES_KEY)?.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default())
}

/// The machines that used the Central whose place this one took, and haven't
/// connected to it yet.
fn awaited(conn: &Connection) -> rusqlite::Result<Vec<Machine>> {
    if follows(conn)?.is_some() {
        return Ok(Vec::new());
    }
    said_machines(conn)
}

/// Waits only for `those` of them. Whether that is fewer.
fn await_only(conn: &Connection, those: impl Fn(&Machine) -> bool) -> rusqlite::Result<bool> {
    let before = awaited(conn)?;
    let after: Vec<&Machine> = before.iter().filter(|machine| those(machine)).collect();
    if after.len() == before.len() {
        return Ok(false);
    }
    let text = (!after.is_empty()).then(|| serde_json::to_string(&after).unwrap_or_else(|_| "[]".into()));
    write_state(conn, MACHINES_KEY, text.as_deref())?;
    Ok(true)
}

/// The machines that use this one, and the ones it waits for.
pub fn others(conn: &Connection) -> rusqlite::Result<Vec<Machine>> {
    let mut all: Vec<Machine> = crate::connectors::machines::names(conn)?
        .into_iter()
        .map(|(node, name)| Machine { node, name, awaited: false })
        .collect();
    let more: Vec<Machine> = awaited(conn)?
        .into_iter()
        .filter(|machine| !all.iter().any(|other| other.node == machine.node))
        .map(|machine| Machine { awaited: true, ..machine })
        .collect();
    all.extend(more);
    Ok(all)
}

/// A person took a machine out: it isn't waited for either.
pub(crate) fn await_no_more(conn: &Connection, node: &str) -> rusqlite::Result<()> {
    await_only(conn, |machine| machine.node != node).map(drop)
}

/// The same, for one that never said which it is: the only one of its name.
pub(crate) fn await_no_more_named(conn: &Connection, name: &str) -> rusqlite::Result<()> {
    let named: Vec<Machine> = awaited(conn)?.into_iter().filter(|machine| machine.name == name).collect();
    if let [one] = &named[..] {
        await_no_more(conn, &one.node)?;
    }
    Ok(())
}

pub(crate) fn await_none(conn: &Connection) -> rusqlite::Result<()> {
    await_only(conn, |_| false).map(drop)
}

/// Whether this machine keeps a list, or did for others that left since.
pub(crate) fn keeps(conn: &Connection) -> rusqlite::Result<bool> {
    Ok(read_state(conn, LIST_KEY)?.is_some())
}

/* ── Central's side ───────────────────────────────────────────────────── */

/// Brings the shared list up to date with this machine's workspaces: what was
/// added, changed or deleted here since. Whether anything was.
pub(crate) fn publish(conn: &Connection) -> rusqlite::Result<bool> {
    if read_state(conn, LIST_KEY)?.is_none() {
        write_state(conn, LIST_KEY, Some(&uuid::Uuid::new_v4().to_string()))?;
    }
    if read_state(conn, ERA_KEY)?.is_none() {
        write_state(conn, ERA_KEY, Some(&uuid::Uuid::new_v4().to_string()))?;
    }
    let rev = number(conn, REV_KEY)? + 1;
    let there = kept(conn)?;
    let here = entries(conn)?;
    let mut changed = false;
    for id in there.keys().filter(|id| !here.iter().any(|entry| &entry.id == *id)) {
        conn.execute("DELETE FROM central_workspaces WHERE id = ?1", [id])?;
        changed = true;
    }
    for entry in here {
        if there.get(&entry.id).is_some_and(|kept| same(kept, &entry)) {
            continue;
        }
        changed = true;
        write_entry(conn, &entry, rev)?;
        conn.execute(
            "UPDATE workspaces SET global_id = ?2, rev = ?3 WHERE id = ?1",
            params![entry.local.as_deref().unwrap_or(&entry.id), entry.id, rev],
        )?;
    }
    if changed {
        write_state(conn, REV_KEY, Some(&rev.to_string()))?;
    }
    Ok(changed)
}

/// Whether two machines would show `a` and `b` the same.
fn same(a: &Entry, b: &Entry) -> bool {
    // An older machine says nothing of icons: that is no other icon.
    let icons = a.icon.is_none() || b.icon.is_none() || a.icon == b.icon;
    a.name == b.name && a.description == b.description && a.home == b.home && a.rules == b.rules && icons
}

/// The list as the `central_*` tables have it, by id.
fn kept(conn: &Connection) -> rusqlite::Result<HashMap<String, Entry>> {
    let mut all: HashMap<String, Entry> = conn
        .prepare(&format!(
            "SELECT id, slug, name, description, home, rev, created_at, {} FROM central_workspaces",
            central_icons::COLUMNS
        ))?
        .query_map([], |row| {
            let id: String = row.get(0)?;
            Ok((
                id.clone(),
                Entry {
                    id,
                    local: None,
                    slug: row.get(1)?,
                    name: row.get(2)?,
                    description: row.get(3)?,
                    home: row.get(4)?,
                    rev: row.get(5)?,
                    created_at: row.get(6)?,
                    rules: Vec::new(),
                    rules_made: 0,
                    icon: Some(central_icons::from_row(row, 7)?),
                },
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut stmt =
        conn.prepare("SELECT workspace_id, id, text, created_at, updated_at FROM central_workspace_rules ORDER BY id")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            EntryRule { id: row.get(1)?, text: row.get(2)?, created_at: row.get(3)?, updated_at: row.get(4)? },
        ))
    })?;
    for row in rows {
        let (id, rule) = row?;
        if let Some(entry) = all.get_mut(&id) {
            entry.rules.push(rule);
        }
    }
    Ok(all)
}

fn write_entry(conn: &Connection, entry: &Entry, rev: i64) -> rusqlite::Result<()> {
    // Two machines may each have made a "Shop": the second one's folder name here gets a number.
    let mut slug = entry.slug.clone();
    let mut n = 2;
    while conn.prepare_cached("SELECT 1 FROM central_workspaces WHERE slug = ?1 AND id <> ?2")?.exists(params![slug, entry.id])? {
        slug = format!("{}-{n}", entry.slug);
        n += 1;
    }
    let icon = entry.icon.clone().unwrap_or_default();
    conn.execute(
        "INSERT INTO central_workspaces
           (id, slug, name, description, home, rev, created_at, updated_at, icon, icon_path, icon_asset, icon_node)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
           home = excluded.home, rev = excluded.rev, updated_at = excluded.updated_at,
           icon = excluded.icon, icon_path = excluded.icon_path, icon_asset = excluded.icon_asset, icon_node = excluded.icon_node",
        params![
            entry.id,
            slug,
            entry.name,
            entry.description,
            entry.home,
            rev,
            entry.created_at,
            now_millis(),
            Choice::parse(&icon.choice).as_str(),
            icon.path,
            icon.asset,
            icon.node
        ],
    )?;
    conn.execute("DELETE FROM central_workspace_rules WHERE workspace_id = ?1", [&entry.id])?;
    for rule in &entry.rules {
        conn.execute(
            "INSERT INTO central_workspace_rules (workspace_id, id, text, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![entry.id, rule.id, rule.text, rule.created_at, rule.updated_at],
        )?;
    }
    Ok(())
}

/// Brings the list up to date with this machine, its folders included, and
/// says its revision. Only for a machine that keeps it.
pub fn refresh(store: &Store) -> Result<i64, String> {
    crate::workspace::home(store)?;
    let placed = placements(store)?;
    store.with_tx(|conn| {
        if follows(conn).map_err(|e| e.to_string())?.is_some() {
            return Err("This machine only follows the list".into());
        }
        let done: rusqlite::Result<i64> = (|| {
            publish(conn)?;
            let node = placement::node_id(conn)?;
            place_in(conn, &node, &placed)?;
            forget_gone_machines(conn, &node)?;
            number(conn, REV_KEY)
        })();
        done.map_err(|e| e.to_string())
    })
}

/// What Central answers a machine that says where it is.
pub enum Answer {
    /// It has the last word already.
    Unchanged,
    /// Its copy is of another list, or of a turn of this one Central never saw: it says all it has first.
    Join,
    Whole(Box<Snapshot>),
}

/// The list, for a machine at `at`.
pub fn answer(store: &Store, name: &str, at: &At) -> Result<Answer, String> {
    refresh(store)?;
    let answer = store.with(|conn| {
        let now = at_in(conn)?;
        // Another turn's revisions count up to where this one began: past it, the same number says something else.
        let known = at.registry == now.registry && at.rev <= if at.era == now.era { now.rev } else { number(conn, BASE_KEY)? };
        if !known {
            return Ok(Answer::Join);
        }
        if at == &now {
            return Ok(Answer::Unchanged);
        }
        Ok(Answer::Whole(Box::new(snapshot_in(conn, name)?)))
    })?;
    // Lost with the power after it was told, its revision would come again with something else in it.
    if matches!(answer, Answer::Whole(_)) {
        store.to_disk()?;
    }
    Ok(answer)
}

fn snapshot_in(conn: &Connection, name: &str) -> rusqlite::Result<Snapshot> {
    let node = placement::node_id(conn)?;
    let mut machines = vec![Machine { node: node.clone(), name: name.to_string(), awaited: false }];
    machines.extend(others(conn)?);
    let slugs: HashMap<String, String> = kept(conn)?.into_values().map(|entry| (entry.id, entry.slug)).collect();
    Ok(Snapshot {
        at: at_in(conn)?,
        central: Machine { node, name: name.to_string(), awaited: false },
        workspaces: entries(conn)?
            .into_iter()
            .map(|entry| Entry { local: None, slug: slugs.get(&entry.id).cloned().unwrap_or(entry.slug), ..entry })
            .collect(),
        repos: repos_in(conn, None)?,
        placements: placements_in(conn)?,
        machines,
        merged: central_join::merged_in(conn)?,
        gone: central_repos::gone_in(conn, None)?,
        words: central_machines::words_in(conn)?,
    })
}

pub(crate) fn repos_in(conn: &Connection, workspace: Option<&str>) -> rusqlite::Result<Vec<EntryRepo>> {
    conn.prepare(
        "SELECT workspace_id, key, url, name, local_only, folder_node, folder_path, added_at FROM central_repos
         WHERE ?1 IS NULL OR workspace_id = ?1 ORDER BY workspace_id, position",
    )?
    .query_map([workspace], |row| {
        Ok(EntryRepo {
            workspace_id: row.get(0)?,
            key: row.get(1)?,
            url: row.get(2)?,
            name: row.get(3)?,
            local_only: row.get(4)?,
            folder_node: row.get(5)?,
            folder_path: row.get(6)?,
            added_at: row.get(7)?,
        })
    })?
    .collect()
}

pub(crate) fn placements_in(conn: &Connection) -> rusqlite::Result<Vec<Placement>> {
    conn.prepare("SELECT workspace_id, node_id, root, repos, updated_at FROM central_placements ORDER BY workspace_id, node_id")?
        .query_map([], |row| {
            Ok(Placement {
                workspace_id: row.get(0)?,
                node: row.get(1)?,
                root: row.get(2)?,
                repos: serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default(),
                updated_at: row.get(4)?,
            })
        })?
        .collect()
}

/// Takes in all a machine had before it used this list: a workspace not here
/// is added, and one that is (Home always is) gets the rules it lacks, what
/// the machine's description says and its own doesn't, and the machine's
/// connectors. Saying it twice adds nothing. Whether connectors changed.
/// `at` is where its copy was.
pub fn contribute(store: &Store, at: &At, theirs: &[Entry]) -> Result<bool, String> {
    crate::workspace::home(store)?;
    store.with_tx(|conn| {
        may_edit(conn)?;
        let done: rusqlite::Result<bool> = (|| {
            let now = at_in(conn)?;
            // This turn began with all of it up to there, and what is no longer so was changed since.
            let had = if at.registry == now.registry && at.era != now.era { number(conn, BASE_KEY)? } else { 0 };
            let news: Vec<Entry> = theirs.iter().filter(|entry| had == 0 || entry.rev > had).cloned().collect();
            contribute_in(conn, &news)
        })();
        done.map_err(|e| e.to_string())
    })
}

fn contribute_in(conn: &Connection, theirs: &[Entry]) -> rusqlite::Result<bool> {
    let home = read_state(conn, HOME_WORKSPACE_KEY)?.unwrap_or_default();
    let mut rebound = false;
    for entry in theirs {
        // One joined into another while its machine was away is that other one.
        let id = central_join::now_of(conn, &entry.id)?;
        let here: Option<String> = if entry.home {
            Some(home.clone())
        } else {
            conn.query_row("SELECT id FROM workspaces WHERE COALESCE(global_id, id) = ?1", [&id], |row| row.get(0)).optional()?
        };
        let Some(here) = here else {
            // An image that didn't come is found again by the machine that has its file.
            let icon = entry.icon.clone().map(|icon| central_icons::with_image(conn, icon)).transpose()?;
            // It waits, on every machine, until it is chosen.
            insert_unprepared(conn, &Entry { icon, ..entry.clone() })?;
            continue;
        };
        let ours: String = conn.query_row("SELECT description FROM workspaces WHERE id = ?1", [&here], |row| row.get(0))?;
        let more = entry.description.trim();
        // The person already chose what the joined one says.
        if !more.is_empty() && !ours.contains(more) && (entry.home || id == entry.id) {
            let both = if ours.trim().is_empty() { more.to_string() } else { format!("{}\n\n{more}", ours.trim_end()) };
            conn.execute("UPDATE workspaces SET description = ?2 WHERE id = ?1", params![here, both])?;
        }
        // One already here is told by its words, so none is added twice.
        for rule in &entry.rules {
            let change = rules::Change::Add { body: rule.text.clone(), origin: rules::Origin::User };
            let _ = rules::apply_one(conn, Owner::Workspace(&here), change)?;
        }
        if entry.home {
            let into = global_id(conn, &here)?;
            for old in std::iter::once(&entry.id).chain(&entry.local).filter(|old| **old != into && **old != here) {
                rebound |= rebind(conn, old, &here)?;
                central_join::mark_merged(conn, old, &into)?;
            }
        }
    }
    Ok(rebound)
}

/// The connectors on for `old` are on for `new`.
pub(crate) fn rebind(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<bool> {
    conn.execute(
        "INSERT INTO connector_bindings (account_id, scope_kind, scope_id, is_on)
         SELECT account_id, scope_kind, ?2, is_on FROM connector_bindings WHERE scope_kind = 'workspace' AND scope_id = ?1
         ON CONFLICT (account_id, scope_kind, scope_id) DO UPDATE SET is_on = MAX(is_on, excluded.is_on)",
        params![old, new],
    )?;
    Ok(conn.execute("DELETE FROM connector_bindings WHERE scope_kind = 'workspace' AND scope_id = ?1", [old])? > 0)
}

/// A workspace of the list with no folder on this machine.
fn insert_unprepared(conn: &Connection, entry: &Entry) -> rusqlite::Result<()> {
    let slug = placement::free_slug(conn, &entry.name, &crate::paths::workspaces())?;
    conn.execute(
        "INSERT INTO workspaces (id, name, path, created_at, sort_order, description, rules_made, slug, global_id, rev)
         VALUES (?1, ?2, '', ?3, ?4, ?5, ?6, ?7, ?1, ?8)",
        params![entry.id, entry.name, entry.created_at, now_millis(), entry.description, entry.rules_made, slug, entry.rev],
    )?;
    if let Some(icon) = &entry.icon {
        central_icons::write_in(conn, &entry.id, icon)?;
    }
    write_rules(conn, &entry.id, entry)
}

/// The workspace's rules are `entry`'s, numbers included: they are what an agent names one by.
fn write_rules(conn: &Connection, here: &str, entry: &Entry) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM workspace_rules WHERE workspace_id = ?1", [here])?;
    for rule in &entry.rules {
        conn.execute(
            "INSERT INTO workspace_rules (workspace_id, number, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![here, rule.id, rule.text, rule.created_at, rule.updated_at],
        )?;
    }
    let most = entry.rules.iter().map(|rule| rule.id).max().unwrap_or(0).max(entry.rules_made);
    conn.execute("UPDATE workspaces SET rules_made = MAX(rules_made, ?2) WHERE id = ?1", params![here, most])?;
    Ok(())
}

/// Adds a workspace to the list, with a folder on no machine yet: each of
/// `machines` gets it ready by itself, once it hears.
pub fn create(
    store: &Store,
    name: &str,
    repos: &[EntryRepo],
    machines: &[String],
) -> Result<crate::workspace::Workspace, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Workspace name is required".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    store.with_tx(|conn| {
        may_edit(conn)?;
        let now = now_millis();
        let entry = Entry {
            id: id.clone(),
            local: None,
            slug: String::new(),
            name: name.to_string(),
            description: String::new(),
            home: false,
            rev: 0,
            created_at: now,
            rules: Vec::new(),
            rules_made: 0,
            icon: None,
        };
        let done: rusqlite::Result<()> = (|| {
            insert_unprepared(conn, &entry)?;
            publish(conn)?;
            for repo in repos {
                add_repo(conn, &EntryRepo { workspace_id: id.clone(), ..repo.clone() })?;
            }
            for node in machines {
                central_machines::say(conn, &id, node, true)?;
            }
            central_machines::settle(conn)
        })();
        done.map_err(|e| e.to_string())
    })?;
    store.to_disk()?;
    crate::workspace::get(store, id)?.ok_or_else(|| "The workspace was not saved".into())
}

pub(crate) fn add_repo(conn: &Connection, repo: &EntryRepo) -> rusqlite::Result<bool> {
    let added = conn.execute(
        "INSERT OR IGNORE INTO central_repos (workspace_id, key, url, name, local_only, folder_node, folder_path, added_at, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                 (SELECT COALESCE(MAX(position), 0) + 1 FROM central_repos WHERE workspace_id = ?1))",
        params![
            repo.workspace_id,
            repo.key,
            repo.url.as_deref().map(placement::without_credentials),
            repo.name,
            repo.local_only,
            repo.folder_node,
            repo.folder_path,
            repo.added_at
        ],
    )?;
    Ok(added > 0)
}

/// Keeps which workspaces `node` has prepared, and in what folders.
pub fn place(store: &Store, node: &str, items: &[Placement]) -> Result<(), String> {
    store.with_tx(|conn| {
        may_edit(conn)?;
        current(conn, items).and_then(|items| place_in(conn, node, &items)).map_err(|e| e.to_string())
    })
}

/// `items` under the ids they have now: a machine that hasn't heard two were
/// joined says them apart, and the folder of the one that stays is the one.
fn current(conn: &Connection, items: &[Placement]) -> rusqlite::Result<Vec<Placement>> {
    let mut all: Vec<Placement> = Vec::new();
    let mut joined: Vec<Placement> = Vec::new();
    for item in items {
        let id = central_join::now_of(conn, &item.workspace_id)?;
        let list = if id == item.workspace_id { &mut all } else { &mut joined };
        list.push(Placement { workspace_id: id, ..item.clone() });
    }
    for item in joined {
        if !all.iter().any(|other| other.workspace_id == item.workspace_id) {
            all.push(item);
        }
    }
    Ok(all)
}

/// What the list says of `old` is `new`'s: its repositories, but the ones
/// `new` has under any address, and its folders, but on a machine that has one of `new`.
pub(crate) fn join_lists(conn: &Connection, old: &str, new: &str) -> rusqlite::Result<()> {
    let placed = placements_in(conn)?;
    let mut keys: HashSet<String> = repos_in(conn, Some(new))?.into_iter().map(|repo| repo.key).collect();
    for repo in placed.iter().filter(|placement| placement.workspace_id == new).flat_map(|placement| &placement.repos) {
        keys.extend(std::iter::once(&repo.key).chain(&repo.also).cloned());
    }
    for repo in repos_in(conn, Some(old))? {
        let also = placed
            .iter()
            .filter(|placement| placement.workspace_id == old)
            .flat_map(|placement| &placement.repos)
            .filter(|placed| placed.key == repo.key)
            .flat_map(|placed| &placed.also);
        if !std::iter::once(&repo.key).chain(also).any(|key| keys.contains(key)) {
            // No machine gets it by itself for having been joined.
            add_repo(conn, &EntryRepo { workspace_id: new.to_string(), added_at: 0, ..repo })?;
        }
    }
    central_repos::join(conn, old, new)?;
    central_machines::join(conn, old, new)?;
    conn.execute("UPDATE OR IGNORE central_placements SET workspace_id = ?2 WHERE workspace_id = ?1", params![old, new])?;
    bump(conn)
}

/// The list's repositories follow from what the machines have: one a machine
/// didn't have the last time it said is added, unless it was taken out and the
/// machine hadn't heard. One it no longer has goes, unless another machine has
/// it: its key changed, as a folder's does with its first remote. Taking one
/// out is a person's word (`central_repos::remove`). One no machine ever had
/// (a workspace just made) stays.
fn place_in(conn: &Connection, node: &str, items: &[Placement]) -> rusqlite::Result<()> {
    let before = placements_in(conn)?;
    let mut changed = false;
    for old in before.iter().filter(|old| old.node == node && !items.iter().any(|item| item.workspace_id == old.workspace_id)) {
        conn.execute("DELETE FROM central_placements WHERE workspace_id = ?1 AND node_id = ?2", params![old.workspace_id, node])?;
        changed = true;
    }
    for item in items {
        let old = before.iter().find(|old| old.node == node && old.workspace_id == item.workspace_id);
        if old.is_some_and(|old| old.root == item.root && old.repos == item.repos) {
            continue;
        }
        // One deleted meanwhile: the machine hears so in its next copy of the list.
        if !conn.prepare_cached("SELECT 1 FROM central_workspaces WHERE id = ?1")?.exists([&item.workspace_id])? {
            continue;
        }
        changed = true;
        conn.execute(
            "INSERT OR REPLACE INTO central_placements (workspace_id, node_id, root, repos, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                item.workspace_id,
                node,
                item.root,
                serde_json::to_string(&item.repos).unwrap_or_else(|_| "[]".into()),
                now_millis()
            ],
        )?;
        let had: HashSet<&str> = old.iter().flat_map(|old| &old.repos).map(|repo| repo.key.as_str()).collect();
        let has: HashSet<&str> = item.repos.iter().map(|repo| repo.key.as_str()).collect();
        for repo in &item.repos {
            // The folder it was to be copied from, chosen before it had a key.
            if let Some(source) = &repo.source {
                conn.execute(
                    "DELETE FROM central_repos WHERE workspace_id = ?1 AND folder_node = ?2 AND folder_path = ?3 AND key <> ?4",
                    params![item.workspace_id, node, source, repo.key],
                )?;
            }
            if had.contains(repo.key.as_str()) || listed(conn, &item.workspace_id, repo)? {
                continue;
            }
            let keys: Vec<&str> = std::iter::once(&repo.key).chain(&repo.also).map(String::as_str).collect();
            if central_repos::taken_out(conn, &item.workspace_id, &keys, Some((node, &repo.path)))? {
                continue;
            }
            add_repo(
                conn,
                &EntryRepo {
                    workspace_id: item.workspace_id.clone(),
                    key: repo.key.clone(),
                    url: repo.url.clone(),
                    name: repo.name.clone(),
                    local_only: repo.url.is_none().then(|| node.to_string()),
                    ..EntryRepo::default()
                },
            )?;
        }
        for gone in had.difference(&has) {
            let elsewhere = before.iter().any(|other| {
                other.node != node && other.workspace_id == item.workspace_id && other.repos.iter().any(|repo| repo.key == **gone)
            });
            if !elsewhere {
                conn.execute("DELETE FROM central_repos WHERE workspace_id = ?1 AND key = ?2", params![item.workspace_id, gone])?;
            }
        }
    }
    if changed {
        bump(conn)?;
    }
    Ok(())
}

/// Whether the workspace has `repo` already, under any of its remotes.
fn listed(conn: &Connection, workspace: &str, repo: &PlacedRepo) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare_cached("SELECT 1 FROM central_repos WHERE workspace_id = ?1 AND key = ?2")?;
    for key in std::iter::once(&repo.key).chain(&repo.also) {
        if stmt.exists(params![workspace, key])? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn bump(conn: &Connection) -> rusqlite::Result<()> {
    let rev = number(conn, REV_KEY)? + 1;
    write_state(conn, REV_KEY, Some(&rev.to_string()))
}

/// A machine disconnected for good has no folders to show.
fn forget_gone_machines(conn: &Connection, own: &str) -> rusqlite::Result<()> {
    let connected: HashSet<String> = crate::connectors::machines::names(conn)?.into_iter().map(|(node, _)| node).collect();
    // From here on, it is known by its own row.
    if await_only(conn, |machine| !connected.contains(&machine.node))? {
        bump(conn)?;
    }
    let mut known = nodes(conn)?;
    known.insert(own.to_string());
    let mut gone = placements_in(conn)?;
    gone.retain(|placement| !known.contains(&placement.node));
    for placement in &gone {
        conn.execute("DELETE FROM central_placements WHERE node_id = ?1", [&placement.node])?;
    }
    if central_machines::forget_but(conn, &known)? || !gone.is_empty() {
        bump(conn)?;
    }
    Ok(())
}

/* ── Every machine's own ──────────────────────────────────────────────── */

/// The workspaces with a folder on this machine, and the repositories in them.
pub fn placements(store: &Store) -> Result<Vec<Placement>, String> {
    let all = crate::workspace::list(store)?;
    let ids: HashMap<String, String> = ids(store)?.into_iter().collect();
    Ok(all
        .into_iter()
        .filter(|workspace| !workspace.path.is_empty())
        .map(|workspace| Placement {
            root: if workspace.root.is_empty() { workspace.path } else { workspace.root },
            node: String::new(),
            repos: workspace.repos.into_iter().map(placed).collect(),
            updated_at: 0,
            workspace_id: ids.get(&workspace.id).cloned().unwrap_or(workspace.id),
        })
        .collect())
}

pub(crate) fn placed(repo: placement::Repo) -> PlacedRepo {
    let has_address = !repo.key.starts_with("local:") && !repo.key.starts_with("folder:");
    let (url, source) = match repo.origin.as_str() {
        "cloned" => (repo.url, None),
        // A copy still under way has its addresses only where it comes from.
        "imported" if has_address => {
            let folder = if Path::new(&repo.path).is_dir() { Some(repo.path.clone()) } else { repo.url.clone() };
            (folder.and_then(|folder| crate::repo_key::address(Path::new(&folder))), repo.url)
        }
        "imported" => (None, repo.url),
        _ if has_address => (crate::repo_key::address(Path::new(&repo.path)), Some(repo.path.clone())),
        _ => (None, Some(repo.path.clone())),
    };
    PlacedRepo {
        key: repo.key,
        also: repo.also,
        name: repo.name,
        url: url.map(|url| placement::without_credentials(&url)),
        source,
        path: repo.path,
        origin: repo.origin,
        state: repo.state,
        error: repo.error,
    }
}

/// How bringing this machine up to date with a copy of the list came out.
#[derive(Debug, PartialEq)]
pub enum Applied {
    /// This machine changed since it said what it had: it says it again.
    Stale,
    Done {
        /// The workspaces here that are not as they were.
        changed: Vec<String>,
        /// The ids for the others changed: a window has to start over.
        renamed: bool,
        /// The workspaces here that went into another: (the one gone, the one it is part of).
        joined: Vec<(String, String)>,
    },
}

/// The workspaces here that the list no longer has, to let go of before
/// `apply`. None if what this machine `said` is no longer so.
pub fn gone(store: &Store, list: &Snapshot, said: Option<&[Entry]>) -> Result<Option<Vec<String>>, String> {
    store.with(|conn| {
        let here = entries(conn)?;
        if said.is_some_and(|said| said != here) {
            return Ok(None);
        }
        Ok(Some(missing(&here, list)))
    })
}

fn missing(here: &[Entry], list: &Snapshot) -> Vec<String> {
    here.iter()
        .filter(|entry| !entry.home && !list.workspaces.iter().any(|theirs| theirs.id == entry.id))
        // One joined into another is not gone: what it has goes there.
        .filter(|entry| joined_into(entry, list).is_none())
        .map(|entry| entry.local.clone().unwrap_or_else(|| entry.id.clone()))
        .collect()
}

/// The workspace of the list `entry` is part of now, if it was joined into one.
fn joined_into<'a>(entry: &Entry, list: &'a Snapshot) -> Option<&'a Entry> {
    let (_, into) = list.merged.iter().find(|(old, _)| *old == entry.id)?;
    list.workspaces.iter().find(|theirs| theirs.id == *into && !theirs.home)
}

/// Makes this machine's workspaces the list's, all at once, and keeps a copy
/// of it. `said` is what it told Central when it joined.
pub fn apply(store: &Store, list: &Snapshot, said: Option<&[Entry]>) -> Result<Applied, String> {
    crate::workspace::home(store)?;
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let here = entries(&tx)?;
        if said.is_some_and(|said| said != here) || !missing(&here, list).is_empty() {
            return Ok(Applied::Stale);
        }
        let applied = apply_in(&tx, list, &here)?;
        tx.commit()?;
        Ok(applied)
    })
}

fn apply_in(conn: &Connection, list: &Snapshot, here: &[Entry]) -> rusqlite::Result<Applied> {
    let before = ids_in(conn)?;
    // One that only now joins gets nothing by itself: all of it was there before. The one that kept this
    // very list until another took its place was there too, and may have a word nobody heard.
    let (kept, knew) = (follows(conn)?.is_none(), read_state(conn, LIST_KEY)?);
    let joins = kept && (knew.is_none() || knew != list.at.registry);
    let unheard = if kept && !joins { central_repos::own_words(conn)? } else { Vec::new() };
    let had = repos_in(conn, None)?;
    let mut changed = Vec::new();
    for theirs in &list.workspaces {
        let Some(ours) = here.iter().find(|entry| if theirs.home { entry.home } else { entry.id == theirs.id }) else {
            insert_unprepared(conn, theirs)?;
            changed.push(theirs.id.clone());
            continue;
        };
        let id = ours.local.as_ref().unwrap_or(&ours.id);
        conn.execute("UPDATE workspaces SET global_id = ?2, rev = ?3 WHERE id = ?1", params![id, theirs.id, theirs.rev])?;
        if theirs.home && &theirs.id != id {
            rebind(conn, &theirs.id, id)?;
        }
        if !same(ours, theirs) {
            conn.execute(
                "UPDATE workspaces SET name = ?2, description = ?3 WHERE id = ?1",
                params![id, theirs.name, theirs.description],
            )?;
            write_rules(conn, id, theirs)?;
            if let Some(icon) = &theirs.icon {
                central_icons::write_in(conn, id, icon)?;
            }
            changed.push(id.clone());
        }
    }
    let mut joined = Vec::new();
    for ours in here.iter().filter(|entry| !entry.home && !list.workspaces.iter().any(|theirs| theirs.id == entry.id)) {
        let Some(theirs) = joined_into(ours, list) else { continue };
        let into = local_id(conn, &theirs.id)?;
        let old = ours.local.as_ref().unwrap_or(&ours.id);
        central_join::fold(conn, old, &into)?;
        changed.push(into.clone());
        joined.push((old.clone(), into));
    }
    for (old, new) in &list.merged {
        central_join::mark_merged(conn, old, new)?;
    }
    // What was said here of this machine, and Central may not have heard.
    let own = if joins { Vec::new() } else { central_machines::own_words_in(conn)? };
    copy(conn, list)?;
    for word in &own {
        central_machines::write(conn, word)?;
    }
    central_machines::settle(conn)?;
    central_repos::copied(conn, joins, &unheard)?;
    if !joins {
        central_repos::bring_added(conn, &had)?;
    }
    let renamed = !joined.is_empty() || ids_in(conn)? != before;
    Ok(Applied::Done { changed, renamed, joined })
}

/// The list as Central has it, whole.
fn copy(conn: &Connection, list: &Snapshot) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM central_workspaces", [])?;
    for entry in &list.workspaces {
        write_entry(conn, entry, entry.rev)?;
    }
    for repo in &list.repos {
        add_repo(conn, repo)?;
    }
    for gone in &list.gone {
        central_repos::write_gone(conn, gone)?;
    }
    for word in &list.words {
        central_machines::write(conn, word)?;
    }
    for placement in &list.placements {
        conn.execute(
            "INSERT OR REPLACE INTO central_placements (workspace_id, node_id, root, repos, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                placement.workspace_id,
                placement.node,
                placement.root,
                serde_json::to_string(&placement.repos).unwrap_or_else(|_| "[]".into()),
                placement.updated_at
            ],
        )?;
    }
    write_state(conn, LIST_KEY, list.at.registry.as_deref())?;
    write_state(conn, ERA_KEY, Some(&list.at.era))?;
    write_state(conn, REV_KEY, Some(&list.at.rev.to_string()))?;
    write_state(conn, FOLLOWS_KEY, Some(&list.central.name))?;
    write_state(conn, MACHINES_KEY, Some(&serde_json::to_string(&list.machines).unwrap_or_else(|_| "[]".into())))
}

/// This machine no longer follows a list. Everything on it stays: its own
/// Home is its own again, and what it had of the others' is now its own list,
/// a new one, so another it joins later gets it all.
pub fn stop_following(store: &Store) -> Result<bool, String> {
    store.with_tx(|conn| {
        if follows(conn).map_err(|e| e.to_string())?.is_none() {
            return Ok(false);
        }
        let renamed = !ids_in(conn).map_err(|e| e.to_string())?.is_empty();
        let done: rusqlite::Result<()> = (|| {
            for (here, there) in ids_in(conn)? {
                rebind(conn, &there, &here)?;
            }
            conn.execute("UPDATE workspaces SET global_id = NULL", [])?;
            // This machine's Home was the shared one: from now on it is itself.
            conn.execute("DELETE FROM central_workspaces_merged WHERE old_id IN (SELECT id FROM workspaces)", [])?;
            for key in [LIST_KEY, ERA_KEY, BASE_KEY, FOLLOWS_KEY, MACHINES_KEY] {
                write_state(conn, key, None)?;
            }
            central_repos::stop(conn)
        })();
        done.map_err(|e| e.to_string())?;
        Ok(renamed)
    })
}

/// This machine keeps the list from now on, where the one it followed left
/// it: the others go on from their copies.
pub fn take_over(store: &Store) -> Result<(), String> {
    store.with_tx(|conn| {
        if follows(conn).map_err(|e| e.to_string())?.is_none() {
            return Ok(());
        }
        let done: rusqlite::Result<()> = (|| {
            write_state(conn, ERA_KEY, Some(&uuid::Uuid::new_v4().to_string()))?;
            write_state(conn, BASE_KEY, read_state(conn, REV_KEY)?.as_deref())?;
            bump(conn)?;
            write_state(conn, FOLLOWS_KEY, None)?;
            // Its copy of the list has it all already.
            central_repos::forget_unsaid(conn)?;
            // What was said of the others is theirs to hear, whenever they come.
            await_no_more(conn, &placement::node_id(conn)?)
        })();
        done.map_err(|e| e.to_string())
    })
}

/// Gives a workspace of the list its folder on this machine, the first time
/// something is to run in it, and adds its repositories: the ones with an
/// address are cloned, and one that is a folder is linked on the machine that
/// has it. The keys of the ones to fetch (`placement::clone`). Nothing for a
/// workspace that has its folder.
pub fn prepare(store: &Store, id: &str) -> Result<Vec<String>, String> {
    prepare_what(store, id, What::First)
}

/// `prepare`, also for a workspace that has its folder: whatever of the list
/// is not in it is added, or `only` that one.
pub fn prepare_missing(store: &Store, id: &str, only: Option<&str>) -> Result<Vec<String>, String> {
    prepare_what(store, id, What::Missing(only))
}

fn is_ready(store: &Store, id: &str) -> Result<bool, String> {
    store.with(|conn| {
        let has_folder = conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path <> ''")?.exists([id])?;
        Ok(has_folder && read_state(conn, &format!("{PREPARING_KEY}{id}"))?.is_none())
    })
}

#[derive(Clone, Copy, PartialEq)]
enum What<'a> {
    First,
    Missing(Option<&'a str>),
}

fn prepare_what(store: &Store, id: &str, what: What) -> Result<Vec<String>, String> {
    // Asked with every session that starts: one that is ready waits for nobody.
    if what == What::First && is_ready(store, id)? {
        return Ok(Vec::new());
    }
    let _one = placement::one_at_a_time();
    let workspaces = crate::paths::workspaces();
    let mark = format!("{PREPARING_KEY}{id}");
    let wanted = store.with_tx(|conn| {
        let text = |e: rusqlite::Error| e.to_string();
        let row: Option<(String, String, String, String)> = conn
            .query_row("SELECT path, name, slug, COALESCE(root, '') FROM workspaces WHERE id = ?1", [id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .optional()
            .map_err(text)?;
        let Some((path, name, slug, was)) = row else { return Err("Workspace not found".into()) };
        let half_made = read_state(conn, &mark).map_err(text)?.is_some();
        if what == What::First && !path.is_empty() && !half_made {
            return Ok(Vec::new());
        }
        if path.is_empty() && !was.is_empty() {
            // It was on this machine before (`central_machines::leave`): the same folder is its own again.
            write_state(conn, &mark, Some("1")).map_err(text)?;
            conn.execute("UPDATE workspaces SET path = root WHERE id = ?1", [id]).map_err(text)?;
        } else if path.is_empty() {
            std::fs::create_dir_all(&workspaces).map_err(|e| format!("{}: {e}", workspaces.display()))?;
            let mut slug = slug;
            // Only a folder made here is taken: one of that name already there is someone else's.
            while let Err(e) = std::fs::create_dir(workspaces.join(&slug)) {
                if e.kind() != std::io::ErrorKind::AlreadyExists {
                    return Err(format!("{}: {e}", workspaces.join(&slug).display()));
                }
                slug = placement::free_slug(conn, &name, &workspaces).map_err(text)?;
            }
            let root = workspaces.join(&slug).to_string_lossy().into_owned();
            write_state(conn, &mark, Some("1")).map_err(text)?;
            conn.execute("UPDATE workspaces SET slug = ?2, root = ?3, path = ?3 WHERE id = ?1", params![id, slug, root])
                .map_err(text)?;
        }
        let shared = global_id(conn, id).map_err(text)?;
        repos_in(conn, Some(&shared)).map_err(text)
    })?;
    placement::ensure(store, id)?;
    let node = store.with(placement::node_id)?;
    let here = placement::repos(store, id)?;
    let has = |repo: &EntryRepo| here.iter().any(|own| own.key == repo.key || own.also.contains(&repo.key));
    let mut to_fetch = Vec::new();
    for repo in wanted.into_iter().filter(|repo| !has(repo)) {
        if matches!(what, What::Missing(Some(only)) if only != repo.key) {
            continue;
        }
        let folder =
            repo.folder_path.as_deref().filter(|folder| repo.folder_node.as_ref() == Some(&node) && Path::new(folder).is_dir());
        let added = match (folder, repo.url.as_deref()) {
            (Some(folder), _) => placement::link(store, id, folder),
            (None, Some(url)) => placement::add_clone(store, id, url),
            // Only on another machine: this one works without it.
            (None, None) => continue,
        };
        match added {
            Ok(added) if added.state == "cloning" => to_fetch.push(added.key),
            Ok(_) => {}
            // Added before a stop cut this short.
            Err(error) => tracing::info!(workspace_id = %id, error = %crate::trace::error_text(&error), "central.repo_skipped"),
        }
    }
    if !matches!(what, What::Missing(Some(_))) {
        store.with(|conn| write_state(conn, &mark, None))?;
    }
    Ok(to_fetch)
}

/* ── What a window asks ───────────────────────────────────────────────── */

/// What each workspace of the list works with, by its id for every machine.
pub fn listed_repos(store: &Store) -> Result<Vec<EntryRepo>, String> {
    store.with(|conn| repos_in(conn, None))
}

/// Where the list says each workspace is prepared: the copy's word on a
/// machine that follows, so also while Central is off.
pub fn places(store: &Store) -> Result<(Vec<Placement>, Vec<Machine>), String> {
    let own = placements(store)?;
    store.with(|conn| {
        let node = placement::node_id(conn)?;
        // This machine's own folders are what they are now.
        let words = central_machines::words_in(conn)?;
        let off = |placement: &Placement| {
            words.iter().any(|word| !word.on && word.node == placement.node && word.workspace_id == placement.workspace_id)
        };
        let mut all: Vec<Placement> =
            placements_in(conn)?.into_iter().filter(|placement| placement.node != node && !off(placement)).collect();
        all.extend(own.into_iter().map(|placement| Placement { node: node.clone(), ..placement }));
        Ok((all, said_machines(conn)?))
    })
}

#[cfg(test)]
pub(crate) mod tests;
