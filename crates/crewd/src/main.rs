use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use crew_core::agent::AgentHost;
use crew_core::bridge::{Bridge, StartError};
use crew_core::process::ProcessHost;
use crew_core::pty::PtyHost;
use crew_core::store::Store;
use crew_protocol::{DaemonFile, DaemonInfo};
use crewd::lock::DataLock;
use crewd::{machine, remove_daemon_file, serve_on, write_daemon_file, Config, Listen};

const USAGE: &str = "\
usage: crewd --data-dir <dir>   run the daemon (the Crew app does this)
       crewd --data-dir <dir> --supervised-by launchd
                                run it as the LaunchAgent `crew daemon install` writes
       crewd serve --listen <host:port> [--data-dir <dir>]
                                serve another machine's window over the network.
                                Without --data-dir its data is ~/.crew/data and,
                                unless that folder's layout.json says otherwise
                                (\"workspacesDir\"), the workspaces' folders go
                                in ~/Crew/workspaces

Kept for one version, for configs that still name it:
  crewd --mcp                   now `crew mcp`";

fn main() -> ExitCode {
    crew_core::fault::abort_outside_calls();
    // A Linux machine gets crewd alone, with `crew` a link to it beside it:
    // one binary to upload, and the `crew` a session there is told about.
    if invoked_as_crew(std::env::args_os().next()) {
        // Outside a session it speaks as the user through daemon.json, which
        // this crewd writes to the data dir its unit names: `../data`.
        if std::env::var_os("CREW_DATA_DIR").is_none_or(|dir| dir.is_empty()) {
            if let Some(dir) = std::env::current_exe().ok().and_then(|exe| served_data_dir(&exe)).filter(|dir| dir.is_dir()) {
                std::env::set_var("CREW_DATA_DIR", dir);
            }
        }
        return crew_cli::main();
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        // Only ever from a session's environment, as before: `crew mcp` also
        // falls back to daemon.json, which an old config naming crewd never
        // asked for.
        Some("--mcp") => crew_core::mcp::serve_stdio(),
        // The hook Claude runs when it compacts a conversation of a spawn.
        Some(crew_core::mcp::HOOK_ARG) => crew_core::mcp::run_hook(),
        // One of Crew's connectors, beside Crew's own server in a spawn.
        Some("--mcp-connector") => match args.get(1) {
            Some(name) => {
                let workspace = args.iter().position(|a| a == "--workspace").and_then(|at| args.get(at + 1)).cloned();
                crew_core::mcp::serve_connector_stdio(name, workspace)
            }
            None => {
                eprintln!("--mcp-connector needs the server's name");
                ExitCode::FAILURE
            }
        },
        Some("-h" | "--help" | "help") => {
            println!("{USAGE}");
            ExitCode::SUCCESS
        }
        Some("serve") => daemon(&args[1..], Some(Supervisor::Served)),
        _ => daemon(&args, None),
    }
}

fn invoked_as_crew(argv0: Option<std::ffi::OsString>) -> bool {
    argv0.as_deref().map(Path::new).and_then(Path::file_name).is_some_and(|name| name == "crew")
}

/// `~/.crew/data` for `~/.crew/bin/crewd`: where the app's installer puts
/// the data dir of a machine it set up.
fn served_data_dir(exe: &Path) -> Option<PathBuf> {
    Some(exe.parent()?.parent()?.join("data"))
}

/// Who started this daemon, which decides how it hears it should stop.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Supervisor {
    /// The dev app's child: it reads the handshake line, and the end of stdin
    /// is the app going away, even when the app was killed and sent nothing.
    Parent,
    /// launchd, as the LaunchAgent: stdin is /dev/null and stdout a log file,
    /// so there is no handshake to print (the log would hold the token) and
    /// no EOF to wait for. A signal or `daemon_shutdown` stops it.
    Launchd,
    /// `crewd serve`, for a machine the window reaches over the network: it
    /// listens where it is told, keeps its token across restarts, and ignores
    /// SIGHUP, since the SSH session that started it may close.
    Served,
}

fn supervisor(args: &[String]) -> Result<Supervisor, String> {
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        let named = match arg.strip_prefix("--supervised-by=") {
            Some(name) => Some(name),
            None if arg == "--supervised-by" => args.next().map(String::as_str),
            None => continue,
        };
        return match named {
            Some("launchd") => Ok(Supervisor::Launchd),
            other => Err(format!("--supervised-by takes `launchd`, not {:?}", other.unwrap_or(""))),
        };
    }
    Ok(Supervisor::Parent)
}

/// Why a start did not get as far as serving.
#[derive(Debug)]
enum Failure {
    /// Fails the same way however often it is tried: a data dir it cannot
    /// use, another daemon already serving the data dir.
    Permanent(String),
    /// As permanent: a database it cannot open or migrate. The message is
    /// written for whoever opened Crew.
    Database(String),
    /// May pass: the WebSocket listener or the bridge not binding, a thread
    /// that did not spawn.
    Transient(String),
}

impl Failure {
    fn message(&self) -> &str {
        match self {
            Failure::Permanent(message) | Failure::Database(message) | Failure::Transient(message) => message,
        }
    }
}

/// Transient failures in a row, under launchd, before crewd takes one for
/// permanent after all. Counted in a file because each is a new process.
const TRANSIENT_TRIES: u32 = 5;
const FAILED_STARTS: &str = "crewd.failed-starts";

/// How a failed start exits decides what its supervisor does next. The app
/// reads a non-zero exit as "crewd failed" and says so. launchd reads it as a
/// crash and, through `KeepAlive { SuccessfulExit: false }`, starts crewd
/// again every ten seconds for as long as the user is logged in, Crew open or
/// not. So under launchd a permanent failure is logged and exits 0, which
/// leaves it down: the app sees no daemon come up, runs crewd as its child
/// instead, and that child fails the same way where the app shows it. A
/// transient one exits 1 for launchd to retry, a few times at most.
fn daemon(args: &[String], served: Option<Supervisor>) -> ExitCode {
    few_memory_arenas();
    let code = start_daemon(args, served);
    // main returns without dropping statics: what the trace still holds is written out here.
    crewd::trace::flush();
    code
}

/// glibc gives threads memory zones of their own, up to 8 per core, and each keeps what it freed: after
/// 4,400 turns crewd held 266 MB, and 113 MB with four. Set before the first thread, and not through the
/// environment, which every CLI would inherit.
fn few_memory_arenas() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: it takes two integers, and no other thread is running yet.
    unsafe {
        libc::mallopt(libc::M_ARENA_MAX, 4);
    }
}

// Before the trace is up (arguments, the data dir) and after `run` gave up, stderr is all
// there is: the app and `journalctl` show these lines as they are.
#[allow(clippy::disallowed_macros)]
fn start_daemon(args: &[String], served: Option<Supervisor>) -> ExitCode {
    let supervisor = match served.map(Ok).unwrap_or_else(|| supervisor(args)) {
        Ok(supervisor) => supervisor,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };
    // A server started by hand with no data dir is a person's own machine: its
    // workspaces go where they would look for them, not inside `.crew/data`.
    let served_workspaces = match (supervisor, flag(args, "--data-dir")) {
        (Supervisor::Served, None) => std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Crew/workspaces")),
        _ => None,
    };
    let dir = match (supervisor, flag(args, "--data-dir")) {
        (_, Some(dir)) => PathBuf::from(dir),
        (Supervisor::Served, None) => match std::env::var_os("HOME") {
            Some(home) => PathBuf::from(home).join(".crew/data"),
            None => {
                eprintln!("crewd serve: --data-dir is required when HOME is not set");
                return ExitCode::FAILURE;
            }
        },
        _ => std::env::temp_dir().join(format!("crewd-{}", std::process::id())),
    };
    let listen = match supervisor {
        Supervisor::Served => {
            let Some(addr) = flag(args, "--listen") else {
                eprintln!("crewd serve: --listen <host:port> is required");
                return ExitCode::FAILURE;
            };
            if let Err(error) = std::fs::create_dir_all(&dir) {
                eprintln!("{}: {error}", dir.display());
                return ExitCode::FAILURE;
            }
            match machine::persistent_token(&dir, crewd::random_token) {
                Ok(token) => Listen { addr, token, wait_for_addr: true },
                Err(error) => {
                    eprintln!("{error}");
                    return ExitCode::FAILURE;
                }
            }
        }
        _ => Listen::local(),
    };
    // A test or script that starts crewd where nothing else would stop it
    // (the launchd stand-in, a detached daemon) names itself here.
    let owner = match flag(args, "--exit-with-pid").map(|pid| pid.parse::<i32>()) {
        None => None,
        Some(Ok(pid)) if pid > 1 => Some(pid),
        Some(_) => {
            eprintln!("--exit-with-pid takes the pid of a running process");
            return ExitCode::FAILURE;
        }
    };
    let failed_starts = dir.join(FAILED_STARTS);
    let failure = match run(&dir, supervisor, listen, owner, served_workspaces) {
        Ok(stop) => return stop_code(supervisor, stop),
        Err(failure) => failure,
    };
    if supervisor != Supervisor::Launchd {
        eprintln!("{}", failure.message());
        // Where the app waits for the handshake: it shows this instead of an exit code.
        if let (Supervisor::Parent, Failure::Database(message)) = (supervisor, &failure) {
            let _ = writeln!(io::stdout(), "{}", serde_json::json!({ "error": message }));
        }
        return ExitCode::FAILURE;
    }
    let tries = match failure {
        Failure::Permanent(_) | Failure::Database(_) => TRANSIENT_TRIES,
        Failure::Transient(_) => {
            let before: u32 = std::fs::read_to_string(&failed_starts).ok().and_then(|text| text.trim().parse().ok()).unwrap_or(0);
            let _ = std::fs::write(&failed_starts, (before + 1).to_string());
            before + 1
        }
    };
    if tries < TRANSIENT_TRIES {
        eprintln!("[crewd] couldn't start ({tries} of {TRANSIENT_TRIES}), launchd will try again: {}", failure.message());
        return ExitCode::FAILURE;
    }
    let _ = std::fs::remove_file(&failed_starts);
    eprintln!("[crewd] couldn't start, and won't be restarted until Crew opens: {}", failure.message());
    ExitCode::SUCCESS
}

/// The environment's layout, with the workspaces of a hand-started server in
/// `~/Crew/workspaces` when its data dir has no `layout.json` to say where.
fn layout(dir: &Path, served_workspaces: Option<PathBuf>) -> Result<crew_core::paths::Layout, String> {
    let mut layout = crew_core::paths::Layout::read(dir)?;
    if let Some(workspaces) = served_workspaces.filter(|_| !dir.join(crew_core::paths::LAYOUT_FILE).exists()) {
        layout.workspaces = workspaces;
    }
    Ok(layout)
}

/// Whether Crew's grants go to the login keychain (`connectors::vault`): a
/// release build on this Mac, not `crewd serve`, not a debug build, which is
/// ad-hoc signed and would be a new app to the keychain on every rebuild, and
/// not the e2e sandbox, whose HOME has no login keychain.
fn keychain_vault(served: bool) -> bool {
    cfg!(target_os = "macos") && !cfg!(debug_assertions) && !served && std::env::var_os("CREW_SANDBOX").is_none()
}

fn run(
    dir: &Path,
    supervisor: Supervisor,
    listen: Listen,
    owner: Option<i32>,
    served_workspaces: Option<PathBuf>,
) -> Result<Stop, Failure> {
    // First, before anything there is to clean up: a SIGTERM during startup
    // (launchd's bootout, the app quitting) is heard, and ends in the same
    // cleanup as any stop, instead of killing crewd half started.
    let (stop, stopped) = mpsc::channel::<Stop>();
    watch_signals(stop.clone(), supervisor != Supervisor::Served).map_err(Failure::Transient)?;
    if let Some(pid) = owner {
        watch_owner(pid, stop.clone());
    }
    if supervisor == Supervisor::Launchd {
        tidy_log_every(dir.join(crew_cli::launch_agent::LOG));
    }
    std::fs::create_dir_all(dir).map_err(|e| Failure::Permanent(format!("{}: {e}", dir.display())))?;
    // Before the socket, the database or anything else in the folder. Held
    // until `run` returns, after everything below has stopped.
    let _lock = DataLock::acquire(dir).map_err(|error| {
        // Not through the subscriber, which would open the files of the daemon that holds the lock.
        crewd::trace::note_refusal(dir, "daemon.lock_failed", &crew_core::trace::error_text(&error));
        Failure::Permanent(error)
    })?;
    // After the lock: two daemons never append to, or rotate, the same files.
    let traced = crewd::trace::init(dir);
    tracing::info!(
        target: "daemon",
        version = env!("CARGO_PKG_VERSION"),
        pid = std::process::id(),
        data_dir = %dir.display(),
        supervisor = ?supervisor,
        exit_with_pid = owner,
        "daemon.start"
    );
    if let Err(error) = traced {
        tracing::warn!(target: "daemon", error = %crew_core::trace::error_text(&error), "trace.unavailable");
    }
    // Before anything writes a file: where this environment keeps what is not
    // in the data dir itself.
    crew_core::paths::init(layout(dir, served_workspaces).map_err(Failure::Permanent)?);
    crew_core::paths::sweep_tmp(crew_core::paths::TMP_KEEP);
    sweep_uploads_every(UPLOAD_SWEEP);
    // The folder terminal sessions' hooks once dropped their records in.
    let _ = std::fs::remove_dir_all(dir.join("claude-bind"));
    // Before anything else is opened: a daemon already serving this data dir
    // owns its database too.
    let bridge = Bridge::start(dir.to_path_buf()).map_err(|error| match error {
        StartError::Taken(_) => failed("daemon.already_running", Failure::Permanent(error.to_string())),
        StartError::Failed(message) => failed("daemon.bridge_failed", Failure::Transient(format!("bridge: {message}"))),
    })?;
    let started = start(dir, &bridge, listen);
    let (pty, agents, processes, handle) = match started {
        Ok(started) => started,
        Err(failure) => {
            bridge.shutdown();
            return Err(failed("daemon.start_failed", failure));
        }
    };
    let _ = std::fs::remove_file(dir.join(FAILED_STARTS));

    let info = DaemonInfo { url: handle.url().to_string(), token: handle.token().to_string() };
    // Asked to stop while it was starting: nobody is told it is up.
    let early = stopped.try_recv().ok();
    if early.is_none() {
        // Before the handshake line, so whoever waits on that line can rely on
        // the file. A daemon that cannot write it still serves the window.
        if let Err(error) = write_daemon_file(
            dir,
            &DaemonFile {
                url: info.url.clone(),
                token: info.token.clone(),
                socket: bridge.socket_path(),
                user_token: bridge.user_token(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                pid: Some(std::process::id()),
            },
        ) {
            tracing::warn!(target: "daemon", error = %crew_core::trace::error_text(&error.to_string()), "daemon.json_unwritten");
        }
        match supervisor {
            Supervisor::Parent => {
                let mut stdout = io::stdout();
                let line = serde_json::to_string(&info).map_err(|e| Failure::Transient(e.to_string()))?;
                let _ = writeln!(stdout, "{line}").and_then(|_| stdout.flush());
            }
            Supervisor::Served => {
                // The port, for whoever started it on port 0. The token stays
                // in its file. Best effort: a service whose stdout went away
                // keeps serving.
                let mut stdout = io::stdout();
                let _ = writeln!(stdout, "{}", serde_json::json!({ "url": info.url })).and_then(|_| stdout.flush());
            }
            Supervisor::Launchd => {}
        }
        // Where it listens as host:port; a URL is never in a trace line.
        tracing::info!(target: "daemon", addr = %info.url.trim_start_matches("ws://"), supervisor = ?supervisor, "daemon.ready");
    }
    let reason = match early {
        Some(reason) => reason,
        None => wait_for_exit(stop, stopped, supervisor == Supervisor::Parent, handle.exit_requests()),
    };
    tracing::info!(target: "daemon", reason = reason.name(), signal = reason.signal(), "daemon.shutdown");

    // Before anything is stopped: a CLI that got the same signal (systemd
    // signals the whole unit) may be gone before `kill_all` reaches it.
    pty.begin_shutdown();
    agents.begin_shutdown();
    remove_daemon_file(dir, &info.url);
    // First, so a process killed below is not restarted on its way out, and
    // so supervised ones get their stop grace before the PTY host's one second.
    processes.shutdown();
    pty.kill_all();
    agents.kill_all();
    bridge.shutdown();
    handle.shutdown();
    Ok(reason)
}

/// Why crewd stopped, as `run` hands it back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stop {
    /// SIGTERM, SIGINT or SIGHUP, by number.
    Signal(i32),
    OwnerGone,
    StdinClosed,
    /// `daemon/shutdown`: `crew daemon stop`, "Quit Crew and Stop Everything".
    Asked,
    ChannelClosed,
}

impl Stop {
    fn name(self) -> &'static str {
        match self {
            Stop::Signal(_) => "signal",
            Stop::OwnerGone => "owner_gone",
            Stop::StdinClosed => "stdin_closed",
            Stop::Asked => "daemon_shutdown",
            Stop::ChannelClosed => "channel_closed",
        }
    }

    fn signal(self) -> Option<i32> {
        match self {
            Stop::Signal(number) => Some(number),
            _ => None,
        }
    }
}

/// A signal is how anything stops a process, and most of what sends one to
/// crewd did not mean to: an agent's `pkill -f` whose pattern happens to
/// match it. What Crew itself does to stop it says so another way: the
/// `daemon/shutdown` call, or a `bootout`, which unloads the job before its
/// SIGTERM so launchd starts nothing whatever the exit says. So under launchd
/// a signal exits as a signal death does, 128 plus its number, which
/// `KeepAlive { SuccessfulExit: false }` takes as a reason to start crewd
/// again. `crewd serve` exits 0: systemd's own stop is a SIGTERM, and a
/// non-zero exit after it would leave the unit marked failed. The app's own
/// child exits 0 too: the app is what stopped it.
fn stop_code(supervisor: Supervisor, stop: Stop) -> ExitCode {
    match (supervisor, stop) {
        (Supervisor::Launchd, Stop::Signal(number)) => ExitCode::from((128 + number).clamp(1, 255) as u8),
        _ => ExitCode::SUCCESS,
    }
}

/// Everything after the bridge: the hosts, the database, the WebSocket.
fn start(dir: &Path, bridge: &Bridge, listen: Listen) -> Result<(PtyHost, AgentHost, ProcessHost, crewd::Handle), Failure> {
    crew_core::shell_path::prewarm();
    crew_core::provider_session::prewarm_claude_models();
    crew_core::provider_session::prewarm_codex_models();
    crew_core::provider_session::prewarm_opencode_models();
    crew_core::provider_session::prewarm_grok_models();
    // Before the hosts: what a crashed `crewd` left running goes first, and
    // they then start a fresh list, one they share. The name is from when only
    // agents were in it.
    let groups = dir.join("agent-groups.json");
    crew_core::agent_groups::sweep(&groups);
    let registry = std::sync::Arc::new(crew_core::agent_groups::Registry::new(groups));
    let pty = PtyHost::with_registry(registry.clone());
    let agents = AgentHost::with_shared_registry(registry);
    // Each step up to the WebSocket says how long it took: the window waits on all of them.
    let step = Instant::now();
    let store = Store::open(dir.join("crew.sqlite3")).map_err(Failure::Database)?;
    tracing::info!(target: "daemon", took_ms = crew_core::trace::ms(step.elapsed()), "daemon.store_opened");
    // Read here to be known by the time a window asks.
    if let Ok(dir) = crew_core::agent_accounts::workspace_claude(&store, "") {
        crew_core::provider_session::claude_fast_mode(dir.as_deref());
    }
    // Before anything reads a transcript: a session from before migration 38
    // has its history only in its CLI's files.
    let step = Instant::now();
    let imported = crew_core::history_import::import_all(&store, &crew_core::history_import::Sources::from_env());
    tracing::info!(target: "daemon", took_ms = crew_core::trace::ms(step.elapsed()), "daemon.history_checked");
    match imported {
        Ok(0) => {}
        Ok(n) => tracing::info!(sessions = n, "history.imported"),
        Err(e) => tracing::warn!(error = %crew_core::trace::error_text(&e.to_string()), "history.import_failed"),
    }
    crew_core::media::set_dir(dir.join("media"));
    let processes = ProcessHost::new(store.clone(), pty.clone(), dir);
    // The MCP Registry is the window's to browse, so only the Mac's daemon keeps a copy.
    if !listen.wait_for_addr {
        crew_core::registry::start_sync(store.clone());
    }
    let step = Instant::now();
    let files = store.clone();
    let handle = serve_on(
        Config {
            pty: pty.clone(),
            store,
            processes: processes.clone(),
            agents: agents.clone(),
            bridge: bridge.clone(),
            vault: Some(crew_core::connectors::vault::VaultAt {
                file: dir.join("vault.json"),
                keychain: keychain_vault(listen.wait_for_addr).then(|| dir.to_path_buf()),
            }),
        },
        listen,
    )
    .map_err(Failure::Transient)?;
    tracing::info!(target: "daemon", took_ms = crew_core::trace::ms(step.elapsed()), "daemon.serving");
    // On every machine: its CLIs are the ones its sessions run.
    handle.read_provider_servers();
    // Once it serves, on a thread of its own: nobody waits for it.
    sweep_files_every(files, FILE_SWEEP);
    Ok((pty, agents, processes, handle))
}

/// Records why a start failed. The line is not printed: `daemon` prints the
/// failure itself, in the plain form the app and `journalctl` show.
fn failed(name: &'static str, failure: Failure) -> Failure {
    let permanent = !matches!(failure, Failure::Transient(_));
    tracing::error!(target: "daemon.exit", permanent, error = %crew_core::trace::error_text(failure.message()), "{}", name);
    failure
}

fn flag(args: &[String], name: &str) -> Option<String> {
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if let Some(value) = arg.strip_prefix(name).and_then(|rest| rest.strip_prefix('=')) {
            return Some(value.to_string());
        }
        if arg == name {
            return args.next().cloned();
        }
    }
    None
}

/// launchd never rotates what it appends to, and a daemon that runs from login
/// to logout for months would grow it without end.
const LOG_CAP: u64 = 10 * 1024 * 1024;
/// What is kept of a log that went past the cap, in `crewd.log.1`: the lines
/// just before it was emptied are the ones someone may be looking for.
const LOG_KEEP: u64 = 1024 * 1024;
/// Often enough that even a chatty process cannot put much past the cap.
const LOG_CHECK: Duration = Duration::from_secs(5 * 60);

/// How often the uploads nobody finished are looked for.
const UPLOAD_SWEEP: Duration = Duration::from_secs(3600);

/// For as long as crewd runs: one that stays up for weeks would keep each until it restarts.
fn sweep_uploads_every(every: Duration) {
    let _ = thread::Builder::new().name("crewd-uploads".into()).spawn(move || loop {
        crew_core::files::sweep_uploads(crew_core::files::PART_KEEP);
        thread::sleep(every);
    });
}

/// How often the files past their 30 days are looked for.
const FILE_SWEEP: Duration = Duration::from_secs(6 * 3600);

/// Now, and for as long as crewd runs.
fn sweep_files_every(store: Store, every: Duration) {
    let _ = thread::Builder::new().name("crewd-library".into()).spawn(move || loop {
        let step = Instant::now();
        match crew_core::library::sweep(&store) {
            Ok(swept) if swept == Default::default() => {}
            Ok(swept) => tracing::info!(
                files = swept.files,
                records = swept.records,
                images = swept.images,
                took_ms = crew_core::trace::ms(step.elapsed()),
                "library.swept"
            ),
            Err(error) => tracing::warn!(error = %crew_core::trace::error_text(&error), "library.not_swept"),
        }
        thread::sleep(every);
    });
}

/// Now and then, for as long as crewd runs: a cap checked only at startup
/// never applies to a daemon that stays up.
fn tidy_log_every(path: PathBuf) {
    tidy_log(&path, LOG_CAP, LOG_KEEP);
    let _ = thread::Builder::new().name("crewd-log".into()).spawn(move || loop {
        thread::sleep(LOG_CHECK);
        tidy_log(&path, LOG_CAP, LOG_KEEP);
    });
}

/// launchd opened the log before crewd ran, with the umask's mode, and the log
/// can hold what a turn printed; so it is made private. Past `cap` its tail is
/// copied aside and it is emptied in place. It cannot be renamed away:
/// launchd's descriptor (crewd's own stdout and stderr) would follow it. It is
/// opened for appending, though, so after the truncation the next line lands
/// at the start rather than past a hole.
fn tidy_log(path: &Path, cap: u64, keep: u64) {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    let private = std::fs::Permissions::from_mode(0o600);
    let Ok(meta) = std::fs::metadata(path) else { return };
    let _ = std::fs::set_permissions(path, private.clone());
    if meta.len() <= cap {
        return;
    }
    let old = path.with_extension("log.1");
    let tail = std::fs::File::open(path).and_then(|mut log| {
        log.seek(io::SeekFrom::Start(meta.len().saturating_sub(keep)))?;
        let mut tail = Vec::new();
        log.take(keep).read_to_end(&mut tail)?;
        Ok(tail)
    });
    if let Ok(tail) = tail {
        let _ = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&old)
            .and_then(|mut out| out.write_all(&tail));
        let _ = std::fs::set_permissions(&old, private);
    }
    if let Ok(file) = std::fs::OpenOptions::new().write(true).open(path) {
        let _ = file.set_len(0);
    }
}

/// SIGTERM, SIGINT and, when `hangup` holds, SIGHUP, each a request to stop. The handlers are
/// registered here, on the caller's thread, so they are in place when this
/// returns; the thread it leaves behind only waits for one to arrive.
fn watch_signals(stop: mpsc::Sender<Stop>, hangup: bool) -> Result<(), String> {
    use tokio::signal::unix::{signal, SignalKind};
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| format!("signals: {e}"))?;
    let (mut term, mut int, mut hup) = {
        let _entered = runtime.enter();
        let listen = |kind| signal(kind).map_err(|e| format!("signals: {e}"));
        (listen(SignalKind::terminate())?, listen(SignalKind::interrupt())?, listen(SignalKind::hangup())?)
    };
    thread::Builder::new()
        .name("crewd-signal".into())
        .spawn(move || {
            let number = runtime.block_on(async {
                loop {
                    tokio::select! {
                        _ = term.recv() => break libc::SIGTERM,
                        _ = int.recv() => break libc::SIGINT,
                        _ = hup.recv() => if hangup { break libc::SIGHUP },
                    }
                }
            });
            let _ = stop.send(Stop::Signal(number));
        })
        .map(|_| ())
        .map_err(|e| format!("signals: {e}"))
}

/// Blocks until something says stop: a signal (already watched), a
/// `daemon_shutdown`, or, for the app's child, the end of stdin.
/// Stops crewd, the way a signal does, once `pid` is gone: whatever started
/// it ended without saying so, a test runner killed on a timeout among them.
fn watch_owner(pid: i32, stop: mpsc::Sender<Stop>) {
    let _ = thread::Builder::new().name("crewd-owner".into()).spawn(move || {
        while owner_alive(pid) {
            thread::sleep(Duration::from_millis(500));
        }
        let _ = stop.send(Stop::OwnerGone);
        // Through tracing, whose stderr writer ignores a closed pipe: the process
        // that is gone is often the one stderr went to, and `eprintln!` would panic.
        tracing::info!(target: "daemon", owner_pid = pid, "daemon.owner_gone");
    });
}

/// `kill(pid, 0)` succeeds on a live process, and fails with EPERM on one
/// that exists but is not ours to signal.
fn owner_alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}

/// Why it stopped: a signal, the owner gone, stdin closed or `daemon_shutdown`.
fn wait_for_exit(
    stop: mpsc::Sender<Stop>,
    stopped: mpsc::Receiver<Stop>,
    watch_stdin: bool,
    requests: Option<mpsc::Receiver<()>>,
) -> Stop {
    if watch_stdin {
        thread::Builder::new()
            .name("crewd-stdin".into())
            .spawn({
                let stop = stop.clone();
                move || {
                    let mut stdin = io::stdin();
                    let mut buf = [0u8; 64];
                    loop {
                        match stdin.read(&mut buf) {
                            Ok(0) | Err(_) => {
                                let _ = stop.send(Stop::StdinClosed);
                                return;
                            }
                            Ok(_) => {}
                        }
                    }
                }
            })
            .expect("stdin watcher");
    }

    if let Some(requests) = requests {
        thread::Builder::new()
            .name("crewd-exit".into())
            .spawn(move || {
                if requests.recv().is_ok() {
                    let _ = stop.send(Stop::Asked);
                }
            })
            .expect("exit watcher");
    }

    stopped.recv().unwrap_or(Stop::ChannelClosed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

    #[test]
    fn a_link_named_crew_runs_the_cli() {
        assert!(invoked_as_crew(Some("/home/me/.crew/bin/crew".into())));
        assert!(invoked_as_crew(Some("crew".into())));
        assert!(!invoked_as_crew(Some("/home/me/.crew/bin/crewd".into())));
        assert!(!invoked_as_crew(None));
        assert_eq!(served_data_dir(Path::new("/home/me/.crew/bin/crewd")), Some(PathBuf::from("/home/me/.crew/data")));
    }

    #[test]
    fn a_hand_started_server_keeps_its_workspaces_in_crew_unless_its_layout_says_otherwise() {
        let dir = crew_core::test_dir::root().join(format!("crewd-layout-{}-{}", std::process::id(), line!()));
        std::fs::create_dir_all(&dir).unwrap();
        let wanted = PathBuf::from("/home/me/Crew/workspaces");
        assert_eq!(layout(&dir, Some(wanted.clone())).unwrap().workspaces, wanted);
        assert_eq!(layout(&dir, None).unwrap().workspaces, dir.join("work/workspaces"));
        std::fs::write(dir.join(crew_core::paths::LAYOUT_FILE), r#"{"workspacesDir":"/srv/ws"}"#).unwrap();
        assert_eq!(layout(&dir, Some(wanted)).unwrap().workspaces, PathBuf::from("/srv/ws"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// It used to be checked only at startup. What launchd holds is an
    /// appending descriptor, and it has to keep writing into the same, now
    /// short, file.
    #[test]
    fn a_log_past_the_cap_is_emptied_in_place_and_its_tail_kept_privately() {
        let dir = crew_core::test_dir::root().join(format!("crewd-log-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crewd.log");
        let old = dir.join("crewd.log.1");
        let _ = std::fs::remove_file(&old);
        std::fs::write(&path, "").expect("log");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).expect("mode");
        let mut launchd = std::fs::OpenOptions::new().append(true).mode(0o644).open(&path).expect("open");
        launchd.write_all(&[b'a'; 100]).expect("write");
        launchd.write_all(b"the last line\n").expect("write");

        tidy_log(&path, 1000, 64);
        assert_eq!(std::fs::read(&path).expect("read").len(), 114, "under the cap it stays");
        assert_eq!(std::fs::metadata(&path).expect("meta").permissions().mode() & 0o777, 0o600);

        tidy_log(&path, 100, 20);
        assert_eq!(std::fs::read_to_string(&path).expect("read"), "");
        assert_eq!(std::fs::read_to_string(&old).expect("old"), "aaaaaathe last line\n");
        assert_eq!(std::fs::metadata(&old).expect("meta").permissions().mode() & 0o777, 0o600);
        launchd.write_all(b"next\n").expect("write");
        assert_eq!(std::fs::read_to_string(&path).expect("read"), "next\n", "written past a hole");
    }
}
