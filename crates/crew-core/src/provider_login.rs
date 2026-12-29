//! Signing in. The daemon hosts the sign-in itself, with no terminal: Claude
//! Code and Grok run their own `login` in the background
//! ([`ProviderLogins::start_cli`]), and Codex keeps a `codex app-server` alive.
//! Either way the page is opened in a browser and the `provider-login` event
//! says how it ended. With that browser on this machine the CLI's own loopback
//! listener takes the redirect and there is nothing to type; from another one,
//! or where that does not start, the page gives a code to paste back (Claude)
//! or takes one to approve (Codex, Grok). OpenCode asks which service to sign
//! in to, so it still signs in through a terminal tab: [`command`] says what
//! to type.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::PathBuf;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crew_protocol::{ProviderLoginCommand, ProviderLoginEvent, ProviderLoginFlow, ProviderLoginPhase};
use serde_json::{json, Value};

use crate::provider_status;
use crate::shell_path;
use crate::usage::codex::AppServer;

/// How long the code is waited for; the server's own code expires about then.
const FLOW_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const START_TIMEOUT: Duration = Duration::from_secs(20);
/// How long Claude Code is given, once it printed its page, to hand over the
/// one it opens itself.
const BROWSER_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 3 });
const TICK: Duration = Duration::from_millis(250);
/// How long a pasted code is waited on: Claude Code checks it with its server
/// in about a second, and either ends or says what was wrong and asks again.
const CODE_TIMEOUT: Duration = Duration::from_secs(20);
/// How long the CLI may take to end after it complained about a code, before
/// the complaint is taken as its answer (it asks for the code again).
const CODE_GRACE: Duration = Duration::from_millis(1500);

/// A line a CLI printed, and whether it came on stderr, where it complains.
struct Said {
    text: String,
    err: bool,
}

/// The commands to sign in and out of `provider` by hand in a terminal.
pub fn command(provider: &str) -> Result<ProviderLoginCommand, String> {
    let (login, logout) = match provider {
        "claude" => ("claude auth login", "claude auth logout"),
        "codex" => ("codex login", "codex logout"),
        "opencode" => ("opencode auth login", "opencode auth logout"),
        "grok" => ("grok login", "grok logout"),
        other => return Err(format!("unknown provider `{other}`")),
    };
    Ok(ProviderLoginCommand { provider: provider.into(), login: login.into(), logout: logout.into() })
}

/// The first link on a line.
fn link_in(line: &str) -> Option<&str> {
    let at = line.find("https://")?;
    line[at..].split_whitespace().next()
}

/// The link `claude auth login` prints for signing in from anywhere.
fn claude_login_url(line: &str) -> Option<String> {
    link_in(line).filter(|url| url.contains("oauth")).map(str::to_string)
}

/// Stands in for Claude Code's browser (`BROWSER`): the page it opens, whose
/// redirect its own listener takes, is not the one it prints. The script is
/// only its owner's, and writes the page next to itself.
struct Browser {
    dir: PathBuf,
}

impl Browser {
    fn new() -> std::io::Result<Self> {
        let dir = crate::paths::tmp("sign-in").join(uuid::Uuid::new_v4().to_string());
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;
        let browser = Self { dir };
        std::fs::write(browser.script(), "#!/bin/sh\numask 077\nprintf %s \"$1\" > \"$0.tmp\" && mv \"$0.tmp\" \"$0.url\"\n")?;
        std::fs::set_permissions(browser.script(), std::fs::Permissions::from_mode(0o700))?;
        Ok(browser)
    }

    fn script(&self) -> PathBuf {
        self.dir.join("open")
    }

    /// The page it was asked to open, once it was.
    fn page(&self, within: Duration) -> Option<String> {
        let until = Instant::now() + within;
        loop {
            if let Ok(url) = std::fs::read_to_string(self.dir.join("open.url")) {
                return Some(url).filter(|url| !url.is_empty());
            }
            if Instant::now() >= until {
                return None;
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Whether a sign-in page sends the browser back to a listener on the machine
/// that opened it.
fn comes_back(page: &str) -> bool {
    let Ok(page) = url::Url::parse(page) else {
        return false;
    };
    page.query_pairs()
        .find(|(key, _)| key == "redirect_uri")
        .and_then(|(_, redirect)| url::Url::parse(&redirect).ok())
        .is_some_and(|redirect| {
            redirect.scheme() == "http" && matches!(redirect.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
        })
}

/// The page `grok login --oauth` prints: the one it opens, whose redirect its
/// own listener takes.
fn grok_loopback(line: &str) -> Option<(String, String)> {
    link_in(line).filter(|url| comes_back(url)).map(|url| (url.to_string(), String::new()))
}

/// The page `grok login --device-auth` prints, and the code it carries:
/// `https://accounts.x.ai/oauth2/device?user_code=2MGV-88XV`.
fn grok_device(line: &str) -> Option<(String, String)> {
    let url = link_in(line)?;
    let (_, query) = url.split_once('?')?;
    let code = query.split('&').find_map(|pair| pair.strip_prefix("user_code="))?;
    (!code.is_empty()).then(|| (url.to_string(), code.to_string()))
}

/// A CLI's own login, run in the background: how to start it and how to read
/// the page to sign in on (and its device code, if any) off a line it prints.
struct CliLogin {
    provider: &'static str,
    /// What it is called in a sentence: "Claude Code".
    name: &'static str,
    command: Command,
    page: fn(&str) -> Option<(String, String)>,
    /// Its page shows a code to paste back ([`ProviderLogins::submit_code`]).
    takes_code: bool,
    /// What its `BROWSER` is, to learn the page it opens itself; Claude's only.
    browser: Option<Browser>,
    /// The account it signs in to and that account's config folder; Claude's only.
    account: Option<String>,
    dir: Option<PathBuf>,
}

impl CliLogin {
    fn new(provider: &'static str, name: &'static str, binary: &str, args: &[&str]) -> Result<Self, String> {
        let bin = shell_path::resolve(binary).ok_or_else(|| format!("{name} is not installed"))?;
        let mut command = Command::new(bin);
        command.args(args).env("PATH", shell_path::joined()).env("NO_COLOR", "1");
        Ok(Self { provider, name, command, page: |_| None, takes_code: false, browser: None, account: None, dir: None })
    }
}

/// A flow waiting on a browser: whose it is, and how to stop it.
struct Active {
    provider: String,
    account: Option<String>,
    stop: Sender<()>,
}

/// The device code out of a `account/login/start` result.
pub fn parse_flow(result: &Value) -> Option<ProviderLoginFlow> {
    let text = |key: &str| result.get(key).and_then(Value::as_str).filter(|v| !v.is_empty()).map(str::to_string);
    Some(ProviderLoginFlow {
        provider: "codex".into(),
        login_id: text("loginId")?,
        user_code: text("userCode")?,
        verification_url: text("verificationUrl")?,
        account: None,
        takes_code: false,
        opens_page: false,
    })
}

/// The page out of an `account/login/start` of type `chatgpt`, whose redirect
/// the app-server's own listener takes; it opens nothing.
pub fn parse_browser_flow(result: &Value) -> Option<ProviderLoginFlow> {
    let text = |key: &str| result.get(key).and_then(Value::as_str).filter(|v| !v.is_empty()).map(str::to_string);
    Some(ProviderLoginFlow {
        provider: "codex".into(),
        login_id: text("loginId")?,
        user_code: String::new(),
        verification_url: text("authUrl")?,
        account: None,
        takes_code: false,
        opens_page: false,
    })
}

/// How an `account/login/completed` notification ended the flow `login_id`;
/// None when it is about another login or is not that notification.
pub fn parse_completed(message: &Value, login_id: &str) -> Option<ProviderLoginEvent> {
    if message.get("method").and_then(Value::as_str) != Some("account/login/completed") {
        return None;
    }
    let params = message.get("params")?;
    match params.get("loginId").and_then(Value::as_str) {
        Some(other) if other != login_id => return None,
        _ => {}
    }
    let ok = params.get("success").and_then(Value::as_bool).unwrap_or(false);
    let error = params.get("error").and_then(Value::as_str).filter(|e| !e.is_empty()).map(str::to_string);
    Some(ProviderLoginEvent {
        provider: "codex".into(),
        login_id: login_id.into(),
        account: None,
        phase: if ok { ProviderLoginPhase::Done } else { ProviderLoginPhase::Failed },
        error: if ok { None } else { Some(error.unwrap_or_else(|| "Codex did not sign in".into())) },
        session_id: None,
    })
}

pub type Listener = Arc<dyn Fn(&ProviderLoginEvent) + Send + Sync>;

#[derive(Clone, Default)]
pub struct ProviderLogins {
    /// The flows waiting on a browser, by login id.
    active: Arc<Mutex<HashMap<String, Active>>>,
    /// Where a sign-in that `takes_code` (Claude's) takes the code its page shows, by login id.
    codes: Arc<Mutex<HashMap<String, ChildStdin>>>,
    /// What the CLI says after a code was handed to it, for the call waiting
    /// on its answer ([`Self::submit_code`]), by login id. Dropped when it ends.
    answers: Arc<Mutex<HashMap<String, Sender<Said>>>>,
    /// The chat each sign-in was started from, by login id; its end names it.
    sessions: Arc<Mutex<HashMap<String, String>>>,
    listener: Arc<Mutex<Option<Listener>>>,
}

impl ProviderLogins {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_listener(&self, listener: Listener) {
        *self.listener.lock().unwrap_or_else(|e| e.into_inner()) = Some(listener);
    }

    fn emit(&self, event: &ProviderLoginEvent) {
        let session = self.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(&event.login_id);
        let event = ProviderLoginEvent { session_id: session, ..event.clone() };
        let listener = self.listener.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(listener) = listener {
            listener(&event);
        }
    }

    /// Notes that `login_id` was started from chat `session_id`, which its end
    /// names; false when that sign-in is already over.
    pub fn for_session(&self, login_id: &str, session_id: &str) -> bool {
        let active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if !active.contains_key(login_id) {
            return false;
        }
        self.sessions.lock().unwrap_or_else(|e| e.into_inner()).insert(login_id.into(), session_id.into());
        true
    }

    /// Starts Codex's sign-in: with the browser on this machine (`here`) the
    /// app-server's listener takes the redirect, else, or where that listener
    /// does not start, a device code. Another flow still waiting is cancelled
    /// first: it holds that listener's port.
    pub fn start_codex(&self, here: bool) -> Result<ProviderLoginFlow, String> {
        let bin = shell_path::resolve("codex").ok_or("codex is not installed")?;
        self.codex_login(&bin.to_string_lossy(), here)
    }

    fn codex_login(&self, bin: &str, here: bool) -> Result<ProviderLoginFlow, String> {
        self.cancel_others("codex", None);
        let mut server = AppServer::start(bin).ok_or("could not start `codex app-server`")?;
        let mut ask = |kind: &str| server.call("account/login/start", Some(json!({ "type": kind })), START_TIMEOUT);
        let flow = match here.then(|| ask("chatgpt")).flatten().as_ref().and_then(parse_browser_flow) {
            Some(flow) => flow,
            None => {
                let result = ask("chatgptDeviceCode").ok_or("Codex did not answer the sign-in request")?;
                parse_flow(&result).ok_or("Codex did not give a sign-in code")?
            }
        };
        let stopped = self.hold(&flow.login_id, "codex", None);
        let host = self.clone();
        let login_id = flow.login_id.clone();
        thread::spawn(move || host.wait(server, &login_id, stopped));
        Ok(flow)
    }

    /// Starts `claude auth login` for the account in config folder `dir` (the
    /// default's without one). The CLI opens a page whose redirect its own
    /// listener takes, and prints another that shows a code to paste back
    /// ([`Self::submit_code`]), for a browser anywhere else. With the browser
    /// on this machine (`here`) Crew opens the first one, which the CLI hands
    /// to its `BROWSER`.
    pub fn start_claude(&self, dir: Option<PathBuf>, account: Option<String>, here: bool) -> Result<ProviderLoginFlow, String> {
        let mut cli = CliLogin::new("claude", "Claude Code", "claude", &["auth", "login"])?;
        if let Some(dir) = &dir {
            cli.command.env(crate::agent_accounts::CLAUDE_ENV, dir);
        }
        cli.page = |line| claude_login_url(line).map(|url| (url, String::new()));
        cli.takes_code = true;
        // Without the stand-in it signs in as from another machine.
        cli.browser = here.then(Browser::new).and_then(Result::ok);
        cli.account = account;
        cli.dir = dir;
        self.start_cli(cli)
    }

    /// Starts `grok login`: with the browser on this machine (`here`) its
    /// loopback sign-in (`--oauth`), else, or where that gives no page, a
    /// device code. Either way the CLI opens the page itself where it can.
    pub fn start_grok(&self, here: bool) -> Result<ProviderLoginFlow, String> {
        let login = |args: &[&str], page| {
            let mut cli = CliLogin::new("grok", "Grok", "grok", args)?;
            cli.command.envs(crate::providers::grok::isolation_env());
            cli.page = page;
            self.start_cli(cli)
        };
        if here {
            if let Ok(flow) = login(&["login", "--oauth"], grok_loopback) {
                return Ok(flow);
            }
        }
        login(&["login", "--device-auth"], grok_device)
    }

    /// Runs a CLI's login with no terminal until it prints the page to sign in
    /// on; [`Self::wait_cli`] then holds it until it exits. Another flow for the
    /// same account is cancelled first: two logins would fight over its credentials.
    fn start_cli(&self, cli: CliLogin) -> Result<ProviderLoginFlow, String> {
        let CliLogin { provider, name, mut command, page, takes_code, browser, account, dir } = cli;
        self.cancel_others(provider, account.as_deref());
        if let Some(browser) = &browser {
            command.env("BROWSER", browser.script());
        }
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // Its page is shown and this thread ends; the CLI has to stay up until the code is approved.
        let mut child = crate::launcher::spawn(command).map_err(|e| format!("{name}: {e}"))?;
        let (lines_tx, lines) = mpsc::channel::<Said>();
        for (pipe, err) in [
            (child.stdout.take().map(|p| Box::new(p) as Box<dyn std::io::Read + Send>), false),
            (child.stderr.take().map(|p| Box::new(p) as _), true),
        ]
        .into_iter()
        .filter_map(|(pipe, err)| Some((pipe?, err)))
        {
            let tx = lines_tx.clone();
            // The prompt for a code ends without a newline: split on it too.
            thread::spawn(move || {
                let mut reader = BufReader::new(pipe);
                let mut buffer = Vec::new();
                while reader.read_until(b'\n', &mut buffer).map(|n| n > 0).unwrap_or(false) {
                    let line = provider_status::strip_ansi(&String::from_utf8_lossy(&buffer));
                    let _ = tx.send(Said { text: line.trim().to_string(), err });
                    buffer.clear();
                }
            });
        }
        drop(lines_tx);
        let deadline = Instant::now() + START_TIMEOUT;
        let mut said = Vec::new();
        let (mut url, user_code) = loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match lines.recv_timeout(left) {
                Ok(line) => {
                    if let Some(found) = page(&line.text) {
                        break found;
                    }
                    said.push(line.text);
                }
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let said = said.into_iter().rfind(|line| !line.is_empty());
                    return Err(said.unwrap_or_else(|| format!("{name} did not give a sign-in link")));
                }
            }
        };
        // The page the CLI opened by itself, which Crew opens in its place.
        let opened = browser.and_then(|browser| browser.page(BROWSER_TIMEOUT));
        let automatic = opened.as_deref().is_some_and(comes_back);
        let opens_page = opened.is_none();
        url = opened.unwrap_or(url);
        let login_id = uuid::Uuid::new_v4().to_string();
        if let Some(stdin) = child.stdin.take().filter(|_| takes_code) {
            self.codes.lock().unwrap_or_else(|e| e.into_inner()).insert(login_id.clone(), stdin);
        }
        let stopped = self.hold(&login_id, provider, account.as_deref());
        let host = self.clone();
        let (id, who) = (login_id.clone(), account.clone());
        thread::spawn(move || host.wait_cli(child, lines, provider, name, &id, who, dir, stopped));
        Ok(ProviderLoginFlow {
            provider: provider.into(),
            login_id,
            user_code,
            verification_url: url,
            account,
            takes_code: takes_code && !automatic,
            opens_page,
        })
    }

    /// Hands a Claude sign-in the code its page showed, and waits on its
    /// answer. Ok once the CLI ended: the `provider-login` event says how. A
    /// code it refuses but asks again for (one cut short, or a link) is an Err
    /// with what it said, the sign-in still waiting for another; so is one it
    /// says nothing about for [`CODE_TIMEOUT`].
    pub fn submit_code(&self, login_id: &str, code: &str) -> Result<(), String> {
        self.submit_code_within(login_id, code, CODE_TIMEOUT, CODE_GRACE)
    }

    fn submit_code_within(&self, login_id: &str, code: &str, timeout: Duration, grace: Duration) -> Result<(), String> {
        let (tx, answer) = mpsc::channel();
        {
            let mut codes = self.codes.lock().unwrap_or_else(|e| e.into_inner());
            let stdin = codes.get_mut(login_id).ok_or("That sign-in is over")?;
            let mut answers = self.answers.lock().unwrap_or_else(|e| e.into_inner());
            if answers.contains_key(login_id) {
                return Err("A code is already being checked".into());
            }
            writeln!(stdin, "{}", code.trim()).and_then(|_| stdin.flush()).map_err(|e| format!("claude auth login: {e}"))?;
            answers.insert(login_id.into(), tx);
        }
        let given_up = |error: String| {
            self.answers.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
            Err(error)
        };
        let deadline = Instant::now() + timeout;
        let mut last: Option<String> = None;
        let mut complaint: Option<(String, Instant)> = None;
        loop {
            let until = complaint.as_ref().map_or(deadline, |(_, at)| (*at + grace).min(deadline));
            match answer.recv_timeout(until.saturating_duration_since(Instant::now())) {
                Ok(said) => {
                    let text = said.text.rsplit_once("prompted >").map_or(said.text.as_str(), |(_, after)| after).trim();
                    if text.is_empty() {
                        continue;
                    }
                    last = Some(text.to_string());
                    if said.err {
                        complaint = Some((text.to_string(), Instant::now()));
                    }
                }
                // It ended: how comes as the event.
                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Some((said, _)) = complaint {
                        return given_up(said);
                    }
                    if Instant::now() >= deadline {
                        return given_up(last.unwrap_or_else(|| "Claude Code did not answer the code".into()));
                    }
                }
            }
        }
    }

    /// Holds a CLI's login until it exits, is cancelled or times out.
    #[allow(clippy::too_many_arguments)]
    fn wait_cli(
        &self,
        mut child: std::process::Child,
        lines: Receiver<Said>,
        provider: &str,
        name: &str,
        login_id: &str,
        account: Option<String>,
        dir: Option<PathBuf>,
        stopped: Receiver<()>,
    ) {
        let deadline = Instant::now() + FLOW_TIMEOUT;
        let event = |phase, error: Option<String>| ProviderLoginEvent {
            provider: provider.into(),
            login_id: login_id.into(),
            account: account.clone(),
            phase,
            error,
            session_id: None,
        };
        let mut last = None;
        let mut heard = |line: Said| {
            // What it says after its prompt for a code shares the prompt's line.
            let said = line.text.rsplit_once("prompted >").map_or(line.text.as_str(), |(_, after)| after).trim();
            if !said.is_empty() {
                last = Some(said.to_string());
            }
            // A code handed over waits on what comes next.
            if let Some(answer) = self.answers.lock().unwrap_or_else(|e| e.into_inner()).get(login_id) {
                let _ = answer.send(line);
            }
        };
        let ended = loop {
            while let Ok(line) = lines.try_recv() {
                heard(line);
            }
            if !matches!(stopped.try_recv(), Err(TryRecvError::Empty)) {
                let _ = child.kill();
                break event(ProviderLoginPhase::Cancelled, None);
            }
            if Instant::now() > deadline {
                let _ = child.kill();
                break event(ProviderLoginPhase::Failed, Some("The sign-in link expired".into()));
            }
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break event(ProviderLoginPhase::Done, None),
                Ok(Some(_)) => {
                    // Its last words can still be on their way from the pipes.
                    while let Ok(line) = lines.recv_timeout(Duration::from_millis(500)) {
                        heard(line);
                    }
                    break event(
                        ProviderLoginPhase::Failed,
                        Some(last.take().unwrap_or_else(|| format!("{name} did not sign in"))),
                    );
                }
                Ok(None) => thread::sleep(TICK),
                Err(error) => break event(ProviderLoginPhase::Failed, Some(error.to_string())),
            }
        };
        let _ = child.wait();
        self.codes.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        self.answers.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        provider_status::invalidate();
        if provider == "claude" {
            crate::agent_accounts::forget_status(dir.as_deref());
        }
        self.emit(&ended);
    }

    /// Notes a flow as waiting; what it is given is how it is told to stop.
    fn hold(&self, login_id: &str, provider: &str, account: Option<&str>) -> Receiver<()> {
        let (stop, stopped) = mpsc::channel();
        let active = Active { provider: provider.into(), account: account.map(str::to_string), stop };
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(login_id.into(), active);
        stopped
    }

    /// Cancels the flows still waiting for `provider`'s `account`.
    fn cancel_others(&self, provider: &str, account: Option<&str>) {
        let ids: Vec<String> = self
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|(_, active)| active.provider == provider && active.account.as_deref() == account)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            self.cancel(&id);
        }
    }

    /// Stops waiting for `login_id`; the CLI or app-server goes with it.
    pub fn cancel(&self, login_id: &str) -> bool {
        let active = self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        match active {
            Some(active) => {
                let _ = active.stop.send(());
                true
            }
            None => false,
        }
    }

    /// Holds the app-server until the sign-in completes, is cancelled or times out.
    fn wait(&self, server: AppServer, login_id: &str, stopped: Receiver<()>) {
        let deadline = Instant::now() + FLOW_TIMEOUT;
        let event = |phase, error: Option<&str>| ProviderLoginEvent {
            provider: "codex".into(),
            login_id: login_id.into(),
            account: None,
            phase,
            error: error.map(str::to_string),
            session_id: None,
        };
        let ended = loop {
            if !matches!(stopped.try_recv(), Err(TryRecvError::Empty)) {
                break event(ProviderLoginPhase::Cancelled, None);
            }
            if Instant::now() > deadline {
                break event(ProviderLoginPhase::Failed, Some("The sign-in code expired"));
            }
            match server.rx.recv_timeout(TICK) {
                Ok(message) => {
                    if let Some(done) = parse_completed(&message, login_id) {
                        break done;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    break event(ProviderLoginPhase::Failed, Some("Codex stopped before the sign-in finished"))
                }
            }
        };
        drop(server);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        // The account the next lookup sees is a different one.
        provider_status::invalidate();
        self.emit(&ended);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_cli_has_a_login_and_logout_to_type() {
        let claude = command("claude").unwrap();
        assert_eq!((claude.login.as_str(), claude.logout.as_str()), ("claude auth login", "claude auth logout"));
        assert_eq!(command("codex").unwrap().login, "codex login");
        assert_eq!(command("opencode").unwrap().login, "opencode auth login");
        assert_eq!(
            (command("grok").unwrap().login.as_str(), command("grok").unwrap().logout.as_str()),
            ("grok login", "grok logout")
        );
        assert!(command("gemini").is_err());
    }

    #[test]
    fn claudes_sign_in_link_is_read_off_its_line() {
        let line = "If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true&state=x";
        assert_eq!(claude_login_url(line).as_deref(), Some("https://claude.com/cai/oauth/authorize?code=true&state=x"));
        assert_eq!(claude_login_url("Opening browser to sign in…"), None);
        assert_eq!(claude_login_url("see https://docs.anthropic.com for help"), None);
    }

    #[test]
    fn grok_gives_its_device_page_and_the_code_on_it() {
        let line = "  https://accounts.x.ai/oauth2/device?user_code=2MGV-88XV";
        assert_eq!(
            grok_device(line),
            Some(("https://accounts.x.ai/oauth2/device?user_code=2MGV-88XV".into(), "2MGV-88XV".into()))
        );
        assert_eq!(
            grok_device("https://accounts.x.ai/oauth2/device?a=1&user_code=AB-12&b=2").map(|(_, code)| code).as_deref(),
            Some("AB-12")
        );
        assert_eq!(grok_device("To sign in, open this URL in your browser:"), None);
        assert_eq!(grok_device("see https://docs.x.ai/grok for help"), None);
    }

    /// A login that prints `printed` then runs `then`, as a CLI's would.
    fn fake(provider: &'static str, printed: &str, then: &str) -> CliLogin {
        let mut command = Command::new("sh");
        command.args(["-c", &format!("printf '%b' '{printed}'; {then}")]);
        CliLogin {
            provider,
            name: "Fake",
            command,
            page: grok_device,
            takes_code: false,
            browser: None,
            account: None,
            dir: None,
        }
    }

    fn listening(logins: &ProviderLogins) -> Receiver<ProviderLoginEvent> {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        logins.set_listener(Arc::new(move |event| {
            let _ = tx.lock().unwrap().send(event.clone());
        }));
        rx
    }

    #[test]
    fn a_cli_login_hands_over_its_page_and_says_how_it_ended() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let page = "Opening...\\n\\033[90mhttps://accounts.x.ai/oauth2/device?user_code=AB-12\\033[0m\\n";
        let flow = logins.start_cli(fake("grok", page, "sleep 0.3; echo Signed in")).unwrap();
        assert_eq!((flow.provider.as_str(), flow.user_code.as_str()), ("grok", "AB-12"));
        assert_eq!(flow.verification_url, "https://accounts.x.ai/oauth2/device?user_code=AB-12");
        assert!(flow.opens_page && !flow.takes_code);
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.login_id.as_str(), event.phase, event.error), (flow.login_id.as_str(), ProviderLoginPhase::Done, None));

        let flow = logins.start_cli(fake("grok", page, "sleep 0.2; echo 'Device code expired' >&2; exit 1")).unwrap();
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(event.login_id, flow.login_id);
        assert_eq!((event.phase, event.error.as_deref()), (ProviderLoginPhase::Failed, Some("Device code expired")));
    }

    #[test]
    fn a_login_started_from_a_chat_names_it_when_it_ends() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let page = "https://accounts.x.ai/oauth2/device?user_code=AB-12\\n";
        let flow = logins.start_cli(fake("grok", page, "sleep 0.3")).unwrap();
        assert!(logins.for_session(&flow.login_id, "s1"));
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.phase, event.session_id.as_deref()), (ProviderLoginPhase::Done, Some("s1")));
        assert!(!logins.for_session(&flow.login_id, "s1"), "an ended sign-in takes no chat");

        let flow = logins.start_cli(fake("grok", page, "sleep 0.3")).unwrap();
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.login_id, event.session_id), (flow.login_id, None), "one from Settings names none");
    }

    #[test]
    fn a_cli_login_with_no_page_fails_with_what_it_said() {
        let logins = ProviderLogins::new();
        let error = logins.start_cli(fake("grok", "Not signed in: network down\\n", "exit 1")).unwrap_err();
        assert_eq!(error, "Not signed in: network down");
    }

    #[test]
    fn cancelling_stops_the_cli_and_a_new_login_cancels_the_old_one() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let page = "https://accounts.x.ai/oauth2/device?user_code=AB-12\\n";
        let first = logins.start_cli(fake("grok", page, "sleep 30")).unwrap();
        let other = logins.start_cli(fake("claude", page, "sleep 30")).unwrap();
        let second = logins.start_cli(fake("grok", page, "sleep 30")).unwrap();
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.login_id.as_str(), event.phase), (first.login_id.as_str(), ProviderLoginPhase::Cancelled));
        assert!(logins.cancel(&second.login_id));
        assert!(!logins.cancel(&second.login_id));
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.login_id.as_str(), event.phase), (second.login_id.as_str(), ProviderLoginPhase::Cancelled));
        assert!(logins.cancel(&other.login_id), "another CLI's login is left alone");
        ended.recv_timeout(Duration::from_secs(5)).unwrap();
    }

    /// Claude's login as 2.1 runs it: a code cut short is refused and asked
    /// for again, a wrong one ends it, `good#1` signs in.
    fn claude_fake() -> CliLogin {
        let page = "Opening browser to sign in...\\nIf the browser did not open, visit:\\nhttps://claude.com/cai/oauth/authorize?code=true\\nPaste code here if prompted > ";
        let then = r#"while read code; do case "$code" in good#1) echo; echo Login successful.; exit 0;; *#*) echo "Could not log in: That code was not accepted." >&2; exit 1;; *) echo "That does not look like the full code." >&2;; esac; done"#;
        let mut cli = fake("claude", page, then);
        cli.page = |line| claude_login_url(line).map(|url| (url, String::new()));
        cli.takes_code = true;
        cli
    }

    #[test]
    fn a_code_cut_short_is_refused_with_what_the_cli_said_and_another_is_taken() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let flow = logins.start_cli(claude_fake()).unwrap();
        assert!(flow.takes_code);
        let asked = Instant::now();
        let error = logins.submit_code(&flow.login_id, "abc").unwrap_err();
        assert_eq!(error, "That does not look like the full code.");
        assert!(asked.elapsed() < Duration::from_secs(5), "the refusal took {:?}", asked.elapsed());
        assert!(ended.try_recv().is_err(), "the sign-in still waits for a code");
        logins.submit_code(&flow.login_id, "good#1").unwrap();
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((event.login_id.as_str(), event.phase), (flow.login_id.as_str(), ProviderLoginPhase::Done));
        assert_eq!(logins.submit_code(&flow.login_id, "good#1").unwrap_err(), "That sign-in is over");
    }

    #[test]
    fn a_wrong_code_that_ends_the_cli_fails_the_sign_in_with_what_it_said() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let flow = logins.start_cli(claude_fake()).unwrap();
        logins.submit_code(&flow.login_id, "wrong#1").unwrap();
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            (event.phase, event.error.as_deref()),
            (ProviderLoginPhase::Failed, Some("Could not log in: That code was not accepted."))
        );
    }

    #[test]
    fn a_code_the_cli_says_nothing_about_is_given_up_on_in_time() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let page = "https://claude.com/cai/oauth/authorize?code=true\\nPaste code here if prompted > ";
        let mut cli = fake("claude", page, "sleep 30");
        cli.page = |line| claude_login_url(line).map(|url| (url, String::new()));
        cli.takes_code = true;
        let flow = logins.start_cli(cli).unwrap();
        let error = logins.submit_code_within(&flow.login_id, "x#1", Duration::from_millis(400), CODE_GRACE).unwrap_err();
        assert_eq!(error, "Claude Code did not answer the code");
        // Another code can be tried, and cancelling still ends it.
        assert!(logins.submit_code_within(&flow.login_id, "x#2", Duration::from_millis(200), CODE_GRACE).is_err());
        assert!(logins.cancel(&flow.login_id));
        let event = ended.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(event.phase, ProviderLoginPhase::Cancelled);
    }

    #[test]
    fn a_device_code_comes_out_of_the_start_result() {
        let result = json!({ "type": "chatgptDeviceCode", "loginId": "L1", "userCode": "ABCD-1234", "verificationUrl": "https://auth.openai.com/codex/device" });
        let flow = parse_flow(&result).unwrap();
        assert_eq!(
            (flow.login_id.as_str(), flow.user_code.as_str(), flow.verification_url.as_str()),
            ("L1", "ABCD-1234", "https://auth.openai.com/codex/device")
        );
        assert!(parse_flow(&json!({ "type": "chatgpt", "loginId": "L1", "authUrl": "https://x" })).is_none());
        assert!(parse_flow(&Value::Null).is_none());
    }

    #[test]
    fn the_completed_notification_ends_only_its_own_flow() {
        let done = json!({ "method": "account/login/completed", "params": { "loginId": "L1", "success": true, "error": null } });
        let event = parse_completed(&done, "L1").unwrap();
        assert_eq!((event.phase, event.error), (ProviderLoginPhase::Done, None));
        assert!(parse_completed(&done, "L2").is_none());
        let bad =
            json!({ "method": "account/login/completed", "params": { "loginId": null, "success": false, "error": "denied" } });
        let event = parse_completed(&bad, "L1").unwrap();
        assert_eq!((event.phase, event.error.as_deref()), (ProviderLoginPhase::Failed, Some("denied")));
        assert!(parse_completed(&json!({ "method": "account/updated", "params": {} }), "L1").is_none());
        assert!(parse_completed(&json!({ "id": 3, "result": {} }), "L1").is_none());
    }

    /// Claude's login whose browser is Crew's stand-in: it hands `opened` to
    /// it, as the CLI does, then prints the page to open from anywhere.
    fn claude_browser(opened: &str, then: &str) -> CliLogin {
        let printed = "If the browser did not open, visit: https://claude.com/cai/oauth/authorize?code=true\\n";
        let mut command = Command::new("sh");
        command.args(["-c", &format!("[ -n \"{opened}\" ] && \"$BROWSER\" \"{opened}\"; printf '%b' '{printed}'; {then}")]);
        command.env_remove("BROWSER");
        CliLogin {
            provider: "claude",
            name: "Fake",
            command,
            page: |line| claude_login_url(line).map(|url| (url, String::new())),
            takes_code: true,
            browser: Browser::new().ok(),
            account: None,
            dir: None,
        }
    }

    const PRINTED: &str = "https://claude.com/cai/oauth/authorize?code=true";

    #[test]
    fn claudes_own_page_is_the_one_opened_and_it_takes_no_code() {
        let logins = ProviderLogins::new();
        let ended = listening(&logins);
        let opened = "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=http%3A%2F%2Flocalhost%3A5123%2Fcallback";
        let cli = claude_browser(opened, "sleep 0.3");
        let dir = cli.browser.as_ref().unwrap().dir.clone();
        let flow = logins.start_cli(cli).unwrap();
        assert_eq!(flow.verification_url, opened);
        assert!(!flow.opens_page && !flow.takes_code, "{flow:?}");
        assert!(!dir.exists(), "the page is not left on disk");
        assert_eq!(ended.recv_timeout(Duration::from_secs(5)).unwrap().phase, ProviderLoginPhase::Done);
    }

    #[test]
    fn a_page_claude_opens_that_does_not_come_back_still_takes_a_code() {
        let logins = ProviderLogins::new();
        let flow = logins.start_cli(claude_browser(PRINTED, "sleep 30")).unwrap();
        assert_eq!(flow.verification_url, PRINTED);
        assert!(!flow.opens_page && flow.takes_code, "{flow:?}");
        logins.cancel(&flow.login_id);
    }

    #[test]
    fn a_claude_that_leaves_the_stand_in_alone_signs_in_with_a_code() {
        let logins = ProviderLogins::new();
        let flow = logins.start_cli(claude_browser("", "sleep 30")).unwrap();
        assert_eq!(flow.verification_url, PRINTED);
        assert!(flow.opens_page && flow.takes_code, "{flow:?}");
        logins.cancel(&flow.login_id);
    }

    #[test]
    fn only_a_redirect_to_a_loopback_comes_back() {
        for page in [
            "https://a.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback",
            "https://a.example/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1%2Fcallback",
        ] {
            assert!(comes_back(page), "{page}");
        }
        for page in [
            "https://a.example/authorize?redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback",
            "https://a.example/authorize?redirect_uri=http%3A%2F%2Flocalhost.evil.example%2Fcallback",
            "https://accounts.x.ai/oauth2/device?user_code=AB-12",
        ] {
            assert!(!comes_back(page), "{page}");
        }
    }

    #[test]
    fn groks_loopback_page_is_read_off_its_line() {
        let page = "https://auth.x.ai/oauth2/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A52751%2Fcallback&state=s";
        assert_eq!(grok_loopback(&format!("  {page}")), Some((page.to_string(), String::new())));
        assert_eq!(grok_loopback("https://accounts.x.ai/oauth2/device?user_code=AB-12"), None);
    }

    /// An app-server that answers `chatgpt` with `browser` and a device code.
    fn codex_server(browser: &str) -> (PathBuf, String) {
        let script = format!(
            r#"#!/usr/bin/env python3
import json, sys
for line in sys.stdin:
    rec = json.loads(line)
    if "id" not in rec:
        continue
    kind = (rec.get("params") or {{}}).get("type")
    if rec["method"] != "account/login/start":
        print(json.dumps({{"id": rec["id"], "result": {{}}}}), flush=True)
    elif kind == "chatgpt":
        print(json.dumps(dict(id=rec["id"], **{browser})), flush=True)
    else:
        print(json.dumps({{"id": rec["id"], "result": {{"loginId": "D1", "userCode": "ABCD-1234", "verificationUrl": "https://auth.openai.com/codex/device"}}}}), flush=True)
"#
        );
        let dir = crate::test_dir::root().join(format!("crew-codex-login-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = crate::fakes::install(&dir, "codex", &script).to_string_lossy().into_owned();
        (dir, bin)
    }

    #[test]
    fn codex_signs_in_with_its_listener_here_and_a_code_elsewhere_or_without_it() {
        let started =
            r#"{"result": {"type": "chatgpt", "loginId": "B1", "authUrl": "https://auth.openai.com/oauth/authorize?x=1"}}"#;
        let (_dir, bin) = codex_server(started);
        let logins = ProviderLogins::new();
        let flow = logins.codex_login(&bin, true).unwrap();
        assert_eq!((flow.login_id.as_str(), flow.user_code.as_str()), ("B1", ""));
        assert_eq!(flow.verification_url, "https://auth.openai.com/oauth/authorize?x=1");
        assert!(!flow.opens_page && !flow.takes_code);
        let elsewhere = logins.codex_login(&bin, false).unwrap();
        assert_eq!(elsewhere.user_code, "ABCD-1234");

        let (_dir, bin) = codex_server(r#"{"error": {"code": -32603, "message": "Port 127.0.0.1:1457 is already in use"}}"#);
        let flow = logins.codex_login(&bin, true).unwrap();
        assert_eq!((flow.login_id.as_str(), flow.user_code.as_str()), ("D1", "ABCD-1234"));
        logins.cancel(&flow.login_id);
    }
}
