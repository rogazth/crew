//! What is asked of the `tailscale` on this machine, in its own words
//! (checked against its 1.106 source): `status --json`, `serve`, `up`, and
//! `set --operator`; and of the system, to put it there.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crew_protocol::PhoneAsk;
use serde::de::IgnoredAny;
use serde::Deserialize;

use crate::{child_env, shell_path};

/// The Mac app's own, where nobody linked its CLI.
const MAC: &str = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const ANSWERS: Duration = Duration::from_secs(15);
const KNOCKS: Duration = Duration::from_secs(3);
/// How long someone has for the system's password dialog.
const DIALOG: Duration = Duration::from_secs(5 * 60);

/// Where the system has what checks a package and what opens it: never another of that name.
const PKGUTIL: &str = "/usr/sbin/pkgutil";
const OPEN: &str = "/usr/bin/open";

/// How whoever runs this daemon can be let to change Tailscale.
pub struct Asking {
    pub user: String,
    pub ask: PhoneAsk,
    /// The same, by hand.
    pub command: String,
}

/// The installer comes in by its input. Its service takes a moment to answer, and one that never does is no reason to say that it was not
/// installed: what is lacking is asked for later, by itself.
const INSTALL: &str = r#"/bin/sh || exit; for try in 1 2 3 4 5 6 7 8 9 10; do "$2" set --operator="$1" 2>/dev/null && break; sleep "$3"; done; exit 0"#;
const INSTALL_WAITS: &str = if cfg!(test) { "0.01" } else { "1" };

/// How `pkexec` begins when it is it that failed, and not what it ran.
const PKEXEC: &str = "Error executing command as another user";

pub struct Tailscale {
    /// Where the commands are looked for in a test, and nowhere else: what the machine's own is told, it does.
    only: Option<PathBuf>,
}

/// How Tailscale is on this machine.
pub struct Machine {
    pub backend: Backend,
    /// Its name on the tailnet, in full.
    pub name: Option<String>,
    pub account: Option<String>,
    /// The tailnet gives HTTPS certificates.
    pub https: bool,
    /// Who is signed in can't change the tailnet. No where Tailscale does not say.
    pub not_admin: bool,
    /// Where it is on the tailnet, for one that this machine itself can reach there.
    pub at: Option<IpAddr>,
    pub sign_in: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Backend {
    Running,
    Starting,
    /// Signed in, and turned off.
    Off,
    SignedOut,
    Unapproved,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Status {
    backend_state: String,
    #[serde(rename = "AuthURL")]
    auth_url: String,
    #[serde(rename = "Self")]
    this: Option<This>,
    user: Option<BTreeMap<String, User>>,
    cert_domains: Option<Vec<String>>,
    #[serde(rename = "TUN")]
    tun: bool,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct This {
    #[serde(rename = "UserID")]
    user: i64,
    #[serde(rename = "DNSName")]
    name: String,
    #[serde(rename = "TailscaleIPs")]
    ips: Option<Vec<IpAddr>>,
    /// What the tailnet lets who is signed in on this machine do.
    #[serde(rename = "CapMap")]
    may: Option<BTreeMap<String, IgnoredAny>>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct User {
    #[serde(rename = "LoginName")]
    login: String,
}

/// `tailscale serve status --json`.
#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct Served {
    #[serde(rename = "TCP")]
    tcp: Option<BTreeMap<String, Tcp>>,
    #[serde(rename = "Web")]
    web: Option<BTreeMap<String, Web>>,
    #[serde(rename = "AllowFunnel")]
    funnel: Option<BTreeMap<String, bool>>,
    /// By session, what a `serve` in somebody's terminal has while it runs.
    #[serde(rename = "Foreground")]
    foreground: Option<BTreeMap<String, Served>>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Tcp {
    #[serde(rename = "TCPForward")]
    forward: String,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Web {
    #[serde(rename = "Handlers")]
    handlers: Option<BTreeMap<String, Handler>>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default, rename_all = "PascalCase")]
struct Handler {
    path: String,
    proxy: String,
    text: String,
    redirect: String,
}

impl Handler {
    /// What it opens, to be read.
    fn leads(&self) -> String {
        [&self.proxy, &self.path, &self.redirect]
            .into_iter()
            .find(|to| !to.is_empty())
            .cloned()
            .unwrap_or_else(|| "a text".into())
    }
}

fn page_at(page: u16) -> String {
    format!("http://127.0.0.1:{page}")
}

impl Served {
    fn root(&self, name: &str, port: u16) -> Option<&Handler> {
        self.web.as_ref()?.get(&format!("{name}:{port}"))?.handlers.as_ref()?.get("/")
    }

    /// The port our page is on.
    pub fn ours(&self, name: &str, page: u16) -> Option<u16> {
        self.web.as_ref()?.keys().find_map(|at| {
            let port = at.strip_prefix(name)?.strip_prefix(':')?.parse().ok()?;
            let leads = &self.root(name, port)?.proxy;
            (leads.trim_end_matches('/') == page_at(page)).then_some(port)
        })
    }

    /// What `port` opens already. One that is on the whole internet is not ours to change either.
    pub fn taken_by(&self, name: &str, port: u16) -> Option<String> {
        if let Some(root) = self.root(name, port) {
            return Some(root.leads());
        }
        if let Some(tcp) = self.tcp.as_ref().and_then(|tcp| tcp.get(&port.to_string())).filter(|tcp| !tcp.forward.is_empty()) {
            return Some(tcp.forward.clone());
        }
        if self.funnel.as_ref().is_some_and(|open| open.get(&format!("{name}:{port}")) == Some(&true)) {
            return Some("Funnel".into());
        }
        self.foreground.iter().flat_map(BTreeMap::values).find_map(|one| one.taken_by(name, port))
    }
}

/// It answers this whoever may not change it (`cli.go`, `localapi`).
pub fn is_denied(said: &str) -> bool {
    said.to_lowercase().contains("access denied")
}

impl Tailscale {
    pub fn here() -> Self {
        Self { only: shell_path::sandbox_bin() }
    }

    #[cfg(test)]
    pub fn only_in(dir: PathBuf) -> Self {
        Self { only: Some(dir) }
    }

    fn find(&self, name: &str) -> Option<PathBuf> {
        match &self.only {
            Some(dir) => Some(dir.join(name)).filter(|path| path.is_file()),
            None => shell_path::resolve(name),
        }
    }

    fn bin(&self) -> Option<PathBuf> {
        let mac = || Some(PathBuf::from(MAC)).filter(|path| self.only.is_none() && cfg!(target_os = "macos") && path.is_file());
        self.find("tailscale").or_else(mac)
    }

    pub fn there(&self) -> bool {
        self.bin().is_some()
    }

    fn command(&self, args: &[&str]) -> Result<Command, String> {
        let mut command = Command::new(self.bin().ok_or("Tailscale is not on this machine")?);
        command.args(args);
        Ok(quiet(command))
    }

    /// None where it does not answer.
    pub fn machine(&self) -> Option<Machine> {
        let status = self.command(&["status", "--json", "--peers=false"]).ok()?;
        let status: Status = serde_json::from_str(&run(status, ANSWERS).ok()?).ok()?;
        let some = |text: String| Some(text).filter(|text| !text.is_empty());
        let this = status.this.unwrap_or_default();
        let may = |what: &str| this.may.as_ref().is_none_or(|may| may.contains_key(&format!("https://tailscale.com/cap/{what}")));
        let not_admin = !may("is-owner") && !may("is-admin");
        let user = status.user.and_then(|mut users| users.remove(&this.user.to_string()));
        Some(Machine {
            backend: match status.backend_state.as_str() {
                "Running" => Backend::Running,
                "Stopped" => Backend::Off,
                "NeedsLogin" => Backend::SignedOut,
                "NeedsMachineAuth" => Backend::Unapproved,
                _ => Backend::Starting,
            },
            name: some(this.name.trim_end_matches('.').to_lowercase()),
            account: user.and_then(|user| some(user.login)),
            https: status.cert_domains.is_some_and(|names| !names.is_empty()),
            not_admin,
            at: this.ips.and_then(|ips| ips.first().copied()).filter(|_| status.tun),
            sign_in: some(status.auth_url),
        })
    }

    pub fn served(&self) -> Result<Served, String> {
        let said = run(self.command(&["serve", "status", "--json"])?, ANSWERS)?;
        // Nothing served is `{}`, or `null`.
        serde_json::from_str::<Option<Served>>(&said)
            .map(Option::unwrap_or_default)
            .map_err(|e| format!("tailscale serve status: {e}"))
    }

    /// Whether that address opens, asked for as a phone does. The first time Tailscale gets its certificate, which can take a minute, and it goes on
    /// getting it when this no longer waits. None: this machine can't reach itself there, which says nothing of the phone.
    pub fn opens(&self, name: &str, at: IpAddr, port: u16) -> Option<bool> {
        if let Some(dir) = &self.only {
            // There is no such address: its certificate is there unless the test says.
            return Some(!dir.join("no-certificate").exists());
        }
        let at = SocketAddr::new(at, port);
        TcpStream::connect_timeout(&at, KNOCKS).ok()?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().ok()?;
        let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(ANSWERS);
        let client = client.resolve(name, at).build().ok()?;
        // Whatever the page says: that it did takes the certificate.
        Some(runtime.block_on(async { client.get(format!("https://{name}:{port}/")).send().await }).is_ok())
    }

    /// Gives the tailnet the page. Where HTTPS is off it says the link to turn it on, and waits for it.
    pub fn serve(&self, port: u16, page: u16) -> Result<Talk, String> {
        Talk::start(self.command(&["serve", "--bg", "--yes", &format!("--https={port}"), &page_at(page)])?)
    }

    /// Only what is at the root of that port: other paths of it are somebody else's.
    pub fn unserve(&self, port: u16) -> Result<(), String> {
        run(self.command(&["serve", "--yes", &format!("--https={port}"), "--set-path=/", "off"])?, ANSWERS).map(drop)
    }

    /// Connects it as it was, with no flag: with one it wants every setting said again. Signed out, it says where to sign in and waits.
    pub fn up(&self) -> Result<Talk, String> {
        Talk::start(self.command(&["up"])?)
    }

    /// How whoever runs this daemon can be let to change it.
    pub fn permission(&self) -> Asking {
        let user = me();
        Asking { command: format!("sudo tailscale set --operator={user}"), user, ask: self.asks() }
    }

    /// How this machine lets an administrator do something from here. Only Linux does: elsewhere who uses the computer may already, or, on a
    /// Mac, who administers it, and then there is only the command.
    pub fn asks(&self) -> PhoneAsk {
        if !cfg!(target_os = "linux") {
            PhoneAsk::Terminal
        } else if self.is_root() || self.sudo(&["-n", "true"]).is_ok_and(|asks| run(asks, ANSWERS).is_ok()) {
            PhoneAsk::Now
        } else if self.find("pkexec").is_some() && self.has_screen() {
            PhoneAsk::Dialog
        } else {
            PhoneAsk::Terminal
        }
    }

    /// Lets this user change it, as its own help says: `tailscale set --operator`, once.
    pub fn allow(&self, ask: PhoneAsk) -> Result<(), String> {
        let bin = self.bin().ok_or("Tailscale is not on this machine")?;
        let (bin, operator) = (bin.to_string_lossy().into_owned(), format!("--operator={}", me()));
        let within = if ask == PhoneAsk::Dialog { DIALOG } else { ANSWERS };
        run(self.as_root(ask, &[&bin, "set", &operator])?, within).map(drop)
    }

    /// Runs Tailscale's installer as an administrator, from memory: what was checked is what runs. It lets this user change Tailscale in the same
    /// go, which would otherwise take the password again right after.
    pub fn install(&self, ask: PhoneAsk, script: Vec<u8>) -> Result<Talk, String> {
        if self.is_root() {
            return Talk::told(self.as_root(ask, &["/bin/sh"])?, script);
        }
        let bin = self.only.as_ref().map_or("tailscale".into(), |dir| dir.join("tailscale").to_string_lossy().into_owned());
        Talk::told(self.as_root(ask, &["/bin/sh", "-c", INSTALL, "sh", &me(), &bin, INSTALL_WAITS])?, script)
    }

    /// The same, by hand: Tailscale's own words.
    pub fn install_by_hand(&self) -> String {
        format!("curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale set --operator={}", me())
    }

    fn as_root(&self, ask: PhoneAsk, args: &[&str]) -> Result<Command, String> {
        match ask {
            PhoneAsk::Now if self.is_root() => {
                let mut command = Command::new(args[0]);
                command.args(&args[1..]);
                Ok(quiet(command))
            }
            PhoneAsk::Now => self.sudo(&[&["-n"], args].concat()),
            PhoneAsk::Dialog => {
                let mut dialog = Command::new(self.find("pkexec").ok_or("pkexec is not on this machine")?);
                dialog.args(args);
                Ok(quiet(dialog))
            }
            PhoneAsk::Terminal => Err("This machine can only be asked in a terminal".into()),
        }
    }

    fn is_root(&self) -> bool {
        self.only.is_none() && unsafe { libc::geteuid() } == 0
    }

    fn sudo(&self, args: &[&str]) -> Result<Command, String> {
        let mut sudo = Command::new(self.find("sudo").ok_or("sudo is not on this machine")?);
        sudo.args(args);
        Ok(quiet(sudo))
    }

    /// What a Mac's `pkgutil` says of who signed a package.
    pub fn signature(&self, package: &Path) -> Result<String, String> {
        run(self.of_the_system(PKGUTIL, &["--check-signature"], package), ANSWERS * 4)
    }

    /// Opens a package in the Mac's installer, on its screen.
    pub fn open(&self, package: &Path) -> Result<(), String> {
        run(self.of_the_system(OPEN, &[], package), ANSWERS).map(drop)
    }

    fn of_the_system(&self, path: &str, args: &[&str], file: &Path) -> Command {
        let path = Path::new(path);
        let mut command = Command::new(match &self.only {
            Some(dir) => dir.join(path.file_name().unwrap_or_default()),
            None => path.to_path_buf(),
        });
        command.args(args).arg(file);
        let mut command = quiet(command);
        command.env("LC_ALL", "C");
        command
    }

    /// Whether this user has a desktop open on this machine: a daemon the system started has none of its variables.
    fn has_screen(&self) -> bool {
        if ["WAYLAND_DISPLAY", "DISPLAY"].iter().any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
            && self.only.is_none()
        {
            return true;
        }
        let ask = |args: &[&str]| {
            let mut ask = Command::new(self.find("loginctl")?);
            ask.args(args);
            run(quiet(ask), ANSWERS).ok().map(|said| said.trim().to_string()).filter(|said| !said.is_empty())
        };
        ask(&["show-user", &me(), "--property=Display", "--value"])
            .and_then(|session| ask(&["show-session", &session, "--property=Type", "--value"]))
            .is_some_and(|kind| kind == "x11" || kind == "wayland")
    }
}

/// Who runs this daemon.
fn me() -> String {
    let mut id = Command::new("id");
    id.arg("-un");
    run(quiet(id), ANSWERS).map(|name| name.trim().to_string()).unwrap_or_else(|_| std::env::var("USER").unwrap_or_default())
}

fn quiet(mut command: Command) -> Command {
    child_env::scrub(&mut command);
    command.env("PATH", shell_path::joined()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Without one the Mac app's binary opens the app, as from Finder.
    if std::env::var_os("TERM").is_none() {
        command.env("TERM", "dumb");
    }
    command
}

/// What a command wrote, or what it complained of.
fn run(command: Command, within: Duration) -> Result<String, String> {
    let mut talk = Talk::start(command)?;
    let until = Instant::now() + within;
    loop {
        match talk.ended() {
            Some(true) => return Ok(talk.out()),
            Some(false) => return Err(talk.words()),
            None if Instant::now() > until => return Err("It didn’t answer in time".into()),
            None => thread::sleep(Duration::from_millis(15)),
        }
    }
}

#[derive(Default)]
struct Said {
    out: String,
    err: String,
    /// How many of its two outputs have ended.
    ended: u8,
}

/// A command that goes on while what it says is read. It ends with this.
pub struct Talk {
    child: Child,
    said: Arc<Mutex<Said>>,
    well: Option<bool>,
    code: Option<i32>,
}

impl Talk {
    fn start(mut command: Command) -> Result<Self, String> {
        let name = Path::new(command.get_program()).file_name().unwrap_or_default().to_string_lossy().into_owned();
        let mut child = command.spawn().map_err(|e| format!("{name}: {e}"))?;
        let said = Arc::new(Mutex::new(Said::default()));
        let (out, err) = (child.stdout.take(), child.stderr.take());
        if let Some(out) = out {
            hear(out, said.clone(), |said| &mut said.out);
        }
        if let Some(err) = err {
            hear(err, said.clone(), |said| &mut said.err);
        }
        Ok(Self { child, said, well: None, code: None })
    }

    /// The same, with something to read, and nothing after it.
    fn told(mut command: Command, what: Vec<u8>) -> Result<Self, String> {
        let mut talk = Self::start({
            command.stdin(Stdio::piped());
            command
        })?;
        if let Some(mut into) = talk.child.stdin.take() {
            // One that ends without reading it all says why by itself.
            let telling = move || drop(into.write_all(&what));
            thread::Builder::new().name("tailscale-tell".into()).spawn(telling).map_err(|e| e.to_string())?;
        }
        Ok(talk)
    }

    fn read<T>(&self, read: impl FnOnce(&Said) -> T) -> T {
        read(&self.said.lock().unwrap_or_else(|held| held.into_inner()))
    }

    /// Whether it ended well, once all it said is read.
    pub fn ended(&mut self) -> Option<bool> {
        if self.well.is_none() {
            let status = self.child.try_wait().ok().flatten();
            (self.well, self.code) = (status.map(|status| status.success()), status.and_then(|status| status.code()));
        }
        self.well.filter(|_| self.read(|said| said.ended == 2))
    }

    fn out(&self) -> String {
        self.read(|said| said.out.clone())
    }

    /// What it said for a person: its complaint, without the advice that follows it.
    pub fn words(&self) -> String {
        self.read(|said| {
            let words = if said.err.trim().is_empty() { &said.out } else { &said.err };
            let first = words.trim().split("\n\n").next().unwrap_or_default().trim();
            first.strip_prefix("error: ").unwrap_or(first).to_string()
        })
    }

    /// The page it asks to be opened, in Tailscale's own site or whichever server this machine has.
    pub fn link(&self) -> Option<String> {
        self.read(|said| {
            [&said.out, &said.err]
                .into_iter()
                .find_map(|text| text.split_whitespace().find(|word| word.starts_with("https://")).map(str::to_string))
        })
    }

    /// The person closed the system's password dialog (`pkexec`'s own code for it).
    pub fn dismissed(&self) -> bool {
        self.code == Some(126) && self.read(|said| said.err.contains(PKEXEC))
    }

    /// The system's password dialog could not be had, or did not let them.
    pub fn unasked(&self) -> bool {
        self.code == Some(127) && self.read(|said| said.err.contains(PKEXEC) || said.err.contains("authentication agent"))
    }

    /// The last a script complained of: before it goes all it did, each line of it after a `+`.
    pub fn last_words(&self) -> String {
        let last = |text: &str| {
            let said = text.lines().rev().map(str::trim).find(|line| !line.is_empty() && !line.starts_with('+'));
            said.map(str::to_string)
        };
        self.read(|said| last(&said.err).or_else(|| last(&said.out))).unwrap_or_else(|| "It ended without saying why".into())
    }

    pub fn denied(&self) -> bool {
        self.read(|said| is_denied(&said.err) || is_denied(&said.out))
    }
}

impl Drop for Talk {
    fn drop(&mut self) {
        if self.well.is_none() {
            // One that is an administrator's by now is not ours to end, nor to wait for.
            if self.child.kill().is_ok() {
                let _ = self.child.wait();
            }
        }
    }
}

fn hear(from: impl Read + Send + 'static, said: Arc<Mutex<Said>>, which: fn(&mut Said) -> &mut String) {
    let hearing = said.clone();
    let heard = thread::Builder::new().name("tailscale-hear".into()).spawn(move || {
        let mut from = BufReader::new(from);
        let mut line = Vec::new();
        while from.read_until(b'\n', &mut line).is_ok_and(|read| read > 0) {
            which(&mut hearing.lock().unwrap_or_else(|held| held.into_inner())).push_str(&String::from_utf8_lossy(&line));
            line.clear();
        }
        hearing.lock().unwrap_or_else(|held| held.into_inner()).ended += 1;
    });
    if heard.is_err() {
        said.lock().unwrap_or_else(|held| held.into_inner()).ended += 1;
    }
}
