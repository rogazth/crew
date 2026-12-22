//! The icons of the shared workspaces: one image for every machine, whoever
//! has the repo it came from. The list says each workspace's choice and the
//! hash of its image; the bytes travel apart, once, to each machine that
//! lacks them.
//!
//! An icon that is a file of a repo (picked, or the best one found) follows
//! that file on the one machine it was read on (`icon_node`): when it changes
//! there, that machine says so.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::central_registry::{follows, global_id, may_edit};
use crate::placement;
use crate::store::{has_column, now_millis, Store};
use crate::workspace_icon::{self, Choice, Image, Kept, LOOK_AGAIN_AFTER};

/// Images kept with nothing using them yet: past this many, no more are taken in.
const MAX_LOOSE: i64 = 200;
/// How long an image nothing uses stays: the workspace it is for may be on its way.
const LOOSE_FOR: i64 = 60 * 60 * 1000;

pub(crate) fn migrate_v69(conn: &Connection) -> rusqlite::Result<()> {
    for table in ["workspaces", "central_workspaces"] {
        for (column, default) in [("icon", "auto"), ("icon_path", ""), ("icon_asset", ""), ("icon_node", "")] {
            if !has_column(conn, table, column)? {
                conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} TEXT NOT NULL DEFAULT '{default}';"))?;
            }
        }
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS central_assets (
           sha256     TEXT PRIMARY KEY,
           mime       TEXT NOT NULL,
           bytes      BLOB NOT NULL,
           created_at INTEGER NOT NULL
         );",
    )
}

/// A workspace's icon as every machine has it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryIcon {
    pub choice: String,
    #[serde(default)]
    pub path: String,
    /// Its image, by the hash of its bytes; empty for its initials, or before any machine found one.
    #[serde(default)]
    pub asset: String,
    /// The machine whose file it is, for one that follows a file.
    #[serde(default)]
    pub node: String,
}

impl EntryIcon {
    /// As `workspace_icon::current` says it, to tell whether it is still the one an agent saw.
    pub(crate) fn says(&self) -> String {
        match Choice::parse(&self.choice) {
            Choice::Repo => format!("repo:{}", self.path),
            Choice::Upload => format!("upload:{}", self.asset.get(..16).unwrap_or_default()),
            other => other.as_str().into(),
        }
    }
}

pub(crate) const COLUMNS: &str = "icon, icon_path, icon_asset, icon_node";

pub(crate) fn from_row(row: &rusqlite::Row, at: usize) -> rusqlite::Result<EntryIcon> {
    Ok(EntryIcon { choice: row.get(at)?, path: row.get(at + 1)?, asset: row.get(at + 2)?, node: row.get(at + 3)? })
}

/// The icon of the workspace `here` on this machine.
pub(crate) fn read_in(conn: &Connection, here: &str) -> rusqlite::Result<EntryIcon> {
    conn.query_row(&format!("SELECT {COLUMNS} FROM workspaces WHERE id = ?1"), [here], |row| from_row(row, 0))
}

pub(crate) fn write_in(conn: &Connection, here: &str, icon: &EntryIcon) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE workspaces SET icon = ?2, icon_path = ?3, icon_asset = ?4, icon_node = ?5 WHERE id = ?1",
        params![here, Choice::parse(&icon.choice).as_str(), icon.path, icon.asset, icon.node],
    )?;
    Ok(())
}

/// Keeps the user's choice, with the image it is now.
pub(crate) fn set(store: &Store, id: &str, choice: Choice, path: &str, image: Option<&Image>) -> Result<(), String> {
    store.with_tx(|conn| {
        may_edit(conn)?;
        let node = placement::node_id(conn).map_err(|e| e.to_string())?;
        set_in(conn, id, choice, path, image, &node).map_err(|e| e.to_string())
    })
}

/// [`set`] for a machine's request: `node` is the one the image was read on.
pub(crate) fn set_in(
    conn: &Connection,
    id: &str,
    choice: Choice,
    path: &str,
    image: Option<&Image>,
    node: &str,
) -> rusqlite::Result<()> {
    let asset = image.map(|image| put(conn, image)).transpose()?.unwrap_or_default();
    let follows_file = matches!(choice, Choice::Auto | Choice::Repo) && !asset.is_empty();
    let icon = EntryIcon {
        choice: choice.as_str().into(),
        path: if choice == Choice::Repo { path.into() } else { String::new() },
        asset,
        node: if follows_file { node.into() } else { String::new() },
    };
    write_in(conn, id, &icon)
}

/* ── Images ───────────────────────────────────────────────────────────── */

pub(crate) fn put(conn: &Connection, image: &Image) -> rusqlite::Result<String> {
    let sha = image.sha256();
    conn.execute(
        "INSERT INTO central_assets (sha256, mime, bytes, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (sha256) DO UPDATE SET created_at = excluded.created_at",
        params![sha, image.mime(), image.bytes(), now_millis()],
    )?;
    Ok(sha)
}

pub(crate) fn get_in(conn: &Connection, sha: &str) -> rusqlite::Result<Option<Image>> {
    conn.prepare_cached("SELECT mime, bytes FROM central_assets WHERE sha256 = ?1")?
        .query_row([sha], |row| Ok(Image::stored(&row.get::<_, String>(0)?, row.get(1)?)))
        .optional()
        .map(Option::flatten)
}

pub fn get(store: &Store, sha: &str) -> Result<Option<Image>, String> {
    store.with(|conn| get_in(conn, sha))
}

/// Takes in an image another machine sent, before what uses it. Its hash.
pub fn receive(store: &Store, image: &Image) -> Result<String, String> {
    store.with_tx(|conn| {
        sweep(conn).map_err(|e| e.to_string())?;
        let loose: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM central_assets WHERE NOT {USED}"), [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if loose >= MAX_LOOSE {
            return Err("Too many images at once. Try again in a while".into());
        }
        put(conn, image).map_err(|e| e.to_string())
    })
}

/// Whether an icon, or a change that can still be made or undone, is this image.
const USED: &str = "(
    EXISTS (SELECT 1 FROM workspaces w WHERE w.icon_asset = sha256)
    OR EXISTS (SELECT 1 FROM central_workspaces w WHERE w.icon_asset = sha256)
    OR EXISTS (SELECT 1 FROM central_registry_log l WHERE instr(l.change, sha256) OR instr(l.before, sha256))
    OR EXISTS (SELECT 1 FROM central_proposals p WHERE p.state = 'pending' AND instr(p.change, sha256)))";

pub(crate) fn sweep(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(&format!("DELETE FROM central_assets WHERE created_at < ?1 AND NOT {USED}"), [now_millis() - LOOSE_FOR])?;
    Ok(())
}

/// The images the workspaces here show that are not here yet.
pub fn missing(store: &Store) -> Result<Vec<String>, String> {
    store.with(|conn| {
        conn.prepare(
            "SELECT DISTINCT icon_asset FROM workspaces
             WHERE icon_asset <> '' AND icon_asset NOT IN (SELECT sha256 FROM central_assets)",
        )?
        .query_map([], |row| row.get(0))?
        .collect()
    })
}

/// The images the workspaces here show, for another machine to have them too.
pub fn shown(store: &Store) -> Result<Vec<Image>, String> {
    store.with(|conn| {
        let all: Vec<String> = conn
            .prepare("SELECT DISTINCT icon_asset FROM workspaces WHERE icon_asset <> ''")?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(all.iter().map(|sha| get_in(conn, sha)).collect::<rusqlite::Result<Vec<_>>>()?.into_iter().flatten().collect())
    })
}

/// `icon`, without an image that is not here.
pub(crate) fn with_image(conn: &Connection, icon: EntryIcon) -> rusqlite::Result<EntryIcon> {
    if icon.asset.is_empty() || get_in(conn, &icon.asset)?.is_some() {
        return Ok(icon);
    }
    Ok(EntryIcon { asset: String::new(), node: String::new(), ..icon })
}

/// The workspaces that show the image `sha`.
pub fn showing(store: &Store, sha: &str) -> Result<Vec<String>, String> {
    store.with(|conn| {
        conn.prepare("SELECT id FROM workspaces WHERE icon_asset = ?1")?.query_map([sha], |row| row.get(0))?.collect()
    })
}

/// The first characters of the hash of the image every machine shows for `id`, as [`Image::stamp`] has it.
pub(crate) fn stamp(conn: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    let asset = read_in(conn, id)?.asset;
    Ok(asset.get(..16).map(str::to_string))
}

/// The image every machine shows for `id`, and whether it goes before this
/// machine's own files: when it is an upload, or was read on another machine.
pub(crate) fn shared(store: &Store, id: &str, choice: Choice) -> Result<(Option<Image>, bool), String> {
    store.with(|conn| {
        let icon = read_in(conn, id)?;
        if icon.asset.is_empty() {
            return Ok((None, false));
        }
        let image = get_in(conn, &icon.asset)?;
        let own = icon.node.is_empty() || icon.node == placement::node_id(conn)?;
        let first = choice == Choice::Upload || (image.is_some() && (!own || follows(conn)?.is_some()));
        Ok((image, first))
    })
}

/* ── Following a repo's file ──────────────────────────────────────────── */

/// The choice and the image: with either changed, there is something new to look for.
fn looked_for(icon: &EntryIcon) -> String {
    format!("{}:{}:{}", icon.choice, icon.path, icon.asset)
}

/// When each workspace's files were last looked at, and for what choice.
#[derive(Default)]
pub struct Looked(Mutex<HashMap<String, (String, Instant)>>);

impl Looked {
    /// Whether it is time to look for `icon` again; if so, it counts as looked at.
    fn due(&self, id: &str, icon: &EntryIcon) -> bool {
        let choice = looked_for(icon);
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if all.get(id).is_some_and(|(was, at)| *was == choice && at.elapsed() < LOOK_AGAIN_AFTER) {
            return false;
        }
        all.insert(id.to_string(), (choice, Instant::now()));
        true
    }

    /// The list came: an icon that changed in it is looked at at once, not when its time comes.
    pub fn heard(&self, store: &Store) -> Result<(), String> {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let ids: Vec<String> = all.keys().cloned().collect();
        let now = store.with(|conn| ids.iter().map(|id| read_in(conn, id).optional()).collect::<rusqlite::Result<Vec<_>>>())?;
        for (id, icon) in ids.iter().zip(now) {
            if icon.map(|icon| looked_for(&icon)) != all.get(id).map(|(was, _)| was.clone()) {
                all.remove(id);
            }
        }
        Ok(())
    }

    /// Its image was said to Central: whatever the list says next is looked at anew.
    pub fn said(&self, seen: &Seen) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&seen.here);
    }

    pub fn forget(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

/// An image found here for a workspace the list has none for, or another one than this machine's file is now.
pub struct Seen {
    /// The workspace, as every machine knows it.
    pub workspace: String,
    here: String,
    pub image: Image,
}

/// What this machine's files say that the list doesn't. `walk`: also looks for
/// the best image of each repo, which reads its folders.
pub fn look(store: &Store, looked: &Looked, walk: bool) -> Result<Vec<Seen>, String> {
    let (node, all) = store.with(|conn| {
        let home = crate::store::read_state(conn, "home_workspace_id")?.unwrap_or_default();
        let ids: Vec<String> = conn
            .prepare("SELECT id FROM workspaces WHERE id <> ?1 AND icon <> 'initials'")?
            .query_map([home], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let all = ids.into_iter().map(|id| Ok((read_in(conn, &id)?, id))).collect::<rusqlite::Result<Vec<_>>>()?;
        Ok((placement::node_id(conn)?, all))
    })?;
    let mut seen = Vec::new();
    for (icon, id) in all {
        let kept = Kept { choice: Choice::parse(&icon.choice), path: icon.path.clone(), upload: String::new() };
        let mine = icon.asset.is_empty() || (icon.node == node && kept.choice != Choice::Upload);
        if !mine || (kept.choice == Choice::Auto && !walk) || !looked.due(&id, &icon) {
            continue;
        }
        let Some(image) = workspace_icon::live(store, &id, &kept).filter(|image| image.sha256() != icon.asset) else { continue };
        seen.push(Seen { workspace: store.with(|conn| global_id(conn, &id))?, here: id, image });
    }
    Ok(seen)
}

/// [`look`], kept on this machine's own workspaces. Whether any changed.
pub fn settle(store: &Store, looked: &Looked, walk: bool) -> Result<bool, String> {
    let mut changed = false;
    for seen in look(store, looked, walk)? {
        let node = store.with(placement::node_id)?;
        if follow_file(store, &node, &seen.here, &seen.image)? {
            store.workspace_changed(&seen.here);
            changed = true;
        }
    }
    Ok(changed)
}

/// The file the icon follows, on `node`, is `image` now. Nothing when the icon
/// is no longer that machine's to say.
fn follow_file(store: &Store, node: &str, id: &str, image: &Image) -> Result<bool, String> {
    store.with_tx(|conn| {
        may_edit(conn)?;
        let done: rusqlite::Result<bool> = (|| {
            let icon = read_in(conn, id)?;
            let choice = Choice::parse(&icon.choice);
            if choice == Choice::Initials || !(icon.asset.is_empty() || icon.node == node) || image.sha256() == icon.asset {
                return Ok(false);
            }
            set_in(conn, id, choice, &icon.path, Some(image), node)?;
            Ok(true)
        })();
        done.map_err(|e| e.to_string())
    })
}

/// Another machine's word on the file an icon follows: only of a workspace it
/// has, and never of an uploaded one. Which workspace here changed.
pub fn seen_on(store: &Store, node: &str, workspace: &str, image: &Image) -> Result<Option<String>, String> {
    let here = store.with(|conn| crate::central_changes::placed_on(conn, node, workspace))?.ok_or("forbidden")?;
    let choice = store.with(|conn| read_in(conn, &here))?.choice;
    if !matches!(Choice::parse(&choice), Choice::Auto | Choice::Repo) {
        return Ok(None);
    }
    Ok(follow_file(store, node, &here, image)?.then_some(here))
}
