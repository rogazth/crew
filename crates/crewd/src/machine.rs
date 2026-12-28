//! What a client asks of a daemon on another machine: who it is, and which
//! folders it could open there.

use std::io::Write;
use std::path::{Path, PathBuf};

use crew_core::agent::AgentHost;
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use crew_protocol::{DirEntry, DirListing, MachineInfo, MachineSample, PROTOCOL};

/// The agent CLIs Settings reports as found or missing.
const AGENT_CLIS: &[&str] = &["claude", "codex", "opencode", "grok"];

pub fn info(agents_running: u32) -> MachineInfo {
    let (memory_total, memory_available) = memory();
    MachineInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        protocol: PROTOCOL,
        os: os_name(),
        arch: std::env::consts::ARCH.to_string(),
        hostname: hostname(),
        home: home().to_string_lossy().into_owned(),
        cpus: std::thread::available_parallelism().map_or(1, |n| n.get() as u32),
        load: load(),
        memory_total,
        memory_available,
        agents_running,
        installed: AgentHost::installed(AGENT_CLIS.iter().map(|name| name.to_string()).collect()),
        opencode: Some(crew_core::shell_path::opencode_report()),
        socks_port: None,
        node_id: None,
    }
}

/// Home's folder, as the environment's layout says (`~/Crew` for the installed app).
pub fn home_folder() -> PathBuf {
    crew_core::paths::home_folder()
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map_or_else(|| PathBuf::from("/"), PathBuf::from)
}

/// `~` and `~/…` against the daemon's home; anything else as given.
fn expand(path: &str) -> PathBuf {
    match path.strip_prefix('~') {
        Some("") => home(),
        Some(rest) if rest.starts_with('/') => home().join(rest.trim_start_matches('/')),
        _ => PathBuf::from(path),
    }
}

fn is_repo(dir: &Path) -> bool {
    // A worktree's `.git` is a file.
    dir.join(".git").exists()
}

/// The most folders one listing names; a path typed whole still goes to the rest.
const LISTED: usize = 5000;
/// How long a folder may take to say what is in it, and then which of those are
/// repositories. A disk that is not there any more, as a network one, never answers.
const LIST_WAIT: Duration = Duration::from_secs(10);
const REPOS_WAIT: Duration = Duration::from_secs(2);

/// Lists on a thread of its own, which is left behind when the disk does not answer.
pub fn dir_list(path: &str) -> Result<DirListing, String> {
    let dir = expand(path);
    if !dir.is_absolute() {
        return Err(format!("{path}: Not an absolute path"));
    }
    let shown = dir.display().to_string();
    let (say, heard) = std::sync::mpsc::channel();
    let work = move || {
        let mut listing = match list(&dir) {
            Ok(listing) => listing,
            Err(e) => return drop(say.send(Err(format!("{}: {e}", dir.display())))),
        };
        // First without them: one that is another disk's may never say it.
        let _ = say.send(Ok(listing.clone()));
        listing.repo = is_repo(Path::new(&listing.path));
        for entry in &mut listing.entries {
            entry.repo = is_repo(Path::new(&entry.path));
        }
        let _ = say.send(Ok(listing));
    };
    std::thread::Builder::new().name("dir-list".into()).spawn(work).map_err(|e| e.to_string())?;
    let first = heard.recv_timeout(LIST_WAIT).map_err(|_| format!("{shown} doesn't answer. Its disk may be off"))??;
    Ok(heard.recv_timeout(REPOS_WAIT).ok().and_then(Result::ok).unwrap_or(first))
}

/// The folders in `dir`, by name. One that can't be named in text is left out: it could not be asked for.
fn list(dir: &Path) -> std::io::Result<DirListing> {
    let dir = as_home_says(std::fs::canonicalize(dir)?);
    let mut names: Vec<String> = std::fs::read_dir(&dir)?
        .filter_map(Result::ok)
        // Followed through symlinks: a linked folder opens like any other. Only a link asks more of the disk than its name.
        .filter(|entry| {
            entry.file_type().is_ok_and(|kind| {
                kind.is_dir() || kind.is_symlink() && std::fs::metadata(entry.path()).is_ok_and(|to| to.is_dir())
            })
        })
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    names.sort_by_cached_key(|name| (name.to_lowercase(), name.clone()));
    let more = names.len() > LISTED;
    names.truncate(LISTED);
    let entries = names
        .into_iter()
        .map(|name| DirEntry { path: dir.join(&name).to_string_lossy().into_owned(), name, repo: false })
        .collect();
    Ok(DirListing { path: dir.to_string_lossy().into_owned(), repo: false, entries, more: more.then_some(true) })
}

/// A home that is a link is still called as `daemon_info` says it, so what is in it is seen to be.
fn as_home_says(real: PathBuf) -> PathBuf {
    let home = home();
    let inside = std::fs::canonicalize(&home).ok().and_then(|at| real.strip_prefix(at).map(Path::to_path_buf).ok());
    match inside {
        Some(rest) if rest.as_os_str().is_empty() => home,
        Some(rest) => home.join(rest),
        None => real,
    }
}

/// Makes the folder at `path`, and any above it that are missing; one that is
/// already there is left as it is. Answers its absolute path.
pub fn dir_create(path: &str) -> Result<String, String> {
    let dir = expand(path);
    if !dir.is_absolute() {
        return Err(format!("{path}: Not an absolute path"));
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The token a daemon that outlives its clients keeps across restarts, so a
/// client paired once keeps working. Only the owner can read it.
pub fn persistent_token(dir: &Path, fresh: impl FnOnce() -> String) -> Result<String, String> {
    let file = dir.join("token");
    if let Ok(saved) = std::fs::read_to_string(&file) {
        let saved = saved.trim();
        if !saved.is_empty() {
            return Ok(saved.to_string());
        }
    }
    let token = fresh();
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut out = options.open(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    // `mode` only applies to a file it creates; an empty one left behind keeps its own.
    #[cfg(unix)]
    std::fs::set_permissions(&file, std::os::unix::fs::PermissionsExt::from_mode(0o600))
        .map_err(|e| format!("{}: {e}", file.display()))?;
    writeln!(out, "{token}").map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(token)
}

pub fn hostname() -> String {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer outlives the call and its length is passed with it.
    let ok = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } == 0;
    if !ok {
        return String::new();
    }
    let end = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

fn load() -> f64 {
    let mut loads = [0f64; 3];
    // SAFETY: asks for at most as many samples as the array holds.
    if unsafe { libc::getloadavg(loads.as_mut_ptr(), 1) } < 1 {
        return 0.0;
    }
    loads[0]
}

#[cfg(target_os = "linux")]
fn os_name() -> String {
    std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|release| {
            release.lines().find_map(|line| {
                let value = line.strip_prefix("PRETTY_NAME=")?;
                Some(value.trim_matches('"').to_string())
            })
        })
        .unwrap_or_else(|| "Linux".into())
}

#[cfg(target_os = "macos")]
fn os_name() -> String {
    std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| format!("macOS {}", String::from_utf8_lossy(&output.stdout).trim()))
        .unwrap_or_else(|| "macOS".into())
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn os_name() -> String {
    std::env::consts::OS.into()
}

#[cfg(target_os = "linux")]
fn memory() -> (u64, Option<u64>) {
    let Ok(meminfo) = std::fs::read_to_string("/proc/meminfo") else {
        return (0, None);
    };
    let kib = |key: &str| {
        meminfo.lines().find_map(|line| {
            let rest = line.strip_prefix(key)?.strip_prefix(':')?;
            rest.split_whitespace().next()?.parse::<u64>().ok().map(|kib| kib * 1024)
        })
    };
    (kib("MemTotal").unwrap_or(0), kib("MemAvailable"))
}

#[cfg(not(target_os = "linux"))]
fn memory() -> (u64, Option<u64>) {
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    let total = system.total_memory();
    if total == 0 {
        return (0, None);
    }
    (total, Some(system.available_memory()))
}

/// How often the sampler reads, and how many readings it keeps: two hours.
const SAMPLE_EVERY: Duration = Duration::from_secs(30);
const SAMPLES_KEPT: usize = 240;

static SAMPLES: OnceLock<Mutex<VecDeque<MachineSample>>> = OnceLock::new();

fn samples() -> &'static Mutex<VecDeque<MachineSample>> {
    SAMPLES.get_or_init(|| Mutex::new(VecDeque::with_capacity(SAMPLES_KEPT)))
}

fn push_sample(buffer: &mut VecDeque<MachineSample>, sample: MachineSample) {
    if buffer.len() >= SAMPLES_KEPT {
        buffer.pop_front();
    }
    buffer.push_back(sample);
}

/// Starts the sampler once per process; further calls do nothing. CPU is the
/// average since the previous reading, so the first one waits a moment.
pub fn start_sampler() {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    let _ = std::thread::Builder::new().name("crewd-metrics".into()).spawn(|| {
        let mut system = sysinfo::System::new();
        system.refresh_cpu_usage();
        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL * 5);
        loop {
            system.refresh_cpu_usage();
            system.refresh_memory();
            let total = system.total_memory();
            let sample = MachineSample {
                at: now_millis(),
                cpu_percent: system.global_cpu_usage().clamp(0.0, 100.0),
                mem_used: total.saturating_sub(system.available_memory()),
                mem_total: total,
            };
            push_sample(&mut samples().lock().unwrap_or_else(|e| e.into_inner()), sample);
            std::thread::sleep(SAMPLE_EVERY);
        }
    });
}

fn now_millis() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_millis() as u64)
}

/// The readings kept, oldest first; with `since`, only those taken after it.
pub fn metrics(since: Option<u64>) -> Vec<MachineSample> {
    let buffer = samples().lock().unwrap_or_else(|e| e.into_inner());
    buffer.iter().filter(|sample| since.is_none_or(|t| sample.at > t)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = crew_core::test_dir::root().join(format!("crewd-machine-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_buffer_keeps_the_newest_samples() {
        let mut buffer = VecDeque::new();
        for at in 0..(SAMPLES_KEPT as u64 + 5) {
            push_sample(&mut buffer, MachineSample { at, cpu_percent: 1.0, mem_used: 1, mem_total: 2 });
        }
        assert_eq!(buffer.len(), SAMPLES_KEPT);
        assert_eq!(buffer.front().map(|s| s.at), Some(5));
    }

    #[test]
    fn expands_home_only_at_the_start() {
        assert_eq!(expand("~"), home());
        assert_eq!(expand("~/code"), home().join("code"));
        assert_eq!(expand("/srv/~x"), PathBuf::from("/srv/~x"));
        assert_eq!(expand("~other"), PathBuf::from("~other"));
    }

    #[test]
    fn a_relative_path_is_refused() {
        assert!(dir_list("code").is_err());
        assert!(dir_create("code").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_listing_says_where_it_really_is() {
        use std::os::unix::fs::symlink;
        let root = std::fs::canonicalize(temp("dir-real")).unwrap();
        let odd = ["-rf", "a b", "ñandú", "שלום", "two\nlines", ".hidden", "~", "C:\\Users"];
        for name in odd.iter().copied().chain(["deep/in"]) {
            std::fs::create_dir_all(root.join(name)).unwrap();
        }
        std::fs::write(root.join("file"), "").unwrap();
        symlink("deep", root.join("link")).unwrap();
        symlink("round", root.join("round")).unwrap();
        symlink("nowhere", root.join("broken")).unwrap();
        let at = root.to_str().unwrap();
        let up = "/..".repeat(40);
        let deep = |rest: &str| Ok(format!("{at}{rest}"));
        let rows: Vec<(String, Result<String, &str>)> = vec![
            (format!("{at}/deep/in/../.."), deep("")),
            (format!("{at}//deep/./"), deep("/deep")),
            (format!("{at}/link/in"), deep("/deep/in")),
            (format!("{at}{up}"), Ok("/".into())),
            (format!("{at}/two\nlines"), deep("/two\nlines")),
            (format!("{at}/-rf"), deep("/-rf")),
            (format!("{at}/file"), Err("os error 20")),
            (format!("{at}/missing"), Err("os error 2")),
            (format!("{at}/broken"), Err("os error 2")),
            (format!("{at}/round"), Err("os error")),
            (format!("{at}/{}", "n".repeat(300)), Err("os error")),
            (format!("{at}/nul\0"), Err("")),
            ("~someone".into(), Err("Not an absolute path")),
            ("C:\\Users".into(), Err("Not an absolute path")),
            ("".into(), Err("Not an absolute path")),
        ];
        for (asked, said) in rows {
            match (dir_list(&asked), said) {
                (Ok(listing), Ok(path)) => assert_eq!(listing.path, path, "{asked}"),
                (Err(why), Err(part)) => assert!(why.contains(part), "{asked}: {why}"),
                (got, _) => panic!("{asked}: {got:?}"),
            }
        }
        let names: Vec<String> = dir_list(at).unwrap().entries.into_iter().map(|entry| entry.name).collect();
        assert!(odd.iter().all(|name| names.contains(&name.to_string())), "{names:?}");
        assert!(names.contains(&"link".into()));
        assert!(!["file", "round", "broken"].iter().any(|name| names.contains(&name.to_string())), "{names:?}");
        assert_eq!(dir_list("~/..//").unwrap().path, dir_list(&format!("{}/..", home().display())).unwrap().path);
        assert_eq!(dir_list("~").unwrap().path, home().to_string_lossy());
    }

    #[test]
    fn a_folder_with_too_many_says_so() {
        let root = temp("dir-many");
        for at in 0..LISTED + 1 {
            std::fs::create_dir(root.join(format!("{at:05}"))).unwrap();
        }
        let listing = dir_list(root.to_str().unwrap()).unwrap();
        assert_eq!((listing.entries.len(), listing.more), (LISTED, Some(true)));
        assert_eq!(listing.entries[0].name, "00000");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn dir_create_makes_the_folders_above_and_keeps_one_that_is_there() {
        let root = temp("dir-create");
        let deep = root.join("a/b");
        assert_eq!(dir_create(&deep.to_string_lossy()).unwrap(), deep.to_string_lossy());
        assert!(deep.is_dir());
        std::fs::write(deep.join("kept"), "").unwrap();
        dir_create(&deep.to_string_lossy()).unwrap();
        assert!(deep.join("kept").exists());
    }

    #[test]
    fn token_keeps_the_saved_one_and_is_owner_only() {
        let dir = temp("token");
        let first = persistent_token(&dir, || "aaaa".into()).unwrap();
        let second = persistent_token(&dir, || "bbbb".into()).unwrap();
        assert_eq!(first, "aaaa");
        assert_eq!(second, "aaaa");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("token")).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn info_describes_this_machine() {
        let info = info(2);
        assert_eq!(info.protocol, PROTOCOL);
        assert_eq!(info.agents_running, 2);
        assert!(info.cpus >= 1);
        assert!(info.memory_total > 0);
        assert!(!info.hostname.is_empty());
        assert!(!info.os.is_empty());
    }
}
