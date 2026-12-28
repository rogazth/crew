//! A run of a provider's CLI for one job outside any conversation: a prompt in,
//! a JSON answer out, no tools, nothing left behind. The overnight tidy-up of a
//! bot's memory (`dreaming`) asks this of Claude's cheap model and Codex's.
//!
//! `titles` is the precedent for Codex. For Claude it cannot be: it resumes a
//! conversation and sends a control request, which takes no prompt of its own and
//! answers no JSON. A Claude run here is `claude -p --output-format json`:
//!
//! - no tools, closed three ways: `--tools ""`, no MCP servers, and a
//!   `PreToolUse` hook that blocks every call. The last one is not redundant: a
//!   bot on full autonomy runs with `--dangerously-skip-permissions`, and this
//!   run never does, but the hook is the one that holds even if a flag is
//!   dropped. The one call the hook lets through is `StructuredOutput`, the tool
//!   `--json-schema` makes the CLI answer through: a hook that blocked it too
//!   left the run to retry it three times and end with an apology in `result`;
//! - no `CREW_TOKEN` or `CREW_SOCKET`: a token minted for this run would retire
//!   the live CLI's, and nothing here calls Crew;
//! - `--no-session-persistence`, so no conversation is written to the account's
//!   folder, and the user's settings, skills, plugins and auto memory are not read.
//!
//! Checked against `claude` 2.1.333 with haiku (2026-12-01):
//! - `--effort low` is accepted by haiku;
//! - the answer is one object on stdout with `is_error`, `result` (the JSON as
//!   text), `structured_output` (the same, as an object), `usage`,
//!   `total_cost_usd` and `modelUsage`;
//! - `permission_denials` lists a `StructuredOutput` call a hook blocked, and
//!   lists the Bash call the hook above blocked in a run with `--tools Bash
//!   --dangerously-skip-permissions`: the hook holds there too.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use crate::shell_path;
use crate::titles::{codex_isolated, codex_reply, settle};

/// How long a run gets before it is killed.
const TIMEOUT: Duration = Duration::from_secs(120);

/// What a run answered, and what it says it used.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub value: Value,
    /// Tokens and cost as the CLI reported them, for the trace and the history.
    pub usage: Option<Value>,
}

/// Blocks every tool call but the structured answer's own.
const CLAUDE_SETTINGS: &str = r#"{"autoMemoryEnabled":false,"hooks":{"PreToolUse":[{"matcher":"^(?!StructuredOutput$).*","hooks":[{"type":"command","command":"exit 2"}]}]}}"#;

/// Asks Claude's cheap model for a JSON answer to `prompt` under `system`.
/// `config` is the account's folder the bot runs on; `None` is the default.
pub fn claude_json(binary: &Path, config: Option<&Path>, system: &str, prompt: &str, schema: &Value) -> Result<Reply, String> {
    let dir = crate::paths::tmp("dreaming");
    std::fs::create_dir_all(&dir).map_err(|e| format!("claude: {e}"))?;
    let mut command = Command::new(binary);
    command
        .args(["-p", "--output-format", "json", "--model", crate::titles::CLAUDE_MODEL, "--effort", "low"])
        .args(["--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands"])
        .args(["--tools", ""])
        .args(["--settings", CLAUDE_SETTINGS])
        .args(["--system-prompt", system])
        .args(["--json-schema", &schema.to_string()])
        .env("PATH", shell_path::joined())
        .env("CLAUDE_CODE_ENTRYPOINT", crate::providers::claude::ENTRYPOINT)
        .current_dir(&dir);
    if let Some(config) = config {
        command.env(crate::agent_accounts::CLAUDE_ENV, config);
    }
    crate::child_env::scrub(&mut command);
    let (code, out, err) = run(command, prompt, "claude", TIMEOUT)?;
    let answer: Value = serde_json::from_str(out.trim()).map_err(|_| {
        let said = first_line(&err).or_else(|| first_line(&out)).unwrap_or_else(|| format!("exit {code}"));
        format!("claude: {said}")
    })?;
    claude_reply(&answer)
}

/// The answer a `claude -p --output-format json` run holds: its structured
/// output if it has one, else the text it ended with, which may be fenced.
pub(crate) fn claude_reply(answer: &Value) -> Result<Reply, String> {
    if answer.get("is_error").and_then(Value::as_bool).unwrap_or(false) {
        let said = answer.get("result").and_then(Value::as_str).and_then(first_line).unwrap_or_else(|| "it failed".into());
        return Err(format!("claude: {said}"));
    }
    // Only the counts: the CLI's `usage` also holds its cache tiers and speed.
    let used = |key: &str| answer.get("usage").and_then(|usage| usage.get(key)).cloned();
    let usage = Some(json!({
        "input_tokens": used("input_tokens"),
        "output_tokens": used("output_tokens"),
        "cache_read_input_tokens": used("cache_read_input_tokens"),
        "cache_creation_input_tokens": used("cache_creation_input_tokens"),
        "cost_usd": answer.get("total_cost_usd"),
    }));
    if let Some(value) = answer.get("structured_output").filter(|value| value.is_object()) {
        return Ok(Reply { value: value.clone(), usage });
    }
    let text = answer.get("result").and_then(Value::as_str).ok_or("claude: no answer")?;
    let value = serde_json::from_str(unfenced(text)).map_err(|_| "claude: the answer is not JSON".to_string())?;
    Ok(Reply { value, usage })
}

/// Asks Codex's cheapest model for a JSON answer to `prompt` under `system`.
pub fn codex_json(binary: &Path, system: &str, prompt: &str, schema: &Value) -> Result<Reply, String> {
    let dir = crate::paths::tmp("dreaming");
    let mut command = codex_isolated(binary, &dir, system)?;
    let file = dir.join("schema.json");
    std::fs::write(&file, schema.to_string()).map_err(|e| format!("codex: {e}"))?;
    command.arg("--output-schema").arg(&file);
    crate::child_env::scrub(&mut command);
    let (code, out, err) = run(command, prompt, "codex", TIMEOUT)?;
    let lines: Vec<String> = out.lines().map(str::to_string).collect();
    let text = codex_reply(&lines).ok_or_else(|| {
        let said = first_line(&err).unwrap_or_else(|| format!("exit {code}"));
        format!("codex: no answer ({said})")
    })?;
    let value = serde_json::from_str(unfenced(&text)).map_err(|_| "codex: the answer is not JSON".to_string())?;
    let usage = lines
        .iter()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|record| record.get("type").and_then(Value::as_str) == Some("turn.completed"))
        .and_then(|record| record.get("usage").cloned())
        .map(|usage| json!({ "usage": usage }));
    Ok(Reply { value, usage })
}

/// Runs `command` with `prompt` on its stdin, closed after; returns its exit
/// code and what it wrote to stdout and stderr. One that is still running after
/// `limit` is killed and fails.
fn run(mut command: Command, prompt: &str, who: &str, limit: Duration) -> Result<(i32, String, String), String> {
    let mut child =
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("{who}: {e}"))?;
    let (Some(mut stdin), Some(mut stdout), Some(mut stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        let _ = child.kill();
        return Err(format!("{who}: no pipes"));
    };
    // All three are served from their own threads: a prompt larger than the pipe, and an
    // answer larger than it, must not wait on each other.
    let prompt = prompt.to_string();
    let writer = thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let out = thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        text
    });
    let err = thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    if !settle(&mut child, limit) {
        return Err(format!("{who}: no answer in {} s", limit.as_secs()));
    }
    let _ = writer.join();
    let code = child.try_wait().ok().flatten().and_then(|status| status.code()).unwrap_or(-1);
    Ok((code, out.join().unwrap_or_default(), err.join().unwrap_or_default()))
}

fn first_line(text: &str) -> Option<String> {
    text.lines().map(str::trim).find(|line| !line.is_empty()).map(|line| line.chars().take(200).collect())
}

/// `text` without the code fence a model may put round JSON.
fn unfenced(text: &str) -> &str {
    let text = text.trim();
    let Some(inner) = text.strip_prefix("```") else { return text };
    let inner = inner.strip_prefix("json").unwrap_or(inner);
    inner.strip_suffix("```").unwrap_or(inner).trim()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A CLI that is a script: it writes its arguments, environment and stdin to
    /// `$DIR/seen.*` and then runs `body`.
    fn fake(body: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = crate::test_dir::root().join(format!("crew-oneshot-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("cli");
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{d}/seen.args'\nenv > '{d}/seen.env'\ncat > '{d}/seen.stdin'\n{body}\n",
                d = dir.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        (script, dir)
    }

    fn seen(dir: &Path, what: &str) -> String {
        std::fs::read_to_string(dir.join(format!("seen.{what}"))).unwrap_or_default()
    }

    fn schema() -> Value {
        crate::dreaming::schema()
    }

    #[test]
    fn the_claude_run_has_no_tools_no_token_and_never_skips_permissions() {
        let (cli, dir) = fake(r#"echo '{"is_error":false,"structured_output":{"operations":[]}}'"#);
        std::env::set_var("CREW_TOKEN", "from-the-daemon");
        std::env::set_var("CREW_SOCKET", "/tmp/daemon.sock");
        let reply =
            claude_json(&cli, Some(Path::new("/tmp/account")), "SYSTEM", &"long prompt ".repeat(10_000), &schema()).unwrap();
        std::env::remove_var("CREW_TOKEN");
        std::env::remove_var("CREW_SOCKET");
        assert_eq!(reply.value, json!({ "operations": [] }));

        let args = seen(&dir, "args");
        let args: Vec<&str> = args.lines().collect();
        let after = |flag: &str| args.iter().position(|arg| *arg == flag).map(|at| args[at + 1]);
        assert_eq!(after("--tools"), Some(""));
        assert_eq!(after("--model"), Some("haiku"));
        assert_eq!(after("--effort"), Some("low"));
        assert_eq!(after("--output-format"), Some("json"));
        assert_eq!(after("--system-prompt"), Some("SYSTEM"));
        assert_eq!(after("--setting-sources"), Some(""));
        for flag in ["-p", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands"] {
            assert!(args.contains(&flag), "{flag}");
        }
        assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("permission")), "{args:?}");
        let settings: Value = serde_json::from_str(after("--settings").unwrap()).unwrap();
        let hook = &settings["hooks"]["PreToolUse"][0];
        assert_eq!(hook["hooks"][0]["command"], "exit 2");
        // It blocks everything but the call the answer is made through.
        assert_eq!(hook["matcher"], "^(?!StructuredOutput$).*");
        assert_eq!(settings["autoMemoryEnabled"], false);
        let given: Value = serde_json::from_str(after("--json-schema").unwrap()).unwrap();
        assert_eq!(given, schema());

        let env = seen(&dir, "env");
        assert!(!env.contains("CREW_TOKEN") && !env.contains("CREW_SOCKET"), "{env}");
        assert!(env.contains("CLAUDE_CONFIG_DIR=/tmp/account"), "the account's folder");
        assert!(env.contains("CLAUDE_CODE_ENTRYPOINT=crew"));
        // The prompt went by stdin, all of it.
        assert_eq!(seen(&dir, "stdin").len(), "long prompt ".len() * 10_000);
    }

    #[test]
    fn claude_reads_the_structured_answer_or_the_text() {
        let structured = json!({ "is_error": false, "structured_output": { "operations": [1] }, "result": "{\"operations\":[]}", "total_cost_usd": 0.001, "usage": { "input_tokens": 2, "output_tokens": 310, "service_tier": "standard" } });
        let reply = claude_reply(&structured).unwrap();
        assert_eq!(reply.value, json!({ "operations": [1] }));
        let usage = reply.usage.unwrap();
        assert_eq!(
            (&usage["cost_usd"], &usage["input_tokens"], &usage["output_tokens"]),
            (&json!(0.001), &json!(2), &json!(310))
        );
        assert!(usage.get("service_tier").is_none());
        // Without it, the text, which may be fenced.
        for text in ["{\"operations\":[]}", "```json\n{\"operations\":[]}\n```", "```\n{\"operations\":[]}\n```"] {
            let reply = claude_reply(&json!({ "is_error": false, "result": text })).unwrap();
            assert_eq!(reply.value, json!({ "operations": [] }), "{text}");
        }
        assert!(claude_reply(&json!({ "is_error": false, "result": "I could not." })).unwrap_err().contains("not JSON"));
        assert!(claude_reply(&json!({ "is_error": false })).is_err());
    }

    #[test]
    fn a_claude_error_is_a_failure() {
        let (cli, _) = fake(r#"printf '%s\n' '{"is_error":true,"result":"Credit balance is too low\nmore"}'"#);
        let error = claude_json(&cli, None, "s", "p", &schema()).unwrap_err();
        assert_eq!(error, "claude: Credit balance is too low");
        // A CLI that wrote nothing on stdout says what it wrote on stderr.
        let (cli, _) = fake("echo 'Not logged in' >&2; exit 1");
        assert_eq!(claude_json(&cli, None, "s", "p", &schema()).unwrap_err(), "claude: Not logged in");
    }

    #[test]
    fn codex_gets_the_schema_and_answers_last() {
        let (cli, dir) = fake(
            r#"echo '{"type":"item.completed","item":{"type":"agent_message","text":"thinking"}}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"{\"operations\":[]}"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":2}}'"#,
        );
        let reply = codex_json(&cli, "SYSTEM", "the prompt", &schema()).unwrap();
        assert_eq!(reply.value, json!({ "operations": [] }));
        assert_eq!(reply.usage.unwrap()["usage"]["input_tokens"], 10);
        let args = seen(&dir, "args");
        assert!(args.contains("--output-schema"), "{args}");
        assert!(args.contains("--ephemeral") && args.contains("--ignore-user-config"), "{args}");
        assert!(!args.contains("the prompt"), "the prompt goes by stdin");
        assert_eq!(seen(&dir, "stdin"), "the prompt");
        let schema_file = args.lines().skip_while(|line| *line != "--output-schema").nth(1).unwrap().to_string();
        assert_eq!(serde_json::from_str::<Value>(&std::fs::read_to_string(schema_file).unwrap()).unwrap(), schema());
        let env = seen(&dir, "env");
        assert!(!env.contains("CREW_TOKEN"), "{env}");

        let (cli, _) = fake("echo 'plain words'");
        assert!(codex_json(&cli, "s", "p", &schema()).unwrap_err().starts_with("codex: no answer"));
        let (cli, _) = fake(r#"echo '{"type":"item.completed","item":{"type":"agent_message","text":"Sure."}}'"#);
        assert!(codex_json(&cli, "s", "p", &schema()).unwrap_err().contains("not JSON"));
    }

    #[test]
    fn a_run_that_hangs_is_killed() {
        let (cli, _) = fake("exec sleep 30");
        let started = std::time::Instant::now();
        let error = run(Command::new(&cli), "p", "claude", Duration::from_millis(300)).unwrap_err();
        assert_eq!(error, "claude: no answer in 0 s");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    /// Against the real `claude` on this machine: `cargo test -p crew-core --lib real_claude -- --ignored`.
    /// It costs a fraction of a cent.
    #[test]
    #[ignore = "runs the real claude"]
    fn real_claude_answers_the_schema() {
        let binary = shell_path::resolve("claude").expect("claude on PATH");
        let system = crate::prompts::dream_system("Lead");
        let prompt = crate::prompts::dream_message(
            "m1 (user) Never push to master.",
            "[#1 user] deja de mandarme tablas, con dos líneas basta\n[you] Hecho: dos líneas.",
        );
        let reply = claude_json(Path::new(&binary), None, &system, &prompt, &schema()).unwrap();
        println!("{reply:#?}");
        assert!(crate::dreaming::parse(&reply.value).is_ok());
    }
}
