//! Starting and stopping one Chrome on `--remote-debugging-pipe`.
//!
//! Chrome reads CDP from fd 3 and writes to fd 4, NUL-delimited, and opens no
//! port: nothing else on the machine can drive it. It quits when fd 3 reaches
//! EOF, which is also what happens when `crewd` dies, however it dies, since
//! the kernel closes the daemon's end. It runs in its own process group (the
//! pid is the group), registered with `agent_groups` when a registry is
//! given, so a sweep after a crash finds any helper that outlived it.
//!
//! No `PR_SET_PDEATHSIG` on Linux: it fires when the thread that forked exits,
//! and the bridge forks from short-lived per-call threads.

use std::fs::File;
use std::io::Read;
use std::os::fd::{FromRawFd, RawFd};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::agent_groups::Registry;

/// The display pages see, in CSS pixels.
#[derive(Clone, Copy, Debug)]
pub struct Screen {
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

impl Default for Screen {
    fn default() -> Self {
        Self { width: 1920, height: 1080, scale: 1.0 }
    }
}

/// What new headless keeps of a window's height for its (invisible) chrome on
/// macOS and Linux: `--window-size=1280,863` shows a 1280x720 page (Chrome 153
/// to 158, measured by another app and again here).
const HEADLESS_FRAME_HEIGHT: u32 = 143;

/// Drops the renderers new headless keeps for UI it never shows (the omnibox
/// popups and the WebUI reload button), about 50 MB per browser.
const DISABLED_FEATURES: &str = "WebUIOmniboxPopup,WebUIOmniboxAimPopup,WebUIReloadButton";

#[derive(Clone)]
pub struct LaunchOptions {
    pub chrome: PathBuf,
    pub user_data_dir: PathBuf,
    /// The headed user agent. Without it pages read `HeadlessChrome` until a
    /// CDP override lands, and service workers keep reading it.
    pub user_agent: Option<String>,
    pub screen: Screen,
    /// The page size of a new tab, in CSS pixels.
    pub viewport: (u32, u32),
    /// `en-US`, `es-CL`: `navigator.language` and `Accept-Language`.
    pub lang: Option<String>,
    pub registry: Option<Arc<Registry>>,
    /// More switches, before the start page: a test's `--host-resolver-rules`.
    pub extra_args: Vec<String>,
    /// Why Chrome runs without its sandbox here, when it has to (Linux only;
    /// see [`sandbox_refusal`]). Said to whoever opens a tab, never silent.
    pub no_sandbox: Option<String>,
}

impl LaunchOptions {
    pub fn new(chrome: PathBuf, user_data_dir: PathBuf) -> Self {
        Self {
            chrome,
            user_data_dir,
            user_agent: None,
            screen: Screen::default(),
            viewport: (1280, 720),
            lang: None,
            registry: None,
            extra_args: Vec::new(),
            no_sandbox: sandbox_refusal(),
        }
    }

    pub fn args(&self) -> Vec<String> {
        let mut args = vec![
            "--remote-debugging-pipe".to_string(),
            format!("--user-data-dir={}", self.user_data_dir.display()),
            "--headless=new".into(),
            "--no-first-run".into(),
            "--no-default-browser-check".into(),
            "--disable-blink-features=AutomationControlled".into(),
            format!("--window-size={},{}", self.viewport.0, self.viewport.1 + HEADLESS_FRAME_HEIGHT),
            format!("--screen-info={}", screen_info(self.screen)),
            "--mute-audio".into(),
            format!("--disable-features={DISABLED_FEATURES}"),
        ];
        if let Some(agent) = self.user_agent.as_deref().filter(|agent| !agent.contains(['\r', '\n', '\0'])) {
            args.push(format!("--user-agent={agent}"));
        }
        if let Some(lang) = self.lang.as_deref().filter(|lang| is_locale(lang)) {
            args.push(format!("--lang={lang}"));
        }
        // The keychain would ask the user for "Chrome Safe Storage" from a
        // browser they cannot see. A profile's cookies are then encrypted with
        // a fixed key, which is what lets another launch read them.
        if cfg!(target_os = "macos") {
            args.push("--use-mock-keychain".into());
        }
        args.push("--password-store=basic".into());
        if self.no_sandbox.is_some() {
            args.push("--no-sandbox".into());
        }
        // Docker gives /dev/shm 64 MB, which a renderer outgrows and crashes on.
        if small_shm() {
            args.push("--disable-dev-shm-usage".into());
        }
        args.extend(self.extra_args.iter().cloned());
        args.push("about:blank".into());
        args
    }
}

/// Headless takes the display in device pixels:
/// `{3024x1964 devicePixelRatio=2}` is a 1512x982 Retina screen.
fn screen_info(screen: Screen) -> String {
    let device = |css: u32| (css as f64 * screen.scale).round() as u32;
    format!("{{{}x{} devicePixelRatio={}}}", device(screen.width), device(screen.height), screen.scale)
}

/// Why Chrome's sandbox cannot run on this machine, or `None` when it can.
/// Linux: Chrome sandboxes its renderers with user namespaces, which root,
/// a kernel switch or Ubuntu's AppArmor rule refuse, and Chrome for Testing
/// ships no setuid helper to fall back on.
pub fn sandbox_refusal() -> Option<String> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    if unsafe { libc::geteuid() } == 0 {
        return Some("Crew runs as root, and Chrome's sandbox does not run as root".into());
    }
    let read = |path: &str| std::fs::read_to_string(path).ok().map(|text| text.trim().to_string());
    if read("/proc/sys/kernel/unprivileged_userns_clone").as_deref() == Some("0")
        || read("/proc/sys/user/max_user_namespaces").as_deref() == Some("0")
    {
        return Some("this kernel does not let programs make user namespaces, which the sandbox needs".into());
    }
    if read("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").as_deref() == Some("1") {
        return Some(
            "AppArmor here refuses the user namespaces the sandbox needs (kernel.apparmor_restrict_unprivileged_userns = 1)"
                .into(),
        );
    }
    None
}

fn small_shm() -> bool {
    if !cfg!(target_os = "linux") {
        return false;
    }
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    let path = c"/dev/shm";
    if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 {
        return false;
    }
    // The field types differ by platform and libc; both fit in u64.
    #[allow(clippy::unnecessary_cast)]
    let bytes = (stat.f_blocks as u64).saturating_mul(stat.f_frsize as u64);
    bytes < 512 * 1024 * 1024
}

/// What Chrome's own output says about why it did not start, in words a
/// person can act on: a missing shared library is named.
pub fn explain_failure(output: &str) -> Option<String> {
    let line = output.lines().find(|line| line.contains("error while loading shared libraries"))?;
    let library = line.split("shared libraries:").nth(1)?.split(':').next()?.trim();
    Some(format!(
        "Chrome cannot start: this machine lacks {library}. Install the package that has it (on Debian and Ubuntu, `apt-file search {library}` names it; `sudo apt install libnss3 libatk-bridge2.0-0 libgbm1 libxkbcommon0 libasound2` covers the usual ones)."
    ))
}

fn is_locale(lang: &str) -> bool {
    let mut parts = lang.split('-');
    let first = parts.next().unwrap_or("");
    (2..=3).contains(&first.len())
        && first.chars().all(|c| c.is_ascii_alphabetic())
        && parts.all(|part| (2..=8).contains(&part.len()) && part.chars().all(|c| c.is_ascii_alphanumeric()))
}

const STDERR_KEPT: usize = 16 * 1024;

/// A running Chrome. Dropping it stops the whole group.
pub struct ChromeProcess {
    pid: u32,
    child: Mutex<Option<Child>>,
    stderr: Arc<Mutex<String>>,
    registry: Option<Arc<Registry>>,
}

/// The ends of the pipe this side keeps: CDP to Chrome, CDP from Chrome.
pub(crate) struct Pipe {
    pub to_chrome: File,
    pub from_chrome: File,
}

pub(crate) fn spawn(options: &LaunchOptions) -> Result<(ChromeProcess, Pipe), String> {
    let (to_chrome_read, to_chrome_write) = pipe()?;
    let (from_chrome_read, from_chrome_write) = match pipe() {
        Ok(pair) => pair,
        Err(err) => {
            close(to_chrome_read);
            close(to_chrome_write);
            return Err(err);
        }
    };
    let mut command = Command::new(&options.chrome);
    command.args(options.args()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    unsafe {
        command.pre_exec(move || {
            if libc::setsid() < 0 {
                return Err(std::io::Error::last_os_error());
            }
            // Out of the way first, so neither dup2 lands on the other's source;
            // dup2 also clears close-on-exec on 3 and 4.
            let input = libc::fcntl(to_chrome_read, libc::F_DUPFD, 10);
            let output = libc::fcntl(from_chrome_write, libc::F_DUPFD, 10);
            if input < 0 || output < 0 || libc::dup2(input, 3) < 0 || libc::dup2(output, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            libc::close(input);
            libc::close(output);
            Ok(())
        });
    }
    let spawned = command.spawn();
    close(to_chrome_read);
    close(from_chrome_write);
    let mut child = match spawned {
        Ok(child) => child,
        Err(err) => {
            close(to_chrome_write);
            close(from_chrome_read);
            return Err(format!("Could not start Chrome at {}: {err}", options.chrome.display()));
        }
    };
    let pid = child.id();
    if let Some(registry) = &options.registry {
        registry.add(pid);
    }
    tracing::info!(pid, "agent_browser.spawn");
    let stderr = Arc::new(Mutex::new(String::new()));
    if let Some(mut pipe) = child.stderr.take() {
        let kept = stderr.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut kept = kept.lock().unwrap_or_else(|e| e.into_inner());
                kept.push_str(&String::from_utf8_lossy(&buf[..n]));
                if kept.len() > STDERR_KEPT {
                    let cut = kept.len() - STDERR_KEPT;
                    let cut = (cut..kept.len()).find(|&i| kept.is_char_boundary(i)).unwrap_or(kept.len());
                    kept.drain(..cut);
                }
            }
        });
    }
    let process = ChromeProcess { pid, child: Mutex::new(Some(child)), stderr, registry: options.registry.clone() };
    let pipe =
        unsafe { Pipe { to_chrome: File::from_raw_fd(to_chrome_write), from_chrome: File::from_raw_fd(from_chrome_read) } };
    Ok((process, pipe))
}

impl ChromeProcess {
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// The last part of what Chrome printed, for a launch that failed.
    pub fn output(&self) -> String {
        self.stderr.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn running(&self) -> bool {
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        child.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }

    /// Waits up to `grace` for Chrome to leave on its own (after
    /// `Browser.close` or with its pipe closed), then terminates and kills the
    /// group, and returns once nobody in it is left.
    pub fn stop(&self, grace: Duration) {
        let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
        let group = -(self.pid as i32);
        let exited = |child: &mut Child, within: Duration| {
            let until = Instant::now() + within;
            loop {
                if !matches!(child.try_wait(), Ok(None)) {
                    return true;
                }
                if Instant::now() >= until {
                    return false;
                }
                thread::sleep(Duration::from_millis(20));
            }
        };
        if !exited(&mut child, grace) {
            unsafe { libc::kill(group, libc::SIGTERM) };
            if !exited(&mut child, Duration::from_secs(2)) {
                unsafe { libc::kill(group, libc::SIGKILL) };
                let _ = child.wait();
            }
        }
        // The leader is reaped; a helper still in the group keeps its number
        // from being handed out again, so the group can be killed safely.
        let until = Instant::now() + Duration::from_secs(2);
        while group_alive(self.pid) && Instant::now() < until {
            thread::sleep(Duration::from_millis(20));
        }
        if group_alive(self.pid) {
            unsafe { libc::kill(group, libc::SIGKILL) };
        }
        if let Some(registry) = &self.registry {
            registry.remove(self.pid);
        }
        tracing::info!(pid = self.pid, "agent_browser.exit");
    }
}

impl Drop for ChromeProcess {
    fn drop(&mut self) {
        self.stop(Duration::ZERO);
    }
}

pub(crate) fn group_alive(pgid: u32) -> bool {
    unsafe { libc::kill(-(pgid as i32), 0) == 0 }
}

/// macOS has no `pipe2`, so close-on-exec goes on right after: only a fork on
/// another thread in between could carry these ends into its child.
fn pipe() -> Result<(RawFd, RawFd), String> {
    let mut fds = [0; 2];
    if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
        return Err(format!("Could not open a pipe to Chrome: {}", std::io::Error::last_os_error()));
    }
    for fd in fds {
        unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) };
    }
    Ok((fds[0], fds[1]))
}

fn close(fd: RawFd) {
    unsafe { libc::close(fd) };
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn a_missing_library_is_named() {
        let output = "/opt/chrome/chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory";
        let said = explain_failure(output).unwrap();
        assert!(said.starts_with("Chrome cannot start: this machine lacks libnss3.so."), "{said}");
        assert_eq!(explain_failure("[123:ERROR] something else"), None);
    }

    #[test]
    fn the_sandbox_is_dropped_only_with_a_reason_said() {
        let mut options = LaunchOptions::new("/x/chrome".into(), "/tmp/p".into());
        options.no_sandbox = None;
        assert!(!options.args().contains(&"--no-sandbox".to_string()));
        options.no_sandbox = Some("Crew runs as root".into());
        assert!(options.args().contains(&"--no-sandbox".to_string()));
        if !cfg!(target_os = "linux") {
            assert_eq!(sandbox_refusal(), None);
        }
    }
}
