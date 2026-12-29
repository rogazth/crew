use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tokio::sync::oneshot;

use crew_protocol::{
    ApprovalDecision, ApprovalResolution, AttachedFile, AttachedFileKind, ContextReading, HarnessEvent, NoteKind, ToolStatus,
    TurnStart, TurnStarted,
};
use serde_json::{json, Map, Value};

use crate::agent::AgentHost;
use crate::bridge::Bridge;
use crate::mailbox;
pub(crate) use crate::prompts::Harness;
use crate::providers::claude::{
    always_rules, assistant_context, assistant_text_blocks, assistant_tool_uses, build_claude_dispatch_message,
    build_claude_spawn_args, build_claude_user_message, build_control_request, build_control_response, get_context_usage_request,
    get_task_output_request, input_json_delta_from_event, is_compact_boundary, is_compact_hook_done, is_message_start,
    is_subagent_message, parse_context_usage, parse_control_cancel_id, parse_control_request, parse_control_response,
    parse_questions, reload_plugins_request, reload_skills_request, remembered, result_context_window, session_id_from_message,
    stop_task_request, stream_text_delta, to_permission_result, to_question_result, tool_detail as claude_tool_detail,
    tool_label as claude_tool_label, tool_result_detail as claude_tool_result_detail,
    tool_result_files as claude_tool_result_files, tool_results_from_user_message, tool_start_from_event, try_parse_json_record,
    turn_failed as claude_turn_failed, turn_usage as claude_turn_usage, ClaudeControlRequest, ClaudeSpawn, Subagents, SHARE_TOOL,
};
use crate::providers::parse_json_line;
use crate::providers::{string_field, Autonomy};
use crate::session;
use crate::store::Store;
use crate::transcript::TranscriptHub;
use crate::working_set;

mod asks;
mod codex;
mod dreaming;
mod episode;
mod grok;
mod mcp;
mod naming;
mod opencode;
mod opencode_server;
mod quota;
mod sign_in;
mod waking;
#[cfg(test)]
pub(crate) use asks::CARD_KEY;
pub use asks::{Ask, Raised};
#[cfg(test)]
pub(crate) use codex::fake_codex;
use codex::CodexLive;
use episode::{EpisodeTurn, Memory};
#[cfg(test)]
pub(crate) use grok::fake_grok;
use grok::GrokLive;
#[cfg(test)]
pub(crate) use opencode::fake_opencode_server;
use opencode::{OpencodeLive, OpencodeReload};

const INIT_TIMEOUT: Duration = Duration::from_secs(15);
/// How long a provider may stay silent before its first line.
const FIRST_OUTPUT_TIMEOUT: Duration = Duration::from_secs(120);
const INTERRUPT_GRACE: Duration = Duration::from_millis(1500);
/// How long Claude may take to answer a control request of Crew's own.
#[cfg(not(test))]
const CONTROL_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(test)]
const CONTROL_TIMEOUT: Duration = Duration::from_secs(2);
/// An `mcp_reconnect` is not answered until the server has been dialed again,
/// which for one over the network takes a few seconds.
#[cfg(not(test))]
const MCP_RECONNECT_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(test)]
const MCP_RECONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// A `set_model` is not answered until the CLI has checked the model with the
/// server, which it gives up on after 5 s of its own (measured on 2.1.295:
/// answers at 0.9 to 2 s, and in about 1 run in 8 at 5.0 to 5.6 s, for a full
/// model id the CLI does not already know). The wait has to outlast that
/// deadline, or the process is launched again for nothing.
#[cfg(not(test))]
const SET_MODEL_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(test)]
const SET_MODEL_TIMEOUT: Duration = Duration::from_secs(10);
/// A `generate_session_title` is a model call of its own (Haiku), answered
/// in a second or two.
const TITLE_TIMEOUT: Duration = Duration::from_secs(30);

/// What a control request that waited out its timeout fails with.
const NO_ANSWER: &str = "Claude Code did not answer in time.";

/// How long the answer to this control request is waited for.
fn control_timeout(request: &Value) -> Duration {
    match request.get("subtype").and_then(Value::as_str) {
        Some("set_model") => SET_MODEL_TIMEOUT,
        Some("mcp_reconnect") => MCP_RECONNECT_TIMEOUT,
        Some("generate_session_title") => TITLE_TIMEOUT,
        _ => CONTROL_TIMEOUT,
    }
}
/// How long a child's Claude turn may wait, after a `result`, for the
/// background commands it left running: Claude picks the conversation up by
/// itself when they finish, with another `result`. Past this, the turn ends on
/// the result it had, so a server left running in the background cannot hold
/// it forever; the process stays up with the work, and the turn the CLI
/// starts when it reports is the child's next.
/// How long a letter waits for the next one before a turn starts on it, and
/// the most any letter waits from the first of its batch (plan decision 17):
/// reports from several subagents become one turn, not one interruption each.
/// A question or an approval waits for nothing: someone is blocked on it.
/// Tests that are not about batching run with no window, so a letter goes the
/// moment it lands; the ones about it set one (`set_batch_window`).
const BATCH_WAIT: Duration = Duration::from_millis(if cfg!(test) { 0 } else { 2_000 });
const BATCH_MAX: Duration = Duration::from_millis(if cfg!(test) { 0 } else { 10_000 });

/// How many milliseconds are left before a batch of letters goes: it goes
/// `wait` after the newest, but never later than `max` after the oldest. At
/// zero or less, now.
pub(crate) fn batch_remaining(oldest: i64, newest: i64, now: i64, wait: i64, max: i64) -> i64 {
    (newest + wait).min(oldest + max) - now
}

/// What Claude Code reads for its cache's lifetime: the main conversation's,
/// and that of the subagents it runs itself.
const CACHE_TTL_ENVS: [&str; 2] = ["CLAUDE_CODE_PROMPT_CACHE_TTL", "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL"];

const BACKGROUND_GRACE: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 600 });
/// How long after a completed turn the CLI has to start a turn of its own on
/// the steers it left unread. Claude starts it at once, its `init` a few tens
/// of milliseconds after the `result`.
const STEER_GRACE: Duration = Duration::from_millis(if cfg!(test) { 1500 } else { 5000 });
/// How many times a CLI that keeps the steers a turn left unread is asked
/// again to let go of them, a [`STEER_GRACE`] apart; after that they stay its
/// own, till it starts a turn on them or ends.
const TAKE_BACK_TRIES: u32 = 3;
/// How long a session's process stays up with no turn on it before it is let
/// go. A process holds its CLI and its MCP servers in memory; the next message
/// resumes the conversation by its provider id, so letting go costs only the
/// warm start.
pub const RELEASE_AFTER: Duration = Duration::from_secs(30 * 60);
/// How long a process that background work pins stays up past
/// [`RELEASE_AFTER`]: up to four hours, then it goes whatever still runs in it.
pub const PIN_CAP: Duration = Duration::from_secs(4 * 60 * 60);
const STDERR_TAIL: usize = 12;
/// Said once when Claude starts in another mode than the auto it was asked for.
const AUTO_REFUSED: &str = "Auto mode is not available here, so Claude will ask before every action.";

/// Whether a session running with `autonomy` would do what a subagent asks
/// without asking anyone, and so may allow it. Full does anything; auto
/// nothing, since Crew cannot speak for its reviewer.
pub(crate) fn may_allow(autonomy: &Autonomy) -> bool {
    *autonomy == Autonomy::Full
}

/// Who a session's turns are for, and so how Crew drives it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Driven {
    /// A bot: it carries on one provider session while that is cheaper than
    /// starting another (see [`crate::bot_episode`]), and otherwise starts a
    /// clean one with the tail Crew hands it, under a persona.
    Bot,
    /// A subagent: it carries on the provider's own conversation, under a
    /// persona that says who started it.
    Child,
    /// A top-level session of the user's: their own CLI, run by Crew
    /// over the provider's protocol. It carries on the provider's own
    /// conversation and is told nothing their CLI would not be.
    User,
}

/// How Crew drives `session`, if it does. The one place that says which sessions are driven; the checks that mean
/// "carries the provider's conversation" or "is the user's own" ask it.
/// `app_state`, by session: what the user typed into a bot's turn that no provider has confirmed yet.
const TYPED: &str = "typed:";

#[derive(serde::Serialize, serde::Deserialize)]
struct Typed {
    at: i64,
    turn: TurnStart,
}

fn driven(session: &crate::session::Session) -> Option<Driven> {
    match session.kind.as_str() {
        // A routine's run is the bot, in a conversation of its own: it takes a bot's turns and not its episode.
        "bot" | "routine" => Some(Driven::Bot),
        "child" => Some(Driven::Child),
        "terminal" => Some(Driven::User),
        _ => None,
    }
}

/// Whether `letter` is the user's own message to a session that is theirs, or
/// to a bot they write to in its chat: it reaches the model as they typed it,
/// with no envelope.
fn is_own(drive: Driven, letter: &mailbox::Letter) -> bool {
    drive != Driven::Child && letter.from.kind.as_deref() == Some("user")
}

/// Whether `from` is the user typing to a session Crew drives: the transcript
/// shows the message as theirs, not as a letter from "You".
fn typed_by_user(from: &crew_protocol::BotRef) -> bool {
    from.kind.as_deref() == Some("user")
}

/// The CLIs that take a message into a turn that is running; a message to any
/// other waits for the turn to end.
pub(crate) const STEERABLE: [&str; 3] = ["claude", "codex", "opencode"];

/// What the user asked a message sent while a turn runs to become.
#[derive(Clone, Copy, PartialEq, Eq)]
enum SendMode {
    /// Steer where the provider takes a steer, else queue.
    Auto,
    Steer,
    Queue,
}

/// The files that go with a message the user sent: the ones attached, and the
/// ones mentioned in the text (`@path`), which the turn is told of the same
/// way, as paths to read.
fn attached(params: &TurnStart) -> Vec<AttachedFile> {
    let mut files = params.files.clone().unwrap_or_default();
    for path in params.mentions.iter().flatten() {
        if !files.iter().any(|file| &file.path == path) {
            files.push(AttachedFile { kind: Some(AttachedFileKind::File), ..mailbox::file_at(path) });
        }
    }
    files
}

/// The command and skills a message asks for, as the letter that carries it
/// keeps them.
fn dispatch_of(params: &TurnStart) -> Option<mailbox::Dispatch> {
    mailbox::Dispatch::of(params.command.as_deref(), params.skills.as_deref())
}

/// What `begin` answers when the session has a turn already.
const ALREADY_RUNNING: &str = "Turn already running";

/// Why a turn cannot run on a provider Crew does not drive. A retired one
/// (Cursor) is refused before this, in `begin`; this is for anything else.
fn unavailable_provider(provider: &str) -> String {
    session::retired_refusal(provider)
        .unwrap_or_else(|| format!("{provider} is not available in Crew. Start a new session with another agent."))
}

/// Whether a bot has said something the user can read after a message of theirs. A first
/// turn that failed before any reply leaves it false, so the next still asks for a description.
fn has_answered_the_user(blocks: &[crew_protocol::Block]) -> bool {
    let Some(first) = blocks.iter().position(crate::rules::typed_by_user) else {
        return false;
    };
    blocks[first..].iter().any(|block| block.role == crew_protocol::BlockRole::Assistant && block.hidden != Some(true))
}

/// Whether the turn the transcript ends on is a new bot's greeting: nobody has typed in it, and the last message
/// it was handed is the app's own note.
fn is_greeting(blocks: &[crew_protocol::Block]) -> bool {
    !blocks.iter().any(crate::rules::typed_by_user)
        && blocks
            .iter()
            .rev()
            .find(|block| block.role == crew_protocol::BlockRole::User)
            .is_some_and(crate::blocks::is_first_message)
}

/// What a turn opens with, beyond its message.
#[derive(Default)]
pub(crate) struct Opening {
    /// How the changes the agent asked for ended, rendered (`confirmations::render`).
    pub outcomes: Option<String>,
    /// Their ids, to be sealed as told once the turn has them.
    pub outcome_ids: Vec<String>,
    /// Notes of what the user changed since its instructions were written; empty for none.
    pub notes: String,
}

impl Opening {
    /// Both, for a session that has no turn heading to put them around: the
    /// start of its message.
    pub fn ahead_of_message(&self) -> Option<String> {
        let parts: Vec<&str> =
            self.outcomes.iter().map(String::as_str).chain(Some(self.notes.as_str()).filter(|n| !n.is_empty())).collect();
        (!parts.is_empty()).then(|| parts.join("\n\n"))
    }
}

/// Whether `session` carries on the provider's own conversation: the next
/// turn resumes it by its provider id and is handed no tail. A bot does while
/// it holds one; the start of a turn lets go of it when the episode is cut
/// ([`TurnHost::bot_episode_start`]).
fn carries_conversation(session: &crate::session::Session) -> bool {
    match driven(session) {
        Some(Driven::Bot) => session.provider_session_id.as_deref().is_some_and(|id| !id.is_empty()),
        Some(Driven::Child | Driven::User) => true,
        None => false,
    }
}

/// How many times a turn carries on after its provider died under it, within
/// [`CARRY_ON_WINDOW`], before it fails as it would have.
pub(crate) const CARRY_ON_MAX: usize = 3;
const CARRY_ON_WINDOW: Duration = Duration::from_secs(5 * 60);

/// How long a turn that ended badly with nobody asking waits to see whether the daemon is going.
const SHUTDOWN_BEAT: Duration = Duration::from_millis(200);

/// Why a turn was cut short, the first line of the hidden message it carries on with.
const CUT_BY_RESTART: &str = "Crew restarted while you were working, which cut your last turn short.";
const CUT_BY_LOSS: &str = "Your process stopped while you were working, which cut your last turn short.";

/// The hidden message a turn cut short carries on with: why, then what to
/// check before repeating anything, since a command it started may have run.
fn carry_on_text(session: &crate::session::Session, why: &str) -> String {
    let result = if driven(session) == Some(Driven::Child) { " Your final message is still your result." } else { "" };
    format!(
        "{why} Carry on where you left off. A command or other action it started may have finished or may still be \
         running: before you repeat one that changes something, check that it did not take effect and is not still \
         running, and if you cannot tell, say so instead of repeating it.{result}"
    )
}

/// The provider conversation a session carries on, once its first turn bound one.
fn conversation_to_resume(session: &crate::session::Session) -> Option<String> {
    carries_conversation(session).then(|| session.provider_session_id.clone()).flatten().filter(|id| !id.is_empty())
}

/// Whether the process a turn ran on stays up for the session's next one:
/// every session Crew drives keeps it. A bot's goes when its cache's window
/// closes ([`TurnHost::release_idle`]), or when its next turn cuts the
/// episode. This is the one place that says so.
fn keeps_process(session: &crate::session::Session) -> bool {
    driven(session).is_some()
}

/// Names one CLI process, so a timer or a watcher armed for it can tell when
/// its own is gone and a later one has taken the session's place.
static NEXT_EPOCH: AtomicU64 = AtomicU64::new(1);

/// What a process was launched with, to tell on the next turn whether the
/// session still asks for it. A kept process runs on these however the
/// session's row changed since; a turn that finds them different tells the
/// process (Claude: [`claude_plan`], Codex: overrides on `turn/start`) or,
/// where it cannot be told, lets it go and launches another on the same
/// conversation.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Launch {
    model: Option<String>,
    effort: Option<String>,
    service_tier: Option<String>,
    autonomy: Autonomy,
    cwd: String,
    /// The user's servers it was launched without: the ones off in Crew for
    /// its provider. Neither CLI takes a change of them while it runs, so a
    /// kept process that has another set is launched again.
    off: Vec<String>,
    /// The folders it may work in besides its own (`TurnHost::folders_of`).
    /// Claude and Codex take them at launch.
    folders: Vec<String>,
    /// The connector servers bound to the session. Claude takes a new set
    /// while it idles; Codex has them in its thread's config.
    connectors: Vec<String>,
    /// What the provider's own config said of MCP servers when the process
    /// last read it ([`crate::mcp_config`]). A change is a server the user
    /// added, changed or removed in the CLI's config: Claude and Codex read
    /// them again in place, opencode reloads its folder, and grok is launched
    /// again; none of it is told to the user.
    mcp_config: String,
}

impl Launch {
    /// Whether these settings clear one that `old` had set: a model, effort
    /// or tier back to the CLI's own. Neither CLI has a way to take an
    /// override back, so a process that has it must go.
    fn clears_a_setting_of(&self, old: &Launch) -> bool {
        let cleared = |new: &Option<String>, old: &Option<String>| new.is_none() && old.is_some();
        cleared(&self.model, &old.model) || cleared(&self.effort, &old.effort) || cleared(&self.service_tier, &old.service_tier)
    }

    /// What a kept Codex process is told on its next `turn/start`: the
    /// settings that moved since `since`, what it ran with. Access goes as its
    /// three fields together, or not at all.
    fn turn_overrides_since(&self, since: &Launch) -> Map<String, Value> {
        let mut params = crate::providers::codex::turn_overrides(
            self.model.as_deref(),
            self.effort.as_deref(),
            self.service_tier.as_deref(),
            &self.autonomy,
            &self.cwd,
            &self.folders,
        );
        let same = [
            ("model", self.model == since.model),
            ("effort", self.effort == since.effort),
            ("serviceTier", self.service_tier == since.service_tier),
            ("cwd", self.cwd == since.cwd),
            ("approvalPolicy", self.autonomy == since.autonomy),
            ("approvalsReviewer", self.autonomy == since.autonomy),
            ("sandboxPolicy", self.autonomy == since.autonomy),
        ];
        for (key, unchanged) in same {
            if unchanged {
                params.remove(key);
            }
        }
        params
    }
}

/// One setting of a kept Claude process that the CLI takes while it idles.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Change {
    Model(String),
    Effort(String),
    /// The service tier moved. `fast` is what the `fastMode` setting becomes,
    /// when it has to be said: asked for only where the account may use it,
    /// as at launch, and otherwise only to turn it off.
    Tier {
        tier: Option<String>,
        fast: Option<bool>,
    },
    /// The connector servers bound to the session moved: `mcp_set_servers`,
    /// which [`TurnHost::apply_claude_changes`] builds, since it names the
    /// binary that runs them.
    Connectors(Vec<String>),
    /// The user's own servers moved in the CLI's config (the fingerprint is
    /// the new one). Claude reads them again with `reload_plugins`, which
    /// re-reads `~/.claude.json` and `.mcp.json` in the running process
    /// (measured on 2.1.x, and written up in `docs/ARCHITECTURE.md`), so the
    /// process is never launched again for it: that would end what it runs in
    /// the background. A reload that fails leaves the old fingerprint, and the
    /// next message tries again.
    McpConfig(String),
}

impl Change {
    /// The control request that makes it so; none when only Crew's record
    /// moves, or when the request is built where the binary is known.
    fn request(&self) -> Option<Value> {
        match self {
            Change::Model(model) => Some(json!({ "subtype": "set_model", "model": model })),
            Change::Effort(effort) => Some(json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": effort } })),
            Change::Tier { fast, .. } => {
                fast.map(|on| json!({ "subtype": "apply_flag_settings", "settings": { "fastMode": on } }))
            }
            Change::Connectors(_) => None,
            Change::McpConfig(_) => Some(reload_plugins_request()),
        }
    }

    /// Once the process has taken it, what it is running on.
    fn record(self, applied: &mut Launch) {
        match self {
            Change::Model(model) => applied.model = Some(model),
            Change::Effort(effort) => applied.effort = Some(effort),
            Change::Tier { tier, .. } => applied.service_tier = tier,
            Change::Connectors(names) => applied.connectors = names,
            Change::McpConfig(fingerprint) => applied.mcp_config = fingerprint,
        }
    }
}

/// What a kept Claude process needs to run on new settings.
#[derive(Debug, PartialEq, Eq)]
enum Plan {
    /// The CLI takes these as they are, one control request each.
    Changes(Vec<Change>),
    /// Something it cannot change while it runs: it is launched again on the
    /// same conversation. The cwd, the autonomy (`--dangerously-skip-permissions`
    /// is a launch flag), a model or effort back to the CLI's own (there
    /// is no request that takes one back), and what is off in Crew. The question tool follows the
    /// session's kind, which never changes, so it is not compared.
    Relaunch,
}

/// The one place that says which differences a kept Claude process takes in
/// place. `fast_allowed` is whether the account may use fast mode.
fn claude_plan(old: &Launch, new: &Launch, fast_allowed: bool) -> Plan {
    if old.cwd != new.cwd || old.off != new.off || old.folders != new.folders {
        return Plan::Relaunch;
    }
    let mut changes = Vec::new();
    if old.model != new.model {
        match &new.model {
            Some(model) => changes.push(Change::Model(model.clone())),
            None => return Plan::Relaunch,
        }
    }
    if old.effort != new.effort {
        match &new.effort {
            Some(effort) => changes.push(Change::Effort(effort.clone())),
            None => return Plan::Relaunch,
        }
    }
    // Auto and Full differ by a launch flag (`--dangerously-skip-permissions`).
    if old.autonomy != new.autonomy {
        return Plan::Relaunch;
    }
    if old.service_tier != new.service_tier {
        let fast = |tier: &Option<String>| tier.as_deref() == Some("fast");
        let want = fast(&new.service_tier) && fast_allowed;
        changes.push(Change::Tier { tier: new.service_tier.clone(), fast: (want || fast(&old.service_tier)).then_some(want) });
    }
    if old.connectors != new.connectors {
        changes.push(Change::Connectors(new.connectors.clone()));
    }
    if old.mcp_config != new.mcp_config {
        changes.push(Change::McpConfig(new.mcp_config.clone()));
    }
    Plan::Changes(changes)
}

#[cfg(test)]
impl Launch {
    /// Settings no session has, for a process a test installs by hand.
    fn none() -> Self {
        Self {
            model: None,
            effort: None,
            service_tier: None,
            autonomy: Autonomy::Auto,
            cwd: String::new(),
            off: Vec::new(),
            folders: Vec::new(),
            connectors: Vec::new(),
            mcp_config: String::new(),
        }
    }
}

type Answers = HashMap<String, String>;

#[derive(Debug, Clone)]
enum TurnOutcome {
    Completed,
    Failed(String),
    /// The plan's 5-hour limit cut it: it carries on by itself at `until` ([`waking`]).
    Limited {
        until: i64,
        label: String,
    },
    Stopped,
}

/// The span of one turn, with an id made now (see [`crate::trace::turn_id`]).
fn turn_span(row: &crate::session::Session) -> tracing::Span {
    tracing::info_span!("turn", session_id = %row.id, turn_id = %crate::trace::turn_id(), provider = %row.provider)
}

fn trace_turn_end(outcome: &TurnOutcome, started: Instant) {
    let duration_ms = crate::trace::ms(started.elapsed());
    match outcome {
        TurnOutcome::Completed => tracing::info!(outcome = "completed", duration_ms, "turn.end"),
        TurnOutcome::Stopped => tracing::info!(outcome = "stopped", duration_ms, "turn.end"),
        TurnOutcome::Limited { until, .. } => tracing::info!(outcome = "limited", until, duration_ms, "turn.end"),
        TurnOutcome::Failed(message) => {
            tracing::warn!(outcome = "failed", duration_ms, error = %crate::trace::error_text(message), "turn.end")
        }
    }
}

enum QuestionReply {
    Answers(Answers),
    Dismiss,
    /// The CLI took the question back.
    Cancelled,
    /// Crew let it go unanswered: the turn it belonged to was stopped or
    /// ended, or the CLI is gone. Nobody chose to dismiss it.
    Dropped,
}

struct PendingApproval {
    request_id: String,
    /// The user's decision, `Cancelled` when the CLI took the request back,
    /// or `None` when Crew let it go undecided: the turn it belonged to was
    /// stopped or ended, or the CLI is gone. Nobody chose to deny it.
    tx: Sender<Option<ApprovalResolution>>,
}

struct PendingQuestion {
    request_id: String,
    tx: Sender<QuestionReply>,
}

struct InFlightTool {
    id: String,
    name: String,
    input: Map<String, Value>,
    partial_json: String,
}

/// The steers a turn left unread, taken back from its process by
/// [`TurnHost::take_unread`], and whether that process has work running.
struct Unread {
    epoch: u64,
    steers: Vec<Steer>,
    working: bool,
}

/// A message written into a running Claude turn, not yet read by it.
struct Steer {
    /// Exactly what was written, to know its echo.
    sent: String,
    /// What the transcript shows, and who it is from.
    text: String,
    from: crew_protocol::BotRef,
    /// The letter it is, claimed while the turn has not read it yet.
    letter: Option<String>,
    /// What kind of letter it is, for the block that shows it.
    kind: Option<crew_protocol::LetterKind>,
    /// What was attached to it; its paths are in `sent`.
    files: Vec<AttachedFile>,
    /// Whether the transcript shows it as the user's own message rather than
    /// as a letter from somebody (see [`typed_by_user`]).
    typed: bool,
    /// The other letters of a batch written in the same message (plan
    /// decision 17): each is claimed, and each reads and is delivered with it.
    rest: Vec<Extra>,
}

/// A letter that rides in the same steer as another.
#[derive(Clone)]
pub(crate) struct Extra {
    letter: String,
    text: String,
    from: crew_protocol::BotRef,
    kind: Option<crew_protocol::LetterKind>,
}

/// The steers a replayed user message is, by their place in `steers`, in the
/// order it replays them: the whole message one steer, or, as Claude replays
/// steers that came close together, a text block each. A replay that is not
/// all steers is none: it is the turn's own message.
fn echoed_steers(steers: &[Steer], rec: &Map<String, Value>) -> Vec<usize> {
    let Some(echo) = crate::providers::claude::replayed_text(rec) else {
        return Vec::new();
    };
    if let Some(at) = steers.iter().position(|steer| steer.sent.trim() == echo) {
        return vec![at];
    }
    let parts = crate::providers::claude::replayed_parts(rec);
    let mut found: Vec<usize> = Vec::new();
    for part in &parts {
        let hit = steers.iter().enumerate().position(|(at, steer)| !found.contains(&at) && steer.sent.trim() == part.as_str());
        if let Some(at) = hit {
            found.push(at);
        }
    }
    if found.len() == parts.len() && parts.len() > 1 {
        found
    } else {
        Vec::new()
    }
}

impl Steer {
    /// The turn ended before reading it: it goes back in the box, under the
    /// id it was written with, and the end of the turn hands it over as the
    /// next one.
    fn put_back(self, store: &crate::store::Store, session_id: &str) {
        // Said of a turn that is over.
        if quota::from_crew(&self.from) {
            return;
        }
        for extra in &self.rest {
            let _ = mailbox::release(store, &extra.letter);
        }
        match self.letter {
            Some(id) => {
                let _ = mailbox::release(store, &id);
            }
            None => {
                let _ = mailbox::enqueue_with_files(store, session_id, &self.from, &self.text, self.files, None);
            }
        }
    }

    /// The message as the transcript shows it once the turn has read it: one
    /// block per letter it carried.
    fn read(self) -> Vec<HarnessEvent> {
        let hidden = quota::from_crew(&self.from);
        let typed = self.typed || hidden;
        let mut events = vec![HarnessEvent::UserMessage {
            text: self.text,
            hidden: hidden.then_some(true),
            files: Some(self.files).filter(|files| !files.is_empty()),
            from_bot: (!typed).then_some(self.from),
            letter_id: self.letter,
            letter_kind: self.kind.filter(|_| !typed),
        }];
        for extra in self.rest {
            events.push(HarnessEvent::UserMessage {
                text: extra.text,
                hidden: None,
                files: None,
                from_bot: Some(extra.from),
                letter_id: Some(extra.letter),
                letter_kind: extra.kind,
            });
        }
        events
    }
}

/// The note that says what woke the model, once it speaks: every summary held
/// since it last did, as one line.
fn woken(live: &mut ClaudeLive, events: &mut Vec<HarnessEvent>) {
    if live.woken_by.is_empty() {
        return;
    }
    events
        .push(HarnessEvent::SessionNote { message: std::mem::take(&mut live.woken_by).join(", "), kind: Some(NoteKind::Quiet) });
}

/// Whether a `result` closes a turn the CLI started by itself on what its
/// background work reported. Resumed after a process that died with work
/// running, it opens with one that says the work never finished, before it
/// reads what Crew wrote.
fn of_the_clis_own_turn(rec: &Map<String, Value>) -> bool {
    rec.get("origin").and_then(|origin| origin.get("kind")).and_then(Value::as_str) == Some("task-notification")
}

/// One Claude Code process and the conversation it carries. What lives as long
/// as the process is the conversation's id, the request counters, the control
/// calls in flight, the stderr tail, the launch settings, and what it runs in
/// the background (the work, its subagents, the steers it still holds); the
/// rest belongs to the turn that is running and starts over in
/// [`ClaudeLive::begin_turn`].
struct ClaudeLive {
    epoch: u64,
    /// Turns begun on this process, so a timer armed in one cannot act on a
    /// later one.
    turn: u64,
    /// What it was launched with.
    applied: Launch,
    claude_session_id: String,
    /// Whether a result waits for the background commands: a child's turn
    /// does, since its report is the last thing it says, and a bot's, since
    /// its process and the work go with the turn. The user's ends on its
    /// result: its process stays up with the work, and the turn the CLI
    /// starts by itself when it reports is taken as one nobody sent
    /// ([`TurnHost::adopt_claude_turn`]).
    waits_for_background: bool,
    /// Results that ended nothing yet, so the grace timer can tell its own
    /// wait from a later one. Counts on for the life of the process: it is
    /// never started over, so a timer of an earlier turn cannot find it equal.
    held_results: u64,
    /// The running turn's result came and is held on background work: the
    /// CLI is idle until that work reports, so there is no turn in it to
    /// interrupt.
    held: bool,
    /// Background work finished in a way that wakes the model (it completed or
    /// failed; a task stopped wakes nobody), and the model has not spoken
    /// since: the CLI is about to start a turn on it.
    wakes: bool,
    /// The running turn is one the CLI started by itself. With no sender for
    /// its outcome (`turn_tx` empty) it is waiting for the turn of Crew's that
    /// was being started when it began: that turn takes it over.
    self_started: bool,
    /// Whether the message the running turn was started with was read, as its
    /// echo says. Until then a `result` may be of a turn the CLI started by
    /// itself ahead of it (see [`of_the_clis_own_turn`]). A turn the CLI
    /// started has no message to wait for.
    read: bool,
    /// Control requests Crew sent and waits on, by request id.
    calls: HashMap<String, Sender<Result<Value, String>>>,
    next_ui: u64,
    next_control: u64,
    /// Whether the CLI has said it is up. It says it again at the start of
    /// every turn, which tells nothing new.
    initialized: bool,
    /// Only while the process is being launched: what waits for its first word.
    init_tx: Option<oneshot::Sender<bool>>,
    /// Only while the process is being launched: the id `initialize` was sent
    /// under, so its answer, which lists the commands, is told from the rest.
    init_id: Option<String>,
    /// The folder whose `/` menu this process keeps current: the user's own,
    /// or a bot's (see [`crate::commands::CLAUDE_BOT`]).
    menu_cwd: Option<String>,
    /// Whether the user has been told this process runs fast turns at
    /// standard speed, which is said once.
    fast_refused: bool,
    /// Whether the user has been told Claude would not run this process in
    /// auto mode, which is said once.
    auto_refused: bool,
    stderr: Vec<String>,
    /// Steers written and not yet echoed, oldest first. A turn that ends
    /// before reading one leaves it here: the CLI starts a turn of its own on
    /// it, and its echo there is where the transcript gets it.
    steers: Vec<Steer>,
    /// Background commands Claude started and has not heard the end of, by
    /// task id. While any is open, a child's `result` is not the end of its
    /// turn: the CLI carries on when they finish.
    background: HashSet<String>,
    /// Tasks that run in the foreground, by task id: a long command of the
    /// agent's, and every one a subagent runs, which the CLI reports in the
    /// agent's stream too. Their end wakes nobody, so it says nothing of what
    /// woke the model.
    foreground: HashSet<String>,
    /// What the background work that finished says of itself, held until the
    /// model speaks again: then it goes in as one note, the marker of what
    /// woke it, as the history decoder writes it from the CLI's own file.
    woken_by: Vec<String>,
    approvals: HashMap<u64, PendingApproval>,
    questions: HashMap<u64, PendingQuestion>,
    tools_by_index: HashMap<i64, InFlightTool>,
    tools_by_id: HashMap<String, InFlightTool>,
    /// The subagents it started: their frames go to their calls' rows. A
    /// background one outlives the turn that sent it.
    subagents: Subagents,
    /// The turn was stopped and the CLI has not said it is over yet.
    cancelled: bool,
    /// Deaf until the interrupt's `result`: what Claude says to the interrupt
    /// is not the outcome of the turn, which ended when it was stopped, nor of
    /// the next one. Its background work is still heard.
    mute: bool,
    /// A turn the CLI began while muted, whose `result` is still to come:
    /// what lifts a mute no stop armed (see [`TurnHost::take_unread`]).
    muted_init: bool,
    /// The `interrupt` that takes back unread steers, still to be answered:
    /// its answer, read in line order, lifts the mute it set.
    flush_call: Option<String>,
    active: bool,
    /// Whether the running turn has heard anything of the model's: what the
    /// CLI says by itself as it reads a message (its `init`, the message's
    /// echo) and its background work do not count.
    saw_output: bool,
    turn_tx: Option<oneshot::Sender<TurnOutcome>>,
    emitted_assistant: String,
    /// The id of the assistant message whose usage was last read: the CLI
    /// says one message once for each block it holds, with the same usage.
    /// Lives as long as the process, since ids do not repeat.
    context_message: String,
}

impl ClaudeLive {
    /// A process just launched, with no turn on it yet.
    fn new(claude_session_id: String, waits_for_background: bool, applied: Launch) -> Self {
        Self {
            epoch: NEXT_EPOCH.fetch_add(1, Ordering::Relaxed),
            turn: 0,
            applied,
            claude_session_id,
            waits_for_background,
            held_results: 0,
            held: false,
            wakes: false,
            self_started: false,
            read: false,
            calls: HashMap::new(),
            next_ui: 1,
            next_control: 1,
            initialized: false,
            init_tx: None,
            init_id: None,
            menu_cwd: None,
            fast_refused: false,
            auto_refused: false,
            stderr: Vec::new(),
            steers: Vec::new(),
            background: HashSet::new(),
            foreground: HashSet::new(),
            woken_by: Vec::new(),
            approvals: HashMap::new(),
            questions: HashMap::new(),
            tools_by_index: HashMap::new(),
            tools_by_id: HashMap::new(),
            subagents: Subagents::default(),
            cancelled: false,
            mute: false,
            muted_init: false,
            flush_call: None,
            active: false,
            saw_output: false,
            turn_tx: None,
            emitted_assistant: String::new(),
            context_message: String::new(),
        }
    }

    /// A turn starts on the process the last one left: what that turn knew of
    /// itself goes, what belongs to the process stays. The background work
    /// and its subagents are the process's: they run on between turns. So are
    /// the steers a turn left unread, which the CLI still holds, and what
    /// woke the model, which is said once it speaks. `turn_tx` is `None` for
    /// a turn the CLI started by itself while a turn of Crew's was on its way
    /// in: that one takes it over.
    fn begin_turn(&mut self, turn_tx: Option<oneshot::Sender<TurnOutcome>>, self_started: bool) {
        self.turn += 1;
        drop_pending(self);
        self.tools_by_index.clear();
        self.tools_by_id.clear();
        self.cancelled = false;
        self.mute = false;
        self.muted_init = false;
        self.held = false;
        self.self_started = self_started;
        self.read = self_started;
        self.active = true;
        self.saw_output = false;
        self.turn_tx = turn_tx;
        self.emitted_assistant.clear();
    }

    /// A turn the CLI started by itself, that a turn of Crew's is to take over.
    fn unclaimed(&self) -> bool {
        self.active && self.self_started && self.turn_tx.is_none()
    }

    /// The running turn is over: it ends with nothing held.
    fn end_turn(&mut self, outcome: TurnOutcome) {
        self.active = false;
        self.held = false;
        if let Some(tx) = self.turn_tx.take() {
            let _ = tx.send(outcome);
        }
    }
}

enum Live {
    Claude(Box<ClaudeLive>),
    Codex(Box<CodexLive>),
    Grok(Box<GrokLive>),
    Opencode(Box<OpencodeLive>),
}

#[derive(Clone)]
pub struct TurnHost {
    agents: AgentHost,
    store: Store,
    transcripts: TranscriptHub,
    bridge: Bridge,
    inner: Arc<Mutex<HashMap<String, Live>>>,
    binaries: Arc<Mutex<HashMap<String, String>>>,
    /// `crewd` for a live test. The test binary does not speak `--mcp`.
    #[cfg(test)]
    mcp_exe: Arc<Mutex<Option<String>>>,
    /// Today's date as a test says it, for the turn's heading.
    #[cfg(test)]
    today: Arc<Mutex<Option<String>>>,
    /// Where Claude keeps its conversations, when not under `$HOME`.
    claude_home: Arc<Mutex<Option<std::path::PathBuf>>>,
    /// Codex's config folder, when not `$CODEX_HOME` or `~/.codex`.
    codex_home: Arc<Mutex<Option<std::path::PathBuf>>>,
    runtime: Arc<Mutex<Option<tokio::runtime::Handle>>>,
    cancelled: Arc<Mutex<HashSet<String>>>,
    /// Questions answered, by session and request: the second answer to one,
    /// from the window or from `send_message`, is told it came too late.
    answered: Arc<Mutex<HashSet<(String, u64)>>>,
    /// What subagents wait on, oldest first (see `asks`).
    asks: Arc<Mutex<Vec<asks::Ask>>>,
    last_ask: Arc<std::sync::atomic::AtomicU64>,
    /// The tool families beside Crew's own, so the sheet in a bot's prompt
    /// names theirs too.
    toolbox: crate::tools::Toolbox,
    /// Wakes whoever waits on a child session when one of its events lands.
    signal: crate::session_events::Signal,
    /// Child sessions being stopped for good, and who stopped them: the end of
    /// their turn is an exit, not a pause.
    exiting: Arc<Mutex<HashMap<String, String>>>,
    /// Sessions whose provider died mid-turn with nobody asking it to: the
    /// turn carries on in the same conversation instead of failing (`carry_on`).
    /// Whether it died before the provider was handed the turn's message.
    lost: Arc<Mutex<HashMap<String, bool>>>,
    /// When each session's turns were last carried on after a loss, for the
    /// cap ([`CARRY_ON_MAX`] within [`CARRY_ON_WINDOW`]).
    carried_on: Arc<Mutex<HashMap<String, Vec<Instant>>>>,
    /// Subagents whose latest turn only the user started, by writing in their
    /// tab: its report is the user's alone, and does not go to the parent.
    user_started: Arc<Mutex<HashSet<String>>>,
    /// Bots whose running turn is their greeting. What the user writes meanwhile waits for it to end, so it
    /// opens a turn of its own, the first conversation, rather than join the app's.
    greeting: Arc<Mutex<HashSet<String>>>,
    /// The letters each session's running turn was handed, until the provider
    /// confirms it read them (plan decision 18): a daemon that stops before
    /// that hands them over again.
    carrying: Arc<Mutex<HashMap<String, Vec<String>>>>,
    /// The user's own letters a turn carries, delivered once the provider has them (see `confirm_typed`).
    typed: Arc<Mutex<HashMap<String, Vec<String>>>>,
    /// The outcomes of changes the agent asked for that its running turn was
    /// handed, sealed as told once the provider read them (or the turn ended
    /// without failing), so a turn that fails first does not use them up.
    confirming: Arc<Mutex<HashMap<String, Vec<String>>>>,
    /// What a turn's notes of changed instructions will make the session know, written when
    /// the provider reads the turn (`confirm_carried`) and dropped if it never does.
    noting: Arc<Mutex<HashMap<String, (crate::prompts::Parts, crate::prompt_state::Changes)>>>,
    /// Sessions with a timer running to hand over a batch of letters.
    batching: Arc<Mutex<HashSet<String>>>,
    /// Sessions whose last turn failed before reading its letters: they wait
    /// for the user, a new letter or a restart rather than start the same
    /// failing turn again.
    held: Arc<Mutex<HashSet<String>>>,
    /// How long a letter waits for the next, and the most it waits from the
    /// first (see [`BATCH_WAIT`]).
    batch_window: Arc<Mutex<(Duration, Duration)>>,
    /// Sessions with a turn from `start` until its outcome is in, claimed in
    /// one step. The live CLI is installed later, on the turn's own thread, so
    /// a check on it alone let a message that arrived in between start a
    /// second turn on the same session.
    running: Arc<Mutex<HashSet<String>>>,
    /// Sessions whose running turn the user wrote in: they started it by
    /// typing, a card of theirs began it, or they steered into it since. What
    /// a bot may only do for the user (save an entry as theirs, change or
    /// remove one) asks this, and the turn's end clears it. It is marked at
    /// the user's own doors, never inferred from the shape of a `TurnStart`.
    user_turns: Arc<Mutex<HashSet<String>>>,
    /// What each session has running in the background, kept for the life of
    /// the session rather than of a turn or a process.
    background: crate::background::BackgroundHost,
    /// The `/` menu each provider offers in each folder.
    commands: crate::commands::CommandsHost,
    /// The MCP servers of each session, and how they stand.
    mcp_status: crate::mcp_status::McpHost,
    /// The servers each provider CLI has on this machine, and what is off in Crew.
    provider_servers: crate::provider_servers::ProviderServers,
    /// The one `opencode serve` every opencode session runs on.
    opencode: opencode_server::OpencodeServer,
    /// What the providers' plans have spent, as turns and probes report it.
    usage: crate::usage::UsageHost,
    /// The newest context reading of each session, merged as they come and
    /// kept in the store; `None` for one the store had nothing of.
    contexts: Arc<Mutex<HashMap<String, Option<ContextReading>>>>,
    /// Sessions whose process is up with no turn on it, since when. Apart from
    /// the process entries so the drivers' match arms do not all change.
    idle: Arc<Mutex<HashMap<String, Instant>>>,
    /// Each bot's running turn, as its episode sees it (see [`episode`]).
    episode_turns: Arc<Mutex<HashMap<String, EpisodeTurn>>>,
    /// How long each bot's cache stays warm after its last turn: its idle
    /// process goes then.
    bot_windows: Arc<Mutex<HashMap<String, Duration>>>,
    /// Sessions whose running turn is being stopped to send the user's letter
    /// at the head of the queue: the end of that stop hands the queue over
    /// instead of holding it.
    sending_now: Arc<Mutex<HashSet<String>>>,
    /// The short limit each session's last request met, as its provider said it
    /// (see [`waking`]).
    limits: Arc<Mutex<HashMap<String, crate::wakes::PlanLimit>>>,
    /// Bots whose next turn is work a limit cut: it goes on in the same
    /// conversation, cold as it may be.
    resuming: Arc<Mutex<HashSet<String>>>,
    /// How far each session knows its plan's windows to be spent (see [`quota`]).
    usage_levels: Arc<Mutex<HashMap<quota::LevelKey, u8>>>,
    /// Child turns out of `running` that have not yet written how they ended:
    /// a waiter must not take that gap for a session with nothing to report.
    settling: Arc<Mutex<HashSet<String>>>,
    /// The turns out of `running` whose end is still being told, by session:
    /// one the CLI starts by itself meanwhile is watched only after it, so that
    /// the status it sets is the last.
    closing: Arc<Mutex<HashMap<String, Closing>>>,
    /// The names asked for and looked for (see [`naming`]).
    naming: Arc<naming::Naming>,
    /// The overnight tidy-up of the bots' memory (see [`dreaming`]).
    dreaming: Arc<dreaming::Dreaming>,
    /// Who may use the user's browser, and who waits on the user for it.
    browser_access: Arc<std::sync::OnceLock<crate::browser_access::Access>>,
    /// Run once by the next Claude turn just before its message goes in: a
    /// test puts the CLI's own turn there, the race that is otherwise a
    /// matter of milliseconds.
    #[cfg(test)]
    before_message: Arc<Mutex<Option<Hook>>>,
    /// Runs once, as a turn that has left `running` is about to be settled.
    #[cfg(test)]
    before_settle: Arc<Mutex<Option<Hook>>>,
    /// Runs once, as the letter of what a subagent asks is about to be written.
    #[cfg(test)]
    before_ask_letter: Arc<Mutex<Option<Hook>>>,
}

/// The end of a session's turn while it is told. More than one is told at once
/// when the queue's turn ends before the one that started it has closed.
#[derive(Default)]
struct Closing {
    ends: u32,
    /// The outcome of the turn the CLI started by itself meanwhile.
    adopted: Option<oneshot::Receiver<TurnOutcome>>,
}

/// What a test runs at a point of a turn's own choosing.
#[cfg(test)]
type Hook = Box<dyn FnOnce() + Send>;

/// Why opencode was not reloaded: the sessions named wait on an answer the reload would cancel.
fn opencode_waiting_error(names: &[String]) -> String {
    format!("Reloading now would cancel an answer still waited on by {}.", names.join(", "))
}

impl TurnHost {
    pub fn new(agents: AgentHost, store: Store, transcripts: TranscriptHub, bridge: Bridge) -> Self {
        // What the last daemon left on the boards comes back here, its running
        // entries stopped: no process of theirs is left to read or stop.
        let background = crate::background::BackgroundHost::persisted(store.clone());
        let usage = crate::usage::UsageHost::new(store.clone());
        let binaries = Arc::new(Mutex::new(HashMap::new()));
        let provider_servers = crate::provider_servers::ProviderServers::new(store.clone(), binaries.clone());
        Self {
            agents,
            store,
            transcripts,
            bridge,
            inner: Arc::new(Mutex::new(HashMap::new())),
            binaries,
            #[cfg(test)]
            mcp_exe: Arc::new(Mutex::new(None)),
            #[cfg(test)]
            today: Arc::new(Mutex::new(None)),
            claude_home: Arc::new(Mutex::new(None)),
            codex_home: Arc::new(Mutex::new(None)),
            runtime: Arc::new(Mutex::new(None)),
            cancelled: Arc::new(Mutex::new(HashSet::new())),
            answered: Arc::new(Mutex::new(HashSet::new())),
            asks: Arc::default(),
            last_ask: Arc::default(),
            toolbox: crate::tools::Toolbox::default(),
            signal: crate::session_events::Signal::default(),
            exiting: Arc::new(Mutex::new(HashMap::new())),
            lost: Arc::default(),
            carried_on: Arc::default(),
            user_started: Arc::new(Mutex::new(HashSet::new())),
            greeting: Arc::default(),
            carrying: Arc::new(Mutex::new(HashMap::new())),
            typed: Arc::default(),
            confirming: Arc::new(Mutex::new(HashMap::new())),
            noting: Arc::new(Mutex::new(HashMap::new())),
            batching: Arc::new(Mutex::new(HashSet::new())),
            held: Arc::new(Mutex::new(HashSet::new())),
            batch_window: Arc::new(Mutex::new((BATCH_WAIT, BATCH_MAX))),
            running: Arc::new(Mutex::new(HashSet::new())),
            user_turns: Arc::new(Mutex::new(HashSet::new())),
            background,
            commands: crate::commands::CommandsHost::default(),
            mcp_status: crate::mcp_status::McpHost::default(),
            provider_servers,
            opencode: opencode_server::OpencodeServer::default(),
            usage,
            contexts: Arc::new(Mutex::new(HashMap::new())),
            idle: Arc::new(Mutex::new(HashMap::new())),
            episode_turns: Arc::new(Mutex::new(HashMap::new())),
            bot_windows: Arc::new(Mutex::new(HashMap::new())),
            sending_now: Arc::new(Mutex::new(HashSet::new())),
            limits: Arc::new(Mutex::new(HashMap::new())),
            resuming: Arc::new(Mutex::new(HashSet::new())),
            usage_levels: Arc::new(Mutex::new(HashMap::new())),
            settling: Arc::new(Mutex::new(HashSet::new())),
            closing: Arc::new(Mutex::new(HashMap::new())),
            naming: Arc::default(),
            dreaming: Arc::default(),
            browser_access: Arc::default(),
            #[cfg(test)]
            before_message: Arc::new(Mutex::new(None)),
            #[cfg(test)]
            before_settle: Arc::new(Mutex::new(None)),
            #[cfg(test)]
            before_ask_letter: Arc::new(Mutex::new(None)),
        }
    }

    /// The gate on the user's browser, once attached.
    pub fn browser_access(&self) -> Option<&crate::browser_access::Access> {
        self.browser_access.get()
    }

    /// The gate on the user's browser, which says what session waits on the user there.
    pub fn attach_browser_access(&self, access: &crate::browser_access::Access) {
        let _ = self.browser_access.set(access.clone());
    }

    /// Every session's background commands: crewd lists them, and hears
    /// when they change.
    pub fn background(&self) -> &crate::background::BackgroundHost {
        &self.background
    }

    /// The servers each provider CLI has on this machine: crewd lists them,
    /// turns them off in Crew, signs in to them, and hears when they change.
    pub fn provider_servers(&self) -> &crate::provider_servers::ProviderServers {
        &self.provider_servers
    }

    /// The plans' usage: crewd reads it, and hears when it changes.
    pub fn usage(&self) -> &crate::usage::UsageHost {
        &self.usage
    }

    /// Every folder's `/` menu: crewd hears when one changes.
    pub fn commands(&self) -> &crate::commands::CommandsHost {
        &self.commands
    }

    /// What a waiter on a child session sleeps on.
    pub fn waiters(&self) -> crate::session_events::Signal {
        self.signal.clone()
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn transcripts(&self) -> &TranscriptHub {
        &self.transcripts
    }

    /// The toolbox this host names tools from. Register a family here and the
    /// dispatcher that shares it runs it.
    pub fn toolbox(&self) -> crate::tools::Toolbox {
        self.toolbox.clone()
    }

    /// What a session is told before its turn (plan §6, §7): a bot, every
    /// turn; a child, on its first. The tools are the ones `tools/list`
    /// answers it with, by its kind, as its harness spells them; none when
    /// Crew's server is not there. The user's own session reads the same
    /// base: how Crew works, its workspace and its tools.
    pub(crate) fn persona(&self, session: &crate::session::Session, harness: Harness, mcp: bool, cwd: &str) -> Option<String> {
        let tools = self.prompt_tools(session, mcp);
        let workspace = crate::prompts::Workspace::read(&self.store, &session.workspace_id);
        if driven(session) == Some(Driven::User) {
            return Some(crate::prompts::user_session(harness, &tools, workspace.as_ref()));
        }
        if session.kind != "child" {
            // A run is the bot it runs for: its memory, its folder and its id are the bot's.
            let bot_id = crate::session::bot_of(session);
            let rules = crate::rules::list(&self.store, crate::rules::Owner::Bot(bot_id)).unwrap_or_default();
            let folder = self.bot_folder(session);
            let prompt = if session.kind == "routine" { crate::prompts::routine_run } else { crate::prompts::bot };
            return Some(prompt(&crate::prompts::Bot {
                name: &session.name,
                id: bot_id,
                description: &session.description,
                cwd,
                harness,
                tools: &tools,
                rules: &rules,
                workspace: workspace.as_ref(),
                folder: folder.as_deref(),
            }));
        }
        let date = self.today();
        let branch = crate::worktree::current_branch(cwd);
        let place = crate::prompts::Place { date: &date, cwd, branch: branch.as_deref() };
        let parent = session.parent_id.as_deref().and_then(|id| session::get(&self.store, id.to_string()).ok().flatten());
        let parent = match &parent {
            Some(row) if row.kind == "terminal" => crate::prompts::Parent::Terminal { name: &row.name, id: &row.id },
            Some(row) if row.kind == "child" => crate::prompts::Parent::Child { name: &row.name, id: &row.id },
            Some(row) => crate::prompts::Parent::Bot { name: &row.name, id: &row.id },
            None => crate::prompts::Parent::User,
        };
        Some(crate::prompts::session(&crate::prompts::Session {
            parent,
            place,
            harness,
            tools: &tools,
            // Claude's AskUserQuestion, Codex's user-input requests,
            // opencode's question forms and Grok's `ask_user_question` reach
            // the parent.
            question_tool: matches!(session.provider.as_str(), "claude" | "codex" | "opencode" | "grok"),
            workspace: workspace.as_ref(),
        }))
    }

    /// The tools `tools/list` answers `session` with, by its kind; none when
    /// Crew's server is not there.
    pub(crate) fn prompt_tools(&self, session: &crate::session::Session, mcp: bool) -> Vec<&'static str> {
        if !mcp {
            return Vec::new();
        }
        let kind = match session.kind.as_str() {
            "routine" => crate::caller::CallerKind::Routine,
            _ => crate::caller::Caller::from_session(session.clone()).kind(),
        };
        self.toolbox.visible_names(kind)
    }

    /// What the user wrote that a session's prompt carries, as it is now: for
    /// a bot, its name, description and rules and the workspace; for the rest,
    /// the workspace.
    fn prompt_parts(&self, session: &crate::session::Session) -> crate::prompts::Parts {
        let workspace = crate::prompts::Workspace::read(&self.store, &session.workspace_id);
        match driven(session) {
            Some(Driven::Bot) => {
                let rules = crate::rules::list(&self.store, crate::rules::Owner::Bot(crate::session::bot_of(session)))
                    .unwrap_or_default();
                crate::prompts::parts_of_bot(&session.name, &session.description, &rules, workspace.as_ref())
            }
            _ => crate::prompts::user_session_parts(workspace.as_ref()),
        }
    }

    /// The system prompt a session's conversation is given: the text it began
    /// with, as long as it is the same conversation, so every process or turn
    /// that carries it on hands the provider the same prefix. A conversation
    /// that is not the one the text was written for (the provider changed, the
    /// CLI began another) gets a fresh one. See [`crate::prompt_state`].
    /// None when the session is told nothing.
    pub(crate) fn system_prompt(
        &self,
        session: &crate::session::Session,
        harness: Harness,
        mcp: bool,
        cwd: &str,
    ) -> Option<String> {
        if driven(session).is_none() {
            return self.persona(session, harness, mcp, cwd);
        }
        let frozen = self.frozen_prompt(session, harness, mcp, cwd);
        Some(frozen.text).filter(|text| !text.is_empty())
    }

    /// The one place that writes a session's prompt row, so that its text and
    /// what it says of the user's parts come from the same render.
    fn frozen_prompt(
        &self,
        session: &crate::session::Session,
        harness: Harness,
        mcp: bool,
        cwd: &str,
    ) -> crate::prompt_state::Frozen {
        // The store's word, not the copy of the session a turn started with:
        // the provider may have bound its conversation since.
        let conversation = session::get(&self.store, session.id.clone())
            .ok()
            .flatten()
            .and_then(|row| row.provider_session_id)
            .filter(|id| !id.is_empty());
        let mut untold = false;
        if let Some(frozen) = crate::prompt_state::get(&self.store, &session.id) {
            // Claude and Codex are handed the prompt with every process or turn, so a session's from before it
            // was told how Crew works is written again, once. The others read theirs only as they begin.
            let outdated = driven(session) == Some(Driven::User)
                && matches!(session.provider.as_str(), "claude" | "codex")
                && crate::prompts::is_old_user_session(&frozen.text);
            if frozen.conversation == conversation && !outdated {
                return frozen;
            }
            // Codex reads the text of every turn. Claude records the one a conversation began with and sends that
            // until it compacts, whatever a later launch passes (measured on 2.1.354): it is told in a note.
            untold = outdated && frozen.conversation == conversation && conversation.is_some() && session.provider == "claude";
            crate::prompt_state::clear(&self.store, &session.id);
        }
        let base = self.prompt_parts(session);
        let frozen = crate::prompt_state::Frozen {
            conversation,
            text: self.persona(session, harness, mcp, cwd).unwrap_or_default(),
            seen: crate::prompts::Parts { untold, ..base.clone() },
            base,
        };
        crate::prompt_state::put(&self.store, &session.id, &frozen);
        frozen
    }

    /// How a turn opens, the one place that builds it: what the changes the
    /// agent asked for came to, told once (`confirmations`; sealed when the provider reads
    /// the turn, see [`TurnHost::confirm_carried`]), and what the user
    /// changed since its instructions were written (`instruction_notes`).
    pub(crate) fn prompt_turn(
        &self,
        session: &crate::session::Session,
        cwd: &str,
        carries: bool,
        command: Option<&str>,
    ) -> Opening {
        // Facts, not state, so they go even when the episode was cut. Not into a command, whose
        // message is the command alone: a session of the user's asks for confirmations too, and
        // the outcome waits, untold, for the next turn.
        let outcomes = if command.is_some() { Vec::new() } else { crate::confirmations::untold(&self.store, &session.id) };
        let rendered = (!outcomes.is_empty()).then(|| crate::confirmations::render(&outcomes));
        let outcome_ids = outcomes.iter().map(|outcome| outcome.id.clone()).collect();
        let mut notes = self.instruction_notes(session, cwd, carries, command);
        if command.is_none() {
            if let Some(said) = self.routines_said(session, carries) {
                notes = if notes.is_empty() { said } else { format!("{notes}\n\n{said}") };
            }
            if let Some(usage) = self.usage_note(session) {
                notes = if notes.is_empty() { usage } else { format!("{notes}\n\n{usage}") };
            }
        }
        Opening { outcomes: rendered, outcome_ids, notes }
    }

    /// What the bot's routines said in its chat that its conversation has not been told. A bot that starts
    /// a clean session reads it in the tail it is handed, and a bot that carries its session on reads it
    /// here, once: a note under the turn's heading. Told when the turn starts, as the instruction notes are
    /// not: the message is in its history either way.
    fn routines_said(&self, session: &crate::session::Session, carries: bool) -> Option<String> {
        if session.kind != "bot" {
            return None;
        }
        let reports = crate::routine::untold_for_bot(&self.store, &session.id).ok().filter(|reports| !reports.is_empty())?;
        let ids: Vec<String> = reports.iter().map(|report| report.id.clone()).collect();
        let _ = crate::routine::mark_told(&self.store, &ids);
        if !carries {
            return None;
        }
        let said: Vec<(String, String, String)> = reports
            .iter()
            .rev()
            .take(3)
            .rev()
            .map(|report| {
                (
                    report.routine_name.clone(),
                    crate::schedule::local_time(report.at),
                    crate::routine::clip(&report.text, crate::routine::SAID_CHARS),
                )
            })
            .collect();
        crate::prompts::routine_reports(&said)
    }

    /// The notes of what the user changed since a session's
    /// instructions were written, and the notes are what it now knows. A
    /// session whose conversation is not carried on gets a fresh prompt and
    /// no notes; one that carries on gets only what differs from what it was
    /// told. A turn that is a command, whose message is the command alone,
    /// leaves them for the next. Empty when there is nothing to say.
    pub(crate) fn instruction_notes(
        &self,
        session: &crate::session::Session,
        cwd: &str,
        carries: bool,
        command: Option<&str>,
    ) -> String {
        let harness = Harness::for_provider(&session.provider);
        let mcp = self.mcp().is_some();
        // Whatever an earlier turn left to be sealed is not this turn's.
        self.noting.lock().unwrap_or_else(|e| e.into_inner()).remove(&session.id);
        // A conversation that was never bound has not read the text it was written for:
        // there is nothing to carry notes on, and a row for it is written again.
        let unbound = session.provider_session_id.as_deref().map_or(true, str::is_empty);
        if !carries || unbound {
            crate::prompt_state::clear(&self.store, &session.id);
        }
        // Creates the row (no notes) when there is none or it is for another conversation.
        let frozen = self.frozen_prompt(session, harness, mcp, cwd);
        if command == Some("clear") && session.provider == "claude" {
            // The CLI starts a conversation that has none of the notes, and says its id only
            // with the next turn's init, after that turn's notes were built.
            crate::prompt_state::resend(&self.store, &session.id);
        }
        if !carries || unbound || command.is_some() {
            return String::new();
        }
        let now = self.prompt_parts(session);
        let changes = crate::prompt_state::diff(&frozen.seen, &now);
        if changes.is_empty() {
            return String::new();
        }
        let workspace = crate::prompts::Workspace::read(&self.store, &session.workspace_id);
        let mut notes = Vec::new();
        if changes.text {
            notes.push(crate::prompts::instructions_update(&frozen.text));
        }
        if driven(session) == Some(Driven::Bot) {
            let name = changes.name.then_some(session.name.as_str());
            let description = changes.description.then_some(session.description.as_str());
            notes.extend(crate::prompts::description_update(name, description));
        }
        if changes.workspace {
            notes.push(crate::prompts::workspace_update(workspace.as_ref()));
        }
        if driven(session) == Some(Driven::Bot) {
            let rules = crate::rules::list(&self.store, crate::rules::Owner::Bot(&session.id)).unwrap_or_default();
            let named = |ids: &[i64]| rules.iter().filter(|rule| ids.contains(&rule.id)).cloned().collect::<Vec<_>>();
            notes.extend(crate::prompts::memory_update(&named(&changes.added), &named(&changes.edited), &changes.removed));
        }
        // Known once the provider has read the turn; see `confirm_carried`.
        self.noting.lock().unwrap_or_else(|e| e.into_inner()).insert(session.id.clone(), (now, changes));
        notes.join("\n\n")
    }

    /// The bridge's call from a conversation's `SessionStart` hook (`crewd --hook`), answered for
    /// the methods that are the hook's and `None` for any other. After a compaction it hands
    /// back, as the context the model reads next, what the compaction took: the notes of what
    /// changed since the text it was written with (`<memory_update>`, `<workspace_update>`). They
    /// are told here, so the next turn does not say them again.
    pub fn compact_hook(&self, caller: &crate::caller::Caller, method: &str, params: &Value) -> Option<Result<Value, String>> {
        if method != crate::mcp::HOOK_METHOD {
            return None;
        }
        let told = |notes: String| Ok(if notes.is_empty() { json!({}) } else { json!({ "additionalContext": notes }) });
        let Some(session) = caller.session().filter(|session| session.provider == "claude") else {
            return Some(told(String::new()));
        };
        if params.get("source").and_then(Value::as_str) != Some("compact") {
            return Some(told(String::new()));
        }
        let cwd = params.get("cwd").and_then(Value::as_str).unwrap_or_default();
        // What the conversation was told after the text is gone with the compaction: from the text on.
        crate::prompt_state::resend(&self.store, &session.id);
        let notes = self.instruction_notes(session, cwd, carries_conversation(session), None);
        // The hook hands them over in the same breath: the model reads them as it goes on.
        self.seal_notes(&session.id);
        Some(told(notes))
    }

    pub fn set_runtime(&self, handle: tokio::runtime::Handle) {
        *self.runtime.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
    }

    pub fn override_binary(&self, name: &str, path: impl Into<String>) {
        self.binaries.lock().unwrap_or_else(|e| e.into_inner()).insert(name.to_string(), path.into());
    }

    /// Crew's MCP server is this binary instead of the one running the tests.
    #[cfg(test)]
    pub fn override_mcp_exe(&self, path: impl Into<String>) {
        *self.mcp_exe.lock().unwrap_or_else(|e| e.into_inner()) = Some(path.into());
    }

    /// A day to head turns with, instead of today.
    #[cfg(test)]
    pub fn override_today(&self, day: impl Into<String>) {
        *self.today.lock().unwrap_or_else(|e| e.into_inner()) = Some(day.into());
    }

    /// Today's date, as a turn is headed with it.
    fn today(&self) -> String {
        #[cfg(test)]
        if let Some(day) = self.today.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            return day;
        }
        crate::providers::today()
    }

    /// Look for Claude's conversations under `home` instead of `$HOME`.
    pub fn override_claude_home(&self, home: impl Into<std::path::PathBuf>) {
        *self.claude_home.lock().unwrap_or_else(|e| e.into_inner()) = Some(home.into());
    }

    /// Read Codex's config from `dir` instead of its own folder.
    #[cfg(test)]
    pub fn override_codex_home(&self, dir: impl Into<std::path::PathBuf>) {
        *self.codex_home.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir.into());
    }

    /// The home a test handed in for Claude's files, if one did.
    pub(super) fn claude_home_override(&self) -> Option<std::path::PathBuf> {
        self.claude_home.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Claude's own config folder: `.claude` under the home a test handed in,
    /// else the CLI's default.
    fn claude_default_dir(&self) -> Option<std::path::PathBuf> {
        match self.claude_home.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            Some(home) => Some(home.join(".claude")),
            None => crate::agent_accounts::default_claude_dir(),
        }
    }

    /// The config folder session `id`'s Claude conversation is in.
    fn claude_dir_of(&self, session_id: &str) -> Option<std::path::PathBuf> {
        crate::agent_accounts::session_claude_dir(&self.store, session_id).or_else(|| self.claude_default_dir())
    }

    /// `cwd` as given, and as the path it resolves to (what the CLI sees).
    fn claude_cwds(cwd: &str) -> Vec<String> {
        let resolved = std::fs::canonicalize(cwd).ok().map(|path| path.to_string_lossy().into_owned());
        let mut cwds = vec![cwd.to_string()];
        cwds.extend(resolved.filter(|resolved| resolved != cwd));
        cwds
    }

    /// Whether Claude already holds conversation `id` for a run in `cwd`, in
    /// config folder `dir`: its file is under the project folder it files `cwd` in.
    fn claude_holds(&self, dir: Option<&std::path::Path>, cwd: &str, id: &str) -> bool {
        let Some(dir) = dir else {
            return false;
        };
        Self::claude_cwds(cwd).iter().any(|cwd| crate::provider_session::claude_transcript(dir, cwd, id).is_file())
    }

    /// The config folder session's workspace runs Claude on now (None: the
    /// default), with its conversation brought there from wherever it was.
    fn claude_account(&self, session: &crate::session::Session, cwd: &str, ids: &[&str]) -> Option<std::path::PathBuf> {
        let to = crate::agent_accounts::workspace_claude(&self.store, &session.workspace_id).ok().flatten();
        let default = self.claude_default_dir();
        let from = self.claude_dir_of(&session.id);
        if let (Some(from), Some(target)) = (&from, to.clone().or_else(|| default.clone())) {
            let mut cwds = Self::claude_cwds(cwd);
            // A worktree that went away filed it under the folder it was in.
            if let Some(worktree) = session.worktree.as_deref().filter(|worktree| *worktree != cwd) {
                cwds.push(worktree.to_string());
            }
            crate::agent_accounts::move_conversation(from, &target, &cwds, ids);
        }
        if let Err(error) = crate::agent_accounts::set_session_claude_dir(&self.store, &session.id, to.as_deref()) {
            tracing::warn!(%error, session_id = %session.id, "turns.claude_account");
        }
        to
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Live>> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The runtime, out of its lock. Matching on the lock's guard would keep
    /// it held for the whole arm — for `block_on`, the whole turn — and every
    /// other session's timers and turns would wait on it: one agent stopped on
    /// an approval froze every other agent's finish.
    fn handle(&self) -> Option<tokio::runtime::Handle> {
        self.runtime.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn after(&self, dur: Duration, f: impl FnOnce() + Send + 'static) {
        if let Some(handle) = self.handle() {
            handle.spawn(async move {
                tokio::time::sleep(dur).await;
                f();
            });
        } else {
            thread::spawn(move || {
                thread::sleep(dur);
                f();
            });
        }
    }

    fn block_on<T>(&self, fut: impl Future<Output = T> + Send) -> T {
        if let Some(handle) = self.handle() {
            handle.block_on(fut)
        } else {
            tokio::runtime::Builder::new_current_thread().enable_all().build().expect("runtime").block_on(fut)
        }
    }

    fn stop_requested(&self, session_id: &str) -> bool {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id)
    }

    fn mark_stop(&self, session_id: &str) {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string());
    }

    fn clear_stop(&self, session_id: &str) {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
    }

    pub fn start(&self, params: TurnStart) -> Result<TurnStarted, String> {
        self.begin(params, Vec::new(), false, false)
    }

    /// The turn a new bot opens its chat with: hidden, in its own conversation, on its own model. `by` is the bot
    /// that made it at the user's request, `None` when the user made it in the window. Nothing happens, and it is not
    /// an error, unless it is a bot nobody has talked to or written to yet; the app's own notes, such as who made it,
    /// are not anyone talking. `true` when the greeting started.
    pub fn greet(&self, session: &crate::session::Session, by: Option<&str>, locale: Option<&str>) -> Result<bool, String> {
        if session.kind != "bot"
            || self.is_running(&session.id)
            || self
                .transcripts
                .read(&session.id, |blocks| blocks.iter().any(|block| block.role != crew_protocol::BlockRole::System))
            || mailbox::waiting_count(&self.store, &session.id)? > 0
        {
            return Ok(false);
        }
        let others: Vec<String> = session::list(&self.store, session.workspace_id.clone())?
            .iter()
            .filter(|other| other.kind == "bot" && other.id != session.id)
            .map(|other| crate::prompts::other_bot_line(&other.name, &other.description))
            .collect();
        let apps: Vec<String> =
            self.connector_servers(session, self.mcp().as_ref()).into_iter().map(|server| server.name).collect();
        let described = !session.description.trim().is_empty();
        let text = crate::prompts::first_message(&session.name, by, described, &others, &apps, locale);
        let started = self.start(TurnStart {
            session_id: session.id.clone(),
            cwd: session::cwd(&self.store, session)?,
            text,
            files: None,
            mentions: None,
            hidden: Some(true),
            from_bot: None,
            sent_at: None,
            nonce: None,
            letter_id: None,
            mode: None,
            command: None,
            skills: None,
        });
        match started {
            // Someone wrote to it between the look and the start: that turn is its first.
            Err(error) if error == ALREADY_RUNNING => Ok(false),
            started => started.map(|_| true),
        }
    }

    /// A turn the user's message starts: [`TurnHost::start`], marked as one the
    /// user wrote in.
    fn start_user_turn(&self, params: TurnStart) -> Result<TurnStarted, String> {
        self.begin(params, Vec::new(), true, false)
    }

    /// The message of this send is on disk: the id that sent it is spent, whatever happens next.
    fn keep_nonce(&self, session_id: &str, nonce: Option<&str>) {
        if let Some(nonce) = nonce {
            let _ = crate::messages::keep_nonce(&self.store, session_id, nonce);
        }
    }

    /// Sends a bot, again, what its user typed into a turn a stopped daemon never saw it take: the only
    /// copy of it is the chat's line, and no letter brings it back.
    fn say_again(&self) {
        for key in crate::store::keys(&self.store, TYPED.to_string()).unwrap_or_default() {
            let session_id = key[TYPED.len()..].to_string();
            let kept = crate::store::get(&self.store, key.clone()).ok().flatten();
            let Some(Typed { at, turn }) = kept.and_then(|kept| serde_json::from_str(&kept).ok()) else {
                let _ = crate::store::delete(&self.store, key);
                continue;
            };
            if session::get(&self.store, session_id.clone()).ok().flatten().is_none() {
                let _ = crate::store::delete(&self.store, key);
                continue;
            }
            let written = self.transcripts.read(&session_id, |blocks| {
                blocks.iter().any(|block| {
                    block.role == crew_protocol::BlockRole::User
                        && block.from_bot.is_none()
                        && block.hidden != Some(true)
                        && block.text == turn.text
                        && block.at.is_some_and(|written| written >= at)
                })
            });
            if let Err(error) = self.begin(turn, Vec::new(), true, written) {
                tracing::warn!(session_id = %session_id, error = %crate::trace::error_text(&error), "turn.not_said_again");
            }
        }
    }

    /// Whether the user wrote in the turn this session has running: what lets
    /// a bot save, change or remove an entry of the user's memory.
    pub fn user_wrote_this_turn(&self, session_id: &str) -> bool {
        self.user_turns.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id)
    }

    /// A message the user sent from the window.
    ///
    /// To a child or to the user's own session it is a letter from the user
    /// (so the pair "You ⇄ child" has its thread, and a child's parent sees a
    /// line where the user wrote to it), and what becomes of it depends on
    /// the session (plan decisions 30–32):
    /// - Idle, nothing held: a turn of its own, whatever `mode` says.
    /// - A turn running, and the provider takes a message into one (Claude,
    ///   Codex) and `mode` is not `queue`: steered into it. Its echo marks the
    ///   letter delivered. A turn that ends before reading it gives it back to
    ///   the queue, unless the CLI still holds it to start a turn of its own
    ///   on (Claude, after a result), where its echo is read.
    /// - Otherwise it waits in the queue, to go with whatever else waits as
    ///   one turn when the running one ends. `steer` where the provider cannot
    ///   take one falls back to this. A message with a command or skills
    ///   always waits (see [`TurnHost::hand_in`]), and one with a command goes
    ///   as a turn of its own.
    /// - Idle, but with letters held (a stop leaves the queue to the user):
    ///   this message is the user saying go on. It joins the queue, and all of
    ///   it goes as one turn, in order.
    ///
    /// To a bot it is the same, but an idle bot's turn carries no letter: what
    /// the user typed is the turn's own message, as it always was. A message
    /// that is hidden or another bot's only ever starts a turn.
    pub fn start_by_user(&self, mut params: TurnStart) -> Result<TurnStarted, String> {
        params.letter_id = None;
        let session = session::get(&self.store, params.session_id.clone())?.ok_or_else(|| "Session not found".to_string())?;
        // Read only: nothing is queued or written for a retired provider's session.
        session::refuse_closed(&self.store, &session)?;
        // A window goes by the workspace's folder, which the session may be older than: a provider
        // keeps a conversation by the folder it runs in, and would not find it in another.
        params.cwd = session::cwd(&self.store, &session)?;
        if params.hidden != Some(true) && params.from_bot.is_none() {
            self.store.user_wrote(&session.id, params.nonce.as_deref());
        }
        let drive = driven(&session);
        if drive.is_none() || params.hidden == Some(true) || params.from_bot.is_some() {
            return self.start(params);
        }
        self.user_wrote(&session.id);
        let mode = match params.mode.as_deref() {
            None | Some("auto") => SendMode::Auto,
            Some("steer") => SendMode::Steer,
            Some("queue") => SendMode::Queue,
            Some(other) => return Err(format!("mode is auto, steer or queue, not \"{other}\"")),
        };
        // Before anything holds the message: its letter, the chat and the provider all name the same paths.
        params.files = params.files.map(|files| crate::library::received(&self.store, &session, files));
        // Steers the last turn ended without reading, still held while the CLI
        // might start its own turn on them, go back in the box ahead of this
        // message: they go first, in the same turn as it or before it. A CLI
        // asked to let go of them answers on its own thread, and this message
        // waits in the box behind them meanwhile.
        if let Some(taken) = self.take_unread(&session.id, None) {
            if taken.working {
                let host = self.clone();
                let id = session.id.clone();
                thread::spawn(move || host.settle_unread(&id, taken, 0, true));
            } else {
                self.settle_unread(&session.id, taken, 0, false);
            }
        }
        if !self.is_running(&session.id) && mailbox::waiting_count(&self.store, &session.id)? == 0 {
            let started = if drive == Some(Driven::Bot) {
                self.start_user_turn(params.clone()).map(|started| TurnStarted { delivery: Some("started".into()), ..started })
            } else {
                self.start_with_letter(&session, params.clone())
            };
            match started {
                // A turn began between the look and the start: this message is
                // for the one that is running.
                Err(error) if error == ALREADY_RUNNING => {}
                started => return started,
            }
        }
        self.hand_in(&session, params, mode)
    }

    /// The turn a message starts on an idle session, with the message as the
    /// letter it carries.
    fn start_with_letter(&self, session: &crate::session::Session, mut params: TurnStart) -> Result<TurnStarted, String> {
        let files = params.files.clone().unwrap_or_default();
        let letter = mailbox::record_claimed_with_files(
            &self.store,
            &session.id,
            &mailbox::user(),
            &params.text,
            files,
            dispatch_of(&params),
        )?;
        self.keep_nonce(&session.id, params.nonce.as_deref());
        params.letter_id = Some(letter.id.clone());
        match self.start_user_turn(params) {
            Ok(started) => {
                self.tell_parent(session, &letter.id);
                Ok(TurnStarted { delivery: Some("started".into()), letter_id: Some(letter.id), ..started })
            }
            Err(error) => {
                let _ = mailbox::dispose(&self.store, &letter.id);
                Err(error)
            }
        }
    }

    /// A message for a session that has a turn, or letters held: steered into
    /// the turn where the provider takes that, else in the queue. Whatever the
    /// queue holds goes over at once if nothing runs. A message with a command
    /// is a turn of its own and one with skills needs them loaded ahead (a
    /// steer is not known to expand them), so neither is ever steered.
    fn hand_in(&self, session: &crate::session::Session, params: TurnStart, mode: SendMode) -> Result<TurnStarted, String> {
        let id = session.id.as_str();
        let files = attached(&params);
        let dispatch = dispatch_of(&params);
        let mut written = None;
        if mode != SendMode::Queue && dispatch.is_none() && STEERABLE.contains(&session.provider.as_str()) && self.is_running(id)
        {
            // Claimed by the turn it is written into: read, it is delivered;
            // not taken, it is released and waits like any other.
            let letter =
                mailbox::record_claimed_with_files(&self.store, id, &mailbox::user(), &params.text, files.clone(), None)?;
            self.keep_nonce(id, params.nonce.as_deref());
            match self.steer_files(id, &params.text, mailbox::user(), Some(letter.id.clone()), files.clone(), Vec::new()) {
                Ok(()) => {
                    self.tell_parent(session, &letter.id);
                    return Ok(TurnStarted { working: true, delivery: Some("steered".into()), letter_id: Some(letter.id) });
                }
                Err(_) => {
                    mailbox::release(&self.store, &letter.id)?;
                    written = Some(letter);
                }
            }
        }
        let letter = match written {
            Some(letter) => letter,
            None => mailbox::enqueue_with_files(&self.store, id, &mailbox::user(), &params.text, files, dispatch)?,
        };
        self.keep_nonce(id, params.nonce.as_deref());
        self.tell_parent(session, &letter.id);
        // Behind a turn that ended meanwhile, or onto a queue a stop held.
        let started = self.drain_mailbox(id);
        Ok(TurnStarted {
            working: true,
            delivery: Some(if started { "started" } else { "queued" }.into()),
            letter_id: Some(letter.id),
        })
    }

    /// The line a child's parent sees where the user wrote to its child.
    fn tell_parent(&self, session: &crate::session::Session, letter_id: &str) {
        if session.kind != "child" {
            return;
        }
        let parent = session.parent_id.as_deref().and_then(|id| session::get(&self.store, id.to_string()).ok().flatten());
        if let Some(parent) = parent.filter(|parent| parent.kind == "bot" || parent.kind == "child") {
            self.transcripts.append_system_letter(&parent.id, &format!("You wrote to {}", session.name), letter_id);
        }
    }

    /// "Send now" on a letter the user has waiting: it goes to the head of the
    /// queue, the turn that is running is stopped, and the queue goes over as
    /// one turn headed by it. The rest of the queue goes with it, rather than
    /// waiting for a second turn straight after: that turn would begin the
    /// moment this one ended, with the same messages the user had queued
    /// behind it, only later.
    pub fn send_now(&self, session_id: &str, letter_id: &str) -> Result<TurnStarted, String> {
        let session = session::get(&self.store, session_id.to_string())?.ok_or_else(|| "Session not found".to_string())?;
        session::refuse_closed(&self.store, &session)?;
        if driven(&session).is_none() {
            return Err(format!("{} has no queue of the user's to send from.", session.name));
        }
        mailbox::send_first(&self.store, session_id, letter_id)?;
        Ok(self.stop_and_hand_over(session_id, letter_id))
    }

    /// `interrupt_session` with a message: the letter (anyone's) goes to the
    /// head of the box, the running turn stops, and the queue goes over as
    /// one turn headed by it, as for Send now.
    pub fn interrupt_with(&self, session_id: &str, letter_id: &str) -> Result<TurnStarted, String> {
        let session = session::get(&self.store, session_id.to_string())?.ok_or_else(|| "Session not found".to_string())?;
        session::refuse_closed(&self.store, &session)?;
        if driven(&session).is_none() {
            return Err(format!("{} is not a session Crew drives.", session.name));
        }
        mailbox::reorder(&self.store, session_id, &[letter_id.to_string()])?;
        Ok(self.stop_and_hand_over(session_id, letter_id))
    }

    fn stop_and_hand_over(&self, session_id: &str, letter_id: &str) -> TurnStarted {
        if self.is_running(session_id) {
            self.sending_now.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string());
            self.cancel(session_id, true, "interrupt_with_message");
        }
        // The stop's own end hands the queue over; with no turn left to wait
        // for (none was running, or it ended meanwhile) it goes now.
        let started = !self.is_running(session_id) && {
            self.sending_now.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
            self.drain_mailbox(session_id)
        };
        TurnStarted {
            working: true,
            delivery: Some(if started { "started" } else { "queued" }.into()),
            letter_id: Some(letter_id.to_string()),
        }
    }

    /// Who started a subagent's turn decides where its report goes (plan
    /// decision 3): a turn the user alone started, by writing in its tab, is
    /// reported only to the user. Any other (the parent's prompt or message,
    /// another session's, or Crew carrying a broken turn on) goes to the
    /// parent as before. Read when the turn ends; an adopted turn nobody sent
    /// keeps what the last one said.
    fn note_starter(&self, params: &TurnStart, letters: &[mailbox::Letter]) {
        let from_user = |from: &crew_protocol::BotRef| from.kind.as_deref() == Some("user");
        let user_only = if letters.is_empty() {
            params.hidden != Some(true) && params.from_bot.as_ref().map_or(true, from_user)
        } else {
            letters.iter().all(|letter| from_user(&letter.from))
        };
        let mut started = self.user_started.lock().unwrap_or_else(|e| e.into_inner());
        if user_only {
            started.insert(params.session_id.clone());
        } else {
            started.remove(&params.session_id);
        }
    }

    /// Start a turn. With `letters`, the turn carries them: each goes in the
    /// transcript as its own message, with its own sender, and the model is
    /// handed their envelopes one after the other. They count as delivered
    /// when this turn ends. A hidden text beside them, what Crew says of the
    /// turn itself, goes ahead.
    /// `written`: the chat already has this message, from before a restart.
    fn begin(
        &self,
        params: TurnStart,
        letters: Vec<mailbox::Letter>,
        by_user: bool,
        written: bool,
    ) -> Result<TurnStarted, String> {
        let id = params.session_id.clone();
        let claimed = Cell::new(false);
        crate::fault::contain(|| self.begin_claimed(params, letters, by_user, written, &claimed)).unwrap_or_else(|_| {
            // It failed on its way to a turn: the session is free for the next one, and nothing of this
            // one is sent again after a restart, since whoever sent it is told here.
            if claimed.get() {
                self.typed.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                self.confirming.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                self.carrying.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                let _ = crate::store::delete(&self.store, format!("{TYPED}{id}"));
                self.transcripts.set_working(&id, false);
                self.transcripts.set_status(&id, "idle", None);
                self.running.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            }
            Err(crate::fault::FAILED.into())
        })
    }

    fn begin_claimed(
        &self,
        mut params: TurnStart,
        letters: Vec<mailbox::Letter>,
        by_user: bool,
        written: bool,
        claimed: &Cell<bool>,
    ) -> Result<TurnStarted, String> {
        let session = session::get(&self.store, params.session_id.clone())?.ok_or_else(|| "Session not found".to_string())?;
        // Every turn starts here, whoever asked: a retired provider's session takes none.
        session::refuse_closed(&self.store, &session)?;
        let Some(drive) = driven(&session) else {
            return Err(format!("{} is not a session Crew drives.", session.name));
        };
        {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            let live = self.lock().get(&params.session_id).is_some_and(|live| match live {
                Live::Claude(row) => row.active,
                Live::Codex(row) => row.active,
                Live::Grok(row) => row.active,
                Live::Opencode(row) => row.active,
            });
            if live || !running.insert(params.session_id.clone()) {
                return Err(ALREADY_RUNNING.into());
            }
            claimed.set(true);
        }
        self.clear_stop(&params.session_id);
        // It has a turn again, whoever asked: if the limit still holds, this one says so.
        crate::wakes::clear_limit(&self.store, &params.session_id);
        {
            let greets = session.kind == "bot"
                && params.hidden == Some(true)
                && params.text.starts_with(&crate::prompts::tag::open(crate::prompts::tag::FIRST_MESSAGE, &[]));
            let mut greeting = self.greeting.lock().unwrap_or_else(|e| e.into_inner());
            if greets {
                greeting.insert(params.session_id.clone());
            } else {
                greeting.remove(&params.session_id);
            }
        }
        {
            // Set or cleared here, once the turn is ours, so a mark a turn that
            // failed to start left cannot reach the next.
            let user = by_user || letters.iter().any(|letter| typed_by_user(&letter.from));
            let mut marked = self.user_turns.lock().unwrap_or_else(|e| e.into_inner());
            if user {
                marked.insert(params.session_id.clone());
            } else {
                marked.remove(&params.session_id);
            }
        }
        if drive == Driven::Child {
            self.note_starter(&params, &letters);
        }
        let mut cut = None;
        let run = session.kind == "routine";
        let session = if drive == Driven::Bot {
            // A bot is offered no command of its provider's (see `CommandsHost::menu`).
            params.command = None;
            // Carried on or cut here, before anything asks whether it carries. A routine's run has no
            // episode: its conversation is made for the run and goes with it.
            if run {
                session
            } else {
                let (session, cutting) = self.bot_episode_start(session, &params.cwd);
                if let Some(turn) = self.episode_turns.lock().unwrap_or_else(|e| e.into_inner()).get(&session.id) {
                    // Its new conversation may start in another folder.
                    params.cwd = turn.cwd.clone();
                }
                cut = cutting;
                session
            }
        } else {
            session
        };
        let carries = carries_conversation(&session);
        // Read before the new message is appended: the tail is what the bot
        // is reminded of, and this turn is not history yet. A bot's is read
        // even when it carries on, for a provider that turns out not to hold
        // the conversation any more. Any other session is handed none.
        // A run is handed no tail and no header: it has nothing before its job.
        let trail = (drive == Driven::Bot && !run).then(|| {
            self.transcripts.read(&params.session_id, |blocks| {
                working_set::history(blocks, crate::prompts::Harness::for_provider(&session.provider))
            })
        });
        // A new bot has no description and has not answered the user yet: this turn, if the user
        // is in it, is its first conversation. Read before this turn's blocks are written.
        // `/clear` starts a conversation with nothing in it.
        if params.command.as_deref() == Some("clear") && session.provider == "claude" {
            self.forget_context(&params.session_id);
        }
        let new_bot = drive == Driven::Bot
            && session.description.trim().is_empty()
            && self.transcripts.read(&params.session_id, |blocks| !has_answered_the_user(blocks));
        if let Some((message, kind)) = cut.as_ref().and_then(crate::bot_episode::Cut::note) {
            self.transcripts.apply(&params.session_id, HarnessEvent::SessionNote { message, kind: Some(kind) });
        }
        // Each letter is a block of its own; otherwise the turn's text is one.
        let hidden = params.hidden.unwrap_or(false);
        let ahead = (hidden && !letters.is_empty() && !params.text.is_empty()).then(|| std::mem::take(&mut params.text));
        let appended = letters.len().max(1) + usize::from(ahead.is_some());
        // Kept before the line is written, so no moment has the line and nothing that would send it.
        let typed_here = by_user
            && drive == Driven::Bot
            && session.kind == "bot"
            && letters.is_empty()
            && !hidden
            && params.from_bot.is_none()
            && params.letter_id.is_none();
        if typed_here && !written {
            let kept = Typed { at: crate::store::now_millis(), turn: params.clone() };
            if let Ok(kept) = serde_json::to_string(&kept) {
                let _ = crate::store::set(&self.store, format!("{TYPED}{}", params.session_id), kept);
                self.keep_nonce(&params.session_id, params.nonce.as_deref());
            }
        }
        // A letter handed over again after a restart, or after a turn that never read it, has its line.
        let shown = |letter: &str| {
            self.transcripts.read(&params.session_id, |blocks| {
                blocks
                    .iter()
                    .any(|block| block.role == crew_protocol::BlockRole::User && block.letter_id.as_deref() == Some(letter))
            })
        };
        if !letters.is_empty() {
            if let Some(ahead) = &ahead {
                self.transcripts.append_user(&params.session_id, ahead, true, None, None);
            }
            // The transcript keeps each letter as it was written, under the
            // name of whoever wrote it; the envelopes are for the model. What
            // the user typed is their message, not mail, and keeps its files.
            for letter in &letters {
                if shown(&letter.id) {
                    continue;
                }
                if typed_by_user(&letter.from) {
                    self.transcripts.append_user(
                        &params.session_id,
                        &letter.text,
                        false,
                        Some(letter.files.clone()),
                        Some(letter.id.clone()),
                    );
                } else {
                    self.transcripts.append_from_bot(
                        &params.session_id,
                        &letter.text,
                        letter.from.clone(),
                        Some(letter.id.clone()),
                        mailbox::letter_kind(&self.store, &letter.id),
                    );
                }
            }
            // A command is the whole message, so its letter goes as typed even
            // to a child, whose other letters from the user are enveloped.
            let as_typed = |letter: &mailbox::Letter| {
                is_own(drive, letter)
                    || (letter.dispatch.as_ref().is_some_and(|dispatch| dispatch.command.is_some())
                        && typed_by_user(&letter.from))
            };
            params.text = ahead
                .into_iter()
                .chain(letters.iter().map(|letter| {
                    if as_typed(letter) {
                        letter.text.clone()
                    } else {
                        mailbox::render(letter, session.parent_id.as_deref(), self.spend_by(&letter.from))
                    }
                }))
                .collect::<Vec<_>>()
                .join("\n\n");
            // What the batch asks of the provider: a command letter is a batch
            // of its own (see `mailbox::claim_batch`), so it is the one letter
            // and its command; otherwise the skills of every letter.
            let asks = |letter: &mailbox::Letter| letter.dispatch.clone().unwrap_or_default();
            params.command = letters.iter().find_map(|letter| asks(letter).command).filter(|_| drive != Driven::Bot);
            let mut skills: Vec<String> = Vec::new();
            for skill in letters.iter().flat_map(|letter| asks(letter).skills) {
                if !skills.contains(&skill) {
                    skills.push(skill);
                }
            }
            params.skills = Some(skills).filter(|skills| !skills.is_empty());
        } else {
            let there = written || params.letter_id.as_deref().is_some_and(shown);
            match params.from_bot.clone() {
                Some(from) => {
                    // The transcript keeps the letter as it was written: the
                    // envelope is for the model, and the sender's name is already
                    // on the block for the reader.
                    if !there {
                        self.transcripts.append_from_bot(
                            &params.session_id,
                            &params.text,
                            from.clone(),
                            params.letter_id.clone(),
                            params.letter_id.as_deref().and_then(|id| mailbox::letter_kind(&self.store, id)),
                        );
                    }
                    params.text = mailbox::envelope(
                        &from,
                        &params.text,
                        (!carries || drive == Driven::Bot).then(|| params.sent_at.unwrap_or_else(crate::store::now_millis)),
                        session.parent_id.as_deref(),
                    );
                }
                None if there => {}
                None => self.transcripts.append_user(
                    &params.session_id,
                    &params.text,
                    hidden,
                    params.files.clone(),
                    params.letter_id.clone(),
                ),
            }
        }
        self.keep_nonce(&params.session_id, params.nonce.as_deref());
        // How the turn opens: what the changes it asked for came to, and what the user changed
        // since its instructions were written. A message that joins a turn already running (a
        // steer) carries none: the next turn does.
        let mut opening = self.prompt_turn(&session, &params.cwd, carries, params.command.as_deref());
        // Only that turn is told, and not as something the bot has seen (`seen` is untouched), so
        // the next one does not bring it again.
        if new_bot && self.user_wrote_this_turn(&params.session_id) {
            let first = crate::prompts::first_turn();
            opening.notes = if opening.notes.is_empty() { first } else { format!("{}\n\n{first}", opening.notes) };
        }
        if drive != Driven::Bot {
            // Ahead of the message, after its block in the transcript was written.
            if let Some(ahead) = opening.ahead_of_message() {
                params.text = format!("{ahead}\n\n{}", params.text.trim_start());
            }
        }
        // Under the tail, the header of this turn names the blocks its message
        // took, numbered as the trail's messages are, the day and the branch.
        let history = trail.map(|trail| {
            let last = self.transcripts.len(&params.session_id);
            let first = (last + 1).saturating_sub(appended).max(1);
            let date = self.today();
            let branch = crate::worktree::current_branch(&params.cwd);
            let turn = working_set::Turn { first, last, date: &date, branch: branch.as_deref() };
            // What the changes came to is read above the header, with the tail; what the user
            // changed goes under it.
            let trail = match &opening.outcomes {
                Some(told) => Some(match trail {
                    Some(trail) => format!("{trail}\n\n{told}"),
                    None => told.clone(),
                }),
                None => trail,
            };
            Memory {
                trail: working_set::with_turn(trail, &turn, &opening.notes),
                header: working_set::with_turn(opening.outcomes.clone(), &turn, &opening.notes),
            }
        });
        self.transcripts.set_working(&params.session_id, true);
        self.transcripts.set_status(&params.session_id, "working", session.provider_session_id.as_deref());
        #[cfg(test)]
        assert!(!params.text.contains(mailbox_tests::PROVOKES), "provoked");
        let host = self.clone();
        // A letter handed over with the turn rather than through the box (a
        // first prompt, the user writing to a child) is delivered with it too.
        if let Some(id) = params.letter_id.as_deref() {
            let _ = mailbox::claim_id(&self.store, id);
        }
        let letters_from_others: Vec<String> =
            letters.iter().filter(|letter| letter.from.kind.as_deref() != Some("user")).map(|letter| letter.id.clone()).collect();
        let mine: Vec<String> = letters
            .iter()
            .filter(|letter| typed_by_user(&letter.from))
            .map(|letter| letter.id.clone())
            .chain(params.letter_id.clone().filter(|_| by_user))
            .collect();
        if !mine.is_empty() {
            self.typed.lock().unwrap_or_else(|e| e.into_inner()).insert(params.session_id.clone(), mine);
        }
        let carried: Vec<String> = letters.into_iter().map(|letter| letter.id).chain(params.letter_id.clone()).collect();
        // Only the letters of other sessions are held back until the provider
        // confirms them: what the user typed is on their screen already.
        if !opening.outcome_ids.is_empty() {
            self.confirming
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(params.session_id.clone(), opening.outcome_ids.clone());
        }
        let held_back: Vec<String> = letters_from_others;
        if !held_back.is_empty() {
            self.carrying.lock().unwrap_or_else(|e| e.into_inner()).insert(params.session_id.clone(), held_back);
        }
        thread::spawn(move || {
            host.run_turn(session, params, history, carried);
        });
        Ok(TurnStarted { working: true, delivery: None, letter_id: None })
    }

    /// Stops what the session does and what it was going to do by itself.
    pub fn stop(&self, session_id: &str) -> Result<(), String> {
        crate::wakes::clear_limit(&self.store, session_id);
        crate::wakes::cancel(&self.store, session_id);
        let no_turn = !self.is_running(session_id) && !self.is_settling(session_id);
        self.cancel(session_id, true, "stop");
        if no_turn {
            self.settle_turnless_child(session_id);
        }
        Ok(())
    }

    /// A subagent with no turn that still reads as starting or working has
    /// nothing to interrupt, and no turn's end will ever say otherwise:
    /// stopping it is what ends that. One whose last event says how it ended
    /// keeps it.
    fn settle_turnless_child(&self, session_id: &str) {
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else {
            return;
        };
        let stale = match session.status.as_str() {
            "starting" | "working" => true,
            "idle" => session.last_event.is_none(),
            _ => false,
        };
        if session.kind == "child" && stale {
            self.transcripts.append_system(session_id, "Stopped", NoteKind::Quiet);
            self.transcripts.set_status(session_id, "idle", None);
            self.transcripts.flush(session_id);
            self.child_event(&session, "turn", "stopped");
            self.pass_up_unanswered(session_id, true);
        }
    }

    /// What a session's turn left running in the background.
    pub fn background_list(&self, session_id: &str) -> crew_protocol::BackgroundList {
        self.background.list(session_id)
    }

    /// The `/` menu a session offers: its provider's commands and skills in its
    /// folder, after Crew's own actions. A live Claude keeps its folder's
    /// catalog current, so once one is held it is answered as it stands. With
    /// no process up, a catalog older than [`crate::commands::MAX_AGE_MS`] (or
    /// none) is read again by starting the CLI with no turn, which takes a
    /// moment, so this is for a thread that may wait. A CLI that cannot be
    /// asked leaves the menu to Crew's actions. A bot's has the skills alone
    /// of what its provider lists (see [`crate::commands::CommandsHost::menu`]).
    pub fn commands_list(&self, session_id: &str) -> Result<crew_protocol::CommandCatalog, String> {
        let session = session::get(&self.store, session_id.to_string())?.ok_or("No such session")?;
        let cwd = session::cwd(&self.store, &session)?;
        if session.provider == "claude" {
            let now = crate::store::now_millis();
            let source = crate::commands::source("claude", session::runs_as_bot(&session));
            let live =
                matches!(self.lock().get(session_id), Some(Live::Claude(live)) if live.menu_cwd.as_deref() == Some(cwd.as_str()));
            let held = if live { self.commands.holds(source, &cwd) } else { self.commands.is_fresh(source, &cwd, now) };
            if !held {
                if let Err(error) = self.probe_claude_commands(&session, &cwd, false) {
                    tracing::warn!(error = %crate::trace::error_text(&error.to_string()), "commands.probe_failed");
                }
            }
        }
        // opencode's server answers for any folder; it is read when nothing
        // fresh is held, and again whenever it says the folder's changed.
        if session.provider == "opencode" && !self.commands.is_fresh("opencode", &cwd, crate::store::now_millis()) {
            if let Err(error) = self.opencode_menu(Some(session_id), &cwd) {
                tracing::warn!(error = %crate::trace::error_text(&error.to_string()), "commands.probe_failed");
            }
        }
        Ok(self.menu_of(&session, &cwd))
    }

    /// The catalog as the session's window shows it now, without reading
    /// anything.
    fn menu_of(&self, session: &session::Session, cwd: &str) -> crew_protocol::CommandCatalog {
        self.menu_in(&session.provider, cwd, self.offers_fast(session), session::runs_as_bot(session))
    }

    fn menu_in(&self, provider: &str, cwd: &str, fast: bool, bot: bool) -> crew_protocol::CommandCatalog {
        self.commands.menu(provider, cwd, fast, bot, crate::store::now_millis())
    }

    /// Whether the `/` menu lists `/fast` in this session: only where its
    /// account is known to have it, as last read. This does not ask again,
    /// which would start a CLI for a menu.
    fn offers_fast(&self, session: &session::Session) -> bool {
        match session.provider.as_str() {
            "claude" => crate::provider_session::claude_offers_fast(self.workspace_claude_dir(session).as_deref()),
            "codex" => crate::provider_session::codex_offers_fast(&session.model),
            _ => false,
        }
    }

    /// Whether a session set to Fast asks its account for it: unless it is
    /// known not to have it, as a turn that asks is what finds out.
    fn asks_for_fast(&self, session: &session::Session) -> bool {
        crate::provider_session::claude_fast_mode(self.workspace_claude_dir(session).as_deref()).availability
            != crew_protocol::FastModeAvailability::Hidden
    }

    /// The folder of the account this session's workspace runs Claude on.
    fn workspace_claude_dir(&self, session: &session::Session) -> Option<std::path::PathBuf> {
        crate::agent_accounts::workspace_claude(&self.store, &session.workspace_id).ok().flatten()
    }

    fn is_bot(&self, session_id: &str) -> bool {
        let session = session::get(&self.store, session_id.to_string()).ok().flatten();
        session.is_some_and(|session| session::runs_as_bot(&session))
    }

    /// Reads a session's commands, skills and servers again in its running
    /// CLI, for what changed on disk since it started, and answers the menu
    /// the windows now hold (a change also reaches them as a push). It writes
    /// nothing in the transcript. The `/` menu's `reload` restarts the CLI
    /// instead ([`Self::session_restart`]), which reads everything; this is
    /// the lighter read, for a window that predates it.
    /// - Claude with a process: `reload_plugins`, then `reload_skills`.
    /// - Claude with none: a CLI is started with no turn, as the first list
    ///   does, past the age that list trusts.
    /// - Codex with a process: `skills/list` past its cache, then
    ///   `config/mcpServer/reload`. Without one its thread reads them as it opens.
    /// - opencode: its server reads every folder again (`location/reload`),
    ///   unless another session has an ask open that it would cancel.
    /// - Grok lists nothing a running CLI could be asked to read again: it
    ///   does when the session restarts.
    pub fn commands_reload(&self, session_id: &str) -> Result<crew_protocol::CommandCatalog, String> {
        let session = session::get(&self.store, session_id.to_string())?.ok_or("No such session")?;
        let cwd = session::cwd(&self.store, &session)?;
        // Read only: a retired provider's session has nothing to read again, and says nothing.
        if session::is_retired_provider(&session.provider) {
            return Ok(self.menu_of(&session, &cwd));
        }
        match session.provider.as_str() {
            "claude" => self.reload_claude(&session, &cwd)?,
            "codex" => self.reload_codex(&session)?,
            "opencode" => {
                if let OpencodeReload::Waiting(names) = self.reload_opencode(&session, &cwd)? {
                    return Err(opencode_waiting_error(&names));
                }
            }
            _ => {}
        }
        // What it read now is what the next message compares with.
        self.servers_read(&session, &cwd);
        Ok(self.menu_of(&session, &cwd))
    }

    /// Records that a live process has read the user's servers as the config
    /// has them now, so the next message does not read them again.
    fn servers_read(&self, session: &session::Session, cwd: &str) {
        let fingerprint = self.mcp_config_of(session, cwd);
        match self.lock().get_mut(&session.id) {
            Some(Live::Claude(live)) => live.applied.mcp_config = fingerprint,
            Some(Live::Codex(live)) => live.applied.mcp_config = fingerprint,
            _ => {}
        }
    }

    fn reload_claude(&self, session: &session::Session, cwd: &str) -> Result<(), String> {
        let up = match self.lock().get(&session.id) {
            Some(Live::Claude(live)) => Some(live.menu_cwd.clone()),
            _ => None,
        };
        let Some(menu_cwd) = up else {
            return self.probe_claude_commands(session, cwd, true);
        };
        // Plugins first: they bring commands and skills of their own, and the
        // skill list is read after them. A CLI too old for `reload_skills`
        // leaves the skills as they were.
        let plugins = self.claude_control(&session.id, reload_plugins_request())?;
        let skills = self.claude_control(&session.id, reload_skills_request()).ok();
        // Plugins bring servers of their own, and the CLI connects them now.
        self.ask_claude_mcp(&session.id, true);
        if let Some(menu_cwd) = menu_cwd {
            self.learn_commands(
                &session.id,
                "claude",
                &menu_cwd,
                plugins.get("commands").map(crate::commands::claude_entries),
                skills.map(|answer| crate::commands::claude_skill_names(answer.get("skills").unwrap_or(&Value::Null))),
            );
        }
        Ok(())
    }

    fn reload_codex(&self, session: &session::Session) -> Result<(), String> {
        if matches!(self.lock().get(&session.id), Some(Live::Codex(_))) {
            self.codex_reload(&session.id)?;
        }
        Ok(())
    }

    /// Ends a session's CLI so its next message starts it again on the same
    /// conversation (`/reload`, which answers to `/restart` too): the new
    /// process reads the skills, plugins, settings and servers afresh. It
    /// leaves no line in the transcript, since the conversation goes on as
    /// it was; the window says it with a toast. A Claude session's menu is
    /// taken as stale, so the next time it is listed a CLI of its own reads
    /// it again, and a skill made on disk is in the `/` menu before the next
    /// message. Only between turns, and what the board shows
    /// running in the background goes with the process, so that needs `force`;
    /// the refusal names it.
    ///
    /// opencode's sessions share one server, so restarting it is not one
    /// session's to do: theirs reads its folder again (decision of
    /// 2026-10-09), and the binding is let go, taken up again by the next
    /// message. The server itself restarts only from Settings.
    pub fn session_restart(&self, session_id: &str, force: bool) -> Result<(), String> {
        self.restart(session_id, force, None)
    }

    /// `signed_in` is the note a provider's login leaves in place of the
    /// restart's own (see `turns/sign_in.rs`).
    fn restart(&self, session_id: &str, force: bool, signed_in: Option<&str>) -> Result<(), String> {
        let session = session::get(&self.store, session_id.to_string())?.ok_or("No such session")?;
        session::refuse_closed(&self.store, &session)?;
        let running: Vec<String> = self
            .background
            .list(session_id)
            .commands
            .into_iter()
            .filter(|command| command.state == crew_protocol::BackgroundState::Running)
            .map(|command| command.description.filter(|text| !text.trim().is_empty()).unwrap_or(command.command))
            .collect();
        if !force && !running.is_empty() {
            return Err(format!("Reloading would stop what is still running in the background: {}.", running.join(", ")));
        }
        // Asked before anything is let go: a refusal leaves the session as it was.
        if session.provider == "opencode" {
            let waiting = self.opencode_waiting(&session);
            if !waiting.is_empty() {
                return Err(opencode_waiting_error(&waiting));
            }
        }
        // Claimed like a turn, so none starts under the release.
        {
            let mut turns = self.running.lock().unwrap_or_else(|e| e.into_inner());
            let active = self.lock().get(session_id).is_some_and(|live| match live {
                Live::Claude(row) => row.active,
                Live::Codex(row) => row.active,
                Live::Grok(row) => row.active,
                Live::Opencode(row) => row.active,
            });
            if active || !turns.insert(session_id.to_string()) {
                return Err("Stop the turn first.".into());
            }
        }
        let had = self.lock().contains_key(session_id);
        if had {
            self.release(session_id);
        }
        self.running.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if session.provider == "opencode" {
            let cwd = session::cwd(&self.store, &session)?;
            return match self.reload_opencode(&session, &cwd)? {
                OpencodeReload::Done => {
                    if let Some(note) = signed_in {
                        self.transcripts.append_system(session_id, note, NoteKind::Note);
                    }
                    Ok(())
                }
                OpencodeReload::Waiting(names) => Err(opencode_waiting_error(&names)),
            };
        }
        if let Some(note) = signed_in {
            self.transcripts.append_system(session_id, note, NoteKind::Note);
        }
        // The restart is done: a folder that cannot be read only leaves the menu as fresh as it was.
        if session.provider == "claude" {
            if let Ok(cwd) = session::cwd(&self.store, &session) {
                self.commands.expire(crate::commands::source("claude", session::runs_as_bot(&session)), &cwd);
            }
        }
        Ok(())
    }

    /// Reads a folder's Claude menu with a CLI of its own, on the settings the
    /// session's would have. One at a time: a
    /// list that arrives while another probes waits, and finds the answer
    /// unless it is `force`d (a reload) past what is held.
    fn probe_claude_commands(&self, session: &session::Session, cwd: &str, force: bool) -> Result<(), String> {
        let bot = session::runs_as_bot(session);
        let _probing = self.commands.probe_lock();
        if !force && self.commands.is_fresh(crate::commands::source("claude", bot), cwd, crate::store::now_millis()) {
            return Ok(());
        }
        let binary = self.resolve_bin("claude")?;
        // The account the session's workspace runs on: an isolated one has skills of its own.
        let config = crate::agent_accounts::workspace_claude(&self.store, &session.workspace_id).ok().flatten();
        let menu = crate::provider_session::probe_claude_commands(
            std::path::Path::new(&binary),
            std::path::Path::new(cwd),
            config.as_deref(),
            !bot,
        )?;
        self.learn_commands(&session.id, "claude", cwd, Some(menu.commands), Some(menu.skills));
        Ok(())
    }

    /// Keeps what a session's provider said of a folder's menu, and tells the
    /// windows of the session when it changed.
    fn learn_commands(
        &self,
        session_id: &str,
        provider: &str,
        cwd: &str,
        entries: Option<Vec<crew_protocol::CommandEntry>>,
        skills: Option<HashSet<String>>,
    ) {
        let bot = self.is_bot(session_id);
        let fast =
            session::get(&self.store, session_id.to_string()).ok().flatten().is_some_and(|session| self.offers_fast(&session));
        self.commands.learn_for_session(session_id, provider, cwd, entries, skills, fast, bot);
    }

    /// The context a session holds (`used`), as the bot reads it: only a
    /// reading that is not stale and not 0. A sender that is not a session has none.
    pub fn context_used_by(&self, from: &crew_protocol::BotRef) -> Option<u64> {
        if from.id.is_empty() {
            return None;
        }
        self.context_used(&from.id)
    }

    /// What a subagent's result says of its work (see [`mailbox::Spend`]): its context, and what
    /// the turns behind this result read and wrote, and how often they compacted. A sender that
    /// is not a session has none.
    pub fn spend_by(&self, from: &crew_protocol::BotRef) -> mailbox::Spend {
        if from.id.is_empty() {
            return mailbox::Spend::default();
        }
        self.spend(&from.id)
    }

    /// [`Self::spend_by`] for a session's id.
    pub fn spend(&self, session_id: &str) -> mailbox::Spend {
        let (tokens, compactions) = self.transcripts.read(session_id, crate::blocks::spend_of_latest_work);
        mailbox::Spend { context: self.context_used(session_id), tokens, compactions }
    }

    /// [`Self::spend`] over everything the session has done, not only the work behind its
    /// newest result: what `list_peers` says of a subagent.
    pub fn spend_total(&self, session_id: &str) -> mailbox::Spend {
        let (tokens, compactions) = self.transcripts.read(session_id, crate::blocks::spend_of_all_work);
        mailbox::Spend { context: self.context_used(session_id), tokens, compactions }
    }

    /// [`Self::context_used_by`] for a session's id.
    pub fn context_used(&self, session_id: &str) -> Option<u64> {
        self.context(session_id)
            .filter(|reading| reading.stale != Some(true))
            .map(|reading| reading.used)
            .filter(|used| *used > 0)
    }

    /// The session's newest context reading, if one came, in this run or a
    /// past one.
    pub fn context(&self, session_id: &str) -> Option<ContextReading> {
        let mut contexts = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        self.loaded_context(&mut contexts, session_id).cloned()
    }

    /// The session's reading in `contexts`, read from the store the first
    /// time it is asked for: what the last daemon left there.
    fn loaded_context<'a>(
        &self,
        contexts: &'a mut HashMap<String, Option<ContextReading>>,
        session_id: &str,
    ) -> Option<&'a ContextReading> {
        contexts
            .entry(session_id.to_string())
            .or_insert_with(|| self.store.with(|conn| crate::session_context::get(conn, session_id)).ok().flatten())
            .as_ref()
    }

    /// Keeps `reading` as the session's newest, here and in the store.
    fn keep_context(&self, contexts: &mut HashMap<String, Option<ContextReading>>, session_id: &str, reading: ContextReading) {
        if let Err(error) = self.store.with(|conn| crate::session_context::put(conn, session_id, &reading)) {
            tracing::debug!(session_id, error = %crate::trace::error_text(&error), "context.unsaved");
        }
        contexts.insert(session_id.to_string(), Some(reading));
    }

    /// Forgets the session's reading: its conversation starts anew.
    pub(crate) fn forget_context(&self, session_id: &str) {
        let mut contexts = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        let had = self.loaded_context(&mut contexts, session_id).is_some();
        let _ = self.store.with(|conn| crate::session_context::clear(conn, session_id));
        contexts.insert(session_id.to_string(), None);
        // A routine's run is in no window.
        if had && !session::is_run_id(session_id) {
            self.replace_context(session_id, None);
        }
    }

    /// Tells the windows that this reading, or none, takes the last one's place.
    fn replace_context(&self, session_id: &str, reading: Option<&ContextReading>) {
        self.transcripts.emit_live(
            session_id,
            HarnessEvent::ContextUpdated {
                used: reading.map_or(0, |reading| reading.used),
                window: reading.and_then(|reading| reading.window),
                auto_compact_at: None,
                stale: reading.and_then(|reading| reading.stale),
                reset: Some(true),
            },
        );
    }

    /// The session runs another model from here: what was used stands, the window is the new model's when it
    /// is known, and nothing is said of where it compacts until its CLI says.
    pub fn model_changed(&self, session_id: &str) {
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else { return };
        // opencode's server lists each model's window; no other CLI says one before it runs the model.
        let window = (session.provider == "opencode")
            .then(|| crate::providers::opencode::model_ref(&session.model, &session.effort))
            .flatten()
            .and_then(|model| self.opencode.window(&format!("{}/{}", model["providerID"].as_str()?, model["id"].as_str()?)));
        let mut contexts = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        let Some(last) = self.loaded_context(&mut contexts, session_id) else { return };
        let next = ContextReading { used: last.used, window, auto_compact_at: None, stale: last.stale };
        if *last == next {
            return;
        }
        self.keep_context(&mut contexts, session_id, next.clone());
        self.replace_context(session_id, Some(&next));
    }

    /// Whether the process a session has still runs a model the session has moved on from: what it says of
    /// its window is the old one's.
    fn on_another_model(&self, session_id: &str) -> bool {
        let applied = match self.lock().get(session_id) {
            Some(Live::Claude(live)) => live.applied.model.clone(),
            Some(Live::Codex(live)) => live.applied.model.clone(),
            _ => None,
        };
        applied.is_some_and(|applied| {
            session::get(&self.store, session_id.to_string()).ok().flatten().is_some_and(|row| row.model != applied)
        })
    }

    /// Keeps a reading as the session's newest and returns the merged one: a
    /// reading without a window keeps the last window and auto-compact point.
    pub fn record_context(&self, session_id: &str, reading: ContextReading) -> ContextReading {
        let mut contexts = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        let merged = merge_context(self.loaded_context(&mut contexts, session_id), reading);
        self.keep_context(&mut contexts, session_id, merged.clone());
        merged
    }

    /// Records a reading, built from the last one if there is one, and tells
    /// the windows the merged reading when it is not the one they have. All
    /// under the one lock, so two readers of the CLI cannot cross: the
    /// reader thread's `used` and a spawned thread's window each build on
    /// the other's.
    fn publish_context(&self, session_id: &str, next: impl FnOnce(Option<&ContextReading>) -> Option<ContextReading>) {
        let mut contexts = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        let last = self.loaded_context(&mut contexts, session_id);
        let Some(reading) = next(last) else {
            return;
        };
        let merged = merge_context(last, reading);
        if last == Some(&merged) {
            return;
        }
        self.keep_context(&mut contexts, session_id, merged.clone());
        // A reading of the moment, not history: it does not go in the transcript.
        self.transcripts.emit_live(
            session_id,
            HarnessEvent::ContextUpdated {
                used: merged.used,
                window: merged.window,
                auto_compact_at: merged.auto_compact_at,
                stale: merged.stale,
                reset: None,
            },
        );
    }

    /// Asks Claude how large its window is, on a thread of its own: the
    /// answer comes in on the reader thread, which is the one calling this, so
    /// waiting for it there would never end. `compacted` says the last
    /// message's usage is from before a compaction, and the CLI's own count
    /// is the better `used`; `fallback` is the window the turn's `result`
    /// named, for a CLI that does not answer.
    fn ask_claude_context(&self, session_id: &str, compacted: bool, fallback: Option<u64>) {
        let epoch = match self.lock().get(session_id) {
            Some(Live::Claude(live)) => live.epoch,
            _ => return,
        };
        let host = self.clone();
        let id = session_id.to_string();
        thread::spawn(move || {
            let usage = host
                .claude_control_on(&id, Some(epoch), get_context_usage_request())
                .ok()
                .and_then(|response| parse_context_usage(&response));
            // The model changed while the turn ran: the answer is of the one before.
            if host.on_another_model(&id) {
                return;
            }
            match (usage, fallback) {
                (Some(usage), _) => host.publish_context(&id, |last| {
                    let used = if compacted {
                        usage.total.or(last.map(|last| last.used))
                    } else {
                        last.map(|last| last.used).or(usage.total)
                    };
                    used.map(|used| ContextReading {
                        used,
                        window: Some(usage.window),
                        auto_compact_at: usage.auto_compact_at,
                        stale: None,
                    })
                }),
                // Only the window: what compacts it by itself is not told.
                (None, Some(window)) => host.publish_context(&id, |last| {
                    last.filter(|last| last.window.is_none()).map(|last| ContextReading {
                        used: last.used,
                        window: Some(window),
                        auto_compact_at: None,
                        stale: None,
                    })
                }),
                (None, None) => {}
            }
        });
    }

    /// The end of a background command's output: asked of the CLI while it
    /// is up, and otherwise the last that was read of it.
    pub fn background_output(&self, session_id: &str, id: &str) -> Result<crew_protocol::BackgroundOutput, String> {
        let known = self.background.read(session_id, |board| (board.command(id).cloned(), board.is_live(), board.output(id)));
        let Some((Some(row), live, kept)) = known else {
            return Err("No such background command.".into());
        };
        let claude = matches!(self.lock().get(session_id), Some(Live::Claude(_)));
        // Claude reads a shell's or a Monitor's output; a subagent's is its
        // report, which lands in the transcript.
        if live && claude && row.kind != crew_protocol::BackgroundKind::Subagent {
            match self.claude_control(session_id, get_task_output_request(id)) {
                Ok(response) => {
                    let output = crate::background::claude_output(&response);
                    let keep = output.clone();
                    self.background.touch(session_id, |board| {
                        board.keep_output(id, keep);
                        false
                    });
                    return Ok(output);
                }
                Err(error) if kept.is_none() => return Err(error),
                Err(_) => {}
            }
        }
        Ok(kept.unwrap_or(crew_protocol::BackgroundOutput { output: String::new(), truncated: false }))
    }

    /// Stop one entry of the board, through the provider that runs it: Claude's
    /// `stop_task` (a shell, a monitor, a subagent, the one the turn waits on
    /// too), Codex's `turn/interrupt` on an agent thread, Codex's
    /// `thread/backgroundTerminals/terminate` on a terminal, opencode's
    /// interrupt on a child session. Only while its
    /// CLI is up, and not an entry that says it cannot be stopped alone.
    pub fn background_stop(&self, session_id: &str, id: &str) -> Result<(), String> {
        let known = self.background.read(session_id, |board| {
            (
                board.command(id).map(|row| (row.state, row.stoppable, row.stop_note.clone())),
                board.is_live(),
                board.process_id(id),
                board.command(id).and_then(|row| row.thread_id.clone()),
            )
        });
        let Some((Some((state, stoppable, note)), live, process, thread)) = known else {
            return Err("No such background command.".into());
        };
        if state != crew_protocol::BackgroundState::Running {
            return Ok(());
        }
        if !live {
            return Err("Its session's CLI is gone, and it went with it.".into());
        }
        if stoppable == Some(false) {
            return Err(match note {
                Some(note) => format!("It cannot be stopped on its own: it {note}."),
                None => "It cannot be stopped on its own.".into(),
            });
        }
        let kind = match self.lock().get(session_id) {
            Some(Live::Claude(_)) => "claude",
            Some(Live::Codex(_)) => "codex",
            Some(Live::Opencode(_)) => "opencode",
            _ => "",
        };
        match kind {
            "claude" => {
                self.claude_control(session_id, stop_task_request(id))?;
            }
            // An agent thread is stopped by its turn; a terminal by its process.
            "codex" => match thread {
                Some(thread) => self.codex_interrupt_child(session_id, &thread)?,
                None => {
                    let process = process.ok_or_else(|| "Codex named no process for it.".to_string())?;
                    self.codex_terminate(session_id, &process)?;
                }
            },
            // A child session is interrupted on its own: the parent's turn goes on.
            "opencode" => self.opencode_interrupt_child(id)?,
            _ => return Err("Its session's CLI is gone, and it went with it.".into()),
        }
        let now = crate::store::now_millis();
        self.background.touch(session_id, |board| board.settle(id, crew_protocol::BackgroundState::Stopped, None, now));
        Ok(())
    }

    /// Clear a session's finished entries from its list: the named ones, or
    /// every one when `ids` is absent. A running entry is never cleared. The
    /// keys in `hide` are the ended children and process runs the panel is to
    /// leave off. The window hears of it as any other change of the list.
    pub fn background_clear(&self, session_id: &str, ids: Option<&[String]>, hide: &[String]) {
        self.background.clear(session_id, ids, hide);
    }

    /// Send Claude a control request and wait for its answer.
    fn claude_control(&self, session_id: &str, request: Value) -> Result<Value, String> {
        self.claude_control_on(session_id, None, request)
    }

    /// [`TurnHost::claude_control`], for the process `epoch` names only: an
    /// ask that outlived its process must not reach the next one, whose
    /// control ids start over and whose `initialize` would take its answer.
    fn claude_control_on(&self, session_id: &str, epoch: Option<u64>, request: Value) -> Result<Value, String> {
        self.claude_control_marked(session_id, epoch, request, |_, _| {})
    }

    /// [`TurnHost::claude_control_on`], with `mark` given the process and the
    /// request's id as it is sent.
    fn claude_control_marked(
        &self,
        session_id: &str,
        epoch: Option<u64>,
        request: Value,
        mark: impl FnOnce(&mut ClaudeLive, &str),
    ) -> Result<Value, String> {
        let timeout = control_timeout(&request);
        let (tx, rx) = mpsc::channel();
        let id = {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(session_id) else {
                return Err("Claude Code is not running.".into());
            };
            if epoch.is_some_and(|epoch| epoch != live.epoch || !live.initialized) {
                return Err("Claude Code is not running.".into());
            }
            let id = format!("ctrl-{}", live.next_control);
            live.next_control += 1;
            live.calls.insert(id.clone(), tx);
            mark(live, &id);
            id
        };
        let forget = || {
            if let Some(Live::Claude(live)) = self.lock().get_mut(session_id) {
                live.calls.remove(&id);
            }
        };
        if let Err(error) =
            self.agents.write(session_id, &serde_json::to_string(&build_control_request(&id, request)).unwrap_or_default())
        {
            forget();
            return Err(error);
        }
        match rx.recv_timeout(timeout) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                forget();
                Err(NO_ANSWER.into())
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err("Claude Code is not running.".into()),
        }
    }

    /// Decide an approval a session is waiting on. The one place an
    /// approval is decided, from the window's card and from a parent's
    /// `send_message` alike: the first decision wins, and the other is told it
    /// was already answered.
    pub fn respond(&self, session_id: &str, request_id: u64, decision: ApprovalDecision) -> Result<(), String> {
        if let Some(done) = self.respond_card(session_id, request_id, &decision) {
            return done;
        }
        let key = (session_id.to_string(), request_id);
        let decided = format!("{decision:?}");
        let resolution = match decision {
            ApprovalDecision::Allow => ApprovalResolution::Allow,
            ApprovalDecision::Always => ApprovalResolution::Always,
            ApprovalDecision::Deny => ApprovalResolution::Deny,
        };
        // Off the list before the wait for it hears: the end of that wait would let it go as cancelled.
        let ask = self.take_ask(|ask| ask.child == session_id && ask.request_id == request_id && !ask.is_question());
        let taken = self.codex_respond(session_id, request_id, decision.clone()).is_some()
            || self.grok_respond(session_id, request_id, decision.clone()).is_some()
            || self.opencode_respond(session_id, request_id, decision.clone()).is_some()
            || {
                let mut map = self.lock();
                match map.get_mut(session_id) {
                    Some(Live::Claude(live)) => match live.approvals.remove(&request_id) {
                        Some(pending) => {
                            let _ = pending.tx.send(Some(match decision {
                                ApprovalDecision::Allow => ApprovalResolution::Allow,
                                ApprovalDecision::Always => ApprovalResolution::Always,
                                ApprovalDecision::Deny => ApprovalResolution::Deny,
                            }));
                            true
                        }
                        None => false,
                    },
                    _ => false,
                }
            };
        if !taken {
            if let Some(ask) = ask {
                self.ask_over(ask, ApprovalResolution::Cancelled);
            }
            if self.answered.lock().unwrap_or_else(|e| e.into_inner()).contains(&key) {
                return Err("That approval was already answered.".into());
            }
            return Err("No approval is waiting".into());
        }
        self.answered.lock().unwrap_or_else(|e| e.into_inner()).insert(key);
        tracing::info!(session_id, request_id, decision = %decided, "approval.decided");
        if let Some(ask) = ask {
            self.ask_over(ask, resolution);
        }
        Ok(())
    }

    /// Whether no letter but the user's starts a turn in `session_id`: its last
    /// turn failed before reading them, or it waits for its plan's limit to
    /// reset. A paused one is not: its own subagents still wake it.
    fn is_stalled(&self, session_id: &str) -> bool {
        self.waits_for_limit(session_id) || self.held.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id)
    }

    /// The autonomy a session effectively runs with, for a tool deciding
    /// what a caller may approve.
    pub fn effective_autonomy(&self, session: &crate::session::Session) -> Autonomy {
        self.autonomy(session)
    }

    /// Answer a question a session is waiting on. The one place a question is
    /// answered, from the window's card and from `send_message` alike: the
    /// first answer wins, and the other is told it was already answered.
    pub fn answer(&self, session_id: &str, request_id: u64, answers: Option<Answers>) -> Result<(), String> {
        let key = (session_id.to_string(), request_id);
        let dismissed = answers.is_none();
        let ask = self.take_ask(|ask| ask.child == session_id && ask.request_id == request_id && ask.is_question());
        let taken = self.codex_answer(session_id, request_id, answers.clone()).is_some()
            || self.grok_answer(session_id, request_id, answers.clone()).is_some()
            || self.opencode_answer(session_id, request_id, answers.clone()).is_some()
            || {
                let mut map = self.lock();
                match map.get_mut(session_id) {
                    Some(Live::Claude(live)) => match live.questions.remove(&request_id) {
                        Some(pending) => {
                            let _ = pending.tx.send(match answers {
                                Some(answers) => QuestionReply::Answers(answers),
                                None => QuestionReply::Dismiss,
                            });
                            true
                        }
                        None => false,
                    },
                    _ => false,
                }
            };
        if !taken {
            if let Some(ask) = ask {
                self.ask_over(ask, ApprovalResolution::Cancelled);
            }
            if self.answered.lock().unwrap_or_else(|e| e.into_inner()).contains(&key) {
                return Err("That question was already answered.".into());
            }
            return Err("No question is waiting".into());
        }
        self.answered.lock().unwrap_or_else(|e| e.into_inner()).insert(key);
        tracing::info!(session_id, request_id, dismissed, "question.answered");
        if let Some(ask) = ask {
            self.ask_over(ask, ApprovalResolution::Cancelled);
        }
        Ok(())
    }

    pub fn on_agent_lines(&self, event: &str, session_id: &str, lines: Vec<String>) {
        if session_id == opencode_server::SERVER_KEY {
            self.on_opencode_server_lines(lines);
            return;
        }
        if event == "agent-stderr" {
            let mut map = self.lock();
            if let Some(live) = map.get_mut(session_id) {
                let stderr = match live {
                    Live::Claude(row) => &mut row.stderr,
                    Live::Codex(row) => &mut row.stderr,
                    Live::Grok(row) => &mut row.stderr,
                    // A binding on the server has no process of its own.
                    Live::Opencode(_) => return,
                };
                for line in lines {
                    stderr.push(line);
                    if stderr.len() > STDERR_TAIL {
                        stderr.remove(0);
                    }
                }
            }
            return;
        }
        for line in lines {
            self.handle_line(session_id, &line);
        }
    }

    pub fn on_agent_exit(&self, session_id: &str, code: Option<i32>) {
        if session_id == opencode_server::SERVER_KEY {
            self.on_opencode_server_exit(code);
            return;
        }
        let mut map = self.lock();
        let Some(live) = map.get_mut(session_id) else {
            return;
        };
        let provider = match live {
            Live::Claude(_) => "Claude Code",
            Live::Codex(_) => "Codex",
            Live::Grok(_) => "Grok",
            Live::Opencode(_) => "opencode",
        };
        // Whether a turn was in it, and whether Crew asked it to go (a stop, a kill): an exit
        // nobody asked for is the line to look for.
        let (mid_turn, asked) = match &*live {
            Live::Claude(row) => (row.active, row.cancelled),
            Live::Codex(row) => (row.active, row.cancelled || (row.active && row.settled)),
            Live::Grok(row) => (row.active, row.cancelled || (row.active && row.settled)),
            Live::Opencode(_) => (false, true),
        };
        if asked {
            tracing::info!(session_id, provider, code, mid_turn, "provider.exit");
        } else {
            tracing::warn!(session_id, provider, code, mid_turn, "provider.lost");
        }
        match live {
            Live::Claude(row) => {
                let mid = row.active;
                let cancelled = row.cancelled;
                let stderr = row.stderr.clone();
                row.calls.clear();
                if let Some(tx) = row.init_tx.take() {
                    let _ = tx.send(false);
                }
                if mid && !cancelled {
                    drop(map);
                    self.transcripts.apply(session_id, HarnessEvent::SessionEnded { code });
                    self.mark_lost(session_id, false);
                    self.signal(session_id, TurnOutcome::Failed(exit_message(provider, code, &stderr)));
                } else if !mid && row.initialized {
                    // No turn is running: a kept process died while idle (or
                    // while it answered a stop). Its entry goes, so the next
                    // message launches one and resumes the conversation; what
                    // it ran in the background went with it, and the steers
                    // it still held go back in the box. One that never came
                    // up is the launch's to report.
                    drop(map);
                    let returned = self.detach(session_id);
                    self.close_tray(session_id);
                    // Steers a completed turn left with it go as the next
                    // turn, unless the daemon is going: no CLI is launched
                    // on its way out, and they wait in the box.
                    if returned && !self.agents.closing() {
                        self.drain_mailbox(session_id);
                    }
                }
            }
            Live::Codex(row) => {
                // Whatever waited on an answer gets none. The turn may be one of them, so its calls
                // go last, once it is marked lost: it looks for that as soon as it wakes.
                let calls = std::mem::take(&mut row.calls);
                row.release();
                // No turn is running: a process a child kept died while idle.
                // Its entry goes, so the next message spawns one and resumes
                // the thread, and what it ran in the background went with it.
                if !row.active {
                    drop(map);
                    self.detach(session_id);
                    self.close_tray(session_id);
                    return;
                }
                if row.cancelled || row.settled {
                    return;
                }
                let stderr = row.stderr.clone();
                let unread = row.turn_id.is_none();
                // Ended here and not with `signal`: by then the entry may be the next process's.
                row.active = false;
                row.settled = true;
                let turn_tx = row.turn_tx.take();
                drop(map);
                self.transcripts.apply(session_id, HarnessEvent::SessionEnded { code });
                self.mark_lost(session_id, unread);
                if let Some(tx) = turn_tx {
                    let _ = tx.send(TurnOutcome::Failed(exit_message(provider, code, &stderr)));
                }
                drop(calls);
            }
            Live::Grok(row) => {
                // The turn's calls go last, as with Codex.
                let calls = std::mem::take(&mut row.calls);
                row.release();
                if !row.active {
                    drop(map);
                    self.detach(session_id);
                    return;
                }
                if row.cancelled || row.settled {
                    return;
                }
                let stderr = row.stderr.clone();
                let unread = row.prompt_id.is_none();
                // Ended here and not with `signal`: by then the entry may be the next process's.
                row.active = false;
                row.settled = true;
                let turn_tx = row.turn_tx.take();
                drop(map);
                self.transcripts.apply(session_id, HarnessEvent::SessionEnded { code });
                self.mark_lost(session_id, unread);
                if let Some(tx) = turn_tx {
                    let _ = tx.send(TurnOutcome::Failed(exit_message(provider, code, &stderr)));
                }
                drop(calls);
            }
            // Its server's exit is the server's (`on_opencode_server_exit`).
            Live::Opencode(_) => {}
        }
    }

    fn signal(&self, session_id: &str, outcome: TurnOutcome) {
        let mut map = self.lock();
        if let Some(live) = map.get_mut(session_id) {
            match live {
                Live::Claude(row) => row.end_turn(outcome),
                Live::Codex(row) => {
                    row.active = false;
                    row.settled = true;
                    if let Some(tx) = row.turn_tx.take() {
                        let _ = tx.send(outcome);
                    }
                }
                Live::Grok(row) => {
                    row.active = false;
                    row.settled = true;
                    if let Some(tx) = row.turn_tx.take() {
                        let _ = tx.send(outcome);
                    }
                }
                Live::Opencode(row) => {
                    row.active = false;
                    row.settled = true;
                    if let Some(tx) = row.turn_tx.take() {
                        let _ = tx.send(outcome);
                    }
                }
            }
        }
    }

    /// Stop the session's turn. Only the turn (plan decision Q1, as Claude
    /// Code does): what it left running in the background goes on, and is
    /// stopped from the panel one by one. With `kill`, a CLI that does not
    /// answer the stop is let go after [`INTERRUPT_GRACE`].
    fn cancel(&self, session_id: &str, kill: bool, reason: &'static str) {
        tracing::info!(session_id, kill, reason, "turn.stop_requested");
        self.mark_stop(session_id);
        // Codex, Grok and opencode are asked to stop their turn, and its end
        // ends this one. Without a turn to interrupt, it settles here.
        if self.codex_interrupt(session_id) || self.grok_interrupt(session_id) || self.opencode_interrupt(session_id) {
            return;
        }
        // Claude is interrupted, never told to stop its tasks: `initialize`
        // declared a stop per task, so the interrupt spares them (measured on
        // 2.1.295). `cancel_queued` takes back what the turn had not read yet,
        // which the turn's end puts back in the box for the user, rather than
        // leaving it for the CLI to start a turn on. A turn whose result is
        // held on background work has nothing running in the CLI to
        // interrupt; it just ends.
        let interrupt = {
            let mut map = self.lock();
            match map.get_mut(session_id) {
                Some(Live::Claude(row)) if row.active && !row.held => {
                    // Deaf from here until the interrupt's result: that is
                    // not the turn's outcome, nor the next one's.
                    row.cancelled = true;
                    row.mute = true;
                    let id = format!("ctrl-{}", row.next_control);
                    row.next_control += 1;
                    Some((id, row.epoch, row.turn))
                }
                _ => None,
            }
        };
        if let Some((id, _, _)) = &interrupt {
            let _ = self.agents.write(
                session_id,
                &serde_json::to_string(&build_control_request(id, json!({ "subtype": "interrupt", "cancel_queued": true })))
                    .unwrap_or_default(),
            );
        }
        let mut claude = false;
        {
            let mut map = self.lock();
            if let Some(live) = map.get_mut(session_id) {
                match live {
                    Live::Claude(row) => {
                        claude = true;
                        if row.active {
                            drop_pending(row);
                            row.end_turn(TurnOutcome::Stopped);
                        } else if let Some(tx) = row.init_tx.take() {
                            // Still starting: the launch waiting on its first
                            // word gives up now, not at `INIT_TIMEOUT`.
                            let _ = tx.send(false);
                        }
                    }
                    Live::Codex(row) => {
                        row.cancelled = true;
                        row.active = false;
                        row.settled = true;
                        row.release();
                        if let Some(tx) = row.turn_tx.take() {
                            let _ = tx.send(TurnOutcome::Stopped);
                        }
                    }
                    Live::Grok(row) => {
                        row.cancelled = true;
                        row.active = false;
                        row.settled = true;
                        row.release();
                        if let Some(tx) = row.turn_tx.take() {
                            let _ = tx.send(TurnOutcome::Stopped);
                        }
                    }
                    Live::Opencode(row) => {
                        row.cancelled = true;
                        row.active = false;
                        row.settled = true;
                        row.release_asks();
                        if let Some(tx) = row.turn_tx.take() {
                            let _ = tx.send(TurnOutcome::Stopped);
                        }
                    }
                }
            }
        }
        if let Some((_, epoch, turn)) = interrupt {
            if kill {
                let host = self.clone();
                let session_id = session_id.to_string();
                self.after(INTERRUPT_GRACE, move || {
                    // A CLI that has not answered the interrupt by now is in a
                    // state nobody vouches for: it goes, and what it ran in
                    // the background with it. Only the stop it was armed for:
                    // a process launched since, or a later stop on this one,
                    // is not its to judge.
                    let hung = matches!(
                        host.lock().get(&session_id),
                        Some(Live::Claude(row)) if row.epoch == epoch && row.turn == turn && row.mute
                    );
                    if hung {
                        host.release(&session_id);
                    }
                });
            }
            return;
        }
        // A Claude process stays: with no turn running there was nothing to
        // stop, and what it runs in the background is not the stop's. The
        // other CLIs go with the stop.
        if kill && !claude {
            self.release(session_id);
        }
    }

    /// Forget a session's process. The steers a Claude process still held,
    /// which no turn will read now, go back in the box under the ids they were
    /// written with.
    /// Returns whether any went back.
    fn detach(&self, session_id: &str) -> bool {
        let gone = self.lock().remove(session_id);
        self.idle.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        match gone {
            Some(Live::Claude(mut live)) => {
                let steers = std::mem::take(&mut live.steers);
                let any = !steers.is_empty();
                for steer in steers {
                    steer.put_back(&self.store, session_id);
                }
                any
            }
            Some(Live::Opencode(live)) => self.opencode_forget(*live, session_id),
            _ => false,
        }
    }

    /// Since when a session's process has been up with no turn on it. `None`
    /// while a turn runs or when there is no process.
    pub fn idle_since(&self, session_id: &str) -> Option<Instant> {
        self.idle.lock().unwrap_or_else(|e| e.into_inner()).get(session_id).copied()
    }

    /// The end of a turn on a driver that can keep its process: it stays for
    /// the next turn when the session keeps its process and the driver
    /// vouches for the state the turn left it in (`clean`), and goes
    /// otherwise. A turn that failed leaves it in a state nobody vouches for;
    /// a stopped one is clean once the CLI has closed it (Claude: the
    /// interrupt's own result, which the next turn waits for; Codex: its
    /// `turn/completed`). A session that is exiting has no next turn.
    fn park(&self, session: &crate::session::Session, clean: bool) {
        let exiting = self.exiting.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&session.id);
        let kept = keeps_process(session) && clean && !exiting && self.lock().contains_key(&session.id);
        if kept {
            self.idle.lock().unwrap_or_else(|e| e.into_inner()).insert(session.id.clone(), Instant::now());
        } else {
            self.release(&session.id);
        }
    }

    /// Let go of a session's process: kill it, drop its entry, and close the
    /// tray, since what it ran in the background went with it.
    /// Returns whether steers it held went back in the box.
    pub fn release(&self, session_id: &str) -> bool {
        self.agents.kill(session_id);
        let returned = self.detach(session_id);
        self.close_tray(session_id);
        returned
    }

    /// Whether a session's process stays up past [`RELEASE_AFTER`]: its
    /// background board has commands running, or a child it started is in
    /// the middle of a turn, whose report would wake it. A store that cannot say counts as pinned, so nothing is let go
    /// on a guess; [`PIN_CAP`] still ends it.
    pub fn is_pinned(&self, session_id: &str) -> bool {
        let running = self.background.read(session_id, |board| !board.running().is_empty()).unwrap_or(false);
        running || session::has_working_children(&self.store, session_id).unwrap_or(true)
    }

    /// Lets go of the processes that have been idle too long: past `limit`
    /// when nothing pins them, and past `pin_cap` whatever pins them. Returns
    /// the ids released.
    pub fn release_idle(&self, limit: Duration, pin_cap: Duration) -> Vec<String> {
        let idle: Vec<(String, Instant)> =
            self.idle.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|(id, since)| (id.clone(), *since)).collect();
        let mut released = Vec::new();
        for (id, since) in idle {
            let age = since.elapsed();
            let due = age >= pin_cap || (age >= self.idle_limit(&id, limit) && !self.is_pinned(&id));
            // A turn claimed since the snapshot is not idle any more.
            if !due || self.is_running(&id) || self.idle_since(&id) != Some(since) {
                continue;
            }
            // Steers a completed turn left with it go as the next turn, but
            // not on the daemon's way out.
            if self.release(&id) && !self.agents.closing() {
                self.drain_mailbox(&id);
            }
            released.push(id);
        }
        released
    }

    /// The CLI is gone, and what it left running in the background went with
    /// it: the tray keeps the rows, stopped and saying so, until the user
    /// clears them.
    fn close_tray(&self, session_id: &str) {
        // The seeded design profile keeps its running rows as seeded: no CLI
        // ever ran them, so none going away ends them (debug builds only, `CREW_KEEP_STATUS`).
        if crate::store::keep_status() {
            return;
        }
        let now = crate::store::now_millis();
        self.background.touch(session_id, |board| board.end(now, crate::background::CLI_EXITED));
    }

    fn resolve_bin(&self, name: &str) -> Result<String, String> {
        if let Some(path) = self.binaries.lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned() {
            return Ok(path);
        }
        AgentHost::resolve(name).map(|bin| bin.path)
    }

    fn agent_env(&self, session_id: &str) -> HashMap<String, String> {
        let mut env = match self.bridge.info() {
            Ok(info) => HashMap::from([
                ("CREW_SOCKET".into(), info.socket_path),
                // Minted for this session, here, once per process: a driver that
                // keeps its process across turns calls this once, since a later
                // mint would retire the token the live CLI's MCP server holds. It
                // is what says who is calling: the id no longer travels on the
                // wire, so a shell that inherited this cannot speak as another
                // agent.
                ("CREW_TOKEN".into(), self.bridge.mint(session_id)),
            ]),
            Err(_) => HashMap::new(),
        };
        // A bot's own folder, for its shell as for its prompt.
        let bot_id = session::get(&self.store, session_id.to_string())
            .ok()
            .flatten()
            .map(|row| crate::session::bot_of(&row).to_string())
            .unwrap_or_else(|| session_id.to_string());
        if let Some(folder) = crate::bot_folder::ensure(&self.store, &bot_id) {
            env.insert(crate::bot_folder::ENV.into(), folder.to_string_lossy().into_owned());
        }
        env
    }

    /// A bot's folder, made on its first turn; none for any other session.
    pub(crate) fn bot_folder(&self, session: &crate::session::Session) -> Option<String> {
        (session.kind == "bot" || session.kind == "routine")
            .then(|| crate::bot_folder::ensure(&self.store, crate::session::bot_of(session)))
            .flatten()
            .map(|folder| folder.to_string_lossy().into_owned())
    }

    /// The folders a session works in besides `cwd`, where it runs: a bot's
    /// own, and the user's its workspace links to. A link leads out of `cwd`,
    /// and a provider goes by where a file really is.
    pub(crate) fn folders_of(&self, session: &crate::session::Session, cwd: &str) -> Vec<String> {
        let linked = self.store.with(|conn| crate::placement::linked_folders(conn, &session.workspace_id)).unwrap_or_default();
        let linked = linked.into_iter().map(|folder| folder.path).filter(|path| path != cwd);
        self.bot_folder(session).into_iter().chain(linked).collect()
    }

    fn mcp(&self) -> Option<(String, Vec<String>)> {
        let info = self.bridge.info().ok()?;
        #[cfg(test)]
        let exe = self.mcp_exe.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or(info.exe);
        #[cfg(not(test))]
        let exe = info.exe;
        Some((exe, vec!["--mcp".into()]))
    }

    /// The connector accounts bound to a session, each one more server beside
    /// Crew's `mcp`, run by the same crewd. None without Crew's server, and
    /// none when they cannot be read: a spawn never waits on them.
    pub(crate) fn connector_servers(
        &self,
        session: &crate::session::Session,
        mcp: Option<&(String, Vec<String>)>,
    ) -> Vec<crate::providers::McpServerSpec> {
        let Some((command, _)) = mcp else {
            return Vec::new();
        };
        match crate::connectors::bound_servers(&self.store, session) {
            Ok(bound) => bound.iter().map(|server| crate::providers::McpServerSpec::connector(command, &server.name)).collect(),
            Err(error) => {
                eprintln!("[connectors] session {}: spawned without its connectors: {error}", session.id);
                Vec::new()
            }
        }
    }

    fn run_turn(&self, session: crate::session::Session, params: TurnStart, history: Option<Memory>, carried: Vec<String>) {
        let row = session.clone();
        // A span is per thread, and a line holds only its innermost span's
        // fields: what this thread logs directly carries the turn's ids, but
        // the agent's lines carry the agent's span and a tool call has only its
        // session. `crew trace --turn` finds those by session and time.
        let span = turn_span(&row);
        let _in_turn = span.enter();
        let started = Instant::now();
        tracing::info!(kind = %row.kind, letters = carried.len(), "turn.start");
        let (mut session, mut params, mut history) = (session, params, history);
        let outcome = loop {
            let sent = (params.clone(), history.clone());
            let outcome = match session.provider.as_str() {
                "claude" => self.run_claude(session.clone(), params, history),
                "codex" => self.run_codex(session.clone(), params, history),
                "grok" => self.run_grok(session.clone(), params, history),
                "opencode" => self.run_opencode(session.clone(), params, history),
                other => TurnOutcome::Failed(unavailable_provider(other)),
            };
            match self.carry_on(&session.id, &outcome, &sent) {
                Some(next) => (session, params, history) = next,
                None => break outcome,
            }
        };
        let outcome = self.limited(&row, outcome);
        trace_turn_end(&outcome, started);
        self.finish_turn(row, outcome, carried);
    }

    /// What every turn's end does, whoever started it: the tray, the letters
    /// it carried, the status the user sees, and the queue, which goes over
    /// as the next turn. A turn the CLI started by itself, that took the place
    /// of the one ending, starts its own watch here.
    fn finish_turn(&self, row: crate::session::Session, outcome: TurnOutcome, carried: Vec<String>) {
        let session_id = row.id.clone();
        let outcome = self.limited(&row, outcome);
        if self.cut_by_shutdown(&session_id, &outcome) {
            // Nothing of its end is told or written: the row stays `working` and its letters claimed, which
            // is how the next start knows it (`settle_open_turns`) and carries it on (`resume_interrupted`).
            self.transcripts.flush(&session_id);
            tracing::info!(session_id = %session_id, "turn.left_for_restart");
            return;
        }
        // A loss this turn did not carry on from (a turn the CLI started by
        // itself) is not the next turn's.
        self.lost.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
        // Written before the turn leaves `running`: the next one decides on it.
        if driven(&row) == Some(Driven::Bot) && row.kind != "routine" {
            self.bot_episode_end(&row, &outcome);
        }
        // The CLI is gone, unless the session kept it for its next turn: then
        // what it left running in the background still runs.
        if self.idle_since(&session_id).is_none() {
            self.close_tray(&session_id);
        }
        // The letters it carried are delivered now that it has ended, however
        // it ended. A daemon that dies first leaves them claimed, and the next
        // start hands them over again.
        // Ones the provider never confirmed it read (its process failed before
        // they were taken) go back in the box, and the session waits for the
        // user or a new letter instead of starting the same turn again.
        let unread = self.carrying.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
        let mut released: Vec<String> = Vec::new();
        if let (TurnOutcome::Failed(_) | TurnOutcome::Limited { .. }, Some(unread)) = (&outcome, unread) {
            for id in unread {
                let _ = mailbox::release(&self.store, &id);
                released.push(id);
            }
            self.held.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.clone());
        }
        self.typed.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
        let _ = crate::store::delete(&self.store, format!("{TYPED}{session_id}"));
        self.settle_handoffs(&session_id, &outcome);
        let delivered: Vec<String> = carried.into_iter().filter(|id| !released.contains(id)).collect();
        let _ = mailbox::delivered(&self.store, &delivered);
        // The turn is over: the next one may start, and the drain below is
        // what starts it. A turn the CLI began by itself while this one was
        // ending found the session still running, and waits for no turn of
        // Crew's now: it is watched as one nobody sent.
        let adopted = {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            // Marked before it leaves `running`, so a waiter that sees it gone
            // from there sees this.
            if driven(&row) == Some(Driven::Child) {
                self.settling.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.clone());
            }
            self.closing.lock().unwrap_or_else(|e| e.into_inner()).entry(session_id.clone()).or_default().ends += 1;
            running.remove(&session_id);
            self.user_turns.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
            self.claim_unclaimed(&mut running, &session_id)
        };
        // Taken after the turn is out of `running`, so a Send now that comes
        // either side of it finds it ended or finds the flag.
        let sent_now = self.sending_now.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id);
        #[cfg(test)]
        if let Some(hook) = self.before_settle.lock().unwrap_or_else(|e| e.into_inner()).take() {
            hook();
        }
        // This turn settles first, so the status the adopted one sets is the
        // last; the queue waits for that one's end.
        self.settle_turn(&row, outcome, sent_now);
        let adopted = adopted.or(self.closed(&session_id));
        if self.settling.lock().unwrap_or_else(|e| e.into_inner()).remove(&session_id) {
            self.signal.notify();
        }
        if let Some(rx) = adopted {
            self.watch_adopted(&row, rx);
        }
        self.watch_title(&row);
    }

    /// Whether a turn ended only because the daemon is going. The signal that stops crewd reaches its CLIs
    /// too (systemd signals the whole unit), and each ends its turn its own way: Grok says it was cancelled,
    /// as it does for a stop of the user's, others just exit. A turn that completed, or that somebody
    /// stopped, is over all the same.
    fn cut_by_shutdown(&self, session_id: &str, outcome: &TurnOutcome) -> bool {
        if !matches!(outcome, TurnOutcome::Stopped | TurnOutcome::Failed(_))
            || self.stop_requested(session_id)
            || self.exiting.lock().unwrap_or_else(|e| e.into_inner()).contains_key(session_id)
        {
            return false;
        }
        // The CLI may act on the signal a moment before crewd does.
        let until = Instant::now() + SHUTDOWN_BEAT;
        while !self.agents.closing() && Instant::now() < until {
            thread::sleep(Duration::from_millis(10));
        }
        self.agents.closing()
    }

    /// The end of a turn has been told. A turn the CLI started by itself
    /// meanwhile, for the last end being told to watch.
    fn closed(&self, session_id: &str) -> Option<oneshot::Receiver<TurnOutcome>> {
        let mut closing = self.closing.lock().unwrap_or_else(|e| e.into_inner());
        let state = closing.get_mut(session_id)?;
        state.ends -= 1;
        if state.ends > 0 {
            return None;
        }
        closing.remove(session_id)?.adopted
    }

    /// Whether to watch now a turn the CLI started by itself, which is in
    /// `running` already: while the end of the one before is being told, that
    /// end watches it once it is done.
    fn watch_now(&self, session_id: &str, rx: oneshot::Receiver<TurnOutcome>) -> Option<oneshot::Receiver<TurnOutcome>> {
        match self.closing.lock().unwrap_or_else(|e| e.into_inner()).get_mut(session_id) {
            Some(state) => {
                state.adopted = Some(rx);
                None
            }
            None => Some(rx),
        }
    }

    /// A provider that died mid-turn with nobody asking (`on_agent_exit`).
    /// `unread`: before it was handed the turn's message.
    fn mark_lost(&self, session_id: &str, unread: bool) {
        self.lost.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string(), unread);
    }

    /// A turn whose provider died under it with nobody asking is not over: it
    /// carries on, on a new process, in the same conversation, told why in a
    /// hidden message. Nobody else sees the cut: not the user, not whoever
    /// waits on the turn, whose letters and report stay this turn's. What the
    /// provider never confirmed it read goes again as it was, and so does a
    /// first turn that never bound a conversation.
    ///
    /// Up to [`CARRY_ON_MAX`] times within [`CARRY_ON_WINDOW`], so a provider
    /// that keeps dying fails the turn as it would have. A turn being stopped,
    /// or a session exiting, is not carried on.
    fn carry_on(
        &self,
        session_id: &str,
        outcome: &TurnOutcome,
        sent: &(TurnStart, Option<Memory>),
    ) -> Option<(crate::session::Session, TurnStart, Option<Memory>)> {
        let lost = self.lost.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        let unread = lost.filter(|_| matches!(outcome, TurnOutcome::Failed(_)))?;
        // The next daemon carries it on (`cut_by_shutdown`).
        if self.agents.closing() {
            return None;
        }
        if self.stop_requested(session_id) || self.exiting.lock().unwrap_or_else(|e| e.into_inner()).contains_key(session_id) {
            return None;
        }
        let attempt = {
            let mut carried = self.carried_on.lock().unwrap_or_else(|e| e.into_inner());
            let times = carried.entry(session_id.to_string()).or_default();
            let now = Instant::now();
            times.retain(|at| now.duration_since(*at) < CARRY_ON_WINDOW);
            if times.len() >= CARRY_ON_MAX {
                tracing::warn!(session_id, carried_on = times.len(), "turn.carry_on_exhausted");
                return None;
            }
            times.push(now);
            times.len()
        };
        let row = session::get(&self.store, session_id.to_string()).ok().flatten()?;
        let unread =
            unread || self.carrying.lock().unwrap_or_else(|e| e.into_inner()).get(session_id).is_some_and(|ids| !ids.is_empty());
        let resumed = !unread && conversation_to_resume(&row).is_some();
        tracing::info!(session_id, attempt, resumed, "turn.carry_on");
        if !resumed {
            let (params, history) = sent.clone();
            return Some((row, params, history));
        }
        let text = carry_on_text(&row, CUT_BY_LOSS);
        self.transcripts.append_user(session_id, &text, true, None, None);
        let params = TurnStart {
            session_id: session_id.to_string(),
            cwd: sent.0.cwd.clone(),
            text,
            files: None,
            mentions: None,
            hidden: Some(true),
            from_bot: None,
            sent_at: None,
            nonce: None,
            letter_id: None,
            mode: None,
            command: None,
            skills: None,
        };
        Some((row, params, None))
    }

    /// How a turn's end shows, and whether the queue goes over now.
    fn settle_turn(&self, row: &crate::session::Session, outcome: TurnOutcome, sent_now: bool) {
        let session_id = row.id.clone();
        if row.kind == "routine" {
            self.settle_run(row, outcome);
            return;
        }
        if driven(row) == Some(Driven::Child) {
            self.settle_child(row, outcome, sent_now);
            return;
        }
        // A bot and the user's own session settle alike: nobody waits on their
        // turn, so it leaves no event or report, only the status the user sees
        // (`done` is a finished turn they have not read yet).
        // A greeting nobody asked for fails without a word: the chat stays as empty as it was. A lapsed sign-in is
        // told, since the user can act on it and the login sends the greeting again.
        let outcome = match outcome {
            TurnOutcome::Failed(message)
                if row.kind == "bot"
                    && !sign_in::is_auth_failure(&message)
                    && self.transcripts.read(&session_id, is_greeting) =>
            {
                tracing::warn!(session_id = %session_id, error = %message, "bot.greeting_failed");
                self.transcripts.apply(&session_id, HarnessEvent::SessionEnded { code: None });
                self.transcripts.set_status(&session_id, "idle", None);
                self.transcripts.flush(&session_id);
                self.drain_mailbox(&session_id);
                return;
            }
            outcome => outcome,
        };
        match outcome {
            TurnOutcome::Completed => {
                // A bot or a session of the user's with nothing to tell the user said exactly `NO_REPLY`
                // (say, a turn a letter woke): the reply is hidden and the turn ends `idle`, so it leaves no
                // unread mark and no banner. A subagent has no marker: the same words are its result.
                // What a bot sent on the way (`send_message` to the user) is a message of its own and
                // never the turn's reply: the reply is the last text that is not one of those.
                let (quiet, said) = if matches!(driven(row), Some(Driven::Bot | Driven::User)) {
                    self.transcripts.read(&session_id, |blocks| {
                        let start =
                            blocks.iter().rposition(|block| block.role == crew_protocol::BlockRole::User).map_or(0, |at| at + 1);
                        let turn = &blocks[start..];
                        let quiet = turn
                            .iter()
                            .rev()
                            .find(|block| block.role == crew_protocol::BlockRole::Assistant && block.sent != Some(true))
                            .is_some_and(|reply| crate::blocks::is_no_reply(&reply.text));
                        (quiet, turn.iter().any(|block| block.sent == Some(true)))
                    })
                } else {
                    (false, false)
                };
                if quiet {
                    tracing::info!(session_id = %session_id, "turn.quiet");
                    self.transcripts.apply(&session_id, HarnessEvent::ReplyQuiet {});
                }
                // A quiet turn leaves the row as it was read before the turn began: it must not clear the
                // unread mark of a reply the user has not seen yet. One that sent the user a message
                // leaves it unread, as that message is the reply.
                let status = if quiet && !said && row.status != "done" { "idle" } else { "done" };
                self.transcripts.set_status(&session_id, status, None);
                self.transcripts.flush(&session_id);
            }
            TurnOutcome::Failed(message) => {
                self.transcripts.apply(&session_id, HarnessEvent::SessionError { message, kind: None });
                self.transcripts.set_status(&session_id, "error", None);
                self.transcripts.flush(&session_id);
            }
            // What waits in the box goes with the turn that carries on.
            TurnOutcome::Limited { until, label } => {
                self.transcripts.append_system(&session_id, &format!("Reached the plan's {label} limit"), NoteKind::Note);
                self.transcripts.set_status(&session_id, "idle", None);
                self.transcripts.flush(&session_id);
                crate::wakes::set_limit(&self.store, &session_id, until);
                return;
            }
            TurnOutcome::Stopped => {
                self.transcripts.apply(&session_id, HarnessEvent::SessionEnded { code: None });
                self.transcripts.append_system(&session_id, "Stopped", NoteKind::Quiet);
                self.transcripts.set_status(&session_id, "idle", None);
                self.transcripts.flush(&session_id);
                // A stop is the user saying enough; whatever is queued waits
                // for them, it does not restart the session. Unless they
                // stopped it to send a message now.
                if !sent_now {
                    return;
                }
            }
        }
        self.drain_mailbox(&session_id);
    }

    /// The end of a routine's run turn. Nobody reads this conversation and nothing waits on it: it is
    /// never unread, never a banner, and it holds no queue. What the run said is published by whoever
    /// started it, once the turn is over ([`crate::scheduler`]); a failure stays in the run's blocks for
    /// that to read.
    fn settle_run(&self, row: &crate::session::Session, outcome: TurnOutcome) {
        let session_id = row.id.clone();
        let status = match outcome {
            TurnOutcome::Completed => "idle",
            TurnOutcome::Failed(message) => {
                self.transcripts.apply(&session_id, HarnessEvent::SessionError { message, kind: None });
                "error"
            }
            // A run waits for no limit (`limited`).
            TurnOutcome::Stopped | TurnOutcome::Limited { .. } => {
                self.transcripts.apply(&session_id, HarnessEvent::SessionEnded { code: None });
                "idle"
            }
        };
        self.transcripts.set_status(&session_id, status, None);
        self.transcripts.flush(&session_id);
    }

    /// A routine's run is over and has been read: its process, its blocks and its row go. Its provider
    /// conversation is the CLI's own and stays where the CLI keeps it, as a bot's does after a cut.
    pub fn end_run(&self, run_id: &str) {
        if !session::is_run_id(run_id) {
            return;
        }
        self.let_go_of_run(run_id);
        self.transcripts.forget(run_id);
        let _ = session::delete_run(&self.store, run_id);
    }

    /// A routine's run stopped at its limit: it is as over as any other, but its blocks and its row stay.
    pub fn keep_run(&self, run_id: &str) {
        if !session::is_run_id(run_id) {
            return;
        }
        self.let_go_of_run(run_id);
        self.transcripts.set_status(run_id, "idle", None);
        self.transcripts.flush(run_id);
        self.transcripts.forget(run_id);
        if let Err(error) = session::keep_run(&self.store, run_id) {
            tracing::warn!(session_id = %run_id, error = %crate::trace::error_text(&error), "session.run_unkept");
        }
    }

    /// What a run that is over holds beyond its conversation.
    fn let_go_of_run(&self, run_id: &str) {
        if let Ok(Some(row)) = session::get(&self.store, run_id.to_string()) {
            if let (Some(oc), "opencode") = (row.provider_session_id.as_deref(), row.provider.as_str()) {
                self.opencode_drop(run_id, oc);
            }
        }
        self.release(run_id);
        self.holder_gone(run_id);
        self.forget_context(run_id);
        self.episode_turns.lock().unwrap_or_else(|e| e.into_inner()).remove(run_id);
        self.user_turns.lock().unwrap_or_else(|e| e.into_inner()).remove(run_id);
    }

    /// Hand over what is waiting for a session that has just gone quiet: every
    /// letter in its box, in the order the user put the queue in (else oldest
    /// first), in one turn (up to [`mailbox::BATCH_CHARS`] of text; the rest
    /// waits for the next turn). The files the user attached to them go with
    /// the turn.
    /// A session with a turn running is left alone: that turn's end drains it.
    ///
    /// The one place a turn's letters are claimed, so two callers racing cannot
    /// lose one between them: the loser finds an empty box, which is the truth.
    /// Always queued, never steered into a running turn. A letter with a
    /// command is a batch of its own, and `begin` takes the command and the
    /// skills the batch's letters carry.
    pub fn drain_mailbox(&self, session_id: &str) -> bool {
        self.hand_over(session_id, None).unwrap_or(false)
    }

    /// [`TurnHost::drain_mailbox`], and with `ahead` a turn that starts whatever
    /// the box holds: Crew's own hidden text, then the letters. Those a pause
    /// holds stay, and so does a command, which is a message of its own. An
    /// error is that turn not starting.
    fn hand_over(&self, session_id: &str, ahead: Option<String>) -> Result<bool, String> {
        // Before claiming, so a letter for a busy session stays pending: a
        // wait that reads the same report can then take it back. The turn
        // leaves `running` before its end drains, so one of the two sees it.
        if self.is_running(session_id) {
            return if ahead.is_some() { Err(ALREADY_RUNNING.into()) } else { Ok(false) };
        }
        // The daemon is going: the box keeps them for the next start (`deliver_waiting`).
        if ahead.is_none() && self.agents.closing() {
            return Ok(false);
        }
        let user_wrote = |letters: &[mailbox::Letter]| letters.iter().any(|letter| letter.from.kind.as_deref() == Some("user"));
        // A session whose last turn failed before reading its letters is
        // started by the user alone; a paused one, by all but its peers.
        let other_than_peers = |letters: &[mailbox::Letter]| {
            letters.iter().any(|letter| !session::counts_toward_pause(&self.store, session_id, &letter.from))
        };
        let held_back = self.is_stalled(session_id);
        let paused = ahead.is_none() && session::paused(&self.store, session_id);
        let stalled = (held_back || paused)
            && !mailbox::waiting(&self.store, session_id)
                .is_ok_and(|waiting| (!held_back || user_wrote(&waiting)) && (!paused || other_than_peers(&waiting)));
        let put_back = |letters: &[mailbox::Letter]| {
            for letter in letters {
                let _ = mailbox::release(&self.store, &letter.id);
            }
        };
        let mut letters = if stalled {
            Vec::new()
        } else {
            mailbox::claim_batch(&self.store, session_id, mailbox::BATCH_CHARS).unwrap_or_default()
        };
        let command = |letter: &mailbox::Letter| letter.dispatch.as_ref().is_some_and(|dispatch| dispatch.command.is_some());
        if ahead.is_some() && letters.iter().any(command) {
            put_back(&letters);
            letters.clear();
        }
        if letters.is_empty() && ahead.is_none() {
            return Ok(false);
        }
        let cwd = crate::session::get(&self.store, session_id.to_string())
            .ok()
            .flatten()
            .and_then(|session| crate::session::cwd(&self.store, &session).ok())
            .unwrap_or_default();
        // What each report or question shows of its child, to mark seen once
        // it is handed over: a read or a wait after this does not hand it out
        // again.
        let reported: Vec<(String, i64)> = letters
            .iter()
            .filter(|letter| {
                (letter.is_report() || letter.kind == mailbox::QUESTION || letter.kind == mailbox::APPROVAL)
                    && !letter.from.id.is_empty()
            })
            .filter_map(|letter| letter.event_cursor.map(|cursor| (letter.from.id.clone(), cursor)))
            .collect();
        let first = letters.first();
        let hidden_ahead = ahead.is_some();
        // What the user attached to the letters goes to the turn as its files.
        let files: Vec<AttachedFile> = letters.iter().flat_map(|letter| letter.files.clone()).collect();
        let started = self.begin(
            TurnStart {
                session_id: session_id.to_string(),
                cwd,
                hidden: ahead.is_some().then_some(true),
                text: ahead.unwrap_or_default(),
                files: Some(files).filter(|files| !files.is_empty()),
                mentions: None,
                from_bot: first.map(|letter| letter.from.clone()),
                sent_at: first.map(|letter| letter.at),
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            },
            letters.clone(),
            false,
            false,
        );
        if let Err(error) = started {
            // Something else took the bot between the turn ending and this
            // line. The letters go back at the head of the queue, and that
            // turn's own ending will come back for them.
            put_back(&letters);
            return Err(error);
        }
        for (child, cursor) in reported {
            let _ = crate::session_events::mark_seen(&self.store, &child, cursor);
        }
        // One more in a row that only other sessions' letters started. The
        // user, its own subagents or Crew's text behind it start the count
        // over, as does the first tool it uses to do anything but answer.
        if hidden_ahead || other_than_peers(&letters) {
            session::worked(&self.store, session_id);
        } else {
            session::set_auto_turns(&self.store, session_id, session::auto_turns(&self.store, session_id) + 1);
        }
        Ok(true)
    }

    /// The user writes to a session: it is theirs again, however long it had
    /// only answered letters.
    fn user_wrote(&self, session_id: &str) {
        self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        session::worked(&self.store, session_id);
    }

    /// The user resumes a paused session without writing to it: the count
    /// starts over and what waited in its box wakes it.
    pub fn resume(&self, session_id: &str) {
        self.user_wrote(session_id);
        self.wake(session_id);
    }

    /// The provider read the letters its turn was handed (Claude replayed the
    /// message, Codex started the turn, opencode and Grok took the prompt):
    /// they are delivered now, not when the turn ends (plan decision 18).
    pub(crate) fn confirm_carried(&self, session_id: &str) {
        let read = self.carrying.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if let Some(read) = read {
            let _ = mailbox::delivered(&self.store, &read);
        }
        self.confirm_typed(session_id);
        self.seal_outcomes(session_id);
        self.seal_notes(session_id);
    }

    /// The provider has the user's message and its conversation can be resumed, so a restart carries the
    /// turn on and does not say it twice. Grok's is only written to its pipe here, which says nothing of
    /// whether it was taken: that one waits for the turn's end.
    fn confirm_typed(&self, session_id: &str) {
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else { return };
        if session.provider == "grok" || conversation_to_resume(&session).is_none() {
            return;
        }
        let mine = self.typed.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if let Some(mine) = mine {
            let _ = mailbox::delivered(&self.store, &mine);
        }
        let _ = crate::store::delete(&self.store, format!("{TYPED}{session_id}"));
    }

    /// What a turn's end does with what it opened with and the provider never confirmed it read.
    /// The outcomes of changes the agent asked for stay untold when the turn failed: the next
    /// turn brings them. The notes of changed instructions are told only when it completed: a
    /// turn that failed or was stopped (a relaunch cancelled) may never have handed them over.
    fn settle_handoffs(&self, session_id: &str, outcome: &TurnOutcome) {
        if matches!(outcome, TurnOutcome::Failed(_) | TurnOutcome::Limited { .. }) {
            self.confirming.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        } else {
            self.seal_outcomes(session_id);
        }
        if matches!(outcome, TurnOutcome::Completed) {
            self.seal_notes(session_id);
        } else {
            self.noting.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        }
    }

    /// The session has the notes its turn opened with: it knows what they say now.
    fn seal_notes(&self, session_id: &str) {
        let heard = self.noting.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if let Some((now, changes)) = heard {
            crate::prompt_state::mark_seen(&self.store, session_id, &now, &changes);
        }
    }

    /// The agent has the outcomes its turn opened with: they are told.
    fn seal_outcomes(&self, session_id: &str) {
        let heard = self.confirming.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if let Some(heard) = heard {
            crate::confirmations::told(&self.store, &heard);
        }
    }

    /// Hand over what a letter that has just been dropped in left waiting.
    /// A subagent, a session and a bot take it as a turn;
    /// see [`TurnHost::wake`].
    pub fn deliver_to(&self, target: &crate::session::Session) -> bool {
        self.wake(&target.id)
    }

    /// A letter has landed in `session_id`'s box: start the turn it asks for,
    /// or steer it into the one that runs. A paused session is not woken by other
    /// sessions' letters ([`session::PAUSE_AFTER`]). Letters from sessions wait for the next to come
    /// close behind them (17); a question, an approval and anything the user
    /// wrote do not. Returns whether a turn started.
    pub fn wake(&self, session_id: &str) -> bool {
        self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else {
            return false;
        };
        let Some(drive) = driven(&session) else {
            return false;
        };
        // Read only: what waits for a retired provider's session stays as it is.
        if session::refuse_closed(&self.store, &session).is_err() {
            return false;
        }
        if drive == Driven::Bot {
            return self.drain_mailbox(session_id);
        }
        let Ok(pending) = mailbox::waiting(&self.store, session_id) else {
            return false;
        };
        let from_user = |letter: &mailbox::Letter| letter.from.kind.as_deref() == Some("user");
        let (Some(oldest), Some(newest)) =
            (pending.iter().map(|letter| letter.at).min(), pending.iter().map(|letter| letter.at).max())
        else {
            return false;
        };
        if session::paused(&self.store, session_id)
            && pending.iter().all(|letter| session::counts_toward_pause(&self.store, session_id, &letter.from))
        {
            return false;
        }
        let urgent = pending.iter().any(|letter| {
            from_user(letter) || letter.kind == mailbox::QUESTION || letter.kind == mailbox::APPROVAL || letter.dispatch.is_some()
        });
        if !urgent {
            let (wait, max) = *self.batch_window.lock().unwrap_or_else(|e| e.into_inner());
            let left =
                batch_remaining(oldest, newest, crate::store::now_millis(), wait.as_millis() as i64, max.as_millis() as i64);
            if left > 0 {
                self.wake_later(session_id, Duration::from_millis(left as u64));
                return false;
            }
        }
        // The turn may end while it is written into, and its end finds these
        // letters taken: back in the box, nobody else would hand them over.
        if self.is_running(session_id) && self.steer_waiting(&session, &pending) {
            return true;
        }
        self.drain_mailbox(session_id)
    }

    #[cfg(test)]
    pub(crate) fn carrying_for_test(&self, session_id: &str, letters: Vec<String>) {
        self.carrying.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string(), letters);
    }

    #[cfg(test)]
    pub(crate) fn set_batch_window(&self, wait: Duration, max: Duration) {
        *self.batch_window.lock().unwrap_or_else(|e| e.into_inner()) = (wait, max);
    }

    /// Look at the box again once the batch window has passed. One timer per
    /// session: a letter that comes meanwhile is seen when it fires.
    fn wake_later(&self, session_id: &str, after: Duration) {
        if !self.batching.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string()) {
            return;
        }
        let host = self.clone();
        let id = session_id.to_string();
        thread::spawn(move || {
            thread::sleep(after);
            host.batching.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            host.wake(&id);
        });
    }

    /// What its subagents report, ask and need decided goes into a running
    /// turn as one steer, where its provider takes a steer without
    /// interrupting a tool. A message waits for the turn's end: a
    /// `send_message` steers by default, so what is left here is one sent with
    /// `steer: false`, one sent while the session was paused, the user's own
    /// (they chose to queue), one with a command, and anything for Grok,
    /// which takes no steer: they wait for its end, which hands them over as
    /// one turn.
    fn steer_waiting(&self, session: &crate::session::Session, pending: &[mailbox::Letter]) -> bool {
        if !STEERABLE.contains(&session.provider.as_str())
            || pending.iter().any(|letter| {
                letter.dispatch.is_some() || letter.from.kind.as_deref() == Some("user") || letter.kind == mailbox::MESSAGE
            })
        {
            return false;
        }
        let letters = match mailbox::claim_batch(&self.store, &session.id, mailbox::BATCH_CHARS) {
            Ok(letters) if !letters.is_empty() => letters,
            _ => return false,
        };
        let first = &letters[0];
        let rest: Vec<Extra> = letters[1..]
            .iter()
            .map(|letter| Extra {
                letter: letter.id.clone(),
                text: letter.text.clone(),
                from: letter.from.clone(),
                kind: mailbox::letter_kind(&self.store, &letter.id),
            })
            .collect();
        let tried = self.steer_files(&session.id, &first.text, first.from.clone(), Some(first.id.clone()), Vec::new(), rest);
        match tried {
            Ok(()) => {
                self.mark_reports_seen(&letters);
                true
            }
            Err(_) => {
                for letter in &letters {
                    let _ = mailbox::release(&self.store, &letter.id);
                }
                false
            }
        }
    }

    /// What each report or question shows of its child is seen once it is
    /// handed over: a read or a wait after this does not hand it out again.
    fn mark_reports_seen(&self, letters: &[mailbox::Letter]) {
        for letter in letters {
            let reported = letter.is_report() || letter.kind == mailbox::QUESTION || letter.kind == mailbox::APPROVAL;
            if let (true, false, Some(cursor)) = (reported, letter.from.id.is_empty(), letter.event_cursor) {
                let _ = crate::session_events::mark_seen(&self.store, &letter.from.id, cursor);
            }
        }
    }

    /// Letters left waiting for an idle bot — a delivery that raced a turn
    /// ending, or a daemon that stopped between the two — are invisible: only
    /// the end of a turn looks in a box. This is the sweep at startup.
    pub fn deliver_waiting(&self) {
        // What was typed into a turn goes ahead of what was waiting behind it.
        self.say_again();
        let Ok(sessions) = crate::session::list_all(&self.store) else {
            return;
        };
        for session in sessions {
            let idle = !matches!(session.status.as_str(), "working" | "needs-input" | "starting" | "exited");
            if driven(&session).is_none() || !idle {
                continue;
            }
            if mailbox::waiting_count(&self.store, &session.id).unwrap_or(0) > 0 {
                self.deliver_to(&session);
            }
        }
    }

    /// The end of a child session's turn, in the order a waiter depends on:
    /// the block that marks it, the status, the event at that block's
    /// position, the letter to a bot parent, and only then the wake-up.
    /// A message queued behind the turn goes over last, so the event it
    /// follows is already written.
    fn settle_child(&self, session: &crate::session::Session, outcome: TurnOutcome, sent_now: bool) {
        let id = session.id.as_str();
        let exit_by = self.exiting.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        let (kind, detail, status) = match (outcome, exit_by) {
            (_, Some(by)) => {
                self.transcripts.apply(id, HarnessEvent::SessionEnded { code: None });
                self.transcripts.append_system(id, &format!("Stopped by {by}"), NoteKind::Note);
                ("exited", format!("stopped by {by}"), "exited")
            }
            // One the CLI started by itself and closed without a word, as it does
            // with all but the last of several works that end together: nothing
            // happened for anyone to hear, and the last result stands.
            (TurnOutcome::Completed, None) if self.transcripts.read(id, crate::session_events::said_nothing) => {
                self.transcripts.set_status(id, "idle", None);
                self.transcripts.flush(id);
                self.pass_up_unanswered(id, false);
                self.drain_mailbox(id);
                return;
            }
            (TurnOutcome::Completed, None) => {
                self.transcripts.append_system(id, crate::session_events::TURN_ENDED, NoteKind::Quiet);
                ("turn", "completed".to_string(), "idle")
            }
            // Not a subagent's (`limited`): its parent starts its next turn.
            (TurnOutcome::Limited { .. }, None) => {
                self.transcripts.append_system(id, "Stopped", NoteKind::Quiet);
                ("turn", "stopped".to_string(), "idle")
            }
            (TurnOutcome::Failed(message), None) => {
                self.transcripts.apply(id, HarnessEvent::SessionError { message: message.clone(), kind: None });
                ("error", message, "error")
            }
            (TurnOutcome::Stopped, None) => {
                self.transcripts.apply(id, HarnessEvent::SessionEnded { code: None });
                self.transcripts.append_system(id, "Stopped", NoteKind::Quiet);
                ("turn", "stopped".to_string(), "idle")
            }
        };
        self.transcripts.set_status(id, status, None);
        self.transcripts.flush(id);
        self.child_event(session, kind, &detail);
        // Stopped from the window is the user saying enough: what is queued
        // waits for them, as it does for a bot, unless they stopped it to send
        // a message now. What its own subagents wait on cannot.
        let rests = detail == "stopped" && !sent_now;
        self.pass_up_unanswered(id, rests);
        if status == "exited" {
            let _ = mailbox::drop_waiting(&self.store, id);
            return;
        }
        if !rests {
            self.drain_mailbox(id);
        }
    }

    /// What a provider said, into the transcript; a subagent's parent hears of
    /// the compactions in it.
    fn apply_all(&self, session_id: &str, events: Vec<HarnessEvent>) {
        for event in events {
            self.apply_one(session_id, event);
        }
    }

    fn apply_one(&self, session_id: &str, event: HarnessEvent) {
        let compacted = matches!(&event, HarnessEvent::SessionNote { message, .. } if message == crate::prompt_state::COMPACTED);
        // A steer the turn has read: its letter is delivered, once its line is on disk. The other way round, a
        // daemon that dies between the two loses the line.
        let read = match &event {
            HarnessEvent::UserMessage { letter_id: Some(id), .. } => Some(id.clone()),
            _ => None,
        };
        self.transcripts.apply(session_id, event);
        if let Some(id) = read {
            self.transcripts.flush(session_id);
            let _ = mailbox::delivered(&self.store, &[id]);
        }
        if compacted {
            self.child_compacted(session_id);
        }
    }

    /// A child compacted. Nothing else tells its parent before the turn ends,
    /// and one whose job never fits would compact for good: every
    /// [`mailbox::COMPACTIONS_TOLD`] in one job the parent gets a notice, which
    /// wakes it. A newer notice takes the place of one still waiting. No
    /// session event: the turn goes on, and the child's last event stays what
    /// it was.
    fn child_compacted(&self, session_id: &str) {
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else {
            return;
        };
        if session.kind != "child" {
            return;
        }
        let compactions = self.spend(session_id).compactions;
        if compactions == 0 || compactions % mailbox::COMPACTIONS_TOLD != 0 {
            return;
        }
        tracing::warn!(session_id, compactions, "child.keeps_compacting");
        // What the user started in the subagent's tab is theirs to follow.
        if self.user_started.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id) {
            return;
        }
        let Some(parent) = session.parent_id.as_deref().and_then(|id| session::get(&self.store, id.to_string()).ok().flatten())
        else {
            return;
        };
        if driven(&parent).is_some() {
            let from = crew_protocol::BotRef {
                id: session.id.clone(),
                name: session.name.clone(),
                kind: Some("session".into()),
                machine: None,
            };
            let text = mailbox::compacting_text(compactions);
            let _ = mailbox::dispose_notices(&self.store, &parent.id, &session.id);
            if let Err(error) = mailbox::put(&self.store, mailbox::Letter::new(&parent.id, &from, &text, mailbox::NOTICE, None)) {
                tracing::warn!(session_id, error = %crate::trace::error_text(&error), "child.notice_unwritten");
            }
        }
        // A parent blocked in a wait reads it there, before the letter goes.
        self.signal.notify();
        self.wake(&parent.id);
    }

    /// Write a child's event at the end of its transcript, with the report
    /// to a bot parent in the same transaction; then wake whoever waits, and
    /// only then try to hand the report over.
    fn child_event(&self, session: &crate::session::Session, kind: &str, outcome: &str) {
        self.record_child_event(session, kind, outcome, true);
    }

    /// [`TurnHost::child_event`], with a letter to a bot parent only when
    /// `tell` says so.
    fn record_child_event(&self, session: &crate::session::Session, kind: &str, outcome: &str, tell: bool) {
        let id = session.id.as_str();
        let cursor = self.transcripts.len(id) as i64;
        let report = match kind {
            // Its own words alone: one the CLI started by itself has no
            // message before it to tell them from the last turn's.
            "turn" => self.transcripts.read(id, |blocks| crate::session_events::report(crate::session_events::last_turn(blocks))),
            _ => self.transcripts.read(id, crate::session_events::report),
        };
        // Its turn is over: that it was compacting is old news.
        if let Some(parent) = session.parent_id.as_deref() {
            let _ = mailbox::dispose_notices(&self.store, parent, id);
        }
        let letter = if tell { self.report_letter(session, kind, outcome, &report, cursor) } else { None };
        let written =
            crate::session_events::record_reporting(&self.store, id, cursor, kind, outcome, &report, None, letter.as_ref());
        if let Err(error) = &written {
            tracing::warn!(session_id = %id, error = %crate::trace::error_text(&error.to_string()), "transcript.event_unwritten");
        }
        self.signal.notify();
        if let (Ok(()), Some(letter)) = (written, letter) {
            self.wake(&letter.to_session);
        }
    }

    /// A session that started a subagent hears how each turn ended in its own
    /// box, as a `report` letter that wakes it, so it never sits in a wait to
    /// find out. What it asks comes by `child_asks`.
    /// `None` when there is no parent with turns to tell.
    fn report_letter(
        &self,
        session: &crate::session::Session,
        kind: &str,
        outcome: &str,
        report: &str,
        cursor: i64,
    ) -> Option<mailbox::Letter> {
        let parent = session.parent_id.as_deref().and_then(|id| session::get(&self.store, id.to_string()).ok().flatten())?;
        // A bot or a session has turns a report can wake.
        if driven(&parent).is_none() {
            return None;
        }
        // What the user started in the subagent's tab is theirs: how the turn
        // ended is not the parent's to hear. An exit mid-turn still is.
        if matches!(kind, "turn" | "error") && self.user_started.lock().unwrap_or_else(|e| e.into_inner()).contains(&session.id) {
            return None;
        }
        // A subagent that delegated reports when its work is done, not at each
        // turn's end: while what it started still runs, or reports of it wait
        // to start its next turn, its parent would get a result that is not
        // one, and then another when that turn ends.
        if (kind, outcome) == ("turn", "completed") && self.has_work_underway(session) {
            return None;
        }
        let from = crew_protocol::BotRef {
            id: session.id.clone(),
            name: session.name.clone(),
            kind: Some("session".into()),
            machine: None,
        };
        let what = match (kind, outcome) {
            ("turn", "completed") => None,
            ("turn", _) => Some("Its turn was stopped. What it said last:".to_string()),
            ("error", message) => Some(format!("Its turn failed: {message}\nWhat it said last:")),
            ("exited", why) => Some(format!("It exited ({why}).")),
            _ => None,
        };
        let report = report.trim();
        let body = match (what, report.is_empty()) {
            (None, true) => "It ended its turn without a final message.".to_string(),
            (None, false) => report.to_string(),
            (Some(what), true) => what,
            (Some(what), false) => format!("{what}\n\n{report}"),
        };
        Some(mailbox::Letter::new(&parent.id, &from, &body, mailbox::REPORT, Some(cursor)))
    }

    /// Whether `session` has subagents of its own that have not finished:
    /// working, waiting on an answer or an approval, or with letters still on
    /// their way; or letters of theirs waiting to start its next turn.
    fn has_work_underway(&self, session: &crate::session::Session) -> bool {
        let Ok(rows) = session::list(&self.store, session.workspace_id.clone()) else {
            return false;
        };
        let kids: Vec<&crate::session::Session> =
            rows.iter().filter(|row| row.kind == "child" && row.parent_id.as_deref() == Some(session.id.as_str())).collect();
        let running = kids.iter().any(|kid| {
            !matches!(kid.status.as_str(), "idle" | "error" | "exited" | "done")
                || (kid.status != "exited" && mailbox::undelivered_count(&self.store, &kid.id).is_ok_and(|count| count > 0))
        });
        running
            || (!self.is_stalled(&session.id)
                && mailbox::waiting(&self.store, &session.id)
                    .is_ok_and(|letters| letters.iter().any(|letter| kids.iter().any(|kid| kid.id == letter.from.id))))
    }

    /// Stop a child for good: its turn ends as an exit. An idle child has no
    /// turn to end, so the caller settles it with [`TurnHost::exit_idle_child`].
    /// Returns whether a turn was running.
    pub fn exit_child(&self, session_id: &str, by: &str) -> bool {
        if !self.is_running(session_id) {
            return false;
        }
        self.exiting.lock().unwrap_or_else(|e| e.into_inner()).insert(session_id.to_string(), by.to_string());
        self.cancel(session_id, true, "exit");
        true
    }

    /// An idle child that exits: there is no turn to end, so the block and the
    /// event are written here. Its parent already had the report of its last
    /// turn, so no letter goes: waking a parent only to say a finished child
    /// is gone would cost it a whole turn over its context. A wait or
    /// `read_session` still shows the exit.
    pub fn exit_idle_child(&self, session: &crate::session::Session, why: &str, note: &str) {
        // A child that kept its process for the next turn has no next turn.
        self.release(&session.id);
        self.transcripts.append_system(&session.id, note, NoteKind::Note);
        self.transcripts.set_status(&session.id, "exited", None);
        self.transcripts.flush(&session.id);
        self.pass_up_unanswered(&session.id, true);
        let _ = mailbox::drop_waiting(&self.store, &session.id);
        self.record_child_event(session, "exited", why, false);
    }

    /// Sessions a restart of the daemon caught mid-turn: `settle_open_turns`
    /// left them `starting`. Each carries on in its own conversation, told
    /// why its turn broke off in a hidden message, so whoever waits on it
    /// still gets a report and the user finds it finished. What else waits in
    /// its box goes after that turn. A bot or the user's session that was still
    /// carrying a letter is not among them: the letter starts its turn again
    /// (`deliver_waiting`). A child or the user's session whose first turn
    /// never bound a conversation starts that turn again; a bot with none is
    /// handed what waits for it.
    pub fn resume_interrupted(&self) {
        // A routine's run the daemon's stop cut short has nobody to publish it: its conversation is gone and
        // the run is told as failed (`scheduler`).
        let _ = session::sweep_runs(&self.store);
        let Ok(rows) = session::list_all(&self.store) else {
            return;
        };
        for row in rows.into_iter().filter(|row| driven(row).is_some() && row.status == "starting") {
            if self.is_running(&row.id) {
                continue;
            }
            // Read only: a retired provider's subagent takes no turn. It is
            // settled quietly, with no note and no report to its parent.
            if session::is_retired_provider(&row.provider) {
                self.transcripts.set_status(&row.id, "exited", None);
                continue;
            }
            if conversation_to_resume(&row).is_some() {
                self.settle_read_letters(&row.id);
            }
            self.start_again(&row, CUT_BY_RESTART);
        }
    }

    /// The letters a turn cut by a restart had begun on went back in the box with the rest (`release_unfinished`).
    /// The conversation it carries on in has them: handed over after it, they would be its job done twice. One
    /// the provider said nothing after may not have reached it, and stays.
    fn settle_read_letters(&self, session_id: &str) {
        use crew_protocol::BlockRole;
        let waiting = mailbox::waiting(&self.store, session_id).unwrap_or_default();
        let read: Vec<String> = self.transcripts.read(session_id, |blocks| {
            let answered = blocks.iter().rposition(|block| !matches!(block.role, BlockRole::User | BlockRole::System));
            let read = &blocks[..answered.unwrap_or(0)];
            let shown = |id: &str| read.iter().any(|block| block.letter_id.as_deref() == Some(id));
            waiting.into_iter().map(|letter| letter.id).filter(|id| shown(id)).collect()
        });
        let _ = mailbox::delivered(&self.store, &read);
    }

    /// A turn cut short for `why` carries on in its conversation; a first turn
    /// that never bound one goes again as it was.
    fn start_again(&self, row: &crate::session::Session, why: &str) {
        let cwd = session::cwd(&self.store, row).unwrap_or_default();
        let child = driven(row) == Some(Driven::Child);
        let (text, from, hidden, letter) = if conversation_to_resume(row).is_some() {
            (carry_on_text(row, why), None, Some(true), None)
        } else if driven(row) == Some(Driven::Bot) {
            self.transcripts.set_status(&row.id, "idle", None);
            self.wake(&row.id);
            return;
        } else {
            let (blocks, _) = self.transcripts.since(&row.id, 0);
            match blocks.into_iter().find(|block| block.role == crew_protocol::BlockRole::User) {
                Some(first) => (first.text, first.from_bot, None, first.letter_id),
                None if child => {
                    self.transcripts.set_status(&row.id, "error", None);
                    self.child_event(row, "error", "Crew restarted before its first turn began");
                    return;
                }
                None => {
                    self.transcripts.set_status(&row.id, "idle", None);
                    self.wake(&row.id);
                    return;
                }
            }
        };
        // A greeting the restart cut is still the greeting as it carries on.
        let greeting = row.kind == "bot" && self.transcripts.read(&row.id, is_greeting);
        let started = self.start(TurnStart {
            session_id: row.id.clone(),
            cwd,
            text,
            files: None,
            mentions: None,
            hidden,
            from_bot: from,
            sent_at: None,
            nonce: None,
            letter_id: letter,
            mode: None,
            command: None,
            skills: None,
        });
        if greeting && started.is_ok() {
            self.greeting.lock().unwrap_or_else(|e| e.into_inner()).insert(row.id.clone());
        }
        if let Err(error) = started {
            self.transcripts.apply(&row.id, HarnessEvent::SessionError { message: error.clone(), kind: None });
            self.transcripts.set_status(&row.id, "error", None);
            if child {
                self.child_event(row, "error", &error);
            }
        }
    }

    /// Whether a session has a turn: from `start` until its outcome is in.
    pub fn is_running(&self, session_id: &str) -> bool {
        self.running.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id)
    }

    /// Whether the end of a turn of the session's is still being told.
    #[cfg(test)]
    pub(crate) fn is_closing(&self, session_id: &str) -> bool {
        self.closing.lock().unwrap_or_else(|e| e.into_inner()).contains_key(session_id)
    }

    /// Whether a child's turn has ended but its event is not written yet.
    pub fn is_settling(&self, session_id: &str) -> bool {
        self.settling.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id)
    }

    fn run_claude(&self, session: crate::session::Session, params: TurnStart, history: Option<Memory>) -> TurnOutcome {
        let outcome = self.claude_turn(&session, &params, history);
        self.claude_turn_ended(&session, &outcome);
        outcome
    }

    /// What a Claude turn's end leaves of its process, for a turn Crew sent
    /// and one the CLI started alike. The session keeps it for its next turn
    /// (see [`TurnHost::park`]) when the turn completed, or was stopped: the
    /// next turn waits for the interrupt's own result before it runs on it.
    /// What it runs in the background stays with it, and pins it.
    ///
    /// A steer the turn ended before reading is not lost. After a result the
    /// CLI still holds it, and starts a turn of its own on it, whose echo puts
    /// it in the transcript: it stays the process's. A CLI that starts none
    /// within [`STEER_GRACE`] has let it go, and it is sent again
    /// ([`TurnHost::resend_unread`]). A stop took it back from
    /// the CLI (`cancel_queued`) and a failure leaves nobody to start that
    /// turn: then it waits in the box, and the end of this turn hands it over
    /// as the next one, or leaves it to the user after a stop.
    fn claude_turn_ended(&self, session: &crate::session::Session, outcome: &TurnOutcome) {
        let session_id = session.id.as_str();
        let mut watch = None;
        let unread = match self.lock().get_mut(session_id) {
            Some(Live::Claude(live)) => {
                drop_pending(live);
                if matches!(outcome, TurnOutcome::Completed) {
                    if !live.steers.is_empty() {
                        watch = Some((live.epoch, live.turn));
                    }
                    Vec::new()
                } else {
                    std::mem::take(&mut live.steers)
                }
            }
            _ => Vec::new(),
        };
        for steer in unread {
            steer.put_back(&self.store, session_id);
        }
        self.park(session, matches!(outcome, TurnOutcome::Completed | TurnOutcome::Stopped));
        if let Some((epoch, turn)) = watch {
            let host = self.clone();
            let id = session_id.to_string();
            self.after(STEER_GRACE, move || host.resend_unread(&id, epoch, turn, 0));
        }
    }

    /// The steers a completed turn left unread, still held [`STEER_GRACE`]
    /// after it with no turn of the CLI's begun on them: the CLI let them go,
    /// and they are sent as the next turn. Its own thread: taking them back
    /// may wait on the CLI's answer. `tries` counts the times the CLI kept
    /// them before.
    fn resend_unread(&self, session_id: &str, epoch: u64, turn: u64, tries: u32) {
        let host = self.clone();
        let id = session_id.to_string();
        thread::spawn(move || {
            if host.agents.closing() {
                return;
            }
            if let Some(taken) = host.take_unread(&id, Some((epoch, turn))) {
                host.settle_unread(&id, taken, tries, true);
            }
        });
    }

    /// Take back the steers a completed turn left unread on its process, to
    /// put them in the box as they were, ahead of anything sent since. `at` is
    /// the process and turn that left them, or `None` for whichever did (a
    /// message of the user's is on its way in). [`TurnHost::settle_unread`]
    /// finishes it.
    ///
    /// Sent again to a CLI that still holds them, they would be read twice,
    /// so the CLI is let go of them first. A process with nothing in the
    /// background goes, and the next turn launches one that resumes the
    /// conversation. One with work running keeps it: it is asked to drop what
    /// it holds (`interrupt` with `cancel_queued`, which an idle CLI answers
    /// with no `result` and which spares its tasks), and only a CLI that says
    /// it holds nothing more (`still_queued` empty, which Claude Code 2.1.337
    /// always reports) has them sent again; one that does not answer, or still
    /// holds some, keeps them, and is given another [`STEER_GRACE`] to start
    /// its own turn on them.
    ///
    /// All of it under the session's claim in `running`, taken here with the
    /// checks as [`TurnHost::adopt_claude_turn`] takes it: a turn begun a
    /// moment before (its message not written yet) is not run over, and one
    /// sent meanwhile waits in the box. Muted from the same moment, till the
    /// interrupt's answer: a turn the CLI began before it read the interrupt
    /// is cut by it, and is not heard; one it begins after is adopted.
    fn take_unread(&self, session_id: &str, at: Option<(u64, u64)>) -> Option<Unread> {
        let working = self.background.read(session_id, |board| !board.running().is_empty()).unwrap_or(true);
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let mut map = self.lock();
        let Some(Live::Claude(live)) = map.get_mut(session_id) else {
            return None;
        };
        let stale = at.is_some_and(|(epoch, turn)| live.epoch != epoch || live.turn != turn);
        if stale || running.contains(session_id) || live.active || live.mute || live.steers.is_empty() {
            return None;
        }
        live.mute = true;
        live.muted_init = false;
        running.insert(session_id.to_string());
        Some(Unread { epoch: live.epoch, steers: std::mem::take(&mut live.steers), working })
    }

    /// The end of [`TurnHost::take_unread`]: the CLI let go of the steers, or
    /// the process goes, and they are put back in the box; or the CLI keeps
    /// them, and they are its own again, watched another [`STEER_GRACE`] (at
    /// most [`TAKE_BACK_TRIES`] times). Then the claim goes: to a turn the CLI
    /// began meanwhile, which is the session's now, and with `drain` the box
    /// is handed over, whatever became of the steers, so nothing sent during
    /// the claim is left in it.
    fn settle_unread(&self, session_id: &str, taken: Unread, tries: u32, drain: bool) {
        let Unread { epoch, steers, working } = taken;
        let mut unread = Some(steers);
        if working {
            let answer = self.claude_control_marked(
                session_id,
                Some(epoch),
                json!({ "subtype": "interrupt", "cancel_queued": true }),
                |live, id| live.flush_call = Some(id.to_string()),
            );
            let let_go = answer
                .as_ref()
                .is_ok_and(|answer| answer.get("still_queued").and_then(Value::as_array).is_some_and(Vec::is_empty));
            let mut watch = None;
            if let Some(Live::Claude(live)) = self.lock().get_mut(session_id) {
                if live.epoch == epoch {
                    // Not answered: the mute is lifted here. A turn the CLI
                    // began meanwhile lifts it at its `result`.
                    if live.flush_call.take().is_some() && !live.muted_init {
                        live.mute = false;
                    }
                    if !let_go {
                        let mut held = unread.take().unwrap_or_default();
                        held.append(&mut live.steers);
                        live.steers = held;
                        // A turn that runs on them now watches them at its end.
                        if !live.active && tries + 1 < TAKE_BACK_TRIES {
                            watch = Some(live.turn);
                        }
                    }
                }
            }
            tracing::info!(session_id, let_go, error = answer.err().as_deref(), "claude.steer.take_back");
            if let Some(turn) = watch {
                let host = self.clone();
                let id = session_id.to_string();
                self.after(STEER_GRACE, move || host.resend_unread(&id, epoch, turn, tries + 1));
            }
        } else {
            self.release(session_id);
        }
        let unread = unread.unwrap_or_default();
        if !unread.is_empty() {
            tracing::info!(session_id, steers = unread.len(), relaunch = !working, "claude.steer.resend");
        }
        for steer in unread {
            steer.put_back(&self.store, session_id);
        }
        let adopted = {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            running.remove(session_id);
            self.claim_unclaimed(&mut running, session_id)
        };
        if let Some(rx) = adopted {
            if let Ok(Some(row)) = session::get(&self.store, session_id.to_string()) {
                self.watch_adopted(&row, rx);
            }
        }
        if drain && !self.agents.closing() {
            self.drain_mailbox(session_id);
        }
    }

    /// Take a turn the CLI started by itself as one nobody sent: the session
    /// is working, its events land in the transcript as a turn with no
    /// message of the user's, and it settles at its `result` like any other
    /// (plan decision Q2). What is sent meanwhile steers or queues as into
    /// any running turn. Called by the reader as the CLI says `system/init`
    /// with no turn of Crew's running on the process of `epoch`.
    ///
    /// The race with a turn of Crew's being started that same moment is
    /// settled at that boundary: a turn whose user message is not written yet
    /// (the session is claimed but the process idle) takes this one over, and
    /// its message goes in as a steer of it would; one whose message is
    /// written already is running, and the CLI's turn is read as its own.
    fn adopt_claude_turn(&self, session_id: &str, epoch: u64) {
        let Ok(Some(row)) = session::get(&self.store, session_id.to_string()) else {
            return;
        };
        if !keeps_process(&row) {
            return;
        }
        let rx = {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(session_id) else {
                return;
            };
            if live.epoch != epoch || live.active || live.mute || !live.initialized {
                return;
            }
            if running.contains(session_id) {
                live.begin_turn(None, true);
                None
            } else {
                let (tx, rx) = oneshot::channel();
                live.begin_turn(Some(tx), true);
                running.insert(session_id.to_string());
                self.watch_now(session_id, rx)
            }
        };
        self.idle.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
        if let Some(rx) = rx {
            self.watch_adopted(&row, rx);
        }
    }

    /// A turn the CLI started by itself that no turn of Crew's took over, now
    /// claimed as the session's running turn; under `running`, which the
    /// caller holds. Its outcome comes on the receiver.
    fn claim_unclaimed(&self, running: &mut HashSet<String>, session_id: &str) -> Option<oneshot::Receiver<TurnOutcome>> {
        let mut map = self.lock();
        let slot = match map.get_mut(session_id) {
            Some(Live::Claude(live)) if live.unclaimed() => &mut live.turn_tx,
            Some(Live::Opencode(live)) if live.unclaimed() => &mut live.turn_tx,
            _ => return None,
        };
        if running.contains(session_id) {
            return None;
        }
        let (tx, rx) = oneshot::channel();
        *slot = Some(tx);
        running.insert(session_id.to_string());
        Some(rx)
    }

    /// The session works on a turn the CLI started by itself, until it ends.
    fn watch_adopted(&self, row: &crate::session::Session, rx: oneshot::Receiver<TurnOutcome>) {
        self.idle.lock().unwrap_or_else(|e| e.into_inner()).remove(&row.id);
        self.transcripts.set_working(&row.id, true);
        self.transcripts.set_status(&row.id, "working", row.provider_session_id.as_deref());
        self.transcripts.apply(&row.id, HarnessEvent::SessionStarted {});
        let host = self.clone();
        let row = row.clone();
        thread::spawn(move || {
            // A turn the CLI began by itself: no Crew turn started it, but it is one all the same.
            let span = turn_span(&row);
            let _in_turn = span.enter();
            let started = Instant::now();
            tracing::info!(kind = %row.kind, adopted = true, "turn.start");
            let outcome = host.block_on(rx).unwrap_or(TurnOutcome::Failed("The reply stopped before it finished.".into()));
            trace_turn_end(&outcome, started);
            if row.provider == "opencode" {
                host.opencode_turn_ended(&row, &outcome);
            } else {
                host.claude_turn_ended(&row, &outcome);
            }
            host.finish_turn(row, outcome, Vec::new());
        });
    }

    /// Until the stop of the turn before has been answered by its own
    /// `result`, which must not end the next one; at most [`INTERRUPT_GRACE`],
    /// after which the stop's own timer lets go of a CLI that never answered.
    fn await_interrupt(&self, session_id: &str) {
        let until = Instant::now() + INTERRUPT_GRACE;
        while Instant::now() < until {
            if !matches!(self.lock().get(session_id), Some(Live::Claude(live)) if live.mute) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    /// The turn itself, on a process armed and launched for it: the user
    /// message goes in, and the outcome is what the process says of it.
    fn claude_turn(&self, session: &crate::session::Session, params: &TurnStart, history: Option<Memory>) -> TurnOutcome {
        let session_id = session.id.clone();
        if self.stop_requested(&session_id) {
            return TurnOutcome::Stopped;
        }
        let (mut kept, changes) = self.claude_arm(session, &params.cwd);
        // A config written a moment ago may not be what the CLI reads yet.
        let recent = changes.iter().any(|change| matches!(change, Change::McpConfig(_)))
            && self.claude_config_recent(session, &params.cwd);
        if kept && !self.apply_claude_changes(&session_id, changes, recent) {
            if self.stop_requested(&session_id) {
                return TurnOutcome::Stopped;
            }
            // Refused, or not answered: the same conversation on a new process.
            self.claude_fresh(session, self.applied(session, &params.cwd));
            kept = false;
        }
        if let Err(error) = self.ensure_claude(session, params, kept) {
            return if self.stop_requested(&session_id) { TurnOutcome::Stopped } else { TurnOutcome::Failed(error) };
        }
        if self.stop_requested(&session_id) {
            return TurnOutcome::Stopped;
        }
        #[cfg(test)]
        if let Some(hook) = self.before_message.lock().unwrap_or_else(|e| e.into_inner()).take() {
            hook();
        }
        let (turn_rx, claude_session_id) = {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(&session_id) else {
                return if self.stop_requested(&session_id) {
                    TurnOutcome::Stopped
                } else {
                    TurnOutcome::Failed("Claude stopped before it could answer.".into())
                };
            };
            if self.stop_requested(&session_id) {
                return TurnOutcome::Stopped;
            }
            let (tx, rx) = oneshot::channel();
            // The CLI started a turn by itself before this message went in:
            // the message joins it, read at its next step or by the turn the
            // CLI starts on it next, and that turn's end is this one's.
            if live.unclaimed() {
                live.turn_tx = Some(tx);
                live.read = false;
            } else {
                live.begin_turn(Some(tx), false);
            }
            (rx, live.claude_session_id.clone())
        };
        let images = crate::files::load_inline_images(params.files.as_deref().unwrap_or(&[]));
        let inline: HashSet<String> = images.iter().map(|image| image.path.clone()).collect();
        let files = path_list(params, &inline);
        // A bot that carries on its session is handed this turn's header
        // alone; one that starts a session, the tail too.
        let history = history.as_ref().map(|memory| memory.for_turn(carries_conversation(session)));
        let message = build_claude_dispatch_message(
            &claude_session_id,
            history,
            params.text.trim(),
            &files,
            &images,
            params.command.as_deref(),
            params.skills.as_deref().unwrap_or_default(),
        );
        if let Err(error) = self.agents.write(&session_id, &serde_json::to_string(&message).unwrap_or_default()) {
            return TurnOutcome::Failed(error);
        }
        // A CLI that read the message and never says a word is stuck, not
        // working: a long tool call is silent too, but only after the model
        // asked for it.
        self.watch_for_silence(&session_id);
        self.ask_claude_title(session, params);
        self.block_on(turn_rx).unwrap_or(TurnOutcome::Failed("The reply stopped before it finished.".into()))
    }

    /// Write a message into a Claude child's running turn. Claude reads it at
    /// its next step and takes it into the turn it is in; its echo puts the
    /// message in the transcript. Refused when no Claude turn is live to take
    /// it, so the caller can queue it instead.
    /// `letter` is the letter it is, already claimed: read, it is delivered;
    /// unread when the turn ends, it waits for the turn the CLI starts on it,
    /// or goes back in the box (see [`TurnHost::claude_turn_ended`]).
    pub fn steer(&self, session_id: &str, text: &str, from: crew_protocol::BotRef, letter: Option<String>) -> Result<(), String> {
        self.steer_files(session_id, text, from, letter, Vec::new(), Vec::new())
    }

    /// [`TurnHost::steer`] for a message with files attached. They go in as
    /// the turn's own message would carry them: Claude takes an image as an
    /// image and the other files as paths to read, Codex takes every one as a
    /// path in the text.
    pub(crate) fn steer_files(
        &self,
        session_id: &str,
        text: &str,
        from: crew_protocol::BotRef,
        letter: Option<String>,
        files: Vec<AttachedFile>,
        rest: Vec<Extra>,
    ) -> Result<(), String> {
        let users = typed_by_user(&from) || rest.iter().any(|extra| typed_by_user(&extra.from));
        if users && self.greeting.lock().unwrap_or_else(|e| e.into_inner()).contains(session_id) {
            return Err("It is writing its first message: this waits for the turn to end".into());
        }
        // The user writing into a turn makes it theirs from now: marked before
        // the write, so a tool call the message provokes finds it.
        // A message from a subagent or another bot takes the mark away: what it provokes is not
        // the user's word, and the user steering in again marks it once more.
        let by_user = typed_by_user(&from);
        let was = self.user_wrote_this_turn(session_id);
        {
            let mut marked = self.user_turns.lock().unwrap_or_else(|e| e.into_inner());
            if by_user {
                marked.insert(session_id.to_string());
            } else {
                marked.remove(session_id);
            }
        }
        let steered = self.steer_into(session_id, text, from, letter, files, rest);
        if steered.is_err() && was != self.user_wrote_this_turn(session_id) {
            // Nothing was taken: it is as it was.
            let mut marked = self.user_turns.lock().unwrap_or_else(|e| e.into_inner());
            if was {
                marked.insert(session_id.to_string());
            } else {
                marked.remove(session_id);
            }
        }
        steered
    }

    fn steer_into(
        &self,
        session_id: &str,
        text: &str,
        from: crew_protocol::BotRef,
        letter: Option<String>,
        files: Vec<AttachedFile>,
        rest: Vec<Extra>,
    ) -> Result<(), String> {
        // The kind first, out of the lock: `codex_steer` takes it again.
        let (codex, opencode, grok) = match self.lock().get(session_id) {
            Some(Live::Codex(_)) => (true, false, false),
            Some(Live::Opencode(_)) => (false, true, false),
            Some(Live::Grok(_)) => (false, false, true),
            _ => (false, false, false),
        };
        if codex {
            return self.codex_steer(session_id, text, from, letter, files, rest);
        }
        if opencode {
            return self.opencode_steer(session_id, text, from, letter, files, rest);
        }
        if grok {
            return Err("Grok cannot take a message in the middle of a turn".into());
        }
        let typed = typed_by_user(&from);
        let steered = self.steer_text_all(session_id, &from, text, letter.as_deref(), &rest);
        let images = crate::files::load_inline_images(&files);
        let inline: HashSet<String> = images.iter().map(|image| image.path.clone()).collect();
        let paths: Vec<String> = files.iter().filter(|file| !inline.contains(&file.path)).map(|file| file.path.clone()).collect();
        // What Claude echoes back is the text of the message it was given, so
        // that is what the echo is known by. A message of images alone has none.
        let sent = crate::providers::with_files(steered.trim(), &paths);
        if sent.trim().is_empty() {
            return Err("A message of only images has no text to know its echo by.".into());
        }
        let message = {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(session_id) else {
                return Err("No Claude turn is running to take it.".into());
            };
            if !live.active || live.cancelled || !live.initialized {
                return Err("No Claude turn is running to take it.".into());
            }
            live.steers.push(Steer {
                sent: sent.clone(),
                text: text.to_string(),
                from,
                kind: letter.as_deref().and_then(|id| mailbox::letter_kind(&self.store, id)),
                letter,
                files,
                typed,
                rest,
            });
            build_claude_user_message(&live.claude_session_id, None, steered.trim(), &paths, &images)
        };
        if let Err(error) = self.agents.write(session_id, &serde_json::to_string(&message).unwrap_or_default()) {
            if let Some(Live::Claude(live)) = self.lock().get_mut(session_id) {
                live.steers.retain(|steer| steer.sent != sent);
            }
            return Err(error);
        }
        Ok(())
    }

    /// A message written into a running turn, under the envelope a queued one
    /// would have; the user's own to their own session or a bot goes as they
    /// typed it.
    pub(crate) fn steer_text(&self, session_id: &str, from: &crew_protocol::BotRef, text: &str) -> String {
        let row = session::get(&self.store, session_id.to_string()).ok().flatten();
        if matches!(row.as_ref().and_then(driven), Some(Driven::User | Driven::Bot)) && from.kind.as_deref() == Some("user") {
            return text.to_string();
        }
        let parent = row.and_then(|row| row.parent_id);
        mailbox::envelope(from, text, None, parent.as_deref())
    }

    /// A batch of letters written into a running turn as one message: each
    /// under its own envelope, one after the other, as a turn would be handed
    /// them. `letter` is the first one's, whose kind picks its envelope.
    fn steer_text_all(
        &self,
        session_id: &str,
        from: &crew_protocol::BotRef,
        text: &str,
        letter: Option<&str>,
        rest: &[Extra],
    ) -> String {
        let kind = letter.and_then(|id| mailbox::letter_kind(&self.store, id));
        let mut all = self.steer_envelope(session_id, from, text, kind.as_ref());
        for extra in rest {
            all.push_str("\n\n");
            all.push_str(&self.steer_envelope(session_id, &extra.from, &extra.text, extra.kind.as_ref()));
        }
        all
    }

    /// A letter's envelope in a running turn, by its kind, as the start of a
    /// turn would hand it: a report reads as a report, not as a message.
    fn steer_envelope(
        &self,
        session_id: &str,
        from: &crew_protocol::BotRef,
        text: &str,
        kind: Option<&crew_protocol::LetterKind>,
    ) -> String {
        use crew_protocol::LetterKind;
        if quota::from_crew(from) {
            return text.to_string();
        }
        match kind {
            Some(LetterKind::Report) => mailbox::report_envelope(from, text, self.spend_by(from)),
            Some(LetterKind::Question) => mailbox::question_envelope(from, text),
            Some(LetterKind::Approval) => mailbox::approval_envelope(from, text),
            _ => self.steer_text(session_id, from, text),
        }
    }

    /// How much a turn may do alone: the session's own autonomy, which Settings
    /// sets on every session at once (`session::set_access_everywhere`).
    fn autonomy(&self, session: &crate::session::Session) -> Autonomy {
        Autonomy::parse(&session.autonomy)
    }

    /// What a process launched for this session now would be given, to
    /// compare with what a kept one was.
    fn applied(&self, session: &crate::session::Session, cwd: &str) -> Launch {
        Launch {
            model: Some(session.model.clone()).filter(|m| !m.is_empty()),
            effort: Some(session.effort.clone()).filter(|e| !e.is_empty()),
            service_tier: Some(session.service_tier.clone()).filter(|tier| !tier.is_empty()),
            autonomy: self.autonomy(session),
            cwd: cwd.to_string(),
            off: crate::provider_servers::off_names(&self.store, &session.provider).into_iter().collect(),
            folders: self.folders_of(session, cwd),
            connectors: self.connector_servers(session, self.mcp().as_ref()).into_iter().map(|server| server.name).collect(),
            mcp_config: self.mcp_config_of(session, cwd),
        }
    }

    /// Gives the turn its state on the process the last one left, when there
    /// is one alive that can run on the settings the session asks for, and
    /// otherwise on an entry of its own for the process
    /// [`TurnHost::ensure_claude`] launches. Returns whether the process was
    /// kept, and the changes it still has to be told of (see [`claude_plan`]):
    /// [`TurnHost::apply_claude_changes`] sends them, which cannot be done here.
    fn claude_arm(&self, session: &crate::session::Session, cwd: &str) -> (bool, Vec<Change>) {
        let session_id = session.id.as_str();
        let applied = self.applied(session, cwd);
        // A stop of the turn before is answered first: its late `result`
        // would otherwise end this turn.
        self.await_interrupt(session_id);
        // Asked before the lock: a process that died while idle without its
        // exit being heard (it was killed under us) is not one to write to.
        let alive = self.agents.running().iter().any(|id| id == session_id);
        let fast_allowed = applied.service_tier.as_deref() != Some("fast") || self.asks_for_fast(session);
        let plan = match self.lock().get(session_id) {
            // A turn the CLI started by itself, that this one takes over: the
            // settings wait for the next turn, as nothing changes mid-turn.
            Some(Live::Claude(live)) if alive && live.unclaimed() => Some(Plan::Changes(Vec::new())),
            Some(Live::Claude(live)) if alive && live.initialized && !live.active && !live.cancelled => {
                Some(claude_plan(&live.applied, &applied, fast_allowed))
            }
            _ => None,
        };
        if let Some(Plan::Changes(changes)) = plan {
            self.idle.lock().unwrap_or_else(|e| e.into_inner()).remove(session_id);
            // The board is not touched: the process is the one that ran what
            // it lists, so the entries stay and go on updating from its events.
            return (true, changes);
        }
        // A setting only a launch sets, a stop, or a process that is gone:
        // another is launched, on the conversation the child carries on.
        self.claude_fresh(session, applied);
        (false, Vec::new())
    }

    /// An entry for a process about to be launched, in place of whatever the
    /// session had.
    fn claude_fresh(&self, session: &crate::session::Session, applied: Launch) {
        let session_id = session.id.as_str();
        self.agents.kill(session_id);
        self.detach(session_id);
        // A session that carries on its own conversation does; a bot starts a
        // clean one. The user's session names it by Crew's id until the CLI
        // moves on from it.
        let claude_session_id = match driven(session) {
            Some(Driven::User) => conversation_to_resume(session).unwrap_or_else(|| session.id.clone()),
            _ => conversation_to_resume(session).unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
        };
        // A bot's turn waits for what it ran in the background, as a child's
        // does: a cut lets the process go before the next one.
        let waits_for_background = matches!(driven(session), Some(Driven::Child | Driven::Bot));
        self.lock().insert(
            session_id.to_string(),
            Live::Claude(Box::new(ClaudeLive::new(claude_session_id, waits_for_background, applied))),
        );
        // The entries stay; what the process before this one still ran is
        // stopped, since it was killed above without its end being heard.
        let now = crate::store::now_millis();
        self.background.touch(session_id, |board| board.launch(now));
    }

    /// Tell a kept process its new settings, before the user message goes in.
    /// Each is recorded as the CLI takes it, so a process that refuses one
    /// still says what it runs on. Returns whether all were taken; on a
    /// refusal or a silence the caller launches the process again. Called
    /// from the turn's thread with no lock held: it waits for the answers,
    /// which the reader thread delivers.
    fn apply_claude_changes(&self, session_id: &str, changes: Vec<Change>, recent_config: bool) -> bool {
        let epoch = match self.lock().get(session_id) {
            Some(Live::Claude(live)) => live.epoch,
            _ => return false,
        };
        for change in changes {
            let request = match &change {
                Change::Connectors(names) => self.mcp().map(|(command, args)| {
                    let servers: Vec<_> =
                        names.iter().map(|name| crate::providers::McpServerSpec::connector(&command, name)).collect();
                    crate::providers::claude::mcp_set_servers_request(&command, &args, &servers)
                }),
                _ => change.request(),
            };
            if let (Change::McpConfig(_), Some(request)) = (&change, &request) {
                // The user's own servers, read again in place. A process that
                // cannot is not launched again for it (that would end what it
                // runs in the background): the turn goes on with the servers
                // it has, the fingerprint stays, and the next message asks
                // again. The panel shows how each server stands, whatever came
                // of it, and nothing is written in the transcript.
                match self.claude_control_on(session_id, Some(epoch), request.clone()) {
                    // A config written within the last two seconds is read, but
                    // not recorded as read: the CLI keeps the file for about a
                    // second, so the next message reads it again.
                    Ok(_) if recent_config => self.ask_claude_mcp(session_id, true),
                    Ok(_) => {
                        self.ask_claude_mcp(session_id, true);
                        match self.lock().get_mut(session_id) {
                            Some(Live::Claude(live)) if live.epoch == epoch => change.record(&mut live.applied),
                            _ => return false,
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%session_id, error = %crate::trace::error_text(&error.to_string()), "claude.mcp_reload_failed")
                    }
                }
                continue;
            }
            if let Some(request) = request {
                let mut taken = self.claude_control_on(session_id, Some(epoch), request.clone());
                // The CLI checks a model with the server within 5 s, and
                // refuses ("Couldn't confirm model ... Try again") when that
                // check did not finish: once more, as it says, before the
                // process is given up on. Not after a silence, which already
                // waited out the longest of waits.
                if matches!(&taken, Err(error) if matches!(change, Change::Model(_)) && error != NO_ANSWER) {
                    taken = self.claude_control_on(session_id, Some(epoch), request);
                }
                if let Err(error) = taken {
                    tracing::warn!(%session_id, error = %crate::trace::error_text(&error.to_string()), "claude.setting_refused");
                    return false;
                }
            }
            match self.lock().get_mut(session_id) {
                Some(Live::Claude(live)) if live.epoch == epoch => change.record(&mut live.applied),
                _ => return false,
            }
        }
        true
    }

    /// The process the turn runs on, up and answering: the one a child kept,
    /// or a new one that is launched and initialized here. A bot's is a
    /// clean Claude session every time; what it remembers is the tail Crew
    /// hands it, not whatever the CLI kept.
    fn ensure_claude(&self, session: &crate::session::Session, params: &TurnStart, kept: bool) -> Result<(), String> {
        let session_id = session.id.clone();
        let claude_session_id = match self.lock().get(&session_id) {
            Some(Live::Claude(live)) => live.claude_session_id.clone(),
            _ => return Err("Claude stopped before it could answer.".into()),
        };
        if !kept {
            self.launch_claude(session, params, &claude_session_id)?;
        }
        self.transcripts.apply(&session_id, HarnessEvent::SessionProviderBound { provider_session_id: claude_session_id });
        self.transcripts.apply(&session_id, HarnessEvent::SessionStarted {});
        Ok(())
    }

    /// Spawns the CLI and waits for it to answer `initialize`.
    fn launch_claude(
        &self,
        session: &crate::session::Session,
        params: &TurnStart,
        claude_session_id: &str,
    ) -> Result<(), String> {
        let session_id = session.id.clone();
        let autonomy = self.autonomy(session);
        let carried = conversation_to_resume(session);
        let mut ids = vec![claude_session_id];
        for id in [carried.as_deref(), session.provider_session_id.as_deref()].into_iter().flatten() {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        let account = self.claude_account(session, &params.cwd, &ids);
        let dir = account.clone().or_else(|| self.claude_default_dir());
        // A session that carries on its own conversation resumes it; a bot
        // starts a clean one. Claude refuses a new session under an id it
        // already holds, so the user's session, which names its conversation
        // before the CLI has written it, resumes only once its file is there.
        let resume = match driven(session) {
            Some(Driven::User) => {
                self.claude_holds(dir.as_deref(), &params.cwd, claude_session_id).then(|| claude_session_id.to_string())
            }
            _ => carried,
        };
        if self.stop_requested(&session_id) {
            self.agents.kill(&session_id);
            return Err("cancelled".into());
        }

        let path = self.resolve_bin("claude").or_else(|_| self.resolve_bin("claude"))?;
        let mcp = self.mcp();
        let connectors = self.connector_servers(session, mcp.as_ref());
        let persona = self.system_prompt(session, Harness::Mcp, mcp.is_some(), &params.cwd);
        // What gives a conversation back its notes the moment a compaction takes them.
        let compact_hook = mcp.as_ref().map(|(exe, _)| crate::providers::claude::compact_hook_command(exe));
        let spawn = ClaudeSpawn {
            model: Some(session.model.clone()).filter(|m| !m.is_empty()),
            effort: Some(session.effort.clone()).filter(|e| !e.is_empty()),
            session_id: Some(claude_session_id.to_string()),
            resume,
            // A steer is matched by its echo, for a bot as for a child.
            replay_user_messages: true,
            // A bot asks nobody: who wrote to it may not be there to answer.
            asks_questions: driven(session) != Some(Driven::Bot),
            system_prompt: persona,
            autonomy,
            mcp_config: mcp.map(|(command, args)| crate::providers::claude::claude_mcp_config(&command, &args, &connectors)),
            user_settings: !crate::session::runs_as_bot(session),
            // A tier carried over from another provider must not ask an
            // account that cannot use fast mode for it.
            fast: session.service_tier == "fast" && self.asks_for_fast(session),
            add_dirs: self.folders_of(session, &params.cwd),
            denied_mcp: crate::provider_servers::spawn_off(&self.store, "claude", &kept_servers(&connectors)),
            compact_hook,
        };
        if self.stop_requested(&session_id) {
            self.agents.kill(&session_id);
            return Err("cancelled".into());
        }
        self.agents.spawn(
            session_id.clone(),
            path,
            build_claude_spawn_args(&spawn),
            params.cwd.clone(),
            // Minted once, with the process: the token is in its environment
            // and its MCP server's, and a later mint would cut both off.
            // `CLAUDE_CODE_ARTIFACT`: in stream-json the CLI withholds its
            // Artifact tools unless asked for them ("sdk_default_off"), and a
            // terminal session has them.
            Some({
                let mut env = self.agent_env(&session_id);
                env.insert("CLAUDE_CODE_ARTIFACT".into(), "1".into());
                env.insert("CLAUDE_CODE_ENTRYPOINT".into(), crate::providers::claude::ENTRYPOINT.into());
                // The next message often comes minutes later, and a subagent
                // waits on tests and builds longer than five: an hour's cache
                // carries both on, where a colder one is written whole again.
                // Asked for here rather than left to the CLI's default, which
                // gives its own subagents five minutes.
                for name in CACHE_TTL_ENVS {
                    env.insert(name.into(), "1h".into());
                }
                // The workspace's account; the default's is whatever crewd was started with.
                if let Some(dir) = &account {
                    env.insert(crate::agent_accounts::CLAUDE_ENV.into(), dir.to_string_lossy().into_owned());
                }
                env
            }),
        )?;
        if self.stop_requested(&session_id) {
            self.agents.kill(&session_id);
            return Err("cancelled".into());
        }

        let began = Instant::now();
        let (init_tx, init_rx) = oneshot::channel();
        {
            let mut map = self.lock();
            if let Some(Live::Claude(live)) = map.get_mut(&session_id) {
                live.init_tx = Some(init_tx);
            }
        }
        let ctrl = {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(&session_id) else {
                return Err("Claude stopped before it could answer.".into());
            };
            let id = format!("ctrl-{}", live.next_control);
            live.next_control += 1;
            // Not a call waited on: its answer is what tells the CLI is up,
            // and it is also the first to list the commands.
            live.init_id = Some(id.clone());
            live.menu_cwd = Some(params.cwd.clone());
            id
        };
        // `perTaskStopAffordance`: Crew stops background work one task at a
        // time (`stop_task`), so the CLI's interrupt is to stop the turn only
        // and spare that work. Without it the interrupt kills it all.
        // `forwardSubagentText`: a subagent's steps carry what it said as well
        // as the tools it called, for its entry in the panel to be read.
        self.agents.write(
            &session_id,
            &serde_json::to_string(&build_control_request(
                &ctrl,
                json!({ "subtype": "initialize", "perTaskStopAffordance": true, "forwardSubagentText": true }),
            ))
            .unwrap_or_default(),
        )?;
        let init = self.block_on(async { tokio::time::timeout(INIT_TIMEOUT, init_rx).await });
        // Waited for once: the CLI says it is up at the start of every turn,
        // and that is nobody's to take.
        if let Some(Live::Claude(live)) = self.lock().get_mut(&session_id) {
            live.init_tx = None;
            live.init_id = None;
        }
        // Stopped while it started: a process half up is not one to keep.
        if self.stop_requested(&session_id) {
            self.agents.kill(&session_id);
            return Err("cancelled".into());
        }
        match init {
            // Up: how large its window is, for a meter before the first answer.
            Ok(Ok(true)) => {
                crate::trace::connected("claude", &session_id, spawn.resume.is_some(), began);
                self.ask_claude_context(&session_id, false, None);
                self.ask_claude_mcp(&session_id, true);
            }
            Ok(Ok(false)) | Ok(Err(_)) => {
                crate::trace::connect_failed("claude", &session_id, "init", "the CLI exited before it said it was up");
                let stderr = self
                    .lock()
                    .get(&session_id)
                    .and_then(|live| match live {
                        Live::Claude(row) => Some(row.stderr.join("\n")),
                        _ => None,
                    })
                    .unwrap_or_default();
                return Err(if stderr.trim().is_empty() {
                    "Claude Code could not start.".into()
                } else {
                    format!("Claude Code could not start.\n{}", stderr.trim())
                });
            }
            Err(_) => {
                crate::trace::connect_failed("claude", &session_id, "init", NO_ANSWER);
                return Err(NO_ANSWER.into());
            }
        }
        Ok(())
    }

    /// A provider that has not said one word is not working, it is stuck: no
    /// output and no exit. Once anything arrives the turn is its own business —
    /// a long tool call is silent too, and killing that would be worse than
    /// waiting.
    fn watch_for_silence(&self, session_id: &str) {
        let host = self.clone();
        let id = session_id.to_string();
        // Claude's process outlives its turns: only the turn armed for is judged.
        let claude_turn = match self.lock().get(session_id) {
            Some(Live::Claude(live)) => Some((live.epoch, live.turn)),
            _ => None,
        };
        self.after(FIRST_OUTPUT_TIMEOUT, move || host.abort_if_silent(&id, claude_turn));
    }

    /// The end of [`TurnHost::watch_for_silence`]: a turn that has heard
    /// nothing yet fails, and a Claude CLI that hangs is let go with it.
    fn abort_if_silent(&self, id: &str, claude_turn: Option<(u64, u64)>) {
        let silent = {
            let map = self.lock();
            match map.get(id) {
                Some(Live::Claude(live)) => {
                    claude_turn == Some((live.epoch, live.turn))
                        && live.active
                        && !live.saw_output
                        && !live.cancelled
                        && !live.mute
                }
                Some(Live::Codex(live)) => live.active && !live.saw_output && !live.cancelled,
                Some(Live::Grok(live)) => live.active && !live.saw_output && !live.cancelled,
                Some(Live::Opencode(live)) => live.active && !live.saw_output && !live.cancelled,
                _ => false,
            }
        };
        if silent {
            tracing::warn!(session_id = %id, waited_s = FIRST_OUTPUT_TIMEOUT.as_secs(), reason = "silent", "turn.aborted");
            self.signal(
                id,
                TurnOutcome::Failed(format!(
                    "No answer in {}s. The CLI started and said nothing.",
                    FIRST_OUTPUT_TIMEOUT.as_secs()
                )),
            );
        }
    }

    fn handle_line(&self, session_id: &str, line: &str) {
        {
            let mut map = self.lock();
            match map.get_mut(session_id) {
                Some(Live::Codex(live)) => live.saw_output = true,
                // Grok's handshake and `available_commands_update` are not the
                // model speaking. The driver sets this on a real update.
                Some(Live::Grok(_)) => {}
                _ => {}
            }
        }
        let kind = {
            let map = self.lock();
            match map.get(session_id) {
                Some(Live::Claude(_)) => "claude",
                Some(Live::Codex(_)) => "codex",
                Some(Live::Grok(_)) => "grok",
                Some(Live::Opencode(_)) | None => return,
            }
        };
        match kind {
            "claude" => self.handle_claude_line(session_id, line),
            "codex" => self.handle_codex_line(session_id, line),
            "grok" => self.handle_grok_line(session_id, line),
            _ => {}
        }
    }

    pub(crate) fn handle_claude_line(&self, session_id: &str, line: &str) {
        let Some(rec) = parse_json_line(line) else {
            // A blank line is not a message; anything else that is not JSON is worth a count.
            if !line.trim().is_empty() {
                crate::trace::unparsed("claude", session_id, line);
            }
            return;
        };
        if string_field(Some(&rec), "type").as_deref() == Some("keep_alive") {
            return;
        }
        if claude_speaks(&rec) {
            if let Some(Live::Claude(live)) = self.lock().get_mut(session_id) {
                if live.active && !live.mute {
                    live.saw_output = true;
                }
            }
        }
        // A turn spent some of the plan: Claude is asked for it again.
        if string_field(Some(&rec), "type").as_deref() == Some("rate_limit_event") {
            self.usage.claude_turn_ended();
            self.heard_claude_limit(session_id, &rec);
        }
        if let Some(cancel_id) = parse_control_cancel_id(&rec) {
            let mut map = self.lock();
            if let Some(Live::Claude(live)) = map.get_mut(session_id) {
                live.approvals.retain(|_, pending| {
                    if pending.request_id == cancel_id {
                        let _ = pending.tx.send(Some(ApprovalResolution::Cancelled));
                        false
                    } else {
                        true
                    }
                });
                live.questions.retain(|_, pending| {
                    if pending.request_id == cancel_id {
                        let _ = pending.tx.send(QuestionReply::Cancelled);
                        false
                    } else {
                        true
                    }
                });
            }
            return;
        }
        // The answer to a request Crew is waiting on; the first one, to
        // `initialize`, nobody waits on and it reads as the CLI being up.
        // The CLI also says `system/init` at the start of every turn, with
        // the user's message that follows it: once it is up, that line
        // starts nothing and the turn's own lines go on.
        if let Some((id, result)) = parse_control_response(&rec) {
            let waiter = match self.lock().get_mut(session_id) {
                Some(Live::Claude(live)) => {
                    // Lines after this answer are a turn the CLI began after
                    // it let go of the steers: heard, and adopted.
                    if live.flush_call.as_deref() == Some(id.as_str()) {
                        live.flush_call = None;
                        if !live.muted_init {
                            live.mute = false;
                        }
                    }
                    live.calls.remove(&id)
                }
                _ => None,
            };
            if let Some(waiter) = waiter {
                let _ = waiter.send(result);
                return;
            }
        }
        if let Some(control) = parse_control_request(&rec) {
            self.handle_claude_control(session_id, control);
            return;
        }

        // A turn's `init` and `result` say what became of fast mode: a turn
        // asked to be fast that the account cannot run fast goes at standard
        // speed without an error, and this is how the Fast toggle learns. One
        // that did not ask says nothing of the account.
        let fast_state = string_field(Some(&rec), "fast_mode_state");
        let fast_reason = string_field(Some(&rec), "fast_mode_disabled_reason");
        let asked_fast = || match self.lock().get(session_id) {
            Some(Live::Claude(live)) => live.applied.service_tier.as_deref() == Some("fast"),
            _ => false,
        };
        if (fast_state.is_some() || fast_reason.is_some()) && asked_fast() {
            let dir = crate::agent_accounts::session_claude_dir(&self.store, session_id);
            crate::provider_session::note_claude_fast_turn(dir.as_deref(), fast_state.as_deref(), fast_reason.as_deref());
        }

        // A steer echoed with no turn running: the CLI took it into a turn of
        // its own, whose `init` came before the turn that left it unread had
        // settled, or never came. That turn is the CLI's, as one it starts on
        // `init` is: the steer is read in it, and its reply answers it.
        if string_field(Some(&rec), "type").as_deref() == Some("user") {
            let adopt = match self.lock().get(session_id) {
                Some(Live::Claude(live)) if !live.active && !live.mute && !echoed_steers(&live.steers, &rec).is_empty() => {
                    Some(live.epoch)
                }
                _ => None,
            };
            if let Some(epoch) = adopt {
                self.adopt_claude_turn(session_id, epoch);
            }
        }

        let mut events = Vec::new();
        // Calls whose files Claude handed the person itself.
        let mut handed: Vec<String> = Vec::new();
        let mut bind: Option<String> = None;
        // A result held on background work: its count, and the process and
        // turn it was held on.
        let mut hold: Option<(u64, u64, u64)> = None;
        // A task line for the tray, with the call that started its task.
        let mut task: Option<(Value, Option<(String, String, Map<String, Value>)>)> = None;
        let mut spoke = false;
        // What the model's newest request filled of its window; and whether to
        // ask the CLI for the window again: after a compaction, or at the end
        // of a turn with the window its `result` names.
        let mut used: Option<u64> = None;
        let mut ask: Option<(bool, Option<u64>)> = None;
        // The background work's end, which no turn has to be running to hear.
        let mut unheld = false;
        // The call that started a task the work list already has: a subagent
        // this process did not see start, which a `SendMessage` resumes.
        let mut origin = (rec.get("subtype").and_then(Value::as_str) == Some("task_started"))
            .then(|| string_field(Some(&rec), "task_id"))
            .flatten()
            .and_then(|task| {
                let call =
                    self.background.read(session_id, |board| board.command(&task).and_then(|row| row.tool_call_id.clone()));
                call.flatten().map(|call| (task, call))
            });
        // Background work the transcript already draws: a shell's row is
        // marked "Sent to the background" and says how it ended, and a
        // subagent that finished ends its call's beat (`Explore finished`), so
        // what woke the model needs no line of its own. One that failed or
        // was stopped keeps its line: the beat says only that it reported.
        let completed = string_field(Some(&rec), "status").as_deref() == Some("completed");
        let drawn = (rec.get("subtype").and_then(Value::as_str) == Some("task_notification"))
            .then(|| string_field(Some(&rec), "task_id"))
            .flatten()
            .and_then(|task| {
                self.background.read(session_id, |board| {
                    board.command(&task).is_some_and(|row| {
                        row.tool_call_id.is_some()
                            && match row.kind {
                                crew_protocol::BackgroundKind::Shell => true,
                                crew_protocol::BackgroundKind::Subagent => completed,
                                crew_protocol::BackgroundKind::Monitor => false,
                            }
                    })
                })
            })
            .unwrap_or(false);
        {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(session_id) else {
                return;
            };
            let type_name = string_field(Some(&rec), "type");
            let subtype = string_field(Some(&rec), "subtype");
            let tasks = type_name.as_deref() == Some("system")
                && matches!(
                    subtype.as_deref(),
                    Some("task_started" | "task_progress" | "task_updated" | "task_notification" | "background_tasks_changed")
                );
            if live.mute {
                // The interrupt's result closes the stopped turn: the process
                // is the next turn's to run on. Till then only the background
                // work, which the interrupt spared, is heard.
                if type_name.as_deref() == Some("result") {
                    live.mute = false;
                    live.muted_init = false;
                    live.cancelled = false;
                }
                if type_name.as_deref() == Some("system") && subtype.as_deref() == Some("init") {
                    live.muted_init = true;
                }
                if !tasks {
                    return;
                }
            }
            if let Some(from_line) = session_id_from_message(&rec) {
                if from_line != live.claude_session_id {
                    live.claude_session_id = from_line.clone();
                    bind = Some(from_line);
                }
            }
            // The menu: the CLI sends the whole list again when it finds
            // skills as the agent works in a folder, and a turn's `init` names
            // the skills among the commands.
            if type_name.as_deref() == Some("system") && subtype.as_deref() == Some("commands_changed") {
                let menu = live.menu_cwd.clone().zip(rec.get("commands").map(crate::commands::claude_entries));
                drop(map);
                if let Some((cwd, entries)) = menu {
                    self.learn_commands(session_id, "claude", &cwd, Some(entries), None);
                }
                return;
            }
            if type_name.as_deref() == Some("control_response")
                || (type_name.as_deref() == Some("system") && matches!(subtype.as_deref(), Some("init" | "initialized")))
            {
                // What the line teaches of the menu: the answer to
                // `initialize` lists the commands, and `init` the skills.
                let answer = parse_control_response(&rec)
                    .filter(|(id, _)| live.init_id.as_deref() == Some(id.as_str()))
                    .and_then(|(_, result)| result.ok());
                if answer.is_some() {
                    live.init_id = None;
                }
                let skills = (subtype.as_deref() == Some("init")).then(|| rec.get("skills")).flatten();
                let servers = (subtype.as_deref() == Some("init")).then(|| rec.get("mcp_servers").cloned()).flatten();
                let menu = live.menu_cwd.clone().map(|cwd| {
                    (
                        cwd,
                        answer.as_ref().and_then(|answer| answer.get("commands")).map(crate::commands::claude_entries),
                        skills.map(crate::commands::claude_skill_names),
                    )
                });
                // A turn starting with none of Crew's running is one the CLI
                // started by itself: background work reported, or a steer a
                // turn left unread. Within a turn held on background work, it
                // is that turn carrying on.
                // Auto asked for and another mode given: a model or an
                // organization without auto mode, where Claude asks for all.
                let auto_refused = subtype.as_deref() == Some("init")
                    && live.applied.autonomy == Autonomy::Auto
                    && !live.auto_refused
                    && rec.get("permissionMode").and_then(Value::as_str).is_some_and(|mode| mode != "auto");
                if auto_refused {
                    live.auto_refused = true;
                }
                let turn_starts = subtype.as_deref() == Some("init") && live.initialized;
                let adopt = (turn_starts && !live.active).then_some(live.epoch);
                if turn_starts && live.active {
                    live.held = false;
                }
                if !live.initialized {
                    live.initialized = true;
                    if let Some(tx) = live.init_tx.take() {
                        let _ = tx.send(true);
                    }
                }
                drop(map);
                // The turn after `/clear` opens on the CLI's new conversation:
                // the session follows it, or a relaunch resumes the old one.
                if let Some(id) = bind {
                    self.transcripts.apply(session_id, HarnessEvent::SessionProviderBound { provider_session_id: id });
                }
                if let Some((cwd, entries, skills)) = menu.filter(|(_, entries, skills)| entries.is_some() || skills.is_some()) {
                    self.learn_commands(session_id, "claude", &cwd, entries, skills);
                }
                if let Some(servers) = servers {
                    self.mcp_init(session_id, &servers);
                }
                if auto_refused {
                    self.transcripts.apply(
                        session_id,
                        HarnessEvent::SessionNote { message: AUTO_REFUSED.into(), kind: Some(NoteKind::Note) },
                    );
                }
                if let Some(epoch) = adopt {
                    self.adopt_claude_turn(session_id, epoch);
                }
                return;
            }
            // A subagent's own frame: a step on its call's row, and nothing
            // the agent itself said or did.
            if let Some(steps) = live.subagents.frame(&rec) {
                drop(map);
                // The model it runs on is named by the frames it sends.
                let model = string_field(Some(&rec), "parent_tool_use_id")
                    .zip(rec.get("message").and_then(|message| message.get("model")).and_then(Value::as_str).map(str::to_string));
                if let Some((call, model)) = model {
                    self.background.touch(session_id, |board| board.claude_subagent_model(&call, &model));
                }
                if let Some(id) = bind {
                    self.transcripts.apply(session_id, HarnessEvent::SessionProviderBound { provider_session_id: id });
                }
                for event in steps {
                    self.transcripts.apply(session_id, event);
                }
                return;
            }
            if let Some((task, call)) = origin.take() {
                live.subagents.remember(&task, &call);
            }
            let tools = &live.tools_by_id;
            events.extend(live.subagents.task(&rec, |id| tools.get(id).map(|tool| (tool.name.clone(), tool.input.clone()))));
            let notice = live.subagents.notice(&rec);
            // What the board reads beside the task lines: a turn's result names
            // the windows of its models, and the answer to an Agent call what
            // the subagent used in all.
            let agent_result = type_name.as_deref() == Some("user")
                && rec.get("tool_use_result").is_some_and(|result| result.get("agentId").is_some());
            if tasks || agent_result || type_name.as_deref() == Some("result") {
                let call = string_field(Some(&rec), "tool_use_id")
                    .and_then(|id| live.tools_by_id.get(&id).map(|tool| (id, tool.name.clone(), tool.input.clone())));
                task = Some((Value::Object(rec.clone()), call));
            }
            if type_name.as_deref() == Some("system") {
                match subtype.as_deref() {
                    Some("task_started") => {
                        if let Some(task) = string_field(Some(&rec), "task_id") {
                            if rec.get("is_backgrounded").and_then(Value::as_bool) == Some(true) {
                                live.background.insert(task);
                            } else {
                                live.foreground.insert(task);
                            }
                        }
                    }
                    Some("task_notification") => {
                        let foreground = string_field(Some(&rec), "task_id").is_some_and(|task| {
                            live.background.remove(&task);
                            live.foreground.remove(&task)
                        });
                        // Only what wakes the model is what woke it.
                        if !foreground && wakes_the_model(string_field(Some(&rec), "status").as_deref()) {
                            live.wakes = true;
                            // A subagent this process saw called is drawn by its call's beat.
                            let drawn = drawn || (completed && notice.is_some());
                            let summary = notice.or_else(|| string_field(Some(&rec), "summary")).filter(|_| !drawn);
                            if let Some(summary) = summary.filter(|s| !s.trim().is_empty()) {
                                let summary = summary.trim().to_string();
                                if !live.woken_by.contains(&summary) {
                                    live.woken_by.push(summary);
                                }
                            }
                        }
                    }
                    Some("task_updated") => {
                        let status = rec.get("patch").and_then(|patch| patch.get("status")).and_then(Value::as_str);
                        let done = status.is_some_and(|status| matches!(status, "completed" | "failed" | "killed" | "stopped"));
                        let sent_back = rec.get("patch").and_then(|patch| patch.get("is_backgrounded")).and_then(Value::as_bool)
                            == Some(true);
                        if let (true, Some(task)) = (sent_back, string_field(Some(&rec), "task_id")) {
                            // Sent to the background while it ran: its end
                            // wakes the model after all.
                            live.foreground.remove(&task);
                        }
                        if let (true, Some(task)) = (done, string_field(Some(&rec), "task_id")) {
                            live.background.remove(&task);
                            // Said before its notification: a held turn must
                            // not end in between on work that is to wake it.
                            live.wakes |= !live.foreground.contains(&task) && wakes_the_model(status);
                        }
                    }
                    _ => {}
                }
            }
            // The hook of a compaction ran and Claude took what it printed: the notes are in the
            // conversation. It says so before the boundary of the same compaction.
            if is_compact_hook_done(&rec) {
                crate::prompt_state::handed_back(session_id);
            }
            if is_compact_boundary(&rec) {
                events.push(HarnessEvent::SessionNote {
                    message: crate::prompt_state::COMPACTED.into(),
                    kind: Some(NoteKind::Note),
                });
                ask = Some((true, None));
            } else if type_name.as_deref() == Some("system") && subtype.as_deref() == Some("local_command_output") {
                // What a command the CLI ran itself printed. The 2.1.295 CLI
                // says it as a synthetic assistant message instead, which
                // draws as any reply; this is the SDK's own line for it.
                let output =
                    string_field(Some(&rec), "content").and_then(|content| crate::command_output::local_command_output(&content));
                if let Some(message) = output {
                    events.push(HarnessEvent::SessionNote { message, kind: Some(NoteKind::Note) });
                }
            } else if type_name.as_deref() == Some("stream_event") {
                woken(live, &mut events);
                spoke = true;
                claude_stream(live, &rec, &mut events);
            } else if type_name.as_deref() == Some("assistant") {
                woken(live, &mut events);
                spoke = true;
                claude_assistant(live, &rec, &mut events);
                // One reading per model request, from the first frame of its
                // message; a subagent's request fills its own window.
                if !is_subagent_message(&rec) {
                    if let Some((id, tokens)) = assistant_context(&rec).filter(|(id, _)| *id != live.context_message) {
                        live.context_message = id;
                        used = Some(tokens);
                        if let Some(read) = episode::claude_request(&rec) {
                            self.cache_request(session_id, read);
                        }
                    }
                }
            } else if type_name.as_deref() == Some("user") {
                // A steer Claude has just taken in: it goes in the transcript
                // here, where the model read it, whether in the turn it was
                // written into or in the one the CLI starts by itself on a
                // steer a turn left unread. Whichever it is, the turn's own
                // message was written before it. One of images alone has no
                // text to tell it by.
                if live.active && rec.get("isReplay").and_then(Value::as_bool) == Some(true) {
                    live.read = true;
                }
                if live.active && crate::providers::claude::replayed_text(&rec).is_some() {
                    live.read = true;
                    let matched = echoed_steers(&live.steers, &rec);
                    if !matched.is_empty() {
                        // Taken in the order they were replayed in; the rest stay, in theirs.
                        let mut slots: Vec<Option<Steer>> = std::mem::take(&mut live.steers).into_iter().map(Some).collect();
                        let taken: Vec<Steer> =
                            matched.iter().filter_map(|&at| slots.get_mut(at).and_then(Option::take)).collect();
                        live.steers = slots.into_iter().flatten().collect();
                        for steer in taken {
                            let read = steer.read();
                            events.extend(read);
                        }
                    } else {
                        // Not a steer's: the message the turn was started
                        // with, read.
                        self.confirm_carried(session_id);
                    }
                }
                for result in tool_results_from_user_message(&rec) {
                    // The result names only the call, so the input the row was
                    // opened with is what turns it back into a detail.
                    let tool = live.tools_by_id.get(&result.tool_use_id);
                    let detail = tool
                        .and_then(|tool| claude_tool_result_detail(&tool.name, &tool.input, &result.content, result.is_error));
                    let files =
                        tool.map(|tool| claude_tool_result_files(&tool.name, &tool.input, &result, None)).unwrap_or_default();
                    events.push(HarnessEvent::ToolUpdated {
                        call_id: result.tool_use_id.clone(),
                        title: None,
                        status: Some(if result.is_error { ToolStatus::Failed } else { ToolStatus::Completed }),
                        detail,
                    });
                    if !files.is_empty() {
                        if tool.is_some_and(|tool| tool.name == SHARE_TOOL) && !result.is_error {
                            handed.push(result.tool_use_id.clone());
                        }
                        events.push(HarnessEvent::ToolFiles { call_id: result.tool_use_id, files });
                    }
                }
            } else if type_name.as_deref() == Some("result")
                && live.active
                && !live.read
                && !live.cancelled
                && of_the_clis_own_turn(&rec)
            {
                // The CLI went first with a turn of its own: Crew's message is
                // still to be read, and the turn goes on until its answer.
                tracing::info!(session_id, "claude.result.not_the_turns");
            } else if type_name.as_deref() == Some("result") && live.active {
                live.read = true;
                // Only a turn that is running has a result: one that comes
                // with none (a late answer from a turn already settled, on a
                // process kept between turns) is nobody's to end.
                let failed = if live.cancelled { None } else { claude_turn_failed(&rec) };
                events.push(HarnessEvent::TurnCompleted { usage: Some(claude_turn_usage(&rec)) });
                if live.applied.service_tier.as_deref() == Some("fast") && !live.fast_refused {
                    if let Some(message) = fast_reason.as_deref().and_then(crate::provider_session::claude_fast_refusal) {
                        live.fast_refused = true;
                        events.push(HarnessEvent::SessionNote { message, kind: Some(NoteKind::Note) });
                    }
                }
                if live.waits_for_background && !live.background.is_empty() && failed.is_none() && !live.cancelled {
                    // Not over: Claude carries on by itself once its
                    // background commands finish, and that is the report.
                    live.held_results += 1;
                    live.held = true;
                    hold = Some((live.held_results, live.epoch, live.turn));
                } else {
                    if !live.cancelled {
                        ask = Some((false, result_context_window(&rec)));
                    }
                    live.end_turn(match failed {
                        Some(message) => TurnOutcome::Failed(message),
                        None => TurnOutcome::Completed,
                    });
                }
            }
            // The model speaking is what woke it, at work again.
            if spoke && !is_subagent_message(&rec) {
                live.wakes = false;
                live.held = false;
            }
            // What a held turn waited on was stopped, which wakes nobody: the
            // CLI starts no turn on it, so the result it had is the end.
            if live.active && live.held && live.background.is_empty() && !live.wakes {
                live.end_turn(TurnOutcome::Completed);
                unheld = true;
            }
        }
        if let Some((rec, call)) = task {
            let now = crate::store::now_millis();
            self.background.touch(session_id, |board| {
                board.claude(
                    &rec,
                    |id| call.as_ref().filter(|(call, _, _)| call == id).map(|(_, name, input)| (name.clone(), input.clone())),
                    now,
                )
            });
        }
        // Held on its background commands, the turn is waiting; the model
        // speaking again is the end of that.
        if hold.is_some() {
            self.background.touch(session_id, |board| board.set_waiting(true));
        } else if spoke || unheld {
            self.background.touch(session_id, |board| board.set_waiting(false));
        }
        if let Some(id) = bind {
            self.transcripts.apply(session_id, HarnessEvent::SessionProviderBound { provider_session_id: id });
        }
        if !handed.is_empty() {
            self.keep_handed(session_id, &handed, &mut events);
        }
        self.apply_all(session_id, events);
        if let Some(used) = used {
            self.publish_context(session_id, |_| Some(ContextReading { used, window: None, auto_compact_at: None, stale: None }));
        }
        if let Some((compacted, fallback)) = ask {
            // After a compaction the count held is from before it: stale until
            // the CLI's own answer comes in.
            if compacted {
                self.publish_context(session_id, |last| last.map(|last| ContextReading { stale: Some(true), ..last.clone() }));
            }
            self.ask_claude_context(session_id, compacted, fallback);
        }
        if let Some((held, epoch, turn)) = hold {
            let host = self.clone();
            let id = session_id.to_string();
            self.after(BACKGROUND_GRACE, move || {
                // Its own turn, on its own process: a later turn that holds
                // none is not the one this wait was for.
                let still = matches!(
                    host.lock().get(&id),
                    Some(Live::Claude(live))
                        if live.active && live.held && live.epoch == epoch && live.turn == turn && live.held_results == held
                );
                if still {
                    host.signal(&id, TurnOutcome::Completed);
                    // The work runs on, but no turn waits on it now.
                    host.background.touch(&id, |board| board.set_waiting(false));
                }
            });
        }
    }

    /// The files Claude handed over with a tool of its own (`SendUserFile`),
    /// taken into the library like the ones sent with `send_message`. One that
    /// cannot be is shown where it is.
    fn keep_handed(&self, session_id: &str, calls: &[String], events: &mut [HarnessEvent]) {
        let Ok(Some(session)) = session::get(&self.store, session_id.to_string()) else { return };
        for event in events {
            let HarnessEvent::ToolFiles { call_id, files } = event else { continue };
            if !calls.contains(call_id) {
                continue;
            }
            for file in files {
                if let Ok(kept) = crate::library::sent(&self.store, &session, std::slice::from_ref(&file.path), false) {
                    *file = kept.into_iter().next().unwrap_or_else(|| file.clone());
                }
            }
        }
    }

    fn handle_claude_control(&self, session_id: &str, control: ClaudeControlRequest) {
        if control.subtype != "can_use_tool" && control.subtype != "permission" {
            let _ = self.agents.write(
                session_id,
                &serde_json::to_string(&build_control_response(&control.request_id, json!({}))).unwrap_or_default(),
            );
            return;
        }
        let host = self.clone();
        let session_id = session_id.to_string();
        thread::spawn(move || host.claude_control_wait(session_id, control));
    }

    /// A card was answered and the turn goes on: the session is `working`
    /// again, unless the turn was stopped or the CLI is gone meanwhile, whose
    /// end said the last word on the status.
    fn turn_goes_on(&self, session_id: &str) {
        let goes_on = matches!(
            self.lock().get(session_id),
            Some(Live::Claude(live)) if !live.cancelled && !live.mute
        );
        if goes_on {
            self.transcripts.set_status(session_id, "working", None);
        }
    }

    fn claude_control_wait(&self, session_id: String, control: ClaudeControlRequest) {
        let questions = parse_questions(&control.input);
        let tool_name = control.tool_name.clone().unwrap_or_else(|| "tool".into());
        let cancelled = {
            let map = self.lock();
            match map.get(&session_id) {
                Some(Live::Claude(live)) => live.cancelled || live.mute,
                _ => true,
            }
        };
        if cancelled {
            let _ = self.agents.write(
                &session_id,
                &serde_json::to_string(&build_control_response(
                    &control.request_id,
                    to_permission_result(ApprovalDecision::Deny, &control.input, &[]),
                ))
                .unwrap_or_default(),
            );
            return;
        }
        // Crew's own tools are pre-approved (plan §7e.5): `--settings` allows
        // them, and should the CLI ask anyway they are allowed here, never
        // turned into an approval card.
        if tool_name.starts_with("mcp__crew__") {
            let _ = self.agents.write(
                &session_id,
                &serde_json::to_string(&build_control_response(
                    &control.request_id,
                    to_permission_result(ApprovalDecision::Allow, &control.input, &[]),
                ))
                .unwrap_or_default(),
            );
            return;
        }
        // A child under full autonomy is handed a prompt tool only so that it
        // keeps its question tool: anything else the CLI asks about it was
        // already allowed to do.
        let full = questions.is_empty()
            && session::get(&self.store, session_id.clone())
                .ok()
                .flatten()
                .is_some_and(|row| self.autonomy(&row) == Autonomy::Full);
        if full {
            let _ = self.agents.write(
                &session_id,
                &serde_json::to_string(&build_control_response(
                    &control.request_id,
                    to_permission_result(ApprovalDecision::Allow, &control.input, &[]),
                ))
                .unwrap_or_default(),
            );
            return;
        }
        if !questions.is_empty() {
            let (tx, rx) = mpsc::channel();
            let ui_id = {
                let mut map = self.lock();
                let Some(Live::Claude(live)) = map.get_mut(&session_id) else {
                    return;
                };
                let ui_id = live.next_ui;
                live.next_ui += 1;
                live.questions.insert(ui_id, PendingQuestion { request_id: control.request_id.clone(), tx });
                ui_id
            };
            self.transcripts.set_status(&session_id, "needs-input", None);
            let asked = json!({ "request_id": ui_id, "kind": "question", "questions": questions });
            self.transcripts.apply(&session_id, HarnessEvent::QuestionRequested { request_id: ui_id, questions });
            let _asking = self.child_asks(&session_id, asked);
            let reply = rx.recv().unwrap_or(QuestionReply::Dropped);
            match reply {
                QuestionReply::Cancelled => {
                    self.transcripts.apply(&session_id, HarnessEvent::QuestionResolved { request_id: ui_id, answers: None });
                }
                QuestionReply::Dropped => {
                    self.transcripts.apply(&session_id, HarnessEvent::QuestionResolved { request_id: ui_id, answers: None });
                    // A CLI still waiting on it (work it runs between turns)
                    // is let go; one interrupted or gone does not read it.
                    let _ = self.agents.write(
                        &session_id,
                        &serde_json::to_string(&build_control_response(
                            &control.request_id,
                            to_question_result(&control.input, None),
                        ))
                        .unwrap_or_default(),
                    );
                }
                QuestionReply::Dismiss => {
                    self.transcripts.apply(&session_id, HarnessEvent::QuestionResolved { request_id: ui_id, answers: None });
                    self.turn_goes_on(&session_id);
                    let _ = self.agents.write(
                        &session_id,
                        &serde_json::to_string(&build_control_response(
                            &control.request_id,
                            to_question_result(&control.input, None),
                        ))
                        .unwrap_or_default(),
                    );
                }
                QuestionReply::Answers(answers) => {
                    self.transcripts
                        .apply(&session_id, HarnessEvent::QuestionResolved { request_id: ui_id, answers: Some(answers.clone()) });
                    self.turn_goes_on(&session_id);
                    let _ = self.agents.write(
                        &session_id,
                        &serde_json::to_string(&build_control_response(
                            &control.request_id,
                            to_question_result(&control.input, Some(&answers)),
                        ))
                        .unwrap_or_default(),
                    );
                }
            }
            return;
        }
        let (tx, rx) = mpsc::channel();
        let (ui_id, always) = {
            let mut map = self.lock();
            let Some(Live::Claude(live)) = map.get_mut(&session_id) else {
                return;
            };
            let ui_id = live.next_ui;
            live.next_ui += 1;
            live.approvals.insert(ui_id, PendingApproval { request_id: control.request_id.clone(), tx });
            (ui_id, always_rules(&control.suggestions, &live.applied.cwd))
        };
        let title = claude_tool_label(&tool_name, &control.input);
        self.transcripts.set_status(&session_id, "needs-input", None);
        let asked = json!({
            "request_id": ui_id,
            "kind": "approval",
            "tool": tool_name,
            "title": title,
            "input": Value::Object(control.input.clone()),
        });
        self.transcripts.apply(
            &session_id,
            HarnessEvent::ApprovalRequested {
                request_id: ui_id,
                name: tool_name.clone(),
                title,
                input: Some(Value::Object(control.input.clone())),
                always: always.is_empty().then_some(false),
                remember: remembered(&always),
                subagent: None,
            },
        );
        let _asking = self.child_asks(&session_id, asked);
        let Some(decision) = rx.recv().ok().flatten() else {
            // Let go undecided: the card ends cancelled, and a CLI still
            // waiting on it (work it runs between turns) is told no, as
            // before; one interrupted or gone does not read it.
            self.transcripts.apply(
                &session_id,
                HarnessEvent::ApprovalResolved { request_id: ui_id, decision: ApprovalResolution::Cancelled },
            );
            let _ = self.agents.write(
                &session_id,
                &serde_json::to_string(&build_control_response(
                    &control.request_id,
                    to_permission_result(ApprovalDecision::Deny, &control.input, &[]),
                ))
                .unwrap_or_default(),
            );
            return;
        };
        self.transcripts.apply(&session_id, HarnessEvent::ApprovalResolved { request_id: ui_id, decision: decision.clone() });
        if decision == ApprovalResolution::Cancelled {
            return;
        }
        self.turn_goes_on(&session_id);
        let decided = match decision {
            ApprovalResolution::Allow => ApprovalDecision::Allow,
            ApprovalResolution::Always => ApprovalDecision::Always,
            _ => ApprovalDecision::Deny,
        };
        let _ = self.agents.write(
            &session_id,
            &serde_json::to_string(&build_control_response(
                &control.request_id,
                to_permission_result(decided, &control.input, &always),
            ))
            .unwrap_or_default(),
        );
    }
}

/// The reading a new one makes after the last: one without a window keeps the
/// last window and auto-compact point. Whether it is stale is the new
/// reading's own word: a count taken after a compaction is current again.
fn merge_context(last: Option<&ContextReading>, reading: ContextReading) -> ContextReading {
    match (last, reading.window) {
        (Some(last), None) => ContextReading {
            used: reading.used,
            window: last.window,
            auto_compact_at: last.auto_compact_at,
            stale: reading.stale,
        },
        _ => reading,
    }
}

fn claude_stream(live: &mut ClaudeLive, rec: &Map<String, Value>, events: &mut Vec<HarnessEvent>) {
    if is_subagent_message(rec) {
        return;
    }
    if is_message_start(rec) {
        live.emitted_assistant.clear();
        return;
    }
    if let Some(text) = stream_text_delta(rec) {
        live.emitted_assistant.push_str(&text);
        events.push(HarnessEvent::MessageDelta { text });
        return;
    }
    if let Some(started) = tool_start_from_event(rec) {
        let tool = InFlightTool {
            id: started.id.clone(),
            name: started.name.clone(),
            input: started.input.clone(),
            partial_json: String::new(),
        };
        if started.index >= 0 {
            live.tools_by_index.insert(
                started.index,
                InFlightTool {
                    id: started.id.clone(),
                    name: started.name.clone(),
                    input: started.input.clone(),
                    partial_json: String::new(),
                },
            );
        }
        live.tools_by_id.insert(started.id.clone(), tool);
        events.push(HarnessEvent::ToolStarted {
            call_id: started.id,
            name: started.name.clone(),
            title: claude_tool_label(&started.name, &started.input),
            detail: claude_tool_detail(&started.name, &started.input),
        });
        return;
    }
    let Some((index, partial)) = input_json_delta_from_event(rec) else {
        return;
    };
    let Some(tool) = live.tools_by_index.get_mut(&index) else {
        return;
    };
    tool.partial_json.push_str(&partial);
    let Some(parsed) = try_parse_json_record(&tool.partial_json) else {
        return;
    };
    tool.input = parsed.clone();
    let id = tool.id.clone();
    let name = tool.name.clone();
    // The streamed input arrives by index; the result is looked up by id. Without
    // this the id side keeps the empty input it started with, and a finished row
    // loses its command to the raw text of its own output.
    if let Some(by_id) = live.tools_by_id.get_mut(&id) {
        by_id.input = parsed.clone();
    }
    events.push(HarnessEvent::ToolUpdated {
        call_id: id,
        title: Some(claude_tool_label(&name, &parsed)),
        status: None,
        detail: claude_tool_detail(&name, &parsed),
    });
}

fn claude_assistant(live: &mut ClaudeLive, rec: &Map<String, Value>, events: &mut Vec<HarnessEvent>) {
    if is_subagent_message(rec) {
        return;
    }
    let snapshot = assistant_text_blocks(rec);
    if snapshot.starts_with(&live.emitted_assistant) {
        if snapshot.len() > live.emitted_assistant.len() {
            let extra = snapshot[live.emitted_assistant.len()..].to_string();
            live.emitted_assistant = snapshot;
            events.push(HarnessEvent::MessageDelta { text: extra });
        }
    } else if !snapshot.is_empty() {
        events.push(HarnessEvent::MessageCompleted {});
        live.emitted_assistant = snapshot.clone();
        events.push(HarnessEvent::MessageDelta { text: snapshot });
    }
    for use_ in assistant_tool_uses(rec) {
        // This frame carries the whole input; a streamed call may have been
        // registered before its arguments finished arriving.
        if let Some(known) = live.tools_by_id.get_mut(&use_.id) {
            if known.input.is_empty() && !use_.input.is_empty() {
                known.input = use_.input.clone();
                events.push(HarnessEvent::ToolUpdated {
                    call_id: use_.id.clone(),
                    title: Some(claude_tool_label(&use_.name, &use_.input)),
                    status: None,
                    detail: claude_tool_detail(&use_.name, &use_.input),
                });
            }
            continue;
        }
        live.tools_by_id.insert(
            use_.id.clone(),
            InFlightTool { id: use_.id.clone(), name: use_.name.clone(), input: use_.input.clone(), partial_json: String::new() },
        );
        events.push(HarnessEvent::ToolStarted {
            call_id: use_.id,
            name: use_.name.clone(),
            title: claude_tool_label(&use_.name, &use_.input),
            detail: claude_tool_detail(&use_.name, &use_.input),
        });
    }
}

/// Whether a line of Claude's is the turn moving: what the CLI says by
/// itself as it reads a message (its `init`, the message's echo, answers to
/// Crew's own requests) and what its background work says do not count.
/// A tool's result comes as a `user` line, but always after the call the
/// model made, which counted already.
fn claude_speaks(rec: &Map<String, Value>) -> bool {
    let kind = string_field(Some(rec), "type");
    let subtype = string_field(Some(rec), "subtype");
    match kind.as_deref() {
        Some("keep_alive" | "control_response" | "control_cancel_request" | "user") | None => false,
        Some("system") => !matches!(
            subtype.as_deref(),
            Some(
                "init"
                    | "task_started"
                    | "task_progress"
                    | "task_updated"
                    | "task_notification"
                    | "background_tasks_changed"
                    | "commands_changed"
            )
        ),
        Some(_) => true,
    }
}

/// Whether background work that ended with `status` wakes the model: the CLI
/// starts a turn on a task that completed or failed, and on none the user
/// stopped (measured on 2.1.295: `stop_task` on an idle CLI says
/// `task_notification` with `stopped`, and nothing follows).
fn wakes_the_model(status: Option<&str>) -> bool {
    !matches!(status, Some("stopped" | "killed"))
}

/// Let go what the turn still waits on: each card ends cancelled, not as a
/// choice nobody made, and its waiter leaves the session's status alone.
fn drop_pending(live: &mut ClaudeLive) {
    for (_, pending) in live.approvals.drain() {
        let _ = pending.tx.send(None);
    }
    for (_, pending) in live.questions.drain() {
        let _ = pending.tx.send(QuestionReply::Dropped);
    }
}

fn path_list(params: &TurnStart, skip: &HashSet<String>) -> Vec<String> {
    let mut paths = params.mentions.clone().unwrap_or_default();
    if let Some(files) = &params.files {
        for file in files {
            if !skip.contains(&file.path) {
                paths.push(file.path.clone());
            }
        }
    }
    paths
}

fn exit_message(provider: &str, code: Option<i32>, stderr: &[String]) -> String {
    let tail = stderr.join("\n").trim().to_string();
    let head = match code {
        None => format!("{provider} stopped unexpectedly"),
        Some(code) => format!("{provider} stopped unexpectedly (code {code})"),
    };
    if tail.is_empty() {
        format!("{head}.")
    } else {
        format!("{head}.\n{tail}")
    }
}

#[cfg(test)]
pub(crate) struct Applied(Mutex<Vec<HarnessEvent>>, Mutex<Vec<String>>);

#[cfg(test)]
impl Default for Applied {
    fn default() -> Self {
        Self(Mutex::new(Vec::new()), Mutex::new(Vec::new()))
    }
}

#[cfg(test)]
impl Applied {
    pub(crate) fn take(&self) -> Vec<HarnessEvent> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// The statuses said since the last call, in order.
    pub(crate) fn statuses(&self) -> Vec<String> {
        std::mem::take(&mut *self.1.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

#[cfg(test)]
impl crate::transcript::TranscriptEvents for Applied {
    fn apply(&self, _session_id: &str, _seq: u64, event: &HarnessEvent) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).push(event.clone());
    }

    fn status(&self, _session_id: &str, status: &str, _provider_session_id: Option<&str>, _updated_at: i64) {
        self.1.lock().unwrap_or_else(|e| e.into_inner()).push(status.to_string());
    }
}

#[cfg(test)]
impl TurnHost {
    pub(crate) fn test_new() -> Self {
        let dir = crate::test_dir::short();
        let store = crate::store::Store::open(dir.join("crew.sqlite3")).expect("store");
        let transcripts = crate::transcript::TranscriptHub::new(store.clone());
        let bridge = crate::bridge::Bridge::start(dir).expect("bridge");
        Self::new(crate::agent::AgentHost::new(), store, transcripts, bridge)
    }

    pub(crate) fn test_agents(&self) -> &AgentHost {
        &self.agents
    }

    /// Claims a session in `running` as a turn begins, or lets it go, with no turn.
    pub(crate) fn test_claim(&self, session_id: &str, on: bool) {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        if on {
            running.insert(session_id.to_string());
        } else {
            running.remove(session_id);
        }
    }

    pub(crate) fn test_store(&self) -> &crate::store::Store {
        &self.store
    }

    pub(crate) fn test_bridge(&self) -> &Bridge {
        &self.bridge
    }

    pub(crate) fn test_capture(&self) -> Arc<Applied> {
        let applied = Arc::new(Applied::default());
        self.transcripts.set_events(applied.clone());
        applied
    }

    /// Runs `hook` once, as the next turn to end is about to be settled.
    pub(crate) fn test_before_settle(&self, hook: impl FnOnce() + Send + 'static) {
        *self.before_settle.lock().unwrap() = Some(Box::new(hook));
    }

    /// Runs `hook` once, as the letter of the next thing a subagent asks is about to be written.
    pub(crate) fn test_before_ask_letter(&self, hook: impl FnOnce() + Send + 'static) {
        *self.before_ask_letter.lock().unwrap() = Some(Box::new(hook));
    }

    /// Runs `hook` once, as the next Claude turn is about to write its message.
    pub(crate) fn test_before_message(&self, hook: impl FnOnce() + Send + 'static) {
        *self.before_message.lock().unwrap_or_else(|e| e.into_inner()) = Some(Box::new(hook));
    }

    pub(crate) fn test_install_claude(&self, id: &str) {
        self.lock().insert(
            id.to_string(),
            Live::Claude(Box::new({
                let mut live = ClaudeLive::new(String::new(), false, Launch::none());
                live.active = true;
                live.initialized = true;
                live
            })),
        );
    }

    pub(crate) fn test_install_codex(&self, id: &str) {
        self.lock().insert(id.to_string(), Live::Codex(Box::new(CodexLive::new(None, Launch::none()))));
    }

    pub(crate) fn test_install_grok(&self, id: &str) {
        self.lock().insert(id.to_string(), Live::Grok(Box::new(GrokLive::new(None, Autonomy::Auto))));
    }
}

#[cfg(test)]
mod mailbox_tests {
    /// Measured: an agent stopped on an approval held the runtime's lock for
    /// as long as it waited, and a second agent's turn could not even arm its
    /// silence timer, so it never finished. One session waiting must not stop
    /// another.
    #[test]
    fn a_turn_waiting_forever_does_not_hold_up_another_sessions_timers() {
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let host = TurnHost::test_new();
        host.set_runtime(runtime.handle().clone());
        let (_hold, never) = tokio::sync::oneshot::channel::<()>();
        let waiting = host.clone();
        std::thread::spawn(move || {
            let _ = waiting.block_on(never);
        });
        std::thread::sleep(Duration::from_millis(100));
        let (tx, rx) = std::sync::mpsc::channel();
        let armed = host.clone();
        std::thread::spawn(move || {
            armed.after(Duration::from_millis(1), move || {
                let _ = tx.send(());
            })
        });
        assert!(rx.recv_timeout(Duration::from_secs(3)).is_ok(), "a timer armed while another session waits never fired");
    }

    use super::*;
    use crew_protocol::{BlockRole, BotRef};

    /// opencode's server (`fake_opencode_server`): a turn answers at once,
    /// which ends it, the moment the box is drained.
    fn fake_opencode(dir: &std::path::Path) -> String {
        fake_opencode_server(dir).0
    }

    /// What each turn handed the server: its message, the session's persona
    /// and settings, as the fake logs them beside itself.
    fn launches(world: &World) -> Vec<Value> {
        std::fs::read_to_string(world.dir.join("launches.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }

    struct World {
        host: TurnHost,
        dir: std::path::PathBuf,
    }

    /// The daemon wires the agent process's stdout back into the turn host; a
    /// test that spawns a real process has to do the same or nothing ever ends.
    struct Fanout(TurnHost);

    impl crate::agent::AgentEvents for Fanout {
        fn lines(&self, event: &str, session_id: &str, lines: Vec<String>) {
            self.0.on_agent_lines(event, session_id, lines);
        }
        fn exit(&self, session_id: &str, code: Option<i32>, _pid: u32) {
            self.0.on_agent_exit(session_id, code);
        }
    }

    fn world() -> World {
        let host = TurnHost::test_new();
        host.test_agents().set_events(Arc::new(Fanout(host.clone())));
        let dir = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).expect("dir");
        host.override_binary("opencode", fake_opencode(&dir));
        World { host, dir }
    }

    fn bot(world: &World, workspace_id: &str, name: &str) -> crate::session::Session {
        crate::session::create(
            world.host.test_store(),
            workspace_id.to_string(),
            "bot".into(),
            name.into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            "full".into(),
        )
        .expect("bot")
    }

    fn workspace(world: &World) -> String {
        crate::workspace::create(world.host.test_store(), "w".into(), world.dir.to_string_lossy().into_owned())
            .expect("workspace")
            .id
    }

    /// Turns run on their own thread; wait for the bot to go quiet.
    fn settle(world: &World, session_id: &str) {
        for _ in 0..200 {
            let status = crate::session::get(world.host.test_store(), session_id.to_string())
                .ok()
                .flatten()
                .map(|row| row.status)
                .unwrap_or_default();
            if status != "working" && status != "needs-input" {
                std::thread::sleep(std::time::Duration::from_millis(30));
                let again = crate::session::get(world.host.test_store(), session_id.to_string())
                    .ok()
                    .flatten()
                    .map(|row| row.status)
                    .unwrap_or_default();
                if again != "working" && again != "needs-input" {
                    return;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("{session_id} never settled");
    }

    fn turn(world: &World, session: &crate::session::Session, text: &str) {
        world
            .host
            .start(TurnStart {
                session_id: session.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: text.into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        settle(world, &session.id);
    }

    fn blocks(world: &World, session_id: &str) -> Vec<crew_protocol::Block> {
        world.host.transcripts().window(session_id, Some(500), None).blocks
    }

    /// What is on disk this instant: what a daemon killed now would start again from.
    fn killed(world: &World) -> std::path::PathBuf {
        let copy = world.dir.join(format!("{}.sqlite3", uuid::Uuid::new_v4().simple()));
        let to = copy.to_string_lossy().into_owned();
        world.host.test_store().with(|conn| conn.execute("VACUUM INTO ?1", [&to])).expect("copy");
        copy
    }

    /// The next daemon, over that disk, doing what it does when it starts.
    fn started_again(world: &World, disk: std::path::PathBuf, opencode: &str) -> World {
        let dir = world.dir.clone();
        let store = crate::store::Store::open(disk).expect("store");
        let transcripts = crate::transcript::TranscriptHub::new(store.clone());
        let bridge = crate::bridge::Bridge::start(crate::test_dir::short()).expect("bridge");
        let host = TurnHost::new(crate::agent::AgentHost::new(), store, transcripts, bridge);
        host.test_agents().set_events(Arc::new(Fanout(host.clone())));
        host.override_binary("opencode", opencode);
        host.deliver_waiting();
        host.resume_interrupted();
        World { host, dir }
    }

    /// How many turns' messages ended in `words`, by the fake's own log.
    fn heard(dir: &std::path::Path, words: &str) -> usize {
        std::fs::read_to_string(dir.join("launches.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .filter(|line| line["prompt"].as_str().is_some_and(|prompt| prompt.trim_end().ends_with(words)))
            .count()
    }

    fn typed(world: &World, session: &crate::session::Session, text: &str) -> TurnStart {
        TurnStart {
            session_id: session.id.clone(),
            cwd: world.dir.to_string_lossy().into_owned(),
            text: text.into(),
            files: None,
            mentions: None,
            hidden: None,
            from_bot: None,
            sent_at: None,
            nonce: Some("n1".into()),
            letter_id: None,
            mode: None,
            command: None,
            skills: None,
        }
    }

    fn lines_saying(world: &World, session_id: &str, words: &str) -> usize {
        blocks(world, session_id)
            .iter()
            .filter(|block| block.role == crew_protocol::BlockRole::User && block.text == words)
            .count()
    }

    fn a_chat(world: &World, kind: &str) -> crate::session::Session {
        let ws = workspace(world);
        let row = bot(world, &ws, "Ada");
        if kind == "bot" {
            return row;
        }
        crate::session::create(
            world.host.test_store(),
            ws,
            "terminal".into(),
            "Mine".into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            "full".into(),
        )
        .expect("terminal")
    }

    /// Killed with the message on disk and its provider not yet up: it goes again, and the chat has it once.
    #[test]
    fn a_message_killed_before_its_provider_had_it_is_said_once() {
        for kind in ["bot", "terminal"] {
            let world = world();
            let hangs = crate::fakes::install(&world.dir, "hangs", "#!/bin/sh\nexec sleep 20\n");
            world.host.override_binary("opencode", hangs.to_string_lossy().into_owned());
            let chat = a_chat(&world, kind);
            assert!(crate::messages::claim_nonce(world.host.test_store(), &chat.id, "n1").unwrap());
            world.host.start_by_user(typed(&world, &chat, "precious words")).expect("start");
            let disk = killed(&world);
            let _ = world.host.stop(&chat.id);

            let (opencode, _) = crate::turns::opencode::fake_opencode_server(&world.dir);
            let next = started_again(&world, disk, &opencode);
            settle(&next, &chat.id);
            assert_eq!(lines_saying(&next, &chat.id, "precious words"), 1, "{kind}: {:?}", blocks(&next, &chat.id));
            assert_eq!(heard(&world.dir, "precious words"), 1, "{kind}");
            // The window asking again with the same id is answered, not run.
            assert!(!crate::messages::claim_nonce(next.host.test_store(), &chat.id, "n1").unwrap(), "{kind}");
        }
    }

    /// Killed between keeping the message and writing its line in the chat: the letter of a session, the
    /// bot's own note of what was typed.
    #[test]
    fn a_message_killed_before_its_line_was_written_is_said_once() {
        for kind in ["bot", "terminal"] {
            let world = world();
            let chat = a_chat(&world, kind);
            let store = world.host.test_store();
            if kind == "bot" {
                let kept = Typed { at: crate::store::now_millis(), turn: typed(&world, &chat, "precious words") };
                crate::store::set(store, format!("{TYPED}{}", chat.id), serde_json::to_string(&kept).unwrap()).unwrap();
            } else {
                mailbox::record_claimed(store, &chat.id, &mailbox::user(), "precious words").unwrap();
            }
            let disk = killed(&world);
            let (opencode, _) = crate::turns::opencode::fake_opencode_server(&world.dir);
            let next = started_again(&world, disk, &opencode);
            settle(&next, &chat.id);
            assert_eq!(lines_saying(&next, &chat.id, "precious words"), 1, "{kind}");
            assert_eq!(heard(&world.dir, "precious words"), 1, "{kind}");
        }
    }

    /// Killed while the provider works on a message it has: the turn carries on, and the message is not
    /// said to it again.
    #[test]
    fn a_message_its_provider_had_is_not_said_again() {
        for kind in ["bot", "terminal"] {
            let world = world();
            let (opencode, _) = crate::turns::opencode::fake_opencode_server(&world.dir);
            world.host.override_binary("opencode", opencode.clone());
            let chat = a_chat(&world, kind);
            let store = world.host.test_store();
            world.host.start_by_user(typed(&world, &chat, "precious words SILENT")).expect("start");
            let confirmed = || {
                heard(&world.dir, "SILENT") == 1
                    && crate::store::get(store, format!("{TYPED}{}", chat.id)).unwrap().is_none()
                    && !mailbox::in_flight(store, &chat.id)
            };
            for _ in 0..300 {
                if confirmed() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            assert!(confirmed(), "{kind}: never confirmed");
            let disk = killed(&world);
            let _ = world.host.stop(&chat.id);

            let next = started_again(&world, disk, &opencode);
            settle(&next, &chat.id);
            assert_eq!(lines_saying(&next, &chat.id, "precious words SILENT"), 1, "{kind}");
            assert_eq!(heard(&world.dir, "precious words SILENT"), 1, "{kind}: {:?}", blocks(&next, &chat.id));
        }
    }

    /// Measured: a stop while Claude was still starting waited out
    /// `INIT_TIMEOUT` (15 s) with the session working, and the process that
    /// came up was kept. The stop ends the launch at once, and the process
    /// goes.
    #[test]
    fn a_stop_while_claude_starts_ends_the_turn_at_once() {
        let world = world();
        let script = world.dir.join("claude-hangs");
        std::fs::write(&script, "#!/bin/sh\ntouch \"$(dirname \"$0\")/claude-up\"\nexec sleep 60\n").expect("script");
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        world.host.override_binary("claude", script.to_string_lossy().into_owned());
        let ws = workspace(&world);
        let mine = crate::session::create(
            world.host.test_store(),
            ws,
            "terminal".into(),
            "Mine".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "full".into(),
        )
        .expect("session");
        world
            .host
            .start(TurnStart {
                session_id: mine.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "hi".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        until(|| {
            world.dir.join("claude-up").exists()
                && matches!(world.host.lock().get(&mine.id), Some(Live::Claude(live)) if live.init_tx.is_some())
        });
        let began = Instant::now();
        world.host.stop(&mine.id).expect("stop");
        until(|| !world.host.is_running(&mine.id));
        assert!(began.elapsed() < Duration::from_secs(5), "the stop waited {:?}", began.elapsed());
        until(|| !world.host.test_agents().running().contains(&mine.id));
    }

    /// A provider that starts and says nothing must not leave the bot
    /// "working" forever.
    #[test]
    fn a_provider_that_says_nothing_does_not_hang_the_bot() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        world
            .host
            .start(TurnStart {
                session_id: coder.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "SILENT".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        // The watchdog's own timeout is two minutes; this asserts it is armed,
        // not that the test waits for it.
        for _ in 0..200 {
            if !launches(&world).is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        // Polled: under load the turn can take longer than any fixed pause to
        // come up.
        let watched = || {
            let map = world.host.lock();
            matches!(map.get(&coder.id), Some(Live::Opencode(live)) if live.active && !live.saw_output)
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while !watched() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let silent_and_watched = watched();
        world.host.stop(&coder.id).expect("stop");
        settle(&world, &coder.id);
        assert!(silent_and_watched, "a provider with no output was not being watched");
    }

    /// The run's host token speaks for whichever session names itself, so it
    /// lives in the MCP server's own environment and nowhere a shell the
    /// server runs could read it off: not in the server's environment, not on
    /// its argv.
    #[test]
    fn the_server_process_does_not_hold_the_runs_host_token() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "hello");
        let launch = std::fs::read_dir(&world.dir)
            .expect("dir")
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .find(|path| path.extension().is_some_and(|ext| ext == "launch"))
            .expect("the server was launched");
        let launched: Value =
            serde_json::from_str(std::fs::read_to_string(launch).expect("log").lines().next().expect("a launch")).expect("json");
        let token = launched
            .pointer("/config/mcp/servers/crew/environment/CREW_TOKEN")
            .and_then(Value::as_str)
            .expect("the MCP server's own environment holds the token");
        assert!(!token.is_empty());
        let values = launched["env_values"].as_array().expect("env values");
        assert!(!values.is_empty());
        assert!(
            values.iter().all(|value| !value.as_str().unwrap_or_default().contains(token)),
            "the server's environment: {values:?}"
        );
        assert!(!launched["env"].as_array().unwrap().iter().any(|key| key == "CREW_TOKEN"), "{}", launched["env"]);
        assert!(!launched["argv"].to_string().contains(token), "{}", launched["argv"]);
    }

    /// The shared server carries each account the workspace has on, one
    /// more local server with the host's env, named for the workspace it
    /// lists tools for; with none on, Crew's is alone.
    #[test]
    fn the_shared_server_carries_the_workspaces_connectors() {
        let first_launch = |world: &World| -> Value {
            let launch = std::fs::read_dir(&world.dir)
                .expect("dir")
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .find(|path| path.extension().is_some_and(|ext| ext == "launch"))
                .expect("the server was launched");
            serde_json::from_str(std::fs::read_to_string(launch).expect("log").lines().next().expect("a launch")).expect("json")
        };

        let bare = world();
        let ws = workspace(&bare);
        let coder = bot(&bare, &ws, "Coder");
        turn(&bare, &coder, "hello");
        let servers = first_launch(&bare)["config"]["mcp"]["servers"].clone();
        assert_eq!(servers.as_object().map(|servers| servers.len()), Some(1), "{servers}");

        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let connector = crate::connectors::add(
            store,
            crate::connectors::NewConnector {
                name: "Notion".into(),
                registry_name: None,
                url: "https://mcp.notion.com/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: String::new(),
            },
        )
        .expect("connector");
        let account = crate::connectors::add_account(store, &connector.id, None, None).expect("account");
        crate::connectors::set_state(store, &account.id, crew_protocol::AccountState::Connected, None).expect("state");
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "hello");
        let launched = first_launch(&world);
        let servers = &launched["config"]["mcp"]["servers"];
        let notion = &servers["notion_crew"];
        let crew = &servers["crew"];
        let exe = crew["command"][0].clone();
        assert_eq!(notion["command"], json!([exe, "--mcp-connector", "notion_crew", "--workspace", ws]), "{servers}");
        assert_eq!(notion["environment"], crew["environment"], "{servers}");
        assert!(notion.get("codemode").is_none(), "{servers}");
        assert_eq!(launched["config"]["permissions"], json!([{ "action": "crew_*", "resource": "*", "effect": "allow" }]));
    }

    /// A binding changed after the shared server started reaches the
    /// session's folder on its next turn, one server added or taken out
    /// there, and nothing is asked when nothing moved.
    #[test]
    fn a_binding_change_reaches_the_shared_server_on_the_next_turn() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let connector = crate::connectors::add(
            store,
            crate::connectors::NewConnector {
                name: "Notion".into(),
                registry_name: None,
                url: "https://mcp.notion.com/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: String::new(),
            },
        )
        .expect("connector");
        let account = crate::connectors::add_account(store, &connector.id, None, None).expect("account");
        crate::connectors::set_state(store, &account.id, crew_protocol::AccountState::Connected, None).expect("state");
        let coder = bot(&world, &ws, "Coder");
        let changes = |world: &World| -> Vec<Value> {
            let log = world.dir.read_dir().unwrap().flatten().map(|entry| entry.path()).find(|path| {
                path.extension().is_some_and(|ext| ext == "log") && path.to_string_lossy().contains("fake-opencode-")
            });
            std::fs::read_to_string(log.expect("the request log"))
                .unwrap()
                .lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .filter(|row| row["path"].as_str().is_some_and(|path| path.starts_with("/api/experimental/mcp/")))
                .filter(|row| row["method"] == "PUT" || row["method"] == "DELETE")
                .collect()
        };

        turn(&world, &coder, "hello");
        assert!(changes(&world).is_empty(), "the launch already had it: {:?}", changes(&world));

        crate::connectors::set_workspaces(store, &account.id, Some(&[])).expect("off");
        turn(&world, &coder, "again");
        let after_off = changes(&world);
        assert_eq!(after_off.len(), 1, "{after_off:?}");
        assert_eq!(
            (&after_off[0]["method"], &after_off[0]["path"]),
            (&json!("DELETE"), &json!("/api/experimental/mcp/notion_crew"))
        );

        crate::connectors::set_workspaces(store, &account.id, Some(&[ws.clone()])).expect("on");
        turn(&world, &coder, "once more");
        let after_on = changes(&world);
        assert_eq!(after_on.len(), 2, "{after_on:?}");
        let put = &after_on[1];
        assert_eq!(put["method"], "PUT", "{put}");
        assert_eq!(put["directory"], after_off[0]["directory"], "the same folder: {put}");
        let command = &put["body"]["config"]["command"];
        assert_eq!(
            command.as_array().map(|c| c[1..].to_vec()),
            Some(vec![json!("--mcp-connector"), json!("notion_crew"), json!("--workspace"), json!(ws)])
        );
        assert!(put["body"]["config"]["environment"].get("CREW_TOKEN").is_some(), "{put}");

        turn(&world, &coder, "and again");
        assert_eq!(changes(&world).len(), 2, "nothing moved, nothing asked");
    }

    #[test]
    fn a_letter_waiting_is_read_as_soon_as_the_turn_ends() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        let cuddles = bot(&world, &ws, "Cuddles");
        mailbox::enqueue(world.host.test_store(), &cuddles.id, &BotRef::bot(coder.id.clone(), "Coder"), "the branch is green")
            .expect("enqueue");

        turn(&world, &cuddles, "hello");
        settle(&world, &cuddles.id);

        let rows = blocks(&world, &cuddles.id);
        let delivered = rows
            .iter()
            .find(|block| block.role == BlockRole::User && block.text == "the branch is green")
            .expect("the letter never arrived");
        assert_eq!(delivered.from_bot.as_ref().map(|from| from.name.as_str()), Some("Coder"));
        assert_eq!(mailbox::waiting_count(world.host.test_store(), &cuddles.id).expect("count"), 0);
    }

    /// Ages a bot's episode as if `idle_ms` had passed since its last request,
    /// with `used` tokens of context.
    fn age_episode(world: &World, id: &str, idle_ms: i64, used: u64) {
        let store = world.host.test_store();
        let mut episode = crate::bot_episode::get(store, id).expect("read").expect("an episode");
        episode.last_request_at -= idle_ms;
        episode.context_used = Some(used);
        crate::bot_episode::put(store, &episode).expect("put");
    }

    /// A bot's next message while its cache is warm carries its provider
    /// session on: the conversation is the provider's, so the turn is handed
    /// only its header and message, and the persona is not given again.
    #[test]
    fn a_bots_warm_second_turn_carries_its_session_on() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");

        turn(&world, &coder, "el parser se cae con tabs");
        settle(&world, &coder.id);
        let first = launches(&world)[0].clone();
        assert!(
            first["system"].as_str().unwrap().starts_with(&format!("<bot>\n{} You are Coder,", crate::prompts::CREW)),
            "{first}"
        );
        let episode = crate::bot_episode::get(world.host.test_store(), &coder.id).expect("read").expect("an episode");
        assert_eq!((episode.turns, episode.failed, episode.provider.as_str()), (1, false, "opencode"));
        // What the cut left is the size after the episode's first turn, and it stays while the episode carries on.
        assert_eq!(episode.after_cut, episode.context_used);
        let began = episode.after_cut;

        turn(&world, &coder, "y ahora?");
        settle(&world, &coder.id);
        let second = launches(&world)[1].clone();
        assert_eq!(first["session"], second["session"], "a warm bot's turn started a new session");
        assert_eq!(second["resumed"], json!(true), "{second}");
        let prompt = second["prompt"].as_str().unwrap();
        assert!(prompt.starts_with("<turn block=\"3\" date=\"") && prompt.ends_with("\"/>\n\ny ahora?"), "{second}");
        let episode = crate::bot_episode::get(world.host.test_store(), &coder.id).expect("read").expect("an episode");
        assert_eq!(episode.turns, 2);
        assert_eq!(episode.after_cut, began);
        assert!(!blocks(&world, &coder.id).iter().any(|block| block.text.starts_with("New session")));
    }

    /// What a routine said in the chat while the conversation was away: the message is in the chat, but
    /// a session that carries on its own conversation never read it. It is told once, under the turn's
    /// heading; a session that starts clean finds it in the tail it is handed and is not told twice.
    #[test]
    fn a_warm_bot_is_told_what_its_routines_said_and_a_clean_one_reads_it_in_its_tail() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        let store = world.host.test_store();
        let routine =
            crate::routine::upsert(store, None, coder.id.clone(), "Mail".into(), true, "x".into(), "{}".into(), None, None)
                .expect("routine");
        turn(&world, &coder, "hola");
        settle(&world, &coder.id);

        // The routine publishes: in the chat (as the scheduler does) and kept as told to nobody yet.
        world
            .host
            .transcripts()
            .apply(&coder.id, HarnessEvent::MessageSent { text: "Two new mails from Ana.".into(), choices: None, files: None });
        crate::routine::add_report(store, &routine, "run-1", "Two new mails from Ana.", crate::store::now_millis())
            .expect("report");

        turn(&world, &coder, "y ahora?");
        settle(&world, &coder.id);
        let warm = launches(&world)[1].clone();
        assert_eq!(warm["resumed"], json!(true), "{warm}");
        let prompt = warm["prompt"].as_str().unwrap();
        assert!(prompt.contains("<routine_report name=\"Mail\" at=\""), "{prompt}");
        assert!(prompt.contains("Two new mails from Ana.") && prompt.ends_with("y ahora?"), "{prompt}");

        // Told once.
        turn(&world, &coder, "gracias");
        settle(&world, &coder.id);
        assert!(!launches(&world)[2]["prompt"].as_str().unwrap().contains("<routine_report"));

        // One said while the conversation is cold and cut: it is in the tail, and no note repeats it.
        world
            .host
            .transcripts()
            .apply(&coder.id, HarnessEvent::MessageSent { text: "A third mail.".into(), choices: None, files: None });
        crate::routine::add_report(store, &routine, "run-2", "A third mail.", crate::store::now_millis()).expect("report");
        age_episode(&world, &coder.id, 2 * 3_600_000, 80_000);
        turn(&world, &coder, "algo nuevo?");
        settle(&world, &coder.id);
        let cold = launches(&world)[3].clone();
        assert_eq!(cold["resumed"], json!(false), "{cold}");
        let prompt = cold["prompt"].as_str().unwrap();
        assert!(prompt.contains("<history>") && prompt.contains("A third mail."), "{prompt}");
        assert!(!prompt.contains("<routine_report"), "{prompt}");
        assert!(crate::routine::untold_for_bot(store, &coder.id).unwrap().is_empty());
    }

    /// A routine's run takes none of the bot's chat with it: its conversation, its episode and its cut
    /// are untouched by a run that begins and ends.
    #[test]
    fn a_run_leaves_the_chats_conversation_and_episode_as_they_were() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        let store = world.host.test_store();
        turn(&world, &coder, "hola");
        settle(&world, &coder.id);
        let before = crate::bot_episode::get(store, &coder.id).unwrap().unwrap();
        let conversation = session::get(store, coder.id.clone()).unwrap().unwrap().provider_session_id;
        let routine =
            crate::routine::upsert(store, None, coder.id.clone(), "Mail".into(), true, "x".into(), "{}".into(), None, None)
                .expect("routine");

        let owner = session::get(store, coder.id.clone()).unwrap().unwrap();
        let run = session::create_run(store, &owner, "r1", &routine.id).expect("run");
        world
            .host
            .start(TurnStart {
                session_id: run.id.clone(),
                cwd: session::cwd(store, &owner).unwrap(),
                text: "<routine name=\"Mail\">\ncheck\n</routine>".into(),
                files: None,
                mentions: None,
                hidden: Some(true),
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("the run starts");
        settle(&world, &run.id);
        world.host.end_run(&run.id);

        let after = crate::bot_episode::get(store, &coder.id).unwrap().unwrap();
        assert_eq!(
            (after.turns, after.last_request_at),
            (before.turns, before.last_request_at),
            "the run counted as a turn of the chat"
        );
        assert_eq!(session::get(store, coder.id.clone()).unwrap().unwrap().provider_session_id, conversation);
        assert!(!blocks(&world, &coder.id)
            .iter()
            .any(|block| block.text.starts_with("New session") || block.text.contains("fresh")));
        assert!(session::get(store, run.id.clone()).unwrap().is_none(), "the run's conversation outlived it");
        // The run's provider conversation is its own: the launches show two sessions.
        let launched = launches(&world);
        assert_eq!(launched.len(), 2, "{launched:?}");
        assert_ne!(launched[0]["session"], launched[1]["session"]);
        assert!(launched[1]["system"].as_str().unwrap().contains("<routine_run>"));
        // The next turn of the chat carries on as if nothing ran.
        turn(&world, &coder, "y ahora?");
        settle(&world, &coder.id);
        let next = launches(&world)[2].clone();
        assert_eq!(next["resumed"], json!(true), "{next}");
        assert_eq!(next["session"], launched[0]["session"]);
    }

    /// The turn is the whole prompt when an episode is cut: a new provider
    /// session knows nothing a bot did except what Crew hands it back. The
    /// last session goes; Crew keeps the transcript, and the chat says why.
    #[test]
    fn a_second_turn_after_a_cut_is_handed_the_first_one() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");

        turn(&world, &coder, "el parser se cae con tabs");
        settle(&world, &coder.id);
        let first = launches(&world)[0].clone();
        assert!(!first["prompt"].as_str().unwrap().contains("<history>"), "{first}");

        // Two hours idle with 80k tokens: cold, and too large to write again.
        age_episode(&world, &coder.id, 2 * 3_600_000, 80_000);
        turn(&world, &coder, "y ahora?");
        settle(&world, &coder.id);
        let second = launches(&world)[1].clone();
        assert_ne!(first["session"], second["session"], "a cut bot's turn carried on its last session");
        let note = blocks(&world, &coder.id).into_iter().find(|block| block.text.starts_with("New session")).expect("a note");
        assert!(note.text.contains("the cache went cold after 2 hours idle, with 80k tokens"), "{}", note.text);
        let log =
            world.dir.read_dir().unwrap().flatten().map(|entry| entry.path()).find(|path| {
                path.extension().is_some_and(|ext| ext == "log") && path.to_string_lossy().contains("fake-opencode-")
            });
        let requests = std::fs::read_to_string(log.expect("the request log")).unwrap();
        let deleted = format!("\"method\": \"DELETE\", \"path\": \"/api/session/{}\"", first["session"].as_str().unwrap());
        assert!(requests.contains(&deleted), "the first turn's session outlived it: {requests}");
        // The persona is the session's instruction entry, on every turn.
        let system = second["system"].as_str().unwrap();
        assert!(
            system.starts_with(&format!("<bot>\n{} You are Coder,", crate::prompts::CREW)),
            "the persona is on every turn: {system}"
        );
        let prompt = second["prompt"].as_str().unwrap();
        assert!(system.contains("`crew_read_session`") && !prompt.contains("You are Coder,"), "{prompt}");
        assert!(system.contains("<memory>\n"), "the memory is on every turn: {system}");
        assert!(prompt.contains("· user] el parser se cae con tabs"), "{prompt}");
        assert!(prompt.contains("· you] report: el parser se cae con tabs"), "the reply is in the tail too: {prompt}");
        assert!(!prompt.contains("New session"), "the note is the chat's, not the tail's: {prompt}");
        assert!(prompt.trim_end().ends_with("y ahora?"), "{prompt}");
        assert!(prompt.find("· user] el parser").unwrap() < prompt.find("<turn ").unwrap(), "{prompt}");
        // A bot has nobody to put a question to, and Crew's tools never ask.
        let rules = second["permissions"].as_array().unwrap();
        assert!(rules.contains(&json!({ "action": "question", "resource": "*", "effect": "deny" })), "{rules:?}");
        assert_eq!(rules.last(), Some(&json!({ "action": "crew_*", "resource": "*", "effect": "allow" })));
    }

    /// The block numbers a bot is shown — under the trail for this turn, and
    /// on each message the user typed — are those messages' blocks.
    #[test]
    fn the_block_numbers_a_bot_is_shown_are_the_users_messages() {
        let world = world();
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");

        turn(&world, &probe, "nunca hagas push a master");
        settle(&world, &probe.id);
        let first = launches(&world)[0].clone();
        let prompt = first["prompt"].as_str().unwrap();
        assert!(prompt.starts_with("<turn block=\"1\" date=\""), "{prompt}");
        assert!(prompt.ends_with("\"/>\n\nnunca hagas push a master"), "{prompt}");

        // Carried on, the turn is handed its header alone, with the same number.
        turn(&world, &probe, "y corre los tests");
        settle(&world, &probe.id);
        let second = launches(&world)[1].clone();
        let rows = blocks(&world, &probe.id);
        let carried = second["prompt"].as_str().unwrap();
        let header =
            carried.strip_prefix("<turn block=\"").and_then(|rest| rest.split('"').next()).unwrap_or_else(|| panic!("{carried}"));
        assert_eq!(rows[header.parse::<usize>().unwrap() - 1].text, "y corre los tests", "{carried}");

        // Cut, under the trail too.
        age_episode(&world, &probe.id, 2 * 3_600_000, 80_000);
        turn(&world, &probe, "y corre los tests");
        settle(&world, &probe.id);
        let third = launches(&world)[2].clone();
        let prompt = third["prompt"].as_str().unwrap().to_string();
        let rows = blocks(&world, &probe.id);
        assert_eq!(prompt.matches("<turn ").count(), 1, "{prompt}");
        let header = prompt.split("<turn block=\"").nth(1).expect("the marker").split('"').next().unwrap();
        let now: usize = header.parse().expect("a number");
        assert_eq!(rows[now - 1].text, "y corre los tests", "{prompt}");
        assert!(crate::rules::typed_by_user(&rows[now - 1]));
        assert!(prompt.contains("[#1 · ") && prompt.contains("· user] nunca hagas push a master"), "{prompt}");
        let numbered: Vec<&str> = prompt.lines().filter(|line| line.starts_with("[#")).collect();
        assert!(!numbered.is_empty(), "{prompt}");
        for line in numbered {
            let n: i64 = line[2..].split(' ').next().unwrap().parse().unwrap();
            assert!(crate::rules::typed_by_user(&rows[n as usize - 1]), "{line}");
        }
    }

    /// How a change the bot asked for ended reaches it once, in the header of its next
    /// turn, above the header and not in the transcript's tail; the turn after that
    /// is not told again.
    #[test]
    fn a_bot_hears_how_its_request_ended_in_the_next_turn_and_only_there() {
        let world = world();
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");
        turn(&world, &probe, "hola");
        settle(&world, &probe.id);
        // Without full access, so the change waits.
        let me = session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap();
        session::update(
            world.host.test_store(),
            me.id,
            me.name,
            me.provider,
            me.model,
            me.description,
            me.notifications,
            "auto".into(),
        )
        .unwrap();

        let caller =
            crate::caller::Caller::from_session(session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap());
        let asked = crate::confirmations::ask(
            world.host.test_store(),
            world.host.transcripts(),
            &caller,
            crate::confirmations::Proposal::WorkspaceDescription { body: "You keep the notes.".into() },
        )
        .expect("ask");
        let crate::confirmations::Asked::Pending(id) = asked else { panic!("it applied") };
        // Still waiting: the next turn has nothing to say about it.
        turn(&world, &probe, "sigues ahi?");
        settle(&world, &probe.id);
        assert!(!launches(&world)[1]["prompt"].as_str().unwrap().contains("<confirmation"));

        crate::confirmations::answer(world.host.test_store(), world.host.transcripts(), &id, true).expect("answer");
        turn(&world, &probe, "y ahora?");
        settle(&world, &probe.id);
        let heard = launches(&world)[2]["prompt"].as_str().unwrap().to_string();
        assert_eq!(heard.matches("<confirmation kind=\"workspace_description\" outcome=\"applied\">").count(), 1, "{heard}");
        assert!(heard.find("</confirmation>").unwrap() < heard.find("<turn block=").unwrap(), "{heard}");

        turn(&world, &probe, "listo");
        settle(&world, &probe.id);
        assert!(!launches(&world)[3]["prompt"].as_str().unwrap().contains("<confirmation"), "told once");
    }

    /// A turn that fails before the provider reads it does not use the outcomes up:
    /// the next one brings them.
    #[test]
    fn a_turn_that_fails_before_it_starts_does_not_use_up_how_a_request_ended() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        // A bot on a provider whose program is not there: its turn fails before anything reads it.
        let probe = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "Probe".into(),
            "claude".into(),
            "m".into(),
            "You keep the roadmap.".into(),
            "auto".into(),
        )
        .expect("bot");
        world.host.override_binary("claude", "/nonexistent/claude");
        let caller = crate::caller::Caller::from_session(probe.clone());
        let proposal = crate::confirmations::Proposal::WorkspaceDescription { body: "You keep the notes.".into() };
        let crate::confirmations::Asked::Pending(id) =
            crate::confirmations::ask(store, world.host.transcripts(), &caller, proposal).expect("ask")
        else {
            panic!("it applied")
        };
        crate::confirmations::answer(store, world.host.transcripts(), &id, true).expect("answer");

        turn(&world, &probe, "y ahora?");
        let row = session::get(store, probe.id.clone()).unwrap().unwrap();
        assert_eq!(row.status, "error", "the turn failed");
        assert_eq!(crate::confirmations::untold(store, &probe.id).len(), 1, "the failed turn did not use it up");

        // The turn after it brings them, and a turn that read them seals them.
        let opening = world.host.prompt_turn(&row, &world.dir.to_string_lossy(), false, None);
        assert_eq!(opening.outcome_ids, [id.clone()]);
        assert!(opening.outcomes.is_some_and(|told| told.contains("outcome=\"applied\"")));
        world.host.confirming.lock().unwrap().insert(probe.id.clone(), vec![id]);
        world.host.confirm_carried(&probe.id);
        assert!(crate::confirmations::untold(store, &probe.id).is_empty());
    }

    /// A turn that does not end at once, started the way `how` says, for the
    /// tests that look at a turn while it runs.
    fn slow_turn(
        world: &World,
        session: &crate::session::Session,
        from_bot: Option<crew_protocol::BotRef>,
        hidden: Option<bool>,
        by_user: bool,
    ) {
        let params = TurnStart {
            session_id: session.id.clone(),
            cwd: world.dir.to_string_lossy().into_owned(),
            text: "SLEEP 1.5".into(),
            files: None,
            mentions: None,
            hidden,
            from_bot,
            sent_at: None,
            nonce: None,
            letter_id: None,
            mode: None,
            command: None,
            skills: None,
        };
        if by_user {
            world.host.start_by_user(params).expect("start by user");
        } else {
            world.host.start(params).expect("start");
        }
        for _ in 0..200 {
            if world.host.is_running(&session.id) && !launches(world).is_empty() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("the turn never started");
    }

    /// The window is told as the user sends, whatever becomes of the message, and of nothing else that starts a turn.
    #[test]
    fn a_message_of_the_users_is_told_as_it_is_sent() {
        let world = world();
        let ws = workspace(&world);
        let chat = bot(&world, &ws, "Chat");
        let heard = Arc::new(Mutex::new(Vec::new()));
        let told = heard.clone();
        world.host.test_store().set_listener(Arc::new(move |what| {
            if let crate::store::Changed::UserWrote { session, nonce } = what {
                told.lock().unwrap().push((session.to_string(), nonce.map(str::to_string)));
            }
        }));
        let say = |text: &str, nonce: &str| -> TurnStart {
            serde_json::from_value(serde_json::json!({ "sessionId": chat.id, "cwd": "", "text": text, "nonce": nonce })).unwrap()
        };
        world.host.start_by_user(TurnStart { hidden: Some(true), ..say("by Crew", "n0") }).unwrap();
        settle(&world, &chat.id);
        assert!(heard.lock().unwrap().is_empty(), "what is hidden is not the user writing");
        world.host.start_by_user(say("SLEEP 1", "n1")).unwrap();
        // It waits for the turn, and is told now.
        world.host.start_by_user(TurnStart { mode: Some("queue".into()), ..say("next", "n2") }).unwrap();
        let sent = || vec![(chat.id.clone(), Some("n1".to_string())), (chat.id.clone(), Some("n2".to_string()))];
        assert_eq!(*heard.lock().unwrap(), sent());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !mailbox::pending(world.host.test_store(), &chat.id).unwrap().is_empty() {
            assert!(std::time::Instant::now() < deadline, "the queue was never read");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        settle(&world, &chat.id);
        assert_eq!(*heard.lock().unwrap(), sent(), "nor is the queue being read");
    }

    /// Only the user's own doors mark a turn as theirs: what they type, a card
    /// of theirs that starts it, what they steer into it. A letter from a
    /// bot, a routine's hidden prompt, and an internal `start` that has
    /// the default shape of a message (no sender, not hidden) are none of them.
    #[test]
    fn user_wrote_this_turn_is_true_only_for_what_the_user_wrote() {
        let world = world();
        let ws = workspace(&world);

        // Typed: theirs while it runs, and not a turn later.
        let typed = bot(&world, &ws, "Typed");
        slow_turn(&world, &typed, None, None, true);
        assert!(world.host.user_wrote_this_turn(&typed.id));
        settle(&world, &typed.id);
        assert!(!world.host.user_wrote_this_turn(&typed.id), "the turn's end clears it");

        // A card of the user's (a letter from `user`) carries it too.
        let carded = bot(&world, &ws, "Carded");
        mailbox::enqueue(world.host.test_store(), &carded.id, &mailbox::user(), "SLEEP 1.5").unwrap();
        assert!(world.host.drain_mailbox(&carded.id));
        assert!(world.host.user_wrote_this_turn(&carded.id));
        settle(&world, &carded.id);

        // Another bot's letter, a routine's prompt, an internal start with no sender: not theirs.
        let other = bot(&world, &ws, "Other");
        let from_bot = bot(&world, &ws, "FromBot");
        slow_turn(&world, &from_bot, Some(crew_protocol::BotRef::bot(other.id.clone(), "Other")), None, false);
        assert!(!world.host.user_wrote_this_turn(&from_bot.id));
        settle(&world, &from_bot.id);
        let routine = bot(&world, &ws, "Routine");
        slow_turn(&world, &routine, None, Some(true), false);
        assert!(!world.host.user_wrote_this_turn(&routine.id));
        settle(&world, &routine.id);
        let internal = bot(&world, &ws, "Internal");
        slow_turn(&world, &internal, None, None, false);
        assert!(!world.host.user_wrote_this_turn(&internal.id), "the shape of a TurnStart is not the user");
        // And the user steering into it makes it theirs from then on. The server
        // takes a steer once it has the turn in hand, a moment after it launched.
        std::thread::sleep(std::time::Duration::from_millis(500));
        let steered = world
            .host
            .start_by_user(TurnStart {
                session_id: internal.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "also this".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: Some("steer".into()),
                command: None,
                skills: None,
            })
            .expect("steer");
        assert_eq!(steered.delivery.as_deref(), Some("steered"), "{steered:?}");
        assert!(world.host.user_wrote_this_turn(&internal.id));
        // A subagent's or another bot's message steered in takes it away: what it provokes is not theirs.
        let steer_from = |from: crew_protocol::BotRef| {
            world.host.steer_files(&internal.id, "from elsewhere", from, None, Vec::new(), Vec::new()).expect("steer")
        };
        steer_from(crew_protocol::BotRef::bot(other.id.clone(), "Other"));
        assert!(!world.host.user_wrote_this_turn(&internal.id), "a bot's steer is not the user's");
        // And the user steering in again makes it theirs once more.
        steer_from(mailbox::user());
        assert!(world.host.user_wrote_this_turn(&internal.id));
        settle(&world, &internal.id);
        assert!(!world.host.user_wrote_this_turn(&internal.id));
    }

    /// Signing in again resends the message the user typed as a hidden turn: it is
    /// still theirs. A routine's prompt, resent the same way, and "carry on" are not,
    /// and the new bot of a routine is not asked for its description.
    #[test]
    fn a_turn_resent_after_signing_in_is_still_the_users() {
        use crate::turns::sign_in::Pending;
        let world = world();
        let ws = workspace(&world);
        let again = bot(&world, &ws, "Again");
        world
            .host
            .pick_up(&again.id, Pending::Again { text: "SLEEP 1.5".into(), files: Vec::new(), typed: true })
            .expect("pick up");
        for _ in 0..200 {
            if world.host.is_running(&again.id) && !launches(&world).is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(world.host.user_wrote_this_turn(&again.id));
        settle(&world, &again.id);

        let carry = bot(&world, &ws, "Carry");
        world.host.pick_up(&carry.id, Pending::CarryOn).expect("pick up");
        assert!(!world.host.user_wrote_this_turn(&carry.id));
        settle(&world, &carry.id);

        // A routine cut by the login: its transcript says so, and the retry is not the user's.
        let routine = bot(&world, &ws, "Routine");
        let blocks = [
            crate::blocks::new_block(BlockRole::System, "Routine: Digest"),
            {
                let mut prompt = crate::blocks::new_block(BlockRole::User, "SLEEP 1.5");
                prompt.hidden = Some(true);
                prompt
            },
            crate::blocks::new_block(
                BlockRole::System,
                "Failed to authenticate: OAuth session expired and could not be refreshed",
            ),
        ];
        let pending = crate::turns::sign_in::pending(&blocks).expect("goes again");
        world.host.pick_up(&routine.id, pending).expect("pick up");
        for _ in 0..200 {
            if world.host.is_running(&routine.id) && !launches(&world).is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(!world.host.user_wrote_this_turn(&routine.id), "a routine's retry is not the user writing");
        assert!(!launches(&world).last().unwrap()["prompt"].as_str().unwrap().contains("<first_turn>"));
        settle(&world, &routine.id);
    }

    /// A bot has a folder of its own from its first turn: its prompt says
    /// where in one line, and its shell finds it in `CREW_SCRATCH_SELF`.
    #[test]
    fn a_bot_is_handed_its_folder() {
        let world = world();
        let ws = workspace(&world);
        let keeper = bot(&world, &ws, "Keeper");
        turn(&world, &keeper, "hola");
        settle(&world, &keeper.id);
        let launch = launches(&world)[0].clone();
        let folder = crate::bot_folder::get(world.host.test_store(), &keeper.id).unwrap().expect("a folder");
        assert!(folder.is_dir(), "{}", folder.display());
        let root = crate::workspace::get(world.host.test_store(), ws.clone()).unwrap().expect("workspace").root;
        assert_eq!(folder, std::path::Path::new(&root).join(".crew/bots/keeper"), "in its workspace's own folder");
        let system = launch["system"].as_str().unwrap();
        assert!(system.contains(&format!("\nYour folder, for files you want to keep: {}\n", folder.display())), "{system}");
        assert_eq!(launch["env"][crate::bot_folder::ENV], json!(folder.to_string_lossy()), "{launch}");
    }

    /// Access chosen in Settings reaches a bot that asks: its next session is
    /// made the way a "full" one is, and choosing ask brings the questions back.
    #[test]
    fn access_from_settings_reaches_a_bot_on_its_next_turn() {
        let world = world();
        let ws = workspace(&world);
        let asker = crate::session::create(
            world.host.test_store(),
            ws,
            "bot".into(),
            "Asker".into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot");
        let allowed_all = || {
            let last = launches(&world).last().cloned().expect("the provider was never asked");
            last["permissions"].as_array().unwrap().contains(&json!({ "action": "*", "resource": "*", "effect": "allow" }))
        };

        turn(&world, &asker, "one");
        assert!(!allowed_all(), "an asking bot asks by default");

        crate::session::set_access_everywhere(world.host.test_store(), "full").expect("set");
        turn(&world, &asker, "two");
        assert!(allowed_all(), "full access runs it without asking");

        crate::session::set_access_everywhere(world.host.test_store(), "ask").expect("set");
        turn(&world, &asker, "three");
        assert!(!allowed_all(), "off again, it asks again");
    }

    /// Without this the model gets a turn shaped exactly like something the
    /// user typed, and answers in its own chat where the sender never reads it.
    #[test]
    fn a_letter_reaches_the_model_with_the_sender_on_it() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        let cuddles = bot(&world, &ws, "Cuddles");
        mailbox::enqueue(world.host.test_store(), &cuddles.id, &BotRef::bot(coder.id.clone(), "Coder"), "the branch is green")
            .expect("enqueue");

        world.host.deliver_to(&cuddles);
        settle(&world, &cuddles.id);

        let prompt = launches(&world)[0]["prompt"].as_str().expect("the provider was never asked").to_string();
        // The id, so the reader has an address and not only a label, and the
        // time it was written rather than the time it was handed over.
        assert!(prompt.contains(&format!("<message from=\"Coder\" id=\"{}\" kind=\"bot\" at=\"", coder.id)), "{prompt}");
        assert!(prompt.contains("\n\nthe branch is green"), "{prompt}");
        // And the reader sees the letter, not the envelope.
        let rows = blocks(&world, &cuddles.id);
        assert!(
            rows.iter()
                .any(|block| block.role == BlockRole::User && block.text == "the branch is green" && block.from_bot.is_some()),
            "the transcript should hold the letter as written: {rows:?}"
        );
    }

    #[test]
    fn a_stopped_turn_leaves_the_box_alone() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        let cuddles = bot(&world, &ws, "Cuddles");
        mailbox::enqueue(world.host.test_store(), &cuddles.id, &BotRef::bot(coder.id.clone(), "Coder"), "later")
            .expect("enqueue");

        // Slow enough that the stop lands mid-turn instead of after it.
        world
            .host
            .start(TurnStart {
                session_id: cuddles.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "SLEEP 5".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        for _ in 0..200 {
            if !launches(&world).is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        world.host.stop(&cuddles.id).expect("stop");
        settle(&world, &cuddles.id);

        assert_eq!(
            mailbox::waiting_count(world.host.test_store(), &cuddles.id).expect("count"),
            1,
            "a stop should not hand the bot its next letter"
        );
    }

    /// The host builds the persona from the session's own kind, families
    /// and all, and from who started it.
    #[test]
    fn the_host_builds_the_persona_for_the_sessions_kind() {
        let host = TurnHost::test_new();
        host.toolbox().register(Arc::new(crate::tools::CatalogOnly(crate::session_tools::catalog)));
        let store = host.test_store();
        let dir = crate::test_dir::root().join(format!("sheet-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).expect("dir");
        let ws = crate::workspace::create(store, "sheet".into(), dir.to_string_lossy().into_owned()).expect("workspace").id;
        let bot = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "B".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot");
        let child = crate::session::create_child(
            store,
            ws,
            "C".into(),
            "claude".into(),
            "".into(),
            "ask".into(),
            None,
            Some(bot.id.clone()),
        )
        .expect("child");
        let cwd = dir.to_string_lossy().into_owned();
        let told = host.persona(&bot, Harness::Mcp, true, &cwd).expect("bot persona");
        assert!(told.starts_with("<bot>") && told.contains("`mcp__crew__delegate`") && told.contains("<turns>"), "{told}");
        assert!(told.contains(&format!("Your id is {}.", bot.id)) && told.contains(&format!("You work in {cwd}.")), "{told}");
        let child_told = host.persona(&child, Harness::Mcp, true, &cwd).expect("child persona");
        assert!(child_told.starts_with("<subagent>"), "{child_told}");
        assert!(
            child_told.contains(&format!("B, a bot (id {}), started you", bot.id))
                && child_told.contains("Do the work yourself;"),
            "{child_told}"
        );
        assert!(child_told.contains("your question tool reaches B"), "{child_told}");
        for gone in crate::tools::REMOVED_TOOLS {
            assert!(!told.contains(gone) && !child_told.contains(gone), "{gone}: {told}\n{child_told}");
        }
        let bare = host.persona(&bot, Harness::Mcp, false, &cwd).expect("bot persona");
        assert!(!bare.contains("<tools>"), "{bare}");
    }

    /// Everyone is told how Crew works in the same place, its system prompt, whoever it is and whatever CLI
    /// runs it: what Crew is, what the user wrote of the workspace, and the same words on its tools, the
    /// processes and the browser. What the CLI could cut short, the MCP server's instructions, holds none of it.
    #[test]
    fn everyone_is_told_the_same_base_in_the_same_place() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        for catalog in [crate::session_tools::catalog, crate::process_tools::catalog, crate::browser_tools::catalog] {
            world.host.toolbox().register(Arc::new(crate::tools::CatalogOnly(catalog)));
        }
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        let cwd = world.dir.to_string_lossy().into_owned();
        let block = |text: &str, name: &str| {
            let (open, close) = (format!("\n<{name}>\n"), format!("\n</{name}>\n"));
            let start = text.find(&open).unwrap_or_else(|| panic!("no <{name}>:\n{text}"));
            text[start..text.find(&close).expect("it closes")].to_string()
        };
        for (provider, harness) in
            [("claude", Harness::Mcp), ("codex", Harness::Mcp), ("opencode", Harness::Opencode), ("grok", Harness::Grok)]
        {
            let mut shared: Option<Vec<String>> = None;
            for (kind, root) in [("bot", "bot"), ("routine", "bot"), ("child", "subagent"), ("terminal", "session")] {
                let mut row = begun(&world, &ws, if kind == "routine" { "bot" } else { kind }, "Someone");
                row.kind = kind.into();
                row.provider = provider.into();
                let told = world.host.persona(&row, harness, true, &cwd).expect("a prompt");
                let who = format!("{kind} on {provider}");
                assert!(told.starts_with(&format!("<{root}>\n{} ", crate::prompts::CREW)), "{who}:\n{told}");
                assert!(told.ends_with(&format!("\n</{root}>")), "{who}:\n{told}");
                assert!(told.contains("The client's shop.\n</workspace>"), "{who}:\n{told}");
                assert!(told.contains(harness.source()) && told.contains(harness.deferred()), "{who}:\n{told}");
                for tool in world.host.prompt_tools(&row, true) {
                    assert!(told.contains(&harness.spell(tool)), "{who} is not told of {tool}:\n{told}");
                }
                let mine = vec![block(&told, "processes"), block(&told, "browser")];
                assert_eq!(shared.get_or_insert_with(|| mine.clone()), &mine, "{who} is told other words");

                let caller = crate::caller::Caller::from_session(row);
                let pointer = crate::tools::instructions(&world.host.toolbox(), &caller);
                assert_eq!(pointer, "Your instructions describe these tools.", "{who}");
            }
        }
    }

    /// What the user writes in a workspace's settings reaches its bots,
    /// subagents and the user's own sessions in their system prompt, from the
    /// store; nothing written, no section.
    #[test]
    fn the_persona_carries_the_workspace_the_user_wrote_about() {
        let host = TurnHost::test_new();
        let store = host.test_store();
        let dir = crate::test_dir::root().join(format!("profile-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).expect("dir");
        let ws = crate::workspace::create(store, "shop".into(), dir.to_string_lossy().into_owned()).expect("workspace").id;
        let bot = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "B".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot");
        let child = crate::session::create_child(
            store,
            ws.clone(),
            "C".into(),
            "claude".into(),
            "".into(),
            "ask".into(),
            None,
            Some(bot.id.clone()),
        )
        .expect("child");
        let mine = crate::session::create(
            store,
            ws.clone(),
            "terminal".into(),
            "Mine".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "ask".into(),
        )
        .expect("terminal");
        let cwd = dir.to_string_lossy().into_owned();
        assert!(!host.persona(&bot, Harness::Mcp, true, &cwd).unwrap().contains("<workspace name"));
        assert!(!host.persona(&mine, Harness::Mcp, true, &cwd).unwrap().contains("<workspace name"));

        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        let owner = crate::rules::Owner::Workspace(&ws);
        crate::rules::apply(
            store,
            owner,
            vec![crate::rules::Change::Add { body: "Never deploy on Fridays".into(), origin: crate::rules::Origin::User }],
        )
        .unwrap()
        .unwrap();
        let section =
            "<workspace name=\"shop\">\nFor everyone who works here: you, the other bots, subagents and the user's sessions.\n\nThe client's shop.\n\nRules:\n[w1] Never deploy on Fridays\n</workspace>\n";
        let told = host.persona(&bot, Harness::Mcp, true, &cwd).unwrap();
        assert!(told.contains(section), "{told}");
        let child_told = host.persona(&child, Harness::Mcp, true, &cwd).unwrap();
        assert!(child_told.contains(section), "{child_told}");
        let mine_told = host.persona(&mine, Harness::Mcp, true, &cwd).unwrap();
        assert!(mine_told.starts_with("<session>") && mine_told.contains(section), "{mine_told}");
    }

    /// Crew's own tools never become an approval card, even if the CLI asks.
    #[test]
    fn a_crew_tool_the_cli_asks_about_is_allowed_without_a_card() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let ask = |id: &str, tool: &str| {
            json!({ "type": "control_request", "request_id": id, "request": {
                "subtype": "can_use_tool", "tool_name": tool, "input": { "command": "ls" }, "tool_use_id": id } })
        };
        host.handle_claude_line("s", &ask("c1", "mcp__crew__list_peers").to_string());
        host.handle_claude_line("s", &ask("c2", "Bash").to_string());
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut asked = Vec::new();
        while asked.is_empty() && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
            asked.extend(cap.take().into_iter().filter_map(|event| match event {
                HarnessEvent::ApprovalRequested { name, .. } => Some(name),
                _ => None,
            }));
        }
        // The Bash card arrives after the crew call was answered: both were
        // read in order, and only one became a card.
        std::thread::sleep(Duration::from_millis(100));
        asked.extend(cap.take().into_iter().filter_map(|event| match event {
            HarnessEvent::ApprovalRequested { name, .. } => Some(name),
            _ => None,
        }));
        assert_eq!(asked, vec!["Bash".to_string()]);
    }

    /// "Always allow" is offered only for a call Claude suggests a rule for.
    #[test]
    fn a_card_offers_always_only_when_claude_suggests_a_rule() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let ask = |id: &str, tool: &str, suggestions: Value| {
            json!({ "type": "control_request", "request_id": id, "request": {
                "subtype": "can_use_tool", "tool_name": tool, "input": { "command": "ls" }, "permission_suggestions": suggestions } })
        };
        let push =
            json!([{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "git push *" }], "behavior": "allow" }]);
        host.handle_claude_line("s", &ask("c1", "Bash", push).to_string());
        host.handle_claude_line("s", &ask("c2", "WebFetch", Value::Null).to_string());
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut asked = HashMap::new();
        while asked.len() < 2 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
            asked.extend(cap.take().into_iter().filter_map(|event| match event {
                HarnessEvent::ApprovalRequested { name, always, .. } => Some((name, always)),
                _ => None,
            }));
        }
        assert_eq!(asked, HashMap::from([("Bash".to_string(), None), ("WebFetch".to_string(), Some(false))]));
    }

    /// Measured: a stop with a card on screen recorded a "denied" nobody
    /// chose, and the card's waiter put the session back to `working` after
    /// the turn had ended. A card the turn lets go ends cancelled, and the
    /// status stays the turn end's.
    #[test]
    fn a_stop_with_a_card_waiting_cancels_it_and_leaves_the_status_alone() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        let approval = json!({ "type": "control_request", "request_id": "c1", "request": {
            "subtype": "can_use_tool", "tool_name": "Bash", "input": { "command": "ls" } } });
        let question = json!({ "type": "control_request", "request_id": "c2", "request": {
            "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": { "questions": [
                { "question": "Which?", "options": [{ "label": "A" }, { "label": "B" }] }] } } });
        host.handle_claude_line("s", &approval.to_string());
        host.handle_claude_line("s", &question.to_string());
        let mut seen = Vec::new();
        until(|| {
            seen.extend(cap.take());
            let asked = |e: &HarnessEvent| {
                matches!(e, HarnessEvent::ApprovalRequested { .. }) || matches!(e, HarnessEvent::QuestionRequested { .. })
            };
            seen.iter().filter(|e| asked(e)).count() == 2
        });
        let _ = cap.statuses();
        host.cancel("s", false, "test");
        until(|| {
            seen.extend(cap.take());
            let resolved = |e: &HarnessEvent| {
                matches!(e, HarnessEvent::ApprovalResolved { .. }) || matches!(e, HarnessEvent::QuestionResolved { .. })
            };
            seen.iter().filter(|e| resolved(e)).count() == 2
        });
        std::thread::sleep(Duration::from_millis(100));
        let decisions: Vec<_> = seen
            .iter()
            .filter_map(|e| match e {
                HarnessEvent::ApprovalResolved { decision, .. } => Some(decision.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(decisions, vec![ApprovalResolution::Cancelled]);
        let statuses = cap.statuses();
        assert!(!statuses.iter().any(|s| s == "working"), "{statuses:?}");
    }

    /// A Claude CLI that read the message and never said a word kept the
    /// session `working` until the user stopped it. The silence watch now
    /// judges Claude too: its `init` and the message's echo are not words.
    #[test]
    fn a_claude_turn_that_hears_nothing_fails_and_one_that_speaks_does_not() {
        let host = TurnHost::test_new();
        host.test_install_claude("s");
        let begin = |host: &TurnHost| {
            let (tx, rx) = oneshot::channel();
            let mut map = host.lock();
            let Some(Live::Claude(live)) = map.get_mut("s") else { unreachable!() };
            live.begin_turn(Some(tx), false);
            (rx, (live.epoch, live.turn))
        };
        let (mut rx, at) = begin(&host);
        host.handle_claude_line("s", r#"{"type":"system","subtype":"init"}"#);
        host.handle_claude_line("s", r#"{"type":"user","message":{"content":[{"type":"text","text":"hi"}]}}"#);
        host.abort_if_silent("s", Some(at));
        assert!(matches!(rx.try_recv(), Ok(TurnOutcome::Failed(_))), "a silent turn was left running");

        let (mut rx, at) = begin(&host);
        host.handle_claude_line(
            "s",
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"x"}}}"#,
        );
        host.abort_if_silent("s", Some(at));
        assert!(rx.try_recv().is_err(), "a turn that spoke was cut");
        // A timer armed in a turn before judges nothing of this one.
        let (mut rx, _) = begin(&host);
        host.abort_if_silent("s", Some(at));
        assert!(rx.try_recv().is_err(), "an old timer cut a new turn");
    }

    /// The safety net: a card answered just as the turn is stopped does not
    /// put back to `working` a session whose turn is over.
    #[test]
    fn a_card_answered_after_a_stop_does_not_bring_back_working() {
        let host = TurnHost::test_new();
        let cap = host.test_capture();
        host.test_install_claude("s");
        if let Some(Live::Claude(live)) = host.lock().get_mut("s") {
            live.cancelled = true;
            live.mute = true;
        }
        host.turn_goes_on("s");
        assert!(cap.statuses().is_empty());
        if let Some(Live::Claude(live)) = host.lock().get_mut("s") {
            live.cancelled = false;
            live.mute = false;
        }
        host.turn_goes_on("s");
        assert_eq!(cap.statuses(), vec!["working".to_string()]);
    }

    fn until(mut ready: impl FnMut() -> bool) {
        for _ in 0..400 {
            if ready() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("it never came to pass");
    }

    fn child_row(world: &World, session: &str) -> Option<crew_protocol::BackgroundCommand> {
        world.host.background_list(session).commands.into_iter().next()
    }

    fn subagent_call(world: &World, session: &str) -> (String, crew_protocol::ToolDetail) {
        blocks(world, session)
            .into_iter()
            .find_map(|block| block.tool.filter(|tool| tool.name == "subagent"))
            .map(|tool| (tool.call_id, tool.detail.expect("detail")))
            .expect("the subagent call")
    }

    /// A child session a task call started has an entry of its own, linked to
    /// the call, with its model, tokens and state; its steps and answer are
    /// the call's, and the parent's message is what the parent wrote.
    #[test]
    fn an_opencode_child_session_is_an_entry_and_the_steps_of_its_call() {
        use crew_protocol::{BackgroundKind, BackgroundState, BlockRole, SubagentState, ToolDetail};
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "SUBAGENT");
        let (call, detail) = subagent_call(&world, &coder.id);
        let row = child_row(&world, &coder.id).expect("an entry");
        assert_eq!((row.kind, row.state), (BackgroundKind::Subagent, BackgroundState::Completed));
        assert_eq!(row.tool_call_id.as_deref(), Some(call.as_str()));
        assert_eq!(row.thread_id.as_deref(), Some(row.id.as_str()));
        assert_eq!(row.model.as_deref(), Some("opencode/nemotron-3.5-lightning-free"));
        assert_eq!(row.effort, None, "opencode's default variant is no effort");
        assert_eq!(row.description.as_deref(), Some("Reply with pong"));
        assert_eq!(row.tokens, Some(3000 + 10 + 2 + 1000));
        assert_eq!((row.stoppable, row.activity), (Some(true), None));
        assert_eq!(world.host.background_list(&coder.id).commands.len(), 1);
        let ToolDetail::Agent { state, output, steps, .. } = detail else {
            panic!("not an agent row");
        };
        assert_eq!((state, output.as_deref()), (Some(SubagentState::Done), Some("pong")));
        let steps = steps.expect("steps");
        let rows: Vec<(BlockRole, String)> = steps.iter().map(|step| (step.role.clone(), step.text.clone())).collect();
        assert_eq!(rows, [(BlockRole::Tool, "echo child".to_string()), (BlockRole::Assistant, "pong".to_string())]);
        let said: Vec<String> = blocks(&world, &coder.id)
            .into_iter()
            .filter(|block| block.role == BlockRole::Assistant)
            .map(|block| block.text)
            .collect();
        assert_eq!(said, ["report: SUBAGENT"], "the child's words are not the parent's answer");
    }

    /// A second call that names the child a call already started continues
    /// it: one entry, and each call keeps its own steps, report and state.
    #[test]
    fn a_second_opencode_call_continues_the_same_child_and_keeps_its_own_steps() {
        use crew_protocol::{BackgroundState, BlockRole, SubagentState, ToolDetail};
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "SUBAGENT RESUME");
        let calls: Vec<(String, ToolDetail)> = blocks(&world, &coder.id)
            .into_iter()
            .filter_map(|block| block.tool.filter(|tool| tool.name == "subagent"))
            .map(|tool| (tool.call_id, tool.detail.expect("detail")))
            .collect();
        assert_eq!(calls.len(), 2, "one row per call");
        let list = world.host.background_list(&coder.id);
        assert_eq!(list.commands.len(), 1, "one entry for the one child");
        let row = &list.commands[0];
        assert_eq!(row.state, BackgroundState::Completed);
        assert_eq!(row.tool_call_id.as_deref(), Some(calls[0].0.as_str()));
        let mut threads = Vec::new();
        let mut seen = Vec::new();
        for (_, detail) in &calls {
            let ToolDetail::Agent { state, output, steps, thread, .. } = detail else {
                panic!("not an agent row");
            };
            threads.push(thread.clone());
            let steps = steps.clone().expect("steps");
            let rows: Vec<(BlockRole, String)> = steps.iter().map(|step| (step.role.clone(), step.text.clone())).collect();
            seen.push((state.clone(), output.clone(), rows));
        }
        assert_eq!(threads, [Some(row.id.clone()), Some(row.id.clone())], "both name the child");
        assert_eq!(
            seen,
            [
                (
                    Some(SubagentState::Done),
                    Some("pong".to_string()),
                    vec![(BlockRole::Tool, "echo child".to_string()), (BlockRole::Assistant, "pong".to_string())]
                ),
                (
                    Some(SubagentState::Done),
                    Some("pong again".to_string()),
                    vec![(BlockRole::Tool, "echo child".to_string()), (BlockRole::Assistant, "pong again".to_string())]
                ),
            ]
        );
    }

    /// Stop on the entry interrupts the child's own session; the parent's turn
    /// is not interrupted and ends when it says so.
    #[test]
    fn stopping_an_opencode_child_interrupts_its_session_and_not_the_parent() {
        use crew_protocol::{BackgroundState, SubagentState, ToolDetail};
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        world
            .host
            .start(TurnStart {
                session_id: coder.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "SUBAGENT SLOW".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        until(|| child_row(&world, &coder.id).is_some_and(|row| row.tokens.is_some()));
        let row = child_row(&world, &coder.id).expect("entry");
        assert_eq!(row.state, BackgroundState::Running);
        assert!(world.host.is_running(&coder.id));
        world.host.background_stop(&coder.id, &row.id).expect("stop");
        settle(&world, &coder.id);
        let row = child_row(&world, &coder.id).expect("entry");
        assert_eq!(row.state, BackgroundState::Stopped);
        let (_, detail) = subagent_call(&world, &coder.id);
        let ToolDetail::Agent { state, .. } = detail else {
            panic!("not an agent row");
        };
        assert_eq!(state, Some(SubagentState::Stopped));
        let log = std::fs::read_to_string(
            world.dir.join(
                std::fs::read_dir(&world.dir)
                    .unwrap()
                    .filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .find(|n| n.ends_with(".log") && n.starts_with("fake-opencode"))
                    .expect("log"),
            ),
        )
        .expect("read log");
        let interrupts: Vec<&str> = log.lines().filter(|line| line.contains("/interrupt")).collect();
        assert_eq!(interrupts.len(), 1, "only the child was interrupted: {interrupts:?}");
        assert!(interrupts[0].contains(&row.id));
    }

    /// What a session's status went through, in order.
    #[derive(Default)]
    struct Statuses(Mutex<Vec<String>>);

    impl crate::transcript::TranscriptEvents for Statuses {
        fn apply(&self, _session_id: &str, _seq: u64, _event: &HarnessEvent) {}

        fn status(&self, _session_id: &str, status: &str, _provider_session_id: Option<&str>, _updated_at: i64) {
            self.0.lock().unwrap_or_else(|e| e.into_inner()).push(status.to_string());
        }
    }

    fn watch_status(world: &World) -> Arc<Statuses> {
        let seen = Arc::new(Statuses::default());
        world.host.transcripts().set_events(seen.clone());
        seen
    }

    fn assistant_texts(world: &World, session_id: &str) -> Vec<(String, Option<bool>)> {
        blocks(world, session_id)
            .into_iter()
            .filter(|block| block.role == crew_protocol::BlockRole::Assistant)
            .map(|block| (block.text, block.hidden))
            .collect()
    }

    /// A bot with nothing to tell the user answers `NO_REPLY`: the reply is hidden, the turn
    /// ends `idle`, and `done` (what marks a row unread and raises the banner) is never said.
    #[test]
    fn a_bot_that_answers_no_reply_ends_idle_with_nothing_to_read() {
        let world = world();
        let seen = watch_status(&world);
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");
        turn(&world, &probe, "QUIET");
        let replies = assistant_texts(&world, &probe.id);
        assert_eq!(replies, [("NO_REPLY".to_string(), Some(true))]);
        assert_eq!(session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap().status, "idle");
        let said = seen.0.lock().unwrap().clone();
        assert!(!said.iter().any(|status| status == "done"), "{said:?}");
        // The next real answer ends `done` as ever.
        turn(&world, &probe, "hola");
        assert_eq!(session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap().status, "done");
        assert_eq!(assistant_texts(&world, &probe.id)[1].1, None);
    }

    /// A quiet turn must not clear what an earlier reply left unread: the row stays `done`.
    #[test]
    fn a_quiet_turn_leaves_an_unread_reply_unread() {
        let world = world();
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");
        turn(&world, &probe, "hola");
        let status = |world: &World| session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap().status;
        assert_eq!(status(&world), "done");
        turn(&world, &probe, "QUIET");
        assert_eq!(status(&world), "done", "the routine that found nothing cleared the mark");
        let replies = assistant_texts(&world, &probe.id);
        assert_eq!(replies[1], ("NO_REPLY".to_string(), Some(true)), "{replies:?}");
    }

    /// A bot that sent the user a message on the way and then answered `NO_REPLY` ends `done`: the
    /// message is the reply, so the row is unread (the banner went out when it was sent). Its text
    /// stays, and only the marker is hidden.
    #[test]
    fn a_bot_that_sent_a_message_and_then_answers_no_reply_ends_unread() {
        let world = world();
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");
        let transcripts = world.host.transcripts();
        transcripts.append_user(&probe.id, "count the files", false, None, None);
        transcripts.apply(&probe.id, HarnessEvent::MessageSent { text: "Counting.".into(), choices: None, files: None });
        transcripts.apply(&probe.id, HarnessEvent::MessageDelta { text: "NO_REPLY".into() });
        transcripts.apply(&probe.id, HarnessEvent::MessageCompleted {});
        let row = session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap();
        world.host.settle_turn(&row, TurnOutcome::Completed, false);
        let row = session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap();
        assert_eq!(row.status, "done");
        let blocks = blocks(&world, &probe.id);
        let sent = blocks.iter().find(|block| block.sent == Some(true)).expect("the message");
        assert_eq!((sent.text.as_str(), sent.hidden), ("Counting.", None));
        assert_eq!(blocks.last().unwrap().hidden, Some(true));
    }

    /// A subagent has no marker: what it answers is its result, and its parent gets it.
    #[test]
    fn a_subagents_no_reply_is_an_ordinary_result() {
        let world = world();
        let ws = workspace(&world);
        let parent = bot(&world, &ws, "Lead");
        let store = world.host.test_store();
        let child = crate::session::create_child(
            store,
            ws,
            "C".into(),
            "opencode".into(),
            "m".into(),
            "full".into(),
            None,
            Some(parent.id.clone()),
        )
        .expect("child");
        turn(&world, &child, "QUIET");
        assert_eq!(assistant_texts(&world, &child.id), [("NO_REPLY".to_string(), None)]);
        // Its parent is told it as the report of the turn: not hidden, not dropped.
        let event = crate::session_events::latest(store, &child.id).unwrap().expect("the turn's event");
        assert_eq!((event.kind.as_str(), event.report.as_str()), ("turn", "NO_REPLY"));
    }

    /// A session of the user's has the marker too: a turn a letter woke that has nothing for the user
    /// ends hidden and `idle`, as a bot's does.
    #[test]
    fn a_user_sessions_no_reply_is_quiet() {
        let world = world();
        let ws = workspace(&world);
        let mine = crate::session::create(
            world.host.test_store(),
            ws,
            "terminal".into(),
            "Mine".into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            "full".into(),
        )
        .expect("terminal");
        let seen = watch_status(&world);
        turn(&world, &mine, "QUIET");
        assert_eq!(assistant_texts(&world, &mine.id), [("NO_REPLY".to_string(), Some(true))]);
        assert_eq!(session::get(world.host.test_store(), mine.id.clone()).unwrap().unwrap().status, "idle");
        let said = seen.0.lock().unwrap().clone();
        assert!(!said.iter().any(|status| status == "done"), "{said:?}");
        // What it says next is a reply, unread as ever.
        turn(&world, &mine, "hola");
        assert_eq!(session::get(world.host.test_store(), mine.id.clone()).unwrap().unwrap().status, "done");
    }

    /// A turn that fails is an error whatever it said before.
    #[test]
    fn a_failed_turn_is_not_quiet() {
        let world = world();
        let ws = workspace(&world);
        let probe = bot(&world, &ws, "Probe");
        turn(&world, &probe, "QUIET FAIL");
        let row = session::get(world.host.test_store(), probe.id.clone()).unwrap().unwrap();
        assert_eq!(row.status, "error");
        assert!(assistant_texts(&world, &probe.id).iter().all(|(_, hidden)| hidden.is_none()));
    }

    // ---- What the user changes after a session began reaches it as a note ----

    /// A session of `kind` that has begun a conversation: its first turn made
    /// the prompt it keeps, and the provider bound `conversation`.
    fn begun(world: &World, ws: &str, kind: &str, name: &str) -> crate::session::Session {
        let store = world.host.test_store();
        let row = match kind {
            "child" => crate::session::create_child(
                store,
                ws.to_string(),
                name.into(),
                "claude".into(),
                "m".into(),
                "full".into(),
                None,
                None,
            ),
            _ => crate::session::create(
                store,
                ws.to_string(),
                kind.into(),
                name.into(),
                "claude".into(),
                "m".into(),
                "You keep the roadmap.".into(),
                "full".into(),
            ),
        }
        .expect("session");
        let cwd = world.dir.to_string_lossy().into_owned();
        // A first turn: nothing to carry on, so a fresh prompt and no notes.
        assert_eq!(world.host.instruction_notes(&row, &cwd, kind != "bot", None), "");
        world
            .host
            .transcripts()
            .apply(&row.id, HarnessEvent::SessionProviderBound { provider_session_id: format!("conv-{}", row.id) });
        crate::session::get(store, row.id.clone()).unwrap().unwrap()
    }

    fn notes(world: &World, session: &crate::session::Session) -> String {
        let session = crate::session::get(world.host.test_store(), session.id.clone()).unwrap().unwrap();
        let told = world.host.instruction_notes(&session, &world.dir.to_string_lossy(), carries_conversation(&session), None);
        // The provider read the turn.
        world.host.confirm_carried(&session.id);
        told
    }

    fn add_rule(world: &World, bot: &crate::session::Session, body: &str) {
        let change = crate::rules::Change::Add { body: body.into(), origin: crate::rules::Origin::User };
        crate::rules::apply(world.host.test_store(), crate::rules::Owner::Bot(&bot.id), vec![change])
            .expect("apply")
            .expect("done");
    }

    #[test]
    fn a_rule_added_edited_and_removed_arrives_as_one_note_with_only_those() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        for body in ["Keep it short.", "Run the tests.", "Never push."] {
            add_rule(&world, &bot, body);
        }
        // They were there before the conversation began: the first turn after is told them.
        let told = notes(&world, &bot);
        assert!(told.contains("Added m1 (user) Keep it short.") && told.contains("Added m3 (user) Never push."), "{told}");
        assert_eq!(notes(&world, &bot), "", "told once");

        let owner = crate::rules::Owner::Bot(&bot.id);
        let changes = vec![
            crate::rules::Change::Add { body: "Spike is yours.".into(), origin: crate::rules::Origin::User },
            crate::rules::Change::Edit { id: 2, body: "Run the tests before every push.".into() },
            crate::rules::Change::Remove(3),
        ];
        crate::rules::apply(store, owner, changes).expect("apply").expect("done");
        let told = notes(&world, &bot);
        assert!(told.starts_with("<memory_update>\n") && told.ends_with("\n</memory_update>"), "{told}");
        assert!(told.contains("Added m4 (user) Spike is yours."), "{told}");
        assert!(told.contains("Edited m2 (user) Run the tests before every push."), "{told}");
        assert!(told.contains("Removed m3."), "{told}");
        assert!(!told.contains("Keep it short."), "what did not change is not said again: {told}");
        assert!(!told.contains("_update>\n\n<"), "one note: {told}");
        assert_eq!(notes(&world, &bot), "");

        // One rule edited, alone.
        crate::rules::apply(store, owner, vec![crate::rules::Change::Edit { id: 1, body: "Keep it very short.".into() }])
            .expect("apply")
            .expect("done");
        let told = notes(&world, &bot);
        assert_eq!(told, "<memory_update>\nYour memory changed since your instructions were written:\nEdited m1 (user) Keep it very short.\n</memory_update>");
    }

    #[test]
    fn a_workspace_change_reaches_a_bot_a_subagent_and_a_users_session_whole() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let sessions =
            [begun(&world, &ws, "bot", "Coder"), begun(&world, &ws, "child", "Kid"), begun(&world, &ws, "terminal", "Mine")];
        for session in &sessions {
            assert_eq!(notes(&world, session), "", "nothing changed: {}", session.kind);
        }
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        let rule = crate::rules::Change::Add { body: "Reply in plain language.".into(), origin: crate::rules::Origin::User };
        crate::rules::apply(store, crate::rules::Owner::Workspace(&ws), vec![rule]).unwrap().unwrap();
        for session in &sessions {
            let told = notes(&world, session);
            assert!(told.starts_with("<workspace_update>\n"), "{}: {told}", session.kind);
            assert!(told.contains("This replaces the `<workspace>` in your instructions:"), "{told}");
            assert!(told.contains("The client's shop.") && told.contains("[w1] Reply in plain language."), "whole: {told}");
            assert!(!told.contains("memory_update") && !told.contains("description_update"), "{told}");
            assert_eq!(notes(&world, session), "", "told once: {}", session.kind);
        }
        // Emptied, it says so.
        crate::workspace::set_description(store, &ws, "").unwrap();
        crate::rules::apply(store, crate::rules::Owner::Workspace(&ws), vec![crate::rules::Change::Remove(1)]).unwrap().unwrap();
        let told = notes(&world, &sessions[2]);
        assert_eq!(told, "<workspace_update>\nWhat the workspace said was cleared; nothing replaces it.\n</workspace_update>");
    }

    /// Only a bot has a description and rules of its own to be told of.
    #[test]
    fn a_subagent_is_told_only_of_its_workspace() {
        let world = world();
        let ws = workspace(&world);
        let kid = begun(&world, &ws, "child", "Kid");
        crate::session::update(
            world.host.test_store(),
            kid.id.clone(),
            "Kiddo".into(),
            "claude".into(),
            "m".into(),
            "a job".into(),
            false,
            "full".into(),
        )
        .expect("update");
        assert_eq!(notes(&world, &kid), "");
    }

    #[test]
    fn a_new_description_and_a_new_name_arrive_as_a_note() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        let edit = |name: &str, description: &str| {
            crate::session::update(
                store,
                bot.id.clone(),
                name.into(),
                "claude".into(),
                "m".into(),
                description.into(),
                false,
                "full".into(),
            )
            .expect("update")
        };
        edit("Coder", "You keep the release notes.");
        assert_eq!(
            notes(&world, &bot),
            "<description_update>\nYour description changed. It replaces your `<description>`:\nYou keep the release notes.\n</description_update>"
        );
        edit("Chief", "You keep the release notes.");
        assert_eq!(notes(&world, &bot), "<description_update>\nYou are now called Chief.\n</description_update>");
        edit("Chief", "");
        assert_eq!(notes(&world, &bot), "<description_update>\nYour description was cleared.\n</description_update>");
    }

    /// A message that is a command carries nothing else: its notes wait.
    #[test]
    fn a_command_turn_keeps_its_notes_for_later() {
        let world = world();
        let ws = workspace(&world);
        let mine = begun(&world, &ws, "terminal", "Mine");
        crate::workspace::set_description(world.host.test_store(), &ws, "The client's shop.").unwrap();
        let cwd = world.dir.to_string_lossy().into_owned();
        assert_eq!(world.host.instruction_notes(&mine, &cwd, true, Some("compact")), "");
        assert!(notes(&world, &mine).contains("The client's shop."));
    }

    /// What a session saves to the workspace reaches every other session in it as a note at its
    /// next turn, and not the one that saved it: that one knows.
    #[test]
    fn a_workspace_order_a_session_saved_reaches_the_others_as_a_note() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let (writer, other, mine, kid) = (
            begun(&world, &ws, "bot", "Writer"),
            begun(&world, &ws, "bot", "Other"),
            begun(&world, &ws, "terminal", "Mine"),
            begun(&world, &ws, "child", "Kid"),
        );
        let order = "Never push to the remote without asking me first.";
        let change = crate::rules::Change::Add { body: order.into(), origin: crate::rules::Origin::User };
        let done = crate::workspace_edit::write_rule(store, world.host.transcripts(), &writer.id, &ws, change).expect("saved");
        assert_eq!(done.answer, "added w1 to the workspace's rules");
        assert_eq!(notes(&world, &writer), "", "it wrote it, it knows");
        for session in [&other, &mine, &kid] {
            let told = notes(&world, session);
            assert!(
                told.starts_with("<workspace_update>\n") && told.contains(&format!("[w1] {order}")),
                "{}: {told}",
                session.name
            );
            assert!(told.contains("For everyone who works here"), "{told}");
            assert_eq!(notes(&world, session), "", "told once");
        }
    }

    /// A session of the user's asks for confirmations too, and a command is the whole message: how
    /// the change ended waits for the next turn, instead of being put in front of the command.
    #[test]
    fn a_command_turn_does_not_carry_how_a_change_ended() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let mine = begun(&world, &ws, "terminal", "Mine");
        // One that asks before it acts: with full autonomy nothing waits.
        let me = crate::session::get(store, mine.id.clone()).unwrap().unwrap();
        crate::session::update(store, me.id, me.name, me.provider, me.model, me.description, me.notifications, "auto".into())
            .unwrap();
        let mine = crate::session::get(store, mine.id.clone()).unwrap().unwrap();
        let caller = crate::caller::Caller::from_session(mine.clone());
        let proposal = crate::confirmations::Proposal::WorkspaceRuleAdd { body: "Commits in English.".into() };
        let crate::confirmations::Asked::Pending(id) =
            crate::confirmations::ask(store, world.host.transcripts(), &caller, proposal).expect("ask")
        else {
            panic!("it applied")
        };
        crate::confirmations::answer(store, world.host.transcripts(), &id, true).expect("answer");
        let row = crate::session::get(store, mine.id.clone()).unwrap().unwrap();
        let cwd = world.dir.to_string_lossy().into_owned();

        let command = world.host.prompt_turn(&row, &cwd, true, Some("compact"));
        assert!(command.outcomes.is_none() && command.outcome_ids.is_empty() && command.ahead_of_message().is_none());
        assert_eq!(crate::confirmations::untold(store, &mine.id).len(), 1, "still untold");
        // The next turn that is a message brings it, in front of the text.
        let next = world.host.prompt_turn(&row, &cwd, true, None);
        assert_eq!(next.outcome_ids, [id]);
        let ahead = next.ahead_of_message().expect("told");
        assert!(ahead.contains("kind=\"workspace_rules\" outcome=\"applied\"") && ahead.contains("saved as w1"), "{ahead}");
    }

    /// A turn that starts a new conversation is handed a prompt that is up to
    /// date, and no notes.
    #[test]
    fn a_new_conversation_gets_the_prompt_up_to_date_and_no_notes() {
        let world = world();
        let ws = workspace(&world);
        let bot = begun(&world, &ws, "bot", "Coder");
        add_rule(&world, &bot, "Never push.");
        let cwd = world.dir.to_string_lossy().into_owned();
        let session = crate::session::get(world.host.test_store(), bot.id.clone()).unwrap().unwrap();
        assert_eq!(world.host.instruction_notes(&session, &cwd, false, None), "");
        let told = world.host.system_prompt(&session, Harness::Mcp, false, &cwd).expect("a prompt");
        assert!(told.contains("m1 (user) Never push."), "{told}");
        assert_eq!(notes(&world, &bot), "", "it was written with the rule in it");
    }

    #[test]
    fn the_saved_prompt_is_reused_until_the_conversation_is_another() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        let cwd = world.dir.to_string_lossy().into_owned();
        let first = world.host.system_prompt(&bot, Harness::Mcp, false, &cwd).expect("a prompt");
        assert!(first.contains("None yet."), "{first}");
        add_rule(&world, &bot, "Never push.");
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        assert_eq!(
            world.host.system_prompt(&bot, Harness::Mcp, false, &cwd).as_deref(),
            Some(first.as_str()),
            "a relaunch gets the same text"
        );
        // The harness does not matter to a conversation that has its text.
        assert_eq!(world.host.system_prompt(&bot, Harness::Opencode, false, &cwd).as_deref(), Some(first.as_str()));

        // The provider changed (the id is let go with SQL, not by the episode's cut):
        // the text was written for another conversation, so a new one is written.
        crate::session::clear_provider_session(store, &bot.id).unwrap();
        let session = crate::session::get(store, bot.id.clone()).unwrap().unwrap();
        let fresh = world.host.system_prompt(&session, Harness::Mcp, false, &cwd).expect("a prompt");
        assert!(fresh.contains("m1 (user) Never push.") && fresh.contains("The client's shop."), "{fresh}");
        assert!(crate::prompt_state::get(store, &bot.id).expect("row").conversation.is_none());
    }

    /// The user moves a session to another provider: its conversation is not the
    /// one the saved prompt was written for, so the next turn writes it again,
    /// with what the user wrote since.
    #[test]
    fn a_session_moved_to_another_provider_gets_a_new_prompt() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let mine = begun(&world, &ws, "terminal", "Mine");
        let cwd = world.dir.to_string_lossy().into_owned();
        let first = world.host.system_prompt(&mine, Harness::Mcp, false, &cwd).expect("a prompt");
        assert!(!first.contains("<workspace name="), "the workspace says nothing yet: {first}");
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        assert_eq!(
            world.host.system_prompt(&mine, Harness::Mcp, false, &cwd),
            Some(first),
            "the saved one is kept for its conversation"
        );
        crate::session::update(
            store,
            mine.id.clone(),
            "Mine".into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            false,
            "full".into(),
        )
        .expect("update");
        let moved = crate::session::get(store, mine.id.clone()).unwrap().unwrap();
        assert_eq!(moved.provider_session_id, None);
        // The turn that follows: nothing to carry on, a fresh prompt, no note.
        assert_eq!(world.host.instruction_notes(&moved, &cwd, true, None), "");
        let told = world.host.system_prompt(&moved, Harness::Opencode, false, &cwd).expect("a prompt");
        assert!(told.contains("The client's shop."), "{told}");
    }

    /// A session of the user's from before its prompt said how Crew works carries on with it, once, where the CLI
    /// is handed the prompt again; one that read its prompt as it began keeps what it has, and the notes with it.
    #[test]
    fn a_session_from_before_is_told_how_crew_works_when_its_cli_can_hear_it() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let cwd = world.dir.to_string_lossy().into_owned();
        for (provider, hears) in [("claude", true), ("codex", true), ("opencode", false), ("grok", false)] {
            let mut mine = begun(&world, &ws, "terminal", provider);
            mine.provider = provider.into();
            let mut old = crate::prompt_state::get(store, &mine.id).expect("row");
            old.text = String::new();
            crate::prompt_state::put(store, &mine.id, &old);
            let told = world.host.system_prompt(&mine, Harness::Mcp, true, &cwd);
            assert_eq!(told.as_deref().is_some_and(|text| text.starts_with("<session>")), hears, "{provider}: {told:?}");
            assert_eq!(world.host.system_prompt(&mine, Harness::Mcp, true, &cwd), told, "{provider}: written once");
            let kept = crate::prompt_state::get(store, &mine.id).expect("row");
            assert_eq!(kept.conversation, old.conversation, "{provider}: it is the same conversation");
            // Claude goes on sending the text the conversation began with: it is told the new one, once.
            assert_eq!(kept.seen.untold, provider == "claude", "{provider}");
            mine = crate::session::get(store, mine.id.clone()).unwrap().unwrap();
            mine.provider = provider.into();
            let note = world.host.instruction_notes(&mine, &cwd, true, None);
            assert_eq!(note.starts_with("<instructions_update>\n") && note.contains("<session>"), provider == "claude", "{note}");
            world.host.seal_notes(&mine.id);
            assert_eq!(world.host.instruction_notes(&mine, &cwd, true, None), "", "{provider}: told once");
            // A compaction has the CLI send the new text: nothing to say again.
            crate::prompt_state::resend(store, &mine.id);
            assert_eq!(world.host.instruction_notes(&mine, &cwd, true, None), "", "{provider}");
        }
        // A bot's is not touched by this: its episode is what cuts it.
        let bot = begun(&world, &ws, "bot", "Lead");
        let mut old = crate::prompt_state::get(store, &bot.id).expect("row");
        old.text = "an old prompt".into();
        crate::prompt_state::put(store, &bot.id, &old);
        assert_eq!(world.host.system_prompt(&bot, Harness::Mcp, true, &cwd).as_deref(), Some("an old prompt"));
    }

    /// A compaction summarises the conversation, and the notes with it; the
    /// CLI moving to a new conversation under the same prompt has none of them.
    /// Both are told again what changed since the text.
    #[test]
    fn a_compaction_and_a_clear_say_the_notes_again() {
        let world = world();
        let ws = workspace(&world);
        let mine = begun(&world, &ws, "terminal", "Mine");
        let hub = world.host.transcripts();
        let before = crate::prompt_state::get(world.host.test_store(), &mine.id).expect("row").text;
        crate::workspace::set_description(world.host.test_store(), &ws, "The client's shop.").unwrap();
        let told = notes(&world, &mine);
        assert!(told.contains("The client's shop."));
        assert_eq!(notes(&world, &mine), "");

        hub.apply(
            &mine.id,
            HarnessEvent::SessionNote { message: crate::prompt_state::COMPACTED.into(), kind: Some(NoteKind::Note) },
        );
        assert_eq!(notes(&world, &mine), told, "after a compaction");
        assert_eq!(notes(&world, &mine), "");

        hub.apply(&mine.id, HarnessEvent::SessionProviderBound { provider_session_id: "after-clear".into() });
        assert_eq!(notes(&world, &mine), told, "after a /clear");
        let row = crate::prompt_state::get(world.host.test_store(), &mine.id).expect("row");
        assert_eq!(
            (row.text, row.conversation.as_deref()),
            (before, Some("after-clear")),
            "the text stays, the conversation moves"
        );
    }

    /// The notes a session was handed are what it knows only once the provider read them: a
    /// turn that failed or was stopped first brings them again with the next.
    #[test]
    fn notes_a_turn_never_handed_over_come_again_with_the_next() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        let session = || crate::session::get(store, bot.id.clone()).unwrap().unwrap();
        let cwd = world.dir.to_string_lossy().into_owned();
        let ask = || world.host.instruction_notes(&session(), &cwd, true, None);
        add_rule(&world, &bot, "Never push.");

        let told = ask();
        assert!(told.contains("Added m1 (user) Never push."), "{told}");
        world.host.settle_handoffs(&bot.id, &TurnOutcome::Failed("no login".into()));
        assert_eq!(ask(), told, "a failed turn handed over nothing");
        world.host.settle_handoffs(&bot.id, &TurnOutcome::Stopped);
        assert_eq!(ask(), told, "nor did one stopped while its process was relaunched");
        // The provider read it.
        world.host.confirm_carried(&bot.id);
        assert_eq!(ask(), "");
        // A turn that completed without saying so did hand it over.
        add_rule(&world, &bot, "Run the tests.");
        let told = ask();
        assert!(told.contains("Added m2") && !told.contains("m1"), "{told}");
        world.host.settle_handoffs(&bot.id, &TurnOutcome::Completed);
        assert_eq!(ask(), "");

        // What the bot changed itself in the meantime is not undone by the seal.
        add_rule(&world, &bot, "Keep it short.");
        let told = ask();
        assert!(told.contains("m3"), "{told}");
        crate::prompt_state::absorb_description(store, &bot.id, "You ship.");
        world.host.confirm_carried(&bot.id);
        let seen = crate::prompt_state::get(store, &bot.id).expect("row").seen;
        assert_eq!(seen.description, crate::prompts::description_digest("You ship."));
    }

    /// Claude's `/clear` says the new conversation's id only with the next turn's init, after
    /// that turn's notes were built: the command itself says the notes are gone.
    #[test]
    fn a_clear_says_the_notes_again_in_the_turn_after_it_in_the_order_it_happens() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let mine = begun(&world, &ws, "terminal", "Mine");
        let cwd = world.dir.to_string_lossy().into_owned();
        let session = || crate::session::get(store, mine.id.clone()).unwrap().unwrap();
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        let told = notes(&world, &mine);
        assert!(told.contains("The client's shop."));

        // The `/clear` itself: a command, no notes of its own.
        assert_eq!(world.host.instruction_notes(&session(), &cwd, true, Some("clear")), "");
        // The next turn is built before the CLI says its new id, which comes with its init, before
        // the CLI echoes the message.
        assert_eq!(world.host.instruction_notes(&session(), &cwd, true, None), told, "the turn after /clear");
        world
            .host
            .transcripts()
            .apply(&mine.id, HarnessEvent::SessionProviderBound { provider_session_id: "after-clear".into() });
        world.host.confirm_carried(&mine.id);
        assert_eq!(notes(&world, &mine), "", "and the id that follows does not say it twice");
    }

    /// A conversation that was never bound has not read the text it was written for.
    #[test]
    fn a_session_whose_first_turn_never_bound_a_conversation_is_written_a_prompt_again() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let kid =
            crate::session::create_child(store, ws.clone(), "Kid".into(), "claude".into(), "m".into(), "full".into(), None, None)
                .expect("child");
        let cwd = world.dir.to_string_lossy().into_owned();
        assert_eq!(world.host.instruction_notes(&kid, &cwd, true, None), "");
        let before = crate::prompt_state::get(store, &kid.id).expect("row");
        // The first turn failed before anything bound; the user writes about the workspace.
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        assert_eq!(world.host.instruction_notes(&kid, &cwd, true, None), "", "no note on a conversation that has nothing");
        let after = crate::prompt_state::get(store, &kid.id).expect("row");
        assert_ne!(before.base, after.base);
        assert_eq!(after.seen, after.base, "the row says what it was written with");
    }

    fn episode_of(session: &crate::session::Session, cwd: &str, persona: &str) -> crate::bot_episode::Episode {
        crate::bot_episode::Episode {
            session_id: session.id.clone(),
            provider: session.provider.clone(),
            model: session.model.clone(),
            effort: session.effort.clone(),
            cwd: cwd.into(),
            persona: persona.into(),
            started_at: crate::store::now_millis(),
            last_request_at: crate::store::now_millis(),
            context_used: Some(1000),
            context_window: Some(200_000),
            after_cut: None,
            base_read: None,
            cache_ttl_ms: None,
            turns: 1,
            failed: false,
        }
    }

    /// The template is the one thing of the prompt that cuts: Crew's own text,
    /// the harness, the tools.
    #[test]
    fn a_template_change_cuts_once_and_quietly() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        let cwd = world.dir.to_string_lossy().into_owned();
        crate::bot_episode::put(store, &episode_of(&bot, &cwd, "a digest from an older prompt")).unwrap();
        let (session, cut) = world.host.bot_episode_start(bot.clone(), &cwd);
        let cut = cut.expect("a cut");
        assert_eq!(cut, crate::bot_episode::Cut::Template);
        assert_eq!(cut.reason(), "template");
        assert_eq!(cut.note(), Some(("New session: the bot's tools or built-in instructions changed.".into(), NoteKind::Quiet)));
        assert_eq!(session.provider_session_id, None);
        assert!(crate::prompt_state::get(store, &bot.id).is_none(), "the prompt it froze goes with the episode");

        // The same template does not cut: what the user wrote is no part of it.
        let bot = begun(&world, &ws, "bot", "Other");
        let tools = world.host.prompt_tools(&bot, world.host.mcp().is_some());
        let digest = crate::prompts::bot_template(Harness::Mcp, &tools, world.host.bot_folder(&bot).is_some());
        add_rule(&world, &bot, "Never push.");
        crate::bot_episode::put(store, &episode_of(&bot, &cwd, &digest)).unwrap();
        crate::workspace::set_description(store, &ws, "The client's shop.").unwrap();
        let (_, cut) = world.host.bot_episode_start(bot, &cwd);
        // (Lost, not Template: the test has no Claude file to carry on, which is asked after.)
        assert_ne!(cut, Some(crate::bot_episode::Cut::Template), "a new rule and a new description do not cut");
    }

    #[test]
    fn a_model_change_still_cuts_and_drops_what_the_episode_froze() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let bot = begun(&world, &ws, "bot", "Coder");
        let cwd = world.dir.to_string_lossy().into_owned();
        let mut episode = episode_of(&bot, &cwd, "x");
        episode.model = "another".into();
        crate::bot_episode::put(store, &episode).unwrap();
        let (session, cut) = world.host.bot_episode_start(bot.clone(), &cwd);
        assert_eq!(cut, Some(crate::bot_episode::Cut::Model));
        assert_eq!(session.provider_session_id, None);
        assert!(crate::prompt_state::get(store, &bot.id).is_none());
    }

    // The same, through real turns on the fake opencode.

    fn git(world: &World, args: &[&str]) {
        let status = std::process::Command::new("git")
            .args(["-c", "user.email=a@b.c", "-c", "user.name=n"])
            .args(args)
            .current_dir(&world.dir)
            .output()
            .expect("git");
        assert!(status.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&status.stderr));
    }

    /// What the user adds to a bot's memory in the window arrives as a note with only that entry,
    /// without cutting the episode; making a learned entry theirs arrives as an edit (who wrote
    /// it is part of what the bot was told), and what the bot learned itself is not told back.
    #[test]
    fn a_memory_change_arrives_as_a_diff_without_cutting() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let coder = bot(&world, &ws, "Coder");
        let owner = crate::rules::Owner::Bot(&coder.id);
        add_rule(&world, &coder, "Never push to master.");
        turn(&world, &coder, "one");
        // The user adds one in the dialog; the bot learns another with its own tool, which it knows.
        add_rule(&world, &coder, "Spike is yours: create or delete it without asking.");
        let learned = crate::memory::write(
            store,
            world.host.transcripts(),
            &coder.id,
            crate::rules::Change::Add { body: "The staging deploy needs the VPN.".into(), origin: crate::rules::Origin::Learned },
        )
        .expect("learned");
        assert_eq!(learned.answer, "added m3");
        turn(&world, &coder, "two");
        let all = launches(&world);
        assert_eq!(all[0]["session"], all[1]["session"], "the same session: nothing cut it");
        assert_eq!(all[0]["system"], all[1]["system"], "the prompt it began with");
        let prompt = all[1]["prompt"].as_str().unwrap();
        assert!(
            prompt.contains(
                "<memory_update>\nYour memory changed since your instructions were written:\n\
                 Added m2 (user) Spike is yours: create or delete it without asking.\n</memory_update>"
            ),
            "{prompt}"
        );
        assert!(!prompt.contains("Never push to master") && !prompt.contains("staging deploy"), "{prompt}");

        // Keeping the learned one as the user's changes only who wrote it: told as an edit.
        crate::rules::apply(store, owner, vec![crate::rules::Change::Own(3)]).unwrap().unwrap();
        turn(&world, &coder, "three");
        let prompt = launches(&world)[2]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains("Edited m3 (user) The staging deploy needs the VPN."), "{prompt}");
        let episode = crate::bot_episode::get(store, &coder.id).unwrap().expect("an episode");
        assert_eq!(episode.turns, 3);
    }

    /// Its workspace moved to its own folder: a bot's conversation goes on in the folder it began in, and
    /// the next one, cut for any other reason, starts in the workspace's. A routine's starts there at once.
    #[test]
    fn a_bot_moves_to_its_workspace_folder_between_conversations_and_not_during_one() {
        let world = world();
        let store = world.host.test_store();
        let made = crate::workspace::create(store, "Bot moves".into(), world.dir.to_string_lossy().into()).unwrap();
        let old = std::fs::canonicalize(&world.dir).unwrap();
        let coder = bot(&world, &made.id, "Coder");
        let works_in = || {
            let row = session::get(store, coder.id.clone()).unwrap().unwrap();
            std::fs::canonicalize(session::cwd(store, &row).unwrap()).unwrap()
        };
        turn(&world, &coder, "one");
        assert_eq!(crate::placement::start_in_own_folders(store), Ok(1));
        let root = std::fs::canonicalize(&made.root).unwrap();
        assert_eq!(works_in(), old);
        let run = session::create_run(store, &coder, "moved", "routine").unwrap();
        assert_eq!(session::cwd(store, &run).unwrap(), made.root, "a routine's conversation is a new one");

        typed_turn(&world, &coder, "two");
        assert_eq!(works_in(), old, "the conversation goes on where it is");
        session::set_options(store, coder.id.clone(), "another".into(), String::new(), String::new(), "full".into()).unwrap();
        assert_eq!(works_in(), old, "nothing moves before its next turn");
        typed_turn(&world, &coder, "three");
        assert_eq!(works_in(), root);
        typed_turn(&world, &coder, "four");
        let all: Vec<Value> = launches(&world).iter().map(|launch| launch["session"].clone()).collect();
        assert_eq!((&all[0], &all[2]), (&all[1], &all[3]), "{all:?}");
        assert_ne!(all[1], all[2], "{all:?}");
        assert_eq!(crate::bot_episode::get(store, &coder.id).unwrap().unwrap().cwd, made.root);
        let said =
            world.host.transcripts().read(&coder.id, |blocks| blocks.iter().any(|block| block.text.contains("another folder")));
        assert!(!said, "the model is why it started fresh");
    }

    /// The folder it worked in is gone: there is no conversation to go on with there.
    #[test]
    fn a_bot_whose_folder_is_gone_goes_on_in_its_workspace_folder() {
        let world = world();
        let store = world.host.test_store();
        let folder = world.dir.join("gone");
        std::fs::create_dir_all(&folder).unwrap();
        let made = crate::workspace::create(store, "Bot gone".into(), folder.to_string_lossy().into()).unwrap();
        let coder = bot(&world, &made.id, "Coder");
        typed_turn(&world, &coder, "one");
        crate::placement::start_in_own_folders(store).unwrap();
        std::fs::remove_dir_all(&folder).unwrap();
        typed_turn(&world, &coder, "two");
        let row = session::get(store, coder.id.clone()).unwrap().unwrap();
        assert_eq!(session::cwd(store, &row).unwrap(), made.root);
        assert!(!folder.exists());
        assert_eq!(launches(&world).len(), 2);
    }

    #[test]
    fn a_bot_has_answered_only_with_a_reply_the_user_can_read_after_their_message() {
        let user = || crate::blocks::new_block(crew_protocol::BlockRole::User, "hola");
        let reply = |hidden: bool| {
            let mut block = crate::blocks::new_block(crew_protocol::BlockRole::Assistant, "hola!");
            block.hidden = hidden.then_some(true);
            block
        };
        assert!(!has_answered_the_user(&[]));
        // A reply with no message of the user's before it (a routine's) is not an answer to them.
        assert!(!has_answered_the_user(&[reply(false)]));
        assert!(!has_answered_the_user(&[user()]));
        // The first turn failed: an error, no reply.
        assert!(!has_answered_the_user(&[user(), crate::blocks::new_block(crew_protocol::BlockRole::System, "the CLI failed")]));
        assert!(!has_answered_the_user(&[user(), reply(true)]));
        assert!(has_answered_the_user(&[user(), reply(false)]));
    }

    /// A turn the user typed, as the window sends it.
    fn typed_turn(world: &World, session: &crate::session::Session, text: &str) {
        world
            .host
            .start_by_user(TurnStart {
                session_id: session.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: text.into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        settle(world, &session.id);
    }

    /// What the user pasted is read from the workspace's library, by the provider and by the chat, and their own
    /// file from where it is.
    #[test]
    fn a_message_names_a_paste_by_its_place_in_the_library() {
        let world = world();
        let ws = workspace(&world);
        let session = bot(&world, &ws, "Reader");
        let paste = crate::files::write_temp("png", crate::media::TEST_PNG, Some("Menu board.png")).unwrap();
        // The workspace starts in `world.dir`, so the file goes beside it.
        let own = crate::test_dir::root().join(format!("crew-own-{}.csv", uuid::Uuid::new_v4()));
        std::fs::write(&own, "a,b").unwrap();
        let own = own.to_string_lossy().into_owned();
        world
            .host
            .start_by_user(TurnStart {
                session_id: session.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "look".into(),
                files: Some(vec![mailbox::file_at(&paste), mailbox::file_at(&own)]),
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        settle(&world, &session.id);
        let files = world.host.transcripts().read(&session.id, |blocks| blocks[0].files.clone()).expect("files");
        let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
        assert!(paths[0].ends_with("/.crew/library/Menu board.png"), "{paths:?}");
        assert_eq!(paths[1], own);
        let prompt = launches(&world)[0]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains(paths[0]) && prompt.contains(&own) && !prompt.contains(&paste), "{prompt}");
    }

    /// Claude's own way of handing a file over ends in the library too; one that cannot be copied is shown where it is.
    #[test]
    fn what_claude_hands_over_itself_goes_to_the_library() {
        let world = world();
        let ws = workspace(&world);
        let session = bot(&world, &ws, "Sender");
        let made = world.dir.join("handed.pdf");
        std::fs::write(&made, "%PDF").unwrap();
        let shown = |call: &str, path: &str| HarnessEvent::ToolFiles {
            call_id: call.into(),
            files: vec![crate::media::local(path).expect("a path")],
        };
        let made = made.to_string_lossy().into_owned();
        let mut events = vec![shown("c1", &made), shown("c1", "/no/such/file.pdf"), shown("c2", &made)];
        world.host.keep_handed(&session.id, &["c1".to_string()], &mut events);
        let paths: Vec<String> = events
            .iter()
            .map(|event| match event {
                HarnessEvent::ToolFiles { files, .. } => files[0].path.clone(),
                _ => unreachable!(),
            })
            .collect();
        assert!(paths[0].ends_with("/.crew/library/handed.pdf"), "{paths:?}");
        assert_eq!(paths[1..], ["/no/such/file.pdf".to_string(), made], "another call's files are only shown");
    }

    /// A bot the user just made opens its chat: a hidden turn with the app's note, in the variant its description
    /// calls for, and only for a bot nobody has talked to or written to. The greeting does not use up the note that
    /// asks for a description: the user's first message still carries it, once.
    #[test]
    fn a_new_bot_greets_in_a_hidden_turn_and_still_asks_for_its_description_when_answered() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();

        let fresh = bot(&world, &ws, "Fresh");
        world.host.greet(&fresh, None, Some("es-CL")).expect("greet");
        settle(&world, &fresh.id);
        let prompt = launches(&world)[0]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains("<first_message>") && prompt.contains("Nobody has said what you are for yet."), "{prompt}");
        assert!(prompt.contains("Greet them in one line as Fresh") && prompt.contains("`es-CL`"), "{prompt}");
        assert!(!prompt.contains("<first_turn>"), "{prompt}");
        let first = world.host.transcripts().read(&fresh.id, |blocks| blocks[0].clone());
        assert_eq!((first.role, first.hidden), (crew_protocol::BlockRole::User, Some(true)));
        assert!(first.text.starts_with("<first_message>"), "{}", first.text);

        // A bot with a history is not greeted again.
        world.host.greet(&fresh, None, None).expect("nothing to do");
        assert!(!world.host.is_running(&fresh.id));
        assert_eq!(launches(&world).len(), 1);

        typed_turn(&world, &fresh, "para el correo");
        let answered = launches(&world)[1]["prompt"].as_str().unwrap().to_string();
        assert_eq!(answered.matches("<first_turn>").count(), 1, "{answered}");
        typed_turn(&world, &fresh, "gracias");
        assert!(!launches(&world)[2]["prompt"].as_str().unwrap().contains("<first_turn>"));

        // One with a description is not asked what it is for, and hears of the others.
        let described = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "Keeper".into(),
            "opencode".into(),
            "m".into(),
            "You keep the changelog.".into(),
            "full".into(),
        )
        .expect("bot");
        world.host.greet(&described, None, None).expect("greet");
        settle(&world, &described.id);
        let prompt = launches(&world).pop().unwrap()["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains("Your description already says what you are for"), "{prompt}");
        assert!(prompt.contains("<other_bots>\nFresh\n</other_bots>"), "{prompt}");
        assert!(!prompt.contains("<connected_apps>"), "{prompt}");

        // Not a bot, a letter waiting, or a turn already running: no greeting, and no error.
        let before = launches(&world).len();
        let terminal = crate::session::create(
            store,
            ws.clone(),
            "terminal".into(),
            "Shell".into(),
            "opencode".into(),
            "m".into(),
            "".into(),
            "full".into(),
        )
        .expect("session");
        world.host.greet(&terminal, None, None).expect("ignored");
        let written = bot(&world, &ws, "Written");
        mailbox::enqueue(store, &written.id, &mailbox::user(), "hola").expect("letter");
        world.host.greet(&written, None, None).expect("ignored");
        assert!(!world.host.is_running(&terminal.id) && !world.host.is_running(&written.id));
        assert_eq!(world.host.transcripts().len(&written.id), 0);
        assert_eq!(launches(&world).len(), before);
        let busy = bot(&world, &ws, "Busy");
        world.host.running.lock().unwrap().insert(busy.id.clone());
        world.host.greet(&busy, None, None).expect("ignored");
        assert_eq!(world.host.transcripts().len(&busy.id), 0);
        world.host.running.lock().unwrap().remove(&busy.id);
    }

    /// A bot another bot made at the user's request greets past the app's note of who made it, and is told who did;
    /// a chat where anyone said anything is not greeted.
    #[test]
    fn a_bot_made_by_another_greets_past_the_note_of_who_made_it() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let made = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "Keeper".into(),
            "opencode".into(),
            "m".into(),
            "You keep the changelog.".into(),
            "full".into(),
        )
        .expect("bot");
        world.host.transcripts().append_system(&made.id, "Created by Mail", crew_protocol::NoteKind::Note);
        assert!(world.host.greet(&made, Some("Mail"), None).expect("greet"));
        settle(&world, &made.id);
        let prompt = launches(&world)[0]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains("Mail created you just now because the user asked it to"), "{prompt}");
        assert!(prompt.contains("Your description already says what you are for"), "{prompt}");

        let talked = bot(&world, &ws, "Talked");
        world.host.transcripts().append_user(&talked.id, "hola", false, None, None);
        assert!(!world.host.greet(&talked, Some("Mail"), None).expect("ignored"));
        assert_eq!(launches(&world).len(), 1);
    }

    /// A message with it panics when its turn is about to run.
    pub(super) const PROVOKES: &str = "PROVOKE A PANIC";

    #[test]
    fn a_turn_that_fails_while_starting_leaves_the_session_free() {
        let world = world();
        let ws = workspace(&world);
        let bot = bot(&world, &ws, "Falls");
        let send = |text: &str| {
            let turn: TurnStart = serde_json::from_value(json!({ "sessionId": bot.id, "cwd": world.dir, "text": text })).unwrap();
            world.host.start(turn)
        };
        assert_eq!(send(PROVOKES).unwrap_err(), crate::fault::FAILED);
        assert!(!world.host.is_running(&bot.id));
        assert_eq!(session::get(&world.host.store, bot.id.clone()).unwrap().unwrap().status, "idle");
        assert_eq!(crate::store::get(&world.host.store, format!("{TYPED}{}", bot.id)).unwrap(), None);

        send("hola").expect("the next one starts");
        settle(&world, &bot.id);
        assert_eq!(launches(&world).len(), 1);
    }

    /// What the user writes while a bot greets is not steered into the app's turn: it waits, and opens the
    /// first conversation, with the note that asks for a description.
    #[test]
    fn a_message_written_during_the_greeting_waits_and_opens_the_first_conversation() {
        let world = world();
        let ws = workspace(&world);
        // The name is in the note, and the fake takes `SLEEP n` from the message.
        let slow = bot(&world, &ws, "SLEEP 1.5");
        world.host.greet(&slow, None, None).expect("greet");
        for _ in 0..200 {
            if !launches(&world).is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(world.host.is_running(&slow.id));
        let said = world
            .host
            .start_by_user(TurnStart {
                session_id: slow.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "para el correo".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: Some("steer".into()),
                command: None,
                skills: None,
            })
            .expect("sent");
        assert_eq!(said.delivery.as_deref(), Some("queued"), "{said:?}");
        for _ in 0..200 {
            if launches(&world).len() == 2 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        settle(&world, &slow.id);
        let prompt = launches(&world)[1]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains("para el correo"), "{prompt}");
        assert_eq!(prompt.matches("<first_turn>").count(), 1, "{prompt}");
    }

    /// A greeting that fails leaves the chat as empty as it was, except for a lapsed sign-in, which the user can act
    /// on and whose login sends the greeting again.
    #[test]
    fn a_failed_greeting_says_nothing_unless_it_is_a_lapsed_sign_in() {
        let world = world();
        let ws = workspace(&world);
        let note = crate::prompts::first_message("Quiet", None, false, &[], &[], None);
        let failed = |name: &str, message: &str| {
            let row = bot(&world, &ws, name);
            world.host.transcripts().append_user(&row.id, &note, true, None, None);
            world.host.settle_turn(&row, TurnOutcome::Failed(message.into()), false);
            let status = crate::session::get(world.host.test_store(), row.id.clone()).unwrap().unwrap().status;
            (world.host.transcripts().read(&row.id, |blocks| blocks.to_vec()), status)
        };

        let (blocks, status) = failed("Quiet", "the model is overloaded");
        assert_eq!(blocks.len(), 1, "{blocks:?}");
        assert_eq!(status, "idle");

        let (blocks, status) = failed("Out", "Failed to authenticate: OAuth session expired and could not be refreshed");
        assert_eq!(status, "error");
        assert_eq!(blocks.last().unwrap().role, crew_protocol::BlockRole::System, "{blocks:?}");
        let pending = crate::turns::sign_in::pending(&blocks).expect("goes again");
        assert_eq!(pending, crate::turns::sign_in::Pending::Again { text: note.clone(), files: Vec::new(), typed: false });

        // Once the user has written, a failure is theirs to see.
        let row = bot(&world, &ws, "Written");
        world.host.transcripts().append_user(&row.id, &note, true, None, None);
        world.host.transcripts().append_user(&row.id, "hola", false, None, None);
        world.host.settle_turn(&row, TurnOutcome::Failed("boom".into()), false);
        assert_eq!(world.host.transcripts().read(&row.id, |blocks| blocks.last().unwrap().text.clone()), "boom");
    }

    /// Reads a session's row.
    fn row_of(world: &World, id: &str) -> crate::session::Session {
        crate::session::get(world.host.test_store(), id.to_string()).unwrap().unwrap()
    }

    /// Says `text` to `id` and waits for the turn to end.
    fn said(world: &World, id: &str, text: &str) {
        world
            .host
            .start(TurnStart {
                session_id: id.to_string(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: text.into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("started");
        settle(world, id);
    }

    fn five_hours(world: &World, id: &str, resets_at: i64) {
        let line = json!({ "type": "rate_limit_event", "rate_limit_info": {
            "status": "rejected", "resetsAt": resets_at / 1000, "rateLimitType": "five_hour" } });
        world.host.heard_claude_limit(id, line.as_object().unwrap());
    }

    const CUT: &str = "You've hit your 5-hour limit";

    /// The 5-hour limit is a wait, not a failure: letters stay in the box and go with the turn that carries on once
    /// it has reset, which names the subagents that failed meanwhile and leaves them to it.
    #[test]
    fn a_turn_the_five_hour_limit_cut_carries_on_when_it_resets() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let row = bot(&world, &ws, "Night");
        said(&world, &row.id, "work on it");
        let now = crate::store::now_millis();
        let reset = (now / 1000 + 3600) * 1000;
        five_hours(&world, &row.id, reset);
        world.host.finish_turn(row_of(&world, &row.id), TurnOutcome::Failed(CUT.into()), Vec::new());

        let held = row_of(&world, &row.id);
        assert_eq!((held.status.as_str(), held.limit_until), ("idle", Some(reset + 60_000)));
        let last = world.host.transcripts().read(&row.id, |blocks| blocks.last().unwrap().clone());
        assert_eq!((last.text.as_str(), last.kind), ("Reached the plan's 5-hour limit", Some(NoteKind::Note)), "not an error");

        // A subagent of it that the same limit cut, and a letter from someone else.
        let kid = crate::session::create_child(
            store,
            ws.clone(),
            "Scout".into(),
            "opencode".into(),
            "m".into(),
            "full".into(),
            None,
            Some(row.id.clone()),
        )
        .expect("child");
        five_hours(&world, &kid.id, reset);
        world.host.finish_turn(kid.clone(), TurnOutcome::Failed(CUT.into()), Vec::new());
        let failed = row_of(&world, &kid.id);
        assert_eq!(
            (failed.status.as_str(), failed.limit_until),
            ("error", None),
            "a subagent's next turn is its parent's to start"
        );
        let other = bot(&world, &ws, "Other");
        let from = BotRef::bot(&other.id, "Other");
        mailbox::enqueue(store, &row.id, &from, "news for you").expect("letter");
        let before = launches(&world).len();
        assert!(!world.host.deliver_to(&held), "a letter does not start a turn that would meet the limit again");
        world.host.wake_due(reset);
        assert_eq!(launches(&world).len(), before);

        world.host.wake_due(reset + 60_000);
        settle(&world, &row.id);
        let ran = launches(&world);
        assert_eq!(ran.len(), before + 1, "one turn for everything");
        let prompt = ran.last().unwrap()["prompt"].as_str().unwrap().to_string();
        let carry = prompt.find("5-hour limit cut your last turn short").expect("why it woke");
        assert!(carry < prompt.find("news for you").expect("the letter goes with it"), "{prompt}");
        assert!(prompt.contains(&format!("Scout ({})", kid.id)), "{prompt}");
        assert_eq!(row_of(&world, &row.id).limit_until, None);
        assert_eq!(row_of(&world, &kid.id).status, "error", "nobody started the subagent again");
        assert_eq!(mailbox::waiting_count(store, &row.id).unwrap(), 0);
    }

    /// A session woken at the time it asked for reads its own note, once, though it is
    /// paused; one that waits for a limit is not woken.
    #[test]
    fn a_session_wakes_when_it_asked_to() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let row = bot(&world, &ws, "Later");
        said(&world, &row.id, "hello");
        let before = launches(&world).len();
        let wake = crate::wakes::Wake { at: 5_000, note: "look at the build".into() };
        crate::wakes::ask(store, &row.id, &wake).unwrap();
        assert_eq!(row_of(&world, &row.id).wakes_at, Some(5_000));

        crate::session::set_auto_turns(store, &row.id, crate::session::PAUSE_AFTER);
        crate::wakes::set_limit(store, &row.id, 9_000);
        world.host.wake_due(5_000);
        crate::wakes::clear_limit(store, &row.id);
        assert_eq!((launches(&world).len(), row_of(&world, &row.id).wakes_at), (before, Some(5_000)), "held, not lost");

        world.host.wake_due(5_000);
        settle(&world, &row.id);
        let ran = launches(&world);
        assert_eq!(ran.len(), before + 1);
        assert!(ran.last().unwrap()["prompt"].as_str().unwrap().contains("Your note: look at the build"));
        let row = row_of(&world, &row.id);
        assert_eq!((row.wakes_at, row.auto_turns), (None, 0), "what it asked for starts its count over");
        world.host.wake_due(6_000);
        assert_eq!(launches(&world).len(), before + 1);
    }

    /// A plan passing 75% and then 90% is told once each, as the next turn opens; what was spent before the
    /// session was first looked at is not, nor a window of one model alone.
    #[test]
    fn a_session_is_told_as_its_plan_passes_a_level() {
        let world = world();
        let ws = workspace(&world);
        let row = bot(&world, &ws, "Frugal");
        let spent = |general: f64, scoped: f64| {
            let window = |id: &str, used: f64| crew_protocol::UsageWindow {
                id: id.into(),
                label: "Weekly".into(),
                used_percent: used,
                window_minutes: Some(10_080),
                resets_at: Some(crate::store::now_millis() + 86_400_000),
            };
            world.host.usage().record(
                crew_protocol::PlanUsage {
                    provider: "opencode".into(),
                    account: None,
                    plan: None,
                    windows: vec![window("seven_day", general), window("seven_day_opus", scoped)],
                    tokens: None,
                    cost: None,
                    updated_at: crate::store::now_millis(),
                    source: "cli".into(),
                },
                false,
            );
        };
        let opened = |text: &str| {
            said(&world, &row.id, text);
            let prompt = launches(&world).last().unwrap()["prompt"].as_str().unwrap().to_string();
            prompt.contains("<usage_update>").then_some(prompt)
        };
        spent(76.0, 10.0);
        assert_eq!(opened("one"), None, "it was so when the session began");
        spent(80.0, 95.0);
        assert_eq!(opened("two"), None, "no level passed, but one model's");
        spent(91.0, 95.0);
        let told = opened("three").expect("told");
        assert!(told.contains("Your plan's weekly limit is at 91% and resets at "), "{told}");
        assert_eq!(told.matches("limit is at").count(), 1, "{told}");
        assert_eq!(opened("four"), None, "once");
        spent(3.0, 0.0);
        assert_eq!(opened("five"), None, "a new week");
        spent(77.0, 0.0);
        assert!(opened("six").is_some_and(|told| told.contains("77%")));
    }

    /// The weekly limit stops a turn as it always did, a stop drops the wait, and the user's message does not wait.
    #[test]
    fn only_the_five_hour_limit_waits_and_the_user_can_end_the_wait() {
        let world = world();
        let ws = workspace(&world);
        let row = bot(&world, &ws, "Day");
        said(&world, &row.id, "hello");
        let reset = (crate::store::now_millis() / 1000 + 3600) * 1000;
        let cut = || world.host.finish_turn(row_of(&world, &row.id), TurnOutcome::Failed(CUT.into()), Vec::new());

        cut();
        assert_eq!((row_of(&world, &row.id).status.as_str(), row_of(&world, &row.id).limit_until), ("error", None));

        five_hours(&world, &row.id, reset);
        world.host.finish_turn(row_of(&world, &row.id), TurnOutcome::Failed("boom".into()), Vec::new());
        assert_eq!(row_of(&world, &row.id).status, "error", "a failure that is not the limit's");

        cut();
        assert!(row_of(&world, &row.id).limit_until.is_some());
        world.host.stop(&row.id).expect("stopped");
        assert_eq!(row_of(&world, &row.id).limit_until, None);

        cut();
        let before = launches(&world).len();
        said(&world, &row.id, "try anyway");
        assert_eq!((launches(&world).len(), row_of(&world, &row.id).limit_until), (before + 1, None));
    }

    /// A bot with no description, in its first conversation with the user, is asked to write
    /// its own when the exchange is done: in that turn and no other, and not for a bot that
    /// has one, nor for a turn the user is not in.
    #[test]
    fn a_new_bots_first_turn_asks_it_for_its_description() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();

        // A routine's turn is not a conversation with the user: nothing is asked yet.
        let fresh = bot(&world, &ws, "Fresh");
        world
            .host
            .start(TurnStart {
                session_id: fresh.id.clone(),
                cwd: world.dir.to_string_lossy().into_owned(),
                text: "wake up".into(),
                files: None,
                mentions: None,
                hidden: Some(true),
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        settle(&world, &fresh.id);
        assert!(!launches(&world)[0]["prompt"].as_str().unwrap().contains("<first_turn>"));

        typed_turn(&world, &fresh, "hola, ayudame con el changelog");
        let prompt = launches(&world)[1]["prompt"].as_str().unwrap().to_string();
        assert_eq!(prompt.matches("<first_turn>").count(), 1, "{prompt}");
        assert!(prompt.contains("This is your first conversation with the user."), "{prompt}");
        assert!(prompt.contains("`update_description`"), "{prompt}");
        assert!(
            prompt.find("<first_turn>").unwrap() > prompt.find("<turn block=").unwrap(),
            "under the turn's heading: {prompt}"
        );

        // The next turn does not bring it again, and nothing about it is owed as a change.
        typed_turn(&world, &fresh, "gracias");
        assert!(!launches(&world)[2]["prompt"].as_str().unwrap().contains("first_turn"), "{}", launches(&world)[2]["prompt"]);

        // A first turn that failed before it answered does not use the note up: the next one asks.
        let failed = bot(&world, &ws, "Failed");
        world.host.transcripts().append_user(&failed.id, "hola", false, None, None);
        world.host.transcripts().append_system(&failed.id, "The CLI failed to start.", crew_protocol::NoteKind::Error);
        typed_turn(&world, &failed, "otra vez");
        let again = launches(&world).pop().unwrap();
        assert_eq!(again["prompt"].as_str().unwrap().matches("<first_turn>").count(), 1, "{again}");

        // A bot made with a description has nothing to write.
        let described = crate::session::create(
            store,
            ws.clone(),
            "bot".into(),
            "Described".into(),
            "opencode".into(),
            "m".into(),
            "You keep the changelog.".into(),
            "full".into(),
        )
        .expect("bot");
        typed_turn(&world, &described, "hola");
        let last = launches(&world).pop().unwrap();
        assert!(!last["prompt"].as_str().unwrap().contains("first_turn"), "{last}");
    }

    #[test]
    fn a_new_rule_does_not_cut_and_arrives_as_a_note() {
        let world = world();
        let ws = workspace(&world);
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "one");
        add_rule(&world, &coder, "Spike is yours: create or delete it without asking.");
        turn(&world, &coder, "two");
        turn(&world, &coder, "three");
        let all = launches(&world);
        assert_eq!(all.len(), 3);
        assert_eq!(all[0]["session"], all[1]["session"], "the same session");
        assert_eq!(all[0]["system"], all[1]["system"], "the prompt it began with");
        assert_eq!(all[1]["resumed"], json!(true));
        let prompt = all[1]["prompt"].as_str().unwrap();
        assert!(prompt.starts_with("<turn block=\"3\" date=\""), "{prompt}");
        assert!(prompt.contains("\"/>\n\n<memory_update>\n"), "{prompt}");
        assert!(prompt.contains("Added m1 (user) Spike is yours: create or delete it without asking."), "{prompt}");
        assert!(prompt.ends_with("</memory_update>\n\ntwo"), "{prompt}");
        assert!(!all[2]["prompt"].as_str().unwrap().contains("_update"), "told once: {}", all[2]["prompt"]);
        let episode = crate::bot_episode::get(world.host.test_store(), &coder.id).unwrap().expect("an episode");
        assert_eq!(episode.turns, 3);
        assert!(!blocks(&world, &coder.id).iter().any(|block| block.text.starts_with("New session")));
        // What the user wrote in the chat is what the transcript has, without the note.
        let typed: Vec<String> =
            blocks(&world, &coder.id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect();
        assert_eq!(typed, ["one", "two", "three"]);
    }

    /// opencode lost the conversation the saved prompt was written for: the new one
    /// begins with the prompt as it is now, not the old one and a note of the last change.
    #[test]
    fn an_opencode_that_lost_the_conversation_gets_the_prompt_up_to_date() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let coder = bot(&world, &ws, "Coder");
        add_rule(&world, &coder, "Never push.");
        turn(&world, &coder, "one");
        assert!(launches(&world)[0]["system"].as_str().unwrap().contains("m1 (user) Never push."));
        crate::rules::apply(store, crate::rules::Owner::Bot(&coder.id), vec![crate::rules::Change::Remove(1)]).unwrap().unwrap();
        // opencode has no such conversation any more.
        world.host.release(&coder.id);
        crate::session::set_provider_session(store, coder.id.clone(), "ses_gone".into()).unwrap();
        turn(&world, &coder, "two");
        let all = launches(&world);
        let last = all.last().unwrap();
        assert_ne!(last["session"], all[0]["session"], "a new session");
        assert!(!last["system"].as_str().unwrap().contains("Never push."), "the rule is gone: {}", last["system"]);
    }

    #[test]
    fn a_branch_change_and_a_new_day_do_not_cut() {
        let world = world();
        let ws = workspace(&world);
        git(&world, &["init", "-q", "-b", "main"]);
        git(&world, &["commit", "-q", "--allow-empty", "-m", "x"]);
        let coder = bot(&world, &ws, "Coder");
        world.host.override_today("Monday, 30 November 2026");
        turn(&world, &coder, "one");
        git(&world, &["checkout", "-q", "-b", "feature"]);
        world.host.override_today("Tuesday, 1 December 2026");
        turn(&world, &coder, "two");
        let all = launches(&world);
        assert_eq!(all[0]["session"], all[1]["session"], "the same session");
        assert_eq!(all[0]["system"], all[1]["system"]);
        assert!(!all[0]["system"].as_str().unwrap().contains("30 November"), "no date in the prompt");
        assert_eq!(all[0]["prompt"], "<turn block=\"1\" date=\"Monday, 30 November 2026\" branch=\"main\"/>\n\none");
        assert_eq!(all[1]["prompt"], "<turn block=\"3\" date=\"Tuesday, 1 December 2026\" branch=\"feature\"/>\n\ntwo");
    }

    #[test]
    fn a_model_change_cuts_through_a_real_turn_and_starts_with_the_prompt_up_to_date() {
        let world = world();
        let ws = workspace(&world);
        let store = world.host.test_store();
        let coder = bot(&world, &ws, "Coder");
        turn(&world, &coder, "one");
        add_rule(&world, &coder, "Never push.");
        crate::session::update(
            store,
            coder.id.clone(),
            "Coder".into(),
            "opencode".into(),
            "m2".into(),
            "".into(),
            false,
            "full".into(),
        )
        .expect("update");
        turn(&world, &coder, "two");
        let all = launches(&world);
        assert_ne!(all[0]["session"], all[1]["session"], "a new session");
        assert!(all[1]["system"].as_str().unwrap().contains("m1 (user) Never push."), "{}", all[1]["system"]);
        assert!(!all[1]["prompt"].as_str().unwrap().contains("_update"), "{}", all[1]["prompt"]);
        assert!(blocks(&world, &coder.id).iter().any(|block| block.text == "New session: the model changed."));
    }
}

#[cfg(test)]
mod context_tests {
    use super::*;

    fn reading(used: u64, window: Option<u64>, auto_compact_at: Option<u64>) -> ContextReading {
        ContextReading { used, window, auto_compact_at, stale: None }
    }

    #[test]
    fn a_session_without_a_reading_has_no_context() {
        assert_eq!(TurnHost::test_new().context("s1"), None);
    }

    /// A compaction makes what was read stale at once, before the CLI's
    /// answer on another thread corrects it.
    #[test]
    fn a_compaction_marks_the_reading_stale_until_the_cli_answers() {
        let host = TurnHost::test_new();
        let id = a_session(&host);
        host.record_context(&id, reading(90_000, Some(200_000), None));
        host.test_install_claude(&id);
        host.handle_claude_line(&id, r#"{"type":"system","subtype":"compact_boundary"}"#);
        assert_eq!(host.context(&id).map(|r| r.stale), Some(Some(true)));
        assert_eq!(host.context_used(&id), None);
    }

    #[test]
    fn a_reading_without_a_window_keeps_the_last_window_and_compact_point() {
        let host = TurnHost::test_new();
        host.record_context("s1", reading(10, Some(200_000), Some(180_000)));
        let merged = host.record_context("s1", reading(40, None, None));
        assert_eq!(merged, reading(40, Some(200_000), Some(180_000)));
        assert_eq!(host.context("s1"), Some(merged));
    }

    #[test]
    fn a_reading_with_a_window_replaces_the_last_one() {
        let host = TurnHost::test_new();
        host.record_context("s1", reading(10, Some(200_000), Some(180_000)));
        let merged = host.record_context("s1", reading(40, Some(1_000_000), None));
        assert_eq!(merged, reading(40, Some(1_000_000), None));
    }

    fn assistant(id: &str, parent: Option<&str>, input: u64, output: u64) -> String {
        json!({
            "type": "assistant",
            "parent_tool_use_id": parent,
            "message": {
                "id": id,
                "role": "assistant",
                "usage": { "input_tokens": input, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 10, "output_tokens": output },
                "content": [{ "type": "text", "text": "hi" }],
            },
        })
        .to_string()
    }

    /// One reading per model request of the main agent: a frame of a subagent,
    /// the same message said again, and one with no tokens move nothing; and
    /// the readings keep the window that was asked for.
    #[test]
    fn claude_readings_come_once_per_request_from_the_main_agent() {
        let host = TurnHost::test_new();
        let applied = host.test_capture();
        host.test_install_claude("s");
        host.record_context("s", reading(1, Some(200_000), Some(160_000)));
        let used = || {
            applied
                .take()
                .into_iter()
                .filter_map(|event| match event {
                    HarnessEvent::ContextUpdated { used, window, .. } => Some((used, window)),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        host.handle_claude_line("s", &assistant("m1", None, 100, 5));
        host.handle_claude_line("s", &assistant("m1", None, 5000, 50));
        host.handle_claude_line("s", &assistant("sub", Some("toolu_1"), 90_000, 5));
        // The CLI's own notice, which counts no tokens.
        host.handle_claude_line(
            "s",
            &json!({
                "type": "assistant",
                "message": {
                    "id": "none",
                    "usage": { "input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 0 },
                    "content": [{ "type": "text", "text": "No response requested." }],
                },
            })
            .to_string(),
        );
        assert_eq!(used(), vec![(1115, Some(200_000))]);
        host.handle_claude_line("s", &assistant("m2", None, 200, 7));
        assert_eq!(used(), vec![(1217, Some(200_000))]);
        assert_eq!(host.context("s"), Some(reading(1217, Some(200_000), Some(160_000))));
    }

    /// A CLI that does not answer `get_context_usage` still has a window: the
    /// one its `result` names for the model, unless one is known already.
    #[test]
    fn the_window_a_result_names_stands_in_when_the_cli_does_not_answer() {
        let host = TurnHost::test_new();
        host.test_install_claude("s");
        host.handle_claude_line("s", &assistant("m1", None, 100, 5));
        assert_eq!(host.context("s"), Some(reading(1115, None, None)));
        host.handle_claude_line(
            "s",
            &json!({
                "type": "result",
                "subtype": "success",
                "is_error": false,
                "result": "ok",
                "modelUsage": { "claude-opus": { "contextWindow": 1_000_000 }, "claude-haiku": { "contextWindow": 200_000 } },
            })
            .to_string(),
        );
        for _ in 0..200 {
            if host.context("s").is_some_and(|last| last.window.is_some()) {
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(host.context("s"), Some(reading(1115, Some(1_000_000), None)));
    }

    /// A host on the same store, as the next daemon is.
    fn restarted(host: &TurnHost) -> TurnHost {
        let dir = crate::test_dir::short();
        let store = host.test_store().clone();
        let transcripts = crate::transcript::TranscriptHub::new(store.clone());
        let bridge = crate::bridge::Bridge::start(dir).expect("bridge");
        TurnHost::new(crate::agent::AgentHost::new(), store, transcripts, bridge)
    }

    fn a_session(host: &TurnHost) -> String {
        let store = host.test_store();
        let dir = crate::test_dir::root().join(format!("ctx-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).expect("dir");
        let ws = crate::workspace::create(store, "ctx".into(), dir.to_string_lossy().into_owned()).expect("workspace").id;
        crate::session::create(store, ws, "bot".into(), "S".into(), "claude".into(), "".into(), "".into(), "ask".into())
            .expect("session")
            .id
    }

    /// The meter has a reading on a restart, before the CLI says one again,
    /// and the next reading without a window keeps the one that was kept.
    #[test]
    fn a_reading_outlives_the_daemon() {
        let host = TurnHost::test_new();
        let id = a_session(&host);
        host.record_context(&id, reading(10, Some(200_000), Some(160_000)));
        host.record_context(&id, ContextReading { stale: Some(true), ..reading(30, None, None) });
        let next = restarted(&host);
        assert_eq!(next.context(&id), Some(ContextReading { stale: Some(true), ..reading(30, Some(200_000), Some(160_000)) }));
        let applied = next.test_capture();
        next.test_install_claude(&id);
        next.handle_claude_line(&id, &assistant("m1", None, 100, 5));
        assert!(applied.take().iter().any(|event| matches!(
            event,
            HarnessEvent::ContextUpdated {
                used: 1115,
                window: Some(200_000),
                auto_compact_at: Some(160_000),
                stale: None,
                reset: None
            }
        )));
        assert_eq!(restarted(&next).context(&id), Some(reading(1115, Some(200_000), Some(160_000))));
    }

    #[test]
    fn a_forgotten_reading_stays_forgotten_and_goes_with_its_session() {
        let host = TurnHost::test_new();
        let id = a_session(&host);
        host.record_context(&id, reading(10, Some(200_000), None));
        host.forget_context(&id);
        assert_eq!(host.context(&id), None);
        assert_eq!(restarted(&host).context(&id), None);
        host.record_context(&id, reading(20, Some(200_000), None));
        crate::session::delete(host.test_store(), id.clone()).expect("delete");
        assert_eq!(restarted(&host).context(&id), None);
    }

    #[test]
    fn the_windows_hear_that_a_reading_no_longer_stands() {
        let host = TurnHost::test_new();
        let id = a_session(&host);
        let heard = Arc::new(Applied::default());
        host.transcripts().set_events(heard.clone());
        let said = || {
            heard
                .take()
                .into_iter()
                .filter_map(|event| match event {
                    HarnessEvent::ContextUpdated { used, window, reset, .. } => Some((used, window, reset)),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        // Nothing held, nothing to say.
        host.model_changed(&id);
        host.forget_context(&id);
        assert_eq!(said(), []);
        host.record_context(&id, reading(40_000, Some(1_000_000), Some(800_000)));
        host.model_changed(&id);
        assert_eq!(said(), [(40_000, None, Some(true))]);
        assert_eq!(host.context(&id), Some(reading(40_000, None, None)));
        host.forget_context(&id);
        assert_eq!(said(), [(0, None, Some(true))]);
        assert_eq!(host.context(&id), None);
    }

    #[test]
    fn each_session_keeps_its_own_reading() {
        let host = TurnHost::test_new();
        host.record_context("s1", reading(10, Some(200_000), None));
        host.record_context("s2", reading(20, None, None));
        assert_eq!(host.context("s1"), Some(reading(10, Some(200_000), None)));
        assert_eq!(host.context("s2"), Some(reading(20, None, None)));
    }
}

/// The servers of a spawn that are Crew's, never the CLI's: its own and the
/// connectors'. Off in Crew never leaves one of them out.
pub(crate) fn kept_servers(connectors: &[crate::providers::McpServerSpec]) -> Vec<String> {
    std::iter::once("crew".to_string()).chain(connectors.iter().map(|server| server.name.clone())).collect()
}

#[cfg(test)]
mod plan_tests {
    use super::*;

    fn launch() -> Launch {
        Launch {
            model: Some("sonnet".into()),
            effort: Some("medium".into()),
            service_tier: None,
            autonomy: Autonomy::Auto,
            cwd: "/w".into(),
            off: Vec::new(),
            folders: Vec::new(),
            connectors: Vec::new(),
            mcp_config: String::new(),
        }
    }

    /// A kept Codex process is told only what moved: nothing when nothing
    /// did, and access as its three fields together, so a turn that kept the
    /// autonomy never resets what the user's config says of the sandbox.
    #[test]
    fn a_kept_codex_process_is_told_only_what_moved() {
        assert!(launch().turn_overrides_since(&launch()).is_empty());
        let moved = Launch { model: Some("opus".into()), autonomy: Autonomy::Full, ..launch() };
        let mut keys: Vec<String> = moved.turn_overrides_since(&launch()).keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["approvalPolicy", "approvalsReviewer", "model", "sandboxPolicy"]);
    }

    fn plan(change: impl FnOnce(&mut Launch), fast_allowed: bool) -> Plan {
        let mut new = launch();
        change(&mut new);
        claude_plan(&launch(), &new, fast_allowed)
    }

    #[test]
    fn settings_that_did_not_move_need_nothing() {
        assert_eq!(plan(|_| {}, true), Plan::Changes(vec![]));
    }

    #[test]
    fn a_model_and_an_effort_change_in_place_in_that_order() {
        let plan = plan(
            |new| {
                new.model = Some("opus".into());
                new.effort = Some("max".into());
            },
            true,
        );
        assert_eq!(plan, Plan::Changes(vec![Change::Model("opus".into()), Change::Effort("max".into())]));
        let Plan::Changes(changes) = plan else { unreachable!() };
        let requests: Vec<Value> = changes.iter().filter_map(Change::request).collect();
        assert_eq!(
            requests,
            [
                json!({ "subtype": "set_model", "model": "opus" }),
                json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": "max" } }),
            ]
        );
    }

    #[test]
    fn a_first_model_or_effort_is_set_in_place() {
        let mut old = launch();
        old.model = None;
        old.effort = None;
        assert_eq!(
            claude_plan(&old, &launch(), true),
            Plan::Changes(vec![Change::Model("sonnet".into()), Change::Effort("medium".into())])
        );
    }

    #[test]
    fn what_only_a_launch_sets_is_a_relaunch() {
        assert_eq!(plan(|new| new.cwd = "/other".into(), true), Plan::Relaunch);
        assert_eq!(plan(|new| new.model = None, true), Plan::Relaunch);
        assert_eq!(plan(|new| new.effort = None, true), Plan::Relaunch);
        assert_eq!(plan(|new| new.autonomy = Autonomy::Full, true), Plan::Relaunch);
        let mut old = launch();
        old.autonomy = Autonomy::Full;
        assert_eq!(claude_plan(&old, &launch(), true), Plan::Relaunch);
        // Even with the rest changing in place.
        assert_eq!(
            plan(
                |new| {
                    new.model = Some("opus".into());
                    new.cwd = "/other".into();
                },
                true
            ),
            Plan::Relaunch
        );
    }

    #[test]
    fn fast_is_asked_for_only_where_the_account_may_use_it() {
        let fast = |new: &mut Launch| new.service_tier = Some("fast".into());
        let on = Change::Tier { tier: Some("fast".into()), fast: Some(true) };
        assert_eq!(plan(fast, true), Plan::Changes(vec![on.clone()]));
        assert_eq!(on.request(), Some(json!({ "subtype": "apply_flag_settings", "settings": { "fastMode": true } })));
        // Hidden: a tier carried over from another provider says nothing, as at launch.
        let hidden = Change::Tier { tier: Some("fast".into()), fast: None };
        assert_eq!(plan(fast, false), Plan::Changes(vec![hidden.clone()]));
        assert_eq!(hidden.request(), None);
    }

    #[test]
    fn fast_is_turned_off_when_the_tier_leaves_it() {
        let mut old = launch();
        old.service_tier = Some("fast".into());
        for allowed in [true, false] {
            let Plan::Changes(changes) = claude_plan(&old, &launch(), allowed) else { panic!("relaunch") };
            assert_eq!(
                changes[0].request(),
                Some(json!({ "subtype": "apply_flag_settings", "settings": { "fastMode": false } })),
                "{allowed}"
            );
        }
    }

    #[test]
    fn a_change_is_recorded_as_what_the_process_runs_on() {
        let mut applied = launch();
        Change::Model("opus".into()).record(&mut applied);
        Change::Effort("high".into()).record(&mut applied);
        Change::Tier { tier: Some("fast".into()), fast: Some(true) }.record(&mut applied);
        Change::McpConfig("moved".into()).record(&mut applied);
        assert_eq!(
            applied,
            Launch {
                model: Some("opus".into()),
                effort: Some("high".into()),
                service_tier: Some("fast".into()),
                autonomy: Autonomy::Auto,
                cwd: "/w".into(),
                off: Vec::new(),
                folders: Vec::new(),
                connectors: Vec::new(),
                mcp_config: "moved".into(),
            }
        );
    }

    /// The user's servers moving in the CLI's config is a `reload_plugins` to a
    /// kept Claude, never a launch: a launch ends what it runs in the
    /// background. It rides with the other changes of the same message.
    #[test]
    fn a_server_moving_in_the_config_is_read_in_place_by_claude() {
        assert_eq!(plan(|new| new.mcp_config = "moved".into(), true), Plan::Changes(vec![Change::McpConfig("moved".into())]));
        assert_eq!(
            plan(
                |new| {
                    new.mcp_config = "moved".into();
                    new.model = Some("opus".into());
                },
                true
            ),
            Plan::Changes(vec![Change::Model("opus".into()), Change::McpConfig("moved".into())])
        );
        assert_eq!(Change::McpConfig("moved".into()).request(), Some(json!({ "subtype": "reload_plugins" })));
        assert_eq!(plan(|_| {}, true), Plan::Changes(Vec::new()));
    }

    /// A server turned off in Crew, or back on, is a launch flag to Claude:
    /// its kept process is launched again on the same conversation.
    #[test]
    fn what_is_off_in_crew_changing_launches_claude_again() {
        let off = Launch { off: vec!["context7".into()], ..launch() };
        assert_eq!(claude_plan(&launch(), &off, true), Plan::Relaunch);
        assert_eq!(claude_plan(&off, &launch(), true), Plan::Relaunch);
        assert_eq!(claude_plan(&off, &off, true), Plan::Changes(Vec::new()));
    }

    /// A connector bound or unbound reaches a kept Claude process in place,
    /// as one `mcp_set_servers`, and nothing else moves.
    #[test]
    fn a_binding_change_reaches_a_kept_claude_in_place() {
        let bound = Launch { connectors: vec!["notion".into()], ..launch() };
        assert_eq!(claude_plan(&launch(), &bound, true), Plan::Changes(vec![Change::Connectors(vec!["notion".into()])]));
        assert_eq!(claude_plan(&bound, &launch(), true), Plan::Changes(vec![Change::Connectors(Vec::new())]));
        assert_eq!(claude_plan(&bound, &bound, true), Plan::Changes(Vec::new()));
        let mut applied = launch();
        Change::Connectors(vec!["notion".into()]).record(&mut applied);
        assert_eq!(applied, bound);
    }

    #[test]
    fn codex_lets_a_process_go_only_for_a_setting_taken_back() {
        let mut new = launch();
        new.model = Some("other".into());
        new.autonomy = Autonomy::Full;
        new.cwd = "/other".into();
        assert!(!new.clears_a_setting_of(&launch()));
        let mut cleared = launch();
        cleared.effort = None;
        assert!(cleared.clears_a_setting_of(&launch()));
        // A setting that was never set is not taken back.
        assert!(!launch().clears_a_setting_of(&cleared));
    }
}

#[cfg(test)]
mod background_stop_tests {
    use super::*;
    use crew_protocol::{BackgroundCommand, BackgroundKind, BackgroundState};

    fn entry(id: &str, kind: BackgroundKind, stoppable: Option<bool>, note: Option<&str>) -> BackgroundCommand {
        BackgroundCommand {
            id: id.into(),
            command: "Review the diff".into(),
            description: None,
            kind,
            started_at: 1,
            state: BackgroundState::Running,
            exit_code: None,
            ended_at: None,
            tool_call_id: None,
            tokens: None,
            window: None,
            stoppable,
            stop_note: note.map(str::to_string),
            activity: None,
            model: None,
            effort: None,
            foreground: None,
            thread_id: None,
        }
    }

    fn host_with(install: impl Fn(&TurnHost, &str), rows: Vec<BackgroundCommand>) -> TurnHost {
        let host = TurnHost::test_new();
        install(&host, "s1");
        host.background.touch("s1", |board| board.launch(0));
        for row in rows {
            host.background.touch("s1", |board| board.test_entry(row));
        }
        host
    }

    /// An entry that says it cannot be stopped alone is not handed to the
    /// provider, which would stop what the row does not name (a subagent that
    /// stops only with its turn) or fail with a message of its own.
    #[test]
    fn an_entry_that_cannot_be_stopped_alone_says_why_and_asks_no_provider() {
        let rows = vec![
            entry("a1", BackgroundKind::Subagent, Some(false), Some("stops with the turn")),
            entry("a2", BackgroundKind::Subagent, Some(false), None),
        ];
        for install in [TurnHost::test_install_claude, TurnHost::test_install_codex] {
            let host = host_with(install, rows.clone());
            assert_eq!(host.background_stop("s1", "a1"), Err("It cannot be stopped on its own: it stops with the turn.".into()));
            assert_eq!(host.background_stop("s1", "a2"), Err("It cannot be stopped on its own.".into()));
            assert_eq!(host.background_stop("s1", "nope"), Err("No such background command.".into()));
            let list = host.background_list("s1");
            assert!(list.commands.iter().all(|row| row.state == BackgroundState::Running), "{list:?}");
        }
    }

    /// A terminal Codex named no process for cannot be terminated, and says so
    /// before it asks the app server.
    #[test]
    fn a_codex_terminal_without_a_process_errors_clearly() {
        let host = host_with(TurnHost::test_install_codex, vec![entry("t1", BackgroundKind::Shell, Some(true), None)]);
        assert_eq!(host.background_stop("s1", "t1"), Err("Codex named no process for it.".into()));
    }

    /// Whatever has ended needs no stop, and what ran in a CLI that is gone
    /// went with it.
    #[test]
    fn an_ended_entry_needs_no_stop_and_one_without_its_cli_cannot_have_one() {
        let host = host_with(TurnHost::test_install_claude, vec![entry("a1", BackgroundKind::Subagent, Some(true), None)]);
        host.background.touch("s1", |board| board.settle("a1", BackgroundState::Completed, None, 5));
        assert_eq!(host.background_stop("s1", "a1"), Ok(()));
        host.background.touch("s1", |board| board.test_entry(entry("a2", BackgroundKind::Subagent, Some(true), None)));
        host.background.touch("s1", |board| board.end(9, "its CLI exited"));
        assert_eq!(host.background_stop("s1", "a2"), Ok(()), "ended with its CLI, so there is nothing to stop");
    }
}
