//! The window, opened again when it goes without quitting. The packaged app
//! asks crewd to watch it (`app/watch`) once it is connected, and lets go
//! (`app/unwatch`) when the user quits it. Anything else that ends it, a
//! signal from an agent's `pkill`, a SIGKILL, a crash, leaves it watched, and
//! crewd runs the command it was handed to open it again.
//!
//! crewd may go in the same blow: launchd starts it again, and what it was
//! watching is in `app-watch.json`, so the new one opens an app that is gone
//! and keeps watching one that is still there.
//!
//! A few in a row and it stops: an app that dies as it starts would otherwise
//! open forever.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// In the data dir. Gone while nothing is watched.
pub const FILE: &str = "app-watch.json";
const POLL: Duration = Duration::from_secs(1);
/// Opens within `WINDOW` before crewd stops opening it.
const OPENS: usize = 3;
const WINDOW: Duration = Duration::from_secs(10 * 60);

/// The app being watched: its main process, and what opens it again.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Watched {
    pub pid: i32,
    pub relaunch: Vec<String>,
}

impl Watched {
    fn from_params(params: &Value) -> Result<Watched, String> {
        let pid = params.get("pid").and_then(Value::as_i64).filter(|pid| *pid > 1 && *pid <= i32::MAX as i64);
        let relaunch: Option<Vec<String>> = params
            .get("relaunch")
            .and_then(Value::as_array)
            .and_then(|args| args.iter().map(|arg| arg.as_str().map(str::to_string)).collect());
        match (pid, relaunch) {
            (Some(pid), Some(relaunch)) if !relaunch.is_empty() && !relaunch[0].is_empty() => {
                Ok(Watched { pid: pid as i32, relaunch })
            }
            _ => Err("app/watch takes the app's `pid` and the `relaunch` command that opens it.".into()),
        }
    }
}

#[derive(Clone)]
pub struct AppWatch {
    inner: Arc<Inner>,
}

struct Inner {
    file: Option<PathBuf>,
    poll: Duration,
    opens: usize,
    window: Duration,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    watched: Option<Watched>,
    /// Bumped by every watch and unwatch: a poller of an older one stops.
    generation: u64,
    opened: VecDeque<Instant>,
}

impl AppWatch {
    /// `dir` keeps what is watched across a restart of crewd; `None` (a test
    /// server) keeps it in memory.
    pub fn new(dir: Option<&Path>) -> AppWatch {
        AppWatch::with(dir, POLL, OPENS, WINDOW)
    }

    fn with(dir: Option<&Path>, poll: Duration, opens: usize, window: Duration) -> AppWatch {
        AppWatch {
            inner: Arc::new(Inner {
                file: dir.map(|dir| dir.join(FILE)),
                poll,
                opens,
                window,
                state: Mutex::new(State::default()),
            }),
        }
    }

    /// At start: what the crewd before this one was watching. An app still
    /// running is watched again; one that went while crewd was down is
    /// opened.
    pub fn resume(&self) {
        let Some(watched) = self.read() else { return };
        if alive(watched.pid) {
            tracing::info!(target: "daemon", pid = watched.pid, "app.watch_resumed");
            self.start(watched);
        } else {
            tracing::warn!(target: "daemon", pid = watched.pid, while_down = true, "app.gone");
            self.open(&watched);
        }
    }

    /// `app/watch`: the app that calls it, from now on.
    pub fn watch(&self, params: &Value) -> Result<Value, String> {
        let watched = Watched::from_params(params)?;
        tracing::info!(target: "daemon", pid = watched.pid, "app.watch");
        self.start(watched);
        Ok(Value::Null)
    }

    /// `app/unwatch`: the user quit it. Only the app that is watched lets go:
    /// a late call from one already replaced leaves the new one watched.
    pub fn unwatch(&self, params: &Value) -> Result<Value, String> {
        let pid = params.get("pid").and_then(Value::as_i64);
        let mut state = self.lock();
        if state.watched.as_ref().is_some_and(|watched| pid.is_none_or(|pid| pid == watched.pid as i64)) {
            tracing::info!(target: "daemon", pid, "app.unwatch");
            state.watched = None;
            state.generation += 1;
            self.forget();
        }
        Ok(Value::Null)
    }

    #[cfg(test)]
    fn watched(&self) -> Option<Watched> {
        self.lock().watched.clone()
    }

    fn start(&self, watched: Watched) {
        let generation = {
            let mut state = self.lock();
            state.generation += 1;
            state.watched = Some(watched.clone());
            state.generation
        };
        self.write(&watched);
        let watch = self.clone();
        let spawned = thread::Builder::new().name("crewd-app-watch".into()).spawn(move || watch.poll(generation));
        if let Err(error) = spawned {
            tracing::warn!(target: "daemon", error = %error, "app.watch_failed");
        }
    }

    fn poll(&self, generation: u64) {
        loop {
            thread::sleep(self.inner.poll);
            let gone = {
                let mut state = self.lock();
                if state.generation != generation {
                    return;
                }
                match state.watched.clone() {
                    None => return,
                    Some(watched) if alive(watched.pid) => continue,
                    Some(watched) => {
                        state.watched = None;
                        state.generation += 1;
                        watched
                    }
                }
            };
            tracing::warn!(target: "daemon", pid = gone.pid, "app.gone");
            self.open(&gone);
            return;
        }
    }

    /// Runs the command, unless it already ran `opens` times lately. Either
    /// way nothing is watched until the app that opens says so.
    fn open(&self, watched: &Watched) {
        self.forget();
        let now = Instant::now();
        {
            let mut state = self.lock();
            let window = self.inner.window;
            state.opened.retain(|at| now.duration_since(*at) < window);
            if state.opened.len() >= self.inner.opens {
                tracing::error!(target: "daemon", opens = state.opened.len(), window_s = window.as_secs(), "app.reopen_gave_up");
                return;
            }
            state.opened.push_back(now);
        }
        let (program, args) = watched.relaunch.split_first().expect("a relaunch command is never empty");
        let child = Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
        match child {
            Ok(mut child) => {
                tracing::info!(target: "daemon", program = %program, "app.reopen");
                // Reaped, so it is not left a zombie for as long as crewd runs.
                let _ = thread::Builder::new().name("crewd-app-open".into()).spawn(move || child.wait());
            }
            Err(error) => tracing::error!(target: "daemon", program = %program, error = %error, "app.reopen_failed"),
        }
    }

    fn read(&self) -> Option<Watched> {
        let file = self.inner.file.as_ref()?;
        let text = std::fs::read_to_string(file).ok()?;
        let watched =
            serde_json::from_str::<Watched>(&text).ok().filter(|watched| watched.pid > 1 && !watched.relaunch.is_empty());
        if watched.is_none() {
            let _ = std::fs::remove_file(file);
        }
        watched
    }

    fn write(&self, watched: &Watched) {
        let Some(file) = &self.inner.file else { return };
        let written = serde_json::to_vec(watched).map_err(|e| e.to_string()).and_then(|bytes| {
            let partial = file.with_extension("json.partial");
            std::fs::write(&partial, bytes).and_then(|()| std::fs::rename(&partial, file)).map_err(|e| e.to_string())
        });
        if let Err(error) = written {
            tracing::warn!(target: "daemon", error = %error, "app.watch_unsaved");
        }
    }

    fn forget(&self) {
        if let Some(file) = &self.inner.file {
            let _ = std::fs::remove_file(file);
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.inner.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// `kill(pid, 0)` succeeds on a live process, and fails with EPERM on one
/// that exists but is not ours to signal.
fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FAST: Duration = Duration::from_millis(20);

    fn dir(name: &str) -> PathBuf {
        let dir = crew_core::test_dir::root().join(format!("crewd-app-watch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    fn sleeper() -> std::process::Child {
        Command::new("sleep").arg("30").spawn().expect("sleep")
    }

    /// A relaunch command that leaves a line in `marks` each time it runs.
    fn marker(marks: &Path) -> Vec<String> {
        vec!["/bin/sh".into(), "-c".into(), format!("echo opened >> '{}'", marks.display())]
    }

    fn opens(marks: &Path) -> usize {
        std::fs::read_to_string(marks).map(|text| text.lines().count()).unwrap_or(0)
    }

    fn eventually(mut pred: impl FnMut() -> bool) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            if pred() {
                return true;
            }
            thread::sleep(FAST);
        }
        false
    }

    #[test]
    fn an_app_killed_is_opened_again_and_its_file_goes() {
        let dir = dir("killed");
        let marks = dir.join("marks");
        let watch = AppWatch::with(Some(&dir), FAST, 3, WINDOW);
        let mut app = sleeper();
        watch.watch(&json!({ "pid": app.id(), "relaunch": marker(&marks) })).expect("watch");
        assert!(dir.join(FILE).exists());

        app.kill().expect("kill");
        let _ = app.wait();
        assert!(eventually(|| opens(&marks) == 1), "not opened again");
        assert!(watch.watched().is_none(), "the new app says when it is up");
        assert!(!dir.join(FILE).exists());
    }

    #[test]
    fn an_app_the_user_quit_is_left_closed() {
        let dir = dir("quit");
        let marks = dir.join("marks");
        let watch = AppWatch::with(Some(&dir), FAST, 3, WINDOW);
        let mut app = sleeper();
        watch.watch(&json!({ "pid": app.id(), "relaunch": marker(&marks) })).expect("watch");
        watch.unwatch(&json!({ "pid": app.id() })).expect("unwatch");
        assert!(!dir.join(FILE).exists());

        app.kill().expect("kill");
        let _ = app.wait();
        thread::sleep(FAST * 10);
        assert_eq!(opens(&marks), 0);
    }

    /// The old app's quit can reach crewd after the new one said it was up.
    #[test]
    fn a_late_unwatch_from_an_older_app_keeps_the_new_one_watched() {
        let watch = AppWatch::with(None, FAST, 3, WINDOW);
        let (mut old, mut new) = (sleeper(), sleeper());
        let relaunch = vec!["/usr/bin/true".to_string()];
        watch.watch(&json!({ "pid": old.id(), "relaunch": relaunch })).expect("old");
        watch.watch(&json!({ "pid": new.id(), "relaunch": relaunch })).expect("new");
        watch.unwatch(&json!({ "pid": old.id() })).expect("unwatch");
        assert_eq!(watch.watched().map(|watched| watched.pid), Some(new.id() as i32));
        let _ = (old.kill(), new.kill(), old.wait(), new.wait());
    }

    #[test]
    fn an_app_that_keeps_dying_is_opened_only_so_often() {
        let dir = dir("loop");
        let marks = dir.join("marks");
        let watch = AppWatch::with(None, FAST, 2, WINDOW);
        for round in 1..=3 {
            let mut app = sleeper();
            watch.watch(&json!({ "pid": app.id(), "relaunch": marker(&marks) })).expect("watch");
            app.kill().expect("kill");
            let _ = app.wait();
            assert!(eventually(|| watch.watched().is_none()), "round {round} not seen gone");
        }
        thread::sleep(FAST * 10);
        assert_eq!(opens(&marks), 2);
    }

    /// crewd went down with the app, or while it was alone: the next one
    /// finds it in the file.
    #[test]
    fn a_crewd_that_starts_again_opens_an_app_gone_meanwhile_and_watches_a_live_one() {
        let dir = dir("resume");
        let marks = dir.join("marks");
        let mut gone = sleeper();
        let gone_pid = gone.id();
        gone.kill().expect("kill");
        let _ = gone.wait();
        std::fs::write(dir.join(FILE), serde_json::to_vec(&Watched { pid: gone_pid as i32, relaunch: marker(&marks) }).unwrap())
            .unwrap();
        AppWatch::with(Some(&dir), FAST, 3, WINDOW).resume();
        assert!(eventually(|| opens(&marks) == 1), "an app gone meanwhile is opened");

        let mut live = sleeper();
        std::fs::write(dir.join(FILE), serde_json::to_vec(&Watched { pid: live.id() as i32, relaunch: marker(&marks) }).unwrap())
            .unwrap();
        let watch = AppWatch::with(Some(&dir), FAST, 3, WINDOW);
        watch.resume();
        assert_eq!(watch.watched().map(|watched| watched.pid), Some(live.id() as i32));
        live.kill().expect("kill");
        let _ = live.wait();
        assert!(eventually(|| opens(&marks) == 2), "a live one is watched again");
    }

    #[test]
    fn a_watch_without_a_pid_or_a_command_is_refused() {
        let watch = AppWatch::with(None, FAST, 3, WINDOW);
        assert!(watch.watch(&json!({ "relaunch": ["/usr/bin/open"] })).is_err());
        assert!(watch.watch(&json!({ "pid": 1, "relaunch": ["/usr/bin/open"] })).is_err());
        assert!(watch.watch(&json!({ "pid": 4242, "relaunch": [] })).is_err());
        assert!(watch.watched().is_none());
    }
}
