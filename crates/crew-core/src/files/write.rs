//! Writing a text over a file without ever losing the one it had.

use std::fs::{File, Metadata, OpenOptions, Permissions};
use std::io::{Error, ErrorKind, Read as _, Result as Io, Seek as _, SeekFrom, Write as _};
use std::os::unix::fs::{MetadataExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crew_protocol::WroteText;

/// As many as the system follows.
const MAX_LINKS: usize = 40;

/// Writes `contents` whole, or fails with the file as it was: it goes to a new
/// file beside it, which then takes its place with its mode, its owner and its
/// attributes. A link stays, and what it leads to is written.
///
/// Written over where it is, and put back if that fails, are a file with other
/// names (hard links, which would keep the old text) and one that can't be
/// replaced as it is: its folder is not ours to write in, or its owner is
/// another. Only then can a crash half way leave a mix.
///
/// `expect` is the stamp of the text it has to have, or empty for no file.
pub fn write_text(path: &str, contents: &str, expect: Option<&str>) -> Result<WroteText, String> {
    write(Path::new(path), contents.as_bytes(), expect).map(|wrote| WroteText { conflict: !wrote }).map_err(|e| e.to_string())
}

fn write(path: &Path, text: &[u8], expect: Option<&str>) -> Io<bool> {
    let path = &led_to(path)?;
    let held = match std::fs::metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e),
        Ok(meta) if meta.is_dir() => return Err(Error::from_raw_os_error(libc::EISDIR)),
        // A pipe or a device has no text to keep, and may hold whoever opens it forever.
        Ok(meta) if !meta.is_file() => return Err(Error::other("This is not a regular file, so nothing can be saved in it")),
        // Opened though it may be replaced: one that is read-only is not to be written.
        Ok(meta) => Some((OpenOptions::new().write(true).open(path)?, meta)),
    };
    if !is_expected(path, expect)? {
        return Ok(false);
    }
    if held.as_ref().is_none_or(|(_, meta)| meta.nlink() == 1) {
        match replace(path, text, held.as_ref().map(|(_, meta)| meta), expect) {
            // A new file that can't be made has nowhere else to go.
            Err(Stopped::Cant(_)) if held.is_some() => {}
            Err(Stopped::Cant(e) | Stopped::Failed(e)) => return Err(e),
            Ok(wrote) => return Ok(wrote),
        }
        if !is_expected(path, expect)? {
            return Ok(false);
        }
    }
    write_over(&mut held.expect("a file that is there").0, path, text)?;
    Ok(true)
}

/// Where a link leads, also when nothing is there yet.
fn led_to(path: &Path) -> Io<PathBuf> {
    let mut path = path.to_path_buf();
    for _ in 0..MAX_LINKS {
        match std::fs::read_link(&path) {
            Ok(to) => path = path.parent().map_or(to.clone(), |folder| folder.join(&to)),
            Err(_) => return Ok(path),
        }
    }
    Err(Error::from_raw_os_error(libc::ELOOP))
}

enum Stopped {
    /// It can't be replaced and stay what it is; written over, it may.
    Cant(Error),
    Failed(Error),
}

fn sort(e: Error) -> Stopped {
    match e.kind() {
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem | ErrorKind::Unsupported => Stopped::Cant(e),
        _ => Stopped::Failed(e),
    }
}

/// Deleted unless it took the file's place.
struct Beside(PathBuf);
impl Drop for Beside {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// How old a new file left beside has to be before it is taken for one whose
/// save will never end. Nothing tells for sure that its crewd is gone: it may
/// run on another machine that shares the folder.
const LEFT: Duration = Duration::from_secs(24 * 60 * 60);

/// Deletes what a crewd that was killed as it saved left in the folder.
fn sweep(folder: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let id = name.to_str().and_then(|name| name.strip_prefix(".crew-")?.strip_suffix(".tmp"));
        if id.is_none_or(|id| uuid::Uuid::try_parse(id).is_err()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        // When it was last changed in any way: a copy may keep the text's own time, and never this one.
        let changed = UNIX_EPOCH + Duration::from_secs(meta.ctime().max(0) as u64);
        if meta.is_file() && now.duration_since(changed).is_ok_and(|age| age > LEFT) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn replace(path: &Path, text: &[u8], meta: Option<&Metadata>, expect: Option<&str>) -> Result<bool, Stopped> {
    let folder = path.parent().filter(|folder| !folder.as_os_str().is_empty()).unwrap_or(Path::new("."));
    sweep(folder, SystemTime::now());
    let beside = Beside(folder.join(format!(".crew-{}.tmp", uuid::Uuid::new_v4())));
    let mut file = match meta {
        None => OpenOptions::new().write(true).create_new(true).open(&beside.0).map_err(sort)?,
        Some(meta) => like(path, &beside.0, meta)?,
    };
    file.write_all(text).and_then(|()| file.sync_all()).map_err(Stopped::Failed)?;
    drop(file);
    // As late as can be: whoever wrote meanwhile is not written over.
    if !is_expected(path, expect).map_err(Stopped::Failed)? {
        return Ok(false);
    }
    // One that is mounted by itself, or another's in a shared folder, can't be replaced.
    std::fs::rename(&beside.0, path).map_err(Stopped::Cant)?;
    let _ = File::open(folder).and_then(|folder| folder.sync_all());
    Ok(true)
}

/// An empty file that is as `path` in all but its text.
fn like(path: &Path, beside: &Path, meta: &Metadata) -> Result<File, Stopped> {
    // On a Mac this copies its attributes and its access list too.
    std::fs::copy(path, beside).map_err(sort)?;
    let file = OpenOptions::new().write(true).truncate(true).open(beside).map_err(sort)?;
    let made = file.metadata().map_err(sort)?;
    if (made.uid(), made.gid()) != (meta.uid(), meta.gid()) {
        std::os::unix::fs::fchown(&file, Some(meta.uid()), Some(meta.gid())).map_err(Stopped::Cant)?;
    }
    #[cfg(target_os = "linux")]
    copy_attributes(path, &file).map_err(Stopped::Cant)?;
    file.set_permissions(Permissions::from_mode(meta.mode() & 0o7777)).map_err(Stopped::Cant)?;
    Ok(file)
}

/// The extended attributes, the access list among them.
#[cfg(target_os = "linux")]
fn copy_attributes(from: &Path, to: &File) -> Io<()> {
    use std::os::fd::AsRawFd as _;
    /// Asks how long the answer is, and then for it.
    fn read(ask: impl Fn(*mut libc::c_void, usize) -> libc::ssize_t) -> Io<Vec<u8>> {
        let long = ask(std::ptr::null_mut(), 0);
        if long < 0 {
            return Err(Error::last_os_error());
        }
        let mut bytes = vec![0u8; long as usize];
        if long == 0 {
            return Ok(bytes);
        }
        let got = ask(bytes.as_mut_ptr().cast(), bytes.len());
        if got < 0 {
            return Err(Error::last_os_error());
        }
        bytes.truncate(got as usize);
        Ok(bytes)
    }
    let from = File::open(from)?;
    // SAFETY: both files are open, and each buffer is as long as is said.
    let names = match read(|at, size| unsafe { libc::flistxattr(from.as_raw_fd(), at.cast(), size) }) {
        Err(e) if e.raw_os_error() == Some(libc::EOPNOTSUPP) => return Ok(()),
        names => names?,
    };
    let have = |file: &File, name: &std::ffi::CStr| {
        read(|at, size| unsafe { libc::fgetxattr(file.as_raw_fd(), name.as_ptr(), at, size) })
    };
    for name in names.split_inclusive(|byte| *byte == 0) {
        let name = std::ffi::CStr::from_bytes_with_nul(name).map_err(Error::other)?;
        let value = have(&from, name)?;
        // The system gives some to every new file.
        if have(to, name).is_ok_and(|given| given == value) {
            continue;
        }
        if unsafe { libc::fsetxattr(to.as_raw_fd(), name.as_ptr(), value.as_ptr().cast(), value.len(), 0) } != 0 {
            return Err(Error::last_os_error());
        }
    }
    Ok(())
}

/// Writes over the file where it is, and puts back what it had if that fails: its room on the disk is still its own, since it is not emptied first.
fn write_over(file: &mut File, path: &Path, text: &[u8]) -> Io<()> {
    let had = std::fs::read(path)?;
    let fill = |file: &mut File, bytes: &[u8]| {
        file.seek(SeekFrom::Start(0))?;
        file.write_all(bytes)?;
        file.set_len(bytes.len() as u64)?;
        file.sync_all()
    };
    fill(file, text).or_else(|failure| {
        fill(file, &had).map_err(|e| Error::other(format!("{failure}, and what the file had could not be put back: {e}")))?;
        Err(failure)
    })
}

fn is_expected(path: &Path, expect: Option<&str>) -> Io<bool> {
    let Some(expect) = expect else { return Ok(true) };
    let mut bytes = Vec::new();
    match File::open(path).and_then(|mut file| file.read_to_end(&mut bytes)) {
        Ok(_) => Ok(std::str::from_utf8(&bytes).is_ok_and(|text| stamp_of(text) == expect)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(expect.is_empty()),
        Err(e) => Err(e),
    }
}

/// `stampOf` in `src/lib/fileText.ts`: the window keeps this of a text, and not the text. The two are tested against the same stamps.
fn stamp_of(text: &str) -> String {
    let (mut a, mut b) = (0xdeadbeef_u32, 0x41c6ce57_u32);
    let mut length = 0u64;
    for letter in text.encode_utf16() {
        a = (a ^ u32::from(letter)).wrapping_mul(2654435761);
        b = (b ^ u32::from(letter)).wrapping_mul(1597334677);
        length += 1;
    }
    a = (a ^ (a >> 16)).wrapping_mul(2246822507) ^ (b ^ (b >> 13)).wrapping_mul(3266489909);
    b = (b ^ (b >> 16)).wrapping_mul(2246822507) ^ (a ^ (a >> 13)).wrapping_mul(3266489909);
    let mut left = (u64::from(b & 0x1f_ffff) << 32) + u64::from(a);
    let mut digits = Vec::new();
    while left > 0 || digits.is_empty() {
        digits.push(char::from_digit((left % 36) as u32, 36).expect("a digit"));
        left /= 36;
    }
    format!("{length}:{}", digits.iter().rev().collect::<String>())
}

#[cfg(test)]
mod tests;
