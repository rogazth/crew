//! Chrome for Testing, for a machine with no Chrome of its own: one pinned
//! build per platform, downloaded once into the data dir, checked by size and
//! SHA-256 before anything is unpacked, and unpacked beside its final folder
//! then renamed into place, so nothing ever runs a partial browser.
//!
//! One download at a time per folder, across processes too (a lock file).
//! An interrupted download resumes from what it has; a failed check starts
//! over. The call that starts it waits only so long, then says how far it
//! got; the download carries on, and a later call finds the browser.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::os::fd::AsRawFd;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

pub const VERSION: &str = "158.0.8127.36";

/// One platform's build, as Chrome for Testing names and serves it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pin {
    pub version: String,
    pub platform: String,
    pub bytes: u64,
    pub sha256: String,
    /// The browser inside the unpacked archive.
    pub executable: String,
    /// Where it comes from; tests point it at a local server.
    pub url: String,
}

/// Sizes and digests measured from the published archives of [`VERSION`].
const PINS: &[(&str, &str, &str, u64, &str, &str)] = &[
    (
        "macos",
        "aarch64",
        "mac-arm64",
        200_339_070,
        "b86d3b393def1f87d369b022abff0a51acb015d6fcb79ddfd1c379c9d72fbbe2",
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    ),
    (
        "macos",
        "x86_64",
        "mac-x64",
        213_549_680,
        "1390e9b1386a1fd8ec2c4940b9ff59cbbda71b896b85182d7efbd73c58213802",
        "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    ),
    (
        "linux",
        "x86_64",
        "linux64",
        208_062_943,
        "dba9cc838e1ce269c33ea68170881127bd15d078fc3ca5891c90802819a4d7c7",
        "chrome-linux64/chrome",
    ),
];

/// This machine's build, or what to install instead when there is none.
pub fn pin() -> Result<Pin, String> {
    pin_for(std::env::consts::OS, std::env::consts::ARCH)
}

fn pin_for(os: &str, arch: &str) -> Result<Pin, String> {
    let found = PINS.iter().find(|(pin_os, pin_arch, ..)| *pin_os == os && *pin_arch == arch);
    let Some(&(_, _, platform, bytes, sha256, executable)) = found else {
        return Err(match (os, arch) {
            ("linux", "aarch64") => "Chrome for Testing has no Linux arm64 build. Install Chromium (Debian and Ubuntu: `sudo apt install chromium`) and Crew will use it.".into(),
            _ => format!("Crew has no Chrome to download for {os} {arch}. Install Google Chrome or Chromium and Crew will use it."),
        });
    };
    Ok(Pin {
        version: VERSION.into(),
        platform: platform.into(),
        bytes,
        sha256: sha256.into(),
        executable: executable.into(),
        url: format!("https://storage.googleapis.com/chrome-for-testing-public/{VERSION}/{platform}/chrome-{platform}.zip"),
    })
}

/// Where an install stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Status {
    Ready(PathBuf),
    /// Bytes so far, of the whole.
    Downloading(u64, u64),
    Failed(String),
}

#[derive(Default)]
struct Shared {
    /// `None` while nothing runs and nothing failed.
    status: Option<Status>,
    running: bool,
}

/// Installs one pin into one folder.
#[derive(Clone)]
pub struct Installer {
    root: PathBuf,
    pin: Pin,
    shared: Arc<(Mutex<Shared>, Condvar)>,
}

impl Installer {
    /// Under `root`: `<version>/<platform>/` holds the browser.
    pub fn new(root: PathBuf, pin: Pin) -> Self {
        Self { root, pin, shared: Arc::default() }
    }

    pub fn pin(&self) -> &Pin {
        &self.pin
    }

    fn folder(&self) -> PathBuf {
        self.root.join(&self.pin.version).join(&self.pin.platform)
    }

    pub fn executable(&self) -> PathBuf {
        self.folder().join(&self.pin.executable)
    }

    /// The browser, once it is there. Starts the download when it is not,
    /// and waits for it up to `wait`; past that, says how far it got.
    pub fn ensure(&self, wait: Duration) -> Status {
        let executable = self.executable();
        if executable.is_file() {
            return Status::Ready(executable);
        }
        let (lock, cond) = &*self.shared;
        let mut shared = lock.lock().unwrap_or_else(|e| e.into_inner());
        if !shared.running {
            // A failure is told once; the next call tries again.
            if let Some(Status::Failed(why)) = shared.status.take() {
                return Status::Failed(why);
            }
            shared.running = true;
            shared.status = Some(Status::Downloading(0, self.pin.bytes));
            let me = self.clone();
            thread::Builder::new()
                .name("chrome-install".into())
                .spawn(move || {
                    let outcome = me.install();
                    let (lock, cond) = &*me.shared;
                    let mut shared = lock.lock().unwrap_or_else(|e| e.into_inner());
                    shared.running = false;
                    shared.status = Some(match outcome {
                        Ok(path) => Status::Ready(path),
                        Err(why) => Status::Failed(why),
                    });
                    cond.notify_all();
                })
                .ok();
        }
        let until = Instant::now() + wait;
        while shared.running {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            shared = cond.wait_timeout(shared, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        match shared.status.clone() {
            Some(Status::Failed(why)) if !shared.running => {
                shared.status = None;
                Status::Failed(why)
            }
            Some(status) => status,
            None => Status::Downloading(0, self.pin.bytes),
        }
    }

    fn progress(&self, received: u64) {
        let (lock, _) = &*self.shared;
        let mut shared = lock.lock().unwrap_or_else(|e| e.into_inner());
        if shared.running {
            shared.status = Some(Status::Downloading(received, self.pin.bytes));
        }
    }

    fn install(&self) -> Result<PathBuf, String> {
        let folder = self.folder();
        let parent = folder.parent().ok_or("no folder")?.to_path_buf();
        std::fs::create_dir_all(&parent).map_err(|e| format!("Could not make the folder for Chrome: {e}"))?;
        // Another daemon may be installing the same build.
        let lock = File::create(parent.join(format!("{}.lock", self.pin.platform))).map_err(|e| e.to_string())?;
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) } != 0 {
            return Err(format!("Could not lock the Chrome install: {}", std::io::Error::last_os_error()));
        }
        let executable = self.executable();
        if executable.is_file() {
            return Ok(executable);
        }
        tracing::info!(version = %self.pin.version, platform = %self.pin.platform, "chrome_install.start");
        let archive = parent.join(format!("{}.zip.part", self.pin.platform));
        let digest = self.download(&archive)?;
        if digest != self.pin.sha256 {
            let _ = std::fs::remove_file(&archive);
            return Err(
                "The Chrome download failed its SHA-256 check, so nothing was installed. The next call downloads it again."
                    .into(),
            );
        }
        let staging = parent.join(format!("{}.{}.part", self.pin.platform, std::process::id()));
        let _ = std::fs::remove_dir_all(&staging);
        let unpacked = unzip(&archive, &staging);
        let placed = unpacked.and_then(|()| {
            if !staging.join(&self.pin.executable).is_file() {
                return Err("The Chrome archive did not hold the browser, so nothing was installed.".into());
            }
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::rename(&staging, &folder).map_err(|e| format!("Could not put Chrome in place: {e}"))
        });
        let _ = std::fs::remove_dir_all(&staging);
        placed?;
        let _ = std::fs::remove_file(&archive);
        tracing::info!(version = %self.pin.version, platform = %self.pin.platform, "chrome_install.done");
        Ok(executable)
    }

    /// Fetches the archive into `archive`, from where an earlier attempt
    /// stopped, and returns its SHA-256.
    fn download(&self, archive: &Path) -> Result<String, String> {
        let mut file = OpenOptions::new().create(true).read(true).append(true).open(archive).map_err(|e| e.to_string())?;
        let mut have = file.metadata().map_err(|e| e.to_string())?.len();
        if have > self.pin.bytes {
            file.set_len(0).map_err(|e| e.to_string())?;
            have = 0;
        }
        let mut hash = Sha256::new();
        if have > 0 {
            file.seek(std::io::SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 1 << 20];
            let mut left = have;
            while left > 0 {
                let n = file.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                hash.update(&buf[..n]);
                left -= n as u64;
            }
        }
        self.progress(have);
        if have == self.pin.bytes {
            return Ok(hex(&hash.finalize()));
        }
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
        runtime.block_on(async {
            let client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| format!("Could not download Chrome: {e}"))?;
            let mut request = client.get(&self.pin.url);
            if have > 0 {
                request = request.header("Range", format!("bytes={have}-"));
            }
            let mut response = request.send().await.map_err(|e| format!("Could not download Chrome: {e}"))?;
            match response.status().as_u16() {
                206 if have > 0 => {}
                200 => {
                    // The server sent it whole: start over.
                    if have > 0 {
                        file.set_len(0).map_err(|e| e.to_string())?;
                        hash = Sha256::new();
                        have = 0;
                    }
                }
                status => return Err(format!("Could not download Chrome (HTTP {status}). The next call tries again.")),
            }
            let mut last = Instant::now();
            loop {
                let chunk = tokio::time::timeout(Duration::from_secs(60), response.chunk())
                    .await
                    .map_err(|_| "The Chrome download stalled. The next call picks it up where it stopped.".to_string())?
                    .map_err(|e| format!("The Chrome download broke off ({e}). The next call picks it up where it stopped."))?;
                let Some(chunk) = chunk else { break };
                have += chunk.len() as u64;
                if have > self.pin.bytes {
                    return Err("The Chrome download is larger than its pinned size, so nothing was installed.".into());
                }
                file.write_all(&chunk).map_err(|e| format!("Could not save the Chrome download: {e}"))?;
                hash.update(&chunk);
                if last.elapsed() > Duration::from_millis(250) {
                    self.progress(have);
                    last = Instant::now();
                }
            }
            self.progress(have);
            if have != self.pin.bytes {
                return Err("The Chrome download ended early. The next call picks it up where it stopped.".into());
            }
            Ok(hex(&hash.finalize()))
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The system's `unzip`, which keeps the executables' modes and the app
/// bundle's symlinks.
fn unzip(archive: &Path, into: &Path) -> Result<(), String> {
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let out = std::process::Command::new("unzip")
        .arg("-q")
        .arg(archive)
        .arg("-d")
        .arg(into)
        .output()
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => {
                "Chrome was downloaded, but this machine has no `unzip` to unpack it (Debian and Ubuntu: `sudo apt install unzip`).".to_string()
            }
            _ => format!("Could not unpack Chrome: {e}"),
        })?;
    if !out.status.success() {
        return Err(format!("Could not unpack Chrome: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(())
}

/// What a tool says while Chrome is still downloading.
pub fn downloading(received: u64, total: u64) -> String {
    let mb = |bytes: u64| bytes / 1_000_000;
    format!(
        "Your own browser is being set up: Crew is downloading Chrome for the first time ({} of {} MB). It carries on in the background; call open_tab again in a minute.",
        mb(received),
        mb(total)
    )
}

#[cfg(test)]
mod unit {
    use super::*;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Fixture {
        dir: PathBuf,
        zip: Vec<u8>,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    /// A zip holding `chrome-test/chrome`, as the system's `zip` makes it.
    fn fixture() -> Fixture {
        let dir = crate::test_dir::root().join(format!("crew-cft-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src/chrome-test")).unwrap();
        // Big enough to stream in many chunks.
        let filler: String = (0..200_000).map(|i| char::from(b'a' + (i % 26) as u8)).collect();
        std::fs::write(dir.join("src/chrome-test/chrome"), format!("#!/bin/sh\n# {filler}\n")).unwrap();
        std::fs::write(
            dir.join("src/chrome-test/noise.bin"),
            (0..400_000u32).map(|i| i.wrapping_mul(2_654_435_761) as u8).collect::<Vec<u8>>(),
        )
        .unwrap();
        let made = std::process::Command::new("zip")
            .args(["-0qr", "../chrome.zip", "chrome-test"])
            .current_dir(dir.join("src"))
            .status()
            .unwrap();
        assert!(made.success());
        let zip = std::fs::read(dir.join("chrome.zip")).unwrap();
        Fixture { dir, zip }
    }

    /// Serves `body`, honouring `Range`, `delay` between 16 KB writes;
    /// counts requests and records the ranges asked for.
    fn serve(body: Vec<u8>, delay: Duration) -> (String, Arc<AtomicUsize>, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}/chrome.zip", listener.local_addr().unwrap().port());
        let (count, ranges) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(Vec::new())));
        let (seen, asked) = (count.clone(), ranges.clone());
        let body = Arc::new(body);
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (body, seen, asked) = (body.clone(), seen.clone(), asked.clone());
                thread::spawn(move || {
                    let mut stream = stream;
                    let mut head = Vec::new();
                    let mut byte = [0u8; 1];
                    while !head.ends_with(b"\r\n\r\n") {
                        if stream.read(&mut byte).unwrap_or(0) == 0 {
                            return;
                        }
                        head.push(byte[0]);
                    }
                    seen.fetch_add(1, Ordering::SeqCst);
                    let head = String::from_utf8_lossy(&head).to_ascii_lowercase();
                    let from = head
                        .lines()
                        .find_map(|line| line.strip_prefix("range: bytes="))
                        .and_then(|range| range.trim_end_matches('-').parse::<usize>().ok());
                    let (status, start) = match from {
                        Some(start) => {
                            asked.lock().unwrap().push(format!("bytes={start}-"));
                            ("206 Partial Content", start)
                        }
                        None => ("200 OK", 0),
                    };
                    let part = &body[start..];
                    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", part.len());
                    for chunk in part.chunks(16 * 1024) {
                        if stream.write_all(chunk).is_err() {
                            return;
                        }
                        thread::sleep(delay);
                    }
                });
            }
        });
        (url, count, ranges)
    }

    fn pin_of(zip: &[u8], url: String) -> Pin {
        Pin {
            version: "1.0".into(),
            platform: "test".into(),
            bytes: zip.len() as u64,
            sha256: hex(&Sha256::digest(zip)),
            executable: "chrome-test/chrome".into(),
            url,
        }
    }

    fn leftovers(root: &Path) -> Vec<String> {
        let parent = root.join("1.0");
        std::fs::read_dir(&parent)
            .map(|dir| {
                dir.flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .filter(|name| name.contains(".part"))
                    .collect()
            })
            .unwrap_or_default()
    }

    #[test]
    fn installs_once_checked_and_whole() {
        let fixture = fixture();
        let (url, requests, _) = serve(fixture.zip.clone(), Duration::ZERO);
        let root = fixture.dir.join("chrome");
        let installer = Installer::new(root.clone(), pin_of(&fixture.zip, url));
        let Status::Ready(path) = installer.ensure(Duration::from_secs(30)) else { panic!("not installed") };
        assert!(path.ends_with("1.0/test/chrome-test/chrome") && path.is_file(), "{}", path.display());
        assert!(leftovers(&root).is_empty(), "{:?}", leftovers(&root));
        assert_eq!(installer.ensure(Duration::ZERO), Status::Ready(path));
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_wrong_digest_installs_nothing_and_the_next_call_tries_again() {
        let fixture = fixture();
        let (url, requests, _) = serve(fixture.zip.clone(), Duration::ZERO);
        let root = fixture.dir.join("chrome");
        let mut pin = pin_of(&fixture.zip, url);
        pin.sha256 = "0".repeat(64);
        let installer = Installer::new(root.clone(), pin);
        let Status::Failed(why) = installer.ensure(Duration::from_secs(30)) else { panic!("installed a bad archive") };
        assert!(why.contains("SHA-256"), "{why}");
        assert!(!root.join("1.0/test").exists());
        assert!(leftovers(&root).is_empty(), "{:?}", leftovers(&root));
        installer.ensure(Duration::from_secs(30));
        assert_eq!(requests.load(Ordering::SeqCst), 2, "retried");
    }

    #[test]
    fn a_slow_download_says_how_far_it_got_and_finishes_in_the_background() {
        let fixture = fixture();
        let (url, requests, _) = serve(fixture.zip.clone(), Duration::from_millis(40));
        let installer = Installer::new(fixture.dir.join("chrome"), pin_of(&fixture.zip, url));
        let Status::Downloading(_, total) = installer.ensure(Duration::from_millis(200)) else { panic!("finished too soon") };
        assert_eq!(total, fixture.zip.len() as u64);
        // A second caller joins the same download.
        let again = installer.clone();
        let other = thread::spawn(move || again.ensure(Duration::from_secs(60)));
        let mut last = 0;
        loop {
            match installer.ensure(Duration::from_millis(300)) {
                Status::Downloading(received, _) => {
                    assert!(received >= last);
                    last = received;
                }
                Status::Ready(_) => break,
                Status::Failed(why) => panic!("{why}"),
            }
        }
        assert!(matches!(other.join().unwrap(), Status::Ready(_)));
        assert_eq!(requests.load(Ordering::SeqCst), 1, "one download");
        assert!(downloading(87_000_000, 200_339_070).contains("downloading Chrome for the first time (87 of 200 MB)"));
    }

    #[test]
    fn an_interrupted_download_resumes_where_it_stopped() {
        let fixture = fixture();
        let (url, _, ranges) = serve(fixture.zip.clone(), Duration::ZERO);
        let root = fixture.dir.join("chrome");
        let half = fixture.zip.len() / 2;
        std::fs::create_dir_all(root.join("1.0")).unwrap();
        std::fs::write(root.join("1.0/test.zip.part"), &fixture.zip[..half]).unwrap();
        let installer = Installer::new(root, pin_of(&fixture.zip, url));
        assert!(matches!(installer.ensure(Duration::from_secs(30)), Status::Ready(_)));
        assert_eq!(*ranges.lock().unwrap(), [format!("bytes={half}-")]);
    }

    /// The real archive of this machine's platform, served from a file, run
    /// as the agents' browser. `CREW_CFT_ZIP=<path to chrome-<platform>.zip>`.
    #[test]
    #[ignore]
    fn the_real_archive_installs_and_runs() {
        let Ok(zip) = std::env::var("CREW_CFT_ZIP") else { return };
        let real = pin().unwrap();
        let body = std::fs::read(zip).unwrap();
        assert_eq!(body.len() as u64, real.bytes);
        let (url, _, _) = serve(body, Duration::ZERO);
        let dir = crate::test_dir::root().join(format!("crew-cft-real-{}", uuid::Uuid::new_v4()));
        let installer = Installer::new(dir.join("chrome"), Pin { url, ..real });
        let Status::Ready(chrome) = installer.ensure(Duration::from_secs(300)) else { panic!("not installed") };
        let options = super::super::BrowserOptions {
            launch: super::super::LaunchOptions::new(chrome.clone(), dir.join("profile")),
            identity: Some(super::super::Identity::of_binary(&chrome, &dir, None).unwrap()),
            insecure_hosts: Vec::new(),
        };
        let browser = super::super::Browser::launch(options).unwrap();
        let page = browser.new_page("w/session/s").unwrap();
        page.navigate("data:text/html,<title>cft</title>").unwrap();
        assert_eq!(page.location().1, "cft");
        let _ = writeln!(std::io::stderr(), "ran {}", browser.product());
        drop(browser);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_supported_platform_has_a_pin_and_linux_arm_says_what_to_install() {
        assert_eq!(pin_for("macos", "aarch64").unwrap().platform, "mac-arm64");
        assert_eq!(pin_for("macos", "x86_64").unwrap().platform, "mac-x64");
        let linux = pin_for("linux", "x86_64").unwrap();
        assert_eq!(
            linux.url,
            format!("https://storage.googleapis.com/chrome-for-testing-public/{VERSION}/linux64/chrome-linux64.zip")
        );
        assert!(pin_for("linux", "aarch64").unwrap_err().contains("apt install chromium"));
    }
}
