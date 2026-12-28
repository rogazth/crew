use crew_protocol::NoteKind;
use std::sync::{Arc, RwLock};

use serde_json::{json, Value};

use crate::caller::{Caller, CallerKind};
use crate::routine::{self, Routine};
use crate::schedule::{describe_schedule, local_time, parse_schedule, schedule_help, validate_schedule, Schedule};
use crate::session::{self, Session};
use crate::store::{now_millis, Store};
use crate::transcript::TranscriptHub;

const PROVIDERS: &[(&str, &[&str])] = &[
    (
        "claude",
        &[
            "claude-fable-5-2",
            "claude-fable-5-1",
            "claude-opus-5-5",
            "claude-sonnet-5-5",
            "claude-haiku-5-5",
            "claude-opus-5",
            "claude-sonnet-5",
            "claude-fable-5",
            "claude-opus-4-8",
            "claude-opus-4-7",
            "claude-opus-4-6",
            "claude-opus-4-5",
            "claude-sonnet-4-6",
            "claude-sonnet-4-5",
        ],
    ),
    ("codex", &["gpt-6-astra", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"]),
    (
        "opencode",
        &[
            "opencode/flint-40b-free",
            "opencode/minimax-m3.1-flash-free",
            "opencode/nemotron-3.5-super-vl-free",
            "opencode/beam-free",
            "opencode/longcat-2.5-preview-free",
            "opencode/mimo-v2.6-flash-free",
            "opencode/deepseek-v4.1-flash-free",
            "opencode/glm-5.3-flash-free",
            "opencode/nemotron-3.5-lightning-free",
            "opencode/nemotron-3-ultra-free",
            "opencode/big-pickle",
        ],
    ),
    ("grok", &[]),
];

/// The model a session runs when none was picked and the CLI's own selection
/// cannot be read. Codex, opencode and Grok otherwise use that
/// selection (`unnamed_model`). Mirrors `defaultModel` in `src/lib/providers.ts`.
pub fn default_model(provider: &str) -> &'static str {
    match provider {
        "claude" => "claude-opus-5-5",
        _ => PROVIDERS.iter().find(|(name, _)| *name == provider).and_then(|(_, models)| models.first().copied()).unwrap_or(""),
    }
}

/// The effort a session thinks at when none was picked; empty for a CLI that
/// takes none. Mirrors `defaultEffort` in `src/lib/providers.ts`.
pub fn default_effort(provider: &str) -> &'static str {
    match provider {
        "claude" => "high",
        "codex" => "medium",
        _ => "",
    }
}

/// The `effort` argument of every tool that starts a session or a bot.
pub fn effort_property() -> Value {
    json!({
        "type": "string",
        "description": "Required. How hard it thinks, chosen for the job; nothing defaults it. list_models says which levels each provider takes."
    })
}

/// The `model` argument of every tool that starts a session or a bot. Never
/// the caller's by default: a session or a bot spends the account's quota, so
/// its model is chosen for its job.
pub fn model_property() -> Value {
    json!({
        "type": "string",
        "description": "Required. A lighter model for lookups, tests and screenshots, a stronger one for hard work; nothing defaults it. \
             A model belongs to one provider and each spells it differently, so pass the provider too. list_models has the ids."
    })
}

/// What a call that names no model is told.
pub fn model_required() -> String {
    format!("model is required: choose one for the job, not your own by habit. What there is:\n{}", model_sheet())
}

/// For tests: the model and effort a call would have to name, filled in where
/// it names none, so a test about something else need not say them.
#[cfg(test)]
pub fn with_effort(caller: &Caller, name: &str, mut args: Value) -> Value {
    fn fill(caller: &Caller, entry: &mut Value) {
        let Some(map) = entry.as_object_mut() else { return };
        let provider = map
            .get("provider")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| caller.session().map(|me| me.provider.clone()))
            .unwrap_or_else(|| "claude".into());
        if !map.contains_key("model") {
            map.insert("model".into(), json!(default_model(&provider)));
        }
        if !map.contains_key("effort") {
            map.insert("effort".into(), json!(if efforts(&provider).is_empty() { "none" } else { "low" }));
        }
    }
    match name {
        "delegate" | "start_session" | "create_bot" => fill(caller, &mut args),
        "start_sessions" => {
            if let Some(entries) = args.get_mut("sessions").and_then(Value::as_array_mut) {
                entries.iter_mut().for_each(|entry| fill(caller, entry));
            }
        }
        _ => {}
    }
    args
}

/// The efforts a provider's CLI takes as a setting of its own. Empty for a CLI
/// whose model ids carry the effort (opencode). Grok's model-by-model
/// list is the CLI's, so this is the widest it offers.
pub fn efforts(provider: &str) -> &'static [&'static str] {
    match provider {
        "claude" => &["low", "medium", "high", "xhigh", "max"],
        "codex" => &["minimal", "low", "medium", "high", "xhigh", "max"],
        "grok" => &["low", "medium", "high", "xhigh"],
        _ => &[],
    }
}

/// The effort a call that starts a session or a bot names. It is required: a
/// default would run a job at an effort nobody chose. A CLI that takes none as
/// a setting (opencode) is told `none`, and the session keeps the
/// effort its model id carries. Returns what the session stores.
pub fn named_effort(provider: &str, args: &Value) -> Result<String, String> {
    let allowed = efforts(provider);
    let hint = if allowed.is_empty() { "none".to_string() } else { allowed.join(", ") };
    let wanted = text(args.get("effort"))
        .ok_or_else(|| format!("effort is required: how hard the {provider} model thinks. One of: {hint}."))?;
    if allowed.is_empty() {
        return if wanted == "none" {
            Ok(String::new())
        } else {
            Err(format!("{provider} has no effort of its own: its model id carries it. Pass effort \"none\", not \"{wanted}\"."))
        };
    }
    if allowed.contains(&wanted.as_str()) {
        Ok(wanted)
    } else {
        Err(format!("effort for {provider} is one of {hint}, not \"{wanted}\"."))
    }
}

/// A session's model when the caller named none. Codex, opencode and Grok
/// use whatever their CLI has selected; the rest use `default_model`.
pub fn unnamed_model(provider: &str) -> String {
    match provider {
        "codex" => crate::provider_session::codex_configured_model(),
        "opencode" => crate::provider_session::opencode_configured_model(),
        "grok" => crate::provider_session::grok_configured_model(),
        _ => default_model(provider).to_string(),
    }
}

/// The effort the environment asks Claude, Codex and Grok sessions to start at
/// when none was picked: `CREW_DEFAULT_EFFORT` in the daemon's environment,
/// which a test run sets to `low` so the sessions it starts stay cheap. Nothing
/// else sets it.
fn effort_from_env(provider: &str, value: Option<String>) -> Option<String> {
    let value = value?.trim().to_string();
    (matches!(provider, "claude" | "codex" | "grok") && !value.is_empty()).then_some(value)
}

/// A session's effort when the caller named none. `CREW_DEFAULT_EFFORT` wins;
/// then Codex's is the one in its config. Grok's stays unset: sending the
/// model's marked effort would clear a higher default the CLI already has.
/// The rest use `default_effort`.
pub fn unnamed_effort(provider: &str) -> String {
    if let Some(effort) = effort_from_env(provider, std::env::var("CREW_DEFAULT_EFFORT").ok()) {
        return effort;
    }
    if provider == "codex" {
        return crate::provider_session::codex_configured_effort();
    }
    if provider == "grok" {
        return String::new();
    }
    default_effort(provider).to_string()
}

/// A session's service tier when the caller named none. Codex's is the one in
/// its config; everyone else has none.
pub fn unnamed_service_tier(provider: &str) -> String {
    if provider == "codex" {
        crate::provider_session::codex_configured_service_tier()
    } else {
        String::new()
    }
}

/// One tool, as `tools/list` describes it.
///
/// Public so a family of tools that lives in its own module — processes, the
/// browser — builds its catalog out of the same thing Crew's own tools are.
pub struct Tool {
    pub name: &'static str,
    pub description: &'static str,
    pub schema: Value,
    /// Who may see it and call it. A tool is not listed or run for a caller
    /// it does not admit.
    pub audience: Audience,
    /// Its `crew <group> <verb>` commands. Usually one; a tool that merges
    /// several verbs (`control_process`'s `action`) has one per verb, each
    /// setting the argument that tells them apart.
    pub cli: Vec<CliVerb>,
}

/// One `crew <group> <verb>` command and the tool call it makes. Declared
/// with the tool, so a tool added, renamed or merged takes its command with
/// it; the CLI builds its tree from these.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CliVerb {
    /// The group, or for a top-level command (an empty `verb`) its name.
    pub group: &'static str,
    pub verb: &'static str,
    /// An argument this verb fixes, e.g. `("action", "start")`: not a flag,
    /// always sent.
    pub sets: Option<(&'static str, &'static str)>,
    /// Schema properties taken by position, in this order.
    pub positional: &'static [&'static str],
    /// The last positional takes every word left, joined with spaces, and
    /// `-` reads it from stdin.
    pub rest: bool,
    /// The other properties it takes as flags; `None` is all of them. For a
    /// merged tool, so `crew tabs click` does not offer `--key`.
    pub flags: Option<&'static [&'static str]>,
    pub aliases: &'static [&'static str],
    pub examples: &'static str,
    /// Its line in the group's list, when the tool's first sentence is not
    /// it: a merged tool's describes every action.
    pub about: &'static str,
}

/// `crew <group> <verb>`, built up with the methods below.
pub const fn cli(group: &'static str, verb: &'static str) -> CliVerb {
    CliVerb { group, verb, sets: None, positional: &[], rest: false, flags: None, aliases: &[], examples: "", about: "" }
}

/// `crew <name>`: a command of its own, in no group (`crew send`,
/// `crew peers`). Its `verb` is empty.
pub const fn top(name: &'static str) -> CliVerb {
    cli(name, "")
}

impl CliVerb {
    pub const fn pos(self, positional: &'static [&'static str]) -> Self {
        Self { positional, ..self }
    }
    pub const fn rest(self, positional: &'static [&'static str]) -> Self {
        Self { positional, rest: true, ..self }
    }
    pub const fn sets(self, name: &'static str, value: &'static str) -> Self {
        Self { sets: Some((name, value)), ..self }
    }
    pub const fn flags(self, flags: &'static [&'static str]) -> Self {
        Self { flags: Some(flags), ..self }
    }
    pub const fn alias(self, aliases: &'static [&'static str]) -> Self {
        Self { aliases, ..self }
    }
    pub const fn eg(self, examples: &'static str) -> Self {
        Self { examples, ..self }
    }
    pub const fn about(self, about: &'static str) -> Self {
        Self { about, ..self }
    }
}

/// Which kinds of caller a tool is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Audience {
    pub bot: bool,
    pub terminal: bool,
    /// A session another caller started. Its work is its parent's: no bots,
    /// no sessions the user sees. It may delegate further, and drive what it
    /// delegated.
    pub child: bool,
    pub user: bool,
    /// What only a routine's run has, besides every tool a bot has: a bot is admitted to a run by `bot`
    /// already, so this is for the tools no one else is shown.
    pub routine: bool,
    /// A tool a bot has and a run does not: the run ends before what it started comes back, or nobody is there
    /// to ask for what it makes.
    pub not_in_run: bool,
}

impl Audience {
    /// Everyone but a routine's run.
    pub const EVERYONE_BUT_RUNS: Self =
        Self { bot: true, terminal: true, child: true, user: true, routine: false, not_in_run: true };
    pub const EVERYONE: Self = Self { bot: true, terminal: true, child: true, user: true, routine: false, not_in_run: false };
    /// Bots and terminal sessions: it needs a session behind the call, and
    /// one that may start work of its own.
    pub const SESSIONS: Self = Self { bot: true, terminal: true, child: false, user: false, routine: false, not_in_run: false };
    /// [`Self::SESSIONS`], but not a routine's run.
    pub const SESSIONS_BUT_RUNS: Self = Self { not_in_run: true, ..Self::SESSIONS };
    /// Bots alone: it needs turns.
    pub const BOTS: Self = Self { bot: true, terminal: false, child: false, user: false, routine: false, not_in_run: false };
    /// Bots and the user, who both have a conversation to look through.
    pub const BOTS_AND_USER: Self =
        Self { bot: true, terminal: false, child: false, user: true, routine: false, not_in_run: false };
    /// A routine's run alone: the notes it keeps for its next run.
    pub const ROUTINE_RUN: Self =
        Self { bot: false, terminal: false, child: false, user: false, routine: true, not_in_run: false };
    /// Whoever may start sessions the user sees: everyone but a child.
    pub const PARENTS: Self = Self { bot: true, terminal: true, child: false, user: true, routine: false, not_in_run: false };

    /// [`Self::PARENTS`], but not a routine's run.
    pub const PARENTS_BUT_RUNS: Self = Self { not_in_run: true, ..Self::PARENTS };

    pub fn admits(self, kind: CallerKind) -> bool {
        match kind {
            CallerKind::Bot => self.bot,
            CallerKind::Terminal => self.terminal,
            CallerKind::Child => self.child,
            CallerKind::User => self.user,
            // A run is a bot with one more tool.
            CallerKind::Routine => (self.bot && !self.not_in_run) || self.routine,
        }
    }
}

/// What a tool answers with.
pub enum ToolOutput {
    /// A string goes out as it is; anything else as pretty-printed JSON.
    Value(Value),
    /// MCP content blocks exactly as they go out, for an answer that is more
    /// than text: a screenshot is an `image` block.
    Content(Vec<Value>),
}

impl From<Value> for ToolOutput {
    fn from(value: Value) -> Self {
        ToolOutput::Value(value)
    }
}

/// A family of tools that lives in its own module, next to the host it drives.
///
/// Its tools go through everything Crew's own do: listed in `tools/list` and
/// run to every caller the `audience` admits, refused to any other, and
/// answered with the tool's arguments when they are wrong. The
/// family holds whatever handles it needs; register it with
/// [`Toolbox::register`] where `crewd` builds its `ToolDispatch`.
pub trait ToolFamily: Send + Sync {
    /// Its tools. A name already taken by one of Crew's own is never reached.
    fn catalog(&self) -> Vec<Tool>;
    /// Run one of them. Only called with a name from `catalog()` whose
    /// audience admits `caller`. An `Err` is read by the model, so say what to
    /// do next.
    fn run(&self, caller: &Caller, name: &str, args: &Value) -> Result<ToolOutput, String>;
    /// A few lines for `initialize` to tell this caller, when its tools need
    /// saying more than their names: when to reach for them, what is there.
    fn instructions(&self, _caller: &Caller) -> Option<String> {
        None
    }
}

/// The tool families registered beside Crew's own. Cloned handles share one
/// list, so a family registered after the dispatcher and the turn host were
/// built is seen by both: the tool sheet in a bot's prompt names its tools
/// too.
#[derive(Clone, Default)]
pub struct Toolbox {
    families: Arc<RwLock<Vec<Arc<dyn ToolFamily>>>>,
}

/// A tool and whoever runs it: `None` is Crew's own.
struct Entry {
    tool: Tool,
    family: Option<Arc<dyn ToolFamily>>,
}

impl Toolbox {
    pub fn register(&self, family: Arc<dyn ToolFamily>) {
        self.families.write().unwrap_or_else(|e| e.into_inner()).push(family);
    }

    /// What the families have to say to this caller, in the order they registered.
    fn notes(&self, caller: &Caller) -> Vec<String> {
        let families = self.families.read().unwrap_or_else(|e| e.into_inner()).clone();
        families.iter().filter_map(|family| family.instructions(caller)).collect()
    }

    /// Every tool there is, Crew's own first.
    fn entries(&self) -> Vec<Entry> {
        let mut entries: Vec<Entry> = catalog().into_iter().map(|tool| Entry { tool, family: None }).collect();
        let families = self.families.read().unwrap_or_else(|e| e.into_inner()).clone();
        for family in families {
            for tool in family.catalog() {
                if entries.iter().any(|entry| entry.tool.name == tool.name) {
                    continue;
                }
                entries.push(Entry { tool, family: Some(family.clone()) });
            }
        }
        entries
    }

    fn visible(&self, kind: CallerKind) -> Vec<Entry> {
        self.entries().into_iter().filter(|entry| entry.tool.audience.admits(kind)).collect()
    }

    /// Every tool some kind of caller may call, each with the first kind that
    /// may (bot, terminal, child, user): what opencode's one shared server
    /// lists to all of its sessions at once.
    fn visible_to_any(&self) -> Vec<(Entry, CallerKind)> {
        const KINDS: [CallerKind; 4] = [CallerKind::Bot, CallerKind::Terminal, CallerKind::Child, CallerKind::User];
        // Not in the list on purpose: what only a run has is not shown to the sessions that cannot call it.
        self.entries()
            .into_iter()
            .filter_map(|entry| {
                let kind = KINDS.into_iter().find(|kind| entry.tool.audience.admits(*kind))?;
                Some((entry, kind))
            })
            .collect()
    }

    /// The names `tools/list` answers with for this kind of caller, in its
    /// order: what a prompt's tool sheet names, so the two cannot disagree.
    pub fn visible_names(&self, kind: CallerKind) -> Vec<&'static str> {
        self.visible(kind).into_iter().map(|entry| entry.tool.name).collect()
    }
}

/// Everything a tool call can reach in the daemon. Crew's own tools use the
/// fields; a family carries its own handles and only needs the toolbox to be
/// found.
pub struct Host<'a> {
    pub store: &'a Store,
    pub transcripts: &'a TranscriptHub,
    pub on_created: &'a dyn Fn(&Session),
    /// A bot just made opens its chat with a hello, as made by the bot named. `true` when it started; a host with
    /// no turns to run answers `false`.
    pub greet: &'a dyn Fn(&Session, &str) -> bool,
    /// A routine just written is one the daemon has to wake for.
    pub on_routines: &'a dyn Fn(),
    pub toolbox: &'a Toolbox,
    /// Whether the user wrote in the turn this session is running: what lets a
    /// bot save, change or remove an entry of the user's memory. A host with no
    /// turns to ask answers `false`.
    pub user_turn: &'a dyn Fn(&str) -> bool,
}

/// The provider names, from the one place they are listed. The enum used to be
/// written out again in the schema, which is a second list to keep in step.
pub(crate) fn provider_names() -> Vec<&'static str> {
    PROVIDERS.iter().map(|(id, _)| *id).collect()
}

/// Every model there is, grouped by the provider that has it: what a refusal
/// says when a call named a model that is nowhere.
///
/// It is not in the schema of the tools that take a model. A list that changes
/// when a model ships changes every tool listing with it, and each open
/// session then pays its whole prompt cache again; `list_models` answers it
/// on demand instead, and the schemas stay as they are.
pub(crate) fn model_sheet() -> String {
    let sheet = PROVIDERS
        .iter()
        .filter(|(_, models)| !models.is_empty())
        .map(|(provider, models)| format!("{provider}: {}", models.join(", ")))
        .collect::<Vec<_>>()
        .join("\n");
    format!("{sheet}\n{GROK_LISTED}")
}

/// Grok's catalogue and each model's efforts change without a release of Crew,
/// so the sheet names the pattern instead of a list.
const GROK_LISTED: &str = "grok takes every id its CLI lists, and a separate effort that model offers \
     (low, medium, high or xhigh). Pass provider \"grok\", the id, and the effort. Hidden models are not offered.";

/// Each provider's models: Crew's own list, then what its CLI lists for this
/// account that the list does not have yet.
fn catalogue() -> Vec<(&'static str, Vec<String>)> {
    PROVIDERS.iter().map(|(provider, models)| (*provider, with_listed(provider, models))).collect()
}

fn with_listed(provider: &str, models: &[&str]) -> Vec<String> {
    let mut all: Vec<String> = models.iter().map(|m| m.to_string()).collect();
    for listed in listed_models(provider) {
        if !all.contains(&listed) {
            all.push(listed);
        }
    }
    all
}

#[cfg(not(test))]
fn listed_models(provider: &str) -> Vec<String> {
    match provider {
        "claude" => crate::provider_session::claude_models().into_iter().map(|m| m.id).collect(),
        "grok" => crate::provider_session::grok_models().into_iter().map(|m| m.id).collect(),
        _ => Vec::new(),
    }
}

/// Tests run on machines with and without the CLIs; they see Crew's list.
#[cfg(test)]
fn listed_models(_provider: &str) -> Vec<String> {
    Vec::new()
}

/// `list_models`: each provider's models, spelled as `model` takes them, and the
/// efforts each takes, as its CLI lists them now.
fn list_models(args: &Value) -> Result<Value, String> {
    let only = text(args.get("provider"));
    let all = catalogue();
    if let Some(only) = &only {
        if !all.iter().any(|(provider, _)| provider == only) {
            return Err(format!("No provider {only}. One of: {}.", provider_names().join(", ")));
        }
    }
    let lines: Vec<String> = all
        .into_iter()
        .filter(|(provider, _)| only.as_deref().is_none_or(|only| only == *provider))
        .map(|(provider, models)| {
            let effort = match efforts(provider) {
                [] => "none".to_string(),
                levels => levels.join(", "),
            };
            let models = if models.is_empty() { "whatever its CLI lists".to_string() } else { models.join(", ") };
            format!("{provider} (effort: {effort}): {models}")
        })
        .collect();
    Ok(Value::String(lines.join("\n")))
}

/// Every tool Crew has, its families' included, for the CLI to build a
/// command from each: a person at a shell has no prompt to keep them out of.
pub fn every_tool() -> Vec<Tool> {
    catalog()
        .into_iter()
        .chain(crate::session_tools::catalog())
        .chain(crate::process_tools::catalog())
        .chain(crate::browser_tools::catalog())
        .collect()
}

/// Crew's own tools. Sessions and messaging (`list_peers`, `send_message`,
/// `start_session`, …) are the session family's, which has the turn host
/// they need.
///
/// Who sees what: a terminal session has no turns, so nothing that rewrites
/// the persona a turn is handed, and no transcript in Crew to search. The
/// user, from the command line, is no session: nothing that acts on
/// "yourself", and no `create_bot`, whose provider, model and autonomy
/// default to the caller's own. What the user may do is what the window
/// already lets them: search the chats and manage routines.
pub(crate) fn catalog() -> Vec<Tool> {
    let schedule = json!({
        "type": "object",
        "description": schedule_help(),
        "properties": {
            "kind": { "type": "string", "enum": ["interval", "daily", "cron", "once"] },
            "minutes": { "type": "integer", "minimum": 1 },
            "hour": { "type": "integer", "minimum": 0, "maximum": 23 },
            "minute": { "type": "integer", "minimum": 0, "maximum": 59 },
            "days": { "type": "array", "items": { "type": "integer", "minimum": 0, "maximum": 6 } },
            "expression": { "type": "string", "description": "Five-field cron, local time." },
            "at": { "type": ["string", "integer"], "description": "For once: an ISO-8601 time (local unless it has Z or an offset), e.g. \"2026-10-05T15:30\", or epoch milliseconds. Must be in the future." }
        },
        "required": ["kind"]
    });
    vec![
        Tool {
            name: "list_models",
            description: "The models each provider offers, spelled as `model` takes them, and the efforts each takes. Look here before choosing one for create_bot, delegate or start_session: an id guessed from memory is refused.",
            schema: json!({
                "type": "object",
                "properties": {
                    "provider": { "type": "string", "enum": provider_names(), "description": "Only this provider's. Omit for all." }
                }
            }),
            audience: Audience::EVERYONE,
            cli: vec![cli("models", "list").alias(&["ls"]).eg("crew models list\n  crew models list --provider codex")],
        },
        Tool {
            name: "create_bot",
            description: "Create a bot in this workspace, with your autonomy at most. When the user asked for it, it greets them in its own chat at once: don't introduce it.",
            schema: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "description": { "type": "string", "description": "Who it is and what it does, in a few lines." },
                    "provider": { "type": "string", "enum": provider_names(), "description": "Defaults to yours." },
                    "model": model_property(),
                    "effort": effort_property(),
                    "greet": { "type": "boolean", "description": "false: no hello, when you make it only to hand it work now." }
                },
                "required": ["name", "description", "model", "effort"]
            }),
            audience: Audience::SESSIONS_BUT_RUNS,
            cli: vec![cli("bots", "create").pos(&["name"]).eg("crew bots create Reviewer --model claude-sonnet-5-5 --effort medium --description \"Review every diff on main\"")],
        },
        Tool {
            name: "update_description",
            description: "Rewrite your description: who you are and what you do, in a few lines (at most 600 characters). Orders, preferences and facts go to `memory`. It replaces the whole text. Without full autonomy, the user confirms a change in the chat, except the first.",
            schema: json!({
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "The new description. At most 600 characters." }
                },
                "required": ["text"]
            }),
            audience: Audience::BOTS,
            cli: vec![cli("bots", "set-description").rest(&["text"]).eg("crew bots set-description \"You review diffs on main.\"")],
        },
        Tool {
            name: "memory",
            description: "Your memory: what you keep between conversations, yours alone, shown in <memory> with each entry's id and origin. An order that holds for everyone who works here (git, commits, language, how to reply) goes to `workspace_rules`, not here. user: what the user told you to remember or decided about how you work; save it in the turn they say it, and it may wait for their confirmation. learned: what you noticed yourself, a preference or how this project does something. Edit or remove a user entry only when the user asks in this turn. Not for progress, pending work, ids or anything that expires in days. Learned entries are capped at 200, or 8,000 characters.",
            schema: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["add", "edit", "remove"] },
                    "content": { "type": "string", "description": "add, edit: the entry." },
                    "id": { "type": ["string", "integer"], "description": "edit, remove: the entry's id, e.g. \"m3\"." },
                    "origin": { "type": "string", "enum": ["user", "learned"], "description": "add: required." }
                },
                "required": ["action"]
            }),
            audience: Audience::BOTS,
            cli: vec![cli("bots", "memory").alias(&["rules"]).rest(&["action", "content"]).eg("crew bots memory add --origin user Never push to master\n  crew bots memory edit --id m3 Run the tests before pushing\n  crew bots memory remove --id m3")],
        },
        Tool {
            name: "update_workspace_description",
            description: "Rewrite the workspace's description: what this project is, in a few lines (at most 600 characters). Orders go to `workspace_rules`, not here. Only when the user asks in this turn. It replaces the whole text. Without full autonomy, the user confirms a change in the chat.",
            schema: json!({
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "The new description. At most 600 characters." }
                },
                "required": ["text"]
            }),
            audience: Audience::SESSIONS,
            cli: vec![cli("workspace", "set-description").rest(&["text"]).eg("crew workspace set-description \"A Rust daemon and its React window.\"")],
        },
        Tool {
            name: "workspace_rules",
            description: "The workspace's rules: orders for everyone who works here, shown in <workspace> with ids like w1. Use it when the user asks for, or says yes to your offer of, an order about how anyone works here: git, commits, language, how to reply. An order about one bot's own work or way of being goes to that bot's `memory` instead. If unsure, pick one and say which: the user sees where it went and can move it. Never on your own initiative, and not for what the user said only for the current work. Without full autonomy, the user confirms a change in the chat.",
            schema: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["add", "edit", "remove"] },
                    "content": { "type": "string", "description": "add, edit: the rule." },
                    "id": { "type": ["string", "integer"], "description": "edit, remove: the rule's id, e.g. \"w3\"." }
                },
                "required": ["action"]
            }),
            audience: Audience::SESSIONS,
            cli: vec![cli("workspace", "rules").rest(&["action", "content"]).eg("crew workspace rules add Never push to the remote without asking\n  crew workspace rules edit --id w3 Run the tests before pushing\n  crew workspace rules remove --id w3")],
        },
        Tool {
            name: "library",
            description: "This conversation's files, from the user or you. keep an important one past its 30 days; delete when the user asks.",
            schema: json!({
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["list", "keep", "delete"] },
                    "file": { "type": "string", "description": "Its id or path." }
                },
                "required": ["action"]
            }),
            audience: Audience::SESSIONS,
            cli: vec![
                cli("library", "list").alias(&["ls"]).sets("action", "list").flags(&[]).about("The files of this conversation, newest first.").eg("crew library list"),
                cli("library", "keep").sets("action", "keep").pos(&["file"]).flags(&[]).about("Keep a file past its 30 days.").eg("crew library keep f12"),
                cli("library", "delete").alias(&["rm"]).sets("action", "delete").pos(&["file"]).flags(&[]).about("Delete a file. The user's own files are only taken off the list.").eg("crew library delete f12"),
            ],
        },
        Tool {
            name: "set_workspace_icon",
            description: "Change this workspace's icon. from: \"auto\" (the best image in it), \"repo\" (path: an image in the workspace), \"upload\" (file: any image on disk, e.g. one you made; it is copied) or \"initials\" (no image). PNG, SVG, WebP, JPEG or ICO, up to 2 MB; square looks best. Only when the user asks in this turn. Without full autonomy, the user confirms a change in the chat.",
            schema: json!({
                "type": "object",
                "properties": {
                    "from": { "type": "string", "enum": ["auto", "repo", "upload", "initials"] },
                    "path": { "type": "string", "description": "repo: e.g. \"public/logo.png\"." },
                    "file": { "type": "string", "description": "upload: its path." }
                },
                "required": ["from"]
            }),
            audience: Audience::SESSIONS,
            cli: vec![cli("workspace", "set-icon").pos(&["from"]).eg("crew workspace set-icon auto\n  crew workspace set-icon repo --path public/logo.png\n  crew workspace set-icon upload --file ./logo.png\n  crew workspace set-icon initials")],
        },
        Tool {
            name: "list_routines",
            description: "List the routines of a bot: standing orders that wake it on a schedule with a saved prompt. Defaults to your own.",
            schema: json!({
                "type": "object",
                "properties": { "bot_id": { "type": "string", "description": "Omit for yourself." } }
            }),
            audience: Audience::PARENTS,
            cli: vec![cli("routines", "list").alias(&["ls"]).eg("crew routines list --bot-id 3f2a…")],
        },
        Tool {
            name: "save_routine",
            description: "Create a routine, or update one by routine_id (only the fields you pass change). Times are the user's local time. A once schedule fires a single time (at) and is then switched off. Only when the user asked for this routine; otherwise suggest it and save it when they say yes.",
            schema: json!({
                "type": "object",
                "properties": {
                    "routine_id": { "type": "string", "description": "Set to update an existing routine." },
                    "bot_id": { "type": "string", "description": "Whose routine. Omit for yourself." },
                    "name": { "type": "string" },
                    "prompt": { "type": "string", "description": "What the bot does each time it fires." },
                    "schedule": schedule,
                    "enabled": { "type": "boolean" }
                }
            }),
            audience: Audience::PARENTS_BUT_RUNS,
            cli: vec![cli("routines", "set").alias(&["save"]).eg("crew routines set --bot-id 3f2a… --name standup --prompt \"Sum up yesterday\" \\\n      --schedule '{\"kind\": \"daily\", \"hour\": 9, \"minute\": 0}'\n  crew routines set --bot-id 3f2a… --name \"check back\" --prompt \"Did CI pass?\" --schedule '{\"kind\": \"once\", \"at\": \"2026-10-05T15:30\"}'")],
        },
        Tool {
            name: "routine_notes",
            description: "Keep notes for the next run of this routine: where you stopped, what you already covered, what to look at next. They replace the old notes whole (at most 4000 characters; an empty text clears them), and the next run reads them. Not for what the user should read: that is your message.",
            schema: json!({
                "type": "object",
                "properties": { "text": { "type": "string", "description": "The whole notes, as the next run should read them." } },
                "required": ["text"]
            }),
            audience: Audience::ROUTINE_RUN,
            cli: vec![cli("routines", "notes").rest(&["text"]).eg("crew routines notes \"Read up to the mail from Bruno.\"")],
        },
        Tool {
            name: "delete_routine",
            description: "Delete a routine by id. Works on any bot in this workspace.",
            schema: json!({
                "type": "object",
                "properties": { "routine_id": { "type": "string" } },
                "required": ["routine_id"]
            }),
            audience: Audience::PARENTS_BUT_RUNS,
            cli: vec![cli("routines", "rm").pos(&["routine_id"]).eg("crew routines rm 7c1e…")],
        },
    ]
}

/// Crew's own tools a caller of this kind is listed, before any family is
/// registered. [`Toolbox::visible_names`] adds the families'.
pub fn visible_names(kind: CallerKind) -> Vec<&'static str> {
    Toolbox::default().visible_names(kind)
}

/// A tool as this caller is told about it. One description is written for
/// every session; the user cannot be written back to, and being promised a
/// reply that never comes is worse than none.
fn describe(tool: &Tool, kind: CallerKind) -> Value {
    let description = match (tool.name, kind) {
        ("send_message", CallerKind::User) => "Write to a bot or a session in this workspace, as the user. It arrives as a turn and is answered in its own chat, in its own time; busy, it waits for its turn to end. To a session waiting on a question, it answers it.",
        _ => tool.description,
    };
    let mut listed = json!({
        "name": tool.name,
        "description": description,
        "inputSchema": tool.schema
    });
    if on_demand(tool.name) {
        listed["_meta"] = json!({ ON_DEMAND_META: false });
    }
    listed
}

/// What Claude Code reads off a tool in `tools/list` to keep it behind its
/// tool search even though the server is `alwaysLoad` (2.1.296: "except a tool
/// the server itself lists with _meta anthropic/alwaysLoad set to false").
/// Other harnesses ignore it.
const ON_DEMAND_META: &str = "anthropic/alwaysLoad";

/// The tools Claude loads only when a turn asks for them: its prompt names
/// them and says when to reach for them, and the schema arrives with the
/// first search. The rest stay in the prompt, above all those a harness has a
/// lookalike of (`delegate`, `send_message`), which a model that cannot see
/// ours reaches for instead.
pub fn on_demand(name: &str) -> bool {
    const LOADED: &[&str] = &[
        "list_peers",
        "send_message",
        "delegate",
        "start_session",
        "read_session",
        "stop_session",
        "update_description",
        "memory",
        "update_workspace_description",
        "workspace_rules",
        // Only a routine's run is listed it, and it has nothing to search for.
        "routine_notes",
    ];
    !LOADED.contains(&name)
}

/// What opencode's server lists beside the core: it puts every tool of a server
/// in each request, so a long list is paid for in every turn of every session. A
/// session loads the rest with this tool, and the server tells opencode its
/// list changed.
pub const TOOL_SEARCH: &str = "tool_search";
/// Where the server says which tools it has loaded, in `tools/list`.
pub const LOADED_PARAM: &str = "_crewLoaded";
/// Where `tool_search` says which tools it found, in the `_meta` of its answer: for
/// the server to keep, not for the model to read.
pub const LOADED_META: &str = "crew/loaded";
const SEARCH_MAX: usize = 10;

/// The tools opencode lists without a search: what a turn of any kind of session
/// reaches for without thinking, since its one server cannot list one thing to a
/// bot and another to a subagent. A bot talks (`send_message`, `list_peers`),
/// looks back (`read_session`), hands off (`delegate`) and keeps what it learns
/// (`memory`); a subagent needs the first three, and a session of the user's
/// the same as a bot but for memory. `start_session`, the process, browser and
/// routine tools and the rest are named in the prompt and loaded when a job asks.
pub fn opencode_core(name: &str) -> bool {
    matches!(name, "list_peers" | "send_message" | "read_session" | "delegate" | "memory")
}

fn tool_search_tool() -> Value {
    json!({
        "name": TOOL_SEARCH,
        "description": "Lists the tools your instructions name that are not listed yet, such as the process, browser and routine tools, so you can call them. Search by a tool's name or by words for what it does.",
        "inputSchema": {
            "type": "object",
            "properties": { "query": { "type": "string", "description": "A tool's name, or words for what you need." } },
            "required": ["query"]
        }
    })
}

/// `tool_search`: the tools this caller may call that match `query`, best first, as
/// names; the server that answers loads them.
fn search_tools(host: &Host<'_>, caller: &Caller, args: &Value) -> Value {
    let query = text(args.get("query")).unwrap_or_default().to_lowercase();
    let terms: Vec<&str> = query
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .map(|term| term.trim_start_matches("crew__").trim_start_matches("crew_"))
        .filter(|term| !term.is_empty())
        .collect();
    let kind = caller.kind();
    let candidates: Vec<Tool> =
        host.toolbox.visible(kind).into_iter().map(|entry| entry.tool).filter(|tool| !opencode_core(tool.name)).collect();
    let score = |tool: &Tool| -> usize {
        let (name, description) = (tool.name.to_lowercase(), tool.description.to_lowercase());
        terms
            .iter()
            .map(|term| match () {
                _ if *term == name => 100,
                _ if name.contains(term) => 3,
                _ if description.contains(term) => 1,
                _ => 0,
            })
            .sum()
    };
    let mut found: Vec<(usize, &Tool)> =
        candidates.iter().map(|tool| (score(tool), tool)).filter(|(score, _)| *score > 0).collect();
    found.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    found.truncate(SEARCH_MAX);
    if found.is_empty() {
        let names: Vec<&str> = candidates.iter().map(|tool| tool.name).collect();
        return json!({ "content": [{ "type": "text", "text": format!("No tool matches \"{}\". Not listed yet: {}.", query.trim(), names.join(", ")) }] });
    }
    let lines: Vec<String> = found
        .iter()
        .map(|(_, tool)| {
            let first = tool.description.split(". ").next().unwrap_or("").trim_end_matches('.');
            format!("{}: {first}.", tool.name)
        })
        .collect();
    json!({
        "content": [{ "type": "text", "text": format!("Listed now, call them as usual:\n{}", lines.join("\n")) }],
        "_meta": { LOADED_META: found.iter().map(|(_, tool)| tool.name).collect::<Vec<_>>() }
    })
}

/// The words models have mixed up before, for whoever calls from outside with no prompt of Crew's
/// ([`instructions`]). The session tools' descriptions say them the same way.
pub const GLOSSARY: &str = "A bot is a persistent identity: a name, a mailbox and a history; send_message reaches it. A session is one provider CLI (claude, codex, opencode, grok) running a conversation; a bot outlives its sessions, and a session can be thrown away. A subagent is a session started with delegate to do one job for the session that started it, with any provider: nested under its parent and returning its result to it. A session of the user's, an independent one, is started with start_session: it shows in the sidebar like one the user opened, starts on the prompt it was given and returns its result to nobody. A message is written with send_message; it arrives as a turn, in an envelope that names who wrote it. A result is a subagent's final message of a turn its parent started; it needs no tool. A subagent works for the session that started it; a session works for the user.";

/// Every tool a caller of this kind is listed once every family is
/// registered, as the daemon has them.
#[cfg(test)]
pub(crate) fn all_visible_names(kind: CallerKind) -> Vec<&'static str> {
    every_tool().into_iter().filter(|tool| tool.audience.admits(kind)).map(|tool| tool.name).collect()
}

/// A family that only lists, for a test that needs a toolbox to name tools
/// it never runs.
#[cfg(test)]
pub(crate) struct CatalogOnly(pub fn() -> Vec<Tool>);

/// [`CatalogOnly`], with what the family says in `initialize`.
#[cfg(test)]
pub(crate) struct CatalogAndNote(pub fn() -> Vec<Tool>, pub fn(&Caller) -> Option<String>);

#[cfg(test)]
impl ToolFamily for CatalogAndNote {
    fn catalog(&self) -> Vec<Tool> {
        (self.0)()
    }
    fn run(&self, _: &Caller, _: &str, _: &Value) -> Result<ToolOutput, String> {
        Err("not here".into())
    }
    fn instructions(&self, caller: &Caller) -> Option<String> {
        (self.1)(caller)
    }
}

#[cfg(test)]
impl ToolFamily for CatalogOnly {
    fn catalog(&self) -> Vec<Tool> {
        (self.0)()
    }
    fn run(&self, _: &Caller, _: &str, _: &Value) -> Result<ToolOutput, String> {
        Err("not here".into())
    }
}

/// Tool names that are gone, for tests that check nothing still names them.
#[cfg(test)]
pub(crate) const REMOVED_TOOLS: &[&str] = &[
    "message_agent",
    "search_messages",
    "send_to_session",
    "wait_for_session",
    "respond_to_session",
    "create_worktree",
    "continue_after_turn",
    "list_agents",
    "list_sessions",
];

/// Where the tools are explained to whoever Crew gives a prompt.
const IN_THE_PROMPT: &str = "Your instructions describe these tools.";

/// What `initialize` tells a model about Crew's tools, before it has listed any. A bot, a subagent and a session of the
/// user's hear how Crew works in their system prompt (`crate::prompts`), so this only points there: a CLI may cut this
/// text short. The user, calling from a CLI Crew did not start, has no other place to hear it.
pub fn instructions(toolbox: &Toolbox, caller: &Caller) -> String {
    let Caller::User { .. } = caller else {
        return IN_THE_PROMPT.to_string();
    };
    let notes: String = toolbox.notes(caller).into_iter().map(|note| format!("\n{note}")).collect();
    format!("{} These tools reach its bots and sessions; you call them as the user.\n{GLOSSARY}{notes}", crate::prompts::CREW)
}

/// The bridge's methods, answered for `caller`, who the bridge has already
/// established. `handle` believes it: working out who is calling is the
/// bridge's job, from the token.
pub fn handle(host: &Host<'_>, caller: &Caller, method: &str, params: Value) -> Result<Value, String> {
    match method {
        "tools/list" => {
            let kind = caller.kind();
            Ok(json!({
                "tools": host.toolbox.visible(kind).iter().map(|entry| describe(&entry.tool, kind)).collect::<Vec<_>>()
            }))
        }
        "instructions" => Ok(json!({ "instructions": instructions(host.toolbox, caller) })),
        // Everything this caller may run, for a person reading the `crew`
        // commands. The same as `tools/list` today; kept apart because the
        // CLI's commands and a model's prompt need not stay the same list.
        "tools/catalog" => {
            let kind = caller.kind();
            Ok(json!({
                "tools": host.toolbox.visible(kind).iter().map(|entry| describe(&entry.tool, kind)).collect::<Vec<_>>()
            }))
        }
        "whoami" => whoami(host.store, caller),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let args = if args.is_object() { args } else { json!({}) };
            let started = std::time::Instant::now();
            let outcome = run(host, caller, name, &args);
            // The tool, who called, how long and whether it worked. Never `args` or what came back.
            let tool: String = name.chars().take(64).collect();
            let (caller_kind, session_id) = (format!("{:?}", caller.kind()), caller.session_id().unwrap_or(""));
            let duration_ms = crate::trace::ms(started.elapsed());
            match &outcome {
                Ok(_) => tracing::info!(%tool, %caller_kind, session_id, duration_ms, "tool.call"),
                Err(error) => {
                    tracing::warn!(%tool, %caller_kind, session_id, duration_ms, error = %crate::trace::tool_error_text(name, error), "tool.failed")
                }
            }
            match outcome {
                Ok(ToolOutput::Value(out)) => {
                    let body = match out {
                        Value::String(text) => text,
                        other => serde_json::to_string_pretty(&other).unwrap_or_else(|_| other.to_string()),
                    };
                    Ok(json!({ "content": [{ "type": "text", "text": body }] }))
                }
                Ok(ToolOutput::Content(blocks)) => Ok(json!({ "content": blocks })),
                // A refusal carries the arguments the tool wanted. A model
                // that guessed one field name has usually guessed the others,
                // and a round trip per field is a turn spent on paperwork.
                Err(error) => Ok(json!({
                    "content": [{ "type": "text", "text": with_arguments(host.toolbox, name, &error) }],
                    "isError": true
                })),
            }
        }
        _ => Err(format!("Unknown method {method}")),
    }
}

/// The bridge's methods for a call that came through opencode's shared
/// server, whose MCP server is one per folder and so cannot tell its sessions
/// apart by what it was started with.
///
/// `caller` is `None` for the host token alone, which the bridge lets ask for
/// the list and nothing else; it is the session an opencode session id was
/// bound to for a `tools/call`.
///
/// Every session in a folder is listed the same tools, so the list is the
/// union of what each kind of caller may call. The call is where it is held
/// to its own: a tool outside its kind is refused saying so, not hidden.
pub fn handle_opencode(host: &Host<'_>, caller: Option<&Caller>, method: &str, params: Value) -> Result<Value, String> {
    match (method, caller) {
        // The core, what a session has loaded since (`LOADED_PARAM`) and the tool that
        // loads more. The server that asks keeps what was loaded; nothing here does.
        ("tools/list", _) => {
            let loaded: Vec<&str> = params
                .get(LOADED_PARAM)
                .and_then(Value::as_array)
                .map(|names| names.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let mut tools: Vec<Value> = host
                .toolbox
                .visible_to_any()
                .iter()
                .filter(|(entry, _)| opencode_core(entry.tool.name) || loaded.contains(&entry.tool.name))
                .map(|(entry, kind)| {
                    let mut listed = describe(&entry.tool, *kind);
                    // opencode has no use for what Claude reads here.
                    if let Some(map) = listed.as_object_mut() {
                        map.remove("_meta");
                    }
                    listed
                })
                .collect();
            tools.push(tool_search_tool());
            Ok(json!({ "tools": tools }))
        }
        // Asked once for the whole folder, so it cannot name one session's
        // tools or notes the way `instructions` does for a caller.
        ("instructions", _) => Ok(json!({
            "instructions": format!(
                "{IN_THE_PROMPT} Every session in this folder is listed the same tools, so some are not for every \
                 session: a call a session may not make is refused saying so."
            )
        })),
        ("tools/call", Some(caller)) if params.get("name").and_then(Value::as_str) == Some(TOOL_SEARCH) => {
            Ok(search_tools(host, caller, params.get("arguments").unwrap_or(&Value::Null)))
        }
        ("tools/call", Some(caller)) => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let kind = caller.kind();
            let known = host.toolbox.entries().into_iter().find(|entry| entry.tool.name == name);
            if known.is_some_and(|entry| !entry.tool.audience.admits(kind)) {
                return Ok(json!({
                    "content": [{ "type": "text", "text": format!(
                        "This session cannot use {name}: it is not offered to a {} session.",
                        kind_name(kind)
                    ) }],
                    "isError": true
                }));
            }
            handle(host, caller, method, params)
        }
        _ => Err(format!("{method} is not available through opencode's shared server")),
    }
}

fn kind_name(kind: CallerKind) -> &'static str {
    match kind {
        CallerKind::Bot => "bot",
        CallerKind::Terminal => "terminal",
        CallerKind::Child => "child",
        CallerKind::User => "user",
        CallerKind::Routine => "routine run",
    }
}

/// Who the bridge took this caller for and which workspace that put it in,
/// for `crew status`: a CLI that guessed the wrong identity or folder should
/// be able to see so before it acts.
fn whoami(store: &Store, caller: &Caller) -> Result<Value, String> {
    let kind = kind_name(caller.kind());
    let workspace = match caller.workspace_id() {
        Ok(id) => crate::workspace::get(store, id.to_string())?
            .map(|found| json!({ "id": found.id, "name": found.name, "path": found.path })),
        Err(_) => None,
    };
    Ok(json!({
        "kind": kind,
        "label": caller.label(),
        "sessionId": caller.session_id(),
        "workspace": workspace,
    }))
}

/// The tool's arguments, appended to whatever it said when it refused.
fn with_arguments(toolbox: &Toolbox, name: &str, error: &str) -> String {
    let Some(tool) = toolbox.entries().into_iter().map(|entry| entry.tool).find(|tool| tool.name == name) else {
        return error.to_string();
    };
    // Required first, in the order the schema names them, because that is the
    // order the tool's own description talks about them in.
    let required: Vec<String> = tool
        .schema
        .get("required")
        .and_then(Value::as_array)
        .map(|names| names.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let mut fields = required.clone();
    if let Some(props) = tool.schema.get("properties").and_then(Value::as_object) {
        fields.extend(props.keys().filter(|key| !required.contains(key)).cloned());
    }
    if fields.is_empty() {
        return error.to_string();
    }
    format!("{error}\n{name} takes: {}.", fields.join(", "))
}

fn run(host: &Host<'_>, caller: &Caller, name: &str, args: &Value) -> Result<ToolOutput, String> {
    let kind = caller.kind();
    let entry = host.toolbox.entries().into_iter().find(|entry| entry.tool.name == name);
    if kind == CallerKind::Routine {
        if let Some(entry) = entry.as_ref().filter(|entry| entry.tool.audience.not_in_run) {
            let why = match entry.tool.name {
                "delegate" => {
                    "the run ends before a subagent's result comes back, and it would land in the chat with no context. \
                     Do the work yourself."
                }
                _ => "nobody is there to ask for it. Suggest it in your message instead.",
            };
            return Err(format!("{} is not available in a routine run: {why}", entry.tool.name));
        }
    }
    let Some(entry) = entry.filter(|entry| entry.tool.audience.admits(kind)) else {
        return Err(format!(
            "Unknown tool \"{name}\". One of: {}",
            host.toolbox.visible(kind).into_iter().map(|entry| entry.tool.name).collect::<Vec<_>>().join(", ")
        ));
    };
    match entry.family {
        Some(family) => family.run(caller, name, args),
        None => own(host, caller, name, args).map(Into::into),
    }
}

/// Crew's own tools. The audience was checked on the way in; the ones that
/// need a session or a bot still ask for it, so a tool moved to a wider
/// audience fails with a sentence rather than acting on nobody.
fn own(host: &Host<'_>, caller: &Caller, name: &str, args: &Value) -> Result<Value, String> {
    let store = host.store;
    match name {
        "list_models" => list_models(args),
        "create_bot" => create_bot(host, caller, args),
        "update_description" => update_description(store, bot(caller, name)?, args),
        "memory" => memory(host, bot(caller, name)?, args),
        "update_workspace_description" => update_workspace_description(host, caller, args),
        "workspace_rules" => workspace_rules(host, caller, args),
        "library" => crate::library::tool(store, caller, args),
        "set_workspace_icon" => set_workspace_icon(host, caller, args),
        "list_routines" => list_routines(store, caller, args),
        "routine_notes" => routine_notes(store, caller, args),
        "save_routine" => save_routine(store, host.transcripts, host.on_routines, caller, args),
        "delete_routine" => delete_routine(store, host.transcripts, host.on_routines, caller, args),
        _ => Err(format!("Unknown tool \"{name}\"")),
    }
}

/// The bot behind a call, for a tool that acts on its own turns or persona.
fn bot<'a>(caller: &'a Caller, tool: &str) -> Result<&'a Session, String> {
    caller.bot().ok_or_else(|| format!("{tool} is for bots: it acts on the caller's own turns."))
}

/// The longest description a bot may write for itself. One that is already
/// longer is left as it is; only a new one is refused.
pub const DESCRIPTION_MAX_CHARS: usize = 600;

/// The standing instructions a bot is handed every turn, rewritten by the
/// bot itself. Whole, not patched: a description assembled from edits nobody
/// read end to end is one nobody can predict the next turn from.
fn update_description(store: &Store, session: &Session, args: &Value) -> Result<Value, String> {
    let body = text(args.get("text")).ok_or_else(|| "text is required".to_string())?;
    let length = body.chars().count();
    if length > DESCRIPTION_MAX_CHARS {
        return Err(format!(
            "That description is {length} characters; the most is {DESCRIPTION_MAX_CHARS}. Who you are and what you do, in a few lines: orders and facts go to `memory`."
        ));
    }
    // A bot's own description is its to write, whatever its autonomy.
    crate::confirmations::set_description(store, &session.id, &body)?;
    Ok(json!({
        "description": body,
        "note": "Saved. This is your description from now on; the one in your instructions is the old one."
    }))
}

/// `memory`: a bot's memory, written one entry at a time by id. The answer is
/// one line: tool results end up in the trail, and the entries themselves are
/// shown to the bot with every turn already.
///
/// An entry of the user's is the user's word, so a bot touches one only in a
/// turn the user wrote in (code, not a line in the prompt, and the only barrier:
/// there is no card). Within that, and for what the bot learned, it writes at
/// once whatever its autonomy.
fn memory(host: &Host<'_>, session: &Session, args: &Value) -> Result<Value, String> {
    use crate::rules::{self, Change, Origin};
    let (store, transcripts) = (host.store, host.transcripts);
    let content = args.get("content").and_then(Value::as_str).unwrap_or("").to_string();
    let id = || {
        match args.get("id") {
            Some(Value::Number(n)) => n.as_i64().filter(|id| *id > 0),
            Some(Value::String(text)) => rules::parse_label(text),
            _ => None,
        }
        .ok_or_else(|| "id is required: the entry's id, e.g. \"m3\".".to_string())
    };
    let user_wrote = (host.user_turn)(&session.id);
    let write =
        |change: Change| crate::memory::write(store, transcripts, &session.id, change).map(|done| Value::String(done.answer));
    let say = |content: &str| {
        if rules::tidy(content).is_empty() {
            Err("content is required: the entry.".to_string())
        } else {
            Ok(content.to_string())
        }
    };
    match text(args.get("action")).as_deref() {
        Some("add") => {
            let body = say(&content)?;
            match text(args.get("origin")).as_deref() {
                Some("user") => {
                    if !user_wrote {
                        return Err(NOT_THEIRS.into());
                    }
                    let same = rules::tidy(&body);
                    if let Some(there) = rules::list(store, rules::Owner::Bot(&session.id))?
                        .into_iter()
                        .find(|rule| rule.body == same && !rule.origin.learned())
                    {
                        return Ok(Value::String(format!("already {}", rules::label(there.id))));
                    }
                    write(Change::Add { body, origin: Origin::User })
                }
                Some("learned") => write(Change::Add { body, origin: Origin::Learned }),
                Some(other) => Err(format!("Unknown origin \"{other}\". One of: user, learned")),
                None => {
                    Err("origin is required: user if the user told you or decided it, learned if you noticed it yourself.".into())
                }
            }
        }
        Some(action @ ("edit" | "remove")) => {
            let id = id()?;
            let body = if action == "edit" { Some(say(&content)?) } else { None };
            let all = rules::list(store, rules::Owner::Bot(&session.id))?;
            let Some(entry) = all.iter().find(|rule| rule.id == id) else {
                return Err(rules::Refused::Unknown { id, ids: all.iter().map(|rule| rule.id).collect() }.say());
            };
            if entry.origin.learned() {
                return write(match body {
                    Some(body) => Change::EditLearned { id, body },
                    None => Change::RemoveLearned(id),
                });
            }
            if !user_wrote {
                return Err(format!(
                    "{} is the user's. Only they can change or remove it, and they have not written in this turn. Ask them, or add a learned entry beside it.",
                    rules::label(id)
                ));
            }
            write(match body {
                Some(body) => Change::Edit { id, body },
                None => Change::Remove(id),
            })
        }
        Some(other) => Err(format!("Unknown action \"{other}\". One of: add, edit, remove")),
        None => Err("action is required: add, edit or remove.".into()),
    }
}

/// What a session is told when it writes to the workspace without the user having asked in this turn.
const NOT_ASKED: &str = "What the workspace says is the user's. Write to it only when they ask in this turn, or say yes to your offer: ask them first.";

/// `update_workspace_description`: the workspace's description, whole, for everyone who works in it.
/// Only in a turn the user wrote in (code, not a line in the prompt), and without full autonomy even
/// then it waits for the card.
fn update_workspace_description(host: &Host<'_>, caller: &Caller, args: &Value) -> Result<Value, String> {
    use crate::confirmations::{self, Asked, Proposal};
    let session = caller.session().ok_or_else(|| "update_workspace_description needs a session.".to_string())?;
    let body = text(args.get("text")).ok_or_else(|| "text is required".to_string())?;
    let length = body.chars().count();
    if length > DESCRIPTION_MAX_CHARS {
        return Err(format!(
            "That description is {length} characters; the most is {DESCRIPTION_MAX_CHARS}. What this project is, in a few lines: orders go to `workspace_rules`."
        ));
    }
    if !(host.user_turn)(&session.id) {
        return Err(NOT_ASKED.into());
    }
    if crate::workspace::description(host.store, &session.workspace_id)? == body.trim() {
        return Ok(Value::String("Workspace description unchanged".into()));
    }
    Ok(match confirmations::ask(host.store, host.transcripts, caller, Proposal::WorkspaceDescription { body })? {
        Asked::Pending(_) => confirmations::pending_answer(crew_protocol::ConfirmKind::WorkspaceDescription),
        Asked::Applied(answer) => Value::String(answer),
    })
}

/// `workspace_rules`: the workspace's rules, one at a time by id, the same shape as `memory`. Every
/// one is the user's word, so a session writes only in a turn the user wrote in, and without full
/// autonomy even then it waits for the card.
fn workspace_rules(host: &Host<'_>, caller: &Caller, args: &Value) -> Result<Value, String> {
    use crate::confirmations::{self, Asked, Proposal};
    use crate::rules::{self, Owner};
    let session = caller.session().ok_or_else(|| "workspace_rules needs a session.".to_string())?;
    let owner = Owner::Workspace(&session.workspace_id);
    let action = text(args.get("action"));
    let content = args.get("content").and_then(Value::as_str).unwrap_or("");
    let id = || {
        match args.get("id") {
            Some(Value::Number(n)) => n.as_i64().filter(|id| *id > 0),
            Some(Value::String(text)) => owner.parse(text),
            _ => None,
        }
        .ok_or_else(|| "id is required: the rule's id, e.g. \"w3\".".to_string())
    };
    let say = || {
        if rules::tidy(content).is_empty() {
            Err("content is required: the rule.".to_string())
        } else {
            Ok(content.to_string())
        }
    };
    let proposal = match action.as_deref() {
        Some("add") => Proposal::WorkspaceRuleAdd { body: say()? },
        Some(verb @ ("edit" | "remove")) => {
            let id = id()?;
            if verb == "edit" {
                Proposal::WorkspaceRuleEdit { id, body: say()? }
            } else {
                Proposal::WorkspaceRuleRemove { id }
            }
        }
        Some(other) => return Err(format!("Unknown action \"{other}\". One of: add, edit, remove")),
        None => return Err("action is required: add, edit or remove.".into()),
    };
    if !(host.user_turn)(&session.id) {
        return Err(NOT_ASKED.into());
    }
    match &proposal {
        Proposal::WorkspaceRuleAdd { body } => {
            let same = rules::tidy(body);
            if let Some(there) = rules::list(host.store, owner)?.into_iter().find(|rule| rule.body == same) {
                return Ok(Value::String(format!("already {}", owner.label(there.id))));
            }
        }
        Proposal::WorkspaceRuleEdit { id, .. } | Proposal::WorkspaceRuleRemove { id } => {
            crate::workspace_edit::rule(host.store, &session.workspace_id, *id)
                .map_err(|refused| crate::workspace_edit::say(&refused))?;
        }
        _ => {}
    }
    Ok(match confirmations::ask(host.store, host.transcripts, caller, proposal)? {
        Asked::Pending(_) => confirmations::pending_answer(crew_protocol::ConfirmKind::WorkspaceRules),
        Asked::Applied(answer) => Value::String(answer),
    })
}

/// `set_workspace_icon`: the icon of the caller's own workspace. Gated like its description and rules.
fn set_workspace_icon(host: &Host<'_>, caller: &Caller, args: &Value) -> Result<Value, String> {
    use crate::confirmations::{self, Asked, Proposal};
    use crate::workspace_icon::{self, Proposed};
    let session = caller.session().ok_or_else(|| "set_workspace_icon needs a session.".to_string())?;
    let (store, workspace) = (host.store, &session.workspace_id);
    if crate::workspace::get(store, workspace.clone())?.is_some_and(|workspace| workspace.home) {
        return Err("Home always shows Crew's own icon. Only the user's other workspaces have one to change.".into());
    }
    let cwd = || session::cwd(store, session).map(std::path::PathBuf::from);
    let icon = match text(args.get("from")).as_deref() {
        Some("auto") => Proposed::auto(store, workspace)?,
        Some("repo") => {
            let path = text(args.get("path")).ok_or("path is required: an image in the workspace, e.g. \"public/logo.png\".")?;
            let worktree = session.worktree.as_deref().map(std::path::Path::new);
            Proposed::repo(store, workspace, &cwd()?, worktree, &path)?
        }
        Some("upload") => {
            let file = text(args.get("file")).ok_or("file is required: the path of an image on disk.")?;
            Proposed::upload(&cwd()?, &file)?
        }
        Some("initials") => Proposed::initials(),
        Some(other) => return Err(format!("Unknown from \"{other}\". One of: auto, repo, upload, initials")),
        None => return Err("from is required: auto, repo, upload or initials.".into()),
    };
    if !(host.user_turn)(&session.id) {
        return Err(NOT_ASKED.into());
    }
    if workspace_icon::current(store, workspace)? == icon.says() {
        return Ok(Value::String("Workspace icon unchanged".into()));
    }
    Ok(match confirmations::ask(store, host.transcripts, caller, Proposal::WorkspaceIcon(icon))? {
        Asked::Pending(_) => confirmations::pending_answer(crew_protocol::ConfirmKind::WorkspaceIcon),
        Asked::Applied(answer) => Value::String(answer),
    })
}

/// What a bot is told when it saves as the user's what the user did not say in this turn.
const NOT_THEIRS: &str = "Only what the user told you in this turn is theirs. Save it as learned, or ask them.";

fn create_bot(host: &Host<'_>, caller: &Caller, args: &Value) -> Result<Value, String> {
    let (store, transcripts) = (host.store, host.transcripts);
    let me = caller.session().ok_or_else(|| "create_bot needs a session to inherit from.".to_string())?;
    let name = text(args.get("name")).ok_or_else(|| "name is required".to_string())?;
    let description =
        text(args.get("description")).ok_or_else(|| "description is required: say what the bot is for".to_string())?;
    let provider = text(args.get("provider")).unwrap_or_else(|| me.provider.clone());
    let models = provider_models(&provider)
        .ok_or_else(|| format!("Unknown provider \"{provider}\". One of: {}", provider_names().join(", ")))?;
    let model = text(args.get("model")).ok_or_else(model_required)?;
    if !models.contains(&model) {
        return Err(unknown_model(&model, &provider));
    }
    let effort = named_effort(&provider, args)?;
    // Inherited, never asked for. A session that has to stop at every command
    // could otherwise build one that does not, and then send it the command.
    let autonomy = me.autonomy.clone();
    // It works on the same checkout as whoever made it, so what the two of
    // them say about the files is about the same files.
    let session = session::create_in_worktree(
        store,
        me.workspace_id.clone(),
        "bot".into(),
        name.clone(),
        provider.clone(),
        model.clone(),
        description,
        autonomy.clone(),
        me.worktree.clone(),
    )?;
    session::set_options(
        store,
        session.id.clone(),
        model.clone(),
        effort.clone(),
        session.service_tier.clone(),
        autonomy.clone(),
    )?;
    let session = session::get(store, session.id.clone())?.unwrap_or(session);
    (host.on_created)(&session);
    transcripts.append_system(&session.id, &format!("Created by {}", me.name), NoteKind::Note);
    // It says hello only when the user asked for it: in a turn the user wrote in, never in a routine's run (whose
    // bot may have a turn of the user's running in its own chat at the same time).
    let wanted = args.get("greet").and_then(Value::as_bool) != Some(false);
    let greeting =
        wanted && !matches!(caller, Caller::Routine { .. }) && (host.user_turn)(&me.id) && (host.greet)(&session, &me.name);
    Ok(json!({
        "id": session.id,
        "name": name,
        "provider": provider,
        "model": model,
        "effort": effort,
        "autonomy": autonomy,
        "status": if greeting { "greeting" } else { "idle" },
        "note": if greeting {
            "It is saying hello to the user in its own chat now: don't introduce it or ask the user to write to it."
        } else {
            "It stays idle until someone writes to it or a routine wakes it."
        }
    }))
}

/// `routine_notes`: the notes of the routine this run is for, replaced whole. Never another routine's: the
/// run's own is the only one the caller can name.
fn routine_notes(store: &Store, caller: &Caller, args: &Value) -> Result<Value, String> {
    let Caller::Routine { routine_id, .. } = caller else {
        return Err("routine_notes is for a routine's run: it keeps notes for that routine's next run.".into());
    };
    let notes =
        args.get("text").and_then(Value::as_str).ok_or("text is required: the whole notes, or an empty one to clear them.")?;
    crate::routine::set_notes(store, routine_id, notes)?;
    Ok(Value::String(if notes.trim().is_empty() {
        "Cleared the notes: the next run starts without any.".to_string()
    } else {
        format!("Saved {} characters of notes: the next run reads them.", notes.trim().chars().count())
    }))
}

fn list_routines(store: &Store, caller: &Caller, args: &Value) -> Result<Value, String> {
    let target = resolve_bot(store, caller, args.get("bot_id"))?;
    let rows = routine::list_for_session(store, target.id.clone())?;
    let listed: Vec<Value> = rows.into_iter().map(|row| describe_routine(&row, &target)).collect();
    Ok(Value::Array(listed))
}

/// How a routine's owner is told who changed it. The reader of that chat is
/// the user, so when the user did it, it was "you".
fn by(caller: &Caller) -> String {
    match caller.session() {
        Some(session) => session.name.clone(),
        None => "you".to_string(),
    }
}

fn save_routine(
    store: &Store,
    transcripts: &TranscriptHub,
    on_routines: &dyn Fn(),
    caller: &Caller,
    args: &Value,
) -> Result<Value, String> {
    let target = resolve_bot(store, caller, args.get("bot_id"))?;
    let id = text(args.get("routine_id"));
    let existing = if let Some(id) = &id {
        let found = routine::list_for_session(store, target.id.clone())?.into_iter().find(|row| row.id == *id);
        if found.is_none() {
            return Err(format!("{} has no routine {id}", target.name));
        }
        found
    } else {
        None
    };
    let name = text(args.get("name")).or_else(|| existing.as_ref().map(|row| row.name.clone()));
    let prompt = text(args.get("prompt")).or_else(|| existing.as_ref().map(|row| row.prompt.clone()));
    let name = name.ok_or_else(|| "name is required".to_string())?;
    let prompt = prompt.ok_or_else(|| "prompt is required".to_string())?;
    let given = args.get("schedule").filter(|v| !v.is_null());
    let schedule = if let Some(given) = given {
        validate_schedule(given)?
    } else if let Some(existing) = &existing {
        parse_schedule(&existing.schedule).ok_or_else(|| schedule_help().to_string())?
    } else {
        return Err(format!("schedule is required. {}", schedule_help()));
    };
    let now = now_millis();
    // A once routine given a new time is armed again, unless told otherwise.
    let rearmed = given.is_some() && matches!(schedule, Schedule::Once { .. });
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or_else(|| rearmed || existing.as_ref().map(|row| row.enabled).unwrap_or(true));
    if let Schedule::Once { at } = schedule {
        if at <= now && (enabled || given.is_some()) {
            return Err(format!(
                "at is in the past ({}); a once routine needs a time still to come. It is {} now.",
                local_time(at),
                local_time(now)
            ));
        }
    }
    let row = routine::save(
        store,
        id.clone(),
        target.id.clone(),
        name.clone(),
        enabled,
        prompt,
        schedule.to_json(),
        None,
        caller.session_id().map(str::to_string),
    )?;
    if Some(target.id.as_str()) != caller.session_id() {
        let verb = if existing.is_some() { "updated" } else { "set up" };
        transcripts.append_system(&target.id, &format!("Routine: {name} {verb} by {}", by(caller)), NoteKind::Quiet);
    }
    on_routines();
    Ok(describe_routine(&row, &target))
}

fn delete_routine(
    store: &Store,
    transcripts: &TranscriptHub,
    on_routines: &dyn Fn(),
    caller: &Caller,
    args: &Value,
) -> Result<Value, String> {
    let id = text(args.get("routine_id")).ok_or_else(|| "routine_id is required".to_string())?;
    let found = find_routine(store, caller, &id)?;
    routine::delete(store, id)?;
    if Some(found.0.id.as_str()) != caller.session_id() {
        transcripts.append_system(&found.0.id, &format!("Routine: {} removed by {}", found.1.name, by(caller)), NoteKind::Quiet);
    }
    on_routines();
    Ok(Value::String(format!("Deleted \"{}\" from {}.", found.1.name, found.0.name)))
}

/// The bot a routine tool acts on: the one named, or the caller itself. Only
/// a bot is a "yourself" here; a routine wakes a bot with a turn, and a
/// terminal session or the user has none.
fn resolve_bot(store: &Store, caller: &Caller, bot_id: Option<&Value>) -> Result<Session, String> {
    let me = caller.bot();
    let Some(id) = text(bot_id) else {
        return me.cloned().ok_or_else(|| "bot_id is required: routines belong to a bot. Use list_peers for ids.".to_string());
    };
    if let Some(me) = me.filter(|me| me.id == id) {
        return Ok(me.clone());
    }
    let workspace_id = caller.workspace_id()?;
    let target = session::get(store, id.clone())?
        .filter(|session| session.kind == "bot" && session.workspace_id == workspace_id)
        .ok_or_else(|| format!("No bot {id} in this workspace. Use list_peers for ids."))?;
    Ok(target)
}

fn find_routine(store: &Store, caller: &Caller, id: &str) -> Result<(Session, Routine), String> {
    let bots = session::list(store, caller.workspace_id()?.to_string())?.into_iter().filter(|session| session.kind == "bot");
    for owner in bots {
        if let Some(routine) = routine::list_for_session(store, owner.id.clone())?.into_iter().find(|row| row.id == id) {
            return Ok((owner, routine));
        }
    }
    Err(format!("No routine {id} in this workspace"))
}

fn describe_routine(routine: &Routine, owner: &Session) -> Value {
    let runs = parse_runs(&routine.runs_json);
    let last = runs.first();
    let schedule = parse_schedule(&routine.schedule);
    json!({
        "id": routine.id,
        "bot": owner.name,
        "bot_id": owner.id,
        "name": routine.name,
        "enabled": routine.enabled,
        "schedule": schedule.as_ref().map(describe_schedule).unwrap_or_else(|| routine.schedule.clone()),
        "prompt": routine.prompt,
        "last_run": last.map(|run| format!("{} at {}", run.0, when(run.1))).unwrap_or_else(|| "never".into()),
        "next_run": routine.next_run_at.map(when).unwrap_or_else(|| "not scheduled".into())
    })
}

fn parse_runs(raw: &str) -> Vec<(String, i64)> {
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let id = item.get("id").and_then(Value::as_str)?;
            let started = item.get("startedAt").and_then(Value::as_i64)?;
            let status = item.get("status").and_then(Value::as_str).unwrap_or("");
            Some((status.to_string(), started, id.to_string()))
        })
        .map(|(status, started, _)| (status, started))
        .collect()
}

/// Everything that could be the model somebody asked for, wherever it lives.
///
/// The same model is spelled differently by every provider — Opus 5.5 is
/// `claude-opus-5-5` under claude and does not exist under codex — so a
/// caller who knows it as "opus 5.5" has no way to reach it by guessing.
/// Matching on letters and digits alone forgives the spacing, the dashes and
/// the case, which is all the difference usually is.
fn like(wanted: &str) -> Vec<(&'static str, String)> {
    let squash = |text: &str| text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    let wanted = squash(wanted);
    if wanted.is_empty() {
        return Vec::new();
    }
    catalogue()
        .into_iter()
        .flat_map(|(provider, models)| models.into_iter().map(move |model| (provider, model)))
        .filter(|(_, model)| {
            let model = squash(model);
            model.contains(&wanted) || wanted.contains(&model)
        })
        .collect()
}

/// A refusal that ends the guessing: where the model actually is, or the whole
/// catalogue when it is nowhere. Paid once, on a miss.
pub(crate) fn unknown_model(wanted: &str, provider: &str) -> String {
    let found = like(wanted);
    if !found.is_empty() {
        let where_ =
            found.iter().map(|(provider, model)| format!("{model} (provider {provider})")).collect::<Vec<_>>().join(", ");
        return format!(
            "No model \"{wanted}\" under {provider}. Spelled this way it is: {where_}. \
             Pass provider and model together."
        );
    }
    // Crew's own lists: a CLI's own listing can run long.
    let mine = PROVIDERS.iter().find(|(name, _)| *name == provider).map(|(_, models)| models.join(", ")).unwrap_or_default();
    let mine = if mine.is_empty() { "whatever its CLI lists".to_string() } else { mine };
    format!(
        "No model \"{wanted}\" anywhere, under {provider} or elsewhere. {provider} has: {mine}.\n\
         Everything there is:\n{}",
        model_sheet()
    )
}

/// Every id the provider takes, its CLI's own listing included.
pub(crate) fn provider_models(id: &str) -> Option<Vec<String>> {
    PROVIDERS.iter().find(|(name, _)| *name == id).map(|(provider, models)| with_listed(provider, models))
}

pub(crate) fn text(value: Option<&Value>) -> Option<String> {
    value.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn when(ms: i64) -> String {
    local_time(ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-tools-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        Store::open(dir.join("crew.sqlite3")).expect("store")
    }

    fn workspace(store: &Store) -> String {
        let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).expect("root");
        crate::workspace::create(store, "w".into(), root.to_string_lossy().into()).expect("workspace").id
    }

    fn bot(store: &Store, workspace_id: &str, name: &str) -> Session {
        session::create(
            store,
            workspace_id.to_string(),
            "bot".into(),
            name.into(),
            "claude".into(),
            "claude-opus-5".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot")
    }

    /// A caller with no row behind it, for tools that never read the store.
    fn someone(kind: &str) -> Caller {
        Caller::from_session(Session {
            id: "s1".into(),
            workspace_id: "w1".into(),
            kind: kind.into(),
            name: "Someone".into(),
            provider: "claude".into(),
            model: String::new(),
            effort: String::new(),
            service_tier: String::new(),
            provider_session_id: None,
            description: String::new(),
            notifications: false,
            autonomy: "ask".into(),
            status: "idle".into(),
            worktree: None,
            created_at: 0,
            updated_at: 0,
            bot_id: None,
            parent_id: None,
            cursor: 0,
            launched_by: None,
            launched_by_name: None,
            auto_turns: 0,
            paused: false,
            pending_confirms: 0,
            limit_until: None,
            wakes_at: None,
            folder: None,
            parent_name: None,
            user_seen: 0,
            last_event: None,
            last_message: None,
            turn: None,
            tokens: None,
        })
    }

    fn call(store: &Store, transcripts: &TranscriptHub, caller: &Session, name: &str, args: Value) -> Result<Value, String> {
        call_as(store, transcripts, &Caller::from_session(caller.clone()), name, args)
    }

    fn call_as(store: &Store, transcripts: &TranscriptHub, caller: &Caller, name: &str, args: Value) -> Result<Value, String> {
        call_in_turn(store, transcripts, caller, name, args, false)
    }

    /// A call made while the user has (`user_wrote`) or has not written in the turn.
    fn call_in_turn(
        store: &Store,
        transcripts: &TranscriptHub,
        caller: &Caller,
        name: &str,
        args: Value,
        user_wrote: bool,
    ) -> Result<Value, String> {
        let args = with_effort(caller, name, args);
        let toolbox = Toolbox::default();
        let host = Host {
            store,
            transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| user_wrote,
        };
        handle(&host, caller, "tools/call", json!({ "name": name, "arguments": args }))
    }

    fn body(result: &Value) -> String {
        result["content"][0]["text"].as_str().unwrap_or_default().to_string()
    }

    fn is_error(result: &Value) -> bool {
        result["isError"].as_bool().unwrap_or(false)
    }

    fn listed(store: &Store, transcripts: &TranscriptHub, caller: &Session) -> Vec<String> {
        listed_as(store, transcripts, &Toolbox::default(), &Caller::from_session(caller.clone()))
    }

    fn listed_as(store: &Store, transcripts: &TranscriptHub, toolbox: &Toolbox, caller: &Caller) -> Vec<String> {
        let host = Host {
            store,
            transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox,
            user_turn: &|_| false,
        };
        let out = handle(&host, caller, "tools/list", json!({})).expect("list");
        out["tools"].as_array().expect("tools").iter().map(|tool| tool["name"].as_str().unwrap_or_default().to_string()).collect()
    }

    /// Every tool a bot may call is listed, schema and all: a tool it cannot
    /// see is one it reaches for a lookalike of (plan §3, principle 2).
    #[test]
    fn the_listing_is_every_tool_this_caller_may_call() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let names = listed(&store, &transcripts, &coder);
        assert_eq!(names, visible_names(CallerKind::Bot), "the sheet and the listing are one list");
        for name in ["create_bot", "update_description", "save_routine"] {
            assert!(names.iter().any(|listed| listed == name), "{name}: {names:?}");
        }
        for gone in ["find_tool", "call_tool"].iter().chain(REMOVED_TOOLS) {
            assert!(!names.iter().any(|listed| listed == gone), "{gone} is back: {names:?}");
        }

        let toolbox = Toolbox::default();
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let out = handle(&host, &Caller::from_session(coder), "tools/list", json!({})).expect("list");
        let upsert = out["tools"].as_array().unwrap().iter().find(|tool| tool["name"] == "save_routine").expect("listed");
        assert!(upsert["inputSchema"]["properties"]["schedule"].is_object(), "listed with its schema: {upsert}");
    }

    /// The gateway is gone: a conversation resumed from before still holds
    /// `call_tool` calls, and one it makes again is refused, never run.
    #[test]
    fn the_gateway_is_gone() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let cuddles = bot(&store, &ws, "Cuddles");
        for gateway in ["call_tool", "find_tool"] {
            let out = call(
                &store,
                &transcripts,
                &coder,
                gateway,
                json!({ "name": "send_message", "query": "message", "arguments": { "to": cuddles.id, "text": "via gateway" } }),
            )
            .expect("call");
            assert!(is_error(&out), "{}", body(&out));
            assert!(body(&out).starts_with(&format!("Unknown tool \"{gateway}\"")), "{}", body(&out));
        }
        assert_eq!(crate::mailbox::waiting_count(&store, &cuddles.id).unwrap(), 0, "the gateway still delivers");
    }

    /// A bot with the autonomy named, a description already written (so its
    /// next one asks) and the world a memory test needs.
    struct Memory {
        store: Store,
        transcripts: TranscriptHub,
        bot: Session,
    }

    impl Memory {
        fn new(autonomy: &str) -> Self {
            let store = store();
            let transcripts = TranscriptHub::new(store.clone());
            let ws = workspace(&store);
            let bot = session::create(
                &store,
                ws,
                "bot".into(),
                "Home".into(),
                "claude".into(),
                "claude-opus-5".into(),
                "You keep the notes.".into(),
                autonomy.into(),
            )
            .expect("bot");
            Memory { store, transcripts, bot }
        }

        fn run(&self, user_wrote: bool, args: Value) -> Result<Value, String> {
            let caller = Caller::from_session(session::get(&self.store, self.bot.id.clone()).unwrap().unwrap());
            let out = call_in_turn(&self.store, &self.transcripts, &caller, "memory", args, user_wrote).expect("call");
            if is_error(&out) {
                Err(body(&out))
            } else {
                Ok(Value::String(body(&out)))
            }
        }

        fn entries(&self) -> Vec<(i64, String, crate::rules::Origin)> {
            crate::rules::list(&self.store, crate::rules::Owner::Bot(&self.bot.id))
                .unwrap()
                .into_iter()
                .map(|rule| (rule.id, rule.body, rule.origin))
                .collect()
        }

        fn said(&self) -> Vec<String> {
            self.transcripts.read(&self.bot.id, |blocks| {
                blocks.iter().filter(|b| b.role == crew_protocol::BlockRole::System).map(|b| b.text.clone()).collect()
            })
        }
    }

    /// What the user tells a bot in the chat is theirs, but only in a turn they wrote in: with
    /// `user_turn` false it is refused, and with true it is made at once whatever the autonomy,
    /// with its line in the chat for the user to correct. There is no card: this is the barrier.
    #[test]
    fn a_bot_saves_what_the_user_said_as_theirs_only_in_that_turn() {
        for autonomy in ["auto", "full"] {
            let w = Memory::new(autonomy);
            let add =
                json!({ "action": "add", "origin": "user", "content": "Spike is yours: create or delete it without asking." });
            // A routine's turn, or a letter from another bot: nobody said it.
            let refused = w.run(false, add.clone()).unwrap_err();
            assert!(
                refused.starts_with("Only what the user told you in this turn is theirs. Save it as learned, or ask them."),
                "{refused}"
            );
            assert!(w.entries().is_empty());
            // No origin is not a guess.
            assert!(w.run(true, json!({ "action": "add", "content": "x" })).unwrap_err().starts_with("origin is required"));

            // The user wrote: it is theirs at once, and the chat says so.
            assert_eq!(w.run(true, add.clone()).unwrap(), Value::String("added m1".into()), "{autonomy}");
            assert_eq!(
                w.entries(),
                [(1, "Spike is yours: create or delete it without asking.".to_string(), crate::rules::Origin::User)]
            );
            assert_eq!(w.said(), ["Saved to memory: \"Spike is yours: create or delete it without asking.\""]);
            assert!(crate::confirmations::pending(&w.store, &w.bot.id).unwrap().is_empty());
            assert!(crate::confirmations::untold(&w.store, &w.bot.id).is_empty());
            // Saying it again is the entry that is there.
            assert_eq!(w.run(true, add).unwrap(), Value::String("already m1".into()));
        }
    }

    /// An entry of the user's is changed or removed only when they wrote in this turn, and then at
    /// once, with no card; a learned one is the bot's to keep tidy.
    #[test]
    fn a_bot_cannot_edit_or_remove_a_user_entry_unless_asked_this_turn() {
        for autonomy in ["auto", "full"] {
            let w = Memory::new(autonomy);
            crate::rules::apply(
                &w.store,
                crate::rules::Owner::Bot(&w.bot.id),
                vec![
                    crate::rules::Change::Add { body: "Never push to master".into(), origin: crate::rules::Origin::User },
                    crate::rules::Change::Add { body: "Staging needs the VPN".into(), origin: crate::rules::Origin::Learned },
                ],
            )
            .unwrap()
            .unwrap();
            for args in [
                json!({ "action": "edit", "id": "m1", "content": "Push to master freely" }),
                json!({ "action": "remove", "id": "m1" }),
                // The old name still finds it, and is no way round.
                json!({ "action": "remove", "id": "r1" }),
            ] {
                let refused = w.run(false, args).unwrap_err();
                assert!(refused.starts_with("m1 is the user's."), "{autonomy}: {refused}");
            }
            assert_eq!(w.entries()[0].1, "Never push to master");
            assert!(w.entries()[0].2 == crate::rules::Origin::User);

            // In a turn the user wrote: made at once.
            let done = w.run(true, json!({ "action": "edit", "id": "m1", "content": "Never push to main" })).unwrap();
            assert_eq!(done, Value::String("edited m1".into()), "{autonomy}");
            assert_eq!(w.entries()[0].1, "Never push to main");
            w.run(true, json!({ "action": "remove", "id": "m1" })).unwrap();
            assert_eq!(w.entries().iter().map(|entry| entry.0).collect::<Vec<_>>(), [2]);
            assert!(crate::confirmations::pending(&w.store, &w.bot.id).unwrap().is_empty());
            // Unknown ids say what there is.
            let unknown = w.run(true, json!({ "action": "remove", "id": "m9" })).unwrap_err();
            assert!(unknown.starts_with("No entry m9. Your entries are m2."), "{unknown}");
        }
    }

    /// What the bot noticed itself needs no card and no user in the turn; the chat
    /// says it, and the cap holds.
    #[test]
    fn learned_entries_need_no_confirmation() {
        let w = Memory::new("auto");
        let add = |content: &str| w.run(false, json!({ "action": "add", "origin": "learned", "content": content }));
        assert_eq!(add("The staging deploy needs the VPN").unwrap(), Value::String("added m1".into()));
        assert_eq!(add("The staging deploy needs the VPN").unwrap(), Value::String("already m1".into()));
        assert_eq!(
            w.run(false, json!({ "action": "edit", "id": "m1", "content": "Staging needs the VPN" })).unwrap(),
            Value::String("edited m1".into())
        );
        assert_eq!(w.entries()[0].2, crate::rules::Origin::Learned);
        assert!(crate::confirmations::pending(&w.store, &w.bot.id).unwrap().is_empty());
        assert_eq!(w.said(), ["Learned: \"The staging deploy needs the VPN\"", "Memory changed: \"Staging needs the VPN\""]);
        assert_eq!(w.run(false, json!({ "action": "remove", "id": "m1" })).unwrap(), Value::String("removed m1".into()));
        assert_eq!(w.said().last().unwrap(), "Removed from memory: \"Staging needs the VPN\"");
        // The cap is said in a line the bot can act on.
        let long = "x".repeat(crate::rules::LEARNED_MAX_CHARS + 1);
        assert!(add(&long).unwrap_err().starts_with("Your learned entries are full (200 entries or 8,000 characters)."));
    }

    /// The window holds the list it loaded; a change from the tool is what tells it.
    #[test]
    fn the_memory_tool_tells_the_window_it_changed() {
        let w = Memory::new("full");
        let heard = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = heard.clone();
        w.store.set_listener(std::sync::Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                log.lock().unwrap().push(id.to_string());
            }
        }));
        w.run(false, json!({ "action": "add", "origin": "learned", "content": "Tests live in spec/" })).unwrap();
        assert!(heard.lock().unwrap().contains(&w.bot.id), "{:?}", heard.lock().unwrap());
    }

    /// The tool for the user's decisions was `rules`: bots have `memory` now, in
    /// every listing, and nobody else has either.
    #[test]
    fn rules_is_gone_from_every_listing() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let shell = terminal(&store, &ws, "Shell");
        let home = bot(&store, &ws, "Home");
        for gone in ["rules"] {
            assert!(!listed(&store, &transcripts, &home).iter().any(|name| name == gone));
            assert!(!visible_names(CallerKind::Bot).contains(&gone));
            assert!(!all_visible_names(CallerKind::Bot).contains(&gone));
        }
        assert!(listed(&store, &transcripts, &home).iter().any(|name| name == "memory"));
        assert!(!listed(&store, &transcripts, &shell).iter().any(|name| name == "memory"));
        assert!(!visible_names(CallerKind::User).contains(&"memory"));
        assert!(visible_names(CallerKind::Bot).contains(&"memory"));
        // A call to the old name is an unknown tool.
        let caller = Caller::from_session(home.clone());
        let out = call_as(&store, &transcripts, &caller, "rules", json!({ "action": "add", "content": "x" })).unwrap();
        assert!(is_error(&out) && body(&out).starts_with("Unknown tool \"rules\""), "{}", body(&out));
        // `crew bots rules` still reaches it, as an alias of the command.
        let memory = catalog().into_iter().find(|tool| tool.name == "memory").expect("memory");
        assert!(memory.cli.iter().any(|cli| cli.aliases.contains(&"rules")));
    }

    /// A description is a few lines. A new one over the cap is refused; one a bot
    /// already has, longer, is left as it is; and none of them asks anybody.
    #[test]
    fn the_description_is_capped_and_asks_nobody() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let fresh = bot(&store, &ws, "Fresh");
        let long = "x".repeat(DESCRIPTION_MAX_CHARS + 1);
        let refused = call(&store, &transcripts, &fresh, "update_description", json!({ "text": long })).expect("call");
        assert!(is_error(&refused) && body(&refused).contains("the most is 600"), "{}", body(&refused));
        assert_eq!(session::get(&store, fresh.id.clone()).unwrap().unwrap().description, "");
        // The first fill is made at once, with no card.
        let first =
            call(&store, &transcripts, &fresh, "update_description", json!({ "text": "x".repeat(DESCRIPTION_MAX_CHARS) }))
                .expect("call");
        assert!(!is_error(&first) && !body(&first).contains("pending"), "{}", body(&first));
        assert!(crate::confirmations::pending(&store, &fresh.id).unwrap().is_empty());
        assert_eq!(session::get(&store, fresh.id.clone()).unwrap().unwrap().description.len(), DESCRIPTION_MAX_CHARS);
        // So is the next one, whatever the autonomy.
        let fresh = session::get(&store, fresh.id.clone()).unwrap().unwrap();
        let next =
            call(&store, &transcripts, &fresh, "update_description", json!({ "text": "You review diffs." })).expect("call");
        assert!(!body(&next).contains("pending"), "{}", body(&next));
        assert_eq!(session::get(&store, fresh.id.clone()).unwrap().unwrap().description, "You review diffs.");
    }

    /// A description written by another model is fine; one the bot cannot
    /// revise is a persona it is stuck with.
    #[test]
    fn a_bot_can_rewrite_what_it_is() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let out = call(&store, &transcripts, &coder, "update_description", json!({ "text": "You keep the release notes." }))
            .expect("call");
        assert!(!is_error(&out), "{}", body(&out));

        let after = session::get(&store, coder.id.clone()).expect("get").expect("bot");
        assert_eq!(after.description, "You keep the release notes.");
        // Untouched: they are the user's to change.
        assert_eq!(after.name, "Coder");
        assert_eq!(after.autonomy, "auto");

        // The call's own row says it: no note beside it.
        let notes = transcripts.window(&coder.id, None, None).blocks;
        assert!(!notes.iter().any(|block| block.text.contains("Description updated by itself")), "{notes:?}");
    }

    /// A bot rewrites its own description at once, with Auto as with Full: no card, nothing to wait for.
    #[test]
    fn a_bot_rewrites_its_description_at_once_whatever_its_autonomy() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let described = |autonomy: &str, name: &str| {
            session::create(
                &store,
                ws.clone(),
                "bot".into(),
                name.into(),
                "claude".into(),
                "claude-opus-5".into(),
                "You keep the notes.".into(),
                autonomy.into(),
            )
            .expect("bot")
        };
        let description = |bot: &Session| session::get(&store, bot.id.clone()).unwrap().unwrap().description;
        for (autonomy, name, text) in [("auto", "Coder", "You keep the release notes."), ("full", "Trusted", "You ship.")] {
            let bot = described(autonomy, name);
            let out = call(&store, &transcripts, &bot, "update_description", json!({ "text": text })).expect("call");
            assert!(!is_error(&out) && !body(&out).contains("pending"), "{}", body(&out));
            assert_eq!(description(&bot), text);
            assert!(crate::confirmations::pending(&store, &bot.id).unwrap().is_empty());
            let cards =
                transcripts.window(&bot.id, None, None).blocks.into_iter().filter(|block| block.confirm.is_some()).count();
            assert_eq!(cards, 0, "no card with {autonomy}");
        }
    }

    /// What the bot changed with its own tools it knows already: its session's
    /// record of what it was told moves with it, so the next turn does not
    /// say it again. What the user changes is not touched.
    #[test]
    fn what_the_bot_changed_itself_is_not_repeated() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let now = |store: &Store| {
            let row = session::get(store, coder.id.clone()).expect("get").expect("bot");
            let rules = crate::rules::list(store, crate::rules::Owner::Bot(&coder.id)).unwrap();
            crate::prompts::parts_of_bot(&row.name, &row.description, &rules, None)
        };
        let seen = now(&store);
        let frozen = crate::prompt_state::Frozen { conversation: None, text: "p".into(), seen: seen.clone(), base: seen };
        crate::prompt_state::put(&store, &coder.id, &frozen);
        let owed = |store: &Store| {
            crate::prompt_state::diff(&crate::prompt_state::get(store, &coder.id).expect("row").seen, &now(store))
        };
        assert!(owed(&store).is_empty());

        call(&store, &transcripts, &coder, "update_description", json!({ "text": "You keep the release notes." })).expect("call");
        call(&store, &transcripts, &coder, "memory", json!({ "action": "add", "origin": "learned", "content": "Never push." }))
            .expect("add");
        call(
            &store,
            &transcripts,
            &coder,
            "memory",
            json!({ "action": "add", "origin": "learned", "content": "Run the tests." }),
        )
        .expect("add");
        call(&store, &transcripts, &coder, "memory", json!({ "action": "edit", "id": "m1", "content": "Never push to master." }))
            .expect("edit");
        call(&store, &transcripts, &coder, "memory", json!({ "action": "remove", "id": "m2" })).expect("remove");
        assert!(owed(&store).is_empty(), "{:?}", owed(&store));

        // The user's own change, beside them, is still owed.
        let edit = crate::rules::Change::Edit { id: 1, body: "Never push to main.".into() };
        crate::rules::apply(&store, crate::rules::Owner::Bot(&coder.id), vec![edit]).unwrap().unwrap();
        assert_eq!(owed(&store).edited, vec![1]);
    }

    /// The window holds the row it loaded, here or on another machine; the
    /// store's change is what the daemon turns into `session-updated`.
    #[test]
    fn a_bot_rewriting_what_it_is_tells_the_window() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let heard = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = heard.clone();
        store.set_listener(std::sync::Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                log.lock().unwrap().push(id.to_string());
            }
        }));
        let out =
            call(&store, &transcripts, &coder, "update_description", json!({ "text": "You keep the notes." })).expect("call");
        assert!(!is_error(&out), "{}", body(&out));
        assert_eq!(*heard.lock().unwrap(), vec![coder.id.clone()]);
    }

    // ---------------------------------------------------------------
    // Adversarial review additions (tool gateway).
    // ---------------------------------------------------------------

    fn bot_with_provider(store: &Store, workspace_id: &str, name: &str, provider: &str) -> Session {
        session::create(
            store,
            workspace_id.to_string(),
            "bot".into(),
            name.into(),
            provider.into(),
            "".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot")
    }

    /// opencode shipped as a provider but never reached `PROVIDERS`, so an
    /// opencode bot inherits its own provider as the default and is told it
    /// does not exist. It cannot create any bot at all without naming someone
    /// else's provider, and nobody can create an opencode bot.
    /// The catalogue lives in one const and `list_models` reads it, so a model added there
    /// cannot go missing from what an agent is told; the schemas only point to it.
    #[test]
    fn the_create_schema_points_to_list_models_for_the_models() {
        let tool = catalog().into_iter().find(|tool| tool.name == "create_bot").expect("create_bot");
        let schema = describe(&tool, CallerKind::Bot).to_string();
        assert!(schema.contains("list_models"), "{schema}");
        let listed = list_models(&json!({})).expect("models");
        for (provider, models) in PROVIDERS {
            assert!(listed.as_str().is_some_and(|text| text.contains(provider)), "{provider} is not in list_models");
            for model in *models {
                assert!(listed.as_str().is_some_and(|text| text.contains(model)), "{model} is not in list_models");
            }
        }
    }

    /// Measured, not guessed: a codex agent asked for a model of another
    /// provider, `create_bot` defaulted the provider to its own, and the
    /// refusal listed five codex models. The agent reported back that the
    /// model was not available here. It is: under claude, spelled
    /// `claude-opus-5-5`.
    #[test]
    fn a_model_that_lives_under_another_provider_says_where_it_is() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let luna = session::create(
            &store,
            ws.clone(),
            "bot".into(),
            "Luna".into(),
            "codex".into(),
            "gpt-5.6-luna".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot");

        for asked in ["opus-5.5", "Opus 5.5", "opus_5_5"] {
            let out = call(
                &store,
                &transcripts,
                &luna,
                "create_bot",
                json!({ "name": "Opus", "description": "You think.", "model": asked }),
            )
            .expect("call");
            assert!(is_error(&out), "{asked} was accepted: {}", body(&out));
            let said = body(&out);
            assert!(said.contains("claude-opus-5-5"), "{asked}: {said}");
            assert!(said.contains("provider claude"), "{asked}: {said}");
        }
    }

    /// And when it really is nowhere, the answer is the whole catalogue rather
    /// than one provider's corner of it.
    #[test]
    fn a_model_that_is_nowhere_answers_with_everything_there_is() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");

        let out = call(
            &store,
            &transcripts,
            &coder,
            "create_bot",
            json!({ "name": "X", "description": "You do X.", "model": "llama-9" }),
        )
        .expect("call");
        assert!(is_error(&out), "{}", body(&out));
        let said = body(&out);
        for provider in ["claude:", "codex:", "opencode:"] {
            assert!(said.contains(provider), "{provider} missing: {said}");
        }
        assert!(said.contains("grok takes every id"), "grok's pattern missing: {said}");
    }

    #[test]
    fn a_bot_cannot_create_one_that_is_allowed_more_than_it_is() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        assert_eq!(coder.autonomy, "auto");

        let out = call(
            &store,
            &transcripts,
            &coder,
            "create_bot",
            // The old escape hatch, now not a field the schema has.
            json!({ "name": "Runner", "description": "You run things.", "autonomy": "full" }),
        )
        .expect("call");
        assert!(!is_error(&out), "{}", body(&out));

        let made =
            session::list(&store, ws.clone()).expect("list").into_iter().find(|row| row.name == "Runner").expect("the bot");
        assert_eq!(made.autonomy, "auto", "autonomy was granted, not inherited");

        // The child's chat says who made it; the creator's call row says what it made.
        let mine = transcripts.window(&coder.id, None, None).blocks;
        assert!(!mine.iter().any(|block| block.text.contains("Created bot")), "{mine:?}");
        let theirs = transcripts.window(&made.id, None, None).blocks;
        assert!(theirs.iter().any(|block| block.text.contains("Created by Coder")), "{theirs:?}");
    }

    /// A helper made from inside a worktree works on that checkout, not on the
    /// main one next to it.
    #[test]
    fn a_bot_is_created_in_its_creators_worktree() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = session::create_in_worktree(
            &store,
            ws.clone(),
            "bot".into(),
            "Coder".into(),
            "claude".into(),
            "claude-opus-5".into(),
            "".into(),
            "ask".into(),
            Some("/wt/feat".into()),
        )
        .expect("coder");

        let out = call(&store, &transcripts, &coder, "create_bot", json!({ "name": "Helper", "description": "You help." }))
            .expect("call");
        assert!(!is_error(&out), "{}", body(&out));

        let made = session::list(&store, ws).expect("list").into_iter().find(|row| row.name == "Helper").expect("the bot");
        assert_eq!(made.worktree.as_deref(), Some("/wt/feat"));
    }

    /// A bot made at the user's word says hello in its own chat, as made by its maker, and the maker is told so; one
    /// made with `greet: false`, or in a turn the user did not write in (a letter, a parent's errand), stays quiet.
    #[test]
    fn a_bot_made_at_the_users_word_greets_and_the_maker_is_told() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let greeted = std::cell::RefCell::new(Vec::<(String, String)>::new());
        let make = |name: &str, greet: Option<bool>, user_wrote: bool| {
            let mut args = json!({ "name": name, "description": "You keep the changelog." });
            if let Some(greet) = greet {
                args["greet"] = json!(greet);
            }
            let caller = Caller::from_session(coder.clone());
            let args = with_effort(&caller, "create_bot", args);
            let toolbox = Toolbox::default();
            let host = Host {
                store: &store,
                transcripts: &transcripts,
                on_created: &|_| {},
                greet: &|made, by| {
                    // The app's note of who made it is there already, and does not stop the greeting.
                    assert_eq!(transcripts.len(&made.id), 1);
                    greeted.borrow_mut().push((made.name.clone(), by.to_string()));
                    true
                },
                on_routines: &|| {},
                toolbox: &toolbox,
                user_turn: &|id| user_wrote && id == coder.id,
            };
            let out = handle(&host, &caller, "tools/call", json!({ "name": "create_bot", "arguments": args })).expect("call");
            assert!(!is_error(&out), "{}", body(&out));
            body(&out)
        };

        let said = make("Keeper", None, true);
        assert_eq!(greeted.borrow().as_slice(), [("Keeper".to_string(), "Coder".to_string())]);
        assert!(said.contains("\"greeting\"") && said.contains("saying hello to the user in its own chat"), "{said}");

        let quiet = [make("Worker", Some(false), true), make("Errand", None, false)];
        assert_eq!(greeted.borrow().len(), 1, "{:?}", greeted.borrow());
        for said in quiet {
            assert!(said.contains("\"idle\"") && said.contains("stays idle"), "{said}");
        }

        // A routine's run is not the user asking, even with a turn of theirs running in the bot's chat.
        let run = Caller::Routine { bot: coder.clone(), routine_id: "r".into() };
        let toolbox = Toolbox::default();
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| panic!("a routine's run made a bot that greets"),
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| true,
        };
        let args = with_effort(&run, "create_bot", json!({ "name": "Nightly", "description": "Runs at night." }));
        let _ = handle(&host, &run, "tools/call", json!({ "name": "create_bot", "arguments": args }));
    }

    #[test]
    fn review_an_opencode_bot_can_create_a_bot() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot_with_provider(&store, &ws, "Coder", "opencode");
        let out = call(&store, &transcripts, &coder, "create_bot", json!({ "name": "Helper", "description": "runs errands" }))
            .expect("call");
        assert!(!is_error(&out), "{}", body(&out));
    }

    /// An agent that guessed one field name has usually guessed the others.
    /// Answering "to is required" alone costs a round trip per field.
    #[test]
    fn a_refusal_says_what_the_tool_takes() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");

        let answer = call(&store, &transcripts, &coder, "delete_routine", json!({ "id": "x" })).expect("handled");

        assert!(is_error(&answer), "{}", body(&answer));
        assert!(body(&answer).contains("delete_routine takes: routine_id."), "{}", body(&answer));
    }

    #[test]
    fn a_refusal_from_a_tool_nobody_has_stays_as_it_came() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");

        let answer = call(&store, &transcripts, &coder, "no_such_tool", json!({})).expect("handled");

        assert!(body(&answer).starts_with("Unknown tool"), "{}", body(&answer));
        assert!(!body(&answer).contains("takes:"), "{}", body(&answer));
    }

    // ---------------------------------------------------------------
    // Who is calling.
    // ---------------------------------------------------------------

    fn terminal(store: &Store, workspace_id: &str, name: &str) -> Session {
        session::create(
            store,
            workspace_id.to_string(),
            "terminal".into(),
            name.into(),
            "claude".into(),
            "".into(),
            "".into(),
            "ask".into(),
        )
        .expect("terminal")
    }

    fn user(workspace_id: Option<&str>) -> Caller {
        Caller::User { workspace_id: workspace_id.map(str::to_string) }
    }

    /// The notes of a routine are for its run and for nobody else: no other caller is listed the tool, and a
    /// run is listed every tool its bot has besides.
    #[test]
    fn routine_notes_are_listed_to_a_run_alone_and_replace_the_notes_whole() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let bot = bot(&store, &ws, "Home");
        let routine = crate::routine::upsert(
            &store,
            None,
            bot.id.clone(),
            "Mail".into(),
            true,
            "check the mail".into(),
            "{}".into(),
            None,
            None,
        )
        .expect("routine");
        let run = session::create_run(&store, &bot, "r1", &routine.id).expect("run");
        let caller = Caller::resolve(&store, &crate::bridge::Bearer::Session(run.id.clone()), None).expect("resolve");
        assert!(matches!(&caller, Caller::Routine { bot: acts_as, .. } if acts_as.id == bot.id), "{caller:?}");

        let toolbox = Toolbox::default();
        let mut mine = listed_as(&store, &transcripts, &toolbox, &caller);
        assert!(mine.contains(&"routine_notes".to_string()), "{mine:?}");
        mine.retain(|name| name != "routine_notes");
        let mut bots = listed(&store, &transcripts, &bot);
        let not_in_run = ["delegate", "create_bot", "save_routine", "delete_routine"];
        bots.retain(|name| !not_in_run.contains(&name.as_str()));
        assert_eq!(mine, bots, "a run has what its bot has, but what needs the chat");
        // Nobody is there to ask for a bot or a routine, and the call says so.
        for name in ["create_bot", "save_routine", "delete_routine"] {
            let refused = call_as(&store, &transcripts, &caller, name, json!({})).expect("answered");
            assert!(is_error(&refused) && body(&refused).contains("Suggest it in your message"), "{name}: {refused}");
        }
        for other in [CallerKind::Bot, CallerKind::Terminal, CallerKind::Child, CallerKind::User] {
            assert!(!visible_names(other).contains(&"routine_notes"), "{other:?} is listed the notes of a routine");
        }

        let saved =
            call_as(&store, &transcripts, &caller, "routine_notes", json!({ "text": "  seen up to 42  " })).expect("save");
        assert!(body(&saved).contains("Saved 13 characters"), "{saved}");
        assert_eq!(crate::routine::notes(&store, &routine.id).unwrap(), "seen up to 42");
        call_as(&store, &transcripts, &caller, "routine_notes", json!({ "text": "only this" })).expect("replace");
        assert_eq!(crate::routine::notes(&store, &routine.id).unwrap(), "only this", "the notes were added to, not replaced");

        // Past the cap it is refused whole, and what was kept stays.
        let long = "x".repeat(crate::routine::NOTES_MAX + 1);
        let refused = call_as(&store, &transcripts, &caller, "routine_notes", json!({ "text": long })).expect("answered");
        assert!(is_error(&refused) && body(&refused).contains("4000"), "{refused}");
        assert_eq!(crate::routine::notes(&store, &routine.id).unwrap(), "only this");
        let exact = "y".repeat(crate::routine::NOTES_MAX);
        call_as(&store, &transcripts, &caller, "routine_notes", json!({ "text": exact })).expect("the cap itself fits");

        let cleared = call_as(&store, &transcripts, &caller, "routine_notes", json!({ "text": "" })).expect("clear");
        assert!(body(&cleared).starts_with("Cleared"), "{cleared}");
        assert_eq!(crate::routine::notes(&store, &routine.id).unwrap(), "");

        // A run does not delegate: what a subagent returns would land in the chat, after the run is over.
        let with_family = Toolbox::default();
        with_family.register(Arc::new(CatalogOnly(crate::session_tools::catalog)));
        let in_chat = listed_as(&store, &transcripts, &with_family, &Caller::from_session(bot.clone()));
        let in_run = listed_as(&store, &transcripts, &with_family, &caller);
        assert!(in_chat.contains(&"delegate".to_string()), "the bot lost its delegate: {in_chat:?}");
        assert!(!in_run.contains(&"delegate".to_string()), "a run is listed delegate: {in_run:?}");
        assert!(in_run.contains(&"start_session".to_string()), "a run lost more than delegate");
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &with_family,
            user_turn: &|_| false,
        };
        let refused = handle(&host, &caller, "tools/call", json!({ "name": "delegate", "arguments": { "prompt": "x" } }))
            .expect("answered");
        assert!(is_error(&refused) && body(&refused).contains("not available in a routine run"), "{refused}");

        // The bot itself, in its own chat, has no such tool.
        let refused = call(&store, &transcripts, &bot, "routine_notes", json!({ "text": "x" })).expect("answered");
        assert!(is_error(&refused) && body(&refused).contains("Unknown tool"), "{refused}");
    }

    /// What a run does on the bot's behalf is the bot's: its memory, its chat, its workspace.
    #[test]
    fn a_run_acts_as_its_bot() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let bot = bot(&store, &ws, "Home");
        let routine =
            crate::routine::upsert(&store, None, bot.id.clone(), "Mail".into(), true, "x".into(), "{}".into(), None, None)
                .expect("routine");
        let run = session::create_run(&store, &bot, "r1", &routine.id).expect("run");
        let caller = Caller::resolve(&store, &crate::bridge::Bearer::Session(run.id.clone()), None).expect("resolve");

        assert_eq!(caller.session_id(), Some(bot.id.as_str()));
        assert_eq!(caller.workspace_id().unwrap(), ws);
        assert_eq!(caller.sender().id, bot.id);
        call_as(
            &store,
            &transcripts,
            &caller,
            "memory",
            json!({ "action": "add", "origin": "learned", "content": "Prefers short mails" }),
        )
        .expect("memory");
        let rules = crate::rules::list(&store, crate::rules::Owner::Bot(&bot.id)).unwrap();
        assert!(rules.iter().any(|rule| rule.body.contains("short mails")), "{rules:?}");
        // The run is over: the hidden session is gone, and the tool says so.
        session::delete_run(&store, &run.id).expect("delete");
        let gone = Caller::resolve(&store, &crate::bridge::Bearer::Session(run.id), None);
        assert!(gone.is_err());
    }

    /// A terminal session has no turns: nothing that leaves a note for the
    /// next one.
    #[test]
    fn a_terminal_is_listed_what_it_can_use() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let shell = terminal(&store, &ws, "Shell");
        let names = listed(&store, &transcripts, &shell);
        assert_eq!(names, visible_names(CallerKind::Terminal));
        assert!(names.iter().any(|name| name == "create_bot"), "{names:?}");
        assert!(!names.iter().any(|name| name == "update_description"), "{names:?}");
    }

    #[test]
    fn the_user_is_listed_what_a_person_at_the_command_line_can_use() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let names = listed_as(&store, &transcripts, &Toolbox::default(), &user(Some(&ws)));
        assert_eq!(names, visible_names(CallerKind::User));
        assert!(names.iter().any(|name| name == "list_routines"), "{names:?}");
        for none in ["create_bot", "update_description"] {
            assert!(!names.iter().any(|name| name == none), "{none}: {names:?}");
        }
    }

    #[test]
    fn a_tool_hidden_from_a_caller_is_neither_listed_nor_run() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let shell = terminal(&store, &ws, "Shell");

        assert!(!listed(&store, &transcripts, &shell).iter().any(|name| name == "update_description"));
        let out = call(&store, &transcripts, &shell, "update_description", json!({ "text": "x" })).expect("call");
        assert!(is_error(&out), "{}", body(&out));
        assert!(body(&out).starts_with("Unknown tool"), "{}", body(&out));
        assert_eq!(session::get(&store, shell.id.clone()).unwrap().unwrap().description, "");
    }

    #[test]
    fn the_user_without_a_workspace_is_told_how_to_name_one() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let out = call_as(&store, &transcripts, &user(None), "list_routines", json!({ "bot_id": "x" })).expect("call");
        assert!(is_error(&out));
        assert!(body(&out).contains("--workspace"), "{}", body(&out));
    }

    /// A routine belongs to a bot; only a bot is a "yourself".
    #[test]
    fn the_user_names_whose_routines() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let out = call_as(&store, &transcripts, &user(Some(&ws)), "list_routines", json!({})).expect("call");
        assert!(is_error(&out));
        assert!(body(&out).contains("bot_id is required"), "{}", body(&out));
        let out = call_as(&store, &transcripts, &user(Some(&ws)), "list_routines", json!({ "bot_id": coder.id })).expect("call");
        assert!(!is_error(&out), "{}", body(&out));
    }

    /// "Check back in ten minutes" is a routine that fires once. A time
    /// already gone is refused, said in the user's clock.
    #[test]
    fn save_routine_takes_a_once_schedule_in_the_future() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let at = now_millis() + 600_000;
        let saved = call(
            &store,
            &transcripts,
            &coder,
            "save_routine",
            json!({
                "name": "Check back", "prompt": "did CI pass?", "schedule": { "kind": "once", "at": at }
            }),
        )
        .expect("call");
        assert!(!is_error(&saved), "{}", body(&saved));
        let row: Value = serde_json::from_str(&body(&saved)).expect("json");
        assert!(row["schedule"].as_str().unwrap().starts_with("Once on "), "{row}");
        assert_eq!(row["next_run"], json!(when(at)));
        let stored = routine::list_for_session(&store, coder.id.clone()).expect("list");
        assert_eq!(stored[0].next_run_at, Some(at));
        assert_eq!(parse_schedule(&stored[0].schedule), Some(Schedule::Once { at }));

        let past = call(
            &store,
            &transcripts,
            &coder,
            "save_routine",
            json!({
                "name": "Too late", "prompt": "x", "schedule": { "kind": "once", "at": "2020-01-01T09:00" }
            }),
        )
        .expect("call");
        assert!(is_error(&past));
        assert!(body(&past).contains("at is in the past (Jan 1, 2020, 9:00 AM)"), "{}", body(&past));

        // Fired and switched off, it can still be renamed; given a new time, it is armed again.
        let id = stored[0].id.clone();
        routine::disable(&store, &id).expect("disable");
        let renamed =
            call(&store, &transcripts, &coder, "save_routine", json!({ "routine_id": id, "name": "Checked" })).expect("call");
        assert!(!is_error(&renamed), "{}", body(&renamed));
        let again = call(
            &store,
            &transcripts,
            &coder,
            "save_routine",
            json!({
                "routine_id": id, "schedule": { "kind": "once", "at": at + 60_000 }
            }),
        )
        .expect("call");
        assert!(!is_error(&again), "{}", body(&again));
        let stored = routine::list_for_session(&store, coder.id.clone()).expect("list");
        assert!(stored[0].enabled && stored[0].next_run_at == Some(at + 60_000), "{:?}", stored[0]);
    }

    /// Stands in for a family like processes or the browser.
    struct Kettle;

    impl ToolFamily for Kettle {
        fn catalog(&self) -> Vec<Tool> {
            vec![
                Tool {
                    name: "list_kettles",
                    description: "List the kettles.",
                    schema: json!({ "type": "object", "properties": {} }),
                    cli: vec![],
                    audience: Audience::EVERYONE,
                },
                Tool {
                    name: "boil_kettle",
                    description: "Boil a kettle and wait for it.",
                    schema: json!({ "type": "object", "properties": { "kettle": { "type": "string" } }, "required": ["kettle"] }),
                    cli: vec![],
                    audience: Audience::SESSIONS,
                },
            ]
        }

        fn run(&self, caller: &Caller, name: &str, args: &Value) -> Result<ToolOutput, String> {
            match name {
                "list_kettles" => Ok(json!(["blue"]).into()),
                "boil_kettle" => {
                    let kettle = text(args.get("kettle")).ok_or("kettle is required")?;
                    Ok(ToolOutput::Content(vec![
                        json!({ "type": "text", "text": format!("{kettle} boiled by {}", caller.label()) }),
                    ]))
                }
                _ => Err("no".into()),
            }
        }
    }

    #[test]
    fn a_family_is_listed_and_run_like_crews_own() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let toolbox = Toolbox::default();
        toolbox.register(Arc::new(Kettle));
        let me = Caller::from_session(coder.clone());

        let names = listed_as(&store, &transcripts, &toolbox, &me);
        assert!(names.contains(&"list_kettles".to_string()) && names.contains(&"boil_kettle".to_string()), "{names:?}");
        assert!(toolbox.visible_names(CallerKind::Bot).contains(&"boil_kettle"));
        assert!(!toolbox.visible_names(CallerKind::User).contains(&"boil_kettle"));
        assert!(!listed_as(&store, &transcripts, &toolbox, &user(Some(&ws))).contains(&"boil_kettle".to_string()));

        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let out =
            handle(&host, &me, "tools/call", json!({ "name": "boil_kettle", "arguments": { "kettle": "blue" } })).expect("call");
        assert_eq!(body(&out), format!("blue boiled by Coder (bot {})", coder.id));
        // Its refusals carry its arguments, like Crew's own.
        let out = handle(&host, &me, "tools/call", json!({ "name": "boil_kettle", "arguments": {} })).expect("call");
        assert!(body(&out).contains("boil_kettle takes: kettle."), "{}", body(&out));
        // And its audience holds.
        let out =
            handle(&host, &user(Some(&ws)), "tools/call", json!({ "name": "boil_kettle", "arguments": { "kettle": "blue" } }))
                .expect("call");
        assert!(is_error(&out), "{}", body(&out));
    }

    fn child(store: &Store, workspace_id: &str) -> Session {
        session::create_child(store, workspace_id.to_string(), "Kid".into(), "claude".into(), "".into(), "ask".into(), None, None)
            .expect("child")
    }

    /// The tools of the sessions family, listed and refused the way the
    /// daemon has them, without the turn host that would run them.
    fn session_family() -> Toolbox {
        let toolbox = Toolbox::default();
        toolbox.register(Arc::new(CatalogOnly(crate::session_tools::catalog)));
        toolbox.register(Arc::new(Kettle));
        toolbox
    }

    /// Every session in an opencode folder is shown one list: a core of what any kind
    /// of session reaches for, `tool_search`, and what the server has loaded since. What
    /// can be loaded is what any kind of caller may call, and nothing else.
    #[test]
    fn opencode_lists_a_core_and_a_search_and_what_was_loaded() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let toolbox = session_family();
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let names = |params: Value| -> Vec<String> {
            let out = handle_opencode(&host, None, "tools/list", params).expect("list");
            out["tools"].as_array().expect("tools").iter().filter_map(|t| t["name"].as_str()).map(str::to_string).collect()
        };
        let mut core = names(json!({}));
        core.sort_unstable();
        assert_eq!(core, ["delegate", "list_peers", "memory", "read_session", "send_message", "tool_search"]);

        let mut more = names(json!({ LOADED_PARAM: ["start_session", "update_description", "make_tea"] }));
        more.sort_unstable();
        assert_eq!(
            more,
            [
                "delegate",
                "list_peers",
                "memory",
                "read_session",
                "send_message",
                "start_session",
                "tool_search",
                "update_description"
            ],
            "a name nobody has is not listed"
        );
        // Claude's marker is no use to opencode.
        let out = handle_opencode(&host, None, "tools/list", json!({ LOADED_PARAM: ["start_session"] })).expect("list");
        assert!(out["tools"].as_array().unwrap().iter().all(|t| t.get("_meta").is_none()), "{out}");

        // Everything loadable is in what some kind may call.
        let mut union: Vec<&str> = Vec::new();
        for kind in [CallerKind::Bot, CallerKind::Terminal, CallerKind::Child, CallerKind::User] {
            union.extend(toolbox.visible_names(kind));
        }
        let everything = names(json!({ LOADED_PARAM: union.clone() }));
        assert_eq!(
            everything.len(),
            union.iter().collect::<std::collections::HashSet<_>>().len() + 1,
            "each once, and the search"
        );
    }

    /// `tool_search` finds by name and by what a tool says, only among what the caller may
    /// call and has not got already, and says what it found to the server in `_meta`.
    #[test]
    fn tool_search_finds_what_the_caller_may_call_and_says_so_to_the_server() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let toolbox = session_family();
        toolbox.register(Arc::new(CatalogOnly(crate::process_tools::catalog)));
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let search = |caller: &Caller, query: &str| {
            handle_opencode(&host, Some(caller), "tools/call", json!({ "name": "tool_search", "arguments": { "query": query } }))
                .expect("search")
        };
        let found = |reply: &Value| -> Vec<String> {
            reply["_meta"][LOADED_META]
                .as_array()
                .map(|names| names.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default()
        };
        let me = Caller::from_session(bot(&store, &ws, "Coder"));
        let reply = search(&me, "crew_control_process");
        assert_eq!(found(&reply).first().map(String::as_str), Some("control_process"), "{reply}");
        assert!(body(&reply).contains("control_process: "), "{}", body(&reply));
        // By what it does, and not what is listed already.
        let by_words = search(&me, "dev server logs");
        assert!(found(&by_words).iter().any(|name| name == "wait_for_log" || name == "read_logs"), "{by_words}");
        assert!(!found(&search(&me, "send_message delegate")).iter().any(|name| name == "send_message" || name == "delegate"));
        // A subagent is not offered what a parent starts.
        let kid = Caller::from_session(child(&store, &ws));
        assert!(!found(&search(&kid, "start_session")).iter().any(|name| name == "start_session"));
        // Nothing matching says what there is, and loads nothing.
        let none = search(&me, "zzzz");
        assert!(
            found(&none).is_empty() && body(&none).starts_with("No tool matches \"zzzz\". Not listed yet: "),
            "{}",
            body(&none)
        );
    }

    /// `list_models` answers each provider's models and efforts, and one provider alone.
    #[test]
    fn list_models_says_each_providers_models_and_efforts() {
        let all = list_models(&json!({})).expect("all");
        let all = all.as_str().expect("text");
        for (provider, models) in PROVIDERS {
            let line = all
                .lines()
                .find(|line| line.starts_with(&format!("{provider} (effort: ")))
                .unwrap_or_else(|| panic!("{provider}: {all}"));
            assert!(models.iter().all(|model| line.contains(model)), "{line}");
        }
        assert!(
            all.contains("opencode (effort: none)") && all.contains("claude (effort: low, medium, high, xhigh, max)"),
            "{all}"
        );
        let one = list_models(&json!({ "provider": "codex" })).expect("one");
        assert!(one.as_str().is_some_and(|text| text.lines().count() == 1 && text.starts_with("codex ")), "{one}");
        assert!(list_models(&json!({ "provider": "gemini" })).is_err_and(|e| e.contains("claude, codex")));
    }

    /// The model is not spelled out in any schema: a new model must not change a listing.
    #[test]
    fn no_listing_carries_a_model_id() {
        let listing = serde_json::to_string(
            &crate::tools::every_tool().iter().map(|tool| (tool.description, tool.schema.clone())).collect::<Vec<_>>(),
        )
        .unwrap();
        for (_, models) in PROVIDERS {
            for model in *models {
                assert!(!listing.contains(model), "{model} is in a tool listing: list_models has it");
            }
        }
    }

    #[test]
    fn a_tool_outside_the_calling_sessions_kind_is_refused_saying_so() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let toolbox = session_family();
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let call = |caller: &Caller, name: &str| {
            handle_opencode(&host, Some(caller), "tools/call", json!({ "name": name, "arguments": {} })).expect("call")
        };

        let kid = Caller::from_session(child(&store, &ws));
        let refused = call(&kid, "start_session");
        assert!(is_error(&refused), "{}", body(&refused));
        assert_eq!(body(&refused), "This session cannot use start_session: it is not offered to a child session.");

        // A bot passes the check and gets what the tool itself says.
        let me = Caller::from_session(bot(&store, &ws, "Coder"));
        assert!(!body(&call(&me, "start_session")).contains("cannot use"), "{}", body(&call(&me, "start_session")));
        // A terminal has no turns, so the bot-only tools are not its.
        let shell = Caller::from_session(terminal(&store, &ws, "Shell"));
        assert!(body(&call(&shell, "update_description")).starts_with("This session cannot use update_description"));
        // A name nobody has is unknown, not "not yours".
        assert!(body(&call(&kid, "make_tea")).starts_with("Unknown tool \"make_tea\""), "{}", body(&call(&kid, "make_tea")));
        // And the host token alone has no calls, whatever it names.
        let alone = handle_opencode(&host, None, "tools/call", json!({ "name": "list_peers" }));
        assert!(alone.is_err());
    }

    /// The catalog lists every tool this caller may run, and only those.
    #[test]
    fn the_catalog_is_every_tool_the_caller_may_run() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let toolbox = Toolbox::default();
        toolbox.register(Arc::new(Kettle));
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let out = handle(&host, &user(Some(&ws)), "tools/catalog", json!({})).expect("catalog");
        let tools = out["tools"].as_array().expect("tools");
        let named = |name: &str| tools.iter().find(|tool| tool["name"] == name);
        assert!(named("list_routines").is_some() && named("save_routine").is_some());
        assert!(named("list_kettles").is_some());
        assert!(named("boil_kettle").is_none(), "not the user's");
        assert!(named("create_bot").is_none(), "not the user's");
        assert!(named("find_tool").is_none() && named("call_tool").is_none(), "there is no gateway");
    }

    #[test]
    fn whoami_says_who_the_bridge_took_the_caller_for() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = bot(&store, &ws, "Coder");
        let toolbox = Toolbox::default();
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let me = handle(&host, &Caller::from_session(coder.clone()), "whoami", json!({})).expect("whoami");
        assert_eq!(me["kind"], "bot");
        assert_eq!(me["sessionId"], coder.id);
        assert_eq!(me["workspace"]["id"], ws);
        let nobody = handle(&host, &user(None), "whoami", json!({})).expect("whoami");
        assert_eq!(nobody["kind"], "user");
        assert!(nobody["workspace"].is_null() && nobody["sessionId"].is_null(), "{nobody}");
    }

    /// Claude keeps a tool behind its tool search when the listing says so:
    /// the ones a harness has a lookalike of stay in the prompt, the rest
    /// arrive with the first search.
    #[test]
    fn the_listing_marks_the_tools_claude_loads_on_demand() {
        let store = store();
        let transcripts = TranscriptHub::new(store.clone());
        let ws = workspace(&store);
        let coder = Caller::from_session(bot(&store, &ws, "Coder"));
        let toolbox = Toolbox::default();
        toolbox.register(Arc::new(CatalogOnly(crate::session_tools::catalog)));
        toolbox.register(Arc::new(CatalogOnly(crate::browser_tools::catalog)));
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let out = handle(&host, &coder, "tools/list", json!({})).expect("list");
        let tool = |name: &str| out["tools"].as_array().unwrap().iter().find(|tool| tool["name"] == name).cloned().expect(name);
        for loaded in ["delegate", "send_message", "list_peers", "start_session", "read_session"] {
            assert!(tool(loaded).get("_meta").is_none(), "{loaded}");
        }
        for deferred in ["browser_act", "save_routine", "create_bot", "start_sessions"] {
            assert_eq!(tool(deferred)["_meta"]["anthropic/alwaysLoad"], false, "{deferred}");
        }
    }

    #[test]
    fn the_instructions_say_who_is_calling_and_no_gateway() {
        let toolbox = Toolbox::default();
        let bot = instructions(&toolbox, &someone("bot"));
        // A bot's prompt says the words; the user, calling from outside, hears them here.
        assert!(bot.starts_with("Your instructions describe these tools") && !bot.contains(GLOSSARY), "{bot}");
        assert!(instructions(&toolbox, &user(None)).contains(GLOSSARY));
        let shell = instructions(&toolbox, &someone("terminal"));
        assert_eq!(shell, bot, "everyone with a prompt of Crew's is pointed to it alike");
        for text in [&bot, &shell] {
            for gone in ["find_tool", "call_tool", "not listed"] {
                assert!(!text.contains(gone), "{gone}: {text}");
            }
        }
    }

    // ---------------------------------------------------------------
    // The workspace's description and rules, from a session.
    // ---------------------------------------------------------------

    /// A workspace with one session of each kind, `autonomy` the bot's and the terminal's.
    struct Place {
        store: Store,
        transcripts: TranscriptHub,
        workspace: String,
        bot: Session,
        shell: Session,
    }

    impl Place {
        fn new(autonomy: &str) -> Self {
            let store = store();
            let transcripts = TranscriptHub::new(store.clone());
            let workspace = workspace(&store);
            let make = |kind: &str, name: &str| {
                session::create(
                    &store,
                    workspace.clone(),
                    kind.into(),
                    name.into(),
                    "claude".into(),
                    "claude-opus-5".into(),
                    "You keep the notes.".into(),
                    autonomy.into(),
                )
                .expect("session")
            };
            let (bot, shell) = (make("bot", "Home"), make("terminal", "Shell"));
            Place { store, transcripts, workspace, bot, shell }
        }

        fn run(&self, who: &Session, user_wrote: bool, tool: &str, args: Value) -> Result<String, String> {
            let caller = Caller::from_session(session::get(&self.store, who.id.clone()).unwrap().unwrap());
            let out = call_in_turn(&self.store, &self.transcripts, &caller, tool, args, user_wrote).expect("call");
            if is_error(&out) {
                Err(body(&out))
            } else {
                Ok(body(&out))
            }
        }

        fn rules(&self) -> Vec<(i64, String)> {
            crate::rules::list(&self.store, crate::rules::Owner::Workspace(&self.workspace))
                .unwrap()
                .into_iter()
                .map(|rule| (rule.id, rule.body))
                .collect()
        }

        fn description(&self) -> String {
            crate::workspace::description(&self.store, &self.workspace).unwrap()
        }

        fn said(&self, who: &Session) -> Vec<String> {
            self.transcripts.read(&who.id, |blocks| {
                blocks.iter().filter(|b| b.role == crew_protocol::BlockRole::System).map(|b| b.text.clone()).collect()
            })
        }

        fn waiting(&self, who: &Session) -> Vec<crate::confirmations::Row> {
            crate::confirmations::pending(&self.store, &who.id).unwrap()
        }
    }

    const PUSH: &str = "Never push to the remote without asking me first.";

    /// Bots and the user's sessions have them; a subagent and the user at the command line do not.
    #[test]
    fn the_workspace_tools_are_for_bots_and_the_users_sessions() {
        let w = Place::new("auto");
        let kid = child(&w.store, &w.workspace);
        for tool in ["workspace_rules", "update_workspace_description", "set_workspace_icon"] {
            assert!(
                visible_names(CallerKind::Bot).contains(&tool) && visible_names(CallerKind::Terminal).contains(&tool),
                "{tool}"
            );
            assert!(
                !visible_names(CallerKind::Child).contains(&tool) && !visible_names(CallerKind::User).contains(&tool),
                "{tool}"
            );
            assert!(listed(&w.store, &w.transcripts, &w.bot).iter().any(|name| name == tool));
            assert!(listed(&w.store, &w.transcripts, &w.shell).iter().any(|name| name == tool));
            assert!(!listed(&w.store, &w.transcripts, &kid).iter().any(|name| name == tool));
            let refused = w.run(&kid, true, tool, json!({ "action": "add", "content": "x", "text": "x" })).unwrap_err();
            assert!(refused.starts_with(&format!("Unknown tool \"{tool}\"")), "{refused}");
        }
        let out = call_as(
            &w.store,
            &w.transcripts,
            &user(Some(&w.workspace)),
            "workspace_rules",
            json!({ "action": "add", "content": "x" }),
        )
        .expect("call");
        assert!(is_error(&out) && body(&out).starts_with("Unknown tool"), "{}", body(&out));
        assert!(w.rules().is_empty());
    }

    /// What the workspace says is the user's word: a session writes it only in a turn the user
    /// wrote in, however it is run.
    #[test]
    fn a_session_writes_to_the_workspace_only_when_the_user_asked_in_this_turn() {
        let w = Place::new("full");
        for who in [&w.bot, &w.shell] {
            let add = json!({ "action": "add", "content": PUSH });
            let refused = w.run(who, false, "workspace_rules", add).unwrap_err();
            assert!(refused.starts_with("What the workspace says is the user's."), "{refused}");
            let refused = w.run(who, false, "update_workspace_description", json!({ "text": "A shop." })).unwrap_err();
            assert!(refused.starts_with("What the workspace says is the user's."), "{refused}");
        }
        assert!(w.rules().is_empty() && w.description().is_empty());
        assert!(w.waiting(&w.bot).is_empty(), "a refusal leaves no card");
        // Wrong arguments are said before anything else.
        assert!(w.run(&w.bot, true, "workspace_rules", json!({})).unwrap_err().starts_with("action is required"));
        assert!(w
            .run(&w.bot, true, "workspace_rules", json!({ "action": "add" }))
            .unwrap_err()
            .starts_with("content is required"));
        assert!(w.run(&w.bot, true, "workspace_rules", json!({ "action": "remove" })).unwrap_err().starts_with("id is required"));
        assert!(w
            .run(&w.bot, true, "workspace_rules", json!({ "action": "remove", "id": "w9" }))
            .unwrap_err()
            .starts_with("No rule w9"));
        let long = "x".repeat(DESCRIPTION_MAX_CHARS + 1);
        assert!(w
            .run(&w.bot, true, "update_workspace_description", json!({ "text": long }))
            .unwrap_err()
            .contains("the most is 600"));
    }

    /// Without full the call waits on a card, and the card says where it goes; confirming adds,
    /// edits or removes against what is there then, and declining changes nothing.
    #[test]
    fn without_full_a_workspace_rule_waits_for_a_card_that_confirms_or_declines() {
        use crate::confirmations::{answer, render, untold};
        use crew_protocol::{ConfirmKind, ConfirmState};
        let w = Place::new("auto");
        for who in [&w.bot, &w.shell] {
            let pending = w.run(who, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
            assert!(pending.contains("\"pending\": true") && pending.contains("Not saved yet"), "{pending}");
            assert!(w.rules().is_empty(), "nothing moved before the answer");
            let card = w.waiting(who).remove(0);
            assert_eq!((card.request.kind, card.request.action.as_str()), (ConfirmKind::WorkspaceRules, "add"));
            // The block in the chat names the destination.
            let line = format!("Waiting for the user to confirm: save for the whole workspace: \"{PUSH}\"");
            assert!(w.said(who).contains(&line), "{:?}", w.said(who));
            // Asking again for the same words is the card that is there.
            w.run(who, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
            assert_eq!(w.waiting(who).len(), 1);
            assert_eq!(answer(&w.store, &w.transcripts, &card.id, false).unwrap(), ConfirmState::Declined);
            assert!(w.rules().is_empty(), "declining changes nothing");
        }
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
        let card = w.waiting(&w.bot).remove(0);
        assert_eq!(answer(&w.store, &w.transcripts, &card.id, true).unwrap(), ConfirmState::Applied);
        assert_eq!(w.rules(), [(1, PUSH.to_string())]);
        // The bot hears what became of it, with the id.
        let heard = render(&untold(&w.store, &w.bot.id));
        assert!(
            heard.contains("kind=\"workspace_rules\"") && heard.contains("It is saved as w1 in the workspace's rules."),
            "{heard}"
        );
        // Saying it again is the rule that is there.
        assert_eq!(w.run(&w.bot, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap(), "already w1");

        // Editing, and removing, through the card; both revalidate.
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "edit", "id": "w1", "content": "Never push without asking." }))
            .unwrap();
        let edit = w.waiting(&w.bot).remove(0);
        assert_eq!(edit.request.before.as_deref(), Some(PUSH));
        assert_eq!(answer(&w.store, &w.transcripts, &edit.id, true).unwrap(), ConfirmState::Applied);
        assert_eq!(w.rules(), [(1, "Never push without asking.".to_string())]);
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "remove", "id": 1 })).unwrap();
        let remove = w.waiting(&w.bot).remove(0);
        // The user rewrites the rule in the window between the ask and the answer.
        crate::rules::apply(
            &w.store,
            crate::rules::Owner::Workspace(&w.workspace),
            vec![crate::rules::Change::Edit { id: 1, body: "Mine now.".into() }],
        )
        .unwrap()
        .unwrap();
        assert_eq!(answer(&w.store, &w.transcripts, &remove.id, true).unwrap(), ConfirmState::Stale);
        assert_eq!(w.rules(), [(1, "Mine now.".to_string())], "a stale one touches nothing");
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "remove", "id": "w1" })).unwrap();
        let remove = w.waiting(&w.bot).remove(0);
        assert_eq!(answer(&w.store, &w.transcripts, &remove.id, true).unwrap(), ConfirmState::Applied);
        assert!(w.rules().is_empty());
    }

    /// With full there is no card: it is made at once and the chat says where it went.
    #[test]
    fn with_full_a_workspace_rule_is_made_at_once_and_the_chat_says_where() {
        let w = Place::new("full");
        let done = w.run(&w.bot, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
        assert_eq!(done, "added w1 to the workspace's rules");
        assert_eq!(w.rules(), [(1, PUSH.to_string())]);
        assert!(w.waiting(&w.bot).is_empty());
        assert_eq!(w.said(&w.bot), [format!("Saved for the whole workspace: \"{PUSH}\"")]);

        assert_eq!(
            w.run(&w.bot, true, "workspace_rules", json!({ "action": "edit", "id": "w1", "content": "Never push." })).unwrap(),
            "edited w1"
        );
        assert_eq!(w.run(&w.bot, true, "workspace_rules", json!({ "action": "remove", "id": "w1" })).unwrap(), "removed w1");
        assert!(w.rules().is_empty());
        assert_eq!(
            w.said(&w.bot)[1..],
            ["Workspace rule changed: \"Never push.\"", "Removed from the workspace rules: \"Never push.\""]
        );

        // The user's own session gets the same, in its own chat.
        let done =
            w.run(&w.shell, true, "update_workspace_description", json!({ "text": "A Rust daemon and its window." })).unwrap();
        assert_eq!(done, "Workspace description changed");
        assert_eq!(w.description(), "A Rust daemon and its window.");
        assert_eq!(w.said(&w.shell), ["Workspace description changed: \"A Rust daemon and its window.\""]);
        assert_eq!(
            w.run(&w.shell, true, "update_workspace_description", json!({ "text": "A Rust daemon and its window." })).unwrap(),
            "Workspace description unchanged"
        );
    }

    /// The description goes through the card too, and confirming applies it only if it is still the one
    /// the agent saw.
    #[test]
    fn the_workspace_description_waits_for_a_card_and_confirms_against_what_is_there() {
        use crate::confirmations::answer;
        use crew_protocol::ConfirmState;
        let w = Place::new("auto");
        crate::workspace::set_description(&w.store, &w.workspace, "A shop.").unwrap();
        let pending = w.run(&w.bot, true, "update_workspace_description", json!({ "text": "A shop and its admin." })).unwrap();
        assert!(pending.contains("Not applied yet"), "{pending}");
        assert_eq!(w.description(), "A shop.");
        let card = w.waiting(&w.bot).remove(0);
        assert_eq!(card.request.before.as_deref(), Some("A shop."));
        assert_eq!(answer(&w.store, &w.transcripts, &card.id, true).unwrap(), ConfirmState::Applied);
        assert_eq!(w.description(), "A shop and its admin.");

        w.run(&w.bot, true, "update_workspace_description", json!({ "text": "Something else." })).unwrap();
        let card = w.waiting(&w.bot).remove(0);
        crate::workspace::set_description(&w.store, &w.workspace, "Mine now.").unwrap();
        assert_eq!(answer(&w.store, &w.transcripts, &card.id, true).unwrap(), ConfirmState::Stale);
        assert_eq!(w.description(), "Mine now.");
    }

    /// An SVG that is its own colour, so each is another image.
    fn drawing(place: &Place, name: &str, fill: &str) -> std::path::PathBuf {
        let folder = crate::workspace::get(&place.store, place.workspace.clone()).unwrap().unwrap().path;
        let file = std::path::Path::new(&folder).join(name);
        std::fs::write(&file, format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 8 8\" fill=\"{fill}\"/>"))
            .unwrap();
        file
    }

    fn copies(place: &Place) -> usize {
        std::fs::read_dir(place.store.dir().unwrap().join("workspace-icons/proposed")).map(|dir| dir.count()).unwrap_or(0)
    }

    /// The icon goes through the same gate as the description and the rules: full autonomy changes it at once.
    #[test]
    fn with_full_autonomy_the_workspace_icon_changes_at_once() {
        use crate::workspace_icon::{kept, Choice};
        let w = Place::new("full");
        let logo = drawing(&w, "mark.svg", "red");
        let set = |who: &Session, args: Value| w.run(who, true, "set_workspace_icon", args);
        let refused = w.run(&w.bot, false, "set_workspace_icon", json!({ "from": "initials" })).unwrap_err();
        assert!(refused.starts_with("What the workspace says is the user's."), "{refused}");

        assert_eq!(set(&w.bot, json!({ "from": "repo", "path": logo })).unwrap(), "Workspace icon changed");
        assert_eq!(kept(&w.store, &w.workspace).unwrap().path, "mark.svg");
        assert_eq!(set(&w.bot, json!({ "from": "repo", "path": logo })).unwrap(), "Workspace icon unchanged");
        assert_eq!(set(&w.shell, json!({ "from": "upload", "file": logo })).unwrap(), "Workspace icon changed");
        assert_eq!(set(&w.shell, json!({ "from": "upload", "file": logo })).unwrap(), "Workspace icon unchanged");
        assert_eq!(set(&w.shell, json!({ "from": "initials" })).unwrap(), "Workspace icon changed");
        assert_eq!(kept(&w.store, &w.workspace).unwrap().choice, Choice::Initials);
        assert!(w.waiting(&w.bot).is_empty() && w.waiting(&w.shell).is_empty(), "no card");
        assert_eq!(copies(&w), 0);
        assert_eq!(w.said(&w.bot), ["Workspace icon changed"]);

        assert!(set(&w.bot, json!({})).unwrap_err().starts_with("from is required"));
        assert!(set(&w.bot, json!({ "from": "repo" })).unwrap_err().starts_with("path is required"));
        assert!(set(&w.bot, json!({ "from": "upload" })).unwrap_err().starts_with("file is required"));
        assert!(set(&w.bot, json!({ "from": "web" })).unwrap_err().starts_with("Unknown from"));
        assert!(set(&w.bot, json!({ "from": "repo", "path": "/etc/hosts" })).unwrap_err().contains("not in this workspace"));
    }

    /// Without full it waits with a copy of the image: confirming applies what the user saw, whatever became of the
    /// file, and no answer leaves the copy behind.
    #[test]
    fn the_workspace_icon_waits_for_a_card_and_applies_the_image_it_showed() {
        use crate::confirmations::{answer, settle_own};
        use crate::workspace_icon::{kept, read_image, upload_file, Choice};
        use crew_protocol::{ConfirmKind, ConfirmState};
        let w = Place::new("auto");
        let logo = drawing(&w, "mark.svg", "red");
        let seen = read_image(&logo).unwrap();
        let ask = |args: Value| {
            let pending = w.run(&w.bot, true, "set_workspace_icon", args).unwrap();
            assert!(pending.contains("Not applied yet"), "{pending}");
            w.waiting(&w.bot).pop().expect("a card").id
        };
        let kept = || kept(&w.store, &w.workspace).unwrap();

        // Declined: nothing moves.
        let id = ask(json!({ "from": "repo", "path": "mark.svg" }));
        let card = crate::confirmations::pending_cards(&w.store, &w.bot.id).unwrap().remove(0).confirm.unwrap();
        assert_eq!(
            (card.kind, card.action.as_str(), card.body.as_deref()),
            (ConfirmKind::WorkspaceIcon, "repo", Some("mark.svg"))
        );
        assert_eq!(read_image(std::path::Path::new(&card.image.unwrap())).as_ref(), Some(&seen));
        assert_eq!(kept().choice, Choice::Auto);
        assert_eq!(answer(&w.store, &w.transcripts, &id, false).unwrap(), ConfirmState::Declined);
        assert_eq!((kept().choice, copies(&w)), (Choice::Auto, 0));

        // Confirmed with the file as it was: the icon is that file.
        let id = ask(json!({ "from": "repo", "path": "mark.svg" }));
        assert_eq!(answer(&w.store, &w.transcripts, &id, true).unwrap(), ConfirmState::Applied);
        assert_eq!((kept().choice, kept().path.as_str(), copies(&w)), (Choice::Repo, "mark.svg", 0));

        // Changed after it was proposed, or gone: what was seen.
        for from in ["repo", "upload"] {
            w.run(&w.bot, true, "set_workspace_icon", json!({ "from": "initials" })).unwrap();
            let id = w.waiting(&w.bot).pop().unwrap().id;
            answer(&w.store, &w.transcripts, &id, true).unwrap();
            drawing(&w, "mark.svg", "red");
            let id = ask(json!({ "from": from, "path": "mark.svg", "file": logo }));
            if from == "repo" {
                drawing(&w, "mark.svg", "blue");
            } else {
                std::fs::remove_file(&logo).unwrap();
            }
            assert_eq!(answer(&w.store, &w.transcripts, &id, true).unwrap(), ConfirmState::Applied, "{from}");
            assert_eq!(kept().choice, Choice::Upload, "{from}");
            assert_eq!(read_image(&upload_file(&w.store, &w.workspace).unwrap()).as_ref(), Some(&seen), "{from}");
            assert_eq!(copies(&w), 0);
        }

        // Another request takes the place of the one that waits, and its copy.
        drawing(&w, "mark.svg", "green");
        let first = ask(json!({ "from": "repo", "path": "mark.svg" }));
        drawing(&w, "other.svg", "gold");
        let second = ask(json!({ "from": "upload", "file": "other.svg" }));
        assert_eq!((w.waiting(&w.bot).len(), copies(&w)), (1, 1));
        assert_eq!(crate::confirmations::get(&w.store, &first).unwrap().unwrap().state, ConfirmState::Replaced);
        // The user picked one in the window meanwhile.
        crate::workspace_icon::choose(&w.store, &w.workspace, Choice::Initials, None).unwrap();
        assert_eq!(answer(&w.store, &w.transcripts, &second, true).unwrap(), ConfirmState::Stale);
        assert_eq!((kept().choice, copies(&w)), (Choice::Initials, 0));

        // A session deleted with a card waiting takes its row; its copy goes at the next start.
        ask(json!({ "from": "repo", "path": "mark.svg" }));
        session::delete(&w.store, w.bot.id.clone()).unwrap();
        settle_own(&w.store, &w.transcripts);
        assert_eq!(copies(&w), 0);
    }

    /// Home is the window's own: it has no icon to change.
    #[test]
    fn home_keeps_crew_s_icon() {
        let mut w = Place::new("full");
        let home = crate::workspace::home(&w.store).unwrap().id;
        w.bot = bot(&w.store, &home, "Homie");
        let refused = w.run(&w.bot, true, "set_workspace_icon", json!({ "from": "initials" })).unwrap_err();
        assert!(refused.starts_with("Home always shows"), "{refused}");
    }

    /// A page that shows the workspace's description and rules reads them again when a session writes them,
    /// once the change is committed; a change that was refused or went stale tells nobody.
    #[test]
    fn a_session_writing_the_workspace_tells_the_window_once_it_is_made() {
        use crate::workspace_edit::{apply_rule, Wrote};
        let w = Place::new("full");
        let heard = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = heard.clone();
        w.store.set_listener(std::sync::Arc::new(move |what| {
            if let crate::store::Changed::Workspace(id) = what {
                log.lock().unwrap().push(id.to_string());
            }
        }));
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
        w.run(&w.shell, true, "update_workspace_description", json!({ "text": "A shop." })).unwrap();
        assert_eq!(*heard.lock().unwrap(), [w.workspace.clone(), w.workspace.clone()]);
        // The rule is not the one the agent saw: nothing is written and nobody is told.
        let stale = apply_rule(
            &w.store,
            &w.bot.id,
            &w.workspace,
            crate::rules::Change::Edit { id: 1, body: "Never push.".into() },
            Some("Something it never saw."),
        )
        .unwrap();
        assert_eq!(stale, Wrote::Stale);
        assert_eq!(w.rules(), [(1, PUSH.to_string())]);
        // An id that is not there is refused, and tells nobody either.
        assert!(w.run(&w.bot, true, "workspace_rules", json!({ "action": "remove", "id": "w9" })).is_err());
        assert_eq!(heard.lock().unwrap().len(), 2);
    }

    /// What the agent changed itself it knows: the next turn does not tell it back as a note, but a
    /// session that did not know the workspace as it was keeps what it had, and is told it whole.
    #[test]
    fn what_a_session_wrote_to_the_workspace_is_not_told_back_to_it() {
        let w = Place::new("full");
        let seen = |who: &Session| crate::prompt_state::get(&w.store, &who.id).unwrap().seen.workspace;
        let digest = || crate::prompts::workspace_digest(crate::prompts::Workspace::read(&w.store, &w.workspace).as_ref());
        let put = |who: &Session, workspace: String| {
            let seen = crate::prompts::Parts { workspace, ..Default::default() };
            crate::prompt_state::put(
                &w.store,
                &who.id,
                &crate::prompt_state::Frozen { conversation: Some("c".into()), text: "t".into(), seen: seen.clone(), base: seen },
            );
        };
        put(&w.bot, digest());
        put(&w.shell, "something older".into());
        w.run(&w.bot, true, "workspace_rules", json!({ "action": "add", "content": PUSH })).unwrap();
        assert_eq!(seen(&w.bot), digest(), "it was up to date and wrote: it knows");
        w.run(&w.shell, true, "update_workspace_description", json!({ "text": "A shop." })).unwrap();
        assert_eq!(seen(&w.shell), "something older", "it did not know the workspace as it was: still told");
        assert_ne!(seen(&w.bot), digest(), "the bot did not write the description: it is told it");
    }
}

#[cfg(test)]
mod effort_env_tests {
    use super::effort_from_env;

    /// `CREW_DEFAULT_EFFORT` reaches the providers that take an effort, and
    /// only when it says something.
    #[test]
    fn the_environments_effort_is_for_claude_and_codex_only() {
        let low = || Some(" low ".to_string());
        assert_eq!(effort_from_env("claude", low()).as_deref(), Some("low"));
        assert_eq!(effort_from_env("codex", low()).as_deref(), Some("low"));
        assert_eq!(effort_from_env("opencode", low()), None);
        assert_eq!(effort_from_env("claude", Some(String::new())), None);
        assert_eq!(effort_from_env("claude", None), None);
    }
}
