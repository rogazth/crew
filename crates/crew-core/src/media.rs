//! The images a tool brought back, as files a block can name. Providers hand
//! screenshots back inline, as base64 in the call's result; transcripts are
//! persisted and sent over the socket on every reconnect, so the bytes go to
//! disk once and the block keeps the path.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::SystemTime;

use base64::Engine as _;
use crew_protocol::{AttachedFile, AttachedFileKind};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

/// Bigger than any screenshot; a result this size is not one worth a tile.
const MAX_IMAGE_BYTES: usize = 32 * 1024 * 1024;

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Where saved images go: next to the database. Each lasts what every file
/// Crew holds does (`library::KEEP`), counted from the last time it was
/// shown. Set once, at startup.
pub fn set_dir(dir: PathBuf) {
    let _ = DIR.set(dir);
}

pub(crate) fn dir() -> PathBuf {
    DIR.get().cloned().unwrap_or_else(|| crate::paths::layout().data.join("media"))
}

/// The images in a result's content blocks, saved. Reads the shapes the
/// providers write: Claude's `{type: image, source: {data, media_type}}`,
/// MCP's `{type: image, data, mimeType}`, and Codex's rollout
/// `{type: input_image, image_url: "data:…"}`. `at` is when they were shown,
/// for a history read again; `None` is now.
pub fn images(content: Option<&Value>, at: Option<i64>) -> Vec<AttachedFile> {
    let Some(Value::Array(parts)) = content else {
        return Vec::new();
    };
    parts.iter().filter_map(Value::as_object).filter_map(|part| image(part, at)).collect()
}

fn image(part: &Map<String, Value>, at: Option<i64>) -> Option<AttachedFile> {
    let text = |row: &Map<String, Value>, key: &str| row.get(key).and_then(Value::as_str).map(str::to_string);
    match part.get("type").and_then(Value::as_str)? {
        "image" => {
            if let Some(source) = part.get("source").and_then(Value::as_object) {
                return save(&text(source, "media_type")?, &text(source, "data")?, at);
            }
            save(&text(part, "mimeType")?, &text(part, "data")?, at)
        }
        "input_image" => {
            let url = text(part, "image_url")?;
            let (head, data) = url.strip_prefix("data:")?.split_once(',')?;
            let mime = head.strip_suffix(";base64")?;
            save(mime, data, at)
        }
        _ => None,
    }
}

/// One image, named by its content: reading the same history again writes
/// nothing, and the row names the same file it did before.
///
/// The file's date is the last time the image was shown, which is what the
/// sweep goes by: `at` for a history read again, `None` for now. One shown
/// longer ago than files are kept is named and not written, or reading an old
/// history would bring back what had expired.
pub fn save(mime: &str, base64: &str, at: Option<i64>) -> Option<AttachedFile> {
    let extension = extension(mime)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(base64.trim()).ok()?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return None;
    }
    let hash: String = Sha256::digest(&bytes).iter().take(16).map(|byte| format!("{byte:02x}")).collect();
    let name = format!("image-{}.{extension}", &hash[..8]);
    let dir = dir();
    let path = dir.join(format!("{hash}.{extension}"));
    let shown = at.map_or_else(SystemTime::now, crate::library::time_of);
    if path.exists() {
        crate::library::date(&path, shown);
    } else if !crate::library::expired(shown, SystemTime::now()) {
        std::fs::create_dir_all(&dir).ok()?;
        // Written aside and moved in, so a reader never opens half an image.
        let partial = dir.join(format!("{hash}.{}.part", uuid::Uuid::new_v4()));
        std::fs::write(&partial, &bytes).ok()?;
        if std::fs::rename(&partial, &path).is_err() {
            let _ = std::fs::remove_file(&partial);
            if !path.exists() {
                return None;
            }
        }
        if at.is_some() {
            crate::library::date_as(&path, shown);
        }
    }
    Some(AttachedFile {
        name,
        path: path.to_string_lossy().into_owned(),
        kind: Some(AttachedFileKind::Image),
        size: Some(bytes.len() as u64),
    })
}

fn extension(mime: &str) -> Option<&'static str> {
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

/// A file already on disk, as a provider named it: a plain path or a
/// `file://` URL.
pub fn local(path: &str) -> Option<AttachedFile> {
    let path = file_path(path)?;
    let name = Path::new(&path).file_name()?.to_string_lossy().into_owned();
    let size = std::fs::metadata(&path).ok().map(|meta| meta.len());
    let kind = kind_of(&name);
    Some(AttachedFile { name, path, kind: Some(kind), size })
}

pub(crate) fn kind_of(name: &str) -> AttachedFileKind {
    if crate::files::image_mime(name).is_some() {
        AttachedFileKind::Image
    } else {
        AttachedFileKind::File
    }
}

fn file_path(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let Some(url) = raw.strip_prefix("file://") else {
        return (!raw.is_empty()).then(|| raw.to_string());
    };
    let path = url.strip_prefix("localhost").unwrap_or(url);
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = (bytes[at] == b'%')
            .then(|| bytes.get(at + 1..at + 3))
            .flatten()
            .and_then(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                at += 3;
            }
            None => {
                out.push(bytes[at]);
                at += 1;
            }
        }
    }
    String::from_utf8(out).ok().filter(|path| path.starts_with('/'))
}

/// The most one file sent to the user may weigh: a report, a recording or a
/// build, not a disk image. A copy is kept of each, so the cap is the disk's sake.
pub const MAX_SENT_BYTES: u64 = 100 * 1024 * 1024;

/// The most files one message carries.
pub const MAX_SENT_FILES: usize = 10;

/// A file an agent sends the user, copied now under `into`: the worktree it
/// was written in can be deleted, the machine it was made on can go off, and
/// the chat still opens it. What comes back is still aside (`partial`), for
/// the library to give it its place.
pub(crate) fn copy_sent(raw: &str, into: &Path) -> Result<Copied, String> {
    let layout = crate::paths::layout();
    // Crew's own files (the database, tokens, logs) are not anyone's to send;
    // what the user attached, what tools saw and what they work in are.
    let mut open =
        vec![dir(), crate::paths::tmp("files"), layout.work.clone(), layout.workspaces.clone(), layout.home_folder.clone()];
    open.retain(|path| path.starts_with(&layout.data));
    copy_after(raw, into, &layout.data, &open, MAX_SENT_BYTES, || {})
}

/// Where the files sent from a workspace with no folder of its own here go.
pub(crate) fn sent_dir() -> PathBuf {
    dir().join("files")
}

/// A file copied whole beside where it will stay, under a name nothing reads.
pub(crate) struct Copied {
    pub partial: PathBuf,
    /// The name it was sent under, clean of what a file's cannot hold.
    pub name: String,
    pub hash: String,
    pub size: u64,
    /// Where the original really is, every link followed.
    pub real: PathBuf,
}

/// `copy_sent`, with what happens between the check of the path and its opening: nothing, outside a test.
fn copy_after(
    raw: &str,
    into: &Path,
    private: &Path,
    open: &[PathBuf],
    max: u64,
    before_open: impl FnOnce(),
) -> Result<Copied, String> {
    use std::io::{Read as _, Write as _};
    let given = file_path(raw)
        .filter(|path| path.starts_with('/'))
        .ok_or_else(|| format!("{raw}: not an absolute path. Give the file's full path on this machine."))?;
    let given = Path::new(&given);
    let name = sent_name(given).ok_or_else(|| format!("{}: not a file's path.", given.display()))?;
    // Where it really is, every link followed: a link is judged by what it points to.
    let real = std::fs::canonicalize(given).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("{}: no such file.", given.display()),
        _ => format!("{}: {e}", given.display()),
    })?;
    let sendable = |real: &Path| {
        let real_dir = |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if real.starts_with(real_dir(private)) && !open.iter().any(|path| real.starts_with(real_dir(path))) {
            return Err(format!("{}: Crew's own files are not sent.", given.display()));
        }
        Ok(())
    };
    sendable(&real)?;
    before_open();
    // Opened where it really is, refusing a link swapped in since. Non-blocking,
    // so a pipe cannot hang the call.
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut file = options.open(&real).map_err(|e| format!("{}: {e}", given.display()))?;
    // Any folder on the way can be swapped for a link too, which the open
    // follows: what counts is where the file it opened is.
    sendable(&opened_path(&file).map_err(|e| format!("{}: {e}", given.display()))?)?;
    let meta = file.metadata().map_err(|e| format!("{}: {e}", given.display()))?;
    if meta.is_dir() {
        return Err(format!("{}: a folder. Send the files in it, or zip it first.", given.display()));
    }
    if !meta.is_file() {
        return Err(format!("{}: not a regular file.", given.display()));
    }
    let too_big = || {
        format!(
            "{}: {} is more than the {} a file sent to the user may be.",
            given.display(),
            megabytes(meta.len()),
            megabytes(max)
        )
    };
    if meta.len() > max {
        return Err(too_big());
    }
    std::fs::create_dir_all(into).map_err(|e| format!("Could not keep {}: {e}", given.display()))?;
    // Copied aside while it is hashed, and moved in once whole: a reader never opens half a file.
    let partial = into.join(format!(".{}.part", uuid::Uuid::new_v4()));
    let copied = (|| -> Result<(String, u64), String> {
        let mut out = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 256 * 1024];
        let mut size = 0u64;
        loop {
            let read = match file.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => read,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e.to_string()),
            };
            size += read as u64;
            // A file still being written can outgrow what its size said.
            if size > max {
                return Err(too_big());
            }
            hasher.update(&buffer[..read]);
            out.write_all(&buffer[..read]).map_err(|e| e.to_string())?;
        }
        out.sync_all().map_err(|e| e.to_string())?;
        Ok((hasher.finalize().iter().take(16).map(|byte| format!("{byte:02x}")).collect(), size))
    })();
    let (hash, size) = match copied {
        Ok(done) => done,
        Err(why) => {
            let _ = std::fs::remove_file(&partial);
            return Err(if why.starts_with(&given.display().to_string()) {
                why
            } else {
                format!("Could not copy {}: {why}", given.display())
            });
        }
    };
    Ok(Copied { partial, name, hash, size, real })
}

/// Where an open file is on disk, asked of the file itself: no path is walked
/// again, so nothing swapped since it was opened changes the answer.
#[cfg(target_os = "macos")]
fn opened_path(file: &std::fs::File) -> std::io::Result<PathBuf> {
    use std::os::fd::AsRawFd as _;
    use std::os::unix::ffi::OsStrExt as _;
    let mut buffer = [0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes at most PATH_MAX bytes, ended by a zero.
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) } == -1 {
        return Err(std::io::Error::last_os_error());
    }
    let end = buffer.iter().position(|byte| *byte == 0).unwrap_or(buffer.len());
    Ok(PathBuf::from(std::ffi::OsStr::from_bytes(&buffer[..end])))
}

#[cfg(target_os = "linux")]
fn opened_path(file: &std::fs::File) -> std::io::Result<PathBuf> {
    use std::os::fd::AsRawFd as _;
    std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))
}

/// Marks that turn the direction of the text after them: `invoice[RLO]fdp.exe`
/// reads as `invoiceexe.pdf`. No name needs one.
fn turns_text(c: char) -> bool {
    matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// The name a sent file keeps: its own, without what a file name cannot hold
/// or what hides its extension, and short enough for any disk.
pub(crate) fn sent_name(path: &Path) -> Option<String> {
    let raw = path.file_name()?.to_string_lossy();
    let clean: String =
        raw.chars().filter(|c| !turns_text(*c)).map(|c| if c.is_control() || c == '/' || c == '\\' { '_' } else { c }).collect();
    let clean = clean.trim().to_string();
    if clean.is_empty() || clean == "." || clean == ".." {
        return None;
    }
    const MOST: usize = 180;
    if clean.len() <= MOST {
        return Some(clean);
    }
    let (stem, ext) = match clean.rfind('.') {
        Some(dot) if dot > 0 && clean.len() - dot <= 16 => (&clean[..dot], &clean[dot..]),
        _ => (clean.as_str(), ""),
    };
    let mut cut = MOST - ext.len();
    while !stem.is_char_boundary(cut) {
        cut -= 1;
    }
    Some(format!("{}{ext}", &stem[..cut]))
}

pub(crate) fn megabytes(bytes: u64) -> String {
    let mb = bytes as f64 / (1024.0 * 1024.0);
    if mb >= 10.0 {
        format!("{mb:.0} MB")
    } else {
        format!("{mb:.1} MB")
    }
}

/// A 1×1 PNG, for the tests of whatever reads one.
#[cfg(test)]
pub(crate) const TEST_PNG: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const PNG: &str = TEST_PNG;

    fn keep_in(raw: &str, into: &Path, private: &Path, open: &[PathBuf], max: u64) -> Result<AttachedFile, String> {
        keep_after(raw, into, private, open, max, || {})
    }

    fn keep_after(
        raw: &str,
        into: &Path,
        private: &Path,
        open: &[PathBuf],
        max: u64,
        before_open: impl FnOnce(),
    ) -> Result<AttachedFile, String> {
        let copied = copy_after(raw, into, private, open, max, before_open)?;
        // Given its place as the library does with no folder of the workspace's.
        let path = into.join(&copied.hash).join(&copied.name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::rename(&copied.partial, &path).unwrap();
        let kind = Some(kind_of(&copied.name));
        Ok(AttachedFile { path: path.to_string_lossy().into_owned(), name: copied.name, kind, size: Some(copied.size) })
    }

    #[test]
    fn reads_every_providers_image_block_and_names_it_by_content() {
        let content = json!([
            { "type": "text", "text": "Took a screenshot" },
            { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": PNG } },
            { "type": "image", "mimeType": "image/png", "data": PNG },
            { "type": "input_image", "image_url": format!("data:image/png;base64,{PNG}") },
        ]);
        let files = images(Some(&content), None);
        assert_eq!(files.len(), 3);
        // The same bytes are the same file, however they came.
        assert!(files.iter().all(|file| file.path == files[0].path));
        assert_eq!(files[0].kind, Some(AttachedFileKind::Image));
        assert!(files[0].name.starts_with("image-") && files[0].name.ends_with(".png"));
        assert_eq!(std::fs::read(&files[0].path).unwrap().len() as u64, files[0].size.unwrap());
    }

    #[test]
    fn what_is_not_an_image_is_left_alone() {
        let content = json!([
            { "type": "text", "text": "hi" },
            { "type": "image", "mimeType": "application/pdf", "data": PNG },
            { "type": "image", "mimeType": "image/png", "data": "not base64!" },
        ]);
        assert!(images(Some(&content), None).is_empty());
        assert!(images(Some(&json!("plain text")), None).is_empty());
    }

    #[test]
    fn a_file_url_reads_as_its_path() {
        let file = local("file:///tmp/My%20Shot.png").unwrap();
        assert_eq!(file.path, "/tmp/My Shot.png");
        assert_eq!(file.name, "My Shot.png");
        assert_eq!(file.kind, Some(AttachedFileKind::Image));
        assert_eq!(local("/tmp/notes.md").unwrap().kind, Some(AttachedFileKind::File));
        assert!(local("").is_none());
    }

    /// A folder of its own for one test, gone when it ends.
    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let dir = crate::test_dir::root().join(format!("crew-media-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_sent_file_is_copied_under_its_name_and_outlives_the_original() {
        let tmp = Scratch::new();
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        let source = work.join("report.pdf");
        std::fs::write(&source, b"%PDF-1.4 hello").unwrap();
        let store = tmp.path().join("data/media/files");
        let data = tmp.path().join("data");
        let file = keep_in(source.to_str().unwrap(), &store, &data, &[], 1024).unwrap();
        assert_eq!(file.name, "report.pdf");
        assert_eq!(file.kind, Some(AttachedFileKind::File));
        assert_eq!(file.size, Some(14));
        assert!(file.path.starts_with(store.to_str().unwrap()) && file.path.ends_with("/report.pdf"));
        std::fs::remove_dir_all(&work).unwrap();
        assert_eq!(std::fs::read(&file.path).unwrap(), b"%PDF-1.4 hello");
        // Sending the same bytes again writes nothing new; nothing half-written is left behind.
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(&source, b"%PDF-1.4 hello").unwrap();
        assert_eq!(keep_in(source.to_str().unwrap(), &store, &data, &[], 1024).unwrap().path, file.path);
        let parts =
            std::fs::read_dir(&store).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".part")).count();
        assert_eq!(parts, 0);
        let image = work.join("chart.PNG");
        std::fs::write(&image, base64::engine::general_purpose::STANDARD.decode(PNG).unwrap()).unwrap();
        assert_eq!(
            keep_in(&format!("file://{}", image.display()), &store, &data, &[], 1024).unwrap().kind,
            Some(AttachedFileKind::Image)
        );
    }

    #[test]
    fn what_is_not_a_regular_file_of_the_users_is_refused() {
        let tmp = Scratch::new();
        let data = tmp.path().join("data");
        let store = data.join("media/files");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        let keep = |path: &str| keep_in(path, &store, &data, &[data.join("work")], 64);
        assert!(keep("notes.md").unwrap_err().contains("not an absolute path"));
        assert!(keep(work.join("gone.txt").to_str().unwrap()).unwrap_err().contains("no such file"));
        assert!(keep(work.to_str().unwrap()).unwrap_err().contains("a folder"));
        let big = work.join("big.bin");
        std::fs::write(&big, vec![0u8; 65]).unwrap();
        assert!(keep(big.to_str().unwrap()).unwrap_err().contains("more than"));
        // Crew's own files are not sent, even through a link from outside; what it holds for the user is.
        std::fs::create_dir_all(data.join("work")).unwrap();
        std::fs::write(data.join("crew.db"), b"secret").unwrap();
        std::fs::write(data.join("work/plan.md"), b"plan").unwrap();
        assert!(keep(data.join("crew.db").to_str().unwrap()).unwrap_err().contains("Crew's own"));
        let link = work.join("db-link");
        std::os::unix::fs::symlink(data.join("crew.db"), &link).unwrap();
        assert!(keep(link.to_str().unwrap()).unwrap_err().contains("Crew's own"));
        assert!(keep(data.join("work/plan.md").to_str().unwrap()).is_ok());
        // A link to a file of the user's is sent as that file, under the link's name.
        let target = work.join("real.txt");
        std::fs::write(&target, b"ok").unwrap();
        let named = work.join("named.txt");
        std::os::unix::fs::symlink(&target, &named).unwrap();
        assert_eq!(keep(named.to_str().unwrap()).unwrap().name, "named.txt");
        // A pipe is not a file, and does not hang the call.
        let fifo = work.join("pipe");
        let c = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        assert!(keep(fifo.to_str().unwrap()).unwrap_err().contains("not a regular file"));
    }

    /// The file is judged where it was opened: a folder on its path swapped for
    /// a link to Crew's own, after the check, sends nothing.
    #[test]
    fn a_folder_swapped_for_a_link_does_not_reach_crews_own_files() {
        let tmp = Scratch::new();
        let data = tmp.path().join("data");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(data.join("crew.db"), b"secret").unwrap();
        std::fs::write(work.join("crew.db"), b"mine").unwrap();
        let store = tmp.path().join("kept");
        let swap = || {
            std::fs::rename(&work, tmp.path().join("aside")).unwrap();
            std::os::unix::fs::symlink(&data, &work).unwrap();
        };
        let sent = keep_after(work.join("crew.db").to_str().unwrap(), &store, &data, &[], 1024, swap);
        assert!(sent.unwrap_err().contains("Crew's own"));
        assert!(!store.exists(), "nothing was copied");
    }

    #[test]
    fn a_name_cannot_hide_its_extension() {
        assert_eq!(sent_name(Path::new("/tmp/invoice\u{202E}fdp.exe")).unwrap(), "invoicefdp.exe");
        assert_eq!(sent_name(Path::new("/tmp/\u{2066}a\u{2069}\u{202A}b\u{202C}.txt")).unwrap(), "ab.txt");
        assert_eq!(sent_name(Path::new("/tmp/a\u{7}\u{9b}b.txt")).unwrap(), "a__b.txt");
        assert!(sent_name(Path::new("/tmp/\u{202E}")).is_none());
    }

    #[test]
    fn a_long_name_is_cut_keeping_its_extension() {
        let long = format!("/tmp/{}.pdf", "é".repeat(150));
        let name = sent_name(Path::new(&long)).unwrap();
        assert!(name.len() <= 180 && name.ends_with(".pdf"), "{name}");
        assert_eq!(sent_name(Path::new("/tmp/a\nb.txt")).unwrap(), "a_b.txt");
        assert!(sent_name(Path::new("/")).is_none());
    }
}
