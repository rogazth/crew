use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::os::unix::io::AsRawFd;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::pty_inspect::{AtWork, Processes};

const READ_CHUNK: usize = 32 * 1024;
/// Each `emit` is a JS eval in the webview. A busy PTY read thousands of small
/// chunks per second and froze keyboard input until they were batched.
const PTY_COALESCE: Duration = Duration::from_millis(8);
const KILL_ESCALATE: Duration = Duration::from_secs(1);
/// Bytes emitted but not yet parsed by xterm. Past HIGH the reader stops
/// draining the master, so a flooding child blocks on write instead of
/// burying the webview; below LOW it drains again.
const FLOW_HIGH: u64 = 256 * 1024;
const FLOW_LOW: u64 = 32 * 1024;
const FLOW_POLL: Duration = Duration::from_millis(250);
const RING_CAP: usize = FLOW_HIGH as usize;
/// A supervised PTY's viewer may fall this far behind before its live frames
/// are dropped. Room for a full ring replay plus a window of live output, or
/// the replay that answers a resync would itself trip the next one.
const VIEWER_HIGH: u64 = RING_CAP as u64 + FLOW_HIGH;
/// A view that attaches past bytes the ring no longer holds gets the child to
/// draw itself again: its width is narrowed by a column and put back. The
/// change is held at least this long, so the child reads the narrow size
/// before it is undone (Node reports a resize only when the size differs)...
const REDRAW_HOLD_MIN: Duration = Duration::from_millis(100);
/// ...and then until it writes something, or this long at most.
const REDRAW_HOLD_MAX: Duration = Duration::from_secs(1);
/// How long a supervised exit waits for the reader to drain what the child
/// wrote last. A grandchild still holding the terminal can keep it open forever.
const DRAIN_ON_EXIT: Duration = Duration::from_secs(1);
/// Ended terminals whose exit code is kept for a window that was away.
const ENDED_CAP: usize = 256;

/// What a spawn can carry beyond the argv. Grows by a field, so a new option
/// does not change every caller of `spawn`.
#[derive(Default)]
pub struct SpawnOptions {
    /// Set on the child after Crew's own terminal environment, so it wins.
    pub env: Vec<(String, String)>,
    /// Supervised: the reader never waits for credit. Every byte reaches the
    /// sink and the ring, and a viewer that falls behind is sent a resync
    /// instead of holding the child back. A server nobody is looking at must
    /// not block on write.
    pub supervised: Option<Arc<dyn PtySink>>,
    /// Whether the window paints the terminal dark, for COLORFGBG.
    pub dark: Option<bool>,
    /// The workspace it was opened for, when the caller knows.
    pub workspace: Option<String>,
}

pub trait PtyEvents: Send + Sync {
    fn data(&self, stream_id: u32, bytes: &[u8]);
    fn exit(&self, id: &str, code: Option<i32>);
    /// A supervised PTY dropped frames its viewer had no credit for; the
    /// viewer has to repaint from the ring with a fresh attach.
    fn resync(&self, _id: &str) {}
}

/// Where a supervised PTY's output goes whether or not anyone is watching.
pub trait PtySink: Send + Sync {
    fn output(&self, bytes: &[u8]);
    /// After the last output. `None` is a child ended by a signal.
    fn exit(&self, code: Option<i32>);
}

struct LivePty {
    writer: Mutex<Box<dyn Write + Send>>,
    master_fd: i32,
    pid: u32,
    stream_id: u32,
    /// Set once the child is reaped; from then on the pid may belong to someone else.
    exited: AtomicBool,
    state: Mutex<PtyState>,
    credit: Condvar,
    supervised: Option<Arc<dyn PtySink>>,
    started_at: i64,
    workspace: Option<String>,
}

struct PtyState {
    ring: Ring,
    emitted: u64,
    acked: u64,
    /// Supervised only: frames are dropped until the viewer attaches again.
    behind: bool,
    /// The window let go of it, its tab closed. It drains as if read: a CLI
    /// left working must not block on a write nobody is there to take.
    detached: bool,
    /// Since when no window has watched it: its spawn, or the last one leaving. `None` while one does.
    unattended_since: Option<i64>,
}

/// One running terminal, as [`PtyHost::list`] gives it.
pub struct PtyEntry {
    pub id: String,
    pub pid: u32,
    pub workspace: Option<String>,
    pub started_at: i64,
    pub unattended_since: Option<i64>,
    pub at_work: AtWork,
}

pub struct PtyAttached {
    pub start: u64,
    pub emitted: u64,
}

#[derive(Default)]
struct Ring {
    start: u64,
    buf: Vec<u8>,
}

impl Ring {
    fn push(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        self.buf.extend_from_slice(bytes);
        if self.buf.len() > RING_CAP {
            let drop = self.buf.len() - RING_CAP;
            self.buf.drain(..drop);
            self.start += drop as u64;
        }
    }
}

impl LivePty {
    fn new(writer: Box<dyn Write + Send>, master_fd: i32, pid: u32, stream_id: u32) -> Self {
        Self {
            writer: Mutex::new(writer),
            master_fd,
            pid,
            stream_id,
            exited: AtomicBool::new(false),
            state: Mutex::new(PtyState {
                ring: Ring::default(),
                emitted: 0,
                acked: 0,
                behind: false,
                detached: false,
                unattended_since: Some(crate::store::now_millis()),
            }),
            credit: Condvar::new(),
            supervised: None,
            started_at: crate::store::now_millis(),
            workspace: None,
        }
    }

    fn with_sink(mut self, sink: Option<Arc<dyn PtySink>>) -> Self {
        self.supervised = sink;
        self
    }

    #[cfg(test)]
    fn emit(&self, bytes: usize) {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).emitted += bytes as u64;
    }

    fn ack(&self, processed: u64) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.acked = state.acked.max(processed.min(state.emitted));
        self.credit.notify_all();
    }

    /// Blocks while the renderer is behind. Returns false once the child is gone.
    fn wait_for_credit(&self) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if in_flight(&state) < FLOW_HIGH {
            return true;
        }
        while in_flight(&state) >= FLOW_LOW {
            if self.exited.load(Ordering::Acquire) {
                return false;
            }
            state = self.credit.wait_timeout(state, FLOW_POLL).unwrap_or_else(|e| e.into_inner()).0;
        }
        true
    }
}

fn in_flight(state: &PtyState) -> u64 {
    state.emitted.saturating_sub(state.acked)
}

#[derive(Debug, PartialEq)]
enum Forward {
    Send,
    /// Already behind; the resync that says so went out with the first drop.
    Drop,
    Resync,
}

/// What a supervised PTY does with a frame already in its ring, `emitted`
/// counting it. With nobody watching the first frame past the window trips
/// a resync nobody hears, and the rest drop until someone attaches.
fn forward(state: &mut PtyState) -> Forward {
    if state.behind {
        return Forward::Drop;
    }
    if in_flight(state) <= VIEWER_HIGH {
        return Forward::Send;
    }
    state.behind = true;
    Forward::Resync
}

struct Inner {
    /// Held across remove/spawn/insert. Every RPC lands on its own blocking
    /// thread, so without it two spawns for one id both find the map empty and
    /// the second insert drops a live child nothing can reach again.
    spawning: Mutex<()>,
    sessions: Mutex<HashMap<String, Arc<LivePty>>>,
    streams: Mutex<HashMap<u32, String>>,
    /// Terminals whose process ended on its own, and its exit code, the oldest
    /// first. A window that was away then missed the event; without this it
    /// could not tell an end from a daemon that restarted, and would start over
    /// what had finished.
    ended: Mutex<VecDeque<(String, Option<i32>)>>,
    next_stream: AtomicU32,
    events: Mutex<Option<Arc<dyn PtyEvents>>>,
    /// The daemon is going down: the processes it ends on the way out were not
    /// done, so no exit is announced for them. A window that finds them gone
    /// once a daemon answers again starts them over.
    closing: AtomicBool,
    /// Where each terminal's process group is recorded while it has members,
    /// so the next `crewd` can end what a crashed one left running.
    registry: Option<Arc<crate::agent_groups::Registry>>,
}

#[derive(Clone)]
pub struct PtyHost {
    inner: Arc<Inner>,
}

impl Default for PtyHost {
    fn default() -> Self {
        Self::new()
    }
}

impl PtyHost {
    pub fn new() -> Self {
        Self::build(None)
    }

    /// Like `new`, recording every terminal's process group in `registry`.
    pub fn with_registry(registry: Arc<crate::agent_groups::Registry>) -> Self {
        Self::build(Some(registry))
    }

    fn build(registry: Option<Arc<crate::agent_groups::Registry>>) -> Self {
        Self {
            inner: Arc::new(Inner {
                spawning: Mutex::new(()),
                sessions: Mutex::new(HashMap::new()),
                streams: Mutex::new(HashMap::new()),
                ended: Mutex::new(VecDeque::new()),
                next_stream: AtomicU32::new(1),
                events: Mutex::new(None),
                closing: AtomicBool::new(false),
                registry,
            }),
        }
    }

    pub fn set_events(&self, events: Arc<dyn PtyEvents>) {
        *self.inner.events.lock().unwrap_or_else(|e| e.into_inner()) = Some(events);
    }

    fn events(&self) -> Option<Arc<dyn PtyEvents>> {
        self.inner.events.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn insert(&self, id: String, live: Arc<LivePty>) {
        let stream_id = live.stream_id;
        let pid = live.pid;
        self.forget_end(&id);
        let replaced = self.inner.sessions.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), live);
        if let Some(prev) = replaced {
            tracing::warn!(%id, pid, replaced_pid = prev.pid, "pty.replaced_live");
            let _ = terminate(&prev);
            close_fd(prev.master_fd);
        }
        self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).insert(stream_id, id);
    }

    fn get(&self, id: &str) -> Option<Arc<LivePty>> {
        self.inner.sessions.lock().unwrap_or_else(|e| e.into_inner()).get(id).cloned()
    }

    fn get_stream(&self, stream_id: u32) -> Option<Arc<LivePty>> {
        let id = self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).get(&stream_id).cloned()?;
        self.get(&id)
    }

    fn remove(&self, id: &str) -> Option<Arc<LivePty>> {
        let live = self.inner.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(id)?;
        self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).remove(&live.stream_id);
        Some(live)
    }

    fn remove_if_pid(&self, id: &str, pid: u32) -> Option<Arc<LivePty>> {
        let mut sessions = self.inner.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if sessions.get(id).map(|live| live.pid) != Some(pid) {
            return None;
        }
        let live = sessions.remove(id)?;
        drop(sessions);
        self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).remove(&live.stream_id);
        Some(live)
    }

    /// Takes the ended process out of the host, and says whether it was still
    /// `id`'s. Under one lock, so an attach that misses it finds how it ended.
    fn end(&self, id: &str, live: &LivePty, code: Option<i32>) -> bool {
        let mut ended = self.inner.ended.lock().unwrap_or_else(|e| e.into_inner());
        if self.remove_if_pid(id, live.pid).is_none() {
            return false;
        }
        // A supervised process's end is in its run's log.
        if live.supervised.is_none() && !self.inner.closing.load(Ordering::Acquire) {
            ended.retain(|(other, _)| other != id);
            if ended.len() == ENDED_CAP {
                ended.pop_front();
            }
            ended.push_back((id.to_string(), code));
        }
        true
    }

    fn forget_end(&self, id: &str) {
        self.inner.ended.lock().unwrap_or_else(|e| e.into_inner()).retain(|(other, _)| other != id);
    }

    /// The exit code of `id`'s process, if it ended on its own and nothing has
    /// started or closed that terminal since.
    pub fn ended(&self, id: &str) -> Option<Option<i32>> {
        let ended = self.inner.ended.lock().unwrap_or_else(|e| e.into_inner());
        ended.iter().find(|(other, _)| other == id).map(|(_, code)| *code)
    }

    /// From here on no exit is announced: whatever ends now, ends because the
    /// daemon does. Called before anything is stopped, since a CLI may get the
    /// same signal and be gone before `kill_all` reaches it.
    pub fn begin_shutdown(&self) {
        self.inner.closing.store(true, Ordering::Release);
    }

    pub fn kill_all(&self) {
        let _spawning = self.inner.spawning.lock().unwrap_or_else(|e| e.into_inner());
        let kids: Vec<Arc<LivePty>> = {
            let mut map = self.inner.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, live)| live).collect()
        };
        self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).clear();
        tracing::info!(count = kids.len(), "pty.kill_all");
        let waits: Vec<_> = kids
            .into_iter()
            .filter_map(|live| {
                let wait = terminate(&live);
                close_fd(live.master_fd);
                wait
            })
            .collect();
        for wait in waits {
            let _ = wait.join();
        }
    }

    /// Like `spawn_with`, but a process still running under `id` is kept: it
    /// gets the new size and its stream id comes back. A window that opens
    /// again (a reload, an update, a relaunch) finds the terminal it left.
    pub fn open(
        &self,
        id: String,
        cwd: String,
        command: Vec<String>,
        cols: u16,
        rows: u16,
        options: SpawnOptions,
    ) -> Result<u32, String> {
        let _spawning = self.inner.spawning.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(live) = self.get(&id).filter(|live| !live.exited.load(Ordering::Acquire)) {
            let _ = resize_fd(live.master_fd, cols.max(2), rows.max(2));
            return Ok(live.stream_id);
        }
        if let Some(prev) = self.remove(&id) {
            let _ = terminate(&prev);
            close_fd(prev.master_fd);
        }
        self.spawn_locked(id, cwd, command, cols, rows, options)
    }

    /// `command` empty spawns the login shell; otherwise argv[0] is resolved on PATH.
    pub fn spawn(
        &self,
        id: String,
        cwd: String,
        command: Vec<String>,
        cols: u16,
        rows: u16,
        dark: Option<bool>,
    ) -> Result<u32, String> {
        self.spawn_with(id, cwd, command, cols, rows, SpawnOptions { dark, ..SpawnOptions::default() })
    }

    pub fn spawn_with(
        &self,
        id: String,
        cwd: String,
        command: Vec<String>,
        cols: u16,
        rows: u16,
        options: SpawnOptions,
    ) -> Result<u32, String> {
        let _spawning = self.inner.spawning.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(prev) = self.remove(&id) {
            tracing::info!(%id, pid = prev.pid, "pty.respawn_terminates");
            let _ = terminate(&prev);
            close_fd(prev.master_fd);
        }
        self.spawn_locked(id, cwd, command, cols, rows, options)
    }

    /// `spawn_with` once the spawning lock is held and `id` is free.
    fn spawn_locked(
        &self,
        id: String,
        cwd: String,
        command: Vec<String>,
        cols: u16,
        rows: u16,
        options: SpawnOptions,
    ) -> Result<u32, String> {
        spawn_unix(self, id, cwd, command, cols.max(2), rows.max(2), options)
    }

    /// Sends `signal` to the child's whole process group, so a server's
    /// workers stop and pause along with it.
    pub fn signal_group(&self, id: &str, signal: i32) -> Result<(), String> {
        let live = self.get(id).ok_or_else(|| "Process is not running".to_string())?;
        // Once reaped the kernel may hand this pid to another process.
        if live.pid <= 1 || live.exited.load(Ordering::Acquire) {
            return Err("Process is not running".into());
        }
        if unsafe { libc::kill(-(live.pid as i32), signal) } != 0 {
            return Err(os_err("Failed to signal the process"));
        }
        Ok(())
    }

    pub fn pid(&self, id: &str) -> Option<u32> {
        self.get(id).filter(|live| !live.exited.load(Ordering::Acquire)).map(|live| live.pid)
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let live = self.get(id).ok_or_else(|| "Terminal is not running".to_string())?;
        write_live(&live, data)
    }

    pub fn write_stream(&self, stream_id: u32, data: &[u8]) -> Result<(), String> {
        let live = self.get_stream(stream_id).ok_or_else(|| "Terminal is not running".to_string())?;
        write_live(&live, data)
    }

    pub fn session_of_stream(&self, stream_id: u32) -> Option<String> {
        self.inner.streams.lock().unwrap_or_else(|e| e.into_inner()).get(&stream_id).cloned()
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let live = self.get(id).ok_or_else(|| "Terminal is not running".to_string())?;
        resize_fd(live.master_fd, cols.max(2), rows.max(2))
    }

    /// Cumulative bytes xterm has parsed for this terminal.
    pub fn ack(&self, id: &str, processed: u64) {
        if let Some(live) = self.get(id) {
            live.ack(processed);
        }
    }

    pub fn attach<F>(&self, id: &str, from: u64, send: F) -> Result<PtyAttached, String>
    where
        F: FnOnce(&PtyAttached, u32, &[u8]),
    {
        let live = self.get(id).ok_or_else(|| "Terminal is not running".to_string())?;
        let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
        let start = from.max(state.ring.start);
        if live.supervised.is_some() || state.detached {
            // The replay is all this viewer has in flight: its credit starts
            // over from there, and live frames flow to it again.
            state.acked = start;
            state.behind = false;
            state.detached = false;
        } else if from < state.ring.start {
            state.acked = state.acked.max(state.ring.start);
            live.credit.notify_all();
        }
        let skip = start.saturating_sub(state.ring.start).min(state.ring.buf.len() as u64) as usize;
        state.unattended_since = None;
        let attached = PtyAttached { start, emitted: state.emitted };
        send(&attached, live.stream_id, &state.ring.buf[skip..]);
        drop(state);
        // The view missed bytes the ring let go. A TUI that draws by
        // difference (Claude Code, anything on Ink) wrote its frame once, long
        // before the tail it now replays, and only its changes since: without a
        // fresh frame the view keeps the changed cells and loses the rest.
        if from < start {
            self.redraw(id, live);
        }
        Ok(attached)
    }

    /// Has the child repaint by changing its width and putting it back: a
    /// SIGWINCH alone is not enough for a child that ignores one that changes
    /// nothing. The width goes back unless the window resized it meanwhile.
    fn redraw(&self, id: &str, live: Arc<LivePty>) {
        let Some((cols, rows)) = size_fd(live.master_fd) else {
            return;
        };
        let narrow = if cols > 2 { cols - 1 } else { cols + 1 };
        if resize_fd(live.master_fd, narrow, rows).is_err() {
            return;
        }
        let host = self.clone();
        let id = id.to_string();
        thread::spawn(move || {
            let emitted = || live.state.lock().unwrap_or_else(|e| e.into_inner()).emitted;
            let before = emitted();
            let started = Instant::now();
            thread::sleep(REDRAW_HOLD_MIN);
            while emitted() == before && started.elapsed() < REDRAW_HOLD_MAX {
                thread::sleep(Duration::from_millis(10));
            }
            // Only this process's own master: a kill or a respawn closed it.
            let _spawning = host.inner.spawning.lock().unwrap_or_else(|e| e.into_inner());
            let current = host.get(&id).is_some_and(|now| Arc::ptr_eq(&now, &live));
            if current && !live.exited.load(Ordering::Acquire) && size_fd(live.master_fd) == Some((narrow, rows)) {
                let _ = resize_fd(live.master_fd, cols, rows);
            }
        });
    }

    /// Nobody watches it any more, but it runs on: until the next attach it
    /// drains without waiting for credit, into the ring a reattach replays.
    /// The stream id it had, for whoever has to stop sending its frames.
    pub fn detach(&self, id: &str) -> Option<u32> {
        let live = self.get(id)?;
        if live.supervised.is_none() {
            let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
            state.detached = true;
            state.unattended_since.get_or_insert_with(crate::store::now_millis);
            state.acked = state.emitted;
            live.credit.notify_all();
        }
        Some(live.stream_id)
    }

    /// The last window attached to `stream_id` went away, closed or its Mac
    /// asleep: the terminal is detached as a closed tab's is, and a CLI left
    /// working does not stop at a full terminal nobody will read.
    pub fn unwatch(&self, stream_id: u32) {
        if let Some(id) = self.session_of_stream(stream_id) {
            let _ = self.detach(&id);
        }
    }

    /// `unwatch` for whoever tracks the windows, without keeping the host alive.
    pub fn unwatcher(&self) -> impl Fn(u32) + Send + Sync + 'static {
        let inner = Arc::downgrade(&self.inner);
        move |stream_id| {
            if let Some(inner) = inner.upgrade() {
                PtyHost { inner }.unwatch(stream_id);
            }
        }
    }

    /// What the shell of `id` is at.
    pub fn at_work(&self, id: &str) -> Result<AtWork, String> {
        let pid = self.pid(id).ok_or_else(|| "Terminal is not running".to_string())?;
        Ok(Processes::read().at_work(pid))
    }

    /// The terminals that are running, oldest first. A supervised process is not one: it has its own list.
    pub fn list(&self) -> Vec<PtyEntry> {
        let mut live: Vec<(String, Arc<LivePty>)> = self
            .inner
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|(_, live)| live.supervised.is_none() && !live.exited.load(Ordering::Acquire))
            .map(|(id, live)| (id.clone(), live.clone()))
            .collect();
        live.sort_by(|a, b| (a.1.started_at, &a.0).cmp(&(b.1.started_at, &b.0)));
        let processes = Processes::read();
        live.into_iter()
            .map(|(id, live)| PtyEntry {
                id,
                pid: live.pid,
                workspace: live.workspace.clone(),
                started_at: live.started_at,
                unattended_since: live.state.lock().unwrap_or_else(|e| e.into_inner()).unattended_since,
                at_work: processes.at_work(live.pid),
            })
            .collect()
    }

    pub fn is_live(&self, id: &str) -> bool {
        self.get(id).is_some()
    }

    pub fn kill(&self, id: &str) {
        let _spawning = self.inner.spawning.lock().unwrap_or_else(|e| e.into_inner());
        self.forget_end(id);
        match self.remove(id) {
            Some(live) => {
                tracing::info!(%id, pid = live.pid, "pty.kill");
                let _ = terminate(&live);
                close_fd(live.master_fd);
            }
            None => tracing::debug!(%id, "pty.kill_found_nothing"),
        }
    }
}

impl Drop for PtyHost {
    fn drop(&mut self) {
        if Arc::strong_count(&self.inner) == 1 {
            self.kill_all();
        }
    }
}

fn write_live(live: &LivePty, data: &[u8]) -> Result<(), String> {
    let mut writer = live.writer.lock().unwrap_or_else(|e| e.into_inner());
    writer.write_all(data).and_then(|_| writer.flush()).map_err(|e| format!("Failed to write to terminal: {e}"))
}

#[allow(clippy::too_many_arguments)]
fn spawn_unix(
    host: &PtyHost,
    id: String,
    cwd: String,
    command: Vec<String>,
    cols: u16,
    rows: u16,
    options: SpawnOptions,
) -> Result<u32, String> {
    use std::fs::File;
    use std::os::unix::io::FromRawFd;

    let SpawnOptions { env, supervised: sink, dark, workspace } = options;
    let workdir = working_dir(&cwd);
    let (program, args) = match command.split_first() {
        Some((program, args)) => (program.clone(), args.to_vec()),
        None => default_shell(),
    };
    let (master, slave) = match open_pty(cols, rows) {
        Ok(pair) => pair,
        Err(err) => return Err(err),
    };
    let mut cmd = match pty_command(&program, &args, &workdir, slave, dark) {
        Ok(cmd) => cmd,
        Err(err) => {
            close_fd(master);
            close_fd(slave);
            return Err(err);
        }
    };
    cmd.envs(env);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            close_fd(master);
            close_fd(slave);
            tracing::warn!(%id, program = %program_name(&program), error = %crate::trace::error_text(&e.to_string()), "pty.spawn_failed");
            return Err(format!("Failed to start {program}: {e}"));
        }
    };
    close_fd(slave);
    let pid = child.id();
    let spawned = Instant::now();
    // The program, never its arguments or what it prints.
    tracing::info!(%id, pid, program = %program_name(&program), supervised = sink.is_some(), "pty.spawn");
    // setsid() made the child its own group. Recorded before anything can fail,
    // and dropped only once nobody is left in it.
    let registry = host.inner.registry.clone();
    if let Some(registry) = &registry {
        registry.add(pid);
    }

    let dups = dup_fd(master).and_then(|reader| match dup_fd(master) {
        Ok(writer) => Ok((reader, writer)),
        Err(err) => {
            close_fd(reader);
            Err(err)
        }
    });
    let (reader, writer) = match dups {
        Ok(pair) => pair,
        Err(err) => {
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
            close_fd(master);
            thread::spawn(move || {
                let _ = child.wait();
                forget_group_when_empty(registry, pid);
            });
            return Err(err);
        }
    };
    let reader = unsafe { File::from_raw_fd(reader) };
    let writer = unsafe { File::from_raw_fd(writer) };

    let stream_id = host.inner.next_stream.fetch_add(1, Ordering::Relaxed);
    let mut live = LivePty::new(Box::new(writer), master, pid, stream_id).with_sink(sink.clone());
    live.workspace = workspace;
    let live = Arc::new(live);
    host.insert(id.clone(), live.clone());

    let data_host = host.clone();
    let data_live = live.clone();
    let (drained_tx, drained_rx) = std::sync::mpsc::channel::<()>();
    thread::spawn(move || {
        // Dropped on every way out of the loop, which is what an exit waits on.
        let _drained = drained_tx;
        let supervised = data_live.supervised.is_some();
        let mut file = reader;
        let fd = file.as_raw_fd();
        let mut buf = vec![0_u8; READ_CHUNK];
        let mut acc = Vec::with_capacity(READ_CHUNK);
        let mut last_emit = Instant::now();
        loop {
            if acc.is_empty() {
                if !supervised && !data_live.wait_for_credit() {
                    break;
                }
                match file.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        acc.extend_from_slice(&buf[..n]);
                        last_emit = Instant::now();
                    }
                }
            } else if should_flush(acc.len(), last_emit.elapsed())
                || !wait_readable(fd, PTY_COALESCE.saturating_sub(last_emit.elapsed()))
            {
                flush(&data_host, &data_live, stream_id, &acc);
                acc.clear();
                last_emit = Instant::now();
            } else {
                match file.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => acc.extend_from_slice(&buf[..n]),
                }
            }
        }
        flush(&data_host, &data_live, stream_id, &acc);
    });

    let wait_host = host.clone();
    thread::spawn(move || {
        let status = child.wait().ok();
        let code = status.as_ref().and_then(|status| status.code());
        #[cfg(unix)]
        let signal = status.as_ref().and_then(std::os::unix::process::ExitStatusExt::signal);
        #[cfg(not(unix))]
        let signal: Option<i32> = None;
        tracing::info!(%id, pid, code, signal, duration_ms = crate::trace::ms(spawned.elapsed()), "pty.exit");
        forget_group_when_empty(registry, pid);
        if sink.is_some() {
            // The child's last words are still in the master: the exit must
            // not reach the log, or a viewer, ahead of them.
            let _ = drained_rx.recv_timeout(DRAIN_ON_EXIT);
        }
        live.exited.store(true, Ordering::Release);
        live.credit.notify_all();
        // A respawn reuses the id; a stale wait thread must not evict the new
        // PTY from the host or paint its exit onto it.
        if wait_host.end(&id, &live, code) {
            close_fd(live.master_fd);
            let closing = wait_host.inner.closing.load(Ordering::Acquire);
            if let (Some(events), false) = (wait_host.events(), closing) {
                events.exit(&id, code);
            }
        }
        // A replaced child reports too: the supervisor tells its runs apart.
        if let Some(sink) = sink {
            sink.exit(code);
        }
    });

    Ok(stream_id)
}

/// The command for `program` with the PTY slave as its terminal. Whatever
/// else crewd holds, other terminals' masters and what Electron handed it,
/// stays behind: a CLI holding a master never sees its terminal hang up when
/// crewd dies.
fn program_name(program: &str) -> String {
    std::path::Path::new(program).file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
}

fn pty_command(
    program: &str,
    args: &[String],
    workdir: &std::path::Path,
    slave: i32,
    dark: Option<bool>,
) -> Result<std::process::Command, String> {
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(workdir)
        .stdin(dup_stdio(slave)?)
        .stdout(dup_stdio(slave)?)
        .stderr(dup_stdio(slave)?)
        .env("TERM", "xterm-256color")
        .env("COLORTERM", "truecolor")
        .env("TERM_PROGRAM", "Crew")
        .env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"))
        // supports-hyperlinks only knows a few TERM_PROGRAM values, so without
        // this CLIs print bare paths instead of the OSC 8 links xterm renders.
        .env("FORCE_HYPERLINK", "1")
        .env("PWD", workdir);
    // A GUI app inherits no locale from launchd; without UTF-8 the box drawing
    // and emoji agents print come out as mojibake.
    if std::env::var_os("LANG").is_none_or(|lang| lang.is_empty()) {
        cmd.env("LANG", "en_US.UTF-8");
    }
    apply_path(&mut cmd);
    if let Some(home) = home_dir() {
        cmd.env("HOME", &home);
    }
    crate::child_env::scrub(&mut cmd);
    // After the scrub: `crew` typed in a terminal reaches this daemon, not
    // whichever one the installed app runs.
    cmd.env("CREW_DATA_DIR", &crate::paths::layout().data);
    // The background as rxvt spells it (white 15, black 0). An OSC 11 reply has
    // to cross the network from the window, and CLIs that wait a few dozen ms
    // for it (some wait 60) then guess dark without this.
    if let Some(dark) = dark {
        cmd.env("COLORFGBG", if dark { "15;0" } else { "0;15" });
    }
    // A parent that disabled colour for its own logs must not decide for the terminal.
    cmd.env_remove("NO_COLOR");
    for key in ["FORCE_COLOR", "CLICOLOR"] {
        if std::env::var_os(key).is_some_and(|value| value == "0") {
            cmd.env_remove(key);
        }
    }

    // setsid() fails with EPERM if the child is already a group leader, so no
    // process_group(0) before it.
    let slave_fd = slave;
    let fd_limit = fd_limit();
    unsafe {
        cmd.pre_exec(move || {
            if libc::setsid() < 0 {
                return Err(std::io::Error::last_os_error());
            }
            let _ = libc::ioctl(0, libc::TIOCSCTTY as _, 0);
            if slave_fd > 2 {
                libc::close(slave_fd);
            }
            // std dup2s the slave copies onto 0/1/2, which clears their
            // close-on-exec, except when a copy already sat on its target.
            for fd in 0..=2 {
                libc::fcntl(fd, libc::F_SETFD, 0);
            }
            cloexec_above_stderr(fd_limit);
            Ok(())
        });
    }
    Ok(cmd)
}

fn home_dir() -> Option<String> {
    std::env::var("HOME").ok().filter(|home| !home.is_empty())
}

fn working_dir(cwd: &str) -> PathBuf {
    let path = PathBuf::from(cwd);
    if path.is_dir() {
        return path;
    }
    home_dir().map(PathBuf::from).unwrap_or(path)
}

fn default_shell() -> (String, Vec<String>) {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let login =
        matches!(std::path::Path::new(&shell).file_name().and_then(|name| name.to_str()), Some("zsh" | "bash" | "sh" | "fish"));
    let args = if login { vec!["-l".to_string()] } else { Vec::new() };
    (shell, args)
}

fn apply_path(cmd: &mut std::process::Command) {
    cmd.env("PATH", crate::shell_path::joined());
}

/// Drops a terminal's group from the registry once nobody is left in it. A
/// member the leader left running is not killed here: the user may have
/// meant it to outlive the shell. It stays listed, for a later sweep to end
/// if `crewd` itself goes down first.
fn forget_group_when_empty(registry: Option<Arc<crate::agent_groups::Registry>>, pid: u32) {
    let Some(registry) = registry else { return };
    thread::spawn(move || {
        while unsafe { libc::kill(-(pid as i32), 0) } == 0 {
            thread::sleep(Duration::from_secs(1));
        }
        registry.remove(pid);
    });
}

/// The child was started with setsid(), so its pid is also its process group.
fn terminate(live: &Arc<LivePty>) -> Option<thread::JoinHandle<()>> {
    if live.pid <= 1 || live.exited.load(Ordering::Acquire) {
        return None;
    }
    let ipid = live.pid as i32;
    unsafe {
        libc::kill(ipid, libc::SIGHUP);
        libc::kill(-ipid, libc::SIGHUP);
        libc::kill(ipid, libc::SIGTERM);
        libc::kill(-ipid, libc::SIGTERM);
    }
    let live = live.clone();
    Some(thread::spawn(move || {
        thread::sleep(KILL_ESCALATE);
        // Once reaped the kernel may hand this pid to another process.
        if live.exited.load(Ordering::Acquire) {
            return;
        }
        unsafe {
            libc::kill(ipid, libc::SIGKILL);
            libc::kill(-ipid, libc::SIGKILL);
        }
    }))
}

/// Both ends are close-on-exec from the start: another terminal spawning on
/// another thread must not carry this one's master into its CLI.
fn open_pty(cols: u16, rows: u16) -> Result<(i32, i32), String> {
    // glibc hands the flags to open(2); macOS rejects any beyond these two,
    // so there the flag goes on right after, a window only a fork on another
    // thread in those few instructions could hit, and pre_exec covers that.
    #[cfg(target_os = "linux")]
    let flags = libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC;
    #[cfg(not(target_os = "linux"))]
    let flags = libc::O_RDWR | libc::O_NOCTTY;
    let master = unsafe { libc::posix_openpt(flags) };
    if master < 0 {
        return Err(os_err("Failed to open terminal"));
    }
    set_cloexec(master);
    if unsafe { libc::grantpt(master) } != 0 || unsafe { libc::unlockpt(master) } != 0 {
        close_fd(master);
        return Err(os_err("Failed to unlock terminal"));
    }
    let name = unsafe { libc::ptsname(master) };
    if name.is_null() {
        close_fd(master);
        return Err(os_err("Failed to resolve terminal name"));
    }
    let slave = unsafe { libc::open(name, libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC) };
    if slave < 0 {
        close_fd(master);
        return Err(os_err("Failed to open terminal slave"));
    }
    if let Err(err) = resize_fd(master, cols, rows) {
        close_fd(master);
        close_fd(slave);
        return Err(err);
    }
    Ok((master, slave))
}

fn resize_fd(fd: i32, cols: u16, rows: u16) -> Result<(), String> {
    let size = libc::winsize { ws_row: rows, ws_col: cols, ws_xpixel: 0, ws_ypixel: 0 };
    if unsafe { libc::ioctl(fd, libc::TIOCSWINSZ, &size) } != 0 {
        return Err(os_err("Failed to resize terminal"));
    }
    Ok(())
}

fn size_fd(fd: i32) -> Option<(u16, u16)> {
    let mut size = libc::winsize { ws_row: 0, ws_col: 0, ws_xpixel: 0, ws_ypixel: 0 };
    if fd < 0 || unsafe { libc::ioctl(fd, libc::TIOCGWINSZ, &mut size) } != 0 {
        return None;
    }
    Some((size.ws_col, size.ws_row))
}

fn dup_fd(fd: i32) -> Result<i32, String> {
    let next = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0) };
    if next < 0 {
        return Err(os_err("Failed to duplicate terminal"));
    }
    Ok(next)
}

fn dup_stdio(fd: i32) -> Result<std::process::Stdio, String> {
    use std::os::unix::io::FromRawFd;
    let next = dup_fd(fd)?;
    Ok(unsafe { std::process::Stdio::from_raw_fd(next) })
}

fn set_cloexec(fd: i32) {
    unsafe {
        let flags = libc::fcntl(fd, libc::F_GETFD);
        if flags >= 0 {
            libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
        }
    }
}

/// Where the child stops looking for descriptors to mark. Read before the
/// fork: nothing between fork and exec may allocate or take a lock.
fn fd_limit() -> i32 {
    const FLOOR: i32 = 1024;
    const CAP: i32 = 1 << 16;
    let mut limit = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) } != 0 {
        return CAP;
    }
    i32::try_from(limit.rlim_cur).unwrap_or(CAP).clamp(FLOOR, CAP)
}

/// Marks every descriptor above stderr close-on-exec, in the forked child.
/// Marked rather than closed: std reports a failed exec through a pipe of its
/// own that has to stay open until the exec. Async-signal-safe, no allocation.
fn cloexec_above_stderr(limit: i32) {
    #[cfg(target_os = "linux")]
    unsafe {
        // Linux 5.11+. Older kernels answer ENOSYS or EINVAL and take the loop.
        let all = libc::syscall(libc::SYS_close_range, 3 as libc::c_uint, libc::c_uint::MAX, libc::CLOSE_RANGE_CLOEXEC);
        if all == 0 {
            return;
        }
    }
    // macOS has no close_range; F_SETFD on a closed descriptor is a cheap EBADF.
    for fd in 3..limit {
        unsafe {
            libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        }
    }
}

fn close_fd(fd: i32) {
    if fd >= 0 {
        unsafe {
            libc::close(fd);
        }
    }
}

fn os_err(ctx: &str) -> String {
    format!("{ctx}: {}", std::io::Error::last_os_error())
}

/// The sink goes first: it is the record, and must not wait on any viewer.
fn flush(host: &PtyHost, live: &LivePty, stream_id: u32, bytes: &[u8]) {
    if bytes.is_empty() {
        return;
    }
    if let Some(sink) = &live.supervised {
        sink.output(bytes);
    }
    emit_data(host, stream_id, bytes);
}

fn emit_data(host: &PtyHost, stream_id: u32, bytes: &[u8]) {
    if bytes.is_empty() {
        return;
    }
    if let Some(live) = host.get_stream(stream_id) {
        let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
        state.ring.push(bytes);
        state.emitted += bytes.len() as u64;
        if state.detached {
            state.acked = state.emitted;
        }
        if live.supervised.is_some() {
            match forward(&mut state) {
                Forward::Send => {}
                Forward::Drop => return,
                Forward::Resync => {
                    // Under the state lock, like the frames: a viewer sees
                    // the resync after the last frame it was sent, never before.
                    let id = host.session_of_stream(stream_id);
                    if let (Some(events), Some(id)) = (host.events(), id) {
                        events.resync(&id);
                    }
                    return;
                }
            }
        }
        if let Some(events) = host.events() {
            events.data(stream_id, bytes);
        }
        return;
    }
    if let Some(events) = host.events() {
        events.data(stream_id, bytes);
    }
}

fn should_flush(buffered: usize, since: Duration) -> bool {
    buffered >= READ_CHUNK || since >= PTY_COALESCE
}

fn wait_readable(fd: i32, timeout: Duration) -> bool {
    if timeout.is_zero() {
        return false;
    }
    let mut pollfd = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
    let ms = timeout.as_millis().min(i32::MAX as u128) as i32;
    unsafe { libc::poll(&mut pollfd, 1, ms) > 0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marker_children(marker: &str) -> usize {
        let out = std::process::Command::new("pgrep").args(["-f", marker]).output().expect("pgrep failed");
        String::from_utf8_lossy(&out.stdout).lines().filter(|l| !l.is_empty()).count()
    }

    #[test]
    fn concurrent_spawns_on_one_id_leave_a_single_child() {
        // A script named after the marker, rather than `exec -a`: that is a
        // bashism, and /bin/sh is dash on most Linux.
        let marker = format!("crew_pty_race_{}", std::process::id());
        let script = crate::test_dir::root().join(format!("{marker}.sh"));
        // No `exec`: the shell has to stay, because its command line is what
        // carries the marker that pgrep looks for.
        std::fs::write(&script, "sleep 30\n").expect("write marker script");
        let host = PtyHost::new();
        let id = "session:concurrent".to_string();
        let command = vec!["/bin/sh".to_string(), script.to_string_lossy().into_owned()];
        // Without the barrier the threads rarely overlap inside spawn, and the
        // overlap is exactly what this guards.
        let gate = Arc::new(std::sync::Barrier::new(2));
        let handles: Vec<_> = (0..2)
            .map(|_| {
                let host = host.clone();
                let id = id.clone();
                let command = command.clone();
                let gate = gate.clone();
                thread::spawn(move || {
                    gate.wait();
                    host.spawn(id, "/".to_string(), command, 80, 24, None)
                })
            })
            .collect();
        for handle in handles {
            handle.join().expect("spawn thread panicked").expect("spawn failed");
        }
        thread::sleep(Duration::from_millis(300));
        let spawned = marker_children(&marker);

        host.kill(&id);
        thread::sleep(KILL_ESCALATE + Duration::from_millis(700));
        let survivors = marker_children(&marker);
        let _ = std::process::Command::new("pkill").args(["-f", &marker]).status();
        let _ = std::fs::remove_file(&script);

        assert_eq!(spawned, 1, "two concurrent spawns left {spawned} children");
        assert_eq!(survivors, 0, "kill left {survivors} children running");
    }

    /// How far a child that counts its writes got, once it stops moving or after `within`.
    fn settled_count(path: &std::path::Path, within: Duration) -> (u64, bool) {
        // The child truncates the file on every count; a read can land in between.
        let read = || {
            (0..200)
                .find_map(|_| {
                    let count = std::fs::read_to_string(path).ok().and_then(|s| s.trim().parse::<u64>().ok());
                    if count.is_none() {
                        thread::sleep(Duration::from_millis(1));
                    }
                    count
                })
                .unwrap_or(0)
        };
        let started = Instant::now();
        let mut last = read();
        while started.elapsed() < within {
            thread::sleep(Duration::from_millis(400));
            let now = read();
            if now == last {
                return (now, true);
            }
            last = now;
        }
        (last, false)
    }

    // A window that is closed, or whose Mac sleeps, acks nothing: the CLI it
    // left working must not stop at a full terminal.
    #[test]
    fn a_terminal_runs_on_once_its_window_goes() {
        let counter = crate::test_dir::root().join(format!("crew_pty_unwatched_{}", std::process::id()));
        let script = format!("i=0; while true; do i=$((i+1)); echo $i > {}; printf '%01000d' 0; done", counter.display());
        let host = PtyHost::new();
        let id = "session:unwatched".to_string();
        let command = vec!["/bin/sh".to_string(), "-c".to_string(), script];
        let stream = host.spawn(id.clone(), "/".into(), command, 80, 24, None).expect("spawn");
        // A window attaches and never acks: the child stops at the window's limit.
        host.attach(&id, 0, |_, _, _| {}).expect("attach");
        let (held, stalled) = settled_count(&counter, Duration::from_secs(10));
        assert!(stalled, "a window that acks nothing must hold the child back");

        // That window goes: the child runs again.
        host.unwatch(stream);
        let (after, _) = settled_count(&counter, Duration::from_secs(2));
        host.kill(&id);
        let _ = std::fs::remove_file(&counter);
        assert!(after > held + 50, "the child stayed at {held} once nobody watched ({after})");
    }

    #[test]
    fn open_keeps_a_live_process() {
        let host = PtyHost::new();
        let id = "session:reuse".to_string();
        let command = vec!["/bin/sh".to_string(), "-c".to_string(), "sleep 30".to_string()];
        let first = host.open(id.clone(), "/".into(), command.clone(), 80, 24, SpawnOptions::default()).expect("first open");
        let pid = host.get(&id).expect("live").pid;
        let second = host.open(id.clone(), "/".into(), command, 100, 30, SpawnOptions::default()).expect("second open");
        assert_eq!(first, second, "open replaced the stream");
        assert_eq!(host.get(&id).expect("still live").pid, pid, "open replaced the process");
        host.kill(&id);
    }

    #[test]
    fn attach_past_the_ring_has_the_child_redraw_at_its_own_size() {
        let host = PtyHost::new();
        let id = "session:redraw".to_string();
        let script = "trap 'printf W' WINCH; while :; do sleep 0.02; done";
        let command = vec!["/bin/sh".to_string(), "-c".to_string(), script.to_string()];
        host.open(id.clone(), "/".into(), command, 80, 24, SpawnOptions::default()).expect("open");
        let live = host.get(&id).expect("live");
        let winches = || live.state.lock().unwrap_or_else(|e| e.into_inner()).ring.buf.iter().filter(|b| **b == b'W').count();

        // Within the ring: the replay is whole, and the child is left alone.
        host.attach(&id, 0, |_, _, _| {}).expect("attach");
        thread::sleep(Duration::from_millis(300));
        assert_eq!(winches(), 0, "a whole replay made the child redraw");

        // Past it: the child is narrowed, redraws, and gets its width back.
        live.state.lock().unwrap_or_else(|e| e.into_inner()).ring.start = 1_000;
        host.attach(&id, 0, |_, _, _| {}).expect("attach");
        let deadline = Instant::now() + Duration::from_secs(3);
        while winches() < 2 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(winches(), 2, "the child saw the width change and change back");
        assert_eq!(size_fd(live.master_fd), Some((80, 24)));
        host.kill(&id);
    }

    #[test]
    fn the_window_background_reaches_the_child_as_colorfgbg() {
        let colorfgbg = |dark| {
            let (master, slave) = open_pty(80, 24).expect("open pty");
            let cmd = pty_command("/bin/sh", &[], std::path::Path::new("/"), slave, dark).expect("command");
            close_fd(slave);
            close_fd(master);
            cmd.get_envs()
                .find(|(key, _)| *key == "COLORFGBG")
                .and_then(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
        };
        assert_eq!(colorfgbg(Some(true)).as_deref(), Some("15;0"));
        assert_eq!(colorfgbg(Some(false)).as_deref(), Some("0;15"));
        assert_eq!(colorfgbg(None), None);
    }

    fn pty_child(script: &str) -> (i32, std::process::Child) {
        let (master, slave) = open_pty(80, 24).expect("open pty");
        let args = vec!["-c".to_string(), script.to_string()];
        let child =
            pty_command("/bin/sh", &args, std::path::Path::new("/"), slave, None).expect("command").spawn().expect("spawn");
        close_fd(slave);
        (master, child)
    }

    fn exits_within(child: &mut std::process::Child, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        while Instant::now() < deadline {
            if child.try_wait().expect("try_wait").is_some() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = child.kill();
        let _ = child.wait();
        false
    }

    #[test]
    fn a_pty_child_inherits_nothing_but_its_terminal() {
        // Stands in for what Electron hands crewd: open, and not close-on-exec.
        let inherited = unsafe { libc::open(c"/dev/null".as_ptr(), libc::O_RDONLY) };
        assert!(inherited > 2);
        // A second terminal open at the same time, as another tab's would be.
        let (other_master, mut other) = pty_child("exec sleep 30");
        // Read from outside, off a child that opens nothing itself: `ls
        // /dev/fd` opens one or two of its own, by macOS version, and a shell
        // under a terminal keeps one of its own too.
        let (master, mut child) = pty_child("exec sleep 30");
        thread::sleep(Duration::from_millis(200));
        let fds = open_fds(child.id());
        let _ = child.kill();
        let _ = child.wait();
        close_fd(master);
        close_fd(other_master);
        let _ = other.kill();
        let _ = other.wait();
        close_fd(inherited);

        assert!(fds.contains(&0) && fds.contains(&2), "no listing: {fds:?}");
        assert!(fds.iter().all(|fd| *fd <= 2), "the child kept {fds:?}");
    }

    /// The descriptors another process has open, as its kernel lists them.
    fn open_fds(pid: u32) -> Vec<i32> {
        #[cfg(target_os = "linux")]
        {
            std::fs::read_dir(format!("/proc/{pid}/fd"))
                .expect("proc fd")
                .filter_map(|entry| entry.ok()?.file_name().to_str()?.parse().ok())
                .collect()
        }
        #[cfg(not(target_os = "linux"))]
        {
            let out = std::process::Command::new("lsof")
                .args(["-a", "-p", &pid.to_string(), "-d", "0-65535", "-F", "f"])
                .output()
                .expect("lsof");
            String::from_utf8_lossy(&out.stdout).lines().filter_map(|line| line.strip_prefix('f')?.parse().ok()).collect()
        }
    }

    #[test]
    fn a_running_terminal_is_listed_with_what_it_is_at_and_whether_anyone_watches() {
        let host = PtyHost::new();
        let folder = std::env::temp_dir().canonicalize().expect("tmp");
        let options = SpawnOptions { workspace: Some("w1".into()), ..SpawnOptions::default() };
        let script = vec!["/bin/bash".into(), "-c".into(), "set -m; sleep 30 & sleep 30; true".into()];
        host.spawn_with("t".into(), folder.to_string_lossy().into_owned(), script, 80, 24, options).expect("spawn");
        let mut at = host.at_work("t").expect("running");
        for _ in 0..200 {
            if at.busy && at.program.as_deref() == Some("sleep") {
                break;
            }
            thread::sleep(Duration::from_millis(10));
            at = host.at_work("t").expect("running");
        }
        assert_eq!((at.program.as_deref(), at.busy), (Some("sleep"), true));
        assert_eq!(at.folder.as_deref(), folder.to_str());
        let listed = &host.list()[0];
        assert_eq!((listed.id.as_str(), listed.workspace.as_deref()), ("t", Some("w1")));
        let since = listed.unattended_since.expect("nobody yet");
        assert!(since >= listed.started_at);
        host.attach("t", 0, |_, _, _| {}).expect("attach");
        assert_eq!(host.list()[0].unattended_since, None);
        host.detach("t");
        assert!(host.list()[0].unattended_since.is_some_and(|left| left >= since));
        host.kill("t");
        assert!(host.list().is_empty());
        assert!(host.at_work("t").is_err());
    }

    #[test]
    fn closing_its_master_hangs_up_the_child_while_other_terminals_live() {
        // Both masters are open while both children start, so each child
        // could inherit the other's master as well as its own.
        let (first_master, mut first) = pty_child("exec sleep 30");
        let (second_master, mut second) = pty_child("exec sleep 30");
        thread::sleep(Duration::from_millis(100));

        // What a crewd crash does to the first terminal: its master goes away.
        close_fd(first_master);
        let first_hung_up = exits_within(&mut first, Duration::from_secs(5));
        let second_alive = second.try_wait().expect("try_wait").is_none();
        close_fd(second_master);
        let second_hung_up = exits_within(&mut second, Duration::from_secs(5));

        assert!(first_hung_up, "the child outlived its terminal's master");
        assert!(second_alive, "closing one terminal hung up another");
        assert!(second_hung_up, "the second child outlived its master");
    }

    #[test]
    fn flush_waits_for_a_full_chunk_or_the_coalesce_window() {
        assert!(!should_flush(1, Duration::from_millis(1)));
        assert!(should_flush(READ_CHUNK, Duration::from_millis(1)));
        assert!(should_flush(1, PTY_COALESCE));
    }

    #[test]
    fn credit_blocks_past_high_water_until_acked_below_low() {
        let live = LivePty::new(Box::new(std::io::sink()), -1, 42, 1);
        live.emit(FLOW_HIGH as usize);
        live.ack(FLOW_HIGH - FLOW_LOW);
        assert!(live.wait_for_credit());
        live.emit(FLOW_HIGH as usize);
        live.exited.store(true, Ordering::Release);
        assert!(!live.wait_for_credit());
    }

    #[test]
    fn ack_ignores_processed_past_emitted() {
        let live = LivePty::new(Box::new(std::io::sink()), -1, 1, 1);
        live.emit(50);
        live.ack(1000);
        assert_eq!(live.state.lock().unwrap_or_else(|e| e.into_inner()).acked, 50);
    }

    #[test]
    fn attach_replays_from_the_ring_without_resetting_offsets() {
        let host = PtyHost::new();
        let live = Arc::new(LivePty::new(Box::new(std::io::sink()), -1, 1, 7));
        {
            let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
            state.ring.push(&[7; 64]);
            state.emitted = 64;
            state.acked = 10;
        }
        host.insert("t".into(), live.clone());
        let mut replay = Vec::new();
        let attached = host.attach("t", 0, |_, _, tail| replay.extend_from_slice(tail)).unwrap();
        assert_eq!(attached.start, 0);
        assert_eq!(attached.emitted, 64);
        assert_eq!(replay.as_slice(), &[7; 64]);
        let state = live.state.lock().unwrap_or_else(|e| e.into_inner());
        assert_eq!(state.acked, 10);
        assert_eq!(state.emitted, 64);
    }

    #[test]
    fn attach_advances_acked_over_a_wrapped_gap() {
        let host = PtyHost::new();
        let live = Arc::new(LivePty::new(Box::new(std::io::sink()), -1, 1, 7));
        {
            let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
            state.ring.start = 100;
            state.ring.buf.extend_from_slice(&[7; 64]);
            state.emitted = 164;
            state.acked = 0;
        }
        host.insert("t".into(), live.clone());
        let mut replay = Vec::new();
        let attached = host.attach("t", 0, |_, _, tail| replay.extend_from_slice(tail)).unwrap();
        assert_eq!(attached.start, 100);
        assert_eq!(attached.emitted, 164);
        assert_eq!(replay.len(), 64);
        assert_eq!(live.state.lock().unwrap_or_else(|e| e.into_inner()).acked, 100);
    }

    /// What the hub would have sent: frames per stream and resyncs per id.
    #[derive(Default)]
    struct Recorder {
        forwarded: std::sync::atomic::AtomicU64,
        resyncs: std::sync::atomic::AtomicU32,
    }

    impl PtyEvents for Recorder {
        fn data(&self, _stream_id: u32, bytes: &[u8]) {
            self.forwarded.fetch_add(bytes.len() as u64, Ordering::Relaxed);
        }
        fn exit(&self, _id: &str, _code: Option<i32>) {}
        fn resync(&self, _id: &str) {
            self.resyncs.fetch_add(1, Ordering::Relaxed);
        }
    }

    #[derive(Default)]
    struct Collect {
        bytes: std::sync::atomic::AtomicU64,
        exit: Mutex<Option<Option<i32>>>,
    }

    impl PtySink for Collect {
        fn output(&self, bytes: &[u8]) {
            self.bytes.fetch_add(bytes.len() as u64, Ordering::Relaxed);
        }
        fn exit(&self, code: Option<i32>) {
            *self.exit.lock().unwrap() = Some(code);
        }
    }

    fn emitted(host: &PtyHost, id: &str) -> u64 {
        host.get(id).map(|live| live.state.lock().unwrap_or_else(|e| e.into_inner()).emitted).unwrap_or(0)
    }

    fn flood(bytes: u64) -> Vec<String> {
        // `yes` never ends on its own; head closes the pipe once it has enough.
        vec!["/bin/sh".into(), "-c".into(), format!("yes 0123456789abcdef | head -c {bytes}")]
    }

    #[test]
    fn a_terminal_nobody_acks_stops_draining_at_the_high_water_mark() {
        let host = PtyHost::new();
        let recorder = Arc::new(Recorder::default());
        host.set_events(recorder.clone());
        host.spawn("t".into(), "/".into(), flood(20_000_000), 80, 24, None).expect("spawn");
        thread::sleep(Duration::from_millis(1500));
        let reached = emitted(&host, "t");
        host.kill("t");

        // One chunk may land past the check, and one more is being coalesced.
        assert!(reached >= FLOW_HIGH, "drained only {reached}");
        assert!(reached <= FLOW_HIGH + 2 * READ_CHUNK as u64, "drained {reached} with no credit");
        assert_eq!(recorder.resyncs.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn a_detached_terminal_drains_and_its_next_attach_takes_credit_again() {
        let host = PtyHost::new();
        let recorder = Arc::new(Recorder::default());
        host.set_events(recorder.clone());
        // `yes` until killed: a CLI that keeps writing with its tab closed.
        let endless = vec!["/bin/sh".into(), "-c".into(), "yes 0123456789abcdef".into()];
        host.spawn("t".into(), "/".into(), endless, 80, 24, None).expect("spawn");
        let deadline = Instant::now() + Duration::from_secs(5);
        while emitted(&host, "t") < FLOW_HIGH && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(host.detach("t").is_some());
        let deadline = Instant::now() + Duration::from_secs(10);
        while emitted(&host, "t") < 8 * FLOW_HIGH && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        let drained = emitted(&host, "t");
        assert!(drained >= 8 * FLOW_HIGH, "a detached terminal stalled at {drained}");

        // Attached again, the replay is what it has in flight: nobody acks, so it stops.
        let attached = host.attach("t", 0, |_, _, _| {}).expect("attach");
        assert!(attached.start > 0, "the ring let go of the start");
        thread::sleep(Duration::from_millis(500));
        let held = emitted(&host, "t");
        thread::sleep(Duration::from_millis(500));
        assert!(emitted(&host, "t") - held <= 2 * READ_CHUNK as u64, "drained with no credit after the attach");
        host.kill("t");
    }

    #[test]
    fn a_supervised_pty_drains_everything_with_nobody_watching() {
        let host = PtyHost::new();
        let recorder = Arc::new(Recorder::default());
        host.set_events(recorder.clone());
        let sink = Arc::new(Collect::default());
        let options = SpawnOptions { supervised: Some(sink.clone()), ..SpawnOptions::default() };
        host.spawn_with("p".into(), "/".into(), flood(4_000_000), 80, 24, options).expect("spawn");
        let deadline = Instant::now() + Duration::from_secs(20);
        while sink.exit.lock().unwrap().is_none() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }

        assert_eq!(*sink.exit.lock().unwrap(), Some(Some(0)), "the flood never finished");
        // The terminal turns each \n into \r\n, so there is more than was written.
        assert!(sink.bytes.load(Ordering::Relaxed) >= 4_000_000);
        let forwarded = recorder.forwarded.load(Ordering::Relaxed);
        assert!(forwarded <= VIEWER_HIGH + READ_CHUNK as u64, "forwarded {forwarded} with no credit");
        assert_eq!(recorder.resyncs.load(Ordering::Relaxed), 1, "one resync per fall behind");
    }

    #[test]
    fn a_supervised_viewer_that_falls_behind_resyncs_once_and_attach_resumes_it() {
        let mut state = PtyState {
            ring: Ring::default(),
            emitted: VIEWER_HIGH,
            acked: 0,
            behind: false,
            detached: false,
            unattended_since: None,
        };
        assert_eq!(forward(&mut state), Forward::Send);
        state.emitted += 1;
        assert_eq!(forward(&mut state), Forward::Resync);
        state.acked = state.emitted;
        assert_eq!(forward(&mut state), Forward::Drop, "only an attach clears it");

        let host = PtyHost::new();
        let live = Arc::new(LivePty::new(Box::new(std::io::sink()), -1, 1, 9).with_sink(Some(Arc::new(Collect::default()))));
        {
            let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
            state.ring.push(&[1; 64]);
            state.ring.start = 5_000_000;
            state.emitted = 5_000_064;
            state.behind = true;
        }
        host.insert("p".into(), live.clone());
        let attached = host.attach("p", 0, |_, _, _| {}).unwrap();
        let mut state = live.state.lock().unwrap_or_else(|e| e.into_inner());
        assert_eq!(attached.start, 5_000_000);
        assert_eq!(state.acked, 5_000_000, "credit restarts at the replay");
        assert_eq!(forward(&mut state), Forward::Send);
    }

    #[test]
    fn how_a_terminal_ended_is_known_until_it_starts_again_or_closes() {
        let host = PtyHost::new();
        let run = |script: &str| {
            let command = vec!["/bin/sh".to_string(), "-c".to_string(), script.to_string()];
            host.spawn("t".into(), "/".into(), command, 80, 24, None).expect("spawn");
        };
        let ends = || {
            let started = Instant::now();
            while host.is_live("t") && started.elapsed() < Duration::from_secs(5) {
                thread::sleep(Duration::from_millis(10));
            }
            host.ended("t")
        };
        assert_eq!(host.ended("t"), None, "never started");
        run("exit 3");
        assert_eq!(ends(), Some(Some(3)));
        run("exec sleep 30");
        assert_eq!(host.ended("t"), None, "it runs again");
        host.kill("t");
        assert_eq!(host.ended("t"), None, "closed, not ended");
        run("exit 0");
        assert_eq!(ends(), Some(Some(0)));
        host.kill("t");
        assert_eq!(host.ended("t"), None);
    }

    #[test]
    fn remove_if_pid_ignores_a_replaced_session() {
        let host = PtyHost::new();
        host.insert("term".into(), Arc::new(LivePty::new(Box::new(std::io::sink()), -1, 42, 1)));
        assert!(host.remove_if_pid("term", 7).is_none());
        assert!(host.get("term").is_some());
        assert!(host.remove_if_pid("term", 42).is_some());
        assert!(host.get("term").is_none());
    }

    fn listed(path: &std::path::Path) -> Vec<i64> {
        let json: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap_or_default()).unwrap_or_default();
        json["groups"].as_array().map(|groups| groups.iter().filter_map(|g| g["pgid"].as_i64()).collect()).unwrap_or_default()
    }

    /// A crashed `crewd` cannot end its terminals; the next one finds their
    /// groups in the registry the agents share.
    #[test]
    fn a_terminal_is_on_the_registry_while_its_group_lives() {
        let dir = crate::test_dir::root().join(format!("crew-pty-registry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("agent-groups.json");
        let host = PtyHost::with_registry(Arc::new(crate::agent_groups::Registry::new(path.clone())));
        let command = vec!["/bin/sh".to_string(), "-c".to_string(), "exec sleep 300".to_string()];
        host.spawn("t".into(), "/".into(), command, 80, 24, None).expect("spawn");
        let pid = host.pid("t").expect("pid");

        assert_eq!(listed(&path), vec![pid as i64]);
        host.kill("t");
        let deadline = Instant::now() + Duration::from_secs(10);
        while !listed(&path).is_empty() {
            assert!(Instant::now() < deadline, "the group stayed on the list");
            thread::sleep(Duration::from_millis(50));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `crew` typed in a terminal finds this environment's daemon, whatever
    /// the app that opened the window was started with.
    #[test]
    fn a_terminal_names_its_daemons_data_dir() {
        let out = crate::test_dir::root().join(format!("crew-pty-datadir-{}", uuid::Uuid::new_v4()));
        let host = PtyHost::new();
        let script = format!("printf %s \"$CREW_DATA_DIR\" > {:?}", out.to_string_lossy());
        host.spawn("t".into(), "/".into(), vec!["/bin/sh".into(), "-c".into(), script], 80, 24, None).expect("spawn");
        let deadline = Instant::now() + Duration::from_secs(10);
        while std::fs::read_to_string(&out).map_or(true, |text| text.is_empty()) {
            assert!(Instant::now() < deadline, "the terminal never wrote");
            thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(std::fs::read_to_string(&out).unwrap(), crate::paths::layout().data.to_string_lossy());
        let _ = std::fs::remove_file(&out);
    }
}
