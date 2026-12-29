//! Sessions and messaging as MCP tools: who is there (`list_peers`), write to
//! one (`send_message`), hand a job to a subagent (`delegate`), start a
//! separate session (`start_session`), read what a subagent did, stop it.
//!
//! The words, as every model that reads these tools is told: a bot is a
//! persistent identity Crew keeps; a session is one provider CLI and can be
//! thrown away. A subagent is a session `delegate` starts for the session that
//! started it: it is that session's child, and each turn its parent starts
//! ends with a final message, its report, which wakes a bot parent or a session parent;
//! a session may also read it, or wait for it with `wait: true`.
//! An independent session is one `start_session` starts: a top-level chat
//! session that is the user's, returns its result to nobody and records who launched it.
//!
//! `send_message` writes to any bot or session in the workspace but the
//! caller itself, as long as the target's autonomy is not above the caller's
//! (the user is exempt); one that has exited is resumed on its conversation. The mailbox is the queue:
//! idle, the reader starts on it now; busy, it goes into the running turn
//! where the CLI can take that (a steer, the default), else it waits for the
//! turn to end, as it does with `steer: false`. To a subagent waiting on a
//! question, it is the answer.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crew_protocol::{ApprovalDecision, Block, BlockRole, ToolStatus, TurnStart};
use serde_json::{json, Value};

use crate::caller::Caller;
use crate::mailbox;
use crate::session::{self, Session};
use crate::session_events::{self, Event, Signal};
use crate::store::{now_millis, Store};
use crate::tools::{cli, provider_models, provider_names, text, unknown_model, Audience, Tool, ToolFamily, ToolOutput};
use crate::turns::{Ask, Raised, TurnHost, STEERABLE};
use crate::worktree::Worktree;

pub mod remote;

/// Most sessions one `start_sessions` call starts.
pub const BATCH_MAX: usize = 20;
/// Longest `request_id`.
const REQUEST_ID_MAX: usize = 128;

/// The call's `request_id`, if it gave one.
fn request_id(args: &Value) -> Result<Option<String>, String> {
    match args.get("request_id") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(id)) if id.trim().is_empty() => Ok(None),
        Some(Value::String(id)) if id.trim().chars().count() <= REQUEST_ID_MAX => Ok(Some(id.trim().to_string())),
        Some(_) => Err(format!("request_id is a string of at most {REQUEST_ID_MAX} characters")),
    }
}

/// How long `start_session` with `wait` blocks by default, and at most. The
/// MCP shim gives the call that long and a margin more (`mcp::call_timeout`).
pub const WAIT_DEFAULT_S: u64 = 600;
pub const WAIT_MAX_S: u64 = 3600;
/// What `read_session` hands back without `max_bytes`, and at most.
const READ_DEFAULT: usize = 16 * 1024;
const READ_MAX: usize = 256 * 1024;
/// How many blocks `around` reads either side of its block, by default and at most.
const AROUND_DEFAULT: u64 = 5;
const AROUND_MAX: u64 = 50;
/// Hits a search answers, by default and at most.
const HITS_DEFAULT: u64 = 8;
/// `list_peers`: rows to a page, by default and at most; what `filter` takes.
/// The bounds of the choices a bot draws under a message to the user.
const CHOICES: std::ops::RangeInclusive<usize> = 2..=5;
const CHOICE_LABEL_CHARS: usize = 60;
const CHOICE_DESCRIPTION_CHARS: usize = 120;

/// `send_message`'s `options`, as the block keeps them. A bare string is a label. None when it was not given.
fn choices_of(value: Option<&Value>) -> Result<Option<Vec<crew_protocol::QuestionOption>>, String> {
    let items = match value {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(items)) => items,
        Some(_) => return Err("options is a list: each choice {label, description?}.".into()),
    };
    let count = || format!("options takes {} to {} choices with different labels.", CHOICES.start(), CHOICES.end());
    if !CHOICES.contains(&items.len()) {
        return Err(count());
    }
    let mut out: Vec<crew_protocol::QuestionOption> = Vec::with_capacity(items.len());
    for item in items {
        let (label, description) = match item {
            Value::String(label) => (Some(label.as_str()), None),
            other => (other.get("label").and_then(Value::as_str), other.get("description").and_then(Value::as_str)),
        };
        // One line each: the row draws it as a name, and the label comes back as the user's message.
        let label = crate::rules::tidy(label.unwrap_or_default());
        if label.is_empty() || label.chars().count() > CHOICE_LABEL_CHARS {
            return Err(format!("Each choice needs a label of 1 to {CHOICE_LABEL_CHARS} characters."));
        }
        if crate::blocks::is_no_reply(&label) {
            return Err(format!("{} is how a turn ends, not a choice.", crate::blocks::NO_REPLY));
        }
        let description = description.map(crate::rules::tidy).filter(|text| !text.is_empty());
        if description.as_ref().is_some_and(|text| text.chars().count() > CHOICE_DESCRIPTION_CHARS) {
            return Err(format!("A choice's description is at most {CHOICE_DESCRIPTION_CHARS} characters."));
        }
        if out.iter().any(|seen| seen.label.to_lowercase() == label.to_lowercase()) {
            return Err(count());
        }
        out.push(crew_protocol::QuestionOption { label, description });
    }
    Ok(Some(out))
}

/// What a bot's `send_message` takes as `to` for the user.
const TO_USER: &str = "user";
const PEERS_DEFAULT: u64 = 30;
const PEERS_MAX: u64 = 100;
const PEER_FILTERS: [&str; 4] = ["bots", "subagents", "sessions", "all"];
const HITS_MAX: u64 = 50;
/// A hit's snippet, in tokens, and the length under which a hit is its whole message.
const SNIPPET_TOKENS: u32 = 40;
const WHOLE_CHARS: usize = 1_500;
/// The neighbours the best hit comes with, either side.
const TOP_WINDOW: usize = 3;

/// Which of the two tools is starting a session.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Start {
    /// A subagent: the caller's child, which reports to it.
    Delegate,
    /// A separate session of the user's, which returns its result to nobody.
    Launch,
}

type Made = Arc<dyn Fn(&Session) + Send + Sync>;
/// The daemon's part of deleting a session: `release` lets go of
/// what only it holds (the session's terminal, its token, its browser tabs);
/// `gone` tells every window the sessions are no longer listed.
pub struct Retirement {
    pub release: Arc<dyn Fn(&str) + Send + Sync>,
    pub gone: Arc<dyn Fn(&[String]) + Send + Sync>,
}

/// Its repository, its branch, and the workspace it is for.
type MakeWorktree = Arc<dyn Fn(&str, &str, &str) -> Result<Worktree, String> + Send + Sync>;

pub struct SessionTools {
    store: Store,
    turns: TurnHost,
    signal: Signal,
    /// Tells the window a session was made, so it lists it at once (and opens
    /// a handoff's terminal).
    on_created: Made,
    /// `workspace::add_worktree`, as an argument so a test puts worktrees elsewhere.
    make_worktree: MakeWorktree,
    /// Start requests being made right now, by caller and `request_id`, so a
    /// retry that overlaps its first call does not start everything twice.
    in_flight: Mutex<HashSet<String>>,
    /// What the daemon does when a session is deleted, beyond
    /// what the turn host knows.
    retirement: OnceLock<Retirement>,
    /// The way to the agents on other machines.
    elsewhere: OnceLock<Arc<dyn remote::Elsewhere>>,
}

/// Said to a parent that still names `ask_user`.
const ASK_USER_GONE: &str = "decision is allow or deny. There is no ask_user: allowing what your autonomy does not cover \
     asks whoever is above you by itself. To ask the user something yourself, use your own question tool.";

/// What a caller may ask a session to run with, least first. `ask` and
/// `edits`, which Crew no longer has, are auto.
fn autonomy_rank(autonomy: &str) -> Option<u8> {
    match autonomy {
        "auto" | "ask" | "edits" => Some(0),
        "full" => Some(1),
        _ => None,
    }
}

/// A row of `list_peers`.
#[derive(Clone, Copy)]
enum Peer<'a> {
    Here(&'a Session),
    There(&'a remote::There),
}

impl SessionTools {
    pub fn new(turns: TurnHost, on_created: Made) -> Self {
        let store = turns.store().clone();
        let add = move |path: &str, branch: &str, workspace: &str| {
            crate::workspace::add_worktree(&store, path, branch, Some(workspace))
        };
        Self::with_worktrees(turns, on_created, Arc::new(add))
    }

    pub fn with_worktrees(turns: TurnHost, on_created: Made, make_worktree: MakeWorktree) -> Self {
        Self {
            store: turns.store().clone(),
            signal: turns.waiters(),
            turns,
            on_created,
            make_worktree,
            in_flight: Mutex::new(HashSet::new()),
            retirement: OnceLock::new(),
            elsewhere: OnceLock::new(),
        }
    }

    /// With what the daemon does to retire a session (see [`Retirement`]).
    pub fn set_retirement(&self, retirement: Retirement) {
        let _ = self.retirement.set(retirement);
    }

    /// The subagent `id`, if this caller may drive it: one it started, or any
    /// at all for the user. A bot and a session of the user's are refused with
    /// what reaches them instead.
    fn owned(&self, caller: &Caller, id: &str) -> Result<Session, String> {
        let workspace = caller.workspace_id()?;
        let found = session::get(&self.store, id.trim().to_string())?
            .filter(|row| row.workspace_id == workspace)
            .ok_or_else(|| format!("No session {id} in this workspace. list_peers has who is here."))?;
        match found.kind.as_str() {
            "bot" => {
                return Err(format!(
                    "{id} is the bot {}: reach it with send_message. A bot is written to, not driven as a session.",
                    found.name
                ))
            }
            "terminal" => {
                return Err(format!(
                    "{id} is a session of the user's, not a subagent of yours: reach it with send_message. \
                     read_session and stop_session are for the subagents you start with delegate."
                ))
            }
            _ => {}
        }
        if matches!(caller, Caller::User { .. }) || caller.session_id() == found.parent_id.as_deref() {
            return Ok(found);
        }
        Err(format!(
            "{} ({id}) was started by {}, not by you: only whoever started a session, or the user, can drive it.",
            found.name,
            self.who(found.parent_id.as_deref())
        ))
    }

    /// Any session or bot in the caller's workspace, to read.
    fn visible(&self, caller: &Caller, id: &str) -> Result<Session, String> {
        let workspace = caller.workspace_id()?;
        session::get(&self.store, id.trim().to_string())?
            .filter(|row| row.workspace_id == workspace)
            .ok_or_else(|| format!("No session {id} in this workspace. list_peers has who is here."))
    }

    /// Whether the caller is the one a session reports to, whose `seen` it is.
    fn is_owner(caller: &Caller, row: &Session) -> bool {
        match caller {
            Caller::User { .. } => row.kind == "child" && row.parent_id.is_none(),
            _ => row.parent_id.is_some() && caller.session_id() == row.parent_id.as_deref(),
        }
    }

    /// The owner has now seen `row` up to `cursor`: the next wait starts
    /// there, and a report or question of what it has now seen, still waiting
    /// in a bot parent's box, is set aside. A message the session wrote is not.
    fn saw(&self, caller: &Caller, row: &Session, cursor: i64) {
        if !Self::is_owner(caller, row) {
            return;
        }
        let _ = session_events::mark_seen(&self.store, &row.id, cursor);
        if let Some(parent) = row.parent_id.as_deref() {
            let seen = session_events::seen(&self.store, &row.id).unwrap_or(cursor);
            let _ = mailbox::take_back(&self.store, parent, &row.id, seen);
        }
    }

    /// A session id as "Name (bot id)"; `None` is the user.
    fn who(&self, session_id: Option<&str>) -> String {
        let Some(id) = session_id else {
            return "the user".to_string();
        };
        match session::get(&self.store, id.to_string()) {
            Ok(Some(row)) => Caller::from_session(row).label(),
            _ => format!("a session since deleted ({id})"),
        }
    }

    /// The request to use the user's browser a session's own call waits on, if any.
    fn pending_browser(&self, row: &Session) -> Option<crew_protocol::BrowserAccessRequest> {
        self.turns.browser_access()?.pending_of(&row.id)
    }

    /// Whether the user has something to answer in `row`'s chat: its own, or
    /// what it asks them for its subagents.
    fn waits_on_user(&self, row: &Session) -> bool {
        let browser = self.turns.browser_access().is_some_and(|access| access.asked_in(&row.id));
        browser || row.status == "needs-input" || (!self.turns.is_running(&row.id) && self.turns.has_card(&row.id))
    }

    /// Whether `caller` may allow what a subagent asks: the user always, a
    /// session when it could do the same itself, so autonomy cannot be borrowed.
    fn may_allow(&self, caller: &Caller) -> bool {
        match caller.session() {
            Some(me) => crate::turns::may_allow(&self.turns.effective_autonomy(me)),
            None => true,
        }
    }

    /// Whether what `row` asked is `caller`'s to decide: the user's, that of
    /// whoever started it, or of whom it has gone up to since.
    fn drives(caller: &Caller, row: &Session, ask: Option<&Ask>) -> bool {
        match caller.session_id() {
            None => matches!(caller, Caller::User { .. }),
            Some(me) => {
                row.kind == "child" && (row.parent_id.as_deref() == Some(me) || ask.is_some_and(|ask| ask.has_reached(me)))
            }
        }
    }

    /// How `caller` can act on an approval `row` waits on.
    fn approval_note(&self, caller: &Caller, row: &Session, ask: &Ask) -> String {
        if !Self::drives(caller, row, Some(ask)) {
            return "Whoever started it decides it.".into();
        }
        let decide = format!("send_message to {} with decision allow or deny.", row.id);
        if self.may_allow(caller) {
            return decide;
        }
        if ask.is_with_the_user() {
            return "The user has it on a card in the chat at the top. You can still deny it.".into();
        }
        let above = match caller {
            Caller::Child(_) => "Your autonomy does not cover it, so allow passes it to whoever started you.",
            Caller::Routine { .. } => {
                "Your autonomy does not cover it and no user reads this run, so deny it, or tell it another way."
            }
            _ => "Your autonomy does not cover it, so allow asks the user, on a card in your chat.",
        };
        format!("{decide} {above}")
    }

    /// What `row` still waits on after one answer: its letters are set aside
    /// as read with that one, so it is said here.
    fn also_asks(&self, row: &Session) -> String {
        if let Some(ask) = self.turns.ask_of(&row.id, false) {
            return format!(" It also waits on an approval, decided the same way:\n{}", mailbox::approval_text(&ask.request));
        }
        match self.turns.ask_of(&row.id, true) {
            Some(ask) => format!(" It also waits on a question, answered with text:\n{}", mailbox::questions_text(&ask.request)),
            None => String::new(),
        }
    }

    /// The status as another reads it. A subagent never waits on the user:
    /// it waits on whoever started it, and the chat at the top on the user.
    fn peer_status(&self, row: &Session) -> String {
        if row.kind == "child" {
            if self.turns.ask_of(&row.id, true).is_some() {
                return "question".into();
            }
            if self.turns.ask_of(&row.id, false).is_some() {
                return "approval".into();
            }
        } else if self.waits_on_user(row) {
            return "waiting_for_user".into();
        }
        match row.status.as_str() {
            "starting" | "needs-input" => "working".into(),
            "done" => "idle".into(),
            other => other.to_string(),
        }
    }

    /// Whether `caller` may write to `target`, and if not, why. Any bot or
    /// session in the workspace takes a letter, but not from itself, and not
    /// from a caller with less autonomy than the target has: a session that
    /// has to ask could otherwise hand work to one that does not. The user is
    /// exempt. A session that has exited has no turn to interrupt.
    fn may_write(&self, caller: &Caller, target: &Session) -> Result<(), String> {
        self.reach(caller, target, false)
    }

    /// Whether `caller` may send `target` a letter: as `may_write`, except
    /// that a letter to a session that has exited, subagent or not, resumes
    /// it on its conversation (plan decision 14), and a subagent may always
    /// write to the session that started it, since its reports reach that
    /// parent anyway.
    fn may_send(&self, caller: &Caller, target: &Session) -> Result<(), String> {
        self.reach(caller, target, true)
    }

    fn reach(&self, caller: &Caller, target: &Session, letter: bool) -> Result<(), String> {
        if caller.session_id() == Some(target.id.as_str()) {
            return Err("That is you. Nothing writes to itself: carry on in this turn, or to come back to something later, \
                 offer the user a routine with a once schedule."
                .into());
        }
        if target.status == "exited" && !letter {
            return Err(format!(
                "{} has exited, so there is no turn to reach. A message with send_message resumes it.",
                target.name
            ));
        }
        let to_my_parent = letter
            && match caller {
                Caller::Child(me) => me.parent_id.as_deref() == Some(target.id.as_str()),
                _ => false,
            };
        if !matches!(caller, Caller::User { .. }) && !to_my_parent {
            let (mine, theirs) = (caller.autonomy(), target.autonomy.as_str());
            if autonomy_rank(theirs).unwrap_or(0) > autonomy_rank(mine).unwrap_or(0) {
                return Err(format!(
                    "{} ({}) runs with {theirs} autonomy and you with {mine}: a session cannot write to one that is \
                     allowed more than it is. Ask the user, who can.",
                    target.name, target.id
                ));
            }
        }
        Ok(())
    }

    /// Whether a subagent's report starts a turn of `caller`'s: a bot's, a
    /// session's or another subagent's.
    fn woken_by_reports(caller: &Caller) -> bool {
        matches!(caller, Caller::Bot(_) | Caller::Terminal(_) | Caller::Child(_) | Caller::Routine { .. })
    }

    /// Who `to` is: a bot or a session in this workspace, by id. A name is
    /// answered with the id it meant: names are the user's and go stale.
    fn find_peer(&self, caller: &Caller, to: &str) -> Result<Session, String> {
        let to = to.trim();
        let rows = session::list(&self.store, caller.workspace_id()?.to_string())?;
        if let Some(found) = rows.iter().find(|row| row.id == to) {
            return Ok(found.clone());
        }
        let named: Vec<&Session> = rows.iter().filter(|row| row.name.eq_ignore_ascii_case(to)).collect();
        if !named.is_empty() {
            return Err(format!(
                "Peers are addressed by id, not by name. {}",
                named.iter().map(|row| format!("{} is {}.", row.name, row.id)).collect::<Vec<_>>().join(" ")
            ));
        }
        let bots: Vec<String> =
            rows.iter().filter(|row| row.kind == "bot").map(|row| format!("{} {}", row.name, row.id)).collect();
        Err(format!(
            "No bot or session {to} in this workspace. list_peers has the ids{}",
            if bots.is_empty() { ".".to_string() } else { format!("; the bots: {}", bots.join(", ")) }
        ))
    }

    /// `list_peers`: who the caller may need, one row to a line. Without a filter that is
    /// the bots, the caller's own subagents that have not exited, and the sessions that are
    /// working or waiting; `hidden` says how many the rest are. A row leaves out what holds
    /// for most (`worktree` of the main checkout, `write: true`), so what is there is what
    /// differs. The answer is JSON, one row per line, for a reader and for `crew peers` alike.
    fn peers(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let filter = text(args.get("filter"));
        if let Some(filter) = filter.as_deref() {
            if !PEER_FILTERS.contains(&filter) {
                return Err(format!("filter is one of {}, not \"{filter}\".", PEER_FILTERS.join(", ")));
            }
        }
        let query = text(args.get("q")).map(|q| q.to_lowercase());
        let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(PEERS_DEFAULT).clamp(1, PEERS_MAX) as usize;
        let from = match text(args.get("cursor")) {
            None => 0,
            Some(cursor) => cursor.parse::<usize>().map_err(|_| "cursor is the next value of an earlier answer.".to_string())?,
        };

        let workspace = caller.workspace_id()?.to_string();
        let rows = session::list(&self.store, workspace.clone())?;
        // Another machine's subagents are nobody's here.
        let (there, unasked) = if filter.as_deref() == Some("subagents") { Default::default() } else { self.there(caller)? };
        let me = caller.session_id();
        let group = |row: &Peer| match row {
            Peer::Here(row) if row.kind == "bot" => 0,
            Peer::Here(row) if row.kind == "child" => 1,
            Peer::There(row) if row.agent.kind == "bot" => 0,
            _ => 2,
        };
        // A search looks everywhere, unless a filter narrows it.
        let everywhere = filter.as_deref() == Some("all") || (filter.is_none() && query.is_some());
        let wanted = |row: &Peer| match filter.as_deref() {
            Some("bots") => group(row) == 0,
            Some("subagents") => group(row) == 1,
            Some("sessions") => group(row) == 2,
            _ if everywhere => true,
            _ => match (group(row), row) {
                (0, _) => true,
                (1, Peer::Here(row)) => row.parent_id.as_deref() == me && me.is_some() && row.status != "exited",
                (_, Peer::Here(row)) => !matches!(row.status.as_str(), "idle" | "done" | "exited"),
                (_, Peer::There(row)) => row.is_busy(),
            },
        };
        let matches = |row: &Peer| {
            query.as_deref().is_none_or(|query| {
                let haystack = match row {
                    Peer::Here(row) => format!("{} {} {}", row.name, row.id, row.description),
                    Peer::There(row) => format!("{} {} {} {}", row.agent.name, row.agent.id, row.agent.description, row.machine),
                };
                let haystack = haystack.to_lowercase();
                query.split_whitespace().all(|term| haystack.contains(term))
            })
        };
        // An id that is also here is this machine's: nobody could say which of the two they mean.
        let there = there.iter().filter(|row| !rows.iter().any(|here| here.id == row.agent.id));
        let others: Vec<Peer> =
            rows.iter().filter(|row| Some(row.id.as_str()) != me).map(Peer::Here).chain(there.map(Peer::There)).collect();
        let mut shown: Vec<Peer> = others.iter().copied().filter(|row| wanted(row) && matches(row)).collect();
        shown.sort_by_key(|row| group(row));
        let hidden = if filter.is_none() && query.is_none() {
            let count = |kind: usize| others.iter().filter(|row| group(row) == kind && !wanted(row)).count();
            [(count(2), "sessions"), (count(1), "subagents")]
                .into_iter()
                .filter(|(n, _)| *n > 0)
                .map(|(n, what)| format!("{n} {what}"))
                .collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        let total = shown.len();
        let page: Vec<Peer> = shown.into_iter().skip(from).take(limit).collect();

        // The repository its branches come from, where git lists them.
        let folder = crate::workspace::get(&self.store, workspace)?.and_then(|row| row.branch_base.path);
        let branches: HashMap<String, Option<String>> = match &folder {
            Some(folder) if page.iter().any(|row| matches!(row, Peer::Here(row) if row.worktree.is_some())) => {
                crate::worktree::branches(folder).into_iter().collect()
            }
            _ => HashMap::new(),
        };
        let listed: Vec<String> = page
            .iter()
            .map(|row| {
                let row = match row {
                    Peer::Here(row) => row,
                    Peer::There(row) => return self.there_row(caller, row).to_string(),
                };
                let mut out = json!({
                    "id": row.id,
                    "name": row.name,
                    "type": match row.kind.as_str() {
                        "bot" => "bot",
                        "child" => "subagent",
                        _ => "session",
                    },
                    "status": self.peer_status(row),
                });
                if let Some(parent) = row.parent_id.as_deref() {
                    out["parent"] = json!(if Some(parent) == me { "you".to_string() } else { self.who(Some(parent)) });
                }
                if let Some(by) = row.launched_by.as_deref() {
                    out["launched_by"] = json!(if Some(by) == me { "you".to_string() } else { self.who(Some(by)) });
                }
                if let Some(path) = row.worktree.as_deref() {
                    out["worktree"] = json!(branches.get(path).cloned().flatten().unwrap_or_else(|| path.to_string()));
                }
                if let Some(about) = remote::about(&row.description).filter(|_| row.kind == "bot") {
                    out["about"] = json!(about);
                }
                if row.kind == "child" && row.parent_id.as_deref() == me {
                    // What the subagent holds now and all it has spent, as the result says of its last work.
                    let spend = self.turns.spend_total(&row.id);
                    if let Some(used) = spend.context {
                        out["context_used"] = json!(used);
                    }
                    if let Some(tokens) = spend.tokens {
                        out["tokens"] = json!(tokens);
                    }
                    if spend.compactions > 0 {
                        out["compactions"] = json!(spend.compactions);
                    }
                }
                // A retired provider's session is read only: nobody writes to it.
                if !(self.may_send(caller, row).is_ok() && session::refuse_closed(&self.store, row).is_ok()) {
                    out["write"] = json!(false);
                }
                out.to_string()
            })
            .collect();
        let mut tail = String::new();
        if from + page.len() < total {
            tail.push_str(&format!(",\"next\":\"{}\"", from + page.len()));
        }
        if !hidden.is_empty() {
            tail.push_str(&format!(",\"hidden\":{}", json!(format!("{}: filter or q shows them", hidden.join(", ")))));
        }
        if let Some(unasked) = unasked {
            tail.push_str(&format!(",\"note\":{}", json!(unasked)));
        }
        Ok(Value::String(format!("{{\"peers\":[{}{}]{tail}}}", if listed.is_empty() { "" } else { "\n" }, listed.join(",\n"))))
    }

    fn send(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let to = text(args.get("to")).ok_or("to is required: an id from list_peers, or from the line a message arrived on")?;
        if to.trim().eq_ignore_ascii_case(TO_USER) {
            return self.say_to_user(caller, args);
        }
        if args.get("options").is_some_and(|value| !value.is_null()) {
            return Err("options are for the user: they are drawn under a message in your chat.".into());
        }
        if args.get("files").is_some_and(|value| !value.is_null()) {
            return Err(
                "files are for the user. To a bot or a session, name the paths in text: it reads them where they are.".into()
            );
        }
        // A message goes into the running turn unless `steer: false` asks it to wait.
        let asked = args.get("steer").and_then(Value::as_bool);
        let answers: Option<Vec<String>> = match args.get("answers") {
            None | Some(Value::Null) => None,
            Some(Value::Array(items)) => Some(
                items
                    .iter()
                    .map(|item| match item {
                        Value::String(text) => text.trim().to_string(),
                        Value::Array(many) => many
                            .iter()
                            .map(|one| one.as_str().map(str::to_string).unwrap_or_else(|| one.to_string()))
                            .collect::<Vec<_>>()
                            .join(", "),
                        other => other.to_string(),
                    })
                    .collect(),
            ),
            Some(_) => return Err("answers is a list: one answer per question, in the order they were asked".into()),
        };
        let decision = match text(args.get("decision")).as_deref() {
            None => None,
            Some("allow") => Some(ApprovalDecision::Allow),
            Some("deny") => Some(ApprovalDecision::Deny),
            // Gone: what a parent cannot decide reaches the user without it.
            Some("ask_user") => return Err(ASK_USER_GONE.into()),
            Some(other) => return Err(format!("decision is allow or deny, not \"{other}\"")),
        };
        let body = text(args.get("text"));
        if body.is_none() && answers.is_none() && decision.is_none() {
            return Err("text is required".into());
        }
        let target = match self.find_peer(caller, &to) {
            Ok(target) => target,
            Err(unknown) => {
                let only_here = answers.is_some() || decision.is_some();
                return self.send_away(caller, &to, body.as_deref(), asked, only_here, unknown);
            }
        };
        // A decision alone hands out no work, and allowing goes by the caller's own autonomy.
        if decision.is_none() || body.is_some() {
            self.may_send(caller, &target)?;
        }
        // Read only: no letter, answer or decision reaches a retired provider's session.
        session::refuse_closed(&self.store, &target)?;
        if let Some(decision) = decision {
            return self.decide(caller, &target, decision, body.as_deref());
        }
        // A subagent stopped on a question takes this as the answer, from
        // anyone who may write to it: whoever may write may answer.
        if let Some(ask) = self.turns.ask_of(&target.id, true) {
            return self.answer(caller, &target, &ask.request, body.as_deref(), answers);
        }
        let Some(body) = body else {
            return Err(format!(
                "{} is not waiting on a question, so there is nothing for answers to answer: send text.",
                target.name
            ));
        };
        self.hand_over(&target, &caller.sender(), &body, asked, None)
    }

    /// Gives `target` a message it may have: into the turn it is in, or in its box. `held` is one that
    /// came from another machine and is in the box already. Answers what `send_message` says of it.
    fn hand_over(
        &self,
        target: &Session,
        from: &crew_protocol::BotRef,
        body: &str,
        asked: Option<bool>,
        held: Option<&str>,
    ) -> Result<Value, String> {
        let steer = asked.unwrap_or(true);
        // A session that has exited, subagent or not, takes the letter as a
        // turn on the conversation it left (plan decision 14).
        let resuming = target.status == "exited";
        let mut fell_back = None;
        // The letter a steer that did not go through left in the box.
        let mut released = None;
        // A message that no longer wakes a paused session is not steered
        // either: it waits for something else to wake it.
        let counts = crate::session::counts_toward_pause(&self.store, &target.id, from);
        let from_user = remote::is_user(from);
        let paused = counts && crate::session::paused(&self.store, &target.id);
        if steer && !resuming && !paused {
            let running = self.turns.is_running(&target.id);
            let steerable = STEERABLE.contains(&target.provider.as_str());
            let tried = if !steerable {
                Err(format!("{} cannot take a message in the middle of a turn", target.provider))
            } else if !running {
                Err("no turn was running".to_string())
            } else {
                // Written into the turn, the letter is claimed by it: read, it is
                // delivered; not taken, it goes back in the box below.
                let letter = match held {
                    None => Some(mailbox::record_claimed(&self.store, &target.id, from, body)?.id),
                    // A turn that began just now may have taken it already.
                    Some(id) => mailbox::claim_id(&self.store, id)?.then(|| id.to_string()),
                };
                match letter {
                    None => Err("its turn took it first".to_string()),
                    Some(letter) => match self.turns.steer(&target.id, body, from.clone(), Some(letter.clone())) {
                        Ok(()) => Ok(letter),
                        Err(why) => {
                            mailbox::release(&self.store, &letter)?;
                            released = Some(letter);
                            Err(why)
                        }
                    },
                }
            };
            match tried {
                Ok(letter) => {
                    // A steer starts no turn, so it is counted as the turn it
                    // spares would have been, or two sessions steering each
                    // other would never pause.
                    if counts {
                        let before = crate::session::auto_turns(&self.store, &target.id);
                        crate::session::set_auto_turns(&self.store, &target.id, before + 1);
                    } else {
                        crate::session::worked(&self.store, &target.id);
                    }
                    return Ok(json!({
                        "to": target.name,
                        "id": target.id,
                        "letter_id": letter,
                        "delivery": "steered",
                        "note": "It reads this at its next step, in the turn it is in, so that turn's answer takes it into \
                                 account. Should the turn end first, it becomes the next turn."
                    }));
                }
                // Said when it was asked for, or when the message really waits
                // for the turn's end; a default send to an idle session just starts one.
                Err(why) => {
                    if asked == Some(true) || (!steerable && running) || released.is_some() {
                        fell_back = Some(why);
                    }
                }
            }
        }
        let letter = match released.or(held.map(str::to_string)) {
            Some(id) => id,
            None => mailbox::enqueue(&self.store, &target.id, from, body)?.id,
        };
        // What goes over is the oldest letter, which may not be this one: a
        // queue that delivers out of order is worse than one that waits.
        let started = if resuming { self.turns.drain_mailbox(&target.id) } else { self.turns.deliver_to(target) };
        if resuming {
            tracing::info!(session_id = %target.id, provider = %target.provider, started, "session.resumed");
        }
        let waiting = mailbox::waiting_count(&self.store, &target.id)?;
        let mut note = if resuming && started {
            format!("{} had exited. It is resumed on its conversation and reads this now.", target.name)
        } else if resuming {
            format!("{} had exited, and could not be resumed now; the letter waits in its mailbox.", target.name)
        } else if started {
            format!("{} is reading it now.", target.name)
        } else if target.status == "needs-input" && target.kind == "child" {
            format!("{} waits on an approval; it reads this when its turn ends.", target.name)
        } else if target.status == "needs-input" {
            format!("{} is waiting for the user's approval in Crew; it reads this when its turn ends.", target.name)
        } else if paused {
            format!(
                "{} has answered messages {} times in a row without doing anything else, which looks like a loop, so messages \
                 no longer wake it. This one waits in its mailbox until something else does: the user, a result of its own \
                 subagents or a wake it asked for. Do not send it again.",
                target.name,
                crate::session::PAUSE_AFTER
            )
        } else if let Some(until) = crate::wakes::limited_until(&self.store, &target.id) {
            format!(
                "{} waits for its plan's limit to reset. It carries on by itself at {} and reads this then.",
                target.name,
                crate::store::stamp(until)
            )
        } else if !self.turns.is_running(&target.id) && target.kind != "bot" {
            format!(
                "{} reads it in a moment, with any letter that comes close behind it: letters that arrive together go as one turn.",
                target.name
            )
        } else {
            format!("{} is busy; it reads this the moment its current turn ends.", target.name)
        };
        if let Some(why) = fell_back {
            note = format!("Not steered ({why}), so it was queued as a message. {note}");
        }
        let its_parent = target.parent_id.is_some() && target.parent_id.as_deref() == Some(from.id.as_str());
        if resuming && its_parent {
            note.push_str(" Send it what follows from its job; a new job is a new delegate.");
        }
        if from_user {
            note.push_str(" Its reply will be in its chat.");
        }
        let mut out = json!({
            "to": target.name,
            "id": target.id,
            "letter_id": letter,
            "delivery": if resuming && started { "resumed" } else if started { "started" } else { "queued" },
            "waiting": waiting,
            "note": note
        });
        if target.kind == "child" && (its_parent || (from_user && target.parent_id.is_none())) {
            if let Some(used) = self.turns.context_used(&target.id) {
                out["context_used"] = json!(used);
            }
        }
        Ok(out)
    }

    /// `send_message` to `user`, from a bot: a message in its chat now, in the middle of the turn.
    /// It is an assistant message like the turn's answer (the window draws it as one and hears it as
    /// news), not a letter, and it is in the bot's history like any reply. A subagent's last message
    /// is its report to whoever started it, and a session's words are its own chat's: neither writes
    /// to the user this way.
    fn say_to_user(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        if matches!(caller, Caller::Routine { .. }) {
            return Err("A routine run says one thing, in its last message: the user reads it in the chat as yours, and the \
                 chat stays quiet when it is NO_REPLY. Nothing is sent to them before then."
                .into());
        }
        if args.get("answers").is_some_and(|value| !value.is_null()) || args.get("decision").is_some_and(|value| !value.is_null())
        {
            return Err("The user has no question of yours to answer here: send text.".into());
        }
        // A session of the user's speaks in its reply; what it hands them to keep goes beside it, the way a bot's does.
        if let Caller::Terminal(session) = caller {
            if args.get("options").is_some_and(|value| !value.is_null()) || args.get("files").is_none_or(Value::is_null) {
                return Err("Only a bot writes to the user with send_message; a session sends them only files, to open or keep. Write the rest in your reply.".into());
            }
            let named = named_files(args.get("files"))?.ok_or("files is empty: give the absolute paths of the files to send.")?;
            let files = self.sent_files(session, &named, args)?;
            let kept = kept_paths(&files);
            let caption = text(args.get("text")).unwrap_or_default();
            self.turns.transcripts().apply(
                &session.id,
                crew_protocol::HarnessEvent::MessageSent { text: caption, choices: None, files: Some(files) },
            );
            return Ok(json!({
                "to": TO_USER,
                "delivery": "sent",
                "files": kept,
                "note": "The user has them in the chat now, under what you said so far. Do not list them again in your reply."
            }));
        }
        let Caller::Bot(bot) = caller else {
            return Err("Only a bot writes to the user with send_message. Your last message goes to whoever started you; \
                 anything the user must decide goes to them through that."
                .into());
        };
        let named = named_files(args.get("files"))?;
        let body = match text(args.get("text")) {
            Some(body) => body,
            None if named.is_some() => String::new(),
            None => return Err("text is required: what the user should read.".into()),
        };
        if crate::blocks::is_no_reply(&body) {
            return Err(format!(
                "{} is how a turn ends with nothing to add, and the last thing you write; it is not a message to send.",
                crate::blocks::NO_REPLY
            ));
        }
        let choices = choices_of(args.get("options"))?;
        let note = match &choices {
            Some(_) => format!(
                "The user has it in their chat with the choices under it. What they pick or type comes as their next message; end this turn with {}.",
                crate::blocks::NO_REPLY
            ),
            None => format!(
                "The user has it in their chat now. Your reply at the end of this turn comes after it; if this said everything, end with {}.",
                crate::blocks::NO_REPLY
            ),
        };
        let files = named.map(|named| self.sent_files(bot, &named, args)).transpose()?;
        let kept = files.as_ref().map(|files| kept_paths(files));
        self.turns.transcripts().apply(&bot.id, crew_protocol::HarnessEvent::MessageSent { text: body, choices, files });
        let mut out = json!({ "to": TO_USER, "delivery": "sent", "note": note });
        if let Some(kept) = kept {
            out["files"] = kept;
        }
        Ok(out)
    }

    /// The files a message to the user carries, each copied into the workspace's library now. One that
    /// cannot be sends none: the call says which and why.
    fn sent_files(&self, session: &Session, named: &[String], args: &Value) -> Result<Vec<crew_protocol::AttachedFile>, String> {
        let keep = args.get("keep").and_then(Value::as_bool).unwrap_or(false);
        crate::library::sent(&self.store, session, named, keep).map_err(|why| format!("Nothing was sent. {why}"))
    }

    /// `send_message` to a subagent waiting on a question: the answer, through
    /// the same door the window's card uses, so the first answer wins.
    fn answer(
        &self,
        caller: &Caller,
        target: &Session,
        request: &Value,
        text: Option<&str>,
        answers: Option<Vec<String>>,
    ) -> Result<Value, String> {
        let questions: Vec<String> = request
            .get("questions")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|q| q.get("question").and_then(Value::as_str)).map(str::to_string).collect())
            .unwrap_or_default();
        let request_id = request.get("request_id").and_then(Value::as_u64).ok_or("The question has no request id")?;
        let asked = mailbox::questions_text(request);
        let given = match (answers, text) {
            (Some(answers), _) => answers,
            (None, Some(text)) if questions.len() == 1 => vec![text.to_string()],
            (None, _) => {
                return Err(format!(
                    "{} asked {} questions: pass answers, one per question in order.\n{asked}",
                    target.name,
                    questions.len()
                ))
            }
        };
        if given.len() != questions.len() {
            return Err(format!(
                "{} asked {} question(s) and answers has {}: one per question, in order.\n{asked}",
                target.name,
                questions.len(),
                given.len()
            ));
        }
        // What the thread shows of the answer: the one answer, or each in order.
        let said = match given.as_slice() {
            [one] => one.clone(),
            many => many.iter().enumerate().map(|(at, answer)| format!("{}. {answer}", at + 1)).collect::<Vec<_>>().join("\n"),
        };
        let map: HashMap<String, String> = questions.into_iter().zip(given).collect();
        self.turns.answer(&target.id, request_id, Some(map)).map_err(|error| {
            if error.contains("already answered") {
                format!(
                    "{}'s question was already answered (the user may have answered it in Crew). Nothing was sent.",
                    target.name
                )
            } else {
                format!("{}'s question could not be answered: {error}", target.name)
            }
        })?;
        self.saw(caller, target, target.cursor);
        let letter = mailbox::record_delivered(&self.store, &target.id, &caller.sender(), &said)?;
        let note = match caller {
            c if Self::woken_by_reports(c) => "It carries on with your answer. Its result wakes you when its turn ends.",
            Caller::Terminal(_) => {
                "It carries on with your answer. Nothing wakes you when it returns its result: check it with read_session."
            }
            _ => "It carries on with your answer.",
        };
        let note = format!("{note}{}", self.also_asks(target));
        Ok(json!({ "to": target.name, "id": target.id, "letter_id": letter.id, "delivery": "answered", "note": note }))
    }

    /// `send_message` with a decision, on the oldest approval a subagent waits
    /// on. It goes through the same door as its card in the window, so the
    /// first answer wins. A no gives nothing away, so whoever it asked may say
    /// it. A yes counts only from one that could do it itself: from any other
    /// it asks whoever is above, and the user in the end. `text`, if any,
    /// follows as a message.
    fn decide(&self, caller: &Caller, target: &Session, decision: ApprovalDecision, note: Option<&str>) -> Result<Value, String> {
        let ask = self.turns.ask_of(&target.id, false);
        if target.kind != "child" || !Self::drives(caller, target, ask.as_ref()) {
            return Err(format!(
                "{} ({}) is not a session you started: a decision is only for an approval your own session waits on.",
                target.name, target.id
            ));
        }
        let allow = decision == ApprovalDecision::Allow;
        if ask.is_none() && self.pending_browser(target).is_some() {
            return Err(format!(
                "{} waits for leave to use the user's browser, which only the user gives, in the chat at the top. Nothing \
                 was decided. With leave of your own, the sessions you start have it too.",
                target.name
            ));
        }
        let Some(ask) = ask else {
            return Err(format!(
                "{} is not waiting on an approval: it was already answered (the user may have decided it in Crew), or \
                 it never asked. Nothing was decided.",
                target.name
            ));
        };
        let title = ask.title();
        let mut text;
        let mut out = json!({ "to": target.name, "id": target.id });
        if allow && !self.may_allow(caller) {
            let me = caller.session().ok_or("Only a session asks whoever is above it")?;
            let (delivery, said) = if ask.holder() != me.id {
                ("passed_up", format!("{title}: it went on to whoever is above you, who decides it. Nothing was decided."))
            } else {
                match self.turns.raise(&ask, me)? {
                    Raised::ToTheUser => (
                        "asked_user",
                        format!(
                            "{title}: your autonomy does not cover it, so the user has it on a card in your chat. {} waits \
                             until they answer, and carries on by itself. Do not ask them again.",
                            target.name
                        ),
                    ),
                    Raised::To(name) => (
                        "passed_up",
                        format!("{title}: your autonomy does not cover it, so it went to {name}, who started you. It carries on when that is answered."),
                    ),
                }
            };
            out["delivery"] = json!(delivery);
            text = said;
        } else {
            self.turns.respond(&target.id, ask.request_id, decision).map_err(|error| {
                if error.contains("already answered") {
                    format!(
                        "{}'s approval was already answered (the user may have decided it in Crew). Nothing was decided.",
                        target.name
                    )
                } else {
                    format!("{}'s approval could not be decided: {error}", target.name)
                }
            })?;
            self.saw(caller, target, target.cursor);
            let verb = if allow { "allowed" } else { "denied" };
            let by = match caller {
                Caller::User { .. } => "The user".to_string(),
                _ => caller.session().map(|me| me.name.clone()).unwrap_or_default(),
            };
            // Who decided, in the session's own transcript, beside the card.
            self.turns.transcripts().apply(
                &target.id,
                crew_protocol::HarnessEvent::SessionNote {
                    message: format!("{by} {verb}: {title}"),
                    kind: Some(crew_protocol::NoteKind::Quiet),
                },
            );
            let said = format!("{}: {title}", if allow { "Allowed" } else { "Denied" });
            let letter = mailbox::record_delivered(&self.store, &target.id, &caller.sender(), &said)?;
            out["letter_id"] = json!(letter.id);
            out["delivery"] = json!("answered");
            text = format!("{title} {verb}. It carries on.");
        }
        if let Some(note) = note.filter(|note| !note.trim().is_empty()) {
            let queued = mailbox::enqueue(&self.store, &target.id, &caller.sender(), note)?;
            self.turns.deliver_to(target);
            out["message_letter_id"] = json!(queued.id);
            text.push_str(" Your text follows as a message, read when its current turn ends.");
        }
        if out["delivery"] == "answered" {
            text.push_str(&self.also_asks(target));
        }
        if Self::woken_by_reports(caller) && target.parent_id.as_deref() == caller.session_id() {
            text.push_str(" Its result wakes you when its turn ends.");
        }
        out["note"] = json!(text);
        Ok(out)
    }

    /// `delegate` and `start_session`, which share everything up to the row
    /// they make: the prompt, the provider and model, the autonomy ceiling and
    /// the worktree.
    fn start(&self, caller: &Caller, args: &Value, how: Start) -> Result<Value, String> {
        caller.workspace_id()?;
        if args.get("owner").is_some_and(|owner| !owner.is_null()) {
            return Err(
                "owner is gone. delegate hands a job to a subagent that returns its result to you; start_session starts a \
                 separate session the user can see and talk to, and returns its result to nobody."
                    .into(),
            );
        }
        if how == Start::Launch {
            self.no_tab_for_a_subagent(caller)?;
        }
        let wait = args.get("wait").and_then(Value::as_bool).unwrap_or(false);
        if how == Start::Launch && (wait || args.get("timeout_s").is_some_and(|raw| !raw.is_null())) {
            return Err(
                "start_session does not wait: a separate session returns its result to nobody, so there is nothing to wait \
                 for. To get a job's answer back, use delegate with wait."
                    .into(),
            );
        }
        let timeout = wait_seconds(args)?;
        let tool = if how == Start::Delegate { "delegate" } else { "start_session" };
        let (made, repeated) = self.once(caller, args, tool, || {
            let mut kept = None;
            self.make_session(caller, args, how, &mut kept).map(|(_, out)| out)
        })?;
        let id = made["id"].as_str().unwrap_or_default().to_string();
        let mut out = made;
        let Some(row) = session::get(&self.store, id.clone())? else {
            out["repeated"] = json!(true);
            out["status"] = json!("gone");
            out["note"] = json!("An earlier call with this request_id started it, and it has since been deleted. Nothing new was started: use a fresh request_id to start another.");
            return Ok(out);
        };
        let name = row.name.clone();
        let waited = if how == Start::Launch {
            let hears = caller.session().is_some();
            json!({
                "status": "starting",
                "note": format!(
                    "{name} is a separate session, the user's: it opens in its own tab in Crew and works on the prompt \
                     now. It returns its result to nobody, so its work does not come back to you{}",
                    if hears {
                        format!(
                            "; it can reach you with send_message to {} if the prompt says to. read_session and \
                             stop_session are for subagents.",
                            caller.session_id().unwrap_or_default()
                        )
                    } else {
                        ".".to_string()
                    }
                )
            })
        } else if wait {
            self.await_turn(caller, &row, Duration::from_secs(timeout))?
        } else {
            json!({
                "status": "starting",
                "note": match caller {
                    Caller::Child(_) => "It is working on the prompt now. Its result wakes you when its turn ends: end your turn \
                                         rather than wait. Your own result goes to whoever started you when you end a turn \
                                         with nothing you started still running: that message is your result, so make it \
                                         complete. read_session shows what it did.",
                    c if Self::woken_by_reports(c) => "It is working on the prompt now. Its result wakes you when its turn ends: end your \
                                       turn rather than wait. read_session shows what it did; send_message continues the same job.",
                    Caller::Terminal(_) => "It is working on the prompt now. Nothing wakes you when it returns its result, so check it \
                                            with read_session (or pass wait: true next time); send_message continues the same job.",
                    _ => "It is working on the prompt now; its chat is in Crew. read_session shows what it did.",
                }
            })
        };
        if let (Some(out), Some(waited)) = (out.as_object_mut(), waited.as_object()) {
            out.extend(waited.clone());
        }
        if repeated {
            out["repeated"] = json!(true);
            if !wait {
                out["status"] = json!(self.peer_status(&row));
                out["note"] = json!("An earlier call with this request_id already started it; nothing new was started. read_session shows what it did.");
            }
        }
        Ok(out)
    }

    /// Make a session and start its first turn: everything `delegate` and
    /// `start_session` share, and what each entry of `start_sessions` does.
    /// `kept` is set to the worktree this call made, so a caller whose session
    /// then failed can say it was left behind. Returns the row and what the
    /// tool says of it.
    fn make_session(
        &self,
        caller: &Caller,
        args: &Value,
        how: Start,
        kept: &mut Option<String>,
    ) -> Result<(Session, Value), String> {
        let workspace = caller.workspace_id()?.to_string();
        let prompt =
            text(args.get("prompt")).ok_or_else(|| "prompt is required: the session starts with nothing but it".to_string())?;
        let provider = text(args.get("provider"))
            .or_else(|| caller.session().map(|me| me.provider.clone()))
            .unwrap_or_else(|| "claude".into());
        let models = provider_models(&provider)
            .ok_or_else(|| format!("Unknown provider \"{provider}\". One of: {}", provider_names().join(", ")))?;
        let model = match text(args.get("model")) {
            Some(model) if models.contains(&model) => model,
            Some(model) => return Err(unknown_model(&model, &provider)),
            None => return Err(crate::tools::model_required()),
        };
        let effort = crate::tools::named_effort(&provider, args)?;
        // Never more than the caller has: a parent that has to ask before a
        // command could otherwise start a child that does not, and hand it
        // the command.
        let mine = if caller.full_autonomy() { "full" } else { "auto" }.to_string();
        let ceiling = autonomy_rank(&mine).unwrap_or(0);
        let autonomy = match text(args.get("autonomy")) {
            None => mine.clone(),
            Some(wanted) => match autonomy_rank(&wanted) {
                None => return Err(format!("autonomy is auto or full, not \"{wanted}\"")),
                Some(rank) if rank > ceiling => {
                    return Err(format!(
                        "Your autonomy is {mine}, so a session you start cannot have {wanted}: it would be allowed \
                         more than you. Leave autonomy out, or ask for {mine}."
                    ))
                }
                Some(0) => "auto".to_string(),
                Some(_) => "full".to_string(),
            },
        };
        let name = text(args.get("name")).unwrap_or_else(|| default_name(&provider, &prompt));
        let (worktree, made_tree) = self.worktree(caller, &workspace, args.get("worktree"), &name)?;
        if made_tree {
            *kept = worktree.clone();
        }
        let row = match how {
            Start::Delegate => session::create_child(
                &self.store,
                workspace.clone(),
                name.clone(),
                provider.clone(),
                model.clone(),
                autonomy.clone(),
                worktree.clone(),
                caller.session_id().map(str::to_string),
            )?,
            Start::Launch => self.make_launched(caller, &workspace, &name, &provider, &model, &autonomy, &worktree)?,
        };
        session::set_options(
            &self.store,
            row.id.clone(),
            row.model.clone(),
            effort.clone(),
            row.service_tier.clone(),
            row.autonomy.clone(),
        )?;
        // Where the caller works, not where its workspace is by now.
        if let (true, Some(me)) = (stays_here(args.get("worktree")), caller.session_id()) {
            session::start_where(&self.store, &row.id, me)?;
        }
        let row = session::get(&self.store, row.id.clone())?.unwrap_or(row);
        (self.on_created)(&row);
        // The prompt is the first letter between the two: the pair's thread
        // starts with it.
        let letter = mailbox::record_claimed(&self.store, &row.id, &caller.sender(), &prompt)?;
        if let Some(me) = caller.bot() {
            self.turns.transcripts().append_system_letter(
                &me.id,
                &match how {
                    Start::Delegate => format!("Delegated to subagent {name} ({})", row.id),
                    Start::Launch => format!("Started session {name} ({})", row.id),
                },
                &letter.id,
            );
        }
        let cwd = session::cwd(&self.store, &row)?;
        let from = match caller {
            Caller::User { .. } => None,
            _ => Some(caller.sender()),
        };
        if let Err(error) = self.turns.start(TurnStart {
            session_id: row.id.clone(),
            cwd,
            text: prompt,
            files: None,
            mentions: None,
            hidden: None,
            from_bot: from,
            sent_at: None,
            nonce: None,
            letter_id: Some(letter.id.clone()),
            mode: None,
            command: None,
            skills: None,
        }) {
            let _ = mailbox::dispose(&self.store, &letter.id);
            let _ = session::set_status(&self.store, row.id.clone(), "error".into());
            tracing::warn!(session_id = %row.id, error = %crate::trace::error_text(&error), "subagent.start_failed");
            return Err(format!("The session was made ({}) but its first turn did not start: {error}", row.id));
        }
        tracing::info!(
            session_id = %row.id,
            parent_id = row.parent_id.as_deref(),
            launched_by = caller.session_id(),
            provider = %row.provider,
            kind = if how == Start::Delegate { "subagent" } else { "session" },
            worktree = made_tree,
            "subagent.started"
        );
        let out = json!({
            "id": row.id,
            "letter_id": letter.id,
            "name": name,
            "provider": provider,
            "model": model,
            "effort": effort,
            "autonomy": autonomy,
            "worktree": worktree.as_deref().unwrap_or("main checkout"),
            "kind": if how == Start::Delegate { "subagent" } else { "session" },
            "branch": worktree.as_deref().and_then(|tree| {
                crate::worktree::branches(tree).into_iter().find(|(path, _)| path == tree).and_then(|(_, branch)| branch)
            }),
        });
        Ok((row, out))
    }

    /// Runs `make` once per `request_id`: a retry with the same id from the
    /// same caller gets what the first call made, and `true` for repeated. With
    /// no id it just runs. A call that failed leaves nothing behind, so its
    /// retry runs again.
    fn once(
        &self,
        caller: &Caller,
        args: &Value,
        tool: &str,
        make: impl FnOnce() -> Result<Value, String>,
    ) -> Result<(Value, bool), String> {
        let Some(request) = request_id(args)? else {
            return Ok((make()?, false));
        };
        let who = caller.session_id().unwrap_or("user").to_string();
        if let Some((was, made)) = crate::requests::get(&self.store, &who, &request)? {
            if was != tool {
                return Err(format!(
                    "request_id {request} was already used by {was}, not {tool}: an id names one call. Use a fresh one."
                ));
            }
            return Ok((made, true));
        }
        let key = format!("{who}\u{0}{request}");
        if !self.in_flight.lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone()) {
            return Err(format!(
                "A call with request_id {request} is still starting its sessions. Retry in a moment: it then returns what that call made."
            ));
        }
        let made = make();
        self.in_flight.lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
        let made = made?;
        crate::requests::put(&self.store, &who, &request, tool, &made)?;
        Ok((made, false))
    }

    /// A subagent may delegate, to any depth, but not start a session: that
    /// one opens a tab the user sees, and a subagent's work is its parent's.
    /// It is not listed the start tools; a call that reaches them anyway
    /// (opencode's one server lists every session the same tools) is told
    /// what to do instead.
    fn no_tab_for_a_subagent(&self, caller: &Caller) -> Result<(), String> {
        if !matches!(caller, Caller::Child(_)) {
            return Ok(());
        }
        Err("A subagent cannot start a session the user sees. Do this yourself or delegate it; if it has to be a session \
             of its own, ask whoever started you with send_message."
            .to_string())
    }

    /// `start_sessions`: up to [`BATCH_MAX`] separate sessions in one call,
    /// each made on its own. An entry that fails does not stop the others, and
    /// a worktree made for one that then failed stays, named in its result.
    fn start_many(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        caller.workspace_id()?;
        self.no_tab_for_a_subagent(caller)?;
        let list = args
            .get("sessions")
            .and_then(Value::as_array)
            .ok_or("sessions is required: a list of 1 to 20 entries, each with its own prompt")?;
        if list.is_empty() {
            return Err("sessions is empty: give 1 to 20 entries, each with its own prompt".into());
        }
        if list.len() > BATCH_MAX {
            return Err(format!(
                "{} entries: start_sessions takes at most {BATCH_MAX} and refuses a longer list whole. Nothing was \
                 started: send it in lists of {BATCH_MAX} or fewer.",
                list.len()
            ));
        }
        let (made, repeated) = self.once(caller, args, "start_sessions", || {
            let mut results = Vec::new();
            for (index, entry) in list.iter().enumerate() {
                let mut kept = None;
                let outcome = if entry.is_object() {
                    self.make_session(caller, entry, Start::Launch, &mut kept)
                } else {
                    Err("an entry is an object with at least a prompt".to_string())
                };
                results.push(match outcome {
                    Ok((_, mut out)) => {
                        out["index"] = json!(index);
                        out["ok"] = json!(true);
                        out["status"] = json!("starting");
                        out
                    }
                    Err(error) => {
                        let mut out = json!({ "index": index, "ok": false, "error": error });
                        if let Some(tree) = kept {
                            out["worktree"] = json!(tree);
                            out["note"] = json!(
                                "The worktree was made for this entry and is kept, so it is not made twice: start the \
                                 entry again with worktree set to this path, or remove it."
                            );
                        }
                        out
                    }
                });
            }
            let started = results.iter().filter(|out| out["ok"] == true).count();
            Ok(json!({
                "started": started,
                "failed": results.len() - started,
                "sessions": results,
                "note": "Each is a separate session of the user's, in its own tab in Crew, working on its prompt now. \
                         They return their result to nobody, so their work does not come back to you."
            }))
        })?;
        let mut out = made;
        if repeated {
            out["repeated"] = json!(true);
            out["note"] = json!("An earlier call with this request_id already made these; nothing new was started.");
        }
        Ok(out)
    }

    /// The row `start_session` makes: a top-level session,
    /// fixed at creation, that is the user's. It is nobody's child, so it is
    /// never reaped and counts against no one's cap, and it records who
    /// launched it, which grants nothing.
    #[allow(clippy::too_many_arguments)]
    fn make_launched(
        &self,
        caller: &Caller,
        workspace: &str,
        name: &str,
        provider: &str,
        model: &str,
        autonomy: &str,
        worktree: &Option<String>,
    ) -> Result<Session, String> {
        let row = session::create_in_worktree(
            &self.store,
            workspace.to_string(),
            "terminal".into(),
            name.to_string(),
            provider.to_string(),
            model.to_string(),
            String::new(),
            autonomy.to_string(),
            worktree.clone(),
        )
        .map_err(|error| match worktree {
            Some(tree) => format!("The worktree is at {tree}, but its session could not be made: {error}"),
            None => error,
        })?;
        if let Some(me) = caller.session() {
            session::set_launched_by(&self.store, &row.id, &me.id)?;
        }
        Ok(session::get(&self.store, row.id.clone())?.unwrap_or(row))
    }

    /// Block until `row` ends a turn (its report), stops on a question or on
    /// an approval that is the caller's to act on, or `timeout` passes. What
    /// the wait hands back counts as seen: the same report or question does
    /// not also wake the caller.
    fn await_turn(&self, caller: &Caller, row: &Session, timeout: Duration) -> Result<Value, String> {
        let deadline = Instant::now() + timeout;
        loop {
            let since = BTreeMap::from([(row.id.clone(), session_events::seen(&self.store, &row.id)?)]);
            let left = deadline.saturating_duration_since(Instant::now());
            let out = self.wait_events(caller, std::slice::from_ref(row), since, left)?;
            let now = session::get(&self.store, row.id.clone())?.unwrap_or_else(|| row.clone());
            match out["result"].as_str() {
                Some("event") => {
                    let event = &out["sessions"][0];
                    if event["event"] == "needs-input" {
                        match self.asked(caller, &now) {
                            Some(asked) => return Ok(asked),
                            // Already answered, by the user in its tab: it goes on.
                            None => continue,
                        }
                    }
                    let status = match (event["event"].as_str(), event["outcome"].as_str()) {
                        (Some("turn"), Some("completed")) => "returned",
                        (Some("turn"), _) => "stopped",
                        (Some("error"), _) => "failed",
                        (Some("exited"), _) => "exited",
                        _ => "returned",
                    };
                    let mut result = json!({
                        "status": status,
                        "result": event["result"],
                        "cursor": event["cursor"],
                        "note": format!("send_message to {} continues the same job; read_session shows what it did.", row.id),
                    });
                    let spend = self.turns.spend(&row.id);
                    if let Some(used) = spend.context {
                        result["context_used"] = json!(used);
                    }
                    if let Some(tokens) = spend.tokens {
                        result["tokens"] = json!(tokens);
                    }
                    if spend.compactions > 0 {
                        result["compactions"] = json!(spend.compactions);
                    }
                    for key in ["outcome"] {
                        if !event[key].is_null() && !(key == "outcome" && status == "returned") {
                            result[key] = event[key].clone();
                        }
                    }
                    return Ok(result);
                }
                Some("nothing-running") if now.status == "needs-input" => {
                    // Waiting on an approval with no turn host behind it; the
                    // deadline is the only way out.
                    if Instant::now() >= deadline {
                        return Ok(self.still_running(caller, &now, timeout));
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                Some("nothing-running") => {
                    return Ok(json!({
                        "status": self.peer_status(&now),
                        "note": "It is not working, and has no new result. read_session shows what it did."
                    }))
                }
                // One further down asks this caller, which is the one waiting.
                Some("from-below") => {
                    let ask = caller.session_id().and_then(|me| self.turns.ask_from_below(me, &row.id));
                    let Some((ask, under)) = ask
                        .and_then(|ask| Some((session::get(&self.store, ask.child.clone()).ok()??, ask)))
                        .map(|(under, ask)| (ask, under))
                    else {
                        continue;
                    };
                    self.turns.ask_told(&ask);
                    if let Some(mut asked) = self.asked(caller, &under) {
                        asked["from"] = json!({ "id": under.id, "name": under.name });
                        return Ok(asked);
                    }
                }
                Some("compacting") => {
                    // Said here, so the letter does not say it again.
                    if let Some(me) = caller.session() {
                        let _ = mailbox::dispose_notices(&self.store, &me.id, &row.id);
                    }
                    let compactions = self.turns.spend(&row.id).compactions;
                    return Ok(json!({
                        "status": "running",
                        "compactions": compactions,
                        "note": mailbox::compacting_text(compactions),
                    }));
                }
                _ => return Ok(self.still_running(caller, &now, timeout)),
            }
        }
    }

    /// What `row` waits on, as a wait hands it to `caller`.
    fn asked(&self, caller: &Caller, row: &Session) -> Option<Value> {
        if let Some(ask) = self.turns.ask_of(&row.id, false) {
            return Some(json!({
                "status": "approval",
                "approval": mailbox::approval_text(&ask.request),
                "note": format!("{} waits on an approval. {}", row.name, self.approval_note(caller, row, &ask))
            }));
        }
        let ask = self.turns.ask_of(&row.id, true)?;
        Some(json!({
            "status": "question",
            "questions": ask.request["questions"],
            "note": format!(
                "{} stopped to ask. Answer with send_message to {}: text answers a single question, answers gives one per \
                 question in order. If you do not know, ask {}, then answer it.",
                row.name,
                row.id,
                if matches!(caller, Caller::Child(_)) { "whoever started you" } else { "the user with your own question tool" }
            )
        }))
    }

    fn still_running(&self, caller: &Caller, row: &Session, timeout: Duration) -> Value {
        let mut note = format!("Still working after {}s; it carries on.", timeout.as_secs());
        if self.pending_browser(row).is_some() {
            note.push_str(" It asked for the user's browser, which the user answers in the chat at the top.");
        }
        note.push_str(match caller {
            c if Self::woken_by_reports(c) => " Its result will wake you: end your turn.",
            Caller::Terminal(_) => " Check it with read_session.",
            _ => " Check it with read_session, or in Crew.",
        });
        json!({ "status": "running", "note": note })
    }

    /// Where a new session works (and whether this call made the worktree): `current` (the caller's own folder), `new`
    /// (a branch of its own), or a branch or a worktree path, made if it is
    /// not there yet (checked out if the branch exists, tracked from a remote
    /// if only a remote has it, otherwise made from the main checkout's HEAD).
    fn worktree(
        &self,
        caller: &Caller,
        workspace: &str,
        wanted: Option<&Value>,
        name: &str,
    ) -> Result<(Option<String>, bool), String> {
        let here = caller.worktree().map(str::to_string);
        if stays_here(wanted) {
            return Ok((here, false));
        }
        let wanted = text(wanted).unwrap_or_default();
        let folder = match &here {
            Some(tree) if std::path::Path::new(tree).is_dir() => tree.clone(),
            // A new branch comes from the workspace's repository, or is refused with why.
            _ => crate::workspace::branch_base(&self.store, workspace)?,
        };
        if wanted == "new" {
            let suffix = &uuid::Uuid::new_v4().simple().to_string()[..4];
            let branch = format!("crew/{}-{suffix}", branch_slug(name));
            return (self.make_worktree)(&folder, &branch, workspace).map(|tree| (Some(tree.path), true));
        }
        let existing = crate::worktree::list(&folder)
            .into_iter()
            .find(|tree| tree.branch.as_deref() == Some(wanted.as_str()) || tree.path == wanted);
        match existing {
            Some(tree) if tree.main => Ok((None, false)),
            Some(tree) => Ok((Some(tree.path), false)),
            None if wanted.starts_with('/') => Err(format!("{wanted} is not a worktree of this workspace")),
            None => (self.make_worktree)(&folder, &wanted, workspace).map(|tree| (Some(tree.path), true)),
        }
    }

    /// Block until any of `targets` has an event past its cursor in `since`,
    /// keeps compacting (`mailbox::COMPACTIONS_TOLD`), none of them is
    /// working, or `timeout` passes. What it hands back
    /// counts as seen. Backs `start_session`'s `wait`.
    fn wait_events(
        &self,
        caller: &Caller,
        targets: &[Session],
        since: BTreeMap<String, i64>,
        timeout: Duration,
    ) -> Result<Value, String> {
        let deadline = Instant::now() + timeout;
        let told = |target: &Session| self.turns.spend(&target.id).compactions / mailbox::COMPACTIONS_TOLD;
        let told_before: Vec<u64> = targets.iter().map(told).collect();
        loop {
            let mark = self.signal.mark();
            let mut news = Vec::new();
            let mut running = false;
            let mut rows = Vec::new();
            for target in targets {
                let row = session::get(&self.store, target.id.clone())?
                    .ok_or_else(|| format!("Session {} was deleted while you waited.", target.id))?;
                let events = session_events::after(&self.store, &row.id, since[&row.id])?;
                if !events.is_empty() {
                    news.push((row.clone(), events));
                }
                // Idle with a message on its way is a turn about to start:
                // the drain at the end of the last one has not got to it yet,
                // or has claimed it and not started the turn.
                let queued =
                    matches!(row.status.as_str(), "idle" | "error") && mailbox::undelivered_count(&self.store, &row.id)? > 0;
                running |= matches!(row.status.as_str(), "starting" | "working")
                    || self.turns.is_running(&row.id)
                    || self.turns.is_settling(&row.id)
                    || queued;
                rows.push(row);
            }
            if !news.is_empty() {
                let mut out = Vec::new();
                let mut next = since.clone();
                for (row, events) in news {
                    let latest = events.last().cloned().expect("news has an event");
                    next.insert(row.id.clone(), latest.cursor);
                    self.saw(caller, &row, latest.cursor);
                    out.push(describe_event(&row, &latest, events.len() - 1));
                }
                return Ok(json!({ "result": "event", "sessions": out, "cursors": next }));
            }
            if !running {
                return Ok(json!({
                    "result": "nothing-running",
                    "sessions": rows.iter().map(|row| json!({
                        "id": row.id,
                        "name": row.name,
                        "status": row.status,
                        "cursor": row.cursor,
                    })).collect::<Vec<_>>(),
                    "cursors": since,
                }));
            }
            // One that keeps compacting may never end its turn: the wait ends to say so, also when
            // it was already at it as the wait began.
            let noticed =
                |target: &Session| caller.session_id().is_some_and(|me| mailbox::has_notice(&self.store, me, &target.id));
            if targets.iter().zip(&told_before).any(|(target, before)| told(target) > *before || noticed(target)) {
                return Ok(json!({ "result": "compacting" }));
            }
            // An ask that went up to this caller waits on it, and it is the one waiting here.
            let below =
                |target: &Session| caller.session_id().is_some_and(|me| self.turns.ask_from_below(me, &target.id).is_some());
            if targets.iter().any(below) {
                return Ok(json!({ "result": "from-below" }));
            }
            if !self.signal.wait(mark, deadline) {
                return Ok(json!({
                    "result": "timed-out",
                    "sessions": rows.iter().map(|row| json!({ "id": row.id, "name": row.name, "status": row.status })).collect::<Vec<_>>(),
                    "cursors": since,
                }));
            }
        }
    }

    /// The wait as tests drive it: `sessions`, with `since` or `cursors` or
    /// what the caller last saw, for `timeout_s`. The same `wait_events`
    /// `start_session` waits with.
    #[cfg(test)]
    pub(crate) fn wait(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let ids: Vec<String> =
            args["sessions"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
        let timeout = args["timeout_s"].as_u64().unwrap_or(20);
        let mut targets = Vec::new();
        for id in &ids {
            targets.push(self.owned(caller, id)?);
        }
        let cursors = args.get("cursors").and_then(Value::as_object);
        let given = args.get("since").and_then(Value::as_i64);
        let mut since: BTreeMap<String, i64> = BTreeMap::new();
        for row in &targets {
            let from = match cursors.and_then(|map| map.get(&row.id)).and_then(Value::as_i64) {
                Some(cursor) => cursor,
                None => match given {
                    Some(cursor) => cursor,
                    None if Self::is_owner(caller, row) => session_events::seen(&self.store, &row.id)?,
                    None => row.cursor,
                },
            };
            since.insert(row.id.clone(), from);
        }
        self.wait_events(caller, &targets, since, Duration::from_secs(timeout))
    }

    /// `read_session`: a search, the blocks around one, a cursor, a period
    /// or the tail, of one conversation. Without `session` it is the caller's
    /// own; the user has none, and searches the whole workspace instead.
    fn read(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let row = match text(args.get("session")) {
            Some(id) => match self.visible(caller, &id) {
                Ok(row) => Some(row),
                Err(unknown) => return self.read_away(caller, &id, args, unknown),
            },
            None => match caller.session() {
                Some(me) => Some(session::get(&self.store, me.id.clone())?.unwrap_or_else(|| me.clone())),
                None => None,
            },
        };
        let budget =
            args.get("max_bytes").and_then(Value::as_u64).map(|n| (n as usize).clamp(1, READ_MAX)).unwrap_or(READ_DEFAULT);
        let tools = args.get("include_tools").and_then(Value::as_bool).unwrap_or(false);
        let roles = roles(args)?;
        let kind = row.as_ref().map(|row| row.kind.as_str()).unwrap_or_default();
        let read =
            Read { budget, tools, roles: roles.as_deref(), bot: kind == "bot", marker: matches!(kind, "bot" | "terminal") };
        if let Some(query) = text(args.get("query")) {
            return self.search(caller, row.as_ref(), &query, args, &read);
        }
        let row = row.ok_or("session is required: you have no conversation of your own to read. list_peers has who is here.")?;
        if let Some(at) = args.get("around").filter(|at| !at.is_null()) {
            let at = at.as_i64().filter(|at| *at >= 1).ok_or("around is a block number from a line or a hit (#12 is 12)")?;
            let window = args.get("window").and_then(Value::as_u64).map(|n| n.clamp(1, AROUND_MAX)).unwrap_or(AROUND_DEFAULT);
            return self.around(&row, at as usize, window as usize, &read);
        }
        let since = args.get("since").and_then(Value::as_i64).map(|n| n.max(0) as usize);
        let days = days(args);
        // A period without a query is read like a cursor from its first block,
        // but it is a look back: what it reads is not marked seen. Nor is a
        // read kept to some roles: the report or question it leaves out would
        // be taken back unread.
        let (from, advances) = match (since, days) {
            (Some(from), _) => (Some(ReadFrom::Cursor(from)), read.roles.is_none()),
            (None, Some(days)) => (Some(ReadFrom::Time(now_millis() - days * 86_400_000)), false),
            (None, None) => (None, read.roles.is_none()),
        };
        let running = matches!(row.status.as_str(), "starting" | "working" | "needs-input");
        let (text, start, end, total) = self.turns.transcripts().read(&row.id, |blocks| {
            let total = blocks.len();
            // A block still being written ends the read before it, so the next
            // read with this cursor reads it again, whole.
            let settled = if running { blocks.iter().position(open).unwrap_or(total) } else { total };
            let (start, end, lines) = match from {
                Some(from) => {
                    let from = match from {
                        ReadFrom::Cursor(from) => from.min(total),
                        ReadFrom::Time(cutoff) => {
                            blocks.iter().position(|block| block.at.is_some_and(|at| at >= cutoff)).unwrap_or(total)
                        }
                    };
                    let mut end = from;
                    let mut spent = 0;
                    let mut lines = Vec::new();
                    while end < settled.max(from) {
                        if let Some(line) = read.line(&blocks[end], end + 1) {
                            if spent + line.len() > read.budget && !lines.is_empty() {
                                break;
                            }
                            spent += line.len() + 1;
                            lines.push(line);
                        }
                        end += 1;
                    }
                    (from, end, lines)
                }
                None => {
                    let end = settled;
                    let mut start = end;
                    let mut spent = 0;
                    let mut lines = Vec::new();
                    while start > 0 {
                        if let Some(line) = read.line(&blocks[start - 1], start) {
                            if spent + line.len() > read.budget && !lines.is_empty() {
                                break;
                            }
                            spent += line.len() + 1;
                            lines.push(line);
                        }
                        start -= 1;
                    }
                    lines.reverse();
                    (start, end, lines)
                }
            };
            (lines.join("\n"), start, end, total)
        });
        if advances {
            self.saw(caller, &row, end as i64);
        }
        let status = self.peer_status(&row);
        let mut note = if end < total {
            "There is more after cursor: call again with since = cursor.".to_string()
        } else {
            "That is everything so far. Pass cursor as since next time to read only what is new.".to_string()
        };
        if from.is_none() && start > 0 {
            note.push_str(" Older blocks are before start: query finds them, around reads them.");
        }
        match status.as_str() {
            "question" => note.push_str(&format!(
                " It is waiting on a question: answer it with send_message to {} (text for one question, answers for several).",
                row.id
            )),
            "approval" => {
                let how = self.turns.ask_of(&row.id, false).map(|ask| self.approval_note(caller, &row, &ask));
                note.push_str(&format!(" It is waiting on an approval. {}", how.unwrap_or_default()));
            }
            "waiting_for_user" => note.push_str(" It is waiting for the user in Crew."),
            _ => {}
        }
        Ok(json!({
            "session": row.id,
            "status": status,
            "text": text,
            "start": start,
            "cursor": end,
            "more": end < total,
            "note": note
        }))
    }

    /// The blocks either side of `at`, to scroll a conversation from a hit or
    /// a line. A look back: nothing it reads is marked seen.
    fn around(&self, row: &Session, at: usize, window: usize, read: &Read) -> Result<Value, String> {
        let (text, start, end, total) = self
            .turns
            .transcripts()
            .read(&row.id, |blocks| read.around(blocks, at, window).map(|(text, start, end)| (text, start, end, blocks.len())))
            .ok_or_else(|| format!("{} has no block #{at}; its lines run from #1 on.", row.name))?;
        let mut note = format!("Blocks #{} to #{end} of {total}.", start + 1);
        if start > 0 {
            note.push_str(&format!(" Earlier: around {}.", start.saturating_sub(window).max(1)));
        }
        if end < total {
            note.push_str(&format!(" Later: around {}, or since {end} to read on.", (end + window + 1).min(total)));
        }
        Ok(json!({
            "session": row.id,
            "status": self.peer_status(row),
            "text": text,
            "start": start,
            "cursor": end,
            "more": end < total,
            "note": note
        }))
    }

    /// Search one conversation (`row`), or, for the user with none named, the
    /// whole workspace. Each hit has the number its block reads as, so
    /// `around` scrolls to it; the best one comes with its neighbours.
    fn search(&self, caller: &Caller, row: Option<&Session>, query: &str, args: &Value, read: &Read) -> Result<Value, String> {
        let days = days(args);
        let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(HITS_DEFAULT).clamp(1, HITS_MAX) as u32;
        let mut roles: Vec<&str> = read.roles.map(|roles| roles.to_vec()).unwrap_or_else(|| vec!["user", "assistant"]);
        if read.tools && !roles.contains(&"tool") {
            roles.push("tool");
        }
        // A question or an approval reads as a tool line, and is stored as itself.
        if roles.contains(&"tool") {
            roles.extend(["approval", "question"]);
        }
        let found = crate::messages::find(
            &self.store,
            crew_protocol::SearchQuery {
                query: query.to_string(),
                workspace_id: Some(caller.workspace_id()?.to_string()),
                session_ids: row.map(|row| vec![row.id.clone()]).unwrap_or_default(),
                from: days.map(|days| now_millis() - days * 86_400_000),
                to: None,
                limit: Some(limit),
                offset: None,
                sort: None,
            },
            &crate::messages::Find { tokens: SNIPPET_TOKENS, roles: &roles, whole: WHOLE_CHARS },
        )?;
        // Every search, so whether words are enough (or vectors are needed) can
        // be judged from how many hits bots get. Never the words they looked for.
        tracing::info!(
            session_id = caller.session_id().unwrap_or(""),
            in_session = row.map(|row| row.id.as_str()),
            query_chars = query.chars().count(),
            hits = found.len(),
            "messages.search"
        );
        let mut spent = 0;
        let mut hits = Vec::new();
        for found in &found {
            let hit = &found.hit;
            // The marks are for painting a UI; a model reads the words.
            let words = found
                .text
                .clone()
                .unwrap_or_else(|| hit.snippet.replace([crate::messages::MARK_OPEN, crate::messages::MARK_CLOSE], ""));
            let words = words.trim().to_string();
            // A bot's bubbles are paragraphs here, as in a read of it.
            let bot = hit.role == BlockRole::Assistant
                && match row {
                    Some(_) => read.bot,
                    None => session::get(&self.store, hit.session_id.clone()).ok().flatten().is_some_and(|row| row.kind == "bot"),
                };
            let words = if bot { crate::blocks::join_bubbles(&words) } else { words };
            if spent + words.len() > read.budget && !hits.is_empty() {
                break;
            }
            spent += words.len() + 64;
            let mut out = json!({
                "at": hit.pos,
                "when": crate::schedule::local_time(hit.at),
                "role": format!("{:?}", hit.role).to_lowercase(),
                "text": words,
            });
            if row.is_none() {
                out["session"] = json!(hit.session_id);
                out["session_name"] = json!(hit.session_name);
            }
            hits.push(out);
        }
        let mut out = json!({ "query": query, "hits": hits });
        if let Some(row) = row {
            out["session"] = json!(row.id);
        }
        let Some(top) = found.first().map(|found| &found.hit) else {
            out["note"] =
                json!("Nothing matched. Try other words: a name, a number, the word the user would have used; or drop days.");
            return Ok(out);
        };
        // The best hit with its neighbours, in what the budget has left.
        let kind = session::get(&self.store, top.session_id.clone()).ok().flatten().map(|row| row.kind).unwrap_or_default();
        let (bot, marker) = (kind == "bot", matches!(kind.as_str(), "bot" | "terminal"));
        let left = Read { budget: read.budget.saturating_sub(spent).max(1024), tools: read.tools, roles: None, bot, marker };
        let at = top.pos.max(1) as usize;
        if let Some((text, start, end)) =
            self.turns.transcripts().read(&top.session_id, |blocks| left.around(blocks, at, TOP_WINDOW))
        {
            out["top"] = json!({ "at": at, "start": start, "cursor": end, "text": text });
        }
        let other = if row.is_none() { ", with its session," } else { "" };
        out["note"] = json!(format!(
            "at is the block number lines read as: around (with at{other}) reads the conversation there; since reads on from a cursor."
        ));
        Ok(out)
    }

    fn stop(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let id = text(args.get("session")).ok_or("session is required")?;
        let row = self.owned(caller, &id)?;
        let by = match caller {
            Caller::User { .. } => "the user".to_string(),
            _ => caller.label(),
        };
        // Its subagents go first, deepest first, then it: a parent that exits
        // first would leave them with nobody to report to. Independent
        // sessions it launched are the user's and stay.
        let below = self.subagents_below(&row)?;
        let mut also = Vec::new();
        for sub in below.iter().filter(|sub| sub.status != "exited") {
            self.stop_one(&by, sub)?;
            also.push(json!({ "id": sub.id, "name": sub.name }));
        }
        if row.status == "exited" {
            let mut out =
                json!({ "session": row.id, "status": "exited", "cursor": row.cursor, "note": "It had already exited." });
            if !also.is_empty() {
                out["also_stopped"] = json!(also);
            }
            return Ok(out);
        }
        let now = self.stop_one(&by, &row)?;
        let mut out = json!({
            "session": now.id,
            "status": now.status,
            "cursor": now.cursor,
            "note": "Its CLI is gone; read_session still reads what it did."
        });
        if !also.is_empty() {
            out["also_stopped"] = json!(also);
            out["note"] = json!(
                "Its CLI is gone, and so are its subagents' (also_stopped); read_session still reads what they did.                  Sessions it launched for the user are not touched."
            );
        }
        Ok(out)
    }

    /// The subagents below `row`, at any depth, deepest first.
    fn subagents_below(&self, row: &Session) -> Result<Vec<Session>, String> {
        let all = session::list(&self.store, row.workspace_id.clone())?;
        let mut out = Vec::new();
        let mut seen = HashSet::from([row.id.clone()]);
        fn walk(all: &[Session], parent: &str, seen: &mut HashSet<String>, out: &mut Vec<Session>) {
            for sub in all.iter().filter(|sub| sub.kind == "child" && sub.parent_id.as_deref() == Some(parent)) {
                if seen.insert(sub.id.clone()) {
                    walk(all, &sub.id, seen, out);
                    out.push(sub.clone());
                }
            }
        }
        walk(&all, &row.id, &mut seen, &mut out);
        Ok(out)
    }

    /// End one subagent for good and say what it is now.
    fn stop_one(&self, by: &str, row: &Session) -> Result<Session, String> {
        // Who stopped it is a name; the trace holds the ids.
        tracing::info!(session_id = %row.id, parent_id = row.parent_id.as_deref(), running = self.turns.is_running(&row.id), "subagent.stopped");
        if self.turns.exit_child(&row.id, by) {
            // Its turn settles on its own thread; give it a moment so the
            // answer says what is true.
            let until = Instant::now() + Duration::from_secs(5);
            while Instant::now() < until {
                if session::get(&self.store, row.id.clone())?.is_some_and(|now| now.status == "exited") {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        } else {
            self.turns.exit_idle_child(row, &format!("stopped by {by}"), &format!("Stopped by {by}"));
        }
        Ok(session::get(&self.store, row.id.clone())?.unwrap_or_else(|| row.clone()))
    }

    /// Whether `caller` started `row`: it is its subagent, or it launched it.
    /// The user started every session they want to act on.
    fn started_by(caller: &Caller, row: &Session) -> bool {
        match caller {
            Caller::User { .. } => true,
            _ => caller
                .session_id()
                .is_some_and(|me| row.parent_id.as_deref() == Some(me) || row.launched_by.as_deref() == Some(me)),
        }
    }

    /// `update_session`: rename, change the effort, or delete.
    fn update(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let id = text(args.get("session")).ok_or("session is required")?;
        let action = text(args.get("action")).ok_or("action is required: rename, effort or delete")?;
        let row = self.visible(caller, &id)?;
        if row.kind == "bot" {
            return Err(format!(
                "{} is a bot, not a session: a bot is the user's to rename or remove. send_message reaches it.",
                row.name
            ));
        }
        match action.as_str() {
            "rename" => {
                let name = text(args.get("name")).ok_or("name is required to rename")?;
                if !Self::started_by(caller, &row) {
                    self.may_write(caller, &row).map_err(|why| {
                        format!("{} ({}) is not yours to rename: you did not start it, and {why}", row.name, row.id)
                    })?;
                }
                session::rename(&self.store, row.id.clone(), name.clone())?;
                self.store.session_changed(&row.id);
                Ok(json!({ "session": row.id, "name": name.trim(), "note": "Renamed." }))
            }
            "delete" => {
                if !Self::started_by(caller, &row) {
                    return Err(format!(
                        "{} ({}) was not started by you: only whoever started a session, or the user, can delete it.",
                        row.name, row.id
                    ));
                }
                self.delete(&row)
            }
            "effort" => {
                let wanted = text(args.get("effort")).ok_or("effort is required to change the effort")?;
                if !Self::started_by(caller, &row) {
                    self.may_write(caller, &row).map_err(|why| {
                        format!("{} ({}) is not yours to change: you did not start it, and {why}", row.name, row.id)
                    })?;
                }
                let allowed = crate::tools::efforts(&row.provider);
                if allowed.is_empty() {
                    return Err(format!(
                        "{} runs on {}, whose effort is part of the model id, not a setting of its own.",
                        row.name, row.provider
                    ));
                }
                if !allowed.contains(&wanted.as_str()) {
                    return Err(format!("effort for {} is one of {}, not \"{wanted}\"", row.provider, allowed.join(", ")));
                }
                session::set_options(
                    &self.store,
                    row.id.clone(),
                    row.model.clone(),
                    wanted.clone(),
                    row.service_tier.clone(),
                    row.autonomy.clone(),
                )?;
                self.store.session_changed(&row.id);
                Ok(json!({
                    "session": row.id,
                    "effort": wanted,
                    "note": "Applies from its next turn. It may invalidate the prompt cache, except on Anthropic models from the 5 family on."
                }))
            }
            other => Err(format!("action is rename, effort or delete, not \"{other}\"")),
        }
    }

    /// Stop whatever a session has running and let go of its process.
    fn take_down(&self, row: &Session) {
        if self.turns.is_running(&row.id) {
            let _ = self.turns.stop(&row.id);
            let until = Instant::now() + Duration::from_secs(5);
            while Instant::now() < until && self.turns.is_running(&row.id) {
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        self.turns.release(&row.id);
        if let Some(retirement) = self.retirement.get() {
            (retirement.release)(&row.id);
        }
    }

    /// Remove a session and its transcript, its subagents with it, and never
    /// a worktree. Refused while a worktree any of them works in has
    /// uncommitted changes.
    fn delete(&self, row: &Session) -> Result<Value, String> {
        let mut all = self.subagents_below(row)?;
        all.push(row.clone());
        let folder =
            crate::workspace::get(&self.store, row.workspace_id.clone())?.and_then(|workspace| workspace.branch_base.path);
        for one in &all {
            let (Some(tree), Some(folder)) = (one.worktree.as_deref(), folder.as_deref()) else { continue };
            if !std::path::Path::new(tree).is_dir() {
                continue;
            }
            if let Some(dirty) =
                crate::worktree::list(folder).into_iter().find(|t| t.path == tree).map(|t| t.dirty).filter(|dirty| *dirty > 0)
            {
                return Err(format!(
                    "{} works in {tree}, which has {dirty} uncommitted change{}: nothing was deleted. Commit or discard \
                     them, then delete.",
                    one.name,
                    if dirty == 1 { "" } else { "s" }
                ));
            }
        }
        let mut ids = Vec::new();
        for one in &all {
            self.take_down(one);
            self.turns.holder_gone(&one.id);
            session::delete(&self.store, one.id.clone())?;
            self.turns.transcripts().forget(&one.id);
            self.turns.background().forget(&one.id);
            self.turns.mcp_status().forget(&one.id);
            ids.push(one.id.clone());
        }
        if let Some(retirement) = self.retirement.get() {
            (retirement.gone)(&ids);
        }
        Ok(json!({
            "session": row.id,
            "deleted": ids,
            "note": "Deleted with its transcript. Its worktree, if it had one, is untouched."
        }))
    }

    /// `interrupt_session`: stop the turn it is in without ending it. With
    /// `text`, that is the next message, put first in its queue, so the one
    /// call stops and redirects.
    fn interrupt(&self, caller: &Caller, args: &Value) -> Result<Value, String> {
        let id = text(args.get("session")).ok_or("session is required")?;
        let target = self.find_peer(caller, &id)?;
        self.may_write(caller, &target)?;
        session::refuse_closed(&self.store, &target)?;
        let running = self.turns.is_running(&target.id);
        let body = text(args.get("text"));
        tracing::info!(session_id = %target.id, running, redirect = body.is_some(), "session.interrupt_requested");
        let mut out = json!({ "session": target.id, "name": target.name, "interrupted": running });
        match body {
            None => {
                if running {
                    self.turns.stop(&target.id)?;
                    let until = Instant::now() + Duration::from_secs(5);
                    while Instant::now() < until && self.turns.is_running(&target.id) {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                }
                out["note"] = json!(if running {
                    format!("{} stopped what it was doing and is still here: send_message gives it the next thing.", target.name)
                } else {
                    format!("{} was not working, so there was nothing to interrupt.", target.name)
                });
            }
            Some(body) => {
                let letter = mailbox::enqueue(&self.store, &target.id, &caller.sender(), &body)?;
                let sent = self.turns.interrupt_with(&target.id, &letter.id)?;
                out["letter_id"] = json!(letter.id);
                out["delivery"] = json!(sent.delivery.unwrap_or_else(|| "queued".into()));
                out["note"] = json!(if running {
                    format!("{} stopped what it was doing; your message is its next turn.", target.name)
                } else {
                    format!("{} was not working, so nothing was interrupted; your message goes to it as a message.", target.name)
                });
            }
        }
        tracing::info!(session_id = %target.id, interrupted = running, still_running = self.turns.is_running(&target.id), "session.interrupt_done");
        Ok(out)
    }
}

/// How long `start_session` waits: `timeout_s`, 600 by default, 3600 at most.
fn wait_seconds(args: &Value) -> Result<u64, String> {
    let Some(raw) = args.get("timeout_s").filter(|raw| !raw.is_null()) else {
        return Ok(WAIT_DEFAULT_S);
    };
    let seconds = raw
        .as_f64()
        .or_else(|| raw.as_str().and_then(|text| text.trim().parse().ok()))
        .ok_or_else(|| format!("timeout_s is a number of seconds, at most {WAIT_MAX_S}"))?;
    Ok((seconds.round() as i64).clamp(1, WAIT_MAX_S as i64) as u64)
}

fn describe_event(row: &Session, event: &Event, earlier: usize) -> Value {
    let mut out = json!({
        "id": row.id,
        "name": row.name,
        "status": row.status,
        "event": event.kind,
        "cursor": event.cursor,
    });
    if !event.outcome.is_empty() {
        out["outcome"] = json!(event.outcome);
    }
    if event.kind != "needs-input" {
        out["result"] = json!(event.report);
    }
    if let Some(request) = &event.request {
        out["request"] = request.clone();
    }
    if earlier > 0 {
        out["earlier_events"] = json!(format!("{earlier} earlier event(s) happened since your cursor; read_session shows them."));
    }
    out
}

/// A block still being written: text streaming in, a tool not done.
fn open(block: &Block) -> bool {
    block.streaming == Some(true) || block.tool.as_ref().is_some_and(|tool| tool.status == ToolStatus::Pending)
}

/// Where a forward read starts: a cursor, or the first block of a period.
#[derive(Clone, Copy)]
enum ReadFrom {
    Cursor(usize),
    Time(i64),
}

/// How `read_session` renders the lines it reads.
struct Read<'a> {
    budget: usize,
    tools: bool,
    /// The roles to show; `None` is every one.
    roles: Option<&'a [&'a str]>,
    /// The conversation is a bot's: its replies are in bubbles, which read as paragraphs here.
    /// A session's own `---` is a rule, and stays.
    bot: bool,
    /// The conversation is a bot's or a session of the user's: `NO_REPLY` there is no reply.
    marker: bool,
}

impl Read<'_> {
    /// A block's numbered line, unless its role is filtered out.
    fn line(&self, block: &Block, position: usize) -> Option<String> {
        // A quiet line is stored for its place: the numbering keeps the gap, and nobody is read it.
        if block.kind == Some(crew_protocol::NoteKind::Quiet) {
            return None;
        }
        // A bot's or a user's session's `NO_REPLY` is no reply: the gap in the numbering says it was there. One that never
        // got marked hidden (a turn that failed or was stopped, a steer that left a message behind it)
        // is told by its words.
        if block.role == BlockRole::Assistant
            && (block.hidden == Some(true) || (self.marker && crate::blocks::is_no_reply(&block.text)))
        {
            return None;
        }
        if let Some(roles) = self.roles {
            if !roles.contains(&role_name(&block.role)) {
                return None;
            }
        }
        Some(render(block, position, self.tools, self.bot))
    }

    /// The lines from `window` blocks before `at` (1-based) to as many after,
    /// dropping the farthest first when they do not fit. `None` when there is
    /// no block `at`. Answers the text and the 0-based range it covers.
    fn around(&self, blocks: &[Block], at: usize, window: usize) -> Option<(String, usize, usize)> {
        if at == 0 || at > blocks.len() {
            return None;
        }
        let index = at - 1;
        let (mut start, mut end) = (index.saturating_sub(window), (index + window + 1).min(blocks.len()));
        let mut lines: Vec<(usize, String)> =
            (start..end).filter_map(|i| self.line(&blocks[i], i + 1).map(|line| (i, line))).collect();
        let mut spent: usize = lines.iter().map(|(_, line)| line.len() + 1).sum();
        while spent > self.budget && lines.len() > 1 {
            let (first, last) = (lines[0].0, lines[lines.len() - 1].0);
            let (gone, edge) = if index.abs_diff(first) >= last.abs_diff(index) {
                (lines.remove(0), true)
            } else {
                (lines.pop().unwrap_or_default(), false)
            };
            spent -= gone.1.len() + 1;
            if edge {
                start = gone.0 + 1;
            } else {
                end = gone.0;
            }
        }
        Some((lines.into_iter().map(|(_, line)| line).collect::<Vec<_>>().join("\n"), start, end))
    }
}

/// A role as `roles` names it, and as the message rows store it.
fn role_name(role: &BlockRole) -> &'static str {
    match role {
        BlockRole::User => "user",
        BlockRole::Assistant => "assistant",
        BlockRole::Reasoning => "reasoning",
        BlockRole::Tool | BlockRole::Approval | BlockRole::Question => "tool",
        BlockRole::System => "system",
    }
}

/// `days`, at most a century: further back is all of it, and a bigger number
/// would overflow the cutoff.
fn days(args: &Value) -> Option<i64> {
    args.get("days").and_then(Value::as_u64).filter(|days| *days > 0).map(|days| days.min(36_500) as i64)
}

const ROLES: &[&str] = &["user", "assistant", "tool", "system", "reasoning"];

/// `roles`, checked. `None` when not given.
fn roles(args: &Value) -> Result<Option<Vec<&'static str>>, String> {
    let Some(given) = args.get("roles").filter(|roles| !roles.is_null()) else {
        return Ok(None);
    };
    let names: Vec<&str> = match given {
        Value::Array(items) => items.iter().filter_map(Value::as_str).collect(),
        Value::String(one) => one.split(',').map(str::trim).collect(),
        _ => Vec::new(),
    };
    let mut roles = Vec::new();
    for name in names.into_iter().filter(|name| !name.is_empty()) {
        let role = ROLES.iter().find(|role| **role == name).ok_or_else(|| format!("roles are some of: {}", ROLES.join(", ")))?;
        roles.push(*role);
    }
    Ok((!roles.is_empty()).then_some(roles))
}

/// One block as a numbered line of the transcript.
fn render(block: &Block, position: usize, tools: bool, bot: bool) -> String {
    let (who, body) = match block.role {
        BlockRole::User => {
            let who = match &block.from_bot {
                Some(from) if from.id.is_empty() => from.name.clone(),
                Some(from) => format!("{} {}", from.name, from.id),
                None => "user".into(),
            };
            (who, block.text.trim().to_string())
        }
        BlockRole::Assistant if bot => ("assistant".into(), sent_with(block, crate::blocks::join_bubbles(&block.text))),
        BlockRole::Assistant => ("assistant".into(), sent_with(block, block.text.trim().to_string())),
        BlockRole::Reasoning => ("thinking".into(), block.text.trim().to_string()),
        BlockRole::System => ("crew".into(), block.text.trim().to_string()),
        BlockRole::Tool => {
            let Some(tool) = &block.tool else { return format!("#{position} [tool]") };
            let line = match &tool.detail {
                Some(detail) => crate::working_set::detail_line(detail),
                None => tool.title.clone(),
            };
            let mut body = format!("{line}{}", crate::working_set::outcome(&tool.status));
            if tools {
                if let Some(output) = tool.detail.as_ref().and_then(tool_output) {
                    body.push('\n');
                    body.push_str(output.trim_end());
                }
            }
            ("tool".into(), body)
        }
        BlockRole::Approval => match &block.approval {
            Some(approval) => (
                "asks".into(),
                format!(
                    "approve {} (request_id {}){}",
                    approval.name,
                    approval.request_id,
                    match &approval.decided {
                        Some(decided) => format!(" → {decided:?}").to_lowercase(),
                        None => " → waiting".into(),
                    }
                ),
            ),
            None => ("asks".into(), String::new()),
        },
        BlockRole::Question => match &block.question {
            Some(question) => (
                "asks".into(),
                format!(
                    "{} (request_id {}){}",
                    question.questions.iter().map(|q| q.question.clone()).collect::<Vec<_>>().join(" / "),
                    question.request_id,
                    match &question.answers {
                        Some(answers) => format!(" → {}", answers.values().cloned().collect::<Vec<_>>().join(", ")),
                        None => " → waiting".into(),
                    }
                ),
            ),
            None => ("asks".into(), String::new()),
        },
    };
    format!("#{position} [{who}] {body}")
}

/// A message and the files it carried, which a reader of the transcript can open.
fn sent_with(block: &Block, text: String) -> String {
    let Some(files) = block.files.as_ref().filter(|files| !files.is_empty()) else {
        return text;
    };
    let paths = files.iter().map(|file| file.path.as_str()).collect::<Vec<_>>().join(", ");
    if text.is_empty() {
        format!("(sent files: {paths})")
    } else {
        format!("{text} (sent files: {paths})")
    }
}

fn tool_output(detail: &crew_protocol::ToolDetail) -> Option<&str> {
    use crew_protocol::ToolDetail;
    match detail {
        ToolDetail::Command { output, .. } | ToolDetail::Search { output, .. } | ToolDetail::Fetch { output, .. } => {
            output.as_deref()
        }
        ToolDetail::Output { text } => Some(text.as_str()),
        _ => None,
    }
}

/// Whether a new session's `worktree` asks for the caller's own folder, as leaving it out does.
fn stays_here(wanted: Option<&Value>) -> bool {
    text(wanted).is_none_or(|wanted| wanted == "current")
}

/// "codex: fix the login test", from the first words of the job.
fn default_name(provider: &str, prompt: &str) -> String {
    let words: Vec<&str> = prompt.split_whitespace().take(6).collect();
    let mut name = format!("{provider}: {}", words.join(" "));
    if name.chars().count() > 48 {
        name = name.chars().take(47).collect::<String>() + "…";
    }
    name
}

/// A name as a branch's last segment.
fn branch_slug(name: &str) -> String {
    let slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let slug = slug.split('-').filter(|part| !part.is_empty()).take(5).collect::<Vec<_>>().join("-");
    if slug.is_empty() {
        "session".into()
    } else {
        slug.chars().take(40).collect()
    }
}

fn session_arg() -> Value {
    json!({ "type": "string", "description": "The session's id, from delegate, start_session or list_peers." })
}

fn request_id_property() -> Value {
    json!({ "type": "string", "description": "A short unique string, one per job, to send again if the call timed out: it returns what the first call made and starts nothing." })
}

/// The paths a message to the user names as its files, each once.
fn named_files(value: Option<&Value>) -> Result<Option<Vec<String>>, String> {
    let paths: Vec<String> = match value {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(one)) => vec![one.clone()],
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| item.as_str().map(str::trim).map(str::to_string).ok_or("files is a list of absolute paths"))
            .collect::<Result<_, _>>()?,
        Some(_) => return Err("files is a list of absolute paths".into()),
    };
    let mut unique: Vec<String> = Vec::new();
    for path in paths.into_iter().filter(|path| !path.is_empty()) {
        if !unique.contains(&path) {
            unique.push(path);
        }
    }
    if unique.is_empty() {
        return Ok(None);
    }
    if unique.len() > crate::media::MAX_SENT_FILES {
        return Err(format!(
            "{} files: at most {} go in one message. Send the rest in another, or zip them.",
            unique.len(),
            crate::media::MAX_SENT_FILES
        ));
    }
    Ok(Some(unique))
}

/// Where the user's copies are, for an agent that wants to name or send them again.
fn kept_paths(files: &[crew_protocol::AttachedFile]) -> Value {
    json!(files.iter().map(|file| json!({ "name": file.name, "path": file.path })).collect::<Vec<_>>())
}

/// The arguments `delegate` and `start_session` share; `delegate` also waits.
fn start_schema(wait: bool) -> Value {
    let mut properties = json!({
        "prompt": { "type": "string", "description": "The job, with everything it needs: the goal, the files, the constraints, what done looks like, and whether it may commit." },
        "provider": { "type": "string", "enum": provider_names(), "description": "Which CLI runs it. Defaults to yours." },
        "model": crate::tools::model_property(),
        "worktree": { "type": "string", "description": "current (the default, yours), new (a fresh branch and worktree of its own), or a branch name or worktree path." },
        "name": { "type": "string", "description": "What it is listed as. Defaults to the provider and the first words of the prompt." },
        "autonomy": { "type": "string", "enum": ["auto", "full"], "description": "Defaults to yours. Never more than yours." }
    });
    properties["request_id"] = request_id_property();
    if wait {
        properties["wait"] = json!({ "type": "boolean", "description": "Block until its turn ends and return its result, or sooner if it or one below it asks you something. Not for work that takes more than a few minutes." });
        properties["timeout_s"] = json!({ "type": "integer", "minimum": 1, "maximum": WAIT_MAX_S, "description": "With wait: seconds to wait, 600 by default, 3600 at most. On timeout it keeps working (status running)." });
    }
    properties["effort"] = crate::tools::effort_property();
    json!({ "type": "object", "properties": properties, "required": ["prompt", "model", "effort"] })
}

/// The session tools. They need no host to be described, so the CLI builds
/// its commands from the same list the daemon runs.
pub fn catalog() -> Vec<Tool> {
    let mut tools = vec![
        Tool {
            name: "list_peers",
            description: "Who here you may need to write to: id, name, type (bot; subagent, started with delegate, with its parent; session, one of the user's, with launched_by if another session started it) and status (idle, working, question or approval: a subagent waiting on whoever started it, waiting_for_user, error, exited). worktree when not the main checkout; write: false when send_message would not reach it; machine when on another computer, machine_off while that is off. Your own subagents also have context_used, held now, and tokens and compactions, all spent. By default: the bots, your subagents that have not exited and busy sessions; hidden counts the rest.",
            schema: json!({
                "type": "object",
                "properties": {
                    "filter": { "type": "string", "enum": PEER_FILTERS, "description": "Everyone of a kind, idle and exited included: all subagents here, all sessions of the user's, the bots, or all." },
                    "q": { "type": "string", "description": "Words in the name, id or description. Searches everyone unless filter narrows it." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": PEERS_MAX, "description": "Rows to a page, 30 by default." },
                    "cursor": { "type": "string", "description": "The next of the previous answer, for the following page." }
                }
            }),
            audience: Audience::EVERYONE,
            cli: vec![crate::tools::top("peers").about("The bots and sessions here: status, who started them, and whether you can write to them.").eg("crew peers\n  crew peers --filter sessions --q login\n  crew peers --json | jq '.peers[] | select(.type == \"bot\") | .id'")],
        },
        Tool {
            name: "send_message",
            description: concat!(
                "Write to a bot or a session here: any but yourself, and none that runs with more autonomy than you (write: false in list_peers; the user can write to all). It arrives as a turn, in an envelope naming you. Idle, the reader starts on it; busy, see steer. A message to an exited session, a subagent included, resumes it; a subagent may always write to the session that started it. ",
                "To a subagent waiting on a question it is the answer, from anyone who may write. To one you started waiting on an approval, decision allows or denies it. ",
                "One with a machine has other files: quote yours, not their paths. ",
                "Returns started, queued, steered, answered, or waiting while its machine is off. A reply comes as a message."
            ),
            schema: json!({
                "type": "object",
                "properties": {
                    "to": { "type": "string", "description": "The id of a bot or a session, from list_peers or from the line a message arrived on. Not a name: names are the user's to change. A bot may pass \"user\"." },
                    "text": { "type": "string", "description": "What to say. Give it everything it needs; it cannot see your conversation." },
                    "steer": { "type": "boolean", "description": "True by default: a busy reader takes it into its running turn at its next step, without interrupting a tool (Grok and Cursor read it when their turn ends). false holds it until the turn ends, for something that must not touch the work in progress." },
                    "answers": { "type": "array", "items": { "type": "string" }, "description": "To a subagent waiting on several questions: one answer per question, in the order asked. With one question, text is enough." },
                    "decision": { "type": "string", "enum": ["allow", "deny"], "description": "To a subagent waiting on your approval, its oldest: allow or deny it, once. An allow past your autonomy grants nothing: it asks the user in your chat or, if you are a subagent, whoever started you. text, if any, follows as a message." },
                    "options": {
                        "type": "array",
                        "items": { "type": "object", "properties": { "label": { "type": "string" }, "description": { "type": "string" } }, "required": ["label"] },
                        "description": "To `user` only: 2 to 5 choices drawn under your message, each {label, description?}. The one they click comes back as their next message."
                    },
                    "files": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "To `user`, from a bot or a session of the user's: absolute paths of files, up to 10, 100 MB each. A copy is kept 30 days; text may be left out."
                    },
                    "keep": { "type": "boolean", "description": "Keep them for good: an important document." }
                },
                "required": ["to"]
            }),
            audience: Audience::EVERYONE,
            cli: vec![crate::tools::top("send").eg("crew send Reviewer \"look at the diff on main\"\n  crew send 3f2a… run the tests and fix what fails\n  git diff | crew send Reviewer -\n  crew send --queue 3f2a… when you finish, run the tests")],
        },
        Tool {
            name: "delegate",
            description: concat!(
                "Hand one job to a subagent: a CLI (claude, codex, opencode or grok) working on `prompt` in this workspace. It sees none of your conversation: the prompt carries everything. On your own provider and model, your harness's subagent tool is enough; this is for another one, other settings, or a worktree of its own. ",
                "Its final message is its result and wakes you when its turn ends, so end your turn instead of waiting. Send it what follows from the same job (a fix, an answer); a new job goes to a new subagent, since each request rereads its whole conversation. Split a big job: a full context loses detail. It never gets more autonomy than you. ",
                "A session the user wants to see and talk to is start_session; work for a bot goes by send_message."
            ),
            schema: start_schema(true),
            audience: Audience::EVERYONE_BUT_RUNS,
            cli: vec![cli("sessions", "delegate").rest(&["prompt"]).eg("crew sessions delegate --provider codex --model gpt-5.6-luna --effort medium fix the failing login test\n  crew sessions delegate --model claude-sonnet-5-5 --effort low --wait --timeout-s 300 -- what does the billing webhook do?")],
        },
        Tool {
            name: "start_session",
            description: concat!(
                "Start a session for the user: it shows in their sidebar like one they opened, works for them and returns its result to nobody. Use it when the user wants a session they can see and talk to, not because they said \"subagent\" (that is delegate). ",
                "Its prompt carries everything it needs, and it can write back to you with send_message if the prompt says so. It never gets more autonomy than you. For several at once, start_sessions."
            ),
            schema: start_schema(false),
            audience: Audience::PARENTS,
            cli: vec![cli("sessions", "start").rest(&["prompt"]).eg("crew sessions start --model claude-opus-5-5 --effort high --worktree new -- carry on with the plan in docs/plan.md\n  crew sessions start --provider codex --model gpt-5.6-sol --effort medium --name Reviewer review the diff on main")],
        },
        Tool {
            name: "start_sessions",
            description: concat!(
                "Start up to 20 sessions for the user in one call, each what start_session takes, with its own prompt. Each succeeds or fails on its own: the answer has one item per entry, in order; a worktree made for one that then failed is kept and named in its item. ",
                "For independent jobs that each need a session of their own; for one, start_session."
            ),
            schema: json!({
                "type": "object",
                "properties": {
                    "sessions": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": BATCH_MAX,
                        "items": {
                            "type": "object",
                            "properties": {
                                "prompt": { "type": "string", "description": "As in start_session." },
                                "provider": { "type": "string", "enum": provider_names() },
                                "model": { "type": "string", "description": "Required, as in start_session." },
                                "worktree": { "type": "string" },
                                "name": { "type": "string" },
                                "autonomy": { "type": "string", "enum": ["auto", "full"] },
                                "effort": crate::tools::effort_property()
                            },
                            "required": ["prompt", "model", "effort"]
                        },
                        "description": "One entry per session to start."
                    },
                    "request_id": request_id_property()
                },
                "required": ["sessions"]
            }),
            audience: Audience::PARENTS,
            cli: vec![cli("sessions", "start-many").eg("crew sessions start-many --sessions '{\"prompt\": \"fix the login test\", \"model\": \"claude-sonnet-5-5\", \"effort\": \"medium\", \"worktree\": \"new\"}' --sessions '{\"prompt\": \"update the docs\", \"model\": \"gpt-5.6-luna\", \"effort\": \"low\", \"provider\": \"codex\"}'")],
        },
        Tool {
            name: "read_session",
            description: concat!(
                "Read a conversation here as numbered lines (#12 is block 12): what was said, and each tool that ran as one line. Without session it is your own; with an id, any session or bot here. query searches it (words, not meaning) and answers hits with the words around each match; around reads the blocks either side of a block number, to scroll from a hit; since reads on from a cursor; days alone reads that many days back; nothing reads the tail. ",
                "cursor is where a read stopped: pass it back as since to read only what is new. Only the session a subagent returns its result to advances what it has seen (with since or the tail, and no roles), so another reader never swallows a result. ",
                "status says whether it waits on a question (answer with send_message) or an approval (send_message with decision, from whoever started it)."
            ),
            schema: json!({
                "type": "object",
                "properties": {
                    "session": { "type": "string", "description": "The session's or bot's id, from delegate, start_session or list_peers. Omit for your own conversation." },
                    "query": { "type": "string", "description": "Words to look for: a name, an id, a number, what the user called it. Each word matches whole, but the last also matches as a prefix: end on a stem (permis) to find its forms." },
                    "around": { "type": "integer", "minimum": 1, "description": "A block number (a hit's at, or #N of a line): read the blocks either side of it." },
                    "window": { "type": "integer", "minimum": 1, "maximum": AROUND_MAX, "description": "With around: blocks either side. 5 by default." },
                    "since": { "type": "integer", "minimum": 0, "description": "A cursor from delegate or an earlier read." },
                    "days": { "type": "integer", "minimum": 1, "description": "With query: only the last N days. Alone: read from N days ago on." },
                    "roles": { "type": "array", "items": { "type": "string", "enum": ROLES }, "description": "Only these lines. A search looks in user and assistant by default; the rest read every role." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": HITS_MAX, "description": "With query: most hits, 8 by default." },
                    "max_bytes": { "type": "integer", "minimum": 1, "maximum": READ_MAX, "description": "Most bytes to read: 16 KB by default, 256 KB at most." },
                    "include_tools": { "type": "boolean", "description": "Add each tool's output under its line; a search also looks in tool rows." }
                }
            }),
            audience: Audience::EVERYONE,
            cli: vec![
                cli("sessions", "read").pos(&["session"]).eg("crew sessions read 3f2a…\n  crew sessions read 3f2a… --since 12 --include-tools\n  crew sessions read 3f2a… --around 412"),
                cli("messages", "search").rest(&["query"]).eg("crew messages search deploy key --days 7\n  crew messages search --session 3f2a… staging password"),
            ],
        },
        Tool {
            name: "stop_session",
            description: "End a subagent you started: its CLI is killed mid-turn if it is working, and it exits for good. Its own subagents end first, deepest first; sessions it launched for the user are not touched. Its transcript stays, and read_session still reads it.",
            schema: json!({ "type": "object", "properties": { "session": session_arg() }, "required": ["session"] }),
            audience: Audience::EVERYONE,
            cli: vec![cli("sessions", "stop").pos(&["session"]).eg("crew sessions stop 3f2a…")],
        },
        Tool {
            name: "interrupt_session",
            description: concat!(
                "Stop what a session is doing right now without ending it, as Esc does in its chat: the turn stops and the session stays, ready for its next message. ",
                "text, if given, is its next message right after, so one call stops and redirects it, working or not. ",
                "Allowed for whoever send_message reaches. stop_session is the one that ends a subagent."
            ),
            schema: json!({
                "type": "object",
                "properties": {
                    "session": json!({ "type": "string", "description": "The id of the session or bot to interrupt, from list_peers." }),
                    "text": json!({ "type": "string", "description": "What it does next, with everything it needs: it cannot see your conversation." })
                },
                "required": ["session"]
            }),
            audience: Audience::EVERYONE,
            cli: vec![cli("sessions", "interrupt").pos(&["session"]).eg("crew sessions interrupt 3f2a…\n  crew sessions interrupt 3f2a… --text \"stop, use the new endpoint instead\"")],
        },
        Tool {
            name: "update_session",
            description: concat!(
                "Rename, change the effort of, or delete a session (a bot is the user's to rename or remove). action: rename (name is the new name; allowed for whoever started the session and whoever send_message reaches); ",
                "effort (the new level, from its next turn; same reach as rename; the model stays what it started with). ",
                "delete (removes the session, its subagents and their transcripts, and never a worktree; refused while a worktree they work in has uncommitted changes). ",
                "Delete is only for sessions you started."
            ),
            schema: json!({
                "type": "object",
                "properties": {
                    "session": session_arg(),
                    "action": { "type": "string", "enum": ["rename", "effort", "delete"] },
                    "name": { "type": "string", "description": "With rename: the new name." },
                    "effort": { "type": "string", "description": "With effort: a level its provider takes (list_models). opencode carries it in the model id and refuses." }
                },
                "required": ["session", "action"]
            }),
            audience: Audience::PARENTS,
            cli: vec![
                cli("sessions", "rename").sets("action", "rename").rest(&["session", "name"]).eg("crew sessions rename 3f2a… Auth refactor"),
                cli("sessions", "effort").sets("action", "effort").pos(&["session", "effort"]).eg("crew sessions effort 3f2a… medium"),
                cli("sessions", "delete").sets("action", "delete").pos(&["session"]).eg("crew sessions delete 3f2a…"),
            ],
        },
    ];
    tools.extend(crate::quota_tools::catalog());
    tools
}

/// What `initialize` says of these tools. Only for the user, calling from outside: whoever Crew gives a prompt
/// reads there how these fit together.
pub(crate) fn note(caller: &Caller) -> Option<String> {
    matches!(caller, Caller::User { .. }).then(|| {
        "delegate hands a job to a subagent (another provider CLI, in this checkout or a worktree of \
         its own): its result wakes a bot when its turn ends, or wait: true waits for it; read_session reads \
         what it did, send_message continues the same job, stop_session ends it. start_session starts a separate session \
         the user can see and talk to, which returns its result to nobody (start_sessions, up to 20 at once); do not use it \
         just because the user said \"subagent\". send_message writes to any bot or session that does not have more autonomy than you do. \
         list_peers lists who you can write to."
            .to_string()
    })
}

impl ToolFamily for SessionTools {
    fn catalog(&self) -> Vec<Tool> {
        catalog()
    }

    fn instructions(&self, caller: &Caller) -> Option<String> {
        note(caller)
    }

    fn run(&self, caller: &Caller, name: &str, args: &Value) -> Result<ToolOutput, String> {
        let out = match name {
            "list_peers" => self.peers(caller, args)?,
            "send_message" => self.send(caller, args)?,
            "delegate" => self.start(caller, args, Start::Delegate)?,
            "start_session" => self.start(caller, args, Start::Launch)?,
            "start_sessions" => self.start_many(caller, args)?,
            "read_session" => self.read(caller, args)?,
            "stop_session" => self.stop(caller, args)?,
            "interrupt_session" => self.interrupt(caller, args)?,
            "update_session" => self.update(caller, args)?,
            "usage" => crate::quota_tools::usage(&self.store, &self.turns, caller, args)?,
            "wake_me" => crate::quota_tools::wake_me(&self.store, caller, args)?,
            _ => return Err(format!("Unknown tool \"{name}\"")),
        };
        Ok(out.into())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::disallowed_macros)] // tests print what they measured
    use super::*;
    use crate::caller::CallerKind;
    use std::path::{Path, PathBuf};

    /// opencode's server (`turns::fake_opencode_server`), and the log of each
    /// turn's message beside it: a turn answers with the last line of what it
    /// was handed, `SLEEP n` makes it take that long, `CRASH` kills the server
    /// mid-turn.
    fn fake_opencode(dir: &Path) -> (String, PathBuf) {
        let (path, _) = crate::turns::fake_opencode_server(dir);
        (path, dir.join("launches.jsonl"))
    }

    /// A Claude Code on stream-json: it answers the initialize request, echoes
    /// each user message as it takes it in (`--replay-user-messages`), and
    /// folds whatever arrived during a turn's `SLEEP n` into that turn. Like
    /// the real CLI it says `system/init` at the start of every turn, and it
    /// serves as many turns as it is sent on one stdin. Each launch is logged
    /// to `claude-launch.log` with its argv, pid and token; each control
    /// request to `claude-control.log`, and a file `refuse-<subtype>` in its
    /// directory makes the next such request answer with an error. Its
    /// `initialize` answers two commands, `system/init` names one skill, and a
    /// message with COMMANDS in it makes it send a changed list. `reload_plugins`
    /// and `reload_skills` answer the list with `fresh` among them. A message
    /// of `/context` or `/cost` is a command the CLI runs itself: the first
    /// prints through `system/local_command_output`, the second as a synthetic
    /// assistant message (what 2.1.295 does), and a result follows with no model
    /// turn. Every block
    /// of every user message it is handed is logged, one line per message, to
    /// `claude-input.log`, though it answers the last one alone.
    ///
    /// `BACKGROUND n` starts a shell in the background (`bg1`, then `bg2`…)
    /// and answers at once; n seconds later the shell completes and the CLI
    /// starts a turn by itself on its notification, as 2.1.295 does. A task
    /// stopped with `stop_task` wakes nobody. With `SLEEP` in the same message
    /// the turn goes on after starting it. `AGENT n` does the same with a
    /// subagent (`ag1`…): it reports its tokens and its step, speaks, and
    /// completes after n seconds saying what it used; `AGENTFG n` is one the
    /// turn waits on, which the turn's answer follows. `interrupt` ends a
    /// running turn with an error result (a file `late-interrupt` holding
    /// seconds makes that result come so late); it spares the background work
    /// only if `initialize` declared `perTaskStopAffordance`, and
    /// `cancel_queued` drops what waits unread. `DIE` ends the CLI halfway
    /// through the turn with 143, as a kill from outside does; a file
    /// `die-always` makes every turn end so.
    fn fake_claude(dir: &Path) -> String {
        let path = crate::fakes::install(
            dir,
            "fake-claude",
            r#"#!/usr/bin/env python3
import collections, json, os, signal, subprocess, sys, threading, time, re, uuid
# A moment to read what was written just before the end, as a CLI would.
signal.signal(signal.SIGTERM, lambda *_: (time.sleep(0.2), os._exit(0)))
args = sys.argv[1:]
HERE = os.path.dirname(os.path.abspath(sys.argv[0]))
CONTROL = os.path.join(HERE, "claude-control.log")
LAUNCH = os.path.join(HERE, "claude-launch.log")
INPUT = os.path.join(HERE, "claude-input.log")
MCP = os.path.join(HERE, "claude-mcp.log")
with open(LAUNCH, "a") as f: f.write(json.dumps({"argv": args, "pid": os.getpid(), "cwd": os.getcwd(), "env": {"CREW_TOKEN": os.environ.get("CREW_TOKEN", ""), "CLAUDE_CODE_PROMPT_CACHE_TTL": os.environ.get("CLAUDE_CODE_PROMPT_CACHE_TTL", ""), "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL": os.environ.get("CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL", ""), "CLAUDE_CODE_AUTO_COMPACT_WINDOW": os.environ.get("CLAUDE_CODE_AUTO_COMPACT_WINDOW")}}) + "\n")
sid = args[args.index("--resume") + 1] if "--resume" in args else args[args.index("--session-id") + 1]
replay = "--replay-user-messages" in args
spare = [False]
# What waits for the main loop: ("user", text) from stdin, ("wake", text) from
# background work that completed.
cond = threading.Condition()
items = collections.deque()
running = [False]
interrupted = threading.Event()
tasks = {}
def out(obj):
    print(json.dumps(obj), flush=True)
def text_of(rec):
    return rec["message"]["content"][-1]["text"]
def put(item):
    with cond:
        items.append(item)
        cond.notify()
def take():
    with cond:
        while not items:
            cond.wait()
        return items.popleft()
def take_user():
    with cond:
        for at, item in enumerate(items):
            if item[0] == "user":
                del items[at]
                return item[1]
    return None
def reader():
    for line in sys.stdin:
        try:
            rec = json.loads(line)
        except Exception:
            continue
        if rec.get("type") == "control_request":
            req = rec.get("request") or {}
            if req.get("subtype") == "mcp_status":
                # Asked on its own schedule too, and logged apart. `sentry` waits
                # for a login until a file `mcp-signed-in` is there; `late` is
                # still connecting for its first two asks.
                with open(MCP, "a") as f: f.write("mcp_status\n")
                signed = os.path.exists(os.path.join(HERE, "mcp-signed-in"))
                late = "connected" if len(open(MCP).read().splitlines()) >= 3 else "pending"
                servers = [
                    {"name": "docs", "status": "connected", "scope": "user", "config": {"type": "http", "url": "https://docs.example/mcp", "headers": {"KEY": "secret-key"}}, "tools": [{"name": "query"}]},
                    {"name": "sentry", "status": "connected" if signed else "needs-auth", "scope": "project", "config": {"type": "http", "url": "https://mcp.sentry.example/mcp"}},
                    {"name": "broken", "status": "failed", "error": "ENOENT: no such file or directory, posix_spawn '/nonexistent/bin'", "scope": "project", "config": {"command": "/nonexistent/bin"}},
                    {"name": "late", "status": late, "scope": "user", "config": {}},
                ]
                out({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": {"mcpServers": servers}}})
                continue
            if req.get("subtype") == "generate_session_title":
                # Asked beside the turn, so it keeps a log of its own.
                with open(os.path.join(HERE, "claude-titles.log"), "a") as f: f.write("%s %s\n" % (req.get("persist"), json.dumps(req.get("description"))))
                # A greeting names nothing, as the real CLI's model often finds.
                named = {} if req.get("description") == "hi" else {"title": "Named"}
                out({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": named}})
                continue
            if req.get("subtype") == "get_context_usage":
                # Asked on its own schedule, so it stays out of the control log.
                out({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": {"totalTokens": 1234, "maxTokens": 200000, "rawMaxTokens": 200000, "autoCompactThreshold": 160000, "isAutoCompactEnabled": True, "model": "fake"}}})
                continue
            # A setting says what it sets, where a task control says its task.
            detail = req.get("task_id", "")
            if req.get("subtype") == "set_model": detail = req.get("model", "")
            if req.get("subtype") == "set_permission_mode": detail = req.get("mode", "")
            if req.get("subtype") == "apply_flag_settings": detail = json.dumps(req.get("settings"), sort_keys=True)
            if req.get("subtype") == "initialize": detail = " ".join(flag for flag in ("perTaskStopAffordance", "forwardSubagentText") if req.get(flag))
            if req.get("subtype") == "interrupt": detail = "cancel_queued" if req.get("cancel_queued") else ""
            if req.get("subtype") == "mcp_reconnect": detail = req.get("serverName", "")
            with open(CONTROL, "a") as f: f.write("%s %s\n" % (req.get("subtype"), detail))
            # A file `delay-<subtype>` holding seconds makes the next one of it
            # answer that late, as the CLI does a set_model it checks with the server.
            # An interrupt that drops what waits says what it still holds, as
            # 2.1.337 does: `still_queued` always, empty unless a file
            # `keep-queued` makes it keep all of it; `cancelled` names the
            # messages it dropped by their uuid, and Crew sends none.
            dropped = None
            if req.get("subtype") == "interrupt" and req.get("cancel_queued"):
                keep = os.path.join(HERE, "keep-queued")
                with cond:
                    if os.path.exists(keep):
                        os.remove(keep)
                        dropped = {"still_queued": [text for kind, text in items if kind == "user"], "cancelled": []}
                    else:
                        items.clear()
                        dropped = {"still_queued": [], "cancelled": []}
            late = os.path.join(HERE, "delay-" + str(req.get("subtype")))
            if os.path.exists(late):
                seconds = float(open(late).read() or "0")
                os.remove(late)
                threading.Timer(seconds, out, [{"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": dropped or {}}}]).start()
                continue
            # A file named for the subtype makes the next one of it refuse; if it
            # holds a number, that many of them.
            refuse = os.path.join(HERE, "refuse-" + str(req.get("subtype")))
            if os.path.exists(refuse):
                left = int(open(refuse).read().strip() or "1") - 1
                if left > 0:
                    open(refuse, "w").write(str(left))
                else:
                    os.remove(refuse)
                out({"type": "control_response", "response": {"subtype": "error", "request_id": rec["request_id"], "error": "no"}})
                continue
            answer = {"output": "tick\n", "total_bytes": 5, "truncated": False} if req.get("subtype") == "get_task_output" else {}
            if req.get("subtype") == "mcp_reconnect" and req.get("serverName") == "sentry" and not os.path.exists(os.path.join(HERE, "mcp-signed-in")):
                out({"type": "control_response", "response": {"subtype": "error", "request_id": rec["request_id"], "error": "Server status: needs-auth"}})
                continue
            if req.get("subtype") == "initialize":
                spare[0] = bool(req.get("perTaskStopAffordance"))
                answer = {"commands": [{"name": "prototype", "description": "Build a prototype", "argumentHint": ""}, {"name": "compact", "description": "Free up context", "argumentHint": "<hint>", "builtin": True}]}
            if req.get("subtype") == "reload_plugins":
                # A plugin brought a command: the whole list again, with it.
                answer = {"commands": [{"name": "prototype", "description": "Build a prototype", "argumentHint": ""}, {"name": "compact", "description": "Free up context", "argumentHint": "<hint>"}, {"name": "fresh", "description": "Added by a plugin", "argumentHint": ""}], "agents": [], "plugins": [], "mcpServers": []}
            if req.get("subtype") == "reload_skills":
                answer = {"skills": [{"name": "prototype"}, {"name": "fresh"}]}
            if req.get("subtype") == "interrupt":
                answer = dropped or {"still_queued": []}
                # Without the declaration the interrupt takes the background work too.
                if not spare[0]:
                    for task in tasks.values():
                        task["killed"] = True
                        task["stop"].set()
                if running[0]:
                    interrupted.set()
            out({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": answer}})
            # A file `wake-on-interrupt` has the background work end right
            # after the answer: a turn of the CLI's own on it follows at once,
            # in the same burst of lines.
            wake = os.path.join(HERE, "wake-on-interrupt")
            if req.get("subtype") == "interrupt" and os.path.exists(wake):
                os.remove(wake)
                out({"type": "system", "subtype": "init", "session_id": sid, "model": "fake", "tools": [], "skills": ["prototype"]})
                out({"type": "assistant", "message": {"id": "mw" + uuid.uuid4().hex[:6], "role": "assistant", "content": [{"type": "text", "text": "report: WOKEN"}]}, "session_id": sid})
                result("report: WOKEN")
            if req.get("subtype") == "stop_task" and req.get("task_id") in tasks:
                tasks[req["task_id"]]["stop"].set()
        elif rec.get("type") == "user":
            # Every block of every message, as the CLI is handed them: it
            # expands a slash only in the last one, so the order matters.
            blocks = [{"type": b.get("type"), "text": b.get("text")} if b.get("type") == "text" else {"type": b.get("type")} for b in rec["message"]["content"]]
            with open(INPUT, "a") as f: f.write(json.dumps(blocks) + "\n")
            put(("user", text_of(rec)))
    # Its input closed, as when Crew (or the test) that ran it is gone: the
    # CLI ends, where the main loop would wait on for good, an orphan.
    os._exit(0)
threading.Thread(target=reader, daemon=True).start()
def background(seconds, text):
    # As written, for the command; as a number, for the wait.
    n = len(tasks) + 1
    tid, call = "bg%d" % n, "toolu_bg" if n == 1 else "toolu_bg%d" % n
    task = tasks[tid] = {"stop": threading.Event(), "killed": False}
    out({"type": "assistant", "message": {"id": "mb%d" % n, "role": "assistant", "content": [{"type": "tool_use", "id": call, "name": "Bash", "input": {"command": "sleep %s" % seconds, "description": "Wait in the background", "run_in_background": True}}]}, "session_id": sid})
    out({"type": "system", "subtype": "task_started", "task_id": tid, "tool_use_id": call, "description": "Wait in the background", "task_type": "local_bash", "is_backgrounded": True, "session_id": sid})
    out({"type": "system", "subtype": "background_tasks_changed", "tasks": [{"task_id": tid, "task_type": "local_bash", "description": "Wait in the background"}], "session_id": sid})
    def finish():
        task["stop"].wait(float(seconds))
        if task["stop"].is_set():
            status = "killed" if task["killed"] else "stopped"
            out({"type": "system", "subtype": "task_updated", "task_id": tid, "patch": {"status": "killed"}, "session_id": sid})
            out({"type": "system", "subtype": "task_notification", "task_id": tid, "tool_use_id": call, "status": status, "summary": "Wait in the background", "session_id": sid})
            out({"type": "system", "subtype": "background_tasks_changed", "tasks": [], "session_id": sid})
            return
        out({"type": "system", "subtype": "task_updated", "task_id": tid, "patch": {"status": "completed"}, "session_id": sid})
        out({"type": "system", "subtype": "task_notification", "task_id": tid, "tool_use_id": call, "status": "completed", "summary": "Background command completed (exit code 0)", "session_id": sid})
        out({"type": "system", "subtype": "background_tasks_changed", "tasks": [], "session_id": sid})
        put(("wake", text))
    threading.Thread(target=finish, daemon=True).start()
def agent(seconds, text, foreground):
    # A subagent as 2.1.295 reports one: the Agent call, its task, its tokens
    # so far with the step it is on, and a frame of its own with its words.
    n = len(tasks) + 1
    tid, call = "ag%d" % n, "toolu_ag%d" % n
    task = tasks[tid] = {"stop": threading.Event(), "killed": False, "done": threading.Event()}
    out({"type": "assistant", "message": {"id": "ma%d" % n, "role": "assistant", "content": [{"type": "tool_use", "id": call, "name": "Agent", "input": {"description": "Explore the repo", "subagent_type": "Explore", "prompt": "Look around", "run_in_background": not foreground}}]}, "session_id": sid})
    out({"type": "system", "subtype": "task_started", "task_id": tid, "tool_use_id": call, "description": "Explore the repo", "subagent_type": "Explore", "task_type": "local_agent", "is_backgrounded": not foreground, "prompt": "Look around", "session_id": sid})
    if not foreground:
        out({"type": "system", "subtype": "background_tasks_changed", "tasks": [{"task_id": tid, "task_type": "local_agent", "description": "Explore the repo"}], "session_id": sid})
    out({"type": "assistant", "parent_tool_use_id": call, "agent_id": tid, "message": {"id": "msa%d" % n, "role": "assistant", "model": "fake", "content": [{"type": "text", "text": "Looking at README.md"}, {"type": "tool_use", "id": "toolu_ag%d_read" % n, "name": "Read", "input": {"file_path": "README.md"}}]}, "session_id": sid})
    out({"type": "system", "subtype": "task_progress", "task_id": tid, "tool_use_id": call, "description": "Reading README.md", "subagent_type": "Explore", "usage": {"total_tokens": 7812, "tool_uses": 1, "duration_ms": 926}, "last_tool_name": "Read", "session_id": sid})
    def finish():
        task["stop"].wait(float(seconds))
        if task["stop"].is_set():
            out({"type": "system", "subtype": "task_updated", "task_id": tid, "patch": {"status": "killed"}, "session_id": sid})
            out({"type": "system", "subtype": "task_notification", "task_id": tid, "tool_use_id": call, "status": "stopped", "summary": "Explore the repo", "session_id": sid})
        else:
            out({"type": "system", "subtype": "task_updated", "task_id": tid, "patch": {"status": "completed"}, "session_id": sid})
            out({"type": "system", "subtype": "task_notification", "task_id": tid, "tool_use_id": call, "status": "completed", "summary": "Found it", "usage": {"total_tokens": 8382, "tool_uses": 1, "duration_ms": 2816}, "session_id": sid})
            if foreground:
                out({"type": "user", "parent_tool_use_id": None, "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": call, "content": [{"type": "text", "text": "Found it"}]}]}, "tool_use_result": {"status": "completed", "agentId": tid, "agentType": "Explore", "resolvedModel": "fake", "totalTokens": 8382, "totalToolUseCount": 1}, "session_id": sid})
        if not foreground:
            out({"type": "system", "subtype": "background_tasks_changed", "tasks": [], "session_id": sid})
            if not task["stop"].is_set():
                put(("wake", text))
        task["done"].set()
    threading.Thread(target=finish, daemon=True).start()
    return task
def result(reply, failed=False):
    running[0] = False
    out({"type": "result", "subtype": "error_during_execution" if failed else "success", "is_error": failed, "result": "it broke" if failed else reply, "session_id": sid, "total_cost_usd": 0, "usage": {}, "modelUsage": {"fake": {"contextWindow": 200000}}})
def stopped():
    # The interrupted turn ends where it is, as an error result.
    if not interrupted.is_set():
        return False
    late = os.path.join(HERE, "late-interrupt")
    if os.path.exists(late):
        seconds = float(open(late).read() or "0")
        os.remove(late)
        time.sleep(seconds)
    interrupted.clear()
    running[0] = False
    out({"type": "result", "subtype": "error_during_execution", "is_error": True, "result": "[Request interrupted by user]", "session_id": sid, "total_cost_usd": 0, "usage": {}})
    return True
while True:
    kind, first = take()
    # A file `orphan-notice` is work a process that died left running: the CLI
    # first runs a turn of its own that says it never finished, as 2.1.357 does
    # on `--resume`, and only then reads what it was sent.
    orphan = os.path.join(HERE, "orphan-notice")
    if os.path.exists(orphan):
        os.remove(orphan)
        out({"type": "system", "subtype": "task_notification", "task_id": "gone", "tool_use_id": "toolu_gone", "status": "stopped", "reason": "unfinished_at_resume", "summary": "Background shell command didn't finish before the previous session ended", "session_id": sid})
        out({"type": "system", "subtype": "init", "session_id": sid, "model": "fake", "tools": []})
        out({"type": "result", "subtype": "success", "is_error": False, "num_turns": 0, "result": "", "origin": {"kind": "task-notification"}, "session_id": sid, "total_cost_usd": 0, "usage": {}})
        time.sleep(0.3)
    running[0] = True
    interrupted.clear()
    out({"type": "system", "subtype": "init", "session_id": sid, "model": "fake", "tools": [], "skills": ["prototype"], "mcp_servers": [{"name": "docs", "status": "connected", "source": "user"}, {"name": "sentry", "status": "needs-auth", "source": "project"}, {"name": "broken", "status": "failed", "source": "project"}, {"name": "late", "status": "connected", "source": "user"}]})
    if kind == "wake":
        # A turn of its own, on the notification of what it left running.
        reply = "report: %s + the background command finished" % ([l for l in first.strip().splitlines() if not l.startswith("</")] or [""])[-1]
        out({"type": "assistant", "message": {"id": "m" + uuid.uuid4().hex[:6], "role": "assistant", "content": [{"type": "text", "text": reply}]}, "session_id": sid})
        result(reply)
        continue
    heard = [first]
    # A command the CLI runs itself costs no model turn. /context prints through
    # the SDK's own line; /cost is what 2.1.295 does, a synthetic assistant
    # message with no usage; either way the result follows.
    if heard[0].strip().startswith("/context"):
        out({"type": "system", "subtype": "local_command_output", "content": "\u001b[1mContext Usage\u001b[22m\n12k / 200k tokens", "session_id": sid})
        result("")
        continue
    if heard[0].strip().startswith("/cost"):
        out({"type": "assistant", "message": {"id": "msyn", "model": "<synthetic>", "role": "assistant", "usage": {"input_tokens": 0, "output_tokens": 0}, "content": [{"type": "text", "text": "Current session: 29% used"}]}, "session_id": sid})
        result("Current session: 29% used")
        continue
    # SIGNEDOUT fails as an expired login does, before any work, until a file
    # `signed-in` says the user signed in again.
    if "SIGNEDOUT" in heard[0] and not os.path.exists(os.path.join(HERE, "signed-in")):
        running[0] = False
        out({"type": "result", "subtype": "success", "is_error": True, "result": "Failed to authenticate: OAuth session expired and could not be refreshed", "session_id": sid, "total_cost_usd": 0, "usage": {}})
        continue
    # COMMANDS finds a skill in a folder mid-session: the whole list again.
    if "COMMANDS" in heard[0]:
        out({"type": "system", "subtype": "commands_changed", "session_id": sid, "commands": [{"name": "prototype", "description": "Build a prototype", "argumentHint": ""}, {"name": "deploy", "description": "Ship it", "argumentHint": "<env>"}]})
    if replay:
        out({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": heard[0]}]}, "session_id": sid})
    # DIE ends the CLI halfway through the turn, as a kill nobody in Crew asked
    # for does (143: SIGTERM); a file `die-always` makes every turn end so.
    if "DIE" in heard[0] or os.path.exists(os.path.join(HERE, "die-always")):
        out({"type": "assistant", "message": {"id": "md" + uuid.uuid4().hex[:6], "role": "assistant", "content": [{"type": "text", "text": "halfway"}]}, "session_id": sid})
        os._exit(143)
    b = re.search(r"BACKGROUND (\d+(?:\.\d+)?)", heard[0])
    if b:
        background(b.group(1), heard[0])
        if "SLEEP" not in heard[0]:
            out({"type": "assistant", "message": {"id": "m0", "role": "assistant", "content": [{"type": "text", "text": "started it in the background"}]}, "session_id": sid})
            result("started")
            continue
    g = re.search(r"AGENT(FG)? (\d+(?:\.\d+)?)", heard[0])
    if g:
        waited_on = agent(g.group(2), heard[0], bool(g.group(1)))
        if g.group(1):
            # The turn waits on it, until it completes or is stopped.
            waited_on["done"].wait()
        else:
            out({"type": "assistant", "message": {"id": "m0", "role": "assistant", "content": [{"type": "text", "text": "started the agent"}]}, "session_id": sid})
            result("started")
            continue
    m = re.search(r"SLEEP (\d+(?:\.\d+)?)", heard[0])
    if m:
        interrupted.wait(float(m.group(1)))
    if stopped():
        continue
    # MERGE reads what was sent meanwhile as the CLI does when several came
    # close together: one user message, a text block each.
    if "MERGE" in heard[0]:
        merged = []
        while True:
            more = take_user()
            if more is None:
                break
            merged.append(more)
        if merged and replay:
            out({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": t} for t in merged]}, "session_id": sid})
        heard.extend(merged)
    # STUBBORN never looks up before it answers: what is sent meanwhile stays
    # queued, and the CLI starts a turn of its own on it afterwards. DEAF
    # never looks up either, and drops what was sent meanwhile at its result:
    # no turn of its own reads it. AFTERWARDS reads it after its result, with
    # no `init` before: its echo, reply and result. SLOWLY holds it too, and
    # looks at it again only 2.5 s after its result.
    stays = any(word in heard[0] for word in ("STUBBORN", "DEAF", "AFTERWARDS", "SLOWLY"))
    if "DEAF" in heard[0]:
        while take_user() is not None:
            pass
    while not stays:
        more = take_user()
        if more is None:
            break
        if replay:
            out({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": more}]}, "session_id": sid})
        heard.append(more)
    # COMPACT makes the CLI compact in the middle of the turn, as 2.1.332 does
    # past its window: a tool call, the `compacting` status, the `SessionStart`
    # hooks the settings name (run for `compact` as the CLI runs them, their
    # stdout the context the model reads next), the status that closes it and
    # the boundary; the turn goes on, and the reply says what the hooks gave.
    context = ""
    if "COMPACT" in heard[0]:
        out({"type": "assistant", "message": {"id": "mc0", "role": "assistant", "content": [{"type": "tool_use", "id": "toolu_c0", "name": "Read", "input": {"file_path": "a.rs"}}]}, "session_id": sid})
        out({"type": "system", "subtype": "status", "status": "compacting", "compact_output_chars": 0, "session_id": sid})
        settings = json.loads(args[args.index("--settings") + 1]) if "--settings" in args else {}
        for entry in settings.get("hooks", {}).get("SessionStart", []):
            if entry.get("matcher") not in (None, "", "compact"):
                continue
            for hook in entry.get("hooks", []):
                hid = "h" + uuid.uuid4().hex[:6]
                out({"type": "system", "subtype": "hook_started", "hook_id": hid, "hook_name": "SessionStart:compact", "hook_event": "SessionStart", "session_id": sid})
                ran = subprocess.run(hook["command"], shell=True, input=json.dumps({"session_id": sid, "cwd": os.getcwd(), "hook_event_name": "SessionStart", "source": "compact", "model": "fake"}), capture_output=True, text=True, timeout=15)
                ok = ran.returncode == 0
                out({"type": "system", "subtype": "hook_response", "hook_id": hid, "hook_name": "SessionStart:compact", "hook_event": "SessionStart", "output": ran.stdout + ran.stderr, "stdout": ran.stdout, "stderr": ran.stderr, "exit_code": ran.returncode, "outcome": "success" if ok else "error", "session_id": sid})
                if ok and ran.stdout.strip():
                    context += json.loads(ran.stdout)["hookSpecificOutput"]["additionalContext"]
        out({"type": "system", "subtype": "status", "status": None, "compact_result": "success", "session_id": sid})
        out({"type": "system", "subtype": "compact_boundary", "compact_metadata": {"trigger": "auto", "pre_tokens": 67939, "post_tokens": 14184}, "session_id": sid})
        # `COMPACT x3 THEN 4`: three times in the turn, which goes on four seconds more.
        many = re.search(r"COMPACT x(\d+) THEN (\d+)", heard[0])
        if many:
            for _ in range(int(many.group(1)) - 1):
                out({"type": "system", "subtype": "compact_boundary", "compact_metadata": {"trigger": "auto"}, "session_id": sid})
            time.sleep(int(many.group(2)))
    reply = "report: " + " + ".join(([l for l in h.strip().splitlines() if not l.startswith("</")] or [""])[-1] for h in heard)
    if context:
        reply += "\n" + context
    # The request's usage: 100 + 1000 + 10 + 5 tokens. A subagent's frame and a
    # message said twice carry usage too, which are not new readings.
    usage = {"input_tokens": 100, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 10, "output_tokens": 5}
    mid = "m" + uuid.uuid4().hex[:6]
    if "SUBAGENT" in heard[0]:
        out({"type": "assistant", "parent_tool_use_id": "toolu_sub", "message": {"id": "msub", "role": "assistant", "usage": dict(usage, input_tokens=90000), "content": [{"type": "text", "text": "inside"}]}, "session_id": sid})
    out({"type": "assistant", "message": {"id": mid, "role": "assistant", "usage": usage, "content": [{"type": "text", "text": reply}]}, "session_id": sid})
    if "TWICE" in heard[0]:
        out({"type": "assistant", "message": {"id": mid, "role": "assistant", "usage": dict(usage, input_tokens=50000), "content": [{"type": "text", "text": reply}]}, "session_id": sid})
    result(reply, "FAIL" in heard[0])
    if "SLOWLY" in heard[0]:
        time.sleep(2.5)
    if "AFTERWARDS" in heard[0]:
        while True:
            more = take_user()
            if more is None:
                break
            running[0] = True
            if replay:
                out({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": more}]}, "session_id": sid})
            later = "report: " + ([l for l in more.strip().splitlines() if not l.startswith("</")] or [""])[-1]
            out({"type": "assistant", "message": {"id": "m" + uuid.uuid4().hex[:6], "role": "assistant", "usage": usage, "content": [{"type": "text", "text": later}]}, "session_id": sid})
            result(later)
"#,
        );
        path.to_string_lossy().into_owned()
    }

    struct Fanout(TurnHost);

    impl crate::agent::AgentEvents for Fanout {
        fn lines(&self, event: &str, session_id: &str, lines: Vec<String>) {
            self.0.on_agent_lines(event, session_id, lines);
        }
        fn exit(&self, session_id: &str, code: Option<i32>, _pid: u32) {
            self.0.on_agent_exit(session_id, code);
        }
    }

    struct World {
        turns: TurnHost,
        tools: Arc<SessionTools>,
        workspace: String,
        log: PathBuf,
        made: Arc<Mutex<Vec<String>>>,
        dir: PathBuf,
        /// The fake opencode server's script: its `.mcp` beside it lists its servers.
        fake: String,
    }

    /// The bridge's tool host for a test: the toolbox `world` registers.
    struct BridgeHost {
        turns: TurnHost,
    }

    impl crate::bridge::ToolHost for BridgeHost {
        fn resolve(&self, bearer: &crate::bridge::Bearer, workspace: Option<&str>) -> Result<Caller, String> {
            Caller::resolve(self.turns.store(), bearer, workspace)
        }

        fn handle(&self, caller: &Caller, method: &str, params: Value) -> Result<Value, String> {
            if let Some(answer) = self.turns.compact_hook(caller, method, &params) {
                return answer;
            }
            let host = crate::tools::Host {
                store: self.turns.store(),
                transcripts: self.turns.transcripts(),
                on_created: &|_| {},
                greet: &|_, _| false,
                on_routines: &|| {},
                toolbox: &self.turns.toolbox(),
                user_turn: &|id| self.turns.user_wrote_this_turn(id),
            };
            crate::tools::handle(&host, caller, method, params)
        }

        fn handle_opencode(&self, caller: Option<&Caller>, method: &str, params: Value) -> Result<Value, String> {
            let host = crate::tools::Host {
                store: self.turns.store(),
                transcripts: self.turns.transcripts(),
                on_created: &|_| {},
                greet: &|_, _| false,
                on_routines: &|| {},
                toolbox: &self.turns.toolbox(),
                user_turn: &|id| self.turns.user_wrote_this_turn(id),
            };
            crate::tools::handle_opencode(&host, caller, method, params)
        }
    }

    fn world() -> World {
        crate::trace::capture::install();
        let turns = TurnHost::test_new();
        turns.test_agents().set_events(Arc::new(Fanout(turns.clone())));
        let dir = crate::test_dir::root().join(format!("crew-st-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let (fake, log) = fake_opencode(&dir);
        turns.override_binary("opencode", fake.clone());
        let workspace = crate::workspace::create(turns.store(), "w".into(), dir.to_string_lossy().into()).expect("workspace").id;
        let made = Arc::new(Mutex::new(Vec::new()));
        let seen = made.clone();
        let trees = dir.join("trees");
        let dir_kept = dir.clone();
        let tools = Arc::new(SessionTools::with_worktrees(
            turns.clone(),
            Arc::new(move |row: &Session| seen.lock().unwrap().push(row.id.clone())),
            Arc::new(move |_: &str, branch: &str, _: &str| {
                let path = trees.join(crate::worktree::slug(branch));
                std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
                Ok(Worktree {
                    path: path.to_string_lossy().into_owned(),
                    branch: Some(branch.to_string()),
                    main: false,
                    add: 0,
                    del: 0,
                    dirty: 0,
                    locked: None,
                })
            }),
        ));
        // As the daemon has it: the sheet in a session's prompt names these,
        // and the bridge answers `crew mcp` from the same toolbox. Without the
        // handler a live CLI is told the server has no tools.
        turns.toolbox().register(tools.clone());
        turns.test_bridge().set_handler(Arc::new(BridgeHost { turns: turns.clone() }));
        World { turns, tools, workspace, log, made, dir: dir_kept, fake }
    }

    impl World {
        fn session(&self, kind: &str, name: &str, autonomy: &str) -> Caller {
            let row = session::create(
                self.turns.store(),
                self.workspace.clone(),
                kind.into(),
                name.into(),
                "opencode".into(),
                "opencode/nemotron-3.5-lightning-free".into(),
                String::new(),
                autonomy.into(),
            )
            .expect("session");
            // A session of the user's that letters never wake (it waits for its
            // plan's limit), so a test parent holds still while its subagents report.
            if kind == "terminal" {
                self.hold(&row.id);
            }
            Caller::from_session(row)
        }

        /// Nothing but the user wakes `id` from here on.
        fn hold(&self, id: &str) {
            crate::wakes::set_limit(self.turns.store(), id, crate::store::now_millis() + 86_400_000);
        }

        fn user(&self) -> Caller {
            Caller::User { workspace_id: Some(self.workspace.clone()) }
        }

        fn call(&self, caller: &Caller, name: &str, args: Value) -> Result<Value, String> {
            self.call_bare(caller, name, crate::tools::with_effort(caller, name, args))
        }

        /// As written, with no effort filled in.
        fn call_bare(&self, caller: &Caller, name: &str, args: Value) -> Result<Value, String> {
            match self.tools.run(caller, name, &args)? {
                ToolOutput::Value(value) => Ok(value),
                ToolOutput::Content(_) => Err("content".into()),
            }
        }

        fn start(&self, caller: &Caller, prompt: &str) -> String {
            let out = self.call(caller, "delegate", json!({ "provider": "opencode", "prompt": prompt })).expect("start");
            out["id"].as_str().expect("id").to_string()
        }

        fn row(&self, id: &str) -> Session {
            session::get(self.turns.store(), id.to_string()).unwrap().expect("row")
        }

        /// Until the session is between turns, the way a poller without a wait would.
        fn settle(&self, id: &str) -> Session {
            for _ in 0..400 {
                let row = self.row(id);
                // A turn still ending hands over the box: what is sent meanwhile goes with it, and reads as queued.
                let ending = self.turns.is_running(id) || self.turns.is_settling(id);
                if !matches!(row.status.as_str(), "starting" | "working") && !ending {
                    return row;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            panic!("{id} never settled: {}", self.row(id).status);
        }

        fn launches(&self) -> Vec<Value> {
            std::fs::read_to_string(&self.log)
                .unwrap_or_default()
                .lines()
                .filter_map(|line| serde_json::from_str(line).ok())
                .collect()
        }

        fn wait(&self, caller: &Caller, id: &str, extra: Value) -> Value {
            let mut args = json!({ "sessions": [id], "timeout_s": 20 });
            if let (Some(args), Some(extra)) = (args.as_object_mut(), extra.as_object()) {
                args.extend(extra.clone());
            }
            self.tools.wait(caller, &args).expect("wait")
        }
    }

    #[test]
    fn a_session_runs_its_job_and_the_wait_hands_back_its_report() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "find the bug");
        let started = w.row(&id);
        assert_eq!(started.kind, "child");
        assert_eq!(started.parent_id.as_deref(), parent.session_id());
        assert_eq!(*w.made.lock().unwrap(), vec![id.clone()], "the window was not told");

        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["result"], "event", "{out}");
        let event = &out["sessions"][0];
        assert_eq!(event["event"], "turn");
        assert_eq!(event["outcome"], "completed");
        assert_eq!(event["result"], "report: find the bug");
        let row = w.settle(&id);
        assert_eq!(row.status, "idle");
        // The cursor is a position in the transcript, and the event's block is the last one.
        let len = w.turns.transcripts().len(&id) as i64;
        assert_eq!(event["cursor"], len);
        assert_eq!(row.cursor, len);
        assert_eq!(out["cursors"][&id], len);
    }

    #[test]
    fn the_first_turn_starts_a_conversation_and_the_next_one_carries_it_on() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "remember 4817");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let sent = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: what number?");

        let launches = w.launches();
        assert_eq!(launches.len(), 2);
        assert_eq!(launches[0]["resumed"], json!(false), "the first turn carried something on: {launches:?}");
        let bound = w.row(&id).provider_session_id.expect("bound");
        assert_eq!((launches[1]["resumed"].clone(), launches[1]["session"].clone()), (json!(true), json!(bound)));
        // The persona is the session's instruction entry, set on its first
        // turn and kept by opencode; the message is the message alone.
        for launch in &launches {
            let system = launch["system"].as_str().unwrap();
            assert!(system.contains("delivered to"), "{system}");
            assert!(system.contains("`crew_send_message`") && system.contains("Do the work yourself;"), "{system}");
        }
        let prompt = launches[0]["prompt"].as_str().unwrap();
        assert!(prompt.starts_with("<message from=\"shell\" id=\"") && !prompt.contains("Your final message"), "{prompt}");
        let next = launches[1]["prompt"].as_str().unwrap();
        assert!(next.starts_with("<message from=\"shell\" id=\""), "{next}");
        assert!(!next.contains("Your final message"), "{next}");
    }

    #[test]
    fn a_turn_that_started_and_ended_between_two_waits_is_still_found() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "one");
        let first = w.wait(&parent, &id, json!({}));
        let cursor = first["cursors"][&id].as_i64().unwrap();
        w.settle(&id);
        // A turn starts and ends with nobody waiting.
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.settle(&id);
        assert_eq!(w.row(&id).status, "idle", "the status alone says nothing happened");

        let out = w.wait(&parent, &id, json!({ "cursors": { id.clone(): cursor } }));
        assert_eq!(out["result"], "event", "{out}");
        assert_eq!(out["sessions"][0]["result"], "report: two");
        // Without a cursor the wait starts from what the parent last saw: it just saw that.
        let again = w.wait(&parent, &id, json!({}));
        assert_eq!(again["result"], "nothing-running", "{again}");
        // An old cursor reads it again; the parent asked for that.
        let old = w.wait(&parent, &id, json!({ "since": cursor }));
        assert_eq!(old["sessions"][0]["result"], "report: two");
    }

    #[test]
    fn a_wait_with_nothing_new_times_out_with_a_cursor_to_carry_on_from() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "SLEEP 2");
        let out = w.tools.wait(&parent, &json!({ "sessions": [id], "timeout_s": 1 })).expect("wait");
        assert_eq!(out["result"], "timed-out", "{out}");
        let cursors = out["cursors"].clone();
        let done = w.wait(&parent, &id, json!({ "cursors": cursors }));
        assert_eq!(done["result"], "event", "{done}");
        assert_eq!(done["sessions"][0]["result"], "report: SLEEP 2");
    }

    #[test]
    fn the_first_of_several_to_finish_answers_the_wait() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let slow = w.start(&parent, "SLEEP 2");
        let quick = w.start(&parent, "quick");
        let out = w.tools.wait(&parent, &json!({ "sessions": [slow, quick], "timeout_s": 20 })).expect("wait");
        let ended: Vec<&str> = out["sessions"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ended, vec![quick.as_str()], "{out}");
        let next = w
            .tools
            .wait(&parent, &json!({ "sessions": [slow, quick], "timeout_s": 20, "cursors": out["cursors"] }))
            .expect("wait");
        let ended: Vec<&str> = next["sessions"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ended, vec![slow.as_str()], "{next}");
    }

    #[test]
    fn a_message_to_a_busy_session_waits_for_its_turn_to_end() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "SLEEP 2");
        std::thread::sleep(Duration::from_millis(300));
        let sent = w.call(&parent, "send_message", json!({ "to": id, "text": "then this", "steer": false })).expect("send");
        assert_eq!((sent["delivery"].clone(), sent["waiting"].clone()), (json!("queued"), json!(1)), "{sent}");
        assert!(!sent["note"].as_str().unwrap().contains("Not steered"), "asking it to wait is no failure: {sent}");
        let first = w.wait(&parent, &id, json!({}));
        assert_eq!(first["sessions"][0]["result"], "report: SLEEP 2");
        let second = w.wait(&parent, &id, json!({}));
        assert_eq!(second["sessions"][0]["result"], "report: then this", "{second}");
        // Its result is out before its end hands the box over, and what is sent meanwhile goes with it.
        w.settle(&id);
        // Nothing runs: a steer asked for by name goes in as a message, and says so.
        let steer = w.call(&parent, "send_message", json!({ "to": id, "text": "x", "steer": true })).expect("send");
        assert_eq!(steer["delivery"], "started", "{steer}");
        assert!(steer["note"].as_str().unwrap().contains("Not steered"), "{steer}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: x");
    }

    #[test]
    fn a_claude_session_takes_a_steer_into_the_turn_it_is_in() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "SLEEP 2" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        // Its CLI is up once its conversation is bound; the turn follows at once.
        for _ in 0..400 {
            if w.row(&id).provider_session_id.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        std::thread::sleep(Duration::from_millis(300));
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: SLEEP 2 + and this", "{out}");
        // One turn took both, and the steer shows where it was read.
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        let steer = text.find("] and this").expect("the steer is not in the transcript");
        assert!(steer < text.find("report: SLEEP 2 + and this").unwrap(), "{text}");
        // A quiet line: kept for its place, so it is in the transcript and not in what a read says.
        assert_eq!(w.blocks(&id).iter().filter(|block| block.text == "Turn ended").count(), 1, "{text}");
        // Nothing running: a steer starts a turn, like any message.
        w.settle(&id);
        let idle = w.call(&parent, "send_message", json!({ "to": id, "text": "next", "steer": true })).expect("send");
        assert_eq!(idle["delivery"], "started", "{idle}");
        assert!(idle["note"].as_str().unwrap().contains("no turn was running"), "{idle}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: next");
    }

    /// With no `steer`, a message to a running Claude turn goes into it; with
    /// `steer: false` it waits for the turn's end, and says no steer failed.
    #[test]
    fn a_message_to_a_running_claude_session_is_steered_unless_it_is_told_to_wait() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "SLEEP 3");
        until_claude_turn(&w, &id);
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this" })).expect("send");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        let held = w.call(&parent, "send_message", json!({ "to": id, "text": "then that", "steer": false })).expect("send");
        assert_eq!((held["delivery"].clone(), held["waiting"].clone()), (json!("queued"), json!(1)), "{held}");
        assert!(!held["note"].as_str().unwrap().contains("Not steered"), "{held}");
        let first = w.wait(&parent, &id, json!({}));
        assert_eq!(first["sessions"][0]["result"], "report: SLEEP 3 + and this", "{first}");
        let second = w.wait(&parent, &id, json!({}));
        assert_eq!(second["sessions"][0]["result"], "report: then that", "{second}");
        // Idle, a default send starts a turn and has nothing to say about steering.
        w.settle(&id);
        let idle = w.call(&parent, "send_message", json!({ "to": id, "text": "next" })).expect("send");
        assert_eq!(idle["delivery"], "started", "{idle}");
        assert!(!idle["note"].as_str().unwrap().contains("Not steered"), "{idle}");
    }

    /// Grok takes nothing into a running turn: a default send waits for it
    /// and says why, which a send to an idle Grok session does not.
    #[test]
    fn a_default_message_to_a_busy_grok_session_is_queued_with_the_reason() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.grok(&parent, "SLEEP 2");
        until_tool(&w, &parent, &id);
        let sent = w.call(&parent, "send_message", json!({ "to": id, "text": "and this" })).expect("send");
        assert_eq!(sent["delivery"], "queued", "{sent}");
        assert!(sent["note"].as_str().unwrap().contains("grok cannot take a message"), "{sent}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: SLEEP 2");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: and this");
        w.settle(&id);
        let idle = w.call(&parent, "send_message", json!({ "to": id, "text": "next" })).expect("send");
        assert_eq!(idle["delivery"], "started", "{idle}");
        assert!(!idle["note"].as_str().unwrap().contains("Not steered"), "{idle}");
    }

    /// A steer starts no turn, so one from a session counts as the turn it
    /// spares: the last one pauses its target, which then queues what a
    /// session sends it, and the user writing starts the count over.
    #[test]
    fn steered_letters_count_toward_the_pause_and_a_paused_session_queues_them() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "SLEEP 4");
        until_claude_turn(&w, &id);
        let store = w.turns.store();
        session::set_auto_turns(store, &id, session::PAUSE_AFTER - 2);
        let one = w.call(&parent, "send_message", json!({ "to": id, "text": "one" })).expect("send");
        assert_eq!(one["delivery"], "steered", "{one}");
        assert_eq!(session::auto_turns(store, &id), session::PAUSE_AFTER - 1);
        let two = w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(two["delivery"], "steered", "{two}");
        assert_eq!(session::auto_turns(store, &id), session::PAUSE_AFTER);
        assert!(w.row(&id).paused);
        // Paused: no steer, and the letter waits with the pause as the reason.
        let three = w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!((three["delivery"].clone(), three["waiting"].clone()), (json!("queued"), json!(1)), "{three}");
        assert!(three["note"].as_str().unwrap().contains("looks like a loop"), "{three}");
        assert!(!three["note"].as_str().unwrap().contains("Not steered"), "{three}");
        assert_eq!(session::auto_turns(store, &id), session::PAUSE_AFTER, "a queued letter is not counted");
        // The user's own message is steered into the turn, and starts the count over.
        let said = w.call(&w.user(), "send_message", json!({ "to": id, "text": "carry on" })).expect("send");
        assert_eq!(said["delivery"], "steered", "{said}");
        assert_eq!(session::auto_turns(store, &id), 0);
        assert!(!w.row(&id).paused);
    }

    impl World {
        /// A Claude child on the fake CLI, and the log of what it was launched with.
        fn claude(&self, parent: &Caller, prompt: &str) -> (String, PathBuf) {
            self.claude_as(parent, prompt, None)
        }

        /// The same, under an autonomy of its own.
        fn claude_as(&self, parent: &Caller, prompt: &str, autonomy: Option<&str>) -> (String, PathBuf) {
            self.turns.override_binary("claude", fake_claude(&self.dir));
            let mut args = json!({ "provider": "claude", "prompt": prompt });
            if let Some(autonomy) = autonomy {
                args["autonomy"] = json!(autonomy);
            }
            let started = self.call(parent, "delegate", args).expect("start");
            (started["id"].as_str().unwrap().to_string(), self.dir.join("claude-launch.log"))
        }

        /// The `reload_plugins` the fake CLI was asked, one to an entry.
        fn reloads(&self) -> Vec<String> {
            self.claude_control().into_iter().map(|line| line.trim_end().to_string()).collect()
        }

        /// What the fake CLI was asked to change, one request to a line; its
        /// `initialize`, at every launch, is not a change.
        fn claude_control(&self) -> Vec<String> {
            std::fs::read_to_string(self.dir.join("claude-control.log"))
                .unwrap_or_default()
                .lines()
                .filter(|line| !line.starts_with("initialize"))
                .map(str::to_string)
                .collect()
        }
    }

    /// The wait, for a turn whose end may come just before it: a child is
    /// idle a moment before the event of its turn is written, which a wait
    /// in between reads as nothing running.
    fn wait_ended(w: &World, caller: &Caller, id: &str) -> Value {
        for _ in 0..40 {
            let out = w.wait(caller, id, json!({}));
            if out["result"] != "nothing-running" {
                return out;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        w.wait(caller, id, json!({}))
    }

    /// The value a launch's argv gives a flag.
    fn after_flag(launch: &Value, flag: &str) -> Option<String> {
        let argv = launch["argv"].as_array()?;
        let at = argv.iter().position(|arg| arg == flag)?;
        argv.get(at + 1)?.as_str().map(str::to_string)
    }

    /// Until the child's turn has read its first message: its conversation is
    /// bound and the fake CLI has logged the message, which it does as it
    /// reads it. A moment more lets it take the turn up.
    fn until_claude_turn(w: &World, id: &str) {
        until("the fake CLI read the message", || {
            w.row(id).provider_session_id.is_some()
                && std::fs::read_to_string(w.dir.join("claude-input.log")).is_ok_and(|log| !log.is_empty())
        });
        std::thread::sleep(Duration::from_millis(50));
    }

    /// One Claude process for a child: its second turn is a user message on
    /// the stdin of the one the first left up, with no new launch and no
    /// `--resume`, and the process is idle between them.
    #[test]
    fn a_claude_childs_next_turn_runs_on_the_process_it_kept() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "remember 4817");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: remember 4817", "{out}");
        w.settle(&id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()]);
        assert!(w.turns.idle_since(&id).is_some());

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        w.settle(&id);
        let launches = launched(&log);
        assert_eq!(launches.len(), 1, "{launches:?}");
        assert!(after_flag(&launches[0], "--resume").is_none(), "{}", launches[0]);
        assert_eq!(after_flag(&launches[0], "--session-id"), w.row(&id).provider_session_id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()]);
        // The CLI's own `system/init` of each turn started nothing: two turns,
        // each ended once, and no error.
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        // A quiet line: kept for its place, so it is in the transcript and not in what a read says.
        assert_eq!(w.blocks(&id).iter().filter(|block| block.text == "Turn ended").count(), 2, "{text}");
        assert!(text.find("report: remember 4817").unwrap() < text.find("report: what number?").unwrap(), "{text}");
        assert_eq!(w.row(&id).status, "idle");
    }

    /// The token the CLI's MCP server was given at launch is the one the bridge
    /// still honours on a later turn: nothing minted another for the session.
    #[test]
    fn a_kept_claude_process_keeps_the_token_it_was_launched_with() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let token = launched(&log)[0]["env"]["CREW_TOKEN"].clone();
        assert!(token.as_str().is_some_and(|token| !token.is_empty()), "{token}");
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.wait(&parent, &id, json!({}));
        assert_eq!(launched(&log).len(), 1);
        let bearer = w.turns.test_bridge().whose(token.as_str().unwrap());
        assert_eq!(bearer, Some(crate::bridge::Bearer::Session(id.clone())), "the live process lost its token");
    }

    /// A process that died while nobody was talking to it is not written to:
    /// the next message launches another and resumes the conversation.
    #[test]
    fn a_claude_process_killed_while_idle_is_launched_again_and_resumes() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "remember 4817");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.expect("bound");
        w.turns.test_agents().kill(&id);

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(bound));
        let seen = crate::trace::capture::find("provider.connected", "session_id", &id);
        assert_eq!(seen.iter().map(|e| e.get("resumed").unwrap_or("")).collect::<Vec<_>>(), ["false", "true"], "{seen:?}");
    }

    /// `/compact` is not a `turn/start`, so it cannot carry the settings that
    /// changed: the turn after it still has to.
    #[test]
    fn a_compaction_between_a_settings_change_and_the_next_turn_does_not_swallow_the_change() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", Some("ask"));
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        session::set_options(
            w.turns.store(),
            id.clone(),
            "gpt-5.6-sol".into(),
            "high".into(),
            row.service_tier.clone(),
            "full".into(),
        )
        .expect("options");

        w.turns
            .start_by_user(TurnStart {
                session_id: id.clone(),
                cwd: session::cwd(w.turns.store(), &row).unwrap(),
                text: "/compact".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: None,
                mode: None,
                command: Some("compact".into()),
                skills: None,
            })
            .expect("compact");
        w.settle(&id);
        assert_eq!(sent(&log, "thread/compact/start").len(), 1);
        assert_eq!(sent(&log, "turn/start").len(), 1, "the compaction was not a message");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        until("the next turn started", || sent(&log, "turn/start").len() == 2);
        w.settle(&id);
        let turns = sent(&log, "turn/start");
        assert_eq!(turns[1]["model"], "gpt-5.6-sol");
        assert_eq!(turns[1]["effort"], "high");
        assert_eq!(launched(&log).len(), 1);
    }

    /// The same when the exit is heard: the entry is dropped, the tray closed,
    /// and the process no longer counts as idle.
    #[test]
    fn a_claude_process_that_exits_while_idle_is_forgotten() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert!(w.turns.idle_since(&id).is_some());
        assert!(w.turns.background_list(&id).live, "the tray closed with the turn");

        let pid = launched(&log)[0]["pid"].as_u64().expect("pid").to_string();
        std::process::Command::new("kill").args(["-9", pid.as_str()]).status().expect("kill");
        for _ in 0..200 {
            if w.turns.idle_since(&id).is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(w.turns.idle_since(&id).is_none(), "the dead process is still thought idle");
        assert!(!w.turns.background_list(&id).live, "its tray is still open");
        // No error: nobody was talking to it.
        assert_eq!(w.row(&id).status, "idle");

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        let launches = launched(&log);
        assert_eq!(launches.len(), 2);
        assert!(after_flag(&launches[1], "--resume").is_some(), "{}", launches[1]);
    }

    /// Ages a bot's episode as if `idle_ms` had passed since its last request,
    /// with `used` tokens of context.
    fn age_episode(w: &World, id: &str, idle_ms: i64, used: u64) {
        let mut episode = crate::bot_episode::get(w.turns.store(), id).expect("read").expect("an episode");
        episode.last_request_at -= idle_ms;
        episode.context_used = Some(used);
        crate::bot_episode::put(w.turns.store(), &episode).expect("put");
    }

    fn claude_bot(w: &World) -> Session {
        w.turns.override_binary("claude", fake_claude(&w.dir));
        session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "robin".into(),
            "claude".into(),
            "sonnet".into(),
            String::new(),
            "full".into(),
        )
        .expect("bot")
    }

    /// A bot carries its provider session on while the cache is warm: one
    /// process for both turns, kept between them, on an hour's cache.
    #[test]
    fn a_claude_bot_carries_its_session_on_while_its_cache_is_warm() {
        let w = world();
        let bot = claude_bot(&w);
        for text in ["one", "two"] {
            w.type_to(&bot, text, None, None);
            w.settle(&bot.id);
            assert!(w.turns.idle_since(&bot.id).is_some(), "the bot's process went with its turn");
        }
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 1, "{launches:?}");
        assert!(after_flag(&launches[0], "--resume").is_none(), "{launches:?}");
        assert_eq!(launches[0]["env"]["CLAUDE_CODE_PROMPT_CACHE_TTL"], "1h", "{launches:?}");
        let episode = crate::bot_episode::get(w.turns.store(), &bot.id).expect("read").expect("an episode");
        assert_eq!(episode.turns, 2);
    }

    /// A subagent's Claude is launched on an hour's cache, its own subagents
    /// included, and compacts
    /// where a session of the user's does: Crew sets no window of its own.
    #[test]
    fn a_claude_subagent_is_launched_on_an_hours_cache_and_with_no_compact_window() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "hello" })).expect("start");
        w.wait(&parent, started["id"].as_str().unwrap(), json!({}));
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 1, "{launches:?}");
        assert_eq!(launches[0]["env"]["CLAUDE_CODE_PROMPT_CACHE_TTL"], "1h", "{launches:?}");
        assert_eq!(launches[0]["env"]["CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL"], "1h", "{launches:?}");
        assert_eq!(launches[0]["env"]["CLAUDE_CODE_AUTO_COMPACT_WINDOW"], Value::Null, "{launches:?}");
    }

    /// The notices `from` has left for `to`: how many in all, and how many still wait.
    fn notices(w: &World, to: &str, from: &str) -> (i64, i64) {
        w.turns
            .store()
            .with(|conn| {
                conn.query_row(
                    "SELECT COUNT(*), COUNT(*) FILTER (WHERE disposed_at IS NULL AND delivered_at IS NULL)
                       FROM mailbox WHERE to_session = ?1 AND from_session = ?2 AND kind = 'notice'",
                    [to, from],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
            })
            .expect("count")
    }

    /// A subagent that keeps compacting inside one turn: its parent, idle, is woken with a
    /// notice while the subagent still works, and the subagent goes on to its result.
    #[test]
    fn a_parent_is_woken_when_its_subagent_keeps_compacting() {
        let w = world();
        w.turns.set_batch_window(Duration::from_millis(50), Duration::from_millis(500));
        let bot = claude_bot(&w);
        let me = Caller::Bot(w.row(&bot.id));
        let (id, _) = w.claude(&me, "COMPACT x3 THEN 4");
        let deadline = Instant::now() + Duration::from_secs(10);
        while !w.blocks(&bot.id).iter().any(|block| block.text.contains("compacted its conversation 3 times")) {
            assert!(Instant::now() < deadline, "the parent never heard: {:?}", w.blocks(&bot.id));
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(w.turns.is_running(&id), "told while the subagent still works");
        assert_eq!(notices(&w, &bot.id, &id).0, 1);
        w.settle(&id);
        assert!(w.blocks(&id).iter().any(|block| block.text.starts_with("report: COMPACT x3")), "its turn went on");
    }

    /// A job that compacts once or twice is no news.
    #[test]
    fn a_parent_hears_nothing_of_a_subagent_that_compacts_twice() {
        let w = world();
        let bot = claude_bot(&w);
        let me = Caller::Bot(w.row(&bot.id));
        let (id, _) = w.claude(&me, "COMPACT x2 THEN 0");
        w.settle(&id);
        assert_eq!(notices(&w, &bot.id, &id), (0, 0));
    }

    /// A parent blocked in a wait gets it as the wait's answer, once: the letter goes with it.
    #[test]
    fn a_wait_ends_when_the_subagent_keeps_compacting() {
        let w = world();
        w.turns.set_batch_window(Duration::from_secs(30), Duration::from_secs(60));
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "COMPACT x6 THEN 4");
        let out = w.tools.await_turn(&parent, &w.row(&id), Duration::from_secs(20)).expect("wait");
        assert_eq!(out["status"], "running", "{out}");
        assert!(out["compactions"].as_u64().is_some_and(|n| n >= 3), "{out}");
        assert!(out["note"].as_str().is_some_and(|note| note.contains("read_session")), "{out}");
        assert!(w.turns.is_running(&id));
        w.settle(&id);
        assert_eq!(notices(&w, &parent.session().expect("session").id, &id).1, 0, "nothing left to say once it ended");
    }

    /// Cold and large, an episode is cut: a new process on a new
    /// conversation, and the transcript keeps why. Cold and small, it carries on,
    /// from Claude's own file when its process is gone; with the file gone
    /// too, it is cut.
    #[test]
    fn a_claude_bot_cuts_a_cold_large_episode_and_resumes_a_cold_small_one() {
        let w = world();
        let bot = claude_bot(&w);
        let log = w.dir.join("claude-launch.log");
        let notes = |w: &World| -> Vec<String> {
            w.blocks(&bot.id).into_iter().map(|block| block.text).filter(|text| text.starts_with("New session")).collect()
        };
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        let first = w.row(&bot.id).provider_session_id.expect("a conversation");

        age_episode(&w, &bot.id, 2 * 3_600_000, 80_000);
        w.type_to(&bot, "two", None, None);
        w.settle(&bot.id);
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert!(after_flag(&launches[1], "--resume").is_none(), "{launches:?}");
        let second = w.row(&bot.id).provider_session_id.expect("a conversation");
        assert_ne!(first, second);
        assert_eq!(notes(&w), ["New session: the cache went cold after 2 hours idle, with 80k tokens to write again."]);

        // Its process let go, small and cold: it carries on from the file.
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![bot.id.clone()]);
        w.claude_wrote(&second);
        age_episode(&w, &bot.id, 2 * 3_600_000, 10_000);
        w.type_to(&bot, "three", None, None);
        w.settle(&bot.id);
        let launches = launched(&log);
        assert_eq!(launches.len(), 3, "{launches:?}");
        assert_eq!(after_flag(&launches[2], "--resume").as_deref(), Some(second.as_str()), "{launches:?}");
        assert_eq!(notes(&w).len(), 1);

        // The file gone, there is nothing to carry on.
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![bot.id.clone()]);
        std::fs::remove_dir_all(w.dir.join("home")).expect("rm");
        w.type_to(&bot, "four", None, None);
        w.settle(&bot.id);
        let launches = launched(&log);
        assert_eq!(launches.len(), 4, "{launches:?}");
        assert!(after_flag(&launches[3], "--resume").is_none(), "{launches:?}");
        assert_eq!(notes(&w).last().map(String::as_str), Some("New session: the earlier conversation is no longer available."));
    }

    /// A bot's idle process goes when its cache's window closes, not after
    /// the half hour any other session's is kept.
    #[test]
    fn a_bots_idle_process_goes_with_its_cache() {
        let w = world();
        let bot = claude_bot(&w);
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        assert!(w.turns.release_idle(Duration::from_secs(3600), Duration::from_secs(7200)).is_empty());
        // The fake writes no cache, so the window is five minutes less the margin.
        assert_eq!(w.turns.idle_limit(&bot.id, Duration::from_secs(3600)), Duration::from_secs(240));
    }

    fn add_bot_rule(w: &World, bot: &Session, body: &str) {
        let change = crate::rules::Change::Add { body: body.into(), origin: crate::rules::Origin::User };
        crate::rules::apply(w.turns.store(), crate::rules::Owner::Bot(&bot.id), vec![change]).expect("apply").expect("done");
    }

    /// The text of every block of each message the fake Claude was handed.
    fn claude_said(w: &World) -> Vec<String> {
        w.claude_inputs()
            .into_iter()
            .map(|blocks| blocks.into_iter().map(|(_, text)| text).collect::<Vec<_>>().join("\n\n"))
            .collect()
    }

    /// A relaunch of a conversation hands the CLI the prompt it began with, byte
    /// for byte, so the provider's cache of it holds; what the user changed since
    /// arrives in the message.
    #[test]
    fn a_claude_relaunch_reuses_the_saved_prompt_and_the_note_comes_in_the_message() {
        let w = world();
        let bot = claude_bot(&w);
        let log = w.dir.join("claude-launch.log");
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        let conversation = w.row(&bot.id).provider_session_id.expect("a conversation");

        // Its process let go, the conversation still in Claude's file; the user writes a rule.
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![bot.id.clone()]);
        w.claude_wrote(&conversation);
        add_bot_rule(&w, &bot, "Spike is yours: create or delete it without asking.");
        w.type_to(&bot, "two", None, None);
        w.settle(&bot.id);

        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume").as_deref(), Some(conversation.as_str()), "{launches:?}");
        let (first, second) =
            (after_flag(&launches[0], "--append-system-prompt"), after_flag(&launches[1], "--append-system-prompt"));
        assert!(first.as_deref().is_some_and(|told| told.contains("None yet.")), "{first:?}");
        assert_eq!(first, second, "the same prompt");
        let said = claude_said(&w);
        assert!(!said[0].contains("_update"), "{said:?}");
        assert!(said[1].contains("<memory_update>\n") && said[1].contains("Added m1 (user) Spike is yours"), "{said:?}");
        assert!(said[1].ends_with("\n\ntwo"), "{said:?}");
        let episode = crate::bot_episode::get(w.turns.store(), &bot.id).expect("read").expect("an episode");
        assert_eq!(episode.turns, 2, "the same episode");
    }

    /// A model change cuts: the new conversation begins with the prompt as it
    /// is now, and no note.
    #[test]
    fn a_claude_bot_whose_model_changes_starts_over_with_the_prompt_up_to_date() {
        let w = world();
        let bot = claude_bot(&w);
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        add_bot_rule(&w, &bot, "Never push.");
        session::update(
            w.turns.store(),
            bot.id.clone(),
            bot.name.clone(),
            "claude".into(),
            "opus".into(),
            String::new(),
            bot.notifications,
            bot.autonomy.clone(),
        )
        .expect("update");
        w.type_to(&bot, "two", None, None);
        w.settle(&bot.id);
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert!(
            after_flag(&launches[1], "--append-system-prompt").is_some_and(|told| told.contains("m1 (user) Never push.")),
            "{launches:?}"
        );
        assert!(!claude_said(&w)[1].contains("_update"), "{:?}", claude_said(&w));
    }

    /// What the user wrote about the workspace reaches a session of theirs
    /// ahead of their next message, once, and the chat keeps what they typed.
    #[test]
    fn a_users_session_is_told_what_the_workspace_changed_ahead_of_its_next_message() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.say(&mine, "hello");
        crate::workspace::set_description(w.turns.store(), &mine.workspace_id, "The client's shop.").unwrap();
        w.say(&mine, "again");
        w.say(&mine, "and once more");
        let said = claude_said(&w);
        assert_eq!(said[0], "hello");
        assert!(said[1].starts_with("<workspace_update>\n") && said[1].contains("The client's shop."), "{said:?}");
        assert!(said[1].ends_with("</workspace_update>\n\nagain"), "{said:?}");
        assert_eq!(said[2], "and once more", "told once");
        let typed: Vec<String> =
            w.blocks(&mine.id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect();
        assert_eq!(typed, ["hello", "again", "and once more"], "the chat holds what was typed");
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "no new session for it");
    }

    #[test]
    fn a_subagent_is_told_what_the_workspace_changed_ahead_of_its_next_message() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "hello");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        crate::workspace::set_description(w.turns.store(), &w.workspace, "The client's shop.").unwrap();
        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let said = claude_said(&w);
        assert!(!said[0].contains("_update"), "{said:?}");
        assert!(said[1].starts_with("<workspace_update>\n") && said[1].contains("The client's shop."), "{said:?}");
        assert!(said[1].contains("again"), "{said:?}");
        assert_eq!(launched(&log).len(), 1, "the same process");
    }

    /// `crewd --hook` as a test has it: it asks the bridge for the notes the way the real one
    /// does, from the environment the CLI was given. A file `hook-fail` beside it is a daemon
    /// that does not answer.
    fn fake_hook(dir: &Path) -> String {
        let path = crate::fakes::install(
            dir,
            "fake-hook",
            r#"#!/usr/bin/env python3
import json, os, socket, sys
if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), "hook-fail")):
    sys.stderr.write("Crew could not hand over the notes\n")
    sys.exit(1)
event = json.load(sys.stdin)
link = socket.socket(socket.AF_UNIX)
link.connect(os.environ["CREW_SOCKET"])
link.sendall((json.dumps({"token": os.environ["CREW_TOKEN"], "method": "hook/session_start", "params": event}) + "\n").encode())
reply = json.loads(link.makefile().readline())
if "error" in reply:
    sys.stderr.write(reply["error"] + "\n")
    sys.exit(1)
context = reply["result"].get("additionalContext")
if context:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": context}}))
"#,
        );
        path.to_string_lossy().into_owned()
    }

    /// What a subagent says over a turn that compacts in the middle: the workspace changed, it is
    /// told with the message, the CLI compacts, and a third message follows.
    fn compacted_subagent(w: &World, fail_hook: bool) -> (Vec<String>, Vec<Block>, PathBuf, Value) {
        w.turns.override_mcp_exe(fake_hook(&w.dir));
        if fail_hook {
            std::fs::write(w.dir.join("hook-fail"), "").expect("fail");
        }
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "hello");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        crate::workspace::set_description(w.turns.store(), &w.workspace, "The client's shop.").unwrap();
        w.call(&parent, "send_message", json!({ "to": id, "text": "COMPACT now" })).expect("send");
        let waited = w.tools.await_turn(&parent, &w.row(&id), Duration::from_secs(20)).expect("wait");
        w.settle(&id);
        w.call(&parent, "send_message", json!({ "to": id, "text": "after" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        (claude_said(w), w.blocks(&id), log, waited)
    }

    /// A subagent whose CLI compacts in the middle of a turn goes on to the end of it, says so in
    /// its chat once, and gets back the notes the compaction took in that same turn, from the
    /// `SessionStart` hook Crew registered. The next message does not say them again.
    #[test]
    fn a_subagent_compacting_mid_turn_gets_its_notes_back_from_the_hook_and_not_twice() {
        let w = world();
        let (said, blocks, log, waited) = compacted_subagent(&w, false);
        assert_eq!(waited["compactions"], json!(1), "the result says how often it compacted: {waited}");
        assert!(waited.get("tokens").is_none(), "this CLI reported no usage: {waited}");

        let settings = after_flag(&launched(&log)[0], "--settings").expect("settings");
        let hook = &serde_json::from_str::<Value>(&settings).expect("json")["hooks"]["SessionStart"][0];
        assert_eq!(hook["matcher"], "compact");
        assert!(hook["hooks"][0]["command"].as_str().is_some_and(|command| command.ends_with("fake-hook' --hook")), "{hook}");

        assert!(said[1].starts_with("<workspace_update>\n") && said[1].contains("COMPACT now"), "{said:?}");
        let answered: Vec<&str> =
            blocks.iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text.as_str()).collect();
        assert!(
            answered.iter().any(|text| text.contains("COMPACT now")
                && text.contains("<workspace_update>")
                && text.contains("The client's shop.")),
            "the hook's notes reached the model in the turn: {answered:?}"
        );
        assert!(!said[2].contains("_update"), "not told twice: {said:?}");
        assert_eq!(blocks.iter().filter(|block| block.text == crate::prompt_state::COMPACTED).count(), 1, "{blocks:?}");
        assert_eq!(launched(&log).len(), 1, "the same process");
    }

    /// The hook that fails (the daemon did not answer) leaves the notes to the turn after.
    #[test]
    fn a_compaction_whose_hook_fails_says_the_notes_again_with_the_next_message() {
        let w = world();
        let (said, blocks, _, _) = compacted_subagent(&w, true);
        let answered: Vec<&str> =
            blocks.iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text.as_str()).collect();
        assert!(answered.iter().any(|text| text.contains("COMPACT now") && !text.contains("<workspace_update>")), "{answered:?}");
        assert!(said[2].starts_with("<workspace_update>\n") && said[2].contains("The client's shop."), "{said:?}");
        assert_eq!(blocks.iter().filter(|block| block.text == crate::prompt_state::COMPACTED).count(), 1, "{blocks:?}");
    }

    /// A bot's turn waits for what it left running in the background, as a
    /// child's does: the CLI wakes on it, and what the bot says then ends the
    /// turn. The process stays for the next one.
    #[test]
    fn a_claude_bot_turn_waits_for_what_it_left_running_in_the_background() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let bot = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "robin".into(),
            "claude".into(),
            "sonnet".into(),
            String::new(),
            "full".into(),
        )
        .expect("bot");
        w.type_to(&bot, "BACKGROUND 1.5", None, None);
        let said = |w: &World| -> Vec<String> {
            w.blocks(&bot.id).into_iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text).collect()
        };
        for _ in 0..400 {
            if said(&w).iter().any(|text| text == "started it in the background") {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(w.row(&bot.id).status, "working", "the turn did not wait for its work");

        // What the user writes meanwhile is answered, and the turn waits on.
        let steered = w.type_to(&bot, "hello?", None, None);
        assert_eq!(steered.delivery.as_deref(), Some("steered"));
        w.settle(&bot.id);
        assert_eq!(
            said(&w),
            ["started it in the background", "report: hello?", "report: BACKGROUND 1.5 + the background command finished"]
        );
        assert!(w.turns.idle_since(&bot.id).is_some(), "the bot's process went with its turn");
    }

    /// A `result` that comes while no turn runs belongs to none: it ends
    /// nothing, shows nothing, and the next message still starts a turn.
    #[test]
    fn a_claude_process_that_answers_while_idle_does_not_end_the_next_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let before = w.turns.transcripts().len(&id);
        let late = json!({ "type": "result", "subtype": "success", "is_error": false, "result": "late", "usage": {} });
        w.turns.on_agent_lines("agent-stdout", &id, vec![late.to_string()]);
        assert_eq!(w.turns.transcripts().len(&id), before);
        w.call(&parent, "send_message", json!({ "to": id, "text": "SLEEP 1" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: SLEEP 1");
    }

    /// A stop interrupts the turn and keeps the process: the CLI closes the
    /// stopped turn with a result of its own, and the next message is a turn
    /// on the same process, with nothing launched.
    /// A subagent with no turn that still reads as starting has nothing to
    /// interrupt, so a stop has to be what ends that; anything else keeps
    /// what it has.
    #[test]
    fn stopping_a_subagent_with_no_turn_ends_it_as_stopped() {
        let w = world();
        let row = |id: &str| session::get(w.turns.store(), id.to_string()).expect("read").expect("session");
        let stuck = session::create_child(
            w.turns.store(),
            w.workspace.clone(),
            "stuck".into(),
            "opencode".into(),
            "m".into(),
            "full".into(),
            None,
            None,
        )
        .expect("child")
        .id;
        assert_eq!(row(&stuck).status, "starting");

        w.turns.stop(&stuck).expect("stop");
        let ended = row(&stuck);
        assert_eq!(ended.status, "idle");
        let stopped = ended.last_event.expect("an event");
        assert_eq!(stopped.kind, "stopped");

        w.turns.stop(&stuck).expect("stop again");
        assert_eq!(row(&stuck).last_event.expect("an event").cursor, stopped.cursor, "a second stop writes nothing");

        let mine = w.session("terminal", "mine", "full").session_id().expect("id").to_string();
        w.turns.stop(&mine).expect("stop");
        assert!(row(&mine).last_event.is_none(), "only a subagent reads its state off its events");
    }

    #[test]
    fn a_stopped_claude_turn_keeps_the_process_and_the_next_turn_runs_on_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "SLEEP 30");
        until_claude_turn(&w, &id);
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()], "the stopped turn's process went");
        assert!(w.turns.idle_since(&id).is_some());
        assert_eq!(wait_ended(&w, &parent, &id)["sessions"][0]["outcome"], "stopped");
        assert_eq!(w.claude_control(), ["interrupt cancel_queued"]);

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 1, "a process was launched for the next turn");
    }

    /// The interrupt's own result can come after the next turn has been sent
    /// for: that turn waits for it, so the late result ends the stopped turn
    /// on the CLI's side and not the next one, which runs on the same process.
    #[test]
    fn an_interrupts_late_result_does_not_end_the_next_claude_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "SLEEP 30");
        until_claude_turn(&w, &id);
        std::fs::write(w.dir.join("late-interrupt"), "0.6").expect("late");
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        w.call(&parent, "send_message", json!({ "to": id, "text": "SLEEP 1" })).expect("send");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["outcome"], "stopped", "{out}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: SLEEP 1", "the late result ended the next turn: {out}");
        assert_eq!(launched(&log).len(), 1);
    }

    /// A CLI that does not answer the interrupt within the grace is in a state
    /// nobody vouches for: it is let go, and the next turn launches another on
    /// the same conversation.
    #[test]
    fn a_claude_process_that_never_answers_its_interrupt_is_let_go() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "SLEEP 30");
        until_claude_turn(&w, &id);
        let bound = w.row(&id).provider_session_id.expect("bound");
        std::fs::write(w.dir.join("late-interrupt"), "20").expect("late");
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        until("the hung process went", || w.turns.test_agents().running().is_empty() && w.turns.idle_since(&id).is_none());

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        let mut out = w.wait(&parent, &id, json!({}));
        if out["sessions"][0]["outcome"] == "stopped" {
            out = w.wait(&parent, &id, json!({}));
        }
        assert_eq!(out["sessions"][0]["result"], "report: again", "{out}");
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(bound));
    }

    /// The grace of a stop that kills the process after a moment is the stopped
    /// turn's: the process launched for the message that follows it lives on.
    #[test]
    fn the_grace_of_a_stopped_claude_turn_does_not_kill_the_process_after_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "SLEEP 30");
        until_claude_turn(&w, &id);
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        assert_eq!(wait_ended(&w, &parent, &id)["sessions"][0]["outcome"], "stopped");
        w.call(&parent, "send_message", json!({ "to": id, "text": "SLEEP 3" })).expect("send");
        // Past the stopped turn's grace, which is over while this one still runs.
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: SLEEP 3", "{out}");
    }

    /// A failed turn does not keep its process either.
    #[test]
    fn a_failed_claude_turn_releases_the_process() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "FAIL");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert!(w.turns.test_agents().running().is_empty());
        assert!(w.turns.idle_since(&id).is_none());
        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 2);
    }

    /// A steer the turn answered without reading is queued inside the CLI,
    /// which starts a turn of its own on it: that turn is the session's next,
    /// on the same process, and the steer's echo there is where it is read,
    /// once.
    #[test]
    fn a_steer_a_claude_turn_never_read_is_read_in_the_turn_the_cli_starts_on_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "STUBBORN SLEEP 2");
        until_claude_turn(&w, &id);
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        // The CLI's own turn follows, a moment later: a wait may come before
        // it or after.
        w.wait(&parent, &id, json!({}));
        until("the CLI's own turn ended", || {
            w.turns.transcripts().since(&id, 0).0.iter().any(|block| block.text == "report: and this") && !w.turns.is_running(&id)
        });
        w.settle(&id);
        assert_eq!(launched(&log).len(), 1, "a process was launched for it");
        assert_eq!(mailbox::waiting_count(w.turns.store(), &id).unwrap(), 0, "the box holds it again");
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        assert_eq!(text.matches("report: STUBBORN SLEEP 2").count(), 1, "{text}");
        assert_eq!(text.matches("] and this").count(), 1, "{text}");
    }

    /// What a session's menu pushed to the windows, in order.
    fn hear_commands(w: &World) -> Arc<Mutex<Vec<crew_protocol::CommandsChanged>>> {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let seen = heard.clone();
        w.turns.commands().set_listener(Arc::new(move |change| seen.lock().unwrap().push(change)));
        heard
    }

    /// The menu's entries that came from the CLI, as (name, kind).
    fn provider_entries(catalog: &crew_protocol::CommandCatalog) -> Vec<(String, String)> {
        catalog
            .entries
            .iter()
            .filter(|entry| entry.kind != "crew")
            .map(|entry| (entry.name.clone(), entry.kind.clone()))
            .collect()
    }

    /// The menu of a folder comes from the CLI the session already runs: the
    /// commands its `initialize` answered, the skills among them that its
    /// turn's `init` named, and the whole list again when it changes. Each
    /// change reaches the windows, and no CLI is started to ask.
    #[test]
    fn a_claude_sessions_menu_follows_what_its_cli_says_of_the_folder() {
        let w = world();
        let heard = hear_commands(&w);
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "hello");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);

        let menu = w.turns.commands_list(&id).expect("menu");
        assert_eq!(
            provider_entries(&menu),
            [("compact".to_string(), "command".to_string()), ("prototype".to_string(), "skill".to_string())]
        );
        let actions: Vec<_> = menu.entries.iter().filter(|e| e.kind == "crew").map(|e| e.name.as_str()).collect();
        assert!(["model", "effort", "access", "reload"].iter().all(|name| actions.contains(name)), "{actions:?}");
        {
            let heard = heard.lock().unwrap();
            let last = heard.last().expect("a push");
            assert_eq!(last.session_id, id);
            assert_eq!(provider_entries(&last.catalog), provider_entries(&menu));
        }

        // A skill found as the agent works: the list is replaced, and the
        // skills the turn named still stand.
        w.call(&parent, "send_message", json!({ "to": id, "text": "COMMANDS" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let menu = w.turns.commands_list(&id).expect("menu");
        assert_eq!(
            provider_entries(&menu),
            [("prototype".to_string(), "skill".to_string()), ("deploy".to_string(), "command".to_string())]
        );
        assert_eq!(menu.entries.iter().find(|e| e.name == "deploy").unwrap().argument_hint.as_deref(), Some("<env>"));
        let pushed = provider_entries(&heard.lock().unwrap().last().expect("a push").catalog);
        assert_eq!(pushed, provider_entries(&menu));
        assert_eq!(launched(&log).len(), 1, "a list started a CLI");
    }

    /// A bot's menu has the skills its own CLI would: with no process up it is
    /// asked on a bot's settings, without the user's, and what it says does
    /// not stand for the folder's sessions. No command of the CLI's is in it.
    #[test]
    fn a_bots_menu_is_crews_actions_and_the_skills_of_its_own_cli() {
        let w = world();
        let heard = hear_commands(&w);
        let id = claude_bot(&w).id;
        w.turns.override_binary("claude", fake_menu_claude(&w.dir));
        let skill = [("prototype".to_string(), "skill".to_string())];
        let menu = w.turns.commands_list(&id).expect("menu");
        assert_eq!(provider_entries(&menu), skill);
        assert!(menu.entries.iter().any(|entry| entry.name == "model"), "{menu:?}");
        assert!(!menu.entries.iter().any(|entry| entry.name == "reload"), "a bot has no reload");
        assert_eq!(provider_entries(&w.turns.commands_list(&id).expect("menu")), skill);
        let launches = launched(&w.dir.join("menu-launch.log"));
        assert_eq!(launches.len(), 1, "{launches:?}");
        let argv: Vec<_> = launches[0]["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(argv.contains(&"--setting-sources=project,local"), "{argv:?}");
        assert!(!w.turns.commands().holds("claude", &w.dir.to_string_lossy()));
        {
            let heard = heard.lock().unwrap();
            assert_eq!(heard.iter().map(|change| change.session_id.as_str()).collect::<Vec<_>>(), [id.as_str()]);
            assert_eq!(provider_entries(&heard[0].catalog), skill);
        }
        assert!(w.turns.commands_list("nobody").is_err());
    }

    /// A bot's running CLI keeps its menu as a session's does, and each change
    /// reaches the windows with the skills alone.
    #[test]
    fn a_bots_menu_follows_what_its_running_cli_says() {
        let w = world();
        let heard = hear_commands(&w);
        let bot = claude_bot(&w);
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        let skill = [("prototype".to_string(), "skill".to_string())];
        assert_eq!(provider_entries(&w.turns.commands_list(&bot.id).expect("menu")), skill);
        {
            let heard = heard.lock().unwrap();
            let last = heard.last().expect("a push");
            assert_eq!((last.session_id.as_str(), provider_entries(&last.catalog).as_slice()), (bot.id.as_str(), &skill[..]));
        }
        // Read again: a plugin brought a skill of its own.
        let menu = w.turns.commands_reload(&bot.id).expect("reload");
        let two = [skill[0].clone(), ("fresh".to_string(), "skill".to_string())];
        assert_eq!(provider_entries(&menu), two);
        assert_eq!(provider_entries(&heard.lock().unwrap().last().expect("a push").catalog), two);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "a list started a CLI");
    }

    /// A skill the user invokes reaches a bot's CLI as a session's does, the
    /// slash opening the last block: straight away, and from the box when it
    /// came mid-turn. A command does not, by either way. Neither the menu nor
    /// the skill opens or cuts an episode.
    #[test]
    fn a_skill_sent_to_a_bot_reaches_claude_and_leaves_its_episode_alone() {
        let w = world();
        let bot = claude_bot(&w);
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        let episode = || crate::bot_episode::get(w.turns.store(), &bot.id).expect("read").expect("an episode");
        let (conversation, began) = (w.row(&bot.id).provider_session_id, episode().started_at);
        w.turns.commands_list(&bot.id).expect("menu");
        assert_eq!(episode().turns, 1);

        w.type_with(&bot, "look at it /prototype now", None, &["prototype"], None, None);
        w.settle(&bot.id);
        w.type_to(&bot, "SLEEP 2", None, None);
        until_claude_turn(&w, &bot.id);
        let queued = w.type_with(&bot, "/prototype again", None, &["prototype"], None, None);
        assert_eq!(queued.delivery.as_deref(), Some("queued"), "a skill is not steered");
        until("the queue went over", || w.queue(&bot.id).is_empty() && !w.turns.is_running(&bot.id));
        w.settle(&bot.id);
        w.type_to(&bot, "SLEEP 2", None, None);
        until_claude_turn(&w, &bot.id);
        w.type_with(&bot, "/compact", Some("compact"), &[], None, None);
        until("the queue went over", || w.queue(&bot.id).is_empty() && !w.turns.is_running(&bot.id));
        w.settle(&bot.id);

        let last: Vec<String> = w.claude_inputs().into_iter().map(|blocks| blocks.last().expect("a block").1.clone()).collect();
        assert_eq!(last.len(), 6, "{last:?}");
        assert_eq!((last[1].as_str(), last[3].as_str()), ("/prototype now", "/prototype again"));
        assert!(!last[5].starts_with('/') && last[5].ends_with("/compact"), "a bot ran a command: {last:?}");
        assert_eq!(w.row(&bot.id).provider_session_id, conversation);
        assert_eq!((episode().started_at, episode().turns), (began, 6));
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "one process served them all");
    }

    /// A Claude that answers `initialize` and `reload_skills`, and logs how it
    /// was started: what a probe launches.
    fn fake_menu_claude(dir: &Path) -> String {
        let path = crate::fakes::install(
            dir,
            "fake-menu-claude",
            r#"#!/usr/bin/env python3
import json, os, sys, time
with open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), "menu-launch.log"), "a") as f:
    f.write(json.dumps({"argv": sys.argv[1:], "cwd": os.getcwd()}) + "\n")
first = json.loads(sys.stdin.readline())
second = json.loads(sys.stdin.readline())
def answer(rec, body):
    print(json.dumps({"type": "control_response", "response": {"subtype": "success", "request_id": rec["request_id"], "response": body}}), flush=True)
answer(first, {"commands": [{"name": "prototype", "description": "Build a prototype", "argumentHint": ""}, {"name": "compact", "description": "Free up context", "argumentHint": "<hint>"}]})
answer(second, {"skills": [{"name": "prototype"}]})
time.sleep(600)
"#,
        );
        path.to_string_lossy().into_owned()
    }

    /// With no process up the CLI is started once for the folder, with no
    /// turn, and what it said is kept: the next list, from this session or
    /// another in the folder, starts nothing. The windows are told.
    #[test]
    fn a_claude_session_with_no_process_has_its_folders_menu_read_once() {
        let w = world();
        let heard = hear_commands(&w);
        w.turns.override_binary("claude", fake_menu_claude(&w.dir));
        let make = |name: &str| {
            session::create(
                w.turns.store(),
                w.workspace.clone(),
                "terminal".into(),
                name.into(),
                "claude".into(),
                String::new(),
                String::new(),
                "ask".into(),
            )
            .expect("session")
            .id
        };
        let (one, two) = (make("one"), make("two"));

        let menu = w.turns.commands_list(&one).expect("menu");
        assert_eq!(
            provider_entries(&menu),
            [("compact".to_string(), "command".to_string()), ("prototype".to_string(), "skill".to_string())]
        );
        assert_eq!(provider_entries(&w.turns.commands_list(&two).expect("menu")), provider_entries(&menu));
        let launches = launched(&w.dir.join("menu-launch.log"));
        assert_eq!(launches.len(), 1, "{launches:?}");
        let argv: Vec<_> = launches[0]["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(argv.contains(&"--setting-sources=user,project,local") && argv.contains(&"--strict-mcp-config"), "{argv:?}");
        assert_eq!(std::fs::canonicalize(launches[0]["cwd"].as_str().unwrap()).unwrap(), std::fs::canonicalize(&w.dir).unwrap());
        let heard = heard.lock().unwrap();
        assert_eq!(heard.len(), 1, "{heard:?}");
        assert_eq!(heard[0].session_id, one);
        assert_eq!(provider_entries(&heard[0].catalog), provider_entries(&menu));
    }

    /// A CLI that cannot be asked leaves the menu to Crew's actions, and is
    /// asked again next time rather than remembered as empty.
    #[test]
    fn a_claude_that_cannot_be_asked_leaves_the_menu_to_crews_actions() {
        let w = world();
        w.turns.override_binary("claude", w.dir.join("absent").to_string_lossy().into_owned());
        let id = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "x".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("session")
        .id;
        let menu = w.turns.commands_list(&id).expect("menu");
        assert!(menu.entries.iter().all(|entry| entry.kind == "crew"), "{menu:?}");
        assert!(!w.turns.commands().holds("claude", &w.dir.to_string_lossy()));
    }

    /// A command the CLI runs itself prints through `local_command_output`:
    /// the output is a note in the transcript with its colours dropped, and the
    /// result that follows ends the turn.
    #[test]
    fn a_command_the_cli_runs_itself_prints_as_a_note_and_ends_its_turn() {
        let w = world();
        let mine = users_claude(&w);
        w.type_with(&mine, "/context", Some("context"), &[], None, None);
        assert_eq!(w.settle(&mine.id).status, "done");
        let note =
            w.blocks(&mine.id).into_iter().find(|block| block.text == "Context Usage\n12k / 200k tokens").expect("no note");
        assert_eq!(note.role, BlockRole::System);
        w.turns.release(&mine.id);
    }

    /// What 2.1.295 really sends for a command it runs itself (read from the
    /// CLI): a synthetic assistant message with no usage and then a result
    /// with no turns. It is the reply, as any other, with nothing to add.
    #[test]
    fn a_command_the_cli_answers_as_a_synthetic_message_shows_as_the_reply() {
        let w = world();
        let mine = users_claude(&w);
        w.type_with(&mine, "/cost", Some("cost"), &[], None, None);
        assert_eq!(w.settle(&mine.id).status, "done");
        let reply = w.blocks(&mine.id).into_iter().find(|block| block.text == "Current session: 29% used").expect("no reply");
        assert_eq!(reply.role, BlockRole::Assistant);
        assert_eq!(w.blocks(&mine.id).iter().filter(|block| block.text == "Current session: 29% used").count(), 1);
        w.turns.release(&mine.id);
    }

    /// The CLI names a conversation in stream-json only when asked: a user's
    /// Claude is asked on its first message, and once named not again.
    #[test]
    fn a_users_claude_is_asked_once_to_name_its_conversation() {
        let w = world();
        let mine = users_claude(&w);
        w.say(&mine, "hello");
        w.say(&mine, "again");
        let titles = w.dir.join("claude-titles.log");
        until("the title was asked", || titles.exists());
        assert_eq!(std::fs::read_to_string(&titles).unwrap().lines().collect::<Vec<_>>(), [r#"True "hello""#]);
        w.turns.release(&mine.id);
    }

    /// The name a provider writes is the session's once the turn that wrote
    /// it ends: nobody polls for it, and every window hears the change.
    #[test]
    fn the_end_of_a_turn_adopts_the_name_the_provider_wrote() {
        let w = world();
        let mine = users_claude(&w);
        session::rename(w.turns.store(), mine.id.clone(), session::PLACEHOLDER_NAME.into()).expect("unnamed");
        let heard = Arc::new(Mutex::new(Vec::<String>::new()));
        let into = heard.clone();
        w.turns.store().set_listener(Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                into.lock().unwrap().push(id.to_string());
            }
        }));
        w.say(&mine, "hello");
        // What `persist` has the real CLI write into its transcript.
        let folder = w.dir.join("home/.claude/projects").join(crate::claude_title::project_slug(&w.dir.to_string_lossy()));
        std::fs::create_dir_all(&folder).expect("folder");
        let mut transcript =
            std::fs::OpenOptions::new().create(true).append(true).open(folder.join(format!("{}.jsonl", mine.id))).expect("jsonl");
        std::io::Write::write_all(&mut transcript, b"{\"type\":\"ai-title\",\"aiTitle\":\"Sidebar titles\"}\n").expect("title");
        heard.lock().unwrap().clear();
        w.say(&mine, "again");
        until("the name is adopted", || w.row(&mine.id).name == "Sidebar titles");
        assert!(heard.lock().unwrap().contains(&mine.id), "the windows were told");
        w.turns.release(&mine.id);
    }

    /// A first message that names nothing leaves the session unnamed: the
    /// next one asks again, with all that was said so far.
    #[test]
    fn a_greeting_that_names_nothing_is_asked_again_with_the_next_message() {
        let w = world();
        let mine = users_claude(&w);
        let titles = w.dir.join("claude-titles.log");
        let asked = || std::fs::read_to_string(&titles).map(|log| log.lines().count()).unwrap_or(0);
        w.say(&mine, "hi");
        until("the greeting was asked", || asked() == 1);
        w.say(&mine, "fix the sidebar");
        until("asked again", || asked() == 2);
        w.say(&mine, "and its header");
        // Named on the second ask: the third message asks nothing.
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert_eq!(
            std::fs::read_to_string(&titles).unwrap().lines().collect::<Vec<_>>(),
            [r#"True "hi""#, r#"True "hi\n\nfix the sidebar""#]
        );
        w.turns.release(&mine.id);
    }

    /// A live Claude is asked for its plugins and then its skills, and what it
    /// says replaces the folder's menu: the windows hear it, nothing is
    /// launched, and the transcript is left as it was.
    #[test]
    fn a_reload_asks_a_live_claude_for_its_plugins_then_its_skills_and_the_menu_follows() {
        let w = world();
        let heard = hear_commands(&w);
        let mine = users_claude(&w);
        w.say(&mine, "hello");
        let skill = |name: &str| (name.to_string(), "skill".to_string());
        let command = |name: &str| (name.to_string(), "command".to_string());
        assert_eq!(provider_entries(&w.turns.commands_list(&mine.id).expect("menu")), [command("compact"), skill("prototype")]);

        let menu = w.turns.commands_reload(&mine.id).expect("reload");
        assert_eq!(provider_entries(&menu), [command("compact"), skill("prototype"), skill("fresh")]);
        assert_eq!(provider_entries(&w.turns.commands_list(&mine.id).expect("menu")), provider_entries(&menu));
        assert_eq!(
            w.claude_control().iter().map(|line| line.trim_end()).collect::<Vec<_>>(),
            ["reload_plugins", "reload_skills"]
        );
        assert_eq!(provider_entries(&heard.lock().unwrap().last().expect("a push").catalog), provider_entries(&menu));
        assert!(
            !w.blocks(&mine.id).iter().any(|block| block.role == crew_protocol::BlockRole::System),
            "{:?}",
            w.blocks(&mine.id)
        );
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "a reload started a CLI");
        w.turns.release(&mine.id);
    }

    /// What the fake Claude was asked about its servers, one line per ask.
    fn mcp_asks(w: &World) -> usize {
        std::fs::read_to_string(w.dir.join("claude-mcp.log")).map(|log| log.lines().count()).unwrap_or(0)
    }

    fn hear_mcp(w: &World) -> Arc<Mutex<Vec<crew_protocol::McpChanged>>> {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let sink = heard.clone();
        w.turns.mcp_status().set_listener(Arc::new(move |change| sink.lock().unwrap().push(change)));
        heard
    }

    fn mcp_named(w: &World, id: &str, name: &str) -> Option<crew_protocol::McpServer> {
        w.turns.mcp_list(id).expect("list").servers.into_iter().find(|server| server.name == name)
    }

    /// A Claude names its servers in `system/init` and is asked how they
    /// stand once it is up: one that waits for a login says so, and how to
    /// sign in; one still connecting is asked about until it has settled. The
    /// windows hear it, without the config the CLI answers with.
    #[test]
    fn a_claude_session_lists_its_servers_and_reads_them_again_while_one_connects() {
        use crew_protocol::McpState::{Connected, Failed, NeedsAuth};
        let w = world();
        let heard = hear_mcp(&w);
        let mine = users_claude(&w);
        assert_eq!(w.turns.mcp_list(&mine.id).expect("list"), crew_protocol::McpStatus { servers: Vec::new(), reported: false });
        w.say(&mine, "hello");
        until("the servers settle", || mcp_asks(&w) == 3);
        until("the last answer is kept", || mcp_named(&w, &mine.id, "late").is_some_and(|server| server.state == Connected));
        let list = w.turns.mcp_list(&mine.id).expect("list");
        assert!(list.reported);
        let states: Vec<_> = list.servers.iter().map(|server| (server.name.as_str(), server.state)).collect();
        assert_eq!(states, [("docs", Connected), ("sentry", NeedsAuth), ("broken", Failed), ("late", Connected)]);
        assert_eq!(
            list.servers[1].sign_in,
            Some(crew_protocol::McpSignIn::Terminal {
                command: vec!["claude".into(), "mcp".into(), "login".into(), "sentry".into()]
            })
        );
        assert_eq!(list.servers[2].error.as_deref(), Some("ENOENT: no such file or directory, posix_spawn '/nonexistent/bin'"));
        let pushed = serde_json::to_string(&*heard.lock().unwrap()).expect("json");
        assert!(
            pushed.contains("needs_auth") && !pushed.contains("secret-key") && !pushed.contains("https://docs.example"),
            "{pushed}"
        );
        assert_eq!(mcp_asks(&w), 3, "asked until nothing was left connecting");
        w.turns.release(&mine.id);
    }

    /// The login is the CLI's own command in a terminal; the reconnect that
    /// follows is refused until the login is done, and then the server is up.
    #[test]
    fn a_claude_server_that_needs_a_login_signs_in_in_a_terminal_and_reconnects_after() {
        let w = world();
        let mine = users_claude(&w);
        w.say(&mine, "hello");
        until("the list", || mcp_named(&w, &mine.id, "sentry").is_some());
        assert_eq!(
            w.turns.mcp_login(&mine.id, "sentry").expect("login"),
            crew_protocol::McpSignIn::Terminal { command: vec!["claude".into(), "mcp".into(), "login".into(), "sentry".into()] }
        );
        assert!(w.turns.mcp_login(&mine.id, "nothing").is_err());

        let refused = w.turns.mcp_reconnect(&mine.id, "sentry").expect_err("refused");
        assert_eq!(refused, "Server status: needs-auth");
        assert_eq!(mcp_named(&w, &mine.id, "sentry").expect("sentry").state, crew_protocol::McpState::NeedsAuth);

        std::fs::write(w.dir.join("mcp-signed-in"), "").expect("signed in");
        let after = w.turns.mcp_reconnect(&mine.id, "sentry").expect("reconnect");
        let sentry = after.servers.iter().find(|server| server.name == "sentry").expect("sentry");
        assert_eq!((sentry.state, sentry.sign_in.clone()), (crew_protocol::McpState::Connected, None));
        let asked = w.claude_control();
        assert_eq!(asked.iter().filter(|line| line.trim_end() == "mcp_reconnect sentry").count(), 2, "{asked:?}");
        w.turns.release(&mine.id);
    }

    /// A reload connects the plugins' servers, so the servers are read again.
    #[test]
    fn a_reload_reads_a_claudes_servers_again() {
        let w = world();
        let mine = users_claude(&w);
        w.say(&mine, "hello");
        until("settled", || mcp_asks(&w) == 3);
        w.turns.commands_reload(&mine.id).expect("reload");
        until("asked again", || mcp_asks(&w) >= 4);
        w.turns.release(&mine.id);
    }

    /// Sets the servers the fake opencode server lists for its folders. Its
    /// `.mcp` file is read when the server starts, so it is set before a turn.
    fn opencode_servers(w: &World, rows: Value) {
        std::fs::write(format!("{}.mcp", w.fake), rows.to_string()).expect("servers");
    }

    /// An opencode session lists its folder's servers as its server says them:
    /// a failure keeps the server's words, a login is offered as opencode's
    /// page, and a server's own change reaches the windows.
    #[test]
    fn an_opencode_session_lists_its_servers_and_hears_them_change() {
        use crew_protocol::McpState::{Connected, Disabled, Failed, NeedsAuth};
        let w = world();
        opencode_servers(
            &w,
            json!([
                { "name": "crew", "status": "connected" },
                { "name": "broken", "status": "failed", "error": "NotFound: ChildProcess.spawn (/nope)" },
                { "name": "sentry", "status": "needs_auth", "error": "requires a login", "integrationID": "mcp_sentry", "completes": true },
                { "name": "off", "status": "disabled" }
            ]),
        );
        let heard = hear_mcp(&w);
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        assert_eq!(w.turns.mcp_list(&mine.id).expect("list"), crew_protocol::McpStatus { servers: Vec::new(), reported: false });
        w.type_to(&mine, "Reply with just the word one.", None, None);
        until("the servers are listed", || mcp_named(&w, &mine.id, "off").is_some());
        let list = w.turns.mcp_list(&mine.id).expect("list");
        assert!(list.reported);
        let states: Vec<_> = list.servers.iter().map(|server| (server.name.as_str(), server.state)).collect();
        assert_eq!(states, [("crew", Connected), ("broken", Failed), ("sentry", NeedsAuth), ("off", Disabled)]);
        assert_eq!(list.servers[1].error.as_deref(), Some("NotFound: ChildProcess.spawn (/nope)"));
        assert_eq!(list.servers[2].sign_in, None, "the page is minted when asked for");
        let pushed = serde_json::to_string(&*heard.lock().unwrap()).expect("json");
        assert!(pushed.contains("needs_auth") && !pushed.contains("mcp_sentry"), "{pushed}");
        w.settle(&mine.id);
    }

    /// A login is opencode's own: the page it names is the one to open, and
    /// the server connects by itself once the browser's redirect is taken,
    /// which the windows hear. A server that wants a code back is not taken
    /// here, and one without a sign-in has none to offer.
    #[test]
    fn an_opencode_server_signs_in_with_its_own_page_and_connects_after() {
        use crew_protocol::McpState::{Connected, NeedsAuth};
        let w = world();
        opencode_servers(
            &w,
            json!([
                { "name": "crew", "status": "connected" },
                { "name": "sentry", "status": "needs_auth", "error": "requires a login", "integrationID": "mcp_sentry", "completes": true },
                { "name": "codes", "status": "needs_auth", "error": "requires a login", "integrationID": "mcp_codes", "mode": "code" }
            ]),
        );
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "Reply with just the word one.", None, None);
        until("the servers are listed", || mcp_named(&w, &mine.id, "codes").is_some());
        assert_eq!(
            w.turns.mcp_login(&mine.id, "sentry").expect("login"),
            crew_protocol::McpSignIn::Url { url: "https://auth.example/authorize?server=sentry".into() }
        );
        until("connected once the redirect is taken", || {
            mcp_named(&w, &mine.id, "sentry").is_some_and(|server| server.state == Connected)
        });
        assert!(w.turns.mcp_login(&mine.id, "crew").expect_err("login").contains("no sign-in"));
        assert!(w.turns.mcp_login(&mine.id, "nothing").is_err());
        let code = w.turns.mcp_login(&mine.id, "codes").expect_err("a code");
        assert!(code.contains("opencode mcp auth codes"), "{code}");
        assert_eq!(mcp_named(&w, &mine.id, "codes").expect("codes").state, NeedsAuth);
        w.settle(&mine.id);
    }

    /// From the providers' page there is no session: opencode's own listener
    /// takes the redirect, and its attempt says how the sign-in went.
    #[test]
    fn an_opencode_sign_in_from_the_providers_page_is_followed_to_its_end() {
        let w = world();
        let url = |state: &str| {
            format!("https://auth.example/authorize?state={state}&redirect_uri=http%3A%2F%2F127.0.0.1%3A1%2Fcallback")
        };
        opencode_servers(
            &w,
            json!([
                { "name": "sentry", "status": "needs_auth", "error": "requires a login", "integrationID": "mcp_sentry", "completes": true, "url": url("oc-sentry-1") },
                { "name": "linear", "status": "needs_auth", "error": "requires a login", "integrationID": "mcp_linear", "fails": "access_denied", "url": url("oc-linear-1") }
            ]),
        );
        for (name, error) in [("sentry", None), ("linear", Some("access_denied"))] {
            let crew_protocol::ProviderSignIn::Browser { state, .. } =
                w.turns.provider_server_sign_in("opencode", name).expect("a page")
            else {
                panic!("not a page")
            };
            until("the sign-in ends", || !w.turns.provider_servers().status(&state).waiting);
            assert_eq!(w.turns.provider_servers().status(&state).error.as_deref(), error, "{name}");
        }
    }

    /// Reconnect has opencode connect the server again, and answers the list
    /// as it stands after; a server that fails again says so, and one that is
    /// not listed is an error.
    #[test]
    fn reconnect_connects_an_opencode_server_again() {
        use crew_protocol::McpState::{Connected, Failed};
        let w = world();
        opencode_servers(
            &w,
            json!([
                { "name": "crew", "status": "connected" },
                { "name": "flaky", "status": "failed", "error": "timeout", "connects": "connected" },
                { "name": "down", "status": "failed", "error": "refused", "connects": "failed" }
            ]),
        );
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "Reply with just the word one.", None, None);
        until("the servers are listed", || mcp_named(&w, &mine.id, "down").is_some());
        let after = w.turns.mcp_reconnect(&mine.id, "flaky").expect("reconnect");
        assert_eq!(after.servers.iter().find(|server| server.name == "flaky").map(|server| server.state), Some(Connected));
        let again = w.turns.mcp_reconnect(&mine.id, "down").expect("reconnect");
        assert_eq!(again.servers.iter().find(|server| server.name == "down").map(|server| server.state), Some(Failed));
        assert!(w.turns.mcp_reconnect(&mine.id, "nothing").is_err());
        assert_eq!(mcp_named(&w, &mine.id, "flaky").expect("flaky").state, Connected);
        w.settle(&mine.id);
    }

    /// A Cursor session from before Cursor became Grok Build is read only: its
    /// transcript reads in full, and every way of writing to it (the user's
    /// send, a queued or steered one, Send now, an agent's message or
    /// interrupt, a restart) is refused with one message, leaving nothing
    /// queued. No agent is told it may write to it, and none can start one.
    #[test]
    fn a_cursor_session_reads_in_full_and_refuses_anything_sent_to_it() {
        let w = world();
        let left = w.user_session("cursor", "auto", "full");
        let hub = w.turns.transcripts();
        hub.append_user(&left.id, "what we said back then", false, None, None);
        hub.flush(&left.id);
        let shell = w.session("terminal", "shell", "full");

        let read = w.call(&shell, "read_session", json!({ "session": left.id })).expect("read");
        assert!(read["text"].as_str().unwrap().contains("what we said back then"), "{read}");

        for mode in [None, Some("steer"), Some("queue")] {
            let refused = w
                .turns
                .start_by_user(TurnStart {
                    session_id: left.id.clone(),
                    cwd: w.dir.to_string_lossy().into_owned(),
                    text: "hello again".into(),
                    files: None,
                    mentions: None,
                    hidden: None,
                    from_bot: None,
                    sent_at: None,
                    nonce: None,
                    letter_id: None,
                    mode: mode.map(str::to_string),
                    command: None,
                    skills: None,
                })
                .unwrap_err();
            assert_eq!(refused, session::CURSOR_RETIRED, "{mode:?}");
        }
        let sent = w.call(&shell, "send_message", json!({ "to": left.id, "text": "and you?" })).unwrap_err();
        assert_eq!(sent, session::CURSOR_RETIRED);
        let steered = w.call(&shell, "send_message", json!({ "to": left.id, "text": "now", "steer": true })).unwrap_err();
        assert_eq!(steered, session::CURSOR_RETIRED);
        let interrupted = w.call(&shell, "interrupt_session", json!({ "session": left.id, "text": "stop" })).unwrap_err();
        assert_eq!(interrupted, session::CURSOR_RETIRED);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &left.id).unwrap(), 0, "nothing was queued");
        // No letter is written for it, and a subagent's report to it is dropped.
        let enqueued = mailbox::enqueue(w.turns.store(), &left.id, &mailbox::user(), "later").unwrap_err();
        assert_eq!(enqueued, session::CURSOR_RETIRED);
        let kid = session::create_child(
            w.turns.store(),
            w.workspace.clone(),
            "kid".into(),
            "codex".into(),
            "gpt-5.6-luna".into(),
            "full".into(),
            None,
            Some(left.id.clone()),
        )
        .expect("kid");
        w.report_to(&left.id, &kid, "done", 1);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &left.id).unwrap(), 0, "the report did not pile up");
        assert_eq!(session_events::latest(w.turns.store(), &kid.id).unwrap().map(|event| event.cursor), Some(1));
        // A letter written before Cursor was retired stays where it is.
        let letter = mailbox::Letter::new(&left.id, &mailbox::user(), "left from before", mailbox::MESSAGE, None);
        w.turns.store().with(|conn| mailbox::insert(conn, &letter)).unwrap();
        assert_eq!(w.turns.send_now(&left.id, &letter.id).unwrap_err(), session::CURSOR_RETIRED);
        assert_eq!(w.turns.session_restart(&left.id, false).unwrap_err(), session::CURSOR_RETIRED);
        assert!(!w.turns.wake(&left.id), "a letter left from before starts no turn");
        assert!(!w.turns.is_running(&left.id));
        w.turns.commands_reload(&left.id).expect("reload");
        assert!(!w.blocks(&left.id).iter().any(|block| block.text.contains("/restart")), "no restart note");

        // A Cursor subagent a restart broke off mid-turn settles quietly: no
        // note in it, and no error report to its parent.
        let shell_id = shell.session_id().unwrap().to_string();
        let stuck = session::create_child(
            w.turns.store(),
            w.workspace.clone(),
            "stuck".into(),
            "cursor".into(),
            "auto".into(),
            "full".into(),
            None,
            Some(shell_id.clone()),
        )
        .expect("stuck");
        session::set_status(w.turns.store(), stuck.id.clone(), "starting".into()).unwrap();
        w.turns.resume_interrupted();
        assert_eq!(w.row(&stuck.id).status, "exited");
        assert!(w.blocks(&stuck.id).is_empty(), "{:?}", w.blocks(&stuck.id));
        assert_eq!(mailbox::waiting_count(w.turns.store(), &shell_id).unwrap(), 0);

        let peer = w.peer(&shell, &left.id);
        assert_ne!(peer["write"], json!(true), "{peer}");
        let started = w.call(&shell, "delegate", json!({ "provider": "cursor", "model": "auto", "prompt": "x" }));
        assert!(started.unwrap_err().contains("Unknown provider"));
    }

    /// Crew does not read Grok's servers, so none are reported, and there is
    /// nothing to sign in to or reconnect; a session that is not there is an error.
    #[test]
    fn grok_does_not_report_its_servers() {
        let w = world();
        let id = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "x".into(),
            "grok".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("session")
        .id;
        assert_eq!(w.turns.mcp_list(&id).expect("list"), crew_protocol::McpStatus { servers: Vec::new(), reported: false });
        assert!(w.turns.mcp_login(&id, "x").expect_err("login").contains("does not report"));
        assert!(w.turns.mcp_reconnect(&id, "x").expect_err("reconnect").contains("does not report"));
        assert!(w.turns.mcp_list("nobody").is_err());
    }

    /// A CLI that refuses `reload_skills` still reloads its plugins: the skills
    /// it named before stand, and what is new is a command until a read says
    /// otherwise.
    #[test]
    fn a_claude_that_refuses_to_reload_its_skills_keeps_the_skills_it_had() {
        let w = world();
        let mine = users_claude(&w);
        w.say(&mine, "hello");
        std::fs::write(w.dir.join("refuse-reload_skills"), "").expect("refuse");
        let menu = w.turns.commands_reload(&mine.id).expect("reload");
        let kinds: Vec<_> = provider_entries(&menu).into_iter().map(|(name, kind)| format!("{name} {kind}")).collect();
        assert_eq!(kinds, ["compact command", "prototype skill", "fresh command"]);
        w.turns.release(&mine.id);
    }

    /// With no process up, a reload reads the folder with a CLI of its own
    /// even though the last read is fresh: that is the point of asking.
    #[test]
    fn a_reload_with_no_claude_process_reads_the_folder_again_past_a_fresh_menu() {
        let w = world();
        w.turns.override_binary("claude", fake_menu_claude(&w.dir));
        let id = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "one".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("session")
        .id;
        w.turns.commands_list(&id).expect("menu");
        w.turns.commands_list(&id).expect("menu");
        assert_eq!(launched(&w.dir.join("menu-launch.log")).len(), 1, "a fresh menu was read again");

        let menu = w.turns.commands_reload(&id).expect("reload");
        assert_eq!(launched(&w.dir.join("menu-launch.log")).len(), 2);
        assert_eq!(provider_entries(&menu).len(), 2);
        assert!(w.blocks(&id).is_empty(), "{:?}", w.blocks(&id));
    }

    /// A reload of a bot with no process reads its skills with a CLI of its
    /// own, as a session's does. One of a CLI that lists nothing starts
    /// nothing. Neither writes in the transcript.
    #[test]
    fn a_reload_of_a_bot_or_of_a_cli_with_no_listing_says_nothing() {
        let w = world();
        w.turns.override_binary("claude", fake_menu_claude(&w.dir));
        let bot = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "helper".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("bot")
        .id;
        let menu = w.turns.commands_reload(&bot).expect("reload");
        assert_eq!(provider_entries(&menu), [("prototype".to_string(), "skill".to_string())]);
        assert!(!menu.entries.iter().any(|entry| entry.name == "reload"), "a bot has no reload");
        assert!(w.blocks(&bot).is_empty());

        let id = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "x".into(),
            "grok".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("session")
        .id;
        w.turns.commands_reload(&id).expect("reload");
        assert!(w.blocks(&id).is_empty(), "{:?}", w.blocks(&id));
        assert!(w.turns.commands_reload("nobody").is_err());
    }

    /// A restart lets go of the idle process and keeps the conversation: the
    /// next message launches another on it with `--resume`. The transcript is
    /// left as it was, and the folder's menu is read again when next listed.
    #[test]
    fn a_restart_lets_go_of_the_idle_process_and_the_next_message_resumes_the_conversation() {
        let w = world();
        let mine = users_claude(&w);
        w.say(&mine, "remember 4817");
        // Claude has written the conversation by the time it is resumed.
        w.claude_wrote(&mine.id);
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()]);

        w.turns.session_restart(&mine.id, false).expect("restart");
        assert!(w.turns.test_agents().running().is_empty(), "the process stayed");
        assert!(w.turns.idle_since(&mine.id).is_none());
        assert!(
            !w.blocks(&mine.id).iter().any(|block| block.role == crew_protocol::BlockRole::System),
            "{:?}",
            w.blocks(&mine.id)
        );
        let cwd = session::cwd(w.turns.store(), &mine).expect("cwd");
        assert!(!w.turns.commands().is_fresh("claude", &cwd, crate::store::now_millis()), "the menu stayed fresh");

        w.say(&mine, "what number?");
        assert!(says(&w, &mine.id, "report: what number?"));
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[0], "--session-id"), Some(mine.id.clone()));
        assert_eq!(after_flag(&launches[1], "--resume"), Some(mine.id.clone()));
        w.turns.release(&mine.id);
    }

    /// A session with no process has nothing to let go of, and says nothing.
    #[test]
    fn a_restart_of_a_session_with_no_process_says_nothing() {
        let w = world();
        let mine = users_claude(&w);
        w.turns.session_restart(&mine.id, false).expect("restart");
        assert!(w.blocks(&mine.id).is_empty(), "{:?}", w.blocks(&mine.id));
        assert!(w.turns.session_restart("nobody", false).is_err());
    }

    /// A login's restart leaves the one note, whether or not a process was held.
    #[test]
    fn a_restart_after_sign_in_says_so() {
        let w = world();
        let mine = users_claude(&w);
        w.turns.session_signed_in(&mine.id).expect("restart");
        assert!(says(&w, &mine.id, "Signed in and ready for your next message."));
        assert_eq!(w.blocks(&mine.id).len(), 1);
    }

    /// A turn that stopped on a login goes again once the login is done: the
    /// CLI is handed the message again, and the user does not see it twice.
    #[test]
    fn a_sign_in_picks_up_the_turn_it_interrupted() {
        let w = world();
        let mine = users_claude(&w);
        assert_eq!(w.say(&mine, "SIGNEDOUT fix the build").status, "error");
        assert!(!says(&w, &mine.id, "report: SIGNEDOUT fix the build"));

        std::fs::write(w.dir.join("signed-in"), "").expect("signed in");
        w.turns.session_signed_in(&mine.id).expect("restart");
        assert_eq!(w.settle(&mine.id).status, "done");
        assert!(says(&w, &mine.id, "Signed in and picking up where it left off."));
        assert!(says(&w, &mine.id, "report: SIGNEDOUT fix the build"));
        let shown: Vec<String> = w
            .blocks(&mine.id)
            .into_iter()
            .filter(|block| block.role == BlockRole::User && block.hidden != Some(true))
            .map(|block| block.text)
            .collect();
        assert_eq!(shown, ["SIGNEDOUT fix the build"]);
        // Answered: a second login finds nothing to pick up.
        w.turns.session_signed_in(&mine.id).expect("restart");
        assert!(says(&w, &mine.id, "Signed in and ready for your next message."));
        w.turns.release(&mine.id);
    }

    /// The login is the machine's: every other session of the same provider
    /// that stopped on it goes on too, and one that did not is left alone.
    #[test]
    fn a_sign_in_picks_up_every_session_it_stopped() {
        let w = world();
        let mine = users_claude(&w);
        let other = w.user_session("claude", "", "full");
        assert_eq!(w.say(&mine, "SIGNEDOUT fix the build").status, "error");
        assert_eq!(w.say(&other, "SIGNEDOUT run the tests").status, "error");
        let fine = users_claude(&w);
        w.say(&fine, "hello");

        std::fs::write(w.dir.join("signed-in"), "").expect("signed in");
        w.turns.session_signed_in(&mine.id).expect("restart");
        w.settle(&mine.id);
        w.settle(&other.id);
        assert!(says(&w, &other.id, "Signed in and picking up where it left off."));
        assert!(says(&w, &other.id, "report: SIGNEDOUT run the tests"));
        assert!(!says(&w, &fine.id, "Signed in and picking up where it left off."));
        assert_eq!(w.row(&fine.id).status, "done", "a session the login did not stop started a turn");
        for id in [&mine.id, &other.id, &fine.id] {
            w.turns.release(id);
        }
    }

    /// A Claude login signs in one account: a session whose workspace runs on
    /// another one is still signed out, and is left to its own login.
    #[test]
    fn a_sign_in_leaves_a_session_on_another_claude_account_alone() {
        let w = world();
        let mine = users_claude(&w);
        let elsewhere = w.dir.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).expect("dir");
        let ws = crate::workspace::create(w.turns.store(), "e".into(), elsewhere.to_string_lossy().into()).expect("workspace");
        let folder = w.dir.join(".claude-work");
        w.turns
            .store()
            .with(|conn| {
                conn.execute(
                    "INSERT INTO agent_accounts (id, provider, name, dir, created_at) VALUES ('work', 'claude', 'Work', ?1, 0)",
                    rusqlite::params![folder.to_string_lossy()],
                )
            })
            .expect("account");
        crate::agent_accounts::set_workspace(w.turns.store(), &ws.id, "claude", Some("work")).expect("pick");
        let other = session::create(
            w.turns.store(),
            ws.id.clone(),
            "terminal".into(),
            "mine".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "full".into(),
        )
        .expect("session");
        assert_eq!(w.say(&mine, "SIGNEDOUT fix the build").status, "error");
        assert_eq!(w.say(&other, "SIGNEDOUT run the tests").status, "error");

        std::fs::write(w.dir.join("signed-in"), "").expect("signed in");
        w.turns.session_signed_in(&mine.id).expect("restart");
        w.settle(&mine.id);
        assert!(says(&w, &mine.id, "report: SIGNEDOUT fix the build"));
        assert!(
            !says(&w, &other.id, "Signed in and picking up where it left off."),
            "a login of the CLI's own account picked up the Work one's"
        );
        for id in [&mine.id, &other.id] {
            w.turns.release(id);
        }
    }

    /// A turn is stopped first: restarting under it would take its process.
    #[test]
    fn a_restart_is_refused_while_a_turn_runs() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "SLEEP 30", None, None);
        until("the CLI was launched", || w.turns.test_agents().running() == vec![mine.id.clone()]);
        assert_eq!(w.turns.session_restart(&mine.id, true), Err("Stop the turn first.".to_string()));
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()], "the refusal let go of the process");
        w.turns.stop(&mine.id).expect("stop");
        w.settle(&mine.id);
        w.turns.release(&mine.id);
    }

    /// Work the board shows running goes with the process, so a restart names
    /// it and waits for `force`; forced, the entry is stopped with the CLI and
    /// the conversation goes on in a process of its own.
    #[test]
    fn a_restart_over_background_work_names_it_and_needs_force() {
        use crew_protocol::BackgroundState;
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 60", None, None);
        assert_eq!(w.settle(&mine.id).status, "done");
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Running);

        let refused = w.turns.session_restart(&mine.id, false).expect_err("restarted over running work");
        assert_eq!(refused, "Reloading would stop what is still running in the background: Wait in the background.");
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()]);

        w.turns.session_restart(&mine.id, true).expect("forced restart");
        assert!(w.turns.test_agents().running().is_empty());
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Stopped);
        w.say(&mine, "again");
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 2);
        w.turns.release(&mine.id);
    }

    /// Background commands still open when the grace runs out: the turn ends
    /// on the result it had, and the process stays up with them, pinned, so
    /// the next turn runs on it and the work goes on.
    #[test]
    fn a_claude_childs_turn_that_outwaits_its_grace_ends_and_keeps_the_process_with_the_work() {
        use crew_protocol::BackgroundState;
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "BACKGROUND 60");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "started it in the background", "{out}");
        w.settle(&id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()], "the process went with the work");
        let list = w.turns.background_list(&id);
        assert!(list.live && !list.waiting, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running);
        std::thread::sleep(Duration::from_millis(5));
        assert!(
            w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)).is_empty(),
            "a pinned process was let go"
        );

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 1, "a process was launched for the next turn");
        assert_eq!(w.turns.background_list(&id).commands[0].state, BackgroundState::Running);
        w.turns.release(&id);
    }

    /// What the CLI takes while it idles is told to it between turns, on the
    /// process that is up: the model and the effort each get their control
    /// request, and nothing is launched.
    #[test]
    fn a_claude_session_whose_settings_changed_is_told_so_on_the_process_it_keeps() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude_as(&parent, "one", Some("auto"));
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        session::set_options(w.turns.store(), id.clone(), "opus".into(), "medium".into(), row.service_tier, "auto".into())
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        let row = w.settle(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, "xhigh".into(), row.service_tier, "auto".into())
            .expect("options");
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");

        assert_eq!(launched(&log).len(), 1, "{:?}", launched(&log));
        assert_eq!(
            w.claude_control(),
            [
                "set_model opus",
                r#"apply_flag_settings {"effortLevel": "medium"}"#,
                r#"apply_flag_settings {"effortLevel": "xhigh"}"#,
            ]
        );
        // Nothing changed: nothing is said.
        w.settle(&id);
        w.call(&parent, "send_message", json!({ "to": id, "text": "four" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: four");
        assert_eq!(w.claude_control().len(), 3);
        assert_eq!(launched(&log).len(), 1);
    }

    /// Full is a flag of the launch: leaving it takes another process, on the
    /// same conversation, and no request.
    #[test]
    fn a_claude_session_leaving_full_is_launched_again_on_its_conversation() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        let bound = row.provider_session_id.clone().expect("bound");
        assert_eq!(row.autonomy, "full");
        session::set_options(w.turns.store(), id.clone(), row.model, row.effort, row.service_tier, "auto".into())
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(bound));
        assert_eq!(after_flag(&launches[1], "--permission-mode"), Some("auto".to_string()));
        assert!(w.claude_control().is_empty(), "{:?}", w.claude_control());
        // The new process is the one kept now.
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        assert_eq!(launched(&log).len(), 2);
    }

    /// The real CLI checks a full model id with the server before it answers
    /// `set_model`, up to a deadline of 5 s of its own, so that answer can
    /// come later than any other control request's. Waiting for it is not a
    /// reason to launch the process again.
    #[test]
    fn a_claude_session_whose_process_is_slow_to_take_a_model_keeps_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        // Past the wait for any other request, within the one for a model.
        std::fs::write(w.dir.join("delay-set_model"), "3").expect("delay");
        session::set_options(w.turns.store(), id.clone(), "opus".into(), row.effort, row.service_tier, row.autonomy)
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(w.claude_control(), ["set_model opus"]);
        assert_eq!(launched(&log).len(), 1, "the slow answer launched another process: {:?}", launched(&log));
    }

    /// A config file written as the user did a while ago: the CLI keeps what it
    /// read of a file for about a second, and Crew reads one written within
    /// two as not settled.
    fn write_old(path: &std::path::Path, text: &str) {
        std::fs::write(path, text);
        let old = std::time::SystemTime::now() - Duration::from_secs(60);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(old).unwrap();
    }

    /// A config written a moment ago may be what the CLI still has cached: it
    /// is read, but not recorded as read, so the next message reads it again,
    /// and once it has settled that read is the last.
    #[test]
    fn a_claude_config_written_a_moment_ago_is_read_again_until_it_has_settled() {
        let w = world();
        w.turns.override_claude_home(w.dir.join("home"));
        std::fs::create_dir_all(w.dir.join("home")).expect("home");
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let file = w.dir.join("home/.claude.json");
        std::fs::write(&file, r#"{"mcpServers": {"a": {"command": "x"}}}"#).expect("config");
        for text in ["two", "three"] {
            w.call(&parent, "send_message", json!({ "to": id, "text": text })).expect("send");
            w.wait(&parent, &id, json!({}));
            w.settle(&id);
        }
        assert_eq!(w.reloads(), ["reload_plugins", "reload_plugins"], "read, not recorded, twice");
        let old = std::time::SystemTime::now() - Duration::from_secs(60);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        for text in ["four", "five"] {
            w.call(&parent, "send_message", json!({ "to": id, "text": text })).expect("send");
            w.wait(&parent, &id, json!({}));
            w.settle(&id);
        }
        assert_eq!(w.reloads().len(), 3, "settled: read once more and recorded");
        assert_eq!(launched(&log).len(), 1);
    }

    /// A server the user adds to `~/.claude.json` while the session is open is
    /// read by the next message, in place: one `reload_plugins` before it, on
    /// the same process, and no line in the transcript. A message after it, with
    /// the config as it was, asks nothing (a reload rewrites the cache).
    #[test]
    fn a_claude_session_reads_a_server_added_to_the_config_before_its_next_message() {
        let w = world();
        w.turns.override_claude_home(w.dir.join("home"));
        std::fs::create_dir_all(w.dir.join("home")).expect("home");
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let before = w.blocks(&id).len();

        write_old(
            &w.dir.join("home/.claude.json"),
            r#"{"numStartups": 3, "mcpServers": {"probe": {"command": "python3", "args": ["probe.py"]}}}"#,
        );
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(w.reloads(), ["reload_plugins"]);
        assert_eq!(launched(&log).len(), 1, "a reload is not a launch: {:?}", launched(&log));
        let notes: Vec<_> = w
            .blocks(&id)
            .into_iter()
            .skip(before)
            .filter(|block| block.role == BlockRole::System && block.text != "Turn ended")
            .collect();
        assert!(notes.is_empty(), "the transcript says nothing: {notes:?}");

        // What Claude rewrites for itself is not a server.
        write_old(
            &w.dir.join("home/.claude.json"),
            r#"{"numStartups": 4, "mcpServers": {"probe": {"command": "python3", "args": ["probe.py"]}}}"#,
        );
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        w.settle(&id);
        assert_eq!(w.reloads(), ["reload_plugins"]);

        // Changed, then removed: each is read.
        write_old(&w.dir.join("home/.claude.json"), r#"{"mcpServers": {"probe": {"command": "other"}}}"#);
        w.call(&parent, "send_message", json!({ "to": id, "text": "four" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        write_old(&w.dir.join("home/.claude.json"), "{}");
        w.call(&parent, "send_message", json!({ "to": id, "text": "five" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(w.reloads(), ["reload_plugins", "reload_plugins", "reload_plugins"]);
        assert_eq!(launched(&log).len(), 1);
    }

    /// A project's `.mcp.json` is read the same way, and the approval Claude
    /// asks for it is Claude's: the reload changes no setting of it.
    #[test]
    fn a_claude_session_reads_a_project_mcp_json_written_while_it_is_open() {
        let w = world();
        w.turns.override_claude_home(w.dir.join("home"));
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let cwd = std::fs::read_to_string(&log)
            .unwrap()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .next()
            .unwrap()["cwd"]
            .as_str()
            .unwrap()
            .to_string();
        write_old(&std::path::Path::new(&cwd).join(".mcp.json"), r#"{"mcpServers": {"p": {"command": "x"}}}"#);
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(w.reloads(), ["reload_plugins"]);
        assert_eq!(launched(&log).len(), 1);
        let _ = std::fs::remove_file(std::path::Path::new(&cwd).join(".mcp.json"));
    }

    /// A Claude that cannot read its servers again is not launched again for
    /// it: that would end what it runs in the background. The turn goes on with
    /// the servers it has, and the next message asks again.
    #[test]
    fn a_claude_that_refuses_the_reload_is_kept_and_asked_again_with_the_next_message() {
        let w = world();
        w.turns.override_claude_home(w.dir.join("home"));
        std::fs::create_dir_all(w.dir.join("home")).expect("home");
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        write_old(&w.dir.join("home/.claude.json"), r#"{"mcpServers": {"a": {"command": "x"}}}"#);
        std::fs::write(w.dir.join("refuse-reload_plugins"), "").expect("refuse");
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(launched(&log).len(), 1, "{:?}", launched(&log));
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        w.settle(&id);
        assert_eq!(w.reloads(), ["reload_plugins", "reload_plugins"]);
        assert_eq!(launched(&log).len(), 1);
        // It took this time: a third message asks nothing.
        w.call(&parent, "send_message", json!({ "to": id, "text": "four" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(w.reloads().len(), 2);
    }

    /// A bot is in it too, on the same fingerprint and with no note.
    #[test]
    fn a_claude_bot_reads_a_server_added_to_the_config_before_its_next_message() {
        let w = world();
        w.turns.override_claude_home(w.dir.join("home"));
        std::fs::create_dir_all(w.dir.join("home")).expect("home");
        let bot = claude_bot(&w);
        w.type_to(&bot, "one", None, None);
        w.settle(&bot.id);
        let before = w.blocks(&bot.id).len();
        write_old(&w.dir.join("home/.claude.json"), r#"{"mcpServers": {"a": {"command": "x"}}}"#);
        w.type_to(&bot, "two", None, None);
        w.settle(&bot.id);
        assert_eq!(w.reloads(), ["reload_plugins"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        let notes: Vec<_> = w
            .blocks(&bot.id)
            .into_iter()
            .skip(before)
            .filter(|block| block.role == BlockRole::System && block.text != "Turn ended")
            .collect();
        assert!(notes.is_empty(), "{notes:?}");
    }

    /// A CLI that refuses a setting is not left on the old one under the new
    /// name: the process goes and another takes its place, launched with the
    /// settings, and the turn still runs. A model is asked for twice before
    /// that (see the next test).
    #[test]
    fn a_claude_session_whose_process_refuses_a_setting_is_launched_again() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        let bound = row.provider_session_id.clone().expect("bound");
        std::fs::write(w.dir.join("refuse-set_model"), "2").expect("refusal");
        session::set_options(w.turns.store(), id.clone(), "opus".into(), row.effort, row.service_tier, row.autonomy)
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(w.claude_control(), ["set_model opus", "set_model opus"]);
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--model"), Some("opus".to_string()));
        assert_eq!(after_flag(&launches[1], "--resume"), Some(bound));
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        assert_eq!(launched(&log).len(), 2);
    }

    /// The real CLI refuses a `set_model` once in a while only because its
    /// check of the model with the server did not finish in its 5 s ("Couldn't
    /// confirm model ... with the API. Try again."). Asked again, it takes it:
    /// the process stays.
    #[test]
    fn a_claude_session_whose_process_refuses_a_model_once_is_asked_again() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        std::fs::write(w.dir.join("refuse-set_model"), "").expect("refusal");
        session::set_options(w.turns.store(), id.clone(), "opus".into(), row.effort, row.service_tier, row.autonomy)
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(w.claude_control(), ["set_model opus", "set_model opus"]);
        assert_eq!(launched(&log).len(), 1, "{:?}", launched(&log));
    }

    impl World {
        /// A Codex child on the fake app server, and the log of what it was sent.
        fn codex(&self, parent: &Caller, prompt: &str, autonomy: Option<&str>) -> (String, PathBuf) {
            let (fake, log) = crate::turns::fake_codex(&self.dir);
            self.turns.override_binary("codex", fake);
            let mut args = json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": prompt });
            if let Some(autonomy) = autonomy {
                args["autonomy"] = json!(autonomy);
            }
            let started = self.call(parent, "delegate", args).expect("start");
            (started["id"].as_str().unwrap().to_string(), log)
        }
    }

    /// Until the turn's command row is in the transcript: the turn is running.
    fn until_tool(w: &World, _parent: &Caller, id: &str) {
        for _ in 0..800 {
            let (blocks, _) = w.turns.transcripts().since(id, 0);
            if blocks.iter().any(|block| block.role == crew_protocol::BlockRole::Tool) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("{id} never ran its command");
    }

    /// What the fake app server was sent, request by request.
    fn sent(log: &std::path::Path, method: &str) -> Vec<Value> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line["method"] == method)
            .map(|line| line["params"].clone())
            .collect()
    }

    /// The app servers launched, one entry for each, as the fake logged its
    /// argv, pid and env on starting.
    fn launched(log: &std::path::Path) -> Vec<Value> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line.get("argv").is_some())
            .collect()
    }

    /// A server the user adds to Codex's `config.toml` while the session is
    /// open is started by the next message, on the same process
    /// (`config/mcpServer/reload`), with no line in the transcript. What Codex
    /// rewrites there for itself (a folder it trusts) is not a server.
    #[test]
    fn a_codex_session_reads_a_server_added_to_its_config_before_its_next_message() {
        let w = world();
        let home = w.dir.join("codex-home");
        std::fs::create_dir_all(&home).expect("home");
        w.turns.override_codex_home(&home);
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let before = w.blocks(&id).len();
        assert!(sent(&log, "config/mcpServer/reload").is_empty());

        std::fs::write(home.join("config.toml"), "[projects.\"/x\"]\ntrust_level = \"trusted\"\n").expect("config");
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert!(sent(&log, "config/mcpServer/reload").is_empty(), "a trusted folder is not a server");

        std::fs::write(home.join("config.toml"), "[mcp_servers.probe]\ncommand = \"python3\"\nargs = [\"probe.py\"]\n")
            .expect("config");
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        w.settle(&id);
        assert_eq!(sent(&log, "config/mcpServer/reload").len(), 1);
        assert_eq!(launched(&log).len(), 1, "a reload is not a launch");
        let reload = std::fs::read_to_string(&log).unwrap();
        let at = |method: &str| reload.lines().position(|line| line.contains(&format!("\"method\": \"{method}\"")));
        let turns: Vec<_> = reload.lines().enumerate().filter(|(_, line)| line.contains("\"method\": \"turn/start\"")).collect();
        assert!(at("config/mcpServer/reload").unwrap() < turns.last().unwrap().0, "read before the message goes in");
        let notes: Vec<_> = w
            .blocks(&id)
            .into_iter()
            .skip(before)
            .filter(|block| block.role == BlockRole::System && block.text != "Turn ended")
            .collect();
        assert!(notes.is_empty(), "{notes:?}");

        // It took: the same config asks nothing more.
        w.call(&parent, "send_message", json!({ "to": id, "text": "four" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(sent(&log, "config/mcpServer/reload").len(), 1);
    }

    /// One app server for a child: the first turn opens a thread with Crew's
    /// server on it and the persona as context, the next is a `turn/start` on
    /// that thread, with the persona again, and starts nothing.
    #[test]
    fn a_codex_session_opens_a_thread_and_the_next_turn_runs_on_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "remember 4817", None);
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: remember 4817", "{out}");
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.expect("bound");

        let started = sent(&log, "thread/start");
        assert_eq!(started.len(), 1, "{started:?}");
        let crew = &started[0]["config"]["mcp_servers"]["crew"];
        assert_eq!(crew["args"], json!(["--mcp"]), "{crew}");
        let servers = started[0]["config"]["mcp_servers"].as_object().map(|servers| servers.len());
        assert_eq!(servers, Some(1), "no connector is bound: {}", started[0]["config"]["mcp_servers"]);
        assert!(crew["env"]["CREW_TOKEN"].as_str().is_some_and(|t| !t.is_empty()), "{crew}");
        assert_eq!(
            (crew["tool_timeout_sec"].clone(), crew["default_tools_approval_mode"].clone()),
            (json!(3900), json!("approve"))
        );
        assert_eq!(started[0]["model"], "gpt-5.6-luna");
        assert_eq!(
            (started[0]["approvalPolicy"].clone(), started[0]["sandbox"].clone()),
            (json!("never"), json!("danger-full-access"))
        );
        let turn = &sent(&log, "turn/start")[0];
        let first = turn["input"][0]["text"].as_str().unwrap();
        assert!(
            first.ends_with("remember 4817\n</message>") && !first.contains("Your final message"),
            "the persona is in the message: {turn}"
        );
        let context = turn["additionalContext"]["crew"]["value"].as_str().unwrap_or_default();
        assert!(context.contains("delivered to"), "{context}");
        assert!(context.contains("`mcp__crew__send_message`") && !context.contains("find_tool"), "{context}");

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        assert!(sent(&log, "thread/resume").is_empty(), "the live thread was opened again");
        assert_eq!(sent(&log, "thread/start").len(), 1);
        let turns = sent(&log, "turn/start");
        assert_eq!(turns.len(), 2, "{turns:?}");
        assert_eq!((turns[0]["threadId"].clone(), turns[1]["threadId"].clone()), (json!(bound), json!(bound)));
        let second = &turns[1];
        assert!(second["input"][0]["text"].as_str().unwrap().starts_with("<message from=\"shell\" id=\""), "{second}");
        assert!(second["additionalContext"]["crew"]["value"].as_str().unwrap().contains("Your final message"), "{second}");
        // One process served both turns, with the token it was given, and it
        // is still up between them, idle.
        let launches = launched(&log);
        assert_eq!(launches.len(), 1, "{launches:?}");
        assert!(launches[0]["env"]["CREW_TOKEN"].as_str().is_some_and(|t| !t.is_empty()), "{}", launches[0]);
        w.settle(&id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()]);
        assert!(w.turns.idle_since(&id).is_some());
    }

    /// A connector account on everywhere is one more server on the thread,
    /// run by Crew's own crewd with the session's token, and not pre-approved.
    #[test]
    fn a_codex_session_gets_its_bound_connector_beside_crews_server() {
        let w = world();
        let store = w.turns.store();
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
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let started = sent(&log, "thread/start");
        let servers = &started[0]["config"]["mcp_servers"];
        let (crew, notion) = (&servers["crew"], &servers["notion_crew"]);
        assert_eq!(notion["command"], crew["command"], "{servers}");
        assert_eq!(notion["args"], json!(["--mcp-connector", "notion_crew"]), "{servers}");
        assert_eq!(notion["env"], crew["env"], "the session's token: {servers}");
        assert!(notion.get("default_tools_approval_mode").is_none(), "{servers}");
        let token = notion["env"]["CREW_TOKEN"].as_str().expect("token");
        assert_eq!(w.turns.test_bridge().whose(token), Some(crate::bridge::Bearer::Session(id.clone())));
    }

    /// The token the CLI's MCP server was given at launch is the one the bridge
    /// still honours on a later turn: nothing minted another for the session.
    #[test]
    fn a_kept_codex_process_keeps_the_token_it_was_launched_with() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let token = sent(&log, "thread/start")[0]["config"]["mcp_servers"]["crew"]["env"]["CREW_TOKEN"].clone();
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.wait(&parent, &id, json!({}));
        assert_eq!(launched(&log).len(), 1);
        let bearer = w.turns.test_bridge().whose(token.as_str().unwrap());
        assert_eq!(bearer, Some(crate::bridge::Bearer::Session(id.clone())), "the live process lost its token");
    }

    /// A process that died while nobody was talking to it is not written to:
    /// the next message launches another and opens the thread it was bound to.
    #[test]
    fn a_codex_process_killed_while_idle_is_launched_again_and_resumes_the_thread() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "remember 4817", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.expect("bound");
        w.turns.test_agents().kill(&id);

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        assert_eq!(launched(&log).len(), 2);
        let resumed = sent(&log, "thread/resume");
        assert_eq!(resumed.len(), 1, "{resumed:?}");
        assert_eq!(resumed[0]["threadId"], json!(bound));
        assert_eq!(resumed[0]["model"], "gpt-5.6-luna");
        assert!(resumed[0]["config"]["mcp_servers"]["crew"].is_object(), "{}", resumed[0]);
        // Up, gone with nobody asking, and up again on the same thread: each a line.
        let seen = crate::trace::capture::find("provider.connected", "session_id", &id);
        assert_eq!(seen.iter().map(|e| e.get("resumed").unwrap_or("")).collect::<Vec<_>>(), ["false", "true"], "{seen:?}");
    }

    /// An exit nobody asked for is a warning with the code; one Crew asked for is not.
    #[test]
    fn a_process_that_dies_unasked_is_a_warning_and_one_that_was_stopped_is_not() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "remember 4817", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        w.turns.on_agent_exit(&id, Some(137));
        let lost = crate::trace::capture::expect("provider.lost", "session_id", &id);
        assert_eq!(lost.get("provider"), Some("Codex"));
        assert_eq!((lost.get("code"), lost.get("mid_turn"), lost.level), (Some("137"), Some("false"), tracing::Level::WARN));

        // A turn stopped from Crew: the process going with it was asked to.
        let (id, _) = w.codex(&parent, "SLEEP 30", None);
        until("the turn is up", || w.turns.is_running(&id));
        w.turns.stop(&id).expect("stop");
        let asked = crate::trace::capture::expect("turn.stop_requested", "session_id", &id);
        assert_eq!(asked.get("reason"), Some("stop"));
        w.settle(&id);
        assert!(crate::trace::capture::find("provider.lost", "session_id", &id).is_empty());
    }

    /// A session whose settings changed is still on the app server it has:
    /// the second `turn/start` names the new model, effort, approval policy
    /// and sandbox, and nothing is launched. The first names none of them,
    /// since its thread was opened with them, and the second leaves out the
    /// working directory, which did not move.
    #[test]
    fn a_codex_session_whose_settings_changed_says_so_on_its_next_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", Some("ask"));
        w.wait(&parent, &id, json!({}));
        let row = w.settle(&id);
        session::set_options(w.turns.store(), id.clone(), "gpt-5.6-sol".into(), "high".into(), row.service_tier, "full".into())
            .expect("options");

        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        assert_eq!(launched(&log).len(), 1);
        assert!(sent(&log, "thread/resume").is_empty());
        let turns = sent(&log, "turn/start");
        assert_eq!(turns.len(), 2, "{turns:?}");
        for key in ["model", "effort", "approvalPolicy", "sandboxPolicy", "approvalsReviewer", "cwd"] {
            assert!(turns[0].get(key).is_none(), "{key}: {}", turns[0]);
        }
        assert_eq!(turns[1]["model"], "gpt-5.6-sol");
        assert_eq!(turns[1]["effort"], "high");
        assert_eq!(
            (turns[1]["approvalPolicy"].clone(), turns[1]["sandboxPolicy"].clone()),
            (json!("never"), json!({ "type": "dangerFullAccess" }))
        );
        assert_eq!(turns[1]["approvalsReviewer"], "user");
        assert!(turns[1].get("cwd").is_none(), "{}", turns[1]);
    }

    /// The same when the exit is heard: the entry is dropped, the tray closed,
    /// and the process no longer counts as idle.
    #[test]
    fn a_codex_process_that_exits_while_idle_is_forgotten() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert!(w.turns.idle_since(&id).is_some());
        assert!(w.turns.background_list(&id).live, "the tray closed with the turn");

        let pid = launched(&log)[0]["pid"].as_u64().expect("pid").to_string();
        std::process::Command::new("kill").args(["-9", pid.as_str()]).status().expect("kill");
        for _ in 0..200 {
            if w.turns.idle_since(&id).is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(w.turns.idle_since(&id).is_none(), "the dead process is still thought idle");
        assert!(!w.turns.background_list(&id).live, "its tray is still open");
        // No error: nobody was talking to it.
        assert_eq!(w.row(&id).status, "idle");

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 2);
        assert_eq!(sent(&log, "thread/resume").len(), 1);
    }

    /// Codex is handed its instructions with every turn: while its thread lasts
    /// they are the same text, whatever the user changed, which comes in the
    /// message.
    #[test]
    fn codex_gets_the_same_instructions_every_turn_and_the_note_in_the_message() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let bot = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "robin".into(),
            "codex".into(),
            "gpt-5.6-luna".into(),
            String::new(),
            "full".into(),
        )
        .expect("bot");
        let say = |text: &str| {
            w.turns
                .start(TurnStart {
                    session_id: bot.id.clone(),
                    cwd: w.dir.to_string_lossy().into_owned(),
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
            w.settle(&bot.id);
        };
        say("one");
        add_bot_rule(&w, &bot, "Never push.");
        crate::workspace::set_description(w.turns.store(), &w.workspace, "The client's shop.").unwrap();
        say("two");
        let turns = sent(&log, "turn/start");
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0]["additionalContext"], turns[1]["additionalContext"], "the same instructions");
        let first = turns[0]["additionalContext"]["crew"]["value"].as_str().unwrap_or_default();
        assert!(first.contains("None yet.") && !first.contains("The client's shop."), "{first}");
        let text = turns[1]["input"][0]["text"].as_str().unwrap_or_default();
        assert!(text.starts_with("<turn block=\"3\" date=\""), "{text}");
        assert!(text.contains("<workspace_update>") && text.contains("The client's shop."), "{text}");
        assert!(text.contains("<memory_update>") && text.contains("Added m1 (user) Never push."), "{text}");
        assert!(text.ends_with("\n\ntwo"), "{text}");
        assert_eq!(sent(&log, "thread/start").len(), 1, "the same thread");
    }

    /// A bot carries its thread on while the cache is warm, on the process it
    /// kept, and starts a new one when the episode is cut.
    #[test]
    fn a_codex_bot_carries_its_thread_on_until_the_episode_is_cut() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let bot = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "robin".into(),
            "codex".into(),
            "gpt-5.6-luna".into(),
            String::new(),
            "full".into(),
        )
        .expect("bot");
        for text in ["one", "two"] {
            w.turns
                .start(TurnStart {
                    session_id: bot.id.clone(),
                    cwd: w.dir.to_string_lossy().into_owned(),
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
            w.settle(&bot.id);
            assert!(w.turns.idle_since(&bot.id).is_some(), "the bot's process went with its turn");
        }
        assert_eq!(launched(&log).len(), 1);
        assert_eq!(sent(&log, "thread/start").len(), 1);
        assert_eq!(sent(&log, "turn/start").len(), 2);
        // The persona goes with every turn; Codex keeps one copy of what does not change.
        let carried = sent(&log, "turn/start")[1].clone();
        let text = carried["input"][0]["text"].as_str().unwrap_or_default().to_string();
        assert!(text.starts_with("<turn block=\"3\" date=\""), "{carried}");
        assert!(!text.contains("<history>"), "{carried}");

        age_episode(&w, &bot.id, 2 * 3_600_000, 80_000);
        w.type_to(&bot, "three", None, None);
        w.settle(&bot.id);
        assert_eq!(launched(&log).len(), 2);
        assert_eq!(sent(&log, "thread/start").len(), 2);
        assert!(sent(&log, "thread/resume").is_empty());
        let cut = sent(&log, "turn/start").last().cloned().expect("a turn");
        assert!(cut["input"][0]["text"].as_str().unwrap_or_default().contains("<history>"), "{cut}");
    }

    /// A stop Codex closes (`turn/completed`, interrupted) leaves the thread
    /// idle: the process stays, with the background terminals an interrupt
    /// does not end, and the next message is a turn on it.
    #[test]
    fn a_stopped_codex_turn_keeps_the_process_and_its_background_terminals() {
        use crew_protocol::BackgroundState;
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "BGKEEP 30", None);
        w.wait(&parent, &id, json!({}));
        until_background(&w, &id, |list| !list.commands.is_empty());
        w.call(&parent, "send_message", json!({ "to": id, "text": "SLEEP 30" })).expect("send");
        until("the second turn runs", || sent(&log, "turn/start").len() == 2 && w.turns.is_running(&id));
        std::thread::sleep(Duration::from_millis(300));
        w.turns.stop(&id).expect("stop");
        assert_eq!(wait_ended(&w, &parent, &id)["sessions"][0]["outcome"], "stopped");
        w.settle(&id);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()], "the stopped turn's process went");
        assert!(w.turns.idle_since(&id).is_some());
        let list = w.turns.background_list(&id);
        assert!(list.live, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running);

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 1);
        assert!(sent(&log, "thread/resume").is_empty());
        w.turns.release(&id);
    }

    /// The timer that ends a stopped turn the app server will not end is the
    /// stopped turn's: the turn that follows it, on a process of its own, runs.
    #[test]
    fn the_grace_of_a_stopped_codex_turn_does_not_end_the_turn_after_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "SLEEP 30", None);
        until_tool(&w, &parent, &id);
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        assert_eq!(wait_ended(&w, &parent, &id)["sessions"][0]["outcome"], "stopped");
        w.call(&parent, "send_message", json!({ "to": id, "text": "SLEEP 3" })).expect("send");
        // Past the stopped turn's grace, which is over while this one still runs.
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: SLEEP 3", "{out}");
    }

    /// What Codex says late of the turn before names that turn, and is not the
    /// next one's: not its text, and not its end.
    #[test]
    fn what_codex_says_of_the_last_turn_is_not_the_next_turns() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        w.call(&parent, "send_message", json!({ "to": id, "text": "STALE" })).expect("send");
        let out = w.wait(&parent, &id, json!({}));
        let event = &out["sessions"][0];
        assert_eq!((event["event"].clone(), event["result"].clone()), (json!("turn"), json!("report: STALE")), "{out}");
    }

    /// A failed turn does not keep its process either.
    #[test]
    fn a_failed_codex_turn_releases_the_process() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "FAIL", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert!(w.turns.test_agents().running().is_empty());
        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 2);
    }

    /// A steer the turn ended before reading is not lost: the process is let
    /// go with the stopped turn, and the steer waits in the box.
    #[test]
    fn a_steer_a_stopped_codex_turn_never_read_goes_back_to_the_box() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "STUBBORN SLEEP 30", None);
        until_tool(&w, &parent, &id);
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        w.turns.stop(&id).expect("stop");
        w.settle(&id);
        let waiting = crate::mailbox::waiting(w.turns.store(), &id).expect("waiting");
        assert_eq!(waiting.len(), 1, "{waiting:?}");
        assert!(waiting[0].text.contains("and this"), "{waiting:?}");
        assert!(w.turns.test_agents().running().is_empty());
    }

    /// Notifications that come while no turn runs are not a turn's: they
    /// change nothing the next one starts from.
    #[test]
    fn a_codex_process_that_speaks_while_idle_does_not_start_a_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "one", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let before = w.turns.transcripts().len(&id);
        let thread = w.row(&id).provider_session_id.expect("bound");
        let late = json!({ "method": "turn/started", "params": { "threadId": thread, "turn": { "id": "late", "status": "inProgress" } } });
        w.turns.on_agent_lines("agent-stdout", &id, vec![late.to_string()]);
        let delta = json!({ "method": "item/agentMessage/delta", "params": { "threadId": thread, "turnId": "late", "itemId": "m", "delta": "x" } });
        w.turns.on_agent_lines("agent-stdout", &id, vec![delta.to_string()]);
        assert_eq!(w.turns.transcripts().len(&id), before);
        // The next message still starts a turn on the same process.
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
    }

    #[test]
    fn a_codex_session_takes_a_steer_and_queues_one_with_no_turn_to_take_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "SLEEP 2", None);
        until_tool(&w, &parent, &id);
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: SLEEP 2 + and this", "{out}");
        let steer = &sent(&log, "turn/steer")[0];
        assert!(steer["expectedTurnId"].as_str().is_some_and(|turn| !turn.is_empty()), "{steer}");
        // One turn took both, and the steer shows where it was read.
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        let at = text.find("] and this").expect("the steer is not in the transcript");
        assert!(at < text.find("report: SLEEP 2 + and this").unwrap(), "{text}");
        // A quiet line: kept for its place, so it is in the transcript and not in what a read says.
        assert_eq!(w.blocks(&id).iter().filter(|block| block.text == "Turn ended").count(), 1, "{text}");
        // Nothing running: it is queued, says so, and starts a turn.
        w.settle(&id);
        let idle = w.call(&parent, "send_message", json!({ "to": id, "text": "next", "steer": true })).expect("send");
        assert_eq!(idle["delivery"], "started", "{idle}");
        assert!(idle["note"].as_str().unwrap().contains("no turn was running"), "{idle}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: next");
    }

    /// An ask child's command waits on the card; the answer goes back on the
    /// request Codex made, in its own words.
    #[test]
    fn a_codex_approval_is_a_card_and_its_answer_goes_back_to_codex() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "ASK", Some("ask"));
        let asked = w.wait(&parent, &id, json!({}));
        assert_eq!(asked["sessions"][0]["event"], "needs-input", "{asked}");
        let request = &asked["sessions"][0]["request"];
        assert_eq!((request["kind"].clone(), request["tool"].clone()), (json!("approval"), json!("bash")), "{request}");
        assert_eq!(request["title"], "touch asked.txt");
        assert_eq!(w.row(&id).status, "needs-input");
        w.turns.respond(&id, request["request_id"].as_u64().unwrap(), ApprovalDecision::Always).expect("respond");
        let done = w.wait(&parent, &id, json!({}));
        assert_eq!(done["sessions"][0]["result"], "report: ASK + decision: acceptForSession", "{done}");
        // The request is raised and settled in the trace by ids and kind, never what it asked for.
        let raised = crate::trace::capture::expect("request.raised", "session_id", &id);
        assert_eq!(raised.get("kind"), Some("approval"));
        let decided = crate::trace::capture::expect("approval.decided", "session_id", &id);
        assert_eq!(decided.get("decision"), Some("Always"));
        for event in [raised, decided] {
            assert!(event.fields.values().all(|v| !v.contains("touch asked.txt")), "{event:?}");
        }
        let started = &sent(&log, "thread/start")[0];
        assert_eq!(
            (started["approvalPolicy"].clone(), started["sandbox"].clone()),
            (json!("on-request"), json!("workspace-write"))
        );
    }

    #[test]
    fn a_codex_question_is_answered_by_its_text_and_goes_back_by_id() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "QUESTION", None);
        let asked = w.wait(&parent, &id, json!({}));
        let request = &asked["sessions"][0]["request"];
        assert_eq!(request["kind"], "question", "{asked}");
        assert_eq!(request["questions"][0]["question"], "Which color?");
        let answered = w.call(&parent, "send_message", json!({ "to": id, "text": "Blue" })).expect("answer");
        assert_eq!(answered["delivery"], "answered", "{answered}");
        let done = w.wait(&parent, &id, json!({}));
        assert_eq!(done["sessions"][0]["result"], r#"report: QUESTION + answers: {"color": {"answers": ["Blue"]}}"#, "{done}");
        let settled = crate::trace::capture::expect("question.answered", "session_id", &id);
        assert_eq!(settled.get("dismissed"), Some("false"));
        let raised = crate::trace::capture::expect("request.raised", "session_id", &id);
        assert_eq!((raised.get("kind"), raised.get("questions")), (Some("question"), Some("1")));
        assert!(raised.fields.values().all(|v| !v.contains("Which color")), "{raised:?}");
    }

    /// Stopped: the turn is interrupted, and ends when Codex says so; one
    /// that does not say so in time is killed under it.
    #[test]
    fn a_stopped_codex_turn_is_interrupted_then_killed_if_it_hangs_on() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "SLEEP 30", None);
        until_tool(&w, &parent, &id);
        let at = Instant::now();
        let stopped = w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        assert_eq!(stopped["status"], "exited", "{stopped}");
        assert!(at.elapsed() < Duration::from_millis(1500), "the interrupt was not taken: {:?}", at.elapsed());
        assert_eq!(sent(&log, "turn/interrupt").len(), 1);

        let (stubborn, _) = w.codex(&parent, "STUBBORN SLEEP 30", None);
        until_tool(&w, &parent, &stubborn);
        let at = Instant::now();
        let stopped = w.call(&parent, "stop_session", json!({ "session": stubborn })).expect("stop");
        assert_eq!(stopped["status"], "exited", "{stopped}");
        let took = at.elapsed();
        assert!(took >= Duration::from_millis(1500) && took < Duration::from_secs(4), "{took:?}");
        std::thread::sleep(Duration::from_millis(300));
        assert!(w.turns.test_agents().running().is_empty(), "the hung app server was left running");
    }

    #[test]
    fn a_failed_codex_turn_reports_why() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "FAIL", None);
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(
            (out["sessions"][0]["event"].clone(), out["sessions"][0]["outcome"].clone()),
            (json!("error"), json!("boom")),
            "{out}"
        );
    }

    impl World {
        /// A Grok child of `parent` on the fake `grok agent stdio`, started on
        /// `prompt`, and the log of what it was sent. Made as `delegate` makes
        /// it, with a model Crew's own list does not have to name.
        fn grok(&self, parent: &Caller, prompt: &str) -> (String, PathBuf) {
            let (fake, log) = crate::turns::fake_grok(&self.dir);
            self.turns.override_binary("grok", fake);
            let row = session::create_child(
                self.turns.store(),
                self.workspace.clone(),
                "grok: x".into(),
                "grok".into(),
                "grok-4.5".into(),
                "full".into(),
                None,
                parent.session_id().map(str::to_string),
            )
            .expect("child");
            let sent = self.call(parent, "send_message", json!({ "to": row.id, "text": prompt })).expect("send");
            assert_eq!(sent["delivery"], "started", "{sent}");
            (row.id, log)
        }
    }

    /// Grok says it compacted on a channel of its own: the chat shows it, and its parent hears
    /// of it as of any other provider's.
    #[test]
    fn a_grok_subagent_that_keeps_compacting_is_told_of_too() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.grok(&parent, "COMPACT it");
        let out = w.tools.await_turn(&parent, &w.row(&id), Duration::from_secs(20)).expect("wait");
        assert_eq!((out["status"].clone(), out["compactions"].clone()), (json!("running"), json!(3)), "{out}");
        w.settle(&id);
        let said = w.blocks(&id).iter().filter(|block| block.text == crate::prompt_state::COMPACTED).count();
        assert_eq!(said, 3, "its own subagent's is not the conversation's");
    }

    fn launches_of(log: &std::path::Path) -> Vec<Value> {
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line.get("argv").is_some())
            .map(|line| line["argv"].clone())
            .collect()
    }

    /// Grok takes nothing into a running turn: a steer is queued, says so,
    /// and is the next turn. Crew never sends a second prompt mid-turn.
    #[test]
    fn a_grok_steer_is_queued_for_the_next_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.grok(&parent, "SLEEP 2");
        until_tool(&w, &parent, &id);
        let steer = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steer["delivery"], "queued", "{steer}");
        assert!(steer["note"].as_str().unwrap().contains("grok cannot take a message"), "{steer}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: SLEEP 2");
        let next = w.wait(&parent, &id, json!({}));
        assert_eq!(next["sessions"][0]["result"], "report: and this", "{next}");
        assert_eq!(sent(&log, "session/prompt").len(), 2);
        assert_eq!(launches_of(&log).len(), 1, "both prompts ran on the one process");
    }

    /// opencode's server reads the folder again for a server the user adds to
    /// its `opencode.json`, before the next message and with no line in the
    /// transcript; the config as it was asks nothing.
    #[test]
    fn an_opencode_session_reloads_its_folder_for_a_server_added_to_its_config() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        // The fake logs every request it takes in a file of its own.
        let reloads = |w: &World| {
            let logs = std::fs::read_dir(&w.dir).unwrap().flatten().map(|entry| entry.path()).filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("fake-opencode-") && name.ends_with(".log"))
            });
            logs.flat_map(|log| std::fs::read_to_string(log).unwrap_or_default().lines().map(str::to_string).collect::<Vec<_>>())
                .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
                .filter(|line| line["path"] == "/api/location/reload")
                .count()
        };
        w.type_to(&mine, "one", None, None);
        w.settle(&mine.id);
        let before = w.blocks(&mine.id).len();
        assert_eq!(reloads(&w), 0);

        let file = w.dir.join("opencode.json");
        std::fs::write(&file, r#"{"mcp": {"probe": {"type": "local", "command": ["python3", "probe.py"]}}}"#).expect("config");
        w.type_to(&mine, "two", None, None);
        w.settle(&mine.id);
        assert_eq!(reloads(&w), 1);
        let notes: Vec<_> = w
            .blocks(&mine.id)
            .into_iter()
            .skip(before)
            .filter(|block| block.role == BlockRole::System && block.text != "Turn ended")
            .collect();
        assert!(notes.is_empty(), "{notes:?}");

        w.type_to(&mine, "three", None, None);
        w.settle(&mine.id);
        assert_eq!(reloads(&w), 1, "it took: nothing moved since");
        let _ = std::fs::remove_file(&file);
    }

    /// The shared server is what reads opencode's config, so what it last read
    /// is kept for the run and the folder: once one session has had it read,
    /// the others do not repeat it; a session that opens after a change finds
    /// the server stale and has it read; and while another session has a turn
    /// running the reload waits for the next message.
    #[test]
    fn opencode_reads_a_changed_config_once_for_the_folder_and_not_under_a_running_turn() {
        let w = world();
        let model = "opencode/nemotron-3.5-lightning-free";
        let reloads = |w: &World| {
            let logs = std::fs::read_dir(&w.dir).unwrap().flatten().map(|entry| entry.path()).filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("fake-opencode-") && name.ends_with(".log"))
            });
            logs.flat_map(|log| std::fs::read_to_string(log).unwrap_or_default().lines().map(str::to_string).collect::<Vec<_>>())
                .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
                .filter(|line| line["path"] == "/api/location/reload")
                .count()
        };
        let file = w.dir.join("opencode.json");
        let write = |n: u32| {
            std::fs::write(&file, format!(r#"{{"mcp": {{"probe{n}": {{"type": "local", "command": ["x"]}}}}}}"#)).expect("config")
        };
        let (a, b) = (w.user_session("opencode", model, "full"), w.user_session("opencode", model, "full"));
        for session in [&a, &b] {
            w.type_to(session, "one", None, None);
            w.settle(&session.id);
        }
        assert_eq!(reloads(&w), 0);

        // One read serves both.
        write(1);
        w.type_to(&a, "two", None, None);
        w.settle(&a.id);
        assert_eq!(reloads(&w), 1);
        w.type_to(&b, "two", None, None);
        w.settle(&b.id);
        assert_eq!(reloads(&w), 1, "the server read it already");

        // A session opened after the next change finds the server stale.
        write(2);
        let c = w.user_session("opencode", model, "full");
        w.type_to(&c, "one", None, None);
        w.settle(&c.id);
        assert_eq!(reloads(&w), 2);

        // Not while another session has a turn running.
        w.type_to(&a, "SLEEP 1.5", None, None);
        std::thread::sleep(Duration::from_millis(300));
        write(3);
        w.type_to(&b, "three", None, None);
        w.settle(&b.id);
        assert_eq!(reloads(&w), 2, "a turn was running");
        w.settle(&a.id);
        w.type_to(&b, "four", None, None);
        w.settle(&b.id);
        assert_eq!(reloads(&w), 3, "the next message reads it");
        let _ = std::fs::remove_file(&file);
    }

    /// Grok has no request that reads its servers again: one the user adds to
    /// the folder's `.grok/config.toml` is there when the session is opened
    /// again on its conversation, which the next message does; the config as it
    /// was, or one with no server in it that is new, keeps the process.
    #[test]
    fn a_grok_session_is_opened_again_for_a_server_added_to_its_config() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.grok(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(launches_of(&log).len(), 1);

        let config = w.dir.join(".grok");
        std::fs::create_dir_all(&config).expect("folder");
        std::fs::write(config.join("config.toml"), "model = \"grok-4.5\"\n").expect("config");
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: two");
        w.settle(&id);
        assert_eq!(launches_of(&log).len(), 1, "no server in it: the process is kept");

        std::fs::write(config.join("config.toml"), "[mcp_servers.probe]\ncommand = \"python3\"\n").expect("config");
        w.call(&parent, "send_message", json!({ "to": id, "text": "three" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: three");
        w.settle(&id);
        assert_eq!(launches_of(&log).len(), 2, "the session is opened again to read it");
        assert_eq!(sent(&log, "session/load").len(), 1, "on the same conversation");

        w.call(&parent, "send_message", json!({ "to": id, "text": "four" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(launches_of(&log).len(), 2, "it took: nothing moved since");
        let _ = std::fs::remove_dir_all(&config);
    }

    /// A monitor grok left running is what a session opened again would end:
    /// a config change waits for it, and the process is kept.
    #[test]
    fn a_grok_session_with_a_monitor_running_is_not_opened_again_for_a_config_change() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.grok(&parent, "MONITOR KEEP");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let config = w.dir.join(".grok");
        std::fs::create_dir_all(&config).expect("folder");
        std::fs::write(config.join("config.toml"), "[mcp_servers.probe]\ncommand = \"python3\"\n").expect("config");
        w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        assert_eq!(sent(&log, "session/prompt").len(), 2, "the second message ran");
        assert_eq!(launches_of(&log).len(), 1, "the monitor would have gone with the process");
        let _ = std::fs::remove_dir_all(&config);
    }

    /// Claude carries on by itself when a command it backgrounded ends, with
    /// a second result. The child's report is what it says then.
    #[test]
    fn a_claude_session_turn_waits_for_what_it_left_running_in_the_background() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "BACKGROUND 0.5" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: BACKGROUND 0.5 + the background command finished", "{out}");
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        assert_eq!(w.blocks(&id).iter().filter(|block| block.text == "Turn ended").count(), 1, "{read}");
    }

    /// Until the session's tray lists `count` commands, and that list.
    fn until_background(
        w: &World,
        id: &str,
        check: impl Fn(&crew_protocol::BackgroundList) -> bool,
    ) -> crew_protocol::BackgroundList {
        for _ in 0..400 {
            let list = w.turns.background_list(id);
            if check(&list) {
                return list;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the tray never got there: {:?}", w.turns.background_list(id));
    }

    /// What the call of a subagent shows as its steps, in the transcript.
    fn agent_steps(w: &World, id: &str) -> Vec<(BlockRole, String)> {
        use crew_protocol::ToolDetail;
        let (blocks, _) = w.turns.transcripts().since(id, 0);
        let call =
            blocks.iter().filter_map(|block| block.tool.as_ref()).find(|tool| tool.name == "Agent").expect("the Agent call");
        let Some(ToolDetail::Agent { steps: Some(steps), .. }) = &call.detail else {
            panic!("the Agent call has no steps: {call:?}");
        };
        steps.iter().map(|step| (step.role.clone(), step.text.clone())).collect()
    }

    /// A child's subagent in the background: listed as it works with the
    /// tokens, step and model Claude reports for it, its words among the
    /// steps of its call (`forwardSubagentText`), stopped from the panel with
    /// `stop_task`.
    #[test]
    fn a_claude_childs_background_subagent_is_listed_with_its_tokens_and_stopped_from_the_panel() {
        use crew_protocol::{BackgroundKind, BackgroundState};
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "AGENT 30" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let list = until_background(&w, &id, |list| list.waiting);
        let row = &list.commands[0];
        assert_eq!((row.id.as_str(), row.command.as_str()), ("ag1", "Explore the repo"));
        assert_eq!((row.kind, row.state, row.foreground), (BackgroundKind::Subagent, BackgroundState::Running, None));
        assert_eq!((row.stoppable, row.tokens, row.activity.as_deref()), (Some(true), Some(7812), Some("Reading README.md")));
        assert_eq!((row.model.as_deref(), row.window), (Some("fake"), Some(200_000)));
        assert_eq!(row.tool_call_id.as_deref(), Some("toolu_ag1"));
        let steps = agent_steps(&w, &id);
        assert!(steps.contains(&(BlockRole::Assistant, "Looking at README.md".to_string())), "{steps:?}");

        w.turns.background_stop(&id, "ag1").expect("stop");
        let row = w.turns.background_list(&id).commands.into_iter().next().expect("row");
        assert_eq!((row.state, row.activity), (BackgroundState::Stopped, None));
        assert_eq!(row.tokens, Some(7812), "what it had used stays");
        let control = std::fs::read_to_string(w.dir.join("claude-control.log")).unwrap();
        assert!(control.contains("stop_task ag1\n"), "{control}");
        wait_ended(&w, &parent, &id);
    }

    /// A subagent the turn waits on is on the board too, and `stop_task` takes
    /// it the same way (measured on 2.1.295). One that completes says what it
    /// used in all, from the notification and the answer to its call.
    #[test]
    fn a_claude_childs_foreground_subagent_is_listed_stopped_or_left_to_complete() {
        use crew_protocol::BackgroundState;
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "AGENTFG 30" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let list = until_background(&w, &id, |list| list.commands.first().is_some_and(|row| row.tokens.is_some()));
        let row = &list.commands[0];
        assert_eq!(
            (row.state, row.foreground, row.stoppable, row.stop_note.as_deref()),
            (BackgroundState::Running, Some(true), Some(true), None)
        );
        assert!(!list.waiting, "the turn is not held on it: it is running");
        w.turns.background_stop(&id, "ag1").expect("stop");
        let out = wait_ended(&w, &parent, &id);
        assert_eq!(out["sessions"][0]["result"], "report: AGENTFG 30", "{out}");
        let row = &w.turns.background_list(&id).commands[0];
        assert_eq!((row.state, row.stop_note.as_deref()), (BackgroundState::Stopped, None));
        let control = std::fs::read_to_string(w.dir.join("claude-control.log")).unwrap();
        assert!(control.contains("stop_task ag1\n"), "{control}");

        w.settle(&id);
        w.call(&parent, "send_message", json!({ "to": id, "text": "AGENTFG 0.3" })).expect("send");
        w.wait(&parent, &id, json!({}));
        let list = w.turns.background_list(&id);
        let row = list.commands.iter().find(|row| row.id == "ag2").expect("the second subagent");
        assert_eq!((row.state, row.tokens, row.model.as_deref()), (BackgroundState::Completed, Some(8382), Some("fake")));
        assert_eq!((row.activity.as_deref(), row.foreground), (None, Some(true)));
    }

    /// A child's command in the background: listed while it runs, its
    /// output read from Claude, stopped from the tray, and kept, ended, once
    /// the turn is over; the next turn still lists it.
    #[test]
    fn a_claude_childs_background_command_is_listed_read_and_stopped() {
        use crew_protocol::{BackgroundKind, BackgroundState};
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "BACKGROUND 30" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let list = until_background(&w, &id, |list| list.waiting);
        assert!(list.live);
        let row = &list.commands[0];
        assert_eq!((row.id.as_str(), row.command.as_str()), ("bg1", "sleep 30"));
        assert_eq!((row.kind, row.state), (BackgroundKind::Shell, BackgroundState::Running));
        assert_eq!(row.tool_call_id.as_deref(), Some("toolu_bg"));
        assert_eq!(w.turns.background_output(&id, "bg1").expect("output").output, "tick\n");
        w.turns.background_stop(&id, "bg1").expect("stop");
        assert_eq!(w.turns.background_list(&id).commands[0].state, BackgroundState::Stopped);
        // A task stopped wakes nobody: the turn held on it ends on the result
        // it had, as the stop is answered.
        let out = wait_ended(&w, &parent, &id);
        assert_eq!(out["sessions"][0]["result"], "started it in the background", "{out}");
        // Nothing is left running, so the CLI is kept for the next turn: the
        // row stays, ended, and its output is the last read.
        w.settle(&id);
        let after = until_background(&w, &id, |list| !list.waiting);
        assert!(after.live);
        assert_eq!(after.commands[0].state, BackgroundState::Stopped);
        assert_eq!(w.turns.background_output(&id, "bg1").expect("kept").output, "tick\n");
        assert!(w.turns.background_stop(&id, "bg1").is_ok(), "an ended command needs no stop");
        let control = std::fs::read_to_string(w.dir.join("claude-control.log")).unwrap();
        assert!(control.contains("get_task_output bg1\nstop_task bg1\n"), "{control}");
        // The next turn still lists it.
        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        w.wait(&parent, &id, json!({}));
        let next = w.turns.background_list(&id);
        assert_eq!(next.commands.len(), 1, "{next:?}");
        assert_eq!(next.commands[0].state, BackgroundState::Stopped);
    }

    /// The board is the session's, not the turn's: a task of turn one is
    /// listed in turn two on the process the first turn left up, with how it
    /// ended, and no process was launched for it.
    #[test]
    fn a_task_from_turn_one_is_still_listed_in_turn_two_on_the_kept_process() {
        use crew_protocol::BackgroundState;
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "BACKGROUND 0.5" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let log = w.dir.join("claude-launch.log");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: BACKGROUND 0.5 + the background command finished", "{out}");
        w.settle(&id);
        let one = until_background(&w, &id, |list| {
            !list.waiting && list.commands.iter().all(|row| row.state != BackgroundState::Running)
        });
        assert_eq!((one.commands.len(), one.commands[0].state), (1, BackgroundState::Completed));
        assert!(w.turns.idle_since(&id).is_some(), "the process was not kept");

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        let two = w.turns.background_list(&id);
        assert!(two.live);
        assert_eq!(two.commands, one.commands, "turn two changed what turn one left");
        assert_eq!(launched(&log).len(), 1, "a second process was launched");
    }

    /// A process that dies under work it still ran (here, killed from
    /// outside) takes that work with it: the entries stop, saying so, and stay
    /// listed. The turn that waited on it carries on, on a new process.
    #[test]
    fn a_claude_process_that_dies_with_work_running_stops_its_entries() {
        use crew_protocol::BackgroundState;
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "BACKGROUND 60" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        let log = w.dir.join("claude-launch.log");
        let list = until_background(&w, &id, |list| list.waiting);
        assert_eq!(list.commands[0].state, BackgroundState::Running);

        let pid = launched(&log)[0]["pid"].as_u64().expect("pid").to_string();
        std::process::Command::new("kill").args(["-9", pid.as_str()]).status().expect("kill");
        let after = until_background(&w, &id, |list| list.commands[0].state != BackgroundState::Running);
        let row = &after.commands[0];
        assert_eq!((row.state, row.stop_note.as_deref()), (BackgroundState::Stopped, Some("its CLI exited")));
        assert!(row.ended_at.is_some());
        let out = wait_ended(&w, &parent, &id);
        assert!(out["sessions"][0]["result"].as_str().is_some_and(|said| said.contains("Your process stopped")), "{out}");
        assert_eq!(launched(&log).len(), 2);
        assert_eq!(w.turns.background_list(&id).commands[0].state, BackgroundState::Stopped, "the new process revived it");
    }

    /// Clearing from the window: the finished entries go, a running one stays,
    /// and the list the window hears is the cleared one.
    #[test]
    fn clearing_a_sessions_background_entries_leaves_what_runs() {
        use crew_protocol::BackgroundState;
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let heard = Arc::new(Mutex::new(Vec::new()));
        let into = heard.clone();
        w.turns.background().set_listener(Arc::new(move |list| into.lock().unwrap().push(list)));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "BACKGROUND 30" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        until_background(&w, &id, |list| list.waiting);
        w.turns.background_clear(&id, None, &[]);
        assert_eq!(w.turns.background_list(&id).commands[0].state, BackgroundState::Running, "a running entry was cleared");
        w.turns.background_stop(&id, "bg1").expect("stop");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        w.turns.background_clear(&id, Some(&["other".to_string()]), &[]);
        assert_eq!(w.turns.background_list(&id).commands.len(), 1, "an id it does not know cleared something");
        w.turns.background_clear(&id, Some(&["bg1".to_string()]), &[]);
        assert!(w.turns.background_list(&id).commands.is_empty());
        let heard = heard.lock().unwrap();
        let last = heard.iter().rev().find(|list| list.session_id == id).expect("a push");
        assert!(last.commands.is_empty(), "the window was told of the clear: {last:?}");
    }

    /// Esc on a child whose result is held on its background work stops the
    /// turn only: there is no turn in the CLI to interrupt, nothing is told
    /// to stop, and the work runs on in the process the child keeps.
    #[test]
    fn stopping_a_claude_child_held_on_background_work_ends_its_turn_and_spares_the_work() {
        use crew_protocol::BackgroundState;
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "BACKGROUND 30");
        until_background(&w, &id, |list| list.waiting);
        w.turns.stop(&id).expect("stop");
        assert_eq!(wait_ended(&w, &parent, &id)["sessions"][0]["outcome"], "stopped");
        w.settle(&id);
        assert!(w.claude_control().is_empty(), "{:?}", w.claude_control());
        let list = w.turns.background_list(&id);
        assert!(list.live, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running);
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()]);

        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
        assert_eq!(launched(&log).len(), 1);
        w.turns.release(&id);
    }

    /// The readings a session's context meter was told, in order.
    fn context_readings(applied: &crate::turns::Applied) -> Vec<crew_protocol::ContextReading> {
        applied
            .take()
            .into_iter()
            .filter_map(|event| match event {
                crew_protocol::HarnessEvent::ContextUpdated { used, window, auto_compact_at, stale, .. } => {
                    Some(crew_protocol::ContextReading { used, window, auto_compact_at, stale })
                }
                _ => None,
            })
            .collect()
    }

    /// Until the session's merged reading is the one wanted: the window comes
    /// in on a thread of its own, after the turn.
    fn until_context(w: &World, id: &str, want: crew_protocol::ContextReading) {
        for _ in 0..400 {
            if w.turns.context(id).as_ref() == Some(&want) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the meter never read {want:?}: {:?}", w.turns.context(id));
    }

    /// Claude's context meter: `used` is what each request of the main agent
    /// filled (input, cache and output), once per message, and the window and
    /// auto-compact point are what `get_context_usage` says. A subagent's
    /// frame and a message said twice move nothing, and none of it is saved
    /// in the transcript.
    #[test]
    fn a_claude_childs_context_is_read_once_per_request_and_never_saved() {
        use crew_protocol::ContextReading;
        let w = world();
        let applied = w.turns.test_capture();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "SUBAGENT TWICE" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let full = ContextReading { used: 1115, window: Some(200_000), auto_compact_at: Some(160_000), stale: None };
        until_context(&w, &id, full.clone());
        let heard = context_readings(&applied);
        // 1234 is the CLI's own count, which seeds the meter before the first
        // answer; 91115 and 51015 are the subagent's frame and the repeat.
        assert!(!heard.is_empty() && heard.iter().all(|reading| [1234, 1115].contains(&reading.used)), "{heard:?}");
        assert_eq!(heard.last(), Some(&full), "{heard:?}");
        assert!(heard.iter().filter(|reading| reading.used == 1115).count() <= 2, "{heard:?}");
        // A reading without a window kept the window; the next turn's request
        // fills more of it and the same window stays.
        w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        until_context(&w, &id, full);
        // The transcript holds the conversation and no meter.
        w.turns.transcripts().flush(&id);
        let stored = w.turns.store().with(|conn| crate::messages::all(conn, &id)).expect("read back");
        let live = w.turns.transcripts().since(&id, 0).0;
        assert_eq!(stored.len(), live.len());
        assert!(!serde_json::to_string(&stored).unwrap().contains("context"), "{stored:?}");
    }

    /// Codex's meter reads what the newest response held (`last`), never the
    /// thread's running `total`, over the model's window; a reading that names
    /// no window keeps the one before.
    #[test]
    fn a_codex_childs_context_is_the_last_response_not_the_thread_total() {
        use crew_protocol::ContextReading;
        let w = world();
        let applied = w.turns.test_capture();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "TOKENS", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let heard = context_readings(&applied);
        assert_eq!(
            heard,
            vec![
                ContextReading { used: 5000, window: Some(258_400), auto_compact_at: None, stale: None },
                ContextReading { used: 6000, window: Some(258_400), auto_compact_at: None, stale: None },
            ],
        );
        assert_eq!(w.turns.context(&id), heard.last().cloned());
    }

    /// A Codex command that outlives its call is a background terminal: the
    /// tray lists it from `thread/backgroundTerminals/list`, its output from
    /// the deltas, and Stop terminates it.
    #[test]
    fn a_codex_background_terminal_is_listed_read_and_terminated() {
        use crew_protocol::BackgroundState;
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "BGTERM 30", None);
        let list = until_background(&w, &id, |list| !list.commands.is_empty());
        let row = &list.commands[0];
        assert_eq!((row.id.as_str(), row.command.as_str(), row.state), ("exec-bg", "sleep 30", BackgroundState::Running));
        assert_eq!(w.turns.background_output(&id, "exec-bg").expect("output").output, "tick\n");
        w.turns.background_stop(&id, "exec-bg").expect("stop");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: BGTERM 30 + terminal terminated", "{out}");
        let after = until_background(&w, &id, |list| list.commands[0].state == BackgroundState::Stopped);
        assert_eq!((after.commands[0].state, after.commands[0].exit_code), (BackgroundState::Stopped, Some(143)));
        // The child's process is kept for its next turn, and the tray with it;
        // the tray closes when the process is let go.
        w.settle(&id);
        assert!(w.turns.background_list(&id).live);
        w.turns.release(&id);
        assert!(!w.turns.background_list(&id).live);
        let sent = std::fs::read_to_string(log).unwrap();
        assert!(
            sent.contains(r#""method": "thread/backgroundTerminals/terminate", "params": {"processId": "4242", "threadId""#),
            "{sent}"
        );
    }

    /// A child whose turn ended with nothing pinning it is let go once it has
    /// been idle long enough: its process is killed, and the next message
    /// launches another that resumes the conversation.
    #[test]
    fn an_idle_claude_child_is_released_and_the_next_message_resumes_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "remember 4817");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.expect("bound");
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![id.clone()]);
        assert!(w.turns.test_agents().running().is_empty());
        assert!(w.turns.idle_since(&id).is_none());

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(bound));
    }

    /// The Codex counterpart: the released app server is launched again, and
    /// the next message resumes the thread it had.
    #[test]
    fn an_idle_codex_child_is_released_and_the_next_message_resumes_its_thread() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.codex(&parent, "remember 4817", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.expect("bound");
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![id.clone()]);
        assert!(w.turns.test_agents().running().is_empty());

        let more = w.call(&parent, "send_message", json!({ "to": id, "text": "what number?" })).expect("send");
        assert_eq!(more["delivery"], "started", "{more}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: what number?");
        assert_eq!(launched(&log).len(), 2);
        let resumed = sent(&log, "thread/resume");
        assert_eq!(resumed.len(), 1, "{resumed:?}");
        assert_eq!(resumed[0]["threadId"], json!(bound));
    }

    /// A background terminal still running pins its child's process: the idle
    /// release leaves it up, and only the pin cap lets it go.
    #[test]
    fn a_child_with_a_background_terminal_running_is_released_only_past_the_pin_cap() {
        use crew_protocol::BackgroundState;
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&parent, "BGKEEP 30", None);
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let list = until_background(&w, &id, |list| !list.commands.is_empty());
        assert_eq!(list.commands[0].state, BackgroundState::Running);
        std::thread::sleep(Duration::from_millis(5));

        assert!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)).is_empty());
        assert_eq!(w.turns.test_agents().running(), vec![id.clone()]);
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_millis(1)), vec![id.clone()]);
        assert!(w.turns.test_agents().running().is_empty());
        assert!(!w.turns.background_list(&id).live, "its tray is still open");
    }

    /// Esc on an idle Claude child stops nothing: its process and its tray
    /// stay, with whatever runs in the background. `stop_session` ends the
    /// child, and closes the tray with its process.
    #[test]
    fn stopping_an_idle_child_from_the_window_keeps_its_tray_and_stop_session_closes_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (kept, _) = w.claude(&parent, "one");
        w.wait(&parent, &kept, json!({}));
        w.settle(&kept);
        assert!(w.turns.background_list(&kept).live, "the kept process's tray is closed");
        w.turns.stop(&kept).expect("stop");
        assert_eq!(w.turns.test_agents().running(), vec![kept.clone()], "the idle process went with the stop");
        assert!(w.turns.background_list(&kept).live, "its tray was closed");
        w.turns.release(&kept);

        let (exited, _) = w.claude(&parent, "two");
        w.wait(&parent, &exited, json!({}));
        w.settle(&exited);
        w.call(&parent, "stop_session", json!({ "session": exited })).expect("stop");
        assert!(!w.turns.background_list(&exited).live, "its tray is still open");
    }

    /// A turn's CLI is installed on the turn's own thread. A message that
    /// arrived before that used to start a second turn on the same session.
    #[test]
    fn a_second_turn_cannot_start_before_the_first_has_its_cli() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "SLEEP 1");
        let again = w.turns.start(TurnStart {
            session_id: id.clone(),
            cwd: String::new(),
            text: "at once".into(),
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
        });
        assert!(again.is_err_and(|e| e.contains("already running")));
        w.wait(&parent, &id, json!({}));
        assert_eq!(w.launches().len(), 1, "two turns ran at once");
    }

    #[test]
    fn a_crash_mid_turn_is_an_error_the_wait_returns() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "CRASH");
        let out = w.wait(&parent, &id, json!({}));
        let event = &out["sessions"][0];
        assert_eq!(event["event"], "error", "{out}");
        assert_eq!(event["status"], "error");
        assert!(event["outcome"].as_str().unwrap().contains("opencode"), "{event}");
        // The conversation is still there: the next message tries again in it.
        let sent = w.call(&parent, "send_message", json!({ "to": id, "text": "again" })).expect("send");
        assert_eq!(sent["delivery"], "started");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: again");
    }

    #[test]
    fn stopping_mid_turn_exits_and_keeps_the_transcript() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "SLEEP 30");
        std::thread::sleep(Duration::from_millis(400));
        let stopped = w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        assert_eq!(stopped["status"], "exited", "{stopped}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["event"], "exited", "{out}");
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        assert!(text.contains("SLEEP 30") && text.contains("Stopped by shell"), "{text}");
        let resumed = w.call(&parent, "send_message", json!({ "to": id, "text": "more" })).expect("send");
        assert_eq!(resumed["delivery"], "resumed", "{resumed}");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: more");
        assert_eq!(w.settle(&id).status, "idle");
    }

    #[test]
    fn stopping_an_idle_session_exits_it_too() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "one");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        let stopped = w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        assert_eq!(stopped["status"], "exited");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["event"], "exited", "{out}");
    }

    #[test]
    fn read_session_reads_from_a_cursor_like_read_logs() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "first job");
        let first = w.wait(&parent, &id, json!({}));
        let cursor = first["cursors"][&id].as_i64().unwrap();
        w.settle(&id);
        let all = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        assert_eq!(all["cursor"], cursor);
        assert_eq!(all["more"], false);
        assert!(all["text"].as_str().unwrap().starts_with("#1 [shell "), "{all}");
        w.call(&parent, "send_message", json!({ "to": id, "text": "second job" })).expect("send");
        w.wait(&parent, &id, json!({}));
        let new = w.call(&parent, "read_session", json!({ "session": id, "since": cursor })).expect("read");
        let text = new["text"].as_str().unwrap();
        assert!(text.contains("second job") && !text.contains("first job"), "{text}");
        assert!(text.starts_with(&format!("#{} ", cursor + 1)), "{text}");
        // A small budget stops early and says there is more.
        let page = w.call(&parent, "read_session", json!({ "session": id, "since": 0, "max_bytes": 10 })).expect("read");
        assert_eq!(page["cursor"], 1);
        assert_eq!(page["more"], true);
    }

    /// A bot's conversation, written straight into its transcript: a tool
    /// call between every pair of messages, as a real turn has.
    fn conversation(w: &World, bot: &Caller, lines: &[&str]) -> String {
        conversation_in(w, bot.session_id().unwrap(), lines)
    }

    fn conversation_in(w: &World, id: &str, lines: &[&str]) -> String {
        let id = id.to_string();
        let id = id.as_str();
        let transcripts = w.turns.transcripts();
        for (n, line) in lines.iter().enumerate() {
            match n % 2 {
                0 => transcripts.append_user(&id, line, false, None, None),
                _ => {
                    transcripts.apply(
                        &id,
                        crew_protocol::HarnessEvent::ToolStarted {
                            call_id: format!("c{n}"),
                            name: "browser_navigate".into(),
                            title: format!("navigate {n}"),
                            detail: None,
                        },
                    );
                    transcripts.apply(
                        &id,
                        crew_protocol::HarnessEvent::ToolUpdated {
                            call_id: format!("c{n}"),
                            title: None,
                            status: Some(ToolStatus::Completed),
                            detail: None,
                        },
                    );
                    transcripts.apply(&id, crew_protocol::HarnessEvent::MessageDelta { text: line.to_string() });
                    transcripts.apply(&id, crew_protocol::HarnessEvent::MessageCompleted {});
                }
            }
        }
        transcripts.flush(id);
        id.to_string()
    }

    /// The search answers where each hit is, by the number its line reads
    /// as, and the best one with its neighbours; around scrolls from there.
    #[test]
    fn read_session_finds_a_message_and_reads_around_it() {
        let w = world();
        let bot = w.session("bot", "Home", "full");
        let id = conversation(
            &w,
            &bot,
            &["busca la silla", "La encontré.", "el id del item es 7731942", "Guardado.", "y el precio?", "Son 40 dólares."],
        );
        let found = w.call(&bot, "read_session", json!({ "query": "7731942" })).expect("search");
        let hits = found["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 1, "{found}");
        let at = hits[0]["at"].as_i64().unwrap();
        // Short, so whole; and its number is the one read_session prints.
        assert_eq!(hits[0]["text"], "el id del item es 7731942", "{found}");
        assert_eq!(hits[0]["role"], "user");
        let tail = w.call(&bot, "read_session", json!({ "session": id })).expect("tail");
        assert!(tail["text"].as_str().unwrap().contains(&format!("#{at} [user] el id del item es 7731942")), "{tail}");
        let top = found["top"]["text"].as_str().unwrap();
        assert!(top.contains("La encontré.") && top.contains("Guardado."), "the neighbours: {found}");

        let around = w.call(&bot, "read_session", json!({ "around": at, "window": 1 })).expect("around");
        let text = around["text"].as_str().unwrap();
        assert_eq!(text.lines().count(), 3, "{around}");
        assert!(text.starts_with(&format!("#{} ", at - 1)) && text.contains("7731942"), "{around}");
        assert_eq!(around["start"], at - 2);
        assert_eq!(around["cursor"], at + 1);
        // Filtered to lines that all come after the block asked for, and over
        // budget: the farthest goes first, and the nearest stays.
        let after = json!({ "around": 1, "window": 5, "roles": ["assistant"], "max_bytes": 10 });
        let after = w.call(&bot, "read_session", after).expect("around, filtered");
        assert_eq!(after["text"], "#3 [assistant] La encontré.", "{after}");
        let gone = w.call(&bot, "read_session", json!({ "around": 999 }));
        assert!(gone.is_err_and(|e| e.contains("no block #999")));
    }

    /// A routine's run has no chat of its own but can read the bot's: `read_session` with no session is the
    /// bot's own, searched or read around, as from the chat. And it says nothing to the user before its
    /// last message: that is how a run that finds nothing leaves the chat quiet.
    #[test]
    fn a_routine_run_reads_its_bots_chat_and_does_not_write_to_the_user_early() {
        let w = world();
        let bot = w.session("bot", "Home", "full");
        let id = conversation(&w, &bot, &["busca la silla", "La encontré.", "el id del item es 7731942", "Guardado."]);
        let Caller::Bot(session) = &bot else { panic!("a bot") };
        let run = Caller::Routine { bot: session.clone(), routine_id: "r1".into() };

        let found = w.call(&run, "read_session", json!({ "query": "7731942" })).expect("search");
        assert_eq!(found["hits"].as_array().unwrap().len(), 1, "{found}");
        let tail = w.call(&run, "read_session", json!({ "session": id })).expect("tail");
        assert!(tail["text"].as_str().unwrap().contains("[user] el id del item es 7731942"), "{tail}");
        let around = w.call(&run, "read_session", json!({ "around": 3, "window": 1 })).expect("around");
        assert!(around["text"].as_str().unwrap().contains("7731942"), "{around}");

        let said = w.call(&run, "send_message", json!({ "to": "user", "text": "On it" })).unwrap_err();
        assert!(said.contains("last message"), "{said}");
        assert!(
            w.turns.transcripts().read(&id, |blocks| blocks.iter().all(|block| block.sent != Some(true))),
            "a run wrote to the chat before it ended"
        );
    }

    /// A bot's `NO_REPLY` is stored hidden and is not read: the line is skipped and the numbering
    /// keeps its place, as it does for a quiet note.
    #[test]
    fn read_session_skips_a_quiet_reply_and_keeps_the_numbering() {
        let w = world();
        let reader = w.session("bot", "Reader", "full");
        let bot = w.session("bot", "Home", "full");
        let id = conversation(&w, &bot, &["hola", "Hola.", "algo nuevo?"]);
        let transcripts = w.turns.transcripts();
        transcripts.apply(&id, crew_protocol::HarnessEvent::MessageDelta { text: "NO_REPLY".into() });
        transcripts.apply(&id, crew_protocol::HarnessEvent::TurnCompleted { usage: None });
        transcripts.apply(&id, crew_protocol::HarnessEvent::ReplyQuiet {});
        transcripts.append_user(&id, "y ahora?", false, None, None);
        transcripts.flush(&id);
        let read = w.call(&reader, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        assert!(!text.contains("NO_REPLY"), "{text}");
        assert!(text.contains("[assistant] Hola.") && text.contains("[user] algo nuevo?"), "{text}");
        let numbers: Vec<usize> =
            text.lines().filter_map(|line| line.strip_prefix('#')?.split(' ').next()?.parse().ok()).collect();
        assert_eq!(numbers, [1, 2, 3, 4, 6], "the hidden reply (#5) kept its number: {text}");
        let found = w.call(&reader, "read_session", json!({ "query": "NO_REPLY", "session": id })).expect("search");
        assert!(found["hits"].as_array().unwrap().is_empty(), "{found}");
    }

    /// A bot's `send_message` to the user is an assistant message in its own chat at once, marked
    /// as sent, and it reads in its history like a reply. It is no letter, no turn starts, and the
    /// turn's quiet marker after it hides only the marker.
    #[test]
    fn a_bot_writes_to_the_user_mid_turn() {
        let w = world();
        let bot = w.session("bot", "Home", "ask");
        let id = bot.session_id().expect("id").to_string();
        let transcripts = w.turns.transcripts();
        transcripts.append_user(&id, "cuenta los archivos", false, None, None);
        transcripts.apply(&id, crew_protocol::HarnessEvent::MessageDelta { text: "Voy a contar".into() });
        let sent = w
            .call(&bot, "send_message", json!({ "to": "user", "text": "Contando los archivos.\n---\nTe aviso." }))
            .expect("send");
        assert_eq!(sent["delivery"], "sent", "{sent}");
        assert!(sent.get("letter_id").is_none(), "a message, not a letter: {sent}");
        let said = transcripts.read(&id, |blocks| blocks.to_vec());
        let last = said.last().expect("a block");
        assert_eq!(last.role, crew_protocol::BlockRole::Assistant);
        assert_eq!(last.sent, Some(true));
        assert_eq!(last.text, "Contando los archivos.\n---\nTe aviso.");
        assert_eq!(said[1].streaming, Some(false), "what it had half-said is whole");
        assert!(crate::mailbox::waiting(w.turns.store(), &id).expect("box").is_empty(), "no letter");

        transcripts.apply(&id, crew_protocol::HarnessEvent::MessageDelta { text: "NO_REPLY".into() });
        transcripts.apply(&id, crew_protocol::HarnessEvent::TurnCompleted { usage: None });
        transcripts.apply(&id, crew_protocol::HarnessEvent::ReplyQuiet {});
        transcripts.flush(&id);
        let blocks = transcripts.read(&id, |blocks| blocks.to_vec());
        let sent_block = blocks.iter().find(|block| block.sent == Some(true)).expect("sent");
        assert_ne!(sent_block.hidden, Some(true), "the message stays");
        assert_eq!(blocks.last().unwrap().hidden, Some(true), "the marker goes");

        let reader = w.session("bot", "Reader", "ask");
        let read = w.call(&reader, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        assert!(text.contains("[assistant] Contando los archivos.\n\nTe aviso."), "in its history: {text}");
        assert!(!text.contains("NO_REPLY"), "{text}");
    }

    /// Choices travel on the message to the user, trimmed, and the answer tells the bot to end its turn. They are
    /// for the user only, two to five of them, each with a label of its own.
    #[test]
    fn a_bot_offers_the_user_choices_under_a_message() {
        let w = world();
        let bot = w.session("bot", "Home", "full");
        let id = bot.session_id().expect("id").to_string();
        let say = |options: Value| w.call(&bot, "send_message", json!({ "to": "user", "text": "Where to?", "options": options }));

        let sent = say(json!([" Mail ", { "label": "Budget", "description": " The week's spending " }])).expect("send");
        assert!(sent["note"].as_str().unwrap().contains("with the choices under it"), "{sent}");
        let block = w.turns.transcripts().read(&id, |blocks| blocks.last().expect("a block").clone());
        assert_eq!(block.sent, Some(true));
        let choices = block.choices.expect("choices");
        assert_eq!(choices[0].label, "Mail");
        assert_eq!(choices[1].description.as_deref(), Some("The week's spending"));

        for (bad, says) in [
            (json!(["one"]), "options takes 2 to 5"),
            (json!(["a", "b", "c", "d", "e", "f"]), "options takes 2 to 5"),
            (json!(["Same", "same"]), "different labels"),
            (json!(["a", "   "]), "label of 1 to 60"),
            (json!(["a", "x".repeat(61)]), "label of 1 to 60"),
            (json!(["a", { "label": "b", "description": "x".repeat(121) }]), "at most 120"),
            (json!("a, b"), "options is a list"),
        ] {
            let refused = say(bad.clone()).expect_err("refused");
            assert!(refused.contains(says), "{bad}: {refused}");
        }
        assert_eq!(w.turns.transcripts().len(&id), 1, "nothing refused was written");

        let other = w.session("bot", "Reader", "full");
        let to = other.session_id().expect("id").to_string();
        let refused = w.call(&bot, "send_message", json!({ "to": to, "text": "hi", "options": ["a", "b"] })).expect_err("a bot");
        assert!(refused.contains("options are for the user"), "{refused}");
        let terminal = w.session("terminal", "Shell", "full");
        let refused = w.call(&terminal, "send_message", json!({ "to": "user", "text": "hi", "options": ["a", "b"] }));
        assert!(refused.expect_err("not a bot").contains("Only a bot writes to the user"));
    }

    /// Only a bot writes to the user this way; and the marker is not a message.
    #[test]
    fn only_a_bot_may_send_to_the_user() {
        let w = world();
        let parent = w.session("bot", "Lead", "full");
        let child = w.start(&parent, "do it");
        let child = Caller::Child(w.row(&child));
        let refused = w.call(&child, "send_message", json!({ "to": "user", "text": "hi" })).expect_err("a subagent");
        assert!(refused.contains("Only a bot writes to the user"), "{refused}");
        let terminal = w.session("terminal", "Shell", "full");
        assert!(w.call(&terminal, "send_message", json!({ "to": "user", "text": "hi" })).is_err());
        assert!(w.call(&w.user(), "send_message", json!({ "to": "user", "text": "hi" })).is_err());
        let blocks = w.turns.transcripts().read(child.session_id().unwrap(), |blocks| blocks.to_vec());
        assert!(blocks.iter().all(|block| block.sent.is_none()), "nothing was written");

        let marker = w.call(&parent, "send_message", json!({ "to": "user", "text": "NO_REPLY" })).expect_err("the marker");
        assert!(marker.contains("NO_REPLY"), "{marker}");
        let empty = w.call(&parent, "send_message", json!({ "to": "user" })).expect_err("no text");
        assert!(empty.contains("text is required"), "{empty}");
        let deciding = w.call(&parent, "send_message", json!({ "to": "user", "text": "x", "decision": "allow" }));
        assert!(deciding.is_err());
    }

    /// A bot or a session of the user's sends the user files with `send_message`'s `files`: each is
    /// copied into Crew's keeping when it goes, so the chat opens it after the original is gone. One file that
    /// cannot go sends none, and says why.
    #[test]
    fn files_sent_to_the_user_are_kept_and_shown_with_the_message() {
        let w = world();
        let dir = crate::test_dir::root().join(format!("crew-sent-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let chart = dir.join("chart.png");
        std::fs::write(
            &chart,
            base64::Engine::decode(&base64::engine::general_purpose::STANDARD, crate::media::TEST_PNG).unwrap(),
        )
        .unwrap();
        let report = dir.join("report.pdf");
        std::fs::write(&report, b"%PDF-1.4").unwrap();
        let bot = w.session("bot", "Home", "full");
        let id = bot.session_id().expect("id").to_string();

        let sent = w
            .call(&bot, "send_message", json!({ "to": "user", "files": [chart.to_str().unwrap(), report.to_str().unwrap()] }))
            .expect("files alone, without text");
        assert_eq!(sent["files"].as_array().map(Vec::len), Some(2), "{sent}");
        let block = w.turns.transcripts().read(&id, |blocks| blocks.last().expect("a block").clone());
        assert_eq!((block.sent, block.text.as_str()), (Some(true), ""));
        let files = block.files.expect("files");
        assert_eq!(files[0].kind, Some(crew_protocol::AttachedFileKind::Image));
        assert_eq!((files[1].name.as_str(), files[1].kind.clone()), ("report.pdf", Some(crew_protocol::AttachedFileKind::File)));
        assert_ne!(files[1].path, report.to_str().unwrap(), "a copy, not the original");
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(std::fs::read(&files[1].path).unwrap(), b"%PDF-1.4", "it outlives the original");
        assert!(files[1].path.ends_with("/.crew/library/report.pdf"), "{}", files[1].path);

        // Refused for what it says, not for its files: nothing is in the library for it.
        let empty = json!({ "to": "user", "text": "NO_REPLY", "files": [files[1].path.clone()], "keep": true });
        assert!(w.call(&bot, "send_message", empty).is_err());
        let listed = || crate::library::tool(&w.tools.store, &bot, &json!({ "action": "list" })).expect("list")["files"].clone();
        assert_eq!((listed().as_array().unwrap().len(), listed()[0].get("kept")), (2, None));

        let reader = w.session("bot", "Reader", "full");
        let read = w.call(&reader, "read_session", json!({ "session": id })).expect("read");
        assert!(read["text"].as_str().unwrap().contains(&format!("(sent files: {}", files[0].path)), "{read}");

        let missing = w
            .call(
                &bot,
                "send_message",
                json!({ "to": "user", "text": "here", "files": [files[1].path.clone(), "/no/such/file.pdf"] }),
            )
            .expect_err("a file that is not there");
        assert!(missing.contains("Nothing was sent") && missing.contains("/no/such/file.pdf: no such file"), "{missing}");
        let many: Vec<String> = (0..11).map(|n| format!("/tmp/{n}.txt")).collect();
        assert!(w.call(&bot, "send_message", json!({ "to": "user", "files": many })).unwrap_err().contains("at most 10"));
        let other = w.session("bot", "Other", "full");
        let to = other.session_id().expect("id").to_string();
        let refused = w.call(&bot, "send_message", json!({ "to": to, "text": "hi", "files": [files[1].path.clone()] }));
        assert!(refused.unwrap_err().contains("files are for the user"));
        assert_eq!(w.turns.transcripts().len(&id), 1, "nothing refused was written");

        let terminal = w.session("terminal", "Shell", "full");
        let shell = terminal.session_id().expect("id").to_string();
        let shared = w
            .call(&terminal, "send_message", json!({ "to": "user", "text": "The export", "files": [files[1].path.clone()] }))
            .expect("sent");
        assert_eq!(shared["delivery"], "sent");
        let block = w.turns.transcripts().read(&shell, |blocks| blocks.last().expect("a block").clone());
        assert_eq!((block.text.as_str(), block.sent, block.files.map(|files| files.len())), ("The export", Some(true), Some(1)));
        let words = w.call(&terminal, "send_message", json!({ "to": "user", "text": "hi", "files": [] })).unwrap_err();
        assert!(words.contains("files is empty"), "{words}");
        let picks = json!({ "to": "user", "files": [files[1].path.clone()], "options": ["a", "b"] });
        assert!(w.call(&terminal, "send_message", picks).unwrap_err().contains("only files"));
    }

    /// A `NO_REPLY` nobody marked hidden is skipped by its words, in a bot; and a search shows a
    /// bot's hit with its bubbles read as paragraphs.
    #[test]
    fn read_session_skips_an_unmarked_quiet_reply_and_joins_a_hit_in_bubbles() {
        let w = world();
        let reader = w.session("bot", "Reader", "full");
        let bot = w.session("bot", "Home", "full");
        let id = conversation(&w, &bot, &["hola", "Listo.\n---\nCorrí los tests y pasan.", "algo nuevo?", "NO_REPLY"]);
        let read = w.call(&reader, "read_session", json!({ "session": id })).expect("read");
        let text = read["text"].as_str().unwrap();
        assert!(!text.contains("NO_REPLY"), "{text}");
        let found = w.call(&reader, "read_session", json!({ "query": "tests", "session": id })).expect("search");
        let hit = found["hits"][0]["text"].as_str().unwrap();
        assert!(hit.contains("Listo.\n\nCorrí") && !hit.contains("---"), "{found}");
        let all = w.call(&w.user(), "read_session", json!({ "query": "tests" })).expect("search everywhere");
        assert!(all["hits"][0]["text"].as_str().is_some_and(|text| text.contains("Listo.\n\nCorrí")), "{all}");
    }

    /// A bot's bubbles read as paragraphs in `read_session`; a session's own `---` is its text.
    #[test]
    fn read_session_joins_a_bots_bubbles_and_leaves_a_sessions_rules() {
        let w = world();
        let reader = w.session("bot", "Reader", "full");
        let bot = w.session("bot", "Home", "full");
        let said = "Listo.\n---\nCorrí los tests y pasan.\n---\n```\n---\n```";
        let id = conversation(&w, &bot, &["arregla", said]);
        let read = w.call(&reader, "read_session", json!({ "session": id })).expect("a bot");
        let text = read["text"].as_str().unwrap();
        assert!(text.contains("[assistant] Listo.\n\nCorrí los tests y pasan.\n\n```\n---\n```"), "{text}");
        let found = w.call(&reader, "read_session", json!({ "query": "tests", "session": id })).expect("search");
        assert!(found["top"]["text"].as_str().unwrap().contains("Listo.\n\nCorrí"), "{found}");

        let chat = w.user_session("opencode", MODEL, "full");
        let session_id = conversation_in(&w, &chat.id, &["arregla", said]);
        let read = w.call(&reader, "read_session", json!({ "session": session_id })).expect("a session");
        assert!(read["text"].as_str().unwrap().contains("[assistant] Listo.\n---\nCorrí"), "{read}");
    }

    /// A search looks in what was said: tool rows only when asked for.
    #[test]
    fn read_session_searches_what_was_said_unless_asked_for_tools() {
        let w = world();
        let bot = w.session("bot", "Home", "full");
        conversation(&w, &bot, &["abre marketplace", "Abierto."]);
        let said = w.call(&bot, "read_session", json!({ "query": "navigate" })).expect("search");
        assert!(said["hits"].as_array().unwrap().is_empty(), "{said}");
        assert!(said["note"].as_str().unwrap().contains("Nothing matched"), "{said}");
        let tools = w.call(&bot, "read_session", json!({ "query": "navigate", "include_tools": true })).expect("search");
        assert_eq!(tools["hits"][0]["role"], "tool", "{tools}");
        let roles = w.call(&bot, "read_session", json!({ "query": "navigate", "roles": ["tool"] })).expect("search");
        assert_eq!(roles["hits"].as_array().unwrap().len(), 1, "{roles}");
        let wrong = w.call(&bot, "read_session", json!({ "query": "x", "roles": ["robot"] }));
        assert!(wrong.is_err_and(|e| e.contains("roles are some of")));
    }

    /// Without a session a bot searches its own conversation; with one, that
    /// one, as reading does. The user, who has none, searches the workspace.
    #[test]
    fn read_session_searches_where_it_reads() {
        let w = world();
        let home = w.session("bot", "Home", "full");
        let innata = w.session("bot", "Innata", "full");
        conversation(&w, &home, &["el cliente es Acme", "Anotado."]);
        let theirs = conversation(&w, &innata, &["la tarea de octubre es Acme", "Hecho."]);
        let mine = w.call(&home, "read_session", json!({ "query": "Acme" })).expect("search");
        assert_eq!(mine["hits"].as_array().unwrap().len(), 1, "{mine}");
        assert!(mine["hits"][0]["text"].as_str().unwrap().contains("cliente"), "{mine}");
        let other = w.call(&home, "read_session", json!({ "session": theirs, "query": "Acme" })).expect("search");
        assert!(other["hits"][0]["text"].as_str().unwrap().contains("octubre"), "{other}");
        let everyone = w.call(&w.user(), "read_session", json!({ "query": "Acme" })).expect("the user");
        let hits = everyone["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 2, "{everyone}");
        assert!(hits.iter().all(|hit| hit["session"].is_string() && hit["session_name"].is_string()), "{everyone}");
        let nothing = w.call(&w.user(), "read_session", json!({}));
        assert!(nothing.is_err_and(|e| e.contains("session is required")));
    }

    /// days alone reads that period oldest first, and leaves `seen` alone; a
    /// long message is a snippet, not the whole of it.
    #[test]
    fn read_session_reads_a_period_and_snips_a_long_hit() {
        let w = world();
        let bot = w.session("bot", "Innata", "full");
        let long = format!("{} la factura de octubre {}", "antes ".repeat(400), "después ".repeat(400));
        conversation(&w, &bot, &["primero", "Vale.", &long, "Listo."]);
        let period = w.call(&bot, "read_session", json!({ "days": 1 })).expect("period");
        assert!(period["text"].as_str().unwrap().starts_with("#1 [user] primero"), "{period}");
        let found = w.call(&bot, "read_session", json!({ "query": "factura" })).expect("search");
        let text = found["hits"][0]["text"].as_str().unwrap();
        assert!(text.contains("factura") && text.len() < 600, "{text}");
    }

    #[test]
    fn only_whoever_started_a_subagent_drives_it() {
        let w = world();
        let parent = w.session("terminal", "mine", "full");
        let stranger = w.session("terminal", "other", "full");
        let bot = w.session("bot", "Planner", "full");
        let id = w.start(&parent, "SLEEP 1");
        // Stopping is the starter's; reading is anyone's in the workspace.
        for caller in [&stranger, &bot] {
            let out = w.call(caller, "stop_session", json!({ "session": id }));
            assert!(out.is_err_and(|e| e.contains("not by you")));
            assert!(w.call(caller, "read_session", json!({ "session": id })).is_ok());
        }
        // Writing is not driving: anyone with as much autonomy may send it a letter.
        for caller in [&stranger, &bot] {
            let sent = w.call(caller, "send_message", json!({ "to": id, "text": "hi" })).expect("a letter is not driving");
            assert!(matches!(sent["delivery"].as_str(), Some("queued" | "started")), "{sent}");
        }
        // The user may drive it, from the command line, as in the window.
        assert!(w.call(&w.user(), "read_session", json!({ "session": id })).is_ok());
        // A bot and a session of the user's are not subagents to stop.
        let theirs = w.call(&parent, "stop_session", json!({ "session": bot.session_id().unwrap() }));
        assert!(theirs.is_err_and(|e| e.contains("send_message")));
        let shell = w.call(&parent, "stop_session", json!({ "session": stranger.session_id().unwrap() }));
        assert!(shell.is_err_and(|e| e.contains("session of the user's")));
        // Listing is not driving either: someone else's subagent is among the
        // stranger's peers, writable, and the parent's own is too.
        let seen = w.peer(&stranger, &id);
        assert_eq!(
            (seen["parent"].clone(), seen.get("write").cloned()),
            (json!("mine (terminal ".to_string() + parent.session_id().unwrap() + ")"), None),
            "{seen}"
        );
        let row = w.peer(&parent, &id);
        assert_eq!(
            (row["type"].clone(), row["parent"].clone(), row.get("write").cloned()),
            (json!("subagent"), json!("you"), None),
            "{row}"
        );
        w.settle(&id);
    }

    /// A subagent is offered `delegate`, `read_session` and `stop_session`, and
    /// not what opens a tab the user sees or what is the parent's to manage.
    #[test]
    fn a_subagent_is_offered_delegate_and_reading_but_not_the_start_tools() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "x");
        let child = Caller::from_session(w.row(&id));
        assert_eq!(child.kind(), CallerKind::Child);
        let toolbox = crate::tools::Toolbox::default();
        toolbox.register(Arc::new(catalog_only()));
        let listed = toolbox.visible_names(CallerKind::Child);
        let gone = ["create_bot", "start_session", "start_sessions", "update_session"];
        for name in gone.iter().chain(crate::tools::REMOVED_TOOLS) {
            assert!(!listed.contains(name), "a child is listed {name}");
        }
        for name in ["send_message", "list_peers", "interrupt_session", "delegate", "read_session", "stop_session"] {
            assert!(listed.contains(&name), "a child is not listed {name}");
        }
        for parent in [CallerKind::Bot, CallerKind::Terminal, CallerKind::User] {
            let listed = toolbox.visible_names(parent);
            assert!(listed.contains(&"start_session") && listed.contains(&"delegate"), "{parent:?}");
        }
        w.settle(&id);
    }

    /// A subagent delegates at any depth: what it starts is its own child, with
    /// at most its autonomy. It cannot start a session the user sees.
    #[test]
    fn a_subagent_delegates_but_cannot_start_a_session_and_gives_no_more_autonomy_than_it_has() {
        let w = world();
        let parent = w.session("terminal", "shell", "auto");
        let id = w.start(&parent, "x");
        w.settle(&id);
        assert_eq!(w.row(&id).autonomy, "auto");
        let kid = Caller::from_session(w.row(&id));
        let grandchild = w.start(&kid, "y");
        let row = w.row(&grandchild);
        assert_eq!((row.kind.as_str(), row.parent_id.as_deref()), ("child", Some(id.as_str())));
        assert_eq!(row.autonomy, "auto");
        // A third level, with no cap on depth.
        let deeper = w.start(&Caller::from_session(row.clone()), "z");
        assert_eq!(w.row(&deeper).parent_id.as_deref(), Some(grandchild.as_str()));
        // Never more than its own.
        let more = w.call(&kid, "delegate", json!({ "provider": "opencode", "prompt": "q", "autonomy": "full" }));
        assert!(more.is_err_and(|e| e.contains("would be allowed more than you")));
        for (tool, args) in [
            ("start_session", json!({ "provider": "opencode", "prompt": "y" })),
            ("start_sessions", json!({ "sessions": [{ "prompt": "y" }] })),
        ] {
            let why = w.call(&kid, tool, args).expect_err("a subagent started a session");
            assert!(why.contains("cannot start a session the user sees"), "{tool}: {why}");
        }
        assert_eq!(w.live_of(&id).len(), 1, "something else was made");
        for one in [&deeper, &grandchild, &id] {
            w.settle(one);
        }
    }

    /// A subagent reads any session of its workspace and none of another; only
    /// its own subagent's read moves what it has seen.
    #[test]
    fn a_subagent_reads_the_workspace_and_only_its_own_childs_read_advances_seen() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let stranger = w.session("terminal", "stranger", "full");
        let id = w.start(&parent, "first job");
        let other = w.start(&stranger, "someone elses job");
        w.settle(&id);
        w.settle(&other);
        let kid = Caller::from_session(w.row(&id));
        let store = w.turns.store();
        // Another's subagent, the user's session and its own parent's: all readable, none moved.
        let read = w.call(&kid, "read_session", json!({ "session": other })).expect("another's subagent");
        assert!(read["text"].as_str().unwrap().contains("someone elses job"), "{read}");
        assert_eq!(session_events::seen(store, &other).unwrap(), 0, "a read of a session it did not start moved seen");
        w.call(&kid, "read_session", json!({ "session": stranger.session_id().unwrap() })).expect("a session of the user's");
        w.call(&kid, "read_session", json!({ "session": parent.session_id().unwrap() })).expect("its parent");
        assert_eq!(session_events::seen(store, &id).unwrap(), 0, "a subagent moved what its parent has seen of it");
        // Its own subagent: its read is the one that counts.
        // Held, so the child's report waits and does not mark itself seen by waking it.
        w.hold(&id);
        let mine = w.start(&kid, "my own job");
        w.settle(&mine);
        assert_eq!(session_events::seen(store, &mine).unwrap(), 0);
        let read = w.call(&kid, "read_session", json!({ "session": mine })).expect("its child");
        assert!(read["text"].as_str().unwrap().contains("my own job"), "{read}");
        assert_eq!(session_events::seen(store, &mine).unwrap(), read["cursor"].as_i64().unwrap());
        assert!(read["cursor"].as_i64().unwrap() > 0, "{read}");
        // A session of another workspace is not there to read.
        let elsewhere = w.dir.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).expect("dir");
        let ws2 = crate::workspace::create(store, "other".into(), elsewhere.to_string_lossy().into()).expect("workspace").id;
        let foreign = session::create(
            store,
            ws2,
            "terminal".into(),
            "foreign".into(),
            "opencode".into(),
            "m".into(),
            String::new(),
            "full".into(),
        )
        .expect("session");
        let why = w.call(&kid, "read_session", json!({ "session": foreign.id })).expect_err("read another workspace");
        assert!(why.contains("No session") && why.contains("in this workspace"), "{why}");
    }

    /// What a grandchild reports goes to the subagent that started it, not to
    /// the bot above; and that subagent's own result goes up only once it ends
    /// a turn with nothing it started still running.
    #[test]
    fn a_grandchilds_report_goes_to_its_parent_and_the_result_goes_up_when_nothing_runs() {
        let w = world();
        w.turns.set_batch_window(Duration::from_millis(50), Duration::from_millis(500));
        let bot = w.session("bot", "Lead", "full");
        let lead = bot.session_id().unwrap().to_string();
        let mid = w.start(&bot, "plan");
        w.settle(&mid);
        w.heard(&lead, &mid);
        w.settle(&lead);
        until("the first result", || letters_from(&w, &mid, "report") == 1);
        assert_eq!(letters_from(&w, &mid, "report"), 1, "the first turn had nothing running");
        let mid_caller = Caller::from_session(w.row(&mid));
        // It delegates, and carries on with a turn of its own while that runs.
        let leaf = w.start(&mid_caller, "SLEEP 2");
        w.call(&bot, "send_message", json!({ "to": mid, "text": "carry on" })).expect("a turn for the subagent");
        w.settle(&mid);
        assert_eq!(letters_from(&w, &mid, "report"), 1, "its result went up while its own subagent ran");
        // The leaf ends: its report is a letter to the subagent, none to the bot.
        w.settle(&leaf);
        until("the leaf's report", || letters_from(&w, &leaf, "report") == 1);
        let to: String = w
            .turns
            .store()
            .with(|conn| conn.query_row("SELECT to_session FROM mailbox WHERE from_session = ?1", [&leaf], |row| row.get(0)))
            .unwrap();
        assert_eq!(to, mid, "the report did not reach its parent");
        // It wakes the subagent; that turn ends with nothing running, so the result goes up.
        until("the result goes up", || letters_from(&w, &mid, "report") == 2);
        w.settle(&mid);
        w.settle(&lead);
        let blocks = w.turns.transcripts().since(&mid, 0).0;
        assert!(blocks.iter().any(|b| b.from_bot.as_ref().is_some_and(|f| f.id == leaf)), "the subagent never heard the leaf");
        assert_eq!(letters_from(&w, &leaf, "report"), 1);
        let lead_heard = w.turns.transcripts().since(&lead, 0).0;
        assert!(!lead_heard.iter().any(|b| b.from_bot.as_ref().is_some_and(|f| f.id == leaf)), "the bot heard the leaf");
    }

    /// An approval of a grandchild goes to the subagent that started it, which
    /// decides it when it is on full autonomy. On auto its yes grants nothing:
    /// it goes up to the chat at the top, and there to the user.
    #[test]
    fn a_grandchilds_approval_goes_up_one_at_a_time() {
        // Full: the approval is the subagent's, and it may allow it.
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        let (leaf, _) = w.codex(&mid_caller, "ASK", Some("ask"));
        until_asking(&w, &leaf);
        assert_eq!(letters_to(&w, &mid, "approval"), 1, "the subagent was not asked");
        assert_eq!(w.row(&leaf).last_event.and_then(|event| event.asks_of).as_deref(), Some("parent"));
        assert_eq!(w.peer(&mid_caller, &leaf)["status"], "approval");
        let decided = w.call(&mid_caller, "send_message", json!({ "to": leaf, "decision": "allow" })).expect("allow");
        assert_eq!(decided["delivery"], "answered", "{decided}");
        let done = w.wait(&mid_caller, &leaf, json!({}));
        assert_eq!(done["sessions"][0]["result"], "report: ASK + decision: accept", "{done}");
        w.settle(&mid);

        // Auto: whoever started it is asked, and never the user in its place.
        let w = world();
        let heard = user_asks(&w);
        let shell = w.session("terminal", "shell", "auto");
        let top = shell.session_id().unwrap().to_string();
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        // Busy, so it does not end a turn on the letter before it answers.
        w.begin(&mid_caller, "SILENT");
        let (leaf, _) = w.codex(&mid_caller, "ASK", Some("auto"));
        until_asking(&w, &leaf);
        assert_eq!((letters_to(&w, &mid, "approval"), letters_to(&w, &top, "approval")), (1, 0));
        assert_eq!(w.peer(&mid_caller, &leaf)["status"], "approval");
        let up = w.call(&mid_caller, "send_message", json!({ "to": leaf, "decision": "allow" })).expect("goes up");
        assert_eq!(up["delivery"], "passed_up", "{up}");
        assert_eq!(w.row(&leaf).status, "needs-input", "a subagent on auto allowed it");
        assert_eq!(letters_to(&w, &top, "approval"), 1, "the chat at the top was not asked");
        assert!(heard.lock().unwrap().is_empty(), "the user was asked before the chat at the top");
        // The one it went up to decides for a subagent it did not start.
        let raised = w.call(&shell, "send_message", json!({ "to": leaf, "decision": "allow" })).expect("the top allows");
        assert_eq!(raised["delivery"], "asked_user", "{raised}");
        assert_eq!(w.row(&leaf).status, "needs-input", "the chat at the top on auto allowed it");
        let card = the_card(&w, &top);
        assert_eq!(card.subagent.as_ref().map(|who| who.id.as_str()), Some(leaf.as_str()));
        w.turns.respond(&top, card.request_id, ApprovalDecision::Allow).expect("the user allows");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, "decision: accept"));
        w.turns.stop(&mid).unwrap();
        w.settle(&mid);
    }

    /// A Claude subagent of `shell` in a turn of its own that ends when the
    /// test says so, whose own subagent asks something. Its letter waits in
    /// the box: nothing is steered into a turn with a message queued.
    fn claude_asked(w: &World, shell: &Caller, queued: &str) -> (String, String) {
        let (mid, _) = w.claude(shell, "plan");
        w.settle(&mid);
        until("it rests", || !w.turns.is_running(&mid) && !w.turns.is_closing(&mid));
        let init = json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "fake", "tools": [] });
        w.turns.on_agent_lines("agent-stdout", &mid, vec![init.to_string()]);
        assert!(w.turns.is_running(&mid));
        mailbox::enqueue(w.turns.store(), &mid, &shell.sender(), queued).unwrap();
        let (leaf, _) = w.codex(&Caller::from_session(w.row(&mid)), "QUESTION", Some("auto"));
        until_asking(w, &leaf);
        let top = shell.session_id().unwrap();
        assert_eq!((letters_to(w, &mid, "question"), letters_to(w, top, "question")), (1, 0));
        (mid, leaf)
    }

    fn claude_ends(w: &World, id: &str) {
        let result = json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 1, "result": "done", "origin": { "kind": "task-notification" }, "session_id": "s", "usage": {} });
        w.turns.on_agent_lines("agent-stdout", id, vec![result.to_string()]);
    }

    /// The turn after may have what a subagent asks before the end of the one
    /// before is told: that end does not take it from who is reading it.
    #[test]
    fn what_the_next_turn_reads_does_not_go_up_with_the_end_of_the_last() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let (mid, leaf) = claude_asked(&w, &shell, "SLEEP 30");
        let read = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (host, id, hooked) = (w.turns.clone(), mid.clone(), read.clone());
        w.turns.test_before_settle(move || {
            assert!(host.drain_mailbox(&id), "no turn started on the letter");
            let letter = host.letter_on_for_test(&id).expect("it is still asked");
            until("it is read", || mailbox::stage(host.store(), &letter) == Ok(Some(mailbox::Stage::Over)));
            hooked.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        claude_ends(&w, &mid);
        until("the last turn's end is told", || read.load(std::sync::atomic::Ordering::SeqCst) && !w.turns.is_settling(&mid));
        assert!(w.turns.is_running(&mid));
        assert_eq!(letters_to(&w, &top, "question"), 0, "it went up from under who reads it");
        let mid_caller = Caller::from_session(w.row(&mid));
        let sent = w.call(&mid_caller, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        assert_eq!(sent["delivery"], "answered", "{sent}");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, r#"["Blue"]"#));
        assert_eq!(letters_to(&w, &top, "question"), 0);
        w.turns.stop(&mid).unwrap();
        w.settle(&mid);
    }

    /// A CLI may keep what came as its turn ended, to start one of its own on
    /// it: it is left to that turn, and goes up if none ever starts.
    #[test]
    fn what_a_cli_keeps_unread_goes_up_when_it_starts_no_turn_on_it() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let (mid, leaf) = claude_asked(&w, &shell, "for later");
        let kept = mailbox::claim_batch(w.turns.store(), &mid, mailbox::BATCH_CHARS).unwrap();
        assert_eq!(kept.len(), 2);
        claude_ends(&w, &mid);
        until("its end is told", || !w.turns.is_running(&mid) && !w.turns.is_settling(&mid));
        assert_eq!(letters_to(&w, &top, "question"), 0, "it went up before the CLI could start on it");
        until("the question goes up", || letters_to(&w, &top, "question") == 1);
        w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, r#"["Blue"]"#));
    }

    /// A letter that comes as an opencode turn starts goes in behind that
    /// turn's own message. Ahead of it, opencode would open a turn on the
    /// letter alone, and its end would be taken for the end of this one.
    #[test]
    fn what_comes_as_an_opencode_turn_starts_does_not_go_in_ahead_of_its_message() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let (host, id, from) = (w.turns.clone(), mid.clone(), shell.sender());
        w.turns.test_before_message(move || {
            mailbox::put(host.store(), mailbox::Letter::new(&id, &from, "Which color?", mailbox::QUESTION, None)).unwrap();
            host.wake(&id);
        });
        w.begin(&Caller::from_session(w.row(&mid)), "SLEEP 1");
        w.settle(&mid);
        let prompts: Vec<String> = w.launches().iter().map(|turn| turn["prompt"].as_str().unwrap().to_string()).collect();
        assert_eq!(prompts.len(), 2, "the letter had a turn of its own: {prompts:?}");
        assert!(prompts[1].contains("SLEEP 1"), "{prompts:?}");
        let said: Vec<String> =
            w.blocks(&mid).into_iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text).collect();
        assert_eq!(said.len(), 2, "{said:?}");
        assert!(said[1].starts_with("report: SLEEP 1 + "), "it was not read in the turn: {said:?}");
    }

    /// Stopped, its box waits for the user to write to it. What its own
    /// subagent waits on does not: that one would wait with nobody knowing.
    #[test]
    fn what_a_stopped_subagent_had_not_read_goes_up() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        w.begin(&mid_caller, "SILENT");
        // With a message queued nothing is steered in.
        mailbox::enqueue(w.turns.store(), &mid, &shell.sender(), "for later").unwrap();
        let (leaf, _) = w.codex(&mid_caller, "QUESTION", Some("auto"));
        until_asking(&w, &leaf);
        assert_eq!((letters_to(&w, &mid, "question"), letters_to(&w, &top, "question")), (1, 0));
        w.turns.stop(&mid).unwrap();
        until("the question goes up", || letters_to(&w, &top, "question") == 1);
        let left = mailbox::waiting(w.turns.store(), &mid).unwrap();
        assert_eq!(left.iter().map(|letter| letter.text.as_str()).collect::<Vec<_>>(), ["for later"]);
        w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, r#"["Blue"]"#));
    }

    /// It ends for good while the letter to it is being written: its end found
    /// nothing in the box, and nobody would look in it again.
    #[test]
    fn what_was_being_written_to_a_subagent_that_ends_goes_up_once() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        for told in [true, false] {
            let before = letters_to(&w, &top, "question");
            let mid = w.start(&shell, "plan");
            w.settle(&mid);
            let row = w.row(&mid);
            let host = w.turns.clone();
            w.turns.test_before_ask_letter(move || match told {
                // Its end sees what waits on it, and sends it up itself.
                true => host.exit_idle_child(&row, "stopped by a test", "Stopped"),
                // It ended between being chosen and being asked.
                false => host.transcripts().set_status(&row.id, "exited", None),
            });
            let (leaf, _) = w.codex(&Caller::from_session(w.row(&mid)), "QUESTION", Some("auto"));
            until("the question goes up", || letters_to(&w, &top, "question") == before + 1);
            until_asking(&w, &leaf);
            assert_eq!(letters_to(&w, &top, "question"), before + 1, "it went up twice");
            assert_eq!(mailbox::waiting_count(w.turns.store(), &mid), Ok(0), "its letter is left where nobody reads it");
            w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
            w.settle(&leaf);
            assert!(has_said(&w, &leaf, r#"["Blue"]"#));
        }
    }

    /// A subagent no letter wakes would never answer: what its own subagent
    /// asks goes to the one above it, and never to the user.
    #[test]
    fn a_held_subagent_is_passed_over() {
        let w = world();
        let heard = user_asks(&w);
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        w.hold(&mid);
        let (leaf, _) = w.codex(&mid_caller, "QUESTION", Some("auto"));
        until_asking(&w, &leaf);
        assert_eq!((letters_to(&w, &mid, "question"), letters_to(&w, &top, "question")), (0, 1));
        assert_eq!(w.row(&leaf).last_event.and_then(|event| event.asks_of).as_deref(), Some("parent"));
        assert_eq!(w.peer(&shell, &leaf)["status"], "question");
        assert!(heard.lock().unwrap().is_empty(), "the user was asked for a subagent");
        w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, r#"["Blue"]"#));
    }

    /// A subagent that reads what its own asked and ends its turn without an
    /// answer has nothing to come back for: it goes up.
    #[test]
    fn what_a_subagent_leaves_unanswered_goes_up() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        let (leaf, _) = w.codex(&mid_caller, "QUESTION", Some("auto"));
        until("the question goes up", || letters_to(&w, &top, "question") == 1);
        assert!(w.heard(&mid, &leaf).iter().any(|block| block.text.contains("Which color?")), "it never read it");
        let letter = mailbox::waiting(w.turns.store(), &top).unwrap().into_iter().find(|l| l.kind == mailbox::QUESTION).unwrap();
        assert!(letter.text.contains(&format!("({mid}), which could not answer this")), "{}", letter.text);
        w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        w.settle(&mid);
    }

    /// The same when what ends is a turn the CLI started by itself and closed
    /// without a word: it tells nobody, and what waited on it still goes up.
    #[test]
    fn what_waits_on_a_subagent_goes_up_when_a_turn_with_nothing_in_it_ends() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let (mid, _) = w.claude(&shell, "plan");
        w.settle(&mid);
        until("it rests", || !w.turns.is_running(&mid) && !w.turns.is_closing(&mid));
        let init = json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "fake", "tools": [] });
        w.turns.on_agent_lines("agent-stdout", &mid, vec![init.to_string()]);
        assert!(w.turns.is_running(&mid));
        // With a message queued nothing is steered into the turn, and with its plan spent nothing starts after it.
        mailbox::enqueue(w.turns.store(), &mid, &shell.sender(), "for later").unwrap();
        w.hold(&mid);
        let (leaf, _) = w.codex(&Caller::from_session(w.row(&mid)), "QUESTION", Some("auto"));
        until_asking(&w, &leaf);
        assert_eq!((letters_to(&w, &mid, "question"), letters_to(&w, &top, "question")), (1, 0));
        let result = json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 0, "result": "", "origin": { "kind": "task-notification" }, "session_id": "s", "usage": {} });
        w.turns.on_agent_lines("agent-stdout", &mid, vec![result.to_string()]);
        until("the question goes up", || letters_to(&w, &top, "question") == 1);
        assert_eq!(letters_from(&w, &mid, "report"), 1, "a turn with nothing in it reported");
        w.call(&shell, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, r#"["Blue"]"#));
    }

    /// A subagent that is stopped takes nobody down with it: what waited on it goes up.
    #[test]
    fn what_waited_on_a_subagent_that_ended_goes_up_and_with_nobody_left_is_denied() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let top = shell.session_id().unwrap().to_string();
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        w.busy(&mid_caller, 4.0);
        let (leaf, _) = w.codex(&mid_caller, "ASK", Some("ask"));
        until_asking(&w, &leaf);
        w.settle(&mid);
        until("it goes up", || letters_to(&w, &top, "approval") == 1);
        // Whoever has it is gone, and nobody is above: it goes on with a no.
        w.turns.holder_gone(&top);
        w.settle(&leaf);
        assert!(has_said(&w, &leaf, "decision: decline"));
        assert!(w.blocks(&leaf).iter().any(|block| block.text == "Nobody was left to answer this"));
    }

    /// Stopping a subagent stops what it started first, at any depth; a
    /// subagent stops its own and nobody else's.
    #[test]
    fn stopping_a_subagent_stops_its_children_and_a_subagent_stops_only_its_own() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let other = w.start(&shell, "someone else");
        let mid = w.start(&shell, "plan");
        w.settle(&mid);
        w.settle(&other);
        let mid_caller = Caller::from_session(w.row(&mid));
        let leaf = w.start(&mid_caller, "SLEEP 30");
        let leaf_caller = Caller::from_session(w.row(&leaf));
        let deep = w.start(&leaf_caller, "SLEEP 30");
        until("the leaf runs", || w.turns.is_running(&leaf) && w.turns.is_running(&deep));
        // Not its own, not its to stop.
        let why = w.call(&mid_caller, "stop_session", json!({ "session": other })).expect_err("stopped another's");
        assert!(why.contains("not by you"), "{why}");
        let why = w.call(&leaf_caller, "stop_session", json!({ "session": mid })).expect_err("stopped its parent");
        assert!(why.contains("not by you"), "{why}");
        let out = w.call(&shell, "stop_session", json!({ "session": mid })).expect("stop");
        let order: Vec<&str> = out["also_stopped"].as_array().unwrap().iter().map(|one| one["id"].as_str().unwrap()).collect();
        assert_eq!(order, [deep.as_str(), leaf.as_str()], "{out}");
        for id in [&mid, &leaf, &deep] {
            assert_eq!(w.row(id).status, "exited", "{id}");
        }
        assert_ne!(w.row(&other).status, "exited");

        // A subagent stops its own subagent, and that one's own first.
        let a = w.start(&shell, "a");
        w.settle(&a);
        let a_caller = Caller::from_session(w.row(&a));
        let b = w.start(&a_caller, "SLEEP 30");
        let c = w.start(&Caller::from_session(w.row(&b)), "SLEEP 30");
        until("both run", || w.turns.is_running(&b) && w.turns.is_running(&c));
        let out = w.call(&a_caller, "stop_session", json!({ "session": b })).expect("a stops b");
        assert_eq!(out["also_stopped"][0]["id"], json!(c), "{out}");
        assert_eq!((w.row(&b).status.as_str(), w.row(&c).status.as_str()), ("exited", "exited"));
    }

    /// Models have confused the words before, so whoever calls from outside, with no prompt of Crew's,
    /// is told what a bot, a session, a subagent, a message and a result are. Everyone else reads it in
    /// their prompt, and `initialize` only points there.
    #[test]
    fn the_words_are_said_wherever_a_model_reads_them() {
        use crate::tools::GLOSSARY;
        let w = world();
        let toolbox = crate::tools::Toolbox::default();
        toolbox.register(Arc::new(catalog_only()));
        let shell = w.session("terminal", "shell", "full");
        assert_eq!(crate::tools::instructions(&toolbox, &shell), "Your instructions describe these tools.");
        let user = crate::tools::instructions(&toolbox, &Caller::User { workspace_id: None });
        assert_eq!(user.matches(GLOSSARY).count(), 1, "{user}");
        for word in [
            "A bot is",
            "A session is",
            "A subagent is",
            "independent one",
            "A message is",
            "A result is",
            "A subagent works for the session that started it",
        ] {
            assert!(GLOSSARY.contains(word), "{word}: {GLOSSARY}");
        }
        for name in ["delegate", "start_session"] {
            let tool = catalog().into_iter().find(|tool| tool.name == name).unwrap();
            assert!(!tool.description.contains("owner"), "{name}: {}", tool.description);
            assert!(
                tool.description.contains("subagent") || tool.description.contains("separate session"),
                "{name}: {}",
                tool.description
            );
        }
        let start = catalog().into_iter().find(|tool| tool.name == "start_session").unwrap();
        assert!(start.description.contains("not because they said \"subagent\" (that is delegate)"), "{}", start.description);
        assert!(w.tools.instructions(&shell).is_none(), "the terminal's own text says it already");
        let bot = w.session("bot", "Planner", "full");
        // A bot's prompt is Crew's and says it all.
        assert!(w.tools.instructions(&bot).is_none(), "a bot is told again what its prompt says");
        let told = w.tools.instructions(&Caller::User { workspace_id: None }).unwrap();
        assert!(!told.contains(GLOSSARY) && told.contains("do not use it just because the user said"), "{told}");
        // Its workspace is in its system prompt (`TurnHost::persona`), never here,
        // where the CLI cuts a long text short.
        let place = w.row(&shell.session().unwrap().id).workspace_id;
        crate::workspace::set_description(w.turns.store(), &place, "The client's shop.").unwrap();
        assert!(w.tools.instructions(&shell).is_none(), "the workspace is told in the MCP instructions");
        crate::workspace::set_description(w.turns.store(), &place, "").unwrap();
        let id = w.start(&shell, "x");
        // Nor its subagents: the list would be stale as soon as one ended, and `list_peers` has it.
        assert!(w.tools.instructions(&shell).is_none(), "the parent is told of its subagents here");
        let child = Caller::from_session(w.row(&id));
        assert!(w.tools.instructions(&child).is_none(), "a child is told about tools it cannot see");
        w.settle(&id);
    }

    /// The catalog alone, for a toolbox that only lists.
    struct CatalogOnly;
    fn catalog_only() -> CatalogOnly {
        CatalogOnly
    }
    impl ToolFamily for CatalogOnly {
        fn catalog(&self) -> Vec<Tool> {
            catalog()
        }
        fn run(&self, _: &Caller, _: &str, _: &Value) -> Result<ToolOutput, String> {
            Err("not here".into())
        }
    }

    /// A parent has no cap on its subagents: what runs at once is the
    /// environment's to bound, not the relation's.
    #[test]
    fn a_parent_may_start_as_many_subagents_as_it_needs() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let ids: Vec<String> = (0..6).map(|n| w.start(&parent, &format!("job {n}"))).collect();
        for id in &ids {
            w.settle(id);
        }
        assert_eq!(w.live_of(parent.session_id().unwrap()).len(), 6);
    }

    #[test]
    fn a_session_never_has_more_autonomy_than_whoever_started_it() {
        let w = world();
        let careful = w.session("terminal", "careful", "auto");
        let full = w.call(&careful, "delegate", json!({ "provider": "opencode", "prompt": "x", "autonomy": "full" }));
        assert!(full.is_err_and(|e| e.contains("cannot have full")));
        let id = w.start(&careful, "x");
        assert_eq!(w.row(&id).autonomy, "auto");
        let trusted = w.session("terminal", "trusted", "full");
        let inherits = w.start(&trusted, "y");
        assert_eq!(w.row(&inherits).autonomy, "full");
        let lowered =
            w.call(&trusted, "delegate", json!({ "provider": "opencode", "prompt": "z", "autonomy": "auto" })).expect("start");
        assert_eq!(lowered["autonomy"], "auto");
        for id in [id, inherits, lowered["id"].as_str().unwrap().to_string()] {
            w.settle(&id);
        }
    }

    #[test]
    fn a_new_worktree_is_a_branch_of_its_own() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let out = w
            .call(&parent, "delegate", json!({ "provider": "opencode", "prompt": "x", "worktree": "new", "name": "Fix login" }))
            .expect("start");
        let id = out["id"].as_str().unwrap();
        let tree = w.row(id).worktree.expect("a worktree");
        assert!(tree.contains("crew-fix-login-"), "{tree}");
        assert_eq!(out["worktree"], tree);
        w.settle(id);
        let launches = w.launches();
        assert_eq!(launches.len(), 1);
    }

    /// A session goes on in the folder it started in when its workspace moves
    /// into its own, and what it starts with `current`, or without saying,
    /// works there with it: a subagent, and a session it launches.
    #[test]
    fn current_is_the_folder_the_caller_works_in_not_where_its_workspace_moved() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let here = w.dir.to_string_lossy().into_owned();
        let moved = w.dir.join("moved");
        std::fs::create_dir_all(&moved).unwrap();
        w.turns
            .store()
            .with(|conn| {
                conn.execute(
                    "UPDATE workspaces SET path = ?2, root = ?2 WHERE id = ?1",
                    rusqlite::params![w.workspace, moved.to_string_lossy()],
                )
            })
            .unwrap();
        let works_in = |tool: &str, args: Value| {
            let out = w.call(&parent, tool, args).expect(tool);
            let id = out["id"].as_str().expect("id").to_string();
            w.settle(&id);
            session::cwd(w.turns.store(), &w.row(&id)).unwrap()
        };
        assert_eq!(works_in("delegate", json!({ "provider": "opencode", "prompt": "x" })), here);
        assert_eq!(works_in("delegate", json!({ "provider": "opencode", "prompt": "x", "worktree": "current" })), here);
        assert_eq!(works_in("start_session", json!({ "provider": "opencode", "prompt": "x" })), here);
        let user = Caller::User { workspace_id: Some(w.workspace.clone()) };
        let out = w.call(&user, "delegate", json!({ "provider": "opencode", "prompt": "x" })).expect("the user's");
        let row = w.settle(out["id"].as_str().unwrap());
        assert_eq!(session::cwd(w.turns.store(), &row).unwrap(), moved.to_string_lossy(), "the user starts where it is now");
    }

    /// A workspace made from a name has a folder of its own, which is no
    /// repository: a new branch comes from its one repository, and with none
    /// the agent is told why there is no branch to make.
    #[test]
    fn a_new_worktree_in_a_workspace_of_its_own_comes_from_its_repository() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let folders = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = folders.clone();
        let trees = w.dir.join("trees");
        let tools = SessionTools::with_worktrees(
            w.turns.clone(),
            Arc::new(|_: &Session| {}),
            Arc::new(move |folder: &str, branch: &str, _: &str| {
                seen.lock().unwrap().push(folder.to_string());
                let path = trees.join(crate::worktree::slug(branch));
                std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
                Ok(Worktree {
                    path: path.to_string_lossy().into_owned(),
                    branch: Some(branch.to_string()),
                    main: false,
                    add: 0,
                    del: 0,
                    dirty: 0,
                    locked: None,
                })
            }),
        );
        let store = w.turns.store();
        store
            .with(|conn| {
                conn.execute("UPDATE workspaces SET root = path WHERE id = ?1", rusqlite::params![w.workspace])?;
                conn.execute("DELETE FROM placement_repos WHERE workspace_id = ?1", rusqlite::params![w.workspace])
            })
            .expect("made from a name, with no repository");
        let args = json!({ "provider": "opencode", "prompt": "x", "worktree": "new", "name": "Fix login" });
        let delegate =
            |args: &Value| tools.run(&parent, "delegate", &crate::tools::with_effort(&parent, "delegate", args.clone()));
        let refused = delegate(&args).err().expect("no repository to branch from");
        assert!(refused.contains("Add one in the workspace’s settings"), "{refused}");
        assert!(folders.lock().unwrap().is_empty());

        let shop = crate::test_dir::root().join(format!("crew-st-shop-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&shop).expect("shop");
        assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(&shop).status().expect("git").success());
        let repo = crate::placement::link(store, &w.workspace, &shop.to_string_lossy()).expect("linked");
        assert_eq!(repo.state, "ready");
        let Ok(ToolOutput::Value(out)) = delegate(&args) else { panic!("a branch of its repository") };
        assert_eq!(*folders.lock().unwrap(), vec![repo.path.clone()], "made from the repository, not the workspace's folder");
        w.settle(out["id"].as_str().unwrap());
        let _ = std::fs::remove_dir_all(&shop);
    }

    /// A subagent keeps its conversation: stopped, it takes its parent's
    /// next message as a turn on it, and reports to the parent as before.
    #[test]
    fn a_stopped_subagent_resumes_on_a_message_and_reports_to_its_parent() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "x");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        assert_eq!(w.row(&id).status, "exited");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["event"], "exited");
        let out = w.call(&parent, "send_message", json!({ "to": id, "text": "and this" })).expect("send");
        assert_eq!(out["delivery"], "resumed", "{out}");
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["sessions"][0]["result"], "report: and this", "{out}");
        w.settle(&id);
        assert_eq!(w.row(&id).status, "idle");
        // Nothing to interrupt in one that exited, but a message still reaches it.
        w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        let interrupted = w.call(&parent, "interrupt_session", json!({ "session": id }));
        assert!(interrupted.is_err_and(|e| e.contains("send_message resumes it")));
    }

    impl World {
        /// Until a block from `from` is in `to`'s transcript.
        fn heard(&self, to: &str, from: &str) -> Vec<Block> {
            self.heard_times(to, from, 1)
        }

        /// A report is posted a moment after its turn ends: settled is not yet told.
        fn heard_times(&self, to: &str, from: &str, times: usize) -> Vec<Block> {
            for _ in 0..200 {
                let blocks = self.turns.transcripts().since(to, 0).0;
                if blocks.iter().filter(|b| b.from_bot.as_ref().is_some_and(|f| f.id == from)).count() >= times {
                    return blocks;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            panic!("nothing from {from} reached {to}");
        }
    }

    #[test]
    fn a_bot_parent_hears_each_turn_in_its_box_unless_it_already_looked() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let id = w.start(&bot, "x");
        w.settle(&id);
        // The letter woke the bot: its turn ran on it.
        let blocks = w.heard(&me, &id);
        let letter = blocks.iter().find(|b| b.from_bot.as_ref().is_some_and(|f| f.id == id)).expect("no report reached the bot");
        assert_eq!(letter.text, "report: x");
        assert_eq!(letter.letter_kind, Some(crew_protocol::LetterKind::Report));
        w.settle(&me);
        // A report the parent read itself does not come again; a message the
        // child wrote it still does.
        let cursor = w.row(&id).cursor;
        let from = crate::caller::Caller::from_session(w.row(&id)).sender();
        let stale = crate::mailbox::Letter::new(&me, &from, "report: x", crate::mailbox::REPORT, Some(cursor));
        w.turns.store().with(|conn| crate::mailbox::insert(conn, &stale)).unwrap();
        let message = crate::mailbox::enqueue(w.turns.store(), &me, &from, "which branch?").unwrap();
        w.call(&bot, "read_session", json!({ "session": id })).expect("read");
        let left: Vec<String> = crate::mailbox::waiting(w.turns.store(), &me).unwrap().into_iter().map(|l| l.id).collect();
        assert_eq!(left, [message.id]);
    }

    /// A child stopped while idle has nothing new for its bot parent: the
    /// report of its last turn already reached it, so the exit wakes no one.
    #[test]
    fn an_idle_child_that_exits_does_not_wake_its_bot_parent() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let stopped = w.start(&bot, "y");
        w.settle(&stopped);
        w.heard(&me, &stopped);
        w.settle(&me);
        let launched = w.launches().len();
        w.call(&bot, "stop_session", json!({ "session": stopped })).expect("stop");
        assert_eq!(w.row(&stopped).status, "exited");
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(crate::mailbox::waiting_count(w.turns.store(), &me).unwrap(), 0, "an exit left a letter");
        assert_eq!(w.launches().len(), launched, "an exit woke the bot");
        let out = w.wait(&bot, &stopped, json!({ "timeout_s": 1 }));
        assert_eq!(out["sessions"][0]["event"], "exited", "{out}");
    }

    /// The prompt the bot's turn was handed: what it read.
    fn prompts(w: &World) -> Vec<String> {
        w.launches().iter().filter_map(|launch| launch["prompt"].as_str().map(str::to_string)).collect()
    }

    /// The report that woke the bot is what it has seen of the child: a wait
    /// afterwards does not hand the same turn out again.
    #[test]
    fn a_report_handed_over_is_not_handed_out_again_by_a_wait() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let id = w.start(&bot, "x");
        w.settle(&id);
        w.heard(&me, &id);
        w.settle(&me);
        assert_eq!(session_events::seen(w.turns.store(), &id).unwrap(), w.row(&id).cursor);
        let out = w.wait(&bot, &id, json!({ "timeout_s": 1 }));
        assert_eq!(out["result"], "nothing-running", "{out}");
        let woke = prompts(&w).into_iter().find(|p| p.contains("<result from=")).expect("the bot was never woken");
        let used = w.turns.context(&id).expect("the child's turn was read").used;
        assert!(
            woke.contains(&format!("<result from=\"{}\" id=\"{id}\" context_used=\"{used}\" tokens=\"", w.row(&id).name))
                && woke.contains("\">\nreport: x\n</result>"),
            "{woke}"
        );
    }

    /// Reports that land while the bot is busy wait, and the end of its turn
    /// hands them over together: one turn, one section each, each kept in the
    /// transcript under the session that wrote it.
    #[test]
    fn reports_that_land_while_the_bot_is_busy_wake_it_once() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let row = w.row(&me);
        let kids: Vec<Session> = (0..3)
            .map(|n| {
                session::create_child(
                    w.turns.store(),
                    w.workspace.clone(),
                    format!("kid {n}"),
                    "opencode".into(),
                    "m".into(),
                    "full".into(),
                    None,
                    Some(me.clone()),
                )
                .unwrap()
            })
            .collect();
        w.turns
            .start(TurnStart {
                session_id: me.clone(),
                cwd: session::cwd(w.turns.store(), &row).unwrap(),
                text: "SLEEP 1.5".into(),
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
            .expect("busy");
        for (n, kid) in kids.iter().enumerate() {
            let from = crate::caller::Caller::from_session(kid.clone()).sender();
            let cursor = n as i64 + 2;
            let letter =
                crate::mailbox::Letter::new(&me, &from, &format!("kid {n} is done"), crate::mailbox::REPORT, Some(cursor));
            session_events::record_reporting(w.turns.store(), &kid.id, cursor, "turn", "completed", "", None, Some(&letter))
                .unwrap();
            assert!(!w.turns.deliver_to(&row), "a busy bot took a letter mid-turn");
        }
        w.heard(&me, &kids[2].id);
        w.settle(&me);
        let woke: Vec<String> = prompts(&w).into_iter().filter(|p| p.contains("<result from=")).collect();
        assert_eq!(woke.len(), 1, "{woke:?}");
        assert_eq!(woke[0].matches("<result from=").count(), 3, "{}", woke[0]);
        for (n, kid) in kids.iter().enumerate() {
            assert!(
                woke[0].contains(&format!("<result from=\"kid {n}\" id=\"{}\">\nkid {n} is done\n</result>", kid.id)),
                "{}",
                woke[0]
            );
            assert_eq!(session_events::seen(w.turns.store(), &kid.id).unwrap(), n as i64 + 2);
        }
        let letters: Vec<Block> = w.turns.transcripts().since(&me, 0).0.into_iter().filter(|b| b.from_bot.is_some()).collect();
        let senders: Vec<String> = letters.iter().map(|b| b.from_bot.as_ref().unwrap().id.clone()).collect();
        assert_eq!(senders, kids.iter().map(|k| k.id.clone()).collect::<Vec<_>>());
        assert_eq!(crate::mailbox::waiting_count(w.turns.store(), &me).unwrap(), 0);
        let undelivered: i64 = w
            .turns
            .store()
            .with(|conn| conn.query_row("SELECT COUNT(*) FROM mailbox WHERE delivered_at IS NULL", [], |row| row.get(0)))
            .unwrap();
        assert_eq!(undelivered, 0, "the turn that carried them ended, so they are delivered");
    }

    /// A letter a turn was carrying when the daemon stopped is handed over
    /// again once it is back.
    #[test]
    fn a_letter_a_dead_turn_carried_is_handed_over_again() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let shell = w.session("terminal", "Shell", "full");
        crate::mailbox::enqueue(w.turns.store(), &me, &shell.sender(), "tests pass").unwrap();
        // Claimed by a turn that never ended, as a daemon killed mid-turn leaves it.
        crate::mailbox::claim(w.turns.store(), &me).unwrap().expect("claimed");
        w.turns.deliver_waiting();
        assert!(w.turns.transcripts().since(&me, 0).0.is_empty(), "a claimed letter is not handed over twice while it is");
        // What opening the store does on the way back up.
        w.turns.store().with(crate::mailbox::release_unfinished).unwrap();
        w.turns.deliver_waiting();
        let blocks = w.heard(&me, shell.session_id().unwrap());
        assert!(blocks.iter().any(|b| b.text == "tests pass"));
        w.settle(&me);
    }

    #[test]
    fn a_restart_mid_turn_resumes_the_turn() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "first");
        w.wait(&parent, &id, json!({}));
        w.settle(&id);
        // As the daemon leaves it when it stops mid-turn, and the store finds it on opening.
        session::set_status(w.turns.store(), id.clone(), "starting".into()).unwrap();
        w.turns.resume_interrupted();
        let out = w.wait(&parent, &id, json!({}));
        assert_eq!(out["result"], "event", "{out}");
        assert!(out["sessions"][0]["result"].as_str().unwrap().contains("Crew restarted"), "{out}");
        let launches = w.launches();
        let last = launches.last().unwrap();
        assert_eq!(last["resumed"], json!(true), "the turn started over instead of carrying on: {last}");
        assert_eq!(last["session"], launches[0]["session"], "{launches:?}");
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("read");
        assert!(!read["text"].as_str().unwrap().contains("Crew restarted mid-turn"), "{read}");
    }

    /// The daemon stops with the signal reaching every CLI too, as systemd sends it, and the next one starts
    /// on the same store: `w` as it is then.
    fn daemon_replaced(w: World, id: &str, provider: &str, bin: String) -> World {
        let agents = w.turns.test_agents();
        agents.begin_shutdown();
        let pids: Vec<u32> = agents.running().iter().filter_map(|id| agents.pid_of(id)).collect();
        for pid in pids {
            unsafe { libc::kill(-(pid as i32), libc::SIGTERM) };
        }
        crate::trace::capture::expect("turn.end", "session_id", id);
        // Its end is told, if it is, right after that line.
        std::thread::sleep(Duration::from_millis(300));
        agents.kill_all();
        w.turns.transcripts().flush_all();

        let store = w.turns.store().clone();
        // What opening the store does.
        store.with(crate::mailbox::release_unfinished).unwrap();
        store.with(crate::store::settle_open_turns).unwrap();
        let transcripts = crate::transcript::TranscriptHub::new(store.clone());
        let bridge = crate::bridge::Bridge::start(crate::test_dir::short()).expect("bridge");
        let turns = TurnHost::new(crate::agent::AgentHost::new(), store, transcripts, bridge);
        turns.test_agents().set_events(Arc::new(Fanout(turns.clone())));
        turns.override_binary(provider, bin);
        turns.override_claude_home(w.dir.join("home"));
        let tools = Arc::new(SessionTools::new(turns.clone(), Arc::new(|_: &Session| {})));
        turns.toolbox().register(tools.clone());
        turns.test_bridge().set_handler(Arc::new(BridgeHost { turns: turns.clone() }));
        World { turns, tools, ..w }
    }

    /// A subagent on `provider`, a few moments into a turn, and its CLI.
    fn mid_turn(w: &World, parent: &Caller, provider: &str) -> (String, String) {
        let (id, bin) = match provider {
            "grok" | "codex" => {
                let (id, log) = match provider {
                    "grok" => w.grok(parent, "SLEEP 20"),
                    _ => w.codex(parent, "SLEEP 20", None),
                };
                (id, log.with_extension("").to_string_lossy().into_owned())
            }
            "claude" => (w.claude(parent, "AGENTFG 20").0, fake_claude(&w.dir)),
            _ => {
                std::fs::write(format!("{}.kept", w.fake), "").expect("kept");
                (w.start(parent, "SLEEP 20"), w.fake.clone())
            }
        };
        until_tool(w, parent, &id);
        (id, bin)
    }

    /// Whatever its CLI says as it is stopped with the daemon, a turn is not over: the next daemon carries it
    /// on in its conversation, once, and only then does its parent hear of it.
    fn carries_on_with_the_next_daemon(provider: &str) {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, bin) = mid_turn(&w, &parent, provider);
        let conversation = w.row(&id).provider_session_id;
        assert!(conversation.is_some());
        let w = daemon_replaced(w, &id, provider, bin);
        let reports = |w: &World| crate::mailbox::waiting(w.turns.store(), parent.session_id().unwrap()).unwrap().len();
        assert_eq!((w.row(&id).status.as_str(), reports(&w)), ("starting", 0), "{provider}: {:?}", w.blocks(&id));
        w.turns.deliver_waiting();
        w.turns.resume_interrupted();
        until("its report", || reports(&w) > 0);
        assert_eq!(w.settle(&id).status, "idle", "{provider}");
        let blocks = w.blocks(&id);
        assert_eq!(blocks.iter().filter(|b| b.text.starts_with("Crew restarted")).count(), 1, "{provider}: {blocks:?}");
        assert!(!blocks.iter().any(|b| b.text == "Stopped"), "{provider}: {blocks:?}");
        assert_eq!(w.row(&id).provider_session_id, conversation, "{provider}: another conversation");
        assert_eq!(reports(&w), 1, "{provider}: {blocks:?}");
        assert_eq!(w.queue(&id), [], "{provider}: its job waits to be sent again");
        w.turns.release(&id);
    }

    #[test]
    fn a_grok_turn_the_daemons_stop_cut_carries_on_with_the_next_one() {
        carries_on_with_the_next_daemon("grok");
    }

    #[test]
    fn a_codex_turn_the_daemons_stop_cut_carries_on_with_the_next_one() {
        carries_on_with_the_next_daemon("codex");
    }

    #[test]
    fn an_opencode_turn_the_daemons_stop_cut_carries_on_with_the_next_one() {
        carries_on_with_the_next_daemon("opencode");
    }

    #[test]
    fn a_claude_turn_the_daemons_stop_cut_carries_on_with_the_next_one() {
        carries_on_with_the_next_daemon("claude");
    }

    /// A turn that completed, and one somebody stopped, before the daemon went are over: neither starts again.
    #[test]
    fn a_turn_that_was_over_before_the_daemon_went_is_not_carried_on() {
        for stopped in [false, true] {
            let w = world();
            let parent = w.session("terminal", "shell", "full");
            let (id, log) = w.grok(&parent, if stopped { "SLEEP 20" } else { "hello" });
            if stopped {
                until_tool(&w, &parent, &id);
                w.turns.test_agents().begin_shutdown();
                w.turns.stop(&id).expect("stop");
            }
            assert_eq!(w.settle(&id).status, "idle");
            let bin = log.with_extension("").to_string_lossy().into_owned();
            let w = daemon_replaced(w, &id, "grok", bin);
            assert_eq!(w.row(&id).status, "idle");
            w.turns.deliver_waiting();
            w.turns.resume_interrupted();
            assert!(!w.turns.is_running(&id));
            assert_eq!(sent(&log, "session/prompt").len(), 1);
        }
    }

    /// A Claude subagent whose process is killed from outside halfway through
    /// its turn carries on in the same conversation, on a new process, told
    /// why in a hidden message: its parent gets the report, not an error, and
    /// the transcript shows no error.
    #[test]
    fn a_turn_whose_process_dies_carries_on_in_its_conversation() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "DIE once");
        let out = wait_ended(&w, &parent, &id);
        let event = &out["sessions"][0];
        assert_ne!(event["event"], "error", "{out}");
        assert!(event["result"].as_str().unwrap().contains("Your process stopped"), "{out}");
        let row = w.settle(&id);
        assert_eq!(row.status, "idle");
        let launches = launched(&log);
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), row.provider_session_id, "{}", launches[1]);
        let blocks = w.turns.transcripts().since(&id, 0).0;
        let told = blocks.iter().find(|b| b.text.starts_with("Your process stopped")).expect("told why");
        assert_eq!(told.hidden, Some(true), "{told:?}");
        assert!(told.text.contains("check that it did not take effect"), "{}", told.text);
        assert!(!blocks.iter().any(|b| b.text.contains("exited with code")), "{blocks:?}");
    }

    /// A process that dies every time is carried on three times within the
    /// window, then the turn fails as it always did: no loop.
    #[test]
    fn a_turn_whose_process_keeps_dying_fails_after_three_carry_ons() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        std::fs::write(w.dir.join("die-always"), "").expect("die-always");
        let (id, log) = w.claude(&parent, "one");
        let out = wait_ended(&w, &parent, &id);
        let event = &out["sessions"][0];
        assert_eq!(event["event"], "error", "{out}");
        assert!(event["outcome"].as_str().unwrap().contains("143"), "{out}");
        assert_eq!(w.settle(&id).status, "error");
        assert_eq!(launched(&log).len(), 1 + crate::turns::CARRY_ON_MAX, "{:?}", launched(&log));
    }

    /// Stopping a turn is not a loss: a process ended by Crew is never carried on.
    #[test]
    fn a_stopped_turn_is_not_carried_on() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, log) = w.claude(&parent, "SLEEP 30");
        for _ in 0..400 {
            if w.turns.test_agents().running().contains(&id) {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        std::thread::sleep(Duration::from_millis(300));
        w.call(&parent, "stop_session", json!({ "session": id })).expect("stop");
        w.settle(&id);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(launched(&log).len(), 1, "{:?}", launched(&log));
    }

    // ---------------------------------------------------------------
    // send_message, list_peers, start_session's owner and wait.
    // ---------------------------------------------------------------

    impl World {
        /// A bot turn running for `seconds`, so the bot is busy, as a bot
        /// calling a tool always is.
        fn busy(&self, bot: &Caller, seconds: f32) {
            self.begin(bot, &format!("SLEEP {seconds}"));
        }

        /// A turn on `text`. On `SILENT`, one that lasts until it is stopped.
        fn begin(&self, bot: &Caller, text: &str) {
            let me = bot.session_id().unwrap().to_string();
            let row = self.row(&me);
            self.turns
                .start(TurnStart {
                    session_id: me,
                    cwd: session::cwd(self.turns.store(), &row).unwrap(),
                    text: text.to_string(),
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
                .expect("busy");
        }

        /// The live subagents of `parent`.
        fn live_of(&self, parent: &str) -> Vec<Session> {
            let rows = session::list(self.turns.store(), self.workspace.clone()).expect("live");
            let live = |row: &Session| row.kind == "child" && row.parent_id.as_deref() == Some(parent) && row.status != "exited";
            rows.into_iter().filter(live).collect()
        }

        fn peer(&self, caller: &Caller, id: &str) -> Value {
            self.peers(caller, json!({ "filter": "all", "limit": 100 }))["peers"]
                .as_array()
                .unwrap()
                .iter()
                .find(|row| row["id"] == id)
                .cloned()
                .unwrap_or(Value::Null)
        }

        /// What `list_peers` answers with `args`, as data: it is JSON in the answer's own text.
        fn peers(&self, caller: &Caller, args: Value) -> Value {
            let text = self.call(caller, "list_peers", args).expect("peers");
            serde_json::from_str(text.as_str().expect("text")).expect("list_peers answers in JSON")
        }
    }

    #[test]
    fn a_message_starts_an_idle_bot_and_waits_for_a_busy_one() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let bot = w.session("bot", "Cuddles", "full");
        let to = bot.session_id().unwrap().to_string();
        let sent = w.call(&shell, "send_message", json!({ "to": to, "text": "the branch is green" })).expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        w.heard(&to, shell.session_id().unwrap());
        w.settle(&to);
        let prompt = prompts(&w).into_iter().find(|p| p.contains("the branch is green")).expect("the bot never read it");
        assert!(prompt.contains("<message from=\"shell\" id=\""), "{prompt}");

        w.busy(&bot, 1.5);
        let queued =
            w.call(&shell, "send_message", json!({ "to": to, "text": "when you get a minute", "steer": false })).expect("send");
        assert_eq!((queued["delivery"].clone(), queued["waiting"].clone()), (json!("queued"), json!(1)), "{queued}");
        // opencode reads a steer at the running turn's next step; what was
        // queued goes as the next turn. The turn has to be in opencode first.
        for _ in 0..200 {
            if prompts(&w).iter().any(|p| p.contains("SLEEP 1.5")) {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let steer = w.call(&shell, "send_message", json!({ "to": to, "text": "and this", "steer": true })).expect("send");
        assert_eq!(steer["delivery"], "steered", "{steer}");
        for _ in 0..200 {
            if prompts(&w).iter().any(|p| p.contains("when you get a minute")) {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        // The next turn is what waited, on the session that read the steer:
        // its header and the letter, with no tail.
        let next = prompts(&w).into_iter().find(|p| p.contains("when you get a minute")).expect("the queue never went over");
        assert!(next.starts_with("<turn block=\""), "{next}");
        assert!(!next.contains("<history>") && !next.contains("and this"), "{next}");
        w.settle(&to);
    }

    /// Who may write to whom (decision 11): any bot or session but itself,
    /// none that has more autonomy than the caller; the user may write to any.
    #[test]
    fn who_may_write_to_whom() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let other = w.session("terminal", "other", "full");
        let bot = w.session("bot", "Planner", "full");
        let careful = w.session("bot", "Careful", "ask");
        let child = w.start(&shell, "x");
        let top = w.start(&w.user(), "y");
        let chat = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.settle(&child);
        w.settle(&top);
        let refused = |caller: &Caller, to: &str, why: &str| {
            let out = w.call(caller, "send_message", json!({ "to": to, "text": "hi" }));
            assert!(out.as_ref().is_err_and(|e| e.contains(why)), "{to}: {out:?}");
        };
        refused(&bot, bot.session_id().unwrap(), "That is you");
        refused(&bot, "Planner", "addressed by id");
        refused(&bot, "Nobody", "list_peers has the ids");
        let missing = w.call(&shell, "send_message", json!({ "to": child }));
        assert!(missing.is_err_and(|e| e.contains("text is required")));
        // The reach is the workspace's: a parent, a stranger, a bot and the
        // user all write to a subagent, to a user's subagent, to a bot and to
        // a session of the user's that is in the chat.
        let delivered = |caller: &Caller, to: &str| {
            let out = w.call(caller, "send_message", json!({ "to": to, "text": "more" })).expect("send");
            assert!(matches!(out["delivery"].as_str(), Some("started" | "queued" | "steered")), "{to}: {out}");
        };
        delivered(&shell, &child);
        w.settle(&child);
        delivered(&other, &child);
        w.settle(&child);
        delivered(&bot, &child);
        w.settle(&child);
        delivered(&w.user(), &child);
        w.settle(&child);
        delivered(&other, &top);
        w.settle(&top);
        delivered(&other, bot.session_id().unwrap());
        w.settle(bot.session_id().unwrap());
        delivered(&shell, &chat.id);
        w.settle(&chat.id);
        // A subagent writes to its parent's peers, and the parent's peers write to it.
        let kid = Caller::from_session(w.row(&child));
        delivered(&kid, bot.session_id().unwrap());
        w.settle(bot.session_id().unwrap());
        // The one rule: not to a target with more autonomy than the caller has.
        for to in [bot.session_id().unwrap(), child.as_str(), chat.id.as_str()] {
            refused(&careful, to, "allowed more than it is");
        }
        let ask_peer = w.session("bot", "Ask", "ask");
        delivered(&bot, ask_peer.session_id().unwrap());
        delivered(&careful, ask_peer.session_id().unwrap());
        w.settle(ask_peer.session_id().unwrap());
        // The user is exempt, whatever the target runs with.
        delivered(&w.user(), bot.session_id().unwrap());
        w.settle(bot.session_id().unwrap());
        // The listing says the same.
        // `write` is said only when it is false.
        assert!(w.peer(&shell, &child).get("write").is_none());
        assert!(w.peer(&other, &child).get("write").is_none());
        assert!(w.peer(&other, &top).get("write").is_none());
        assert_eq!(w.peer(&careful, &child)["write"], json!(false));
        assert!(w.peer(&careful, ask_peer.session_id().unwrap()).get("write").is_none());
        assert!(w.peer(&bot, shell.session_id().unwrap()).get("write").is_none());
        assert_eq!(w.peer(&bot, shell.session_id().unwrap())["type"], "session");
        assert_eq!(
            (w.peer(&bot, &chat.id)["type"].clone(), w.peer(&bot, &chat.id).get("write").cloned()),
            (json!("session"), None)
        );
        assert!(w.peer(&bot, bot.session_id().unwrap()).is_null(), "a caller is not its own peer");
        // An exited subagent is listed to everyone and takes a letter as before.
        w.call(&shell, "stop_session", json!({ "session": child })).expect("stop");
        for caller in [&shell, &other, &bot] {
            assert_eq!(w.peer(caller, &child)["status"], "exited");
            assert!(w.peer(caller, &child).get("write").is_none());
        }
        let resumed = w.call(&other, "send_message", json!({ "to": child, "text": "more" })).expect("send");
        assert_eq!(resumed["delivery"], "resumed", "{resumed}");
        w.settle(&child);
    }

    /// Decision 12: whoever may write to a subagent waiting on a question may
    /// answer it, the first answer counting; an approval stays with its parent
    /// and the user.
    #[test]
    fn whoever_may_write_may_answer_a_question_and_only_the_parent_decides() {
        let w = world();
        let (fake, _) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let shell = w.session("terminal", "shell", "full");
        let stranger = w.session("terminal", "stranger", "full");
        let careful = w.session("terminal", "careful", "ask");
        let asks = w
            .call(&shell, "delegate", json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": "QUESTION" }))
            .expect("start");
        let id = asks["id"].as_str().unwrap().to_string();
        until_asking(&w, &id);
        // Less autonomy than the one asking: it may not write, so it may not answer.
        let low = w.call(&careful, "send_message", json!({ "to": id, "text": "Red" }));
        assert!(low.is_err_and(|e| e.contains("allowed more than it is")));
        // An approval is not a stranger's to decide, question or none.
        let decided = w.call(&stranger, "send_message", json!({ "to": id, "decision": "allow" }));
        assert!(decided.is_err_and(|e| e.contains("not a session you started")));
        let asked_at = w.row(&id).cursor;
        let answered = w.call(&stranger, "send_message", json!({ "to": id, "text": "Blue" })).expect("a stranger answers");
        assert_eq!(answered["delivery"], "answered", "{answered}");
        let done = w.wait(&shell, &id, json!({ "since": asked_at }));
        assert_eq!(done["sessions"][0]["result"], r#"report: QUESTION + answers: {"color": {"answers": ["Blue"]}}"#, "{done}");
    }

    /// A bot that waits gets the report back from the call, and only there:
    /// the same report does not also wake it.
    #[test]
    fn a_bot_that_waits_is_handed_the_report_and_not_woken_by_it() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        w.busy(&bot, 2.0);
        let out = w
            .call(&bot, "delegate", json!({ "provider": "opencode", "prompt": "find it", "wait": true, "timeout_s": 20 }))
            .expect("start");
        assert_eq!((out["status"].clone(), out["result"].clone()), (json!("returned"), json!("report: find it")), "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        w.settle(&me);
        std::thread::sleep(Duration::from_millis(300));
        w.settle(&me);
        assert!(!prompts(&w).iter().any(|p| p.contains("<result from=")), "the report woke the bot as well: {:?}", prompts(&w));
        let reports: i64 = w
            .turns
            .store()
            .with(|conn| {
                conn.query_row("SELECT COUNT(*) FROM mailbox WHERE kind = 'report' AND disposed_at IS NULL", [], |row| row.get(0))
            })
            .unwrap();
        assert_eq!(reports, 0, "a report is still on its way");
        assert_eq!(session_events::seen(w.turns.store(), &id).unwrap(), w.row(&id).cursor);
    }

    /// A long report reaches the parent whole, by the wait's result and by the
    /// letter that wakes it: nothing cuts it, and it is not left to read_session.
    #[test]
    fn a_long_report_reaches_the_parent_whole_by_wait_and_by_wake() {
        let long: String = (0..2100).map(|n| format!("w{n:04} ")).collect::<String>().trim_end().to_string();
        assert!(long.len() > 12_000);
        let expected = format!("report: {long}");
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let out = w
            .call(
                &bot,
                "delegate",
                json!({ "provider": "opencode", "prompt": format!("go\n{long}"), "wait": true, "timeout_s": 20 }),
            )
            .expect("start");
        assert_eq!(out["result"], json!(expected), "the wait cut the report");
        assert!(out.get("report_truncated").is_none(), "{out}");

        let woken = w.session("bot", "Planner 2", "full");
        let me = woken.session_id().unwrap().to_string();
        w.busy(&woken, 0.5);
        let out = w
            .call(
                &woken,
                "delegate",
                json!({ "provider": "opencode", "prompt": format!("SLEEP 2\n{long}"), "wait": true, "timeout_s": 1 }),
            )
            .expect("start");
        assert_eq!(out["status"], "running", "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        w.heard(&me, &id);
        w.settle(&me);
        let woke = prompts(&w)
            .into_iter()
            .find(|p| p.contains("<result from=") && p.contains("w2099"))
            .expect("never woken with the report");
        assert!(woke.contains(&expected), "the wake cut the report");
    }

    /// A wait that runs out leaves the child working; its result wakes the
    /// bot when it comes.
    #[test]
    fn a_wait_that_runs_out_leaves_the_child_running_and_the_report_wakes_the_bot() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        w.busy(&bot, 0.5);
        let out = w
            .call(&bot, "delegate", json!({ "provider": "opencode", "prompt": "SLEEP 2", "wait": true, "timeout_s": 1 }))
            .expect("start");
        assert_eq!(out["status"], "running", "{out}");
        assert!(out["note"].as_str().unwrap().contains("Its result will wake you"), "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        w.heard(&me, &id);
        w.settle(&me);
        let woke = prompts(&w).into_iter().find(|p| p.contains("<result from=")).expect("never woken");
        assert!(woke.contains("report: SLEEP 2"), "{woke}");
        // A separate session returns its result to nobody, so there is nothing to wait for.
        let shell = w.session("terminal", "shell", "full");
        let refused = w.call(&shell, "start_session", json!({ "provider": "opencode", "prompt": "x", "wait": true }));
        assert!(refused.is_err_and(|e| e.contains("nothing to wait for")));
        let refused = w.call(&shell, "start_session", json!({ "provider": "opencode", "prompt": "x", "timeout_s": 5 }));
        assert!(refused.is_err_and(|e| e.contains("does not wait")));
    }

    /// A child's question ends a wait early; send_message answers it, and
    /// the window's card, coming second, is told it was already answered.
    #[test]
    fn a_question_ends_the_wait_and_send_message_answers_it() {
        let w = world();
        let (fake, _) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let shell = w.session("terminal", "shell", "full");
        let out = w
            .call(
                &shell,
                "delegate",
                json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": "QUESTION", "wait": true, "timeout_s": 20 }),
            )
            .expect("start");
        assert_eq!(out["status"], "question", "{out}");
        assert_eq!(out["questions"][0]["question"], "Which color?", "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        assert_eq!(w.peer(&shell, &id)["status"], "question");
        let read = w.call(&shell, "read_session", json!({ "session": id })).expect("read");
        assert_eq!(read["status"], "question", "{read}");
        assert!(read["note"].as_str().unwrap().contains("send_message"), "{read}");
        let request = session_events::latest(w.turns.store(), &id).unwrap().unwrap().request.unwrap();
        let too_many = w.call(&shell, "send_message", json!({ "to": id, "answers": ["Blue", "Red"] }));
        assert!(too_many.is_err_and(|e| e.contains("one per question")));
        let answered = w.call(&shell, "send_message", json!({ "to": id, "text": "Blue" })).expect("answer");
        assert_eq!(answered["delivery"], "answered", "{answered}");
        let late = w.turns.answer(
            &id,
            request["request_id"].as_u64().unwrap(),
            Some(HashMap::from([("Which color?".into(), "Red".into())])),
        );
        assert!(late.is_err_and(|e| e.contains("already answered")));
        let done = w.wait(&shell, &id, json!({}));
        assert_eq!(done["sessions"][0]["result"], r#"report: QUESTION + answers: {"color": {"answers": ["Blue"]}}"#, "{done}");
    }

    /// A child's question wakes its bot parent, with the question and its
    /// options.
    #[test]
    fn a_question_wakes_the_bot_parent() {
        let w = world();
        let (fake, _) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let asks = w
            .call(&bot, "delegate", json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": "QUESTION" }))
            .expect("start");
        let id = asks["id"].as_str().unwrap().to_string();
        w.heard(&me, &id);
        w.settle(&me);
        let woke = prompts(&w).into_iter().find(|p| p.contains("<question from=")).expect("the bot was never asked");
        assert!(
            woke.contains(&format!(
                "<question from=\"{}\" id=\"{id}\">\n1. Which color?\n   Options: Red (Choose red.); Blue (Choose blue.)",
                w.row(&id).name
            )),
            "{woke}"
        );
        assert!(woke.contains(&format!("send_message to {id}")), "{woke}");
        assert!(!woke.contains("respond_to_session"), "{woke}");
        assert_eq!(w.call(&bot, "send_message", json!({ "to": id, "text": "Blue" })).expect("answer")["delivery"], "answered");
        w.settle(&id);
        w.heard(&me, &id);
        w.settle(&me);
    }

    /// Until the session waits on something.
    fn until_asking(w: &World, id: &str) {
        for _ in 0..400 {
            if w.row(id).status == "needs-input" {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(w.row(id).status, "needs-input", "{id} never asked");
        std::thread::sleep(Duration::from_millis(200));
    }

    fn letters_from(w: &World, id: &str, kind: &str) -> i64 {
        w.turns
            .store()
            .with(|conn| {
                conn.query_row("SELECT COUNT(*) FROM mailbox WHERE from_session = ?1 AND kind = ?2", [id, kind], |row| row.get(0))
            })
            .unwrap()
    }

    fn letters_to(w: &World, id: &str, kind: &str) -> i64 {
        w.turns
            .store()
            .with(|conn| {
                conn.query_row("SELECT COUNT(*) FROM mailbox WHERE to_session = ?1 AND kind = ?2", [id, kind], |row| row.get(0))
            })
            .unwrap()
    }

    /// What the user is notified of: the chat, the subagent and the line.
    fn user_asks(w: &World) -> Arc<Mutex<Vec<(String, String, String)>>> {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let sink = asked.clone();
        w.turns.store().set_listener(Arc::new(move |what| {
            if let crate::store::Changed::UserAsked { session, subagent, text, .. } = what {
                sink.lock().unwrap().push((session.to_string(), subagent.to_string(), text.to_string()));
            }
        }));
        asked
    }

    /// The cards in `chat` for its subagents, answered or not.
    fn cards(w: &World, chat: &str) -> Vec<crew_protocol::BlockApproval> {
        w.blocks(chat).into_iter().filter_map(|block| block.approval).filter(|card| card.subagent.is_some()).collect()
    }

    fn the_card(w: &World, chat: &str) -> crew_protocol::BlockApproval {
        cards(w, chat).pop().expect("no card in the chat")
    }

    fn has_said(w: &World, id: &str, words: &str) -> bool {
        w.blocks(id).iter().any(|block| block.role == BlockRole::Assistant && block.text.contains(words))
    }

    /// An approval of an ask child wakes a bot parent on full autonomy with
    /// what it wants to run and why; the parent allows it with send_message,
    /// the child carries on, the transcript says who decided, and the
    /// window's card, coming second, is told it was already answered.
    #[test]
    fn an_approval_wakes_a_full_bot_parent_which_decides_it() {
        let w = world();
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        let (id, _) = w.codex(&bot, "ASK", Some("ask"));
        until_asking(&w, &id);
        assert_eq!(w.peer(&bot, &id)["status"], "approval");
        let read = w.call(&bot, "read_session", json!({ "session": id })).expect("read");
        assert_eq!(read["status"], "approval", "{read}");
        assert!(read["note"].as_str().unwrap().contains("decision"), "{read}");
        w.heard(&me, &id);
        w.settle(&me);
        let woke = prompts(&w).into_iter().find(|p| p.contains("<approval from=")).expect("the bot was never asked");
        assert!(woke.contains(&format!("<approval from=\"{}\" id=\"{id}\">\nIt wants to use bash: ", w.row(&id).name)), "{woke}");
        assert!(woke.contains("Why: outside the workspace"), "{woke}");
        assert!(woke.contains(&format!("{{\"to\": \"{id}\", \"decision\": \"allow\"}}")), "{woke}");
        let request = session_events::latest(w.turns.store(), &id).unwrap().unwrap().request.unwrap();
        let bad = w.call(&bot, "send_message", json!({ "to": id, "decision": "maybe" }));
        assert!(bad.is_err_and(|e| e.contains("allow or deny")));
        let gone = w.call(&bot, "send_message", json!({ "to": id, "decision": "ask_user" }));
        assert!(gone.is_err_and(|e| e.contains("There is no ask_user")));
        let decided = w.call(&bot, "send_message", json!({ "to": id, "decision": "allow" })).expect("allow");
        assert_eq!(decided["delivery"], "answered", "{decided}");
        let late = w.turns.respond(&id, request["request_id"].as_u64().unwrap(), ApprovalDecision::Deny);
        assert!(late.is_err_and(|e| e.contains("already answered")));
        let again = w.call(&bot, "send_message", json!({ "to": id, "decision": "deny" }));
        assert!(again.is_err_and(|e| e.contains("not waiting on an approval")));
        let done = w.wait(&bot, &id, json!({}));
        assert_eq!(done["sessions"][0]["result"], "report: ASK + decision: accept", "{done}");
        let (blocks, _) = w.turns.transcripts().since(&id, 0);
        assert!(blocks.iter().any(|block| block.text.contains("Lead allowed: ")), "no note of who decided");
        w.settle(&me);
    }

    /// A chat on auto is asked what its subagent wants, and its yes is not
    /// enough: it puts a card in its own chat, for the user, that says which
    /// subagent it is for and what that one asked, in its provider's words.
    /// The user's yes there answers that one request.
    #[test]
    fn an_approval_past_a_parents_autonomy_is_asked_in_the_parents_chat() {
        let w = world();
        let heard = user_asks(&w);
        let bot = w.session("bot", "Careful", "auto");
        let me = bot.session_id().unwrap().to_string();
        w.busy(&bot, 3.0);
        let (id, _) = w.codex(&bot, "ASK", Some("auto"));
        until_asking(&w, &id);
        assert_eq!(letters_to(&w, &me, "approval"), 1, "the parent was not asked");
        assert!(heard.lock().unwrap().is_empty(), "the user was asked for a subagent");
        assert_eq!(w.peer(&bot, &id)["status"], "approval");
        let read = w.call(&bot, "read_session", json!({ "session": id })).expect("read");
        assert!(read["note"].as_str().unwrap().contains("allow asks the user, on a card in your chat"), "{read}");

        let sent = json!({ "to": id, "decision": "allow", "text": "It is only listing files" });
        let raised = w.call(&bot, "send_message", sent).expect("asks the user");
        assert_eq!(raised["delivery"], "asked_user", "{raised}");
        assert_eq!(w.row(&id).status, "needs-input", "an allow on auto granted it");
        let card = the_card(&w, &me);
        let who = card.subagent.clone().expect("whose it is");
        assert_eq!((who.id.as_str(), who.name.as_str()), (id.as_str(), w.row(&id).name.as_str()));
        let shown = w.blocks(&me).into_iter().rfind(|block| block.approval.is_some()).expect("card").text;
        assert!(shown.contains("touch asked.txt") && !shown.contains("listing files"), "{shown}");
        assert!(card.input.as_ref().is_some_and(|input| input.to_string().contains("touch asked.txt")), "{:?}", card.input);
        assert_eq!(card.always, Some(false), "one yes would cover more than this");
        {
            let heard = heard.lock().unwrap();
            assert_eq!(heard.len(), 1, "{heard:?}");
            assert_eq!((heard[0].0.as_str(), heard[0].1.as_str()), (me.as_str(), me.as_str()), "{heard:?}");
            assert!(heard[0].2.contains("touch asked.txt"), "{heard:?}");
        }
        // The chat is what waits on the user, and only it.
        assert_eq!((w.row(&me).pending_confirms, w.row(&id).pending_confirms), (1, 0));
        w.settle(&me);
        let stranger = w.session("terminal", "stranger", "full");
        assert_eq!(w.peer(&stranger, &me)["status"], "waiting_for_user");
        assert_eq!(w.peer(&stranger, &id)["status"], "approval");
        // Its turn is over, and the card is still up. Allowing again asks nothing twice.
        assert_eq!(the_card(&w, &me).decided, None);
        assert_eq!(w.turns.open_cards(&me).len(), 1);
        w.call(&bot, "send_message", json!({ "to": id, "decision": "allow" })).expect("again");
        assert_eq!((cards(&w, &me).len(), heard.lock().unwrap().len()), (1, 1));

        w.turns.respond(&me, card.request_id, ApprovalDecision::Always).expect("the user allows");
        w.settle(&id);
        assert!(has_said(&w, &id, "decision: accept") && !has_said(&w, &id, "acceptForSession"), "one yes became a standing one");
        assert!(w.blocks(&id).iter().any(|block| block.text.starts_with("The user allowed: ")));
        assert!(the_card(&w, &me).decided.is_some());
        assert_eq!(w.row(&me).pending_confirms, 0);
        assert!(w.turns.open_cards(&me).is_empty());
        let late = w.turns.respond(&me, card.request_id, ApprovalDecision::Deny);
        assert!(late.is_err_and(|e| e.contains("already answered")));
        w.settle(&me);
    }

    /// A no gives nothing away, so a parent on auto says it by itself, before
    /// or after it asked the user, and the card goes with it.
    #[test]
    fn a_parent_on_auto_denies_by_itself_and_takes_its_card_down() {
        let w = world();
        let heard = user_asks(&w);
        let bot = w.session("bot", "Careful", "auto");
        let me = bot.session_id().unwrap().to_string();
        w.busy(&bot, 3.0);
        let (id, _) = w.codex(&bot, "ASK", Some("auto"));
        until_asking(&w, &id);
        let denied = w.call(&bot, "send_message", json!({ "to": id, "decision": "deny" })).expect("deny");
        assert_eq!(denied["delivery"], "answered", "{denied}");
        w.settle(&id);
        assert!(has_said(&w, &id, "decision: decline"));
        assert!(heard.lock().unwrap().is_empty() && cards(&w, &me).is_empty());

        w.call(&bot, "send_message", json!({ "to": id, "text": "ASK again" })).expect("another turn");
        until_asking(&w, &id);
        w.call(&bot, "send_message", json!({ "to": id, "decision": "allow" })).expect("asks the user");
        assert_eq!(w.row(&me).pending_confirms, 1);
        w.call(&bot, "send_message", json!({ "to": id, "decision": "deny" })).expect("deny");
        assert!(the_card(&w, &me).decided.is_some(), "the card stayed up");
        assert_eq!(w.row(&me).pending_confirms, 0);
        w.settle(&id);
        w.settle(&me);
    }

    /// Stopping the subagent takes its card down: a yes then would reach nobody.
    #[test]
    fn a_card_goes_when_its_subagent_stops() {
        let w = world();
        let bot = w.session("bot", "Careful", "auto");
        let me = bot.session_id().unwrap().to_string();
        w.busy(&bot, 2.0);
        let (id, _) = w.codex(&bot, "ASK", Some("auto"));
        until_asking(&w, &id);
        w.call(&bot, "send_message", json!({ "to": id, "decision": "allow" })).expect("asks the user");
        let card = the_card(&w, &me);
        w.call(&bot, "stop_session", json!({ "session": id })).expect("stop");
        until("the card goes", || the_card(&w, &me).decided.is_some());
        assert_eq!(w.row(&me).pending_confirms, 0);
        assert!(w.turns.respond(&me, card.request_id, ApprovalDecision::Allow).is_err());
        w.settle(&me);
    }

    /// What a daemon left up when it stopped asks for something that went with it.
    #[test]
    fn a_start_takes_down_the_cards_the_last_daemon_left() {
        let w = world();
        let me = w.session("bot", "Careful", "auto").session_id().unwrap().to_string();
        let card = crew_protocol::HarnessEvent::ApprovalRequested {
            request_id: 41,
            name: "bash".into(),
            title: "touch asked.txt".into(),
            input: None,
            always: Some(false),
            remember: None,
            subagent: Some(crew_protocol::SubagentRef { id: "gone".into(), name: "codex: build".into() }),
        };
        w.turns.transcripts().apply(&me, card);
        crate::store::set(w.turns.store(), format!("{}{me}:41", crate::turns::CARD_KEY), "gone".into()).unwrap();
        assert_eq!(w.row(&me).pending_confirms, 1);
        w.turns.sweep_cards();
        assert!(the_card(&w, &me).decided.is_some());
        assert_eq!(w.row(&me).pending_confirms, 0);
    }

    /// Two at once: each is read and decided, the oldest first, and answering one says what is left.
    #[test]
    fn two_approvals_at_once_are_both_decided() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&shell, "BOTH", Some("ask"));
        until("both are asked", || letters_to(&w, shell.session_id().unwrap(), "approval") == 2);
        let first = w.call(&shell, "send_message", json!({ "to": id, "decision": "allow" })).expect("first");
        assert!(first["note"].as_str().unwrap().contains("touch second.txt"), "{first}");
        let second = w.call(&shell, "send_message", json!({ "to": id, "decision": "deny" })).expect("second");
        assert!(!second["note"].as_str().unwrap().contains("It also waits"), "{second}");
        w.settle(&id);
        assert!(has_said(&w, &id, "decisions: accept, decline"), "{:?}", w.blocks(&id).last());
    }

    /// A question goes to the parent whatever its autonomy: it wrote the task.
    #[test]
    fn a_question_goes_to_a_parent_on_auto_too() {
        let w = world();
        let bot = w.session("bot", "Careful", "auto");
        let me = bot.session_id().unwrap().to_string();
        let (id, _) = w.codex(&bot, "QUESTION", Some("auto"));
        until_asking(&w, &id);
        assert_eq!(letters_from(&w, &id, "question"), 1, "the parent was not asked");
        assert_eq!(w.row(&id).last_event.and_then(|event| event.asks_of).as_deref(), Some("parent"));
        assert_eq!(w.peer(&bot, &id)["status"], "question");
        w.heard(&me, &id);
        w.settle(&me);
    }

    /// A parent waiting on its child with wait: true that cannot allow what it
    /// asks is handed it all the same, and told where allowing takes it.
    #[test]
    fn a_wait_returns_an_approval_past_the_parents_autonomy() {
        let w = world();
        let (fake, _) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let bot = w.session("bot", "Lead", "auto");
        let out = w
            .call(
                &bot,
                "delegate",
                json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": "ASK", "wait": true, "timeout_s": 20 }),
            )
            .expect("start");
        assert_eq!(out["status"], "approval", "{out}");
        assert!(out["note"].as_str().unwrap().contains("allow asks the user"), "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        w.call(&bot, "send_message", json!({ "to": id, "decision": "deny" })).expect("deny");
        w.settle(&id);
        w.settle(bot.session_id().unwrap());
    }

    /// A chat that waits on its subagent is the one that must answer what
    /// goes up to it from further down: the wait hands it over.
    #[test]
    fn a_wait_returns_what_comes_up_from_below() {
        let w = world();
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        // Longer than any of this takes on a busy machine: a turn that ended would pass the question up by itself.
        w.busy(&bot, 60.0);
        // Named, or its name would be its prompt, and the fake below it would take the `SLEEP` from there.
        let started = w.call(&bot, "delegate", json!({ "provider": "opencode", "prompt": "SLEEP 60", "name": "Middle" }));
        let mid = started.expect("start")["id"].as_str().expect("id").to_string();
        // At work already: a question that came before its turn would be the turn.
        until_tool(&w, &bot, &mid);
        let mid_caller = Caller::from_session(w.row(&mid));
        let (leaf, _) = w.codex(&mid_caller, "QUESTION", Some("auto"));
        until_asking(&w, &leaf);
        // As a subagent on its way up does it: what it cannot answer goes on.
        let ask = w.turns.ask_of(&leaf, true).expect("the question");
        assert_eq!(w.turns.raise(&ask, &w.row(&mid)), Ok(Raised::To("Lead".into())));
        let out = w.tools.await_turn(&bot, &w.row(&mid), Duration::from_secs(5)).expect("wait");
        assert_eq!((out["status"].clone(), out["from"]["id"].clone()), (json!("question"), json!(leaf)), "{out}");
        assert_eq!(mailbox::waiting(w.turns.store(), &me).unwrap().len(), 0, "the letter would say it again");
        w.call(&bot, "send_message", json!({ "to": leaf, "text": "Blue" })).expect("answer");
        w.settle(&leaf);
        w.turns.stop(&mid).expect("stop");
        w.turns.stop(&me).expect("stop");
        w.settle(&mid);
        w.settle(&me);
    }

    /// A chat the user drives that waits for its plan's limit keeps what its
    /// subagent asks in its box, and the subagent waits with it: the user
    /// comes to that chat, and is told nothing for the subagent.
    #[test]
    fn what_waits_on_a_held_chat_waits_in_its_box() {
        let w = world();
        let heard = user_asks(&w);
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        w.hold(&me);
        let (id, _) = w.codex(&bot, "ASK", Some("ask"));
        until_asking(&w, &id);
        assert!(heard.lock().unwrap().is_empty(), "the user was asked for a subagent");
        let waiting = mailbox::waiting(w.turns.store(), &me).unwrap();
        assert_eq!(waiting.iter().filter(|letter| letter.kind == mailbox::APPROVAL).count(), 1, "{waiting:?}");
        assert_eq!(w.peer(&bot, &id)["status"], "approval");
        // Its own chat still takes an answer.
        let ask = w.turns.ask_of(&id, false).expect("the approval");
        w.turns.respond(&id, ask.request_id, ApprovalDecision::Deny).expect("deny");
        assert_eq!(mailbox::waiting_count(w.turns.store(), &me).unwrap(), 0, "answered, and still in the box");
        w.settle(&id);
        w.settle(&me);
    }

    /// A session of the user's that started a subagent decides for it what
    /// its autonomy covers. This one is held, so the approval waits in its
    /// box and wakes nobody; the parent may still decide it.
    #[test]
    fn a_terminal_parent_decides_what_its_autonomy_covers() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let (id, _) = w.codex(&shell, "ASK", Some("ask"));
        until_asking(&w, &id);
        assert_eq!(w.peer(&shell, &id)["status"], "approval");
        assert_eq!(mailbox::waiting_count(w.turns.store(), shell.session_id().unwrap()).unwrap(), 1, "a held parent was woken");
        let out = w.call(&shell, "send_message", json!({ "to": id, "decision": "allow" })).expect("allow");
        assert_eq!(out["delivery"], "answered", "{out}");
        w.settle(&id);
    }

    /// A parent waiting on its child with wait: true is handed the approval
    /// it may decide, rather than sitting on it until the timeout.
    #[test]
    fn a_wait_returns_early_on_an_approval_the_parent_may_decide() {
        let w = world();
        let (fake, _) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let bot = w.session("bot", "Lead", "full");
        let out = w
            .call(&bot, "delegate", json!({ "provider": "codex", "model": "gpt-5.6-luna", "prompt": "ASK", "autonomy": "ask", "wait": true, "timeout_s": 20 }))
            .expect("start");
        assert_eq!(out["status"], "approval", "{out}");
        assert!(out["approval"].as_str().unwrap().contains("touch asked.txt"), "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        assert_eq!(w.call(&bot, "send_message", json!({ "to": id, "decision": "deny" })).expect("deny")["delivery"], "answered");
        let done = w.wait(&bot, &id, json!({}));
        assert_eq!(done["sessions"][0]["result"], "report: ASK + decision: decline", "{done}");
        w.settle(bot.session_id().unwrap());
    }

    /// Decisions 6 to 8: `start_session` makes a top-level session in the chat
    /// view, fixed at creation, that is the user's: nobody's child, not capped,
    /// not reaped, owed no report. It records who launched it, and its first
    /// prompt arrives in an envelope that names the launcher.
    #[test]
    fn start_session_makes_a_top_level_chat_session_that_reports_to_nobody() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        let out = w
            .call(&bot, "start_session", json!({ "provider": "claude", "prompt": "Carry on with the plan: step 2.", "worktree": "new", "name": "Auth refactor" }))
            .expect("start");
        assert_eq!((out["kind"].clone(), out["status"].clone()), (json!("session"), json!("starting")), "{out}");
        assert!(out["note"].as_str().unwrap().contains("returns its result to nobody"), "{out}");
        let id = out["id"].as_str().unwrap().to_string();
        let row = w.row(&id);
        assert_eq!((row.kind.as_str(), row.parent_id.as_deref()), ("terminal", None));
        assert_eq!(row.launched_by.as_deref(), Some(me.as_str()));
        assert!(row.worktree.as_deref().is_some_and(|tree| tree.contains("crew-auth-refactor-")), "{row:?}");
        assert_eq!(out["worktree"], json!(row.worktree));
        assert!(w.made.lock().unwrap().contains(&id), "the window was not told");
        w.settle(&id);

        // The first prompt is a message from the launcher, in the envelope that names it.
        let first = w.claude_inputs().into_iter().next().expect("the CLI was never handed a prompt");
        assert!(first[0].1.starts_with(&format!("<message from=\"Lead\" id=\"{me}\" kind=\"bot\"")), "{first:?}");
        assert!(first[0].1.contains(&format!("Answer with `send_message` to `{me}`")), "{first:?}");
        assert!(first[0].1.trim_end().ends_with("Carry on with the plan: step 2.\n</message>"), "{first:?}");
        let said = w.blocks(&id).into_iter().find(|block| block.role == BlockRole::User).expect("the prompt");
        assert_eq!(said.text, "Carry on with the plan: step 2.");
        assert_eq!(said.from_bot.map(|from| from.id), Some(me.clone()));
        // The prompt is the session's first letter, from the bot that started it.
        assert_eq!(said.letter_kind, Some(crew_protocol::LetterKind::Started));

        // Listed for what it is, and the launcher's chat says it started it.
        let peer = w.peer(&bot, &id);
        assert_eq!(
            (peer["type"].clone(), peer["launched_by"].clone(), peer.get("write").cloned()),
            (json!("session"), json!("you"), None),
            "{peer}"
        );
        assert!(peer.get("parent").is_none(), "{peer}");
        let blocks = w.turns.transcripts().since(&me, 0).0;
        assert!(blocks.iter().any(|b| b.text.contains(&format!("Started session Auth refactor ({id})"))), "{blocks:?}");

        // It returns its result to nobody, and launching grants nothing: no report, no
        // event, no stopping it (reading is open to anyone in the workspace).
        assert_eq!(letters_from(&w, &id, "report"), 0);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &me).unwrap(), 0);
        assert!(session_events::latest(w.turns.store(), &id).unwrap().is_none());
        let out = w.call(&bot, "stop_session", json!({ "session": id }));
        assert!(out.is_err_and(|e| e.contains("session of the user's")));
        assert_eq!(session_events::seen(w.turns.store(), &id).unwrap(), 0);
        w.call(&bot, "read_session", json!({ "session": id })).expect("read");
        assert_eq!(session_events::seen(w.turns.store(), &id).unwrap(), 0, "a launcher's read moved seen");
        // The user has it in their chat like any session of theirs.
        assert_eq!(w.say(&w.row(&id), "and then?").status, "done");
    }

    /// Decisions 1 and 6: no `owner`, no wait; and a separate session is not
    /// counted against anyone.
    #[test]
    fn independent_sessions_are_not_counted_against_their_launcher() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let shell = w.session("terminal", "shell", "full");
        for tool in ["delegate", "start_session"] {
            let out = w.call(&shell, tool, json!({ "provider": "claude", "prompt": "x", "owner": "user" }));
            assert!(out.is_err_and(|e| e.contains("owner is gone")), "{tool}");
        }
        let ids: Vec<String> = (0..5)
            .map(|n| {
                let out = w
                    .call(&shell, "start_session", json!({ "provider": "claude", "prompt": format!("job {n}") }))
                    .expect("start");
                out["id"].as_str().unwrap().to_string()
            })
            .collect();
        for id in &ids {
            w.settle(id);
        }
        assert!(w.live_of(shell.session_id().unwrap()).is_empty(), "a session of the user's counted against its launcher");
        assert!(ids.iter().all(|id| w.row(id).status != "exited"));
    }

    /// Decision 3: a report goes to whoever started the turn. The parent's
    /// prompt and messages report to it; a turn the user starts by writing in
    /// the subagent's tab returns its result only to the user.
    #[test]
    fn a_report_goes_to_whoever_started_the_turn() {
        let w = world();
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        let child = w.start(&bot, "x");
        w.settle(&child);
        until("the first report", || letters_from(&w, &child, "report") == 1);
        w.heard(&me, &child);
        w.settle(&me);

        let before = w.row(&child).cursor;
        w.type_to(&w.row(&child), "use the new client", None, None);
        w.settle(&child);
        until("the user's turn to be written as an event", || w.row(&child).cursor > before);
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(letters_from(&w, &child, "report"), 1, "the user's turn was reported to the parent");
        assert!(mailbox::waiting(w.turns.store(), &me).unwrap().is_empty());
        // The event is still there for a wait that wants it.
        assert_eq!(session_events::latest(w.turns.store(), &child).unwrap().unwrap().kind, "turn");

        // The parent writes to it, and that turn is the parent's.
        w.call(&bot, "send_message", json!({ "to": child, "text": "and the signup" })).expect("send");
        w.settle(&child);
        until("the parent's turn to be reported", || letters_from(&w, &child, "report") == 2);
    }

    /// Decision 13: a steer and a turn read one envelope: the sender's name and
    /// id, what kind of sender it is, how to answer and that no answer is needed.
    /// Only the time a waiting letter was written differs.
    #[test]
    fn a_steer_and_a_turn_read_the_same_envelope() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let from = crew_protocol::BotRef { id: "s1".into(), name: "Sender".into(), kind: Some("session".into()), machine: None };
        let steer = w.turns.steer_text(&id, &from, "look at the diff");
        let letter = mailbox::Letter::new(&id, &from, "look at the diff", mailbox::MESSAGE, None);
        let turn = mailbox::render(&letter, w.row(&id).parent_id.as_deref(), None);
        let untimed = match turn.split_once(" at=\"") {
            Some((head, rest)) => format!("{head}{}", rest.split_once('"').map_or("", |(_, tail)| tail)),
            None => turn.clone(),
        };
        assert_eq!(steer, untimed);
        for said in
            ["<message from=\"Sender\" id=\"s1\" kind=\"session\">", "Answer with `send_message` to `s1`", "No answer is needed"]
        {
            assert!(steer.contains(said), "{said}: {steer}");
        }
        // The parent's own, which answers by its report.
        let from_parent = crate::caller::Caller::from_session(w.row(parent.session_id().unwrap())).sender();
        let steered = w.turns.steer_text(&id, &from_parent, "more");
        assert!(steered.contains("your result at the end of this turn reaches it"), "{steered}");
    }

    /// The bot reads a context that is its own subagent's, that is not stale
    /// and that is not 0.
    #[test]
    fn a_subagents_context_is_not_shown_stale_or_zero_or_to_anyone_but_its_parent() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let other = w.session("bot", "Other", "full");
        let id = w.start(&bot, "find it");
        w.settle(&id);
        let shown = |w: &World, who: &Caller| w.peer(who, &id);
        let set = |used: u64, stale: Option<bool>| {
            w.turns
                .record_context(&id, crew_protocol::ContextReading { used, window: Some(200_000), auto_compact_at: None, stale });
        };
        set(48_210, None);
        assert_eq!(shown(&w, &bot)["context_used"], json!(48_210));
        // Somebody else's subagent: nothing.
        assert!(shown(&w, &other).get("context_used").is_none(), "{}", shown(&w, &other));
        // Stale, after a compaction: nothing, not the old number.
        set(48_210, Some(true));
        assert!(shown(&w, &bot).get("context_used").is_none(), "{}", shown(&w, &bot));
        // A 0 is not a reading.
        set(0, None);
        assert!(shown(&w, &bot).get("context_used").is_none(), "{}", shown(&w, &bot));
    }

    /// A subagent's context is a datum in the three places the bot reads of it
    /// (`list_peers`, the result of `send_message`, its result's envelope) and
    /// in the JSON of `delegate` with `wait`, once it has been read: never
    /// before, and never as a 0.
    #[test]
    fn a_subagents_context_shows_where_the_bot_reads_of_it_once_it_has_a_reading() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let id = w.start(&bot, "find it");
        w.settle(&id);
        let peer = |w: &World| w.peer(&bot, &id);
        let from = crew_protocol::BotRef { id: id.clone(), name: "kid".into(), kind: Some("session".into()), machine: None };
        let unread = |value: &Value| value.get("context_used").is_none();

        // No reading: nothing is shown, in any of the places.
        w.turns.forget_context(&id);
        assert!(unread(&peer(&w)), "{}", peer(&w));
        let sent = w.call(&bot, "send_message", json!({ "to": id, "text": "more" })).expect("send");
        assert!(unread(&sent), "{sent}");
        w.settle(&id);
        w.turns.forget_context(&id);
        let letter = mailbox::Letter::new("p1", &from, "done", mailbox::REPORT, None);
        assert!(!mailbox::render(&letter, None, w.turns.context_used_by(&from)).contains("context_used"));

        // A reading: the context it holds, as it is.
        w.turns.record_context(
            &id,
            crew_protocol::ContextReading { used: 48_210, window: Some(200_000), auto_compact_at: None, stale: None },
        );
        assert_eq!(peer(&w)["context_used"], json!(48_210));
        let sent = w.call(&bot, "send_message", json!({ "to": id, "text": "and this" })).expect("send");
        assert_eq!(sent["context_used"], json!(48_210), "{sent}");
        w.settle(&id);
        w.turns.record_context(
            &id,
            crew_protocol::ContextReading { used: 48_210, window: Some(200_000), auto_compact_at: None, stale: None },
        );
        let enveloped = mailbox::render(&letter, None, w.turns.context_used_by(&from));
        assert!(enveloped.starts_with(&format!("<result from=\"kid\" id=\"{id}\" context_used=\"48210\">")), "{enveloped}");

        // The wait of delegate has no envelope: it is a field.
        w.settle(&id);
        w.call(&bot, "send_message", json!({ "to": id, "text": "once more" })).expect("send");
        let row = w.row(&id);
        let waited = w.tools.await_turn(&bot, &row, Duration::from_secs(20)).expect("wait");
        // The turn that just ended read its own context: that is what is shown.
        let held = w.turns.context(&id).expect("read").used;
        assert_eq!(waited["context_used"], json!(held), "{waited}");
    }

    #[test]
    fn autonomy_is_never_above_the_callers() {
        let w = world();
        let auto = w.session("terminal", "auto", "auto");
        let full = w.call(&auto, "delegate", json!({ "provider": "opencode", "prompt": "x", "autonomy": "full" }));
        assert!(full.is_err_and(|e| e.contains("Your autonomy is auto, so a session you start cannot have full")));
        let odd = w.call(&auto, "delegate", json!({ "provider": "opencode", "prompt": "x", "autonomy": "yolo" }));
        assert!(odd.is_err_and(|e| e.contains("auto or full")));
        // Levels Crew no longer has are auto, from a model that still names them.
        for wanted in ["ask", "edits"] {
            let out =
                w.call(&auto, "delegate", json!({ "provider": "opencode", "prompt": "x", "autonomy": wanted })).expect("start");
            assert_eq!(out["autonomy"], "auto");
            w.settle(out["id"].as_str().unwrap());
        }
        let inherits = w.start(&auto, "y");
        assert_eq!(w.row(&inherits).autonomy, "auto");
        w.settle(&inherits);
    }

    /// What a model reads about `send_message` is the same for every session,
    /// and nothing a model reads names a tool that is gone.
    #[test]
    fn what_a_model_reads_names_only_the_tools_there_are() {
        let w = world();
        let toolbox = crate::tools::Toolbox::default();
        toolbox.register(w.tools.clone());
        let shell = w.session("terminal", "shell", "full");
        let bot = w.session("bot", "Planner", "full");
        let host = crate::tools::Host {
            store: w.turns.store(),
            transcripts: w.turns.transcripts(),
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let listed = crate::tools::handle(&host, &shell, "tools/list", json!({})).expect("list");
        let send = listed["tools"].as_array().unwrap().iter().find(|t| t["name"] == "send_message").expect("send_message");
        let said = send["description"].as_str().unwrap();
        assert!(said.contains("any but yourself, and none") && said.contains("more autonomy"), "{send}");
        assert!(!said.contains("You cannot receive a reply"), "{send}");
        for caller in [&shell, &bot, &w.user()] {
            let said = format!(
                "{}{}",
                crate::tools::handle(&host, caller, "tools/list", json!({})).unwrap(),
                crate::tools::instructions(&toolbox, caller)
            );
            for gone in crate::tools::REMOVED_TOOLS {
                assert!(!said.contains(gone), "{gone}: {said}");
            }
        }
    }

    /// Every letter has one id from the sender's side to the reader's: the
    /// prompt a session was started on, a message, the report back. The
    /// reader's block and the starter's line carry it, and the pair's thread
    /// lists them in the order they were written, both ways.
    #[test]
    fn a_letter_has_one_id_from_its_sender_to_its_reader_and_the_thread() {
        let w = world();
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        let started = w
            .call(&bot, "delegate", json!({ "provider": "opencode", "prompt": "fix the login", "name": "Auth" }))
            .expect("start");
        let child = started["id"].as_str().unwrap().to_string();
        let first = started["letter_id"].as_str().expect("start_session names its letter").to_string();
        w.settle(&child);
        w.heard(&me, &child);
        w.settle(&me);
        let sent = w.call(&bot, "send_message", json!({ "to": child, "text": "and the signup" })).expect("send");
        let second = sent["letter_id"].as_str().expect("send_message names its letter").to_string();
        w.settle(&child);
        w.heard_times(&me, &child, 2);
        w.settle(&me);

        let read: Vec<String> = w
            .turns
            .transcripts()
            .since(&child, 0)
            .0
            .into_iter()
            .filter(|block| block.role == crew_protocol::BlockRole::User)
            .filter_map(|block| block.letter_id)
            .collect();
        assert_eq!(read, [first.clone(), second.clone()]);
        let lead = w.turns.transcripts().since(&me, 0).0;
        let line = lead.iter().find(|block| block.letter_id.as_deref() == Some(first.as_str())).expect("the starter's line");
        assert!(line.text.starts_with("Delegated to subagent Auth"), "{}", line.text);
        // The reports came back as letters too, and the bot's blocks say which.
        let reports: Vec<&Block> = lead.iter().filter(|block| block.from_bot.as_ref().is_some_and(|f| f.id == child)).collect();
        assert_eq!(reports.len(), 2);
        assert!(reports.iter().all(|block| block.letter_id.is_some()));
        assert!(reports.iter().all(|block| block.letter_kind == Some(crew_protocol::LetterKind::Report)));

        let page = mailbox::thread(w.turns.store(), &child, &me, None, None).expect("thread");
        let shape: Vec<(String, &str, &str)> =
            page.letters.iter().map(|letter| (letter.from.id.clone(), letter.kind.as_str(), letter.state.as_str())).collect();
        assert_eq!(
            shape,
            [
                (me.clone(), "message", "delivered"),
                (child.clone(), "report", "delivered"),
                (me.clone(), "message", "delivered"),
                (child.clone(), "report", "delivered"),
            ]
        );
        assert_eq!((page.letters[0].id.as_str(), page.letters[2].id.as_str()), (first.as_str(), second.as_str()));
        assert_eq!((page.letters[0].to.name.as_str(), page.letters[0].to.kind.as_deref()), ("Auth", Some("session")));
        assert!(!page.more);
        let older = mailbox::thread(w.turns.store(), &me, &child, Some(&second), Some(1)).expect("page");
        assert_eq!((older.letters.len(), older.letters[0].kind.as_str(), older.more), (1, "report", true));

        let pairs = mailbox::pairs(w.turns.store(), &me).expect("pairs");
        assert_eq!(pairs.len(), 1);
        assert_eq!((pairs[0].peer.id.as_str(), pairs[0].with.is_none(), pairs[0].count), (child.as_str(), true, 4));
        assert_eq!(pairs[0].last.kind, "report");
        assert!(mailbox::pending(w.turns.store(), &me).expect("pending").is_empty());
    }

    /// The user writing to a bot's child from its chat is a letter too: the
    /// child's block carries it, the parent's chat has a line for it, and the
    /// parent's Conversations list the pair "You ⇄ child".
    #[test]
    fn the_user_writing_to_a_child_is_a_pair_its_parent_sees() {
        let w = world();
        let bot = w.session("bot", "Lead", "full");
        let me = bot.session_id().unwrap().to_string();
        let child = w.start(&bot, "x");
        w.settle(&child);
        w.heard(&me, &child);
        w.settle(&me);
        let row = w.row(&child);
        w.turns
            .start_by_user(TurnStart {
                session_id: child.clone(),
                cwd: session::cwd(w.turns.store(), &row).unwrap(),
                text: "use the new client".into(),
                files: None,
                mentions: None,
                hidden: None,
                from_bot: None,
                sent_at: None,
                nonce: None,
                letter_id: Some("forged".into()),
                mode: None,
                command: None,
                skills: None,
            })
            .expect("start");
        w.settle(&child);
        let block = w
            .turns
            .transcripts()
            .since(&child, 0)
            .0
            .into_iter()
            .rfind(|block| block.role == crew_protocol::BlockRole::User && block.text == "use the new client")
            .expect("the user's block");
        let id = block.letter_id.expect("a letter id");
        assert_ne!(id, "forged", "the window does not pick letter ids");
        assert!(block.from_bot.is_none(), "the user's own words, not a letter's bubble");
        let note = w.turns.transcripts().since(&me, 0).0.into_iter().find(|b| b.letter_id.as_deref() == Some(id.as_str()));
        assert_eq!(note.map(|b| b.text), Some(format!("You wrote to {}", row.name)));

        let pairs = mailbox::pairs(w.turns.store(), &me).expect("pairs");
        let theirs = pairs.iter().find(|pair| pair.with.is_some()).expect("You ⇄ child");
        assert_eq!((theirs.peer.kind.as_deref(), theirs.peer.name.as_str()), (Some("user"), "You"));
        assert_eq!(theirs.with.as_ref().map(|to| to.id.as_str()), Some(child.as_str()));
        let page = mailbox::thread(w.turns.store(), "user", &child, None, None).expect("thread");
        assert_eq!(page.letters.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), [id.as_str()]);
        assert_eq!(page.letters[0].state, "delivered");
        // From the child's side the user is a pair of its own.
        let mine = mailbox::pairs(w.turns.store(), &child).expect("pairs");
        assert!(mine.iter().any(|pair| pair.peer.kind.as_deref() == Some("user") && pair.with.is_none()));
    }

    /// A steer is a letter claimed by the turn it goes into: delivered once
    /// read, with its id on the block where the model read it.
    #[test]
    fn a_steer_is_a_letter_delivered_where_it_was_read() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "SLEEP 2" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        for _ in 0..400 {
            if w.row(&id).provider_session_id.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        std::thread::sleep(Duration::from_millis(300));
        let steered = w.call(&parent, "send_message", json!({ "to": id, "text": "and this", "steer": true })).expect("steer");
        assert_eq!(steered["delivery"], "steered", "{steered}");
        let letter = steered["letter_id"].as_str().expect("a letter id").to_string();
        w.settle(&id);
        let block = w.turns.transcripts().since(&id, 0).0.into_iter().find(|b| b.text == "and this").expect("the steer");
        assert_eq!(block.letter_id.as_deref(), Some(letter.as_str()));
        let page = mailbox::thread(w.turns.store(), parent.session_id().unwrap(), &id, None, None).expect("thread");
        let steer = page.letters.iter().find(|l| l.id == letter).expect("in the thread");
        assert_eq!(steer.state, "delivered");
    }

    /// Steers that came close together are replayed by Claude as one message,
    /// a text block each: each letter is still delivered, and shows where it
    /// was read, under the envelope of its kind.
    #[test]
    fn steers_replayed_as_one_message_are_each_delivered() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "SLEEP 2 MERGE" })).expect("start");
        let id = started["id"].as_str().unwrap().to_string();
        for _ in 0..400 {
            if w.row(&id).provider_session_id.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        std::thread::sleep(Duration::from_millis(300));
        let first = w.call(&parent, "send_message", json!({ "to": id, "text": "first note", "steer": true })).expect("steer");
        let second = w.call(&parent, "send_message", json!({ "to": id, "text": "second note", "steer": true })).expect("steer");
        assert_eq!((first["delivery"].as_str(), second["delivery"].as_str()), (Some("steered"), Some("steered")));
        w.settle(&id);
        let blocks = w.turns.transcripts().since(&id, 0).0;
        for (text, sent) in [("first note", &first), ("second note", &second)] {
            let letter = sent["letter_id"].as_str().expect("a letter id");
            let block = blocks.iter().find(|b| b.text == text).unwrap_or_else(|| panic!("{text} was read: {blocks:?}"));
            assert_eq!(block.letter_id.as_deref(), Some(letter));
            let page = mailbox::thread(w.turns.store(), parent.session_id().unwrap(), &id, None, None).expect("thread");
            assert_eq!(page.letters.iter().find(|l| l.id == letter).expect("in the thread").state, "delivered", "{text}");
        }
    }

    // ---- The user's own session: a session of the user's, driven by Crew ----

    impl World {
        /// A top-level session, which Crew drives.
        fn user_session(&self, provider: &str, model: &str, autonomy: &str) -> Session {
            session::create(
                self.turns.store(),
                self.workspace.clone(),
                "terminal".into(),
                "mine".into(),
                provider.into(),
                model.into(),
                String::new(),
                autonomy.into(),
            )
            .expect("user session")
        }

        /// What the user types in the window, and the wait for the turn to end.
        fn say(&self, row: &Session, text: &str) -> Session {
            self.type_to(row, text, None, None);
            self.settle(&row.id)
        }

        /// Claude's side of a conversation `id` having been written in the
        /// folder the sessions run in: the CLI's jsonl, under a home of this
        /// test's own.
        fn claude_wrote(&self, id: &str) {
            let home = self.dir.join("home");
            self.turns.override_claude_home(&home);
            let folder = home.join(".claude/projects").join(crate::claude_title::project_slug(&self.dir.to_string_lossy()));
            std::fs::create_dir_all(&folder).expect("folder");
            std::fs::write(folder.join(format!("{id}.jsonl")), "{\"type\":\"user\",\"message\":{\"content\":\"hi\"}}\n")
                .expect("jsonl");
        }

        fn blocks(&self, id: &str) -> Vec<Block> {
            self.turns.transcripts().since(id, 0).0
        }
    }

    /// The user's session is their CLI on Crew's protocol: it keeps one process
    /// across their messages, on the conversation Crew's own id names, and the
    /// status it ends on is the one a session they watch has.
    #[test]
    fn a_users_session_runs_its_turns_on_one_claude_process() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");

        let first = w.say(&mine, "remember 4817");
        assert_eq!(first.status, "done");
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()]);
        assert!(w.turns.idle_since(&mine.id).is_some());
        w.say(&mine, "what number?");

        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 1, "{launches:?}");
        assert_eq!(after_flag(&launches[0], "--session-id"), Some(mine.id.clone()));
        assert!(after_flag(&launches[0], "--resume").is_none(), "{}", launches[0]);
        assert_eq!(w.row(&mine.id).provider_session_id, Some(mine.id.clone()));
        let text: Vec<String> = w.blocks(&mine.id).into_iter().map(|block| block.text).collect();
        assert!(text.contains(&"report: remember 4817".to_string()), "{text:?}");
        assert!(text.contains(&"report: what number?".to_string()), "{text:?}");
        assert_eq!(w.row(&mine.id).last_event, None, "nobody waits on a user's turn");
    }

    /// The user's own session carries on the same way when its process is
    /// killed mid-turn: the turn ends done, on the conversation it had, with
    /// no error for the user to read.
    #[test]
    fn a_users_turn_whose_process_dies_carries_on() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.claude_wrote(&mine.id);
        let row = w.say(&mine, "DIE once");
        assert_eq!(row.status, "done");
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(mine.id.clone()), "{}", launches[1]);
        let blocks = w.blocks(&mine.id);
        assert!(blocks.iter().any(|b| b.hidden == Some(true) && b.text.starts_with("Your process stopped")), "{blocks:?}");
        assert!(!blocks.iter().any(|b| b.text.contains("exited with code")), "{blocks:?}");
        assert!(
            !blocks.iter().any(|b| b.text.contains("Your final message is still your result")),
            "only a subagent has a result"
        );
    }

    /// A restart caught a bot that never bound a conversation: there is nothing
    /// to carry on, and what waits for it is handed over, not left in its box.
    #[test]
    fn a_bot_a_restart_cut_short_with_no_conversation_is_handed_its_letters() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let me = bot.session_id().unwrap().to_string();
        let shell = w.session("terminal", "Shell", "full");
        session::set_status(w.turns.store(), me.clone(), "starting".into()).unwrap();
        crate::mailbox::enqueue(w.turns.store(), &me, &shell.sender(), "tests pass").unwrap();
        w.turns.deliver_waiting();
        w.turns.resume_interrupted();
        assert!(w.heard(&me, shell.session_id().unwrap()).iter().any(|b| b.text == "tests pass"));
        w.settle(&me);
    }

    /// A restart of the daemon caught the user's own session mid-turn: it
    /// carries on as a subagent does, in its conversation, told why in a
    /// hidden message.
    #[test]
    fn a_users_turn_a_restart_cut_short_carries_on() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.claude_wrote(&mine.id);
        w.say(&mine, "first");
        w.turns.release(&mine.id);
        // As the store leaves it when the daemon stopped mid-turn.
        session::set_status(w.turns.store(), mine.id.clone(), "starting".into()).unwrap();
        w.turns.resume_interrupted();
        assert_eq!(w.settle(&mine.id).status, "done");
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[1], "--resume"), Some(mine.id.clone()), "{}", launches[1]);
        let blocks = w.blocks(&mine.id);
        let told = blocks.iter().find(|b| b.text.starts_with("Crew restarted")).expect("told why");
        assert_eq!(told.hidden, Some(true));
    }

    /// The user's own CLI is told how Crew works where bots and subagents are, their
    /// settings loaded, and the question tool kept so its questions reach
    /// them. What the user wrote about the workspace goes in it.
    #[test]
    fn a_users_session_is_launched_with_its_prompt_and_the_users_settings() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.say(&mine, "hello");
        // The same CLI as a subagent, for comparison.
        let parent = w.session("terminal", "shell", "full");
        let started = w.call(&parent, "delegate", json!({ "provider": "claude", "prompt": "hello" })).expect("start");
        w.wait(&parent, started["id"].as_str().unwrap(), json!({}));

        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        let (user, subagent) = (&launches[0], &launches[1]);
        let argv: Vec<&str> = user["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        let told = after_flag(user, "--append-system-prompt").expect("a system prompt");
        assert!(told.starts_with("<session>") && !told.contains("<workspace name="), "{told}");
        assert!(argv.contains(&"--setting-sources=user,project,local"), "{argv:?}");
        assert_eq!(after_flag(user, "--permission-prompt-tool"), Some("stdio".to_string()), "{argv:?}");
        assert!(subagent["argv"].to_string().contains("--append-system-prompt"), "{subagent}");

        crate::workspace::set_description(w.turns.store(), &mine.workspace_id, "The client's shop.").unwrap();
        let next = w.user_session("claude", "", "full");
        w.say(&next, "hello");
        let launches = launched(&w.dir.join("claude-launch.log"));
        let told = after_flag(launches.last().unwrap(), "--append-system-prompt").expect("a system prompt");
        assert!(told.starts_with("<session>") && told.contains("The client's shop.\n</workspace>"), "{told}");
    }

    /// Claude refuses a new session under an id it holds, so a conversation
    /// the terminal view wrote is resumed, on the id the CLI is in now.
    #[test]
    fn a_users_claude_conversation_on_disk_is_resumed() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        let mine = w.user_session("claude", "", "ask");
        w.claude_wrote(&mine.id);
        w.say(&mine, "carry on");

        let moved = w.user_session("claude", "", "ask");
        session::set_provider_session(w.turns.store(), moved.id.clone(), "after-clear".into()).expect("bind");
        w.claude_wrote("after-clear");
        w.say(&moved, "carry on");

        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[0], "--resume"), Some(mine.id.clone()));
        assert_eq!(after_flag(&launches[1], "--resume"), Some("after-clear".to_string()));
        for launch in &launches {
            assert!(after_flag(launch, "--session-id").is_none(), "{launch}");
        }
    }

    /// Released after the idle time, the process is launched again by the next
    /// message, which resumes the conversation Claude has written by then.
    #[test]
    fn an_idle_users_claude_session_is_released_and_the_next_message_resumes_it() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.say(&mine, "remember 4817");
        w.claude_wrote(&mine.id);
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)), vec![mine.id.clone()]);
        assert!(w.turns.test_agents().running().is_empty());
        assert!(w.turns.idle_since(&mine.id).is_none());

        w.say(&mine, "what number?");
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(after_flag(&launches[0], "--session-id"), Some(mine.id.clone()));
        assert_eq!(after_flag(&launches[1], "--resume"), Some(mine.id.clone()));
    }

    /// Codex resumes the thread the session already has: its message is what the
    /// user typed, and how Crew works goes beside it, not in it.
    #[test]
    fn a_users_codex_session_resumes_its_thread_with_its_prompt_beside_the_message() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let mine = w.user_session("codex", "gpt-5.6-luna", "full");
        session::set_provider_session(w.turns.store(), mine.id.clone(), "thread-77".into()).expect("bind");
        w.say(&mine, "remember 4817");
        w.say(&mine, "what number?");

        let resumed = sent(&log, "thread/resume");
        assert_eq!(resumed.len(), 1, "{resumed:?}");
        assert_eq!(resumed[0]["threadId"], json!("thread-77"));
        assert!(sent(&log, "thread/start").is_empty());
        let turns = sent(&log, "turn/start");
        assert_eq!(turns.len(), 2, "{turns:?}");
        for (turn, text) in turns.iter().zip(["remember 4817", "what number?"]) {
            assert_eq!(turn["threadId"], json!("thread-77"));
            assert_eq!(turn["input"][0]["text"], json!(text), "{turn}");
            let told = turn["additionalContext"]["crew"]["value"].as_str().unwrap_or_default();
            assert!(told.starts_with("<session>"), "{turn}");
        }
        assert_eq!(launched(&log).len(), 1, "the second message started another app server");
    }

    /// A session with no thread yet opens one, and keeps its id to resume.
    #[test]
    fn a_users_codex_session_keeps_the_id_of_the_thread_it_opens() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let mine = w.user_session("codex", "gpt-5.6-luna", "full");
        let row = w.say(&mine, "hello");

        assert_eq!(sent(&log, "thread/start").len(), 1);
        assert!(sent(&log, "thread/resume").is_empty());
        let thread = sent(&log, "turn/start")[0]["threadId"].as_str().unwrap().to_string();
        assert_eq!(row.provider_session_id, Some(thread));
    }

    /// What the user types is the message: no "from the crew command line"
    /// header, and how Crew works is in the system prompt, whether it goes in as the
    /// turn, waits in the box behind one, or is steered into a running one.
    #[test]
    fn what_the_user_types_to_their_own_session_reaches_the_model_as_typed() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let coder = w.session("bot", "Coder", "full");
        let coder = coder.session_id().unwrap().to_string();
        let sender = crew_protocol::BotRef::bot(coder, "Coder");
        w.type_to(&mine, "SLEEP 1\nfix the parser", None, None);
        mailbox::enqueue(w.turns.store(), &mine.id, &mailbox::user(), "from me").expect("user letter");
        mailbox::enqueue(w.turns.store(), &mine.id, &sender, "from coder").expect("bot letter");
        // The box goes over when the turn ends, a moment after its status does.
        for _ in 0..400 {
            if w.launches().len() == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        w.settle(&mine.id);
        let launches = w.launches();
        assert_eq!(launches.len(), 2, "{launches:?}");
        assert_eq!(launches[0]["prompt"].as_str().map(str::trim_end), Some("SLEEP 1\nfix the parser"));
        assert!(launches[0]["system"].as_str().unwrap().starts_with("<session>"), "{launches:?}");
        // The box went over as one turn: the user's letter as typed, the bot's in its envelope.
        let batch = launches[1]["prompt"].as_str().unwrap();
        assert!(batch.starts_with("from me\n\n<message from=\"Coder\" id=\""), "{batch}");
        assert!(batch.trim_end().ends_with("from coder\n</message>"), "{batch}");
        let mine_in_transcript = w.blocks(&mine.id).into_iter().find(|block| block.text == "from me").expect("block");
        assert_eq!((mine_in_transcript.role, mine_in_transcript.from_bot), (BlockRole::User, None));

        let steer = w.turns.steer_text(&mine.id, &mailbox::user(), "and this");
        assert_eq!(steer, "and this");
        let wrapped = w.turns.steer_text(&mine.id, &sender, "and that");
        assert!(wrapped.starts_with("<message from=\"Coder\""), "{wrapped}");
    }

    /// A subagent is not the user's: what the user writes to it is mail, from
    /// the crew command line.
    #[test]
    fn what_the_user_steers_into_a_subagent_keeps_its_envelope() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "one");
        w.wait(&parent, &id, json!({}));
        let steer = w.turns.steer_text(&id, &mailbox::user(), "x");
        assert!(
            steer.starts_with("<message from=\"the user\" kind=\"user\">\nA person wrote this from the crew command line."),
            "{steer}"
        );
    }

    /// Nobody waits on the user's turn, so it ends as a bot's does: done until
    /// read, error with the message, and a stop leaves the box for them.
    #[test]
    fn a_users_turn_settles_like_a_bots() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        assert_eq!(w.say(&mine, "all well").status, "done");
        assert_eq!(w.say(&mine, "CRASH").status, "error");

        w.type_to(&mine, "SLEEP 5", None, None);
        mailbox::enqueue(w.turns.store(), &mine.id, &mailbox::user(), "after the stop").expect("enqueue");
        std::thread::sleep(Duration::from_millis(300));
        w.turns.stop(&mine.id).expect("stop");
        assert_eq!(w.settle(&mine.id).status, "idle");
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 1, "a stop must hold the box");
        assert_eq!(w.row(&mine.id).last_event, None);
    }

    /// A letter a restart left waiting for an idle chat session is delivered
    /// when the daemon comes up, as for a bot.
    #[test]
    fn a_letter_waiting_for_a_users_session_is_delivered_at_startup() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        mailbox::enqueue(w.turns.store(), &mine.id, &mailbox::user(), "left behind").expect("enqueue");
        w.turns.deliver_waiting();
        w.settle(&mine.id);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 0);
        assert_eq!(w.launches()[0]["prompt"].as_str().map(str::trim_end), Some("left behind"));
    }

    // ---- Sending while the session works: steered, or waiting in the queue ----

    impl World {
        /// What the user types in the window, as the daemon answers it, without
        /// waiting for the turn.
        fn type_to(
            &self,
            row: &Session,
            text: &str,
            mode: Option<&str>,
            files: Option<Vec<crew_protocol::AttachedFile>>,
        ) -> crew_protocol::TurnStarted {
            self.turns
                .start_by_user(TurnStart {
                    session_id: row.id.clone(),
                    cwd: self.dir.to_string_lossy().into_owned(),
                    text: text.into(),
                    files,
                    mentions: None,
                    hidden: None,
                    from_bot: None,
                    sent_at: None,
                    nonce: None,
                    letter_id: None,
                    mode: mode.map(str::to_string),
                    command: None,
                    skills: None,
                })
                .expect("start")
        }

        /// The same for a message that opens with a command or invokes skills.
        fn type_with(
            &self,
            row: &Session,
            text: &str,
            command: Option<&str>,
            skills: &[&str],
            mode: Option<&str>,
            files: Option<Vec<crew_protocol::AttachedFile>>,
        ) -> crew_protocol::TurnStarted {
            self.turns
                .start_by_user(TurnStart {
                    session_id: row.id.clone(),
                    cwd: self.dir.to_string_lossy().into_owned(),
                    text: text.into(),
                    files,
                    mentions: None,
                    hidden: None,
                    from_bot: None,
                    sent_at: None,
                    nonce: None,
                    letter_id: None,
                    mode: mode.map(str::to_string),
                    command: command.map(str::to_string),
                    skills: Some(skills.iter().map(|skill| skill.to_string()).collect())
                        .filter(|skills: &Vec<String>| !skills.is_empty()),
                })
                .expect("start")
        }

        /// Every user message the fake Claude was handed, each as its blocks
        /// `(type, text)` in the order they came.
        fn claude_inputs(&self) -> Vec<Vec<(String, String)>> {
            std::fs::read_to_string(self.dir.join("claude-input.log"))
                .unwrap_or_default()
                .lines()
                .map(|line| {
                    serde_json::from_str::<Vec<Value>>(line)
                        .expect("a logged message")
                        .iter()
                        .map(|block| {
                            (
                                block["type"].as_str().unwrap_or_default().to_string(),
                                block["text"].as_str().unwrap_or_default().to_string(),
                            )
                        })
                        .collect()
                })
                .collect()
        }

        /// The letters a session's queue shows the user: those the box holds and
        /// the transcript does not yet (a turn's own message is in both).
        fn waiting(&self, id: &str) -> Vec<crew_protocol::ThreadLetter> {
            let shown: Vec<String> = self.blocks(id).into_iter().filter_map(|block| block.letter_id).collect();
            mailbox::pending(self.turns.store(), id)
                .expect("pending")
                .into_iter()
                .filter(|letter| !shown.contains(&letter.id))
                .collect()
        }

        /// The same, each letter with the lane it is in.
        fn queue(&self, id: &str) -> Vec<(String, String)> {
            self.waiting(id).into_iter().map(|letter| (letter.text, letter.queue)).collect()
        }
    }

    /// Until `done` holds, which a turn that ends on its own thread makes true.
    fn until(what: &str, done: impl Fn() -> bool) {
        for _ in 0..400 {
            if done() {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("never {what}");
    }

    fn file(path: &str) -> crew_protocol::AttachedFile {
        crew_protocol::AttachedFile { name: "notes.md".into(), path: path.into(), kind: None, size: None }
    }

    /// Enter while a Claude turn works hands the message to the turn: the queue
    /// shows it as steering until the turn reads it, and the echo that says it
    /// did marks the letter delivered, where the user sees it in the transcript.
    #[test]
    fn a_message_sent_while_a_claude_users_turn_works_is_steered_and_its_echo_marks_it_delivered() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        assert_eq!(w.type_to(&mine, "SLEEP 2", None, None).delivery.as_deref(), Some("started"));
        until_claude_turn(&w, &mine.id);

        let steered = w.type_to(&mine, "and this", None, None);
        assert_eq!((steered.working, steered.delivery.as_deref()), (true, Some("steered")));
        let letter = steered.letter_id.expect("the letter it became");
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "steering".to_string())]);

        w.settle(&mine.id);
        assert!(w.queue(&mine.id).is_empty(), "the echo did not mark it delivered");
        let block = w.blocks(&mine.id).into_iter().find(|block| block.text == "and this").expect("the steer");
        assert_eq!((block.role, block.from_bot, block.letter_id), (BlockRole::User, None, Some(letter.clone())));
        let page = mailbox::thread(w.turns.store(), "", &mine.id, None, None).expect("thread");
        assert_eq!(page.letters.iter().find(|l| l.id == letter).map(|l| l.state.as_str()), Some("delivered"));
        assert!(w.blocks(&mine.id).iter().any(|block| block.text == "report: SLEEP 2 + and this"));
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "the steer started another process");
    }

    /// A bot's chat takes what the user writes while it works as a session's
    /// does: into the turn, as their own message and with no envelope.
    #[test]
    fn a_message_sent_while_a_claude_bots_turn_works_is_steered_as_the_users_own() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let bot = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "bot".into(),
            "Coder".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "full".into(),
        )
        .expect("bot");
        w.type_to(&bot, "SLEEP 2", None, None);
        until_claude_turn(&w, &bot.id);

        let steered = w.type_to(&bot, "and this", None, None);
        assert_eq!((steered.working, steered.delivery.as_deref()), (true, Some("steered")));
        assert_eq!(w.turns.steer_text(&bot.id, &mailbox::user(), "and this"), "and this");

        w.settle(&bot.id);
        assert!(w.queue(&bot.id).is_empty(), "the echo did not mark it delivered");
        let block = w.blocks(&bot.id).into_iter().find(|block| block.text == "and this").expect("the steer");
        assert_eq!((block.role, block.from_bot), (BlockRole::User, None));
        assert!(w.blocks(&bot.id).iter().any(|block| block.text == "report: SLEEP 2 + and this"));
    }

    /// Where the CLI takes nothing mid-turn, the bot's next turn is what the
    /// user wrote, as they wrote it.
    #[test]
    fn a_message_sent_while_a_bot_works_waits_for_its_next_turn() {
        let w = world();
        let bot = w.session("bot", "Coder", "full");
        let bot = w.row(bot.session_id().unwrap());
        w.type_to(&bot, "SLEEP 1", None, None);
        let queued = w.type_to(&bot, "after it", None, None);
        assert_eq!(queued.delivery.as_deref(), Some("queued"));
        assert_eq!(w.queue(&bot.id), [("after it".to_string(), "waiting".to_string())]);

        until("the queue went as the next turn", || w.launches().len() == 2);
        w.settle(&bot.id);
        let prompt = w.launches()[1]["prompt"].as_str().unwrap_or_default().to_string();
        assert!(prompt.trim_end().ends_with("after it") && !prompt.contains("<message "), "{prompt}");
        let block = w.blocks(&bot.id).into_iter().find(|block| block.text == "after it").expect("the message");
        assert_eq!((block.role, block.from_bot), (BlockRole::User, None));
    }

    fn text_block(text: &str) -> (String, String) {
        ("text".into(), text.into())
    }

    /// A command sent while a turn works is not steered into it: it waits, goes
    /// as a turn of its own after the running one, and the letters that waited
    /// with it go before and after, not with it (a `/compact` must not be handed
    /// them as its arguments).
    #[test]
    fn a_command_sent_mid_turn_is_queued_and_goes_alone_after_the_running_turn() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_claude_turn(&w, &mine.id);

        w.type_to(&mine, "before", Some("queue"), None);
        let command = w.type_with(&mine, "/compact", Some("compact"), &[], None, None);
        assert_eq!((command.working, command.delivery.as_deref()), (true, Some("queued")), "a command is never steered");
        w.type_to(&mine, "after one", Some("queue"), None);
        w.type_to(&mine, "after two", Some("queue"), None);
        assert_eq!(
            w.queue(&mine.id),
            ["before", "/compact", "after one", "after two"].map(|text| (text.to_string(), "waiting".to_string()))
        );

        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        let said: Vec<String> =
            w.blocks(&mine.id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect();
        assert_eq!(said, ["SLEEP 2", "before", "/compact", "after one", "after two"]);
        let handed: Vec<Vec<(String, String)>> = w.claude_inputs();
        assert_eq!(
            handed,
            [
                vec![text_block("SLEEP 2")],
                vec![text_block("before")],
                vec![text_block("/compact")],
                vec![text_block("after one\n\nafter two")],
            ],
            "the command was the whole of its own message"
        );
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "one process served them all");
    }

    /// A message that invokes a skill is not steered either (a steer is not
    /// known to expand it): it waits for the turn after. What it carries goes
    /// by the rules of a turn: the files note in the block ahead of the slash,
    /// the slash last.
    #[test]
    fn a_skill_sent_mid_turn_is_queued_and_reaches_claude_as_blocks_with_the_slash_last() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_claude_turn(&w, &mine.id);

        let queued = w.type_with(&mine, "look at it /lint now", None, &["lint"], None, Some(vec![file("/tmp/notes.md")]));
        assert_eq!((queued.working, queued.delivery.as_deref()), (true, Some("queued")), "a skill is not steered");
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        let handed = w.claude_inputs();
        assert_eq!(handed.len(), 2, "{handed:?}");
        assert_eq!(
            handed[1],
            [
                text_block("look at it\n\nAttached files. Read them if you need their contents:\n- /tmp/notes.md"),
                text_block("/lint now"),
            ]
        );
    }

    /// On an idle session a command needs no queue: it starts a turn at once,
    /// and the text before a skill is its own block.
    #[test]
    fn a_command_on_an_idle_session_starts_a_turn_whose_message_is_the_command() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        let started = w.type_with(&mine, "/review main", Some("review"), &[], None, Some(vec![file("/tmp/notes.md")]));
        assert_eq!(started.delivery.as_deref(), Some("started"));
        w.settle(&mine.id);
        assert_eq!(
            w.claude_inputs(),
            [vec![
                text_block("Attached files. Read them if you need their contents:\n- /tmp/notes.md"),
                text_block("/review main"),
            ]]
        );
    }

    /// A steer the turn did not read is not lost, and a stop leaves it where the
    /// user can see it: waiting, ahead of whatever they send next.
    #[test]
    fn a_steer_a_users_turn_never_read_goes_back_to_waiting() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.type_to(&mine, "STUBBORN SLEEP 5", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));

        w.turns.stop(&mine.id).expect("stop");
        w.settle(&mine.id);
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "waiting".to_string())]);
        assert!(w.blocks(&mine.id).iter().all(|block| block.text != "and this"), "it was never read");

        // The next send releases the queue: the unread steer goes first, in the same turn.
        let next = w.type_to(&mine, "next", None, None);
        assert_eq!(next.delivery.as_deref(), Some("started"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        let said: Vec<String> =
            w.blocks(&mine.id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect();
        assert_eq!(said, ["STUBBORN SLEEP 5", "and this", "next"]);
    }

    /// A steer the turn ended before reading, that the CLI then lets go of
    /// with no turn of its own on it, is not left waiting: after the grace it
    /// goes as the next turn, on a process launched for it, since the one that
    /// held it might still read it. It is read and answered once.
    #[test]
    fn a_steer_the_cli_lets_go_of_after_its_turn_goes_as_the_next_turn() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "DEAF SLEEP 1.5", None, None);
        until_claude_turn(&w, &mine.id);
        wrote_its_conversation(&w);
        let steered = w.type_to(&mine, "and this", None, None);
        assert_eq!(steered.delivery.as_deref(), Some("steered"));
        let letter = steered.letter_id.expect("letter");

        until("the turn answered", || says(&w, &mine.id, "report: DEAF SLEEP 1.5"));
        until("the steer went as the next turn", || says(&w, &mine.id, "report: and this"));
        w.settle(&mine.id);
        assert!(w.queue(&mine.id).is_empty(), "{:?}", w.queue(&mine.id));
        assert_eq!(users_lines(&w, &mine.id), ["DEAF SLEEP 1.5", "and this"]);
        let page = mailbox::thread(w.turns.store(), "", &mine.id, None, None).expect("thread");
        assert_eq!(page.letters.iter().find(|l| l.id == letter).map(|l| l.state.as_str()), Some("delivered"));
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2, "the process that held it stayed");
        assert_eq!(resumes(&launches[1]), launch_conversation(&launches[0]), "{launches:?}");
        std::thread::sleep(Duration::from_millis(2000));
        assert_eq!(w.blocks(&mine.id).iter().filter(|block| block.text == "report: and this").count(), 1);
        assert_eq!(w.blocks(&mine.id).iter().filter(|block| block.text == "and this").count(), 1);
        w.turns.release(&mine.id);
    }

    /// A steer the CLI echoes once the turn that left it unread has ended,
    /// with no `init` before it, is read in the turn it runs on it: its bubble
    /// and its reply are in the transcript, the letter is delivered, and
    /// nothing sends it again.
    #[test]
    fn a_steer_echoed_after_its_turn_ended_is_read_and_answered_once() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "AFTERWARDS SLEEP 1.5", None, None);
        until_claude_turn(&w, &mine.id);
        let steered = w.type_to(&mine, "and this", None, Some(vec![file("/tmp/notes.md")]));
        assert_eq!(steered.delivery.as_deref(), Some("steered"));

        until("the steer was answered", || says(&w, &mine.id, "report: - /tmp/notes.md"));
        w.settle(&mine.id);
        assert!(w.queue(&mine.id).is_empty(), "{:?}", w.queue(&mine.id));
        let block = w.blocks(&mine.id).into_iter().find(|block| block.text == "and this").expect("the steer");
        assert_eq!(block.files.map(|files| files.len()), Some(1));
        // Past the grace: the steer was read, so nothing goes again.
        std::thread::sleep(Duration::from_millis(2000));
        assert_eq!(users_lines(&w, &mine.id), ["AFTERWARDS SLEEP 1.5", "and this"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        assert_eq!(w.settle(&mine.id).status, "done");
        w.turns.release(&mine.id);
    }

    /// A process let go while it still holds a steer a completed turn left
    /// unread hands the steer over as the next turn, at once.
    #[test]
    fn a_process_let_go_with_an_unread_steer_sends_it_as_the_next_turn() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "DEAF SLEEP 1.5", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: DEAF SLEEP 1.5") && !w.turns.is_running(&mine.id));
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "steering".to_string())]);

        assert_eq!(w.turns.release_idle(Duration::ZERO, Duration::ZERO), [mine.id.clone()]);
        until("the steer went as the next turn", || says(&w, &mine.id, "report: and this"));
        w.settle(&mine.id);
        std::thread::sleep(Duration::from_millis(2000));
        assert_eq!(users_lines(&w, &mine.id), ["DEAF SLEEP 1.5", "and this"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 2);
        assert!(w.queue(&mine.id).is_empty());
        w.turns.release(&mine.id);
    }

    /// A stop leaves an unread steer to the user, however long they wait.
    #[test]
    fn a_steer_a_stopped_turn_left_unread_is_not_sent_by_itself() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "DEAF SLEEP 5", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        w.turns.stop(&mine.id).expect("stop");
        w.settle(&mine.id);
        std::thread::sleep(Duration::from_millis(2500));
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "waiting".to_string())]);
        assert_eq!(users_lines(&w, &mine.id), ["DEAF SLEEP 5"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// A turn of the user's claimed as the grace ends, its message not
    /// written to the process yet, is not run over: the steer stays with the
    /// process, which is not let go. The user's next message takes it along,
    /// ahead of itself.
    #[test]
    fn a_steer_is_not_sent_again_over_a_turn_being_claimed() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "DEAF SLEEP 1.5", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: DEAF SLEEP 1.5") && !w.turns.is_running(&mine.id));

        w.turns.test_claim(&mine.id, true);
        std::thread::sleep(Duration::from_millis(2500));
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "steering".to_string())]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        assert!(w.turns.test_agents().pid_of(&mine.id).is_some(), "the process was let go under a turn");
        w.turns.test_claim(&mine.id, false);

        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("started"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        assert_eq!(users_lines(&w, &mine.id), ["DEAF SLEEP 1.5", "and this", "next"]);
        w.turns.release(&mine.id);
    }

    /// A message the user sends while a steer waits on the CLI (the turn
    /// ended, the grace not over) goes after the steer: both in the next
    /// turn, the steer first, on a process that resumes the conversation.
    /// Nothing goes again after the grace.
    #[test]
    fn a_message_sent_while_a_steer_waits_on_the_cli_goes_after_it() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "DEAF SLEEP 1.5", None, None);
        until_claude_turn(&w, &mine.id);
        wrote_its_conversation(&w);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: DEAF SLEEP 1.5") && !w.turns.is_running(&mine.id));

        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("started"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        std::thread::sleep(Duration::from_millis(2000));
        assert_eq!(users_lines(&w, &mine.id), ["DEAF SLEEP 1.5", "and this", "next"]);
        // The steer as written into the turn, then both, the steer first.
        let inputs = w.claude_inputs();
        assert_eq!(inputs.len(), 3, "{inputs:?}");
        assert_eq!(inputs[2], [text_block("and this\n\nnext")]);
        let launches = launched(&w.dir.join("claude-launch.log"));
        assert_eq!(launches.len(), 2);
        assert_eq!(resumes(&launches[1]), launch_conversation(&launches[0]), "{launches:?}");
        w.turns.release(&mine.id);
    }

    /// A steer the turn left unread on a process with work in the background,
    /// which the CLI would read on its own later: the CLI is told to drop it
    /// before it goes again, on the same process, so it is read and answered
    /// once.
    #[test]
    fn a_steer_left_with_work_in_the_background_is_taken_back_before_it_goes_again() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 8 SLEEP 1 SLOWLY", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: BACKGROUND 8 SLEEP 1 SLOWLY") && !w.turns.is_running(&mine.id));
        assert!(w.turns.is_pinned(&mine.id));

        until("the steer was answered", || says(&w, &mine.id, "report: and this"));
        w.settle(&mine.id);
        std::thread::sleep(Duration::from_millis(3000));
        assert_eq!(w.blocks(&mine.id).iter().filter(|block| block.text == "report: and this").count(), 1);
        assert_eq!(users_lines(&w, &mine.id), ["BACKGROUND 8 SLEEP 1 SLOWLY", "and this"]);
        assert!(w.claude_control().iter().any(|line| line == "interrupt cancel_queued"), "{:?}", w.claude_control());
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "the work in the background went");
        assert!(w.queue(&mine.id).is_empty(), "{:?}", w.queue(&mine.id));
        w.turns.release(&mine.id);
    }

    /// While the CLI is asked to drop a steer, the session is claimed: a
    /// message the user sends then waits, and goes after the steer.
    #[test]
    fn a_message_sent_while_a_steer_is_taken_back_goes_after_it() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 8 SLEEP 1 SLOWLY", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: BACKGROUND 8 SLEEP 1 SLOWLY") && !w.turns.is_running(&mine.id));
        std::fs::write(w.dir.join("delay-interrupt"), "1").expect("delay");
        until("the CLI was asked to drop it", || w.claude_control().iter().any(|line| line == "interrupt cancel_queued"));

        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("queued"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        assert_eq!(users_lines(&w, &mine.id), ["BACKGROUND 8 SLEEP 1 SLOWLY", "and this", "next"]);
        w.turns.release(&mine.id);
    }

    /// A CLI asked to drop a steer that says it still holds it keeps it, and
    /// reads it itself; a message the user sent while it was asked does not
    /// wait on that: it goes as the claim ends, and the CLI reads it after
    /// the steer. Each is read once.
    #[test]
    fn a_message_sent_while_the_cli_keeps_a_steer_still_goes() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 8 SLEEP 1 SLOWLY", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: BACKGROUND 8 SLEEP 1 SLOWLY") && !w.turns.is_running(&mine.id));
        std::fs::write(w.dir.join("keep-queued"), "").expect("keep");
        std::fs::write(w.dir.join("delay-interrupt"), "0.5").expect("delay");
        until("the CLI was asked to drop it", || w.claude_control().iter().any(|line| line == "interrupt cancel_queued"));

        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("queued"));
        // The CLI reads the steer it kept, and the message with it.
        until("both were answered", || says(&w, &mine.id, "report: and this + next"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        std::thread::sleep(Duration::from_millis(2000));
        let mut users = users_lines(&w, &mine.id);
        users.sort();
        assert_eq!(users, ["BACKGROUND 8 SLEEP 1 SLOWLY", "and this", "next"]);
        assert_eq!(w.blocks(&mine.id).iter().filter(|block| block.text.starts_with("report: and this")).count(), 1);
        let inputs = w.claude_inputs();
        assert_eq!(
            inputs,
            [vec![text_block("BACKGROUND 8 SLEEP 1 SLOWLY")], vec![text_block("and this")], vec![text_block("next")]]
        );
        assert_eq!(w.claude_control().iter().filter(|line| *line == "interrupt cancel_queued").count(), 1);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// A turn the CLI begins by itself right after it let go of a steer (its
    /// work in the background ended) is heard as the session's, and the
    /// steer goes after it.
    #[test]
    fn a_turn_the_cli_begins_as_it_lets_go_of_a_steer_is_heard() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 8 DEAF SLEEP 1", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: BACKGROUND 8 DEAF SLEEP 1") && !w.turns.is_running(&mine.id));
        std::fs::write(w.dir.join("wake-on-interrupt"), "").expect("wake");

        until("its own turn was heard", || says(&w, &mine.id, "report: WOKEN"));
        until("the steer was answered", || says(&w, &mine.id, "report: and this"));
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        assert_eq!(users_lines(&w, &mine.id), ["BACKGROUND 8 DEAF SLEEP 1", "and this"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// The user's message does not wait on the CLI to let go of a steer: it
    /// is in the box at once, behind the steer, and both go as one turn.
    #[test]
    fn a_message_sent_while_a_steer_is_taken_back_is_answered_at_once() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 8 DEAF SLEEP 1", None, None);
        until_claude_turn(&w, &mine.id);
        assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
        until("the turn ended", || says(&w, &mine.id, "report: BACKGROUND 8 DEAF SLEEP 1") && !w.turns.is_running(&mine.id));
        std::fs::write(w.dir.join("delay-interrupt"), "1").expect("delay");

        let sent = Instant::now();
        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("queued"));
        assert!(sent.elapsed() < Duration::from_millis(500), "{:?}", sent.elapsed());
        until("the queue went over", || w.queue(&mine.id).is_empty() && !w.turns.is_running(&mine.id));
        w.settle(&mine.id);
        assert_eq!(users_lines(&w, &mine.id), ["BACKGROUND 8 DEAF SLEEP 1", "and this", "next"]);
        assert_eq!(w.claude_inputs().last().cloned(), Some(vec![text_block("and this\n\nnext")]));
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// A kept process that dies while idle with a steer a completed turn left
    /// unread hands it over as the next turn; not once the daemon is going,
    /// when it waits in the box and no CLI is launched.
    #[test]
    fn a_process_that_dies_with_an_unread_steer_relaunches_only_while_the_daemon_stays() {
        for closing in [false, true] {
            let w = world();
            let mine = users_claude(&w);
            w.type_to(&mine, "DEAF SLEEP 1.5", None, None);
            until_claude_turn(&w, &mine.id);
            wrote_its_conversation(&w);
            assert_eq!(w.type_to(&mine, "and this", None, None).delivery.as_deref(), Some("steered"));
            until("the turn ended", || says(&w, &mine.id, "report: DEAF SLEEP 1.5") && !w.turns.is_running(&mine.id));
            if closing {
                w.turns.test_agents().begin_shutdown();
            }
            let pid = w.turns.test_agents().pid_of(&mine.id).expect("pid");
            std::process::Command::new("kill").args(["-9", &pid.to_string()]).status().expect("kill");
            if closing {
                until("the steer went back", || w.queue(&mine.id) == [("and this".to_string(), "waiting".to_string())]);
                std::thread::sleep(Duration::from_millis(2500));
                assert_eq!(w.queue(&mine.id), [("and this".to_string(), "waiting".to_string())]);
                assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
            } else {
                until("the steer went as the next turn", || says(&w, &mine.id, "report: and this"));
                w.settle(&mine.id);
                let launches = launched(&w.dir.join("claude-launch.log"));
                assert_eq!(launches.len(), 2);
                assert_eq!(resumes(&launches[1]), launch_conversation(&launches[0]), "{launches:?}");
                w.turns.release(&mine.id);
            }
        }
    }

    /// What the CLI writes of the conversation its first launch named, which
    /// a relaunch resumes: the fake writes none.
    fn wrote_its_conversation(w: &World) {
        let launches = launched(&w.dir.join("claude-launch.log"));
        w.claude_wrote(&launch_conversation(&launches[0]).expect("conversation"));
    }

    /// The conversation a launch starts or resumes.
    fn launch_conversation(launch: &Value) -> Option<String> {
        let argv: Vec<&str> = launch["argv"].as_array()?.iter().filter_map(Value::as_str).collect();
        let at = argv.iter().position(|arg| *arg == "--resume" || *arg == "--session-id")?;
        argv.get(at + 1).map(|id| id.to_string())
    }

    /// The conversation a launch resumes, if it resumes one.
    fn resumes(launch: &Value) -> Option<String> {
        let argv: Vec<&str> = launch["argv"].as_array()?.iter().filter_map(Value::as_str).collect();
        let at = argv.iter().position(|arg| *arg == "--resume")?;
        argv.get(at + 1).map(|id| id.to_string())
    }

    /// The user's Claude session with fake Claude, its home in the test's dir.
    fn users_claude(w: &World) -> Session {
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        w.user_session("claude", "", "full")
    }

    /// Whether some block of the session's says exactly `text`.
    fn says(w: &World, id: &str, text: &str) -> bool {
        w.blocks(id).iter().any(|block| block.text == text)
    }

    /// What the user's own messages in the session say, in order.
    fn users_lines(w: &World, id: &str) -> Vec<String> {
        w.blocks(id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect()
    }

    /// The user's turn ends at its answer with work left in the background:
    /// the process stays up with it, pinned, and the turn the CLI starts by
    /// itself when the work reports is the session's, with no message of the
    /// user's, its reply in the transcript, and the entry done: the entry's
    /// row says it ended, so no line says what woke it.
    #[test]
    fn a_users_claude_turn_ends_at_its_answer_and_the_turn_the_cli_starts_when_its_work_reports_is_adopted() {
        use crew_protocol::BackgroundState;
        let w = world();
        let mine = users_claude(&w);
        assert_eq!(w.type_to(&mine, "BACKGROUND 0.5", None, None).delivery.as_deref(), Some("started"));
        assert_eq!(w.settle(&mine.id).status, "done");
        assert!(says(&w, &mine.id, "started it in the background"));
        let list = w.turns.background_list(&mine.id);
        assert!(list.live && !list.waiting, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running);
        assert!(w.turns.is_pinned(&mine.id));
        std::thread::sleep(Duration::from_millis(5));
        assert!(
            w.turns.release_idle(Duration::from_millis(1), Duration::from_secs(3600)).is_empty(),
            "a pinned process was let go"
        );

        let reply = "report: BACKGROUND 0.5 + the background command finished";
        until("the CLI's own turn ended", || says(&w, &mine.id, reply) && !w.turns.is_running(&mine.id));
        assert_eq!(w.settle(&mine.id).status, "done");
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Completed);
        assert_eq!(users_lines(&w, &mine.id), ["BACKGROUND 0.5"], "the CLI's turn was given a message");
        assert!(!says(&w, &mine.id, "Background command completed (exit code 0)"), "its row says it ended, not a line");
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()]);
        w.turns.release(&mine.id);
    }

    /// Esc stops the turn and nothing else: the CLI is interrupted with the
    /// background work spared (declared at `initialize`), no task is told to
    /// stop, and the next message runs on the same process while the work
    /// goes on. Stopped from the panel, the work wakes nobody.
    #[test]
    fn esc_on_a_users_claude_turn_stops_the_turn_and_spares_its_background_work() {
        use crew_protocol::BackgroundState;
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "BACKGROUND 30 SLEEP 30", None, None);
        until_background(&w, &mine.id, |list| list.commands.iter().any(|row| row.state == BackgroundState::Running));
        w.turns.stop(&mine.id).expect("stop");
        assert_eq!(w.settle(&mine.id).status, "idle");
        assert!(says(&w, &mine.id, "Stopped"));
        let control = std::fs::read_to_string(w.dir.join("claude-control.log")).unwrap();
        assert!(control.starts_with("initialize perTaskStopAffordance forwardSubagentText\n"), "{control}");
        assert!(control.contains("interrupt cancel_queued\n") && !control.contains("stop_task"), "{control}");
        let list = w.turns.background_list(&mine.id);
        assert!(list.live, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running);
        assert_eq!(w.turns.test_agents().running(), vec![mine.id.clone()]);

        assert_eq!(w.type_to(&mine, "next", None, None).delivery.as_deref(), Some("started"));
        until("the next turn answered", || says(&w, &mine.id, "report: next") && !w.turns.is_running(&mine.id));
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "the next turn launched a process");
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Running);

        w.turns.background_stop(&mine.id, "bg1").expect("stop the task");
        std::thread::sleep(Duration::from_millis(400));
        assert!(!w.turns.is_running(&mine.id), "a task stopped from the panel woke the model");
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Stopped);
        w.turns.release(&mine.id);
    }

    /// Send now stops the turn the same way: the queue goes over as the next
    /// turn on the process the stopped one had.
    #[test]
    fn send_now_interrupts_a_users_claude_turn_and_the_queue_runs_on_the_same_process() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "SLEEP 30", None, None);
        until_claude_turn(&w, &mine.id);
        let b = w.type_to(&mine, "b", Some("queue"), None).letter_id.expect("letter");
        w.turns.send_now(&mine.id, &b).expect("send now");
        until("the queue went over", || says(&w, &mine.id, "report: b") && !w.turns.is_running(&mine.id));
        assert!(says(&w, &mine.id, "Stopped"));
        assert_eq!(w.claude_control(), ["interrupt cancel_queued"]);
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "the stop let the process go");
        w.turns.release(&mine.id);
    }

    /// The CLI starts a turn by itself just as Crew's turn is about to write
    /// its message: Crew's turn takes the CLI's over, and its message goes in
    /// as a steer of it, so there is one turn running, not two, and the
    /// session settles.
    #[test]
    fn a_message_crew_sends_as_the_cli_starts_a_turn_by_itself_joins_that_turn() {
        let w = world();
        let mine = users_claude(&w);
        w.type_to(&mine, "one", None, None);
        w.settle(&mine.id);
        let bound = w.row(&mine.id).provider_session_id.expect("bound");
        let host = w.turns.clone();
        let id = mine.id.clone();
        w.turns.test_before_message(move || {
            let init = json!({ "type": "system", "subtype": "init", "session_id": bound, "model": "fake", "tools": [] });
            host.on_agent_lines("agent-stdout", &id, vec![init.to_string()]);
        });
        assert_eq!(w.type_to(&mine, "two", None, None).delivery.as_deref(), Some("started"));
        until("the turn ended", || says(&w, &mine.id, "report: two") && !w.turns.is_running(&mine.id));
        assert_eq!(w.settle(&mine.id).status, "done");
        assert_eq!(users_lines(&w, &mine.id), ["one", "two"]);

        assert_eq!(w.type_to(&mine, "three", None, None).delivery.as_deref(), Some("started"));
        until("the next turn ended", || says(&w, &mine.id, "report: three") && !w.turns.is_running(&mine.id));
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// Resumed with work the last process left running, the CLI runs a turn of
    /// its own before it reads Crew's message. Its `result` is not the end of
    /// the turn: a subagent's would report nothing while it works. The same
    /// if that turn began before the message was written, and Crew's took it.
    #[test]
    fn the_result_of_a_turn_the_cli_runs_before_reading_the_message_does_not_end_the_turn() {
        for joined in [false, true] {
            let w = world();
            let parent = w.session("terminal", "shell", "full");
            let (id, _) = w.claude(&parent, "one");
            w.settle(&id);
            assert_eq!(letters_from(&w, &id, "report"), 1);
            std::fs::write(w.dir.join("orphan-notice"), "").unwrap();
            if joined {
                let bound = w.row(&id).provider_session_id.expect("bound");
                let (host, id) = (w.turns.clone(), id.clone());
                w.turns.test_before_message(move || {
                    let init = json!({ "type": "system", "subtype": "init", "session_id": bound, "model": "fake", "tools": [] });
                    host.on_agent_lines("agent-stdout", &id, vec![init.to_string()]);
                });
            }
            w.call(&parent, "send_message", json!({ "to": id, "text": "two" })).expect("send");
            until("the message was answered", || {
                says(&w, &id, "report: two") && !w.turns.is_running(&id) && !w.turns.is_closing(&id)
            });
            w.settle(&id);
            let ended = w.blocks(&id).iter().filter(|block| block.text == "Turn ended").count();
            assert_eq!((letters_from(&w, &id, "report"), ended), (2, 2), "joined: {joined}");
        }
    }

    /// Several works that end together each get a turn of the CLI's own, and it
    /// closes all but the last without a word: those report nothing, not the
    /// last result again, and what the last one says goes up once.
    #[test]
    fn turns_the_cli_closes_without_a_word_do_not_report_the_last_result_again() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&parent, "one");
        w.settle(&id);
        until("the first report", || letters_from(&w, &id, "report") == 1);
        let rest = || until("it rests", || !w.turns.is_running(&id) && !w.turns.is_closing(&id));
        let say = |said: Option<&str>| {
            let mut lines =
                vec![json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "fake", "tools": [] }).to_string()];
            if let Some(text) = said {
                lines.push(json!({ "type": "assistant", "message": { "id": "mine", "role": "assistant", "content": [{ "type": "text", "text": text }] }, "session_id": "s" }).to_string());
            }
            lines.push(json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 0, "result": said.unwrap_or_default(), "origin": { "kind": "task-notification" }, "session_id": "s", "usage": {} }).to_string());
            w.turns.on_agent_lines("agent-stdout", &id, lines);
        };
        rest();
        for _ in 0..3 {
            say(None);
            rest();
            assert_eq!(w.row(&id).status, "idle");
        }
        assert_eq!(letters_from(&w, &id, "report"), 1, "a turn with nothing in it reported");
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "report: one");
        say(Some("the work ended"));
        until("its words went up", || letters_from(&w, &id, "report") == 2);
        rest();
        assert_eq!(w.wait(&parent, &id, json!({}))["sessions"][0]["result"], "the work ended");
    }

    /// The CLI starts a turn by itself once the last one has left `running`
    /// and before its end is told: the end does not leave the session idle
    /// over a turn that works.
    #[test]
    fn a_turn_the_cli_starts_while_the_last_one_settles_leaves_the_session_working() {
        let w = world();
        let mine = users_claude(&w);
        let began = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (host, id, hooked) = (w.turns.clone(), mine.id.clone(), began.clone());
        w.turns.test_before_settle(move || {
            let init = json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "fake", "tools": [] });
            host.on_agent_lines("agent-stdout", &id, vec![init.to_string()]);
            hooked.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        w.type_to(&mine, "one", None, None);
        until("the CLI's own turn shows as working", || {
            began.load(std::sync::atomic::Ordering::SeqCst)
                && !w.turns.is_closing(&mine.id)
                && w.row(&mine.id).status == "working"
        });
        assert!(w.turns.is_running(&mine.id));
        let result = json!({ "type": "result", "subtype": "success", "is_error": false, "result": "", "origin": { "kind": "task-notification" }, "session_id": "s", "usage": {} });
        w.turns.on_agent_lines("agent-stdout", &mine.id, vec![result.to_string()]);
        until("it ended", || !w.turns.is_running(&mine.id) && !w.turns.is_closing(&mine.id));
        assert_eq!(w.settle(&mine.id).status, "done");
        w.turns.release(&mine.id);
    }

    /// Work that reports the moment the turn answers: the CLI's own turn starts
    /// while Crew is still ending the one before, and is taken all the same.
    #[test]
    fn a_turn_the_cli_starts_as_the_last_one_ends_is_adopted() {
        let w = world();
        let mine = users_claude(&w);
        for round in 1..=3 {
            w.type_to(&mine, "BACKGROUND 0.05", None, None);
            let reply = "report: BACKGROUND 0.05 + the background command finished";
            until("the CLI's own turn ended", || {
                w.blocks(&mine.id).iter().filter(|block| block.text == reply).count() == round && !w.turns.is_running(&mine.id)
            });
            assert_eq!(w.settle(&mine.id).status, "done");
        }
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1);
        w.turns.release(&mine.id);
    }

    /// opencode reads a steer at the running turn's next step, once the turn is
    /// in it; a message asked to queue waits and goes as the next turn.
    #[test]
    fn on_opencode_a_message_is_steered_unless_asked_to_queue() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 1", None, None);
        until("the turn is in opencode", || w.launches().len() == 1);
        let queued = w.type_to(&mine, "and this", Some("queue"), None);
        assert_eq!((queued.working, queued.delivery.as_deref()), (true, Some("queued")));
        assert!(queued.letter_id.is_some());
        let steered = w.type_to(&mine, "and that", None, None);
        assert_eq!(steered.delivery.as_deref(), Some("steered"));
        assert_eq!(
            w.queue(&mine.id),
            [("and this".to_string(), "waiting".to_string()), ("and that".to_string(), "steering".to_string())]
        );

        until("the queue went over", || w.launches().len() == 2);
        w.settle(&mine.id);
        let launches = w.launches();
        assert_eq!(launches[0]["prompt"].as_str().map(str::trim_end), Some("SLEEP 1"));
        assert_eq!(launches[1]["prompt"].as_str().map(str::trim_end), Some("and this"));
        assert!(w.queue(&mine.id).is_empty());
    }

    #[test]
    fn on_grok_a_message_sent_while_a_turn_works_is_queued_and_goes_as_the_next_turn() {
        let w = world();
        let (fake, log) = crate::turns::fake_grok(&w.dir);
        w.turns.override_binary("grok", fake);
        let mine = w.user_session("grok", "grok-4.5", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_tool(&w, &w.user(), &mine.id);
        let queued = w.type_to(&mine, "and this", Some("steer"), None);
        assert_eq!(queued.delivery.as_deref(), Some("queued"));
        assert_eq!(w.queue(&mine.id), [("and this".to_string(), "waiting".to_string())]);

        until("the second prompt", || sent(&log, "session/prompt").len() == 2);
        w.settle(&mine.id);
        assert_eq!(sent(&log, "session/prompt")[1]["prompt"][0]["text"], json!("and this"));
        assert_eq!(launches_of(&log).len(), 1, "both prompts ran on the one process");
    }

    /// What waits goes as one turn, in the order the user put it in: moved
    /// letters first, the others after them in their own order.
    #[test]
    fn two_queued_messages_go_as_one_turn_in_queue_order_after_a_reorder() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 1", None, None);
        let ids: Vec<String> =
            ["one", "two", "three"].iter().map(|text| w.type_to(&mine, text, None, None).letter_id.expect("letter")).collect();
        let events = Arc::new(Mutex::new(0));
        let heard = events.clone();
        w.turns.store().set_listener(Arc::new(move |what| {
            if matches!(what, crate::store::Changed::Mailbox(_)) {
                *heard.lock().unwrap() += 1;
            }
        }));
        mailbox::reorder(w.turns.store(), &mine.id, &[ids[2].clone(), ids[0].clone(), "not-a-letter".into()]).expect("reorder");
        assert!(*events.lock().unwrap() > 0, "the window was not told");
        let order: Vec<String> = w.queue(&mine.id).into_iter().map(|(text, _)| text).collect();
        assert_eq!(order, ["three", "one", "two"]);

        until("the queue went over", || w.launches().len() == 2);
        w.settle(&mine.id);
        assert_eq!(w.launches()[1]["prompt"].as_str().map(str::trim_end), Some("three\n\none\n\ntwo"));
        let said: Vec<String> =
            w.blocks(&mine.id).into_iter().filter(|block| block.role == BlockRole::User).map(|block| block.text).collect();
        assert_eq!(said, ["SLEEP 1", "three", "one", "two"]);
    }

    /// Once a turn has taken a letter (here, a steer) it is the turn's: editing,
    /// removing and sending it now are refused, and say why.
    #[test]
    fn a_letter_a_turn_has_taken_is_refused_by_edit_dispose_and_send_now() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_claude_turn(&w, &mine.id);
        let letter = w.type_to(&mine, "and this", None, None).letter_id.expect("letter");

        let store = w.turns.store();
        let edit = mailbox::edit(store, &mine.id, &letter, "and that", None).expect_err("edited a claimed letter");
        assert!(edit.contains("already took") && edit.contains("edited"), "{edit}");
        let removed = mailbox::dispose_users(store, &mine.id, &letter).expect_err("removed a claimed letter");
        assert!(removed.contains("already took") && removed.contains("removed"), "{removed}");
        let sent_now = w.turns.send_now(&mine.id, &letter).expect_err("sent a claimed letter now");
        assert!(sent_now.contains("already took"), "{sent_now}");
        assert!(w.turns.is_running(&mine.id), "the refused Send now stopped the turn");

        w.settle(&mine.id);
        let read = mailbox::edit(store, &mine.id, &letter, "late", None).expect_err("edited a delivered letter");
        assert!(read.contains("already read"), "{read}");
    }

    /// A waiting letter is the user's to change: its text and its files.
    #[test]
    fn an_edited_letter_goes_with_its_new_text_and_files() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 1", None, None);
        let letter = w.type_to(&mine, "first draft", None, Some(vec![file("/tmp/a.md")])).letter_id.expect("letter");
        assert_eq!(w.waiting(&mine.id)[0].files, Some(vec!["/tmp/a.md".to_string()]));

        mailbox::edit(w.turns.store(), &mine.id, &letter, "second draft", Some(vec!["/tmp/b.md".into()])).expect("edit");
        assert_eq!(w.waiting(&mine.id)[0].files, Some(vec!["/tmp/b.md".to_string()]));
        let nothing = mailbox::edit(w.turns.store(), &mine.id, &letter, "  ", Some(Vec::new())).expect_err("emptied");
        assert!(nothing.contains("some text or a file"), "{nothing}");

        until("the queue went over", || w.launches().len() == 2);
        w.settle(&mine.id);
        let prompt = w.launches()[1]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.starts_with("second draft") && prompt.contains("- /tmp/b.md") && !prompt.contains("a.md"), "{prompt}");
    }

    /// Only the user's own waiting letters can be dropped, and a dropped one is never sent.
    #[test]
    fn disposing_drops_a_waiting_letter_of_the_users_and_no_one_elses() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let coder = w.session("bot", "Coder", "full");
        let sender = crew_protocol::BotRef::bot(coder.session_id().unwrap().to_string(), "Coder");
        w.type_to(&mine, "SLEEP 1", None, None);
        let dropped = w.type_to(&mine, "drop me", None, None).letter_id.expect("letter");
        w.type_to(&mine, "keep me", None, None);
        let theirs = mailbox::enqueue(w.turns.store(), &mine.id, &sender, "from coder").expect("letter").id;

        mailbox::dispose_users(w.turns.store(), &mine.id, &dropped).expect("dispose");
        let not_theirs = mailbox::dispose_users(w.turns.store(), &mine.id, &theirs).expect_err("dropped a bot's letter");
        assert!(not_theirs.contains("Only a message you wrote"), "{not_theirs}");
        let elsewhere = mailbox::dispose_users(w.turns.store(), coder.session_id().unwrap(), &dropped)
            .expect_err("dropped it from another box");
        assert!(elsewhere.contains("not in this session's queue"), "{elsewhere}");
        let again = mailbox::dispose_users(w.turns.store(), &mine.id, &dropped).expect_err("dropped twice");
        assert!(again.contains("already removed"), "{again}");

        until("the queue went over", || w.launches().len() == 2);
        w.settle(&mine.id);
        let prompt = w.launches()[1]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.starts_with("keep me\n\n<message from=\"Coder\"") && !prompt.contains("drop me"), "{prompt}");
    }

    /// Send now stops the turn, puts the letter first, and the queue goes over
    /// as the next turn with it at the head.
    #[test]
    fn send_now_stops_the_turn_and_the_next_turn_starts_with_that_letter() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 30", None, None);
        w.type_to(&mine, "a", None, None);
        let b = w.type_to(&mine, "b", None, None).letter_id.expect("letter");
        until("the first turn is up", || w.launches().len() == 1);

        let answer = w.turns.send_now(&mine.id, &b).expect("send now");
        assert_eq!(answer.letter_id.as_deref(), Some(b.as_str()));
        until("the next turn", || w.launches().len() == 2);
        w.settle(&mine.id);
        assert_eq!(w.launches()[1]["prompt"].as_str().map(str::trim_end), Some("b\n\na"));
        let text: Vec<String> = w.blocks(&mine.id).into_iter().map(|block| block.text).collect();
        assert!(text.contains(&"Stopped".to_string()) && text.contains(&"report: a".to_string()), "{text:?}");
        assert!(w.queue(&mine.id).is_empty());
        assert_eq!(w.row(&mine.id).status, "done");
    }

    /// The same on Codex, whose turn is interrupted rather than killed.
    #[test]
    fn send_now_interrupts_a_codex_users_turn_and_the_next_turn_starts_with_that_letter() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let mine = w.user_session("codex", "gpt-5.6-luna", "full");
        w.type_to(&mine, "SLEEP 30", None, None);
        until_tool(&w, &w.user(), &mine.id);
        let first = w.type_to(&mine, "a", Some("queue"), None).letter_id.expect("letter");
        let second = w.type_to(&mine, "b", Some("queue"), None).letter_id.expect("letter");
        assert_ne!(first, second);

        w.turns.send_now(&mine.id, &second).expect("send now");
        until("the next turn", || sent(&log, "turn/start").len() == 2);
        w.settle(&mine.id);
        assert_eq!(sent(&log, "turn/start")[1]["input"][0]["text"], json!("b\n\na"));
        assert!(w.queue(&mine.id).is_empty());
    }

    /// With nothing running, Send now is just the queue going over, headed by the letter.
    #[test]
    fn send_now_with_nothing_running_sends_the_queue_headed_by_the_letter() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 30", None, None);
        until("the first turn is up", || w.launches().len() == 1);
        w.type_to(&mine, "a", None, None);
        let b = w.type_to(&mine, "b", None, None).letter_id.expect("letter");
        w.turns.stop(&mine.id).expect("stop");
        w.settle(&mine.id);
        assert_eq!(w.queue(&mine.id).len(), 2, "a stop must hold the queue");

        let answer = w.turns.send_now(&mine.id, &b).expect("send now");
        assert_eq!(answer.delivery.as_deref(), Some("started"));
        until("the next turn", || w.launches().len() == 2);
        w.settle(&mine.id);
        assert_eq!(w.launches()[1]["prompt"].as_str().map(str::trim_end), Some("b\n\na"));
    }

    /// A stop is the user saying enough: the queue waits, and sending
    /// something is what lets it go, together with the new message.
    #[test]
    fn stop_holds_the_queue_and_the_next_send_releases_it() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 30", None, None);
        w.type_to(&mine, "held", None, None);
        until("the first turn is up", || w.launches().len() == 1);
        w.turns.stop(&mine.id).expect("stop");
        assert_eq!(w.settle(&mine.id).status, "idle");
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(w.launches().len(), 1, "the queue went over after a stop");
        assert_eq!(w.queue(&mine.id), [("held".to_string(), "waiting".to_string())]);

        let released = w.type_to(&mine, "go on", None, None);
        assert_eq!(released.delivery.as_deref(), Some("started"));
        until("the next turn", || w.launches().len() == 2);
        w.settle(&mine.id);
        assert_eq!(w.launches()[1]["prompt"].as_str().map(str::trim_end), Some("held\n\ngo on"));
        assert!(w.queue(&mine.id).is_empty());
    }

    /// What the user attached to a message that waits reaches the turn it goes in.
    #[test]
    fn the_files_of_a_queued_message_reach_the_turn_it_goes_in() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.type_to(&mine, "SLEEP 1", None, None);
        w.type_to(&mine, "look at this", None, Some(vec![file("/tmp/notes.md")]));
        assert_eq!(w.waiting(&mine.id)[0].files, Some(vec!["/tmp/notes.md".to_string()]));

        until("the queue went over", || w.launches().len() == 2);
        w.settle(&mine.id);
        let prompt = w.launches()[1]["prompt"].as_str().unwrap().to_string();
        assert!(prompt.starts_with("look at this") && prompt.contains("- /tmp/notes.md"), "{prompt}");
        let block = w.blocks(&mine.id).into_iter().find(|block| block.text == "look at this").expect("block");
        assert_eq!(
            block.files.map(|files| files.into_iter().map(|file| file.path).collect::<Vec<_>>()),
            Some(vec!["/tmp/notes.md".to_string()])
        );
    }

    /// A steer carries its files as a turn's message would: Claude is handed
    /// the paths with the text, and the echo that marks the letter delivered
    /// is of that text.
    #[test]
    fn a_steer_to_a_claude_users_turn_carries_its_files() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_claude_turn(&w, &mine.id);
        let steered = w.type_to(&mine, "and this", Some("steer"), Some(vec![file("/tmp/notes.md")]));
        assert_eq!(steered.delivery.as_deref(), Some("steered"));

        w.settle(&mine.id);
        assert!(w.queue(&mine.id).is_empty(), "the echo of a steer with files did not match");
        let block = w.blocks(&mine.id).into_iter().find(|block| block.text == "and this").expect("the steer");
        assert_eq!(block.files.map(|files| files.len()), Some(1));
        assert!(w.blocks(&mine.id).iter().any(|block| block.text == "report: SLEEP 2 + - /tmp/notes.md"));
    }

    #[test]
    fn a_steer_to_a_codex_users_turn_carries_its_files() {
        let w = world();
        let (fake, log) = crate::turns::fake_codex(&w.dir);
        w.turns.override_binary("codex", fake);
        let mine = w.user_session("codex", "gpt-5.6-luna", "full");
        w.type_to(&mine, "SLEEP 2", None, None);
        until_tool(&w, &w.user(), &mine.id);
        let steered = w.type_to(&mine, "and this", None, Some(vec![file("/tmp/notes.md")]));
        assert_eq!(steered.delivery.as_deref(), Some("steered"));

        w.settle(&mine.id);
        let text = sent(&log, "turn/steer")[0]["input"][0]["text"].as_str().unwrap().to_string();
        assert!(text.starts_with("and this") && text.contains("- /tmp/notes.md"), "{text}");
        assert!(w.queue(&mine.id).is_empty(), "the echo of a steer with files did not match");
        let block = w.blocks(&mine.id).into_iter().find(|block| block.text == "and this").expect("the steer");
        assert_eq!((block.role, block.from_bot), (BlockRole::User, None));
        assert_eq!(block.files.map(|files| files.len()), Some(1));
    }

    /// A subagent's user messages are letters too: waiting while it works, and
    /// the one it takes in is shown as the user's message.
    #[test]
    fn a_message_sent_to_a_busy_subagent_waits_in_its_queue() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.start(&parent, "SLEEP 1");
        let row = w.row(&id);
        let queued = w.type_to(&row, "and this", None, None);
        assert_eq!(queued.delivery.as_deref(), Some("queued"));
        assert_eq!(w.queue(&id), [("and this".to_string(), "waiting".to_string())]);
        until("the queue went over", || w.launches().len() == 2);
        w.settle(&id);
        let block = w.blocks(&id).into_iter().find(|block| block.text == "and this").expect("block");
        assert_eq!((block.role, block.from_bot), (BlockRole::User, None));
    }

    /// The user's own session has no "You" conversation beside its chat.
    #[test]
    fn what_the_user_typed_to_their_own_session_is_no_conversation_with_you() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.say(&mine, "hello");
        assert!(mailbox::pairs(w.turns.store(), &mine.id).expect("pairs").is_empty());
    }

    // ---- Live tests: the real CLIs, run on demand ----

    /// The real binary for a CLI, found the way the app finds it.
    fn real_binary(name: &str) -> String {
        crate::shell_path::resolve(name).unwrap_or_else(|| panic!("`{name}` is not installed")).to_string_lossy().into_owned()
    }

    /// Kills the child's process when the test ends, passed or not.
    struct Reap<'a>(&'a World, String);

    impl Drop for Reap<'_> {
        fn drop(&mut self) {
            self.0.turns.test_agents().kill(&self.1);
        }
    }

    impl World {
        /// A child on the real CLI of `provider`, made as `start_session` makes
        /// it but with a model that Crew's own list does not have to name, and
        /// not yet sent anything.
        fn live_child(&self, parent: &Caller, provider: &str, model: &str, effort: &str, autonomy: &str) -> String {
            self.turns.override_binary(provider, real_binary(provider));
            if provider == "grok" {
                self.turns.override_mcp_exe(crewd_for_live_tests());
            }
            let row = session::create_child(
                self.turns.store(),
                self.workspace.clone(),
                format!("live-{provider}"),
                provider.into(),
                model.into(),
                autonomy.into(),
                None,
                parent.session_id().map(str::to_string),
            )
            .expect("child");
            session::set_options(
                self.turns.store(),
                row.id.clone(),
                model.into(),
                effort.into(),
                row.service_tier,
                autonomy.into(),
            )
            .expect("options");
            row.id
        }

        /// One turn on the real CLI: the message, and the report that ends it.
        fn live_say(&self, parent: &Caller, id: &str, text: &str) -> String {
            let sent = self.call(parent, "send_message", json!({ "to": id, "text": text })).expect("send");
            assert_eq!(sent["delivery"], "started", "{sent}");
            let out = self.wait(parent, id, json!({ "timeout_s": 180 }));
            assert_eq!(out["result"], "event", "{out}");
            let event = &out["sessions"][0];
            assert_eq!(event["outcome"], "completed", "{out}");
            event["result"].as_str().unwrap_or_default().to_string()
        }

        fn live_pid(&self, id: &str) -> u32 {
            self.turns.test_agents().pid_of(id).unwrap_or_else(|| panic!("{id} has no process up"))
        }

        /// Until the session's meter has a window: it comes in after the turn.
        fn live_window(&self, id: &str) -> crew_protocol::ContextReading {
            for _ in 0..400 {
                if let Some(reading) = self.turns.context(id).filter(|reading| reading.window.is_some()) {
                    return reading;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            panic!("the meter never had a window: {:?}", self.turns.context(id));
        }
    }

    fn says_one(report: &str) {
        assert!(report.to_lowercase().contains("one"), "the report was: {report:?}");
    }

    fn grok_live() -> bool {
        std::env::var("GROK_LIVE").ok().as_deref() == Some("1")
    }

    /// Kills the process and deletes the grok session it opened.
    struct GrokReap<'a>(&'a World, String);

    impl Drop for GrokReap<'_> {
        fn drop(&mut self) {
            let bound = self.0.row(&self.1).provider_session_id.filter(|id| !id.is_empty());
            self.0.turns.test_agents().kill(&self.1);
            let Some(id) = bound else { return };
            let Some(bin) = crate::shell_path::resolve("grok") else { return };
            let status = std::process::Command::new(bin)
                .args(["sessions", "delete", &id])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
            if !status.as_ref().is_ok_and(|code| code.success()) {
                eprintln!("grok sessions delete {id} exited {status:?}");
            }
        }
    }

    /// Prints what grok billed, read before the session is deleted.
    struct GrokSpend {
        label: &'static str,
        session: Option<String>,
    }

    impl GrokSpend {
        fn new(label: &'static str) -> Self {
            Self { label, session: None }
        }

        fn see(&mut self, w: &World, id: &str) {
            if self.session.is_none() {
                self.session = w.row(id).provider_session_id.filter(|value| !value.is_empty());
            }
        }
    }

    impl Drop for GrokSpend {
        fn drop(&mut self) {
            let Some(id) = self.session.take() else { return };
            let Some(path) = crate::provider_session::grok_transcript(&id) else {
                eprintln!("GROK_LIVE_SPEND {} {id} no-log", self.label);
                return;
            };
            let Ok(text) = std::fs::read_to_string(path) else { return };
            let mut total = 0.0;
            for line in text.lines() {
                let Ok(value) = serde_json::from_str::<Value>(line) else { continue };
                let Some(ticks) = value.pointer("/params/update/usage/costUsdTicks") else { continue };
                let ticks = ticks.as_f64().or_else(|| ticks.as_u64().map(|n| n as f64)).unwrap_or(0.0);
                total += ticks / 10_000_000_000.0;
            }
            eprintln!("GROK_LIVE_SPEND {} {total:.6}", self.label);
        }
    }

    /// The session id is bound before the model answers, so a failed turn
    /// still has a log to bill and delete.
    fn live_report(w: &World, parent: &Caller, id: &str, text: &str, spend: &mut GrokSpend) -> String {
        let sent = w.call(parent, "send_message", json!({ "to": id, "text": text })).expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        let deadline = Instant::now() + Duration::from_secs(30);
        while spend.session.is_none() && Instant::now() < deadline {
            spend.see(w, id);
            if spend.session.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let out = w.wait(parent, id, json!({ "timeout_s": 180 }));
        spend.see(w, id);
        assert_eq!(out["result"], "event", "{out}");
        let event = &out["sessions"][0];
        assert_eq!(event["outcome"], "completed", "{out}");
        event["result"].as_str().unwrap_or_default().to_string()
    }

    fn live_idle(w: &World, id: &str, spend: &mut GrokSpend) {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(180) {
            spend.see(w, id);
            let status = w.row(id).status;
            if !matches!(status.as_str(), "starting" | "working" | "needs-input")
                && !w.turns.is_running(id)
                && !w.turns.is_settling(id)
            {
                return;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        panic!("{id} never went idle: {}", w.row(id).status);
    }

    /// The unit-test binary does not speak `--mcp`. `crewd` from this build does.
    fn crewd_for_live_tests() -> String {
        let exe = std::env::current_exe().expect("exe");
        let crewd = exe.ancestors().map(|dir| dir.join("crewd")).find(|file| file.is_file());
        crewd.expect("build crewd before a live grok test: cargo build -p crewd").to_string_lossy().into_owned()
    }

    fn live_grok_user(w: &World, autonomy: &str) -> Session {
        w.turns.override_binary("grok", real_binary("grok"));
        w.turns.override_mcp_exe(crewd_for_live_tests());
        let mine = w.user_session("grok", "grok-4.5", autonomy);
        session::set_options(
            w.turns.store(),
            mine.id.clone(),
            "grok-4.5".into(),
            "low".into(),
            mine.service_tier,
            autonomy.into(),
        )
        .expect("options");
        w.row(&mine.id)
    }

    fn assistant_text(blocks: &[Block]) -> String {
        blocks.iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text.as_str()).collect()
    }

    /// An 8×8 solid red PNG. The name must not say the colour.
    const RED_PNG: &[u8] = &[
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0, 75, 109, 41, 220, 0,
        0, 0, 17, 73, 68, 65, 84, 120, 218, 99, 248, 207, 192, 128, 21, 49, 12, 45, 9, 0, 40, 255, 63, 193, 206, 119, 200, 79, 0,
        0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ];

    fn grok_summary_field(provider_id: &str, key: &str) -> Option<String> {
        let path = crate::provider_session::grok_transcript(provider_id)?;
        let text = std::fs::read_to_string(path.parent()?.join("summary.json")).ok()?;
        let summary: Value = serde_json::from_str(&text).ok()?;
        summary.get(key).and_then(Value::as_str).map(str::to_string)
    }

    /// Runs the real `claude`: two haiku turns of a few tokens each (the
    /// persona's system prompt is the bulk). Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_two_turns`
    #[test]
    #[ignore]
    fn live_claude_two_turns_run_on_one_process_and_the_meter_reads_a_window() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "claude", "claude-haiku-5-5", "low", "full");
        let _reap = Reap(&w, id.clone());

        says_one(&w.live_say(&parent, &id, "Reply with just the word one."));
        w.settle(&id);
        let pid = w.live_pid(&id);
        let reading = w.live_window(&id);
        assert!(reading.used > 0 && reading.window.is_some_and(|window| window > reading.used), "{reading:?}");

        says_one(&w.live_say(&parent, &id, "Again: reply with just the word one."));
        w.settle(&id);
        assert_eq!(w.live_pid(&id), pid, "the second turn started another process");
    }

    /// A real child of `provider` runs one turn for a bot parent, whose
    /// report wakes it; then the child is stopped while idle, and the
    /// parent is not woken again for it: no letter, no turn. The parent runs
    /// on a fake CLI of another provider, so the real one never stands in
    /// for it and every turn it takes is in a launch log.
    /// `binary`, when the one `live_child` finds is not the one to run.
    fn live_idle_exit_wakes_no_one(w: &World, provider: &str, model: &str, effort: &str, binary: Option<String>) {
        let bot = if provider == "opencode" {
            w.turns.override_binary("claude", fake_claude(&w.dir));
            let row = session::create(
                w.turns.store(),
                w.workspace.clone(),
                "bot".into(),
                "Planner".into(),
                "claude".into(),
                "sonnet".into(),
                String::new(),
                "full".into(),
            )
            .expect("bot");
            Caller::from_session(row)
        } else {
            w.session("bot", "Planner", "full")
        };
        let me = bot.session_id().unwrap().to_string();
        let turns_of_parent = || w.launches().len() + launched(&w.dir.join("claude-launch.log")).len();
        let id = w.live_child(&bot, provider, model, effort, "full");
        if let Some(binary) = binary {
            w.turns.override_binary(provider, binary);
        }
        let _reap = Reap(w, id.clone());
        let sent = w.call(&bot, "send_message", json!({ "to": id, "text": "Reply with just the word one." })).expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        until_long("the child's turn ended", Duration::from_secs(240), || {
            !w.turns.is_running(&id) && !matches!(w.row(&id).status.as_str(), "starting" | "working")
        });
        let ended =
            w.blocks(&id).iter().rev().take(4).map(|b| format!("{:?}: {}", b.role, b.text)).collect::<Vec<_>>().join("\n");
        assert_eq!(w.row(&id).status, "idle", "{provider}'s turn did not end cleanly:\n{ended}");
        let report = w.heard(&me, &id);
        says_one(&report.iter().find(|b| b.from_bot.as_ref().is_some_and(|f| f.id == id)).expect("no report").text);
        w.settle(&me);
        let waiting = |w: &World| -> Vec<String> {
            crate::mailbox::waiting(w.turns.store(), &me)
                .unwrap()
                .into_iter()
                .map(|l| format!("{} from {}: {}", l.kind, l.from.name, l.text))
                .collect()
        };
        // A parent turn that fails before its CLI reads the report hands the
        // letter back to the box: that is the parent's failure, not the exit's.
        let before = waiting(w);
        assert!(before.is_empty() && w.row(&me).status != "error", "the parent's turn on the report failed: {before:?}");
        let woken = turns_of_parent();
        let heard = w.blocks(&me).len();

        w.call(&bot, "stop_session", json!({ "session": id })).expect("stop");
        assert_eq!(w.row(&id).status, "exited");
        assert!(w.turns.test_agents().pid_of(&id).is_none(), "{provider}'s process outlived the exit");
        std::thread::sleep(Duration::from_secs(3));
        let left = waiting(w);
        assert!(left.is_empty(), "the exit left a letter: {left:?}");
        assert_eq!(turns_of_parent(), woken, "the exit woke the parent");
        assert_eq!(w.blocks(&me).len(), heard, "the exit reached the parent's transcript");
        let out = w.wait(&bot, &id, json!({ "timeout_s": 1 }));
        assert_eq!(out["sessions"][0]["event"], "exited", "{out}");
        eprintln!("{provider}: stopped without waking the parent");
    }

    /// Runs the real `claude` on haiku, low effort. Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --nocapture live_claude_idle_exit`
    #[test]
    #[ignore]
    fn live_claude_idle_exit_wakes_no_one() {
        live_idle_exit_wakes_no_one(&world(), "claude", "claude-haiku-5-5", "low", None);
    }

    /// Runs the real `codex` on luna, low effort. Needs `codex login`.
    /// `cargo test -p crew-core --lib -- --ignored --nocapture live_codex_idle_exit`
    #[test]
    #[ignore]
    fn live_codex_idle_exit_wakes_no_one() {
        live_idle_exit_wakes_no_one(&world(), "codex", "gpt-5.6-luna", "low", None);
    }

    /// Runs the real opencode 2.x server on a free model, with folders of its
    /// own as `live_opencode_a_turn` has. Run it alone: it moves HOME.
    /// `cargo test -p crew-core --lib -- --ignored --nocapture live_opencode_idle_exit`
    #[test]
    #[ignore]
    fn live_opencode_idle_exit_wakes_no_one() {
        let w = world();
        let binary = crate::shell_path::resolve_opencode().expect("opencode 2.x").to_string_lossy().into_owned();
        let home = w.dir.join("opencode-home");
        for (key, sub) in [
            ("XDG_DATA_HOME", "data"),
            ("XDG_CONFIG_HOME", "config"),
            ("XDG_STATE_HOME", "state"),
            ("XDG_CACHE_HOME", "cache"),
            ("HOME", ""),
        ] {
            let dir = home.join(sub);
            std::fs::create_dir_all(&dir).expect("dir");
            std::env::set_var(key, dir);
        }
        let _server = Reap(&w, "opencode:server".into());
        let model = std::env::var("OPENCODE_LIVE_MODEL").unwrap_or_else(|_| "opencode/nemotron-3.5-lightning-free".into());
        live_idle_exit_wakes_no_one(&w, "opencode", &model, "", Some(binary));
    }

    /// Until `done` holds, for as long as a real model may take.
    fn until_long(what: &str, limit: Duration, done: impl Fn() -> bool) {
        let end = std::time::Instant::now() + limit;
        while std::time::Instant::now() < end {
            if done() {
                return;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        panic!("never {what}");
    }

    /// The user's own session on the real `claude`, on haiku.
    fn live_users_claude(w: &World) -> Session {
        w.turns.override_binary("claude", real_binary("claude"));
        w.user_session("claude", "claude-haiku-5-5", "full")
    }

    /// Runs the real `claude`: one haiku turn that leaves `sleep 20` running in
    /// the background and answers, which ends the turn with the process up;
    /// then, when the shell completes, the turn the CLI starts by itself,
    /// which the session takes as its own. Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_background`
    #[test]
    #[ignore]
    fn live_claude_background_work_outlives_the_turn_and_the_cli_reports_it_in_a_turn_of_its_own() {
        use crew_protocol::BackgroundState;
        let w = world();
        let mine = live_users_claude(&w);
        let _reap = Reap(&w, mine.id.clone());
        let at = std::time::Instant::now();
        w.type_to(
            &mine,
            "Use the Bash tool with run_in_background: true to run `sleep 20`. Then reply with just the word started. \
             When you are told it finished, reply with just the word done.",
            None,
            None,
        );
        until_long("the turn answered", Duration::from_secs(120), || {
            !w.turns.is_running(&mine.id) && w.row(&mine.id).status == "done"
        });
        let answered = at.elapsed();
        let list = w.turns.background_list(&mine.id);
        assert!(list.live && list.commands.len() == 1, "{list:?}");
        assert_eq!(list.commands[0].state, BackgroundState::Running, "{list:?}");
        assert!(w.turns.is_pinned(&mine.id));
        let pid = w.live_pid(&mine.id);

        let done = || {
            w.blocks(&mine.id)
                .iter()
                .any(|block| block.role == BlockRole::Assistant && block.text.to_lowercase().contains("done"))
        };
        until_long("the CLI's own turn ended", Duration::from_secs(120), || done() && !w.turns.is_running(&mine.id));
        let reported = at.elapsed();
        assert_eq!(w.row(&mine.id).status, "done");
        assert_eq!(w.turns.background_list(&mine.id).commands[0].state, BackgroundState::Completed);
        assert_eq!(w.live_pid(&mine.id), pid, "the CLI's turn ran on another process");
        assert_eq!(users_lines(&w, &mine.id).len(), 1, "the CLI's turn was given a message");
        eprintln!("answered at {answered:?}, the CLI's own turn ended at {reported:?}");
    }

    /// Runs the real `claude`: one haiku turn in which the model starts an
    /// Explore subagent in the foreground and waits on it. The entry is listed
    /// as the one the turn waits on, with the tokens and the step the CLI
    /// reports, and `stop_task` from the panel stops it: the subagent ends
    /// `stopped` long before its 40 s, and the model is told the call was
    /// rejected, which ends the turn. Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_stop_task`
    #[test]
    #[ignore]
    fn live_claude_stop_task_stops_a_subagent_the_turn_waits_on() {
        use crew_protocol::{BackgroundKind, BackgroundState};
        let w = world();
        let mine = live_users_claude(&w);
        let _reap = Reap(&w, mine.id.clone());
        w.type_to(
            &mine,
            "Use the Agent tool with subagent_type Explore and run_in_background false (a foreground subagent) whose \
             prompt is: run exactly this with Bash: python3 -c \"import time; time.sleep(40)\" and then say done. \
             Then reply ok.",
            None,
            None,
        );
        let list = {
            let end = std::time::Instant::now() + Duration::from_secs(120);
            loop {
                let list = w.turns.background_list(&mine.id);
                if list.commands.iter().any(|row| row.tokens.is_some_and(|tokens| tokens > 0)) {
                    break list;
                }
                assert!(std::time::Instant::now() < end, "the subagent never reported its tokens: {list:?}");
                std::thread::sleep(Duration::from_millis(200));
            }
        };
        let row = list.commands.iter().find(|row| row.kind == BackgroundKind::Subagent).expect("the subagent");
        assert_eq!((row.state, row.foreground, row.stoppable), (BackgroundState::Running, Some(true), Some(true)), "{row:?}");
        assert!(row.activity.is_some(), "{row:?}");
        let at = std::time::Instant::now();
        w.turns.background_stop(&mine.id, &row.id).expect("stop the subagent");
        until_long("the turn ended", Duration::from_secs(60), || !w.turns.is_running(&mine.id));
        eprintln!("stopped, and the turn ended, after {:?}", at.elapsed());
        assert!(at.elapsed() < Duration::from_secs(30), "the subagent ran to its end");
        let row = w.turns.background_list(&mine.id).commands.into_iter().find(|one| one.id == row.id).expect("row");
        assert_eq!(row.state, BackgroundState::Stopped, "{row:?}");
        assert!(row.tokens.is_some_and(|tokens| tokens > 0), "{row:?}");
        assert!(row.model.is_some() && row.window.is_some(), "{row:?}");
    }

    /// Runs the real `claude`: one haiku turn that leaves `sleep 60` running in
    /// the background and goes on in the foreground, stopped with Esc. The
    /// interrupt (with `perTaskStopAffordance` declared) spares the shell, the
    /// process stays, and the shell is stopped from the panel after, which
    /// wakes nobody. Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_esc`
    #[test]
    #[ignore]
    fn live_claude_esc_stops_the_turn_and_spares_the_work_in_the_background() {
        use crew_protocol::BackgroundState;
        let w = world();
        let mine = live_users_claude(&w);
        let _reap = Reap(&w, mine.id.clone());
        w.type_to(
            &mine,
            "First use the Bash tool with run_in_background: true to run `sleep 60`. Then, in a separate Bash call in \
             the foreground, run `python3 -c \"import time; time.sleep(20)\"`. Then reply with just the word ok.",
            None,
            None,
        );
        until_long("the shell runs in the background", Duration::from_secs(120), || {
            w.turns.background_list(&mine.id).commands.iter().any(|row| row.state == BackgroundState::Running)
        });
        std::thread::sleep(Duration::from_secs(3));
        assert!(w.turns.is_running(&mine.id), "the turn ended before it could be stopped");
        let pid = w.live_pid(&mine.id);
        w.turns.stop(&mine.id).expect("stop");
        until_long("the session is idle", Duration::from_secs(30), || {
            !w.turns.is_running(&mine.id) && w.row(&mine.id).status == "idle"
        });
        // The interrupt's own result came: the process is idle, kept.
        until_long("the stop was answered", Duration::from_secs(10), || w.turns.idle_since(&mine.id).is_some());
        std::thread::sleep(Duration::from_secs(2));
        let list = w.turns.background_list(&mine.id);
        assert!(list.live, "{list:?}");
        let shell = list.commands.iter().find(|row| row.state == BackgroundState::Running).expect("the interrupt took the shell");
        assert_eq!(w.live_pid(&mine.id), pid, "the stop let the process go");
        assert!(w.turns.background_output(&mine.id, &shell.id).is_ok());

        w.turns.background_stop(&mine.id, &shell.id).expect("stop the shell");
        std::thread::sleep(Duration::from_secs(5));
        assert!(!w.turns.is_running(&mine.id), "a shell stopped from the panel woke the model");
        let row = w.turns.background_list(&mine.id).commands.into_iter().find(|row| row.id == shell.id).expect("row");
        assert_eq!(row.state, BackgroundState::Stopped);
    }

    /// Runs the real `claude`: three turns, haiku then sonnet, with the model
    /// and the effort changed between them (a `set_model` and an
    /// `apply_flag_settings` on the live process). Needs `claude auth login`.
    /// It once failed about 1 run in 5, and not because a request went
    /// unanswered: the CLI checks a full model id (`claude-sonnet-4-5`) with
    /// the server before it answers `set_model`, for up to a deadline of 5 s
    /// of its own, so the answer came at 5.0 to 5.6 s in some runs, just past
    /// the 5 s that Crew waited. And when that check does not finish in time
    /// the CLI refuses with "Couldn't confirm model ... Try again" (1 run in
    /// 15). A `set_model` is now waited for longer (`SET_MODEL_TIMEOUT`) and
    /// asked a second time after a refusal; a launch again here means
    /// something else broke.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_model`
    #[test]
    #[ignore]
    fn live_claude_model_and_effort_change_between_turns_on_the_same_process() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "claude", "claude-haiku-5-5", "low", "full");
        let _reap = Reap(&w, id.clone());

        says_one(&w.live_say(&parent, &id, "Reply with just the word one."));
        let row = w.settle(&id);
        let pid = w.live_pid(&id);
        session::set_options(
            w.turns.store(),
            id.clone(),
            "claude-sonnet-4-5".into(),
            "medium".into(),
            row.service_tier,
            row.autonomy,
        )
        .expect("options");

        says_one(&w.live_say(&parent, &id, "Reply with just the word one."));
        w.settle(&id);
        assert_eq!(w.live_pid(&id), pid, "the settings change launched another process");
        assert_eq!(w.row(&id).model, "claude-sonnet-4-5");
        let row = w.row(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, "low".into(), row.service_tier, row.autonomy)
            .expect("options");
        says_one(&w.live_say(&parent, &id, "Reply with just the word one."));
        w.settle(&id);
        assert_eq!(w.live_pid(&id), pid);
    }

    /// Runs the real `codex app-server`: three gpt-5.6-luna turns at low or
    /// medium effort. Needs `codex login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_codex`
    #[test]
    #[ignore]
    fn live_codex_two_turns_run_on_one_app_server_and_an_effort_change_keeps_it() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "codex", "gpt-5.6-luna", "low", "full");
        let _reap = Reap(&w, id.clone());

        says_one(&w.live_say(&parent, &id, "Reply with just the word one."));
        w.settle(&id);
        let pid = w.live_pid(&id);
        let reading = w.live_window(&id);
        assert!(reading.used > 0, "{reading:?}");

        says_one(&w.live_say(&parent, &id, "Again: reply with just the word one."));
        w.settle(&id);
        assert_eq!(w.live_pid(&id), pid, "the second turn started another app server");

        let row = w.row(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, "medium".into(), row.service_tier, row.autonomy)
            .expect("options");
        says_one(&w.live_say(&parent, &id, "Once more: reply with just the word one."));
        w.settle(&id);
        assert_eq!(w.live_pid(&id), pid, "the effort change started another app server");
    }

    /// Runs the real opencode 2.x server on a free model, with its own data,
    /// config and home folders so nothing of the user's is read or written: a
    /// plain turn, a steer into a turn running a command, and the meter.
    /// Needs the network. `OPENCODE_LIVE_MODEL` names another free model.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_opencode`
    #[test]
    #[ignore]
    fn live_opencode_a_turn_a_steer_and_the_meter_run_on_the_shared_server() {
        let w = world();
        // Found with the user's own home, before the server gets another.
        let binary = crate::shell_path::resolve_opencode().expect("opencode 2.x").to_string_lossy().into_owned();
        let home = w.dir.join("opencode-home");
        for (key, sub) in [
            ("XDG_DATA_HOME", "data"),
            ("XDG_CONFIG_HOME", "config"),
            ("XDG_STATE_HOME", "state"),
            ("XDG_CACHE_HOME", "cache"),
            ("HOME", ""),
        ] {
            let dir = home.join(sub);
            std::fs::create_dir_all(&dir).expect("dir");
            std::env::set_var(key, dir);
        }
        w.turns.override_binary("opencode", binary);
        // The server is the daemon's, not a session's: it outlives the test.
        let _reap = Reap(&w, "opencode:server".into());
        let model = std::env::var("OPENCODE_LIVE_MODEL").unwrap_or_else(|_| "opencode/nemotron-3.5-lightning-free".into());
        let mine = w.user_session("opencode", &model, "full");
        let words = |w: &World| -> String {
            w.blocks(&mine.id)
                .iter()
                .filter(|block| block.role == crew_protocol::BlockRole::Assistant)
                .map(|block| block.text.clone())
                .collect::<Vec<_>>()
                .join("\n")
        };
        let idle = |w: &World| !w.turns.is_running(&mine.id);

        w.type_to(&mine, "Reply with just the word one.", None, None);
        until_long("the first turn ended", Duration::from_secs(180), || idle(&w) && !words(&w).is_empty());
        assert!(words(&w).to_lowercase().contains("one"), "{}", words(&w));
        let reading = w.live_window(&mine.id);
        assert!(reading.used > 0 && reading.window.is_some_and(|window| window > reading.used), "{reading:?}");
        let bound = w.row(&mine.id).provider_session_id.expect("bound to an opencode session");
        // The `/` menu is what the server reports for the folder.
        let menu = w.turns.commands_list(&mine.id).expect("menu");
        assert!(menu.entries.iter().any(|entry| entry.kind != "crew"), "nothing of opencode's in {menu:?}");

        w.type_to(&mine, "Run `sleep 6` in the shell, then say done.", None, None);
        until_tool(&w, &w.user(), &mine.id);
        let steered = w.type_to(&mine, "Also finish your answer with the word banana.", Some("steer"), None);
        assert_eq!(steered.delivery.as_deref(), Some("steered"));
        until_long("the second turn ended", Duration::from_secs(240), || idle(&w) && w.queue(&mine.id).is_empty());
        let said = words(&w).to_lowercase();
        assert!(said.contains("banana"), "the steer was never read: {said}");
        assert_eq!(w.row(&mine.id).provider_session_id, Some(bound.clone()), "the second turn carried the conversation on");
        let after = w.live_window(&mine.id);
        assert!(after.used >= reading.used, "{reading:?} then {after:?}");

        // `/compact` goes to the server's compaction, and ends as a turn does.
        w.type_with(&mine, "/compact", Some("compact"), &[], None, None);
        until_long("the compaction ended", Duration::from_secs(240), || idle(&w));
        let compacted = w.live_window(&mine.id);
        assert!(compacted.used < after.used || compacted.stale.is_some(), "{after:?} then {compacted:?}");
    }

    /// Runs the real opencode 2.x server on a free model, isolated as above:
    /// a turn that starts one task subagent. Its entry names the model it ran
    /// on and, when opencode gives it a variant, the effort.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 --nocapture live_opencode_a_subagent`
    #[test]
    #[ignore]
    fn live_opencode_a_subagent_entry_names_its_model() {
        use crew_protocol::BackgroundKind;
        let w = world();
        let binary = crate::shell_path::resolve_opencode().expect("opencode 2.x").to_string_lossy().into_owned();
        let home = w.dir.join("opencode-home");
        for (key, sub) in [
            ("XDG_DATA_HOME", "data"),
            ("XDG_CONFIG_HOME", "config"),
            ("XDG_STATE_HOME", "state"),
            ("XDG_CACHE_HOME", "cache"),
            ("HOME", ""),
        ] {
            let dir = home.join(sub);
            std::fs::create_dir_all(&dir).expect("dir");
            std::env::set_var(key, dir);
        }
        w.turns.override_binary("opencode", binary);
        let _reap = Reap(&w, "opencode:server".into());
        let model = std::env::var("OPENCODE_LIVE_MODEL").unwrap_or_else(|_| "opencode/nemotron-3.5-lightning-free".into());
        let mine = w.user_session("opencode", &model, "full");
        w.type_to(
            &mine,
            "Use the task tool to start exactly one general subagent whose task is to reply with just the word one. Wait for it, then reply with just the word finished.",
            None,
            None,
        );
        until_long("the turn ended", Duration::from_secs(240), || !w.turns.is_running(&mine.id));
        let list = w.turns.background_list(&mine.id);
        eprintln!("entries: {:#?}", list.commands);
        let row = list.commands.iter().find(|row| row.kind == BackgroundKind::Subagent).expect("an entry for the subagent");
        assert_eq!(row.model.as_deref(), Some(model.as_str()), "{row:?}");
    }

    /// One real `grok agent stdio` turn, then a second on the same process.
    /// Needs `grok` logged in. Does nothing unless `GROK_LIVE=1`, so
    /// `--ignored` does not spend a call by accident.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok`
    #[test]
    #[ignore]
    fn live_grok_two_turns_run_on_one_process() {
        if std::env::var("GROK_LIVE").ok().as_deref() != Some("1") {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "ask");
        let _reap = GrokReap(&w, id.clone());
        let report = w.live_say(&parent, &id, "Reply with just the word one.");
        says_one(&report);
        w.settle(&id);
        let pid = w.live_pid(&id);
        let report = w.live_say(&parent, &id, "Reply with just the word two.");
        w.settle(&id);
        assert!(report.to_lowercase().contains("two"), "the report was: {report:?}");
        assert_eq!(w.live_pid(&id), pid, "the second turn started another process");
    }

    /// Crew's MCP server answers a child. The row is the real tool, not the
    /// `use_tool` wrapper grok calls it through.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_mcp_list_peers`
    #[test]
    #[ignore]
    fn live_grok_mcp_list_peers() {
        use crew_protocol::ToolDetail;
        if !grok_live() {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "ask");
        let _reap = GrokReap(&w, id.clone());
        let mut spend = GrokSpend::new("mcp");
        let report =
            live_report(&w, &parent, &id, "Call crew__list_peers once. Reply with just the other session's name.", &mut spend);
        w.settle(&id);
        let blocks = w.blocks(&id);
        let tool = blocks
            .iter()
            .find_map(|block| {
                block.tool.as_ref().filter(|tool| tool.name == "mcp__crew__list_peers" && tool.status == ToolStatus::Completed)
            })
            .unwrap_or_else(|| {
                let shown: Vec<String> = blocks
                    .iter()
                    .filter_map(|block| block.tool.as_ref().map(|tool| format!("{} {:?}", tool.name, tool.status)))
                    .collect();
                panic!("no completed list_peers: {shown:?}");
            });
        assert_ne!(tool.name, "use_tool");
        match &tool.detail {
            Some(ToolDetail::Crew { verb, targets, text, .. }) => {
                assert_eq!(verb, "list_peers");
                assert!(targets.is_empty() && text.is_none(), "the call was not list_peers with no arguments: {tool:?}");
            }
            other => panic!("list_peers was not the unwrapped call: {other:?}"),
        }
        assert!(report.to_lowercase().contains("shell"), "the report did not reflect list_peers: {report:?}");
    }

    /// Ask to full relaunches. The new process loads the session, so the word
    /// from the first turn is still there.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_autonomy_relaunches`
    #[test]
    #[ignore]
    fn live_grok_autonomy_relaunches_and_remembers() {
        if !grok_live() {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "ask");
        let _reap = GrokReap(&w, id.clone());
        let mut spend = GrokSpend::new("autonomy");
        let report = live_report(&w, &parent, &id, "Remember the word mango. Reply with just the word ok.", &mut spend);
        assert!(report.to_lowercase().contains("ok"), "{report:?}");
        w.settle(&id);
        let pid = w.live_pid(&id);
        let bound = w.row(&id).provider_session_id.clone();
        let row = w.row(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, row.effort, row.service_tier, "full".into())
            .expect("options");
        let report = live_report(&w, &parent, &id, "What word did I ask you to remember? Reply with just the word.", &mut spend);
        w.settle(&id);
        assert_ne!(w.live_pid(&id), pid, "full kept the ask process");
        assert_eq!(w.row(&id).provider_session_id, bound, "the load opened a new grok session");
        assert!(report.to_lowercase().contains("mango"), "the session was not loaded: {report:?}");
    }

    /// The model and the effort are set on the process already held.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_effort_change`
    #[test]
    #[ignore]
    fn live_grok_effort_change_keeps_the_process() {
        if !grok_live() {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "ask");
        let _reap = GrokReap(&w, id.clone());
        let mut spend = GrokSpend::new("effort");
        live_report(&w, &parent, &id, "Reply with just the word one.", &mut spend);
        w.settle(&id);
        let pid = w.live_pid(&id);
        let row = w.row(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, "medium".into(), row.service_tier, row.autonomy)
            .expect("options");
        let report = live_report(&w, &parent, &id, "Reply with just the word two.", &mut spend);
        w.settle(&id);
        assert!(report.to_lowercase().contains("two"), "{report:?}");
        assert_eq!(w.live_pid(&id), pid, "the effort change started another process");
        let bound = w.row(&id).provider_session_id.clone().expect("bound");
        let mut effort = None;
        for _ in 0..20 {
            effort = grok_summary_field(&bound, "reasoning_effort");
            if effort.as_deref().is_some_and(|value| value.eq_ignore_ascii_case("medium")) {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        assert_eq!(effort.as_deref().map(|value| value.to_ascii_lowercase()), Some("medium".into()), "summary.json");
        let model = grok_summary_field(&bound, "current_model_id").unwrap_or_default();
        assert!(model.contains("grok-4.5"), "the turn left {model}");
    }

    /// Ask mode stops a shell on the card. Allow is the same answer the UI
    /// sends, and the command then runs in the session's folder.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_ask_approval`
    #[test]
    #[ignore]
    fn live_grok_ask_approval_creates_the_file() {
        if !grok_live() {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "ask");
        let _reap = GrokReap(&w, id.clone());
        let mut spend = GrokSpend::new("approval");
        let sent = w
            .call(
                &parent,
                "send_message",
                json!({ "to": id, "text": "Run exactly this shell command, then reply with just the word done: printf ok > grok-asked.txt" }),
            )
            .expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        let asked = w.wait(&parent, &id, json!({ "timeout_s": 180 }));
        spend.see(&w, &id);
        assert_eq!(asked["result"], "event", "{asked}");
        assert_eq!(asked["sessions"][0]["event"], "needs-input", "{asked}");
        let request = &asked["sessions"][0]["request"];
        assert_eq!(request["kind"], "approval", "{request}");
        assert!(request.to_string().contains("grok-asked.txt"), "the approval was not the shell command: {request}");
        assert_eq!(w.row(&id).status, "needs-input");
        let card = w.blocks(&id).into_iter().find_map(|block| block.approval).expect("no approval card");
        assert!(card.decided.is_none(), "the card was already decided: {card:?}");
        w.turns.respond(&id, request["request_id"].as_u64().expect("request id"), ApprovalDecision::Allow).expect("allow");
        let done = w.wait(&parent, &id, json!({ "timeout_s": 180 }));
        assert_eq!(done["sessions"][0]["outcome"], "completed", "{done}");
        w.settle(&id);
        let path = w.dir.join("grok-asked.txt");
        let body = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path:?} missing: {error}"));
        assert!(body.contains("ok"), "{body:?}");
    }

    /// A file attached the way the composer attaches one is a path in the
    /// prompt. The model reads it and names the colour.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_image`
    #[test]
    #[ignore]
    fn live_grok_image_attachment_is_read() {
        if !grok_live() {
            return;
        }
        let w = world();
        let mine = live_grok_user(&w, "full");
        let _reap = GrokReap(&w, mine.id.clone());
        let mut spend = GrokSpend::new("image");
        let path = w.dir.join("swatch.png");
        std::fs::write(&path, RED_PNG).expect("png");
        let file = crew_protocol::AttachedFile {
            name: "swatch.png".into(),
            path: path.to_string_lossy().into_owned(),
            kind: Some(crew_protocol::AttachedFileKind::Image),
            size: Some(RED_PNG.len() as u64),
        };
        let started = w.type_to(&mine, "What colour is the attached image? Reply with one word.", None, Some(vec![file]));
        assert_eq!(started.delivery.as_deref(), Some("started"));
        live_idle(&w, &mine.id, &mut spend);
        let blocks = w.blocks(&mine.id);
        let attached = blocks.iter().any(|block| {
            block.role == BlockRole::User
                && block.files.as_ref().is_some_and(|files| {
                    files
                        .iter()
                        .any(|file| file.kind == Some(crew_protocol::AttachedFileKind::Image) && file.name == "swatch.png")
                })
        });
        assert!(attached, "the image was not on the user message: {blocks:?}");
        let said = assistant_text(&blocks);
        assert!(said.to_lowercase().contains("red"), "the model did not see the image: {said:?}");
    }

    /// Stop kills the turn. The next one loads the same grok session and can
    /// still answer from the turn that finished.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_stop_then_resume`
    #[test]
    #[ignore]
    fn live_grok_stop_then_resume_keeps_the_session() {
        if !grok_live() {
            return;
        }
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "grok", "grok-4.5", "low", "full");
        let _reap = GrokReap(&w, id.clone());
        let mut spend = GrokSpend::new("stop");
        let report = live_report(&w, &parent, &id, "Remember the word kiwi. Reply with just the word ok.", &mut spend);
        assert!(report.to_lowercase().contains("ok"), "{report:?}");
        w.settle(&id);
        let bound = w.row(&id).provider_session_id.clone();
        let tools_before = w.blocks(&id).iter().filter(|block| block.tool.is_some()).count();
        let sent = w
            .call(
                &parent,
                "send_message",
                json!({ "to": id, "text": "Run the shell command sleep 30. Do not reply until it exits." }),
            )
            .expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline && w.turns.is_running(&id) {
            if w.blocks(&id).iter().filter(|block| block.tool.is_some()).count() > tools_before {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        assert!(w.turns.is_running(&id), "the turn ended before it could be stopped");
        let stopped = w.call(&parent, "interrupt_session", json!({ "session": id })).expect("interrupt");
        assert_eq!(stopped["interrupted"], true, "{stopped}");
        w.settle(&id);
        // The stopped turn is its own event. Mark it seen, or the next wait
        // returns it and never reaches the turn that follows.
        let ended = w.wait(&parent, &id, json!({ "timeout_s": 30 }));
        assert_eq!(ended["sessions"][0]["outcome"], "stopped", "{ended}");
        let report = live_report(&w, &parent, &id, "What word did I ask you to remember? Reply with just the word.", &mut spend);
        w.settle(&id);
        assert_eq!(w.row(&id).provider_session_id, bound, "the session id changed");
        assert!(report.to_lowercase().contains("kiwi"), "the resumed session forgot the first turn: {report:?}");
    }

    /// The history decoder, on the session's own `updates.jsonl`, shows the
    /// same user text, assistant text, and tool names the live turn stored.
    /// `GROK_LIVE=1 cargo test -p crew-core --lib -- --ignored --test-threads=1 live_grok_history_matches`
    #[test]
    #[ignore]
    fn live_grok_history_matches_the_live_transcript() {
        if !grok_live() {
            return;
        }
        let w = world();
        let mine = live_grok_user(&w, "full");
        let _reap = GrokReap(&w, mine.id.clone());
        let mut spend = GrokSpend::new("history");
        let prompt = "Run the shell command echo grok-live. Then reply with just the word done.";
        let started = w.type_to(&mine, prompt, None, None);
        assert_eq!(started.delivery.as_deref(), Some("started"));
        live_idle(&w, &mine.id, &mut spend);
        let live = transcript_view(&w.blocks(&mine.id));
        let bound = w.row(&mine.id).provider_session_id.clone().expect("bound");
        let path = crate::provider_session::grok_transcript(&bound).expect("updates.jsonl");
        let mut history = crate::session_history::History::open(&path, crate::session_history::grok::GrokDecoder::default(), 64)
            .expect("history");
        while history.has_earlier() {
            history.load_earlier(64).expect("earlier");
        }
        let decoded = transcript_view(history.blocks());
        assert_eq!(decoded.0, live.0, "user text");
        assert_eq!(decoded.1, live.1, "assistant text");
        assert_eq!(decoded.2, live.2, "tool names");
        assert!(live.2.iter().any(|name| name == "bash"), "no shell ran: {:?}", live.2);
        assert!(live.1.to_lowercase().contains("done"), "assistant: {}", live.1);
        assert_eq!(live.0, prompt);
    }

    /// User text, assistant text, and tool names, in transcript order.
    fn transcript_view(blocks: &[Block]) -> (String, String, Vec<String>) {
        let user = blocks
            .iter()
            .filter(|block| block.role == BlockRole::User && block.hidden != Some(true))
            .map(|block| block.text.trim().to_string())
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        let assistant = assistant_text(blocks).trim().to_string();
        let tools = blocks.iter().filter_map(|block| block.tool.as_ref().map(|tool| tool.name.clone())).collect();
        (user, assistant, tools)
    }

    /// Runs the real `codex app-server`: one gpt-5.6-luna turn at low effort
    /// in which the model spawns an agent that says one. The agent's words are
    /// the steps of the spawn call and its tokens and end are its entry's; the
    /// parent's message holds the parent's words alone. Needs `codex login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 --nocapture live_codex_a_spawned`
    #[test]
    #[ignore]
    fn live_codex_a_spawned_agent_is_steps_and_an_entry_and_none_of_the_parents_message() {
        use crew_protocol::{BackgroundKind, BackgroundState, BlockRole, ToolDetail};
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "codex", "gpt-5.6-luna", "low", "full");
        let _reap = Reap(&w, id.clone());

        let report = w.live_say(
            &parent,
            &id,
            "You must call the spawn_agent tool exactly once, with the task: reply with just the word one. Do not answer before spawning it. Wait for the agent, then reply with just the word finished.",
        );
        w.settle(&id);
        let list = until_background(&w, &id, |list| list.commands.iter().any(|row| row.state != BackgroundState::Running));
        let blocks = w.turns.transcripts().since(&id, 0).0;
        eprintln!("report: {report:?}\nentry: {:#?}", list.commands);
        for block in &blocks {
            eprintln!(
                "{:?} {:?} {:?}",
                block.role,
                block.text,
                block.tool.as_ref().map(|tool| (&tool.name, &tool.status, &tool.detail))
            );
        }

        let row = list.commands.iter().find(|row| row.kind == BackgroundKind::Subagent).expect("an entry for the agent");
        assert_eq!(row.state, BackgroundState::Completed, "{row:?}");
        assert!(row.thread_id.is_some() && row.tool_call_id.is_some(), "{row:?}");
        assert!(row.tokens.is_some_and(|tokens| tokens > 0) && row.window.is_some(), "{row:?}");
        assert!(row.model.is_some() && row.effort.is_some(), "the agent's model and effort: {row:?}");
        let call = blocks
            .iter()
            .filter_map(|block| block.tool.as_ref())
            .find(|tool| Some(&tool.call_id) == row.tool_call_id.as_ref())
            .expect("the spawn call");
        let Some(ToolDetail::Agent { steps: Some(steps), .. }) = &call.detail else {
            panic!("the spawn call has no steps: {call:?}");
        };
        assert!(
            steps.iter().any(|step| step.role == BlockRole::Assistant && step.text.to_lowercase().contains("one")),
            "{steps:?}"
        );
        let said: String =
            blocks.iter().filter(|block| block.role == BlockRole::Assistant).map(|block| block.text.as_str()).collect();
        assert!(
            said.to_lowercase().contains("finished") && !said.to_lowercase().contains("one"),
            "the parent's message was {said:?}"
        );
    }

    /// Runs the real `claude`: three haiku turns. Ask to Edits is a control
    /// request on the live process; Edits to Full is a flag of the launch, so
    /// another process takes the same conversation, and still remembers it.
    /// Needs `claude auth login`.
    /// `cargo test -p crew-core --lib -- --ignored --test-threads=1 live_claude_autonomy`
    #[test]
    #[ignore]
    fn live_claude_autonomy_edits_in_place_and_full_relaunches_on_the_conversation() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let id = w.live_child(&parent, "claude", "claude-haiku-5-5", "low", "ask");
        let _reap = Reap(&w, id.clone());

        w.live_say(&parent, &id, "Remember the word mango. Reply with just the word ok.");
        let row = w.settle(&id);
        let first = w.live_pid(&id);
        session::set_options(w.turns.store(), id.clone(), row.model, row.effort, row.service_tier, "edits".into())
            .expect("options");

        w.live_say(&parent, &id, "Reply with just the word ok.");
        let row = w.settle(&id);
        assert_eq!(w.live_pid(&id), first, "Ask to Edits launched another process");
        session::set_options(w.turns.store(), id.clone(), row.model, row.effort, row.service_tier, "full".into())
            .expect("options");

        let report = w.live_say(&parent, &id, "What word did I ask you to remember? Reply with just the word.");
        w.settle(&id);
        assert_ne!(w.live_pid(&id), first, "Edits to Full kept the process");
        assert!(report.to_lowercase().contains("mango"), "the conversation was not resumed: {report:?}");
    }

    fn entry(prompt: &str) -> Value {
        json!({ "provider": "opencode", "prompt": prompt })
    }

    /// Decision 9: each entry succeeds or fails on its own, and the result
    /// lists both; a longer list than 20 is refused whole.
    #[test]
    fn start_sessions_starts_each_entry_on_its_own_and_lists_both() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let out = w
            .call(
                &shell,
                "start_sessions",
                json!({ "sessions": [
                    entry("first job"),
                    json!({ "provider": "nope", "prompt": "bad provider" }),
                    json!({ "provider": "opencode" }),
                    json!({ "provider": "opencode", "prompt": "third job", "name": "Third", "worktree": "new" }),
                    "not an object"
                ] }),
            )
            .expect("a batch");
        assert_eq!((out["started"].clone(), out["failed"].clone()), (json!(2), json!(3)), "{out}");
        let results = out["sessions"].as_array().unwrap();
        assert_eq!(results.iter().map(|r| r["ok"] == true).collect::<Vec<_>>(), [true, false, false, true, false]);
        assert!(results[1]["error"].as_str().unwrap().contains("Unknown provider"), "{out}");
        assert!(results[2]["error"].as_str().unwrap().contains("prompt is required"), "{out}");
        assert_eq!(results[3]["name"], "Third");
        for index in [0, 3] {
            let id = results[index]["id"].as_str().unwrap().to_string();
            let row = w.row(&id);
            // Each is a separate session of the user's, launched by the caller.
            assert_eq!((row.kind.as_str(), row.parent_id.as_deref()), ("terminal", None));
            assert_eq!(row.launched_by.as_deref(), shell.session_id());
            assert!(w.made.lock().unwrap().contains(&id));
            w.settle(&id);
        }
        assert!(w.row(results[3]["id"].as_str().unwrap()).worktree.is_some());
        assert_eq!(results[0]["worktree"], "main checkout");
    }

    #[test]
    fn start_sessions_refuses_a_list_over_twenty_whole_and_an_empty_one() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let before = session::list(w.turns.store(), w.workspace.clone()).unwrap().len();
        let many: Vec<Value> = (0..=BATCH_MAX).map(|n| entry(&format!("job {n}"))).collect();
        let out = w.call(&shell, "start_sessions", json!({ "sessions": many }));
        assert!(out.is_err_and(|e| e.contains("at most 20") && e.contains("Nothing was started")));
        assert!(w.call(&shell, "start_sessions", json!({ "sessions": [] })).is_err());
        assert!(w.call(&shell, "start_sessions", json!({})).is_err());
        assert_eq!(session::list(w.turns.store(), w.workspace.clone()).unwrap().len(), before, "something started");
        // Twenty is the most that goes.
        let twenty: Vec<Value> = (0..BATCH_MAX).map(|n| entry(&format!("job {n}"))).collect();
        let out = w.call(&shell, "start_sessions", json!({ "sessions": twenty })).expect("twenty");
        assert_eq!(out["started"], 20, "{out}");
        for result in out["sessions"].as_array().unwrap() {
            w.settle(result["id"].as_str().unwrap());
        }
    }

    #[test]
    fn a_worktree_made_for_an_entry_that_failed_is_kept_and_named() {
        let w = world();
        let trees = w.dir.join("kept");
        let store = w.turns.store().clone();
        let workspace = w.workspace.clone();
        let tools = SessionTools::with_worktrees(
            w.turns.clone(),
            Arc::new(|_: &Session| {}),
            Arc::new(move |_: &str, branch: &str, _: &str| {
                let path = trees.join(crate::worktree::slug(branch));
                std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
                // The workspace goes while the worktree is being made, so the
                // session that was to run in it cannot be.
                crate::workspace::delete(&store, workspace.clone())?;
                Ok(Worktree {
                    path: path.to_string_lossy().into_owned(),
                    branch: Some(branch.to_string()),
                    main: false,
                    add: 0,
                    del: 0,
                    dirty: 0,
                    locked: None,
                })
            }),
        );
        let user = w.user();
        let out = match tools
            .run(
                &user,
                "start_sessions",
                &json!({ "sessions": [json!({ "provider": "opencode", "model": crate::tools::default_model("opencode"), "prompt": "x", "effort": "none", "worktree": "new" })] }),
            )
            .expect("a batch")
        {
            ToolOutput::Value(value) => value,
            ToolOutput::Content(_) => panic!("content"),
        };
        assert_eq!((out["started"].clone(), out["failed"].clone()), (json!(0), json!(1)), "{out}");
        let failed = &out["sessions"][0];
        let tree = failed["worktree"].as_str().expect("the worktree is named");
        assert!(std::path::Path::new(tree).is_dir(), "{failed}");
        assert!(failed["note"].as_str().unwrap().contains("kept"), "{failed}");
        assert!(failed["error"].as_str().unwrap().contains(tree), "{failed}");
    }

    /// Decision 10: a retry with the same request_id from the same caller
    /// returns what the first call made.
    #[test]
    fn a_retry_with_the_same_request_id_returns_what_the_first_call_made() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let other = w.session("terminal", "other", "full");
        // The first call's turn must still be running when the retry waits, or
        // its report is already past and the wait has nothing new to return.
        let args = json!({ "provider": "opencode", "prompt": "SLEEP 2", "request_id": "job-1" });
        let first = w.call(&shell, "delegate", args.clone()).expect("first");
        let again = w.call(&shell, "delegate", args.clone()).expect("retry");
        assert_eq!(first["id"], again["id"]);
        assert_eq!(again["repeated"], true, "{again}");
        assert!(first.get("repeated").is_none());
        let id = first["id"].as_str().unwrap().to_string();
        assert_eq!(w.live_of(shell.session_id().unwrap()).len(), 1, "a retry started another");
        // Per caller: another caller's id of the same text is its own.
        let theirs = w.call(&other, "delegate", args.clone()).expect("other");
        assert_ne!(theirs["id"], first["id"]);
        // A retry that waits waits for the first call's session.
        let waited = w
            .call(
                &shell,
                "delegate",
                json!({ "provider": "opencode", "prompt": "job", "request_id": "job-1", "wait": true, "timeout_s": 20 }),
            )
            .expect("wait");
        assert_eq!(waited["id"], first["id"]);
        assert_eq!(waited["status"], "returned", "{waited}");
        // An id names one tool.
        let mixed = w.call(&shell, "start_session", args.clone());
        assert!(mixed.is_err_and(|e| e.contains("already used by delegate")));
        // Without one, every call starts its own.
        let plain = json!({ "provider": "opencode", "prompt": "job" });
        let one = w.call(&shell, "start_session", plain.clone()).expect("one");
        let two = w.call(&shell, "start_session", plain).expect("two");
        assert_ne!(one["id"], two["id"]);
        // A bad id is refused.
        assert!(w.call(&shell, "start_session", json!({ "provider": "opencode", "prompt": "x", "request_id": 7 })).is_err());
        for id in
            [id, theirs["id"].as_str().unwrap().into(), one["id"].as_str().unwrap().into(), two["id"].as_str().unwrap().into()]
        {
            w.settle(&id);
        }
    }

    #[test]
    fn a_batch_retried_with_its_request_id_starts_nothing_twice() {
        let w = world();
        let user = w.user();
        let args = json!({ "request_id": "batch-1", "sessions": [entry("a"), entry("b")] });
        let first = w.call(&user, "start_sessions", args.clone()).expect("first");
        let again = w.call(&user, "start_sessions", args).expect("retry");
        assert_eq!(first["sessions"], again["sessions"]);
        assert_eq!(again["repeated"], true);
        let all = session::list(w.turns.store(), w.workspace.clone()).unwrap();
        assert_eq!(all.len(), 2, "{all:?}");
        for row in all {
            w.settle(&row.id);
        }
    }

    const MODEL: &str = "opencode/nemotron-3.5-lightning-free";

    /// Decision 21: the turn stops, the session stays, and `text` is the next
    /// message.
    #[test]
    fn interrupt_session_stops_the_turn_and_leaves_the_session_to_carry_on() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let other = w.session("terminal", "other", "full");
        let id = w.start(&shell, "SLEEP 30");
        until("the turn is up", || w.launches().len() == 1);
        // Whoever may write may interrupt: a stranger, not only the parent.
        let out = w.call(&other, "interrupt_session", json!({ "session": id })).expect("interrupt");
        assert_eq!(out["interrupted"], true, "{out}");
        let row = w.settle(&id);
        assert_ne!(row.status, "exited", "an interrupt ended the session");
        assert!(!w.turns.is_running(&id));
        // It is still there, and takes the next message.
        let sent = w.call(&shell, "send_message", json!({ "to": id, "text": "carry on" })).expect("send");
        assert_eq!(sent["delivery"], "started", "{sent}");
        w.settle(&id);
        // With nothing running there is nothing to interrupt, and the text still goes.
        let idle = w.call(&other, "interrupt_session", json!({ "session": id })).expect("idle");
        assert_eq!(idle["interrupted"], false, "{idle}");
        until("the turn is written", || !w.turns.is_settling(&id));
        let idle = w.call(&other, "interrupt_session", json!({ "session": id, "text": "and then this" })).expect("idle text");
        assert_eq!((idle["interrupted"].clone(), idle["delivery"].clone()), (json!(false), json!("started")), "{idle}");
        w.settle(&id);
        assert!(w.blocks(&id).iter().any(|block| block.text == "report: and then this"));
    }

    /// A session's life leaves lines — made, started, interrupted, stopped, resumed, deleted —
    /// with ids, provider and kind, and never the prompt or what it was sent.
    #[test]
    fn a_sessions_life_is_traced_by_ids_without_what_it_was_told() {
        use crate::trace::capture;
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let other = w.session("terminal", "other", "full");
        let prompt = "SLEEP 30 PROMPT-MARKER-91ab";
        let id = w.start(&shell, prompt);
        until("the turn is up", || w.launches().len() == 1);
        let started = capture::expect("subagent.started", "session_id", &id);
        assert_eq!(started.get("provider"), Some("opencode"));
        assert_eq!(started.get("kind"), Some("subagent"));
        assert_eq!(started.get("parent_id"), shell.session_id());
        assert_eq!(capture::expect("session.created", "session_id", &id).get("kind"), Some("child"));

        w.call(&other, "interrupt_session", json!({ "session": id, "text": "TEXT-MARKER-77cd" })).expect("interrupt");
        let asked = capture::expect("session.interrupt_requested", "session_id", &id);
        assert_eq!((asked.get("running"), asked.get("redirect")), (Some("true"), Some("true")));
        capture::expect("session.interrupt_done", "session_id", &id);
        w.settle(&id);

        w.call(&shell, "stop_session", json!({ "session": id })).expect("stop");
        capture::expect("subagent.stopped", "session_id", &id);
        // An independent session that exited takes the next letter as a turn on its conversation.
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.say(&mine, "first");
        w.turns.transcripts().set_status(&mine.id, "exited", None);
        w.turns.transcripts().flush(&mine.id);
        let sent = w.call(&shell, "send_message", json!({ "to": mine.id, "text": "come back TEXT-MARKER-77cd" })).expect("send");
        assert_eq!(sent["delivery"], "resumed", "{sent}");
        let resumed = capture::expect("session.resumed", "session_id", &mine.id);
        assert_eq!(resumed.get("started"), Some("true"));
        assert!(resumed.fields.values().all(|v| !v.contains("MARKER")), "{resumed:?}");
        w.settle(&mine.id);
        session::delete(w.turns.store(), id.clone()).expect("delete");
        capture::expect("session.deleted", "session_id", &id);

        for message in [
            "subagent.started",
            "session.created",
            "session.interrupt_requested",
            "session.interrupt_done",
            "subagent.stopped",
            "session.resumed",
        ] {
            for event in capture::find(message, "session_id", &id) {
                assert!(event.fields.values().all(|v| !v.contains("MARKER")), "{message}: {event:?}");
            }
        }
    }

    #[test]
    fn interrupt_session_with_text_redirects_in_one_call() {
        let w = world();
        let mine = w.user_session("opencode", MODEL, "full");
        let bot = w.session("bot", "Lead", "full");
        w.type_to(&mine, "SLEEP 30", None, None);
        until("the turn is up", || w.launches().len() == 1);
        let out = w.call(&bot, "interrupt_session", json!({ "session": mine.id, "text": "stop, go left" })).expect("interrupt");
        assert_eq!(out["interrupted"], true, "{out}");
        until("the next turn", || w.launches().len() == 2);
        w.settle(&mine.id);
        // The redirect is a message from the caller, in its envelope.
        let prompt = w.launches()[1]["prompt"].as_str().unwrap().to_string();
        assert!(
            prompt.contains("<message from=\"Lead\" id=\"") && prompt.trim_end().ends_with("stop, go left\n</message>"),
            "{prompt}"
        );
        assert_eq!(w.row(&mine.id).status, "done");
    }

    #[test]
    fn interrupt_session_is_for_whoever_may_write() {
        let w = world();
        let careful = w.session("bot", "Careful", "ask");
        let top = w.start(&w.user(), "SLEEP 30");
        let chat = w.user_session("opencode", MODEL, "full");
        let refused = |caller: &Caller, to: &str, why: &str| {
            let out = w.call(caller, "interrupt_session", json!({ "session": to }));
            assert!(out.as_ref().is_err_and(|e| e.contains(why)), "{to}: {out:?}");
        };
        refused(&careful, &top, "allowed more than it is");
        refused(&careful, &chat.id, "allowed more than it is");
        refused(&careful, careful.session_id().unwrap(), "That is you");
        refused(&careful, "nobody", "list_peers has the ids");
        // The user is exempt from the autonomy rule.
        w.call(&w.user(), "interrupt_session", json!({ "session": top })).expect("user");
        w.settle(&top);
        w.call(&w.user(), "stop_session", json!({ "session": top })).expect("stop");
        refused(&w.user(), &top, "has exited");
    }

    /// Decision 23: stopping a subagent stops the ones below it first and
    /// leaves independent sessions it launched alone.
    #[test]
    fn stop_session_cascades_depth_first_and_spares_independent_sessions() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let a = w.start(&shell, "first");
        w.settle(&a);
        let make = |name: &str, parent: &str| {
            session::create_child(
                w.turns.store(),
                w.workspace.clone(),
                name.into(),
                "opencode".into(),
                MODEL.into(),
                "full".into(),
                None,
                Some(parent.into()),
            )
            .expect("child")
            .id
        };
        let b = make("B", &a);
        let c = make("C", &b);
        let sibling = make("S", &a);
        // A session it launched before subagents worked at depth one (decision 28).
        let launched = w.call(&shell, "start_session", json!({ "provider": "opencode", "prompt": "mine" })).expect("launch")
            ["id"]
            .as_str()
            .unwrap()
            .to_string();
        session::set_launched_by(w.turns.store(), &launched, &a).expect("launched by a");
        w.settle(&launched);
        w.call(&shell, "send_message", json!({ "to": a, "text": "SLEEP 30" })).expect("busy");
        until("the turn is up", || w.launches().len() == 3);

        let out = w.call(&shell, "stop_session", json!({ "session": a })).expect("stop");
        assert_eq!(out["status"], "exited", "{out}");
        let order: Vec<&str> = out["also_stopped"].as_array().unwrap().iter().map(|one| one["id"].as_str().unwrap()).collect();
        assert_eq!(order, [c.as_str(), b.as_str(), sibling.as_str()], "{out}");
        for id in [&a, &b, &c, &sibling] {
            assert_eq!(w.row(id).status, "exited", "{id}");
        }
        assert_ne!(w.row(&launched).status, "exited", "an independent session was stopped");
        assert!(out["note"].as_str().unwrap().contains("not touched"));
        // Stopping what already exited says so and changes nothing.
        let again = w.call(&shell, "stop_session", json!({ "session": a })).expect("again");
        assert_eq!(again["note"], "It had already exited.");
    }

    /// Decision 24: any session in the workspace can be read; only the
    /// parent's read moves `seen`.
    #[test]
    fn read_session_reads_any_session_and_only_the_parents_read_advances_seen() {
        let w = world();
        let parent = w.session("terminal", "parent", "full");
        let stranger = w.session("terminal", "stranger", "full");
        let bot = w.session("bot", "Lead", "full");
        let id = w.start(&parent, "first job");
        w.settle(&id);
        let store = w.turns.store();
        assert_eq!(session_events::seen(store, &id).unwrap(), 0);
        for reader in [&stranger, &bot] {
            let read = w.call(reader, "read_session", json!({ "session": id })).expect("a stranger reads");
            assert!(read["text"].as_str().unwrap().contains("first job"), "{read}");
        }
        assert_eq!(session_events::seen(store, &id).unwrap(), 0, "a stranger's read advanced seen");
        // Kept to some roles, the parent's read skips what it leaves out (the
        // report among them), so it is a look back and moves nothing.
        w.call(&parent, "read_session", json!({ "session": id, "roles": ["tool"] })).expect("filtered");
        assert_eq!(session_events::seen(store, &id).unwrap(), 0, "a filtered read advanced seen");
        let read = w.call(&parent, "read_session", json!({ "session": id })).expect("parent");
        assert_eq!(session_events::seen(store, &id).unwrap(), read["cursor"].as_i64().unwrap());
        // The user's read of a subagent of someone else does not move it either.
        w.call(&parent, "send_message", json!({ "to": id, "text": "second job" })).expect("send");
        w.settle(&id);
        let before = session_events::seen(store, &id).unwrap();
        w.call(&w.user(), "read_session", json!({ "session": id })).expect("user");
        assert_eq!(session_events::seen(store, &id).unwrap(), before);
        // A bot and a session of the user's in the chat read too.
        let chat = w.user_session("opencode", MODEL, "full");
        w.say(&chat, "hello there");
        let read = w.call(&parent, "read_session", json!({ "session": chat.id })).expect("a chat");
        assert!(read["text"].as_str().unwrap().contains("hello there"), "{read}");
        let read = w.call(&parent, "read_session", json!({ "session": bot.session_id().unwrap() })).expect("a bot");
        assert_eq!(read["status"], "idle");
        // Another workspace's session is not in reach.
        std::fs::create_dir_all(w.dir.join("else")).unwrap();
        let elsewhere = crate::workspace::create(store, "other".into(), w.dir.join("else").to_string_lossy().into()).unwrap();
        let foreign = session::create(
            store,
            elsewhere.id,
            "terminal".into(),
            "far".into(),
            "opencode".into(),
            MODEL.into(),
            String::new(),
            "full".into(),
        )
        .unwrap();
        let out = w.call(&parent, "read_session", json!({ "session": foreign.id }));
        assert!(out.is_err_and(|e| e.contains("No session")));
    }

    /// Decision 25: `type` and `launched_by`, and `write` by the reach rule.
    #[test]
    fn list_peers_says_what_each_is_and_who_launched_it() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let careful = w.session("bot", "Careful", "ask");
        let bot = w.session("bot", "Lead", "full");
        let sub = w.start(&shell, "x");
        let top = w.call(&bot, "start_session", json!({ "provider": "opencode", "prompt": "y" })).expect("start")["id"]
            .as_str()
            .unwrap()
            .to_string();
        let chat = w.user_session("opencode", MODEL, "full");
        w.settle(&sub);
        w.settle(&top);
        let from_careful = |id: &str| w.peer(&careful, id);
        assert_eq!(from_careful(&sub)["type"], "subagent");
        assert_eq!(from_careful(bot.session_id().unwrap())["type"], "bot");
        assert_eq!(from_careful(&top)["type"], "session");
        assert_eq!(from_careful(&chat.id)["type"], "session");
        assert_eq!(from_careful(shell.session_id().unwrap())["type"], "session");
        assert_eq!(from_careful(&sub)["parent"], format!("shell (terminal {})", shell.session_id().unwrap()));
        assert_eq!(w.peer(&bot, &top)["launched_by"], "you");
        assert_eq!(from_careful(&top)["launched_by"], format!("Lead (bot {})", bot.session_id().unwrap()));
        assert!(w.peer(&shell, &top).get("parent").is_none());
        assert!(from_careful(&chat.id).get("launched_by").is_none());
        // `write` is the reach rule: an ask-autonomy caller cannot write up.
        assert_eq!(from_careful(&top)["write"], false);
        assert!(w.peer(&bot, &top).get("write").is_none(), "write is said only when it is false");
        assert_eq!(w.peer(&careful, &top)["write"], false);
    }

    /// A workspace after months of use, as a real call once found it: 517 idle sessions of
    /// the user's, 37 idle and 49 exited subagents, some bots. By default a caller is told only
    /// who it may need (the bots, its own subagents that have not exited and the busy sessions)
    /// and how many are left out; `filter`, `q`, `limit` and `cursor` reach the rest.
    #[test]
    #[allow(clippy::disallowed_macros)] // the sizes are the point: `--nocapture` shows them
    fn list_peers_in_a_crowded_workspace_lists_who_may_be_needed_and_pages_the_rest() {
        let w = world();
        let store = w.turns.store();
        let me = w.session("bot", "Planner", "full");
        let me_id = me.session_id().unwrap().to_string();
        let other_bot = w.session("bot", "Reviewer", "full");
        let child_of = |parent: &str, name: String, status: &str| {
            let row = session::create_child(
                store,
                w.workspace.clone(),
                name,
                "claude".into(),
                MODEL.into(),
                "full".into(),
                None,
                Some(parent.into()),
            )
            .unwrap();
            session::set_status(store, row.id.clone(), status.into()).unwrap();
            row.id
        };
        let mine_working = child_of(&me_id, "Auditor".into(), "working");
        let mine_idle = child_of(&me_id, "Tester".into(), "idle");
        let mine_exited = child_of(&me_id, "Old job".into(), "exited");
        let others_parent = other_bot.session_id().unwrap().to_string();
        for n in 0..37 {
            child_of(&others_parent, format!("Subagent number {n}"), "idle");
        }
        for n in 0..49 {
            child_of(&others_parent, format!("Finished subagent {n}"), "exited");
        }
        let mut busy = Vec::new();
        for n in 0..517 {
            let name = if n == 200 { "Login page redesign".to_string() } else { format!("Session of the user number {n}") };
            let row = session::create(
                store,
                w.workspace.clone(),
                "terminal".into(),
                name,
                "claude".into(),
                MODEL.into(),
                String::new(),
                "full".into(),
            )
            .unwrap();
            if n % 170 == 0 {
                session::set_status(store, row.id.clone(), "working".into()).unwrap();
                busy.push(row.id);
            }
        }

        let ids = |list: &Value| -> Vec<String> {
            list["peers"].as_array().unwrap().iter().map(|row| row["id"].as_str().unwrap().to_string()).collect()
        };
        let by_default = w.call(&me, "list_peers", json!({})).expect("peers");
        let text = by_default.as_str().expect("text");
        let list: Value = serde_json::from_str(text).expect("JSON");
        let mut expected = vec![other_bot.session_id().unwrap().to_string(), mine_working.clone(), mine_idle.clone()];
        expected.extend(busy.iter().cloned());
        let mut listed = ids(&list);
        listed.sort();
        expected.sort();
        assert_eq!(listed, expected, "the other bot, my subagents that have not exited, the busy sessions");
        assert!(!listed.contains(&mine_exited));
        assert_eq!(list["hidden"], json!("513 sessions, 87 subagents: filter or q shows them"), "{list}");
        assert!(list.get("next").is_none());
        // One row to a line, no indentation, and what holds for most rows is not said.
        assert!(text.lines().count() <= 1 + 7 && !text.contains("  "), "{text}");
        assert!(!text.contains("\"write\"") && !text.contains("main checkout") && !text.contains("\"kind\""), "{text}");
        let auditor = list["peers"].as_array().unwrap().iter().find(|row| row["id"] == json!(mine_working)).unwrap();
        assert_eq!(
            (auditor["type"].clone(), auditor["parent"].clone(), auditor["status"].clone()),
            (json!("subagent"), json!("you"), json!("working"))
        );

        // What it was: every row, pretty-printed, with the fields every row repeats.
        let before: usize = {
            let rows: Vec<Value> = session::list(store, w.workspace.clone()).unwrap().iter().filter(|row| row.id != me_id).map(|row| json!({
                "id": row.id, "name": row.name, "type": if row.kind == "child" { "subagent" } else if row.kind == "bot" { "bot" } else { "session" },
                "kind": if row.kind == "bot" { "bot" } else { "session" }, "status": row.status, "worktree": "main checkout", "write": true,
            })).collect();
            serde_json::to_string_pretty(&rows).unwrap().len()
        };
        println!("list_peers over 612 rows: {before} bytes before, {} bytes now", text.len());
        assert!(text.len() * 20 < before, "{} against {before}", text.len());

        // The rest by filter, a page at a time.
        let mut seen = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut args = json!({ "filter": "sessions", "limit": 100 });
            if let Some(cursor) = &cursor {
                args["cursor"] = json!(cursor);
            }
            let page = w.peers(&me, args);
            seen.extend(ids(&page));
            match page["next"].as_str() {
                Some(next) => cursor = Some(next.to_string()),
                None => break,
            }
        }
        assert_eq!(seen.len(), 517, "every session of the user's, each once");
        assert_eq!(seen.iter().collect::<std::collections::HashSet<_>>().len(), 517);
        assert_eq!(
            ids(&w.peers(&me, json!({ "filter": "subagents", "limit": 100 }))).len(),
            3 + 37 + 49,
            "every subagent here, mine and the others'"
        );
        assert_eq!(w.peers(&me, json!({ "filter": "subagents" }))["next"], "30", "a page is 30 rows unless limit says more");
        assert_eq!(ids(&w.peers(&me, json!({ "filter": "bots" }))), [other_bot.session_id().unwrap().to_string()]);
        // A search looks at everyone, by name or id, and a filter narrows it.
        assert_eq!(w.peers(&me, json!({ "q": "login REDESIGN" }))["peers"].as_array().unwrap().len(), 1);
        assert_eq!(w.peers(&me, json!({ "q": "finished SUBAGENT", "limit": 100 }))["peers"].as_array().unwrap().len(), 49);
        assert!(w.peers(&me, json!({ "q": "finished subagent", "filter": "sessions" }))["peers"].as_array().unwrap().is_empty());
        assert_eq!(ids(&w.peers(&me, json!({ "q": &mine_exited[..12] }))), [mine_exited.clone()]);
        // A bad filter or cursor says what it takes.
        assert!(w
            .call(&me, "list_peers", json!({ "filter": "idle" }))
            .is_err_and(|e| e.contains("bots, subagents, sessions, all")));
        assert!(w.call(&me, "list_peers", json!({ "cursor": "abc" })).is_err());
    }

    /// What an agent that has subagents reads of what they cost: the tokens and compactions over
    /// all their turns, and only for its own subagents.
    #[test]
    fn list_peers_says_what_a_parents_subagents_have_spent() {
        let w = world();
        let parent = w.session("terminal", "shell", "full");
        let other = w.session("bot", "Other", "full");
        let id = w.start(&parent, "find it");
        w.settle(&id);
        let turn = |text: &str, input: u64, output: u64| {
            let transcripts = w.turns.transcripts();
            transcripts.apply(&id, crew_protocol::HarnessEvent::MessageDelta { text: text.into() });
            let usage = crew_protocol::TurnUsage { input_tokens: Some(input), output_tokens: Some(output), ..Default::default() };
            transcripts.apply(&id, crew_protocol::HarnessEvent::TurnCompleted { usage: Some(usage) });
        };
        // The fake CLI's first turn has spent something already.
        let base = w.peer(&parent, &id)["tokens"].as_u64().unwrap_or(0);
        turn("first", 900, 100);
        let row = w.peer(&parent, &id);
        assert_eq!(row["tokens"], json!(base + 1_000), "{row}");
        assert!(row.get("compactions").is_none(), "said only above 0: {row}");
        w.turns.transcripts().append_system(&id, crate::prompt_state::COMPACTED, crew_protocol::NoteKind::Quiet);
        w.turns.transcripts().append_user(&id, "second", false, None, None);
        turn("second", 4_000, 500);
        let row = w.peer(&parent, &id);
        assert_eq!(
            (row["tokens"].clone(), row["compactions"].clone()),
            (json!(base + 5_500), json!(1)),
            "all it has spent, not the last turn's: {row}"
        );
        assert!(w.peer(&other, &id).get("tokens").is_none(), "somebody else's subagent says nothing of its spend");
    }

    fn recorded(w: &World) -> (Arc<Mutex<Vec<String>>>, Arc<Mutex<Vec<String>>>) {
        let released = Arc::new(Mutex::new(Vec::new()));
        let gone = Arc::new(Mutex::new(Vec::new()));
        let (r, g) = (released.clone(), gone.clone());
        w.tools.set_retirement(Retirement {
            release: Arc::new(move |id| r.lock().unwrap().push(id.to_string())),
            gone: Arc::new(move |ids| g.lock().unwrap().extend(ids.iter().cloned())),
        });
        (released, gone)
    }

    /// Decision 22: rename is for whoever started it or may write to it.
    #[test]
    fn update_session_renames_for_whoever_started_it_or_may_write_to_it() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let careful = w.session("bot", "Careful", "ask");
        let id = w.start(&shell, "x");
        w.settle(&id);
        let renamed =
            w.call(&shell, "update_session", json!({ "session": id, "action": "rename", "name": " Auth fix " })).expect("rename");
        assert_eq!(renamed["name"], "Auth fix");
        assert_eq!(w.row(&id).name, "Auth fix");
        // A caller with less autonomy than the session does not reach it.
        let out = w.call(&careful, "update_session", json!({ "session": id, "action": "rename", "name": "mine" }));
        assert!(out.is_err_and(|e| e.contains("not yours to rename")));
        assert_eq!(w.row(&id).name, "Auth fix");
        assert!(w.call(&shell, "update_session", json!({ "session": id, "action": "rename" })).is_err());
        assert!(w.call(&shell, "update_session", json!({ "session": id, "action": "burn" })).is_err());
        let bot = w.call(
            &shell,
            "update_session",
            json!({ "session": careful.session_id().unwrap(), "action": "rename", "name": "x" }),
        );
        assert!(bot.is_err_and(|e| e.contains("is a bot")));
    }

    /// No tool hands down the caller's model: whoever starts a session or a
    /// bot picks one for the job.
    #[test]
    fn the_tools_that_start_a_session_or_a_bot_require_a_model() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let bare = json!({ "provider": "opencode", "prompt": "x", "effort": "none" });
        for tool in ["delegate", "start_session"] {
            let out = w.call_bare(&shell, tool, bare.clone());
            assert!(out.is_err_and(|e| e.contains("model is required")), "{tool}");
        }
        let many = w.call_bare(&shell, "start_sessions", json!({ "sessions": [bare] })).expect("batch");
        assert!(many["sessions"][0]["error"].as_str().is_some_and(|e| e.contains("model is required")), "{many}");
        for tool in ["delegate", "start_session"] {
            let schema = catalog().into_iter().find(|t| t.name == tool).unwrap().schema;
            assert_eq!(schema["required"], json!(["prompt", "model", "effort"]), "{tool}");
        }
        let schema = catalog().into_iter().find(|t| t.name == "start_sessions").unwrap().schema;
        assert_eq!(schema["properties"]["sessions"]["items"]["required"], json!(["prompt", "model", "effort"]));
    }

    #[test]
    fn the_tools_that_start_a_session_require_an_effort() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        for tool in ["delegate", "start_session"] {
            let out = w.call_bare(&shell, tool, json!({ "provider": "claude", "model": "claude-sonnet-5-5", "prompt": "x" }));
            assert!(out.is_err_and(|e| e.contains("effort is required")), "{tool}");
        }
        let out = w.call_bare(
            &shell,
            "delegate",
            json!({ "provider": "claude", "model": "claude-sonnet-5-5", "prompt": "x", "effort": "ludicrous" }),
        );
        assert!(out.is_err_and(|e| e.contains("one of low, medium, high, xhigh, max")));
        let opencode = crate::tools::default_model("opencode");
        let out = w.call_bare(
            &shell,
            "delegate",
            json!({ "provider": "opencode", "model": opencode, "prompt": "x", "effort": "high" }),
        );
        assert!(out.is_err_and(|e| e.contains("Pass effort \"none\"")));
        let made = w
            .call_bare(&shell, "delegate", json!({ "provider": "opencode", "model": opencode, "prompt": "x", "effort": "none" }))
            .expect("none");
        assert_eq!(made["effort"], "");
        let many = w
            .call_bare(&shell, "start_sessions", json!({ "sessions": [{ "provider": "opencode", "prompt": "y" }] }))
            .expect("batch");
        assert_eq!(many["sessions"][0]["ok"], false);
    }

    #[test]
    fn update_session_changes_the_effort_of_a_session_whose_cli_takes_one() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let careful = w.session("bot", "Careful", "ask");
        let id = w.start(&shell, "x");
        w.settle(&id);
        let provider = w.row(&id).provider;
        let valid = crate::tools::efforts(&provider);
        if let Some(level) = valid.first() {
            let out =
                w.call(&shell, "update_session", json!({ "session": id, "action": "effort", "effort": level })).expect("effort");
            assert_eq!(out["effort"], *level);
            assert_eq!(w.row(&id).effort, *level);
            assert!(out["note"].as_str().unwrap().contains("prompt cache"));
            let bad = w.call(&shell, "update_session", json!({ "session": id, "action": "effort", "effort": "ludicrous" }));
            assert!(bad.is_err_and(|e| e.contains("one of")));
            let out = w.call(&careful, "update_session", json!({ "session": id, "action": "effort", "effort": level }));
            assert!(out.is_err_and(|e| e.contains("not yours to change")));
        }
        assert!(w.call(&shell, "update_session", json!({ "session": id, "action": "effort" })).is_err());
    }

    #[test]
    fn delete_is_for_the_starter_and_the_user() {
        let w = world();
        let (_, gone) = recorded(&w);
        let bot = w.session("bot", "Lead", "full");
        let other = w.session("bot", "Other", "full");
        let launched = w.call(&bot, "start_session", json!({ "provider": "opencode", "prompt": "a" })).expect("start")["id"]
            .as_str()
            .unwrap()
            .to_string();
        let theirs = w.call(&bot, "start_session", json!({ "provider": "opencode", "prompt": "b" })).expect("start")["id"]
            .as_str()
            .unwrap()
            .to_string();
        let chat = w.user_session("opencode", MODEL, "full");
        w.settle(&launched);
        w.settle(&theirs);
        for (caller, id) in [(&other, &launched), (&bot, &chat.id)] {
            let out = w.call(caller, "update_session", json!({ "session": id, "action": "delete" }));
            assert!(out.is_err_and(|e| e.contains("not started by you")));
        }
        // Archiving is not an action any more.
        let out = w.call(&bot, "update_session", json!({ "session": launched, "action": "archive" }));
        assert!(out.is_err_and(|e| e.contains("rename, effort or delete")));
        // Launching is enough to delete.
        let out = w.call(&bot, "update_session", json!({ "session": theirs, "action": "delete" })).expect("delete");
        assert_eq!(out["deleted"], json!([theirs]));
        assert!(session::get(w.turns.store(), theirs.clone()).unwrap().is_none());
        assert!(w.blocks(&theirs).is_empty(), "the transcript outlived the session");
        // The user may delete any.
        w.call(&w.user(), "update_session", json!({ "session": chat.id, "action": "delete" })).expect("user delete");
        assert_eq!(*gone.lock().unwrap(), vec![theirs, chat.id]);
    }

    fn git(dir: &Path, args: &[&str]) {
        let status = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir)
            .output()
            .expect("git");
        assert!(status.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&status.stderr));
    }

    /// Delete removes the session and its transcript but never its worktree,
    /// and refuses while the worktree holds uncommitted work.
    #[test]
    fn delete_removes_the_session_never_its_worktree_and_refuses_uncommitted_changes() {
        let w = world();
        git(&w.dir, &["init", "-q"]);
        std::fs::write(w.dir.join("a.txt"), "a").unwrap();
        git(&w.dir, &["add", "a.txt"]);
        git(&w.dir, &["commit", "-q", "-m", "init"]);
        let tree = w.dir.join("tree");
        git(&w.dir, &["worktree", "add", "-q", "-b", "feature", tree.to_str().unwrap()]);
        let tree = std::fs::canonicalize(&tree).unwrap().to_string_lossy().into_owned();
        let bot = w.session("bot", "Lead", "full");
        let row = session::create_in_worktree(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "Feature".into(),
            "opencode".into(),
            MODEL.into(),
            String::new(),
            "full".into(),
            Some(tree.clone()),
        )
        .unwrap();
        session::set_launched_by(w.turns.store(), &row.id, bot.session_id().unwrap()).unwrap();
        w.say(&row, "work on it");

        std::fs::write(std::path::Path::new(&tree).join("wip.txt"), "unsaved").unwrap();
        let out = w.call(&bot, "update_session", json!({ "session": row.id, "action": "delete" }));
        assert!(out.is_err_and(|e| e.contains("1 uncommitted change") && e.contains("nothing was deleted")));
        assert!(session::get(w.turns.store(), row.id.clone()).unwrap().is_some());
        assert!(w.blocks(&row.id).iter().any(|block| block.text == "work on it"));
        std::fs::remove_file(std::path::Path::new(&tree).join("wip.txt")).unwrap();

        let out = w.call(&bot, "update_session", json!({ "session": row.id, "action": "delete" })).expect("delete");
        assert_eq!(out["deleted"], json!([row.id]), "{out}");
        assert!(session::get(w.turns.store(), row.id.clone()).unwrap().is_none());
        assert!(w.blocks(&row.id).is_empty());
        assert!(std::path::Path::new(&tree).is_dir(), "the worktree went with the session");
    }

    #[test]
    fn deleting_a_session_takes_its_subagents_with_it() {
        let w = world();
        let user = w.user();
        let chat = w.user_session("opencode", MODEL, "full");
        let sub = session::create_child(
            w.turns.store(),
            w.workspace.clone(),
            "Sub".into(),
            "opencode".into(),
            MODEL.into(),
            "full".into(),
            None,
            Some(chat.id.clone()),
        )
        .unwrap();
        session::set_launched_by(w.turns.store(), &chat.id, "someone").ok();
        let out = w.call(&user, "update_session", json!({ "session": chat.id, "action": "delete" })).expect("delete");
        assert_eq!(out["deleted"], json!([sub.id, chat.id]), "{out}");
        assert!(session::get(w.turns.store(), sub.id).unwrap().is_none());
    }

    /// Product decision after step 1: a subagent may always write to the
    /// session that started it, whatever its autonomy, since its reports reach
    /// that parent anyway; the autonomy rule holds for everyone else.
    #[test]
    fn a_subagent_may_write_to_its_parent_whatever_its_autonomy() {
        let w = world();
        let lead = w.session("bot", "Lead", "full");
        let other = w.session("bot", "Other", "full");
        let out =
            w.call(&lead, "delegate", json!({ "provider": "opencode", "prompt": "x", "autonomy": "auto" })).expect("delegate");
        let id = out["id"].as_str().unwrap().to_string();
        w.settle(&id);
        let kid = Caller::from_session(w.row(&id));
        assert_eq!(kid.autonomy(), "auto");
        let to_parent = w.call(&kid, "send_message", json!({ "to": lead.session_id().unwrap(), "text": "a question" }));
        assert!(to_parent.is_ok(), "{to_parent:?}");
        assert!(w.peer(&kid, lead.session_id().unwrap()).get("write").is_none(), "a subagent reaches its parent");
        let to_other = w.call(&kid, "send_message", json!({ "to": other.session_id().unwrap(), "text": "hi" }));
        assert!(to_other.is_err_and(|e| e.contains("allowed more than it is")));
        w.settle(lead.session_id().unwrap());
    }

    // ---- Delivery to a session in the chat: wake, batch, steer, confirm, resume, pause ----

    impl World {
        /// A subagent of `parent`, with a report from it dropped in `parent`'s
        /// box the way the end of its turn would, and the wake after it.
        fn report_to(&self, parent: &str, kid: &Session, text: &str, cursor: i64) -> mailbox::Letter {
            let from = crate::caller::Caller::from_session(kid.clone()).sender();
            let letter = mailbox::Letter::new(parent, &from, text, mailbox::REPORT, Some(cursor));
            session_events::record_reporting(self.turns.store(), &kid.id, cursor, "turn", "completed", "", None, Some(&letter))
                .unwrap();
            self.turns.wake(parent);
            letter
        }

        fn kid_of(&self, parent: &str, name: &str) -> Session {
            session::create_child(
                self.turns.store(),
                self.workspace.clone(),
                name.into(),
                "opencode".into(),
                "m".into(),
                "full".into(),
                None,
                Some(parent.to_string()),
            )
            .unwrap()
        }
    }

    #[test]
    fn a_batch_goes_wait_after_the_newest_letter_and_never_later_than_max_after_the_first() {
        use crate::turns::batch_remaining as left;
        // Two seconds after the newest while that is inside the ten seconds.
        assert_eq!(left(1_000, 1_000, 1_000, 2_000, 10_000), 2_000);
        assert_eq!(left(1_000, 2_500, 3_000, 2_000, 10_000), 1_500);
        // A letter every second keeps pushing the window; the ten seconds cut it.
        assert_eq!(left(1_000, 10_500, 10_600, 2_000, 10_000), 400);
        assert!(left(1_000, 10_900, 11_000, 2_000, 10_000) <= 0, "the tenth second from the first goes now");
        // Long overdue goes at once.
        assert!(left(0, 100, 50_000, 2_000, 10_000) < 0);
    }

    /// Decision 15 and 17: what its subagents report wakes a session in the
    /// chat, and reports that land close together are one turn.
    #[test]
    fn reports_to_a_chat_session_wake_it_as_one_turn() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.turns.set_batch_window(Duration::from_millis(400), Duration::from_millis(3_000));
        let (a, b) = (w.kid_of(&mine.id, "kid a"), w.kid_of(&mine.id, "kid b"));
        w.report_to(&mine.id, &a, "a is done", 2);
        std::thread::sleep(Duration::from_millis(150));
        assert!(w.launches().is_empty(), "the first report did not wait for the next");
        w.report_to(&mine.id, &b, "b is done", 2);
        until("one turn on both reports", || w.launches().len() == 1);
        w.settle(&mine.id);
        let woke = prompts(&w);
        assert_eq!(woke.len(), 1, "{woke:?}");
        assert_eq!(woke[0].matches("<result from=").count(), 2, "{}", woke[0]);
        assert_eq!(mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap(), 0);
        // Its own subagents' reports are not counted toward its pause.
        assert_eq!(session::auto_turns(w.turns.store(), &mine.id), 0);
    }

    #[test]
    fn a_question_does_not_wait_for_the_batch() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.turns.set_batch_window(Duration::from_secs(30), Duration::from_secs(60));
        let kid = w.kid_of(&mine.id, "asker");
        let from = crate::caller::Caller::from_session(kid.clone()).sender();
        mailbox::put(w.turns.store(), mailbox::Letter::new(&mine.id, &from, "which branch?", mailbox::QUESTION, Some(2)))
            .unwrap();
        assert!(w.turns.wake(&mine.id), "a question waited for the window");
        w.settle(&mine.id);
        // A report in the same window does wait.
        w.report_to(&mine.id, &kid, "done", 3);
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(w.launches().len(), 1, "a report did not wait");
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 1);
    }

    /// Decision 15 and 17 on a running turn: reports go in as one steer, and
    /// each is a letter delivered where the model read it.
    #[test]
    fn reports_for_a_running_chat_turn_are_one_steer() {
        let w = world();
        w.turns.override_binary("claude", fake_claude(&w.dir));
        w.turns.override_claude_home(w.dir.join("home"));
        let mine = w.user_session("claude", "", "full");
        w.turns.set_batch_window(Duration::from_millis(200), Duration::from_millis(2_000));
        w.type_to(&mine, "SLEEP 2", None, None);
        until("the process", || w.row(&mine.id).provider_session_id.is_some());
        std::thread::sleep(Duration::from_millis(300));
        let (a, b) = (w.kid_of(&mine.id, "kid a"), w.kid_of(&mine.id, "kid b"));
        let (la, lb) = (w.report_to(&mine.id, &a, "a is done", 2), w.report_to(&mine.id, &b, "b is done", 2));
        until("both letters read", || mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap() == 0);
        w.settle(&mine.id);
        // One message into the turn that ran, carrying both reports.
        let input = std::fs::read_to_string(w.dir.join("claude-input.log")).unwrap_or_default();
        let steers: Vec<&str> = input.lines().filter(|line| line.contains("a is done")).collect();
        assert_eq!(steers.len(), 1, "{input}");
        assert!(steers[0].contains("b is done"), "{input}");
        let blocks = w.blocks(&mine.id);
        for letter in [&la, &lb] {
            assert!(blocks.iter().any(|b| b.letter_id.as_deref() == Some(letter.id.as_str())), "{}", letter.text);
        }
        assert_eq!(launched(&w.dir.join("claude-launch.log")).len(), 1, "the reports ran on the turn that was running");
    }

    /// Decision 18: a letter handed to a turn stays undelivered until the
    /// provider says it read it; a daemon that stops first hands it over again.
    #[test]
    fn a_letter_stays_in_the_box_until_the_provider_confirms_it() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let kid = w.kid_of(&mine.id, "kid");
        let from = crate::caller::Caller::from_session(kid).sender();
        let letter = mailbox::enqueue(w.turns.store(), &mine.id, &from, "hello").unwrap();
        let claimed = mailbox::claim_batch(w.turns.store(), &mine.id, 1000).unwrap();
        assert_eq!(claimed.len(), 1);
        // Handed to a turn that has not been confirmed: still on its way.
        w.turns.carrying_for_test(&mine.id, vec![letter.id.clone()]);
        assert_eq!(mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap(), 1);
        // The daemon restarts: it goes back in the box, and the sweep hands it over.
        w.turns.store().with(mailbox::release_unfinished).unwrap();
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 1);
        w.turns.deliver_waiting();
        w.settle(&mine.id);
        assert_eq!(mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap(), 0);
        assert!(prompts(&w)[0].contains("hello"), "{:?}", prompts(&w));
        // The confirmation itself marks the letters of the turn delivered.
        let again = mailbox::enqueue(w.turns.store(), &mine.id, &from_of(&w, &mine.id), "again").unwrap();
        mailbox::claim_batch(w.turns.store(), &mine.id, 1000).unwrap();
        w.turns.carrying_for_test(&mine.id, vec![again.id.clone()]);
        assert_eq!(mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap(), 1);
        w.turns.confirm_carried(&mine.id);
        assert_eq!(mailbox::undelivered_count(w.turns.store(), &mine.id).unwrap(), 0);
    }

    fn from_of(w: &World, parent: &str) -> crew_protocol::BotRef {
        crate::caller::Caller::from_session(w.kid_of(parent, "someone")).sender()
    }

    /// Decision 18: a turn that fails before the provider read its letters
    /// gives them back, and does not start the same turn again by itself.
    #[test]
    fn a_turn_that_failed_unread_gives_its_letters_back_and_waits() {
        let w = world();
        let mine = session::create(
            w.turns.store(),
            w.workspace.clone(),
            "terminal".into(),
            "mine".into(),
            "nothing-wired".into(),
            String::new(),
            String::new(),
            "full".into(),
        )
        .unwrap();
        let from = from_of(&w, &mine.id);
        let letter = mailbox::enqueue(w.turns.store(), &mine.id, &from, "hello").unwrap();
        assert!(w.turns.drain_mailbox(&mine.id));
        w.settle(&mine.id);
        let page = mailbox::waiting(w.turns.store(), &mine.id).unwrap();
        assert_eq!(page.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), [letter.id.as_str()], "the letter is back in the box");
        std::thread::sleep(Duration::from_millis(200));
        assert!(!w.turns.is_running(&mine.id), "the same failing turn started again");
    }

    /// Decision 14: a letter to a session that exited, independent or a
    /// subagent, is a turn on its conversation.
    #[test]
    fn a_message_to_an_exited_session_resumes_it() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.say(&mine, "first");
        let bound = w.row(&mine.id).provider_session_id.clone();
        assert!(bound.is_some());
        w.turns.transcripts().set_status(&mine.id, "exited", None);
        w.turns.transcripts().flush(&mine.id);
        let bot = w.session("bot", "Planner", "full");
        let out = w.call(&bot, "send_message", json!({ "to": mine.id, "text": "and now this" })).expect("send");
        assert_eq!(out["delivery"], "resumed", "{out}");
        w.settle(&mine.id);
        assert_eq!(prompts(&w).last().map(|p| p.contains("and now this")), Some(true), "{:?}", prompts(&w));
        assert_eq!(w.row(&mine.id).provider_session_id, bound, "it resumed the conversation it had");
        // So does a subagent, from anyone who may write to it.
        let lead = w.session("terminal", "shell", "full");
        let kid = w.start(&lead, "x");
        w.settle(&kid);
        w.call(&lead, "stop_session", json!({ "session": kid })).expect("stop");
        let again = w.call(&bot, "send_message", json!({ "to": kid, "text": "again" })).expect("send");
        assert_eq!(again["delivery"], "resumed", "{again}");
        w.settle(&kid);
        assert_eq!(w.row(&kid).status, "idle");
    }

    /// Decision 18: the startup sweep also hands a top-level session the
    /// letters its subagents left, even long after the batch window.
    #[test]
    fn the_startup_sweep_delivers_a_top_level_sessions_reports() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        w.turns.set_batch_window(Duration::from_secs(2), Duration::from_secs(10));
        let kid = w.kid_of(&mine.id, "kid");
        let from = crate::caller::Caller::from_session(kid).sender();
        let mut old = mailbox::Letter::new(&mine.id, &from, "done while the daemon was down", mailbox::REPORT, Some(2));
        old.at -= 60_000;
        mailbox::put(w.turns.store(), old).unwrap();
        w.turns.deliver_waiting();
        w.settle(&mine.id);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 0);
        assert!(prompts(&w)[0].contains("done while the daemon was down"), "{:?}", prompts(&w));
    }

    /// A paused session keeps what others write to it, and `resume` starts it.
    #[test]
    fn resuming_a_paused_session_starts_what_waited_in_its_box() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let peer = Caller::from_session(w.user_session("opencode", "m", "full")).sender();
        session::set_auto_turns(w.turns.store(), &mine.id, session::PAUSE_AFTER);
        assert!(w.row(&mine.id).paused);
        let launches = w.launches().len();
        mailbox::enqueue(w.turns.store(), &mine.id, &peer, "one more").unwrap();
        assert!(!w.turns.wake(&mine.id));
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(w.launches().len(), launches, "a paused session is not woken");
        w.turns.resume(&mine.id);
        w.settle(&mine.id);
        assert!(!w.row(&mine.id).paused);
        assert!(w.launches().len() > launches, "what waited starts a turn");
        assert!(prompts(&w).last().unwrap().contains("one more"));
    }

    /// Many turns in a row that did nothing but answer other sessions pause a
    /// session; their letters keep landing without waking it, and the user
    /// writing resumes it.
    #[test]
    fn a_session_that_only_answers_letters_pauses_and_the_user_resumes_it() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let peer = crate::caller::Caller::from_session(w.user_session("opencode", "m", "full")).sender();
        session::set_auto_turns(w.turns.store(), &mine.id, session::PAUSE_AFTER - 1);
        assert!(!w.row(&mine.id).paused);
        mailbox::enqueue(w.turns.store(), &mine.id, &peer, "the last one").unwrap();
        assert!(w.turns.wake(&mine.id), "the letter started a turn");
        w.settle(&mine.id);
        assert_eq!(session::auto_turns(w.turns.store(), &mine.id), session::PAUSE_AFTER);
        assert!(w.row(&mine.id).paused, "the row says it is paused");
        let launches = w.launches().len();
        // Letters still land, and wake nothing.
        mailbox::enqueue(w.turns.store(), &mine.id, &peer, "one more").unwrap();
        let sent = mailbox::enqueue(w.turns.store(), &mine.id, &peer, "and a message").unwrap();
        assert!(!w.turns.deliver_to(&w.row(&mine.id)));
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(w.launches().len(), launches);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &mine.id).unwrap(), 2);
        assert!(sent.at > 0);
        // The user writes: the count starts over and what waited goes in the turn.
        w.say(&mine, "carry on");
        assert_eq!(session::auto_turns(w.turns.store(), &mine.id), 0);
        assert!(!w.row(&mine.id).paused);
        let last = prompts(&w).last().cloned().unwrap();
        assert!(last.contains("carry on") && last.contains("one more") && last.contains("and a message"), "{last}");
    }

    /// The same for a bot, so two of them cannot answer each other for ever.
    #[test]
    fn a_bot_that_only_answers_letters_pauses_and_the_user_resumes_it() {
        let w = world();
        let bot = w.session("bot", "Planner", "full");
        let other = w.session("bot", "Other", "full");
        let id = bot.session_id().unwrap().to_string();
        let from = other.sender();
        session::set_auto_turns(w.turns.store(), &id, session::PAUSE_AFTER - 1);
        assert!(!w.row(&id).paused);
        mailbox::enqueue(w.turns.store(), &id, &from, "the last one").unwrap();
        assert!(w.turns.wake(&id), "the letter started a turn");
        w.settle(&id);
        assert_eq!(session::auto_turns(w.turns.store(), &id), session::PAUSE_AFTER);
        assert!(w.row(&id).paused, "the row says it is paused");
        let launches = w.launches().len();
        // Letters still land, and wake nothing.
        mailbox::enqueue(w.turns.store(), &id, &from, "one more").unwrap();
        assert!(!w.turns.wake(&id));
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(w.launches().len(), launches);
        assert_eq!(mailbox::waiting_count(w.turns.store(), &id).unwrap(), 1);
        // The user writes: the count starts over, and the letter that waited
        // goes in the turn that follows (one automatic turn again).
        w.say(&w.row(&id), "carry on");
        until("the letter that waited is read", || mailbox::waiting_count(w.turns.store(), &id).unwrap() == 0);
        w.settle(&id);
        assert!(!w.row(&id).paused);
        assert!(session::auto_turns(w.turns.store(), &id) <= 1);
    }

    /// What a session's own subagents send it is the work it handed out coming
    /// back: it wakes a paused session and starts its count over, along with
    /// what others wrote meanwhile.
    #[test]
    fn a_subagents_letter_wakes_a_paused_session_and_starts_its_count_over() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let kid = w.kid_of(&mine.id, "kid");
        let store = w.turns.store();
        let peer = Caller::from_session(w.user_session("opencode", "m", "full")).sender();
        session::set_auto_turns(store, &mine.id, session::PAUSE_AFTER);
        mailbox::enqueue(store, &mine.id, &peer, "from a peer").unwrap();
        assert!(!w.turns.wake(&mine.id));
        w.report_to(&mine.id, &kid, "done", 2);
        until("what waited is read", || mailbox::waiting_count(store, &mine.id).unwrap() == 0);
        w.settle(&mine.id);
        let last = prompts(&w).last().cloned().unwrap();
        assert!(last.contains("done") && last.contains("from a peer"), "{last}");
        assert_eq!(session::auto_turns(store, &mine.id), 0);
        assert!(!w.row(&mine.id).paused);
    }

    /// What goes up to a paused session from below its own subagent wakes it
    /// too, or whoever asked would wait on it until the user came.
    #[test]
    fn what_comes_up_from_below_wakes_a_paused_session() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let leaf = w.kid_of(&w.kid_of(&mine.id, "kid").id, "leaf");
        let store = w.turns.store();
        session::set_auto_turns(store, &mine.id, session::PAUSE_AFTER);
        mailbox::enqueue(store, &mine.id, &Caller::from_session(leaf.clone()).sender(), "from further down").unwrap();
        w.turns.wake(&mine.id);
        until("it is read", || mailbox::waiting_count(store, &mine.id).unwrap() == 0);
        w.settle(&mine.id);
        assert!(!w.row(&mine.id).paused);
        assert!(session::counts_toward_pause(store, &leaf.id, &Caller::from_session(w.row(&mine.id)).sender()));
    }

    /// Any tool that does not write to a session is work, and starts the count
    /// over; writing to one, under any provider's name for it, does not.
    #[test]
    fn a_tool_other_than_a_message_starts_the_count_over() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let store = w.turns.store();
        let used = |call: &str, name: &str| {
            session::set_auto_turns(store, &mine.id, 7);
            let (call_id, title) = (call.to_string(), name.to_string());
            let event = crew_protocol::HarnessEvent::ToolStarted { call_id, name: name.into(), title, detail: None };
            w.turns.transcripts().apply(&mine.id, event);
            session::auto_turns(store, &mine.id)
        };
        for (call, name) in [("a", "mcp__crew__send_message"), ("b", "crew_send_message"), ("c", "send_message")] {
            assert_eq!(used(call, name), 7, "{name}");
        }
        for (call, name) in [("d", "Bash"), ("e", "mcp__crew__delegate"), ("f", "mcp__crew__read_session")] {
            assert_eq!(used(call, name), 0, "{name}");
        }
        // One that ends counts as well, for what came in while it ran.
        let ends = |call: &str| {
            session::set_auto_turns(store, &mine.id, 7);
            let status = Some(crew_protocol::ToolStatus::Completed);
            let event = crew_protocol::HarnessEvent::ToolUpdated { call_id: call.into(), title: None, status, detail: None };
            w.turns.transcripts().apply(&mine.id, event);
            session::auto_turns(store, &mine.id)
        };
        assert_eq!((ends("a"), ends("d")), (7, 0));
    }

    /// Before, twenty turns that letters started paused a session, whatever it
    /// did in them: one left so is not paused now, and the startup sweep hands
    /// it what waited.
    #[test]
    fn a_session_paused_by_the_old_limit_reads_what_waited_at_startup() {
        let w = world();
        let mine = w.user_session("opencode", "opencode/nemotron-3.5-lightning-free", "full");
        let peer = Caller::from_session(w.user_session("opencode", "m", "full")).sender();
        let store = w.turns.store();
        session::set_auto_turns(store, &mine.id, 20);
        assert!(!w.row(&mine.id).paused);
        mailbox::enqueue(store, &mine.id, &peer, "left waiting").unwrap();
        w.turns.deliver_waiting();
        until("what waited is read", || mailbox::waiting_count(store, &mine.id).unwrap() == 0);
        w.settle(&mine.id);
        assert!(prompts(&w).last().unwrap().contains("left waiting"));
    }

    /// The same for a steer: its own subagent's message steered into its turn
    /// starts the count over, another session's counts.
    #[test]
    fn a_subagents_steered_message_does_not_count_toward_the_pause() {
        let w = world();
        let shell = w.session("terminal", "shell", "full");
        let (id, _) = w.claude(&shell, "SLEEP 4");
        until_claude_turn(&w, &id);
        let store = w.turns.store();
        session::set_auto_turns(store, &id, session::PAUSE_AFTER - 1);
        let kid = Caller::from_session(w.kid_of(&id, "kid"));
        let sent = w.call(&kid, "send_message", json!({ "to": id, "text": "progress" })).expect("send");
        assert_eq!(sent["delivery"], "steered", "{sent}");
        assert_eq!(session::auto_turns(store, &id), 0);
        let other = w.call(&shell, "send_message", json!({ "to": id, "text": "from its parent" })).expect("send");
        assert_eq!(other["delivery"], "steered", "{other}");
        assert_eq!(session::auto_turns(store, &id), 1);
    }
}
