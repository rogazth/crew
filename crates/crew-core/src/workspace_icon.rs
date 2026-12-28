//! A workspace's icon: an image its repo offers (a favicon, a logo, an app's
//! icon), one the user uploaded, or none, for its initials. What the user
//! chose is kept on the workspace's row (`icon`, `icon_path`, `icon_upload`);
//! an upload is a file in Crew's data dir (`workspace-icons/`), never in the
//! repo. The repo is looked at by the daemon that holds the workspace, in a
//! walk kept short: a few levels deep, past the folders that only hold builds,
//! dependencies and tests.

use std::cmp::Reverse;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};

use crate::central_icons;
use crate::store::Store;

/// What the user chose: `Auto` is the best image the repo offers, else the initials.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    Auto,
    Repo,
    Upload,
    Initials,
}

impl Choice {
    pub fn as_str(self) -> &'static str {
        match self {
            Choice::Auto => "auto",
            Choice::Repo => "repo",
            Choice::Upload => "upload",
            Choice::Initials => "initials",
        }
    }

    /// Anything it does not know is `Auto`.
    pub fn parse(text: &str) -> Choice {
        match text {
            "repo" => Choice::Repo,
            "upload" => Choice::Upload,
            "initials" => Choice::Initials,
            _ => Choice::Auto,
        }
    }
}

/// The choice as the workspace's row keeps it: the repo's file it names
/// (relative to the workspace), and the uploaded file's name in the data dir.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Kept {
    pub choice: Choice,
    pub path: String,
    pub upload: String,
}

/// An image the repo offers: its path relative to the workspace and its size
/// in pixels (an SVG's from its view box; 0 when it does not say).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    pub path: String,
    pub width: u32,
    pub height: u32,
}

/// The kinds of image it shows.
const KINDS: &[&str] = &["svg", "png", "webp", "jpg", "jpeg", "ico"];
/// What a file is called when it is a project's icon: the name alone, or the
/// name and a size or variant (`logo512.png`, `favicon-32x32.png`).
const NAMES: &[&str] = &["favicon", "apple-touch-icon", "app-icon", "app_icon", "appicon", "icon", "logo"];
/// Folders never looked in: builds, dependencies, and tests and docs, whose images are not the project's face.
const SKIP: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "out",
    "vendor",
    "pods",
    "deriveddata",
    "coverage",
    "e2e",
    "test",
    "tests",
    "__tests__",
    "fixtures",
    "docs",
    "doc",
    "examples",
];
const MAX_DEPTH: usize = 5;
/// Entries read before the walk gives up: a monorepo is not read through.
const MAX_ENTRIES: usize = 20_000;
/// Matching files weighed; the rest of a folder of icons adds nothing.
const MAX_MATCHES: usize = 64;
/// Images offered to pick from, best first.
const MAX_FOUND: usize = 8;
/// A repo's image bigger than this is no icon.
const MAX_BYTES: u64 = 1 << 20;
/// The largest upload kept.
pub const MAX_UPLOAD: usize = 2 << 20;
/// The most pixels on each side of an image kept: a few KB can say a size that takes gigabytes to draw.
const MAX_SIDE: u32 = 4096;
/// A repo's icon rarely changes: looking again sooner than this is wasted.
pub const LOOK_AGAIN_AFTER: Duration = Duration::from_secs(5 * 60);

pub(crate) fn migrate_v52(conn: &Connection) -> rusqlite::Result<()> {
    for (column, alter) in [
        ("icon", "ALTER TABLE workspaces ADD COLUMN icon TEXT NOT NULL DEFAULT 'auto';"),
        ("icon_path", "ALTER TABLE workspaces ADD COLUMN icon_path TEXT NOT NULL DEFAULT '';"),
        ("icon_upload", "ALTER TABLE workspaces ADD COLUMN icon_upload TEXT NOT NULL DEFAULT '';"),
    ] {
        if !crate::store::has_column(conn, "workspaces", column)? {
            conn.execute_batch(alter)?;
        }
    }
    Ok(())
}

/* ── What the user chose ─────────────────────────────────────────────── */

pub fn kept(store: &Store, id: &str) -> Result<Kept, String> {
    store
        .with(|conn| {
            conn.query_row("SELECT icon, icon_path, icon_upload FROM workspaces WHERE id = ?1", params![id], |row| {
                Ok(Kept { choice: Choice::parse(&row.get::<_, String>(0)?), path: row.get(1)?, upload: row.get(2)? })
            })
            .optional()
        })?
        .ok_or_else(|| format!("No workspace {id}"))
}

/// Keeps the user's choice. `Repo` names a file in the repo, relative to the
/// workspace; `Upload` is the image uploaded last, which must be there.
pub fn choose(store: &Store, id: &str, choice: Choice, path: Option<&str>) -> Result<(), String> {
    kept(store, id)?;
    let (path, image) = match choice {
        Choice::Repo => {
            let path = path.map(str::trim).filter(|path| safe_relative(path)).ok_or("Pick an image in the repo")?;
            let image = places(store, id)?.find(path).and_then(|file| read_image(&file));
            (path.to_string(), Some(image.ok_or_else(|| format!("{path} is no longer an image in the repo"))?))
        }
        Choice::Upload => {
            let image = upload_file(store, id).and_then(|file| read_image(&file));
            (String::new(), Some(image.ok_or("No image has been uploaded")?))
        }
        _ => (String::new(), None),
    };
    central_icons::set(store, id, choice, &path, image.as_ref())
}

/// Keeps an uploaded image in the data dir, in place of the one before, and
/// chooses it.
pub fn upload(store: &Store, id: &str, mime: &str, bytes: &[u8]) -> Result<(), String> {
    let ext = ext_of_mime(mime).ok_or(NOT_A_KIND)?;
    check(bytes, ext)?;
    kept(store, id)?;
    store.with(|conn| Ok(crate::central_registry::may_edit(conn)))??;
    let dir = icons_dir(store)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("{}.{ext}", file_stem(id));
    let partial = dir.join(format!("{name}.partial"));
    // Written whole before the one before goes: a failed write keeps what was there.
    let written = std::fs::write(&partial, bytes).and_then(|()| std::fs::rename(&partial, dir.join(&name)));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&partial);
        return Err(e.to_string());
    }
    forget_uploads_but(store, id, Some(ext));
    store.with(|conn| conn.execute("UPDATE workspaces SET icon_upload = ?2 WHERE id = ?1", params![id, name]))?;
    central_icons::set(store, id, Choice::Upload, "", Some(&Image { bytes: bytes.to_vec(), mime: mime_of_ext(ext) }))
}

const NOT_A_KIND: &str = "Use a PNG, SVG, WebP, JPEG or ICO image";
const TOO_BIG: &str = "The image is over 2 MB";

/// Whether these bytes may be kept as an image of the kind `ext` says.
fn check(bytes: &[u8], ext: &str) -> Result<(), String> {
    if bytes.len() > MAX_UPLOAD {
        return Err(TOO_BIG.into());
    }
    if !looks_like(bytes, ext) {
        return Err(format!("That file is not a {} image", ext.to_uppercase()));
    }
    match largest(bytes, ext) {
        Some((width, height)) if width.max(height) > MAX_SIDE => {
            Err(format!("The image is {width} × {height} pixels. Use one of up to {MAX_SIDE} on each side"))
        }
        _ => Ok(()),
    }
}

/// An upload's bytes, as the window sends them: base64.
pub fn decode(data: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| "The image could not be read".to_string())
}

/// The image uploaded for the workspace, when it is still there.
pub fn upload_file(store: &Store, id: &str) -> Option<PathBuf> {
    let kept = kept(store, id).ok()?;
    if kept.upload.is_empty() {
        return None;
    }
    let path = icons_dir(store).ok()?.join(&kept.upload);
    path.is_file().then_some(path)
}

/// Removes what was uploaded for the workspace: before another upload, and
/// when the workspace goes. By name, so it works once the row is gone.
pub fn forget_upload(store: &Store, id: &str) {
    forget_uploads_but(store, id, None);
}

/// Removes the workspace's uploads of every kind but `keep`: another kind
/// uploaded at the same time is not left behind.
fn forget_uploads_but(store: &Store, id: &str, keep: Option<&str>) {
    let Ok(dir) = icons_dir(store) else { return };
    let stem = file_stem(id);
    for ext in ["svg", "png", "webp", "jpg", "ico"].into_iter().filter(|ext| Some(*ext) != keep) {
        let _ = std::fs::remove_file(dir.join(format!("{stem}.{ext}")));
        let _ = std::fs::remove_file(dir.join(format!("{stem}.{ext}.partial")));
    }
}

/// The file the workspace shows, or none for its initials. A chosen file
/// that is gone falls back to the best the repo offers.
pub fn shown(store: &Store, id: &str, root: &Path, found: &[Found]) -> Result<Option<PathBuf>, String> {
    let kept = kept(store, id)?;
    // What was found may be minutes old: each file is checked again before it is read.
    let best = || found.iter().map(|found| root.join(&found.path)).find(|path| within(root, path));
    Ok(match kept.choice {
        Choice::Initials => None,
        Choice::Upload => upload_file(store, id).or_else(best),
        Choice::Repo => places(store, id)?.find(&kept.path).or_else(best),
        Choice::Auto => best(),
    })
}

/// The image the workspace shows, or none for its initials: the one every machine shows, when it was read on another
/// one or this one has no such file; else [`shown`]'s.
pub fn image(store: &Store, id: &str, root: &Path, found: &[Found]) -> Result<Option<Image>, String> {
    let kept = kept(store, id)?;
    if kept.choice == Choice::Initials {
        return Ok(None);
    }
    let (shared, first) = central_icons::shared(store, id, kept.choice)?;
    if first {
        return Ok(shared);
    }
    let own = shown(store, id, root, found)?.and_then(|path| read_image(&path));
    Ok(own.or(shared))
}

/// Whether the workspace's choice needs the repo looked at to be shown.
pub fn wants_repo(kept: &Kept) -> bool {
    matches!(kept.choice, Choice::Auto | Choice::Repo)
}

/// Where a workspace's files are: the folder its sessions start in, its own
/// folder, and its repositories, which a link in it may lead out to.
struct Places {
    path: PathBuf,
    root: PathBuf,
    /// Each repository's name in the workspace's folder and where it is.
    repos: Vec<(String, PathBuf)>,
}

fn places(store: &Store, id: &str) -> Result<Places, String> {
    let row = crate::workspace::get(store, id.to_string())?.ok_or_else(|| format!("No workspace {id}"))?;
    Ok(Places {
        path: PathBuf::from(row.path),
        root: PathBuf::from(row.root),
        repos: row.repos.into_iter().map(|repo| (repo.name, PathBuf::from(repo.path))).collect(),
    })
}

impl Places {
    /// Whether `file` is in the workspace once its links are followed.
    fn hold(&self, file: &Path) -> bool {
        [&self.path, &self.root].into_iter().chain(self.repos.iter().map(|(_, path)| path)).any(|place| inside(place, file))
    }

    /// The file a kept path names: in the folder the sessions start in, else in the workspace's own, else in one of
    /// its repositories (one kept while the sessions started in that one).
    fn find(&self, relative: &str) -> Option<PathBuf> {
        if !safe_relative(relative) {
            return None;
        }
        // Kept when an earlier build had the repositories in `repos/`.
        let was = relative.strip_prefix("repos/").map(|rest| self.root.join(rest));
        [&self.path, &self.root]
            .into_iter()
            .chain(self.repos.iter().map(|(_, path)| path))
            .filter(|place| !place.as_os_str().is_empty())
            .map(|place| place.join(relative))
            .chain(was)
            .find(|file| self.hold(file))
    }

    /// The path that names `file` (its links followed) in the workspace for good; none when it is somewhere that
    /// comes and goes, or nowhere a path of the workspace reaches.
    fn name(&self, file: &Path) -> Option<String> {
        let under = |place: &Path| {
            let relative = file.strip_prefix(place.canonicalize().ok()?).ok()?;
            Some(relative.to_string_lossy().into_owned())
        };
        // What Crew keeps there comes and goes (a worktree, a screenshot): an icon read in it is kept as a copy.
        if under(&self.root).is_some_and(|name| Path::new(&name).starts_with(crate::placement::OWN)) {
            return None;
        }
        [under(&self.path), under(&self.root)]
            .into_iter()
            .flatten()
            .chain(self.repos.iter().filter_map(|(name, path)| Some(format!("{name}/{}", under(path)?))))
            .find(|name| self.find(name).and_then(|found| found.canonicalize().ok()).as_deref() == Some(file))
    }
}

/// One of the repo's images by its path relative to the workspace: still in
/// the repo (its links followed), and still the image its name says.
pub fn repo_image(root: &Path, relative: &str) -> Option<Image> {
    if !safe_relative(relative) {
        return None;
    }
    let path = root.join(relative);
    within(root, &path).then(|| read_image(&path)).flatten()
}

fn icons_dir(store: &Store) -> Result<PathBuf, String> {
    store.dir().map(|dir| dir.join("workspace-icons")).ok_or_else(|| "Crew has no data folder to keep it in".to_string())
}

/// The workspace's id as a file name: ids are UUIDs, but nothing else gets through.
fn file_stem(id: &str) -> String {
    id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect()
}

fn ext_of_mime(mime: &str) -> Option<&'static str> {
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/svg+xml" => Some("svg"),
        "image/webp" => Some("webp"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/x-icon" | "image/vnd.microsoft.icon" | "image/ico" => Some("ico"),
        _ => None,
    }
}

fn mime_of_ext(ext: &str) -> &'static str {
    match ext {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        _ => "image/x-icon",
    }
}

/// An SVG says so; any other image is one whose size can be read.
fn looks_like(bytes: &[u8], ext: &str) -> bool {
    if ext == "svg" {
        return String::from_utf8_lossy(bytes).contains("<svg");
    }
    dimensions(bytes, ext).is_some()
}

/// A path inside the repo, relative, that names an image: no way out of it.
fn safe_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains('\\')
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
        && KINDS.contains(&ext_of(path).as_str())
}

/// A file in the repo, its links followed, still in the repo.
fn inside(root: &Path, path: &Path) -> bool {
    match (root.canonicalize(), path.canonicalize()) {
        (Ok(root), Ok(path)) => path.starts_with(root) && path.is_file(),
        _ => false,
    }
}

/// `inside`, or inside a folder the workspace links to, by its link right in the workspace's folder.
fn within(root: &Path, path: &Path) -> bool {
    let link = || {
        let link = root.join(path.strip_prefix(root).ok()?.components().next()?);
        (link.is_symlink() && link.is_dir() && crate::placement::is_root(root)).then_some(link)
    };
    inside(root, path) || link().is_some_and(|link| inside(&link, path))
}

fn ext_of(path: &str) -> String {
    path.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default()
}

/// An image read for the window: its bytes and what they are.
#[derive(Clone, PartialEq, Eq)]
pub struct Image {
    bytes: Vec<u8>,
    mime: &'static str,
}

impl std::fmt::Debug for Image {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Image({}, {} bytes)", self.mime, self.bytes.len())
    }
}

impl Image {
    /// What tells this image from another without sending it: a hash of its bytes.
    pub fn stamp(&self) -> String {
        self.sha256()[..16].to_string()
    }

    /// An image as it travels between machines, checked as an upload is.
    pub fn received(mime: &str, data: &str) -> Result<Image, String> {
        // Refused before it is decoded: base64 is four characters for three bytes.
        if data.len() > MAX_UPLOAD / 3 * 4 + 8 {
            return Err(TOO_BIG.into());
        }
        let ext = ext_of_mime(mime).ok_or(NOT_A_KIND)?;
        let bytes = decode(data)?;
        check(&bytes, ext)?;
        Ok(Image { bytes, mime: mime_of_ext(ext) })
    }

    pub(crate) fn stored(mime: &str, bytes: Vec<u8>) -> Option<Image> {
        Some(Image { bytes, mime: mime_of_ext(ext_of_mime(mime)?) })
    }

    pub fn mime(&self) -> &'static str {
        self.mime
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn base64(&self) -> String {
        base64::engine::general_purpose::STANDARD.encode(&self.bytes)
    }

    /// The whole hash its copy in the list goes by; [`Image::stamp`] is how it starts.
    pub fn sha256(&self) -> String {
        use sha2::{Digest, Sha256};
        Sha256::digest(&self.bytes).iter().map(|byte| format!("{byte:02x}")).collect()
    }

    /// The image as a data URL, for the window to draw.
    pub fn data_url(&self) -> String {
        format!("data:{};base64,{}", self.mime, self.base64())
    }
}

/// The image at `path`; none when it is too big, unreadable, or not the image its name says.
pub fn read_image(path: &Path) -> Option<Image> {
    if std::fs::metadata(path).ok()?.len() > MAX_UPLOAD as u64 {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let ext = ext_of(&path.to_string_lossy());
    looks_like(&bytes, &ext).then(|| Image { bytes, mime: mime_of_ext(&ext) })
}

/* ── What an agent proposes ──────────────────────────────────────────── */

/// An icon an agent asks for, with the image it comes to, read when it asked:
/// that image is what the user sees, and what is applied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposed {
    pub choice: Choice,
    /// What says where the image comes from: for `Repo`, the path the row keeps; for `Auto`, the file found; for
    /// `Upload`, the file's name. Empty with no image.
    pub label: String,
    /// None when the workspace would show its initials.
    pub image: Option<Image>,
}

impl Proposed {
    pub fn initials() -> Proposed {
        Proposed { choice: Choice::Initials, label: String::new(), image: None }
    }

    /// The best image the workspace offers now, or its initials with none.
    pub fn auto(store: &Store, id: &str) -> Result<Proposed, String> {
        let best = best(store, id)?;
        if let Some((label, image)) = &best {
            check(&image.bytes, &ext_of(label)).map_err(|e| format!("{label}: {e}"))?;
        }
        let (label, image) = best.unzip();
        Ok(Proposed { choice: Choice::Auto, label: label.unwrap_or_default(), image })
    }

    /// An image of the workspace's: `file`, absolute or relative to `cwd` or to the workspace. One of a worktree, the
    /// session's own (`worktree`) included, is kept as a copy: the worktree does not last.
    pub fn repo(store: &Store, id: &str, cwd: &Path, worktree: Option<&Path>, file: &str) -> Result<Proposed, String> {
        let places = places(store, id)?;
        let found = [cwd, &places.path, &places.root]
            .into_iter()
            .filter(|place| !place.as_os_str().is_empty())
            .find_map(|place| place.join(file).canonicalize().ok().filter(|path| path.is_file()))
            .ok_or_else(|| format!("No file at {file}"))?;
        if !places.hold(&found) && !worktree.is_some_and(|worktree| inside(worktree, &found)) {
            return Err(format!("{file} is not in this workspace. For an image from elsewhere, use from \"upload\" with file."));
        }
        let image = image_of(&found)?;
        Ok(match places.name(&found) {
            Some(path) => Proposed { choice: Choice::Repo, label: path, image: Some(image) },
            None => Proposed { choice: Choice::Upload, label: name_of(&found), image: Some(image) },
        })
    }

    /// An image from anywhere on this machine: `file`, absolute or relative to `cwd`.
    pub fn upload(cwd: &Path, file: &str) -> Result<Proposed, String> {
        let path = cwd.join(file);
        if !path.is_file() {
            return Err(format!("No file at {file}"));
        }
        Ok(Proposed { choice: Choice::Upload, label: name_of(&path), image: Some(image_of(&path)?) })
    }

    /// What the workspace shows today said the same way as [`current`].
    pub fn says(&self) -> String {
        say(self.choice, &self.label, self.image.as_ref())
    }
}

/// What the workspace has now, to tell whether it moved between an agent's request and the user's answer.
pub fn current(store: &Store, id: &str) -> Result<String, String> {
    let kept = kept(store, id)?;
    if kept.choice == Choice::Upload {
        // By the one every machine has: this one's file is only the last uploaded here.
        if let Some(stamp) = store.with(|conn| central_icons::stamp(conn, id))? {
            return Ok(format!("upload:{stamp}"));
        }
    }
    let image = if kept.choice == Choice::Upload { upload_file(store, id).and_then(|path| read_image(&path)) } else { None };
    Ok(say(kept.choice, &kept.path, image.as_ref()))
}

fn say(choice: Choice, path: &str, image: Option<&Image>) -> String {
    match choice {
        Choice::Repo => format!("repo:{path}"),
        Choice::Upload => format!("upload:{}", image.map(Image::stamp).unwrap_or_default()),
        Choice::Auto | Choice::Initials => choice.as_str().into(),
    }
}

/// Makes the proposal the workspace's icon. What the user saw is what stays: when the file it names, or the best the
/// workspace offers, is another image by now, the one they saw is kept as an upload.
pub fn apply(store: &Store, id: &str, proposed: &Proposed) -> Result<(), String> {
    let now = match proposed.choice {
        Choice::Initials => None,
        Choice::Upload => None,
        Choice::Repo => places(store, id)?.find(&proposed.label).and_then(|file| read_image(&file)),
        Choice::Auto => best(store, id)?.map(|(_, image)| image),
    };
    match &proposed.image {
        Some(image) if now.as_ref() != Some(image) => upload(store, id, image.mime, &image.bytes),
        None if now.is_some() => choose(store, id, Choice::Initials, None),
        _ => choose(store, id, proposed.choice, Some(&proposed.label)),
    }
}

/// The image the workspace's choice is in its own files now, for the machines that don't have them.
pub(crate) fn live(store: &Store, id: &str, kept: &Kept) -> Option<Image> {
    match kept.choice {
        Choice::Initials => None,
        Choice::Upload => upload_file(store, id).and_then(|file| read_image(&file)),
        Choice::Repo => places(store, id).ok()?.find(&kept.path).and_then(|file| read_image(&file)),
        Choice::Auto => best(store, id).ok()?.map(|(_, image)| image),
    }
}

/// The image `auto` shows, and the file it is.
fn best(store: &Store, id: &str) -> Result<Option<(String, Image)>, String> {
    let root = places(store, id)?.path;
    let first = detect(&root).into_iter().find(|found| within(&root, &root.join(&found.path)));
    Ok(first.and_then(|found| Some((read_image(&root.join(&found.path))?, found.path))).map(|(image, path)| (path, image)))
}

/// The image in a file an agent names, or why it cannot be the icon. Its size is read before it is.
fn image_of(path: &Path) -> Result<Image, String> {
    let ext = ext_of(&path.to_string_lossy());
    if !KINDS.contains(&ext.as_str()) {
        return Err(NOT_A_KIND.into());
    }
    if std::fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_UPLOAD as u64 {
        return Err(TOO_BIG.into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    check(&bytes, &ext)?;
    Ok(Image { bytes, mime: mime_of_ext(&ext) })
}

fn name_of(path: &Path) -> String {
    path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Where the images of the cards that wait are copied: the agent may change or delete its file meanwhile.
fn proposed_dir(store: &Store) -> Result<PathBuf, String> {
    icons_dir(store).map(|dir| dir.join("proposed"))
}

/// The copy a card shows, by the name its row keeps.
pub fn proposed_file(store: &Store, name: &str) -> Option<PathBuf> {
    proposed_dir(store).ok().map(|dir| dir.join(name))
}

impl Image {
    /// The name its copy has: its stamp, so the same image is one file.
    pub fn file_name(&self) -> String {
        format!("{}.{}", self.stamp(), ext_of_mime(self.mime).unwrap_or("png"))
    }
}

/// Copies the image a card is about to show.
pub fn keep_proposed(store: &Store, image: &Image) -> Result<(), String> {
    let dir = proposed_dir(store)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(image.file_name()), &image.bytes).map_err(|e| e.to_string())
}

/// The image a card showed, while it is still the one that was copied.
pub fn read_proposed(store: &Store, name: &str) -> Option<Image> {
    read_image(&proposed_file(store, name)?).filter(|image| image.file_name() == name)
}

/// Removes the copies no card waits on: the ones answered, replaced, or whose session went.
pub fn sweep_proposed(store: &Store, waiting: &[String]) {
    let Some(entries) = proposed_dir(store).ok().and_then(|dir| std::fs::read_dir(dir).ok()) else { return };
    for entry in entries.flatten() {
        if !waiting.iter().any(|name| *name == entry.file_name().to_string_lossy()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/* ── What the repo offers ────────────────────────────────────────────── */

/// The images in the repo that could be its icon, best first: square-ish
/// before not, SVG, PNG and WebP before JPEG before ICO, then the largest.
pub fn detect(root: &Path) -> Vec<Found> {
    let mut found: Vec<Found> = walk(root)
        .into_iter()
        .filter_map(|relative| {
            let path = root.join(&relative);
            if std::fs::metadata(&path).ok()?.len() > MAX_BYTES {
                return None;
            }
            let bytes = std::fs::read(&path).ok()?;
            let ext = ext_of(&relative);
            // A raster image whose size cannot be read is not the image its name says.
            let (width, height) = match dimensions(&bytes, &ext) {
                Some(size) => size,
                None if ext == "svg" && looks_like(&bytes, "svg") => (0, 0),
                None => return None,
            };
            Some(Found { path: relative, width, height })
        })
        .collect();
    found.sort_by_key(rank);
    found.truncate(MAX_FOUND);
    found
}

/// Level by level, nearest the root first: a monorepo's deep packages do not
/// spend the budget before `public/` or `src-tauri/` are read.
fn walk(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = 0;
    let links = crate::placement::is_root(root);
    let mut level = vec![root.to_path_buf()];
    for _depth in 0..=MAX_DEPTH {
        let mut next = Vec::new();
        for dir in level {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            let mut entries: Vec<_> = entries.flatten().collect();
            entries.sort_by_key(|entry| entry.file_name());
            for entry in entries {
                seen += 1;
                if seen >= MAX_ENTRIES || out.len() >= MAX_MATCHES {
                    return out;
                }
                // Not through links: they lead out of the repo, or round in circles. But for the folders
                // a workspace links right in its own, which are its.
                let Ok(kind) = entry.file_type() else { continue };
                let name = entry.file_name().to_string_lossy().to_string();
                let path = entry.path();
                if kind.is_dir() || (kind.is_symlink() && links && dir == root && path.is_dir()) {
                    if !name.starts_with('.') && !SKIP.contains(&name.to_ascii_lowercase().as_str()) {
                        next.push(path);
                    }
                } else if kind.is_file() {
                    let Ok(relative) = path.strip_prefix(root) else { continue };
                    let relative =
                        relative.components().map(|part| part.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
                    if is_candidate(&relative) {
                        out.push(relative);
                    }
                }
            }
        }
        level = next;
    }
    out
}

/// Whether a file, by its path in the repo, is one of its icons: named as
/// one, or in a folder that only holds them (a favicon folder, Tauri's
/// icons, an iOS app icon set).
pub fn is_candidate(relative: &str) -> bool {
    let lower = relative.to_ascii_lowercase();
    let ext = ext_of(&lower);
    if !KINDS.contains(&ext.as_str()) {
        return false;
    }
    let parts: Vec<&str> = lower.split('/').collect();
    let file = parts.last().copied().unwrap_or_default();
    let stem = &file[..file.len() - ext.len() - 1];
    let parent = if parts.len() > 1 { parts[parts.len() - 2] } else { "" };
    if parent.ends_with(".appiconset")
        || parent == "favicon"
        || parent == "favicons"
        || lower.starts_with("src-tauri/icons/")
        || lower.contains("/src-tauri/icons/")
    {
        return true;
    }
    NAMES.iter().any(|name| {
        stem == *name
            || stem
                .strip_prefix(name)
                .and_then(|rest| rest.chars().next())
                .is_some_and(|next| matches!(next, '-' | '_' | '.' | '@') || next.is_ascii_digit())
    })
}

/// Lower is better: square-ish, then the kind, then the size (an SVG is any size), then nearer the root.
fn rank(found: &Found) -> (u8, u8, Reverse<u32>, usize, String) {
    let ext = ext_of(&found.path);
    let (long, short) = (found.width.max(found.height), found.width.min(found.height));
    // In u64: a header can say any size, and four times one past u32::MAX / 4 does not fit.
    let square = if short > 0 && u64::from(long) * 4 <= u64::from(short) * 5 { 0 } else { 1 };
    let kind = match ext.as_str() {
        "svg" | "png" | "webp" => 0,
        "jpg" | "jpeg" => 1,
        _ => 2,
    };
    let size = if ext == "svg" && short > 0 { u32::MAX } else { short };
    (square, kind, Reverse(size), found.path.matches('/').count(), found.path.clone())
}

/// What the repo offered when each workspace was last looked at: looked at
/// again once it is old (LOOK_AGAIN_AFTER), or when asked.
#[derive(Default)]
pub struct Looks {
    last: Mutex<HashMap<String, Look>>,
}

struct Look {
    root: PathBuf,
    at: Instant,
    found: Vec<Found>,
}

impl Looks {
    pub fn found(&self, id: &str, root: &Path, now: bool) -> Vec<Found> {
        if !now {
            let last = self.last.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(look) = last.get(id).filter(|look| look.root == root && look.at.elapsed() < LOOK_AGAIN_AFTER) {
                return look.found.clone();
            }
        }
        // Looked at without the lock held: another workspace's answer does not wait on this walk.
        let found = detect(root);
        let look = Look { root: root.to_path_buf(), at: Instant::now(), found: found.clone() };
        self.last.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), look);
        found
    }

    /// Drops what was found for a workspace that is gone.
    pub fn forget(&self, id: &str) {
        self.last.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }
}

/* ── An image's size, from its header ────────────────────────────────── */

/// Width and height in pixels: the largest image in an ICO, an SVG's view box
/// (else its width and height). None when the bytes are not that kind of image.
pub fn dimensions(bytes: &[u8], ext: &str) -> Option<(u32, u32)> {
    let size = match ext {
        "png" => png_size(bytes),
        "ico" => ico_size(bytes),
        "svg" => svg_size(bytes),
        "webp" => webp_size(bytes),
        "jpg" | "jpeg" => jpeg_size(bytes),
        _ => None,
    }?;
    (size.0 > 0 && size.1 > 0).then_some(size)
}

/// The most pixels these bytes ask to be drawn: none for an SVG, drawn at the size it is shown. An ICO's list says at
/// most 256 a side, and a PNG inside it can say more.
fn largest(bytes: &[u8], ext: &str) -> Option<(u32, u32)> {
    if ext == "svg" {
        return None;
    }
    let size = dimensions(bytes, ext)?;
    if ext != "ico" {
        return Some(size);
    }
    let inside = (0..le16(bytes, 4) as usize).map(|i| 6 + 16 * i).take_while(|at| at + 16 <= bytes.len()).filter_map(|at| {
        let start = (le16(bytes, at + 12) | le16(bytes, at + 14) << 16) as usize;
        png_size(bytes.get(start..)?)
    });
    inside.chain([size]).max_by_key(|(w, h)| *w.max(h))
}

fn be16(b: &[u8], at: usize) -> u32 {
    u32::from(b[at]) << 8 | u32::from(b[at + 1])
}

fn le16(b: &[u8], at: usize) -> u32 {
    u32::from(b[at]) | u32::from(b[at + 1]) << 8
}

fn le24(b: &[u8], at: usize) -> u32 {
    le16(b, at) | u32::from(b[at + 2]) << 16
}

fn png_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 24 || b[..8] != [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] || &b[12..16] != b"IHDR" {
        return None;
    }
    let read = |at: usize| u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
    Some((read(16), read(20)))
}

fn ico_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 6 || b[..4] != [0, 0, 1, 0] {
        return None;
    }
    let count = le16(b, 4) as usize;
    (0..count)
        .map(|i| 6 + 16 * i)
        .take_while(|at| at + 16 <= b.len())
        // 0 is 256.
        .map(|at| (if b[at] == 0 { 256 } else { u32::from(b[at]) }, if b[at + 1] == 0 { 256 } else { u32::from(b[at + 1]) }))
        .max_by_key(|(w, h)| w * h)
}

fn webp_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 30 || &b[..4] != b"RIFF" || &b[8..12] != b"WEBP" {
        return None;
    }
    match &b[12..16] {
        b"VP8X" => Some((1 + le24(b, 24), 1 + le24(b, 27))),
        b"VP8 " => Some((le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff)),
        b"VP8L" => {
            let (b1, b2, b3, b4) = (u32::from(b[21]), u32::from(b[22]), u32::from(b[23]), u32::from(b[24]));
            Some((1 + (b1 | (b2 & 0x3f) << 8), 1 + (b2 >> 6 | b3 << 2 | (b4 & 0x0f) << 10)))
        }
        _ => None,
    }
}

fn jpeg_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 4 || b[..2] != [0xFF, 0xD8] {
        return None;
    }
    let mut at = 2;
    while at + 9 < b.len() {
        if b[at] != 0xFF {
            at += 1;
            continue;
        }
        let marker = b[at + 1];
        if marker == 0xFF {
            at += 1;
            continue;
        }
        if marker == 0x01 || (0xD0..=0xD8).contains(&marker) {
            at += 2;
            continue;
        }
        // A frame's start carries the size; DHT, JPG and DAC share the range and do not.
        if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
            return Some((be16(b, at + 7), be16(b, at + 5)));
        }
        at += 2 + be16(b, at + 2) as usize;
    }
    None
}

fn svg_size(b: &[u8]) -> Option<(u32, u32)> {
    let text = String::from_utf8_lossy(b);
    let start = text.find("<svg")?;
    let end = text[start..].find('>')?;
    let tag = text[start..start + end].replace(['\n', '\r', '\t'], " ");
    let px = |value: f64| (value > 0.0).then(|| value.round().max(1.0) as u32);
    if let Some(view) = attr(&tag, "viewBox") {
        let numbers: Vec<f64> = view
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|n| !n.is_empty())
            .filter_map(|n| n.parse().ok())
            .collect();
        if let [_, _, width, height] = numbers[..] {
            if let (Some(width), Some(height)) = (px(width), px(height)) {
                return Some((width, height));
            }
        }
    }
    let length = |name: &str| attr(&tag, name).and_then(|v| v.trim().trim_end_matches("px").parse::<f64>().ok()).and_then(px);
    Some((length("width")?, length("height")?))
}

/// An attribute's value in a tag, quoted either way.
fn attr(tag: &str, name: &str) -> Option<String> {
    ['"', '\''].into_iter().find_map(|quote| {
        let open = format!(" {name}={quote}");
        let from = tag.find(&open)? + open.len();
        let to = tag[from..].find(quote)?;
        Some(tag[from..from + to].to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace;

    fn temp(prefix: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("{prefix}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&width.to_be_bytes());
        b.extend_from_slice(&height.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0]);
        b
    }

    fn ico(sizes: &[u8]) -> Vec<u8> {
        let mut b = vec![0, 0, 1, 0, sizes.len() as u8, 0];
        for size in sizes {
            b.extend_from_slice(&[*size, *size, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        b
    }

    fn svg(view: &str) -> Vec<u8> {
        format!(r#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"><rect/></svg>"#).into_bytes()
    }

    fn write(root: &Path, relative: &str, bytes: &[u8]) {
        let path = root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).expect("dir");
        std::fs::write(path, bytes).expect("write");
    }

    #[test]
    fn names_its_icons_and_nothing_that_only_sounds_like_one() {
        for path in [
            "favicon.ico",
            "public/favicon-32x32.png",
            "public/logo512.png",
            "public/apple-touch-icon.png",
            "build/icon.png",
            "static/favicons/brand.png",
            "src-tauri/icons/128x128.png",
            "ios/Runner/Assets.xcassets/AppIcon.appiconset/Icon-1024.png",
            "assets/logo.svg",
            "assets/Logo@2x.PNG",
        ] {
            assert!(is_candidate(path), "{path} is an icon");
        }
        for path in ["src/logout.svg", "public/iconography.png", "README.md", "public/favicon.txt", "src/icons.ts"] {
            assert!(!is_candidate(path), "{path} is no icon");
        }
    }

    #[test]
    fn reads_each_kind_of_image_size() {
        assert_eq!(dimensions(&png(512, 256), "png"), Some((512, 256)));
        assert_eq!(dimensions(&ico(&[16, 0, 48]), "ico"), Some((256, 256)));
        assert_eq!(dimensions(&svg("0 0 400 100"), "svg"), Some((400, 100)));
        assert_eq!(dimensions(br#"<svg width="64px" height='32' xmlns="x">"#, "svg"), Some((64, 32)));
        assert_eq!(dimensions(b"<svg xmlns='x'></svg>", "svg"), None);
        let mut webp = b"RIFF\0\0\0\0WEBPVP8X".to_vec();
        webp.extend_from_slice(&[0; 8]);
        webp.extend_from_slice(&[0xFF, 0x01, 0, 0x7F, 0, 0]);
        assert_eq!(dimensions(&webp, "webp"), Some((512, 128)));
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 11, 8, 0, 200, 1, 44, 3, 0, 0, 0];
        assert_eq!(dimensions(&jpeg, "jpg"), Some((300, 200)));
        assert_eq!(dimensions(b"not a png at all, not at all", "png"), None);
    }

    #[test]
    fn ranks_square_then_kind_then_largest_and_skips_builds_and_dependencies() {
        let root = temp("crew-icon-rank");
        write(&root, "public/favicon.ico", &ico(&[32]));
        write(&root, "public/logo192.png", &png(192, 192));
        write(&root, "public/logo512.png", &png(512, 512));
        write(&root, "public/logo-wide.svg", &svg("0 0 400 100"));
        write(&root, "public/icon.svg", &svg("0 0 64 64"));
        write(&root, "src/logout.svg", &svg("0 0 24 24"));
        write(&root, "node_modules/pkg/favicon.png", &png(1024, 1024));
        write(&root, "dist/favicon.svg", &svg("0 0 32 32"));
        write(&root, ".git/logo.png", &png(1024, 1024));
        write(&root, "e2e/fixtures/logo.png", &png(1024, 1024));
        write(&root, "public/logo-broken.png", b"not really a png");
        let found: Vec<String> = detect(&root).into_iter().map(|f| f.path).collect();
        assert_eq!(
            found,
            ["public/icon.svg", "public/logo512.png", "public/logo192.png", "public/favicon.ico", "public/logo-wide.svg"]
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_size_no_image_has_ranks_without_overflowing() {
        let huge = Found { path: "logo.png".into(), width: u32::MAX, height: u32::MAX };
        let wide = Found { path: "icon.png".into(), width: u32::MAX, height: 1 };
        assert_eq!(rank(&huge).0, 0, "square");
        assert_eq!(rank(&wide).0, 1, "not square");
    }

    #[test]
    fn reads_the_root_s_folders_before_a_monorepo_s_deep_ones() {
        let root = temp("crew-icon-levels");
        // More matches deep in `apps/` than the walk weighs, sorted before `public/`.
        for i in 0..MAX_MATCHES + 4 {
            write(&root, &format!("apps/a/b/icon{i}.png"), &png(16, 16));
        }
        write(&root, "public/favicon.png", &png(512, 512));
        write(&root, "packages/desktop/src-tauri/icons/128x128.png", &png(128, 128));
        assert!(is_candidate("packages/desktop/src-tauri/icons/128x128.png"));
        let found: Vec<String> = detect(&root).into_iter().map(|f| f.path).collect();
        assert_eq!(found.first().map(String::as_str), Some("public/favicon.png"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_repo_image_is_read_only_inside_the_repo_and_only_when_it_is_one() {
        let root = temp("crew-icon-inside");
        let outside = temp("crew-icon-outside");
        write(&outside, "secret.png", b"not an image");
        write(&root, "public/logo.png", &png(32, 32));
        write(&root, "fake.png", b"plain text");
        std::os::unix::fs::symlink(outside.join("secret.png"), root.join("favicon.png")).unwrap();
        assert!(repo_image(&root, "public/logo.png").is_some());
        assert!(repo_image(&root, "favicon.png").is_none(), "a link out of the repo");
        assert!(repo_image(&root, "fake.png").is_none(), "not the image its name says");
        assert!(repo_image(&root, "../crew-icon-outside/secret.png").is_none());
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(outside);
    }

    #[test]
    fn looks_again_only_when_asked_or_old() {
        let root = temp("crew-icon-looks");
        write(&root, "favicon.ico", &ico(&[32]));
        let looks = Looks::default();
        assert_eq!(looks.found("w", &root, false).len(), 1);
        write(&root, "public/logo.png", &png(256, 256));
        assert_eq!(looks.found("w", &root, false).len(), 1, "what it found a moment ago");
        let again: Vec<String> = looks.found("w", &root, true).into_iter().map(|f| f.path).collect();
        assert_eq!(again, ["public/logo.png", "favicon.ico"]);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn keeps_the_choice_and_the_upload_across_a_reopen_and_forgets_them_with_the_workspace() {
        let data = temp("crew-icon-data");
        let repo = temp("crew-icon-repo");
        write(&repo, "public/logo.png", &png(128, 128));
        write(&repo, "favicon.ico", &ico(&[48]));
        let db = data.join("crew.sqlite3");
        let store = Store::open(db.clone()).expect("store");
        let ws = workspace::create(&store, "app".into(), repo.to_string_lossy().into_owned()).expect("workspace");
        assert_eq!(kept(&store, &ws.id).unwrap().choice, Choice::Auto);
        let found = detect(&repo);
        assert_eq!(shown(&store, &ws.id, &repo, &found).unwrap(), Some(repo.join("public/logo.png")));

        choose(&store, &ws.id, Choice::Repo, Some("favicon.ico")).expect("repo");
        assert_eq!(shown(&store, &ws.id, &repo, &found).unwrap(), Some(repo.join("favicon.ico")));
        assert!(choose(&store, &ws.id, Choice::Repo, Some("../secret.png")).is_err(), "nothing out of the repo");
        assert!(choose(&store, &ws.id, Choice::Repo, Some("README.md")).is_err(), "only an image");
        assert!(choose(&store, &ws.id, Choice::Upload, None).is_err(), "nothing uploaded yet");
        assert!(choose(&store, &ws.id, Choice::Repo, Some("gone.png")).is_err(), "only a file that is there");

        assert!(upload(&store, &ws.id, "image/png", b"plain text").is_err(), "not a PNG");
        assert!(upload(&store, &ws.id, "text/plain", &png(64, 64)).is_err(), "not an image kind");
        upload(&store, &ws.id, "image/png", &png(64, 64)).expect("upload");
        let file = data.join("workspace-icons").join(format!("{}.png", ws.id));
        assert!(file.is_file(), "kept in the data dir");
        assert!(!repo.join(format!("{}.png", ws.id)).exists(), "never in the repo");
        drop(store);

        let store = Store::open(db).expect("reopen");
        let after = kept(&store, &ws.id).unwrap();
        assert_eq!(after.choice, Choice::Upload);
        assert_eq!(shown(&store, &ws.id, &repo, &found).unwrap(), Some(file.clone()));
        let image = read_image(&file).unwrap();
        assert!(image.data_url().starts_with("data:image/png;base64,"));
        assert_eq!(image.stamp(), read_image(&file).unwrap().stamp(), "the same bytes, the same stamp");

        // Another upload, of another kind, takes its place.
        upload(&store, &ws.id, "image/svg+xml", &svg("0 0 10 10")).expect("svg");
        assert!(!file.exists());
        choose(&store, &ws.id, Choice::Initials, None).expect("initials");
        assert_eq!(shown(&store, &ws.id, &repo, &found).unwrap(), None);
        assert!(upload_file(&store, &ws.id).is_some(), "the upload stays to go back to");

        workspace::delete(&store, ws.id.clone()).expect("delete");
        assert!(!data.join("workspace-icons").join(format!("{}.svg", ws.id)).exists(), "it goes with the workspace");
        let _ = std::fs::remove_dir_all(data);
        let _ = std::fs::remove_dir_all(repo);
    }

    fn link(at: &Path, to: &Path) {
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    /// Its folder is where the sessions start, with its repositories in it.
    #[test]
    fn a_file_of_the_workspace_is_found_with_no_repo_one_or_several_and_never_outside() {
        let store = Store::open(temp("crew-icon-places").join("crew.sqlite3")).expect("store");
        let ws = workspace::create_new(&store, format!("icons {}", uuid::Uuid::new_v4())).expect("workspace");
        let root = PathBuf::from(&ws.root);
        let repo = |cwd: &Path, file: &str| Proposed::repo(&store, &ws.id, cwd, None, file);
        // No repository: a file of the workspace's own folder.
        write(&root, "logo.png", &png(16, 16));
        assert_eq!(repo(&root, "logo.png").unwrap().label, "logo.png");

        // Two, one inside it and one linked from a folder of the user's.
        write(&root, "shop/public/logo.png", &png(32, 32));
        let linked = temp("crew-icon-linked");
        write(&linked, "art/logo.svg", &svg("0 0 8 8"));
        let row = crate::placement::link(&store, &ws.id, &linked.to_string_lossy()).expect("link");
        let shop = repo(&root, "shop/public/logo.png").unwrap();
        assert_eq!((shop.choice, shop.label.as_str()), (Choice::Repo, "shop/public/logo.png"));
        assert_eq!(repo(&root.join("shop"), "public/logo.png").unwrap(), shop, "from where the session is");
        let through = format!("{}/art/logo.svg", row.name);
        for file in [through.clone(), linked.join("art/logo.svg").to_string_lossy().into_owned()] {
            let art = repo(&root, &file).unwrap();
            assert_eq!((art.choice, &art.label), (Choice::Repo, &through), "{file}");
            apply(&store, &ws.id, &art).unwrap();
            let shown = shown(&store, &ws.id, &root, &[]).unwrap().expect("an icon");
            assert_eq!(read_image(&shown), art.image);
            assert_eq!(current(&store, &ws.id).unwrap(), art.says());
        }

        // What the linked folder offers is offered, and an icon kept while the sessions started there is still found.
        let offered: Vec<String> = detect(&root).into_iter().map(|found| found.path).collect();
        assert!(offered.contains(&through), "{offered:?}");
        assert!(repo_image(&root, &through).is_some());
        assert_eq!(places(&store, &ws.id).unwrap().find("art/logo.svg"), Some(PathBuf::from(&row.path).join("art/logo.svg")));
        // And one kept when the repositories were in a `repos/` of it.
        for kept in [&through, "shop/public/logo.png"] {
            let found = places(&store, &ws.id).unwrap().find(&format!("repos/{kept}"));
            assert_eq!(found, Some(root.join(kept)));
        }

        // A worktree goes one day: what is read there stays as a copy.
        write(&root, ".crew/worktrees/idea/logo.png", &png(48, 48));
        assert_eq!(repo(&root, ".crew/worktrees/idea/logo.png").unwrap().choice, Choice::Upload);
        let worktree = temp("crew-icon-worktree");
        write(&worktree, "logo.png", &png(48, 48));
        let own = Proposed::repo(&store, &ws.id, &worktree, Some(&worktree), "logo.png").unwrap();
        assert_eq!((own.choice, own.label.as_str()), (Choice::Upload, "logo.png"));

        // Out of the workspace, by its path, by `..` or by a link.
        let outside = temp("crew-icon-out");
        write(&outside, "secret.png", &png(16, 16));
        link(&root.join("shortcut.png"), &outside.join("secret.png"));
        link(&root.join("folder"), &outside);
        let up = format!("../../../../../../../../../../../..{}/secret.png", outside.canonicalize().unwrap().display());
        for file in [&outside.join("secret.png").to_string_lossy(), "shortcut.png", "folder/secret.png", up.as_str()] {
            let refused = repo(&root, file).unwrap_err();
            assert!(refused.contains("is not in this workspace"), "{file}: {refused}");
        }
        for file in ["shortcut.png", "folder/secret.png"] {
            assert!(choose(&store, &ws.id, Choice::Repo, Some(file)).is_err(), "{file}");
        }
        assert_eq!(repo(&root, "gone.png").unwrap_err(), "No file at gone.png");
        assert!(repo(&root, "shop").unwrap_err().starts_with("No file at"));
        for dir in [&root, &linked, &worktree, &outside] {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn a_proposal_refuses_what_the_window_refuses() {
        let dir = temp("crew-icon-refuse");
        write(&dir, "notes.txt", b"text");
        write(&dir, "fake.png", b"plain text");
        write(&dir, "huge.png", &[png(16, 16), vec![0; MAX_UPLOAD]].concat());
        let refuse = |file: &str| Proposed::upload(&dir, file).unwrap_err();
        assert_eq!(refuse("notes.txt"), "Use a PNG, SVG, WebP, JPEG or ICO image");
        assert_eq!(refuse("fake.png"), "That file is not a PNG image");
        assert_eq!(refuse("huge.png"), "The image is over 2 MB");
        assert_eq!(refuse("gone.png"), "No file at gone.png");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// An ICO whose one image is a PNG of this size, whatever its list says.
    fn ico_with(width: u32, height: u32) -> Vec<u8> {
        let mut b = ico(&[32]);
        b[18] = 22;
        b.extend_from_slice(&png(width, height));
        b
    }

    #[test]
    fn a_small_file_that_says_a_huge_size_is_refused_from_the_window_and_from_an_agent() {
        let repo = temp("crew-icon-side");
        let store = Store::open(temp("crew-icon-side-data").join("crew.sqlite3")).expect("store");
        let ws = workspace::create(&store, "app".into(), repo.to_string_lossy().into_owned()).expect("workspace").id;
        let huge = "The image is 30000 × 20 pixels. Use one of up to 4096 on each side";
        assert_eq!(upload(&store, &ws, "image/png", &png(30_000, 20)).unwrap_err(), huge);
        assert_eq!(upload(&store, &ws, "image/x-icon", &ico_with(30_000, 20)).unwrap_err(), huge);
        assert_eq!(kept(&store, &ws).unwrap().choice, Choice::Auto, "nothing was kept");
        upload(&store, &ws, "image/png", &png(MAX_SIDE, MAX_SIDE)).expect("the limit itself fits");
        upload(&store, &ws, "image/x-icon", &ico_with(256, 256)).expect("an icon's own sizes fit");
        upload(&store, &ws, "image/svg+xml", &svg("0 0 90000 90000")).expect("an SVG has no pixels");

        write(&repo, "favicon.png", &png(30_000, 20));
        assert_eq!(Proposed::upload(&repo, "favicon.png").unwrap_err(), huge);
        assert_eq!(Proposed::repo(&store, &ws, &repo, None, "favicon.png").unwrap_err(), huge);
        assert_eq!(Proposed::auto(&store, &ws).unwrap_err(), format!("favicon.png: {huge}"));
        let _ = std::fs::remove_dir_all(repo);
    }

    #[test]
    fn what_was_seen_stays_when_the_best_image_is_another_by_then() {
        let repo = temp("crew-icon-auto");
        let store = Store::open(temp("crew-icon-auto-data").join("crew.sqlite3")).expect("store");
        let ws = workspace::create(&store, "app".into(), repo.to_string_lossy().into_owned()).expect("workspace").id;
        let none = Proposed::auto(&store, &ws).unwrap();
        assert_eq!((none.label.as_str(), &none.image), ("", &None), "it would show the initials");
        write(&repo, "favicon.png", &png(32, 32));
        apply(&store, &ws, &none).unwrap();
        assert_eq!(kept(&store, &ws).unwrap().choice, Choice::Initials);

        let small = Proposed::auto(&store, &ws).unwrap();
        assert_eq!(small.label, "favicon.png");
        apply(&store, &ws, &small).unwrap();
        assert_eq!(kept(&store, &ws).unwrap().choice, Choice::Auto, "still the best: it follows the repo");
        write(&repo, "logo.png", &png(512, 512));
        apply(&store, &ws, &small).unwrap();
        assert_eq!(read_image(&upload_file(&store, &ws).unwrap()), small.image);
        assert_eq!(kept(&store, &ws).unwrap().choice, Choice::Upload);
        let _ = std::fs::remove_dir_all(repo);
    }
}
