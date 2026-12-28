//! A workspace's library: the files that went through its conversations, in
//! `.crew/library` of its folder, and who sent each one, when and where.
//!
//! What the person attached with no file of its own on this machine (a paste,
//! an upload) and what an agent sends them are kept as copies, under names a
//! person can read. A file the person attached from their own folders is only
//! noted: Crew never copies, moves or deletes an original. One already in the
//! workspace's folder or its repositories is not noted either, since naming it
//! says nothing the workspace does not.
//!
//! One rule clears what Crew holds of files: 30 days from the file's date,
//! unless it is kept (`KEEP`, `sweep`). What the person gives is kept from the
//! start; what an agent makes, once an agent or the person asks. It covers
//! the library, the browser's screenshots and the images tools showed
//! (`media`). A file sent or shown again starts its 30 days again, and so does
//! one that is let go of. What a
//! message says of a file that went stays, and the window says it expired.

use std::collections::{HashMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crew_protocol::{
    AttachedFile, AttachedFileKind, LibraryAsk, LibraryFile, LibraryFileWas, LibraryKeep, LibrarySource, LibraryUndo,
    WorkspaceFile, WorkspaceLibrary,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::caller::Caller;
use crate::media::{self, Copied};
use crate::session::{self, Session};
use crate::store::{now_millis, Store};

/// How long a file Crew holds lasts, from its date.
pub const KEEP: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// A copy a stopped daemon left half made.
const PARTIAL_KEEP: Duration = Duration::from_secs(24 * 60 * 60);

/// Set once the images from before their file's date meant "last shown" have it.
const DATED_KEY: &str = "library:media_dated";

/// The most files `library list` answers with, newest first.
const LISTED: usize = 50;

const FROM_USER: &str = "user";
const FROM_AGENT: &str = "agent";

/// `library_files`: a file a conversation got or sent. `copy` is 0 for a file
/// of the person's own, noted by its path. `agent` is the conversation's name
/// when it was sent, for when the conversation is gone; `bot_id` groups a
/// bot's, whichever of its sessions they went through.
pub(crate) fn migrate_v71(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS library_files (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           session_id   TEXT REFERENCES sessions(id) ON DELETE SET NULL,
           bot_id       TEXT,
           agent        TEXT NOT NULL,
           direction    TEXT NOT NULL,
           name         TEXT NOT NULL,
           path         TEXT NOT NULL,
           copy         INTEGER NOT NULL,
           kind         TEXT NOT NULL,
           size         INTEGER NOT NULL,
           hash         TEXT NOT NULL DEFAULT '',
           sent_at      INTEGER NOT NULL,
           keep         INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS library_files_session_idx ON library_files (session_id, sent_at DESC);
         CREATE INDEX IF NOT EXISTS library_files_bot_idx ON library_files (bot_id, sent_at DESC);
         CREATE INDEX IF NOT EXISTS library_files_workspace_idx ON library_files (workspace_id, sent_at DESC);",
    )
}

/// What makes a copy's path its own for good: an old message names it, and
/// must find that copy or nothing. `gone` marks one that expired or was
/// deleted, kept only for that. `given` is the path as `spelled`, to find the
/// ones a name already has; empty for a file of the person's own.
pub(crate) fn migrate_v73(conn: &Connection) -> rusqlite::Result<()> {
    if !crate::store::has_column(conn, "library_files", "gone")? {
        conn.execute_batch(
            "ALTER TABLE library_files ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE library_files ADD COLUMN given TEXT NOT NULL DEFAULT '';",
        )?;
    }
    let copies: Vec<(i64, String)> = conn
        .prepare("SELECT id, path FROM library_files WHERE copy = 1 AND given = ''")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (id, path) in copies {
        conn.execute("UPDATE library_files SET given = ?2 WHERE id = ?1", params![id, spelled(&path)])?;
    }
    conn.execute_batch("CREATE INDEX IF NOT EXISTS library_files_given_idx ON library_files (given);")
}

/// `days_from`: when its days started again without it being sent, which is
/// when it was let go of; 0 when it never was. What the person gave before
/// this stays too: until now nothing told them it would go.
pub(crate) fn migrate_v75(conn: &Connection) -> rusqlite::Result<()> {
    if !crate::store::has_column(conn, "library_files", "days_from")? {
        conn.execute_batch("ALTER TABLE library_files ADD COLUMN days_from INTEGER NOT NULL DEFAULT 0;")?;
    }
    conn.execute("UPDATE library_files SET keep = 1 WHERE direction = ?1 AND gone = 0", [FROM_USER]).map(drop)
}

/// A path as a disk may read it, which on a Mac tells neither case nor how an
/// accent is written.
fn spelled(path: &str) -> String {
    icu_normalizer::ComposingNormalizerBorrowed::new_nfc().normalize(&path.to_lowercase()).into_owned()
}

#[derive(Clone, Debug, PartialEq)]
struct Row {
    id: i64,
    direction: String,
    name: String,
    path: String,
    copy: bool,
    size: u64,
    hash: String,
    sent_at: i64,
    keep: bool,
    days_from: i64,
}

impl Row {
    /// When its days end; `None` for one that is kept.
    fn expires_at(&self) -> Option<i64> {
        (!self.keep).then(|| self.sent_at.max(self.days_from) + KEEP.as_millis() as i64)
    }
}

const COLUMNS: &str = "id, direction, name, path, copy, size, hash, sent_at, keep, days_from";

fn row_of(row: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: row.get(0)?,
        direction: row.get(1)?,
        name: row.get(2)?,
        path: row.get(3)?,
        copy: row.get(4)?,
        size: row.get::<_, i64>(5)?.max(0) as u64,
        hash: row.get(6)?,
        sent_at: row.get(7)?,
        keep: row.get(8)?,
        days_from: row.get(9)?,
    })
}

/// One change at a time: finding the copy there already, giving a new one its
/// place and clearing an expired one each take more than one step.
static CHANGING: Mutex<()> = Mutex::new(());

fn changing() -> MutexGuard<'static, ()> {
    CHANGING.lock().unwrap_or_else(|e| e.into_inner())
}

// ---- Whose a file is ----

/// The conversation a file belongs to: a session, or a bot across its sessions.
struct Owner<'a> {
    workspace_id: &'a str,
    session_id: &'a str,
    bot_id: Option<&'a str>,
    name: &'a str,
}

impl<'a> Owner<'a> {
    fn of(session: &'a Session) -> Self {
        Self {
            workspace_id: &session.workspace_id,
            session_id: &session.id,
            bot_id: session::runs_as_bot(session).then(|| session::bot_of(session)),
            name: &session.name,
        }
    }

    /// The condition its rows meet, and the id in it (`?1`).
    fn holds(&self) -> (&'static str, &'a str) {
        match self.bot_id {
            Some(bot) => ("bot_id = ?1", bot),
            None => ("session_id = ?1", self.session_id),
        }
    }

    fn rows(&self, store: &Store) -> Result<Vec<Row>, String> {
        let (holds, id) = self.holds();
        store.with(|conn| {
            conn.prepare_cached(&format!(
                "SELECT {COLUMNS} FROM library_files WHERE {holds} AND gone = 0 ORDER BY sent_at DESC, id DESC"
            ))?
            .query_map([id], row_of)?
            .collect()
        })
    }
}

/// A file about to be in the library, or noted in it.
struct New<'a> {
    direction: &'static str,
    name: &'a str,
    path: &'a Path,
    copy: bool,
    kind: AttachedFileKind,
    size: u64,
    hash: &'a str,
    keep: bool,
}

fn insert(store: &Store, owner: &Owner, new: &New) -> Result<i64, String> {
    let kind = if new.kind == AttachedFileKind::Image { "image" } else { "file" };
    let path = new.path.to_string_lossy();
    let given = if new.copy { spelled(&path) } else { String::new() };
    store.with(|conn| {
        conn.prepare_cached(
            "INSERT INTO library_files
               (workspace_id, session_id, bot_id, agent, direction, name, path, copy, kind, size, hash, sent_at, keep, given)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        )?
        .execute(params![
            owner.workspace_id,
            owner.session_id,
            owner.bot_id,
            owner.name,
            new.direction,
            new.name,
            path,
            new.copy,
            kind,
            new.size as i64,
            new.hash,
            now_millis(),
            new.keep,
            given
        ])?;
        Ok(conn.last_insert_rowid())
    })
}

/// Sent again: its 30 days start again. One that is kept stays so, and one the
/// person let go of is not kept for being sent.
fn again(store: &Store, id: i64, size: u64, hash: &str, keep: bool) -> Result<(), String> {
    store.with(|conn| {
        conn.prepare_cached("UPDATE library_files SET sent_at = ?2, size = ?3, hash = ?4, keep = MAX(keep, ?5) WHERE id = ?1")?
            .execute(params![id, now_millis(), size as i64, hash, keep])
            .map(drop)
    })
}

// ---- What the person sends ----

/// The files that came with a message of the person's, each with the path it
/// is read from now on: the library's for a paste or an upload, its own for
/// any other. Asking twice answers the same, so a message sent again after a
/// failure holds nothing twice. A file that could not be taken in goes with
/// its message as it came: the message matters more than its record.
pub fn received(store: &Store, session: &Session, files: Vec<AttachedFile>) -> Vec<AttachedFile> {
    if files.is_empty() {
        return files;
    }
    let places = match Places::of(store, session) {
        Ok(places) => places,
        Err(error) => {
            tracing::warn!(session_id = %session.id, error = %crate::trace::error_text(&error), "library.not_received");
            return files;
        }
    };
    files
        .into_iter()
        .map(|file| {
            receive(store, session, &places, &file).unwrap_or_else(|error| {
                tracing::warn!(session_id = %session.id, error = %crate::trace::error_text(&error), "library.not_received");
                file
            })
        })
        .collect()
}

/// `received` for a message in the queue whose files changed, which names them by path.
pub fn received_paths(store: &Store, session_id: &str, paths: Vec<String>) -> Result<Vec<String>, String> {
    let Some(session) = session::get(store, session_id.to_string())? else { return Ok(paths) };
    let files = paths.iter().map(|path| crate::mailbox::file_at(path)).collect();
    Ok(received(store, &session, files).into_iter().map(|file| file.path).collect())
}

/// The folders that say what a path is to a workspace.
struct Places {
    /// Where its copies go; `None` while the workspace has no folder here.
    library: Option<PathBuf>,
    /// What Crew holds and clears, of any workspace: a file here needs a copy to last.
    held: Vec<PathBuf>,
    /// What is the workspace's already.
    own: Vec<PathBuf>,
}

fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

impl Places {
    fn of(store: &Store, session: &Session) -> Result<Self, String> {
        let root = store.with(|conn| crate::placement::own_folder(conn, &session.workspace_id))?;
        let mut held = vec![crate::paths::layout().data.join("tmp"), media::dir()];
        for root in roots(store)? {
            held.extend(["library", "screenshots"].map(|what| crate::placement::own_dir(&root, what)));
        }
        let mut own: Vec<PathBuf> = root.iter().cloned().collect();
        own.push(session::cwd(store, session)?.into());
        if let Some(workspace) = crate::workspace::get(store, session.workspace_id.clone())? {
            own.push(workspace.path.into());
        }
        own.extend(crate::placement::repos(store, &session.workspace_id)?.into_iter().map(|repo| PathBuf::from(repo.path)));
        own.retain(|path| !path.as_os_str().is_empty());
        Ok(Self {
            library: root.map(|root| crate::placement::own_dir(&root, "library")),
            held: held.iter().map(|path| real(path)).collect(),
            own: own.iter().map(|path| real(path)).collect(),
        })
    }
}

fn receive(store: &Store, session: &Session, places: &Places, file: &AttachedFile) -> Result<AttachedFile, String> {
    let path = Path::new(&file.path);
    let as_it_came = || Ok(file.clone());
    // One that is not there, or is a folder, is the message's to name and nothing to hold.
    let Ok(at) = std::fs::canonicalize(path) else { return as_it_came() };
    let Ok(meta) = std::fs::metadata(&at) else { return as_it_came() };
    if !path.is_absolute() || !meta.is_file() {
        return as_it_came();
    }
    let owner = Owner::of(session);
    let kind = file.kind.clone().unwrap_or_else(|| media::kind_of(&file.name));
    let within = |folders: &[PathBuf]| folders.iter().any(|folder| at.starts_with(folder));
    let _changing = changing();
    if !within(&places.held) {
        if within(&places.own) {
            return as_it_came();
        }
        // The person's own file: noted where it is, never touched.
        match owner.rows(store)?.into_iter().find(|row| !row.copy && row.path == file.path) {
            Some(row) => again(store, row.id, meta.len(), "", false)?,
            None => {
                let new = New {
                    direction: FROM_USER,
                    name: &file.name,
                    path,
                    copy: false,
                    kind,
                    size: meta.len(),
                    hash: "",
                    keep: true,
                };
                insert(store, &owner, &new)?;
            }
        }
        return as_it_came();
    }
    let Some(library) = places.library.as_deref() else { return as_it_came() };
    let wanted = readable(&file.name, &kind);
    // Reading a recording whole to know it would hold the message: a big one is known by its date.
    let hash = if meta.len() <= media::MAX_SENT_BYTES { hash_of(&at)? } else { String::new() };
    if let Some(row) = same(store, &owner, &at, &wanted, meta.len(), &hash)? {
        again(store, row.id, meta.len(), &hash, false)?;
        return Ok(AttachedFile { name: leaf(&row.path), path: row.path, kind: Some(kind), size: Some(meta.len()) });
    }
    let taken = place(store, &at, library, &wanted)?;
    let name = leaf(&taken.to_string_lossy());
    let new = New {
        direction: FROM_USER,
        name: &wanted,
        path: &taken,
        copy: true,
        kind: kind.clone(),
        size: meta.len(),
        hash: &hash,
        keep: true,
    };
    if let Err(error) = insert(store, &owner, &new) {
        let _ = std::fs::remove_file(&taken);
        return Err(error);
    }
    Ok(AttachedFile { name, path: taken.to_string_lossy().into_owned(), kind: Some(kind), size: Some(meta.len()) })
}

/// The copy the conversation holds of a file it sent under `name`, still what
/// it was: the copy itself, or one with the same name and the same bytes. Two
/// files alike under two names are two. With no hash, a copy that has the size
/// and the date of the file is it: a copy keeps its original's until it is edited.
fn same(store: &Store, owner: &Owner, at: &Path, name: &str, size: u64, hash: &str) -> Result<Option<Row>, String> {
    Ok(owner.rows(store)?.into_iter().filter(|row| row.copy).find(|row| {
        let held = Path::new(&row.path);
        if one_file(held, at) {
            return true;
        }
        if row.name != name || row.size != size || row.hash != hash {
            return false;
        }
        if hash.is_empty() {
            return dated(held).is_some_and(|date| Some(date) == dated(at));
        }
        hash_of(held).is_ok_and(|now| now == hash)
    }))
}

/// Whether two paths are the same file on disk, by a link or by name.
fn one_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        let id = |path: &Path| std::fs::metadata(path).ok().map(|meta| (meta.dev(), meta.ino()));
        id(a).is_some_and(|a| Some(a) == id(b))
    }
    #[cfg(not(unix))]
    {
        std::fs::canonicalize(a).is_ok_and(|a| std::fs::canonicalize(b).is_ok_and(|b| a == b))
    }
}

fn hash_of(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => hasher.update(&buffer[..read]),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(hasher.finalize().iter().take(16).map(|byte| format!("{byte:02x}")).collect())
}

fn leaf(path: &str) -> String {
    Path::new(path).file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string())
}

/// A name for the library: a file's own, or what it is when it came with none
/// but the id its upload had.
fn readable(name: &str, kind: &AttachedFileKind) -> String {
    let name = media::sent_name(Path::new(name)).unwrap_or_default();
    let (stem, ext) = split(&name);
    if !stem.is_empty() && uuid::Uuid::parse_str(stem).is_err() {
        return name;
    }
    format!("{}{ext}", if *kind == AttachedFileKind::Image { "image" } else { "file" })
}

/// A name's stem and its extension, dot included.
fn split(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    }
}

/// Gives a copy of `from` a place in `folder` under `name`, or `name-2`,
/// `name-3`, … when it is taken: by a file that is there, or by one that was
/// (`migrate_v73`).
fn place(store: &Store, from: &Path, folder: &Path, name: &str) -> Result<PathBuf, String> {
    put(store, folder, name, |to| copy_as(from, to))
}

/// `place` for a copy Crew just made under a name nothing reads: moved there.
fn settle(store: &Store, partial: &Path, folder: &Path, name: &str) -> Result<PathBuf, String> {
    // A link and not a rename, which would go over a file that is there.
    let put = put(store, folder, name, |to| or_copy(std::fs::hard_link(partial, to), partial, to));
    let _ = std::fs::remove_file(partial);
    put
}

fn put(store: &Store, folder: &Path, name: &str, make: impl Fn(&Path) -> std::io::Result<()>) -> Result<PathBuf, String> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let (stem, ext) = split(name);
    let mut taken = given(store, &folder.join(stem))?;
    let mut looked = false;
    let mut n = 1;
    loop {
        let to = folder.join(if n == 1 { name.to_string() } else { format!("{stem}-{n}{ext}") });
        if taken.contains(&spelled(&to.to_string_lossy())) {
            n += 1;
            continue;
        }
        match make(&to) {
            Ok(()) => return Ok(to),
            // Files no record names: read once, and not tried one by one.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && !looked => {
                looked = true;
                taken.extend(entries(folder).iter().map(|path| spelled(&path.to_string_lossy())));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e.to_string()),
        }
    }
}

const GIVEN: &str = "SELECT given FROM library_files WHERE given >= ?1 AND given < ?2";

/// Every path ever given that starts as `path` does, as `spelled`.
fn given(store: &Store, path: &Path) -> Result<HashSet<String>, String> {
    let from = spelled(&path.to_string_lossy());
    let to = format!("{from}{}", char::MAX);
    store.with(|conn| conn.prepare_cached(GIVEN)?.query_map([from, to], |row| row.get(0))?.collect())
}

/// A copy of a file, never over one that is there. It is a file of its own, so
/// editing one changes no other, and costs no space where the disk can clone
/// (a Mac's).
pub(crate) fn copy_as(from: &Path, to: &Path) -> std::io::Result<()> {
    or_copy(clone_new(from, to), from, to)
}

/// Another disk, or one that can do neither: the bytes are written again.
fn or_copy(made: std::io::Result<()>, from: &Path, to: &Path) -> std::io::Result<()> {
    match made {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => copy_new(from, to),
        made => made,
    }
}

/// A file of its own that shares its bytes until one of the two is edited.
#[cfg(target_os = "macos")]
fn clone_new(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt as _;
    let c = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes());
    let (from, to) = (c(from)?, c(to)?);
    // SAFETY: both are C strings that outlive the call.
    match unsafe { libc::clonefile(from.as_ptr(), to.as_ptr(), 0) } {
        0 => Ok(()),
        _ => Err(std::io::Error::last_os_error()),
    }
}

#[cfg(not(target_os = "macos"))]
fn clone_new(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(std::io::ErrorKind::Unsupported.into())
}

/// With its original's date, as a clone has.
fn copy_new(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut source = std::fs::File::open(from)?;
    let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    let copied = std::io::copy(&mut source, &mut out).and_then(|_| out.set_modified(source.metadata()?.modified()?));
    copied.inspect_err(|_| {
        let _ = std::fs::remove_file(to);
    })
}

// ---- What an agent sends ----

/// The files an agent sends the person, by path, copied into the library now:
/// what comes back is what the chat shows. One that cannot go sends none, and
/// the error says which and why. `keep` holds them past their 30 days.
pub fn sent(store: &Store, session: &Session, paths: &[String], keep: bool) -> Result<Vec<AttachedFile>, String> {
    let library = store
        .with(|conn| crate::placement::own_folder(conn, &session.workspace_id))?
        .map(|root| crate::placement::own_dir(&root, "library"));
    let into = library.clone().unwrap_or_else(media::sent_dir);
    let (copied, failed): (Vec<_>, Vec<_>) = paths.iter().map(|path| media::copy_sent(path, &into)).partition(Result::is_ok);
    let copied: Vec<Copied> = copied.into_iter().filter_map(Result::ok).collect();
    if !failed.is_empty() {
        for one in &copied {
            let _ = std::fs::remove_file(&one.partial);
        }
        return Err(failed.into_iter().filter_map(Result::err).collect::<Vec<_>>().join(" "));
    }
    let owner = Owner::of(session);
    let _changing = changing();
    let mut files = Vec::new();
    let mut failed = None;
    for one in copied {
        if failed.is_some() {
            let _ = std::fs::remove_file(&one.partial);
            continue;
        }
        match hold(store, &owner, library.as_deref(), one, keep) {
            Ok(file) => files.push(file),
            Err(error) => failed = Some(error),
        }
    }
    failed.map_or(Ok(files), Err)
}

fn hold(store: &Store, owner: &Owner, library: Option<&Path>, copied: Copied, keep: bool) -> Result<AttachedFile, String> {
    let kind = media::kind_of(&copied.name);
    let (name, size, hash) = (copied.name.clone(), copied.size, copied.hash.clone());
    let shown = |path: String| AttachedFile { name: name.clone(), path, kind: Some(kind.clone()), size: Some(size) };
    if let Some(row) = same(store, owner, &copied.real, &name, size, &hash)? {
        let _ = std::fs::remove_file(&copied.partial);
        again(store, row.id, size, &hash, keep)?;
        return Ok(shown(row.path));
    }
    // No folder of the workspace's here: beside the images, by content.
    let folder = library.map_or_else(|| media::sent_dir().join(&hash), Path::to_path_buf);
    let path = settle(store, &copied.partial, &folder, &name).map_err(|e| format!("Could not keep {name}: {e}"))?;
    insert(
        store,
        owner,
        &New { direction: FROM_AGENT, name: &name, path: &path, copy: true, kind: kind.clone(), size, hash: &hash, keep },
    )?;
    Ok(shown(path.to_string_lossy().into_owned()))
}

// ---- The tool ----

/// `library`: the files of the caller's own conversation.
pub fn tool(store: &Store, caller: &Caller, args: &Value) -> Result<Value, String> {
    let session = caller.session().ok_or("library is for a session: it lists the files of its own conversation.")?;
    let owner = Owner::of(session);
    let action = args.get("action").and_then(Value::as_str).unwrap_or("").trim();
    if action == "list" {
        let rows = owner.rows(store)?;
        let more = rows.len().saturating_sub(LISTED);
        let files: Vec<Value> = rows.iter().take(LISTED).map(listed).collect();
        let mut out = json!({ "files": files });
        if more > 0 {
            out["older_not_shown"] = json!(more);
        }
        return Ok(out);
    }
    if !matches!(action, "keep" | "delete") {
        return Err("action is list, keep or delete.".into());
    }
    let wanted = args.get("file").and_then(Value::as_str).map(str::trim).filter(|file| !file.is_empty());
    let wanted = wanted.ok_or("file is required: its id or its path, from list.")?;
    let _changing = changing();
    let row = owner
        .rows(store)?
        .into_iter()
        .find(|row| label(row.id) == wanted || row.path == wanted)
        .ok_or_else(|| format!("{wanted} is not a file of this conversation. list shows the ones that are."))?;
    if action == "keep" {
        if row.copy && !Path::new(&row.path).exists() {
            return Err(format!("{} is no longer there: send it again to keep it.", row.name));
        }
        store.with(|conn| conn.execute("UPDATE library_files SET keep = 1 WHERE id = ?1", [row.id]))?;
        return Ok(json!(format!("{} ({}) is kept.", row.name, label(row.id))));
    }
    drop_row(store, &row)?;
    Ok(json!(if row.copy {
        format!("{} is deleted.", row.name)
    } else {
        format!("{} is off the list. The user's own file is where it was.", row.name)
    }))
}

/// The most files the window is told of, newest first.
const SHOWN: usize = 500;

/// The files of a conversation, for the window: a bot's are those of all its sessions.
pub fn shown(store: &Store, session_id: &str) -> Result<Vec<LibraryFile>, String> {
    let session = session::get(store, session_id.to_string())?.ok_or_else(|| format!("No session {session_id}"))?;
    let rows = Owner::of(&session).rows(store)?;
    Ok(rows
        .into_iter()
        .take(SHOWN)
        .map(|row| LibraryFile {
            id: label(row.id),
            given: row.direction == FROM_USER,
            name: row.name,
            path: row.path,
            size: row.size,
            sent_at: row.sent_at,
        })
        .collect())
}

// ---- A whole workspace's, for the window ----

/// How many a page has when it is not said, and the most.
const PAGE: usize = 90;
const MOST: usize = 200;

/// Who the files of a conversation are from.
struct From {
    source: LibrarySource,
    /// The conversation to open for them.
    open: Option<String>,
}

/// A conversation as the library needs it.
struct Talk {
    name: String,
    kind: String,
    parent: Option<String>,
    bot: Option<String>,
}

fn talks(store: &Store, workspace_id: &str) -> Result<HashMap<String, Talk>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT id, name, kind, parent_id, bot_id FROM sessions WHERE workspace_id = ?1")?
            .query_map([workspace_id], |row| {
                Ok((row.get(0)?, Talk { name: row.get(1)?, kind: row.get(2)?, parent: row.get(3)?, bot: row.get(4)? }))
            })?
            .collect()
    })
}

/// A bot's files are the bot's, whichever conversation they went through; a
/// subagent's are those of the chat that started it. `agent` is the name the
/// conversation had, for one that is gone.
fn from_of(talks: &HashMap<String, Talk>, session_id: Option<&str>, bot_id: Option<&str>, agent: &str) -> From {
    let talk = session_id.and_then(|id| talks.get(id));
    // A routine's run is on no list of the window's.
    let open = session_id.filter(|_| talk.is_some_and(|talk| talk.kind != "routine")).map(str::to_string);
    if let Some(bot) = bot_id {
        let name = talks.get(bot).map_or(agent, |talk| &talk.name).to_string();
        return From { source: LibrarySource { id: bot.to_string(), name, bot: true }, open };
    }
    let Some(mut id) = session_id.filter(|_| talk.is_some()) else {
        return From { source: LibrarySource { id: format!("gone:{agent}"), name: agent.to_string(), bot: false }, open };
    };
    // No chat is this many deep, and a loop ends.
    for _ in 0..8 {
        match talks[id].parent.as_deref().filter(|parent| talks.contains_key(*parent)) {
            Some(parent) => id = parent,
            None => break,
        }
    }
    let top = &talks[id];
    let bot = top.kind == "bot" || top.kind == "routine";
    let id = top.bot.as_deref().filter(|_| bot).unwrap_or(id);
    let name = talks.get(id).map_or(&top.name, |talk| &talk.name).clone();
    From { source: LibrarySource { id: id.to_string(), name, bot }, open }
}

/// As a search compares: no case and no accents.
fn plain(text: &str) -> String {
    icu_normalizer::DecomposingNormalizerBorrowed::new_nfd()
        .normalize(text)
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .flat_map(char::to_lowercase)
        .collect()
}

fn type_of(name: &str) -> String {
    split(name).1.trim_start_matches('.').to_lowercase()
}

/// A place in the list: the date and the id of the last one of a page.
fn cursor(sent_at: i64, id: i64) -> String {
    format!("{sent_at}:{id}")
}

/// A page of a workspace's files. Every row is read, for what there is of each
/// type and from whom, but only those of the page are read whole and looked
/// for on the disk.
pub fn workspace(store: &Store, ask: &LibraryAsk) -> Result<WorkspaceLibrary, String> {
    let limit = ask.limit.map_or(PAGE, |limit| (limit as usize).clamp(1, MOST));
    let before = ask.before.as_deref().map(|before| {
        let (at, id) = before.split_once(':').ok_or("before is not a place in the list")?;
        Ok::<_, String>((at.parse().map_err(|_| "before is not a date")?, id.parse().map_err(|_| "before is not an id")?))
    });
    let before: Option<(i64, i64)> = before.transpose()?;
    let query = ask.query.as_deref().map(str::trim).filter(|query| !query.is_empty()).map(plain);
    let talks = talks(store, &ask.workspace_id)?;

    let mut types = std::collections::BTreeSet::new();
    let mut sources: Vec<LibrarySource> = Vec::new();
    // By conversation: who it is from, and its name as a search compares.
    let mut whose: HashMap<(Option<String>, Option<String>, String), (From, String)> = HashMap::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut page: Vec<(i64, i64, String, Option<String>)> = Vec::new();
    store.with(|conn| {
        let mut read = conn.prepare_cached(
            "SELECT id, sent_at, name, direction, session_id, bot_id, agent FROM library_files
             WHERE workspace_id = ?1 AND gone = 0 ORDER BY sent_at DESC, id DESC",
        )?;
        let mut rows = read.query([&ask.workspace_id])?;
        while let Some(row) = rows.next()? {
            let (id, sent_at): (i64, i64) = (row.get(0)?, row.get(1)?);
            let name = row.get_ref(2)?.as_str()?;
            let given = row.get_ref(3)?.as_str()? == FROM_USER;
            let key = (row.get(4)?, row.get(5)?, row.get(6)?);
            let (from, called) = whose.entry(key).or_insert_with_key(|(session, bot, agent)| {
                let from = from_of(&talks, session.as_deref(), bot.as_deref(), agent);
                let called = plain(&from.source.name);
                (from, called)
            });
            let kind = type_of(name);
            let whose_id = if given { "you" } else { &from.source.id };
            if !seen.contains(whose_id) {
                seen.insert(whose_id.to_string());
                sources.push(if given {
                    LibrarySource { id: "you".into(), name: "You".into(), bot: false }
                } else {
                    from.source.clone()
                });
            }
            let fits = page.len() <= limit
                && before.is_none_or(|(at, last)| (sent_at, id) < (at, last))
                && ask.only.as_ref().is_none_or(|only| only.contains(&kind))
                && ask.except.as_ref().is_none_or(|except| !except.contains(&kind))
                && ask.from.as_deref().is_none_or(|wanted| if given { wanted == "you" } else { wanted == from.source.id })
                && query.as_deref().is_none_or(|query| {
                    plain(name).contains(query) || if given { "you".contains(query) } else { called.contains(query) }
                });
            if fits {
                page.push((id, sent_at, from.source.id.clone(), from.open.clone()));
            }
            types.insert(kind);
        }
        Ok(())
    })?;

    let next = (page.len() > limit).then(|| {
        let (id, sent_at, ..) = page[limit - 1];
        cursor(sent_at, id)
    });
    page.truncate(limit);
    let mut files = Vec::with_capacity(page.len());
    for (id, _, from, session_id) in page {
        let row = store.with(|conn| {
            conn.prepare_cached(&format!("SELECT {COLUMNS} FROM library_files WHERE id = ?1 AND gone = 0"))?
                .query_row([id], row_of)
                .optional()
        })?;
        // Deleted since it was read.
        let Some(row) = row else { continue };
        files.push(WorkspaceFile {
            id: label(row.id),
            given: row.direction == FROM_USER,
            missing: !Path::new(&row.path).is_file(),
            kept: Some(row.keep),
            expires_at: row.expires_at(),
            name: row.name,
            path: row.path,
            size: row.size,
            sent_at: row.sent_at,
            from,
            session_id,
        });
    }
    Ok(WorkspaceLibrary { files, next, types: types.into_iter().collect(), sources })
}

/// For the days of a workspace's files not to end them, or to. Answers with
/// those that changed, as they were. One that is gone, or is another
/// workspace's, is left out: the window may have read it before it went.
pub fn keep(store: &Store, ask: &LibraryKeep) -> Result<LibraryUndo, String> {
    let ids = ask.files.iter().map(|file| id_of(file)).collect::<Result<Vec<_>, _>>()?;
    let _changing = changing();
    let files = store.with_tx(|conn| {
        let mut were = Vec::new();
        for id in ids {
            let Some(row) = held(conn, &ask.workspace_id, id)?.filter(|row| row.keep != ask.keep) else { continue };
            stay(conn, id, ask.keep, if ask.keep { row.days_from } else { now_millis() })?;
            were.push(LibraryFileWas { id: label(id), folder: None, kept: Some(row.keep), expires_at: row.expires_at() });
        }
        Ok::<_, String>(were)
    })?;
    Ok(LibraryUndo { workspace_id: ask.workspace_id.clone(), folders: Vec::new(), files })
}

/// Puts files back as `keep` said they were. Answers with those it did.
pub fn undo(store: &Store, was: &LibraryUndo) -> Result<Vec<String>, String> {
    if !was.folders.is_empty() || was.files.iter().any(|file| file.folder.is_some()) {
        return Err("This library has no folders.".into());
    }
    let files = was.files.iter().map(|file| Ok((id_of(&file.id)?, file))).collect::<Result<Vec<_>, String>>()?;
    let _changing = changing();
    store.with_tx(|conn| {
        let mut back = Vec::new();
        for (id, file) in files {
            let (Some(kept), Some(row)) = (file.kept, held(conn, &was.workspace_id, id)?) else { continue };
            // Its days end when they did, or later if it was sent meanwhile.
            let from = file.expires_at.map_or(row.days_from, |at| (at - KEEP.as_millis() as i64).max(0));
            stay(conn, id, kept, from)?;
            back.push(file.id.clone());
        }
        Ok::<_, String>(back)
    })
}

fn held(conn: &Connection, workspace_id: &str, id: i64) -> Result<Option<Row>, String> {
    conn.prepare_cached(&format!("SELECT {COLUMNS} FROM library_files WHERE id = ?1 AND workspace_id = ?2 AND gone = 0"))
        .and_then(|mut read| read.query_row(params![id, workspace_id], row_of).optional())
        .map_err(|e| e.to_string())
}

fn stay(conn: &Connection, id: i64, keep: bool, days_from: i64) -> Result<(), String> {
    conn.prepare_cached("UPDATE library_files SET keep = ?2, days_from = ?3 WHERE id = ?1")
        .and_then(|mut write| write.execute(params![id, keep, days_from]))
        .map(drop)
        .map_err(|e| e.to_string())
}

fn id_of(file: &str) -> Result<i64, String> {
    file.strip_prefix('f').and_then(|id| id.parse().ok()).ok_or_else(|| format!("No file {file}"))
}

/// The last message of a file's conversation that names it.
pub fn place_of(store: &Store, file: &str) -> Result<Option<i64>, String> {
    let id = id_of(file)?;
    store.with(|conn| {
        let found: Option<(Option<String>, String)> = conn
            .query_row("SELECT session_id, path FROM library_files WHERE id = ?1", [id], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        let Some((Some(session), path)) = found else { return Ok(None) };
        // As the path is written in the message's own record.
        let written = serde_json::Value::from(path).to_string();
        conn.query_row(
            "SELECT pos FROM messages WHERE session_id = ?1 AND instr(extra_json, ?2) ORDER BY pos DESC LIMIT 1",
            params![session, written],
            |row| row.get(0),
        )
        .optional()
    })
}

fn label(id: i64) -> String {
    format!("f{id}")
}

fn listed(row: &Row) -> Value {
    let mut out = json!({
        "id": label(row.id),
        "name": row.name,
        "path": row.path,
        "from": if row.direction == FROM_USER { "user" } else { "you" },
        "size": media::megabytes(row.size),
        "sent": crate::store::stamp(row.sent_at),
    });
    match row.expires_at() {
        None => out["kept"] = json!(true),
        Some(at) if row.copy => out["expires"] = json!(crate::store::stamp(at)[..10]),
        Some(_) => {}
    }
    if !row.copy {
        out["original"] = json!(true);
    }
    out
}

/// The file first, then its row, which stays as `gone` for its path not to be
/// given again: what stops in between is a row with no file, which the next
/// sweep clears. The record of an original is deleted. An original is never touched, nor a file
/// another record names, nor one a link leads to.
fn drop_row(store: &Store, row: &Row) -> Result<(), String> {
    let path = Path::new(&row.path);
    let shared = store.with(|conn| {
        conn.prepare_cached("SELECT EXISTS (SELECT 1 FROM library_files WHERE path = ?1 AND id <> ?2 AND gone = 0)")?
            .query_row(params![row.path, row.id], |found| found.get::<_, bool>(0))
    })?;
    if row.copy && !shared {
        // `<root>/.crew/library/<file>` or `media/files/<content>/<file>`: the folders Crew made.
        if path.ancestors().skip(1).take(3).any(Path::is_symlink) {
            return Err(format!("Could not delete {}: its folder is a link to another place.", row.name));
        }
        match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Could not delete {}: {e}", row.name)),
            _ => leave_home(path),
        }
    }
    let clear = if row.copy {
        "UPDATE library_files SET gone = 1, keep = 0 WHERE id = ?1"
    } else {
        "DELETE FROM library_files WHERE id = ?1"
    };
    store.with(|conn| conn.execute(clear, [row.id]).map(drop))
}

/// Takes away the folder a file in `media/files` had to itself; one with anything else in it stays.
fn leave_home(path: &Path) {
    if let Some(home) = path.parent().filter(|home| home.parent() == Some(media::sent_dir().as_path())) {
        let _ = std::fs::remove_dir(home);
    }
}

// ---- Dates and the sweep ----

pub(crate) fn time_of(ms: i64) -> SystemTime {
    UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64)
}

/// Whether what is dated `at` is past the time files are kept.
pub(crate) fn expired(at: SystemTime, now: SystemTime) -> bool {
    now.duration_since(at).is_ok_and(|age| age > KEEP)
}

fn dated(path: &Path) -> Option<SystemTime> {
    // Of the entry itself: a link is not what Crew put there.
    std::fs::symlink_metadata(path).ok().filter(|meta| meta.is_file()).and_then(|meta| meta.modified().ok())
}

/// Moves a file's date on to `at`, never back.
pub(crate) fn date(path: &Path, at: SystemTime) {
    if dated(path).is_some_and(|now| now < at) {
        date_as(path, at);
    }
}

pub(crate) fn date_as(path: &Path, at: SystemTime) {
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.set_modified(at);
    }
}

/// What a sweep cleared.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Swept {
    /// Copies deleted from the libraries.
    pub files: usize,
    /// Records of the person's own files, which stay where they are.
    pub records: usize,
    /// Screenshots, and images and files in `media/`.
    pub images: usize,
}

/// Clears every file past its 30 days that nobody asked to keep.
pub fn sweep(store: &Store) -> Result<Swept, String> {
    sweep_at(store, SystemTime::now())
}

fn sweep_at(store: &Store, now: SystemTime) -> Result<Swept, String> {
    date_media(store, now)?;
    let mut swept = Swept::default();
    let cutoff = now.duration_since(UNIX_EPOCH).unwrap_or_default().saturating_sub(KEEP).as_millis() as i64;
    let old = "gone = 0 AND keep = 0 AND MAX(sent_at, days_from) < ?1";
    let due: Vec<i64> = store.with(|conn| {
        conn.prepare(&format!("SELECT id FROM library_files WHERE {old}"))?.query_map([cutoff], |row| row.get(0))?.collect()
    })?;
    for id in due {
        let _changing = changing();
        // Asked again on its own: it may have been sent or kept since.
        let row = store.with(|conn| {
            conn.query_row(&format!("SELECT {COLUMNS} FROM library_files WHERE {old} AND id = ?2"), params![cutoff, id], row_of)
                .optional()
        })?;
        let Some(row) = row else { continue };
        match drop_row(store, &row) {
            Ok(()) if row.copy => swept.files += 1,
            Ok(()) => swept.records += 1,
            Err(error) => tracing::warn!(error = %crate::trace::error_text(&error), "library.not_cleared"),
        }
    }
    let kept: HashSet<PathBuf> = store.with(|conn| {
        conn.prepare("SELECT path FROM library_files WHERE gone = 0")?
            .query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))?
            .collect()
    })?;
    let roots = roots(store)?;
    for path in held_images(&roots) {
        if dated(&path).is_some_and(|at| expired(at, now)) && !kept.contains(&path) && std::fs::remove_file(&path).is_ok() {
            swept.images += 1;
            leave_home(&path);
        }
    }
    let copies = roots.iter().flat_map(|root| own_entries(root, "library"));
    let copies = copies.chain(entries(&media::sent_dir())).chain(entries(&media::dir()));
    for path in copies.filter(|path| half_made(path)) {
        if dated(&path).and_then(|at| now.duration_since(at).ok()).is_some_and(|age| age > PARTIAL_KEEP) {
            let _ = std::fs::remove_file(&path);
        }
    }
    Ok(swept)
}

/// Whether a path is a copy being made: a name that ends in an id of ours and
/// `.part`, which no file anyone sent is given.
fn half_made(path: &Path) -> bool {
    let name = leaf(&path.to_string_lossy());
    name.strip_suffix(".part").and_then(|name| name.rsplit_once('.')).is_some_and(|(_, id)| uuid::Uuid::parse_str(id).is_ok())
}

/// What is in a folder, or nothing when it is a link: what it leads to is not Crew's to clear.
fn entries(folder: &Path) -> Vec<PathBuf> {
    if !real_dir(folder) {
        return Vec::new();
    }
    std::fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect()
}

fn real_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir())
}

/// What is in a folder of Crew's in a workspace's, with no link on the way to it.
fn own_entries(root: &Path, what: &str) -> Vec<PathBuf> {
    let folder = crate::placement::own_dir(root, what);
    if !real_dir(root) || !folder.parent().is_some_and(real_dir) {
        return Vec::new();
    }
    entries(&folder)
}

/// Every workspace's own folder here, those of deleted ones included.
fn roots(store: &Store) -> Result<HashSet<PathBuf>, String> {
    let ids: Vec<String> =
        store.with(|conn| conn.prepare("SELECT id FROM workspaces")?.query_map([], |row| row.get(0))?.collect())?;
    let mut roots: HashSet<PathBuf> = entries(&crate::paths::workspaces()).into_iter().collect();
    for id in ids {
        roots.extend(store.with(|conn| crate::placement::own_folder(conn, &id))?);
    }
    Ok(roots)
}

/// The images Crew made: what tools showed and files sent (`media`), and the
/// browser's screenshots. Told by the names Crew gives them, so one put there
/// by hand stays.
fn held_images(roots: &HashSet<PathBuf>) -> Vec<PathBuf> {
    let mut held: Vec<PathBuf> = entries(&media::dir()).into_iter().filter(|path| content_name(path)).collect();
    held.extend(entries(&media::sent_dir()).into_iter().filter(|path| content_name(path)).flat_map(|home| entries(&home)));
    let is_screenshot = |path: &PathBuf| {
        path.extension().is_some_and(|ext| crate::files::image_mime(&format!("x.{}", ext.to_string_lossy())).is_some())
            && path.file_stem().is_some_and(|stem| is_id(&stem.to_string_lossy()))
    };
    for root in roots {
        held.extend(own_entries(root, "screenshots").into_iter().filter(is_screenshot));
    }
    held
}

/// Whether a name is an id as Crew writes them, hyphens and all: 32 digits
/// alone can be the hash an export of the person's is named by.
fn is_id(name: &str) -> bool {
    name.len() == 36 && uuid::Uuid::parse_str(name).is_ok()
}

/// Whether a path in `media` is named by content, as everything Crew puts there is.
fn content_name(path: &Path) -> bool {
    path.file_stem().is_some_and(|stem| is_content(&stem.to_string_lossy()))
}

fn is_content(name: &str) -> bool {
    name.len() == 32 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Once: an image from before its date moved on each time it was shown has the
/// date it was first saved. One a message of these 30 days shows gets that
/// message's, or the first sweep would clear it.
fn date_media(store: &Store, now: SystemTime) -> Result<(), String> {
    if crate::store::get(store, DATED_KEY.into())?.is_some() {
        return Ok(());
    }
    let old = |path: &Path| dated(path).is_some_and(|at| expired(at, now));
    let mut found: HashMap<String, Vec<PathBuf>> = HashMap::new();
    for path in held_images(&HashSet::new()).into_iter().filter(|path| old(path)) {
        let of = |path: &Path| path.file_stem().map(|stem| stem.to_string_lossy().into_owned()).filter(|stem| is_content(stem));
        if let Some(content) = of(&path).or_else(|| path.parent().and_then(of)) {
            found.entry(content).or_default().push(path);
        }
    }
    if !found.is_empty() {
        let cutoff = now.duration_since(UNIX_EPOCH).unwrap_or_default().saturating_sub(KEEP).as_millis() as i64;
        let sessions: Vec<String> = store.with(|conn| {
            conn.prepare("SELECT id FROM sessions WHERE updated_at >= ?1")?.query_map([cutoff], |row| row.get(0))?.collect()
        })?;
        for id in sessions {
            let recent: Vec<(i64, String)> = store.with(|conn| {
                conn.prepare_cached(
                    "SELECT at, text || extra_json FROM messages
                     WHERE session_id = ?1 AND at >= ?2 AND (instr(extra_json, 'media/') OR instr(text, 'media/'))",
                )?
                .query_map(params![id, cutoff], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect()
            })?;
            for (at, said) in recent {
                for named in said.split("media/").skip(1) {
                    let content = named.strip_prefix("files/").unwrap_or(named).get(..32).unwrap_or("");
                    for path in found.get(content).into_iter().flatten() {
                        date(path, time_of(at));
                    }
                }
            }
        }
    }
    crate::store::set(store, DATED_KEY.into(), "1".into())
}

#[cfg(test)]
mod tests;
