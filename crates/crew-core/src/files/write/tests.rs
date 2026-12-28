use super::{stamp_of, write_text};
use std::ffi::CString;
use std::fs;
use std::os::unix::ffi::OsStrExt as _;
use std::os::unix::fs::{symlink, MetadataExt as _, PermissionsExt as _};
use std::os::unix::process::CommandExt as _;
use std::path::{Path, PathBuf};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let dir = crate::test_dir::root().join(format!("crew-write-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn file(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        fs::write(&path, text).unwrap();
        path
    }
    fn names(&self) -> Vec<String> {
        let mut names: Vec<_> =
            fs::read_dir(&self.0).unwrap().map(|entry| entry.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn save(path: &Path, text: &str) -> Result<(), String> {
    write_text(path.to_str().unwrap(), text, None).map(|wrote| assert!(!wrote.conflict))
}
fn mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}
fn is_root() -> bool {
    unsafe { libc::geteuid() == 0 }
}

#[test]
fn stamps_a_text_as_the_window_does() {
    // The same ones as in src/lib/fileText.test.ts.
    assert_eq!(stamp_of(""), "0:wvjl67o803");
    assert_eq!(stamp_of("one\n"), "4:19f4hnpm07j");
    assert_eq!(stamp_of("\u{feff}é 世界 😀\r\n"), "10:1yiblti47xb");
    assert_eq!(stamp_of(&"x".repeat(5000)), "5000:ymivxkut0y");
}

#[test]
fn another_file_takes_its_place_with_its_mode_and_leaves_nothing_beside_it() {
    let dir = Folder::new();
    let path = dir.file("run.sh", "a longer old text\n");
    mode(&path, 0o751);
    let before = fs::metadata(&path).unwrap();
    // Whoever has it open reads the old one to its end.
    let mut open = fs::File::open(&path).unwrap();
    save(&path, "new\n").unwrap();
    let after = fs::metadata(&path).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "new\n");
    assert_ne!(after.ino(), before.ino());
    assert_eq!((after.mode(), after.uid(), after.gid()), (before.mode(), before.uid(), before.gid()));
    let mut old = String::new();
    std::io::Read::read_to_string(&mut open, &mut old).unwrap();
    assert_eq!(old, "a longer old text\n");
    save(&dir.0.join("made.txt"), "made").unwrap();
    assert_eq!(dir.names(), ["made.txt", "run.sh"]);
}

#[cfg(target_os = "linux")]
#[test]
fn its_attributes_go_with_it() {
    let dir = Folder::new();
    let path = dir.file("a.txt", "one");
    let at = CString::new(path.as_os_str().as_bytes()).unwrap();
    let set = unsafe { libc::setxattr(at.as_ptr(), c"user.crew".as_ptr(), c"kept".as_ptr().cast(), 4, 0) };
    if set != 0 {
        return; // This disk has none.
    }
    save(&path, "two").unwrap();
    let mut value = [0u8; 16];
    let got = unsafe { libc::getxattr(at.as_ptr(), c"user.crew".as_ptr(), value.as_mut_ptr().cast(), value.len()) };
    assert_eq!(&value[..got.max(0) as usize], b"kept");
}

#[test]
fn a_link_stays_and_what_it_leads_to_is_written() {
    let dir = Folder::new();
    fs::create_dir(dir.0.join("in")).unwrap();
    let real = dir.file("in/real.txt", "one");
    symlink("in/real.txt", dir.0.join("link")).unwrap();
    symlink("link", dir.0.join("again")).unwrap();
    symlink("in/none.txt", dir.0.join("empty")).unwrap();
    symlink("round", dir.0.join("round")).unwrap();
    save(&dir.0.join("again"), "two").unwrap();
    assert_eq!(fs::read_to_string(&real).unwrap(), "two");
    save(&dir.0.join("empty"), "made").unwrap();
    assert_eq!(fs::read_to_string(dir.0.join("in/none.txt")).unwrap(), "made");
    for name in ["link", "again", "empty"] {
        assert!(fs::symlink_metadata(dir.0.join(name)).unwrap().is_symlink(), "{name}");
    }
    assert!(save(&dir.0.join("round"), "x").is_err());
}

#[test]
fn a_file_with_two_names_is_still_one() {
    let dir = Folder::new();
    let one = dir.file("one", "a longer old text");
    let two = dir.0.join("two");
    fs::hard_link(&one, &two).unwrap();
    save(&one, "new").unwrap();
    assert_eq!(fs::read_to_string(&two).unwrap(), "new");
    assert_eq!(fs::metadata(&one).unwrap().nlink(), 2);
}

#[test]
fn what_is_read_only_is_not_written_and_a_closed_folder_does_not_stop_a_file_that_can_be() {
    if is_root() {
        return;
    }
    let dir = Folder::new();
    let locked = dir.file("locked", "one");
    mode(&locked, 0o444);
    assert!(save(&locked, "two").unwrap_err().contains("os error 13"));
    let open = dir.file("open", "a longer old text");
    mode(&dir.0, 0o555);
    save(&open, "two").unwrap();
    assert!(save(&dir.0.join("new"), "x").unwrap_err().contains("os error 13"));
    assert_eq!(fs::read_to_string(&locked).unwrap(), "one");
    assert_eq!(fs::read_to_string(&open).unwrap(), "two");
}

#[test]
fn a_pipe_or_a_folder_is_refused_and_nobody_waits_for_it() {
    let dir = Folder::new();
    let pipe = dir.0.join("pipe");
    let at = CString::new(pipe.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(at.as_ptr(), 0o600) }, 0);
    assert!(save(&pipe, "x").unwrap_err().contains("not a regular file"));
    assert!(save(&dir.0, "x").unwrap_err().contains("os error 21"));
}

#[test]
fn only_what_is_expected_is_written_over() {
    let dir = Folder::new();
    let path = dir.file("a.txt", "one");
    let twin = dir.file("b.txt", "one");
    fs::hard_link(&twin, dir.0.join("b2.txt")).unwrap();
    let made = dir.0.join("made.txt");
    let ask = |path: &Path, text: &str, expect: &str| write_text(path.to_str().unwrap(), text, Some(expect)).unwrap().conflict;
    for path in [&path, &twin] {
        assert!(!ask(path, "two", &stamp_of("one")));
        assert!(ask(path, "three", &stamp_of("one")));
        assert!(ask(path, "three", ""));
        assert_eq!(fs::read_to_string(path).unwrap(), "two");
    }
    assert!(ask(&made, "x", &stamp_of("one")), "it is gone");
    assert!(!made.exists());
    assert!(!ask(&made, "x", ""));
    fs::write(&path, [0xff, 0xfe]).unwrap();
    assert!(ask(&path, "x", &stamp_of("two")), "it is not text any more");
    assert_eq!(dir.names(), ["a.txt", "b.txt", "b2.txt", "made.txt"]);
}

const FULL: &str = "CREW_WRITE_FULL";

/// A process that may not make a file longer than 4 KB stands for a full disk.
#[test]
fn a_save_that_fails_half_way_leaves_the_old_text() {
    let dir = Folder::new();
    if let Ok(path) = std::env::var(FULL) {
        let failure = save(Path::new(&path), &"new ".repeat(4000)).unwrap_err();
        assert!(failure.contains("os error 27"), "{failure}");
        return;
    }
    let old = "old ".repeat(500);
    let alone = dir.file("alone", &old);
    let twin = dir.file("twin", &old);
    fs::hard_link(&twin, dir.0.join("twin2")).unwrap();
    for path in [&alone, &twin] {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        child.args(["--exact", "files::write::tests::a_save_that_fails_half_way_leaves_the_old_text"]).env(FULL, path);
        unsafe {
            child.pre_exec(|| {
                libc::signal(libc::SIGXFSZ, libc::SIG_IGN);
                let limit = libc::rlimit { rlim_cur: 4096, rlim_max: 4096 };
                if libc::setrlimit(libc::RLIMIT_FSIZE, &limit) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let ran = child.output().unwrap();
        let said = String::from_utf8_lossy(&ran.stdout);
        assert!(ran.status.success() && said.contains("1 passed"), "{said}");
        assert_eq!(fs::read_to_string(path).unwrap(), old);
    }
    assert_eq!(dir.names(), ["alone", "twin", "twin2"]);
}

#[test]
fn a_save_takes_away_what_one_that_never_ended_left_long_ago() {
    let folder = Folder::new();
    let file = folder.file("a.txt", "old");
    let left = format!(".crew-{}.tmp", uuid::Uuid::new_v4());
    folder.file(&left, "half");
    folder.file(".crew-notes.tmp", "a person's");
    // One just made may be a save on its way: another crewd's, or another machine's.
    save(&file, "new").unwrap();
    let mut both = [".crew-notes.tmp".to_string(), left.clone(), "a.txt".to_string()];
    both.sort();
    assert_eq!(folder.names(), both);
    super::sweep(&folder.0, std::time::SystemTime::now() + super::LEFT + std::time::Duration::from_secs(60));
    assert_eq!(folder.names(), [".crew-notes.tmp", "a.txt"]);
}
