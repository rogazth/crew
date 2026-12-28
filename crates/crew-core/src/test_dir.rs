//! Where the tests put their files: a folder for each test, gone when it ends, whether it passed or not.
//!
//! The test harness runs each test on a thread of its own, so the folder belongs to the thread that asked
//! for it. What the tests of one run share is in `shared()`, and goes with the process.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Default)]
struct Mine {
    root: Option<PathBuf>,
    made: Vec<PathBuf>,
}

impl Mine {
    fn make(&mut self, parent: &Path) -> PathBuf {
        let dir = parent.join(format!("c{}", &uuid::Uuid::new_v4().simple().to_string()[..10]));
        std::fs::create_dir_all(&dir).expect("test dir");
        self.made.push(dir.clone());
        dir
    }
}

impl Drop for Mine {
    fn drop(&mut self) {
        for dir in &self.made {
            // A thread the test left behind may still be writing in it.
            for _ in 0..20 {
                match std::fs::remove_dir_all(dir) {
                    Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                        std::thread::sleep(std::time::Duration::from_millis(10));
                    }
                    _ => break,
                }
            }
        }
    }
}

thread_local! {
    static MINE: RefCell<Mine> = RefCell::default();
}

/// This test's folder: the same one each time it asks.
pub fn root() -> PathBuf {
    MINE.with_borrow_mut(|mine| {
        if mine.root.is_none() {
            mine.root = Some(mine.make(&std::env::temp_dir()));
        }
        mine.root.clone().expect("just made")
    })
}

/// Another folder of this test's, with a path short enough for a socket on a Mac too.
pub fn short() -> PathBuf {
    MINE.with_borrow_mut(|mine| mine.make(Path::new("/tmp")))
}

static SHARED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// One folder for every test of this process: `<name>-<pid>`, gone when the process exits.
pub fn shared(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("{name}-{}", std::process::id()));
    let mut shared = SHARED.lock().unwrap_or_else(|held| held.into_inner());
    if shared.is_empty() {
        // SAFETY: `remove_shared` takes nothing and never unwinds. A static's Drop would not run.
        unsafe { libc::atexit(remove_shared) };
    }
    if !shared.contains(&dir) {
        shared.push(dir.clone());
    }
    dir
}

extern "C" fn remove_shared() {
    for dir in SHARED.try_lock().iter().flat_map(|shared| shared.iter()) {
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tests_folders_go_when_it_ends_even_by_a_panic() {
        let (told, dirs) = std::sync::mpsc::channel();
        let ended = std::thread::spawn(move || {
            assert_eq!(root(), root());
            std::fs::write(root().join("kept"), "x").expect("write");
            told.send([root(), short()]).expect("tell");
            std::panic::resume_unwind(Box::new("the test failed"));
        });
        assert!(ended.join().is_err());
        assert!(dirs.recv().expect("dirs").iter().all(|dir| !dir.exists()));
    }
}
