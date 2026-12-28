use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::store::{now_millis, read_state, set_order, write_state, Store};

const ACTIVE_WORKSPACE_KEY: &str = "active_workspace_id";
/// The workspace with no project: where sessions go when there is no folder to give them.
const HOME_WORKSPACE_KEY: &str = "home_workspace_id";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_at: i64,
    /// Home: the window's own workspace, not a project the user opened.
    #[serde(default)]
    pub home: bool,
    /// Its name as a folder name, fixed when it was made.
    #[serde(default)]
    pub slug: String,
    /// Its own folder on this machine (see `placement`).
    #[serde(default)]
    pub root: String,
    /// The repositories it works with.
    #[serde(default)]
    pub repos: Vec<crate::placement::Repo>,
    /// The repository its branches come from, or why it has none: see `base_of`.
    #[serde(default)]
    pub branch_base: crew_protocol::BranchBase,
    /// While it has no folder here: how many repositories getting it ready would bring.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_copy: Option<u32>,
}

/// A workspace of the list every machine shares, with no folder on this one
/// (`central_registry::prepare`).
pub const NOT_HERE_YET: &str = "This workspace isn’t set up on this machine. Add the machine in the workspace’s settings.";

/// Whether `id` is one of those.
pub fn not_here_yet(store: &Store, id: &str) -> Result<bool, String> {
    store.with(|conn| conn.prepare_cached("SELECT 1 FROM workspaces WHERE id = ?1 AND path = ''")?.exists([id]))
}

/// The repository a workspace's branches come from, or why it has none.
/// Its own folder is no repository: its one repository is the base, linked or
/// cloned, and with none, or several, there is no branch to make yet. One that
/// was opened on a repository goes on with that one, `of_several`
/// (`placement::branch_repo`), whatever is beside it.
fn base_of(workspace: &Workspace, of_several: Option<&str>) -> crew_protocol::BranchBase {
    let blocked = |why: &str| crew_protocol::BranchBase { path: None, blocked: Some(why.to_string()) };
    if workspace.path.is_empty() {
        return blocked(NOT_HERE_YET);
    }
    if workspace.root.is_empty() || workspace.path != workspace.root {
        return crew_protocol::BranchBase { path: Some(workspace.path.clone()), blocked: None };
    }
    match base_repos(workspace, of_several) {
        [] => blocked("Branches start from a repository. Add one in the workspace’s settings."),
        [repo] if repo.state == "missing" && !is_copy(repo) => {
            blocked("Its folder can’t be found right now. Connect its disk, or put it back where it was.")
        }
        [repo] if repo.key.starts_with("folder:") => blocked("Its folder isn’t a repository, so it has no branches."),
        // One that holds the workspace's folder has no link, and works all the same.
        [repo] if !matches!(repo.state.as_str(), "ready" | "overlap") => blocked("Its repository isn’t ready yet."),
        [repo] => crew_protocol::BranchBase { path: Some(repo.path.clone()), blocked: None },
        _ => blocked("Branches across several repositories are coming soon."),
    }
}

/// The repositories `base_of` chooses from: the one it was opened on, or all it has.
fn base_repos<'a>(workspace: &'a Workspace, of_several: Option<&str>) -> &'a [crate::placement::Repo] {
    let one = workspace.repos.iter().find(|repo| Some(repo.key.as_str()) == of_several).map(std::slice::from_ref);
    one.unwrap_or(&workspace.repos)
}

/// A repo Crew made the folder of, unlike one it links to.
fn is_copy(repo: &crate::placement::Repo) -> bool {
    matches!(repo.origin.as_str(), "cloned" | "imported")
}

/// The folder a workspace's processes run in: the checkout its branches come
/// from, or its own when it has none, or several. A checkout that isn't there
/// now is an error in words for the person: its processes were written for it,
/// and would do anything in another folder.
pub fn base_folder(store: &Store, id: &str) -> Result<String, String> {
    let workspace = get(store, id.to_string())?.ok_or("Workspace not found")?;
    if let Some(path) = workspace.branch_base.path {
        return Ok(path);
    }
    if workspace.path.is_empty() {
        return Err(NOT_HERE_YET.into());
    }
    let of_several = store.with(|conn| crate::placement::branch_repo(conn, id))?;
    match base_repos(&workspace, of_several.as_deref()) {
        [repo] if !matches!(repo.state.as_str(), "ready" | "overlap") => Err(match repo.state.as_str() {
            "cloning" => format!("\"{}\" is still being copied. Try again when it’s done.", repo.name),
            "missing" => format!(
                "\"{}\" can’t be found in {}. Connect its disk, or put its folder back, and try again.",
                repo.name, repo.path
            ),
            _ => format!("\"{}\" couldn’t be copied. Try it again in the workspace’s settings.", repo.name),
        }),
        _ => Ok(workspace.path),
    }
}

/// The folder a workspace's branches come from: the one git makes its
/// worktrees from and lists them in. An error says, in words for the person,
/// why it has none.
pub fn branch_base(store: &Store, id: &str) -> Result<String, String> {
    let workspace = get(store, id.to_string())?.ok_or_else(|| "Workspace not found".to_string())?;
    match workspace.branch_base {
        crew_protocol::BranchBase { path: Some(path), .. } => Ok(path),
        crew_protocol::BranchBase { blocked, .. } => Err(blocked.unwrap_or_else(|| "It has no branches".into())),
    }
}

/// `worktree::add`, in the folder of the workspace whose repository `path` is:
/// a branch is the workspace's, wherever the repository is. Several can link
/// to one repository, so `workspace` says whose; without it (a window from
/// before it was sent), the first that has it.
pub fn add_worktree(
    store: &Store,
    path: &str,
    branch: &str,
    workspace: Option<&str>,
) -> Result<crate::worktree::Worktree, String> {
    let main = canonical(std::path::Path::new(&crate::worktree::main_checkout(path)?));
    let is_main = |path: &str| canonical(std::path::Path::new(path)) == main;
    let mut theirs: Vec<Workspace> = list(store)?
        .into_iter()
        .filter(|workspace| !workspace.root.is_empty() && workspace.path == workspace.root)
        .filter(|workspace| workspace.repos.iter().any(|repo| is_main(&repo.path)))
        .collect();
    let asked = theirs.iter().position(|one| Some(one.id.as_str()) == workspace).unwrap_or(0);
    let root = (!theirs.is_empty())
        .then(|| theirs.swap_remove(asked))
        .map(|workspace| crate::placement::own_dir(std::path::Path::new(&workspace.root), "worktrees"));
    crate::worktree::add_under(&root.unwrap_or_else(crate::paths::worktrees), path, branch)
}

/// Before a terminal opens in `folder`: a workspace's own folder that someone
/// deleted is made again, empty, as the next start of crewd would.
/// Any other one that isn't there is refused: a shell that opens somewhere
/// else without a word runs what is typed in the wrong place.
pub fn open_terminal_in(store: &Store, folder: &str) -> Result<(), String> {
    let path = std::path::Path::new(folder);
    if folder.is_empty() || path.is_dir() {
        return Ok(());
    }
    let own = list(store)?.into_iter().find(|workspace| !workspace.root.is_empty() && path.starts_with(&workspace.root));
    if let Some(own) = own.filter(|own| !std::path::Path::new(&own.root).exists()) {
        tracing::warn!(workspace_id = %own.id, "workspace.folder_made_again");
        crate::placement::restore(store, &own.id)?;
    }
    if path.is_dir() {
        return Ok(());
    }
    Err(format!("This terminal’s folder can’t be found: {folder}. Put it back where it was, or open another terminal."))
}

/// The workspace whose folders hold `folder`, the closest when they nest.
pub fn holding(store: &Store, folder: &str) -> Option<String> {
    let folder = std::path::Path::new(folder);
    let rows: Vec<(String, String, String)> = store
        .with(|conn| {
            conn.prepare_cached("SELECT id, path, COALESCE(root, '') FROM workspaces")?
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect()
        })
        .ok()?;
    rows.into_iter()
        .flat_map(|(id, path, root)| [(id.clone(), path), (id, root)])
        .filter(|(_, own)| !own.is_empty() && folder.starts_with(own))
        .max_by_key(|(_, own)| own.len())
        .map(|(id, _)| id)
}

const COLUMNS: &str = "id, name, path, created_at, slug, COALESCE(root, '')";

pub fn list(store: &Store) -> Result<Vec<Workspace>, String> {
    seen_again(store, None);
    store.with(|conn| {
        let home = read_state(conn, HOME_WORKSPACE_KEY)?;
        let mut stmt =
            conn.prepare_cached(&format!("SELECT {COLUMNS} FROM workspaces ORDER BY sort_order ASC, created_at ASC"))?;
        let rows = stmt.query_map([], |row| row_to_workspace(row, home.as_deref()))?;
        let mut all: Vec<Workspace> = rows.collect::<rusqlite::Result<_>>()?;
        let mut repos = conn.prepare_cached(
            "SELECT key, also, name, path, origin, state, url, error, workspace_id FROM placement_repos
             ORDER BY created_at ASC, rowid ASC",
        )?;
        // Read as `placement` reads one: an address never shows its credentials.
        let rows = repos.query_map([], |row| Ok((row.get::<_, String>(8)?, crate::placement::row_to_repo(row)?)))?;
        for row in rows {
            let (id, repo) = row?;
            if let Some(workspace) = all.iter_mut().find(|workspace| workspace.id == id) {
                workspace.repos.push(repo);
            }
        }
        for workspace in &mut all {
            workspace.branch_base = base_of(workspace, crate::placement::branch_repo(conn, &workspace.id)?.as_deref());
            if workspace.path.is_empty() {
                workspace.to_copy = to_copy(conn, &workspace.id)?;
            }
        }
        Ok(all)
    })
}

/// How many of the list's repositories `central_registry::prepare` would clone or copy here: one with no address
/// that is only on another machine stays there.
fn to_copy(conn: &rusqlite::Connection, id: &str) -> rusqlite::Result<Option<u32>> {
    let shared = crate::central_registry::global_id(conn, id)?;
    let node = crate::placement::node_id(conn)?;
    let count = crate::central_registry::repos_in(conn, Some(&shared))?
        .into_iter()
        .filter(|repo| {
            let here = repo.folder_node.as_ref() == Some(&node);
            repo.url.is_some() || (here && repo.folder_path.as_deref().is_some_and(|at| std::path::Path::new(at).is_dir()))
        })
        .count();
    Ok((count > 0).then_some(count as u32))
}

fn row_to_workspace(row: &rusqlite::Row, home: Option<&str>) -> rusqlite::Result<Workspace> {
    let id: String = row.get(0)?;
    Ok(Workspace {
        home: home == Some(id.as_str()),
        id,
        name: row.get(1)?,
        path: row.get(2)?,
        created_at: row.get(3)?,
        slug: row.get(4)?,
        root: row.get(5)?,
        repos: Vec::new(),
        branch_base: Default::default(),
        to_copy: None,
    })
}

/// The folders it links to are looked at before it is read. What can't be
/// looked at stays as it was: it is no reason not to show the workspace.
fn seen_again(store: &Store, id: Option<&str>) {
    if let Err(error) = crate::placement::look_again(store, id) {
        tracing::warn!(error = %crate::trace::error_text(&error), "placement.look_again_failed");
    }
}

pub fn get(store: &Store, id: String) -> Result<Option<Workspace>, String> {
    seen_again(store, Some(&id));
    let found = store.with(|conn| {
        let home = read_state(conn, HOME_WORKSPACE_KEY)?;
        conn.prepare_cached(&format!("SELECT {COLUMNS} FROM workspaces WHERE id = ?1"))?
            .query_row(params![id], |row| row_to_workspace(row, home.as_deref()))
            .optional()
    })?;
    match found {
        Some(mut workspace) => {
            workspace.repos = crate::placement::repos(store, &workspace.id)?;
            let of_several = store.with(|conn| crate::placement::branch_repo(conn, &workspace.id))?;
            workspace.branch_base = base_of(&workspace, of_several.as_deref());
            if workspace.path.is_empty() {
                workspace.to_copy = store.with(|conn| to_copy(conn, &workspace.id))?;
            }
            Ok(Some(workspace))
        }
        None => Ok(None),
    }
}

/// Home, made the first time the window asks for it: a workspace like any
/// other, in a folder of its own, that can't be removed. Its folder is made
/// again if it was removed, so its sessions still have somewhere to start.
pub fn home(store: &Store) -> Result<Workspace, String> {
    let id: Option<String> = store.with(|conn| read_state(conn, HOME_WORKSPACE_KEY))?;
    if let Some(found) = id.map(|id| get(store, id)).transpose()?.flatten() {
        std::fs::create_dir_all(&found.path).map_err(|e| format!("{}: {e}", found.path))?;
        crate::placement::ensure(store, &found.id)?;
        return Ok(found);
    }
    let id = insert(store, "Home".into(), String::new(), Kind::New)?.id;
    store.with(|conn| write_state(conn, HOME_WORKSPACE_KEY, Some(&id)))?;
    get(store, id)?.ok_or_else(|| "Home was not saved".into())
}

/// A workspace opened on a folder of the user's, as they were made before every
/// one worked in its own folder: its sessions start in the user's until crewd
/// starts again (`placement::start_in_own_folders`). The window makes none like
/// this; the tests do, to have one from before.
pub fn create(store: &Store, name: String, path: String) -> Result<Workspace, String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("{path}: Not a directory"));
    }
    insert(store, name, path, Kind::Opened)
}

/// A workspace made from a name alone: its own folder is where its sessions
/// start, and its repos are added to it (`placement::link`, `add_clone`).
pub fn create_new(store: &Store, name: String) -> Result<Workspace, String> {
    insert(store, name, String::new(), Kind::New)
}

#[derive(PartialEq)]
enum Kind {
    /// On a folder of the user's.
    Opened,
    /// In a folder of its own.
    New,
}

fn insert(store: &Store, name: String, path: String, kind: Kind) -> Result<Workspace, String> {
    insert_in(store, name, path, kind, &crate::paths::workspaces())
}

/// `insert`, with the folder the workspaces' own folders go in.
fn insert_in(store: &Store, name: String, path: String, kind: Kind, workspaces: &std::path::Path) -> Result<Workspace, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Workspace name is required".into());
    }
    let made = store.with_tx(|conn| {
        // Home is each machine's to make: it joins the shared one later.
        if read_state(conn, HOME_WORKSPACE_KEY).map_err(|e| e.to_string())?.is_some() {
            crate::central_registry::may_edit(conn)?;
        }
        if kind != Kind::New {
            let existing: Option<String> = conn
                .query_row("SELECT name FROM workspaces WHERE path = ?1", params![path], |row| row.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(name) = existing {
                return Err(format!("Already open as \"{name}\""));
            }
        }
        let slug = loop {
            let slug = crate::placement::free_slug(conn, &name, workspaces).map_err(|e| e.to_string())?;
            if kind != Kind::New {
                break slug;
            }
            // Made here, and only if no one else made it first (another
            // environment, or a test, using the same workspaces folder): two
            // workspaces never share one. One made first takes the next name.
            std::fs::create_dir_all(workspaces).map_err(|e| format!("{}: {e}", workspaces.display()))?;
            match std::fs::create_dir(workspaces.join(&slug)) {
                Ok(()) => break slug,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("{}: {e}", workspaces.join(&slug).display())),
            }
        };
        let root = workspaces.join(&slug).to_string_lossy().into_owned();
        let path = if kind == Kind::New { root.clone() } else { path.clone() };
        let workspace = Workspace {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.clone(),
            path,
            created_at: now_millis(),
            home: false,
            slug,
            root,
            repos: Vec::new(),
            branch_base: Default::default(),
            to_copy: None,
        };
        conn.execute(
            "INSERT INTO workspaces (id, name, path, created_at, sort_order, slug, root) VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)",
            params![workspace.id, workspace.name, workspace.path, workspace.created_at, workspace.slug, workspace.root],
        )
        .map_err(|e| {
            if kind == Kind::New {
                // The folder it made, still empty: no workspace, no folder.
                let _ = std::fs::remove_dir(&workspace.root);
            }
            e.to_string()
        })?;
        if kind == Kind::Opened {
            // Its folder, as its first repo: linked, never written in.
            let node = crate::placement::node_id(conn).map_err(|e| e.to_string())?;
            let root = std::path::PathBuf::from(&workspace.root);
            crate::placement::insert_linked(conn, &workspace.id, std::path::Path::new(&workspace.path), &node, &root)
                .map_err(|e| e.to_string())?;
        }
        Ok(workspace)
    })?;
    crate::placement::ensure(store, &made.id)?;
    get(store, made.id)?.ok_or_else(|| "The workspace was not saved".into())
}

pub fn rename(store: &Store, id: String, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Workspace name is required".into());
    }
    store.with_tx(|conn| {
        crate::central_registry::may_edit(conn)?;
        conn.execute("UPDATE workspaces SET name = ?2 WHERE id = ?1", params![id, name]).map(drop).map_err(|e| e.to_string())
    })
}

/// What the user wrote about the workspace for every session and bot that
/// works in it; empty when nothing.
pub fn description(store: &Store, id: &str) -> Result<String, String> {
    store.with(|conn| {
        conn.query_row("SELECT description FROM workspaces WHERE id = ?1", params![id], |row| row.get(0)).or_else(|error| {
            if error == rusqlite::Error::QueryReturnedNoRows {
                Ok(String::new())
            } else {
                Err(error)
            }
        })
    })
}

pub fn set_description(store: &Store, id: &str, description: &str) -> Result<(), String> {
    store.with_tx(|conn| {
        crate::central_registry::may_edit(conn)?;
        conn.execute("UPDATE workspaces SET description = ?2 WHERE id = ?1", params![id, description.trim()])
            .map(drop)
            .map_err(|e| e.to_string())
    })
}

/// Why `delete` would refuse `id`, asked before anything it runs is stopped. Home is the only workspace kept.
pub fn check_removable(store: &Store, id: &str) -> Result<(), String> {
    check_not_home(store, id)?;
    store.with_tx(crate::central_registry::may_edit)
}

fn check_not_home(store: &Store, id: &str) -> Result<(), String> {
    if store.with(|conn| read_state(conn, HOME_WORKSPACE_KEY))?.as_deref() == Some(id) {
        return Err("Home cannot be removed".into());
    }
    Ok(())
}

/// The chrome it kept goes with it: its tab strip, one per worktree, the worktree it had on screen,
/// and what was typed on its start screen and never sent. The drafts of its sessions go with their
/// rows (see `session::MIGRATION_V63`), and its sessions, rules, bots and repos with its row.
///
/// Its folder stays on disk, with all it holds: its clones, branches with work not yet saved,
/// what its sessions wrote there, its bots' folders and screenshots. Only its links to folders of the user's go:
/// those folders were never its to touch.
pub fn delete(store: &Store, id: String) -> Result<(), String> {
    check_removable(store, &id)?;
    forget(store, id)
}

/// `delete`, for one the list every machine shares no longer has.
pub fn forget(store: &Store, id: String) -> Result<(), String> {
    check_not_home(store, &id)?;
    let under_way = crate::placement::clones_of(store, &id)?;
    if let Err(error) = crate::placement::unlink_all(store, &id) {
        tracing::warn!(workspace_id = %id, error = %crate::trace::error_text(&error), "placement.links_kept");
    }
    store.with(|conn| {
        conn.execute("DELETE FROM workspaces WHERE id = ?1", params![id])?;
        crate::placement::forget(conn, &id)?;
        conn.execute(
            "DELETE FROM app_state WHERE key IN (?1, ?2, ?3) OR substr(key, 1, length(?4)) = ?4 OR substr(key, 1, length(?5)) = ?5",
            params![
                format!("tabs:{id}"),
                format!("worktree:{id}"),
                format!("draft:start:{id}"),
                format!("tabs:{id}@"),
                format!("{}{id}:", crate::placement::COPY_KEY)
            ],
        )
    })?;
    crate::placement::stop_clones(&under_way);
    crate::workspace_icon::forget_upload(store, &id);
    Ok(())
}

/// The workspace a caller outside Crew means: an id as it is, or a path
/// inside a workspace's folder, inside a folder it links to, or inside one of
/// its sessions' worktrees. The
/// deepest folder wins, so a worktree kept inside the repo is its own answer
/// and not the repo's.
///
/// A worktree no session runs in is still the workspace's: git knows which
/// checkout it belongs to, and that checkout is a workspace folder.
pub fn resolve(store: &Store, id_or_path: &str) -> Result<Option<String>, String> {
    let needle = id_or_path.trim();
    if needle.is_empty() {
        return Ok(None);
    }
    if let Some(found) = get(store, needle.to_string())? {
        return Ok(Some(found.id));
    }
    let path = std::path::Path::new(needle);
    if !path.is_absolute() {
        return Ok(None);
    }
    let path = canonical(path);
    let mut roots: Vec<(std::path::PathBuf, String)> = list(store)?
        .into_iter()
        .filter(|workspace| !workspace.path.is_empty())
        .flat_map(|workspace| {
            let linked = workspace.repos.into_iter().map(|repo| repo.path);
            let folders: Vec<String> = std::iter::once(workspace.path).chain(linked).collect();
            folders.into_iter().map(move |folder| (canonical(std::path::Path::new(&folder)), workspace.id.clone()))
        })
        .collect();
    for session in crate::session::list_all(store)? {
        if let Some(worktree) = session.worktree {
            roots.push((canonical(std::path::Path::new(&worktree)), session.workspace_id));
        }
    }
    let deepest = |target: &std::path::Path| {
        roots
            .iter()
            .filter(|(root, _)| target.starts_with(root))
            .max_by_key(|(root, _)| root.components().count())
            .map(|(_, id)| id.clone())
    };
    if let Some(id) = deepest(&path) {
        return Ok(Some(id));
    }
    Ok(crate::worktree::main_checkout(&path.to_string_lossy())
        .ok()
        .and_then(|main| deepest(&canonical(std::path::Path::new(&main)))))
}

/// Symlinks resolved, so `/tmp` and `/private/tmp` are one folder. A path that
/// is gone is compared as it was written.
fn canonical(path: &std::path::Path) -> std::path::PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

pub fn reorder(store: &Store, ids: Vec<String>) -> Result<(), String> {
    store.with(|conn| set_order(conn, "workspaces", &ids))
}

pub fn active_get(store: &Store) -> Result<Option<String>, String> {
    store.with(|conn| read_state(conn, ACTIVE_WORKSPACE_KEY))
}

pub fn active_set(store: &Store, id: Option<String>) -> Result<(), String> {
    store.with(|conn| write_state(conn, ACTIVE_WORKSPACE_KEY, id.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-ws-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        Store::open(dir.join("crew.sqlite3")).expect("store")
    }

    #[test]
    fn branches_come_from_the_folder_opened_or_the_one_repository_ready() {
        let repo = |origin: &str, state: &str, path: &str| crate::placement::Repo {
            key: path.into(),
            also: vec![],
            name: "shop".into(),
            path: path.into(),
            origin: origin.into(),
            state: state.into(),
            url: None,
            error: None,
        };
        let made = |repos: Vec<crate::placement::Repo>| Workspace {
            id: "w".into(),
            name: "Shop".into(),
            path: "/ws/shop".into(),
            created_at: 0,
            home: false,
            slug: "shop".into(),
            root: "/ws/shop".into(),
            repos,
            branch_base: Default::default(),
            to_copy: None,
        };
        let base = |w: &Workspace| base_of(w, None);
        let from = |path: &str| crew_protocol::BranchBase { path: Some(path.into()), blocked: None };
        let blocked = |w: &Workspace| base(w).blocked.expect("blocked");

        let opened = Workspace { path: "/Users/me/shop".into(), ..made(vec![repo("linked", "ready", "/Users/me/shop")]) };
        assert_eq!(base(&opened), from("/Users/me/shop"), "opened on a folder: that folder");
        let older = Workspace { root: String::new(), ..made(vec![]) };
        assert_eq!(base(&older), from("/ws/shop"), "with no folder of its own, its path");
        assert!(blocked(&Workspace { home: true, ..made(vec![]) }).contains("Add one"), "Home is a workspace like any other");

        assert_eq!(base(&made(vec![repo("cloned", "ready", "/ws/shop/shop")])), from("/ws/shop/shop"));
        assert_eq!(base(&made(vec![repo("linked", "ready", "/Users/me/web")])), from("/Users/me/web"));
        assert!(blocked(&made(vec![])).contains("Add one"));
        assert!(
            blocked(&made(vec![repo("cloned", "ready", "/a"), repo("cloned", "ready", "/b")])).contains("several repositories")
        );
        assert!(blocked(&made(vec![repo("folder", "ready", "folder:n:1")])).contains("isn’t a repository"));
        let imported = |key: &str| crate::placement::Repo { key: key.into(), ..repo("imported", "ready", "/ws/shop/notes") };
        assert!(blocked(&made(vec![imported("folder:n:2")])).contains("isn’t a repository"), "a plain folder, imported");
        assert_eq!(base(&made(vec![imported("local:n:3")])), from("/ws/shop/notes"), "a repository, imported");
        assert!(blocked(&made(vec![repo("cloned", "cloning", "/a")])).contains("isn’t ready"));
    }

    #[test]
    fn a_workspace_read_says_where_its_branches_come_from() {
        let store = store();
        let folder = a_folder();
        let opened = create(&store, "Opened".into(), folder.clone()).expect("opened");
        assert_eq!(opened.branch_base.path.as_deref(), Some(folder.as_str()));
        assert_eq!(branch_base(&store, &opened.id), Ok(folder.clone()));
        let listed = list(&store).expect("list").into_iter().find(|w| w.id == opened.id).expect("listed");
        assert_eq!(listed.branch_base, opened.branch_base, "listed as it is read alone");
        assert_eq!(branch_base(&store, "nope"), Err("Workspace not found".into()));
    }

    fn a_folder() -> String {
        let dir = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).expect("dir");
        dir.to_string_lossy().into_owned()
    }

    /// Removing a workspace keeps its folder with all it holds, its bots'
    /// folders and screenshots too, and never touches a folder it linked.
    #[test]
    fn removing_a_workspace_keeps_its_folder_and_the_folders_it_linked() {
        let store = store();
        let linked = a_folder();
        std::fs::write(std::path::Path::new(&linked).join("notes.md"), "mine").expect("file");
        let opened = create(&store, format!("Shop {}", uuid::Uuid::new_v4()), linked.clone()).expect("opened");
        assert_eq!(opened.path, linked, "its sessions start in the user's folder");
        assert_ne!(opened.root, linked, "its own folder is beside it, not in it");
        assert_eq!(opened.repos.len(), 1, "the folder is its first repo");
        assert_eq!(opened.repos[0].origin, "folder");
        assert_eq!(opened.repos[0].path, linked);
        let root = std::path::PathBuf::from(&opened.root);
        let link = root.join(&opened.repos[0].name);
        assert!(link.symlink_metadata().is_ok_and(|meta| meta.file_type().is_symlink()), "the repo is a link in the folder");
        let shots = crate::browser_tools::screenshots(&store, &opened.id).expect("a folder");
        assert!(shots.starts_with(&root), "screenshots live in its own folder");
        std::fs::create_dir_all(&shots).expect("shots");
        std::fs::write(shots.join("a.png"), b"png").expect("shot");
        let entries = || {
            let mut names: Vec<_> = std::fs::read_dir(&linked).expect("linked").flatten().map(|e| e.file_name()).collect();
            names.sort();
            names
        };
        let before = entries();

        delete(&store, opened.id.clone()).expect("delete");

        assert!(get(&store, opened.id).expect("get").is_none());
        assert!(shots.join("a.png").exists(), "its screenshots stay on disk");
        assert!(link.symlink_metadata().is_err(), "only its link to the folder goes");
        assert_eq!(entries(), before, "the linked folder was not touched");
        assert_eq!(std::fs::read_to_string(std::path::Path::new(&linked).join("notes.md")).expect("file"), "mine");
    }

    /// A new workspace starts in a folder of its own, named after it.
    /// A folder that can't be made leaves no workspace behind.
    #[test]
    fn a_new_workspace_whose_folder_cant_be_made_is_not_saved() {
        let store = store();
        let blocked = std::path::Path::new(&a_folder()).join("a-file");
        std::fs::write(&blocked, "not a folder").expect("file");
        let made = insert_in(&store, "Blocked".into(), String::new(), Kind::New, &blocked);
        assert!(made.is_err());
        assert!(list(&store).expect("list").iter().all(|workspace| workspace.name != "Blocked"));
    }

    /// Environments (or tests) with databases of their own and one
    /// workspaces folder: workspaces made at once with one name never share
    /// a folder.
    #[test]
    fn workspaces_made_at_once_beside_another_database_get_folders_of_their_own() {
        let workspaces = std::path::Path::new(&a_folder()).join("workspaces");
        let roots: Vec<String> = std::thread::scope(|scope| {
            let made: Vec<_> = (0..8)
                .map(|_| {
                    let workspaces = &workspaces;
                    scope.spawn(move || {
                        insert_in(&store(), "Site".into(), String::new(), Kind::New, workspaces).expect("new").root
                    })
                })
                .collect();
            made.into_iter().map(|one| one.join().expect("thread")).collect()
        });
        let mut distinct = roots.clone();
        distinct.sort();
        distinct.dedup();
        assert_eq!(distinct.len(), roots.len(), "{roots:?}");
    }

    /// A workspace opened on a folder that holds the workspaces' own (`~`,
    /// `~/Crew`) keeps it as its first repo, unlinked: a link would loop.
    #[test]
    fn a_workspace_opened_on_a_folder_that_holds_its_own_gets_no_link_to_it() {
        let store = store();
        let workspaces = crate::paths::workspaces();
        let above = workspaces.parent().expect("parent").to_path_buf();
        std::fs::create_dir_all(&above).expect("dir");
        let made = create(&store, "Everything".into(), above.to_string_lossy().into_owned()).expect("made");
        let repo = &made.repos[0];
        assert_eq!((repo.state.as_str(), repo.error.as_deref()), ("overlap", Some("holds")));
        let link = std::path::Path::new(&made.root).join(&repo.name);
        assert!(std::fs::symlink_metadata(&link).is_err(), "no link back to a folder that holds it");
        assert!(std::path::Path::new(&made.root).is_dir(), "its own folder is made all the same");
    }

    #[test]
    fn a_new_workspace_starts_in_its_own_folder() {
        let store = store();
        let name = format!("Field notes {}", uuid::Uuid::new_v4());
        let made = create_new(&store, name.clone()).expect("new");
        assert_eq!(made.path, made.root);
        assert!(made.root.ends_with(&made.slug));
        assert!(made.repos.is_empty());
        assert_eq!(std::fs::read_dir(&made.root).expect("its folder is made").count(), 0, "with nothing in it yet");
        let again = create_new(&store, name).expect("same name");
        assert_eq!(again.slug, format!("{}-2", made.slug), "a second one gets a suffix");
        assert_ne!(again.root, made.root);
    }

    #[test]
    fn a_workspace_is_a_directory_that_exists() {
        let store = store();
        let path = a_folder();
        assert!(create(&store, "crew".into(), path.clone()).is_ok());

        let missing = create(&store, "gone".into(), format!("{path}/nope"));
        assert!(missing.is_err_and(|e| e.contains("Not a directory")), "a missing folder was opened");
        let file = std::path::Path::new(&path).join("a-file");
        std::fs::write(&file, "x").expect("file");
        let as_file = create(&store, "file".into(), file.to_string_lossy().into_owned());
        assert!(as_file.is_err_and(|e| e.contains("Not a directory")), "a file was opened as a folder");
    }

    #[test]
    fn a_name_is_required_and_trimmed() {
        let store = store();
        assert!(create(&store, "   ".into(), a_folder()).is_err());
        let made = create(&store, "  crew  ".into(), a_folder()).expect("workspace");
        assert_eq!(made.name, "crew");
    }

    /// Two rows for one folder would be two transcripts for one project.
    #[test]
    fn the_same_folder_cannot_be_opened_twice() {
        let store = store();
        let path = a_folder();
        create(&store, "crew".into(), path.clone()).expect("first");

        let again = create(&store, "crew again".into(), path);

        assert!(again.is_err_and(|e| e.contains("Already open as \"crew\"")), "the folder opened twice");
    }

    /// Home is one more workspace, in a folder of its own: never the folder
    /// the other workspaces' folders are in.
    #[test]
    fn home_is_made_once_in_a_folder_of_its_own() {
        let store = store();

        let first = home(&store).expect("home");
        let again = home(&store).expect("home again");

        assert!(first.home, "home was not marked as home");
        assert_eq!(first.id, again.id, "a second home was made");
        assert_eq!(first.path, first.root, "its sessions start in its own folder");
        assert!(std::path::Path::new(&first.root).starts_with(crate::paths::workspaces()));
        assert!(std::path::Path::new(&first.root).is_dir(), "its folder was not made");
        assert!(first.branch_base.blocked.is_some(), "no repository yet");
        let all = list(&store).expect("list");
        assert_eq!(all.iter().filter(|w| w.home).count(), 1, "home is not listed once");
        assert!(delete(&store, first.id.clone()).is_err(), "home was removed");
        assert!(get(&store, first.id).expect("get").is_some_and(|w| w.home));
    }

    /// Its sessions start there, so a folder removed behind Crew's back comes back.
    #[test]
    fn home_makes_its_folder_again() {
        let store = store();
        let made = home(&store).expect("home");
        std::fs::remove_dir_all(&made.root).expect("remove");

        home(&store).expect("home again");

        assert!(std::path::Path::new(&made.root).is_dir(), "home's folder stayed gone");
    }

    /// A strip left behind would come back as ghost tabs if a workspace ever got the same id.
    #[test]
    fn a_removed_workspace_takes_its_saved_chrome() {
        let store = store();
        let gone = create(&store, "gone".into(), a_folder()).expect("gone");
        let kept = create(&store, "kept".into(), a_folder()).expect("kept");
        let keys = |id: &str| [format!("tabs:{id}"), format!("tabs:{id}@/tmp/feat"), format!("worktree:{id}")];
        for key in keys(&gone.id).into_iter().chain(keys(&kept.id)).chain(["tabs:scope".to_string()]) {
            crate::store::set(&store, key, "x".into()).expect("set");
        }

        delete(&store, gone.id.clone()).expect("delete");

        for key in keys(&gone.id) {
            assert_eq!(crate::store::get(&store, key.clone()).expect("get"), None, "{key} outlived its workspace");
        }
        for key in keys(&kept.id).into_iter().chain(["tabs:scope".to_string()]) {
            assert!(crate::store::get(&store, key.clone()).expect("get").is_some(), "{key} went with another workspace");
        }
    }

    /// A draft nobody can reach again is not kept: the one on its start screen, and the one in each
    /// of its sessions' composers. Another workspace's are still its own.
    #[test]
    fn a_removed_workspace_takes_its_drafts_and_its_sessions_drafts() {
        let store = store();
        let gone = create(&store, "gone".into(), a_folder()).expect("gone");
        let kept = create(&store, "kept".into(), a_folder()).expect("kept");
        let session = |workspace: &str, kind: &str| {
            crate::session::create(
                &store,
                workspace.to_string(),
                kind.into(),
                "A".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "ask".into(),
            )
            .expect("session")
            .id
        };
        let drafts = |workspace: &str, sessions: &[String]| -> Vec<String> {
            std::iter::once(format!("draft:start:{workspace}"))
                .chain(sessions.iter().map(|id| format!("draft:session:{id}")))
                .collect()
        };
        let lost = drafts(&gone.id, &[session(&gone.id, "terminal"), session(&gone.id, "bot")]);
        let stays = drafts(&kept.id, &[session(&kept.id, "terminal")]);
        for key in lost.iter().chain(&stays) {
            crate::store::set(&store, key.clone(), "typed".into()).expect("set");
        }

        delete(&store, gone.id.clone()).expect("delete");

        for key in lost {
            assert_eq!(crate::store::get(&store, key.clone()).expect("get"), None, "{key} outlived its workspace");
        }
        for key in stays {
            assert!(crate::store::get(&store, key.clone()).expect("get").is_some(), "{key} went with another workspace");
        }
    }
}
