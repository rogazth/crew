use std::collections::HashMap;

use crew_protocol::{
    ApprovalDecision, AttachedFile, EditHunk, HarnessEvent, McpServer, McpSignIn, McpState, Question, QuestionOption,
    SubagentState, ToolDetail, ToolStatus, TurnUsage,
};
use crew_protocol::{ApprovalRemember, RememberRule};
use serde_json::{json, Map, Value};

use super::runtime::{Autonomy, InlineImage};
use super::{
    as_record, as_record_owned, clip, finite_number, leaf, mcp_label, mcp_name, pretty_input, string_field, subagent_report,
    todo_items, McpServerSpec,
};

pub use super::{parse_json_line, try_parse_json_record};

#[derive(Clone, Debug, PartialEq)]
pub struct ClaudeSpawn {
    pub model: Option<String>,
    /// `--effort`: low, medium, high, xhigh or max; `None` is the CLI's own.
    pub effort: Option<String>,
    pub session_id: Option<String>,
    /// A conversation to carry on (`--resume`): a child's, or a bot's while
    /// its episode lasts; a bot's new episode starts clean with the tail (`session_id`).
    pub resume: Option<String>,
    /// Have Claude echo each user message as it takes it in. A message
    /// written mid-turn (a steer) is read at its next step, not when it
    /// arrives; the echo is how Crew knows it was read.
    pub replay_user_messages: bool,
    /// Keep the question tool (`AskUserQuestion`) under full autonomy: a
    /// child asks its parent (plan §7e.4). Claude Code offers it only with a
    /// permission prompt tool to ask through, which a run that skips
    /// permissions otherwise has none of.
    pub asks_questions: bool,
    pub system_prompt: Option<String>,
    pub autonomy: Autonomy,
    pub mcp_config: Option<String>,
    /// Load the user's own settings (`~/.claude`): their skills, plugins,
    /// commands, `CLAUDE.md` and auto memory. A session or subagent is the
    /// user's conversation and gets them; a bot's persona is its whole
    /// configuration, so it does not.
    pub user_settings: bool,
    /// Run on fast mode. Headless Claude takes it only as the `fastMode` setting,
    /// which the account must also be able to use.
    pub fast: bool,
    /// `--add-dir`: folders it may work in besides its own, a bot's folder.
    pub add_dirs: Vec<String>,
    /// The user's servers left out of this run: the ones off in Crew, as
    /// `deniedMcpServers`. That setting drops a server of any scope (user,
    /// claude.ai, plugin) by its name; measured on 2.1.310.
    pub denied_mcp: Vec<String>,
    /// The command of the `SessionStart` hook for a compaction (see
    /// [`compact_hook_command`]); `None` registers no hook.
    pub compact_hook: Option<String>,
}

/// What a conversation's `SessionStart` hook runs when Claude has compacted
/// it: Crew's own binary, which asks the daemon for the notes the compaction
/// took and prints them for the model to read in the same turn.
pub fn compact_hook_command(exe: &str) -> String {
    format!("'{}' {}", exe.replace('\'', "'\\''"), crate::mcp::HOOK_ARG)
}

/// `CLAUDE_CODE_ENTRYPOINT` for every Claude Crew starts: the client its
/// requests name. Left unset, a stream-json CLI calls itself `sdk-cli`, which
/// the 5-hour window counts about twice as heavily (anthropics/claude-code#97074).
/// It names Crew, not another client: the CLI rewrites `cli` to `sdk-cli`.
pub const ENTRYPOINT: &str = "crew";

/// How long Claude Code lets one call to Crew's server run, in milliseconds:
/// a wait plus its margin (plan §7e.2). Without it a call is cut at Claude's
/// default. Read off Claude Code 2.1.289: the per-server `timeout` is in the
/// stdio server schema as well as the remote ones, and overrides
/// `MCP_TOOL_TIMEOUT` for that server alone.
pub const MCP_TIMEOUT_MS: u64 = 3_900_000;

/// The `--mcp-config` value that starts Crew's MCP server. Claude merges it
/// with the user's own servers unless `--strict-mcp-config` is also passed.
///
/// `alwaysLoad` keeps Crew's tools in the prompt, never deferred behind Claude
/// Code's own tool search (plan §7e.8). Read off Claude Code 2.1.289: it is a
/// boolean beside `command` in the stdio server schema.
///
/// `connectors` are the session's bound accounts, one server each beside
/// Crew's: no `alwaysLoad`, so Claude defers them like any user server, and
/// no env, since a stdio server inherits the CLI's (its `CREW_TOKEN`).
pub fn claude_mcp_config(command: &str, args: &[String], connectors: &[McpServerSpec]) -> String {
    json!({ "mcpServers": claude_mcp_servers(command, args, connectors) }).to_string()
}

/// The servers of [`claude_mcp_config`], by name.
fn claude_mcp_servers(command: &str, args: &[String], connectors: &[McpServerSpec]) -> Map<String, Value> {
    let mut servers = Map::new();
    servers.insert("crew".into(), json!({ "command": command, "args": args, "timeout": MCP_TIMEOUT_MS, "alwaysLoad": true }));
    for server in connectors {
        servers.insert(server.name.clone(), json!({ "command": server.command, "args": server.args, "timeout": MCP_TIMEOUT_MS }));
    }
    servers
}

/// Gives a running CLI the servers of `--mcp-config` again, as
/// [`claude_mcp_config`] would launch it with: the set replaces the whole of
/// what that flag gave, Crew's own server too, and leaves the user's and
/// claude.ai's alone. The first one reconnects the servers it keeps, the
/// next ones only what changed (measured on 2.1.310).
pub fn mcp_set_servers_request(command: &str, args: &[String], connectors: &[McpServerSpec]) -> Value {
    json!({ "subtype": "mcp_set_servers", "servers": claude_mcp_servers(command, args, connectors) })
}

/// Every tool on Crew's server, as a Claude permission rule: Crew's own tools
/// never become an approval in Crew (plan §7e.5).
pub const CREW_TOOLS_RULE: &str = "mcp__crew__*";

/// The permission mode a session's autonomy runs Claude in, as `--permission-mode`
/// and `set_permission_mode` name it. Full is no mode: it is
/// `--dangerously-skip-permissions`, which only a launch can set.
pub fn permission_mode(autonomy: &Autonomy) -> &'static str {
    match autonomy {
        Autonomy::Auto => "auto",
        Autonomy::Full => "default",
    }
}

/// The settings a Claude reads: whether the user's own are among them (see
/// [`ClaudeSpawn::user_settings`]). It decides which skills it has.
pub fn setting_sources(user_settings: bool) -> String {
    format!("--setting-sources={}project,local", if user_settings { "user," } else { "" })
}

pub fn build_claude_spawn_args(input: &ClaudeSpawn) -> Vec<String> {
    // A bot gets only the workspace's own settings: its persona and Crew's rules
    // are its whole configuration, and ~/.claude would inject a competing one.
    // A session or subagent is the user's conversation, so it gets theirs too.
    let mut settings = json!({ "permissions": { "allow": [CREW_TOOLS_RULE] } });
    if !input.user_settings {
        settings["autoMemoryEnabled"] = json!(false);
    }
    if input.fast {
        settings["fastMode"] = json!(true);
    }
    if let Some(command) = &input.compact_hook {
        // The matcher is the hook's source; the command checks it as well.
        settings["hooks"] = json!({
            "SessionStart": [{ "matcher": "compact", "hooks": [{ "type": "command", "command": command, "timeout": 10 }] }]
        });
    }
    if !input.denied_mcp.is_empty() {
        settings["deniedMcpServers"] = crate::provider_servers::claude_denied(&input.denied_mcp);
    }
    let mut args = vec![
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--input-format".into(),
        "stream-json".into(),
        "--include-partial-messages".into(),
        setting_sources(input.user_settings),
        "--settings".into(),
        settings.to_string(),
    ];
    match input.autonomy {
        Autonomy::Full => {
            args.push("--dangerously-skip-permissions".into());
            // Measured on 2.1.290: with permissions skipped, a prompt tool is
            // asked only for AskUserQuestion, and without one that tool is gone.
            if input.asks_questions {
                args.extend(["--permission-prompt-tool".into(), "stdio".into()]);
            }
        }
        ref mode => {
            args.extend(["--permission-mode".into(), permission_mode(mode).into()]);
            args.push("--permission-prompt-tool".into());
            args.push("stdio".into());
        }
    }
    if let Some(model) = input.model.as_deref().filter(|m| !m.is_empty()) {
        args.push("--model".into());
        args.push(model.into());
    }
    if let Some(effort) = input.effort.as_deref().filter(|e| !e.is_empty()) {
        args.push("--effort".into());
        args.push(effort.into());
    }
    if let Some(prompt) = input.system_prompt.as_deref().filter(|p| !p.is_empty()) {
        args.push("--append-system-prompt".into());
        args.push(prompt.into());
    }
    if let Some(resume) = input.resume.as_deref().filter(|s| !s.is_empty()) {
        args.push("--resume".into());
        args.push(resume.into());
    } else if let Some(session_id) = input.session_id.as_deref().filter(|s| !s.is_empty()) {
        args.push("--session-id".into());
        args.push(session_id.into());
    }
    if input.replay_user_messages {
        args.push("--replay-user-messages".into());
    }
    for dir in &input.add_dirs {
        args.push("--add-dir".into());
        args.push(dir.clone());
    }
    if let Some(mcp) = input.mcp_config.as_deref().filter(|c| !c.is_empty()) {
        args.push("--mcp-config".into());
        args.push(mcp.into());
    }
    args
}

/// The text of a user message Claude echoed back (`--replay-user-messages`),
/// when it is one: a string, or the text parts of a list. A tool result is a
/// user message too, and has none.
pub fn replayed_text(rec: &Map<String, Value>) -> Option<String> {
    let content = rec.get("message").and_then(as_record)?.get("content")?;
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|part| {
                let part = as_record(part)?;
                (string_field(Some(part), "type").as_deref() == Some("text"))
                    .then(|| part.get("text").and_then(Value::as_str).unwrap_or_default().to_string())
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// The text blocks of a replayed user message, each trimmed: Claude replays
/// messages written close together as one, a block each.
pub fn replayed_parts(rec: &Map<String, Value>) -> Vec<String> {
    let Some(Value::Array(parts)) = rec.get("message").and_then(as_record).and_then(|message| message.get("content")) else {
        return Vec::new();
    };
    parts
        .iter()
        .filter_map(|part| {
            let part = as_record(part)?;
            (string_field(Some(part), "type").as_deref() == Some("text"))
                .then(|| part.get("text").and_then(Value::as_str).unwrap_or_default().trim().to_string())
        })
        .filter(|text| !text.is_empty())
        .collect()
}

/// Claude takes its system prompt on argv and the turn on stdin, so the tail of
/// the conversation rides in the user message, above what is being asked now.
pub fn build_claude_user_message(
    session_id: &str,
    history: Option<&str>,
    text: &str,
    files: &[String],
    images: &[InlineImage],
) -> Value {
    build_claude_dispatch_message(session_id, history, text, files, images, None, &[])
}

/// Where a command or the first skill opens in `text`, and the text from
/// there: `(before, Some("/name rest"))`. The CLI expands a slash only at the
/// start of the last block, so the message is cut where the invocation is. A
/// command opens the whole message, so it counts only at the very start; a
/// skill counts as a word of its own wherever it stands (see
/// [`super::invokes_at`]). With neither found, the text is all `before`.
fn split_at_invocation<'a>(text: &'a str, command: Option<&str>, skills: &[String]) -> (&'a str, Option<&'a str>) {
    let text = text.trim();
    if command.is_some_and(|name| !name.is_empty() && super::invokes_at(text, 0, name)) {
        return ("", Some(text));
    }
    let first = skills.iter().filter_map(|name| super::invocations(text, name).into_iter().next()).min();
    match first {
        Some(at) => (text[..at].trim_end(), Some(&text[at..])),
        None => (text, None),
    }
}

/// [`build_claude_user_message`] for a message that opens with a command or
/// invokes skills. Images come first. Then the text before the command or the
/// first skill is a block of its own, and it carries the history and the
/// attached-files note: the note at the end of the block that holds the slash
/// would become the command's arguments. The invocation, `/name rest`, is the
/// last block, where the CLI expands it. Other skills stay inline in `rest` as
/// `/name`, for the model to start with its Skill tool.
pub fn build_claude_dispatch_message(
    session_id: &str,
    history: Option<&str>,
    text: &str,
    files: &[String],
    images: &[InlineImage],
    command: Option<&str>,
    skills: &[String],
) -> Value {
    let (before, invocation) = split_at_invocation(text, command, skills);
    let body = super::assemble(String::new(), history, &with_attached_paths(before, files));
    let mut content: Vec<Value> = images
        .iter()
        .map(|image| {
            json!({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": image.media_type,
                    "data": image.data,
                }
            })
        })
        .collect();
    if !body.is_empty() || (content.is_empty() && invocation.is_none()) {
        content.push(json!({ "type": "text", "text": body }));
    }
    if let Some(invocation) = invocation {
        content.push(json!({ "type": "text", "text": invocation }));
    }
    json!({
        "type": "user",
        "session_id": session_id,
        "parent_tool_use_id": Value::Null,
        "message": { "role": "user", "content": content },
    })
}

fn with_attached_paths(text: &str, files: &[String]) -> String {
    if files.is_empty() {
        return text.to_string();
    }
    let list = files.iter().map(|path| format!("- {path}")).collect::<Vec<_>>().join("\n");
    let note = format!("Attached files. Read them if you need their contents:\n{list}");
    if text.is_empty() {
        note
    } else {
        format!("{text}\n\n{note}")
    }
}

pub fn build_control_request(request_id: &str, request: Value) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": request,
    })
}

pub fn build_control_response(request_id: &str, response: Value) -> Value {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": response,
        },
    })
}

/// Asks for the end of a background shell or Monitor task's output: Claude
/// answers `{output, total_bytes, truncated}`, the last 8 KiB.
pub fn get_task_output_request(task_id: &str) -> Value {
    json!({ "subtype": "get_task_output", "task_id": task_id })
}

/// Stops one background task; Claude acknowledges with an empty success, and
/// the task's `task_notification` says it stopped.
pub fn stop_task_request(task_id: &str) -> Value {
    json!({ "subtype": "stop_task", "task_id": task_id })
}

/// Has the CLI read its plugins again; it answers the commands that are then
/// available (`{commands, agents, plugins, mcpServers}`).
pub fn reload_plugins_request() -> Value {
    json!({ "subtype": "reload_plugins" })
}

/// Has the CLI read its skill folders again; it answers `{skills}`, which is
/// how a skill is told from a command. A CLI too old to know it refuses.
pub fn reload_skills_request() -> Value {
    json!({ "subtype": "reload_skills" })
}

/// The answer to a control request Crew sent: its id, and the success
/// payload (`{}` when it only acknowledges) or the error Claude gave.
pub fn parse_control_response(rec: &Map<String, Value>) -> Option<(String, Result<Value, String>)> {
    if string_field(Some(rec), "type").as_deref() != Some("control_response") {
        return None;
    }
    let response = rec.get("response").and_then(as_record)?;
    let id = string_field(Some(response), "request_id")?;
    let result = match string_field(Some(response), "subtype").as_deref() {
        Some("error") => Err(string_field(Some(response), "error").unwrap_or_else(|| "Claude refused it.".into())),
        _ => Ok(response.get("response").cloned().unwrap_or_else(|| json!({}))),
    };
    Some((id, result))
}

/// The answer to a `can_use_tool`. `always` is what [`always_rules`] made of it: with none, always is this once.
pub fn to_permission_result(decision: ApprovalDecision, input: &Map<String, Value>, always: &[Value]) -> Value {
    match decision {
        ApprovalDecision::Deny => json!({
            "behavior": "deny",
            "message": "User declined tool execution.",
        }),
        ApprovalDecision::Always if !always.is_empty() => json!({
            "behavior": "allow",
            "updatedInput": Value::Object(input.clone()),
            "updatedPermissions": always,
        }),
        ApprovalDecision::Allow | ApprovalDecision::Always => json!({
            "behavior": "allow",
            "updatedInput": Value::Object(input.clone()),
        }),
    }
}

/// What "Always allow" remembers, for the session alone: the rules Claude suggests with the request
/// (`git push *` for a push, a site's domain for a fetch), which are narrower than the program or the tool.
/// For an edit it suggests the accept-edits mode, which would take the session out of its own: that is edits
/// under the folders it names, or under `cwd`. Empty when it suggests nothing, and there is nothing to offer.
pub fn always_rules(suggestions: &[Value], cwd: &str) -> Vec<Value> {
    let kind = |suggestion: &Value| suggestion.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    let add = |rules: Value| json!({ "type": "addRules", "rules": rules, "behavior": "allow", "destination": "session" });
    let rules: Vec<Value> = suggestions
        .iter()
        .filter(|suggestion| kind(suggestion) == "addRules" && suggestion.get("behavior") == Some(&json!("allow")))
        .filter_map(|suggestion| suggestion.get("rules").filter(|rules| rules.as_array().is_some_and(|rules| !rules.is_empty())))
        .map(|rules| add(rules.clone()))
        .collect();
    let accepts_edits = suggestions
        .iter()
        .any(|suggestion| kind(suggestion) == "setMode" && suggestion.get("mode") == Some(&json!("acceptEdits")));
    if !rules.is_empty() || !accepts_edits {
        return rules;
    }
    let mut folders: Vec<&str> = suggestions
        .iter()
        .filter(|suggestion| kind(suggestion) == "addDirectories")
        .filter_map(|suggestion| suggestion.get("directories")?.as_array())
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if folders.is_empty() {
        folders.push(cwd);
    }
    // A rule's path is absolute with two slashes; `Edit` covers every tool that writes a file.
    let edits: Vec<Value> = folders
        .iter()
        .map(|folder| folder.trim_end_matches('/'))
        .filter(|folder| folder.starts_with('/'))
        .map(|folder| json!({ "toolName": "Edit", "ruleContent": format!("/{folder}/**") }))
        .collect();
    if edits.is_empty() {
        return Vec::new();
    }
    vec![add(Value::Array(edits))]
}

/// [`always_rules`] in words a window can say: each rule's tool and how much of it.
pub fn remembered(always: &[Value]) -> Option<ApprovalRemember> {
    let rules: Vec<RememberRule> = always
        .iter()
        .filter_map(|update| update.get("rules")?.as_array())
        .flatten()
        .filter_map(|rule| {
            let tool = rule.get("toolName")?.as_str()?;
            let Some(content) = rule.get("ruleContent").and_then(Value::as_str) else {
                return Some(RememberRule::new(tool, "all", None, tool));
            };
            let written = format!("{tool}({content})");
            let (covers, value) = if tool == "Bash" {
                match content.strip_suffix(" *").or_else(|| content.strip_suffix(":*")) {
                    Some(prefix) if !prefix.contains('*') => ("prefix", prefix),
                    _ if content.contains('*') => ("pattern", content),
                    _ => ("command", content),
                }
            } else if let Some(domain) = content.strip_prefix("domain:") {
                ("domain", domain)
            } else if let Some(path) = content.strip_prefix('/').filter(|path| path.starts_with('/')) {
                // Two slashes are an absolute path; one is relative to the settings it is written in.
                match path.strip_suffix("/**") {
                    Some(folder) if !folder.contains('*') => ("folder", folder),
                    _ if path.contains('*') => ("pattern", content),
                    _ => ("file", path),
                }
            } else {
                ("pattern", content)
            };
            Some(RememberRule::new(tool, covers, Some(value), &written))
        })
        .collect();
    // `always_rules` gives them to the session alone.
    (!rules.is_empty()).then(|| ApprovalRemember { until: "session".into(), rules })
}

pub fn parse_questions(input: &Map<String, Value>) -> Vec<Question> {
    let Some(Value::Array(items)) = input.get("questions") else {
        return Vec::new();
    };
    items
        .iter()
        .flat_map(|item| {
            let row = as_record(item)?;
            let question = string_field(Some(row), "question")?;
            let Value::Array(raw_options) = row.get("options")? else {
                return None;
            };
            let options: Vec<QuestionOption> = raw_options
                .iter()
                .filter_map(|option| {
                    let opt = as_record(option)?;
                    let label = string_field(Some(opt), "label")?;
                    let description = string_field(Some(opt), "description").filter(|desc| desc != &label);
                    Some(QuestionOption { label, description })
                })
                .collect();
            if options.is_empty() {
                return None;
            }
            Some(Question {
                header: string_field(Some(row), "header").unwrap_or_else(|| question.clone()),
                question,
                multi_select: row.get("multiSelect") == Some(&Value::Bool(true)),
                options,
            })
        })
        .collect()
}

pub fn to_question_result(input: &Map<String, Value>, answers: Option<&HashMap<String, String>>) -> Value {
    match answers {
        None => json!({
            "behavior": "deny",
            "message": "User dismissed the question.",
        }),
        Some(answers) => {
            let mut updated = input.clone();
            updated.insert(
                "answers".into(),
                Value::Object(answers.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect()),
            );
            json!({
                "behavior": "allow",
                "updatedInput": Value::Object(updated),
            })
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClaudeControlRequest {
    pub request_id: String,
    pub subtype: String,
    pub tool_name: Option<String>,
    pub input: Map<String, Value>,
    pub tool_use_id: Option<String>,
    /// `permission_suggestions`: what the CLI would remember (see [`always_rules`]).
    pub suggestions: Vec<Value>,
}

pub fn parse_control_request(rec: &Map<String, Value>) -> Option<ClaudeControlRequest> {
    let type_name = string_field(Some(rec), "type")?;
    if type_name != "control_request" && type_name != "sdk_control_request" {
        return None;
    }
    let nested = rec.get("request").and_then(as_record);
    let request_id =
        string_field(Some(rec), "request_id").or_else(|| string_field(nested, "request_id")).filter(|id| !id.is_empty())?;
    let subtype = string_field(nested, "subtype").or_else(|| string_field(Some(rec), "subtype")).filter(|id| !id.is_empty())?;
    let tool_name = string_field(nested, "tool_name").or_else(|| string_field(Some(rec), "tool_name"));
    let tool_use_id = string_field(nested, "tool_use_id").or_else(|| string_field(Some(rec), "tool_use_id"));
    let input = nested
        .and_then(|row| row.get("input"))
        .and_then(as_record_owned)
        .or_else(|| nested.and_then(|row| row.get("tool_input")).and_then(as_record_owned))
        .or_else(|| rec.get("input").and_then(as_record_owned))
        .unwrap_or_default();
    let suggestions =
        nested.and_then(|row| row.get("permission_suggestions")).and_then(Value::as_array).cloned().unwrap_or_default();
    Some(ClaudeControlRequest { request_id, subtype, tool_name, input, tool_use_id, suggestions })
}

pub fn parse_control_cancel_id(rec: &Map<String, Value>) -> Option<String> {
    let type_name = string_field(Some(rec), "type")?;
    if type_name != "control_cancel_request" && type_name != "sdk_control_cancel_request" {
        return None;
    }
    string_field(Some(rec), "request_id").or_else(|| string_field(rec.get("request").and_then(as_record), "request_id"))
}

pub fn session_id_from_message(rec: &Map<String, Value>) -> Option<String> {
    let subtype = string_field(Some(rec), "subtype");
    if string_field(Some(rec), "type").as_deref() == Some("system") && subtype.as_deref().is_some_and(|s| s.starts_with("hook_"))
    {
        return None;
    }
    string_field(Some(rec), "session_id")
}

pub fn stream_text_delta(rec: &Map<String, Value>) -> Option<String> {
    let event = rec.get("event").and_then(as_record)?;
    if string_field(Some(event), "type").as_deref() != Some("content_block_delta") {
        return None;
    }
    let delta = event.get("delta").and_then(as_record)?;
    if string_field(Some(delta), "type").as_deref() != Some("text_delta") {
        return None;
    }
    delta.get("text").and_then(Value::as_str).filter(|text| !text.is_empty()).map(str::to_string)
}

#[derive(Clone, Debug, PartialEq)]
pub struct ToolStart {
    pub index: i64,
    pub id: String,
    pub name: String,
    pub input: Map<String, Value>,
}

pub fn tool_start_from_event(rec: &Map<String, Value>) -> Option<ToolStart> {
    let event = rec.get("event").and_then(as_record)?;
    if string_field(Some(event), "type").as_deref() != Some("content_block_start") {
        return None;
    }
    let block = event.get("content_block").and_then(as_record)?;
    let kind = string_field(Some(block), "type").unwrap_or_default();
    if kind != "tool_use" && kind != "server_tool_use" && kind != "mcp_tool_use" {
        return None;
    }
    let id = string_field(Some(block), "id")?;
    let name = string_field(Some(block), "name")?;
    Some(ToolStart {
        index: event.get("index").and_then(Value::as_i64).unwrap_or(-1),
        id,
        name,
        input: block.get("input").and_then(as_record_owned).unwrap_or_default(),
    })
}

pub fn input_json_delta_from_event(rec: &Map<String, Value>) -> Option<(i64, String)> {
    let event = rec.get("event").and_then(as_record)?;
    if string_field(Some(event), "type").as_deref() != Some("content_block_delta") {
        return None;
    }
    let delta = event.get("delta").and_then(as_record)?;
    if string_field(Some(delta), "type").as_deref() != Some("input_json_delta") {
        return None;
    }
    let partial = delta.get("partial_json").and_then(Value::as_str).unwrap_or("").to_string();
    if partial.is_empty() {
        return None;
    }
    Some((event.get("index").and_then(Value::as_i64).unwrap_or(-1), partial))
}

pub fn is_subagent_message(rec: &Map<String, Value>) -> bool {
    rec.get("parent_tool_use_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty())
}

pub fn assistant_text_blocks(rec: &Map<String, Value>) -> String {
    let Some(content) = rec.get("message").and_then(as_record).and_then(|msg| msg.get("content")).and_then(Value::as_array)
    else {
        return String::new();
    };
    content
        .iter()
        .filter_map(|block| {
            let row = as_record(block)?;
            if string_field(Some(row), "type").as_deref() == Some("text") {
                row.get("text").and_then(Value::as_str).map(str::to_string)
            } else {
                None
            }
        })
        .collect::<Vec<_>>()
        .join("")
}

#[derive(Clone, Debug, PartialEq)]
pub struct AssistantToolUse {
    pub id: String,
    pub name: String,
    pub input: Map<String, Value>,
}

pub fn assistant_tool_uses(rec: &Map<String, Value>) -> Vec<AssistantToolUse> {
    let Some(content) = rec.get("message").and_then(as_record).and_then(|msg| msg.get("content")).and_then(Value::as_array)
    else {
        return Vec::new();
    };
    content
        .iter()
        .filter_map(|block| {
            let row = as_record(block)?;
            let kind = string_field(Some(row), "type").unwrap_or_default();
            if kind != "tool_use" && kind != "server_tool_use" && kind != "mcp_tool_use" {
                return None;
            }
            Some(AssistantToolUse {
                id: string_field(Some(row), "id")?,
                name: string_field(Some(row), "name")?,
                input: row.get("input").and_then(as_record_owned).unwrap_or_default(),
            })
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct ToolResult {
    pub tool_use_id: String,
    pub is_error: bool,
    pub content: String,
    /// The content as it came, for the images among it: saved only by
    /// `tool_result_files`, for the rows that show them.
    pub raw: Value,
}

pub fn tool_results_from_user_message(rec: &Map<String, Value>) -> Vec<ToolResult> {
    let Some(content) = rec.get("message").and_then(as_record).and_then(|msg| msg.get("content")).and_then(Value::as_array)
    else {
        return Vec::new();
    };
    content
        .iter()
        .filter_map(|block| {
            let row = as_record(block)?;
            if string_field(Some(row), "type").as_deref() != Some("tool_result") {
                return None;
            }
            Some(ToolResult {
                tool_use_id: string_field(Some(row), "tool_use_id")?,
                is_error: row.get("is_error") == Some(&Value::Bool(true)),
                content: result_text(row.get("content")),
                raw: row.get("content").cloned().unwrap_or(Value::Null),
            })
        })
        .collect()
}

/// Claude Code's tool for putting files in front of the user, on the phone
/// or the web while remote control is on: what it sends is what the row shows.
pub const SHARE_TOOL: &str = "SendUserFile";

/// What the row shows of what came back: the files `SendUserFile` sent, or
/// the images in the result. `at` is when, for a history read again.
pub fn tool_result_files(name: &str, input: &Map<String, Value>, result: &ToolResult, at: Option<i64>) -> Vec<AttachedFile> {
    if name != SHARE_TOOL {
        return crate::media::images(Some(&result.raw), at);
    }
    input
        .get("files")
        .and_then(Value::as_array)
        .map(|paths| paths.iter().filter_map(Value::as_str).filter_map(crate::media::local).collect())
        .unwrap_or_default()
}

/// A tool result is a string on simple calls and a list of content blocks once
/// images or MCP payloads are involved.
fn result_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| as_record(part)?.get("text")?.as_str().map(str::to_string))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

pub fn turn_usage(rec: &Map<String, Value>) -> TurnUsage {
    let usage = rec.get("usage").and_then(as_record);
    let read = finite_number(usage.and_then(|u| u.get("cache_read_input_tokens"))).unwrap_or(0.0);
    let written = finite_number(usage.and_then(|u| u.get("cache_creation_input_tokens"))).unwrap_or(0.0);
    let input = finite_number(usage.and_then(|u| u.get("input_tokens")));
    let output = finite_number(usage.and_then(|u| u.get("output_tokens")));
    let cost = finite_number(rec.get("total_cost_usd"));
    let duration = finite_number(rec.get("duration_ms"));
    TurnUsage {
        input_tokens: input.map(|n| (n + read + written) as u64),
        cache_read_tokens: input.map(|_| read as u64),
        cache_write_tokens: input.map(|_| written as u64),
        output_tokens: output.map(|n| n as u64),
        cost_usd: cost,
        duration_ms: duration.map(|n| n as u64),
    }
}

/// The message id and the context it filled, from a top-level assistant frame:
/// what the model read (input, cache) plus what it wrote. A frame with no id,
/// or none of either (the CLI's own synthetic notices), reads as nothing.
pub fn assistant_context(rec: &Map<String, Value>) -> Option<(String, u64)> {
    let message = rec.get("message").and_then(as_record)?;
    let id = string_field(Some(message), "id").filter(|id| !id.is_empty())?;
    let usage = message.get("usage").and_then(as_record)?;
    let used: f64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"]
        .iter()
        .map(|key| finite_number(usage.get(*key)).unwrap_or(0.0))
        .sum();
    (used >= 1.0).then(|| (id, used as u64))
}

/// The largest context window a `result` names among the models it used. The
/// main model's is the widest in practice: a subagent runs on a smaller one.
pub fn result_context_window(rec: &Map<String, Value>) -> Option<u64> {
    rec.get("modelUsage")
        .and_then(as_record)?
        .values()
        .filter_map(|model| finite_number(as_record(model)?.get("contextWindow")))
        .filter(|window| *window >= 1.0)
        .map(|window| window as u64)
        .max()
}

/// What `get_context_usage` answers: the window, where the CLI compacts by
/// itself (none when it will not), and the tokens it counts now.
#[derive(Debug, PartialEq)]
pub struct ContextUsage {
    pub window: u64,
    pub auto_compact_at: Option<u64>,
    pub total: Option<u64>,
}

pub fn parse_context_usage(response: &Value) -> Option<ContextUsage> {
    let response = response.as_object()?;
    let count = |key: &str| finite_number(response.get(key)).filter(|n| *n >= 1.0).map(|n| n as u64);
    Some(ContextUsage {
        window: count("maxTokens")?,
        auto_compact_at: count("autoCompactThreshold")
            .filter(|_| response.get("isAutoCompactEnabled") != Some(&Value::Bool(false))),
        total: count("totalTokens"),
    })
}

pub fn get_context_usage_request() -> Value {
    json!({ "subtype": "get_context_usage" })
}

/// Asks the CLI how each MCP server stands; it answers `{mcpServers: [...]}`
/// (see [`mcp_servers`]).
pub fn mcp_status_request() -> Value {
    json!({ "subtype": "mcp_status" })
}

/// Has the CLI connect one server again. It refuses one that waits for a
/// login ("Server status: needs-auth").
pub fn mcp_reconnect_request(server: &str) -> Value {
    json!({ "subtype": "mcp_reconnect", "serverName": server })
}

/// Switches one server on or off in the running CLI.
pub fn mcp_toggle_request(server: &str, enabled: bool) -> Value {
    json!({ "subtype": "mcp_toggle", "serverName": server, "enabled": enabled })
}

/// The login the CLI runs for a server: it opens the browser, waits for the
/// redirect and keeps the token itself. It may prompt, so Crew's window runs
/// it in a terminal tab of its own, in the session's folder.
pub fn mcp_login_command(server: &str) -> Vec<String> {
    vec!["claude".into(), "mcp".into(), "login".into(), server.into()]
}

fn mcp_state(status: &str) -> McpState {
    match status {
        "connected" => McpState::Connected,
        "pending" => McpState::Pending,
        "failed" => McpState::Failed,
        "needs-auth" => McpState::NeedsAuth,
        "disabled" => McpState::Disabled,
        _ => McpState::Unknown,
    }
}

/// The servers of `system/init`'s `mcp_servers` or of an `mcp_status` answer's
/// `mcpServers`: both list `{name, status}`, and the answer adds an `error` to
/// a failed one. The rest of the answer (each server's config, which can hold
/// its headers and keys, and its tools) is never kept.
pub fn mcp_servers(list: &Value) -> Vec<McpServer> {
    list.as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|row| {
            let row = as_record(row)?;
            let name = string_field(Some(row), "name")?;
            let state = mcp_state(&string_field(Some(row), "status").unwrap_or_default());
            let error = string_field(Some(row), "error")
                .filter(|_| state == McpState::Failed)
                .map(|error| crate::mcp_status::clip(&error));
            let sign_in = (state == McpState::NeedsAuth).then(|| McpSignIn::Terminal { command: mcp_login_command(&name) });
            Some(McpServer { name, state, error, sign_in })
        })
        .collect()
}

pub fn turn_failed(rec: &Map<String, Value>) -> Option<String> {
    let subtype = string_field(Some(rec), "subtype");
    let failed = rec.get("is_error") == Some(&Value::Bool(true)) || subtype.as_deref().is_some_and(|s| s != "success");
    if !failed {
        return None;
    }
    let errors = rec
        .get("errors")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .filter(|item| !item.starts_with("[ede_diagnostic]"))
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    errors
        .into_iter()
        .next()
        .or_else(|| string_field(Some(rec), "result"))
        .or_else(|| Some("Claude could not finish this reply.".into()))
}

pub fn is_message_start(rec: &Map<String, Value>) -> bool {
    rec.get("event").and_then(as_record).and_then(|event| string_field(Some(event), "type")).as_deref() == Some("message_start")
}

pub fn is_compact_boundary(rec: &Map<String, Value>) -> bool {
    string_field(Some(rec), "type").as_deref() == Some("system")
        && string_field(Some(rec), "subtype").as_deref() == Some("compact_boundary")
}

/// The end of the `SessionStart` hook Claude ran for a compaction, when it ran well.
pub fn is_compact_hook_done(rec: &Map<String, Value>) -> bool {
    string_field(Some(rec), "type").as_deref() == Some("system")
        && string_field(Some(rec), "subtype").as_deref() == Some("hook_response")
        && string_field(Some(rec), "hook_name").as_deref() == Some("SessionStart:compact")
        && string_field(Some(rec), "outcome").as_deref() == Some("success")
}

pub fn tool_label(name: &str, input: &Map<String, Value>) -> String {
    if let Some(label) = super::crew_label(name, input) {
        return label;
    }
    if let Some((server, tool)) = mcp_name(name) {
        return mcp_label(&server, &tool);
    }
    if name == SHARE_TOOL {
        let count = input.get("files").and_then(Value::as_array).map_or(0, Vec::len);
        return match string_field(Some(input), "caption") {
            Some(caption) => caption,
            None if count == 1 => "Sent a file".into(),
            None => format!("Sent {count} files"),
        };
    }
    match name.to_ascii_lowercase().as_str() {
        "task" | "agent" => {
            return match string_field(Some(input), "description") {
                Some(description) => clip(&description, 72),
                None => "Subagent".into(),
            };
        }
        "todowrite" => return "Todos".into(),
        "exitplanmode" => return "Plan".into(),
        "skill" => {
            return match string_field(Some(input), "skill") {
                Some(skill) => format!("Skill {}", clip(&skill, 40)),
                None => "Skill".into(),
            };
        }
        // `select:A,B` loads tools it already knows by name; anything else searches.
        "toolsearch" => {
            return match string_field(Some(input), "query") {
                Some(query) => match query.strip_prefix("select:") {
                    Some(names) => format!("Load {}", clip(&names.replace(',', ", "), 60)),
                    None => format!("Find tools for \u{201c}{}\u{201d}", clip(&query, 40)),
                },
                None => "Find tools".into(),
            };
        }
        _ => {}
    }
    let command = string_field(Some(input), "command").or_else(|| string_field(Some(input), "cmd"));
    let path = string_field(Some(input), "file_path")
        .or_else(|| string_field(Some(input), "notebook_path"))
        .or_else(|| string_field(Some(input), "path"))
        .or_else(|| string_field(Some(input), "target_file"))
        .or_else(|| string_field(Some(input), "filePath"));
    let query = string_field(Some(input), "pattern")
        .or_else(|| string_field(Some(input), "glob"))
        .or_else(|| string_field(Some(input), "query"))
        .or_else(|| string_field(Some(input), "regex"));
    if let Some(command) = command {
        return clip(&command, 72);
    }
    let verb = pretty_tool(name);
    if let Some(path) = path {
        return format!("{verb} {}", leaf(&path));
    }
    if let Some(query) = query {
        return format!("{verb} {}", clip(&query, 40));
    }
    verb
}

/// What the row shows under its title, read off the input alone so a pending
/// call already names its command or its file.
pub fn tool_detail(name: &str, input: &Map<String, Value>) -> Option<ToolDetail> {
    if let Some(detail) = super::crew_tool_detail(name, input) {
        return Some(detail);
    }
    if let Some((server, tool)) = mcp_name(name) {
        return Some(ToolDetail::Mcp { server, tool, input: pretty_input(input), output: None });
    }
    match name.to_ascii_lowercase().as_str() {
        "bash" => Some(ToolDetail::Command {
            command: string_field(Some(input), "command")?,
            description: string_field(Some(input), "description"),
            exit_code: None,
            output: None,
        }),
        "read" => {
            let limit = input.get("limit").and_then(Value::as_u64);
            let start = input.get("offset").and_then(Value::as_u64).or_else(|| limit.map(|_| 1));
            Some(ToolDetail::File {
                path: string_field(Some(input), "file_path")?,
                line_start: start.map(|line| line as u32),
                line_end: limit.map(|count| (start.unwrap_or(1) + count.max(1) - 1) as u32),
                preview: None,
            })
        }
        "edit" => Some(ToolDetail::Edit {
            path: string_field(Some(input), "file_path")?,
            added: Some(line_count(input, "new_string")),
            removed: Some(line_count(input, "old_string")),
            hunks: hunk(input, "old_string", "new_string").map(|hunk| vec![hunk]),
        }),
        // A write replaces whatever was there, and the call does not say what
        // that was: counting zero removed lines would be a claim, not a fact.
        "write" => Some(ToolDetail::Edit {
            path: string_field(Some(input), "file_path")?,
            added: Some(line_count(input, "content")),
            removed: None,
            hunks: raw(input, "content").map(|after| vec![EditHunk { before: String::new(), after: after.to_string() }]),
        }),
        "multiedit" => {
            let edits = input
                .get("edits")
                .and_then(Value::as_array)
                .map(|rows| rows.iter().filter_map(as_record).collect::<Vec<_>>())
                .unwrap_or_default();
            let hunks = edits.iter().filter_map(|edit| hunk(edit, "old_string", "new_string")).collect::<Vec<_>>();
            let tally = |key: &str| edits.iter().map(|edit| line_count(edit, key)).sum::<u32>();
            Some(ToolDetail::Edit {
                path: string_field(Some(input), "file_path")?,
                added: (!edits.is_empty()).then(|| tally("new_string")),
                removed: (!edits.is_empty()).then(|| tally("old_string")),
                hunks: (!hunks.is_empty()).then_some(hunks),
            })
        }
        "notebookedit" => Some(ToolDetail::Edit {
            path: string_field(Some(input), "notebook_path")?,
            added: Some(line_count(input, "new_source")),
            removed: None,
            hunks: None,
        }),
        "glob" | "grep" => Some(ToolDetail::Search { query: string_field(Some(input), "pattern")?, matches: None, output: None }),
        "webfetch" => Some(ToolDetail::Fetch { url: string_field(Some(input), "url")?, title: None, output: None }),
        "websearch" => Some(ToolDetail::Search { query: string_field(Some(input), "query")?, matches: None, output: None }),
        "todowrite" => Some(ToolDetail::Todo { items: todo_items(input.get("todos"))? }),
        "task" | "agent" => Some(ToolDetail::Agent {
            description: string_field(Some(input), "description").unwrap_or_else(|| "Subagent".into()),
            agent_type: string_field(Some(input), "subagent_type"),
            prompt: raw(input, "prompt").map(str::to_string),
            output: None,
            background: (input.get("run_in_background") == Some(&Value::Bool(true))).then_some(true),
            state: None,
            activity: None,
            steps: None,
            thread: None,
        }),
        "exitplanmode" => Some(ToolDetail::Plan { text: raw(input, "plan")?.to_string() }),
        _ => None,
    }
}

/// The detail again once the call returned. `None` means the row already says
/// everything the result could add, and keeps the detail it has.
pub fn tool_result_detail(name: &str, input: &Map<String, Value>, content: &str, failed: bool) -> Option<ToolDetail> {
    // The message row already shows the message. Its result is the delivery
    // receipt: what it adds is the letter's id and whom it reached, or why it
    // was refused, never the receipt in the message's place.
    if super::crew_call(name, input).is_some_and(|(verb, _)| super::is_letter_tool(verb) || super::is_control_tool(verb)) {
        return super::crew_result_detail(name, input, content, failed);
    }
    // "1 file delivered to user": the files themselves are the row.
    if name == SHARE_TOOL {
        return None;
    }
    // A message that resumed a subagent answers `{"resumedAgentId": …}`: the
    // row is that subagent's call by then, and its report comes later.
    if name == "SendMessage" && content.contains("\"resumedAgentId\"") {
        return None;
    }
    let text = || Some(content.to_string()).filter(|body| !body.trim().is_empty());
    match tool_detail(name, input) {
        Some(ToolDetail::Command { command, description, .. }) => {
            Some(ToolDetail::Command { command, description, exit_code: None, output: text() })
        }
        Some(ToolDetail::File { path, line_start, line_end, .. }) => {
            Some(ToolDetail::File { path, line_start, line_end, preview: text().map(|body| without_line_numbers(&body)) })
        }
        Some(ToolDetail::Search { query, matches, .. }) => Some(ToolDetail::Search { query, matches, output: text() }),
        Some(ToolDetail::Fetch { url, title, .. }) => Some(ToolDetail::Fetch { url, title, output: text() }),
        // A background subagent's call returns at once, saying only that it
        // started: its report comes later, with the notice that it finished.
        Some(ToolDetail::Agent { description, agent_type, prompt, background, .. }) => {
            let launched = content.trim_start().starts_with(ASYNC_LAUNCH);
            Some(ToolDetail::Agent {
                description,
                agent_type,
                prompt,
                output: if launched { None } else { text().map(|report| subagent_report(&report)) },
                background: if launched { Some(true) } else { background },
                state: None,
                activity: None,
                steps: None,
                thread: None,
            })
        }
        Some(ToolDetail::Mcp { server, tool, input, .. }) => Some(ToolDetail::Mcp { server, tool, input, output: text() }),
        // An edit's result is "the file was updated"; a checklist's is "todos
        // modified"; a plan's is the approval. The row already holds more.
        Some(_) => None,
        None => text().map(|text| ToolDetail::Output { text }),
    }
}

/// How Claude Code's answer to a background subagent's call starts.
const ASYNC_LAUNCH: &str = "Async agent launched";

/// Read answers `cat -n` style, `     1\t# title`, and the row already says
/// which lines it read. The numbers go when every line carries one; a file
/// that happens to start a line with digits and a tab is left as it is.
fn without_line_numbers(body: &str) -> String {
    let numbered = |line: &str| {
        let digits = line.trim_start();
        let tab = digits.find(['\t', '→']);
        tab.is_some_and(|at| at > 0 && digits[..at].chars().all(|c| c.is_ascii_digit()))
    };
    let lines: Vec<&str> = body.lines().collect();
    if lines.is_empty() || !lines.iter().all(|line| numbered(line)) {
        return body.to_string();
    }
    lines
        .iter()
        .map(|line| {
            let digits = line.trim_start();
            let at = digits.find(['\t', '→']).unwrap_or(0);
            &digits[at + digits[at..].chars().next().map_or(0, char::len_utf8)..]
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A string argument exactly as sent: `string_field` trims, and a diff of
/// trimmed text shows changes that were never made.
fn raw<'a>(input: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn hunk(input: &Map<String, Value>, before: &str, after: &str) -> Option<EditHunk> {
    let before = raw(input, before).unwrap_or_default();
    let after = raw(input, after).unwrap_or_default();
    (!before.is_empty() || !after.is_empty()).then(|| EditHunk { before: before.to_string(), after: after.to_string() })
}

fn line_count(input: &Map<String, Value>, key: &str) -> u32 {
    input.get(key).and_then(Value::as_str).filter(|text| !text.is_empty()).map(|text| text.lines().count() as u32).unwrap_or(0)
}

fn pretty_tool(name: &str) -> String {
    if name.eq_ignore_ascii_case("bash") {
        return "Bash".into();
    }
    if name.eq_ignore_ascii_case("read") {
        return "Read".into();
    }
    if name.eq_ignore_ascii_case("write") {
        return "Write".into();
    }
    if name.eq_ignore_ascii_case("edit") || name.eq_ignore_ascii_case("multiedit") {
        return "Edit".into();
    }
    if name.eq_ignore_ascii_case("glob") {
        return "Glob".into();
    }
    if name.eq_ignore_ascii_case("grep") {
        return "Grep".into();
    }
    if name.to_ascii_lowercase().contains("websearch") {
        return "Search".into();
    }
    name.to_string()
}

/// The subagents a Claude agent started, followed through stream-json: each
/// one's own frames carry `parent_tool_use_id`, the call that started it,
/// and its `task_*` lines say where it is. Both go to that call's row as
/// steps and state, never into the agent's own transcript.
#[derive(Default)]
pub struct Subagents {
    /// Subagent calls, by call id, with what they were started for.
    calls: HashMap<String, String>,
    /// Task ids, to the call that started the task: `task_updated` names only
    /// the task.
    tasks: HashMap<String, String>,
    /// Calls the subagents made and that have not answered yet: a result
    /// names only the call. Kept apart from the agent's own, which a new turn
    /// clears while a background subagent carries on.
    tools: HashMap<String, (String, Map<String, Value>)>,
    /// Task ids, to the Agent call that first started the task. A subagent's
    /// frames name that call for as long as it lives, a resumed one too.
    origins: HashMap<String, String>,
    /// The Agent call a subagent was started by, to the `SendMessage` call
    /// that resumed it last: its frames from then on are that call's.
    resumed: HashMap<String, String>,
}

pub fn is_subagent_tool(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "task" | "agent")
}

fn subagent_state(status: &str) -> Option<SubagentState> {
    match status {
        "running" => Some(SubagentState::Running),
        "completed" => Some(SubagentState::Done),
        "failed" => Some(SubagentState::Failed),
        "killed" | "stopped" => Some(SubagentState::Stopped),
        _ => None,
    }
}

impl Subagents {
    /// The events for a frame a subagent sent, nested under its call; None
    /// when the frame is the agent's own. A subagent's frames come whole (no
    /// partial stream events), so a frame is a step.
    pub fn frame(&mut self, rec: &Map<String, Value>) -> Option<Vec<HarnessEvent>> {
        let parent = rec.get("parent_tool_use_id").and_then(Value::as_str).filter(|id| !id.is_empty())?;
        let parent = self.resumed.get(parent).map_or(parent, String::as_str).to_string();
        let mut steps = Vec::new();
        match string_field(Some(rec), "type").as_deref() {
            Some("assistant") => {
                let text = assistant_text_blocks(rec);
                if !text.trim().is_empty() {
                    steps.push(HarnessEvent::MessageDelta { text });
                    steps.push(HarnessEvent::MessageCompleted {});
                }
                for call in assistant_tool_uses(rec) {
                    if self.tools.contains_key(&call.id) {
                        continue;
                    }
                    steps.push(HarnessEvent::ToolStarted {
                        call_id: call.id.clone(),
                        name: call.name.clone(),
                        title: tool_label(&call.name, &call.input),
                        detail: tool_detail(&call.name, &call.input),
                    });
                    self.tools.insert(call.id, (call.name, call.input));
                }
            }
            // Its prompt comes back as a user message too, already on the row
            // as what it was asked; only results are steps.
            Some("user") => {
                for result in tool_results_from_user_message(rec) {
                    let detail = self
                        .tools
                        .remove(&result.tool_use_id)
                        .and_then(|(name, input)| tool_result_detail(&name, &input, &result.content, result.is_error));
                    steps.push(HarnessEvent::ToolUpdated {
                        call_id: result.tool_use_id,
                        title: None,
                        status: Some(if result.is_error { ToolStatus::Failed } else { ToolStatus::Completed }),
                        detail,
                    });
                }
            }
            _ => {}
        }
        Some(
            steps
                .into_iter()
                .map(|event| HarnessEvent::SubagentEvent { call_id: parent.clone(), event: Box::new(event) })
                .collect(),
        )
    }

    /// The Agent call that started a task this process did not see start,
    /// as the work list remembers it: a `SendMessage` can resume it.
    pub fn remember(&mut self, task: &str, call: &str) {
        self.origins.entry(task.to_string()).or_insert_with(|| call.to_string());
    }

    /// A `task_*` system line about a subagent, as the state of its call.
    /// `call` finds one of the agent's calls by id, for the task that starts.
    pub fn task(
        &mut self,
        rec: &Map<String, Value>,
        call: impl Fn(&str) -> Option<(String, Map<String, Value>)>,
    ) -> Vec<HarnessEvent> {
        self.task_events(rec, call).unwrap_or_default()
    }

    fn task_events(
        &mut self,
        rec: &Map<String, Value>,
        call: impl Fn(&str) -> Option<(String, Map<String, Value>)>,
    ) -> Option<Vec<HarnessEvent>> {
        if string_field(Some(rec), "type").as_deref() != Some("system") {
            return None;
        }
        let task = string_field(Some(rec), "task_id");
        let named = string_field(Some(rec), "tool_use_id");
        let subtype = string_field(Some(rec), "subtype")?;
        if subtype == "task_started" {
            let id = named.clone()?;
            let (name, input) = call(&id)?;
            let agent = is_subagent_tool(&name);
            if !agent && string_field(Some(rec), "task_type").as_deref() != Some("local_agent") {
                return None;
            }
            let description = string_field(Some(rec), "description")
                .or_else(|| string_field(Some(&input), "description"))
                .unwrap_or_else(|| "Subagent".into());
            self.calls.insert(id.clone(), description.clone());
            let mut events = Vec::new();
            if let Some(task) = task {
                self.tasks.insert(task.clone(), id.clone());
                if agent {
                    self.origins.entry(task.clone()).or_insert_with(|| id.clone());
                }
                // A `SendMessage` that resumes a subagent is a call to it as
                // much as the one that started it: it shows what it was
                // asked, gets the steps and the report, and names the task
                // the first call started, so both read as one thread.
                if !agent {
                    if let Some(origin) = self.origins.get(&task).filter(|origin| **origin != id) {
                        self.resumed.insert(origin.clone(), id.clone());
                    }
                    events.push(HarnessEvent::ToolUpdated {
                        call_id: id.clone(),
                        title: Some(description.clone()),
                        status: None,
                        detail: Some(ToolDetail::Agent {
                            description,
                            agent_type: string_field(Some(rec), "subagent_type"),
                            prompt: raw(rec, "prompt").or_else(|| raw(&input, "message")).map(str::to_string),
                            output: None,
                            background: None,
                            state: None,
                            activity: None,
                            steps: None,
                            thread: Some(task),
                        }),
                    });
                }
            }
            events.push(HarnessEvent::SubagentUpdated {
                call_id: id,
                state: Some(SubagentState::Running),
                activity: None,
                output: None,
                background: (rec.get("is_backgrounded") == Some(&Value::Bool(true))).then_some(true),
            });
            return Some(events);
        }
        let id = named
            .filter(|id| self.calls.contains_key(id))
            .or_else(|| task.as_ref().and_then(|task| self.tasks.get(task).cloned()))?;
        let update = |state, activity, output, background| HarnessEvent::SubagentUpdated {
            call_id: id.clone(),
            state,
            activity,
            output,
            background,
        };
        let event = match subtype.as_str() {
            "task_progress" => {
                Some(update(None, string_field(Some(rec), "description").filter(|text| !text.is_empty()), None, None))
            }
            "task_updated" => {
                let patch = rec.get("patch").and_then(as_record);
                let state = string_field(patch, "status").as_deref().and_then(subagent_state);
                let background =
                    (patch.and_then(|patch| patch.get("is_backgrounded")) == Some(&Value::Bool(true))).then_some(true);
                (state.is_some() || background.is_some()).then(|| update(state, None, None, background))
            }
            "task_notification" => {
                let state = string_field(Some(rec), "status").as_deref().and_then(subagent_state);
                Some(update(state, None, string_field(Some(rec), "summary"), None))
            }
            _ => None,
        };
        event.map(|event| vec![event])
    }

    /// The note for a subagent that reported back, as the CLI writes it in
    /// its own file. Its `summary` here is the whole report, which belongs on
    /// the subagent's row, not in the line that says what woke the agent.
    pub fn notice(&self, rec: &Map<String, Value>) -> Option<String> {
        if string_field(Some(rec), "subtype").as_deref() != Some("task_notification") {
            return None;
        }
        let id = string_field(Some(rec), "tool_use_id")
            .or_else(|| string_field(Some(rec), "task_id").and_then(|task| self.tasks.get(&task).cloned()))?;
        let description = self.calls.get(&id)?;
        let how = match string_field(Some(rec), "status").as_deref() {
            Some("failed") => "failed",
            Some("killed" | "stopped") => "was stopped",
            _ => "finished",
        };
        Some(format!("Agent \"{description}\" {how}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turns::TurnHost;
    use crew_protocol::{HarnessEvent, TodoItem, TodoStatus, ToolDetail};
    use serde_json::json;

    fn blocks(message: &Value) -> Vec<(String, String)> {
        message["message"]["content"]
            .as_array()
            .expect("content")
            .iter()
            .map(|block| {
                (block["type"].as_str().unwrap_or_default().to_string(), block["text"].as_str().unwrap_or_default().to_string())
            })
            .collect()
    }

    fn text(block: &str) -> (String, String) {
        ("text".into(), block.into())
    }

    fn skills(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    /// The CLI expands a slash only at the start of the last block, so a
    /// command is a block on its own, last, and what the user typed before a
    /// skill is the block ahead of it.
    #[test]
    fn a_command_is_the_last_block_and_the_text_before_a_skill_is_the_block_ahead() {
        let command = build_claude_dispatch_message("s", None, "/compact keep the tests", &[], &[], Some("compact"), &[]);
        assert_eq!(blocks(&command), [text("/compact keep the tests")]);

        let skill = build_claude_dispatch_message(
            "s",
            None,
            "check this, then /lint src and /fmt",
            &[],
            &[],
            None,
            &skills(&["lint", "fmt"]),
        );
        assert_eq!(blocks(&skill), [text("check this, then"), text("/lint src and /fmt")]);

        let leading = build_claude_dispatch_message("s", None, "/fmt then /lint", &[], &[], None, &skills(&["lint", "fmt"]));
        assert_eq!(blocks(&leading), [text("/fmt then /lint")], "nothing before it, so no block ahead of it");
    }

    /// A note of changed instructions rides ahead of the message, in the block
    /// before the skill: the slash is still the start of the last block, where
    /// the CLI expands it. A turn that is a command carries no note.
    #[test]
    fn a_note_ahead_of_a_skill_is_the_block_before_it() {
        let note = "<workspace_update>\nWhat the workspace said was cleared; nothing replaces it.\n</workspace_update>";
        let typed = format!("{note}\n\n/lint src");
        let skill = build_claude_dispatch_message("s", None, &typed, &[], &[], None, &skills(&["lint"]));
        assert_eq!(blocks(&skill), [text(note), text("/lint src")]);
        let after = format!("{note}\n\ncheck it /lint");
        let skill = build_claude_dispatch_message("s", None, &after, &[], &[], None, &skills(&["lint"]));
        assert_eq!(blocks(&skill), [text(&format!("{note}\n\ncheck it")), text("/lint")]);
    }

    /// The attached-files note rides in the block ahead of the slash. At the
    /// end of the block that holds it, it would become the command's arguments.
    #[test]
    fn the_files_note_goes_in_the_block_before_the_slash_not_in_it() {
        let files = vec!["/tmp/a.md".to_string()];
        let note = "Attached files. Read them if you need their contents:\n- /tmp/a.md";

        let command = build_claude_dispatch_message("s", None, "/review main", &files, &[], Some("review"), &[]);
        assert_eq!(blocks(&command), [text(note), text("/review main")]);

        let skill = build_claude_dispatch_message("s", None, "look at it /lint", &files, &[], None, &skills(&["lint"]));
        assert_eq!(blocks(&skill), [text(&format!("look at it\n\n{note}")), text("/lint")]);

        let plain = build_claude_dispatch_message("s", None, "no slash here", &files, &[], None, &skills(&["lint"]));
        assert_eq!(blocks(&plain), [text(&format!("no slash here\n\n{note}"))], "a skill the text does not name changes nothing");
    }

    /// Images come first, whatever follows.
    #[test]
    fn images_come_before_every_text_block() {
        let image = InlineImage { path: "/tmp/a.png".into(), media_type: "image/png".into(), data: "AAAA".into() };
        let message = build_claude_dispatch_message("s", None, "see /lint", &[], &[image], None, &skills(&["lint"]));
        let kinds: Vec<String> = blocks(&message).into_iter().map(|(kind, _)| kind).collect();
        assert_eq!(kinds, ["image", "text", "text"]);
        assert_eq!(blocks(&message)[1], text("see"));
    }

    /// A name that only starts like the command or the skill is not it, and
    /// a command that does not open the text is left as text.
    #[test]
    fn a_name_is_matched_as_a_word_not_as_a_prefix() {
        let split = |text: &str, command: Option<&str>, names: &[&str]| {
            blocks(&build_claude_dispatch_message("s", None, text, &[], &[], command, &skills(names)))
        };
        assert_eq!(split("/linting now", None, &["lint"]), [text("/linting now")]);
        assert_eq!(split("see src/lint and /lint/x", None, &["lint"]), [text("see src/lint and /lint/x")]);
        assert_eq!(split("run /lint. Then stop", None, &["lint"]), [text("run"), text("/lint. Then stop")]);
        assert_eq!(split("/compacting", Some("compact"), &[]), [text("/compacting")]);
        assert_eq!(split("do /compact", Some("compact"), &[]), [text("do /compact")]);
        assert_eq!(split("/figma:use now", Some("figma:use"), &[]), [text("/figma:use now")]);
    }

    /// The tail a bot is handed goes with the text before the slash.
    #[test]
    fn the_history_goes_with_the_text_before_the_slash() {
        let message = build_claude_dispatch_message("s", Some("earlier"), "/lint", &[], &[], None, &skills(&["lint"]));
        assert_eq!(blocks(&message), [text("earlier"), text("/lint")]);
    }

    // Shapes as Claude Code 2.1.295 answers `get_context_usage`.
    #[test]
    fn the_context_window_is_read_from_get_context_usage_and_from_a_result() {
        let answer = json!({ "totalTokens": 15000, "maxTokens": 200000, "rawMaxTokens": 200000,
            "autoCompactThreshold": 167000, "isAutoCompactEnabled": true, "model": "claude-opus" });
        assert_eq!(
            parse_context_usage(&answer),
            Some(ContextUsage { window: 200_000, auto_compact_at: Some(167_000), total: Some(15_000) })
        );
        let off = json!({ "maxTokens": 200000, "autoCompactThreshold": 167000, "isAutoCompactEnabled": false });
        assert_eq!(parse_context_usage(&off).and_then(|usage| usage.auto_compact_at), None);
        assert_eq!(parse_context_usage(&json!({})), None);
        let result = json!({ "modelUsage": { "a": { "contextWindow": 200000 }, "b": { "contextWindow": 1000000 } } });
        assert_eq!(result_context_window(result.as_object().unwrap()), Some(1_000_000));
        assert_eq!(result_context_window(json!({}).as_object().unwrap()), None);
    }

    // Shapes as Claude Code 2.1.296 answers `mcp_status` and lists in `system/init`.
    #[test]
    fn mcp_servers_are_read_from_init_and_from_mcp_status_without_their_config() {
        let answer = json!([
            { "name": "docs", "status": "connected", "scope": "user", "tools": [{ "name": "q" }],
              "config": { "type": "http", "url": "https://x", "headers": { "KEY": "secret" } } },
            { "name": "sentry", "status": "needs-auth", "scope": "project", "config": { "type": "http" } },
            { "name": "broken", "status": "failed", "error": "ENOENT: no such file\nat spawn", "config": {} },
            { "name": "claude.ai Figma", "status": "pending" },
            { "name": "odd", "status": "sleeping" },
            { "status": "connected" }
        ]);
        let servers = mcp_servers(&answer);
        let states: Vec<_> = servers.iter().map(|server| (server.name.as_str(), server.state)).collect();
        assert_eq!(
            states,
            [
                ("docs", McpState::Connected),
                ("sentry", McpState::NeedsAuth),
                ("broken", McpState::Failed),
                ("claude.ai Figma", McpState::Pending),
                ("odd", McpState::Unknown),
            ]
        );
        assert_eq!(servers[2].error.as_deref(), Some("ENOENT: no such file"));
        assert_eq!(servers[1].sign_in, Some(McpSignIn::Terminal { command: mcp_login_command("sentry") }));
        assert!(servers[0].sign_in.is_none() && servers[0].error.is_none());
        assert!(!serde_json::to_string(&servers).unwrap().contains("secret"));
        assert!(mcp_servers(&json!(null)).is_empty());
        assert_eq!(mcp_status_request(), json!({ "subtype": "mcp_status" }));
        assert_eq!(mcp_reconnect_request("a b"), json!({ "subtype": "mcp_reconnect", "serverName": "a b" }));
        assert_eq!(mcp_login_command("claude.ai Figma"), ["claude", "mcp", "login", "claude.ai Figma"]);
    }

    /// The two reloads carry nothing but their name, as 2.1.295 takes them.
    #[test]
    fn the_reload_requests_name_only_what_to_reload() {
        assert_eq!(build_control_request("ctrl-7", reload_plugins_request())["request"], json!({ "subtype": "reload_plugins" }));
        assert_eq!(build_control_request("ctrl-8", reload_skills_request())["request"], json!({ "subtype": "reload_skills" }));
    }

    // Shapes as Claude Code 2.1.290 declares them for its control channel.
    #[test]
    fn background_task_requests_and_their_answers() {
        let read = build_control_request("ctrl-4", get_task_output_request("b1x"));
        assert_eq!(
            read,
            json!({ "type": "control_request", "request_id": "ctrl-4", "request": { "subtype": "get_task_output", "task_id": "b1x" } })
        );
        let stop = build_control_request("ctrl-5", stop_task_request("b1x"));
        assert_eq!(stop["request"], json!({ "subtype": "stop_task", "task_id": "b1x" }));
        let ok = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "ctrl-4",
            "response": { "output": "tick\n", "total_bytes": 5, "truncated": false } } });
        let (id, result) = parse_control_response(ok.as_object().unwrap()).unwrap();
        assert_eq!(id, "ctrl-4");
        assert_eq!(result.unwrap()["output"], "tick\n");
        let acked = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "ctrl-5" } });
        assert_eq!(parse_control_response(acked.as_object().unwrap()).unwrap().1.unwrap(), json!({}));
        let refused = json!({ "type": "control_response", "response": { "subtype": "error", "request_id": "ctrl-6",
            "error": "get_task_output: no shell or Monitor task with that task_id in this session" } });
        assert!(parse_control_response(refused.as_object().unwrap()).unwrap().1.unwrap_err().contains("no shell"));
        assert!(parse_control_response(json!({ "type": "system" }).as_object().unwrap()).is_none());
    }

    /// The command Claude asked to run in capture 2 of
    /// `crates/crew-core/tests/fixtures/protocols/claude-permissions.jsonl`.
    const CURL: &str = "curl -s -o /dev/null -w '%{http_code}' https://example.com";
    const CALL: &str = "toolu_01NXryc1w4bSyP5MGzDE8Hbe";

    /// A bot's folder is one more place it may work in, whatever its autonomy.
    #[test]
    fn a_bots_folder_is_added_as_a_directory() {
        let args = build_claude_spawn_args(&ClaudeSpawn {
            model: None,
            effort: None,
            session_id: None,
            resume: None,
            replay_user_messages: false,
            asks_questions: false,
            system_prompt: None,
            autonomy: Autonomy::Auto,
            mcp_config: None,
            user_settings: false,
            fast: false,
            add_dirs: vec!["/w/workspaces/w/bots/brisa".into()],
            denied_mcp: Vec::new(),
            compact_hook: None,
        });
        assert!(args.windows(2).any(|pair| pair == ["--add-dir", "/w/workspaces/w/bots/brisa"]), "{args:?}");
    }

    /// Crew's tools are pre-approved for the sessions Crew drives (plan
    /// §7e.5), and a call may run as long as a wait (§7e.2).
    #[test]
    fn crews_tools_are_allowed_and_may_run_long() {
        let args = build_claude_spawn_args(&ClaudeSpawn {
            model: None,
            effort: None,
            session_id: None,
            resume: None,
            replay_user_messages: false,
            asks_questions: false,
            system_prompt: None,
            autonomy: Autonomy::Auto,
            mcp_config: Some(claude_mcp_config("/app/crewd", &["--mcp".into()], &[])),
            user_settings: false,
            fast: false,
            add_dirs: Vec::new(),
            denied_mcp: Vec::new(),
            compact_hook: None,
        });
        let at = args.iter().position(|arg| arg == "--settings").expect("settings");
        let settings: Value = serde_json::from_str(&args[at + 1]).expect("json");
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__crew__*"]), "{settings}");
        let at = args.iter().position(|arg| arg == "--mcp-config").expect("mcp");
        let mcp: Value = serde_json::from_str(&args[at + 1]).expect("json");
        assert_eq!(mcp["mcpServers"]["crew"]["timeout"], 3_900_000, "{mcp}");
        assert_eq!(mcp["mcpServers"]["crew"]["alwaysLoad"], true, "{mcp}");
        assert_eq!(mcp["mcpServers"].as_object().map(Map::len), Some(1), "no connector is bound: {mcp}");
    }

    /// A bound account is one more server beside Crew's, deferred like any
    /// user server (no `alwaysLoad`) and given no allow rule: the session's
    /// autonomy decides its calls.
    #[test]
    fn a_bound_connector_is_one_more_server_beside_crews() {
        let connectors = [super::McpServerSpec::connector("/app/crewd", "notion")];
        let args = build_claude_spawn_args(&ClaudeSpawn {
            model: None,
            effort: None,
            session_id: None,
            resume: None,
            replay_user_messages: false,
            asks_questions: false,
            system_prompt: None,
            autonomy: Autonomy::Auto,
            mcp_config: Some(claude_mcp_config("/app/crewd", &["--mcp".into()], &connectors)),
            user_settings: false,
            fast: false,
            add_dirs: Vec::new(),
            denied_mcp: Vec::new(),
            compact_hook: None,
        });
        let at = args.iter().position(|arg| arg == "--mcp-config").expect("mcp");
        let mcp: Value = serde_json::from_str(&args[at + 1]).expect("json");
        let notion = &mcp["mcpServers"]["notion"];
        assert_eq!(notion["command"], "/app/crewd", "{mcp}");
        assert_eq!(notion["args"], json!(["--mcp-connector", "notion"]), "{mcp}");
        assert_eq!(notion["timeout"], 3_900_000, "{mcp}");
        assert!(notion.get("alwaysLoad").is_none(), "{mcp}");
        assert_eq!(mcp["mcpServers"]["crew"]["args"], json!(["--mcp"]), "{mcp}");
        let at = args.iter().position(|arg| arg == "--settings").expect("settings");
        let settings: Value = serde_json::from_str(&args[at + 1]).expect("json");
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__crew__*"]), "{settings}");
    }

    /// A running CLI is given the whole of what `--mcp-config` launched it
    /// with, Crew's server too: the set replaces that flag's servers.
    #[test]
    fn a_new_set_of_servers_carries_crews_own_with_the_connectors() {
        let connectors = [super::McpServerSpec::connector("/app/crewd", "notion")];
        let request = mcp_set_servers_request("/app/crewd", &["--mcp".into()], &connectors);
        let launched: Value = serde_json::from_str(&claude_mcp_config("/app/crewd", &["--mcp".into()], &connectors)).unwrap();
        assert_eq!(request["subtype"], "mcp_set_servers");
        assert_eq!(request["servers"], launched["mcpServers"]);
        let none = mcp_set_servers_request("/app/crewd", &["--mcp".into()], &[]);
        assert_eq!(
            none["servers"].as_object().map(|servers| servers.keys().collect::<Vec<_>>()),
            Some(vec![&"crew".to_string()])
        );
    }

    /// A bot keeps to the workspace's settings, so `~/.claude` cannot inject a
    /// competing persona; a session gets the user's own, auto memory included.
    /// Crew's tools are allowed either way.
    #[test]
    fn a_bot_keeps_to_the_workspace_and_a_session_gets_the_users_settings() {
        let spawn = |user_settings: bool| {
            build_claude_spawn_args(&ClaudeSpawn {
                model: None,
                effort: None,
                session_id: None,
                resume: None,
                replay_user_messages: false,
                asks_questions: false,
                system_prompt: None,
                autonomy: Autonomy::Auto,
                mcp_config: None,
                user_settings,
                fast: false,
                add_dirs: Vec::new(),
                denied_mcp: Vec::new(),
                compact_hook: None,
            })
        };
        let bot = spawn(false);
        assert!(bot.contains(&"--setting-sources=project,local".to_string()), "{bot:?}");
        let at = bot.iter().position(|arg| arg == "--settings").expect("settings");
        assert!(bot[at + 1].contains("autoMemoryEnabled"), "{}", bot[at + 1]);
        let session = spawn(true);
        assert!(session.contains(&"--setting-sources=user,project,local".to_string()), "{session:?}");
        let at = session.iter().position(|arg| arg == "--settings").expect("settings");
        assert!(!session[at + 1].contains("autoMemoryEnabled"), "{}", session[at + 1]);
        assert!(session[at + 1].contains("mcp__crew__*"), "{}", session[at + 1]);
    }

    /// Fast mode is asked for in the settings Claude reads, and only by a
    /// session that runs on it.
    #[test]
    fn a_fast_session_asks_for_fast_mode_in_its_settings() {
        let settings = |fast: bool| {
            let args = build_claude_spawn_args(&ClaudeSpawn {
                model: None,
                effort: None,
                session_id: None,
                resume: None,
                replay_user_messages: false,
                asks_questions: false,
                system_prompt: None,
                autonomy: Autonomy::Auto,
                mcp_config: None,
                user_settings: true,
                fast,
                add_dirs: Vec::new(),
                denied_mcp: Vec::new(),
                compact_hook: None,
            });
            let at = args.iter().position(|arg| arg == "--settings").expect("settings");
            let parsed: Value = serde_json::from_str(&args[at + 1]).expect("json");
            parsed
        };
        assert_eq!(settings(true)["fastMode"], true);
        assert!(settings(false).get("fastMode").is_none(), "{}", settings(false));
    }

    /// A child under full autonomy keeps its question tool: Claude Code
    /// offers it only with a prompt tool to ask through.
    #[test]
    fn a_full_child_keeps_its_question_tool() {
        let spawn = |asks_questions: bool| {
            build_claude_spawn_args(&ClaudeSpawn {
                model: None,
                effort: None,
                session_id: None,
                resume: None,
                replay_user_messages: true,
                asks_questions,
                system_prompt: None,
                autonomy: Autonomy::Full,
                mcp_config: None,
                user_settings: false,
                fast: false,
                add_dirs: Vec::new(),
                denied_mcp: Vec::new(),
                compact_hook: None,
            })
        };
        let child = spawn(true);
        assert!(child.contains(&"--dangerously-skip-permissions".to_string()), "{child:?}");
        let at = child.iter().position(|arg| arg == "--permission-prompt-tool").expect("a prompt tool");
        assert_eq!(child[at + 1], "stdio");
        assert!(!spawn(false).contains(&"--permission-prompt-tool".to_string()));
    }

    const FOREGROUND: &str = include_str!("../../tests/fixtures/protocols/claude-subagent.jsonl");
    const BACKGROUND: &str = include_str!("../../tests/fixtures/protocols/claude-subagent-background.jsonl");
    // 2.1.295, launched with `forwardSubagentText`.
    const FORWARDED: &str = include_str!("../../tests/fixtures/protocols/claude-subagent-forwarded.jsonl");
    const STOPPED: &str = include_str!("../../tests/fixtures/protocols/claude-subagent-stopped.jsonl");
    const BACKGROUND_USAGE: &str = include_str!("../../tests/fixtures/protocols/claude-subagent-background-usage.jsonl");
    const RESUMED: &str = include_str!("../../tests/fixtures/protocols/claude-subagent-resumed.jsonl");

    /// Feeds a capture's lines to a live Claude session and folds what came
    /// out into blocks, as the transcript does.
    fn replay(
        host: &TurnHost,
        cap: &crate::turns::Applied,
        lines: &[&str],
        blocks: Vec<crew_protocol::Block>,
    ) -> Vec<crew_protocol::Block> {
        for line in lines {
            host.handle_claude_line("s", line);
        }
        cap.take().into_iter().fold(blocks, crate::blocks::apply_event)
    }

    /// The one subagent call in `blocks`, and its detail.
    fn subagent(
        blocks: &[crew_protocol::Block],
    ) -> (crew_protocol::BlockTool, Vec<crew_protocol::Block>, Option<SubagentState>, Option<String>, Option<bool>) {
        let calls: Vec<_> = blocks.iter().filter_map(|block| block.tool.clone()).collect();
        assert_eq!(calls.len(), 1, "only the Agent call is the agent's own: {calls:?}");
        let call = calls[0].clone();
        let Some(ToolDetail::Agent { steps, state, output, background, .. }) = call.detail.clone() else {
            panic!("not a subagent: {call:?}");
        };
        (call, steps.unwrap_or_default(), state, output, background)
    }

    fn said(blocks: &[crew_protocol::Block], role: crew_protocol::BlockRole) -> Vec<String> {
        blocks.iter().filter(|block| block.role == role).map(|block| block.text.clone()).collect()
    }

    fn step_paths(steps: &[crew_protocol::Block]) -> Vec<(String, ToolStatus)> {
        steps
            .iter()
            .filter_map(|step| {
                let tool = step.tool.as_ref()?;
                let Some(ToolDetail::File { path, .. }) = &tool.detail else { return None };
                Some((path.rsplit('/').next().unwrap_or_default().to_string(), tool.status.clone()))
            })
            .collect()
    }

    /// A foreground subagent's own calls arrive with `parent_tool_use_id`:
    /// they are steps of the Agent call's row, never the agent's own rows,
    /// and its prompt, echoed as a user message, is no message at all.
    #[test]
    fn a_subagents_frames_are_steps_of_its_call() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = FOREGROUND.lines().collect();
        let blocks = replay(&host, &cap, &lines, Vec::new());
        let (call, steps, state, output, background) = subagent(&blocks);
        assert_eq!(call.status, ToolStatus::Completed);
        assert_eq!(state, Some(SubagentState::Done));
        assert_eq!(background, None);
        assert_eq!(step_paths(&steps), vec![("a.txt".into(), ToolStatus::Completed), ("b.txt".into(), ToolStatus::Completed)]);
        assert!(output.is_some_and(|report| report.contains("alpha") && !report.contains("[Subagent hand-back]")));
        assert!(said(&blocks, crew_protocol::BlockRole::User).is_empty(), "{blocks:?}");
        assert_eq!(
            said(&blocks, crew_protocol::BlockRole::Assistant),
            vec![
                "I'll launch an Explore agent to read both files.".to_string(),
                "The files contain \"alpha\" (a.txt) and \"beta\" (b.txt).".to_string(),
            ]
        );
    }

    /// While it runs the CLI says what it is on; that is the row's one line.
    #[test]
    fn a_subagents_progress_is_its_current_step() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        for line in FOREGROUND.lines() {
            host.handle_claude_line("s", line);
        }
        let activities: Vec<String> = cap
            .take()
            .into_iter()
            .filter_map(|event| match event {
                HarnessEvent::SubagentUpdated { activity, .. } => activity,
                _ => None,
            })
            .collect();
        assert_eq!(activities, vec!["Reading a.txt".to_string(), "Reading b.txt".to_string()]);
    }

    /// A background subagent's call returns at once and the turn ends; the
    /// subagent keeps working, and its steps keep landing on its row after
    /// the turn is over. Its words between steps, sent while the agent was
    /// writing its own reply, stay in the subagent's row: the agent's reply
    /// streams on undisturbed. Its report is the row's output, and its call's
    /// beat says it finished: what woke the agent takes no line of its own.
    #[test]
    fn a_background_subagent_works_on_after_its_turn() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = BACKGROUND.lines().collect();
        let end = lines.iter().position(|line| line.starts_with(r#"{"type":"result""#)).expect("first result") + 1;
        let blocks = replay(&host, &cap, &lines[..end], Vec::new());
        let (call, steps, state, output, background) = subagent(&blocks);
        assert_eq!(call.status, ToolStatus::Completed, "the call returned at once");
        assert_eq!(state, Some(SubagentState::Running));
        assert_eq!(background, Some(true));
        assert_eq!(output, None, "the launch notice is not a report");
        assert_eq!(said(&steps, crew_protocol::BlockRole::Assistant), vec!["I'll read both files for you.".to_string()]);
        assert_eq!(
            said(&blocks, crew_protocol::BlockRole::Assistant),
            vec!["Launching an Explore agent to read both files.".to_string(), "Agent running in the background.".to_string()]
        );

        let blocks = replay(&host, &cap, &lines[end..], blocks);
        let (_, steps, state, output, _) = subagent(&blocks);
        assert_eq!(state, Some(SubagentState::Done));
        assert_eq!(step_paths(&steps), vec![("a.txt".into(), ToolStatus::Completed), ("b.txt".into(), ToolStatus::Completed)]);
        assert_eq!(said(&steps, crew_protocol::BlockRole::Assistant).len(), 2);
        assert!(output.is_some_and(|report| report.contains("beta")));
        let notes = said(&blocks, crew_protocol::BlockRole::System);
        assert!(notes.is_empty(), "the call's beat says it finished: {notes:?}");
        let replies = said(&blocks, crew_protocol::BlockRole::Assistant);
        assert_eq!(replies.last().map(String::as_str), Some("The files contain \"alpha\" and \"beta\" respectively."));
        assert!(!replies.iter().any(|reply| reply.contains("I've read both files")), "{replies:?}");
    }

    /// The subagent's words are steps of its call beside its tools, and the
    /// board has what it used and ran on once it is over: the live figure
    /// replaced by the exact one, the model the CLI resolved, the window the
    /// turn's result names for it.
    #[test]
    fn a_forwarded_subagent_has_its_words_among_the_steps_and_an_entry_with_what_it_used() {
        use crew_protocol::{BackgroundKind, BackgroundState, BlockRole};
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = FORWARDED.lines().collect();
        let blocks = replay(&host, &cap, &lines, Vec::new());
        let (call, steps, state, output, background) = subagent(&blocks);
        assert_eq!((call.status, state, background), (ToolStatus::Completed, Some(SubagentState::Done), None));
        assert!(output.is_some_and(|report| report.ends_with("Done.") && !report.contains("[Subagent hand-back]")));
        let words: Vec<&str> =
            steps.iter().filter(|step| step.role == BlockRole::Assistant).map(|step| step.text.as_str()).collect();
        assert_eq!(words.len(), 2, "{steps:?}");
        assert!(words[0].starts_with("Glob isn't available in this session"), "{words:?}");
        assert!(steps.iter().any(|step| step.tool.as_ref().is_some_and(|tool| tool.name == "Bash")), "its tools are steps too");

        let list = host.background_list("s");
        assert_eq!(list.commands.len(), 1, "the agent's own tools are no entries: {list:?}");
        let row = &list.commands[0];
        assert_eq!((row.kind, row.state, row.foreground), (BackgroundKind::Subagent, BackgroundState::Completed, Some(true)));
        assert_eq!(
            (row.command.as_str(), row.tool_call_id.as_deref()),
            ("List markdown files", Some("toolu_014cr5Q3Xeq2gAaBzki7hzeE"))
        );
        assert_eq!((row.tokens, row.stoppable, row.activity.as_deref()), (Some(9561), Some(true), None));
        assert_eq!((row.model.as_deref(), row.window), (Some("claude-haiku-5-5"), Some(1_000_000)));
    }

    /// While it works the entry shows the tokens so far and the CLI's title
    /// for the step it is on.
    #[test]
    fn a_running_subagents_entry_follows_its_progress_lines() {
        use crew_protocol::BackgroundState;
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = FORWARDED.lines().collect();
        let mut seen = Vec::new();
        for line in &lines {
            host.handle_claude_line("s", line);
            let list = host.background_list("s");
            if let Some(row) = list.commands.first().filter(|row| row.state == BackgroundState::Running) {
                seen.push((row.tokens, row.activity.clone()));
            }
        }
        drop(cap);
        seen.dedup();
        assert_eq!(
            seen,
            vec![
                (None, None),
                (Some(8988), Some("Finding *.md".to_string())),
                (Some(9391), Some("Running List markdown files in the working directory".to_string())),
            ]
        );
    }

    /// `stop_task` on the subagent the turn waits on: the call's row says
    /// stopped, the entry keeps the tokens it had, and the Bash task the
    /// subagent itself had running is no entry of its own.
    #[test]
    fn a_stopped_foreground_subagent_is_stopped_on_its_call_and_its_entry() {
        use crew_protocol::BackgroundState;
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = STOPPED.lines().collect();
        let blocks = replay(&host, &cap, &lines, Vec::new());
        let (call, _, state, _, _) = subagent(&blocks);
        assert_eq!(
            (call.status, state),
            (ToolStatus::Failed, Some(SubagentState::Stopped)),
            "the model was told the call was rejected"
        );
        let list = host.background_list("s");
        assert_eq!(list.commands.len(), 1, "{list:?}");
        let row = &list.commands[0];
        assert_eq!(
            (row.state, row.tokens, row.activity.as_deref(), row.stop_note.as_deref()),
            (BackgroundState::Stopped, Some(9012), None, None)
        );
    }

    /// A subagent sent to the background goes on after the turn that started
    /// it, its progress lines still reaching its entry, and its notification
    /// says what it used in all; its call was answered at once with no figure.
    #[test]
    fn a_background_subagents_notification_says_what_it_used() {
        use crew_protocol::BackgroundState;
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = BACKGROUND_USAGE.lines().collect();
        let position =
            |needle: &str| lines.iter().position(|line| line.contains(needle)).unwrap_or_else(|| panic!("no {needle}"));
        let end = position(r#""type":"result""#) + 1;
        replay(&host, &cap, &lines[..end], Vec::new());
        let row = host.background_list("s").commands.remove(0);
        assert_eq!((row.state, row.foreground, row.stoppable, row.tokens), (BackgroundState::Running, None, Some(true), None));

        let progress = position(r#""subtype":"task_progress""#) + 1;
        replay(&host, &cap, &lines[end..progress], Vec::new());
        let row = host.background_list("s").commands.remove(0);
        assert_eq!(
            (row.state, row.tokens, row.activity.as_deref()),
            (BackgroundState::Running, Some(7812), Some("Reading README.md"))
        );

        replay(&host, &cap, &lines[progress..], Vec::new());
        let row = host.background_list("s").commands.remove(0);
        assert_eq!((row.state, row.tokens, row.activity.as_deref()), (BackgroundState::Completed, Some(8382), None));
    }

    /// A subagent can say a great deal; a step keeps only as much as any
    /// other (`STEP_TEXT_LIMIT`).
    #[test]
    fn a_subagents_long_words_are_clipped_to_the_step_limit() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = FORWARDED.lines().collect();
        let started = lines.iter().position(|line| line.contains(r#""subtype":"task_started""#)).expect("task_started") + 1;
        let long = json!({
            "type": "assistant", "parent_tool_use_id": "toolu_014cr5Q3Xeq2gAaBzki7hzeE", "agent_id": "a75a58f9327d18684",
            "message": { "model": "claude-haiku-5-5", "id": "msg_long", "role": "assistant",
                "content": [{ "type": "text", "text": "word ".repeat(5000) }] },
        })
        .to_string();
        let mut feed: Vec<&str> = lines[..started].to_vec();
        feed.push(&long);
        let blocks = replay(&host, &cap, &feed, Vec::new());
        let (_, steps, _, _, _) = subagent(&blocks);
        let said = steps.iter().find(|step| step.role == crew_protocol::BlockRole::Assistant).expect("its words");
        let kept = said.text.split("\n…").next().unwrap_or_default();
        assert_eq!(kept.len(), crew_protocol::STEP_TEXT_LIMIT);
        assert!(
            said.text.ends_with("more bytes") && said.text.starts_with("word word"),
            "{:?}",
            &said.text[said.text.len() - 40..]
        );
    }

    /// A `SendMessage` that resumes a subagent is a call to it of its own: it
    /// shows what it asked, takes the steps the subagent sends from then on
    /// (they still name the Agent call) and its report, and names the task,
    /// so the two read as one thread; the work-list entry runs again and ends.
    #[test]
    fn a_subagent_resumed_by_send_message_answers_on_the_call_that_resumed_it() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines: Vec<&str> = RESUMED.lines().collect();
        let blocks = replay(&host, &cap, &lines, Vec::new());
        let calls: Vec<_> = blocks
            .iter()
            .filter_map(|block| block.tool.clone())
            .filter_map(|tool| match tool.detail {
                Some(ToolDetail::Agent { prompt, output, state, steps, thread, .. }) => {
                    let steps: Vec<String> = steps.unwrap_or_default().into_iter().map(|step| step.text).collect();
                    Some((tool.name, prompt.unwrap_or_default(), output.unwrap_or_default(), state, steps, thread))
                }
                _ => None,
            })
            .collect();
        assert_eq!(calls.len(), 2, "{calls:?}");
        let (name, prompt, output, state, steps, _) = &calls[0];
        assert_eq!(name, "Agent");
        assert!(prompt.contains("Villa Nebulosa") && output.contains("Villa Nebulosa"), "{prompt} / {output}");
        assert_eq!(*state, Some(SubagentState::Done));
        assert!(steps.iter().all(|step| !step.contains("Cristalira")), "the first call keeps its own steps: {steps:?}");
        let (name, prompt, output, state, steps, thread) = &calls[1];
        assert_eq!(name, "SendMessage");
        assert!(prompt.contains("Cristalira") && output.contains("Cristalira"), "{prompt} / {output}");
        assert_eq!(*state, Some(SubagentState::Done));
        assert!(steps.iter().any(|step| step.contains("Cristalira")), "{steps:?}");
        assert_eq!(thread.as_deref(), Some("ab19f83e8d09a8136"));
        let notes = said(&blocks, crew_protocol::BlockRole::System);
        // The first call ran in the foreground, answered in its result; the
        // resumed one woke the agent, and its call's beat says it finished.
        assert!(notes.iter().all(|note| !note.contains("Describir ciudad inventada")), "{notes:?}");

        let list = host.background_list("s");
        assert_eq!(list.commands.len(), 1, "one entry for the one subagent");
        let row = &list.commands[0];
        assert_eq!(row.state, crew_protocol::BackgroundState::Completed);
        assert_eq!(row.tool_call_id.as_deref(), Some("toolu_01UTo4zVnLqTho3DtcBXFNBw"));
    }

    /// The lines of a subagent's task, as the call's state: a stop carries no
    /// usage and still ends it, and the Bash task the subagent itself runs
    /// names a call of its own, which is no subagent's.
    #[test]
    fn a_subagents_task_lines_are_its_calls_state_and_the_tasks_of_its_own_tools_are_not() {
        let mut subagents = Subagents::default();
        let rec = |value: Value| value.as_object().expect("record").clone();
        let call = |id: &str| {
            (id == "toolu_agent")
                .then(|| ("Agent".to_string(), rec(json!({ "description": "Run 40-second sleep", "subagent_type": "Explore" }))))
        };
        let started = rec(json!({ "type": "system", "subtype": "task_started", "task_id": "a1", "tool_use_id": "toolu_agent",
            "description": "Run 40-second sleep", "task_type": "local_agent", "is_backgrounded": false }));
        let Some(HarnessEvent::SubagentUpdated { call_id, state, .. }) = subagents.task(&started, call).pop() else {
            panic!("a subagent starts");
        };
        assert_eq!((call_id.as_str(), state), ("toolu_agent", Some(SubagentState::Running)));

        let nested = rec(json!({ "type": "system", "subtype": "task_started", "task_id": "b1", "owned_by_subagent": true,
            "tool_use_id": "toolu_bash", "description": "Sleep", "task_type": "local_bash", "parent_task_id": "a1" }));
        assert!(subagents.task(&nested, |_| Some(("Bash".to_string(), Map::new()))).is_empty());
        let nested_end =
            rec(json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "tool_use_id": "toolu_bash",
            "status": "stopped", "summary": "Sleep" }));
        assert!(subagents.task(&nested_end, call).is_empty(), "its tool's task ends no subagent");

        let stopped =
            rec(json!({ "type": "system", "subtype": "task_notification", "task_id": "a1", "tool_use_id": "toolu_agent",
            "status": "stopped", "summary": "Run 40-second sleep" }));
        let Some(HarnessEvent::SubagentUpdated { state, output, .. }) = subagents.task(&stopped, call).pop() else {
            panic!("a stop is an update");
        };
        assert_eq!((state, output.as_deref()), (Some(SubagentState::Stopped), Some("Run 40-second sleep")));
        assert_eq!(subagents.notice(&stopped).as_deref(), Some("Agent \"Run 40-second sleep\" was stopped"));
    }

    fn tool_details(lines: &[Value]) -> Vec<Option<ToolDetail>> {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        for line in lines {
            host.handle_claude_line("s", &line.to_string());
        }
        cap.take()
            .into_iter()
            .filter_map(|event| match event {
                HarnessEvent::ToolStarted { detail, .. } | HarnessEvent::ToolUpdated { detail, .. } => Some(detail),
                _ => None,
            })
            .collect()
    }

    /// The assistant frame of capture 2, with the tool swapped in.
    fn tool_use(name: &str, input: Value) -> Value {
        json!({
            "type": "assistant",
            "message": {
                "role": "assistant",
                "content": [{ "type": "tool_use", "id": CALL, "name": name, "input": input }]
            },
            "parent_tool_use_id": null,
            "session_id": "9cf6b7f7-b8ab-4de7-86da-b03fb297fcd7"
        })
    }

    fn tool_result(content: &str) -> Value {
        json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{ "tool_use_id": CALL, "type": "tool_result", "content": content, "is_error": false }]
            },
            "parent_tool_use_id": null,
            "session_id": "9cf6b7f7-b8ab-4de7-86da-b03fb297fcd7"
        })
    }

    #[test]
    fn a_screenshot_lands_on_its_row_as_a_file() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let mut result = tool_result("");
        result["message"]["content"][0]["content"] = json!([
            { "type": "text", "text": "Took a screenshot" },
            { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": crate::media::TEST_PNG } },
        ]);
        for line in [tool_use("mcp__crew__browser_screenshot", json!({ "tab": "browser:a" })), result] {
            host.handle_claude_line("s", &line.to_string());
        }
        let files: Vec<_> = cap
            .take()
            .into_iter()
            .filter_map(|event| match event {
                HarnessEvent::ToolFiles { call_id, files } if call_id == CALL => Some(files),
                _ => None,
            })
            .flatten()
            .collect();
        assert_eq!(files.len(), 1);
        assert!(std::path::Path::new(&files[0].path).exists());
    }

    /// Background work that finishes and wakes Claude leaves a note before
    /// what it says next, one for everything that finished together, as the
    /// history decoder writes it.
    #[test]
    fn a_wake_is_marked_before_the_reply() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let notified = |task: &str, summary: &str| {
            json!({ "type": "system", "subtype": "task_notification", "task_id": task, "status": "completed",
                    "output_file": "/tmp/out", "summary": summary, "session_id": "x" })
        };
        let said = json!({
            "type": "assistant",
            "message": { "role": "assistant", "content": [{ "type": "text", "text": "Both finished." }] },
            "parent_tool_use_id": null,
            "session_id": "x"
        });
        for line in [notified("a", "Agent \"Backend\" finished"), notified("b", "Agent \"UI\" finished"), said.clone(), said] {
            host.handle_claude_line("s", &line.to_string());
        }
        let events = cap.take();
        let notes: Vec<(usize, &String)> = events
            .iter()
            .enumerate()
            .filter_map(|(at, event)| match event {
                HarnessEvent::SessionNote { message, .. } => Some((at, message)),
                _ => None,
            })
            .collect();
        let first_said = events
            .iter()
            .position(|event| matches!(event, HarnessEvent::MessageDelta { .. } | HarnessEvent::MessageCompleted { .. }))
            .expect("the reply");
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].1, "Agent \"Backend\" finished, Agent \"UI\" finished");
        assert!(notes[0].0 < first_said);
    }

    /// The CLI reports in the agent's stream each long command a background
    /// subagent runs, as a foreground task of its own named by the command.
    /// Its end wakes nobody: what woke the agent is the subagent's report,
    /// which its call's beat already says.
    #[test]
    fn a_background_subagents_commands_say_nothing_of_what_woke_the_agent() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines = [
            json!({
                "type": "assistant",
                "message": { "role": "assistant", "content": [{ "type": "tool_use", "id": "toolu_a", "name": "Agent",
                    "input": { "description": "Echo work", "prompt": "Run them", "run_in_background": true } }] },
                "parent_tool_use_id": null, "session_id": "x"
            }),
            json!({ "type": "system", "subtype": "task_started", "task_id": "a1", "tool_use_id": "toolu_a",
                    "description": "Echo work", "task_type": "local_agent", "is_backgrounded": true, "session_id": "x" }),
            json!({ "type": "system", "subtype": "task_started", "task_id": "b1", "owned_by_subagent": true,
                    "tool_use_id": "toolu_bash", "description": "cd /tmp && echo one; sleep 20", "is_backgrounded": false,
                    "parent_task_id": "a1", "task_type": "local_bash", "session_id": "x" }),
            json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "tool_use_id": "toolu_bash",
                    "status": "completed", "output_file": "", "summary": "cd /tmp && echo one; sleep 20", "session_id": "x" }),
            json!({ "type": "system", "subtype": "task_updated", "task_id": "a1", "patch": { "status": "completed" }, "session_id": "x" }),
            json!({ "type": "system", "subtype": "task_notification", "task_id": "a1", "tool_use_id": "toolu_a",
                    "status": "completed", "output_file": "/tmp/out", "summary": "done", "session_id": "x" }),
            json!({
                "type": "assistant",
                "message": { "role": "assistant", "content": [{ "type": "text", "text": "It is done." }] },
                "parent_tool_use_id": null, "session_id": "x"
            }),
        ];
        for line in lines {
            host.handle_claude_line("s", &line.to_string());
        }
        let notes: Vec<String> = cap
            .take()
            .into_iter()
            .filter_map(|event| match event {
                HarnessEvent::SessionNote { message, .. } => Some(message),
                _ => None,
            })
            .collect();
        assert!(notes.is_empty(), "{notes:?}");
    }

    /// A shell sent to the background is drawn on its own row, which says how
    /// it ended: the model it wakes takes no line for it.
    #[test]
    fn a_finished_shell_on_its_row_wakes_the_model_without_a_line() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let lines = [
            json!({
                "type": "assistant",
                "message": { "role": "assistant", "content": [{ "type": "tool_use", "id": "toolu_b", "name": "Bash",
                    "input": { "command": "make", "description": "Build", "run_in_background": true } }] },
                "parent_tool_use_id": null, "session_id": "x"
            }),
            json!({ "type": "system", "subtype": "task_started", "task_id": "b1", "tool_use_id": "toolu_b",
                    "description": "Build", "task_type": "local_bash", "is_backgrounded": true, "session_id": "x" }),
            json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "tool_use_id": "toolu_b",
                    "status": "completed", "output_file": "/tmp/out",
                    "summary": "Background command \"Build\" completed (exit code 0)", "session_id": "x" }),
            json!({
                "type": "assistant",
                "message": { "role": "assistant", "content": [{ "type": "text", "text": "Built." }] },
                "parent_tool_use_id": null, "session_id": "x"
            }),
        ];
        for line in lines {
            host.handle_claude_line("s", &line.to_string());
        }
        assert_eq!(host.background_list("s").commands.len(), 1, "the shell has its row");
        let events = cap.take();
        assert!(events
            .iter()
            .any(|event| matches!(event, HarnessEvent::MessageDelta { .. } | HarnessEvent::MessageCompleted { .. })));
        assert!(!events.iter().any(|event| matches!(event, HarnessEvent::SessionNote { .. })), "{events:?}");
    }

    #[test]
    fn a_bash_call_carries_its_command() {
        assert_eq!(
            tool_details(&[tool_use("Bash", json!({ "command": CURL, "description": "Get HTTP status code" }))]),
            vec![Some(ToolDetail::Command {
                command: CURL.into(),
                description: Some("Get HTTP status code".into()),
                exit_code: None,
                output: None
            })]
        );
    }

    #[test]
    fn a_bash_result_puts_the_output_on_the_command() {
        let got = tool_details(&[tool_use("Bash", json!({ "command": CURL, "description": "Ask" })), tool_result("200")]);
        assert_eq!(
            got.last().cloned().flatten(),
            Some(ToolDetail::Command {
                command: CURL.into(),
                description: Some("Ask".into()),
                exit_code: None,
                output: Some("200".into())
            })
        );
    }

    #[test]
    fn a_read_carries_the_path_and_the_window() {
        let got = tool_details(&[
            tool_use("Read", json!({ "file_path": "/w/src/lib.rs", "offset": 40, "limit": 12 })),
            tool_result("    40→use std::fmt;"),
        ]);
        assert_eq!(
            got,
            vec![
                Some(ToolDetail::File { path: "/w/src/lib.rs".into(), line_start: Some(40), line_end: Some(51), preview: None }),
                Some(ToolDetail::File {
                    path: "/w/src/lib.rs".into(),
                    line_start: Some(40),
                    line_end: Some(51),
                    preview: Some("use std::fmt;".into()),
                }),
            ]
        );
    }

    #[test]
    fn an_edit_counts_the_lines_it_swaps() {
        let input = json!({
            "file_path": "/w/src/lib/sidebarPrefs.ts",
            "old_string": "  return prefs.hidden.includes(key);",
            "new_string": "  const set = hiddenSet(prefs);\n  return set.has(key);",
        });
        assert_eq!(
            tool_details(&[tool_use("Edit", input)]),
            vec![Some(ToolDetail::Edit {
                path: "/w/src/lib/sidebarPrefs.ts".into(),
                added: Some(2),
                removed: Some(1),
                hunks: Some(vec![EditHunk {
                    before: "  return prefs.hidden.includes(key);".into(),
                    after: "  const set = hiddenSet(prefs);\n  return set.has(key);".into(),
                }]),
            })]
        );
    }

    #[test]
    fn an_edit_result_leaves_the_edit_alone() {
        let input = json!({ "file_path": "/w/a.ts", "old_string": "a", "new_string": "b" });
        let got = tool_details(&[tool_use("Edit", input), tool_result("The file has been updated.")]);
        assert_eq!(got.last(), Some(&None));
    }

    /// REVIEW: the CLI is spawned with `--include-partial-messages`, so a tool
    /// call arrives as content_block_start (empty input) + input_json_delta.
    /// The delta is folded into `tools_by_index` only; `tools_by_id` — the map
    /// the tool_result reads — keeps the empty input it was opened with.
    #[test]
    fn review_a_streamed_bash_keeps_its_command_when_the_result_lands() {
        let start = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 1,
                "content_block": { "type": "tool_use", "id": CALL, "name": "Bash", "input": {} }
            },
            "session_id": "s"
        });
        let delta = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 1,
                "delta": { "type": "input_json_delta", "partial_json": "{\"command\":\"npm test\"}" }
            },
            "session_id": "s"
        });
        let got = tool_details(&[start, delta, tool_result("2 passing\n")]);
        assert_eq!(
            got.last().cloned().flatten(),
            Some(ToolDetail::Command {
                command: "npm test".into(),
                description: None,
                exit_code: None,
                output: Some("2 passing\n".into())
            }),
            "the streamed command was lost; the row fell back to raw output"
        );
    }

    /// REVIEW: the realistic CLI order — the deltas, then the whole `assistant`
    /// frame, then the result. `claude_assistant` skips a call it already saw,
    /// so the complete input never reaches `tools_by_id` either.
    #[test]
    fn review_the_assistant_frame_does_not_repair_the_streamed_input() {
        let start = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 1,
                "content_block": { "type": "tool_use", "id": CALL, "name": "Bash", "input": {} }
            },
            "session_id": "s"
        });
        let delta = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 1,
                "delta": { "type": "input_json_delta", "partial_json": "{\"command\":\"npm test\"}" }
            },
            "session_id": "s"
        });
        let got = tool_details(&[start, delta, tool_use("Bash", json!({ "command": "npm test" })), tool_result("2 passing\n")]);
        assert_eq!(
            got.last().cloned().flatten(),
            Some(ToolDetail::Command {
                command: "npm test".into(),
                description: None,
                exit_code: None,
                output: Some("2 passing\n".into())
            }),
            "the assistant frame did not restore the command"
        );
    }

    /// REVIEW: `ToolDetail::Edit` documents that absent counts mean "the
    /// provider did not say", which "is not the same as a write that changed
    /// nothing". A `Write` over an existing file has no `old_string`, so
    /// `removed` comes back `Some(0)` and the row claims "+N -0" for a full
    /// overwrite of a file that had content.
    #[test]
    fn review_a_write_does_not_claim_it_removed_nothing() {
        let input = json!({ "file_path": "/w/a.ts", "content": "one\ntwo\nthree" });
        assert_eq!(
            tool_detail("Write", input.as_object().unwrap()),
            Some(ToolDetail::Edit {
                path: "/w/a.ts".into(),
                added: Some(3),
                removed: None,
                hunks: Some(vec![EditHunk { before: String::new(), after: "one\ntwo\nthree".into() }]),
            })
        );
    }

    #[test]
    fn a_read_shows_the_file_without_the_line_numbers_it_came_with() {
        assert_eq!(without_line_numbers("1\t# ask\n2\t"), "# ask\n");
        assert_eq!(without_line_numbers("   9\tfn a() {}\n  10\t}"), "fn a() {}\n}");
        assert_eq!(without_line_numbers("12→const a = 1;"), "const a = 1;");
        // Not every line numbered: the file's own text.
        assert_eq!(without_line_numbers("1\tone\nplain"), "1\tone\nplain");
    }

    #[test]
    fn a_checklist_reads_as_its_items() {
        let input = json!({ "todos": [
            { "content": "Ship it", "status": "pending", "activeForm": "Shipping it" },
            { "content": "Test it", "status": "in_progress", "activeForm": "Testing it" },
            { "content": "Write it", "status": "completed", "activeForm": "Writing it" },
        ] });
        assert_eq!(
            tool_details(&[tool_use("TodoWrite", input)]),
            vec![Some(ToolDetail::Todo {
                items: vec![
                    TodoItem { text: "Ship it".into(), status: TodoStatus::Pending },
                    TodoItem { text: "Test it".into(), status: TodoStatus::InProgress },
                    TodoItem { text: "Write it".into(), status: TodoStatus::Completed },
                ]
            })]
        );
    }

    #[test]
    fn a_tool_with_nothing_to_show_stays_none() {
        assert_eq!(tool_details(&[tool_use("Skill", json!({ "skill": "simplify" }))]), vec![None]);
    }

    /// The row that read `[` because it showed the first line of a JSON result:
    /// an MCP call names its server and tool, and keeps its answer for the body.
    #[test]
    fn an_mcp_call_names_its_server_and_keeps_what_it_answered() {
        let got = tool_details(&[
            tool_use("mcp__chrome-devtools__take_snapshot", json!({ "verbose": true })),
            tool_result("[\n  {\"uid\": 1}\n]"),
        ]);
        assert_eq!(
            got.last().cloned().flatten(),
            Some(ToolDetail::Mcp {
                server: "chrome-devtools".into(),
                tool: "take_snapshot".into(),
                input: Some("{\n  \"verbose\": true\n}".into()),
                output: Some("[\n  {\"uid\": 1}\n]".into()),
            })
        );
        assert_eq!(tool_label("mcp__chrome-devtools__take_snapshot", &Map::new()), "chrome-devtools: take snapshot");
        assert_eq!(tool_label("mcp__claude_ai_Notion__notion-fetch", &Map::new()), "Notion: notion fetch");
        assert_eq!(tool_label("mcp__google_drive_crew__read_file", &Map::new()), "google drive: read file");
    }

    #[test]
    fn a_subagent_shows_what_it_was_asked_and_what_it_said() {
        let input = json!({ "description": "Find the parser", "subagent_type": "Explore", "prompt": "Where is it?" });
        let got = tool_details(&[tool_use("Task", input.clone()), tool_result("In src/parse.rs")]);
        assert_eq!(
            got.last().cloned().flatten(),
            Some(ToolDetail::Agent {
                description: "Find the parser".into(),
                agent_type: Some("Explore".into()),
                prompt: Some("Where is it?".into()),
                output: Some("In src/parse.rs".into()),
                background: None,
                state: None,
                activity: None,
                steps: None,
                thread: None,
            })
        );
        assert_eq!(tool_label("Task", input.as_object().unwrap()), "Find the parser");
    }

    #[test]
    fn a_multiedit_keeps_every_hunk_and_counts_them_all() {
        let input = json!({ "file_path": "/w/a.ts", "edits": [
            { "old_string": "a", "new_string": "b\nc" },
            { "old_string": "d\ne", "new_string": "f" },
        ] });
        assert_eq!(
            tool_detail("MultiEdit", input.as_object().unwrap()),
            Some(ToolDetail::Edit {
                path: "/w/a.ts".into(),
                added: Some(3),
                removed: Some(3),
                hunks: Some(vec![
                    EditHunk { before: "a".into(), after: "b\nc".into() },
                    EditHunk { before: "d\ne".into(), after: "f".into() },
                ]),
            })
        );
    }

    #[test]
    fn an_unrecognized_tool_falls_back_to_its_result_text() {
        let got = tool_details(&[tool_use("mcp__crew__list_agents", json!({})), tool_result("Ada, Grace")]);
        assert_eq!(got.last().cloned().flatten(), Some(ToolDetail::Output { text: "Ada, Grace".into() }));
    }

    #[test]
    fn searches_name_what_they_looked_for() {
        let grep = json!({ "pattern": "ToolDetail", "path": "crates" });
        assert_eq!(
            tool_detail("Grep", grep.as_object().unwrap()),
            Some(ToolDetail::Search { query: "ToolDetail".into(), matches: None, output: None })
        );
        let fetch = json!({ "url": "https://example.com", "prompt": "what is this" });
        assert_eq!(
            tool_detail("WebFetch", fetch.as_object().unwrap()),
            Some(ToolDetail::Fetch { url: "https://example.com".into(), title: None, output: None })
        );
    }

    fn ask() -> Value {
        json!({
            "type": "control_request",
            "request_id": "c909",
            "request": {
                "subtype": "can_use_tool",
                "tool_name": "AskUserQuestion",
                "input": {
                    "questions": [
                        {
                            "question": "Pick a color",
                            "header": "Color",
                            "options": [
                                { "label": "Red", "description": "Red" },
                                { "label": "Blue", "description": "Blue" }
                            ],
                            "multiSelect": false
                        },
                        {
                            "question": "Pick toppings",
                            "header": "Toppings",
                            "options": [{ "label": "Cheese", "description": "Cheese" }],
                            "multiSelect": true
                        }
                    ]
                },
                "tool_use_id": "toolu_1",
                "requires_user_interaction": true
            }
        })
    }

    #[test]
    fn parses_the_captured_request() {
        let rec = ask().as_object().cloned().unwrap();
        let control = parse_control_request(&rec).unwrap();
        assert_eq!(control.tool_name.as_deref(), Some("AskUserQuestion"));
        let questions = parse_questions(&control.input);
        assert_eq!(
            questions,
            vec![
                Question {
                    question: "Pick a color".into(),
                    header: "Color".into(),
                    multi_select: false,
                    options: vec![
                        QuestionOption { label: "Red".into(), description: None },
                        QuestionOption { label: "Blue".into(), description: None },
                    ],
                },
                Question {
                    question: "Pick toppings".into(),
                    header: "Toppings".into(),
                    multi_select: true,
                    options: vec![QuestionOption { label: "Cheese".into(), description: None }],
                },
            ]
        );
    }

    #[test]
    fn keeps_a_description_only_when_it_says_more_than_the_label() {
        let input = json!({
            "questions": [{ "question": "Q", "options": [{ "label": "A", "description": "Do the A thing" }] }]
        });
        let questions = parse_questions(input.as_object().unwrap());
        assert_eq!(questions[0].options[0], QuestionOption { label: "A".into(), description: Some("Do the A thing".into()) });
        assert_eq!(questions[0].header, "Q");
    }

    #[test]
    fn is_not_a_question_without_options() {
        assert!(parse_questions(json!({ "command": "ls" }).as_object().unwrap()).is_empty());
        assert!(parse_questions(json!({ "questions": [{ "question": "Q", "options": [] }] }).as_object().unwrap()).is_empty());
    }

    #[test]
    fn answers_by_echoing_the_input_plus_answers() {
        let input = ask()["request"]["input"].as_object().unwrap().clone();
        let mut answers = HashMap::new();
        answers.insert("Pick a color".into(), "Red".into());
        answers.insert("Pick toppings".into(), "Cheese, Olives".into());
        let allowed = to_question_result(&input, Some(&answers));
        assert_eq!(allowed["behavior"], "allow");
        assert_eq!(allowed["updatedInput"]["answers"]["Pick a color"], "Red");
        assert_eq!(to_question_result(&input, None)["behavior"], "deny");
    }

    #[test]
    fn allows_with_the_input_untouched() {
        let input = json!({ "command": "ls" });
        assert_eq!(
            to_permission_result(ApprovalDecision::Allow, input.as_object().unwrap(), &[]),
            json!({ "behavior": "allow", "updatedInput": { "command": "ls" } })
        );
    }

    /// Suggestions as 2.1.354 sends them.
    #[test]
    fn always_remembers_what_claude_suggests_for_the_session_alone() {
        let input = json!({ "command": "git push origin main" });
        let push = json!([{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "git push *" }],
            "behavior": "allow", "destination": "localSettings" }]);
        let rules = always_rules(push.as_array().unwrap(), "/w");
        let kept = json!([{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "git push *" }],
            "behavior": "allow", "destination": "session" }]);
        assert_eq!(Value::Array(rules.clone()), kept);
        assert_eq!(
            to_permission_result(ApprovalDecision::Always, input.as_object().unwrap(), &rules)["updatedPermissions"],
            kept
        );
        // A removal comes with a folder and a mode beside its rule: the rule is what was asked for.
        let rm = json!([
            { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "rm -rf dist" }], "behavior": "allow", "destination": "localSettings" },
            { "type": "addDirectories", "directories": ["/w"], "destination": "session" },
            { "type": "setMode", "mode": "acceptEdits", "destination": "session" }
        ]);
        let rules = always_rules(rm.as_array().unwrap(), "/w");
        assert_eq!(rules.len(), 1, "{rules:?}");
        assert_eq!(rules[0]["rules"], json!([{ "toolName": "Bash", "ruleContent": "rm -rf dist" }]));
    }

    #[test]
    fn always_on_an_edit_stays_under_its_folder_and_leaves_the_mode_alone() {
        let mode = json!({ "type": "setMode", "mode": "acceptEdits", "destination": "session" });
        let inside = always_rules(&[mode.clone()], "/w/");
        assert_eq!(
            Value::Array(inside),
            json!([{ "type": "addRules", "rules": [{ "toolName": "Edit", "ruleContent": "//w/**" }], "behavior": "allow", "destination": "session" }])
        );
        let outside =
            always_rules(&[mode.clone(), json!({ "type": "addDirectories", "directories": ["/tmp/x", "/private/tmp/x"] })], "/w");
        assert_eq!(
            outside[0]["rules"],
            json!([{ "toolName": "Edit", "ruleContent": "//tmp/x/**" }, { "toolName": "Edit", "ruleContent": "//private/tmp/x/**" }])
        );
        assert!(always_rules(&[mode], "").is_empty(), "no folder, no rule over everything");
    }

    #[test]
    fn what_always_would_allow_is_said_rule_by_rule() {
        let rules = json!([{ "type": "addRules", "behavior": "allow", "destination": "session", "rules": [
            { "toolName": "Bash", "ruleContent": "git push *" }, { "toolName": "Bash", "ruleContent": "rm -rf dist" },
            { "toolName": "Edit", "ruleContent": "//tmp/p/**" }, { "toolName": "WebFetch", "ruleContent": "domain:x.dev" },
            { "toolName": "Read", "ruleContent": "/src/**" }, { "toolName": "mcp__mail__send" } ] }]);
        let said = remembered(rules.as_array().unwrap()).expect("rules");
        assert_eq!(said.until, "session");
        let seen: Vec<_> =
            said.rules.iter().map(|rule| (rule.covers.as_str(), rule.value.as_deref(), rule.rule.as_str())).collect();
        assert_eq!(
            seen,
            [
                ("prefix", Some("git push"), "Bash(git push *)"),
                ("command", Some("rm -rf dist"), "Bash(rm -rf dist)"),
                ("folder", Some("/tmp/p"), "Edit(//tmp/p/**)"),
                ("domain", Some("x.dev"), "WebFetch(domain:x.dev)"),
                ("pattern", Some("/src/**"), "Read(/src/**)"),
                ("all", None, "mcp__mail__send"),
            ]
        );
        assert_eq!(remembered(&[]), None);
    }

    #[test]
    fn always_with_nothing_suggested_is_this_once() {
        let input = json!({ "command": "cd /tmp && touch x" });
        assert!(always_rules(&[], "/w").is_empty());
        let deny = json!({ "type": "addRules", "rules": [{ "toolName": "Bash" }], "behavior": "deny" });
        assert!(always_rules(&[deny], "/w").is_empty());
        assert_eq!(
            to_permission_result(ApprovalDecision::Always, input.as_object().unwrap(), &[]),
            json!({ "behavior": "allow", "updatedInput": { "command": "cd /tmp && touch x" } })
        );
    }

    #[test]
    fn a_message_to_another_bot_reads_as_the_message() {
        let details = tool_details(&[json!({
            "type": "assistant",
            "message": { "content": [{
                "type": "tool_use",
                "id": "toolu_1",
                "name": "mcp__crew__message_agent",
                "input": { "to": "Cuddles", "text": "the branch is green\nMR is up" }
            }] }
        })]);
        let Some(Some(ToolDetail::Message { to, text, .. })) = details.first() else {
            panic!("expected a message detail, got {details:?}");
        };
        assert_eq!(to, "Cuddles");
        assert!(text.starts_with("the branch is green"));
    }

    #[test]
    fn a_message_keeps_its_detail_when_the_result_lands() {
        // The result arrives without the input that started it, which is when
        // the row used to lose the message and show the receipt instead.
        assert_eq!(tool_result_detail("mcp__crew__message_agent", &Map::new(), "{\"delivered\": true}", false), None);
    }
}
