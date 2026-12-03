//! A bot's memory, tidied overnight. Once a night, between 3 and 8 AM local time
//! and after 30 minutes without a message from its user (a machine that was off
//! through the window runs it when it wakes), for each bot on Claude or Codex
//! that its user wrote to since the last run, a model of its own reads
//! what was said and the memory and answers with operations (add, edit,
//! remove, each by id). Crew checks each one and applies the valid ones in
//! one transaction, with a row of history the user can undo.
//!
//! The model proposes; this module decides. It only ever creates and edits
//! learned entries: the user's are never touched. A new entry has to quote
//! the user's own words, found in what was read. An answer that is not the
//! schema changes nothing. See `oneshot` for the run and `turns::dreaming`
//! for the turn.

use std::collections::HashSet;

use crew_protocol::Block;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use crate::rules::{self, Change, Done, Origin, Owner, Rule};
use crate::store::{now_millis, Store};

/// The most entries a night adds.
pub const MAX_ADDS: usize = 6;
/// The most entries a night rewrites.
pub const MAX_EDITS: usize = 6;
/// The longest entry. One sentence is a good deal shorter.
const MAX_CONTENT: usize = 400;
/// The shortest quote that proves anything.
const MIN_QUOTE: usize = 12;
/// What a night reads of the conversation, in characters.
pub const INPUT_CHARS: usize = 40_000;
const USER_CHARS: usize = 4_000;
const BOT_CHARS: usize = 600;
/// The hours the night's pass runs between, local time: from the first, up to the second.
const BOUNDARY_HOUR: u32 = 3;
const WINDOW_END_HOUR: u32 = 8;
/// How long the user has to have been quiet in a bot's chat before it is tidied.
pub const QUIET_MS: i64 = 30 * 60_000;
/// How long after a failed run the next try waits (the tick is more often than this).
pub const RETRY_AFTER_MS: i64 = 30 * 60_000;
/// Where the daemon notes the last tick it heard inside a window (see [`due`]).
const AWAKE_KEY: &str = "dreaming:awake_at";
/// The runs kept per bot.
const KEEP_PASSES: i64 = 30;

/// v60: the history of the runs of each bot's overnight tidy-up.
pub(crate) fn migrate_v60(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS dream_passes (
           id          INTEGER PRIMARY KEY,
           bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
           started_at  INTEGER NOT NULL,
           finished_at INTEGER,
           status      TEXT NOT NULL,
           error       TEXT,
           to_block    INTEGER NOT NULL,
           changes     TEXT NOT NULL DEFAULT '[]',
           dropped     INTEGER NOT NULL DEFAULT 0,
           usage       TEXT
         );
         CREATE INDEX IF NOT EXISTS dream_passes_bot_idx ON dream_passes (bot_id, id);",
    )
}

// ---- Schedule -------------------------------------------------------------

/// The last 3:00 on the local clock at or before `now`: a bot whose last
/// attempt is older than this has not had this night's pass.
pub fn boundary(now: i64) -> i64 {
    crate::schedule::last_clock(now, BOUNDARY_HOUR, 0)
}

/// The 8:00 that closes the window opened at `edge` (a [`boundary`]).
fn window_end(edge: i64) -> i64 {
    crate::schedule::clock_on(edge, WINDOW_END_HOUR, 0)
}

/// What a bot's chat says of the user: whether they wrote after block `cursor`, and when they
/// last wrote at all.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Activity {
    pub news: bool,
    pub last_user_at: Option<i64>,
}

pub fn activity(blocks: &[Block], cursor: i64) -> Activity {
    Activity {
        news: blocks.iter().skip(cursor.max(0) as usize).any(rules::typed_by_user),
        last_user_at: blocks.iter().rev().find(|block| rules::typed_by_user(block)).map(|block| block.at.unwrap_or(0)),
    }
}

/// The bots to run now. A bot is due when it is on Claude or Codex, the user wrote to it since
/// its cursor, it has not been tidied since the last 3:00 (nor tried and failed in the last
/// [`RETRY_AFTER_MS`]), the user has been quiet in its chat for [`QUIET_MS`], and it is the
/// window's time: between 3:00 and 8:00, or after it if no tick of this daemon fell inside this
/// night's window (the machine was off or asleep), which is the catch-up on wake. A bot that was
/// busy through the window waits for the next night.
pub fn due(store: &Store, transcripts: &crate::transcript::TranscriptHub, now: i64) -> Vec<String> {
    due_with(store, now, |bot_id, cursor| transcripts.read(bot_id, |blocks| activity(blocks, cursor)))
}

fn due_with(store: &Store, now: i64, activity_of: impl Fn(&str, i64) -> Activity) -> Vec<String> {
    let edge = boundary(now);
    let in_window = now < window_end(edge);
    if in_window {
        let _ = store.with(|conn| crate::store::write_state(conn, AWAKE_KEY, Some(&now.to_string())));
    } else {
        let awake: i64 = store
            .with(|conn| crate::store::read_state(conn, AWAKE_KEY))
            .ok()
            .flatten()
            .and_then(|raw| raw.parse().ok())
            .unwrap_or(0);
        if awake >= edge {
            return Vec::new();
        }
    }
    let candidates: Vec<(String, i64)> = store
        .with(|conn| {
            let ids = conn
                .prepare(
                    "SELECT b.id FROM bots b JOIN sessions s ON s.id = b.id
                      WHERE s.provider IN ('claude', 'codex')
                        AND COALESCE((SELECT MAX(started_at) FROM dream_passes p
                                       WHERE p.bot_id = b.id AND p.status <> 'failed'), 0) < ?1
                        AND COALESCE((SELECT MAX(started_at) FROM dream_passes p
                                       WHERE p.bot_id = b.id AND p.status = 'failed'), 0) < ?2
                      ORDER BY b.created_at",
                )?
                .query_map(params![edge, now - RETRY_AFTER_MS], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            ids.into_iter().map(|id| Ok((cursor_in(conn, &id)?, id))).map(|pair| pair.map(|(cursor, id)| (id, cursor))).collect()
        })
        .unwrap_or_default();
    candidates
        .into_iter()
        .filter(|(id, cursor)| {
            let seen = activity_of(id, *cursor);
            seen.news && seen.last_user_at.is_none_or(|at| now - at >= QUIET_MS)
        })
        .map(|(id, _)| id)
        .collect()
}

/// Whether the user wrote in `bot_id`'s conversation after block `cursor`.
pub fn has_news(transcripts: &crate::transcript::TranscriptHub, bot_id: &str, cursor: i64) -> bool {
    transcripts.read(bot_id, |blocks| blocks.iter().skip(cursor.max(0) as usize).any(rules::typed_by_user))
}

/// How far the last settled run read: its `to_block`, 0 if none. A failed run did not advance.
pub fn cursor(store: &Store, bot_id: &str) -> Result<i64, String> {
    store.with(|conn| cursor_in(conn, bot_id))
}

fn cursor_in(conn: &Connection, bot_id: &str) -> rusqlite::Result<i64> {
    Ok(conn
        .query_row(
            "SELECT to_block FROM dream_passes WHERE bot_id = ?1 AND status IN ('ok', 'empty', 'undone') ORDER BY id DESC LIMIT 1",
            params![bot_id],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(0))
}

// ---- Input ----------------------------------------------------------------

/// What a night reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Input {
    /// One line a block, oldest first: `[#41 user] …` and `[you] …`.
    pub conversation: String,
    /// The user's messages as they went in, for checking quotes.
    pub quotes: Vec<String>,
    /// The last block the transcript had: the next night starts after it.
    pub to_block: i64,
    /// How many blocks were left out for want of room.
    pub clipped: usize,
}

fn flat(text: &str, limit: usize) -> String {
    let flat = rules::tidy(text);
    if flat.chars().count() <= limit {
        return flat;
    }
    let kept: String = flat.chars().take(limit.saturating_sub(1)).collect();
    format!("{kept}…")
}

/// The user's messages and the bot's replies after block `cursor`, filled from
/// the newest back until [`INPUT_CHARS`], whole blocks only. What does not fit
/// is left for no night: the cursor moves to the end anyway, so a backlog does
/// not build up.
pub fn input(blocks: &[Block], cursor: i64) -> Input {
    let from = cursor.max(0) as usize;
    let mut lines: Vec<(String, Option<String>)> = Vec::new();
    let mut seen = 0;
    for (index, block) in blocks.iter().enumerate().skip(from) {
        if rules::typed_by_user(block) {
            let text = flat(&block.text, USER_CHARS);
            if text.is_empty() {
                continue;
            }
            seen += 1;
            lines.push((format!("[#{} user] {}", index + 1, crate::prompts::tag::body(&text)), Some(text)));
        } else if block.role == crew_protocol::BlockRole::Assistant && block.hidden != Some(true) {
            let text = flat(&block.text, BOT_CHARS);
            if text.is_empty() {
                continue;
            }
            seen += 1;
            lines.push((format!("[you] {}", crate::prompts::tag::body(&text)), None));
        }
    }
    let mut used = 0;
    let mut start = lines.len();
    while start > 0 {
        let cost = lines[start - 1].0.chars().count() + 1;
        if used + cost > INPUT_CHARS {
            break;
        }
        used += cost;
        start -= 1;
    }
    let kept = &lines[start..];
    Input {
        conversation: kept.iter().map(|(line, _)| line.as_str()).collect::<Vec<_>>().join("\n"),
        quotes: kept.iter().filter_map(|(_, quote)| quote.clone()).collect(),
        to_block: blocks.len() as i64,
        clipped: seen - kept.len(),
    }
}

// ---- Operations -----------------------------------------------------------

/// The schema both CLIs are asked to answer in. Everything is required and
/// what a kind does not use is `null`: what Codex's strict mode accepts.
pub fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["operations"],
        "properties": { "operations": { "type": "array", "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["op", "id", "content", "quote"],
            "properties": {
                "op": { "type": "string", "enum": ["add", "edit", "remove"] },
                "id": { "type": ["string", "null"] },
                "content": { "type": ["string", "null"] },
                "quote": { "type": ["string", "null"] }
            }
        } } }
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Add,
    Edit,
    Remove,
}

/// One operation the model proposed. `id` is 0 when it gave none or one that
/// is not an entry's label: no entry has that id.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Op {
    pub kind: Kind,
    pub id: i64,
    pub content: String,
    pub quote: String,
}

/// The operations an answer holds. Anything that is not the schema's shape
/// fails the whole run: it is not an answer to act on.
pub fn parse(value: &Value) -> Result<Vec<Op>, String> {
    let list =
        value.as_object().and_then(|object| object.get("operations")).and_then(Value::as_array).ok_or("no operations list")?;
    list.iter()
        .map(|item| {
            let object = item.as_object().ok_or("an operation is not an object")?;
            let kind = match object.get("op").and_then(Value::as_str) {
                Some("add") => Kind::Add,
                Some("edit") => Kind::Edit,
                Some("remove") => Kind::Remove,
                other => return Err(format!("unknown op {other:?}")),
            };
            let text = |key: &str| match object.get(key) {
                None | Some(Value::Null) => Ok(String::new()),
                Some(Value::String(text)) => Ok(text.clone()),
                Some(_) => Err(format!("{key} is not text")),
            };
            let id = match object.get("id") {
                Some(Value::String(text)) => rules::parse_label(text).unwrap_or(0),
                Some(Value::Number(number)) => number.as_i64().filter(|id| *id > 0).unwrap_or(0),
                _ => 0,
            };
            Ok(Op { kind, id, content: text("content")?, quote: text("quote")? })
        })
        .collect()
}

/// Whether `text` reads like a credential. It leans to the false positive:
/// an entry dropped for nothing costs less than a secret kept.
pub fn looks_like_secret(text: &str) -> bool {
    use std::sync::OnceLock;
    static PATTERNS: OnceLock<[regex::Regex; 4]> = OnceLock::new();
    let [keyword, said, prefix, run] = PATTERNS.get_or_init(|| {
        [
            // A word that names a secret, then `:` or `=` and a value.
            regex::Regex::new(
                r"(?i)\b(password|passwd|pass|pwd|contraseña|clave|token|secret|api[ _-]?key|apikey|bearer)\s*[:=]\s*\S",
            )
            .unwrap(),
            // ...or said in words: "the staging password is hunter2-x", "la clave de staging es x9".
            regex::Regex::new(
                r"(?i)\b(password|passwd|pass|pwd|contraseña|clave|token|secret|api[ _-]?key|apikey|bearer)\b[^.:=\n]{0,40}?\b(is|es|are|son)\s+\S*[0-9_\-+/=!@#$%^&*]",
            )
            .unwrap(),
            regex::Regex::new(r"(?:\bsk-|\bghp_|\bgho_|\bxoxb-|\bxoxp-|\bAKIA|-----BEGIN)").unwrap(),
            regex::Regex::new(r"[A-Za-z0-9_\-+/=]{24,}").unwrap(),
        ]
    });
    // A path or a URL is long and holds letters and digits, but it has a shape: one that starts at the root, or a text with a URL in it.
    let shaped = text.contains("://");
    keyword.is_match(text)
        || said.is_match(text)
        || prefix.is_match(text)
        || run.find_iter(text).any(|found| {
            let run = found.as_str();
            run.chars().any(|c| c.is_ascii_alphabetic())
                && run.chars().any(|c| c.is_ascii_digit())
                && !(shaped || run.starts_with('/'))
        })
}

/// A quote as it is compared: whitespace collapsed, lower case.
fn normal(text: &str) -> String {
    rules::tidy(text).to_lowercase()
}

/// The operations that stand: each is checked on its own, and one that fails
/// is dropped, not the run. Returns them in the order they apply (removes,
/// edits, adds) and how many were dropped.
pub fn validate(ops: Vec<Op>, memory: &[Rule], quotes: &[String]) -> (Vec<Op>, usize) {
    let said: Vec<String> = quotes.iter().map(|quote| normal(quote)).collect();
    let learned = memory.iter().filter(|rule| rule.origin.learned()).count();
    let allowed_removes = learned.div_ceil(5);
    let existing: HashSet<String> = memory.iter().map(|rule| normal(&rule.body)).collect();
    let mut touched = HashSet::new();
    let mut adds = HashSet::new();
    let (mut added, mut removed, mut edited) = (0, 0, 0);
    let mut kept = Vec::new();
    let mut dropped = 0;
    for mut op in ops {
        op.content = rules::tidy(&op.content);
        let ok = (|| {
            if op.kind != Kind::Remove
                && (op.content.is_empty() || op.content.chars().count() > MAX_CONTENT || looks_like_secret(&op.content))
            {
                return false;
            }
            match op.kind {
                Kind::Add => {
                    let quote = normal(&op.quote);
                    quote.chars().count() >= MIN_QUOTE
                        && said.iter().any(|said| said.contains(&quote))
                        && !existing.contains(&normal(&op.content))
                        && adds.insert(normal(&op.content))
                        && added < MAX_ADDS
                }
                Kind::Edit | Kind::Remove => {
                    let Some(rule) = memory.iter().find(|rule| rule.id == op.id) else { return false };
                    if !rule.origin.learned() || looks_like_secret(&rule.body) || touched.contains(&op.id) {
                        return false;
                    }
                    if op.kind == Kind::Edit {
                        return normal(&op.content) != normal(&rule.body) && edited < MAX_EDITS;
                    }
                    removed < allowed_removes
                }
            }
        })();
        if !ok {
            dropped += 1;
            continue;
        }
        match op.kind {
            Kind::Add => added += 1,
            Kind::Remove => removed += 1,
            Kind::Edit => edited += 1,
        }
        if op.kind != Kind::Add {
            touched.insert(op.id);
        }
        kept.push(op);
    }
    // Removes, then edits, then adds: what the entries would hold after each.
    kept.sort_by_key(|op| match op.kind {
        Kind::Remove => 0,
        Kind::Edit => 1,
        Kind::Add => 2,
    });
    let (mut entries, mut chars) = rules::learned_usage(memory);
    let mut stands = Vec::new();
    for op in kept {
        let held = |id: i64| memory.iter().find(|rule| rule.id == id).map(|rule| rule.body.chars().count()).unwrap_or(0);
        let (more_entries, more_chars): (isize, isize) = match op.kind {
            Kind::Remove => (-1, -(held(op.id) as isize)),
            Kind::Edit => (0, op.content.chars().count() as isize - held(op.id) as isize),
            Kind::Add => (1, op.content.chars().count() as isize),
        };
        let (next_entries, next_chars) = (entries as isize + more_entries, chars as isize + more_chars);
        let grows = more_entries > 0 || more_chars > 0;
        if grows && (next_entries > rules::LEARNED_MAX_ENTRIES as isize || next_chars > rules::LEARNED_MAX_CHARS as isize) {
            dropped += 1;
            continue;
        }
        entries = next_entries as usize;
        chars = next_chars as usize;
        stands.push(op);
    }
    (stands, dropped)
}

// ---- Runs and their history -------------------------------------------------

/// What a change did, with what is needed to undo it. The history's `changes` column holds these.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Applied {
    Add { id: i64, body: String, quote: String },
    Edit { id: i64, before: String, after: String },
    Remove { id: i64, body: String, origin: Origin, created_at: i64, updated_at: i64 },
}

impl Applied {
    fn to_json(&self) -> Value {
        match self {
            Applied::Add { id, body, quote } => json!({ "op": "add", "id": id, "body": body, "quote": quote }),
            Applied::Edit { id, before, after } => json!({ "op": "edit", "id": id, "before": before, "after": after }),
            Applied::Remove { id, body, origin, created_at, updated_at } => json!({
                "op": "remove", "id": id, "body": body, "origin": origin.source(),
                "created_at": created_at, "updated_at": updated_at
            }),
        }
    }

    fn from_json(value: &Value) -> Option<Self> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_string);
        let number = |key: &str| value.get(key).and_then(Value::as_i64);
        let id = number("id")?;
        Some(match value.get("op")?.as_str()? {
            "add" => Applied::Add { id, body: text("body")?, quote: text("quote").unwrap_or_default() },
            "edit" => Applied::Edit { id, before: text("before")?, after: text("after")? },
            "remove" => Applied::Remove {
                id,
                body: text("body")?,
                origin: Origin::from_source(&text("origin")?),
                created_at: number("created_at")?,
                updated_at: number("updated_at").or(number("created_at"))?,
            },
            _ => return None,
        })
    }
}

/// One run, as the history keeps it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pass {
    pub id: i64,
    pub started_at: i64,
    pub status: String,
    pub changes: Vec<Applied>,
    pub dropped: usize,
    pub to_block: i64,
}

impl Pass {
    /// `added`, `edited`, `removed`.
    pub fn counts(&self) -> (usize, usize, usize) {
        let count = |want: fn(&Applied) -> bool| self.changes.iter().filter(|change| want(change)).count();
        (
            count(|c| matches!(c, Applied::Add { .. })),
            count(|c| matches!(c, Applied::Edit { .. })),
            count(|c| matches!(c, Applied::Remove { .. })),
        )
    }

    /// The line for the chat: `Memory tidied overnight: 2 learned, 1 changed, 1 removed.`
    pub fn note(&self) -> Option<String> {
        let (added, edited, removed) = self.counts();
        let parts: Vec<String> = [(added, "learned"), (edited, "changed"), (removed, "removed")]
            .iter()
            .filter(|(n, _)| *n > 0)
            .map(|(n, what)| format!("{n} {what}"))
            .collect();
        (!parts.is_empty()).then(|| format!("Memory tidied overnight: {}.", parts.join(", ")))
    }
}

/// What a run starts from, written with the row.
pub struct NewPass {
    pub started_at: i64,
    pub to_block: i64,
    pub usage: Option<Value>,
}

/// Applies the operations that stood [`validate`], in one transaction with the history row.
/// `snapshot` is the memory they were judged against: an entry that is no longer as it was
/// (the user or the bot changed it while the model ran) is left alone.
pub fn apply(store: &Store, bot_id: &str, ops: Vec<Op>, snapshot: &[Rule], pass: NewPass) -> Result<Pass, String> {
    let owner = Owner::Bot(bot_id);
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let now = rules::read(&tx, owner)?;
        let unchanged = |id: i64| {
            let before = snapshot.iter().find(|rule| rule.id == id)?;
            let rule = now.iter().find(|rule| rule.id == id)?;
            (rule.origin.learned() && rule.body == before.body).then(|| rule.clone())
        };
        let mut applied = Vec::new();
        let mut dropped = 0;
        for op in ops {
            let change = match op.kind {
                Kind::Remove | Kind::Edit if unchanged(op.id).is_none() => {
                    dropped += 1;
                    continue;
                }
                Kind::Remove => Change::Remove(op.id),
                Kind::Edit => Change::Edit { id: op.id, body: op.content.clone() },
                Kind::Add => Change::Add { body: op.content.clone(), origin: Origin::Dreaming },
            };
            match rules::apply_one(&tx, owner, change)? {
                Ok(Done::Added(rule)) => applied.push(Applied::Add { id: rule.id, body: rule.body, quote: op.quote.clone() }),
                Ok(Done::Edited(rule)) => {
                    let before = snapshot.iter().find(|r| r.id == rule.id).map(|r| r.body.clone()).unwrap_or_default();
                    applied.push(Applied::Edit { id: rule.id, before, after: rule.body });
                }
                Ok(Done::Removed(rule)) => applied.push(Applied::Remove {
                    id: rule.id,
                    body: rule.body,
                    origin: rule.origin,
                    created_at: rule.created_at,
                    updated_at: rule.updated_at,
                }),
                // The same body was already there, or it is now the user's: nothing to do, nothing to undo.
                Ok(Done::Repeated(_)) | Ok(Done::Owned(_)) => dropped += 1,
                Err(_) => dropped += 1,
            }
        }
        let status = if applied.is_empty() { "empty" } else { "ok" };
        let json_changes = Value::Array(applied.iter().map(Applied::to_json).collect()).to_string();
        let id = insert_pass(&tx, bot_id, &pass, status, None, &json_changes, dropped)?;
        tx.commit()?;
        Ok(Pass { id, started_at: pass.started_at, status: status.into(), changes: applied, dropped, to_block: pass.to_block })
    })
}

fn insert_pass(
    conn: &Connection,
    bot_id: &str,
    pass: &NewPass,
    status: &str,
    error: Option<&str>,
    changes: &str,
    dropped: usize,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO dream_passes (bot_id, started_at, finished_at, status, error, to_block, changes, dropped, usage)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            bot_id,
            pass.started_at,
            now_millis(),
            status,
            error,
            pass.to_block,
            changes,
            dropped as i64,
            pass.usage.as_ref().map(Value::to_string)
        ],
    )?;
    let id = conn.last_insert_rowid();
    conn.execute(
        "DELETE FROM dream_passes WHERE bot_id = ?1 AND id NOT IN
           (SELECT id FROM dream_passes WHERE bot_id = ?1 ORDER BY id DESC LIMIT ?2)",
        params![bot_id, KEEP_PASSES],
    )?;
    Ok(id)
}

/// A run that failed: it changes nothing and does not move the cursor, and counts as an attempt
/// (the next waits [`RETRY_AFTER_MS`]). There is no count of failures and no limit: it is tried
/// again however many times it failed. Only the latest failure is kept, so a night of them does
/// not push the runs the user can undo out of the history.
pub fn failed(store: &Store, bot_id: &str, error: &str, pass: NewPass) -> Result<(), String> {
    let line: String = error.lines().next().unwrap_or_default().chars().take(300).collect();
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        // A failed run repeats the cursor it started from.
        let pass = NewPass { to_block: cursor_in(&tx, bot_id)?, ..pass };
        tx.execute("DELETE FROM dream_passes WHERE bot_id = ?1 AND status = 'failed'", params![bot_id])?;
        insert_pass(&tx, bot_id, &pass, "failed", Some(&line), "[]", 0)?;
        tx.commit()
    })
}

/// What undoing a run did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Undone {
    pub restored: usize,
    /// Changes left in place because the entry was changed since.
    pub kept: usize,
}

fn pass_from(row: &rusqlite::Row) -> rusqlite::Result<Pass> {
    let changes: String = row.get(4)?;
    let changes =
        serde_json::from_str::<Vec<Value>>(&changes).unwrap_or_default().iter().filter_map(Applied::from_json).collect();
    Ok(Pass {
        id: row.get(0)?,
        started_at: row.get(1)?,
        status: row.get(2)?,
        to_block: row.get(3)?,
        changes,
        dropped: row.get::<_, i64>(5)? as usize,
    })
}

/// The bot's last run that changed something: `ok`, or `undone` once it was undone.
pub fn last(store: &Store, bot_id: &str) -> Result<Option<Pass>, String> {
    store.with(|conn| {
        conn.query_row(
            "SELECT id, started_at, status, to_block, changes, dropped FROM dream_passes
              WHERE bot_id = ?1 AND status IN ('ok', 'undone') ORDER BY id DESC LIMIT 1",
            params![bot_id],
            pass_from,
        )
        .optional()
    })
}

/// Undoes `pass_id`, which has to be the bot's last run that changed
/// something. What was added goes (if it is still the learned entry it was),
/// what was edited goes back (if it still says what the run wrote), what was
/// removed comes back with its number. An entry the user changed since stays
/// as they left it.
pub fn undo(store: &Store, bot_id: &str, pass_id: i64) -> Result<Undone, String> {
    let owner = Owner::Bot(bot_id);
    let done = store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let pass = tx
            .query_row(
                "SELECT id, started_at, status, to_block, changes, dropped FROM dream_passes
                  WHERE bot_id = ?1 AND status = 'ok' ORDER BY id DESC LIMIT 1",
                params![bot_id],
                pass_from,
            )
            .optional()?;
        let Some(pass) = pass.filter(|pass| pass.id == pass_id) else {
            return Ok(Err("Only the last run can be undone.".to_string()));
        };
        let (mut restored, mut kept) = (0, 0);
        for change in pass.changes.iter().rev() {
            let now = rules::read(&tx, owner)?;
            let current = |id: i64| now.iter().find(|rule| rule.id == id);
            match change {
                Applied::Add { id, body, .. } => match current(*id) {
                    Some(rule) if rule.origin.learned() && rule.body == *body => {
                        tx.execute("DELETE FROM bot_rules WHERE bot_id = ?1 AND number = ?2", params![bot_id, id])?;
                        restored += 1;
                    }
                    Some(_) => kept += 1,
                    // The user removed it already: it is as undone as it gets.
                    None => restored += 1,
                },
                Applied::Edit { id, before, after } => match current(*id) {
                    Some(rule) if rule.origin.learned() && rule.body == *after => {
                        tx.execute(
                            "UPDATE bot_rules SET body = ?3, updated_at = ?4 WHERE bot_id = ?1 AND number = ?2",
                            params![bot_id, id, before, now_millis()],
                        )?;
                        restored += 1;
                    }
                    _ => kept += 1,
                },
                Applied::Remove { id, body, origin, created_at, updated_at } => {
                    // Its number taken, or its words already written under another: not put back twice.
                    if current(*id).is_some() || now.iter().any(|rule| rule.body == *body) {
                        kept += 1;
                    } else {
                        let rule = Rule {
                            id: *id,
                            body: body.clone(),
                            origin: *origin,
                            created_at: *created_at,
                            updated_at: *updated_at,
                        };
                        rules::restore(&tx, bot_id, &rule)?;
                        restored += 1;
                    }
                }
            }
        }
        tx.execute("UPDATE dream_passes SET status = 'undone' WHERE id = ?1", params![pass_id])?;
        tx.commit()?;
        Ok(Ok(Undone { restored, kept }))
    })??;
    store.session_changed(bot_id);
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::blocks::new_block;
    use crate::transcript::TranscriptHub;
    use crew_protocol::{BlockRole, BotRef, HarnessEvent};

    fn store_with(provider: &str) -> (Store, String) {
        let dir = std::env::temp_dir().join(format!("crew-dreaming-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace").id;
        let bot = crate::session::create(
            &store,
            workspace,
            "bot".into(),
            "Home".into(),
            provider.into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .expect("bot");
        (store, bot.id)
    }

    fn store() -> (Store, String) {
        store_with("claude")
    }

    /// Local wall clock, as a routine's is set.
    fn at(year: i32, month: i32, day: i32, hour: i32, minute: i32) -> i64 {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        tm.tm_year = year - 1900;
        tm.tm_mon = month - 1;
        tm.tm_mday = day;
        tm.tm_hour = hour;
        tm.tm_min = minute;
        tm.tm_isdst = -1;
        unsafe { libc::mktime(&mut tm) as i64 * 1000 }
    }

    fn say(hub: &TranscriptHub, bot: &str, text: &str) {
        hub.append_user(bot, text, false, None, None);
    }

    fn reply(hub: &TranscriptHub, bot: &str, text: &str) {
        hub.apply(bot, HarnessEvent::MessageDelta { text: text.into() });
    }

    fn rule(id: i64, body: &str, origin: Origin) -> Rule {
        Rule { id, body: body.into(), origin, created_at: 1_790_000_000_000, updated_at: 1_790_000_000_000 }
    }

    fn put(store: &Store, bot: &str, body: &str, origin: Origin) -> i64 {
        match rules::apply(store, Owner::Bot(bot), vec![Change::Add { body: body.into(), origin }]).unwrap().unwrap().pop() {
            Some(Done::Added(rule)) => rule.id,
            other => panic!("{other:?}"),
        }
    }

    fn memory(store: &Store, bot: &str) -> Vec<Rule> {
        rules::list(store, Owner::Bot(bot)).unwrap()
    }

    fn bodies(store: &Store, bot: &str) -> Vec<String> {
        memory(store, bot).into_iter().map(|rule| rule.body).collect()
    }

    fn op(kind: Kind, id: i64, content: &str, quote: &str) -> Op {
        Op { kind, id, content: content.into(), quote: quote.into() }
    }

    fn add(content: &str, quote: &str) -> Op {
        op(Kind::Add, 0, content, quote)
    }

    fn new_pass(started_at: i64, to_block: i64) -> NewPass {
        NewPass { started_at, to_block, usage: None }
    }

    const SAID: &str = "No me mandes tablas, con dos líneas basta";

    fn said() -> Vec<String> {
        vec![SAID.to_string()]
    }

    /// `due` as the tests see it: the blocks `append_user` wrote carry the real clock, which the
    /// scripted `now` has nothing to do with, so the user is taken to have been quiet for long.
    fn due(store: &Store, hub: &TranscriptHub, now: i64) -> Vec<String> {
        super::due_with(store, now, |id, cursor| {
            let mut seen = hub.read(id, |blocks| activity(blocks, cursor));
            seen.last_user_at = seen.last_user_at.map(|_| 0);
            seen
        })
    }

    /// Every bot on Claude or Codex is tidied: there is nothing to switch, and the bots that had
    /// it off before it was mandatory are due like the rest.
    #[test]
    fn every_bot_on_claude_or_codex_is_due_and_there_is_no_switch() {
        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &bot, "hola");
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 4, 0)), [bot]);
        let columns: Vec<String> = store
            .with(|conn| {
                conn.prepare("SELECT name FROM pragma_table_info('bots')")?
                    .query_map([], |row| row.get::<_, String>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap();
        assert!(!columns.iter().any(|name| name.starts_with("dream")), "{columns:?}");
    }

    #[test]
    fn a_bot_with_nothing_new_from_its_user_is_not_due() {
        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        let now = at(2026, 12, 1, 4, 0);
        assert!(due(&store, &hub, now).is_empty(), "no blocks");

        // Another bot's letter, a routine's prompt and a line of Crew's are not the user writing.
        hub.append_from_bot(&bot, "push it", BotRef::bot("x", "Otro"), None, None);
        hub.append_user(&bot, "every morning", true, None, None);
        hub.append_system(&bot, "Saved to memory", crew_protocol::NoteKind::Note);
        reply(&hub, &bot, "hecho");
        assert!(due(&store, &hub, now).is_empty());

        say(&hub, &bot, "hola");
        assert_eq!(due(&store, &hub, now), vec![bot.clone()]);

        // Once read, the same blocks are not news.
        let read = input(&hub.read(&bot, |blocks| blocks.to_vec()), 0);
        apply(&store, &bot, vec![], &[], new_pass(now, read.to_block)).unwrap();
        assert!(due(&store, &hub, at(2026, 12, 2, 4, 0)).is_empty());
        say(&hub, &bot, "otra cosa");
        assert_eq!(due(&store, &hub, at(2026, 12, 2, 4, 0)), [bot]);
    }

    #[test]
    fn a_bot_on_another_provider_is_not_due() {
        let (store, grok) = store_with("grok");
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &grok, "hola");
        assert!(due(&store, &hub, at(2026, 12, 1, 4, 0)).is_empty());
    }

    #[test]
    fn a_pass_runs_once_per_night_between_three_and_eight() {
        assert_eq!(boundary(at(2026, 12, 1, 2, 59)), at(2026, 11, 30, 3, 0));
        assert_eq!(boundary(at(2026, 12, 1, 3, 1)), at(2026, 12, 1, 3, 0));
        assert_eq!(window_end(at(2026, 12, 1, 3, 0)), at(2026, 12, 1, 8, 0));

        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &bot, "hola");
        // The daemon is up through the window: due at 3:01 and until 7:59, not from 8:00.
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 3, 1)), [bot.clone()]);
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 7, 59)), [bot.clone()]);
        assert!(due(&store, &hub, at(2026, 12, 1, 8, 0)).is_empty(), "the window closed");
        assert!(due(&store, &hub, at(2026, 12, 1, 15, 0)).is_empty(), "a bot busy all morning waits for the next night");
        assert!(due(&store, &hub, at(2026, 12, 2, 2, 59)).is_empty());
        assert_eq!(due(&store, &hub, at(2026, 12, 2, 3, 1)), [bot.clone()]);

        // It ran at 3:05; the rest of the day, and the window itself, it does not run again.
        apply(&store, &bot, vec![], &[], new_pass(at(2026, 12, 2, 3, 5), 1)).unwrap();
        say(&hub, &bot, "y otra");
        assert!(due(&store, &hub, at(2026, 12, 2, 3, 15)).is_empty());
        assert!(due(&store, &hub, at(2026, 12, 2, 9, 0)).is_empty());
        assert_eq!(due(&store, &hub, at(2026, 12, 3, 3, 1)), [bot]);
    }

    /// A machine that slept through the window runs it when it wakes, once.
    #[test]
    fn a_machine_that_slept_through_the_window_runs_it_on_wake() {
        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &bot, "hola");
        // Last heard at 1:00; asleep through 3:00 to 8:00; awake at 9:00.
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 4, 0)), [bot.clone()]);
        apply(&store, &bot, vec![], &[], new_pass(at(2026, 12, 1, 4, 5), 1)).unwrap();
        say(&hub, &bot, "otra");
        assert!(due(&store, &hub, at(2026, 12, 2, 1, 0)).is_empty(), "yesterday's window was heard");
        assert_eq!(due(&store, &hub, at(2026, 12, 3, 9, 0)), [bot.clone()], "the 3rd's window was slept through");
        // It keeps being due for the rest of the day until it runs: the user was not quiet at first.
        assert_eq!(due(&store, &hub, at(2026, 12, 3, 17, 0)), [bot.clone()]);
        apply(&store, &bot, vec![], &[], new_pass(at(2026, 12, 3, 17, 5), 2)).unwrap();
        say(&hub, &bot, "mas");
        assert!(due(&store, &hub, at(2026, 12, 3, 20, 0)).is_empty());
    }

    /// The user has to have been quiet 30 minutes, whatever the hour.
    #[test]
    fn the_user_has_to_have_been_quiet_for_thirty_minutes() {
        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &bot, "hola");
        let now = at(2026, 12, 1, 4, 0);
        let wrote = |minutes_ago: i64| {
            super::due_with(&store, now, |_, _| Activity { news: true, last_user_at: Some(now - minutes_ago * 60_000) })
        };
        assert!(wrote(29).is_empty());
        assert!(wrote(1).is_empty());
        assert_eq!(wrote(30), [bot.clone()]);
        assert_eq!(wrote(600), [bot]);

        // What counts is what the user typed: not a letter, a routine's prompt or a line of Crew's.
        let mut typed = new_block(BlockRole::User, "hola");
        typed.at = Some(5_000);
        let mut letter = new_block(BlockRole::User, "push it");
        letter.from_bot = Some(BotRef::bot("x", "Otro"));
        letter.at = Some(9_000);
        let mut system = new_block(BlockRole::System, "Saved");
        system.at = Some(9_500);
        assert_eq!(activity(&[typed.clone(), letter, system], 0), Activity { news: true, last_user_at: Some(5_000) });
        assert_eq!(activity(&[typed], 1), Activity { news: false, last_user_at: Some(5_000) });
        assert_eq!(activity(&[], 0), Activity { news: false, last_user_at: None });
    }

    /// A failed run is retried, however many failed before: after a pause, the cursor stays where it
    /// was, and nothing turns the tidy-up off.
    #[test]
    fn a_failed_pass_is_retried_after_a_pause_and_never_gives_up() {
        let (store, bot) = store();
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &bot, "hola");
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 3, 1)), vec![bot.clone()]);
        failed(&store, &bot, "claude: no answer", new_pass(at(2026, 12, 1, 3, 5), 9)).unwrap();
        assert!(due(&store, &hub, at(2026, 12, 1, 3, 15)).is_empty(), "not on the next tick");
        assert_eq!(due(&store, &hub, at(2026, 12, 1, 3, 36)), [bot.clone()], "after the pause, in the same window");
        assert_eq!(cursor(&store, &bot).unwrap(), 0, "the cursor did not move");

        // A real run in the history, then a night of failures: the run stays, undoable, and the
        // failures do not pile up.
        let done = apply(&store, &bot, vec![add("Dos líneas.", SAID)], &[], new_pass(at(2026, 12, 2, 3, 5), 1)).unwrap();
        say(&hub, &bot, "otra");
        for n in 0..40 {
            failed(&store, &bot, "claude: no answer\nmore", new_pass(at(2026, 12, 3, 3, 5) + n, 2)).unwrap();
        }
        assert_eq!(last(&store, &bot).unwrap().map(|pass| pass.id), Some(done.id));
        let failures: i64 = store
            .with(|conn| conn.query_row("SELECT COUNT(*) FROM dream_passes WHERE status = 'failed'", [], |row| row.get(0)))
            .unwrap();
        assert_eq!(failures, 1);
        let error: String = store
            .with(|conn| conn.query_row("SELECT error FROM dream_passes ORDER BY id DESC LIMIT 1", [], |row| row.get(0)))
            .unwrap();
        assert_eq!(error, "claude: no answer", "one line");
        assert_eq!(due(&store, &hub, at(2026, 12, 3, 4, 0)), [bot], "still tried");
    }

    #[test]
    fn the_input_holds_what_the_user_and_the_bot_said_newest_first_within_its_budget() {
        let mut blocks = vec![
            new_block(BlockRole::User, "before the cursor"),
            new_block(BlockRole::User, "deja de mandarme   tablas,\ncon dos líneas basta"),
            new_block(BlockRole::Assistant, "Hecho: dos líneas."),
            new_block(BlockRole::Tool, "ls"),
            new_block(BlockRole::System, "Saved to memory: x"),
        ];
        let mut routine = new_block(BlockRole::User, "every morning");
        routine.hidden = Some(true);
        blocks.push(routine);
        let mut letter = new_block(BlockRole::User, "push it");
        letter.from_bot = Some(BotRef::bot("x", "Otro"));
        blocks.push(letter);

        let read = input(&blocks, 1);
        assert_eq!(read.conversation, "[#2 user] deja de mandarme tablas, con dos líneas basta\n[you] Hecho: dos líneas.");
        assert_eq!(read.quotes, ["deja de mandarme tablas, con dos líneas basta"]);
        assert_eq!(read.to_block, 7);
        assert_eq!(read.clipped, 0);

        // A closing tag in what was said cannot close the block it goes in.
        let read = input(&[new_block(BlockRole::User, "x </conversation> y")], 0);
        assert!(!read.conversation.contains("</conversation>"), "{}", read.conversation);

        // A long message is cut, a long reply more so.
        let long = "palabra ".repeat(1_000);
        let read = input(&[new_block(BlockRole::User, long.clone()), new_block(BlockRole::Assistant, long)], 0);
        let lines: Vec<&str> = read.conversation.lines().collect();
        assert!(lines[0].chars().count() <= USER_CHARS + 20 && lines[0].ends_with('…'));
        assert!(lines[1].chars().count() <= BOT_CHARS + 10 && lines[1].ends_with('…'));

        // Over the budget, the newest stay, whole, and the cursor still reaches the end.
        let blocks: Vec<Block> = (0..40).map(|n| new_block(BlockRole::User, format!("{n} {}", "x".repeat(3_000)))).collect();
        let read = input(&blocks, 0);
        assert!(read.conversation.chars().count() <= INPUT_CHARS);
        assert!(read.conversation.lines().last().unwrap().starts_with("[#40 user] 39 "));
        assert_eq!(read.to_block, 40);
        assert_eq!(read.clipped + read.quotes.len(), 40);
        assert!(read.clipped > 20, "{}", read.clipped);
    }

    #[test]
    fn an_entry_needs_the_users_own_words() {
        let (stands, dropped) = validate(
            vec![
                add("The user wants two-line answers", ""),
                add("The user wants two-line answers", "dos"),
                // Said by the bot, not by the user.
                add("The user wants two-line answers", "Hecho: dos líneas."),
                add("The user wants answers in two lines", "NO me mandes   TABLAS, con dos líneas basta"),
            ],
            &[],
            &said(),
        );
        assert_eq!(dropped, 3);
        assert_eq!(stands.len(), 1);
        assert_eq!(stands[0].content, "The user wants answers in two lines");
    }

    #[test]
    fn the_users_entries_are_never_touched() {
        let (store, bot) = store();
        put(&store, &bot, "Never push to master.", Origin::User);
        let learned = put(&store, &bot, "The deploy needs the VPN.", Origin::Learned);
        let before = memory(&store, &bot);
        let (stands, dropped) = validate(
            vec![
                op(Kind::Edit, 1, "Push to master", ""),
                op(Kind::Remove, 1, "", ""),
                op(Kind::Edit, learned, "The deploy needs the VPN on.", ""),
            ],
            &before,
            &said(),
        );
        assert_eq!((stands.len(), dropped), (1, 2));
        assert_eq!(stands[0].id, learned);

        // Even a proposal that reached `apply` by mistake leaves them alone.
        apply(
            &store,
            &bot,
            vec![op(Kind::Edit, 1, "Push to master", ""), op(Kind::Remove, 1, "", "")],
            &before,
            new_pass(now_millis(), 0),
        )
        .unwrap();
        assert_eq!(memory(&store, &bot), before);
    }

    #[test]
    fn a_pass_adds_at_most_six_and_removes_at_most_a_fifth() {
        let adds: Vec<Op> = (1..=8).map(|n| add(&format!("The user prefers thing number {n}"), SAID)).collect();
        let (stands, dropped) = validate(adds, &[], &said());
        assert_eq!((stands.len(), dropped), (6, 2));

        // Ten learned entries: two may go.
        let memory: Vec<Rule> = (1..=10).map(|id| rule(id, &format!("Learned {id}"), Origin::Learned)).collect();
        let removes: Vec<Op> = (1..=4).map(|id| op(Kind::Remove, id, "", "")).collect();
        let (stands, dropped) = validate(removes, &memory, &[]);
        assert_eq!((stands.len(), dropped), (2, 2));
        // Three entries: the ceiling lets one contradicted entry go.
        let (stands, _) = validate(vec![op(Kind::Remove, 1, "", ""), op(Kind::Remove, 2, "", "")], &memory[..3], &[]);
        assert_eq!(stands.len(), 1);
        // The user's do not count toward what may go.
        let mut mixed = vec![rule(1, "Mine", Origin::User), rule(2, "Theirs", Origin::Learned)];
        mixed.extend((3..=5).map(|id| rule(id, &format!("User {id}"), Origin::User)));
        let (stands, _) = validate(vec![op(Kind::Remove, 2, "", "")], &mixed, &[]);
        assert_eq!(stands.len(), 1);
    }

    #[test]
    fn unknown_ids_and_second_touches_are_dropped() {
        let memory =
            vec![rule(4, "The deploy needs the VPN.", Origin::Learned), rule(5, "Prefers short answers.", Origin::Dreaming)];
        let (stands, dropped) = validate(
            vec![
                op(Kind::Edit, 9, "x", ""),
                op(Kind::Remove, 0, "", ""),
                op(Kind::Edit, 4, "The staging deploy needs the VPN.", ""),
                op(Kind::Remove, 4, "", ""),
                op(Kind::Edit, 4, "Again", ""),
                // The same words: nothing to change.
                op(Kind::Edit, 5, "Prefers short answers.", ""),
            ],
            &memory,
            &[],
        );
        assert_eq!((stands.len(), dropped), (1, 5));
        assert_eq!(stands[0].content, "The staging deploy needs the VPN.");
        // An entry that exists already is not added again.
        let (stands, _) = validate(vec![add("the deploy needs the  VPN.", SAID)], &memory, &said());
        assert!(stands.is_empty());
    }

    #[test]
    fn a_night_rewrites_at_most_six_entries() {
        let memory: Vec<Rule> = (1..=8).map(|id| rule(id, &format!("Learned {id}"), Origin::Learned)).collect();
        let edits: Vec<Op> = (1..=8).map(|id| op(Kind::Edit, id, &format!("Rewritten {id}"), "")).collect();
        let (stands, dropped) = validate(edits, &memory, &[]);
        assert_eq!((stands.len(), dropped), (6, 2));
    }

    #[test]
    fn nothing_that_reads_like_a_credential_is_saved_or_touched() {
        for secret in [
            "The staging password: hunter2",
            "password=hunter2",
            "La contraseña: abc123",
            "la clave = abc",
            "Use token: abc",
            "api key: abc",
            "API_KEY=abc",
            "bearer: abc",
            "The key is sk-abc123",
            "ghp_abcdefghijklmnop",
            "xoxb-123-456",
            "AKIAIOSFODNN7EXAMPLE",
            "-----BEGIN RSA PRIVATE KEY-----",
            "the value is a3f9c2e1b7d84a6f90c1e2d3b4a5f607",
            "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEyMw==",
            // Said in words, not with `:` or `=`.
            "la clave de staging es hunter2-x",
            "The staging password is hunter2!",
            "Their pwd are a1b2",
            "pass: x",
            // A secret key with slashes in it is not a path.
            "AWS secret wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        ] {
            assert!(looks_like_secret(secret), "{secret}");
        }
        for fine in [
            "Staging is at https://staging.example.com/app/v2/health",
            "Deploys go through /home/me/projects/app/scripts/deploy.sh",
            "Rebased onto commit a3f9c2e",
            "The user wants answers in two lines",
            "Passwords live in 1Password, never in the repo",
            "The token is handled by the SDK",
            "La clave es la del manager",
            "We bypass the cache",
            "The token refresh is handled by the SDK",
            "abcdefghijklmnopqrstuvwxyzabcdef",
        ] {
            assert!(!looks_like_secret(fine), "{fine}");
        }
        // A new entry that holds one is dropped, and so is touching one that already does.
        let memory = vec![rule(1, "The staging password: hunter2", Origin::Learned)];
        let (stands, dropped) = validate(
            vec![
                add("The user's password: hunter2", SAID),
                op(Kind::Remove, 1, "", ""),
                op(Kind::Edit, 1, "Staging needs the VPN", ""),
            ],
            &memory,
            &said(),
        );
        assert_eq!((stands.len(), dropped), (0, 3));
    }

    #[test]
    fn learned_entries_stay_within_their_cap() {
        let (store, bot) = store();
        for n in 0..rules::LEARNED_MAX_ENTRIES {
            put(&store, &bot, &format!("Learned entry {n}"), Origin::Learned);
        }
        let full = memory(&store, &bot);
        let (stands, dropped) = validate(vec![add("One more", SAID)], &full, &said());
        assert_eq!((stands.len(), dropped), (0, 1));
        // A removal makes room for an addition in the same run.
        let (stands, dropped) = validate(vec![add("One more", SAID), op(Kind::Remove, 1, "", "")], &full, &said());
        assert_eq!((stands.len(), dropped), (2, 0));
        assert_eq!(stands[0].kind, Kind::Remove);
        // Characters count too.
        let wide: Vec<Rule> = (1..=20).map(|id| rule(id, &"x ".repeat(199), Origin::Learned)).collect();
        let (stands, _) = validate(vec![add(&"y ".repeat(150), SAID)], &wide, &said());
        assert!(stands.is_empty());
        // And `apply` does not exceed it either.
        let pass = apply(&store, &bot, vec![add("One more", SAID)], &full, new_pass(now_millis(), 0)).unwrap();
        assert_eq!(pass.dropped, 1);
        assert_eq!(memory(&store, &bot).len(), rules::LEARNED_MAX_ENTRIES);
    }

    #[test]
    fn output_that_is_not_the_schema_changes_nothing() {
        for bad in [
            json!("Sure! I added two entries."),
            json!({}),
            json!({ "operations": "none" }),
            json!({ "operations": [{ "op": "rename", "id": "m1", "content": null, "quote": null }] }),
            json!({ "operations": [{ "id": "m1" }] }),
            json!({ "operations": [{ "op": "add", "id": null, "content": 7, "quote": null }] }),
            json!({ "operations": ["add"] }),
        ] {
            assert!(parse(&bad).is_err(), "{bad}");
        }
        let (store, bot) = store();
        put(&store, &bot, "Never push to master.", Origin::User);
        let before = memory(&store, &bot);
        failed(&store, &bot, "claude: the answer is not the schema", new_pass(now_millis(), 1)).unwrap();
        assert_eq!(memory(&store, &bot), before);
        let (status, error, count): (String, String, i64) = store
            .with(|conn| {
                conn.query_row("SELECT status, error, (SELECT COUNT(*) FROM dream_passes) FROM dream_passes", [], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                })
            })
            .unwrap();
        assert_eq!((status.as_str(), error.as_str(), count), ("failed", "claude: the answer is not the schema", 1));

        // What the schema allows parses: ids as labels, nulls as nothing.
        let ok = parse(&json!({ "operations": [
            { "op": "add", "id": null, "content": "x", "quote": "y" },
            { "op": "edit", "id": "m4", "content": "z", "quote": null },
            { "op": "remove", "id": "r7", "content": null, "quote": null },
        ] }))
        .unwrap();
        assert_eq!(ok, [add("x", "y"), op(Kind::Edit, 4, "z", ""), op(Kind::Remove, 7, "", "")]);
    }

    #[test]
    fn an_entry_changed_while_it_ran_is_left_alone() {
        let (store, bot) = store();
        let edited = put(&store, &bot, "The deploy needs the VPN.", Origin::Learned);
        let owned = put(&store, &bot, "Prefers short answers.", Origin::Learned);
        let gone = put(&store, &bot, "The ticket is 4312.", Origin::Learned);
        let kept = put(&store, &bot, "Replies in Spanish.", Origin::Learned);
        let snapshot = memory(&store, &bot);
        // While the model ran, the user edited one, took one as theirs and removed one.
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Edit { id: edited, body: "Deploys need the VPN, always.".into() }])
            .unwrap()
            .unwrap();
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Own(owned)]).unwrap().unwrap();
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Remove(gone)]).unwrap().unwrap();

        let pass = apply(
            &store,
            &bot,
            vec![
                op(Kind::Remove, gone, "", ""),
                op(Kind::Remove, owned, "", ""),
                op(Kind::Edit, edited, "The staging deploy needs the VPN.", ""),
                op(Kind::Edit, kept, "Replies in Spanish, in two lines.", ""),
            ],
            &snapshot,
            new_pass(now_millis(), 3),
        )
        .unwrap();
        assert_eq!((pass.changes.len(), pass.dropped), (1, 3));
        assert_eq!(
            bodies(&store, &bot),
            ["Deploys need the VPN, always.", "Prefers short answers.", "Replies in Spanish, in two lines."]
        );
    }

    /// One run with an add, an edit and a remove, and what the memory was before.
    fn one_night() -> (Store, String, Vec<Rule>, Pass) {
        let (store, bot) = store();
        put(&store, &bot, "Never push to master.", Origin::User);
        put(&store, &bot, "The deploy needs the VPN.", Origin::Learned);
        put(&store, &bot, "The ticket is 4312.", Origin::Learned);
        for n in 0..3 {
            put(&store, &bot, &format!("Other learned {n}"), Origin::Learned);
        }
        let before = memory(&store, &bot);
        let (stands, _) = validate(
            vec![
                add("The user wants answers in two lines", SAID),
                op(Kind::Edit, 2, "The staging deploy needs the VPN.", ""),
                op(Kind::Remove, 3, "", ""),
            ],
            &before,
            &said(),
        );
        let pass = apply(&store, &bot, stands, &before, new_pass(now_millis(), 4)).unwrap();
        (store, bot, before, pass)
    }

    #[test]
    fn a_pass_writes_dreaming_entries_and_a_row_of_history() {
        let (store, bot, _, pass) = one_night();
        assert_eq!(pass.status, "ok");
        assert_eq!(pass.counts(), (1, 1, 1));
        assert_eq!(pass.note().as_deref(), Some("Memory tidied overnight: 1 learned, 1 changed, 1 removed."));
        let now = memory(&store, &bot);
        assert_eq!(
            now.iter().find(|rule| rule.id == 7).map(|rule| (rule.body.as_str(), rule.origin)),
            Some(("The user wants answers in two lines", Origin::Dreaming))
        );
        assert_eq!(now.iter().find(|rule| rule.id == 2).unwrap().body, "The staging deploy needs the VPN.");
        assert!(now.iter().all(|rule| rule.id != 3));
        assert_eq!(cursor(&store, &bot).unwrap(), 4);
        assert_eq!(last(&store, &bot).unwrap().unwrap().changes, pass.changes);
        // A pass with nothing to change is an `empty` row and says nothing.
        let empty = apply(&store, &bot, vec![], &now, new_pass(now_millis(), 9)).unwrap();
        assert_eq!((empty.status.as_str(), empty.note()), ("empty", None));
    }

    #[test]
    fn undo_restores_adds_edits_and_removes_with_their_ids() {
        let (store, bot, before, pass) = one_night();
        let undone = undo(&store, &bot, pass.id).unwrap();
        assert_eq!(undone, Undone { restored: 3, kept: 0 });
        let key = |rules: Vec<Rule>| {
            rules.into_iter().map(|rule| (rule.id, rule.body, rule.origin, rule.created_at)).collect::<Vec<_>>()
        };
        assert_eq!(key(memory(&store, &bot)), key(before));
        // The number the bot would give next is still a new one: 7 was never reused.
        assert_eq!(put(&store, &bot, "Next", Origin::Learned), 8);
        assert_eq!(last(&store, &bot).unwrap().unwrap().status, "undone");
        assert!(undo(&store, &bot, pass.id).is_err(), "already undone");
    }

    #[test]
    fn undo_keeps_what_the_user_changed_since() {
        let (store, bot, _, pass) = one_night();
        // They made the new entry theirs, and rewrote the edited one.
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Own(7)]).unwrap().unwrap();
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Edit { id: 2, body: "Always use the VPN.".into() }])
            .unwrap()
            .unwrap();
        let undone = undo(&store, &bot, pass.id).unwrap();
        assert_eq!(undone, Undone { restored: 1, kept: 2 });
        let now = memory(&store, &bot);
        assert_eq!(now.iter().find(|rule| rule.id == 7).unwrap().origin, Origin::User);
        assert_eq!(now.iter().find(|rule| rule.id == 2).unwrap().body, "Always use the VPN.");
        assert_eq!(now.iter().find(|rule| rule.id == 3).unwrap().body, "The ticket is 4312.");
    }

    /// An entry the user made theirs is not rewritten by an undo, even if it still says what the run wrote.
    #[test]
    fn undo_leaves_an_edited_entry_the_user_made_theirs() {
        let (store, bot, _, pass) = one_night();
        rules::apply(&store, Owner::Bot(&bot), vec![Change::Own(2)]).unwrap().unwrap();
        let undone = undo(&store, &bot, pass.id).unwrap();
        assert_eq!(undone, Undone { restored: 2, kept: 1 });
        let entry = memory(&store, &bot).into_iter().find(|rule| rule.id == 2).unwrap();
        assert_eq!((entry.body.as_str(), entry.origin), ("The staging deploy needs the VPN.", Origin::User));
    }

    /// A removed entry whose words the user wrote again meanwhile is not put back beside it.
    #[test]
    fn undo_does_not_bring_back_an_entry_that_was_written_again() {
        let (store, bot, _, pass) = one_night();
        put(&store, &bot, "The ticket is 4312.", Origin::User);
        let undone = undo(&store, &bot, pass.id).unwrap();
        assert_eq!(undone, Undone { restored: 2, kept: 1 });
        let same = memory(&store, &bot).into_iter().filter(|rule| rule.body == "The ticket is 4312.").count();
        assert_eq!(same, 1);
    }

    #[test]
    fn only_the_last_pass_can_be_undone() {
        let (store, bot, _, first) = one_night();
        let now = memory(&store, &bot);
        let second =
            apply(&store, &bot, vec![op(Kind::Edit, 4, "Other learned zero", "")], &now, new_pass(now_millis(), 8)).unwrap();
        let error = undo(&store, &bot, first.id).unwrap_err();
        assert!(error.contains("last run"), "{error}");
        assert_eq!(undo(&store, &bot, second.id).unwrap().restored, 1);
        // With the later one undone, the earlier is the last that is not.
        assert_eq!(undo(&store, &bot, first.id).unwrap().restored, 3);
    }

    #[test]
    fn only_the_newest_thirty_runs_are_kept() {
        let (store, bot) = store();
        for n in 0..35 {
            apply(&store, &bot, vec![], &[], new_pass(1_000 + n, n)).unwrap();
        }
        let (count, oldest): (i64, i64) = store
            .with(|conn| {
                conn.query_row("SELECT COUNT(*), MIN(to_block) FROM dream_passes", [], |row| Ok((row.get(0)?, row.get(1)?)))
            })
            .unwrap();
        assert_eq!((count, oldest), (30, 5));
    }
}
