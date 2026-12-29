use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum BlockRole {
    User,
    Assistant,
    Reasoning,
    Tool,
    Approval,
    Question,
    System,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum ToolStatus {
    Pending,
    Completed,
    Failed,
    Interrupted,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum ApprovalDecision {
    Allow,
    Always,
    Deny,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum ApprovalResolution {
    Allow,
    Always,
    Deny,
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum AttachedFileKind {
    Image,
    File,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct AttachedFile {
    pub name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<AttachedFileKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub size: Option<u64>,
}

/// Who wrote a message, when it was not the user. Bots address each other by
/// name; the id is what the UI opens when you click it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BotRef {
    pub id: String,
    pub name: String,
    /// Absent for a bot. `terminal` is a terminal session, which has no
    /// turns and so reads no reply; `user` is the person, from the `crew` CLI,
    /// who reads the reply in this chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<String>,
    /// The machine it is on, when that is another one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub machine: Option<String>,
}

impl BotRef {
    pub fn bot(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self { id: id.into(), name: name.into(), kind: None, machine: None }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct QuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub description: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Question {
    pub question: String,
    pub header: String,
    pub multi_select: bool,
    pub options: Vec<QuestionOption>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct TurnUsage {
    /// Everything the turn's requests read, the cache's share included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub input_tokens: Option<u64>,
    /// Of `input_tokens`, what the provider's cache served.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub cache_read_tokens: Option<u64>,
    /// Of `input_tokens`, what was written to the provider's cache.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub cache_write_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub output_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub cost_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub duration_ms: Option<u64>,
}

/// A session a Crew tool acted on, as the call and its answer name it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct CrewTarget {
    /// Its id, once the call or its answer gave one: absent for a
    /// `start_sessions` entry that failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub id: Option<String>,
    /// Its name; before the answer, what the call named it by.
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub provider: Option<String>,
    /// Why this one failed, for an entry of `start_sessions`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
}

/// How a letter reads in a transcript, from the mailbox letter's `kind`.
/// `started` is the first letter of a session its sender started: the prompt.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum LetterKind {
    Message,
    Report,
    Question,
    Approval,
    Started,
}

/// What a tool actually did, normalized across providers. A transcript line
/// reads the same whether it came from Claude's `Bash`, Codex's `exec_command`
/// or opencode's `bash`: the adapters translate into this, and the UI renders
/// one shape instead of four.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ToolDetail {
    /// A shell command. `exitCode` is absent while it runs.
    Command {
        command: String,
        /// What it is for, in the agent's words. Only a provider that asks for it (Claude, opencode) has one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        exit_code: Option<i32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
    },
    /// A file the agent read, with the window it looked at.
    File {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        line_start: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        line_end: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        preview: Option<String>,
    },
    /// A file the agent wrote. The counts are absent when the provider did not
    /// say — which is not the same as a write that changed nothing.
    Edit {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        added: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        removed: Option<u32>,
        /// The replacements as the call named them, when it named them and they
        /// fit: a write is one hunk with nothing before it. Absent when too big
        /// to keep, rather than kept in part: half a diff reads as a wrong one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        hunks: Option<Vec<EditHunk>>,
    },
    Search {
        query: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        matches: Option<u32>,
        /// What came back: the files, the lines, the results.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
    },
    Fetch {
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
    },
    /// One of Crew's own tools that writes to somebody: `send_message`, or
    /// `start_session` (whose prompt is the new session's first letter). What
    /// the call answered fills in the rest, once it answers.
    Message {
        /// Whom the call named: an id, a name, or for `start_session` the
        /// name it asked for.
        to: String,
        text: String,
        /// The letter the call made. The receiver's block carries the same
        /// id, and `thread_messages` lists it under it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        letter_id: Option<String>,
        /// The session it reached, by id.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        to_id: Option<String>,
        /// That session's name when it was reached.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        to_name: Option<String>,
        /// The machine that session is on, when it is another one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        machine: Option<String>,
        /// `start` (a session the caller owns) or `handoff` (one handed to
        /// the user) for `start_session`; absent for a message.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        what: Option<String>,
        /// How it went over: `started`, `queued`, `steered`, `answered`, or
        /// `waiting` for another machine.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        delivery: Option<String>,
        /// Why Crew refused it: no letter was made.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        error: Option<String>,
        /// What a `delegate` that waited got back: the subagent's report. Its
        /// letter went back in the call's answer, so no report letter lands.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        report: Option<String>,
    },
    /// One of Crew's own tools that acts on sessions without writing a letter:
    /// `start_sessions`, `interrupt_session`, `read_session`, `list_peers`,
    /// `stop_session`, `update_session`. The call fills in `verb`, `targets`
    /// and `text`; its answer adds the ids, the counts and the note.
    Crew {
        /// The tool, without its prefix: `start_sessions`, `interrupt_session`,
        /// `read_session`, `list_peers`, `stop_session` or `update_session`.
        verb: String,
        /// Whom it acted on, one per entry for `start_sessions`. Empty for
        /// `list_peers`.
        targets: Vec<CrewTarget>,
        /// What it carried: the redirect of `interrupt_session`, the new name
        /// of an `update_session` rename.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        text: Option<String>,
        /// How many: sessions started, messages read, peers listed, subagents
        /// stopped with the session, subagents deleted with it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        count: Option<u32>,
        /// What the verb adds in words: `list_peers`' counts per type
        /// (`3 sessions, 1 subagent, 3 bots`), `rename` or `delete` for
        /// `update_session`, `idle` for an `interrupt_session` that found
        /// nothing running.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        note: Option<String>,
    },
    /// The agent's checklist, whole: every call restates all of it.
    Todo { items: Vec<TodoItem> },
    /// A subagent the agent handed part of the work to.
    Agent {
        description: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        agent_type: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        prompt: Option<String>,
        /// What it reported back.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
        /// It runs in the background: the call returned at once, and the
        /// subagent goes on after the turn that started it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        background: Option<bool>,
        /// Where it is, once the CLI said; absent, the call's own status
        /// stands for it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        state: Option<SubagentState>,
        /// What it is on now, in the CLI's words ("Reading a.txt").
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        activity: Option<String>,
        /// Its own work, as blocks of the same shapes as the transcript's:
        /// its calls and what it wrote between them. Filled by
        /// `subagent.event`, never by the call's own updates.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        steps: Option<Vec<Block>>,
        /// The agent's own session, when the CLI names it (opencode): a call
        /// that continues one names the same session as the call before it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        thread: Option<String>,
    },
    /// A tool from an MCP server. `input` is the arguments as JSON.
    Mcp {
        server: String,
        tool: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        input: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
    },
    /// A plan the agent proposed, in markdown.
    Plan { text: String },
    /// Anything else: the result text, clipped.
    Output { text: String },
}

/// Where a subagent is. A background one outlives the call that started it,
/// so the call's status cannot say.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum SubagentState {
    Running,
    Done,
    Failed,
    Stopped,
}

/// How much of each field a subagent's step keeps: a long run has many,
/// and they all live in the one row of the call that started it.
pub const STEP_TEXT_LIMIT: usize = 4 * 1024;

/// One replacement in a file: `before` became `after`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct EditHunk {
    pub before: String,
    pub after: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum TodoStatus {
    Pending,
    InProgress,
    Completed,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[ts(export, export_to = "../../../src/lib/protocol.ts")]
pub struct TodoItem {
    pub text: String,
    pub status: TodoStatus,
}

/// How much of a diff a tool line keeps, before and after together. A diff
/// is kept whole or not at all.
pub const EDIT_TEXT_LIMIT: usize = 16 * 1024;

/// Hunks that fit, or none: the row still shows the path and the counts.
pub fn edit_hunks(hunks: Vec<EditHunk>) -> Option<Vec<EditHunk>> {
    fits(&hunks, EDIT_TEXT_LIMIT).then_some(hunks)
}

fn fits(hunks: &[EditHunk], limit: usize) -> bool {
    let size: usize = hunks.iter().map(|hunk| hunk.before.len() + hunk.after.len()).sum();
    !hunks.is_empty() && size <= limit
}

/// Transcripts are persisted, indexed and shipped over the websocket on every
/// reconnect, so a tool line keeps a readable excerpt, never the whole output.
/// Enough for a test run's failures or a file's first few hundred lines; the
/// row folds anything long behind a line count.
pub const TOOL_TEXT_LIMIT: usize = 16 * 1024;

/// Clip on a char boundary and say how much was dropped, so the UI never has to
/// guess whether it is looking at everything.
pub fn clip(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_string();
    }
    let mut end = limit;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let dropped = text.len() - end;
    format!("{}\n… {dropped} more bytes", &text[..end])
}

/// A subagent's step as it is kept: its text and its call's detail to
/// `STEP_TEXT_LIMIT`.
pub fn clipped_step(mut step: Block) -> Block {
    step.text = clip(&step.text, STEP_TEXT_LIMIT);
    if let Some(tool) = step.tool.as_mut() {
        tool.detail = tool.detail.take().map(|detail| detail.clipped_to(STEP_TEXT_LIMIT));
    }
    step
}

impl ToolDetail {
    /// Every detail that carries provider output goes through here before it is
    /// stored.
    pub fn clipped(self) -> Self {
        self.clipped_to(TOOL_TEXT_LIMIT)
    }

    /// `clipped`, to a limit of its own: a subagent's steps keep less.
    pub fn clipped_to(self, limit: usize) -> Self {
        match self {
            ToolDetail::Command { command, description, exit_code, output } => ToolDetail::Command {
                command: clip(&command, limit),
                description: description.map(|text| clip(&text, 512.min(limit))),
                exit_code,
                output: output.map(|text| clip(&text, limit)),
            },
            ToolDetail::File { path, line_start, line_end, preview } => {
                ToolDetail::File { path, line_start, line_end, preview: preview.map(|text| clip(&text, limit)) }
            }
            ToolDetail::Edit { path, added, removed, hunks } => {
                ToolDetail::Edit { path, added, removed, hunks: hunks.filter(|hunks| fits(hunks, limit.min(EDIT_TEXT_LIMIT))) }
            }
            ToolDetail::Search { query, matches, output } => {
                ToolDetail::Search { query, matches, output: output.map(|text| clip(&text, limit)) }
            }
            ToolDetail::Fetch { url, title, output } => {
                ToolDetail::Fetch { url, title, output: output.map(|text| clip(&text, limit)) }
            }
            ToolDetail::Message { to, text, letter_id, to_id, to_name, machine, what, delivery, error, report } => {
                ToolDetail::Message {
                    to,
                    text: clip(&text, limit),
                    letter_id,
                    to_id,
                    to_name,
                    machine,
                    what,
                    delivery,
                    error: error.map(|text| clip(&text, limit)),
                    report: report.map(|text| clip(&text, limit)),
                }
            }
            ToolDetail::Crew { verb, targets, text, count, note } => {
                ToolDetail::Crew { verb, targets, text: text.map(|text| clip(&text, limit)), count, note }
            }
            ToolDetail::Todo { items } => ToolDetail::Todo {
                items: items
                    .into_iter()
                    .map(|item| TodoItem { text: clip(&item.text, 512.min(limit)), status: item.status })
                    .collect(),
            },
            ToolDetail::Agent { description, agent_type, prompt, output, background, state, activity, steps, thread } => {
                ToolDetail::Agent {
                    description,
                    agent_type,
                    prompt: prompt.map(|text| clip(&text, limit)),
                    output: output.map(|text| clip(&text, limit)),
                    background,
                    state,
                    activity,
                    steps: steps.map(|steps| steps.into_iter().map(clipped_step).collect()),
                    thread,
                }
            }
            ToolDetail::Mcp { server, tool, input, output } => ToolDetail::Mcp {
                server,
                tool,
                input: input.map(|text| clip(&text, limit)),
                output: output.map(|text| clip(&text, limit)),
            },
            ToolDetail::Plan { text } => ToolDetail::Plan { text: clip(&text, limit) },
            ToolDetail::Output { text } => ToolDetail::Output { text: clip(&text, limit) },
        }
    }

    /// The one line a collapsed row shows. Never the output.
    pub fn summary(&self) -> String {
        match self {
            ToolDetail::Command { command, .. } => command.lines().next().unwrap_or("").to_string(),
            ToolDetail::File { path, .. } => path.clone(),
            ToolDetail::Edit { path, .. } => path.clone(),
            ToolDetail::Search { query, .. } => query.clone(),
            ToolDetail::Fetch { url, .. } => url.clone(),
            ToolDetail::Message { to, .. } => to.clone(),
            ToolDetail::Crew { verb, targets, .. } => match targets.as_slice() {
                [] => verb.replace('_', " "),
                names => names.iter().map(|target| target.name.as_str()).collect::<Vec<_>>().join(", "),
            },
            ToolDetail::Todo { items } => {
                let done = items.iter().filter(|item| item.status == TodoStatus::Completed).count();
                format!("{done}/{} done", items.len())
            }
            ToolDetail::Agent { description, .. } => description.clone(),
            ToolDetail::Mcp { server, tool, .. } => format!("{server}: {tool}"),
            ToolDetail::Plan { text } => text.lines().find(|line| !line.trim().is_empty()).unwrap_or("").to_string(),
            ToolDetail::Output { text } => text.lines().next().unwrap_or("").to_string(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BlockTool {
    pub call_id: String,
    pub name: String,
    pub title: String,
    pub status: ToolStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub detail: Option<ToolDetail>,
    /// How long it took, once it ended while the daemon watched. Absent on an older block.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub duration_ms: Option<i64>,
}

/// What answering "Always" would allow, as the provider will keep it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ApprovalRemember {
    /// `session`: until this session ends. `project`: saved for the project, for good.
    #[ts(type = "\"session\" | \"project\"")]
    pub until: String,
    pub rules: Vec<RememberRule>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct RememberRule {
    /// The tool as the provider names it (`Bash`, `Edit`, `shell`, `edit`, `network`).
    pub tool: String,
    /// How much of it: every use (`all`), anything under a folder, one file, exactly one command, any
    /// command starting with some words (`prefix`), a web domain, or a pattern of the provider's own.
    #[ts(type = "\"all\" | \"folder\" | \"file\" | \"command\" | \"prefix\" | \"domain\" | \"pattern\"")]
    pub covers: String,
    /// The folder, file, command, prefix, domain or pattern. Absent for `all`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub value: Option<String>,
    /// The folder a command is allowed in, when only there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cwd: Option<String>,
    /// The rule as the provider is given it or will save it.
    pub rule: String,
}

impl RememberRule {
    pub fn new(tool: &str, covers: &str, value: Option<&str>, rule: &str) -> Self {
        Self { tool: tool.into(), covers: covers.into(), value: value.map(str::to_string), cwd: None, rule: rule.into() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BlockApproval {
    #[ts(type = "number")]
    pub request_id: u64,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Record<string, unknown>")]
    pub input: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub decided: Option<ApprovalDecision>,
    /// `false` when there is no rule to remember, so the card offers no "Always allow".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub always: Option<bool>,
    /// What "Always" would allow; absent when that is not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub remember: Option<ApprovalRemember>,
    /// The subagent it is for: the chat at its top asks the user, on a card in
    /// that chat. It outlives the chat's turn, and is answered once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub subagent: Option<SubagentRef>,
}

/// A subagent, by the id that opens its conversation.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct SubagentRef {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BlockQuestion {
    #[ts(type = "number")]
    pub request_id: u64,
    pub questions: Vec<Question>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub answers: Option<HashMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dismissed: Option<bool>,
}

/// What a system line is for, set by whoever writes it. A block without one is
/// an older line, and readers fall back to comparing its words.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "lowercase")]
pub enum NoteKind {
    /// Something failed and the person should see it.
    Error,
    /// One quiet line worth reading: said in the window, to a model that reads the session, and in search.
    Note,
    /// Kept because a position or a later reader needs the block, but never said: not drawn, not read to a
    /// model, not searched. A reader that leaves one out moves its `usage` to the block before.
    Quiet,
}

/// What a change an agent asked for, and waits on the user to confirm, is about.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum ConfirmKind {
    /// The agent's own description.
    Description,
    /// An entry of the agent's memory.
    Memory,
    /// The workspace's description, for everyone who works in it.
    WorkspaceDescription,
    /// A rule of the workspace's, for everyone who works in it.
    WorkspaceRules,
    /// The workspace's icon.
    WorkspaceIcon,
}

/// Where a confirmation stands. Only `pending` waits; the rest are how it ended.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub enum ConfirmState {
    Pending,
    /// The user confirmed and the change was made.
    Applied,
    /// The user turned it down.
    Declined,
    /// The user confirmed, but what it changes was not what the agent saw: nothing was touched.
    Stale,
    /// The agent asked again for the same thing; the newer request is the one that waits.
    Replaced,
}

/// A card in the chat: a change the agent asks the user to confirm. The
/// block's `text` is what a model that reads the session sees; the window
/// draws its own copy from these fields.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct BlockConfirm {
    pub id: String,
    pub kind: ConfirmKind,
    /// `set`, `add`, `edit` or `remove`; for an icon, where it comes from: `auto`, `repo`, `upload` or `initials`.
    pub action: String,
    /// The entry an `edit` or `remove` is about, as the agent names it ("m3").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub target: Option<String>,
    /// The text the agent proposes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub body: Option<String>,
    /// The text it would replace, as it was when the agent asked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub before: Option<String>,
    /// Where the proposed icon is, a copy kept while the card waits. None when it would show the initials.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub image: Option<String>,
    pub state: ConfirmState,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct Block {
    pub id: String,
    pub role: BlockRole,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub streaming: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub files: Option<Vec<AttachedFile>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tool: Option<BlockTool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub approval: Option<BlockApproval>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub question: Option<BlockQuestion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub usage: Option<TurnUsage>,
    /// Set when another bot wrote this line instead of the user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from_bot: Option<BotRef>,
    /// The letter this block shows, in the mailbox: on a user block a letter
    /// handed over; on a system line a session this one started or handed
    /// off ("Started session …"), or the user writing to its child ("You
    /// wrote to …"). The sender's tool row carries the same id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub letter_id: Option<String>,
    /// What kind of letter `from_bot` wrote, from the mailbox letter's kind.
    /// Absent on a block that is not a bot's letter.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub letter_kind: Option<LetterKind>,
    /// What a `system` line is for. Absent on any other role, and on a line
    /// written before it existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<NoteKind>,
    /// Set on the `system` line that is a confirmation card: a change the
    /// agent asked for, waiting on the user or settled. A line that is not a
    /// card has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub confirm: Option<BlockConfirm>,
    /// An assistant block a bot sent to the user in the middle of its turn, with
    /// `send_message` to `user`: a message of its own, not the turn's answer. The
    /// chat draws it where it came, and the quiet marker never hides it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sent: Option<bool>,
    /// The choices drawn under a message the bot sent the user (`send_message` with `options`): one click answers
    /// with a label. They are open while no message of the user's comes after the block.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub choices: Option<Vec<QuestionOption>>,
}

/// How full a session's context window is, as its CLI last reported it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", rename_all = "camelCase")]
pub struct ContextReading {
    #[ts(type = "number")]
    pub used: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub auto_compact_at: Option<u64>,
    /// The conversation was compacted since `used` was counted, and the CLI
    /// says nothing of its size until its next answer (opencode): the count is
    /// the one from before, kept for the window, not what the session holds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub stale: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(tag = "type")]
#[ts(export, export_to = "../../../src/lib/protocol.ts", tag = "type")]
pub enum HarnessEvent {
    #[serde(rename = "session.started")]
    #[ts(rename = "session.started")]
    SessionStarted {},
    #[serde(rename = "session.ended")]
    #[ts(rename = "session.ended")]
    SessionEnded {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number | null")]
        code: Option<i32>,
    },
    #[serde(rename = "session.error")]
    #[ts(rename = "session.error")]
    SessionError {
        message: String,
        /// `error` unless said otherwise: an interruption the person asked for is `quiet`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        kind: Option<NoteKind>,
    },
    #[serde(rename = "session.note")]
    #[ts(rename = "session.note")]
    SessionNote {
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        kind: Option<NoteKind>,
    },
    #[serde(rename = "user.message")]
    #[ts(rename = "user.message")]
    UserMessage {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        files: Option<Vec<AttachedFile>>,
        // Named as the block is: one spelling on the wire, so a reducer that
        // reads it off the event cannot miss it.
        #[serde(default, rename = "fromBot", skip_serializing_if = "Option::is_none")]
        #[ts(optional, rename = "fromBot")]
        from_bot: Option<BotRef>,
        #[serde(default, rename = "letterId", skip_serializing_if = "Option::is_none")]
        #[ts(optional, rename = "letterId")]
        letter_id: Option<String>,
        #[serde(default, rename = "letterKind", skip_serializing_if = "Option::is_none")]
        #[ts(optional, rename = "letterKind")]
        letter_kind: Option<LetterKind>,
    },
    #[serde(rename = "system.message")]
    #[ts(rename = "system.message")]
    SystemMessage {
        text: String,
        #[serde(default, rename = "letterId", skip_serializing_if = "Option::is_none")]
        #[ts(optional, rename = "letterId")]
        letter_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        kind: Option<NoteKind>,
        /// The line is a confirmation card. A window that does not know the
        /// field draws it as the note its `text` is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        confirm: Option<BlockConfirm>,
    },
    /// A confirmation card was settled: its state and the line a model reads change.
    #[serde(rename = "confirm.resolved")]
    #[ts(rename = "confirm.resolved")]
    ConfirmResolved {
        #[serde(rename = "confirmId")]
        #[ts(rename = "confirmId")]
        confirm_id: String,
        state: ConfirmState,
        text: String,
    },
    #[serde(rename = "session.providerBound")]
    #[ts(rename = "session.providerBound")]
    SessionProviderBound {
        #[serde(rename = "providerSessionId")]
        provider_session_id: String,
    },
    #[serde(rename = "message.delta")]
    #[ts(rename = "message.delta")]
    MessageDelta { text: String },
    #[serde(rename = "message.completed")]
    #[ts(rename = "message.completed")]
    MessageCompleted {},
    /// A bot wrote to the user mid-turn (`send_message` to `user`): a whole
    /// assistant message of its own, which the turn's answer does not replace.
    /// Only the daemon emits it.
    #[serde(rename = "message.sent")]
    #[ts(rename = "message.sent")]
    MessageSent {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        choices: Option<Vec<QuestionOption>>,
        /// What it sent with it, copied into Crew's keeping when it was sent
        /// (`send_message`'s `files`, from a bot or a session): the chat opens them after
        /// the file they came from is gone.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        files: Option<Vec<AttachedFile>>,
    },
    #[serde(rename = "reasoning.delta")]
    #[ts(rename = "reasoning.delta")]
    ReasoningDelta { text: String },
    /// The bot's reply to the turn now ending is exactly the quiet marker
    /// (`NO_REPLY`): it stays in the transcript, hidden, and is no reply to
    /// anyone. Only the daemon emits it, when it closes a bot's turn.
    #[serde(rename = "reply.quiet")]
    #[ts(rename = "reply.quiet")]
    ReplyQuiet {},
    #[serde(rename = "turn.completed")]
    #[ts(rename = "turn.completed")]
    TurnCompleted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        usage: Option<TurnUsage>,
    },
    #[serde(rename = "tool.started")]
    #[ts(rename = "tool.started")]
    ToolStarted {
        #[serde(rename = "callId")]
        call_id: String,
        name: String,
        title: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        detail: Option<ToolDetail>,
    },
    #[serde(rename = "tool.updated")]
    #[ts(rename = "tool.updated")]
    ToolUpdated {
        #[serde(rename = "callId")]
        call_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        status: Option<ToolStatus>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        detail: Option<ToolDetail>,
    },
    /// What a call has to look at: the screenshots and images it brought
    /// back, or the files it put in front of the user. Named by path, on disk:
    /// the bytes never ride in a block. Added to the row's own, never in
    /// their place.
    #[serde(rename = "tool.files")]
    #[ts(rename = "tool.files")]
    ToolFiles {
        #[serde(rename = "callId")]
        call_id: String,
        files: Vec<AttachedFile>,
    },
    /// Something a subagent did, nested under the call that started it: its
    /// own text and calls, applied to that call's `steps` as the transcript
    /// applies the agent's. Never a block of the transcript itself, so a
    /// subagent's words never read as the agent's reply.
    #[serde(rename = "subagent.event")]
    #[ts(rename = "subagent.event")]
    SubagentEvent {
        #[serde(rename = "callId")]
        call_id: String,
        event: Box<HarnessEvent>,
    },
    /// Where a subagent is, and what it is on, as the CLI reports it.
    #[serde(rename = "subagent.updated")]
    #[ts(rename = "subagent.updated")]
    SubagentUpdated {
        #[serde(rename = "callId")]
        call_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        state: Option<SubagentState>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        activity: Option<String>,
        /// Its report, when it came this way rather than as the call's result.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        output: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        background: Option<bool>,
    },
    #[serde(rename = "approval.requested")]
    #[ts(rename = "approval.requested")]
    ApprovalRequested {
        #[serde(rename = "requestId")]
        #[ts(type = "number")]
        request_id: u64,
        name: String,
        title: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "Record<string, unknown>")]
        input: Option<Value>,
        /// `false` when there is no rule to remember, so the card offers no "Always allow".
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        always: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        remember: Option<ApprovalRemember>,
        /// See `BlockApproval`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        subagent: Option<SubagentRef>,
    },
    #[serde(rename = "approval.resolved")]
    #[ts(rename = "approval.resolved")]
    ApprovalResolved {
        #[serde(rename = "requestId")]
        #[ts(type = "number")]
        request_id: u64,
        decision: ApprovalResolution,
    },
    #[serde(rename = "question.requested")]
    #[ts(rename = "question.requested")]
    QuestionRequested {
        #[serde(rename = "requestId")]
        #[ts(type = "number")]
        request_id: u64,
        questions: Vec<Question>,
    },
    #[serde(rename = "question.resolved")]
    #[ts(rename = "question.resolved")]
    QuestionResolved {
        #[serde(rename = "requestId")]
        #[ts(type = "number")]
        request_id: u64,
        answers: Option<HashMap<String, String>>,
    },
    /// How full the agent's context window is, live. Kept apart from a turn's
    /// usage, which is billing: the newest reading replaces the last, and a
    /// reading without a window keeps the last window. `used` counts input,
    /// cache and output.
    #[serde(rename = "context.updated")]
    #[ts(rename = "context.updated")]
    ContextUpdated {
        #[ts(type = "number")]
        used: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        window: Option<u64>,
        #[serde(default, rename = "autoCompactAt", skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number", rename = "autoCompactAt")]
        auto_compact_at: Option<u64>,
        /// See [`ContextReading::stale`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        stale: Option<bool>,
        /// Nothing of the last reading stands: the model changed, or the conversation is new. This one
        /// takes its place whole, and with nothing used and no window there is none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        reset: Option<bool>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_keeps_short_text_intact() {
        assert_eq!(clip("echo hi", TOOL_TEXT_LIMIT), "echo hi");
    }

    #[test]
    fn clip_never_splits_a_multibyte_char() {
        // A limit that lands mid-character: the cut walks back to the boundary
        // instead of panicking on a slice.
        let text = "áéíóú".repeat(4);
        let clipped = clip(&text, 5);
        assert!(text.starts_with(clipped.split('\n').next().unwrap()));
        assert!(clipped.contains("more bytes"));
    }

    #[test]
    fn clipped_trims_command_output_but_keeps_the_exit_code() {
        let detail = ToolDetail::Command {
            command: "ls".into(),
            description: None,
            exit_code: Some(0),
            output: Some("x".repeat(TOOL_TEXT_LIMIT * 2)),
        }
        .clipped();
        let ToolDetail::Command { output, exit_code, .. } = detail else {
            panic!("kind changed");
        };
        assert_eq!(exit_code, Some(0));
        assert!(output.unwrap().len() < TOOL_TEXT_LIMIT + 64);
    }

    #[test]
    fn summary_is_the_first_line_of_a_command() {
        let detail =
            ToolDetail::Command { command: "git status\ngit log".into(), description: None, exit_code: None, output: None };
        assert_eq!(detail.summary(), "git status");
    }

    #[test]
    fn a_context_update_leaves_out_the_window_it_does_not_have() {
        let event =
            HarnessEvent::ContextUpdated { used: 12, window: None, auto_compact_at: Some(180_000), stale: None, reset: None };
        let wire = serde_json::to_value(&event).unwrap();
        assert_eq!(wire, serde_json::json!({ "type": "context.updated", "used": 12, "autoCompactAt": 180000 }));
        assert_eq!(serde_json::from_value::<HarnessEvent>(wire).unwrap(), event);
        let stale =
            HarnessEvent::ContextUpdated { used: 12, window: Some(100), auto_compact_at: None, stale: Some(true), reset: None };
        let wire = serde_json::to_value(&stale).unwrap();
        assert_eq!(wire, serde_json::json!({ "type": "context.updated", "used": 12, "window": 100, "stale": true }));
    }
}
