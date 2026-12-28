//! With tools of cardboard and a site on this machine: never the Tailscale of
//! the machine the tests run on, nor anything that is published.

use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::{fakes, test_dir};

const TAILSCALE: &str = include_str!("../phone/tailscale-fake.sh");
const PKGUTIL: &str = r#"#!/bin/sh
cd "$(dirname "$0")" || exit 1
[ "$1" = --check-signature ] && [ -s "$2" ] || exit 1
cp "$2" seen.pkg
echo '   Status: signed by a developer certificate issued by Apple for distribution'
echo '   Certificate Chain:'
echo "    1. Developer ID Installer: $(cat signer)"
"#;
/// The person puts it there, or not, once it is open.
const OPEN: &str = "#!/bin/sh\necho \"$1\" >> \"$(dirname \"$0\")/opened\"\n";
const SUDO: &str = "#!/bin/sh\necho \"$*\" >> \"$(dirname \"$0\")/sudone\"\nshift\nexec \"$@\"\n";
const LOGINCTL: &str = "#!/bin/sh\ncase \"$1\" in show-user) echo 2 ;; *) echo wayland ;; esac\n";
const PKEXEC: &str = r#"#!/bin/sh
dir=$(dirname "$0")
echo "$*" >> "$dir/asked"
if [ -e "$dir/closes" ]; then
  echo "Error executing command as another user: Request dismissed" >&2
  exit 126
fi
if [ -e "$dir/nobody" ]; then
  echo "Error executing command as another user: Not authorized" >&2
  exit 127
fi
exec "$@"
"#;

struct Rig {
    /// Where its tools are, and what they are told.
    dir: PathBuf,
    downloads: PathBuf,
    setup: Setup,
    asked: Arc<AtomicUsize>,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.setup.now().turn += 1;
    }
}

/// Serves that at any path, in pieces with a wait between them.
fn serve(body: Vec<u8>, wait: Duration) -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let asked = Arc::new(AtomicUsize::new(0));
    let counts = asked.clone();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            counts.fetch_add(1, Ordering::SeqCst);
            let mut head = Vec::new();
            let mut byte = [0u8];
            while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).is_ok_and(|read| read > 0) {
                head.push(byte[0]);
            }
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            for piece in body.chunks(body.len().div_ceil(20).max(1)) {
                if stream.write_all(piece).is_err() {
                    break;
                }
                thread::sleep(wait);
            }
        }
    });
    (base, asked)
}

impl Rig {
    fn new(mac: bool, body: impl FnOnce(&std::path::Path) -> Vec<u8>, wait: Duration) -> Self {
        let dir = test_dir::short();
        let downloads = dir.join("downloads");
        let (base, asked) = serve(body(&dir), wait);
        let setup = Setup::with(Tailscale::only_in(dir.clone()), Source::at(&base), downloads.clone(), mac);
        let rig = Self { dir, downloads, setup, asked };
        rig.put("state", "NeedsLogin");
        rig.put("operator", "");
        rig
    }

    fn mac(wait: Duration) -> Self {
        let rig = Self::new(true, |_| vec![7; 4000], wait);
        rig.tool("pkgutil", PKGUTIL);
        rig.tool("open", OPEN);
        rig.put("signer", "Tailscale Inc. (W5364U7YZB)");
        rig
    }

    /// Its site gives a script that does `does`, in the folder of the tools.
    fn linux(does: &str) -> Self {
        let script = |dir: &std::path::Path| {
            let at = dir.display();
            format!(
                "#!/bin/sh\n# Copyright (c) Tailscale Inc & contributors\nset -eu\nmain() {{\n\tcd {at}\n\t{does}\n}}\n\nmain\n"
            )
            .into_bytes()
        };
        let rig = Self::new(false, script, Duration::ZERO);
        rig.lose("operator");
        rig.tool("published", TAILSCALE);
        rig
    }

    /// One that is there already.
    fn there(state: &str) -> Self {
        let rig = Self::new(false, |_| Vec::new(), Duration::ZERO);
        rig.tool("tailscale", TAILSCALE);
        rig.put("state", state);
        rig
    }

    fn tool(&self, name: &str, script: &str) {
        fakes::install(&self.dir, name, script);
    }

    fn put(&self, name: &str, text: &str) {
        fs::write(self.dir.join(name), text).unwrap();
    }

    fn lose(&self, name: &str) {
        fs::remove_file(self.dir.join(name)).unwrap();
    }

    fn said(&self, name: &str) -> String {
        fs::read_to_string(self.dir.join(name)).unwrap_or_default()
    }

    fn until(&self, what: &str, is: impl Fn(&TailscaleStatus) -> bool) -> TailscaleStatus {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            let said = self.setup.now().said.clone();
            if is(&said) {
                return said;
            }
            assert!(Instant::now() < until, "{what}: {said:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn until_ended(&self) -> TailscaleStatus {
        self.until("ended", |said| said.step.is_none())
    }
}

/// Installed, it goes on to where to sign in by itself.
fn signs_in(said: &TailscaleStatus) -> bool {
    said.state == TailscaleState::SignedOut && matches!(said.step, Some(TailscaleStep::SignIn { .. }))
}

const INSTALLS: &str = "cp published tailscale";

#[test]
fn nothing_is_done_until_it_is_asked() {
    let rig = Rig::linux(INSTALLS);
    assert_eq!(rig.setup.status(), TailscaleStatus::default());
    assert_eq!(rig.asked.load(Ordering::SeqCst), 0);
    let rig = Rig::there("NeedsLogin");
    assert_eq!(rig.setup.status().state, TailscaleState::SignedOut);
    assert!(rig.said("calls").lines().all(|call| call.starts_with("status")));
}

#[test]
fn it_says_how_tailscale_is() {
    for (state, is) in [
        ("Running", TailscaleState::On),
        ("Stopped", TailscaleState::Off),
        ("NeedsMachineAuth", TailscaleState::Unapproved),
        ("NoState", TailscaleState::Quiet),
    ] {
        assert_eq!(Rig::there(state).setup.status(), TailscaleStatus { state: is, step: None, problem: None });
    }
    let rig = Rig::there("Running");
    rig.put("silent", "");
    assert_eq!(rig.setup.status().state, TailscaleState::Quiet);
}

#[test]
fn a_mac_opens_the_signed_package_and_waits_for_the_person() {
    let rig = Rig::mac(Duration::from_millis(5));
    let steps = Arc::new(Mutex::new(Vec::new()));
    let telling = steps.clone();
    rig.setup.set_listener(move |said| telling.lock().unwrap().push(said.step.clone()));
    assert_eq!(rig.setup.install().step, Some(TailscaleStep::Downloading { percent: None }));
    rig.until("open", |said| said.step == Some(TailscaleStep::Installer));
    let package = rig.downloads.join("Tailscale.pkg");
    rig.until("opened", |_| rig.said("opened").trim() == package.to_string_lossy());
    assert_eq!(fs::read(rig.dir.join("seen.pkg")).unwrap(), fs::read(&package).unwrap());
    // Closed, it opens again, without another download.
    rig.lose("opened");
    assert_eq!(rig.setup.install().step, Some(TailscaleStep::Installer));
    assert_eq!(rig.said("opened").trim(), package.to_string_lossy());

    // It is there, and says nothing until macOS lets it.
    rig.put("silent", "");
    rig.tool("tailscale", TAILSCALE);
    let said = rig.until("allowing", |said| said.step == Some(TailscaleStep::Allowing));
    assert_eq!(said.state, TailscaleState::Quiet);
    rig.lose("silent");
    rig.until("signing in", signs_in);
    assert!(!rig.downloads.exists());
    rig.put("signed", "");
    assert_eq!(rig.until_ended().state, TailscaleState::On);
    let steps = steps.lock().unwrap();
    assert!(steps.contains(&Some(TailscaleStep::Downloading { percent: Some(50) })), "{steps:?}");
}

#[test]
fn a_package_somebody_else_signed_is_never_opened() {
    let rig = Rig::mac(Duration::ZERO);
    rig.put("signer", "Somebody Ltd. (ABCDE12345)");
    rig.setup.install();
    let said = rig.until_ended();
    assert_eq!(said.problem.as_deref(), Some("The download isn’t signed by Tailscale, so it wasn’t opened"));
    assert_eq!(rig.said("opened"), "");
    assert!(!rig.downloads.exists());
}

#[test]
fn cancelled_while_it_downloads_it_leaves_nothing() {
    let rig = Rig::mac(Duration::from_millis(40));
    rig.setup.install();
    rig.until("some of it", |said| matches!(said.step, Some(TailscaleStep::Downloading { percent: Some(_) })));
    assert_eq!(rig.setup.cancel(), TailscaleStatus::default());
    thread::sleep(Duration::from_millis(900));
    assert!(!rig.downloads.exists());
    assert_eq!((rig.said("opened"), rig.setup.status()), (String::new(), TailscaleStatus::default()));
    // And it can be asked again.
    rig.setup.install();
    rig.until("open", |said| said.step == Some(TailscaleStep::Installer));
}

#[test]
fn a_download_that_fails_says_so_and_can_be_tried_again() {
    let dir = test_dir::short();
    let setup = Setup::with(Tailscale::only_in(dir.clone()), Source::at("http://127.0.0.1:1"), dir.join("downloads"), true);
    for _ in 0..2 {
        assert!(setup.install().problem.is_none());
        let said = setup.wait_past(|_| true);
        assert!(said.problem.is_some_and(|problem| problem.starts_with("Couldn’t download Tailscale")));
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;

    #[test]
    fn with_no_password_asked_it_is_installed_at_once() {
        let rig = Rig::linux(INSTALLS);
        rig.tool("sudo", SUDO);
        rig.setup.install();
        rig.until("signing in", signs_in);
        // Once, for both, and the script goes in by itself, not by a name another could write on.
        let sudone = rig.said("sudone");
        assert_eq!(sudone.lines().filter(|line| *line != "-n true").count(), 1, "{sudone}");
        assert!(sudone.contains("-n /bin/sh -c ") && !sudone.contains("published"), "{sudone}");
        assert!(rig.dir.join("operator").exists());
        rig.put("signed", "");
        assert_eq!(rig.until_ended(), TailscaleStatus { state: TailscaleState::On, step: None, problem: None });
    }

    #[test]
    fn installed_and_not_let_to_change_it_that_is_asked_for() {
        let rig = Rig::linux("sed 's/^\"set --operator.*/\"set \"*) exit 1 ;;/' published > tailscale; chmod +x tailscale");
        rig.tool("sudo", SUDO);
        rig.setup.install();
        rig.until("asked for", |said| matches!(said.step, Some(TailscaleStep::Permission { .. })));
    }

    #[test]
    fn with_a_screen_the_system_asks_and_it_is_said() {
        let rig = Rig::linux("sleep 0.3; cp published tailscale");
        rig.tool("pkexec", PKEXEC);
        rig.tool("loginctl", LOGINCTL);
        rig.setup.install();
        rig.until("installing", |said| said.step == Some(TailscaleStep::Installing { asks: true }));
        // Half installed it would be worse.
        assert_eq!(rig.setup.cancel().step, Some(TailscaleStep::Installing { asks: true }));
        rig.until("signing in", signs_in);
        assert_eq!(rig.said("asked").lines().count(), 1);
    }

    #[test]
    fn a_closed_password_dialog_is_no_problem() {
        let rig = Rig::linux(INSTALLS);
        rig.tool("pkexec", PKEXEC);
        rig.tool("loginctl", LOGINCTL);
        rig.put("closes", "");
        rig.setup.install();
        assert_eq!(rig.until_ended(), TailscaleStatus::default());
    }

    #[test]
    fn where_it_cant_be_asked_there_is_the_command_to_run() {
        for nobody in [false, true] {
            let rig = Rig::linux(INSTALLS);
            if nobody {
                rig.tool("pkexec", PKEXEC);
                rig.tool("loginctl", LOGINCTL);
                rig.put("nobody", "");
            }
            rig.setup.install();
            rig.until("the command", |said| {
                said.step == Some(TailscaleStep::Command { command: rig.setup.inner.tools.install_by_hand() })
            });
            rig.put("operator", "");
            rig.tool("tailscale", TAILSCALE);
            rig.until("signing in", signs_in);
        }
    }

    #[test]
    fn an_installer_that_fails_says_why() {
        let rig = Rig::linux("set -x; echo 'E: Could not get lock' >&2; false");
        rig.tool("sudo", SUDO);
        rig.setup.install();
        assert_eq!(rig.until_ended().problem.as_deref(), Some("E: Could not get lock"));
    }

    #[test]
    fn what_isnt_its_installer_is_not_run() {
        let rig = Rig::new(false, |_| b"<!doctype html><title>Sign in to this network</title>".to_vec(), Duration::ZERO);
        rig.tool("sudo", SUDO);
        rig.setup.install();
        assert_eq!(
            rig.until_ended().problem.as_deref(),
            Some("What was downloaded isn’t Tailscale’s installer, so it wasn’t run")
        );
        assert_eq!(rig.said("sudone").trim(), "-n true");
    }

    #[test]
    fn whoever_may_not_change_it_is_let_and_goes_on_to_sign_in() {
        let rig = Rig::there("NeedsLogin");
        rig.lose("operator");
        rig.tool("sudo", SUDO);
        let said = rig.setup.connect();
        assert!(matches!(said.step, Some(TailscaleStep::Permission { ask: PhoneAsk::Now, .. })), "{said:?}");
        assert!(!rig.dir.join("operator").exists());
        rig.setup.allow();
        rig.until("a link", |said| matches!(said.step, Some(TailscaleStep::SignIn { .. })));
    }
}

#[test]
fn it_gives_where_to_sign_in_and_goes_on_once_that_is_done() {
    let rig = Rig::there("NeedsLogin");
    let said = rig.setup.connect();
    assert_eq!(said.step, Some(TailscaleStep::SignIn { url: "https://login.tailscale.com/a/1".into() }));
    // Asked again, it is the same one.
    assert_eq!(rig.setup.connect(), said);
    rig.put("signed", "");
    assert_eq!(rig.until_ended(), TailscaleStatus { state: TailscaleState::On, step: None, problem: None });
    let calls = rig.said("calls");
    assert_eq!(calls.lines().filter(|call| *call == "up").count(), 1);
    assert!(!calls.contains("serve"), "{calls}");
}

#[test]
fn a_sign_in_that_is_left_stops_waiting() {
    let rig = Rig::there("NeedsLogin");
    rig.setup.connect();
    assert_eq!(rig.setup.cancel(), TailscaleStatus { state: TailscaleState::SignedOut, step: None, problem: None });
    thread::sleep(Duration::from_millis(200));
    rig.put("signed", "");
    thread::sleep(Duration::from_millis(200));
    assert_eq!(rig.said("state"), "NeedsLogin");
}

#[test]
fn one_turned_off_is_turned_on() {
    let rig = Rig::there("Stopped");
    assert_eq!(rig.setup.connect().state, TailscaleState::On);
}

#[test]
fn one_that_doesnt_answer_says_so() {
    let rig = Rig::there("NeedsLogin");
    rig.put("silent", "");
    let said = rig.setup.connect();
    assert_eq!((said.state, said.problem.as_deref()), (TailscaleState::Quiet, Some("Tailscale doesn’t answer on this computer")));
}
