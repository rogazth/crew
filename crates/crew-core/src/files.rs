use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use crew_protocol::{AttachedFile, AttachedFileKind, FolderEntry};
use serde::Serialize;

use crate::providers::InlineImage;

/// Above this the in-memory fuzzy match on the frontend stops feeling instant.
const MAX_PROJECT_FILES: usize = 20_000;
const MAX_TEXT_FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_TEMP_FILE_BYTES: usize = 32 * 1024 * 1024;
/// A file sent in pieces: far past what one message carries, still a bound.
const MAX_UPLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The most one `read_range` hands back, so a caller cannot ask for the disk at once.
const MAX_RANGE_BYTES: u64 = 16 * 1024 * 1024;
const SKIPPED_DIRS: &[&str] = &["node_modules", ".git", "target", "dist", "build", ".next", ".venv", "vendor"];
/// A git-ignored folder holding more files than this is a cache or a build,
/// not notes someone keeps out of the repo, and is left out whole.
const IGNORED_FOLDER_BUDGET: usize = 1_000;
/// All the ignored folders of a repo together.
const IGNORED_BUDGET: usize = 2_000;
/// More loose ignored files than this in one folder are generated, not kept.
const LOOSE_IGNORED_BUDGET: usize = 20;
/// Ignored folders that are always caches, however few files they hold.
const CACHE_DIRS: &[&str] = &[
    "__pycache__",
    ".cache",
    ".turbo",
    ".parcel-cache",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".gradle",
    ".terraform",
    ".svelte-kit",
    ".nuxt",
    "coverage",
    "Pods",
    "DerivedData",
];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub name: String,
    pub path: String,
    pub relative: String,
}

/// What ⌘P matches against: what git tracks, what it has not seen yet, and
/// the small folders it ignores (`.ai/`, `.env`), which are notes more often than builds.
pub fn list(cwd: &str) -> Result<Vec<ProjectFile>, String> {
    list_capped(cwd, MAX_PROJECT_FILES)
}

pub(crate) fn list_capped(cwd: &str, cap: usize) -> Result<Vec<ProjectFile>, String> {
    let root = PathBuf::from(cwd);
    if !root.is_dir() {
        return Err(format!("{cwd}: Not a directory"));
    }
    // git knows the ignore rules already; walking is the slow fallback.
    let mut files = git_ls_files(&root, cap).unwrap_or_else(|| walk_ignoring(&root, cap));
    // A person can make a repository of a workspace's folder: what Crew keeps in it is still not theirs to go through.
    if crate::placement::is_root(&root) {
        files.retain(|file| !Path::new(&file.relative).starts_with(crate::placement::OWN));
    }
    Ok(files)
}

fn git_ls_files(root: &Path, cap: usize) -> Option<Vec<ProjectFile>> {
    let mut files = Vec::new();
    ls_repo(root, root, &mut files, cap)?;
    Some(files)
}

/// The NUL-separated paths `git ls-files` prints for `args`, relative to the repo.
fn git_paths(repo: &Path, args: &[&str]) -> Option<Vec<String>> {
    let output = Command::new("git").arg("-C").arg(repo).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(
        output
            .stdout
            .split(|byte| *byte == 0)
            .filter(|chunk| !chunk.is_empty())
            .map(|chunk| String::from_utf8_lossy(chunk).replace('\\', "/"))
            .collect(),
    )
}

fn repo_prefix(root: &Path, repo: &Path) -> Option<String> {
    Some(repo.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/"))
}

fn under(prefix: &str, entry: String) -> String {
    if prefix.is_empty() {
        entry
    } else {
        format!("{prefix}/{entry}")
    }
}

/// git lists a nested repo as a single `dir/` entry, so each one is asked for its own files.
fn ls_repo(root: &Path, repo: &Path, files: &mut Vec<ProjectFile>, cap: usize) -> Option<()> {
    // Both listings walk the tree; side by side they take the time of one.
    let ignored = {
        let repo = repo.to_path_buf();
        std::thread::spawn(move || git_paths(&repo, &["ls-files", "-oi", "--exclude-standard", "--directory", "-z"]))
    };
    let entries = git_paths(repo, &["ls-files", "-co", "--exclude-standard", "-z"])?;
    let prefix = repo_prefix(root, repo)?;
    for entry in entries {
        if files.len() >= cap {
            return Some(());
        }
        let relative = under(&prefix, entry);
        if has_skipped_dir(&relative) {
            continue;
        }
        if let Some(dir) = relative.strip_suffix('/') {
            let nested = root.join(dir);
            if nested.join(".git").is_dir() {
                let _ = ls_repo(root, &nested, files, cap);
            }
            continue;
        }
        if let Some(file) = make_file(root, relative) {
            files.push(file);
        }
    }
    if let Ok(Some(ignored)) = ignored.join() {
        ls_ignored(root, &prefix, ignored, files, cap);
    }
    Some(())
}

/// What the repo ignores, each folder whole or not at all: `--directory` names
/// an ignored folder without going in, and the walk gives up past the budget.
/// Loose ignored files go by the folder they sit in: a `.env` is kept, a folder
/// of compiled views is not.
fn ls_ignored(root: &Path, prefix: &str, entries: Vec<String>, files: &mut Vec<ProjectFile>, cap: usize) {
    let mut folders: Vec<String> = Vec::new();
    let mut loose: HashMap<&str, Vec<String>> = HashMap::new();
    let entries: Vec<String> = entries
        .into_iter()
        .map(|entry| under(prefix, entry))
        .filter(|relative| !has_skipped_dir(relative) && !relative.split('/').any(|segment| CACHE_DIRS.contains(&segment)))
        .collect();
    for relative in &entries {
        // A folder of nothing but ignored files is listed, and so are its files.
        if folders.iter().any(|folder| relative.starts_with(folder.as_str())) {
            continue;
        }
        if relative.ends_with('/') {
            folders.push(relative.clone());
        } else {
            let parent = relative.rsplit_once('/').map_or("", |(parent, _)| parent);
            loose.entry(parent).or_default().push(relative.clone());
        }
    }
    // Notes sit near the top (`.ai/`); uploads and caches pile up deep inside an
    // app. The shallow ones go first, until everything ignored reaches the budget.
    folders.sort_by_key(|folder| (folder.matches('/').count(), folder.clone()));
    let mut left = IGNORED_BUDGET;
    for folder in folders {
        if files.len() >= cap || left == 0 {
            break;
        }
        if let Some(found) = walk(root, &root.join(&folder), IGNORED_FOLDER_BUDGET.min(left)) {
            left -= found.len();
            files.extend(found.into_iter().take(cap - files.len()));
        }
    }
    for (_, group) in loose.into_iter().filter(|(_, group)| group.len() <= LOOSE_IGNORED_BUDGET) {
        for relative in group {
            if files.len() >= cap {
                return;
            }
            if let Some(file) = make_file(root, relative) {
                files.push(file);
            }
        }
    }
}

/// Outside a repo, nested repos list their own files through git, so ignored
/// caches and logs cannot eat the cap before the real sources are reached.
/// Worktrees and submodules (a `.git` file) are copies of other code and are skipped.
///
/// Links are not followed, but for the ones right in a workspace's own folder:
/// they lead to the user's folders, and their files are its files.
fn walk_ignoring(root: &Path, cap: usize) -> Vec<ProjectFile> {
    let mut files = Vec::new();
    let mut repos = walk_from(root, root, cap, &mut files);
    for link in linked_in(root) {
        if link.join(".git").exists() {
            if !repos.contains(&link) {
                repos.push(link);
            }
        } else {
            repos.extend(walk_from(root, &link, cap, &mut files));
        }
    }
    repos.sort();
    for repo in repos {
        if files.len() >= cap {
            break;
        }
        let _ = ls_repo(root, &repo, &mut files, cap);
    }
    files
}

/// The folders a workspace's own links to, by their links; never one that
/// holds it, nor one in it, which is listed where it is. None for any other folder.
fn linked_in(root: &Path) -> Vec<PathBuf> {
    if !crate::placement::is_root(root) {
        return Vec::new();
    }
    let (Ok(entries), Ok(real)) = (std::fs::read_dir(root), root.canonicalize()) else { return Vec::new() };
    let mut links: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_symlink()))
        .map(|entry| entry.path())
        .filter(|link| {
            link.is_dir() && link.canonicalize().is_ok_and(|target| !real.starts_with(&target) && !target.starts_with(&real))
        })
        .collect();
    links.sort();
    links
}

/// Adds to `files` the ones under `start`, named from `root`, and returns the repos in it, left for git to list.
fn walk_from(root: &Path, start: &Path, cap: usize, files: &mut Vec<ProjectFile>) -> Vec<PathBuf> {
    let repos = Arc::new(Mutex::new(Vec::new()));
    let found = Arc::clone(&repos);
    let workspace = crate::placement::is_root(start);
    let walker = ignore::WalkBuilder::new(start)
        .hidden(false)
        .require_git(false)
        .filter_entry(move |entry| {
            let name = entry.file_name().to_str();
            if name.is_some_and(|name| SKIPPED_DIRS.contains(&name)) {
                return false;
            }
            // Crew's own: worktrees, bots' folders. A session in one of those lists it from there.
            if workspace && entry.depth() == 1 && name == Some(crate::placement::OWN) {
                return false;
            }
            let git = entry.path().join(".git");
            if entry.depth() == 0 || !git.exists() {
                return true;
            }
            if git.is_dir() {
                found.lock().unwrap().push(entry.path().to_path_buf());
            }
            false
        })
        .build();
    for entry in walker.flatten() {
        if files.len() >= cap {
            break;
        }
        if !entry.path().is_file() {
            continue;
        }
        let Ok(relative) = entry.path().strip_prefix(root) else {
            continue;
        };
        if let Some(file) = make_file(root, relative.to_string_lossy().replace('\\', "/")) {
            files.push(file);
        }
    }
    let found = std::mem::take(&mut *repos.lock().unwrap());
    found
}

/// Every file under `start`, or None once there are more than `budget`.
/// Folders holding a repo of their own are left out.
/// Dot-named entries are kept, as git would list them; only the heavy folders are skipped.
fn walk(root: &Path, start: &Path, budget: usize) -> Option<Vec<ProjectFile>> {
    let mut files = Vec::new();
    let mut stack = vec![start.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if SKIPPED_DIRS.contains(&name) || CACHE_DIRS.contains(&name) {
                continue;
            }
            // Not followed: a link out of the folder is not its size.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                // Another repo or a worktree: someone else's code, or a copy of this one.
                if !path.join(".git").exists() {
                    stack.push(path);
                }
                continue;
            }
            if files.len() >= budget {
                return None;
            }
            if let Ok(relative) = path.strip_prefix(root) {
                if let Some(file) = make_file(root, relative.to_string_lossy().replace('\\', "/")) {
                    files.push(file);
                }
            }
        }
    }
    Some(files)
}

/// A folder's entries for the explorer: folders first, then by name as a person
/// sorts them. Everything on disk is here, with what git ignores marked, but
/// for what Crew keeps in a workspace's own folder.
pub fn list_folder(path: &str) -> Result<Vec<FolderEntry>, String> {
    let dir = Path::new(path);
    let workspace = crate::placement::is_root(dir);
    let mut entries: Vec<FolderEntry> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_string();
            if name == ".git" || name == ".DS_Store" || (workspace && name == crate::placement::OWN) {
                return None;
            }
            let path = entry.path();
            // Followed, so a linked folder opens like any other.
            let is_dir = path.is_dir();
            Some(FolderEntry { name, path: path.to_string_lossy().into_owned(), dir: is_dir, ignored: false })
        })
        .collect();
    let ignored = git_ignored(dir, entries.iter().map(|entry| entry.name.as_str()));
    for entry in &mut entries {
        entry.ignored = ignored.contains(&entry.name);
    }
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| natural(&a.name, &b.name)));
    Ok(entries)
}

/// Which of `names`, in `dir`, git ignores. Outside a repo, none.
fn git_ignored<'a>(dir: &Path, names: impl Iterator<Item = &'a str>) -> HashSet<String> {
    use std::io::Write as _;
    use std::process::Stdio;
    let input: Vec<u8> = names.flat_map(|name| name.bytes().chain([0])).collect();
    if input.is_empty() {
        return HashSet::new();
    }
    let Ok(mut child) = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["check-ignore", "-z", "--stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return HashSet::new();
    };
    // Written from its own thread: a folder big enough fills the pipe both ways.
    let stdin = child.stdin.take();
    let writer = std::thread::spawn(move || {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(&input);
        }
    });
    let output = child.wait_with_output();
    let _ = writer.join();
    let Ok(output) = output else {
        return HashSet::new();
    };
    output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|chunk| !chunk.is_empty())
        .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
        .collect()
}

/// Case-insensitive, with runs of digits compared as numbers: `file2` before `file10`.
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let take = |it: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut digits = String::new();
                    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
                        digits.push(c);
                        it.next();
                    }
                    digits
                };
                let (x, y) = (take(&mut a), take(&mut b));
                let (tx, ty) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                let order = tx.len().cmp(&ty.len()).then_with(|| tx.cmp(ty));
                if order != Ordering::Equal {
                    return order;
                }
            }
            (Some(x), Some(y)) => {
                let order = x.to_lowercase().cmp(y.to_lowercase());
                if order != Ordering::Equal {
                    return order;
                }
                a.next();
                b.next();
            }
        }
    }
}

fn make_file(root: &Path, relative: String) -> Option<ProjectFile> {
    let path = root.join(&relative);
    let name = path.file_name()?.to_str()?.to_string();
    if name == ".DS_Store" {
        return None;
    }
    Some(ProjectFile { name, path: path.to_string_lossy().into_owned(), relative })
}

fn has_skipped_dir(relative: &str) -> bool {
    relative.split('/').any(|segment| SKIPPED_DIRS.contains(&segment))
}

pub fn read_text(path: &str) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_TEXT_FILE_BYTES {
        return Err("File is too large to open".into());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

pub fn write_text(path: &str, contents: &str) -> Result<(), String> {
    std::fs::write(path, contents).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone, Debug)]
pub struct FileBytes {
    pub mime: String,
    pub data: String,
}

/// Images the chat shows and sends inline. The webview cannot read the disk
/// itself and the asset protocol is off, so bytes travel as base64 over IPC.
pub fn read_base64(path: &str) -> Result<FileBytes, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_TEMP_FILE_BYTES as u64 {
        return Err("File is too large to attach".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let mime = match Path::new(path).extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    };
    Ok(FileBytes { mime: mime.into(), data: base64::engine::general_purpose::STANDARD.encode(bytes) })
}

pub fn image_mime(name: &str) -> Option<&'static str> {
    match Path::new(name).extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("png") => Some("image/png"),
        Some("jpg") | Some("jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        _ => None,
    }
}

pub fn is_image(file: &AttachedFile) -> bool {
    matches!(file.kind, Some(AttachedFileKind::Image)) || (file.kind.is_none() && image_mime(&file.name).is_some())
}

pub fn load_inline_images(files: &[AttachedFile]) -> Vec<InlineImage> {
    files
        .iter()
        .filter(|file| is_image(file))
        .filter_map(|file| {
            let media_type = image_mime(&file.name)?.to_string();
            let bytes = read_base64(&file.path).ok()?;
            Some(InlineImage { path: file.path.clone(), media_type, data: bytes.data })
        })
        .collect()
}

pub fn exists(path: &str) -> bool {
    std::path::Path::new(path).exists()
}

pub fn is_file(path: &str) -> bool {
    std::path::Path::new(path).is_file()
}

/// Where a file that arrives as bytes goes under `tmp`: under its own name when
/// it is known, in a folder of its own, else `<id>.<extension>`. Neither can
/// walk out of the dir.
fn arrived_path(id: &str, extension: &str, name: Option<&str>) -> PathBuf {
    let dir = crate::paths::tmp("files");
    match name.and_then(|name| crate::media::sent_name(std::path::Path::new(name))) {
        Some(name) => dir.join(id).join(name),
        None => dir.join(format!("{id}.{}", safe_extension(extension))),
    }
}

/// Clipboard images arrive as bytes with no path, and the CLIs Crew hosts take
/// paths.
pub fn write_temp(extension: &str, base64_contents: &str, name: Option<&str>) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_contents.as_bytes())
        .map_err(|e| format!("Clipboard data is not valid base64: {e}"))?;
    if bytes.len() > MAX_TEMP_FILE_BYTES {
        return Err("Pasted file is too large".into());
    }
    let path = arrived_path(&uuid::Uuid::new_v4().to_string(), extension, name);
    std::fs::create_dir_all(path.parent().unwrap_or(&path)).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// A file that arrives in pieces, in order. The name comes from `id` and the
/// extension, both reduced to safe characters, so a caller cannot walk out of
/// the dir. A piece must start where the last one ended; the first starts over.
pub fn write_chunk(id: &str, extension: &str, offset: u64, base64_contents: &str) -> Result<String, String> {
    use std::io::Write as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_contents.as_bytes())
        .map_err(|e| format!("Upload data is not valid base64: {e}"))?;
    let id = upload_id(id)?;
    if offset + bytes.len() as u64 > MAX_UPLOAD_BYTES {
        return Err("File is too large to upload".into());
    }
    let dir = crate::paths::tmp("files");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{id}.{}", safe_extension(extension)));
    let mut options = std::fs::OpenOptions::new();
    options.write(true);
    if offset == 0 {
        options.create(true).truncate(true);
    }
    let mut file = options.open(&path).map_err(|e| e.to_string())?;
    let have = file.metadata().map_err(|e| e.to_string())?.len();
    if have != offset {
        return Err(format!("Upload is out of order: {have} bytes arrived, the next piece starts at {offset}"));
    }
    std::io::Seek::seek(&mut file, std::io::SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// An upload's id reduced to safe characters, so the files named after it stay in the dir.
fn upload_id(id: &str) -> Result<String, String> {
    let id: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(64).collect();
    if id.is_empty() {
        return Err("Upload needs an id".into());
    }
    Ok(id)
}

/// Where an upload's pieces gather until `finish_upload` gives it its name.
fn part_path(id: &str) -> PathBuf {
    crate::paths::tmp("files").join(format!("{id}.part"))
}

/// Starts an upload whose pieces may arrive in any order, or starts it over.
pub fn begin_upload(id: &str) -> Result<(), String> {
    let path = part_path(&upload_id(id)?);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::File::create(&path).map(drop).map_err(|e| e.to_string())
}

/// One piece of an upload, written where it belongs. Pieces travel side by side
/// and one is sent again when the link drops under it, so a write never
/// truncates and writing the same piece twice leaves the same file.
pub fn write_piece(id: &str, offset: u64, bytes: &[u8]) -> Result<(), String> {
    use std::io::{Seek as _, Write as _};
    let path = part_path(&upload_id(id)?);
    if offset.saturating_add(bytes.len() as u64) > MAX_UPLOAD_BYTES {
        return Err("File is too large to upload".into());
    }
    // Never created here: a piece that outlives its upload must not start a new one.
    let mut file = match std::fs::OpenOptions::new().write(true).open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err("Upload was not started".into()),
        Err(error) => return Err(error.to_string()),
    };
    file.seek(std::io::SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())
}

/// Names a finished upload and returns its path. The caller says how big the
/// file is, so a piece still missing at the end is caught here. Asking again
/// after the answer was lost returns the same path.
pub fn finish_upload(id: &str, extension: &str, size: u64, name: Option<&str>) -> Result<String, String> {
    let id = upload_id(id)?;
    let part = part_path(&id);
    let done = arrived_path(&id, extension, name);
    let named = || done.to_string_lossy().into_owned();
    match std::fs::metadata(&part) {
        Ok(meta) if meta.len() != size => Err(format!("Upload is incomplete: {} of {size} bytes arrived", meta.len())),
        Ok(_) => {
            std::fs::create_dir_all(done.parent().unwrap_or(&done)).map_err(|e| e.to_string())?;
            std::fs::rename(&part, &done).map_err(|e| e.to_string())?;
            Ok(named())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => match std::fs::metadata(&done) {
            Ok(meta) if meta.len() == size => Ok(named()),
            _ => Err("Upload was not started".into()),
        },
        Err(error) => Err(error.to_string()),
    }
}

/// Lets go of an upload that will not finish. One already gone, or finished, is left as it is.
pub fn abort_upload(id: &str) -> Result<(), String> {
    match std::fs::remove_file(part_path(&upload_id(id)?)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// How long an upload may go without a piece before what arrived is dropped: a
/// window gives up on one within seconds of losing the link, and a machine that
/// slept through the night may still say so itself.
pub const PART_KEEP: std::time::Duration = std::time::Duration::from_secs(6 * 3600);

/// Deletes the uploads no piece arrived for in `older_than`, whose window never
/// said it gave up (it closed, or its link was down). Returns how many went.
pub fn sweep_uploads(older_than: std::time::Duration) -> usize {
    let Some(cutoff) = std::time::SystemTime::now().checked_sub(older_than) else { return 0 };
    let files = std::fs::read_dir(crate::paths::tmp("files")).into_iter().flatten().flatten();
    files
        .filter(|entry| entry.path().extension().is_some_and(|extension| extension == "part"))
        .filter(|entry| entry.metadata().and_then(|meta| meta.modified()).is_ok_and(|changed| changed < cutoff))
        .filter(|entry| std::fs::remove_file(entry.path()).is_ok())
        .count()
}

#[derive(Serialize, Clone, Debug)]
pub struct FileRangeBytes {
    pub size: u64,
    pub data: String,
}

/// A slice of a file, base64, and the whole file's size: how a big file leaves
/// this machine without ever being in memory at once.
pub fn read_range(path: &str, offset: u64, length: u64) -> Result<FileRangeBytes, String> {
    use std::io::{Read as _, Seek as _};
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    let want = length.min(MAX_RANGE_BYTES).min(size.saturating_sub(offset));
    file.seek(std::io::SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let mut buffer = vec![0u8; want as usize];
    file.read_exact(&mut buffer).map_err(|e| e.to_string())?;
    Ok(FileRangeBytes { size, data: base64::engine::general_purpose::STANDARD.encode(buffer) })
}

/// A pasted or dropped image saved next to a note. Parent folders are created;
/// an existing file is an error, so a name clash can never eat someone's image.
pub fn create_base64(path: &str, base64_contents: &str) -> Result<(), String> {
    use std::io::Write as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_contents.as_bytes())
        .map_err(|e| format!("File data is not valid base64: {e}"))?;
    if bytes.len() > MAX_TEMP_FILE_BYTES {
        return Err("File is too large".into());
    }
    if let Some(parent) = Path::new(path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())
}

fn safe_extension(extension: &str) -> String {
    let kept: String = extension.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
    if kept.is_empty() {
        "bin".into()
    } else {
        kept.to_ascii_lowercase()
    }
}

#[cfg(test)]
mod tests {
    use super::{image_mime, list, list_folder, load_inline_images, safe_extension, IGNORED_FOLDER_BUDGET};
    use crew_protocol::{AttachedFile, AttachedFileKind};

    #[test]
    fn extension_keeps_only_alphanumerics() {
        assert_eq!(safe_extension("png"), "png");
        assert_eq!(safe_extension("../../etc/passwd"), "etcpassw");
        assert_eq!(safe_extension(""), "bin");
    }

    #[test]
    fn chunks_land_in_order_and_range_reads_them_back() {
        use base64::Engine as _;
        let enc = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        let id = format!("t-{}", uuid::Uuid::new_v4());
        let path = super::write_chunk(&id, "psd", 0, &enc(b"hello ")).unwrap();
        assert!(super::write_chunk(&id, "psd", 99, &enc(b"x")).is_err());
        super::write_chunk(&id, "psd", 6, &enc(b"world")).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");
        let range = super::read_range(&path, 6, 100).unwrap();
        assert_eq!(range.size, 11);
        assert_eq!(range.data, enc(b"world"));
        let _ = std::fs::remove_file(&path);
    }

    fn upload() -> String {
        let id = format!("t-{}", uuid::Uuid::new_v4());
        super::begin_upload(&id).unwrap();
        id
    }

    #[test]
    fn pieces_land_in_any_order_and_twice() {
        let id = upload();
        super::write_piece(&id, 6, b"world").unwrap();
        super::write_piece(&id, 0, b"hello ").unwrap();
        super::write_piece(&id, 6, b"world").unwrap();
        super::write_piece(&id, 0, b"hello ").unwrap();
        let path = super::finish_upload(&id, "PSD", 11, None).unwrap();
        assert!(path.ends_with(&format!("{id}.psd")));
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");
        // The answer was lost and the window asks again.
        assert_eq!(super::finish_upload(&id, "psd", 11, None).unwrap(), path);
        assert_eq!(super::finish_upload(&id, "psd", 12, None).unwrap_err(), "Upload was not started");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn begin_starts_over() {
        let id = upload();
        super::write_piece(&id, 0, b"stale bytes").unwrap();
        super::begin_upload(&id).unwrap();
        super::write_piece(&id, 0, b"new").unwrap();
        let path = super::finish_upload(&id, "txt", 3, None).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn a_piece_needs_a_started_upload() {
        let id = format!("t-{}", uuid::Uuid::new_v4());
        assert_eq!(super::write_piece(&id, 0, b"x").unwrap_err(), "Upload was not started");
        assert!(!super::part_path(&id).exists());
        assert_eq!(super::finish_upload(&id, "bin", 1, None).unwrap_err(), "Upload was not started");
        assert_eq!(super::begin_upload("../..").unwrap_err(), "Upload needs an id");
    }

    #[test]
    fn finish_checks_the_size() {
        let id = upload();
        super::write_piece(&id, 0, b"abc").unwrap();
        assert_eq!(super::finish_upload(&id, "bin", 5, None).unwrap_err(), "Upload is incomplete: 3 of 5 bytes arrived");
        assert!(super::finish_upload(&id, "bin", 2, None).is_err());
        let path = super::finish_upload(&id, "bin", 3, None).unwrap();
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_empty_upload_is_a_file() {
        let id = upload();
        super::write_piece(&id, 0, b"").unwrap();
        let path = super::finish_upload(&id, "", 0, None).unwrap();
        assert!(path.ends_with(&format!("{id}.bin")));
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 0);
        let _ = std::fs::remove_file(&path);
        let id = upload();
        let path = super::finish_upload(&id, "txt", 0, None).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 0);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_upload_given_up_leaves_nothing_and_a_finished_one_stays() {
        let id = upload();
        super::write_piece(&id, 0, b"half").unwrap();
        super::abort_upload(&id).unwrap();
        assert!(!super::part_path(&id).exists());
        assert_eq!(super::write_piece(&id, 4, b"late").unwrap_err(), "Upload was not started");
        super::abort_upload(&id).unwrap();

        let id = upload();
        let path = super::finish_upload(&id, "txt", 0, None).unwrap();
        super::abort_upload(&id).unwrap();
        assert!(std::path::Path::new(&path).exists());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_upload_with_no_piece_in_hours_goes_and_one_under_way_stays() {
        let (idle, going) = (upload(), upload());
        let finished = super::finish_upload(&upload(), "txt", 0, None).unwrap();
        let hours_ago = std::time::SystemTime::now() - super::PART_KEEP - std::time::Duration::from_secs(60);
        for path in [super::part_path(&idle), std::path::PathBuf::from(&finished)] {
            std::fs::File::options().write(true).open(path).unwrap().set_modified(hours_ago).unwrap();
        }
        assert!(super::sweep_uploads(super::PART_KEEP) >= 1);
        assert!(!super::part_path(&idle).exists());
        assert!(super::part_path(&going).exists());
        assert!(std::path::Path::new(&finished).exists(), "only what never finished goes");
        let _ = std::fs::remove_file(super::part_path(&going));
        let _ = std::fs::remove_file(&finished);
    }

    /// A file sent with its name keeps it, in a folder of its own, and a name cannot lead out of there.
    #[test]
    fn an_upload_with_a_name_lands_under_it() {
        let id = uuid::Uuid::new_v4().to_string();
        super::begin_upload(&id).unwrap();
        super::write_piece(&id, 0, b"plan").unwrap();
        let path = super::finish_upload(&id, "md", 4, Some("../../Q3 plan.md")).unwrap();
        assert_eq!(std::path::Path::new(&path), crate::paths::tmp("files").join(&id).join("Q3 plan.md"));
        assert_eq!(super::finish_upload(&id, "md", 4, Some("../../Q3 plan.md")).unwrap(), path, "asked again");
        let pasted = super::write_temp("png", "aGk=", Some("image.png")).unwrap();
        assert!(pasted.ends_with("/image.png"), "{pasted}");
        assert_ne!(super::write_temp("png", "aGk=", Some("image.png")).unwrap(), pasted);
        assert!(super::write_temp("png", "aGk=", Some("..")).unwrap().ends_with(".png"));
    }

    #[test]
    fn an_upload_id_cannot_leave_the_dir() {
        let id = format!("../../t-{}/x", uuid::Uuid::new_v4());
        super::begin_upload(&id).unwrap();
        let part = super::part_path(&super::upload_id(&id).unwrap());
        assert_eq!(part.parent().unwrap(), crate::paths::tmp("files"));
        assert!(part.exists());
        super::write_piece(&id, 0, b"x").unwrap();
        let path = super::finish_upload(&id, "../sh", 1, None).unwrap();
        assert_eq!(std::path::Path::new(&path).parent().unwrap(), crate::paths::tmp("files"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn a_piece_past_the_bound_is_refused() {
        let id = upload();
        let error = "File is too large to upload";
        assert_eq!(super::write_piece(&id, super::MAX_UPLOAD_BYTES, b"x").unwrap_err(), error);
        assert_eq!(super::write_piece(&id, u64::MAX, b"x").unwrap_err(), error);
        super::write_piece(&id, super::MAX_UPLOAD_BYTES, b"").unwrap();
        let _ = std::fs::remove_file(super::part_path(&id));
    }

    #[test]
    fn image_mime_knows_inline_types() {
        assert_eq!(image_mime("shot.PNG"), Some("image/png"));
        assert_eq!(image_mime("notes.txt"), None);
    }

    #[test]
    fn load_inline_images_reads_bytes() {
        let dir = std::env::temp_dir().join(format!("crew-inline-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("pic.png");
        std::fs::write(&path, [0x89, 0x50, 0x4e, 0x47]).unwrap();
        let files = [AttachedFile {
            name: "pic.png".into(),
            path: path.to_string_lossy().into_owned(),
            kind: Some(AttachedFileKind::Image),
            size: None,
        }];
        let images = load_inline_images(&files);
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].media_type, "image/png");
        assert!(!images[0].data.is_empty());
    }

    fn scratch(files: &[&str]) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("crew-list-{}", uuid::Uuid::new_v4()));
        for file in files {
            let path = dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        dir
    }

    fn relatives(dir: &std::path::Path) -> Vec<String> {
        let mut found: Vec<String> = list(dir.to_str().unwrap()).unwrap().into_iter().map(|file| file.relative).collect();
        found.sort();
        found
    }

    #[test]
    fn walk_keeps_dot_entries_but_skips_heavy_folders() {
        let dir = scratch(&[".ai/plan.md", ".env.example", "src/main.rs", "node_modules/x/index.js", ".git/HEAD"]);
        assert_eq!(relatives(&dir), [".ai/plan.md", ".env.example", "src/main.rs"]);
    }

    fn git_init(dir: &std::path::Path) {
        let init = std::process::Command::new("git").arg("-C").arg(dir).arg("init").output().unwrap();
        assert!(init.status.success());
    }

    #[test]
    fn small_ignored_folders_are_listed_and_caches_are_not() {
        let dir = scratch(&[
            ".gitignore",
            ".ai/plan.md",
            ".ai/notes/a.md",
            ".ai/node_modules/x.js",
            ".env",
            "src/app.ts",
            "src/__pycache__/app.pyc",
            "node_modules/x/index.js",
        ]);
        let big = dir.join("generated");
        std::fs::create_dir_all(&big).unwrap();
        for index in 0..=IGNORED_FOLDER_BUDGET {
            std::fs::write(big.join(format!("{index}.json")), "").unwrap();
        }
        std::fs::write(dir.join(".gitignore"), ".ai/\n.env\ngenerated/\nnode_modules/\n__pycache__/\n").unwrap();
        git_init(&dir);
        assert_eq!(relatives(&dir), [".ai/notes/a.md", ".ai/plan.md", ".env", ".gitignore", "src/app.ts"]);
    }

    #[test]
    fn walk_outside_a_repo_lists_nested_repos_through_git() {
        let dir = scratch(&["api/.gitignore", "api/app.php", "api/storage/logs/a.log", "api/wt/copy.php", "web/src/index.ts"]);
        std::fs::write(dir.join("api/.gitignore"), "storage/\n").unwrap();
        git_init(&dir.join("api"));
        // A worktree or submodule: `.git` is a file pointing elsewhere.
        let separate = std::process::Command::new("git")
            .arg("init")
            .arg("--separate-git-dir")
            .arg(dir.with_extension("wt-git"))
            .arg(dir.join("api/wt"))
            .output()
            .unwrap();
        assert!(separate.status.success());
        assert_eq!(relatives(&dir), ["api/.gitignore", "api/app.php", "api/storage/logs/a.log", "web/src/index.ts"]);
    }

    /// A workspace's folder links the user's: their files are listed by the
    /// link, a repo's as git has them, and a link that leads back to the
    /// workspace, or is deeper in it, is not followed. What Crew keeps in the
    /// folder is listed only from inside it.
    #[test]
    fn the_folders_a_workspace_links_are_listed_through_their_links() {
        let dir = std::env::temp_dir().join(format!("crew-linked-{}", uuid::Uuid::new_v4()));
        let root = crate::paths::workspaces().join(format!("linked-{}", uuid::Uuid::new_v4()));
        let (repo, notes, tree) = (dir.join("shop"), dir.join("notes"), root.join(".crew/worktrees/idea/shop"));
        for made in [root.join("deep"), tree.clone(), repo.join("logs/deep"), notes.join("a")] {
            std::fs::create_dir_all(made).unwrap();
        }
        assert!(std::process::Command::new("git").arg("-C").arg(&repo).args(["init", "-q"]).status().unwrap().success());
        std::fs::write(repo.join(".gitignore"), "node_modules\n").unwrap();
        std::fs::write(repo.join("app.js"), "x").unwrap();
        std::fs::write(notes.join("a/plan.md"), "x").unwrap();
        std::fs::write(root.join("deep/own.md"), "x").unwrap();
        std::fs::write(tree.join("app.js"), "x").unwrap();
        for (target, link) in [
            (&repo, "shop"),
            (&notes, "notes"),
            (&crate::paths::workspaces(), "loop"),
            (&notes, "deep/elsewhere"),
            (&root.join("deep"), "again"),
        ] {
            std::os::unix::fs::symlink(target, root.join(link)).unwrap();
        }
        let listed = |at: &std::path::Path| {
            let mut found: Vec<String> = list(&at.to_string_lossy()).unwrap().into_iter().map(|file| file.relative).collect();
            found.sort();
            found
        };
        assert_eq!(listed(&root), ["deep/own.md", "notes/a/plan.md", "shop/.gitignore", "shop/app.js"]);
        let shown = |at: &std::path::Path| -> Vec<String> {
            let mut names: Vec<String> =
                list_folder(&at.to_string_lossy()).unwrap().into_iter().map(|entry| entry.name).collect();
            names.sort();
            names
        };
        assert_eq!(shown(&root), ["again", "deep", "loop", "notes", "shop"]);

        // A session in a worktree of it, or in Crew's own folder, sees what is there.
        assert_eq!(listed(&tree), ["app.js"]);
        assert_eq!(shown(&tree), ["app.js"]);
        assert_eq!(shown(&root.join(".crew")), ["worktrees"]);
        // A `.crew` of a folder that is no workspace's is the user's.
        std::fs::create_dir(notes.join(".crew")).unwrap();
        std::fs::write(notes.join(".crew/mine.md"), "x").unwrap();
        assert_eq!(listed(&notes), [".crew/mine.md", "a/plan.md"]);
        assert_eq!(shown(&notes), [".crew", "a"]);

        // Someone made a repository of the workspace's folder.
        assert!(std::process::Command::new("git").arg("-C").arg(&root).args(["init", "-q"]).status().unwrap().success());
        assert!(listed(&root).iter().all(|file| !file.starts_with(".crew/")));
        for made in [dir, root] {
            let _ = std::fs::remove_dir_all(made);
        }
    }

    #[test]
    fn nested_repos_inside_a_repo_are_listed() {
        let dir = scratch(&["README.md", "api/.gitignore", "api/app.php", "api/cache/big/a"]);
        std::fs::write(dir.join("api/.gitignore"), ".cache/\n").unwrap();
        std::fs::rename(dir.join("api/cache"), dir.join("api/.cache")).unwrap();
        git_init(&dir);
        git_init(&dir.join("api"));
        assert_eq!(relatives(&dir), ["README.md", "api/.gitignore", "api/app.php"]);
    }

    #[test]
    fn list_folder_puts_folders_first_and_marks_what_git_ignores() {
        let dir = scratch(&[".gitignore", "b.txt", "file10.md", "file2.md", "A/x", "logs/x.log", ".DS_Store"]);
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        git_init(&dir);
        let entries = list_folder(dir.to_str().unwrap()).unwrap();
        let shown: Vec<(&str, bool, bool)> =
            entries.iter().map(|entry| (entry.name.as_str(), entry.dir, entry.ignored)).collect();
        assert_eq!(
            shown,
            [
                ("A", true, false),
                ("logs", true, true),
                (".gitignore", false, false),
                ("b.txt", false, false),
                ("file2.md", false, false),
                ("file10.md", false, false),
            ]
        );
    }
}
