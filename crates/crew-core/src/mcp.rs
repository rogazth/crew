//! `crew mcp` and the bridge client under every `crew` command. Inside a
//! bot or a terminal session they only see the environment Crew handed the
//! process at spawn; from the user's own shell the `crew` CLI builds the link
//! out of `daemon.json` instead.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{json, Value};

/// How long a call waits for the daemon before giving up on it.
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// A tool that waits on purpose (`wait_for_log`) takes `timeout_s` and says
/// how long; the call then waits that long plus this much for the answer to
/// travel back. The wait is capped, so a model cannot hang its own turn.
const WAIT_CAP_S: u64 = 60;
const WAIT_SLACK_S: u64 = 10;
/// Where opencode 2.x puts the id of the session making a tool call, in the
/// `_meta` of every `tools/call`. Its MCP server is one per folder, so this is
/// the only thing that says which session is calling.
const OPENCODE_SESSION_META: &str = "ai.opencode/sessionID";
/// Marks a `tools/*` call as one for a connector's server, by its name.
pub const CONNECTOR_PARAM: &str = "_crewConnector";
/// The workspace opencode's shared server serves, beside the name.
pub const CONNECTOR_WORKSPACE_PARAM: &str = "_crewWorkspace";
/// A remote tool may take a while; the daemon's own budget for one is less.
const CONNECTOR_TIMEOUT: Duration = Duration::from_secs(320);
/// The newest revision this shim knows; a client that asks for an older one gets its own back.
const PROTOCOL_VERSION: &str = "2025-06-18";

/// `crewd --mcp --defer-tools`: opencode's server. opencode puts every tool of a
/// server in each request, so this one lists a core and a `tool_search` that
/// loads the rest (`tools::opencode_core`), and says so with
/// `notifications/tools/list_changed` when it does.
pub const DEFER_ARG: &str = "--defer-tools";

/// `crewd --hook`: what Claude runs when it has compacted a conversation.
pub const HOOK_ARG: &str = "--hook";
/// The bridge method the hook asks, for the notes a compaction took.
pub const HOOK_METHOD: &str = "hook/session_start";
/// Claude waits on its hooks, so the daemon gets little time to answer one.
const HOOK_TIMEOUT: Duration = Duration::from_secs(5);

/// One way into the bridge: where it is and who is knocking.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    socket: String,
    /// Who this process is, as far as the daemon is concerned. Crew minted it
    /// for this session when the turn started; the session id is not sent and
    /// would not be believed.
    token: String,
    /// The workspace a user's call acts in, an id or a path inside one. The
    /// daemon ignores it for a session's token, whose workspace is its own.
    workspace: Option<String>,
}

impl Link {
    pub fn new(socket: impl Into<String>, token: impl Into<String>, workspace: Option<String>) -> Self {
        Self { socket: socket.into(), token: token.into(), workspace }
    }

    pub fn socket(&self) -> &str {
        &self.socket
    }

    /// The link Crew handed this process, if it handed it one.
    pub fn from_env() -> Result<Self, String> {
        let var = |key: &str| {
            std::env::var(key).map_err(|_| format!("{key} is not set; run this from a bot or a terminal session Crew started"))
        };
        Ok(Self { socket: var("CREW_SOCKET")?, token: var("CREW_TOKEN")?, workspace: None })
    }

    /// One connection per call: a line out, a line back.
    pub fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        self.call_from(method, params, None)
    }

    /// The same, naming the opencode session a call came from. Sent for the
    /// daemon to check, and believed there only with the opencode host token
    /// and for a session Crew bound.
    pub fn call_from(&self, method: &str, params: Value, opencode_session: Option<&str>) -> Result<Value, String> {
        let mut stream = UnixStream::connect(&self.socket).map_err(|e| unreachable_error(&e))?;
        let _ = stream.set_read_timeout(Some(call_timeout(method, &params)));
        let mut request = json!({
            "token": self.token,
            "method": method,
            "params": params,
        });
        if let Some(workspace) = &self.workspace {
            request["workspace"] = json!(workspace);
        }
        if let Some(session) = opencode_session {
            request["opencodeSession"] = json!(session);
        }
        let mut line = request.to_string();
        line.push('\n');
        stream.write_all(line.as_bytes()).map_err(|e| e.to_string())?;

        let mut reply = String::new();
        BufReader::new(stream).read_line(&mut reply).map_err(|e| format!("Crew did not answer ({e})"))?;
        let body: Value = serde_json::from_str(&reply).map_err(|e| format!("Bad reply: {e}"))?;
        if let Some(error) = body.get("error").and_then(Value::as_str) {
            return Err(error.to_string());
        }
        Ok(body.get("result").cloned().unwrap_or(Value::Null))
    }
}

/// Said when nothing answers on the socket, so a caller can tell "Crew is not
/// there" from "Crew said no" by the prefix alone.
pub const NOT_RUNNING: &str = "Crew isn't running";

fn unreachable_error(error: &std::io::Error) -> String {
    format!("{NOT_RUNNING} ({error}). Open it or run `crew open`")
}

/// How long one call may take, by the tool it names.
///
/// A tool with a budget of its own (the browser's: crewd waits on Crew's
/// window for it, mounting and loading pages) gets that budget plus the
/// slack, so crewd's answer, even its timeout, arrives before this gives up;
/// and before it, the longest crewd waits on the user's leave.
/// Any other tool whose arguments carry `timeout_s` is one that waits that
/// long on purpose, so the read waits `min(timeout_s, 60) + 10` seconds. The
/// convention is the whole mechanism there: a tool that blocks names its
/// wait `timeout_s` and caps it at 60 itself. `delegate` with `wait` is
/// the one longer wait. Never less than the default.
fn call_timeout(method: &str, params: &Value) -> Duration {
    if method == HOOK_METHOD {
        return HOOK_TIMEOUT;
    }
    if params.get(CONNECTOR_PARAM).is_some() {
        return CONNECTOR_TIMEOUT;
    }
    if method != "tools/call" {
        return CALL_TIMEOUT;
    }
    let name = params.get("name").and_then(Value::as_str);
    let arguments = params.get("arguments");
    let no_args = Value::Null;
    if let Some(budget) = name.and_then(|name| crate::browser_tools::budget(name, arguments.unwrap_or(&no_args))) {
        // A browser call may first wait on the user's leave to use their browser.
        let asking = name.and_then(crate::browser_tools::user_wait).unwrap_or_default();
        return (asking + budget + Duration::from_secs(WAIT_SLACK_S)).max(CALL_TIMEOUT);
    }
    // `delegate` with `wait` blocks for the subagent's turn: 600 s unless
    // `timeout_s` says otherwise, 3600 at most (plan §7e.2).
    if name == Some("delegate") {
        let args = arguments.unwrap_or(&no_args);
        if args.get("wait").and_then(Value::as_bool) != Some(true) {
            return CALL_TIMEOUT;
        }
        use crate::session_tools::{WAIT_DEFAULT_S, WAIT_MAX_S};
        let secs = args
            .get("timeout_s")
            .and_then(Value::as_f64)
            .filter(|secs| secs.is_finite() && *secs > 0.0)
            .map(|secs| secs.ceil() as u64)
            .unwrap_or(WAIT_DEFAULT_S)
            .min(WAIT_MAX_S);
        return Duration::from_secs(secs + WAIT_SLACK_S).max(CALL_TIMEOUT);
    }
    let asked = arguments
        .and_then(|args| args.get("timeout_s"))
        .and_then(|value| value.as_f64().filter(|secs| secs.is_finite() && *secs > 0.0));
    match asked {
        Some(secs) => {
            let waited = Duration::from_secs((secs.ceil() as u64).min(WAIT_CAP_S) + WAIT_SLACK_S);
            waited.max(CALL_TIMEOUT)
        }
        None => CALL_TIMEOUT,
    }
}

/// Model Context Protocol over stdio. Only `tools/*` is forwarded; the rest is
/// the handshake every client sends first.
#[allow(clippy::disallowed_macros)] // `crew mcp` speaks MCP on stdout, so its error goes to stderr
pub fn serve_stdio() -> ExitCode {
    match Link::from_env() {
        Ok(link) if std::env::args().any(|arg| arg == DEFER_ARG) => serve_deferring(&link),
        Ok(link) => serve_stdio_with(&link),
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

/// The same server over a link the caller built: the `crew` CLI outside a
/// session speaks as the user, from `daemon.json`.
pub fn serve_stdio_with(link: &Link) -> ExitCode {
    serve_lines(|method, params| handle(link, method, params))
}

/// The tools a deferring server has loaded since it started, and the notices
/// it owes the client for them. One server serves one folder, so what one
/// session loads stays listed for every session there.
#[derive(Default)]
struct Deferral {
    loaded: RefCell<BTreeSet<String>>,
    notices: RefCell<Vec<Value>>,
}

fn serve_deferring(link: &Link) -> ExitCode {
    let deferral = Deferral::default();
    serve_lines_noticing(|method, params| handle_with(link, method, params, Some(&deferral)), || deferral.notices.take())
}

/// `crewd --hook`: the `SessionStart` hook of a conversation Claude compacted.
/// It reads the hook's input from stdin, asks the daemon for the notes the
/// compaction took (`hook/session_start`) and prints them as the context the
/// model reads next. Anything that is not a compaction, or not a Crew
/// session, ends quietly with 0. A daemon that does not answer ends with 1
/// and says why on stderr: Claude reports the hook as failed (not blocking),
/// and Crew, which watches for that, says the notes again with the next turn.
#[allow(clippy::disallowed_macros)] // a hook speaks on stdout and stderr
pub fn run_hook() -> ExitCode {
    use std::io::Read;
    let mut input = String::new();
    let _ = std::io::stdin().take(1 << 20).read_to_string(&mut input);
    let Ok(link) = Link::from_env() else { return ExitCode::SUCCESS };
    match hook_output(&link, &input) {
        Ok(Some(output)) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Ok(None) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("Crew could not hand over the notes: {e}");
            ExitCode::FAILURE
        }
    }
}

/// What the hook prints for the hook's `input`: the notes as additional
/// context, or nothing.
fn hook_output(link: &Link, input: &str) -> Result<Option<String>, String> {
    let Ok(event) = serde_json::from_str::<Value>(input) else { return Ok(None) };
    if event.get("source").and_then(Value::as_str) != Some("compact") {
        return Ok(None);
    }
    let reply = link.call(HOOK_METHOD, event)?;
    Ok(reply
        .get("additionalContext")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(|text| json!({ "hookSpecificOutput": { "hookEventName": "SessionStart", "additionalContext": text } }).to_string()))
}

/// `crewd --mcp-connector <name>`: one of Crew's connectors as a stdio
/// server. It holds no token of the service: every call goes to the daemon
/// with the session's own token, and the daemon works out which account
/// `name` means for that session. `workspace` is for opencode's shared
/// server, whose token names no session until a call does.
pub fn serve_connector_stdio(name: &str, workspace: Option<String>) -> ExitCode {
    match Link::from_env() {
        Ok(link) => serve_lines(|method, params| handle_connector(&link, name, workspace.as_deref(), method, params)),
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn serve_lines(handle: impl FnMut(&str, Value) -> Result<Value, (i64, String)>) -> ExitCode {
    serve_lines_noticing(handle, Vec::new)
}

/// [`serve_lines`], and after each answer the notifications `notices` hands over.
fn serve_lines_noticing(
    mut handle: impl FnMut(&str, Value) -> Result<Value, (i64, String)>,
    mut notices: impl FnMut() -> Vec<Value>,
) -> ExitCode {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let message: Value = match serde_json::from_str(&line) {
            Ok(message) => message,
            Err(_) => continue,
        };
        let Some(id) = message.get("id").filter(|id| !id.is_null()).cloned() else {
            continue;
        };
        let method = message.get("method").and_then(Value::as_str).unwrap_or("");
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let body = match handle(method, params) {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err((code, text)) => {
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": text } })
            }
        };
        let mut text = body.to_string();
        text.push('\n');
        for notice in notices() {
            text.push_str(&notice.to_string());
            text.push('\n');
        }
        if stdout.write_all(text.as_bytes()).and_then(|_| stdout.flush()).is_err() {
            break;
        }
    }
    ExitCode::SUCCESS
}

/// A connector's server: the handshake here, `tools/*` from the daemon,
/// marked with the server's name so the daemon answers for that connector
/// and not for Crew's own tools.
fn handle_connector(
    link: &Link,
    name: &str,
    workspace: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value, (i64, String)> {
    let mut params = match params {
        Value::Object(map) => Value::Object(map),
        _ => json!({}),
    };
    params[CONNECTOR_PARAM] = json!(name);
    if let Some(workspace) = workspace {
        params[CONNECTOR_WORKSPACE_PARAM] = json!(workspace);
    }
    match method {
        "initialize" => {
            let requested = params.get("protocolVersion").and_then(Value::as_str);
            // The name alone does not say where the server comes from, and
            // the model is asked which account and app its tools act for.
            Ok(json!({
                "protocolVersion": requested.unwrap_or(PROTOCOL_VERSION),
                "capabilities": { "tools": {} },
                "serverInfo": { "name": name, "version": env!("CARGO_PKG_VERSION") },
                "instructions": connector_instructions(name),
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => link.call(method, params).map_err(|e| (-32603, e)),
        "tools/call" => {
            let opencode_session =
                params.get("_meta").and_then(|meta| meta.get(OPENCODE_SESSION_META)).and_then(Value::as_str).map(str::to_string);
            Ok(link
                .call_from(method, params, opencode_session.as_deref())
                .unwrap_or_else(|e| json!({ "content": [{ "type": "text", "text": e }], "isError": true })))
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

/// What a connector's server tells the model about itself.
fn connector_instructions(name: &str) -> String {
    format!(
        "The `{name}` server is a connector the user installed in Crew, the app this session runs in. \
         Its tools act for the account the user signed in to there, and Crew holds that sign-in."
    )
}

fn handle(link: &Link, method: &str, params: Value) -> Result<Value, (i64, String)> {
    handle_with(link, method, params, None)
}

/// [`handle`] for a server that may be deferring its tools (`DEFER_ARG`).
fn handle_with(link: &Link, method: &str, params: Value, deferral: Option<&Deferral>) -> Result<Value, (i64, String)> {
    match method {
        "initialize" => {
            let requested = params.get("protocolVersion").and_then(Value::as_str);
            let mut result = json!({
                "protocolVersion": requested.unwrap_or(PROTOCOL_VERSION),
                "capabilities": { "tools": if deferral.is_some() { json!({ "listChanged": true }) } else { json!({}) } },
                "serverInfo": { "name": "crew", "version": env!("CARGO_PKG_VERSION") },
            });
            // Asked of the daemon, because what is listed depends on who is
            // calling. The handshake does not fail without it: a daemon that
            // is slow to answer still leaves the tools usable.
            if let Some(text) = link
                .call("instructions", Value::Null)
                .ok()
                .and_then(|reply| reply.get("instructions").and_then(Value::as_str).map(str::to_string))
            {
                result["instructions"] = json!(text);
            }
            Ok(result)
        }
        "ping" => Ok(json!({})),
        "tools/list" => {
            let mut params = match params {
                Value::Object(map) => Value::Object(map),
                _ => json!({}),
            };
            // The daemon keeps nothing of what was loaded: this server says it at each list.
            if let Some(deferral) = deferral {
                params[crate::tools::LOADED_PARAM] = json!(deferral.loaded.borrow().iter().collect::<Vec<_>>());
            }
            link.call(method, params).map_err(|e| (-32603, e))
        }
        // A failed call is an answer the model should read, not a protocol error.
        "tools/call" => {
            let opencode_session =
                params.get("_meta").and_then(|meta| meta.get(OPENCODE_SESSION_META)).and_then(Value::as_str).map(str::to_string);
            let mut reply = link
                .call_from(method, params, opencode_session.as_deref())
                .unwrap_or_else(|e| json!({ "content": [{ "type": "text", "text": e }], "isError": true }));
            if let Some(deferral) = deferral {
                take_loaded(&mut reply, deferral);
            }
            Ok(reply)
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

/// The tools a `tool_search` answer says it loaded: kept, and the client told its list changed.
/// What the client reads of the answer is only the text.
fn take_loaded(reply: &mut Value, deferral: &Deferral) {
    let Some(meta) = reply.get_mut("_meta").and_then(Value::as_object_mut) else { return };
    let Some(Value::Array(names)) = meta.remove(crate::tools::LOADED_META) else { return };
    let names: Vec<String> = names.iter().filter_map(Value::as_str).map(str::to_string).collect();
    // Told only of a change: a list that did not grow is not one to read again, and
    // the client's prompt cache would pay for it.
    let known = deferral.loaded.borrow().len();
    deferral.loaded.borrow_mut().extend(names);
    if meta.is_empty() {
        if let Some(map) = reply.as_object_mut() {
            map.remove("_meta");
        }
    }
    if deferral.loaded.borrow().len() > known {
        deferral.notices.borrow_mut().push(json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What one call puts on the wire, as a bridge that answers once sees it.
    fn sent(link_for: impl FnOnce(String) -> Link) -> Value {
        sent_by(link_for, |link| {
            link.call("tools/list", Value::Null).expect("call");
        })
    }

    /// The same for whatever `act` does with the link.
    fn sent_by(link_for: impl FnOnce(String) -> Link, act: impl FnOnce(&Link)) -> Value {
        let path = crate::test_dir::root().join(format!("cm-{}.sock", &uuid::Uuid::new_v4().to_string()[..8]));
        let listener = std::os::unix::net::UnixListener::bind(&path).expect("bind");
        let link = link_for(path.to_string_lossy().into_owned());
        let seen = std::thread::spawn(move || {
            let (stream, _) = listener.accept().expect("accept");
            let mut line = String::new();
            BufReader::new(stream.try_clone().expect("clone")).read_line(&mut line).expect("read");
            (&stream).write_all(b"{\"result\":{}}\n").expect("reply");
            line
        });
        act(&link);
        let _ = std::fs::remove_file(&path);
        serde_json::from_str(&seen.join().expect("join")).expect("json")
    }

    /// What the hook prints when a daemon at `socket` answers `body`.
    fn hook_said(body: &'static str, input: &str) -> (Result<Option<String>, String>, Value) {
        let path = crate::test_dir::root().join(format!("ch-{}.sock", &uuid::Uuid::new_v4().to_string()[..8]));
        let listener = std::os::unix::net::UnixListener::bind(&path).expect("bind");
        let link = Link::new(path.to_string_lossy().into_owned(), "t", None);
        let seen = std::thread::spawn(move || {
            let (stream, _) = listener.accept().expect("accept");
            let mut line = String::new();
            BufReader::new(stream.try_clone().expect("clone")).read_line(&mut line).expect("read");
            (&stream).write_all(body.as_bytes()).expect("reply");
            line
        });
        let out = hook_output(&link, input);
        let _ = std::fs::remove_file(&path);
        (out, serde_json::from_str(&seen.join().expect("join")).expect("json"))
    }

    /// The hook asks the daemon only after a compaction, and prints what it hands back as the
    /// context the model reads; a daemon with nothing to say, or none, is told apart.
    #[test]
    fn the_compaction_hook_prints_the_notes_the_daemon_hands_over() {
        let input = r#"{"hook_event_name":"SessionStart","source":"compact","cwd":"/w"}"#;
        let (out, sent) = hook_said("{\"result\":{\"additionalContext\":\"<memory_update>\\nx\\n</memory_update>\"}}\n", input);
        assert_eq!(
            (sent["method"].as_str(), sent["token"].as_str(), sent["params"]["cwd"].as_str()),
            (Some(HOOK_METHOD), Some("t"), Some("/w"))
        );
        let printed: Value = serde_json::from_str(&out.expect("ok").expect("notes")).expect("json");
        assert_eq!(printed["hookSpecificOutput"]["hookEventName"], "SessionStart");
        assert_eq!(printed["hookSpecificOutput"]["additionalContext"], "<memory_update>\nx\n</memory_update>");

        let (nothing, _) = hook_said("{\"result\":{}}\n", input);
        assert_eq!(nothing, Ok(None), "no notes, no context");

        // Not a compaction: no call at all, so not even a dead socket matters.
        let dead = Link::new("/nonexistent/crew.sock", "t", None);
        assert_eq!(hook_output(&dead, r#"{"source":"startup"}"#), Ok(None));
        assert_eq!(hook_output(&dead, "not json"), Ok(None));
        let failed = hook_output(&dead, input).expect_err("a daemon that is not there fails the hook");
        assert!(failed.starts_with(NOT_RUNNING), "{failed}");
    }

    #[test]
    fn a_users_call_names_its_workspace_and_a_sessions_does_not() {
        let user = sent(|socket| Link::new(socket, "u", Some("/code/crew".into())));
        assert_eq!((user["token"].as_str(), user["workspace"].as_str()), (Some("u"), Some("/code/crew")));
        let session = sent(|socket| Link::new(socket, "s", None));
        assert!(session.get("workspace").is_none(), "{session}");
    }

    /// opencode's one server cannot tell its sessions apart by what it was
    /// started with; it says which is calling in the `_meta` of each call, and
    /// the daemon decides whether to believe it.
    #[test]
    fn a_call_passes_on_the_opencode_session_it_came_from() {
        let call = |params: Value| {
            sent_by(
                |socket| Link::new(socket, "host", None),
                |link| {
                    handle(link, "tools/call", params).expect("handled");
                },
            )
        };
        let from = call(json!({ "name": "list_peers", "arguments": {}, "_meta": { "ai.opencode/sessionID": "ses_42" } }));
        assert_eq!(from["opencodeSession"], "ses_42");
        assert_eq!(from["token"], "host");
        let bare = call(json!({ "name": "list_peers", "arguments": {} }));
        assert!(bare.get("opencodeSession").is_none(), "{bare}");
        // Only a string is an id, and only a tool call carries one.
        let odd = call(json!({ "name": "list_peers", "_meta": { "ai.opencode/sessionID": 7 } }));
        assert!(odd.get("opencodeSession").is_none(), "{odd}");
        let listed = sent_by(
            |socket| Link::new(socket, "host", None),
            |link| {
                handle(link, "tools/list", json!({ "_meta": { "ai.opencode/sessionID": "ses_42" } })).expect("handled");
            },
        );
        assert!(listed.get("opencodeSession").is_none(), "{listed}");
    }

    /// A daemon that answers each request in turn with the next of `replies`, and hands back
    /// what it was asked.
    fn answering(replies: Vec<Value>) -> (Link, std::thread::JoinHandle<Vec<Value>>) {
        let path = crate::test_dir::root().join(format!("cd-{}.sock", &uuid::Uuid::new_v4().to_string()[..8]));
        let listener = std::os::unix::net::UnixListener::bind(&path).expect("bind");
        let link = Link::new(path.to_string_lossy().into_owned(), "host", None);
        let asked = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for reply in replies {
                let (stream, _) = listener.accept().expect("accept");
                let mut line = String::new();
                BufReader::new(stream.try_clone().expect("clone")).read_line(&mut line).expect("read");
                asked.push(serde_json::from_str(&line).expect("json"));
                (&stream).write_all(format!("{}\n", json!({ "result": reply })).as_bytes()).expect("reply");
            }
            let _ = std::fs::remove_file(&path);
            asked
        });
        (link, asked)
    }

    /// opencode's server lists what it was told to and loads more on a search: what a search
    /// found is kept and asked for at each list, the list-changed notice is owed once, and the
    /// model reads only the text.
    #[test]
    fn a_deferring_server_keeps_what_a_search_loaded_and_says_its_list_changed() {
        let found = json!({
            "content": [{ "type": "text", "text": "Listed now" }],
            "_meta": { "crew/loaded": ["control_process", "open_tab"] }
        });
        let (link, asked) =
            answering(vec![json!({ "tools": [] }), found.clone(), json!({ "tools": [] }), found, json!({ "tools": [] })]);
        let deferral = Deferral::default();
        let call = |name: &str| {
            handle_with(
                &link,
                "tools/call",
                json!({ "name": name, "arguments": { "query": "x" }, "_meta": { OPENCODE_SESSION_META: "ses_1" } }),
                Some(&deferral),
            )
            .expect("call")
        };
        handle_with(&link, "tools/list", Value::Null, Some(&deferral)).expect("list");
        let answer = call("tool_search");
        assert_eq!(answer, json!({ "content": [{ "type": "text", "text": "Listed now" }] }), "the model reads the text only");
        assert_eq!(deferral.notices.take(), [json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" })]);
        handle_with(&link, "tools/list", Value::Null, Some(&deferral)).expect("list");
        // The same tools again are no change: nothing to tell.
        call("tool_search");
        assert!(deferral.notices.take().is_empty());
        handle_with(&link, "tools/list", Value::Null, Some(&deferral)).expect("list");
        let asked = asked.join().expect("join");
        assert_eq!(asked[0]["params"]["_crewLoaded"], json!([]));
        assert_eq!(asked[2]["params"]["_crewLoaded"], json!(["control_process", "open_tab"]));
        assert_eq!(asked[4]["params"]["_crewLoaded"], json!(["control_process", "open_tab"]));
        assert_eq!(asked[1]["opencodeSession"], "ses_1");
    }

    /// A server that does not defer says nothing of it: no marker on its list, no change to tell.
    #[test]
    fn a_server_that_does_not_defer_asks_for_the_whole_list() {
        let (link, asked) = answering(vec![json!({ "tools": [] })]);
        handle(&link, "tools/list", Value::Null).expect("list");
        assert!(asked.join().expect("join")[0]["params"].get("_crewLoaded").is_none());
        let hello = handle(&Link::new("/nonexistent/crew.sock", "t", None), "initialize", json!({})).expect("hello");
        assert_eq!(hello["capabilities"], json!({ "tools": {} }));
        let hello =
            handle_with(&Link::new("/nonexistent/crew.sock", "t", None), "initialize", json!({}), Some(&Deferral::default()))
                .expect("hello");
        assert_eq!(hello["capabilities"], json!({ "tools": { "listChanged": true } }));
    }

    #[test]
    fn a_connectors_handshake_says_it_comes_from_crew() {
        let link = Link::new("/nonexistent/crew.sock", "t", None);
        let hello = handle_connector(&link, "notion", None, "initialize", json!({})).unwrap();
        assert_eq!(hello["serverInfo"]["name"], "notion");
        let text = hello["instructions"].as_str().unwrap();
        assert!(text.contains("`notion`") && text.contains("installed in Crew"), "{text}");
    }

    #[test]
    fn nobody_on_the_socket_reads_as_not_running() {
        let error = Link::new("/nonexistent/crew.sock", "t", None).call("tools/list", Value::Null).unwrap_err();
        assert!(error.starts_with(NOT_RUNNING), "{error}");
    }

    #[test]
    fn a_call_waits_twenty_seconds_by_default() {
        assert_eq!(call_timeout("tools/call", &json!({ "name": "list_peers", "arguments": {} })), CALL_TIMEOUT);
        assert_eq!(call_timeout("tools/list", &Value::Null), CALL_TIMEOUT);
    }

    /// A session started with `wait` holds the call for its whole turn: ten
    /// minutes unless told otherwise, an hour at most, and the margin.
    #[test]
    fn a_start_that_waits_is_given_its_wait_and_ten_seconds_more() {
        let start = |args: Value| call_timeout("tools/call", &json!({ "name": "delegate", "arguments": args }));
        assert_eq!(start(json!({ "prompt": "x" })), CALL_TIMEOUT);
        assert_eq!(start(json!({ "prompt": "x", "wait": true })), Duration::from_secs(610));
        assert_eq!(start(json!({ "prompt": "x", "wait": true, "timeout_s": 120 })), Duration::from_secs(130));
        assert_eq!(start(json!({ "prompt": "x", "wait": true, "timeout_s": 99999 })), Duration::from_secs(3610));
    }

    #[test]
    fn a_tool_that_waits_is_given_its_wait_and_ten_seconds_more() {
        let direct = json!({ "name": "wait_for_log", "arguments": { "timeout_s": 45 } });
        assert_eq!(call_timeout("tools/call", &direct), Duration::from_secs(55));
    }

    /// crewd waits on the user's leave, then on the window for up to a mount
    /// and a page load; the client must outlast both, or the model reads "Crew
    /// did not answer" while the call is still going and runs it again.
    #[test]
    fn a_browser_tool_is_given_crewds_budget_and_ten_seconds_more() {
        let asking = crate::browser_tools::user_wait("browser_act").unwrap();
        let budget = |tool: &str, args: Value| asking + crate::browser_tools::budget(tool, &args).unwrap();
        let slack = Duration::from_secs(WAIT_SLACK_S);
        for (tool, args) in [
            ("open_tab", json!({ "url": "https://example.com" })),
            ("browser_navigate", json!({ "url": "https://example.com" })),
            ("browser_act", json!({ "action": "click", "uid": "1_1" })),
            ("browser_activity", json!({ "kind": "network" })),
            ("browser_wait_for", json!({ "text": "Ready", "timeout_s": 50 })),
        ] {
            let direct = json!({ "name": tool, "arguments": args });
            assert_eq!(call_timeout("tools/call", &direct), budget(tool, args.clone()) + slack, "{tool}");
        }
        // More than the 60 s cap a process wait gets: crewd's budget is what counts.
        let long = json!({ "name": "browser_wait_for", "arguments": { "text": "x", "timeout_s": 50 } });
        assert_eq!(call_timeout("tools/call", &long), asking + Duration::from_secs(95));
    }

    #[test]
    fn the_wait_is_capped_and_never_shorter_than_the_default() {
        let long = json!({ "name": "wait_for_log", "arguments": { "timeout_s": 3600 } });
        assert_eq!(call_timeout("tools/call", &long), Duration::from_secs(70));
        let short = json!({ "name": "wait_for_log", "arguments": { "timeout_s": 1 } });
        assert_eq!(call_timeout("tools/call", &short), CALL_TIMEOUT);
        let junk = json!({ "name": "wait_for_log", "arguments": { "timeout_s": "soon" } });
        assert_eq!(call_timeout("tools/call", &junk), CALL_TIMEOUT);
    }
}
