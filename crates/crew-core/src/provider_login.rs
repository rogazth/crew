//! Signing in. Every CLI signs in through a terminal tab: [`command`] says
//! what to type. Codex also has a device-code flow the daemon can host
//! itself: it keeps a `codex app-server` alive while the user approves the
//! code in a browser, and says how it ended.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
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
const TICK: Duration = Duration::from_millis(250);

/// The commands to sign in and out of `provider` by hand in a terminal.
pub fn command(provider: &str) -> Result<ProviderLoginCommand, String> {
    let (login, logout) = match provider {
        "claude" => ("claude auth login", "claude auth logout"),
        "codex" => ("codex login", "codex logout"),
        "cursor" => ("cursor-agent login", "cursor-agent logout"),
        "opencode" => ("opencode auth login", "opencode auth logout"),
        "grok" => ("grok login", "grok logout"),
        other => return Err(format!("unknown provider `{other}`")),
    };
    Ok(ProviderLoginCommand { provider: provider.into(), login: login.into(), logout: logout.into() })
}

/// The link `claude auth login` prints for signing in from anywhere.
fn claude_login_url(line: &str) -> Option<String> {
    let at = line.find("https://")?;
    let url = line[at..].split_whitespace().next()?;
    url.contains("oauth").then(|| url.to_string())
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
    })
}

pub type Listener = Arc<dyn Fn(&ProviderLoginEvent) + Send + Sync>;

#[derive(Clone, Default)]
pub struct ProviderLogins {
    /// The flows waiting on a browser, by login id: how to stop each.
    active: Arc<Mutex<HashMap<String, Sender<()>>>>,
    /// Where a Claude sign-in takes the code its page shows, by login id.
    codes: Arc<Mutex<HashMap<String, ChildStdin>>>,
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
        let listener = self.listener.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(listener) = listener {
            listener(event);
        }
    }

    /// Starts Codex's device-code sign-in. Another flow still waiting is cancelled first.
    pub fn start_codex(&self) -> Result<ProviderLoginFlow, String> {
        let bin = shell_path::resolve("codex").ok_or("codex is not installed")?;
        let mut server = AppServer::start(&bin.to_string_lossy()).ok_or("could not start `codex app-server`")?;
        let result = server
            .call("account/login/start", Some(json!({ "type": "chatgptDeviceCode" })), START_TIMEOUT)
            .ok_or("Codex did not answer the sign-in request")?;
        let flow = parse_flow(&result).ok_or("Codex did not give a sign-in code")?;
        for id in self.active_ids() {
            self.cancel(&id);
        }
        let (stop, stopped) = mpsc::channel();
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(flow.login_id.clone(), stop);
        let host = self.clone();
        let login_id = flow.login_id.clone();
        thread::spawn(move || host.wait(server, &login_id, stopped));
        Ok(flow)
    }

    /// Starts `claude auth login` for the account in config folder `dir` (the
    /// default's without one). The CLI opens the browser itself where it can and
    /// finishes when the page comes back; the URL it prints is for anywhere else,
    /// and that page shows a code to paste back ([`Self::submit_code`]).
    pub fn start_claude(&self, dir: Option<PathBuf>, account: Option<String>) -> Result<ProviderLoginFlow, String> {
        let bin = shell_path::resolve("claude").ok_or("Claude Code is not installed")?;
        let mut command = Command::new(bin);
        command
            .args(["auth", "login"])
            .env("PATH", shell_path::joined())
            .env("NO_COLOR", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(dir) = &dir {
            command.env(crate::agent_accounts::CLAUDE_ENV, dir);
        }
        let mut child = command.spawn().map_err(|e| format!("claude auth login: {e}"))?;
        let (lines_tx, lines) = mpsc::channel::<String>();
        for pipe in [child.stdout.take().map(|p| Box::new(p) as Box<dyn std::io::Read + Send>), child.stderr.take().map(|p| Box::new(p) as _)]
            .into_iter()
            .flatten()
        {
            let tx = lines_tx.clone();
            // The prompt for a code ends without a newline: split on it too.
            thread::spawn(move || {
                let mut reader = BufReader::new(pipe);
                let mut buffer = Vec::new();
                while reader.read_until(b'\n', &mut buffer).map(|n| n > 0).unwrap_or(false) {
                    let _ = tx.send(String::from_utf8_lossy(&buffer).trim().to_string());
                    buffer.clear();
                }
            });
        }
        drop(lines_tx);
        let deadline = Instant::now() + START_TIMEOUT;
        let mut said = Vec::new();
        let url = loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match lines.recv_timeout(left) {
                Ok(line) => {
                    if let Some(url) = claude_login_url(&line) {
                        break url;
                    }
                    said.push(line);
                }
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let said = said.into_iter().rfind(|line| !line.is_empty());
                    return Err(said.unwrap_or_else(|| "Claude Code did not give a sign-in link".into()));
                }
            }
        };
        let login_id = uuid::Uuid::new_v4().to_string();
        if let Some(stdin) = child.stdin.take() {
            self.codes.lock().unwrap_or_else(|e| e.into_inner()).insert(login_id.clone(), stdin);
        }
        let (stop, stopped) = mpsc::channel();
        self.active.lock().unwrap_or_else(|e| e.into_inner()).insert(login_id.clone(), stop);
        let host = self.clone();
        let (id, who) = (login_id.clone(), account.clone());
        thread::spawn(move || host.wait_claude(child, lines, &id, who, dir, stopped));
        Ok(ProviderLoginFlow {
            provider: "claude".into(),
            login_id,
            user_code: String::new(),
            verification_url: url,
            account,
            takes_code: true,
        })
    }

    /// Hands a Claude sign-in the code its page showed.
    pub fn submit_code(&self, login_id: &str, code: &str) -> Result<(), String> {
        let mut codes = self.codes.lock().unwrap_or_else(|e| e.into_inner());
        let stdin = codes.get_mut(login_id).ok_or("That sign-in is over")?;
        writeln!(stdin, "{}", code.trim()).and_then(|_| stdin.flush()).map_err(|e| format!("claude auth login: {e}"))
    }

    /// Holds `claude auth login` until it exits, is cancelled or times out.
    fn wait_claude(
        &self,
        mut child: std::process::Child,
        lines: Receiver<String>,
        login_id: &str,
        account: Option<String>,
        dir: Option<PathBuf>,
        stopped: Receiver<()>,
    ) {
        let deadline = Instant::now() + FLOW_TIMEOUT;
        let event = |phase, error: Option<String>| ProviderLoginEvent {
            provider: "claude".into(),
            login_id: login_id.into(),
            account: account.clone(),
            phase,
            error,
        };
        let mut last = None;
        let ended = loop {
            while let Ok(line) = lines.try_recv() {
                // What it says after its prompt for a code shares the prompt's line.
                let said = line.rsplit_once("prompted >").map_or(line.as_str(), |(_, after)| after).trim();
                if !said.is_empty() {
                    last = Some(said.to_string());
                }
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
                    break event(ProviderLoginPhase::Failed, Some(last.take().unwrap_or_else(|| "Claude Code did not sign in".into())))
                }
                Ok(None) => thread::sleep(TICK),
                Err(error) => break event(ProviderLoginPhase::Failed, Some(error.to_string())),
            }
        };
        let _ = child.wait();
        self.codes.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        provider_status::invalidate();
        crate::agent_accounts::forget_status(dir.as_deref());
        self.emit(&ended);
    }

    fn active_ids(&self) -> Vec<String> {
        self.active.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect()
    }

    /// Stops waiting for `login_id`; the app-server goes with it.
    pub fn cancel(&self, login_id: &str) -> bool {
        let stop = self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(login_id);
        match stop {
            Some(stop) => {
                let _ = stop.send(());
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
        assert_eq!(command("cursor").unwrap().logout, "cursor-agent logout");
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
}
