//! A workspace's own folder on this machine, and the repositories in it.
//!
//! Every workspace has a slug, fixed when it is made, and a root:
//! `<workspaces>/<slug>/` (see `paths::workspaces`), with
//!
//! - the repositories it cloned, and a link to each folder of the user's it
//!   works with, by their names: what a terminal opened there shows;
//! - `.crew/` (`OWN`), hidden: what Crew keeps of it, each folder made by who
//!   first needs it (`own_dir`): `worktrees/`, `bots/`, `screenshots/` and
//!   `library/`.
//!
//! Earlier builds had `repos/`, `worktrees/`, `scratch/` and `bots/` in the
//! root; `flat` takes a workspace out of that.
//!
//! Everything the workspace runs starts in its root, wherever its folders are.
//! Home is one more workspace, with a root of its own like any other.
//!
//! A repo is a row of `placement_repos`, keyed by its remote (`repo_key`): the
//! same repository has the same key on any machine. A folder of the user's is
//! linked, never copied: adding it writes nothing in it, and removing it, or
//! deleting the workspace, only takes the row and the link. Earlier builds
//! copied one in (`imported`): those copies stay, and one that failed can
//! still be made again.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::store::{now_millis, read_state, write_state, Store};

mod flat;
mod links;
pub use flat::lay_out;
pub use links::look_again;
pub(crate) use links::unlink_all;

/// Crew's own folder in a workspace's root. Hidden, so the person's folders are what a terminal shows.
pub const OWN: &str = ".crew";

/// Where Crew keeps `what` of a workspace (`worktrees`, `bots`, `screenshots`, `library`): made by who first needs it.
pub fn own_dir(root: &Path, what: &str) -> PathBuf {
    root.join(OWN).join(what)
}

/// Whether `folder` is some workspace's own: what is right in it is the
/// person's, its links lead to their folders, and `.crew` is Crew's.
pub fn is_root(folder: &Path) -> bool {
    let holds = |parent: &Path| parent == crate::paths::workspaces() || real(parent) == real(&crate::paths::workspaces());
    folder.parent().is_some_and(holds)
}

/// Where earlier builds kept a workspace's clones and links.
fn old_repos(root: &Path) -> PathBuf {
    root.join("repos")
}

/// Whether `folder` is where Crew puts a clone of the workspace: a folder it may clear.
fn is_ours(root: &Path, folder: &Path) -> bool {
    folder.parent().is_some_and(|parent| parent == root || parent == old_repos(root))
}

const NODE_KEY: &str = "node:id";
const HOME_WORKSPACE_KEY: &str = "home_workspace_id";

/// The columns and table v64 adds. `sessions.cwd` is the folder a session
/// started in, so it keeps working there whatever its workspace's folder is
/// later.
pub const MIGRATION_V64: &str = r#"
ALTER TABLE workspaces ADD COLUMN slug TEXT NOT NULL DEFAULT '';
ALTER TABLE workspaces ADD COLUMN root TEXT;
ALTER TABLE sessions ADD COLUMN cwd TEXT;
CREATE TABLE IF NOT EXISTS placement_repos (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,
  also         TEXT NOT NULL DEFAULT '[]',
  name         TEXT NOT NULL,
  path         TEXT NOT NULL,
  origin       TEXT NOT NULL,
  state        TEXT NOT NULL,
  url          TEXT,
  error        TEXT,
  checked_at   INTEGER,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, key)
);
"#;

/// A repository of a workspace, as the window shows it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub key: String,
    /// The keys of its other remotes: a fork's upstream, say.
    pub also: Vec<String>,
    /// Its folder's name in the workspace's own.
    pub name: String,
    /// Where it is: in the workspace's folder for a clone, the user's own folder for a link.
    pub path: String,
    /// `cloned`, `imported` (a copy of a folder of the user's, which Crew no
    /// longer makes), or, for a folder of the user's it links to: `linked` (a
    /// repo with a remote), `local` (one with none) or `folder` (no repository
    /// at all).
    pub origin: String,
    /// `ready`, `cloning` (a clone or a copy under way), `no-access` (the
    /// clone or copy failed), `missing`,
    /// or `overlap`: a folder that holds the workspace's own folder (`error`
    /// is `holds`) or is inside it (`inside`), so it gets no link.
    pub state: String,
    /// What it was cloned from, never with the name and password it may
    /// have been given with (see `without_credentials`); for an imported
    /// one, the folder it was copied from.
    pub url: Option<String>,
    /// Why the clone or copy failed, as git said it, credentials taken out.
    pub error: Option<String>,
}

/// This machine's id, made the first time something asks: what a repo with
/// no remote is keyed under, so two machines' never meet.
pub fn node_id(conn: &Connection) -> rusqlite::Result<String> {
    if let Some(id) = read_state(conn, NODE_KEY)? {
        return Ok(id);
    }
    let id = uuid::Uuid::new_v4().to_string();
    write_state(conn, NODE_KEY, Some(&id))?;
    Ok(id)
}

/// A new id for this machine, whose data folder was copied from another one's
/// and `taken` with it. Repos already keyed under the old one keep their keys.
/// Nothing if the id is no longer `taken`.
pub fn renew_node_id(conn: &Connection, taken: &str) -> rusqlite::Result<String> {
    let now = node_id(conn)?;
    if now != taken {
        return Ok(now);
    }
    let id = uuid::Uuid::new_v4().to_string();
    write_state(conn, NODE_KEY, Some(&id))?;
    Ok(id)
}

/// Fills the columns v64 adds for what exists. It only writes rows: nothing
/// moves, and no folder is made, least of all inside a workspace's folder.
/// The root's folders and links are made when crewd starts (`ensure_all`).
///
/// - Each workspace gets a slug from its name, in the order the window lists
///   them; a name already taken gets `-2`, `-3`, ….
/// - Its root is `<workspaces>/<slug>`.
/// - Its folder (`path`) becomes its first repo, linked: the sessions that
///   worked there keep doing so (`sessions.cwd`), and new ones start in the
///   root once crewd starts (`start_in_own_folders`).
/// - Home's folder was Crew's own, not a project: Home starts in its root
///   from now on, as a workspace made from a name does, and its sessions and
///   processes go on in the folder they started in (`home_in_own_folder`).
pub fn migrate_v64(tx: &Connection, workspaces: &Path) -> rusqlite::Result<()> {
    // Applied, and its version row lost: it runs in one transaction, so all of it is there.
    if crate::store::has_column(tx, "workspaces", "slug")? {
        return Ok(());
    }
    tx.execute_batch(MIGRATION_V64)?;
    tx.execute("UPDATE sessions SET cwd = (SELECT path FROM workspaces w WHERE w.id = sessions.workspace_id)", [])?;
    let home = read_state(tx, HOME_WORKSPACE_KEY)?;
    let rows: Vec<(String, String, String)> = tx
        .prepare("SELECT id, name, path FROM workspaces ORDER BY sort_order ASC, created_at ASC")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    // A name's plain slug is kept for the first workspace that has it, so a
    // second one never takes `tienda-2` from a third named "Tienda 2".
    let plain: Vec<String> = rows.iter().map(|(_, name, _)| slug(name)).collect();
    let mut taken: Vec<String> = Vec::new();
    let node = node_id(tx)?;
    for (at, (id, _, path)) in rows.iter().enumerate() {
        let base = &plain[at];
        let chosen = if !taken.contains(base) {
            base.clone()
        } else {
            let mut n = 2;
            loop {
                let candidate = format!("{base}-{n}");
                let free = !taken.contains(&candidate) && !plain.contains(&candidate) && !workspaces.join(&candidate).exists();
                if free {
                    break candidate;
                }
                n += 1;
            }
        };
        taken.push(chosen.clone());
        let is_home = home.as_deref() == Some(id.as_str());
        let root = workspaces.join(&chosen);
        tx.execute("UPDATE workspaces SET slug = ?2, root = ?3 WHERE id = ?1", params![id, chosen, root.to_string_lossy()])?;
        if is_home {
            crate::process::pin_cwds(tx, id, path)?;
            tx.execute("UPDATE workspaces SET path = root WHERE id = ?1", params![id])?;
        } else {
            insert_linked(tx, id, Path::new(path), &node, &root)?;
        }
    }
    tx.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS workspaces_slug_idx ON workspaces (slug);")?;
    Ok(())
}

/// Home as v64 now leaves it, for a database v64 left Home in its old folder
/// (an early build of it): its root is `<workspaces>/<slug>`, and new
/// sessions start there. Its sessions keep the folder they started in, and its
/// processes the one they ran in. Run at startup, before anything reads a
/// root; nothing once Home has its own.
pub fn home_in_own_folder(store: &Store) -> Result<bool, String> {
    let workspaces = crate::paths::workspaces();
    store.with_tx(|conn| {
        let Some(id) = read_state(conn, HOME_WORKSPACE_KEY).map_err(|e| e.to_string())? else { return Ok(false) };
        let row: Option<(String, String, Option<String>)> = conn
            .query_row("SELECT path, slug, root FROM workspaces WHERE id = ?1", params![id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((path, slug_now, root)) = row else { return Ok(false) };
        let root = root.unwrap_or_default();
        if !root.is_empty() && root == path && Path::new(&root).starts_with(&workspaces) {
            return Ok(false);
        }
        conn.execute("UPDATE sessions SET cwd = ?2 WHERE workspace_id = ?1 AND (cwd IS NULL OR cwd = '')", params![id, path])
            .map_err(|e| e.to_string())?;
        let slug_now =
            if slug_now.is_empty() { free_slug(conn, "Home", &workspaces).map_err(|e| e.to_string())? } else { slug_now };
        let own = workspaces.join(&slug_now).to_string_lossy().into_owned();
        if own != path {
            crate::process::pin_cwds(conn, &id, &path).map_err(|e| e.to_string())?;
        }
        conn.execute("UPDATE workspaces SET slug = ?2, root = ?3, path = ?3 WHERE id = ?1", params![id, slug_now, own])
            .map_err(|e| e.to_string())?;
        tracing::info!("placement.home_moved");
        Ok(true)
    })
}

/// A name as one folder name (see `bot_folder::slug`).
pub fn slug(name: &str) -> String {
    crate::bot_folder::slug(name, "workspace")
}

/// A slug for a new workspace named `name`: its own, or with `-2`, `-3`, …
/// when another workspace has it or a folder of that name is already on disk
/// and is no workspace's root (one a deleted workspace left, say). A folder
/// that is someone else's is never reused.
pub fn free_slug(conn: &Connection, name: &str, workspaces: &Path) -> rusqlite::Result<String> {
    let base = slug(name);
    let mut candidate = base.clone();
    let mut n = 2;
    loop {
        let used = conn.prepare_cached("SELECT 1 FROM workspaces WHERE slug = ?1")?.exists(params![candidate])?;
        if !used && !workspaces.join(&candidate).exists() {
            return Ok(candidate);
        }
        candidate = format!("{base}-{n}");
        n += 1;
    }
}

/// The folder a new workspace named `name` would get, for the window to show
/// before it is made.
pub fn preview_root(store: &Store, name: &str) -> Result<String, String> {
    let workspaces = crate::paths::workspaces();
    let slug = store.with(|conn| free_slug(conn, name.trim(), &workspaces))?;
    Ok(workspaces.join(slug).to_string_lossy().into_owned())
}

/// What `preview_root` says, and the name each source would be saved under
/// in the workspace's folder, by the same rule `add_clone` and `link` follow, in order.
pub fn preview(
    store: &Store,
    name: &str,
    sources: &[crew_protocol::RepoSource],
) -> Result<crew_protocol::WorkspacePreview, String> {
    let root = preview_root(store, name)?;
    let mut used: Vec<String> = Vec::new();
    let names = sources
        .iter()
        .map(|source| {
            let wanted = match (source.url.as_deref(), source.path.as_deref()) {
                (Some(url), None) => inspect_url(url).ok().map(|found| found.name),
                (None, Some(path)) => std::fs::canonicalize(path.trim()).ok().filter(|folder| folder.is_dir()).map(|folder| {
                    folder.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "folder".into())
                }),
                _ => None,
            }?;
            let name = next_free(&wanted, |candidate| {
                used.iter().any(|taken| taken == candidate) || std::fs::symlink_metadata(Path::new(&root).join(candidate)).is_ok()
            });
            used.push(name.clone());
            Some(name)
        })
        .collect();
    Ok(crew_protocol::WorkspacePreview { root, names })
}

/// The folder a workspace keeps its bots' folders and screenshots in: its
/// root, or for a row from before roots, `<workspaces>/<slug>`.
pub fn own_folder(conn: &Connection, workspace_id: &str) -> rusqlite::Result<Option<PathBuf>> {
    let row: Option<(String, String, Option<String>)> = conn
        // None while the workspace has no folder on this machine (`central_registry::prepare`).
        .prepare_cached("SELECT name, slug, root FROM workspaces WHERE id = ?1 AND path <> ''")?
        .query_row(params![workspace_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .optional()?;
    let Some((name, slug_now, root)) = row else { return Ok(None) };
    if let Some(root) = root.filter(|root| !root.is_empty()) {
        return Ok(Some(PathBuf::from(root)));
    }
    let named = if slug_now.is_empty() { slug(&name) } else { slug_now };
    Ok(Some(crate::paths::workspaces().join(named)))
}

/// The workspace's repos, in the order they were added.
pub fn repos(store: &Store, workspace_id: &str) -> Result<Vec<Repo>, String> {
    store.with(|conn| repos_in(conn, workspace_id))
}

pub(crate) fn repos_in(conn: &Connection, workspace_id: &str) -> rusqlite::Result<Vec<Repo>> {
    conn.prepare_cached(
        "SELECT key, also, name, path, origin, state, url, error FROM placement_repos
         WHERE workspace_id = ?1 ORDER BY created_at ASC, rowid ASC",
    )?
    .query_map(params![workspace_id], row_to_repo)?
    .collect()
}

pub(crate) fn row_to_repo(row: &rusqlite::Row) -> rusqlite::Result<Repo> {
    let also: String = row.get(1)?;
    Ok(Repo {
        key: row.get(0)?,
        also: serde_json::from_str(&also).unwrap_or_default(),
        name: row.get(2)?,
        path: row.get(3)?,
        origin: row.get(4)?,
        state: row.get(5)?,
        url: row.get::<_, Option<String>>(6)?.map(|url| without_credentials(&url)),
        error: row.get::<_, Option<String>>(7)?.map(|error| redact(&error, None)),
    })
}

/// Its key, its other keys, its origin and its state.
type Described = (String, Vec<String>, &'static str, &'static str);

/// What a folder of the user's is, for a link: its keys and origin. A folder
/// that is not there is a `folder` that is `missing`.
fn describe(path: &Path, node: &str) -> Described {
    if !path.is_dir() {
        return (crate::repo_key::folder(node), Vec::new(), "folder", "missing");
    }
    let mut keys = crate::repo_key::remotes(path);
    if !keys.is_empty() {
        let key = keys.remove(0);
        return (key, keys, "linked", "ready");
    }
    if crate::repo_key::is_repo(path) {
        (crate::repo_key::local(node), Vec::new(), "local", "ready")
    } else {
        (crate::repo_key::folder(node), Vec::new(), "folder", "ready")
    }
}

/// `describe`, for a folder the person picks now: one inside a repository is
/// that folder alone, not the whole repository around it.
fn describe_chosen(path: &Path, node: &str) -> Described {
    if path.is_dir() && !is_top_of_repo(path) {
        return (crate::repo_key::folder(node), Vec::new(), "folder", "ready");
    }
    describe(path, node)
}

/// A name in the workspace's folder nothing there and no other repo of it has, from `wanted`.
fn free_name(conn: &Connection, workspace_id: &str, root: &Path, wanted: &str) -> rusqlite::Result<String> {
    let mut stmt = conn.prepare_cached("SELECT 1 FROM placement_repos WHERE workspace_id = ?1 AND name = ?2")?;
    let mut failure = None;
    let name = next_free(wanted, |candidate| match stmt.exists(params![workspace_id, candidate]) {
        Ok(used) => used || std::fs::symlink_metadata(root.join(candidate)).is_ok(),
        Err(error) => {
            failure = Some(error);
            false
        }
    });
    failure.map_or(Ok(name), Err)
}

/// `wanted` as one folder name, or with `-2`, `-3`, … while `used` says it
/// is taken: the one rule `free_name` and `preview` share. `.crew` always is.
fn next_free(wanted: &str, mut used: impl FnMut(&str) -> bool) -> String {
    let clean: String = wanted.trim().chars().map(|c| if c == '/' || c == '\\' || c.is_control() { '-' } else { c }).collect();
    let base = match clean.trim_matches('.').trim() {
        "" => "repo".to_string(),
        _ => clean,
    };
    let mut candidate = base.clone();
    let mut n = 2;
    while candidate.eq_ignore_ascii_case(OWN) || used(&candidate) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}

/// Where a path really is, for one that may not exist yet (a root not made):
/// its nearest existing parent resolved, and the rest as it was.
fn real(path: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut at = path;
    loop {
        if let Ok(found) = std::fs::canonicalize(at) {
            return rest.iter().rev().fold(found, |acc: PathBuf, part| acc.join(part));
        }
        match (at.parent(), at.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name.to_os_string());
                at = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Why `folder` can't be linked in a workspace whose own folder is `root`:
/// `inside` it, or it `holds` it (`~`, or `~/Crew`). A link to either would
/// loop: the workspace's folder would hold a link to itself.
fn overlap(folder: &Path, root: &Path) -> Option<&'static str> {
    let (folder, root) = (real(folder), real(root));
    if folder.starts_with(&root) {
        Some("inside")
    } else if root.starts_with(&folder) {
        Some("holds")
    } else {
        None
    }
}

/// A folder's row. One that holds the workspace's own folder, or is inside
/// it, is kept as `overlap` and never linked (see `overlap`); `link` refuses
/// those, but a workspace opened on `~` and the migration take them as given.
pub(crate) fn insert_linked(
    conn: &Connection,
    workspace_id: &str,
    path: &Path,
    node: &str,
    root: &Path,
) -> rusqlite::Result<Repo> {
    insert_described(conn, workspace_id, path, describe(path, node), root)
}

/// `insert_linked`, for a folder `describe` already looked at: it runs git,
/// so a caller that can looks before it holds the database.
fn insert_described(
    conn: &Connection,
    workspace_id: &str,
    path: &Path,
    (key, also, origin, state): Described,
    root: &Path,
) -> rusqlite::Result<Repo> {
    let wanted = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "folder".into());
    let name = free_name(conn, workspace_id, root, &wanted)?;
    let overlaps = overlap(path, root);
    let repo = Repo {
        key,
        also,
        name,
        path: path.to_string_lossy().into_owned(),
        origin: origin.into(),
        state: if overlaps.is_some() { "overlap".into() } else { state.into() },
        url: None,
        error: overlaps.map(str::to_string),
    };
    insert_repo(conn, workspace_id, &repo)?;
    Ok(repo)
}

fn insert_repo(conn: &Connection, workspace_id: &str, repo: &Repo) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO placement_repos (workspace_id, key, also, name, path, origin, state, url, error, checked_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            workspace_id,
            repo.key,
            serde_json::to_string(&repo.also).unwrap_or_else(|_| "[]".into()),
            repo.name,
            repo.path,
            repo.origin,
            repo.state,
            repo.url,
            repo.error,
            now_millis()
        ],
    )?;
    Ok(())
}

/// The workspace's root.
fn root_of(conn: &Connection, workspace_id: &str) -> Result<PathBuf, String> {
    let root: Option<Option<String>> = conn
        .query_row("SELECT root FROM workspaces WHERE id = ?1", params![workspace_id], |row| row.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    match root {
        None => Err("Workspace not found".into()),
        Some(root) => {
            root.filter(|root| !root.is_empty()).map(PathBuf::from).ok_or_else(|| "This workspace has no folder yet".into())
        }
    }
}

/// Whether a repo with any of these keys is already in the workspace, `but` one of them aside.
fn already_in(conn: &Connection, workspace_id: &str, keys: &[&str], but: Option<&str>) -> rusqlite::Result<Option<String>> {
    for repo in repos_in(conn, workspace_id)?.into_iter().filter(|repo| Some(repo.key.as_str()) != but) {
        let theirs: Vec<&str> = std::iter::once(repo.key.as_str()).chain(repo.also.iter().map(String::as_str)).collect();
        if keys.iter().any(|key| theirs.contains(key)) {
            return Ok(Some(repo.name));
        }
    }
    Ok(None)
}

/// What a folder or an address would be added as, without adding it: what
/// the window shows before the workspace is made.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inspected {
    pub name: String,
    /// The repository's key, or `None` for a folder with no remote.
    pub key: Option<String>,
    pub origin: String,
}

/// Checks a folder to link: it must be there and be a folder. Its key is its
/// repository's when it is the top of one with a remote; a folder inside a
/// repository is linked alone.
pub fn inspect_folder(path: &str) -> Result<Inspected, String> {
    let folder = Path::new(path.trim());
    let name = folder.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "folder".into());
    if !folder.is_absolute() || !folder.exists() {
        return Err(format!("{name} isn't there anymore: remove it, or link it again from where it is now"));
    }
    if !folder.is_dir() {
        return Err(format!("{name} is a file, not a folder"));
    }
    if let Some(why) = too_much(&real(folder)) {
        return Err(why);
    }
    let (key, _, origin, _) = describe_chosen(folder, "");
    let key = Some(key).filter(|_| origin == "linked");
    Ok(Inspected { name, key, origin: origin.into() })
}

/// Why a folder can't be a workspace's, wherever it was picked: agents work in all of it. The disk, the home or what
/// holds it have Crew's own files inside; the system's top folders and what the kernel makes up are nobody's work.
/// What is deeper, as `/etc/nginx` or `/var/www/site`, is for whoever has it to say.
fn too_much(folder: &Path) -> Option<String> {
    const SYSTEM: &str =
        "Applications Library bin etc lib lib64 opt private private/etc private/var run sbin usr usr/bin usr/lib usr/sbin var";
    const KERNEL: &[&str] = &["/System", "/boot", "/dev", "/proc", "/sys"];
    let holds = |inner: &Path| real(inner).starts_with(folder);
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute());
    let crew = crate::paths::layout();
    if folder.parent().is_none() || home.is_some_and(|home| holds(&home)) || holds(&crew.data) || holds(&crew.workspaces) {
        return Some("Crew keeps its own files inside that folder. Pick a smaller folder in it".into());
    }
    let theirs = [&crew.work, &crew.workspaces, &crew.home_folder];
    if folder.starts_with(real(&crew.data)) && !theirs.iter().any(|dir| folder.starts_with(real(dir))) {
        return Some("That folder is where Crew keeps its own files. Pick another one".into());
    }
    let system =
        SYSTEM.split(' ').any(|dir| folder == Path::new("/").join(dir)) || KERNEL.iter().any(|dir| folder.starts_with(dir));
    system.then(|| "That folder is the system's. Pick another one".into())
}

/// Checks an address to clone: it must name a repository.
pub fn inspect_url(url: &str) -> Result<Inspected, String> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') || url.chars().any(char::is_whitespace) {
        return Err("That doesn't look like a repository address".into());
    }
    let name = crate::repo_key::name_from_url(url).ok_or("That doesn't look like a repository address")?;
    Ok(Inspected { name, key: Some(crate::repo_key::from_remote(url)), origin: "cloned".into() })
}

/// Links a folder of the user's to the workspace: a row, and a link to it in
/// the workspace's. Nothing is copied, and nothing is written in the folder. It must
/// not be the workspace's own, nor hold it.
pub fn link(store: &Store, workspace_id: &str, path: &str) -> Result<Repo, String> {
    inspect_folder(path)?;
    let folder = std::fs::canonicalize(path.trim()).map_err(|e| format!("{}: {e}", path.trim()))?;
    let node = store.with_tx(|conn| node_id(conn).map_err(|e| e.to_string()))?;
    let described = describe_chosen(&folder, &node);
    let (root, repo) = store.with_tx(|conn| {
        let root = root_of(conn, workspace_id)?;
        may_link(conn, workspace_id, &root, &folder, &described)?;
        insert_described(conn, workspace_id, &folder, described, &root).map(|repo| (root, repo)).map_err(|e| e.to_string())
    })?;
    // Without its link the workspace's sessions would not find it: no row says it is there.
    if let Err(why) = ensure(store, workspace_id).and_then(|()| linked_at(&root, &repo)) {
        remove(store, workspace_id, &repo.key)?;
        return Err(why);
    }
    Ok(repo)
}

/// Why `folder` can't be added to the workspace, in words for the person.
fn may_link(
    conn: &Connection,
    workspace_id: &str,
    root: &Path,
    folder: &Path,
    (key, also, ..): &Described,
) -> Result<(), String> {
    match overlap(folder, root) {
        Some("inside") => return Err("That folder is already inside this workspace's folder. Pick one from outside it".into()),
        Some(_) => return Err("This workspace's folder is inside that one. Pick a smaller folder in it".into()),
        None => {}
    }
    let keys: Vec<&str> = std::iter::once(key).chain(also).map(String::as_str).collect();
    if let Some(name) = already_in(conn, workspace_id, &keys, None).map_err(|e| e.to_string())? {
        return Err(format!("This repository is already in the workspace as \"{name}\""));
    }
    let added: Option<String> = conn
        .query_row(
            "SELECT name FROM placement_repos WHERE workspace_id = ?1 AND (path = ?2 OR (origin = 'imported' AND url = ?2))",
            params![workspace_id, folder.to_string_lossy()],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    added.map_or(Ok(()), |name| Err(format!("This folder is already in the workspace as \"{name}\"")))
}

/// A folder copied into the workspace's as earlier builds added one: a row in
/// `cloning`, which `clone` fills (`copy_in`), the folder it came from in
/// `url`. Nothing adds one now; the ones there are must go on working.
#[cfg(test)]
pub(crate) fn import(store: &Store, workspace_id: &str, path: &str) -> Result<Repo, String> {
    let folder = std::fs::canonicalize(path.trim()).map_err(|e| format!("{}: {e}", path.trim()))?;
    let repo = store.with_tx(|conn| {
        let root = root_of(conn, workspace_id)?;
        let node = node_id(conn).map_err(|e| e.to_string())?;
        let described = describe_chosen(&folder, &node);
        may_link(conn, workspace_id, &root, &folder, &described)?;
        let (key, also, ..) = described;
        let name = free_name(conn, workspace_id, &root, &folder.file_name().expect("a name").to_string_lossy())
            .map_err(|e| e.to_string())?;
        let repo = Repo {
            key,
            also,
            path: root.join(&name).to_string_lossy().into_owned(),
            name,
            origin: "imported".into(),
            state: "cloning".into(),
            url: Some(folder.to_string_lossy().into_owned()),
            error: None,
        };
        insert_repo(conn, workspace_id, &repo).map_err(|e| e.to_string())?;
        Ok(repo)
    })?;
    ensure(store, workspace_id)?;
    Ok(repo)
}

/// Whether `folder` is the top of a git checkout: a folder inside one is
/// taken as a folder, not as the whole repository around it.
fn is_top_of_repo(folder: &Path) -> bool {
    crate::worktree::run_within(&folder.to_string_lossy(), &["rev-parse", "--show-toplevel"], std::time::Duration::from_secs(30))
        .ok()
        .and_then(|top| std::fs::canonicalize(top.trim()).ok())
        .is_some_and(|top| std::fs::canonicalize(folder).is_ok_and(|folder| folder == top))
}

/// Where a copy is made before it takes its name: beside it,
/// hidden, Crew's own. One that is there when no copy runs was cut short.
fn staging(dest: &Path) -> PathBuf {
    let name = dest.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    dest.with_file_name(format!(".{name}.copy"))
}

/// Clears what a copy cut short left at `staging`, after any git still
/// writing in it. A copy is as read-only as what it was made from, so what
/// keeps it from being deleted is undone first.
fn clear_staging(staging: &Path) -> Result<(), String> {
    let Ok(meta) = std::fs::symlink_metadata(staging) else { return Ok(()) };
    stop_clones_into(staging);
    if meta.is_dir() {
        unlock(staging);
    }
    std::fs::remove_dir_all(staging).map_err(|e| format!("{}: {e}", staging.display()))
}

/// Makes everything under `folder`, one of Crew's own copies, deletable:
/// folders its owner can write in, and nothing locked (the Finder's lock comes
/// with a copy). Links are never followed.
fn unlock(folder: &Path) {
    unlock_one(folder);
    make_writable(folder);
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => unlock(&entry.path()),
            Ok(kind) if kind.is_file() => unlock_one(&entry.path()),
            _ => {}
        }
    }
}

/// Takes the lock (`uchg`) off a file or folder of a copy.
#[cfg(target_os = "macos")]
fn unlock_one(path: &Path) {
    use std::os::macos::fs::MetadataExt;
    use std::os::unix::ffi::OsStrExt;
    let locked = std::fs::symlink_metadata(path).is_ok_and(|meta| meta.st_flags() & (libc::UF_IMMUTABLE | libc::UF_APPEND) != 0);
    if let (true, Ok(name)) = (locked, std::ffi::CString::new(path.as_os_str().as_bytes())) {
        // SAFETY: `name` is a NUL-terminated path that outlives the call.
        unsafe { lchflags(name.as_ptr(), 0) };
    }
}

// The one of its family that never follows a link, which `libc` leaves out.
#[cfg(target_os = "macos")]
extern "C" {
    fn lchflags(path: *const libc::c_char, flags: libc::c_uint) -> libc::c_int;
}

#[cfg(not(target_os = "macos"))]
fn unlock_one(_path: &Path) {}

/// Gives a folder of Crew's own copy back to its owner to write in. The
/// permissions it had, when they had to change.
fn make_writable(folder: &Path) -> Option<std::fs::Permissions> {
    use std::os::unix::fs::PermissionsExt;
    let had = std::fs::symlink_metadata(folder).ok()?.permissions();
    if had.mode() & 0o700 == 0o700 {
        return None;
    }
    let mut open = had.clone();
    open.set_mode(had.mode() | 0o700);
    std::fs::set_permissions(folder, open).ok()?;
    Some(had)
}

/// Gives a finished copy its name, which must be free. What it is
/// is written down first (`COPY_KEY`): crewd may stop before its row says so.
/// A copy that can't take its name goes.
fn take_name(store: &Store, workspace_id: &str, key: &str, source: &Path, staging: &Path, dest: &Path) -> Result<(), String> {
    let taken = (|| {
        let mark = CopyMark::of(source, staging, dest).ok_or_else(|| format!("{}: not a folder", staging.display()))?;
        let mark = serde_json::to_string(&mark).map_err(|e| e.to_string())?;
        store.with(|conn| write_state(conn, &copy_key(workspace_id, key), Some(&mark)))?;
        // macOS doesn't move a folder its owner can't write in.
        let had = make_writable(staging);
        std::fs::rename(staging, dest).map_err(|e| format!("{}: {e}", dest.display()))?;
        if let Some(had) = had {
            let _ = std::fs::set_permissions(dest, had);
        }
        Ok(())
    })();
    if taken.is_err() {
        let _ = clear_staging(staging);
    }
    taken
}

/// `app_state`: the finished copy a repo is about to have, `<workspace>:<key>`
/// after it, from before it takes its name until its row says it is there.
pub(crate) const COPY_KEY: &str = "placement_copy:";

fn copy_key(workspace_id: &str, key: &str) -> String {
    format!("{COPY_KEY}{workspace_id}:{key}")
}

/// A finished copy, told from any other folder that may be where it goes: the
/// folder itself (its inode and when it was made, which a rename keeps and
/// nothing else shares), what it was copied from, and the name it takes.
#[derive(Serialize, Deserialize, PartialEq)]
struct CopyMark {
    source: PathBuf,
    dest: PathBuf,
    inode: u64,
    made: u128,
}

impl CopyMark {
    fn of(source: &Path, folder: &Path, dest: &Path) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        let meta = std::fs::symlink_metadata(folder).ok().filter(|meta| meta.is_dir())?;
        let made = meta.created().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
        Some(Self { source: source.into(), dest: dest.into(), inode: meta.ino(), made })
    }
}

/// Whether the folder at `dest` is the finished copy of `source` that crewd
/// stopped before writing down. Only when there is no doubt: any other folder
/// is someone else's, and is left alone.
fn finished_copy(store: &Store, workspace_id: &str, key: &str, source: &Path, dest: &Path) -> Result<bool, String> {
    let mark = store.with(|conn| read_state(conn, &copy_key(workspace_id, key)))?;
    let mark = mark.and_then(|text| serde_json::from_str::<CopyMark>(&text).ok());
    Ok(mark.is_some() && mark == CopyMark::of(source, dest, dest))
}

/// Copies `source` into `staging` (`staging(dest)`), for its caller to move
/// to `dest`. A checkout comes through git (`copy_repo`): its commits, not
/// its files as they are. Anything else, a repository with no commit yet
/// among them, comes file by file (`copy_tree`). What a copy that failed left
/// is cleared.
fn copy_to_staging(source: &Path, dest: &Path) -> Result<PathBuf, String> {
    if !source.is_dir() {
        return Err(format!("The folder it comes from isn’t there anymore: {}", source.display()));
    }
    let staging = staging(dest);
    if let Some(parent) = staging.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    clear_staging(&staging)?;
    let copied = match (is_top_of_repo(source), has_commit(source)) {
        (true, true) => copy_repo(source, &staging),
        // Its `.git` is a file that points at another folder's history: a copy
        // of it would write there.
        (true, false) if !source.join(".git").is_dir() => Err(NO_COMMIT_YET.into()),
        _ => copy_tree(source, &staging),
    };
    match copied {
        Ok(()) => Ok(staging),
        Err(why) => {
            if let Err(left) = clear_staging(&staging) {
                tracing::warn!(error = %crate::trace::error_text(&left), "placement.staging_kept");
            }
            Err(why)
        }
    }
}

/// Why a folder whose history is kept in another one can't come before it has
/// a commit of its own.
const NO_COMMIT_YET: &str =
    "This folder keeps its history in another one, and nothing in it has been committed yet. Commit something in it and try again";

/// Why a repository downloaded in part didn't come: what it lacks is still
/// where it came from, and couldn't be had.
const IN_PART: &str = "This repository was downloaded only in part, and Crew couldn’t get what it’s missing from where it came from. Check your connection and try again, or add it by its address instead";

/// `git` in `dir`, never asking for anything. A repository downloaded in part
/// may go to the network for what it lacks: a connection that hangs ends.
fn quiet_git(dir: &Path) -> std::process::Command {
    let mut command = std::process::Command::new("git");
    command
        .arg("-C")
        .arg(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30")
        .env("GIT_HTTP_LOW_SPEED_LIMIT", "1")
        .env("GIT_HTTP_LOW_SPEED_TIME", STALL.as_secs().to_string())
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .stdin(std::process::Stdio::null());
    command
}

fn git_in(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = quiet_git(dir).args(args).output().map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// The commit `dir` is on.
fn head_of(dir: &Path) -> Option<String> {
    git_in(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).ok().map(|sha| sha.trim().to_string())
}

/// A git checkout of `source`, which has a commit, in `into`: every branch,
/// tag and remote branch it has, its `HEAD` (a branch, or a commit), its
/// remotes and what each branch follows, and its files as its `HEAD` has
/// them. Files never committed stay behind, and so do its hooks and the rest
/// of its settings. Large files kept apart (Git LFS) come as their pointers. A
/// history cut short (`--depth`), or downloaded in part (`--filter`), comes as
/// it is, and the rest can still be had from its remote.
fn copy_repo(source: &Path, into: &Path) -> Result<(), String> {
    std::fs::create_dir(into).map_err(|e| format!("{}: {e}", into.display()))?;
    git_in(into, &["init", "--quiet"])?;
    let head = head_of(source).ok_or(NOT_WHOLE)?;
    let partial = is_partial(source);
    // Its remotes, with what they fetch and push, and what each branch follows.
    if let Ok(config) = git_in(source, &["config", "--local", "-z", "--get-regexp", r"^(remote|branch)\."]) {
        for entry in config.split('\0').filter(|entry| !entry.is_empty()) {
            if let Some((key, value)) = entry.split_once('\n') {
                git_in(into, &["config", "--add", key, value])?;
            }
        }
    }
    if partial {
        copy_history(source, into)?;
    } else {
        fetch_history(source, into)?;
    }
    match git_in(source, &["symbolic-ref", "--quiet", "HEAD"]).map(|name| name.trim().to_string()) {
        Ok(branch) if !branch.is_empty() => git_in(into, &["symbolic-ref", "HEAD", &branch])?,
        _ => git_in(into, &["update-ref", "--no-deref", "HEAD", &head])?,
    };
    // Git may leave a branch out and still say it went well. One committed to
    // meanwhile is as good at either commit.
    if head_of(into).is_none_or(|copied| copied != head && Some(copied) != head_of(source)) {
        return Err(NOT_WHOLE.into());
    }
    git_in(into, &["reset", "--hard", "--quiet"]).map_err(|why| if partial { format!("{IN_PART}. {why}") } else { why })?;
    Ok(())
}

/// Why a copy whose `HEAD` is not the original's is no copy.
const NOT_WHOLE: &str = "The copy doesn’t have the latest commit of the folder it comes from. Try again";

/// Every branch, tag and remote branch of `source`, and its `HEAD`, with
/// their history, fetched into `into`.
fn fetch_history(source: &Path, into: &Path) -> Result<(), String> {
    let mut fetch = quiet_git(into);
    fetch
        // A history cut short is left out, saying so and nothing more, without `--update-shallow`.
        .args(["fetch", "--quiet", "--progress", "--update-head-ok", "--update-shallow", "--no-recurse-submodules"])
        .arg(source)
        .args(["+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*", "+refs/remotes/*:refs/remotes/*"])
        // A detached `HEAD` may be on a commit no branch has.
        .arg("HEAD");
    match run_watched(fetch, STALL, &|| true) {
        Ok((Some(true), _)) => Ok(()),
        Ok((None, _)) => Err(STALLED.into()),
        Ok((Some(false), said)) => {
            let text = without_progress(&said).trim().chars().take(2000).collect::<String>();
            Err(if text.is_empty() { "Copying its history failed".into() } else { text })
        }
        Err(error) => Err(format!("git: {error}")),
    }
}

/// Whether `source` was downloaded in part (`git clone --filter`): it lacks
/// files, or folders, of its history, which git gets from its remote when
/// something needs them.
fn is_partial(source: &Path) -> bool {
    git_in(source, &["config", "--local", "--get-regexp", r"^(remote\..*\.promisor|extensions\.partialclone)$"])
        .is_ok_and(|found| found.lines().any(|line| !line.ends_with(" false")))
}

/// The history of a `source` downloaded in part, as it has it, into `into`,
/// whose remotes are already there: git can't fetch from one, which would
/// have to give what it lacks. Its files are copied, and nothing is asked of
/// `source`, which would download into it.
fn copy_history(source: &Path, into: &Path) -> Result<(), String> {
    let path = |dir: &Path, name: &str| -> Result<PathBuf, String> {
        Ok(dir.join(git_in(dir, &["rev-parse", "--git-path", name])?.trim_end_matches('\n')))
    };
    let objects = path(source, "objects")?;
    if objects.join("info/alternates").exists() {
        return Err(format!("{IN_PART}. It borrows its history from another folder"));
    }
    let own = path(into, "objects")?;
    std::fs::remove_dir_all(&own).map_err(|e| format!("{}: {e}", own.display()))?;
    copy_tree(&objects, &own)?;
    let shallow = path(source, "shallow")?;
    if shallow.exists() {
        std::fs::copy(&shallow, path(into, "shallow")?).map_err(|e| format!("{}: {e}", shallow.display()))?;
    }
    // Older git names the remote here instead of on the remote itself.
    if let Ok(remote) = git_in(source, &["config", "--local", "--get", "extensions.partialclone"]) {
        git_in(into, &["config", "core.repositoryformatversion", "1"])?;
        git_in(into, &["config", "extensions.partialclone", remote.trim()])?;
    }
    let refs = git_in(source, &["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags", "refs/remotes"])?;
    for line in refs.lines() {
        if let Some((sha, name)) = line.split_once(' ') {
            git_in(into, &["update-ref", "--no-deref", name, sha]).map_err(|why| format!("{IN_PART}. {why}"))?;
        }
    }
    Ok(())
}

/// `from`, file by file, into `to`, which must not exist. A link is copied as
/// the link it is; a socket or a device has nothing to copy. A file the copy
/// can't read stops it.
fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    let fail = |path: &Path, error: std::io::Error| format!("{}: {error}", path.display());
    std::fs::create_dir(to).map_err(|e| fail(to, e))?;
    for entry in std::fs::read_dir(from).map_err(|e| fail(from, e))? {
        let entry = entry.map_err(|e| fail(from, e))?;
        let (path, target) = (entry.path(), to.join(entry.file_name()));
        let kind = entry.file_type().map_err(|e| fail(&path, e))?;
        if kind.is_dir() {
            copy_tree(&path, &target)?;
        } else if kind.is_symlink() {
            let points = std::fs::read_link(&path).map_err(|e| fail(&path, e))?;
            std::os::unix::fs::symlink(points, &target).map_err(|e| fail(&target, e))?;
        } else if kind.is_file() {
            std::fs::copy(&path, &target).map_err(|e| fail(&path, e))?;
        }
    }
    if let Ok(meta) = std::fs::metadata(from) {
        let _ = std::fs::set_permissions(to, meta.permissions());
    }
    Ok(())
}

/// Makes the copy of an `imported` repo: `ready` once all of it is there, or
/// `no-access` with why, and nothing left of it.
fn copy_in(store: &Store, workspace_id: &str, repo: Repo) -> Result<Repo, String> {
    let source = PathBuf::from(repo.url.clone().ok_or("This folder was not imported by Crew")?);
    let dest = PathBuf::from(&repo.path);
    let copied = if finished_copy(store, workspace_id, &repo.key, &source, &dest)? {
        Ok(())
    } else if std::fs::symlink_metadata(&dest).is_ok() {
        Err(in_the_way(&dest))
    } else {
        copy_to_staging(&source, &dest).and_then(|staging| take_name(store, workspace_id, &repo.key, &source, &staging, &dest))
    };
    // It may have been joined into another while the folder was copied.
    let workspace_id = crate::central_join::here_of(store, workspace_id);
    let workspace_id = workspace_id.as_str();
    match copied {
        Ok(()) => imported(store, workspace_id, &repo, &dest)?,
        Err(why) => {
            store.with(|conn| {
                conn.execute(
                    "UPDATE placement_repos SET state = 'no-access', error = ?3, checked_at = ?4
                     WHERE workspace_id = ?1 AND key = ?2 AND state = 'cloning'",
                    params![workspace_id, repo.key, why, now_millis()],
                )
            })?;
            tracing::warn!(workspace_id, error = %crate::trace::error_text(&why), "placement.import_failed");
        }
    }
    store.workspace_changed(workspace_id);
    repos(store, workspace_id)?.into_iter().find(|one| one.key == repo.key).ok_or_else(|| "Repository not found".into())
}

/// Why a copy can't take its name: a folder that isn't it has it.
fn in_the_way(dest: &Path) -> String {
    format!("Something else is already in {}. Move it or rename it, and try again", dest.display())
}

/// Writes down that the copy of an `imported` repo is whole at `dest`.
fn imported(store: &Store, workspace_id: &str, repo: &Repo, dest: &Path) -> Result<(), String> {
    let also: Vec<String> = crate::repo_key::remotes(dest).into_iter().filter(|other| *other != repo.key).collect();
    store.with_tx(|conn| {
        conn.execute(
            "UPDATE placement_repos SET state = 'ready', error = NULL, also = ?3, checked_at = ?4
             WHERE workspace_id = ?1 AND key = ?2 AND state = 'cloning'",
            params![workspace_id, repo.key, serde_json::to_string(&also).unwrap_or_else(|_| "[]".into()), now_millis()],
        )
        .and_then(|_| write_state(conn, &copy_key(workspace_id, &repo.key), None))
        .map_err(|e| e.to_string())
    })?;
    tracing::info!(workspace_id, "placement.imported");
    Ok(())
}

/// Adds a repository to clone into the workspace's folder: a row in `cloning`, which
/// `clone` then fills. The window shows it at once.
///
/// An address with a name and password in it (`https://token@host/…`) is
/// kept without them; they stay in memory for the clone alone (`SECRETS`).
/// A copy already there (one removed from the workspace, whose folder
/// stayed) is taken back as it is, under its own name.
pub fn add_clone(store: &Store, workspace_id: &str, url: &str) -> Result<Repo, String> {
    let inspected = inspect_url(url)?;
    let key = inspected.key.clone().unwrap_or_default();
    let given = url.trim();
    let clean = without_credentials(given);
    let root = store.with(|conn| Ok(root_of(conn, workspace_id)))?.map_err(|e: String| e)?;
    // On disk, before the write: a finished copy taken back loses any
    // credentials its `origin` kept; one cut short goes, and its name is free.
    let (kept, reuse) = match left_copy(store, workspace_id, &root, &key)? {
        Left::Finished { name, also } => {
            let folder = root.join(&name);
            let error = clear_credentials(workspace_id, &folder);
            renew_helper(workspace_id, &folder, Some(&clean));
            (Some((name, also, error)), None)
        }
        Left::Unfinished(name) => {
            let folder = root.join(&name);
            stop_clones_into(&folder);
            match std::fs::remove_dir_all(&folder) {
                Ok(()) => (None, Some(name)),
                Err(error) => {
                    tracing::warn!(workspace_id, error = %crate::trace::error_text(&error.to_string()), "placement.leftover_kept");
                    (None, None)
                }
            }
        }
        Left::Nothing => (None, None),
    };
    let repo = store.with_tx(|conn| {
        let root = root_of(conn, workspace_id)?;
        if let Some(name) = already_in(conn, workspace_id, &[key.as_str()], None).map_err(|e| e.to_string())? {
            return Err(format!("This repository is already in the workspace as \"{name}\""));
        }
        let mut taken = conn
            .prepare_cached("SELECT 1 FROM placement_repos WHERE workspace_id = ?1 AND name = ?2")
            .map_err(|e| e.to_string())?;
        let mut unused = |name: &str| taken.exists(params![workspace_id, name]).map(|used| !used).map_err(|e| e.to_string());
        let (name, state, also, error) = match kept {
            Some((name, also, error)) if unused(&name)? => (name, "ready", also, error),
            _ => {
                let name = match reuse {
                    Some(name) if unused(&name)? && std::fs::symlink_metadata(root.join(&name)).is_err() => name,
                    _ => free_name(conn, workspace_id, &root, &inspected.name).map_err(|e| e.to_string())?,
                };
                (name, "cloning", Vec::new(), None)
            }
        };
        let repo = Repo {
            key: key.clone(),
            also,
            path: root.join(&name).to_string_lossy().into_owned(),
            name,
            origin: "cloned".into(),
            state: state.into(),
            url: Some(clean.clone()),
            error,
        };
        insert_repo(conn, workspace_id, &repo).map_err(|e| e.to_string())?;
        Ok(repo)
    })?;
    if clean != given && repo.state == "cloning" {
        secrets().insert((workspace_id.to_string(), key), given.to_string());
    }
    ensure(store, workspace_id)?;
    Ok(repo)
}

/// What removing a clone may have left in the workspace's folder for `key`: a folder no
/// row has, with a `.git` of its own whose remotes include `key`.
enum Left {
    /// A copy that holds work (`holds_work`): taken back as it is, its
    /// checkout finished if it was cut short, under its own name, with its
    /// other remotes.
    Finished {
        name: String,
        also: Vec<String>,
    },
    /// A copy cut short (a remote, no commit, nothing beside `.git`):
    /// nothing in it to keep.
    Unfinished(String),
    Nothing,
}

/// The copy of `key` removing it left in `root`; a finished one over one cut
/// short.
fn left_copy(store: &Store, workspace_id: &str, root: &Path, key: &str) -> Result<Left, String> {
    let Ok(entries) = std::fs::read_dir(root) else { return Ok(Left::Nothing) };
    let used: std::collections::HashSet<String> = store.with(|conn| {
        conn.prepare("SELECT name FROM placement_repos WHERE workspace_id = ?1")?
            .query_map(params![workspace_id], |row| row.get(0))?
            .collect()
    })?;
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        // A hidden one is a copy being made (`staging`), never a clone's.
        .filter(|name| !used.contains(name) && !name.starts_with('.'))
        .collect();
    names.sort();
    let mut unfinished = None;
    for name in names {
        let folder = root.join(&name);
        if std::fs::symlink_metadata(folder.join(".git")).is_err() {
            continue;
        }
        let mut keys = crate::repo_key::remotes(&folder);
        if let Some(at) = keys.iter().position(|other| other == key) {
            if !holds_work(&folder) {
                unfinished.get_or_insert(name);
                continue;
            }
            if let Err(why) = finish_checkout(&folder) {
                tracing::warn!(workspace_id, error = %crate::trace::error_text(&why), "placement.checkout_unfinished");
                continue;
            }
            keys.remove(at);
            return Ok(Left::Finished { name, also: keys });
        }
    }
    Ok(unfinished.map_or(Left::Nothing, Left::Unfinished))
}

/// A checkout taken back as it is: the credentials its `origin` may keep
/// (a clone made with a token in the address) taken out. `KEPT_CREDENTIALS`
/// when that failed.
fn clear_credentials(workspace_id: &str, folder: &Path) -> Option<String> {
    let origin = std::process::Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(["remote", "get-url", "origin"])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())?;
    let clean = without_credentials(&origin);
    if clean == origin {
        return None;
    }
    let why = forget_credentials(folder, &clean).err()?;
    tracing::warn!(workspace_id, error = %crate::trace::error_text(&redact(&why, Some(&origin))), "placement.credentials_kept");
    Some(KEPT_CREDENTIALS.into())
}

/// Whether `folder` may hold the user's work, so Crew never deletes it: a
/// commit (a clone that got that far), or anything beside `.git` (a clone of
/// an empty repository, with files written in it since). What is left is a
/// copy cut short, or an empty folder. Finder's `.DS_Store` is no work.
fn holds_work(folder: &Path) -> bool {
    if has_commit(folder) {
        return true;
    }
    std::fs::read_dir(folder)
        .is_ok_and(|entries| entries.flatten().any(|entry| !matches!(entry.file_name().to_str(), Some(".git" | ".DS_Store"))))
}

/// Finishes a checkout cut short: a clone stopped after it fetched (`HEAD`
/// is there) and before it wrote its index. Only the files missing are
/// written from `HEAD`; one that differs (half written, or edited by the
/// person since) is never written over: it goes to a stash, from where it
/// can be had back. Files `HEAD` doesn't have stay as they are. Nothing when
/// there is no commit, or the index is there.
fn finish_checkout(folder: &Path) -> Result<(), String> {
    if !has_commit(folder) {
        return Ok(());
    }
    let git = |args: &[&str]| -> Result<String, String> {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(folder)
            .args(["--literal-pathspecs", "-c", "user.name=Crew", "-c", "user.email=crew@localhost"])
            .args(args)
            .env("GIT_CEILING_DIRECTORIES", folder.parent().unwrap_or(folder))
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|e| format!("git: {e}"))?;
        // Untrimmed: a name in `-z` output may start or end with a space.
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    };
    let index = folder.join(git(&["rev-parse", "--git-path", "index"])?.trim_end_matches('\n'));
    if index.exists() {
        return Ok(());
    }
    let lock = index.with_file_name("index.lock");
    match std::fs::remove_file(&lock) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(format!("{}: {error}", lock.display())),
        _ => {}
    }
    git(&["read-tree", "HEAD"])?;
    // Without --force it writes only what is missing, and fails over each
    // file already there: what is left missing after it is what counts.
    let _ = git(&["checkout-index", "--all", "-q"]);
    if !git(&["ls-files", "--deleted"])?.trim().is_empty() {
        return Err("some files couldn’t be written".into());
    }
    let differ = git(&["diff", "--name-only", "-z"])?;
    let differ: Vec<&str> = differ.split('\0').filter(|name| !name.is_empty()).collect();
    if !differ.is_empty() {
        let mut stash = vec!["stash", "push", "-m", "Crew: changes found while finishing the copy", "--"];
        stash.extend(&differ);
        git(&stash)?;
    }
    tracing::info!(stashed = differ.len(), "placement.checkout_finished");
    Ok(())
}

/// Whether `folder` is a checkout with a commit: what a clone that finished
/// has. Its own, never that of a repository it sits in.
fn has_commit(folder: &Path) -> bool {
    std::process::Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(["rev-parse", "--verify", "--quiet", "HEAD"])
        .env("GIT_CEILING_DIRECTORIES", folder.parent().unwrap_or(folder))
        .stdin(std::process::Stdio::null())
        .output()
        .is_ok_and(|out| out.status.success())
}

/// The addresses with credentials the user gave, by workspace and key, for
/// the clone (and a retry) to use: never written anywhere, gone when crewd
/// stops, when the clone succeeds, or when the repo is removed.
fn secrets() -> std::sync::MutexGuard<'static, HashMap<(String, String), String>> {
    static SECRETS: OnceLock<Mutex<HashMap<(String, String), String>>> = OnceLock::new();
    SECRETS.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// An address without the name and password it may carry: `https://ghp_x@github.com/a/b`
/// is `https://github.com/a/b`. An ssh address keeps its user (`git@`, `ssh://git@`),
/// which is no secret, and loses a password if it has one.
pub fn without_credentials(url: &str) -> String {
    let url = url.trim();
    let Some((scheme, rest)) = url.split_once("://") else { return url.to_string() };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let Some((login, host)) = authority.rsplit_once('@') else { return url.to_string() };
    let ssh = scheme.eq_ignore_ascii_case("ssh") || scheme.to_ascii_lowercase().contains("ssh");
    match login.split_once(':').map_or(login, |(user, _)| user) {
        user if ssh && !user.is_empty() => format!("{scheme}://{user}@{host}{tail}"),
        _ => format!("{scheme}://{host}{tail}"),
    }
}

/// `text` (what git said) with any credentials in it taken out: those of
/// every address in it, and `given`'s own wherever they appear alone.
fn redact(text: &str, given: Option<&str>) -> String {
    static ADDRESS: OnceLock<regex::Regex> = OnceLock::new();
    let address = ADDRESS.get_or_init(|| regex::Regex::new(r"(?i)\b([a-z][a-z0-9+.-]*://)[^\s/@'\x22]+@").expect("pattern"));
    let mut out = address.replace_all(text, "$1").into_owned();
    if let Some(given) = given {
        if let Some((_, rest)) = given.split_once("://") {
            let authority = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
            if let Some((login, _)) = authority.rsplit_once('@') {
                for part in std::iter::once(login).chain(login.split(':')).filter(|part| part.len() >= 4) {
                    out = out.replace(part, "***");
                }
            }
        }
    }
    out
}

/// Clones a repo `add_clone` added, or one to try again, and says how it
/// went on its row: `ready`, or `no-access` with git's reason. An imported
/// one is copied from its folder instead (`copy_in`). Blocks for as
/// long as git does; never asks for a password (it would wait forever with
/// no one to answer). One taken out meanwhile is stopped, and says nothing of
/// another added since under the same key.
pub fn clone(store: &Store, workspace_id: &str, key: &str) -> Result<Repo, String> {
    const NOT_FOUND: &str = "Repository not found";
    let row = made_at(store, workspace_id, key)?;
    let repo = repos(store, workspace_id)?.into_iter().find(|repo| repo.key == key).ok_or(NOT_FOUND)?;
    if repo.origin == "imported" {
        return copy_in(store, workspace_id, repo);
    }
    let root = store.with(|conn| Ok(root_of(conn, workspace_id)))??;
    // It may have been joined into another while git works, or taken off this machine.
    let away = || crate::workspace::not_here_yet(store, &crate::central_join::here_of(store, workspace_id)).unwrap_or(false);
    let still = || {
        let now = made_at(store, &crate::central_join::here_of(store, workspace_id), key);
        now.map_or(true, |now| now.is_some() && now == row) && !away()
    };
    let clean = repo.url.clone().ok_or("This repository was not cloned by Crew")?;
    let secret = secrets().get(&(workspace_id.to_string(), key.to_string())).cloned();
    let url = secret.clone().unwrap_or_else(|| clean.clone());
    let dest = PathBuf::from(&repo.path);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    // From github.com with no credentials of its own: the person's signed-in
    // GitHub CLI gives them, for this clone and the fetches after it.
    let gh = if secret.is_none() && crate::github::is_github_https(&clean) { crate::github::ready() } else { None };
    // With its progress, which says it is still moving: one that stops for
    // `STALL` is stopped.
    let mut command = std::process::Command::new("git");
    command
        .args(gh.as_deref().map(crate::github::clone_config).into_iter().flatten())
        .args(["clone", "--quiet", "--progress", "--", &url])
        .arg(&dest)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=20")
        .env("GCM_INTERACTIVE", "never")
        .stdin(std::process::Stdio::null());
    if !still() {
        return Err(NOT_FOUND.into());
    }
    let (state, mut error) = match run_watched(command, STALL, &still) {
        Ok((Some(true), _)) => ("ready", None),
        Ok((None, _)) => {
            tracing::warn!(workspace_id, "placement.clone_stalled");
            ("no-access", Some(STALLED.to_string()))
        }
        // It is begun again if the workspace comes back.
        Ok((Some(false), _)) if away() => ("no-access", Some(INTERRUPTED.to_string())),
        Ok((Some(false), said)) => {
            // All of it: the useful line is not always the last one (ssh says
            // "Permission denied" first, then git adds a generic paragraph).
            let text = redact(without_progress(&said).trim(), secret.as_deref());
            let text: String = text.chars().take(2000).collect();
            ("no-access", Some(if text.is_empty() { "git clone failed".to_string() } else { text }))
        }
        Err(error) => ("no-access", Some(format!("git: {error}"))),
    };
    if state == "ready" && secret.is_some() {
        // The credentials were for this clone: the checkout keeps the address without them.
        if let Err(why) = forget_credentials(&dest, &clean) {
            tracing::warn!(workspace_id, error = %crate::trace::error_text(&redact(&why, secret.as_deref())), "placement.credentials_kept");
            error = Some(KEPT_CREDENTIALS.into());
        }
        if still() {
            secrets().remove(&(workspace_id.to_string(), key.to_string()));
        }
    }
    if let (true, Some(gh)) = (state == "ready", gh.as_deref()) {
        if let Err(why) = crate::github::keep_helper(&dest, gh) {
            tracing::warn!(workspace_id, error = %crate::trace::error_text(&why), "placement.gh_helper_not_kept");
        }
    }
    let also: Vec<String> = if state == "ready" {
        crate::repo_key::remotes(&dest).into_iter().filter(|other| other != key).collect()
    } else {
        Vec::new()
    };
    let workspace_id = crate::central_join::here_of(store, workspace_id);
    let workspace_id = workspace_id.as_str();
    let said = store.with(|conn| {
        conn.execute(
            "UPDATE placement_repos SET state = ?3, error = ?4, also = ?5, checked_at = ?6
             WHERE workspace_id = ?1 AND key = ?2 AND created_at = ?7",
            params![
                workspace_id,
                key,
                state,
                error,
                serde_json::to_string(&also).unwrap_or_else(|_| "[]".into()),
                now_millis(),
                row
            ],
        )
    })?;
    if said == 0 {
        clear_partial(store, &root, &dest)?;
        return Err(NOT_FOUND.into());
    }
    tracing::info!(workspace_id, state, "placement.cloned");
    store.workspace_changed(workspace_id);
    repos(store, workspace_id)?.into_iter().find(|repo| repo.key == key).ok_or_else(|| "Repository not found".into())
}

/// When the row of `key` was made: which one it is, of two under one key.
fn made_at(store: &Store, workspace_id: &str, key: &str) -> Result<Option<i64>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT created_at FROM placement_repos WHERE workspace_id = ?1 AND key = ?2")?
            .query_row(params![workspace_id, key], |row| row.get(0))
            .optional()
    })
}

/// What a clone taken out left in `folder`, unless it may hold work or
/// another repository is to go there.
fn clear_partial(store: &Store, root: &Path, folder: &Path) -> Result<(), String> {
    let _one = one_at_a_time();
    let taken = store
        .with(|conn| conn.prepare_cached("SELECT 1 FROM placement_repos WHERE path = ?1")?.exists([folder.to_string_lossy()]))?;
    if taken || !is_ours(root, folder) || std::fs::symlink_metadata(folder).is_err() || holds_work(folder) {
        return Ok(());
    }
    if let Err(error) = std::fs::remove_dir_all(folder) {
        tracing::warn!(error = %crate::trace::error_text(&error.to_string()), "placement.leftover_kept");
    }
    Ok(())
}

/// Held by whoever adds repositories to a workspace or takes them out, over
/// all it does: the folder one leaves while its git is stopped may be the one
/// the next goes in, and what the list says of it is written apart from its row.
pub(crate) fn one_at_a_time() -> std::sync::MutexGuard<'static, ()> {
    static HANDS: Mutex<()> = Mutex::new(());
    HANDS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// `error` of a ready clone whose checkout still has the credentials it was
/// cloned with in its `origin`: taking them out failed.
pub const KEPT_CREDENTIALS: &str = "kept-credentials";

/// How long a copy may go with git saying nothing (its progress, or the
/// server's) before Crew stops it: a connection that hangs, not one that is
/// slow. A total time would cut a big copy on a slow connection short.
const STALL: std::time::Duration = std::time::Duration::from_secs(180);

/// `error` of a copy Crew stopped because it stopped moving (`STALL`).
pub const STALLED: &str = "stalled";

/// Runs `command`, stopping it (and what it started) when it writes nothing
/// to stderr for `stall`. How it ended, `None` when stopped, and the last of
/// what it wrote there.
///
/// It is stopped too when it is no longer `wanted` right after it starts: until
/// then, who looks for it to stop it finds nothing (`stop_clones_into`).
fn run_watched(
    mut command: std::process::Command,
    stall: std::time::Duration,
    wanted: &dyn Fn() -> bool,
) -> std::io::Result<(Option<bool>, String)> {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    const KEPT: usize = 64 * 1024;
    let mut child = command.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped()).process_group(0).spawn()?;
    let mut pipe = child.stderr.take().ok_or_else(|| std::io::Error::other("no stderr"))?;
    let heard = std::sync::Arc::new(Mutex::new(std::time::Instant::now()));
    let reader = {
        let heard = heard.clone();
        std::thread::spawn(move || {
            let (mut said, mut chunk) = (Vec::new(), [0u8; 4096]);
            while let Ok(read @ 1..) = pipe.read(&mut chunk) {
                said.extend_from_slice(&chunk[..read]);
                if said.len() > KEPT * 2 {
                    said.drain(..said.len() - KEPT);
                }
                *heard.lock().unwrap_or_else(|e| e.into_inner()) = std::time::Instant::now();
            }
            said
        })
    };
    let unwanted = !wanted();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status.success()),
            Ok(None) if !unwanted && heard.lock().unwrap_or_else(|e| e.into_inner()).elapsed() < stall => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            _ => {
                crate::child_stop::stop(&mut child, std::time::Duration::ZERO);
                break None;
            }
        }
    };
    let said = reader.join().unwrap_or_default();
    Ok((ended, String::from_utf8_lossy(&said).into_owned()))
}

/// What git said, without its progress (`--progress`): the lines it
/// rewrites in place, and those it ends them with.
fn without_progress(text: &str) -> String {
    static PROGRESS: OnceLock<regex::Regex> = OnceLock::new();
    let progress = PROGRESS.get_or_init(|| {
        regex::Regex::new(
            r"^(?:remote: *)?(?:Enumerating objects|Counting objects|Compressing objects|Total \d|Receiving objects|Resolving deltas|Updating files|Checking out files|Unpacking objects|Checking connectivity|Filtering content|$)",
        )
        .expect("pattern")
    });
    text.split(['\r', '\n'])
        .map(str::trim_end)
        .filter(|line| !progress.is_match(line.trim_start()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Writes Crew's GitHub CLI helper again into each ready clone of github.com
/// that keeps it for another path (GitHub CLI moved, or was installed again
/// elsewhere): all workspaces', or `workspace_id`'s. Nothing when GitHub CLI
/// isn't ready. How many were written.
pub fn renew_helpers(store: &Store, workspace_id: Option<&str>) -> Result<usize, String> {
    let rows: Vec<(String, String, Option<String>)> = store.with(|conn| {
        conn.prepare(
            "SELECT workspace_id, path, url FROM placement_repos
             WHERE origin = 'cloned' AND state = 'ready' AND (?1 IS NULL OR workspace_id = ?1)",
        )?
        .query_map(params![workspace_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect()
    })?;
    let rows: Vec<_> =
        rows.into_iter().filter(|(_, _, url)| url.as_deref().is_some_and(crate::github::is_github_https)).collect();
    // The file their helper runs, there even while GitHub CLI isn't, so git
    // says why it can't sign in.
    if !rows.is_empty() {
        if let Err(why) = crate::github::write_helper_file() {
            tracing::warn!(error = %crate::trace::error_text(&why), "placement.gh_helper_file_not_written");
        }
    }
    let Some(gh) = (if rows.is_empty() { None } else { crate::github::ready() }) else { return Ok(0) };
    let mut renewed = 0;
    for (workspace, path, _) in rows {
        match crate::github::renew_helper(Path::new(&path), &gh) {
            Ok(true) => renewed += 1,
            Ok(false) => {}
            Err(why) => {
                tracing::warn!(workspace_id = %workspace, error = %crate::trace::error_text(&why), "placement.gh_helper_not_kept")
            }
        }
    }
    if renewed > 0 {
        tracing::info!(renewed, "placement.gh_helper_renewed");
    }
    Ok(renewed)
}

/// `renew_helpers` for all workspaces, the first time and then only when the
/// GitHub CLI found ready is another than last time (it moved, or came
/// back), not on every look at GitHub. Whether it ran.
pub fn renew_helpers_if_moved(store: &Store) -> bool {
    static LAST: Mutex<Option<Option<PathBuf>>> = Mutex::new(None);
    if_moved(&LAST, crate::github::ready(), || renew_helpers(store, None))
}

/// `renew` unless `now` is the path `last` ran for; a run that failed is
/// tried again next time.
fn if_moved(last: &Mutex<Option<Option<PathBuf>>>, now: Option<PathBuf>, renew: impl FnOnce() -> Result<usize, String>) -> bool {
    let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_ref() == Some(&now) {
        return false;
    }
    match renew() {
        Ok(_) => *last = Some(now),
        Err(error) => tracing::warn!(error = %crate::trace::error_text(&error), "placement.renew_helpers_failed"),
    }
    true
}

/// `renew_helpers` for the one clone at `folder`, from `url`: a copy taken
/// back keeps the helper it was cloned with.
fn renew_helper(workspace_id: &str, folder: &Path, url: Option<&str>) {
    if !url.is_some_and(crate::github::is_github_https) {
        return;
    }
    let Some(gh) = crate::github::ready() else { return };
    if let Err(why) = crate::github::renew_helper(folder, &gh) {
        tracing::warn!(workspace_id, error = %crate::trace::error_text(&why), "placement.gh_helper_not_kept");
    }
}

/// Points `dest`'s `origin` at `clean`, the address without credentials, and
/// checks that it took.
fn forget_credentials(dest: &Path, clean: &str) -> Result<(), String> {
    let git = |args: &[&str]| {
        std::process::Command::new("git").arg("-C").arg(dest).args(args).stdin(std::process::Stdio::null()).output()
    };
    let set = git(&["remote", "set-url", "origin", clean]).map_err(|e| format!("git: {e}"))?;
    if !set.status.success() {
        return Err(String::from_utf8_lossy(&set.stderr).trim().to_string());
    }
    let now = git(&["remote", "get-url", "origin"]).map_err(|e| format!("git: {e}"))?;
    match String::from_utf8_lossy(&now.stdout).trim() {
        url if url == clean => Ok(()),
        _ => Err("origin still has another address".into()),
    }
}

/// Marks a failed clone to be tried again, after removing what it left. Only
/// a folder Crew clones into is removed, and never one that
/// may hold work (`holds_work`: a commit, or anything beside `.git`): a copy
/// whose folder came back (a disk plugged in again, put back from the Trash)
/// is taken back as it is, `ready`. An imported copy is made again from its
/// folder unless it is there: it only ever takes its name whole.
///
/// Taking the row to `cloning` is one conditional write, so two asks at once
/// (two windows, a double click) start one clone. A `git clone` into the same
/// folder that outlived the crewd that started it is stopped first, so the
/// folder is not removed under it.
pub fn retry(store: &Store, workspace_id: &str, key: &str) -> Result<Repo, String> {
    let repo = repos(store, workspace_id)?.into_iter().find(|repo| repo.key == key).ok_or("Repository not found")?;
    let root = store.with(|conn| Ok(root_of(conn, workspace_id)))?.map_err(|e: String| e)?;
    let claimed = store.with(|conn| {
        conn.execute(
            "UPDATE placement_repos SET state = 'cloning', error = NULL
             WHERE workspace_id = ?1 AND key = ?2 AND origin IN ('cloned', 'imported') AND state IN ('no-access', 'missing')",
            params![workspace_id, key],
        )
    })?;
    if claimed == 0 {
        return Err("Only a copy that failed or went missing can be tried again".into());
    }
    let folder = PathBuf::from(&repo.path);
    if repo.origin == "imported" {
        // It was there, and it is back: as `ensure_all` finds it. One that
        // never was is copied, and the folder in its place is not taken for it.
        if repo.state == "missing" && folder.is_dir() {
            let other = holds_another(store, workspace_id, key, &folder)?;
            let (state, error) = if other { ("missing", Some(OTHER_REPOSITORY)) } else { ("ready", None) };
            store.with(|conn| {
                conn.execute(
                    "UPDATE placement_repos SET state = ?3, error = ?4, checked_at = ?5
                     WHERE workspace_id = ?1 AND key = ?2 AND state = 'cloning'",
                    params![workspace_id, key, state, error, now_millis()],
                )
            })?;
            store.workspace_changed(workspace_id);
            return Ok(Repo { state: state.into(), error: error.map(str::to_string), ..repo });
        }
        return Ok(Repo { state: "cloning".into(), error: None, ..repo });
    }
    let ours = is_ours(&root, &folder);
    if ours {
        stop_clones_into(&folder);
    }
    if holds_work(&folder) {
        return take_back(store, workspace_id, repo, &folder);
    }
    if ours && std::fs::symlink_metadata(&folder).is_ok() {
        if let Err(error) = std::fs::remove_dir_all(&folder) {
            let why = format!("Crew couldn’t clear what the last copy left in {}: {error}", folder.display());
            store.with(|conn| {
                conn.execute(
                    "UPDATE placement_repos SET state = 'no-access', error = ?3, checked_at = ?4
                     WHERE workspace_id = ?1 AND key = ?2 AND state = 'cloning'",
                    params![workspace_id, key, why, now_millis()],
                )
            })?;
            store.workspace_changed(workspace_id);
            return Err(why);
        }
    }
    Ok(Repo { state: "cloning".into(), error: None, ..repo })
}

/// `error` of a `missing` clone whose folder came back holding another
/// repository: it is left as it is, and not taken back.
pub const OTHER_REPOSITORY: &str = "other-repository";

/// A clone `retry` claimed whose folder holds work (`holds_work`): `ready`
/// again, as it is, its checkout finished if it was cut short, without any
/// credentials its `origin` kept. Only if it is a checkout of this
/// repository: a folder holding another one stays `missing`, untouched.
fn take_back(store: &Store, workspace_id: &str, repo: Repo, folder: &Path) -> Result<Repo, String> {
    let settle = |state: &str, error: Option<String>, also: &[String]| {
        store.with(|conn| {
            conn.execute(
                "UPDATE placement_repos SET state = ?3, error = ?4, also = ?5, checked_at = ?6
                 WHERE workspace_id = ?1 AND key = ?2 AND state = 'cloning'",
                params![
                    workspace_id,
                    repo.key,
                    state,
                    error,
                    serde_json::to_string(also).unwrap_or_else(|_| "[]".into()),
                    now_millis()
                ],
            )
        })
    };
    let mut also = crate::repo_key::remotes(folder);
    let Some(at) = also.iter().position(|other| *other == repo.key) else {
        settle("missing", Some(OTHER_REPOSITORY.into()), &repo.also)?;
        tracing::warn!(workspace_id, "placement.other_repository");
        return Ok(Repo { state: "missing".into(), error: Some(OTHER_REPOSITORY.into()), ..repo });
    };
    also.remove(at);
    if let Err(why) = finish_checkout(folder) {
        let why = format!("Crew couldn’t finish the copy in {}: {why}", folder.display());
        settle("no-access", Some(why.clone()), &repo.also)?;
        return Err(why);
    }
    let error = clear_credentials(workspace_id, folder);
    renew_helper(workspace_id, folder, repo.url.as_deref());
    settle("ready", error.clone(), &also)?;
    secrets().remove(&(workspace_id.to_string(), repo.key.clone()));
    tracing::info!(workspace_id, "placement.taken_back");
    Ok(Repo { state: "ready".into(), error, also, ..repo })
}

/// The clones under way of a workspace that is going, for `stop_clones` once
/// its rows are gone: one about to start then doesn't.
pub(crate) fn clones_of(store: &Store, workspace_id: &str) -> Result<Vec<Repo>, String> {
    let mut under_way = repos(store, workspace_id)?;
    under_way.retain(|repo| repo.state == "cloning" && repo.origin == "cloned");
    Ok(under_way)
}

pub(crate) fn stop_clones(under_way: &[Repo]) {
    under_way.iter().for_each(|repo| stop_clones_into(Path::new(&repo.path)));
}

/// Stops a `git clone` still writing into `dest`: one a crewd that stopped
/// mid-copy started (a child outlives its parent), found by its command line,
/// which ends in `dest`, and with it what it started (`git-remote-https`,
/// `ssh`, `index-pack`), whose command lines don't name `dest`. Each is
/// signalled and checked on its own; one still there after a few seconds is
/// killed, only if it is still the same process: same start time and command
/// line, and the same parent or none left (one whose parent exited goes to
/// launchd). One that is gone but not yet reaped (a zombie) counts as gone.
fn stop_clones_into(dest: &Path) {
    let dest = dest.to_string_lossy().into_owned();
    let table = processes();
    let mut doomed: Vec<&Process> = table
        .iter()
        .filter(|one| {
            let command = one.command.trim_end();
            command.contains("git")
                && ((command.contains(" clone ") && command.ends_with(dest.as_str()))
                    || command.contains(&format!(" -C {dest} ")))
        })
        .collect();
    if doomed.is_empty() {
        return;
    }
    let mut at = 0;
    while at < doomed.len() {
        let parent = doomed[at].pid;
        for one in &table {
            if one.ppid == parent && !doomed.iter().any(|other| other.pid == one.pid) {
                doomed.push(one);
            }
        }
        at += 1;
    }
    tracing::warn!(count = doomed.len(), "placement.orphan_clone_stopped");
    for one in &doomed {
        // SAFETY: kill(2) on a pid just listed; no memory is involved.
        unsafe { libc::kill(one.pid, libc::SIGTERM) };
    }
    for _ in 0..50 {
        if still_running(&doomed).is_empty() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    for pid in still_running(&doomed) {
        // SAFETY: as above; `still_running` checked it is the same process.
        unsafe { libc::kill(pid, libc::SIGKILL) };
    }
}

/// A process as `ps` lists it.
struct Process {
    pid: i32,
    ppid: i32,
    /// Exited, waiting for its parent to reap it: no longer running.
    zombie: bool,
    /// When it started, as `ps` says it: with the pid, which process this is.
    started: String,
    command: String,
}

impl Process {
    /// Whether `now` is this same process, still running: a pid reused by
    /// another is not.
    fn same_as(&self, now: &Process) -> bool {
        now.pid == self.pid
            && !now.zombie
            && now.started == self.started
            && now.command == self.command
            && (now.ppid == self.ppid || now.ppid == 1)
    }
}

/// Every process on the machine, from `ps`; none when it can't be run.
fn processes() -> Vec<Process> {
    let Ok(out) =
        std::process::Command::new("ps").args(["-axo", "pid=,ppid=,stat=,lstart=,command="]).env("LC_ALL", "C").output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?.parse().ok()?;
            let ppid = fields.next()?.parse().ok()?;
            let stat = fields.next()?;
            // `Wed Dec  9 12:49:06 2026`: five words in the C locale.
            let started = fields.by_ref().take(5).collect::<Vec<_>>().join(" ");
            let command = fields.collect::<Vec<_>>().join(" ");
            Some(Process { pid, ppid, zombie: stat.starts_with('Z'), started, command })
        })
        .collect()
}

/// The pids of those of `listed` still running as the same process, each
/// checked on its own.
fn still_running(listed: &[&Process]) -> Vec<i32> {
    let table = processes();
    listed.iter().filter(|one| table.iter().any(|now| one.same_as(now))).map(|one| one.pid).collect()
}

/// A clone can be stopped. A copy of a folder, from an earlier build, can't.
pub(crate) fn may_remove(repo: &Repo) -> Result<(), String> {
    if repo.state == "cloning" && repo.origin != "cloned" {
        return Err("Wait for the copy to finish first".into());
    }
    Ok(())
}

/// Takes a repo out of the workspace: its row, and its link. The
/// folder stays: a linked one is the user's, and a clone or an imported copy
/// may hold work. A clone still under way is stopped. A
/// copy that never finished and holds no work (`holds_work`: no commit, and
/// nothing beside `.git`) goes too, its folder being Crew's own, after any
/// `git clone` still writing in it. One that may hold work stays whatever
/// its state says (a `missing` one whose folder came back).
pub fn remove(store: &Store, workspace_id: &str, key: &str) -> Result<(), String> {
    let repo = repos(store, workspace_id)?.into_iter().find(|repo| repo.key == key).ok_or("Repository not found")?;
    may_remove(&repo)?;
    if let Ok(root) = store.with(|conn| Ok(root_of(conn, workspace_id)))? {
        // One left in an earlier build's `repos/` has a link too (`ensure`).
        if linked_at(&root, &repo).is_ok() {
            let _ = std::fs::remove_file(root.join(&repo.name));
        }
    }
    let gone = store.with(|conn| {
        conn.execute(
            "DELETE FROM placement_repos WHERE workspace_id = ?1 AND key = ?2 AND (state <> 'cloning' OR origin = 'cloned')",
            params![workspace_id, key],
        )
    })?;
    if gone == 0 {
        return Err("Wait for the copy to finish first".into());
    }
    secrets().remove(&(workspace_id.to_string(), key.to_string()));
    store.with(|conn| write_state(conn, &copy_key(workspace_id, key), None))?;
    if repo.origin == "imported" && repo.state != "ready" {
        // Its copy never took its name: only what a copy cut short left.
        if let Err(why) = clear_staging(&staging(Path::new(&repo.path))) {
            tracing::warn!(workspace_id, error = %crate::trace::error_text(&why), "placement.leftover_kept");
        }
    }
    if repo.origin == "cloned" && repo.state != "ready" {
        if let Ok(root) = store.with(|conn| Ok(root_of(conn, workspace_id)))? {
            let partial = PathBuf::from(&repo.path);
            if is_ours(&root, &partial) {
                stop_clones_into(&partial);
                if std::fs::symlink_metadata(&partial).is_ok() && !holds_work(&partial) {
                    if let Err(error) = std::fs::remove_dir_all(&partial) {
                        tracing::warn!(workspace_id, error = %crate::trace::error_text(&error.to_string()), "placement.leftover_kept");
                        store.workspace_changed(workspace_id);
                        return Err(format!(
                            "It’s out of the workspace, but Crew couldn’t delete what the unfinished copy left in {}: {error}",
                            partial.display()
                        ));
                    }
                }
            }
        }
    }
    Ok(())
}

/// Makes the workspace's root, and in it a link to each folder it links to,
/// where they are missing. Never anything inside a linked folder.
pub fn ensure(store: &Store, workspace_id: &str) -> Result<(), String> {
    let (root, repos) =
        match store.with(|conn| Ok(root_of(conn, workspace_id).map(|root| (root, repos_in(conn, workspace_id)))))? {
            Ok((root, repos)) => (root, repos.map_err(|e| e.to_string())?),
            Err(_) => return Ok(()),
        };
    std::fs::create_dir_all(&root).map_err(|e| format!("{}: {e}", root.display()))?;
    let (copies, links): (Vec<Repo>, Vec<Repo>) =
        repos.into_iter().partition(|repo| matches!(repo.origin.as_str(), "cloned" | "imported"));
    // One an earlier build made in `repos/`, still in use there (`flat`), is seen in the root all the same.
    for repo in copies.iter().filter(|repo| Path::new(&repo.path).parent() == Some(old_repos(&root).as_path())) {
        let link = root.join(&repo.name);
        if Path::new(&repo.path).is_dir() && std::fs::symlink_metadata(&link).is_err() {
            if let Err(error) = std::os::unix::fs::symlink(&repo.path, &link) {
                tracing::warn!(link = %link.display(), error = %crate::trace::error_text(&error.to_string()), "placement.link_failed");
            }
        }
    }
    for mut repo in links {
        let link = root.join(&repo.name);
        if let Some(why) = overlap(Path::new(&repo.path), &root) {
            // A link made before this was checked (the migration, a workspace opened on `~`) goes.
            if std::fs::symlink_metadata(&link).is_ok_and(|meta| meta.file_type().is_symlink()) {
                let _ = std::fs::remove_file(&link);
            }
            if repo.state != "overlap" {
                store.with(|conn| {
                    conn.execute(
                        "UPDATE placement_repos SET state = 'overlap', error = ?3, checked_at = ?4 WHERE workspace_id = ?1 AND key = ?2",
                        params![workspace_id, repo.key, why, now_millis()],
                    )
                })?;
            }
            continue;
        }
        if linked_at(&root, &repo).is_ok() {
            continue;
        }
        if std::fs::symlink_metadata(&link).is_ok() {
            // Something else has its name, and may be the person's work: the link takes another one.
            repo.name = store.with(|conn| {
                let name = free_name(conn, workspace_id, &root, &repo.name)?;
                conn.execute(
                    "UPDATE placement_repos SET name = ?3 WHERE workspace_id = ?1 AND key = ?2",
                    params![workspace_id, repo.key, name],
                )?;
                Ok(name)
            })?;
        }
        let link = root.join(&repo.name);
        if let Err(error) = std::os::unix::fs::symlink(&repo.path, &link) {
            tracing::warn!(link = %link.display(), error = %crate::trace::error_text(&error.to_string()), "placement.link_failed");
        }
    }
    Ok(())
}

/// Whether `repo`, a folder of the user's, has its link in the workspace's folder, or why not.
fn linked_at(root: &Path, repo: &Repo) -> Result<(), String> {
    let link = root.join(&repo.name);
    match std::fs::read_link(&link) {
        Ok(target) if target == Path::new(&repo.path) => Ok(()),
        _ => Err(format!("Crew couldn’t link the folder in {}", link.display())),
    }
}

/// The repository whose branches a workspace had when it still started in a
/// folder of the user's, by its key: they stay its branches with others beside
/// it (`workspace::base_of`).
const BRANCH_REPO_KEY: &str = "branch_repo:";

/// The key of the repository `workspace_id`'s branches come from, of several.
pub(crate) fn branch_repo(conn: &Connection, workspace_id: &str) -> rusqlite::Result<Option<String>> {
    read_state(conn, &format!("{BRANCH_REPO_KEY}{workspace_id}"))
}

pub(crate) fn set_branch_repo(conn: &Connection, workspace_id: &str, key: Option<&str>) -> rusqlite::Result<()> {
    write_state(conn, &format!("{BRANCH_REPO_KEY}{workspace_id}"), key)
}

/// Forgets what is kept of a workspace outside its rows.
pub(crate) fn forget(conn: &Connection, workspace_id: &str) -> rusqlite::Result<()> {
    flat::forget(conn, workspace_id)?;
    set_branch_repo(conn, workspace_id, None)
}

/// At startup: a workspace opened on a folder of the user's, from before every
/// workspace worked in its own folder, starts in its own from now on, with the
/// one it had linked in it. Nothing is copied, and nothing in that folder
/// changes. One that can't (no room for its folder, say) stays as it was, and
/// the next start tries again. How many moved.
pub fn start_in_own_folders(store: &Store) -> Result<usize, String> {
    let rows: Vec<(String, String, String)> = store.with(|conn| {
        conn.prepare("SELECT id, path, root FROM workspaces WHERE path <> '' AND COALESCE(root, '') <> '' AND path <> root")?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect()
    })?;
    let mut moved = 0;
    for (id, path, root) in rows {
        match start_in_own_folder(store, &id, &path, Path::new(&root)) {
            Ok(()) => {
                moved += 1;
                tracing::info!(workspace_id = %id, "placement.starts_in_own_folder");
                store.workspace_changed(&id);
            }
            Err(why) => {
                tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&why), "placement.not_in_own_folder")
            }
        }
    }
    Ok(moved)
}

/// Whether a linked folder has been away since Crew first had it: it may be a
/// repository, and is a plain folder only until it is back (`links`).
fn never_seen(repo: &Repo) -> bool {
    repo.origin == "folder" && repo.state == "missing"
}

/// The folder and the link are made first, and the row says it last, in one
/// write: stopped anywhere before it, the workspace is as it was.
fn start_in_own_folder(store: &Store, workspace_id: &str, path: &str, root: &Path) -> Result<(), String> {
    let old = || Ok::<_, String>(repos(store, workspace_id)?.into_iter().find(|repo| repo.path == path));
    if links::is_there(Path::new(path)).is_none() {
        return Err(format!("{path}: its disk doesn't answer"));
    }
    // One that wasn't there the last time, and may be now: it is not known what it is until it is seen.
    if let Some(unseen) = old()?.filter(never_seen) {
        store.with(|conn| set_branch_repo(conn, workspace_id, Some(&unseen.key)))?;
        look_again(store, Some(workspace_id))?;
    }
    if old()?.is_none() {
        let node = store.with_tx(|conn| node_id(conn).map_err(|e| e.to_string()))?;
        let described = describe(Path::new(path), &node);
        store.with(|conn| {
            // The repository may be in the workspace already, as a clone: the folder is then one more.
            let keys: Vec<&str> = std::iter::once(&described.0).chain(&described.1).map(String::as_str).collect();
            let described = match already_in(conn, workspace_id, &keys, None)? {
                Some(_) => (crate::repo_key::local(&node), Vec::new(), "local", described.3),
                None => described,
            };
            insert_described(conn, workspace_id, Path::new(path), described, root)
        })?;
    }
    ensure(store, workspace_id)?;
    let repo = old()?.ok_or("Its folder is no longer in the workspace")?;
    if repo.state != "overlap" {
        linked_at(root, &repo)?;
    }
    if !root.is_dir() {
        return Err(format!("{}: not a folder", root.display()));
    }
    store.with_tx(|conn| {
        let write = || -> rusqlite::Result<()> {
            // A conversation is kept by folder: the ones there are go on where they were. A bot's too,
            // until its next one (`TurnHost::bot_episode_start`).
            conn.execute(
                "UPDATE sessions SET cwd = ?2 WHERE workspace_id = ?1 AND COALESCE(cwd, '') = ''",
                params![workspace_id, path],
            )?;
            if repo.origin == "folder" && !never_seen(&repo) {
                // With no repository to run in, its processes would start in the workspace's folder.
                crate::process::pin_cwds(conn, workspace_id, path)?;
                set_branch_repo(conn, workspace_id, None)?;
            } else {
                set_branch_repo(conn, workspace_id, Some(&repo.key))?;
            }
            conn.execute("UPDATE workspaces SET path = root WHERE id = ?1 AND path = ?2", params![workspace_id, path]).map(drop)
        };
        write().map_err(|e| e.to_string())
    })
}

/// A folder of the user's a workspace works with, which its agents must be let into: they start beside it.
#[derive(Clone, Debug, PartialEq)]
pub struct Linked {
    /// Its link's name in the workspace's folder; none for one that holds the workspace's own folder, which has no link.
    pub name: Option<String>,
    pub path: String,
}

/// The folders of the user's a workspace that starts in its own folder works with.
pub fn linked_folders(conn: &Connection, workspace_id: &str) -> rusqlite::Result<Vec<Linked>> {
    conn.prepare_cached(
        "SELECT r.name, r.path, r.state FROM placement_repos r JOIN workspaces w ON w.id = r.workspace_id
         WHERE r.workspace_id = ?1 AND w.path = w.root AND r.origin IN ('linked', 'local', 'folder')
           AND (r.state = 'ready' OR (r.state = 'overlap' AND r.error = 'holds'))
         ORDER BY r.created_at ASC, r.rowid ASC",
    )?
    .query_map(params![workspace_id], |row| {
        let linked = row.get::<_, String>(2)? == "ready";
        Ok(Linked { name: linked.then(|| row.get(0)).transpose()?, path: row.get(1)? })
    })?
    .collect()
}

/// At startup, before crewd takes any request: a clone that was still
/// running when crewd stopped, marked as failed, to try again. One write, so
/// crewd waits for it; a retry that came first would find it `cloning`, and
/// this, run later, would mark a new clone as cut short.
///
/// A copy cut short leaves only its staging folder, which goes. One that was
/// whole, and only its row didn't say so yet, is taken as it is
/// (`finished_copy`). A linked folder an earlier build was copying in stays
/// the link it was.
pub fn settle_interrupted(store: &Store) -> Result<usize, String> {
    let copies: Vec<(String, String, Repo)> = store.with(|conn| {
        conn.prepare(
            "SELECT r.key, r.also, r.name, r.path, r.origin, r.state, r.url, r.error, r.workspace_id, w.root
             FROM placement_repos r JOIN workspaces w ON w.id = r.workspace_id
             WHERE r.state = 'cloning' AND r.origin <> 'cloned' AND COALESCE(w.root, '') <> ''",
        )?
        .query_map([], |row| Ok((row.get(8)?, row.get(9)?, row_to_repo(row)?)))?
        .collect()
    })?;
    for (workspace_id, root, repo) in copies {
        // A link's was being made where that build kept them.
        let dest =
            if repo.origin == "imported" { PathBuf::from(&repo.path) } else { old_repos(Path::new(&root)).join(&repo.name) };
        let source = PathBuf::from(repo.url.clone().unwrap_or_default());
        let settled = if repo.origin == "imported" && finished_copy(store, &workspace_id, &repo.key, &source, &dest)? {
            imported(store, &workspace_id, &repo, &dest)
        } else {
            clear_staging(&staging(&dest))
        };
        if let Err(why) = settled {
            tracing::warn!(error = %crate::trace::error_text(&why), "placement.copy_unsettled");
        }
    }
    store.with(|conn| {
        let linked = conn.execute(
            "UPDATE placement_repos SET state = 'ready', error = NULL
             WHERE origin IN ('linked', 'local', 'folder') AND (state = 'cloning' OR (state = 'ready' AND error IS NOT NULL))",
            [],
        )?;
        let copies = conn.execute(
            "UPDATE placement_repos SET state = 'no-access', error = ?1 WHERE state = 'cloning'",
            params![INTERRUPTED],
        )?;
        Ok(linked + copies)
    })
}

/// `error` of a copy that crewd stopping cut short.
pub const INTERRUPTED: &str = "The copy was interrupted";

/// At startup, after `settle_interrupted` and while crewd already answers:
/// every workspace's root made, and a repo whose folder went away (a link's,
/// or a clone's) marked `missing` (and `ready` again once it is back). A link
/// is also known by the remotes it has now: the folder is the user's. It
/// never touches a clone in `cloning`, so it can't race one a request started.
pub fn ensure_all(store: &Store) -> Result<(), String> {
    links::look_at_all(store)?;
    settle_copies(store, None)?;
    let ids: Vec<String> =
        store.with(|conn| conn.prepare("SELECT id FROM workspaces")?.query_map([], |row| row.get(0))?.collect())?;
    for id in ids {
        if let Err(error) = ensure(store, &id) {
            tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&error), "placement.ensure_failed");
        }
    }
    Ok(())
}

/// The workspace's own folder made again when someone deleted it, with the
/// links it had. The copies that were in it are gone, and say so.
pub fn restore(store: &Store, workspace_id: &str) -> Result<(), String> {
    ensure(store, workspace_id)?;
    settle_copies(store, Some(workspace_id))?;
    store.workspace_changed(workspace_id);
    Ok(())
}

fn settle_copies(store: &Store, workspace: Option<&str>) -> Result<(), String> {
    let rows: Vec<(String, String, String, String)> = store.with(|conn| {
        conn.prepare(
            "SELECT workspace_id, key, path, state FROM placement_repos
             WHERE state IN ('ready', 'missing') AND origin IN ('cloned', 'imported') AND (?1 IS NULL OR workspace_id = ?1)",
        )?
        .query_map(params![workspace], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))?
        .collect()
    })?;
    for (workspace, key, path, state) in rows {
        settle_folder(store, &workspace, &key, &path, &state)?;
    }
    Ok(())
}

/// A copy `ensure_all` read as `state` at `path`, marked `ready` when its
/// folder is there and holds it, `missing` when the folder is gone or holds
/// another repository (`OTHER_REPOSITORY`, as `take_back` says it). Only
/// while its row still says what was read: a retry, a removal or a new path
/// since then wins.
fn settle_folder(store: &Store, workspace_id: &str, key: &str, path: &str, state: &str) -> Result<(), String> {
    let folder = Path::new(path);
    let there = folder.is_dir();
    let other = there && holds_another(store, workspace_id, key, folder)?;
    let now = if there && !other { "ready" } else { "missing" };
    store.with(|conn| {
        conn.execute(
            "UPDATE placement_repos SET state = ?3, checked_at = ?4,
                 error = CASE WHEN ?7 THEN ?8 WHEN error IS ?8 THEN NULL ELSE error END
             WHERE workspace_id = ?1 AND key = ?2 AND state = ?5 AND path = ?6
               AND (state <> ?3 OR (error IS ?8) <> ?7)",
            params![workspace_id, key, now, now_millis(), state, path, other, OTHER_REPOSITORY],
        )
    })?;
    Ok(())
}

/// Whether `folder`, a repo's, now holds a checkout of another repository:
/// it has remotes, and none is a key the repo is known by. A repo with no
/// remote of its own (`local:`, `folder:`) has nothing to tell it by, and a
/// folder with no remote to read (or git failing to read it) is not taken
/// for another one.
fn holds_another(store: &Store, workspace_id: &str, key: &str, folder: &Path) -> Result<bool, String> {
    if key.starts_with("local:") || key.starts_with("folder:") {
        return Ok(false);
    }
    let found = crate::repo_key::remotes(folder);
    if found.is_empty() {
        return Ok(false);
    }
    let also: Vec<String> = store
        .with(|conn| {
            conn.query_row(
                "SELECT also FROM placement_repos WHERE workspace_id = ?1 AND key = ?2",
                params![workspace_id, key],
                |row| row.get::<_, String>(0),
            )
            .optional()
        })?
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    Ok(!found.iter().any(|one| one == key || also.contains(one)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Whether `pid` is running (not a zombie).
    fn alive(pid: i32) -> bool {
        processes().iter().any(|one| one.pid == pid && !one.zombie)
    }

    fn temp(tag: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        std::fs::canonicalize(dir).expect("real")
    }

    fn git(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().expect("git");
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn repo_with_commit(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("README.md"), "hi").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
    }

    /// `.crew` is where Crew keeps its own of a workspace, whoever brings that name.
    #[test]
    fn nothing_brought_in_is_named_as_crews_own_folder() {
        let dir = temp("reserved");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Reserved".into()).unwrap();
        let root = PathBuf::from(&workspace.root);
        let names = ["one/.crew", "two/.Crew", "three/.crew"].map(|at| {
            std::fs::create_dir_all(dir.join(at)).unwrap();
            dir.join(at)
        });
        let sources: Vec<crew_protocol::RepoSource> =
            [json_source("url", "https://github.com/acme/.crew"), json_source("path", names[0].to_str().unwrap())].into();
        assert_eq!(preview(&store, "Other", &sources).unwrap().names, [Some(".crew-2".into()), Some(".crew-3".into())]);

        assert_eq!(link(&store, &workspace.id, names[0].to_str().unwrap()).unwrap().name, ".crew-2");
        assert_eq!(import(&store, &workspace.id, names[2].to_str().unwrap()).unwrap().name, ".crew-3");
        assert_eq!(add_clone(&store, &workspace.id, "https://github.com/acme/.crew").unwrap().name, ".crew-4");
        // The same folder where a disk does not tell capitals apart.
        assert!(link(&store, &workspace.id, names[1].to_str().unwrap()).unwrap().name.starts_with(".Crew-"));
        assert!(std::fs::symlink_metadata(root.join(OWN)).is_err());
        assert_eq!(std::fs::read_link(root.join(".crew-2")).unwrap(), names[0]);
        assert_eq!(own_dir(&root, "bots"), root.join(".crew/bots"));
    }

    fn json_source(field: &str, value: &str) -> crew_protocol::RepoSource {
        serde_json::from_value(serde_json::json!({ field: value })).unwrap()
    }

    #[test]
    fn a_new_slug_steps_past_another_workspace_and_an_orphan_folder() {
        let dir = temp("slug");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspaces = dir.join("workspaces");
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO workspaces (id, name, path, created_at, slug) VALUES ('a', 'Tienda', '/x', 0, 'tienda')",
                    [],
                )
            })
            .unwrap();
        std::fs::create_dir_all(workspaces.join("tienda-2")).unwrap();
        let chosen = store.with(|conn| free_slug(conn, "Tienda", &workspaces)).unwrap();
        assert_eq!(chosen, "tienda-3", "taken by a workspace, then by a folder left on disk");
        assert_eq!(store.with(|conn| free_slug(conn, "Otra", &workspaces)).unwrap(), "otra");
    }

    #[test]
    fn a_linked_folder_is_checked_and_never_written_in() {
        let dir = temp("link");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        git(&mine, &["remote", "add", "origin", "git@github.com:acme/shop.git"]);
        git(&mine, &["remote", "add", "upstream", "https://github.com/up/shop"]);
        let workspace = crate::workspace::create_new(&store, "Shop".into()).unwrap();
        let before: Vec<_> = std::fs::read_dir(&mine).unwrap().flatten().map(|e| e.file_name()).collect();

        let repo = link(&store, &workspace.id, mine.to_str().unwrap()).unwrap();

        assert_eq!((repo.key.as_str(), repo.origin.as_str()), ("github.com/acme/shop", "linked"));
        assert_eq!(repo.also, vec!["github.com/up/shop".to_string()]);
        let root = PathBuf::from(&workspace.root);
        assert_eq!(std::fs::read_link(root.join("mine")).unwrap(), mine);
        let after: Vec<_> = std::fs::read_dir(&mine).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(before, after, "nothing was made inside the user's folder");
        assert!(link(&store, &workspace.id, mine.to_str().unwrap()).is_err_and(|e| e.contains("already")));
        std::fs::create_dir(root.join("inside")).unwrap();
        assert!(link(&store, &workspace.id, root.join("inside").to_str().unwrap()).is_err_and(|e| e.contains("inside")));
        assert!(
            link(&store, &workspace.id, root.parent().unwrap().to_str().unwrap()).is_err_and(|e| e.contains("smaller folder"))
        );
        assert!(link(&store, &workspace.id, dir.join("nope").to_str().unwrap()).is_err());

        remove(&store, &workspace.id, &repo.key).unwrap();
        assert!(std::fs::symlink_metadata(root.join("mine")).is_err(), "the link went");
        assert!(mine.join("README.md").exists(), "the folder stayed");
    }

    #[test]
    fn a_clone_from_a_file_remote_becomes_ready_and_a_bad_one_says_why() {
        let dir = temp("clone");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Site".into()).unwrap();
        let url = format!("file://{}", remote.display());

        let added = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!((added.state.as_str(), added.name.as_str()), ("cloning", "site"));
        assert!(add_clone(&store, &workspace.id, &url).is_err_and(|e| e.contains("already")));
        let done = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(done.state, "ready");
        assert!(Path::new(&workspace.root).join("site/README.md").exists());

        let bad = add_clone(&store, &workspace.id, &format!("file://{}/nope.git", dir.display())).unwrap();
        let failed = clone(&store, &workspace.id, &bad.key).unwrap();
        assert_eq!(failed.state, "no-access");
        assert!(failed.error.is_some());
        let again = retry(&store, &workspace.id, &bad.key).unwrap();
        assert_eq!(again.state, "cloning");
        assert!(inspect_url("  ").is_err() && inspect_url("--upload-pack=x").is_err());
    }

    #[test]
    fn a_clone_still_running_when_crewd_stopped_can_be_tried_again() {
        let dir = temp("interrupted");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Half".into()).unwrap();
        let added = add_clone(&store, &workspace.id, "https://example.invalid/a/half.git").unwrap();
        ensure_all(&store).unwrap();
        let state = || repos(&store, &workspace.id).unwrap().into_iter().find(|r| r.key == added.key).unwrap().state;
        assert_eq!(state(), "cloning", "checking folders leaves a copy alone");
        assert_eq!(settle_interrupted(&store), Ok(1));
        assert_eq!(state(), "no-access");
    }

    #[test]
    fn a_copy_that_stops_moving_is_stopped_and_a_slow_one_is_not() {
        let quick = std::time::Duration::from_millis(400);
        let sh = |script: &str| {
            let mut command = std::process::Command::new("sh");
            command.args(["-c", script]);
            command
        };
        let started = std::time::Instant::now();
        let (ended, said) = run_watched(sh("echo 'Receiving objects: 1%' >&2; sleep 10"), quick, &|| true).unwrap();
        assert_eq!(ended, None, "silent past the limit");
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "{:?}", started.elapsed());
        assert!(said.contains("Receiving objects"));
        let slow = "i=0; while [ $i -lt 8 ]; do printf 'Receiving objects: %s%%\\r' $i >&2; sleep 0.15; i=$((i+1)); done; echo 'fatal: done' >&2; exit 3";
        let (ended, said) = run_watched(sh(slow), quick, &|| true).unwrap();
        assert_eq!(ended, Some(false), "longer than the limit, but always saying something");
        assert_eq!(without_progress(&said), "fatal: done");
        assert_eq!(run_watched(sh("true"), quick, &|| true).unwrap().0, Some(true));
    }

    #[test]
    fn clones_are_looked_at_again_only_when_github_cli_moves() {
        let last = Mutex::new(None);
        let gh = |path: &str| Some(PathBuf::from(path));
        assert!(if_moved(&last, None, || Ok(0)), "the first time, even with no GitHub CLI");
        assert!(!if_moved(&last, None, || panic!("still none")));
        assert!(if_moved(&last, gh("/a/gh"), || Ok(1)));
        assert!(!if_moved(&last, gh("/a/gh"), || panic!("the same path")));
        assert!(if_moved(&last, gh("/b/gh"), || Err("database busy".into())));
        assert!(if_moved(&last, gh("/b/gh"), || Ok(1)), "a run that failed is tried again");
        assert!(!if_moved(&last, gh("/b/gh"), || panic!("done")));
    }

    #[test]
    fn what_git_says_loses_its_progress() {
        let said = "remote: Enumerating objects: 5, done.\nremote: Counting objects:  20% (1/5)\rremote: Counting objects: 100% (5/5), done.\nremote: Total 5 (delta 0), reused 0\nReceiving objects:  40% (2/5)\rReceiving objects: 100% (5/5), done.\nremote: Repository not found.\nfatal: repository 'https://github.com/acme/gone.git/' not found\n";
        assert_eq!(
            without_progress(said),
            "remote: Repository not found.\nfatal: repository 'https://github.com/acme/gone.git/' not found"
        );
    }

    #[test]
    fn an_address_keeps_no_credentials() {
        assert_eq!(without_credentials("https://ghp_XXX@github.com/acme/shop.git"), "https://github.com/acme/shop.git");
        assert_eq!(without_credentials(" https://me:s3cret@gitlab.com/a/b "), "https://gitlab.com/a/b");
        assert_eq!(without_credentials("ssh://git:pw@host.com:22/a/b"), "ssh://git@host.com:22/a/b", "an ssh user is no secret");
        assert_eq!(without_credentials("git+ssh://git@host.com/a/b"), "git+ssh://git@host.com/a/b");
        assert_eq!(without_credentials("git@github.com:acme/shop.git"), "git@github.com:acme/shop.git");
        assert_eq!(
            without_credentials("https://github.com/a/b?x=y@z"),
            "https://github.com/a/b?x=y@z",
            "an @ after the host stays"
        );
        assert_eq!(without_credentials("file:///tmp/a@b/repo"), "file:///tmp/a@b/repo");
    }

    #[test]
    fn what_git_says_loses_any_credentials() {
        let said = "Cloning into 'shop'...\nfatal: unable to access 'https://ghp_XXXXsecret@github.com/acme/shop.git/': 403";
        let clean = redact(said, None);
        assert!(!clean.contains("ghp_XXXXsecret"), "{clean}");
        assert!(clean.contains("'https://github.com/acme/shop.git/'"), "{clean}");
        let alone = redact("remote: token ghp_XXXXsecret is not valid", Some("https://ghp_XXXXsecret@github.com/a/b"));
        assert_eq!(alone, "remote: token *** is not valid");
        let pair = redact("user me, password s3cretpw", Some("https://me:s3cretpw@host/a"));
        assert!(!pair.contains("s3cretpw"), "{pair}");
    }

    /// A token in the address the user gave never reaches the database, nor
    /// the error the window shows; a retry still has it, a removal forgets it.
    #[test]
    fn a_token_in_the_address_is_used_for_the_clone_alone() {
        let dir = temp("token");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Secret".into()).unwrap();
        let given = "https://ghp_XXXXsecret@127.0.0.1:9/acme/shop.git";

        let added = add_clone(&store, &workspace.id, given).unwrap();
        assert_eq!(added.url.as_deref(), Some("https://127.0.0.1:9/acme/shop.git"));
        let stored: String = store
            .with(|conn| {
                conn.query_row("SELECT url FROM placement_repos WHERE workspace_id = ?1", [&workspace.id], |row| row.get(0))
            })
            .unwrap();
        assert!(!stored.contains("ghp_"), "{stored}");
        assert!(secrets().contains_key(&(workspace.id.clone(), added.key.clone())), "kept in memory for the clone");

        let failed = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(failed.state, "no-access");
        let shown = format!("{:?} {:?}", failed.url, failed.error);
        assert!(!shown.contains("ghp_XXXXsecret"), "{shown}");
        let raw: String = store
            .with(|conn| {
                conn.query_row("SELECT error FROM placement_repos WHERE workspace_id = ?1", [&workspace.id], |row| row.get(0))
            })
            .unwrap();
        assert!(!raw.contains("ghp_XXXXsecret"), "{raw}");
        assert!(secrets().contains_key(&(workspace.id.clone(), added.key.clone())), "a retry still has it");

        remove(&store, &workspace.id, &added.key).unwrap();
        assert!(!secrets().contains_key(&(workspace.id.clone(), added.key)), "a removal forgets it");
    }

    /// Once a clone made with credentials is done, its checkout points at the
    /// address without them, and memory lets them go.
    #[test]
    fn a_clone_made_with_credentials_keeps_the_address_without_them() {
        let dir = temp("token-ok");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Site".into()).unwrap();
        let url = format!("file://{}", remote.display());
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        // As if the address had carried a token: the one with it is in memory.
        secrets().insert((workspace.id.clone(), added.key.clone()), url.clone());
        store
            .with(|conn| {
                conn.execute(
                    "UPDATE placement_repos SET url = 'https://example.com/acme/site.git' WHERE workspace_id = ?1",
                    [&workspace.id],
                )
            })
            .unwrap();
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "ready");
        let out =
            std::process::Command::new("git").arg("-C").arg(&added.path).args(["remote", "get-url", "origin"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "https://example.com/acme/site.git");
        assert!(!secrets().contains_key(&(workspace.id.clone(), added.key)));
    }

    /// Two asks to try again at once start one copy.
    #[test]
    fn a_retry_is_claimed_once() {
        let dir = temp("claim");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Twice".into()).unwrap();
        let added = add_clone(&store, &workspace.id, "https://example.invalid/a/twice.git").unwrap();
        assert!(retry(&store, &workspace.id, &added.key).is_err(), "not while it is still copying");
        settle_interrupted(&store).unwrap();
        assert_eq!(retry(&store, &workspace.id, &added.key).unwrap().state, "cloning");
        assert!(retry(&store, &workspace.id, &added.key).is_err(), "the second ask finds it taken");
        // Taken out while it copies: its row goes, and what comes of the copy marks nothing.
        remove(&store, &workspace.id, &added.key).unwrap();
        assert!(clone(&store, &workspace.id, &added.key).is_err());
        assert!(repos(&store, &workspace.id).unwrap().is_empty());
    }

    /// A `git clone` left running by a crewd that stopped is stopped before
    /// its folder is removed.
    #[test]
    fn an_orphan_clone_into_the_folder_is_stopped() {
        let dir = temp("orphan");
        let dest = dir.join("shop");
        // A stand-in for git, so the command line reads as a clone's does.
        let fake = dir.join("bin/git");
        std::fs::create_dir_all(fake.parent().unwrap()).unwrap();
        // What it starts, as git starts git-remote-https: a command line that doesn't name the folder.
        let helper = dir.join("helper.pid");
        std::fs::write(&fake, format!("#!/bin/sh\nsleep 30 &\necho $! > '{}'\nwait\n", helper.display())).unwrap();
        std::fs::set_permissions(&fake, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let mut orphan =
            std::process::Command::new(&fake).arg("clone").arg("https://example.invalid/a/shop.git").arg(&dest).spawn().unwrap();
        let other = std::process::Command::new("sleep").arg("30").spawn();
        let mut helper_pid = None;
        for _ in 0..50 {
            helper_pid = std::fs::read_to_string(&helper).ok().and_then(|pid| pid.trim().parse::<i32>().ok());
            if helper_pid.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let helper_pid = helper_pid.expect("the helper started");
        let started = std::time::Instant::now();
        stop_clones_into(&dest);
        assert!(started.elapsed() < std::time::Duration::from_secs(4), "one gone but not yet reaped counts as gone");
        let status = orphan.wait().unwrap();
        assert!(!status.success(), "it was stopped");
        for _ in 0..50 {
            if !alive(helper_pid) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(!alive(helper_pid), "what it started was stopped too");
        let mut other = other.unwrap();
        assert!(other.try_wait().unwrap().is_none(), "nothing else was");
        let _ = other.kill();
    }

    /// Whatever moment a clone is taken out at, or its workspace deleted, its git doesn't stay behind, and
    /// what comes of it is not said of one added again meanwhile.
    #[test]
    fn no_git_outlives_the_row_it_clones_for() {
        let dir = temp("escape");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        // It takes whoever calls, and never says a word.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("git://{}/acme/endless.git", listener.local_addr().unwrap());
        let mut clones = Vec::new();
        for n in 0..24u64 {
            let id = crate::workspace::create_new(&store, format!("Escape {n}")).unwrap().id;
            let repo = add_clone(&store, &id, &url).unwrap();
            let (on, workspace, key) = (store.clone(), id.clone(), repo.key.clone());
            let cloning = std::thread::spawn(move || clone(&on, &workspace, &key));
            std::thread::sleep(std::time::Duration::from_micros(n * 700));
            if n % 2 == 0 {
                remove(&store, &id, &repo.key).unwrap();
                add_clone(&store, &id, &url).unwrap();
            } else {
                crate::workspace::delete(&store, id.clone()).unwrap();
            }
            clones.push((n, id, repo.path, cloning));
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
        let left: Vec<u64> = clones
            .iter()
            .filter(|(_, _, path, cloning)| {
                !cloning.is_finished() || processes().iter().any(|one| !one.zombie && one.command.trim_end().ends_with(path))
            })
            .map(|(n, ..)| *n)
            .collect();
        clones.iter().for_each(|(_, _, path, _)| stop_clones_into(Path::new(path)));
        assert_eq!(left, Vec::<u64>::new());
        for (n, id, _, cloning) in clones {
            assert!(cloning.join().unwrap().is_err(), "{n}");
            if n % 2 == 0 {
                assert_eq!(repos(&store, &id).unwrap()[0].state, "cloning", "{n}: the new one waits for its own");
            }
        }
    }

    /// Taking the credentials out of a checkout's address says when it couldn't.
    #[test]
    fn credentials_not_taken_out_are_not_kept_quiet() {
        let dir = temp("forget");
        let checkout = dir.join("shop");
        repo_with_commit(&checkout);
        let git = |args: &[&str]| std::process::Command::new("git").arg("-C").arg(&checkout).args(args).output().unwrap();
        git(&["remote", "add", "origin", "https://ghp_secret@github.com/acme/shop.git"]);
        assert_eq!(forget_credentials(&checkout, "https://github.com/acme/shop.git"), Ok(()));
        assert_eq!(
            String::from_utf8_lossy(&git(&["remote", "get-url", "origin"]).stdout).trim(),
            "https://github.com/acme/shop.git"
        );
        assert!(forget_credentials(&dir.join("not-a-checkout"), "https://github.com/acme/shop.git").is_err());
        let plain = dir.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert!(forget_credentials(&plain, "https://github.com/acme/shop.git").is_err(), "no origin to set");
    }

    /// A copy that never finished holds no work: removing it takes its folder
    /// too. One that finished keeps it.
    #[test]
    fn removing_a_copy_that_never_finished_takes_its_folder() {
        let dir = temp("unfinished");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Half".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", dir.join("nowhere/site").display())).unwrap();
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "no-access");
        // What a clone cut short leaves.
        std::fs::create_dir_all(Path::new(&added.path).join(".git")).unwrap();
        remove(&store, &workspace.id, &added.key).unwrap();
        assert!(!Path::new(&added.path).exists(), "its folder went with it");

        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let done = add_clone(&store, &workspace.id, &format!("file://{}", remote.display())).unwrap();
        clone(&store, &workspace.id, &done.key).unwrap();
        remove(&store, &workspace.id, &done.key).unwrap();
        assert!(Path::new(&done.path).join("README.md").exists(), "a finished copy may hold work: it stays");
    }

    /// A folder in the workspace's with the repository's remote but no commit is a
    /// copy cut short, not one to take back: the repository is copied anew.
    #[test]
    fn a_copy_cut_short_is_not_taken_back() {
        let dir = temp("cutshort");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let url = format!("file://{}", remote.display());
        let workspace = crate::workspace::create_new(&store, "Cut".into()).unwrap();
        let left = Path::new(&workspace.root).join("site");
        std::fs::create_dir_all(&left).unwrap();
        git(&left, &["init", "-q"]);
        git(&left, &["remote", "add", "origin", &url]);
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!(added.state, "cloning", "copied anew");
        assert_eq!(added.path, left.to_string_lossy(), "under its own name, the leftover gone");
        assert!(!left.exists());
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "ready");
    }

    /// A copy marked `missing` whose folder came back (a disk plugged in
    /// again, put back from the Trash) holds work: trying again takes it back
    /// as it is, and removing it leaves it.
    #[test]
    fn a_copy_whose_folder_came_back_is_never_deleted() {
        let dir = temp("cameback");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Back".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", remote.display())).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        let folder = PathBuf::from(&added.path);
        std::fs::write(folder.join("README.md"), "edited, not committed").unwrap();
        let away = dir.join("trash-site");
        let gone_and_back = || {
            std::fs::rename(&folder, &away).unwrap();
            ensure_all(&store).unwrap();
            assert_eq!(repos(&store, &workspace.id).unwrap()[0].state, "missing");
            std::fs::rename(&away, &folder).unwrap();
        };

        gone_and_back();
        let back = retry(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(back.state, "ready", "taken back, not copied again");
        assert_eq!(repos(&store, &workspace.id).unwrap()[0].state, "ready");
        assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "edited, not committed");

        gone_and_back();
        remove(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "edited, not committed", "the X leaves it too");
    }

    /// A finished copy taken back keeps no credentials in its `origin`.
    #[test]
    fn a_copy_taken_back_loses_the_credentials_it_kept() {
        let dir = temp("takeback");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Keep".into()).unwrap();
        let left = Path::new(&workspace.root).join("shop");
        repo_with_commit(&left);
        git(&left, &["remote", "add", "origin", "https://ghp_secret@github.com/acme/shop.git"]);
        let back = add_clone(&store, &workspace.id, "https://github.com/acme/shop.git").unwrap();
        assert_eq!((back.state.as_str(), back.error.as_deref()), ("ready", None));
        let origin =
            std::process::Command::new("git").arg("-C").arg(&left).args(["remote", "get-url", "origin"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&origin.stdout).trim(), "https://github.com/acme/shop.git");

        // When git can't write its config, the row says so.
        remove(&store, &workspace.id, &back.key).unwrap();
        git(&left, &["remote", "set-url", "origin", "https://ghp_secret@github.com/acme/shop.git"]);
        let gitdir = left.join(".git");
        std::fs::set_permissions(&gitdir, std::os::unix::fs::PermissionsExt::from_mode(0o555)).unwrap();
        let kept = add_clone(&store, &workspace.id, "https://github.com/acme/shop.git");
        std::fs::set_permissions(&gitdir, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let kept = kept.unwrap();
        assert_eq!((kept.state.as_str(), kept.error.as_deref()), ("ready", Some(KEPT_CREDENTIALS)));
    }

    /// What an unfinished copy left and can't be deleted is said, not ignored.
    #[test]
    fn a_leftover_that_cant_be_deleted_is_said() {
        let dir = temp("stuck");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Stuck".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", dir.join("nowhere/site").display())).unwrap();
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "no-access");
        let leftover = Path::new(&added.path);
        std::fs::create_dir_all(leftover.join(".git/objects")).unwrap();
        let locked = leftover.join(".git");
        let lock = |mode| std::fs::set_permissions(&locked, std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap();

        lock(0o555);
        let tried = retry(&store, &workspace.id, &added.key);
        lock(0o755);
        assert!(tried.unwrap_err().contains("couldn’t clear"));
        let row = repos(&store, &workspace.id).unwrap().remove(0);
        assert_eq!(row.state, "no-access", "free to try again");
        assert!(row.error.unwrap().contains("couldn’t clear"));

        lock(0o555);
        let removed = remove(&store, &workspace.id, &added.key);
        lock(0o755);
        assert!(removed.unwrap_err().contains("couldn’t delete"));
        assert!(repos(&store, &workspace.id).unwrap().is_empty(), "out of the workspace all the same");
    }

    /// A clone of an empty repository (no commit) with files written in it
    /// holds work: no path deletes it. Adding it again, trying again and the
    /// X all leave it as it is.
    #[test]
    fn an_empty_repository_with_files_in_it_is_never_deleted() {
        let dir = temp("emptyrepo");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site.git");
        std::fs::create_dir_all(&remote).unwrap();
        git(&remote, &["init", "-q", "--bare"]);
        let url = format!("file://{}", remote.display());
        let workspace = crate::workspace::create_new(&store, "Empty".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "ready");
        let folder = PathBuf::from(&added.path);
        assert!(!has_commit(&folder), "an empty repository has none");
        std::fs::write(folder.join("notes.md"), "not committed").unwrap();
        let notes = || std::fs::read_to_string(folder.join("notes.md")).unwrap();
        let away = dir.join("away");
        let gone_and_back = || {
            std::fs::rename(&folder, &away).unwrap();
            ensure_all(&store).unwrap();
            std::fs::rename(&away, &folder).unwrap();
        };

        gone_and_back();
        assert_eq!(retry(&store, &workspace.id, &added.key).unwrap().state, "ready", "taken back, not copied again");
        assert_eq!(notes(), "not committed");

        gone_and_back();
        remove(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(notes(), "not committed", "the X leaves it");

        let back = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!((back.state.as_str(), back.path.as_str()), ("ready", added.path.as_str()), "taken back under its own name");
        assert_eq!(notes(), "not committed");
    }

    /// A copy without its index whose files were edited by the person: the
    /// missing ones are written, an edited one goes to a stash, never lost,
    /// and a new one stays.
    #[test]
    fn finishing_a_checkout_never_writes_over_an_edit() {
        let dir = temp("finishedit");
        let folder = dir.join("site");
        std::fs::create_dir_all(&folder).unwrap();
        git(&folder, &["init", "-q", "-b", "main"]);
        std::fs::write(folder.join("f1"), "one").unwrap();
        std::fs::write(folder.join("f2"), "two").unwrap();
        std::fs::write(folder.join("with space"), "three").unwrap();
        std::fs::write(folder.join(" lead.txt "), "four").unwrap();
        git(&folder, &["add", "."]);
        git(&folder, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
        std::fs::remove_file(folder.join(".git/index")).unwrap();
        std::fs::write(folder.join("f1"), "edited").unwrap();
        std::fs::write(folder.join(" lead.txt "), "edited too").unwrap();
        std::fs::remove_file(folder.join("f2")).unwrap();
        std::fs::remove_file(folder.join("with space")).unwrap();
        std::fs::write(folder.join("new.md"), "mine").unwrap();

        finish_checkout(&folder).unwrap();

        let read = |name: &str| std::fs::read_to_string(folder.join(name)).unwrap();
        assert_eq!((read("f2").as_str(), read("with space").as_str()), ("two", "three"), "the missing ones written");
        assert_eq!(read("new.md"), "mine", "a new one left as it is");
        assert_eq!((read("f1").as_str(), read(" lead.txt ").as_str()), ("one", "four"));
        let out = |args: &[&str]| {
            let out = std::process::Command::new("git").arg("-C").arg(&folder).args(args).output().unwrap();
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        assert!(out(&["stash", "list"]).contains("Crew: changes found while finishing the copy"));
        assert_eq!(out(&["show", "stash@{0}:f1"]), "edited", "the edit is in the stash");
        assert_eq!(out(&["show", "stash@{0}: lead.txt "]), "edited too", "a name with spaces around it too");
        let names = std::process::Command::new("git")
            .arg("-C")
            .arg(&folder)
            .args(["stash", "show", "--name-only", "-z", "stash@{0}"])
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&names.stdout), " lead.txt \0f1\0", "and nothing else");
        assert_eq!(out(&["status", "--porcelain"]), "?? new.md");
    }

    /// A clone stopped mid-checkout has `HEAD` but no index, and files half
    /// written: trying again, or adding it again, finishes it from `HEAD`.
    #[test]
    fn a_checkout_cut_short_is_finished_not_kept_half_written() {
        let dir = temp("checkout");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let url = format!("file://{}", remote.display());
        let workspace = crate::workspace::create_new(&store, "Cut".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        let folder = PathBuf::from(&added.path);
        let cut = || {
            std::fs::remove_file(folder.join(".git/index")).unwrap();
            std::fs::write(folder.join(".git/index.lock"), "").unwrap();
            std::fs::write(folder.join("README.md"), "h").unwrap();
        };
        let whole = || {
            assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "hi");
            assert!(folder.join(".git/index").exists() && !folder.join(".git/index.lock").exists());
            let status =
                std::process::Command::new("git").arg("-C").arg(&folder).args(["status", "--porcelain"]).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&status.stdout), "", "nothing reads as changed");
        };

        cut();
        store
            .with(|conn| conn.execute("UPDATE placement_repos SET state = 'no-access', error = 'The copy was interrupted'", []))
            .unwrap();
        assert_eq!(retry(&store, &workspace.id, &added.key).unwrap().state, "ready");
        whole();

        remove(&store, &workspace.id, &added.key).unwrap();
        cut();
        let back = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!((back.state.as_str(), back.path.as_str()), ("ready", added.path.as_str()));
        whole();
    }

    /// A folder that came back holding another repository is not taken back
    /// as this one: it stays `missing`, and says why, untouched.
    #[test]
    fn a_folder_back_with_another_repository_is_not_taken() {
        let dir = temp("otherrepo");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Other".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", remote.display())).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        let folder = PathBuf::from(&added.path);
        std::fs::remove_dir_all(&folder).unwrap();
        ensure_all(&store).unwrap();
        repo_with_commit(&folder);
        git(&folder, &["remote", "add", "origin", "https://github.com/someone/else.git"]);

        let tried = retry(&store, &workspace.id, &added.key).unwrap();
        assert_eq!((tried.state.as_str(), tried.error.as_deref()), ("missing", Some(OTHER_REPOSITORY)));
        let row = repos(&store, &workspace.id).unwrap().remove(0);
        assert_eq!((row.state.as_str(), row.error.as_deref()), ("missing", Some(OTHER_REPOSITORY)));
        assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "hi", "left as it is");
        let origin =
            std::process::Command::new("git").arg("-C").arg(&folder).args(["remote", "get-url", "origin"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&origin.stdout).trim(), "https://github.com/someone/else.git");
        ensure_all(&store).unwrap();
        let row = repos(&store, &workspace.id).unwrap().remove(0);
        assert_eq!(
            (row.state.as_str(), row.error.as_deref()),
            ("missing", Some(OTHER_REPOSITORY)),
            "a restart doesn't take it either"
        );
    }

    /// At startup a folder is `ready` only if it still holds its repository:
    /// one swapped for another is `missing`, and says why, until it holds
    /// this one again; a link with no remote is told by its folder alone.
    #[test]
    fn a_startup_check_tells_a_swapped_repository_from_its_own() {
        let dir = temp("swapped");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let url = format!("file://{}", remote.display());
        let workspace = crate::workspace::create_new(&store, "Swapped".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        let plain = dir.join("notes");
        std::fs::create_dir_all(&plain).unwrap();
        let linked = link(&store, &workspace.id, &plain.to_string_lossy()).unwrap();
        let row = |key: &str| repos(&store, &workspace.id).unwrap().into_iter().find(|repo| repo.key == key).unwrap();
        let said = |key: &str| {
            let repo = row(key);
            (repo.state, repo.error)
        };

        let folder = PathBuf::from(&added.path);
        git(&folder, &["remote", "set-url", "origin", "https://github.com/someone/else.git"]);
        ensure_all(&store).unwrap();
        assert_eq!(said(&added.key), ("missing".into(), Some(OTHER_REPOSITORY.into())));

        git(&folder, &["remote", "set-url", "origin", &url]);
        ensure_all(&store).unwrap();
        assert_eq!(said(&added.key), ("ready".into(), None), "holding it again");

        std::fs::remove_dir_all(&folder).unwrap();
        ensure_all(&store).unwrap();
        assert_eq!(said(&added.key), ("missing".into(), None), "gone, not another one");

        repo_with_commit(&plain);
        git(&plain, &["remote", "add", "origin", "https://github.com/someone/else.git"]);
        ensure_all(&store).unwrap();
        assert_eq!(said(&linked.key).0, "ready", "a folder linked with no remote has nothing to tell it by");
    }

    /// What `ensure_all` read and what the row says now may differ: a retry
    /// or a new path since then wins.
    #[test]
    fn a_folder_check_never_writes_over_what_changed_since() {
        let dir = temp("race");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Race".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", remote.display())).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        let state = || repos(&store, &workspace.id).unwrap().remove(0).state;
        let set = |sql: &str| store.with(|conn| conn.execute(sql, [])).unwrap();

        set("UPDATE placement_repos SET state = 'cloning'");
        settle_folder(&store, &workspace.id, &added.key, "/nowhere", "ready").unwrap();
        assert_eq!(state(), "cloning", "a retry claimed it since");
        set("UPDATE placement_repos SET state = 'ready'");
        settle_folder(&store, &workspace.id, &added.key, "/nowhere", "ready").unwrap();
        assert_eq!(state(), "ready", "its path is no longer the one read");
        settle_folder(&store, &workspace.id, &added.key, "/nowhere", "missing").unwrap();
        assert_eq!(state(), "ready", "nor its state");
        settle_folder(&store, &workspace.id, &added.key, &added.path, "ready").unwrap();
        std::fs::remove_dir_all(&added.path).unwrap();
        settle_folder(&store, &workspace.id, &added.key, &added.path, "ready").unwrap();
        assert_eq!(state(), "missing", "what was read still holds: it's marked");
    }

    /// A pid is the same process only with the same start and command line;
    /// one whose parent exited went to launchd.
    #[test]
    fn a_pid_taken_by_another_process_is_not_killed() {
        let one = |pid, ppid, started: &str, command: &str| Process {
            pid,
            ppid,
            zombie: false,
            started: started.into(),
            command: command.into(),
        };
        let listed = one(40, 30, "Wed Dec  9 12:00:00 2026", "git-remote-https origin https://x");
        assert!(listed.same_as(&one(40, 30, "Wed Dec  9 12:00:00 2026", "git-remote-https origin https://x")));
        assert!(listed.same_as(&one(40, 1, "Wed Dec  9 12:00:00 2026", "git-remote-https origin https://x")), "orphaned");
        assert!(!listed.same_as(&one(40, 30, "Wed Dec  9 12:00:05 2026", "git-remote-https origin https://x")), "pid reused");
        assert!(!listed.same_as(&one(40, 30, "Wed Dec  9 12:00:00 2026", "vim notes.md")));
        assert!(!listed.same_as(&one(40, 77, "Wed Dec  9 12:00:00 2026", "git-remote-https origin https://x")));
        assert!(!listed
            .same_as(&Process { zombie: true, ..one(40, 30, "Wed Dec  9 12:00:00 2026", "git-remote-https origin https://x") }));
    }

    /// A clone whose folder went is `missing` at startup, and can be copied again.
    #[test]
    fn a_clone_whose_folder_went_is_missing_and_can_be_copied_again() {
        let dir = temp("gone");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Gone".into()).unwrap();
        let added = add_clone(&store, &workspace.id, &format!("file://{}", remote.display())).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        std::fs::remove_dir_all(&added.path).unwrap();
        ensure_all(&store).unwrap();
        let state = |store: &Store| repos(store, &workspace.id).unwrap().remove(0).state;
        assert_eq!(state(&store), "missing");
        retry(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "ready");
        ensure_all(&store).unwrap();
        assert_eq!(state(&store), "ready");
    }

    /// Removing a clone keeps its folder; adding the same repository again
    /// takes that folder back, under its own name, with no copy to make.
    #[test]
    fn a_clone_removed_and_added_again_takes_its_folder_back() {
        let dir = temp("readd");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let remote = dir.join("remote/site");
        repo_with_commit(&remote);
        let workspace = crate::workspace::create_new(&store, "Again".into()).unwrap();
        let url = format!("file://{}", remote.display());
        let added = add_clone(&store, &workspace.id, &url).unwrap();
        clone(&store, &workspace.id, &added.key).unwrap();
        std::fs::write(Path::new(&added.path).join("work.md"), "unsaved").unwrap();
        remove(&store, &workspace.id, &added.key).unwrap();
        assert!(Path::new(&added.path).join("work.md").exists(), "the folder stayed");

        let back = add_clone(&store, &workspace.id, &url).unwrap();
        assert_eq!((back.name.as_str(), back.state.as_str(), back.path.as_str()), ("site", "ready", added.path.as_str()));
        assert!(Path::new(&back.path).join("work.md").exists());
    }

    /// A folder that holds the workspace's own (`~`) is kept unlinked, and a
    /// link made to it before this was checked goes.
    #[test]
    fn a_folder_that_holds_the_workspace_is_never_linked() {
        let dir = temp("holds");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Loop".into()).unwrap();
        let root = PathBuf::from(&workspace.root);
        let above = root.parent().unwrap().to_path_buf();
        let repo = store
            .with(|conn| {
                let node = node_id(conn)?;
                insert_linked(conn, &workspace.id, &above, &node, &root)
            })
            .unwrap();
        assert_eq!((repo.state.as_str(), repo.error.as_deref()), ("overlap", Some("holds")));
        std::os::unix::fs::symlink(&above, root.join(&repo.name)).unwrap();
        ensure(&store, &workspace.id).unwrap();
        assert!(std::fs::symlink_metadata(root.join(&repo.name)).is_err(), "the looping link went");
        ensure_all(&store).unwrap();
        assert_eq!(repos(&store, &workspace.id).unwrap()[0].state, "overlap", "startup leaves it as it is");
        assert_eq!(overlap(&root.join("some/new"), &root), Some("inside"), "a folder not made yet is checked too");
    }

    fn listing(dir: &Path) -> Vec<(String, String)> {
        let mut all = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(at) = stack.pop() {
            for entry in std::fs::read_dir(&at).unwrap().flatten() {
                let path = entry.path();
                let kind = entry.file_type().unwrap();
                let body = if kind.is_file() { std::fs::read_to_string(&path).unwrap_or_default() } else { String::new() };
                all.push((path.strip_prefix(dir).unwrap().to_string_lossy().into_owned(), body));
                if kind.is_dir() {
                    stack.push(path);
                }
            }
        }
        all.sort();
        all
    }

    fn out(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().expect("git");
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn session_in(store: &Store, workspace_id: &str) -> String {
        let made = crate::session::create(
            store,
            workspace_id.into(),
            "bot".into(),
            "One".into(),
            "claude".into(),
            "claude-opus-5-5".into(),
            String::new(),
            "ask".into(),
        )
        .unwrap();
        crate::session::cwd(store, &made).unwrap()
    }

    fn row(store: &Store, workspace_id: &str, key: &str) -> Repo {
        repos(store, workspace_id).unwrap().into_iter().find(|repo| repo.key == key).unwrap()
    }

    /// A repository imported comes with the commits only it has, on the
    /// branch it was on, `origin` still the original's; what was never
    /// committed stays behind, and the original is only read.
    #[test]
    fn an_imported_repo_brings_its_unpushed_commits_and_leaves_the_original_alone() {
        let dir = temp("import");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        git(&mine, &["remote", "add", "origin", "git@github.com:acme/shop.git"]);
        git(&mine, &["checkout", "-qb", "feature"]);
        std::fs::write(mine.join("feature.md"), "new").unwrap();
        git(&mine, &["add", "."]);
        git(&mine, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "not pushed"]);
        git(&mine, &["config", "branch.feature.remote", "origin"]);
        std::fs::write(mine.join("README.md"), "edited, not committed").unwrap();
        std::fs::write(mine.join("draft.txt"), "never added").unwrap();
        let before = listing(&mine);
        let workspace = crate::workspace::create_new(&store, "Import shop".into()).unwrap();

        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        assert_eq!(
            (added.key.as_str(), added.origin.as_str(), added.state.as_str()),
            ("github.com/acme/shop", "imported", "cloning")
        );
        assert_eq!(added.url.as_deref(), mine.to_str());
        let done = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!((done.state.as_str(), done.error.as_deref()), ("ready", None));

        let copy = PathBuf::from(&workspace.root).join("mine");
        assert!(!copy.is_symlink(), "a copy, not a link");
        assert_eq!(out(&copy, &["symbolic-ref", "--short", "HEAD"]), "feature");
        assert_eq!(out(&copy, &["log", "-1", "--format=%s"]), "not pushed");
        assert_eq!(out(&copy, &["remote", "get-url", "origin"]), "git@github.com:acme/shop.git");
        assert_eq!(out(&copy, &["config", "branch.feature.remote"]), "origin");
        assert!(out(&copy, &["branch", "--list", "main"]).contains("main"), "its other branches come too");
        assert_eq!(std::fs::read_to_string(copy.join("README.md")).unwrap(), "hi", "as committed");
        assert!(!copy.join("draft.txt").exists(), "what was never committed stays behind");
        assert!(out(&copy, &["status", "--porcelain"]).is_empty(), "the copy starts clean");
        assert_eq!(listing(&mine), before, "nothing changed in the original");
        assert!(std::fs::read_dir(&workspace.root).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with('.')));

        assert!(import(&store, &workspace.id, mine.to_str().unwrap()).is_err_and(|e| e.contains("already")));
        let root = PathBuf::from(&workspace.root);
        std::fs::create_dir(root.join("inside")).unwrap();
        assert!(import(&store, &workspace.id, root.join("inside").to_str().unwrap()).is_err_and(|e| e.contains("inside")));
        assert!(
            import(&store, &workspace.id, root.parent().unwrap().to_str().unwrap()).is_err_and(|e| e.contains("smaller folder"))
        );

        remove(&store, &workspace.id, &added.key).unwrap();
        assert!(mine.join("draft.txt").exists(), "removing the copy leaves the original");
    }

    /// A folder that is no repository comes file by file, links as links and
    /// empty folders too; an empty one comes as an empty folder; one inside a
    /// repository comes as a folder, without the history around it.
    #[test]
    fn a_plain_folder_an_empty_one_and_a_part_of_a_repo_come_as_they_are() {
        let dir = temp("plain");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let notes = dir.join("Notas de la tienda con un nombre bastante largo para ver cómo se ve");
        std::fs::create_dir_all(notes.join("a/b/empty")).unwrap();
        std::fs::write(notes.join("a/b/deep.md"), "deep").unwrap();
        std::fs::write(notes.join("top.md"), "top").unwrap();
        std::os::unix::fs::symlink("top.md", notes.join("link.md")).unwrap();
        let empty = dir.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        let repo = dir.join("repo");
        repo_with_commit(&repo);
        std::fs::create_dir_all(repo.join("docs")).unwrap();
        std::fs::write(repo.join("docs/guide.md"), "g").unwrap();
        let workspace = crate::workspace::create_new(&store, "Plain notes".into()).unwrap();
        let root = PathBuf::from(&workspace.root);

        let made: Vec<Repo> = [&notes, &empty, &repo.join("docs")]
            .iter()
            .map(|folder| {
                let added = import(&store, &workspace.id, folder.to_str().unwrap()).unwrap();
                assert!(added.key.starts_with("folder:"), "{}", added.key);
                clone(&store, &workspace.id, &added.key).unwrap()
            })
            .collect();
        assert!(made.iter().all(|repo| repo.state == "ready"), "{made:?}");
        assert_eq!(listing(&PathBuf::from(&made[0].path)), listing(&notes));
        assert_eq!(std::fs::read_link(PathBuf::from(&made[0].path).join("link.md")).unwrap(), Path::new("top.md"));
        assert!(PathBuf::from(&made[1].path).is_dir() && listing(&PathBuf::from(&made[1].path)).is_empty());
        assert_eq!(made[2].name, "docs");
        assert!(root.join("docs/guide.md").exists() && !root.join("docs/.git").exists());

        let base = crate::workspace::list(&store).unwrap().into_iter().find(|w| w.id == workspace.id).unwrap().branch_base;
        assert!(base.path.is_none(), "folders are no repositories: no branches here");
    }

    /// A repository with no remote, or no commit yet, comes as it is and
    /// keeps a key of its own.
    #[test]
    fn a_repo_with_no_remote_or_no_commit_comes_too() {
        let dir = temp("local");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let alone = dir.join("alone");
        repo_with_commit(&alone);
        let fresh = dir.join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        git(&fresh, &["init", "-q", "-b", "main"]);
        std::fs::write(fresh.join("idea.md"), "x").unwrap();
        let workspace = crate::workspace::create_new(&store, "Solo repos".into()).unwrap();

        let one = import(&store, &workspace.id, alone.to_str().unwrap()).unwrap();
        assert!(one.key.starts_with("local:"), "{}", one.key);
        let one = clone(&store, &workspace.id, &one.key).unwrap();
        assert_eq!(one.state, "ready");
        assert_eq!(out(Path::new(&one.path), &["remote"]), "", "no remote is made up");
        assert_eq!(out(Path::new(&one.path), &["log", "-1", "--format=%s"]), "first");

        let two = import(&store, &workspace.id, fresh.to_str().unwrap()).unwrap();
        let two = clone(&store, &workspace.id, &two.key).unwrap();
        assert_eq!(two.state, "ready", "{:?}", two.error);
        assert!(Path::new(&two.path).join(".git").is_dir());
        assert_eq!(
            std::fs::read_to_string(Path::new(&two.path).join("idea.md")).unwrap(),
            "x",
            "with no commit, its files are all there is"
        );
        git(Path::new(&two.path), &["add", "idea.md"]);
        assert!(!has_commit(Path::new(&two.path)) && !has_commit(&fresh), "its history starts in the copy");
        assert_eq!(out(&fresh, &["ls-files"]), "", "and the original is not written in");
    }

    /// A process of the workspace that runs in `cwd`, as an older Crew left it.
    fn process_in(store: &Store, workspace_id: &str, cwd: &str) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO processes (id, workspace_id, name, command, cwd, created_at, updated_at)
                     VALUES (?1, ?2, ?1, 'true', ?3, 0, 0)",
                    params![id, workspace_id, cwd],
                )
            })
            .unwrap();
        id
    }

    fn runs_in(store: &Store, id: &str) -> String {
        store.with(|conn| conn.query_row("SELECT cwd FROM processes WHERE id = ?1", params![id], |row| row.get(0))).unwrap()
    }

    /// A clone made with `--depth` has no beginning to its history: its copy
    /// has the same commits, says it is as shallow, and can fetch the rest.
    #[test]
    fn a_shallow_clone_comes_with_its_latest_commit() {
        let dir = temp("shallow");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let far = dir.join("far");
        repo_with_commit(&far);
        std::fs::write(far.join("second.md"), "2").unwrap();
        git(&far, &["add", "."]);
        git(&far, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "second"]);
        let from = format!("file://{}", far.display());
        git(&dir, &["clone", "-q", "--depth", "1", &from, "mine"]);
        let mine = dir.join("mine");
        let before = listing(&mine);

        let workspace = crate::workspace::create_new(&store, "Shallow".into()).unwrap();
        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        let done = clone(&store, &workspace.id, &added.key).unwrap();

        let path = Path::new(&done.path);
        assert_eq!((done.state.as_str(), done.error.as_deref()), ("ready", None));
        assert_eq!(out(path, &["log", "--format=%s"]), "second");
        assert_eq!(out(path, &["rev-parse", "HEAD"]), out(&far, &["rev-parse", "HEAD"]));
        assert_eq!(std::fs::read_to_string(path.join("second.md")).unwrap(), "2");
        assert_eq!(out(path, &["status", "--porcelain"]), "");
        assert_eq!(out(path, &["rev-parse", "--is-shallow-repository"]), "true");
        git(path, &["fetch", "-q", "--unshallow"]);
        assert_eq!(out(path, &["log", "--format=%s"]), "second\nfirst");
        assert_eq!(listing(&mine), before, "nothing changed in the original");
    }

    /// A clone downloaded in part, and the repository it came from: its
    /// contents older than the last commit were never downloaded.
    fn partial(dir: &Path) -> (PathBuf, PathBuf) {
        let far = dir.join("far");
        repo_with_commit(&far);
        std::fs::write(far.join("README.md"), "hi again").unwrap();
        git(&far, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "second"]);
        git(&far, &["config", "uploadpack.allowFilter", "true"]);
        git(&far, &["config", "uploadpack.allowAnySHA1InWant", "true"]);
        let mine = dir.join("mine");
        git(dir, &["clone", "-q", "--filter=blob:none", &format!("file://{}", far.display()), "mine"]);
        (far, mine)
    }

    /// Its copy works as it does: what is missing is still asked for where it
    /// came from.
    #[test]
    fn a_clone_downloaded_in_part_comes_and_gets_the_rest_when_asked() {
        let dir = temp("partial");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let (far, mine) = partial(&dir);
        let before = listing(&mine);
        let workspace = crate::workspace::create_new(&store, "Partial".into()).unwrap();
        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        std::fs::rename(&far, dir.join("away")).unwrap();

        let done = clone(&store, &workspace.id, &added.key).unwrap();
        let copy = Path::new(&done.path);
        assert_eq!((done.state.as_str(), done.error.as_deref()), ("ready", None), "with nowhere to ask");
        assert_eq!(out(copy, &["log", "--format=%s"]), "second\nfirst");
        assert_eq!(std::fs::read_to_string(copy.join("README.md")).unwrap(), "hi again");
        assert_eq!(out(copy, &["status", "--porcelain"]), "");
        assert_eq!(listing(&mine), before, "nothing changed in the original");

        std::fs::rename(dir.join("away"), &far).unwrap();
        assert_eq!(out(copy, &["show", "HEAD~1:README.md"]), "hi", "the rest comes when it is asked for");
    }

    /// One whose latest files were never downloaded can't be written out
    /// while they can't be had: it says what to do, and can be tried again.
    #[test]
    fn a_clone_in_part_that_lacks_its_latest_files_says_what_to_do() {
        let dir = temp("partial-lacks");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let (far, mine) = partial(&dir);
        // On a commit whose files it never downloaded.
        let first = out(&far, &["rev-parse", "HEAD~1"]);
        git(&mine, &["update-ref", "refs/heads/main", &first]);
        let workspace = crate::workspace::create_new(&store, "Partial lacks".into()).unwrap();
        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        std::fs::rename(&far, dir.join("away")).unwrap();

        let failed = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(failed.state, "no-access");
        assert!(failed.error.as_deref().is_some_and(|why| why.starts_with(IN_PART)), "{:?}", failed.error);
        assert!(std::fs::read_dir(&workspace.root).unwrap().next().is_none(), "nothing is left in the workspace's folder");

        std::fs::rename(dir.join("away"), &far).unwrap();
        retry(&store, &workspace.id, &added.key).unwrap();
        let done = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!((done.state.as_str(), done.error.as_deref()), ("ready", None));
        assert_eq!(std::fs::read_to_string(Path::new(&done.path).join("README.md")).unwrap(), "hi");
    }

    /// crewd stopped after a copy took its name and before its row said so:
    /// startup takes it as the copy it is, with nothing copied again.
    #[test]
    fn a_whole_copy_whose_row_never_said_so_is_taken_at_startup() {
        let dir = temp("adopt");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let notes = dir.join("notes");
        std::fs::create_dir_all(&notes).unwrap();
        std::fs::write(notes.join("plan.md"), "x").unwrap();
        let fresh = crate::workspace::create_new(&store, "Adopt new".into()).unwrap();
        let added = import(&store, &fresh.id, notes.to_str().unwrap()).unwrap();
        let dest = PathBuf::from(&added.path);
        let staging = copy_to_staging(&notes, &dest).unwrap();
        take_name(&store, &fresh.id, &added.key, &notes, &staging, &dest).unwrap();
        std::fs::write(dest.join("since.md"), "the same folder").unwrap();

        settle_interrupted(&store).unwrap();
        let now = row(&store, &fresh.id, &added.key);
        assert_eq!((now.origin.as_str(), now.state.as_str(), now.error.as_deref()), ("imported", "ready", None));
        assert!(dest.join("since.md").exists(), "not copied again");
        assert_eq!(store.with(|conn| read_state(conn, &copy_key(&fresh.id, &added.key))).unwrap(), None, "its mark went");
    }

    /// Trying again takes it too. A folder that isn't that copy, for all it
    /// looks like it, is neither taken nor touched, and the import can be
    /// tried again once it is out of the way.
    #[test]
    fn trying_again_takes_a_whole_copy_and_no_other_folder() {
        let dir = temp("adopt-retry");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let notes = dir.join("notes");
        std::fs::create_dir_all(&notes).unwrap();
        std::fs::write(notes.join("plan.md"), "x").unwrap();
        let workspace = crate::workspace::create_new(&store, "Adopt retry".into()).unwrap();
        let added = import(&store, &workspace.id, notes.to_str().unwrap()).unwrap();
        let dest = PathBuf::from(&added.path);
        let staging = copy_to_staging(&notes, &dest).unwrap();
        take_name(&store, &workspace.id, &added.key, &notes, &staging, &dest).unwrap();
        store.with(|conn| conn.execute("UPDATE placement_repos SET state = 'no-access', error = 'x'", [])).unwrap();

        // The same files in another folder, under the same name.
        let aside = dir.join("aside");
        std::fs::rename(&dest, &aside).unwrap();
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join("plan.md"), "someone else's").unwrap();
        retry(&store, &workspace.id, &added.key).unwrap();
        let refused = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(refused.state, "no-access");
        assert!(
            refused.error.as_deref().is_some_and(|why| why.starts_with("Something else is already in")),
            "{:?}",
            refused.error
        );
        assert_eq!(std::fs::read_to_string(dest.join("plan.md")).unwrap(), "someone else's", "it is left as it was");

        std::fs::rename(&dest, dir.join("theirs")).unwrap();
        std::fs::rename(&aside, &dest).unwrap();
        std::fs::write(dest.join("since.md"), "the same folder").unwrap();
        retry(&store, &workspace.id, &added.key).unwrap();
        let taken = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!((taken.state.as_str(), taken.error.as_deref()), ("ready", None));
        assert!(dest.join("since.md").exists(), "not copied again");
    }

    /// A folder that can only be read is copied as such, and what a copy of it
    /// left half made can be cleared: neither stops it from being tried again.
    #[test]
    fn a_read_only_folder_comes_and_a_half_copy_of_one_is_cleared() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path, mode: u32| std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
        let of = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
        let dir = temp("read-only");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        std::fs::create_dir_all(mine.join("kept")).unwrap();
        std::fs::write(mine.join("kept/plan.md"), "x").unwrap();
        let workspace = crate::workspace::create_new(&store, "Read only".into()).unwrap();
        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        let dest = PathBuf::from(&added.path);

        // What a copy that stopped half way leaves, a locked file in it.
        let half = staging(&dest);
        std::fs::create_dir_all(half.join("kept/deep")).unwrap();
        std::fs::write(half.join("kept/deep/plan.md"), "x").unwrap();
        std::os::unix::fs::symlink(&mine, half.join("kept/link")).unwrap();
        #[cfg(target_os = "macos")]
        assert!(std::process::Command::new("chflags")
            .arg("uchg")
            .arg(half.join("kept/deep/plan.md"))
            .status()
            .unwrap()
            .success());
        for one in [half.join("kept/deep"), half.join("kept"), half.clone(), mine.join("kept"), mine.clone()] {
            mode(&one, 0o555);
        }

        let done = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!((done.state.as_str(), done.error.as_deref()), ("ready", None));
        assert!(!half.exists());
        assert_eq!(std::fs::read_to_string(dest.join("kept/plan.md")).unwrap(), "x");
        assert_eq!((of(&dest), of(&dest.join("kept"))), (0o555, 0o555), "as read-only as the original");
        assert_eq!((of(&mine), of(&mine.join("kept"))), (0o555, 0o555), "the original is not opened up");

        for one in [&mine, &mine.join("kept"), &dest, &dest.join("kept")] {
            mode(one, 0o755);
        }
    }

    /// A copy that can't be made says why and leaves nothing half made; once
    /// the folder is back it is tried again.
    #[test]
    fn an_import_that_fails_midway_leaves_nothing_and_can_be_tried_again() {
        let dir = temp("import-fail");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        let workspace = crate::workspace::create_new(&store, "Import fail".into()).unwrap();

        let added = import(&store, &workspace.id, mine.to_str().unwrap()).unwrap();
        std::fs::rename(&mine, dir.join("moved")).unwrap();
        let failed = clone(&store, &workspace.id, &added.key).unwrap();
        assert_eq!(failed.state, "no-access");
        assert!(failed.error.as_deref().is_some_and(|e| e.contains("isn’t there anymore")), "{:?}", failed.error);
        assert!(std::fs::read_dir(&workspace.root).unwrap().next().is_none(), "nothing is left in the workspace's folder");

        std::fs::rename(dir.join("moved"), &mine).unwrap();
        assert_eq!(retry(&store, &workspace.id, &added.key).unwrap().state, "cloning");
        assert_eq!(clone(&store, &workspace.id, &added.key).unwrap().state, "ready");

        let other = dir.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let blocked = import(&store, &workspace.id, other.to_str().unwrap()).unwrap();
        std::fs::create_dir_all(&blocked.path).unwrap();
        std::fs::write(Path::new(&blocked.path).join("theirs.md"), "keep").unwrap();
        let failed = clone(&store, &workspace.id, &blocked.key).unwrap();
        assert!(failed.error.as_deref().is_some_and(|e| e.contains("Something else")), "{:?}", failed.error);
        assert!(Path::new(&blocked.path).join("theirs.md").exists(), "what was there stays");
        assert!(!staging(Path::new(&blocked.path)).exists());
    }

    /// A copy cut short by crewd stopping leaves no half copy: an import can
    /// be tried again, and a linked folder an earlier build was copying in, or
    /// failed to, stays linked with nothing to say.
    #[test]
    fn a_copy_cut_short_is_cleared_at_startup() {
        let dir = temp("cut");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        let other = dir.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let linked = crate::workspace::create(&store, "Cut short old".into(), mine.to_string_lossy().into()).unwrap();
        let fresh = crate::workspace::create_new(&store, "Cut short new".into()).unwrap();
        let key = linked.repos[0].key.clone();
        let set = |state: &str, error: Option<&str>| {
            store.with(|conn| {
                conn.execute("UPDATE placement_repos SET state = ?2, error = ?3 WHERE key = ?1", params![key, state, error])
            })
        };
        set("cloning", None).unwrap();
        let imported = import(&store, &fresh.id, other.to_str().unwrap()).unwrap();
        let half = [staging(&PathBuf::from(&linked.root).join("repos/mine")), staging(Path::new(&imported.path))];
        for one in &half {
            std::fs::create_dir_all(one.join("part")).unwrap();
        }

        settle_interrupted(&store).unwrap();
        let back = row(&store, &linked.id, &key);
        assert_eq!(
            (back.origin.as_str(), back.state.as_str(), back.error.as_deref()),
            ("local", "ready", None),
            "a folder being copied in stays linked"
        );
        set("ready", Some("why it failed")).unwrap();
        settle_interrupted(&store).unwrap();
        assert_eq!(row(&store, &linked.id, &key).error, None);
        assert_eq!(row(&store, &fresh.id, &imported.key).state, "no-access");
        assert!(half.iter().all(|one| !one.exists()), "no half copy is left");
        assert!(mine.join("README.md").exists());
    }

    fn now(store: &Store, id: &str) -> crate::workspace::Workspace {
        crate::workspace::get(store, id.into()).unwrap().unwrap()
    }

    fn text(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    /// Everything under `dir` byte for byte, with when each was last written.
    fn exactly(dir: &Path) -> Vec<(PathBuf, Option<Vec<u8>>, std::time::SystemTime)> {
        let mut all = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(at) = stack.pop() {
            let meta = std::fs::symlink_metadata(&at).unwrap();
            all.push((at.clone(), meta.is_file().then(|| std::fs::read(&at).unwrap()), meta.modified().unwrap()));
            if meta.is_dir() {
                stack.extend(std::fs::read_dir(&at).unwrap().flatten().map(|entry| entry.path()));
            }
        }
        all.sort();
        all
    }

    /// One opened on a repository with work not committed: it starts in its own
    /// folder, with the repository linked there and untouched. Its chats go on
    /// where they were, what is new starts in its folder, and its
    /// branches and processes are the repository's as before.
    #[test]
    fn a_workspace_from_before_starts_in_its_own_folder_with_its_repo_linked() {
        let dir = temp("own");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        git(&mine, &["remote", "add", "origin", "git@github.com:acme/shop.git"]);
        std::fs::write(mine.join("README.md"), "edited, not committed").unwrap();
        std::fs::write(mine.join("wip.md"), "mine").unwrap();
        let old = crate::workspace::create(&store, "Own shop".into(), text(&mine)).unwrap();
        let root = PathBuf::from(&old.root);
        let make = |kind: &str| {
            let (workspace, name, model) = (old.id.clone(), "One".to_string(), "claude-opus-5-5".to_string());
            crate::session::create(&store, workspace, kind.into(), name, "claude".into(), model, String::new(), "auto".into())
        };
        let (chat, early, bot) = (make("terminal").unwrap(), make("terminal").unwrap(), make("bot").unwrap());
        store.with(|conn| conn.execute("UPDATE sessions SET cwd = NULL WHERE id = ?1", params![early.id])).unwrap();
        crate::session::set_provider_session(&store, chat.id.clone(), "conversation".into()).unwrap();
        let dev = process_in(&store, &old.id, "site");
        assert_eq!(old.branch_base.path, Some(text(&mine)));
        let before = exactly(&mine);

        assert_eq!(start_in_own_folders(&store), Ok(1));

        assert_eq!(exactly(&mine), before, "not a byte of the original changed");
        let after = now(&store, &old.id);
        assert_eq!((after.path.as_str(), after.root.as_str()), (old.root.as_str(), old.root.as_str()));
        assert_eq!(std::fs::read_link(root.join("mine")).unwrap(), mine);
        assert_eq!((after.repos[0].origin.as_str(), after.repos[0].state.as_str()), ("linked", "ready"));
        assert_eq!(after.branch_base.path, Some(text(&mine)), "its branches are the repository's, as before");
        let cwd = |session: &crate::session::Session| crate::session::cwd(&store, session).unwrap();
        assert_eq!(cwd(&chat), text(&mine), "a conversation goes on in the folder it is kept by");
        let kept = crate::session::get(&store, chat.id.clone()).unwrap().unwrap();
        assert_eq!(kept.folder, Some(text(&mine)), "and the window is told");
        assert_eq!(kept.provider_session_id.as_deref(), Some("conversation"));
        assert_eq!(cwd(&early), text(&mine), "one that said no folder too");
        assert_eq!(cwd(&bot), text(&mine), "a bot's too, until its next one");
        assert_eq!(cwd(&make("terminal").unwrap()), old.root, "what is new starts in the workspace's folder");
        assert_eq!(runs_in(&store, &dev), "site", "in the repository, and in any worktree of it");
        for asked in [&mine, &mine.join("src"), &root] {
            assert_eq!(crate::workspace::resolve(&store, &text(asked)).unwrap(), Some(old.id.clone()));
        }

        assert_eq!(start_in_own_folders(&store), Ok(0), "once");
        settle_interrupted(&store).unwrap();
        ensure_all(&store).unwrap();
        assert_eq!(format!("{:?}", now(&store, &old.id)), format!("{after:?}"));
        assert_eq!(cwd(&chat), text(&mine));

        // Another repository beside it does not take its branches away.
        let other = dir.join("other");
        repo_with_commit(&other);
        let added = link(&store, &old.id, &text(&other)).unwrap();
        assert_eq!(now(&store, &old.id).branch_base.path, Some(text(&mine)));
        // Its branches go in the workspace's folder, and git keeps note of them in the repository.
        let tree = crate::workspace::add_worktree(&store, &text(&mine), "idea", Some(&old.id)).unwrap();
        assert!(Path::new(&tree.path).starts_with(root.join(".crew/worktrees").canonicalize().unwrap()), "{}", tree.path);
        assert!(mine.join(".git/worktrees/idea").is_dir());

        // Out of the workspace, or the workspace gone: only links go.
        let was = exactly(&other);
        remove(&store, &old.id, &added.key).unwrap();
        assert!(!root.join("other").is_symlink());
        assert_eq!(exactly(&other), was);
        let was = exactly(&mine);
        crate::workspace::delete(&store, old.id.clone()).unwrap();
        assert_eq!(exactly(&mine), was);
    }

    /// A folder that is no repository, one that is gone, and two of the same
    /// name: each workspace has its own folder and its own link.
    #[test]
    fn plain_missing_and_same_named_folders_are_linked_too() {
        let dir = temp("own-plain");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let open = |name: &str, at: &str| {
            let folder = dir.join(at);
            std::fs::create_dir_all(folder.join("site")).unwrap();
            std::fs::write(folder.join("plan.md"), name).unwrap();
            (crate::workspace::create(&store, name.into(), text(&folder)).unwrap(), folder)
        };
        let (one, notes) = open("Own notes", "a/notes");
        let (two, twin) = open("Own notes", "b/notes");
        let (gone, away) = open("Own gone", "c/gone");
        let ids = ["", "site", "/usr"].map(|cwd| process_in(&store, &one.id, cwd));
        let before = (exactly(&notes), exactly(&twin));
        std::fs::remove_dir_all(&away).unwrap();

        assert_eq!(start_in_own_folders(&store), Ok(3));
        ensure_all(&store).unwrap();
        assert_eq!((exactly(&notes), exactly(&twin)), before);
        for (workspace, folder) in [(&one, &notes), (&two, &twin), (&gone, &away)] {
            let after = now(&store, &workspace.id);
            assert_eq!(after.path, after.root);
            let link = Path::new(&after.root).join(&after.repos[0].name);
            assert_eq!(&std::fs::read_link(link).unwrap(), folder);
        }
        assert_ne!(one.root, two.root);
        assert_eq!(now(&store, &gone.id).repos[0].state, "missing");
        assert!(!away.exists(), "it is not made again");
        // It has no branches to run in, so they say where they ran.
        assert_eq!(ids.map(|id| runs_in(&store, &id)), [text(&notes), text(&notes.join("site")), "/usr".into()]);
    }

    /// One opened on a folder that holds its own (`~`): no link, which would
    /// loop, and its agents are told where that folder is.
    #[test]
    fn a_folder_that_holds_the_workspace_is_told_but_not_linked() {
        let dir = temp("own-holds");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let workspace = crate::workspace::create_new(&store, "Wide one".into()).unwrap();
        let above = PathBuf::from(&workspace.root).parent().unwrap().to_path_buf();
        store
            .with(|conn| conn.execute("UPDATE workspaces SET path = ?2 WHERE id = ?1", params![workspace.id, text(&above)]))
            .unwrap();
        let dev = process_in(&store, &workspace.id, "site");

        assert_eq!(start_in_own_folders(&store), Ok(1));
        let after = now(&store, &workspace.id);
        assert_eq!(after.path, after.root);
        assert_eq!((after.repos[0].state.as_str(), after.repos[0].error.as_deref()), ("overlap", Some("holds")));
        assert!(std::fs::read_dir(&after.root).unwrap().next().is_none());
        assert_eq!(runs_in(&store, &dev), text(&above.join("site")), "its processes stay where they ran");
        let told = store.with(|conn| linked_folders(conn, &workspace.id)).unwrap();
        assert_eq!(told, [Linked { name: None, path: text(&above) }]);
        assert_eq!(start_in_own_folders(&store), Ok(0));
    }

    /// Stopped half way, or with no way to make its folder, a workspace is as
    /// it was, and the next start finishes it. What took the link's name stays.
    #[test]
    fn one_that_cannot_move_stays_and_the_next_start_tries_again() {
        let dir = temp("own-retry");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("mine");
        repo_with_commit(&mine);
        let workspace = crate::workspace::create(&store, "Own retry".into(), text(&mine)).unwrap();
        let root = PathBuf::from(&workspace.root);
        std::fs::remove_dir_all(&root).unwrap();
        std::fs::write(&root, "in the way").unwrap();
        let chat = session_in(&store, &workspace.id);

        assert_eq!(start_in_own_folders(&store), Ok(0));
        assert_eq!(now(&store, &workspace.id).path, text(&mine));
        assert_eq!(chat, text(&mine));

        std::fs::remove_file(&root).unwrap();
        // The folder and the link made, and crewd stopped before the row said so.
        ensure(&store, &workspace.id).unwrap();
        assert_eq!(now(&store, &workspace.id).path, text(&mine));
        // And a folder of someone else's where the link was.
        std::fs::remove_file(root.join("mine")).unwrap();
        std::fs::create_dir(root.join("mine")).unwrap();
        std::fs::write(root.join("mine/theirs.md"), "keep").unwrap();

        assert_eq!(start_in_own_folders(&store), Ok(1));
        let after = now(&store, &workspace.id);
        assert_eq!((after.path.as_str(), after.repos[0].name.as_str()), (workspace.root.as_str(), "mine-2"));
        assert_eq!(std::fs::read_link(root.join("mine-2")).unwrap(), mine);
        assert!(root.join("mine/theirs.md").exists());
    }

    #[test]
    fn a_folder_with_too_much_in_it_is_refused() {
        let home = std::env::var("HOME").unwrap();
        for folder in ["/", "/etc", "/usr", "/proc/self", "/dev", &home, &format!("{home}/.."), &format!("{home}/../..")] {
            if Path::new(folder).is_dir() {
                assert!(inspect_folder(folder).is_err_and(|why| why.contains("Pick")), "{folder}");
            }
        }
        let crew = crate::paths::layout();
        std::fs::create_dir_all(crew.data.join("media")).unwrap();
        std::fs::create_dir_all(crew.workspaces.join("one/site")).unwrap();
        for ours in [&crew.data, &crew.data.join("media"), &crew.workspaces] {
            assert!(inspect_folder(&text(ours)).is_err(), "{ours:?}");
        }
        assert!(inspect_folder(&text(&crew.workspaces.join("one/site"))).is_ok());
        assert!(inspect_folder(&text(&temp("small"))).is_ok());
    }

    /// A folder inside a repository is linked alone; one copied by an earlier
    /// Crew is not linked as well.
    #[test]
    fn a_part_of_a_repo_is_linked_alone_and_a_copied_folder_not_twice() {
        let dir = temp("link-part");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let repo = dir.join("repo");
        repo_with_commit(&repo);
        git(&repo, &["remote", "add", "origin", "git@github.com:acme/mono.git"]);
        std::fs::create_dir_all(repo.join("docs")).unwrap();
        let notes = dir.join("notes");
        std::fs::create_dir_all(&notes).unwrap();
        let workspace = crate::workspace::create_new(&store, "Parts".into()).unwrap();
        let docs = link(&store, &workspace.id, &text(&repo.join("docs"))).unwrap();
        assert_eq!((docs.origin.as_str(), docs.state.as_str()), ("folder", "ready"));
        assert_eq!(inspect_folder(&text(&repo.join("docs"))).unwrap().key, None);
        assert_eq!(inspect_folder(&text(&repo)).unwrap().key.as_deref(), Some("github.com/acme/mono"));
        assert_eq!(link(&store, &workspace.id, &text(&repo)).unwrap().origin, "linked");

        let copied = import(&store, &workspace.id, &text(&notes)).unwrap();
        clone(&store, &workspace.id, &copied.key).unwrap();
        assert!(link(&store, &workspace.id, &text(&notes)).is_err_and(|why| why.contains("already in the workspace")));
        settle_interrupted(&store).unwrap();
        ensure_all(&store).unwrap();
        assert_eq!(row(&store, &workspace.id, &copied.key).state, "ready", "the copies there are stay");
    }

    /// Home left in its old folder by an early v64 gets one of its own; its
    /// sessions keep the folder they started in.
    #[test]
    fn home_moves_into_a_folder_of_its_own_once() {
        let dir = temp("home-move");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let home = crate::workspace::home(&store).unwrap();
        let old = dir.join("Crew");
        std::fs::create_dir_all(&old).unwrap();
        store
            .with(|conn| {
                conn.execute("UPDATE workspaces SET path = ?2, root = ?2 WHERE id = ?1", params![home.id, old.to_string_lossy()])
            })
            .unwrap();
        let errands = session_in(&store, &home.id);
        assert_eq!(errands, old.to_string_lossy());
        let ids = ["", "site", "/usr"].map(|cwd| process_in(&store, &home.id, cwd));

        assert_eq!(home_in_own_folder(&store), Ok(true));
        let now = crate::workspace::home(&store).unwrap();
        assert_eq!(now.path, now.root);
        assert!(Path::new(&now.root).starts_with(crate::paths::workspaces()) && Path::new(&now.root).is_dir());
        let first = crate::session::list_all(&store).unwrap().into_iter().find(|s| s.workspace_id == home.id).unwrap();
        assert_eq!(crate::session::cwd(&store, &first).unwrap(), errands);
        assert_eq!(ids.map(|id| runs_in(&store, &id)), [errands.clone(), format!("{errands}/site"), "/usr".into()]);
        assert_eq!(home_in_own_folder(&store), Ok(false), "once");
    }

    /// The names the window shows before the workspace is made are the ones
    /// it gets: two repos called the same are `shop` and `shop-2`.
    #[test]
    fn a_preview_names_each_repo_as_it_will_be_saved() {
        let dir = temp("preview");
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let mine = dir.join("work/shop");
        std::fs::create_dir_all(&mine).unwrap();
        let source = |url: Option<&str>, path: Option<&Path>| crew_protocol::RepoSource {
            url: url.map(str::to_string),
            path: path.map(|path| path.to_string_lossy().into_owned()),
        };
        let shown = preview(
            &store,
            "Online store",
            &[
                source(Some("https://ghp_x@github.com/acme/shop.git"), None),
                source(Some("git@gitlab.com:other/shop.git"), None),
                source(None, Some(&mine)),
                source(None, Some(&dir.join("nope"))),
                source(Some("https://github.com/acme/web"), None),
            ],
        )
        .unwrap();
        assert!(shown.root.ends_with("/online-store"), "{}", shown.root);
        let names: Vec<Option<&str>> = shown.names.iter().map(Option::as_deref).collect();
        assert_eq!(names, vec![Some("shop"), Some("shop-2"), Some("shop-3"), None, Some("web")]);
    }
}

/// A database from before v64, as `tests/fixtures/pre-central.sql` keeps it:
/// Home, two workspaces named "Tienda" (one a git repo with a remote, one a
/// plain folder), one named "Tienda 2", a bot with a folder under the old work
/// dir, and a session on a worktree.
#[cfg(test)]
mod migration_tests {
    use super::*;

    fn listing(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = Vec::new();
        for entry in walk(dir) {
            names.push(entry.strip_prefix(dir).unwrap().to_string_lossy().into_owned());
        }
        names.sort();
        names
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut all = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            all.push(path.clone());
            if path.is_dir() && !path.is_symlink() {
                all.extend(walk(&path));
            }
        }
        all
    }

    #[test]
    fn a_database_from_before_roots_keeps_every_folder_where_it_was() {
        let root = crate::test_dir::root().join(format!("crew-v64-{}", uuid::Uuid::new_v4()));
        let at = |rel: &str| root.join(rel);
        for dir in [
            "home",
            "a/src",
            "b",
            "c",
            "a/.crew-worktrees/fix-checkout",
            "old/workspaces/tienda/bots/ceci",
            "workspaces/tienda-3",
        ] {
            std::fs::create_dir_all(at(dir)).unwrap();
        }
        std::fs::write(at("a/src/app.js"), "x").unwrap();
        std::fs::write(at("b/notes.md"), "y").unwrap();
        std::fs::write(at("old/workspaces/tienda/bots/ceci/plan.md"), "z").unwrap();
        let ok = std::process::Command::new("git").args(["init", "-q"]).current_dir(at("a")).status().unwrap();
        assert!(ok.success());
        let ok = std::process::Command::new("git")
            .args(["remote", "add", "origin", "git@github.com:acme/shop.git"])
            .current_dir(at("a"))
            .status()
            .unwrap();
        assert!(ok.success());
        let before: Vec<_> = ["home", "a", "b", "c", "old"].iter().map(|dir| listing(&at(dir))).collect();

        let sql = include_str!("../tests/fixtures/pre-central.sql").replace("{{ROOT}}", &root.to_string_lossy());
        let path = root.join("crew.sqlite3");
        rusqlite::Connection::open(&path).unwrap().execute_batch(&sql).unwrap();
        let store = Store::open(path).unwrap();
        // The migration takes the workspaces folder it is handed; run it again
        // as it would at release, against a folder beside the test's.
        let workspaces = at("workspaces");
        store
            .with(|conn| {
                // Home as the fixture has it: opening the store moved it.
                conn.execute(
                    "UPDATE workspaces SET path = ?1 WHERE id = (SELECT value FROM app_state WHERE key = 'home_workspace_id')",
                    params![at("home").to_string_lossy()],
                )?;
                conn.execute_batch(
                    "DROP INDEX workspaces_slug_idx; DROP TABLE placement_repos;
                     ALTER TABLE workspaces DROP COLUMN slug; ALTER TABLE workspaces DROP COLUMN root;
                     ALTER TABLE sessions DROP COLUMN cwd;",
                )?;
                conn.execute("DELETE FROM processes", [])?;
                for (id, at, cwd) in
                    [("whole", "home", ""), ("part", "home", "site"), ("fixed", "home", "/usr"), ("theirs", "a", "src")]
                {
                    conn.execute(
                        "INSERT INTO processes (id, workspace_id, name, command, cwd, created_at, updated_at)
                         VALUES (?1, (SELECT id FROM workspaces WHERE path = ?2), ?1, 'true', ?3, 0, 0)",
                        params![id, root.join(at).to_string_lossy(), cwd],
                    )?;
                }
                Ok(())
            })
            .unwrap();
        store.with_tx(|tx| migrate_v64(tx, &workspaces).map_err(|e| e.to_string())).unwrap();

        let after: Vec<_> = ["home", "a", "b", "c", "old"].iter().map(|dir| listing(&at(dir))).collect();
        assert_eq!(before, after, "nothing was moved, made or removed in the user's folders");

        let all = crate::workspace::list(&store).unwrap();
        let by = |path: &str| all.iter().find(|workspace| workspace.path == at(path).to_string_lossy()).unwrap().clone();
        let (a, b, c) = (by("a"), by("b"), by("c"));
        let home = all.iter().find(|workspace| workspace.home).unwrap().clone();
        assert_eq!(home.root, home.path, "Home starts in a folder of its own");
        assert_eq!(home.root, workspaces.join(&home.slug).to_string_lossy());
        assert_eq!(home.repos.len(), 0, "its old folder is not taken in");
        assert_eq!(a.slug, "tienda", "the first keeps the plain slug");
        assert_eq!(c.slug, "tienda-2", "a name that is already a suffix keeps it");
        assert_eq!(b.slug, "tienda-4", "the second steps past tienda-2 (a name) and tienda-3 (a folder on disk)");
        assert_eq!(a.root, workspaces.join("tienda").to_string_lossy());
        assert_eq!(a.repos.len(), 1);
        assert_eq!((a.repos[0].key.as_str(), a.repos[0].origin.as_str()), ("github.com/acme/shop", "linked"));
        assert_eq!(a.repos[0].path, a.path);
        assert_eq!(b.repos[0].origin, "folder", "a folder that is no repo is linked as a folder");
        assert!(b.repos[0].key.starts_with("folder:"), "{}", b.repos[0].key);

        // The bot keeps its folder, where it was.
        let ceci = store
            .with(|conn| conn.query_row("SELECT id FROM bots WHERE name = 'Ceci'", [], |row| row.get::<_, String>(0)))
            .unwrap();
        let folder = crate::bot_folder::get(&store, &ceci).unwrap().unwrap();
        assert_eq!(folder, at("old/workspaces/tienda/bots/ceci"));
        assert!(folder.join("plan.md").exists());

        // Each session goes on starting where it did.
        for session in crate::session::list_all(&store).unwrap() {
            let cwd = crate::session::cwd(&store, &session).unwrap();
            let expected = match session.name.as_str() {
                "Fix checkout" => at("a/.crew-worktrees/fix-checkout"),
                "Errands" => at("home"),
                "Notes" => at("b"),
                "Ceci" => at("a"),
                other => panic!("{other}"),
            };
            assert_eq!(cwd, expected.to_string_lossy(), "{}", session.name);
        }
        let started: Vec<Option<String>> =
            store.with(|conn| conn.prepare("SELECT cwd FROM sessions")?.query_map([], |row| row.get(0))?.collect()).unwrap();
        assert!(started.iter().all(Option::is_some), "every session knows the folder it started in");

        // So does each process: Home's no longer has the folder they ran in.
        let runs_in = |id: &str| -> String {
            store.with(|conn| conn.query_row("SELECT cwd FROM processes WHERE id = ?1", params![id], |row| row.get(0))).unwrap()
        };
        assert_eq!(runs_in("whole"), at("home").to_string_lossy());
        assert_eq!(runs_in("part"), at("home/site").to_string_lossy());
        assert_eq!(runs_in("fixed"), "/usr");
        assert_eq!(runs_in("theirs"), "src", "its workspace stays in its folder");

        // Its folders come at startup, beside the user's, and only links point back.
        ensure_all(&store).unwrap();
        assert_eq!(before, ["home", "a", "b", "c", "old"].iter().map(|dir| listing(&at(dir))).collect::<Vec<_>>());
        assert_eq!(std::fs::read_link(workspaces.join("tienda/a")).unwrap(), at("a"));
        assert!(workspaces.join("tienda-4").is_dir());
    }
}
