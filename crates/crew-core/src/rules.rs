//! A bot's rules: the decisions the user gave it about how to work ("Never
//! push to master", "Run the tests before pushing"), shown to it at the top of
//! every turn.
//!
//! They replace the notes, one text split by `§` that the bot could not
//! address: a patch replaced the whole entry that held a phrase, a remove
//! matched by substring, and the bot kept ids, prices and pending work there.
//! A rule is a row with an id the bot edits or removes it by (`r3`, numbered
//! within the bot and never given twice).
//!
//! They are now the bot's one memory: a list where each entry says who wrote
//! it. An entry of the user's is a decision they gave the bot (or told it to
//! remember) and has no cap; a learned one is what the bot (or the dreaming)
//! noticed, it yields to the user's, and the learned hold [`LEARNED_MAX_ENTRIES`]
//! entries or [`LEARNED_MAX_CHARS`] characters between them. The label is
//! `m3`; `r3`, what an entry was called before, still finds it.
//!
//! The description is who the bot is and what it does.
//!
//! A workspace has rules too (`w3`), the user's decisions for every session
//! and bot that works in it, written only by the user. They hold as many as
//! the user wants.

use crew_protocol::{Block, BlockRole};
use rusqlite::{params, Connection};

use crate::store::{now_millis, Store};

/// v51: the rules lose their cap (v43 gave each bot one), and a workspace
/// gets a description and rules of its own. The column goes only where v43
/// added it.
pub(crate) fn migrate_v51(conn: &Connection) -> rusqlite::Result<()> {
    if crate::store::has_column(conn, "bots", "rules_cap")? {
        conn.execute_batch("ALTER TABLE bots DROP COLUMN rules_cap;")?;
    }
    if !crate::store::has_column(conn, "workspaces", "description")? {
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN description TEXT NOT NULL DEFAULT '';")?;
    }
    if !crate::store::has_column(conn, "workspaces", "rules_made")? {
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN rules_made INTEGER NOT NULL DEFAULT 0;")?;
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace_rules (
           id           INTEGER PRIMARY KEY,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           number       INTEGER NOT NULL,
           body         TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           updated_at   INTEGER NOT NULL,
           UNIQUE (workspace_id, number)
         );",
    )
}

/// The notes the rules replace: v40 made the table, v41 reads it into rules
/// and drops it.
pub const MIGRATION_V40: &str = "
CREATE TABLE IF NOT EXISTS bot_notes (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
";

/// One row per rule. `number` is the rule's id within its bot (`m3`).
/// `source` says who wrote it (see [`Origin`]); `message_id` is from when a rule
/// cited the user's message, and nothing reads it now. The column's default,
/// `'bot'`, is never relied on: a write names its origin, and any value this
/// code does not know as learned reads as the user's, the safe side.
const RULES_TABLE: &str = "
CREATE TABLE IF NOT EXISTS bot_rules (
  id          INTEGER PRIMARY KEY,
  bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  number      INTEGER NOT NULL,
  body        TEXT NOT NULL,
  message_id  TEXT,
  source      TEXT NOT NULL DEFAULT 'bot',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (bot_id, number)
);
";

/// v41: the rules table, and on each bot how many rules it has had
/// (`rules_made`), so a number is never given twice even after the newest
/// rule is removed. Every bot's notes become its rules, an entry a rule,
/// numbered in order, and the notes go. An entry keeps its text and the time
/// the notes were last written. Notes of a session that is not a bot (none should exist) go with
/// the table.
pub(crate) fn migrate_v41(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(RULES_TABLE)?;
    if !crate::store::has_column(conn, "bots", "rules_made")? {
        conn.execute_batch("ALTER TABLE bots ADD COLUMN rules_made INTEGER NOT NULL DEFAULT 0;")?;
    }
    if crate::store::has_table(conn, "bot_notes")? {
        let notes: Vec<(String, String, i64)> = conn
            .prepare(
                "SELECT n.session_id, n.body, n.updated_at FROM bot_notes n
                  WHERE EXISTS (SELECT 1 FROM bots b WHERE b.id = n.session_id)",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (bot, body, at) in notes {
            for (index, entry) in split_notes(&body).into_iter().enumerate() {
                conn.execute(
                    "INSERT INTO bot_rules (bot_id, number, body, message_id, source, created_at, updated_at)
                     VALUES (?1, ?2, ?3, NULL, 'notes', ?4, ?4)",
                    params![bot, index as i64 + 1, tidy(&entry), at],
                )?;
            }
        }
    }
    conn.execute_batch(
        "DROP TABLE IF EXISTS bot_notes;
         UPDATE bots SET rules_made = (SELECT COALESCE(MAX(number), 0) FROM bot_rules WHERE bot_id = bots.id);",
    )
}

/// The notes' entries: separated by a line holding only `§`.
fn split_notes(body: &str) -> Vec<String> {
    body.lines()
        .collect::<Vec<_>>()
        .split(|line| line.trim() == "§")
        .map(|lines| lines.join("\n").trim().to_string())
        .filter(|entry| !entry.is_empty())
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rule {
    /// Its number within the bot: what [`label`] names it by.
    pub id: i64,
    pub body: String,
    pub origin: Origin,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Who wrote an entry. The workspace's are always the user's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Origin {
    User,
    /// The bot noticed it itself.
    Learned,
    /// The dreaming wrote it (it counts as learned).
    Dreaming,
}

impl Origin {
    /// How `source` holds it. Whatever is not `learned` or `dreaming` (`user`,
    /// the old `bot` and `notes`, a default) is the user's: a write that
    /// forgot its origin must not make an unprotected entry.
    pub fn from_source(source: &str) -> Self {
        match source {
            "learned" => Origin::Learned,
            "dreaming" => Origin::Dreaming,
            _ => Origin::User,
        }
    }

    pub fn source(self) -> &'static str {
        match self {
            Origin::User => "user",
            Origin::Learned => "learned",
            Origin::Dreaming => "dreaming",
        }
    }

    /// Not the user's: it counts against the cap and yields to theirs.
    pub fn learned(self) -> bool {
        self != Origin::User
    }
}

/// The learned entries hold this many, or [`LEARNED_MAX_CHARS`] characters
/// between them. The user's have no cap.
pub const LEARNED_MAX_ENTRIES: usize = 200;
pub const LEARNED_MAX_CHARS: usize = 8_000;

/// How many learned entries there are and how many characters they hold.
pub fn learned_usage(rules: &[Rule]) -> (usize, usize) {
    rules.iter().filter(|rule| rule.origin.learned()).fold((0, 0), |(n, chars), rule| (n + 1, chars + rule.body.chars().count()))
}

/// Whose rules: a bot's (`r3`) or a workspace's (`w3`), each numbered within
/// its owner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Owner<'a> {
    Bot(&'a str),
    Workspace(&'a str),
}

impl Owner<'_> {
    fn id(&self) -> &str {
        match self {
            Owner::Bot(id) | Owner::Workspace(id) => id,
        }
    }

    /// The rules' table, the column naming the owner, and the owner's table,
    /// which counts the rules it has had (`rules_made`).
    fn tables(&self) -> (&'static str, &'static str, &'static str) {
        match self {
            Owner::Bot(_) => ("bot_rules", "bot_id", "bots"),
            Owner::Workspace(_) => ("workspace_rules", "workspace_id", "workspaces"),
        }
    }

    fn prefix(&self) -> char {
        match self {
            Owner::Bot(_) => 'm',
            Owner::Workspace(_) => 'w',
        }
    }

    /// `m3` or `w3`: how a rule is named wherever it is shown or taken: the
    /// prompt, the tool, the CLI, the bot sheet, the workspace's settings.
    pub fn label(&self, id: i64) -> String {
        format!("{}{id}", self.prefix())
    }

    /// An id as it may be written: `m3`, `M3`, `3` or, for a bot, the `r3` an
    /// entry used to be called.
    pub fn parse(&self, text: &str) -> Option<i64> {
        let text = text.trim();
        let prefix = self.prefix();
        let digits = match self {
            Owner::Bot(_) => text.strip_prefix(['m', 'M', 'r', 'R']),
            Owner::Workspace(_) => text.strip_prefix([prefix, prefix.to_ascii_uppercase()]),
        }
        .unwrap_or(text);
        digits.parse().ok().filter(|id| *id > 0)
    }
}

/// `m3`: a bot's entry as it is named.
pub fn label(id: i64) -> String {
    Owner::Bot("").label(id)
}

/// A bot's entry id as the bot may write it: `m3`, `r3` or `3`.
pub fn parse_label(text: &str) -> Option<i64> {
    Owner::Bot("").parse(text)
}

/// The owner's rules, oldest first.
pub fn list(store: &Store, owner: Owner) -> Result<Vec<Rule>, String> {
    store.with(|conn| read(conn, owner))
}

pub(crate) fn read(conn: &Connection, owner: Owner) -> rusqlite::Result<Vec<Rule>> {
    let (table, column, _) = owner.tables();
    // A workspace's table has no `source`: its rules are the user's.
    let source = if matches!(owner, Owner::Bot(_)) { "source" } else { "'user'" };
    conn.prepare_cached(&format!(
        "SELECT number, body, {source}, created_at, updated_at FROM {table} WHERE {column} = ?1 ORDER BY number"
    ))?
    .query_map(params![owner.id()], |row| {
        Ok(Rule {
            id: row.get(0)?,
            body: row.get(1)?,
            origin: Origin::from_source(&row.get::<_, String>(2)?),
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
        })
    })?
    .collect()
}

/// A rule as it is stored: one line, its whitespace collapsed. A rule is a
/// sentence, and the prompt shows one per line.
pub fn tidy(body: &str) -> String {
    body.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What a write to the rules does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// A new entry, with who wrote it. A workspace's has no origin to keep.
    Add { body: String, origin: Origin },
    /// Its words change; who wrote it does not. The user's edit: held to no cap.
    Edit { id: i64, body: String },
    Remove(i64),
    /// What the bot does to an entry it believes is its own (learned): [`Change::Edit`] held to the
    /// learned cap, refused if the entry turned out to be the user's by the time it is written.
    EditLearned { id: i64, body: String },
    /// [`Change::Remove`] with the same check.
    RemoveLearned(i64),
    /// A learned entry becomes the user's. Only the window asks for it.
    Own(i64),
}

/// What a change did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Done {
    Added(Rule),
    /// The same body was already there: this rule.
    Repeated(Rule),
    /// The rule as it is now.
    Edited(Rule),
    /// The rule as it was.
    Removed(Rule),
    /// The entry as it is now the user's.
    Owned(Rule),
}

/// Why a write was refused, said so the bot can fix it in one more call.
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    /// Missing arguments.
    Asked(String),
    /// No rule has this id; `ids` are the ones there are.
    Unknown { id: i64, ids: Vec<i64> },
    /// The learned entries would pass their cap.
    Full { entries: usize, chars: usize },
    /// The bot tried to change an entry that is the user's (it became theirs after the bot read it).
    Mine(i64),
}

impl Refused {
    /// What the bot is told: one line.
    pub fn say(&self) -> String {
        match self {
            Refused::Asked(why) => why.clone(),
            Refused::Unknown { id, ids } if ids.is_empty() => format!("No entry {}: your memory is empty.", label(*id)),
            Refused::Unknown { id, ids } => format!(
                "No entry {}. Your entries are {}.",
                label(*id),
                ids.iter().map(|id| label(*id)).collect::<Vec<_>>().join(", ")
            ),
            Refused::Mine(id) => format!(
                "{} is the user's. Only they can change or remove it, and they have not written in this turn. Ask them, or add a learned entry beside it.",
                label(*id)
            ),
            Refused::Full { .. } => format!(
                "Your learned entries are full ({LEARNED_MAX_ENTRIES} entries or {} characters). Merge or remove some first.",
                thousands(LEARNED_MAX_CHARS)
            ),
        }
    }
}

/// `changes`, in order, under one hold of the connection and all or none: a
/// write that lands meanwhile (the bot sheet, a second tool call) cannot be
/// lost.
pub fn apply(store: &Store, owner: Owner, changes: Vec<Change>) -> Result<Result<Vec<Done>, Refused>, String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let mut done = Vec::new();
        for change in changes {
            match apply_one(&tx, owner, change)? {
                Ok(one) => done.push(one),
                // Dropped without a commit: nothing of the batch is kept.
                Err(refused) => return Ok(Err(refused)),
            }
        }
        tx.commit()?;
        Ok(Ok(done))
    })
}

pub(crate) fn apply_one(conn: &Connection, owner: Owner, change: Change) -> rusqlite::Result<Result<Done, Refused>> {
    let now = now_millis();
    let (table, column, counter) = owner.tables();
    let rules = read(conn, owner)?;
    let find = |id: i64| match rules.iter().find(|rule| rule.id == id) {
        Some(rule) => Ok(rule.clone()),
        None => Err(Refused::Unknown { id, ids: rules.iter().map(|rule| rule.id).collect() }),
    };
    // The learned entries, as they would be with `entries` more and `chars` more characters.
    let over = |entries: isize, chars: isize| {
        let (n, held) = learned_usage(&rules);
        let (n, held) = (n as isize + entries, held as isize + chars);
        // A write that does not grow what is already over is let through: it can shrink it.
        (entries > 0 || chars > 0) && (n > LEARNED_MAX_ENTRIES as isize || held > LEARNED_MAX_CHARS as isize)
    };
    let full = Refused::Full { entries: learned_usage(&rules).0, chars: learned_usage(&rules).1 };
    let source_of = |origin: Origin| match owner {
        Owner::Bot(_) => origin.source(),
        Owner::Workspace(_) => "user",
    };
    // What the bot does to a learned entry is checked here, in the transaction, against what is stored
    // now: the tool read the origin earlier, and the user may have taken the entry since.
    let by_bot = matches!(change, Change::EditLearned { .. } | Change::RemoveLearned(_));
    Ok(match change {
        Change::Add { body, origin } => {
            let body = tidy(&body);
            if body.is_empty() {
                return Ok(Err(Refused::Asked("content is required: the entry.".into())));
            }
            if let Some(same) = rules.iter().find(|rule| rule.body == body) {
                // The user saying what a learned entry already says makes it theirs.
                if same.origin.learned() && !origin.learned() {
                    conn.execute(
                        &format!("UPDATE {table} SET source = 'user', updated_at = ?3 WHERE {column} = ?1 AND number = ?2"),
                        params![owner.id(), same.id, now],
                    )?;
                    return Ok(Ok(Done::Owned(read(conn, owner)?.into_iter().find(|rule| rule.id == same.id).expect("just owned"))));
                }
                return Ok(Ok(Done::Repeated(same.clone())));
            }
            if origin.learned() && over(1, body.chars().count() as isize) {
                return Ok(Err(full));
            }
            // The next number this owner has never had.
            let id: i64 = conn.query_row(
                &format!("UPDATE {counter} SET rules_made = rules_made + 1 WHERE id = ?1 RETURNING rules_made"),
                params![owner.id()],
                |row| row.get(0),
            )?;
            match owner {
                Owner::Bot(_) => conn.execute(
                    "INSERT INTO bot_rules (bot_id, number, body, source, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                    params![owner.id(), id, body, source_of(origin), now],
                )?,
                Owner::Workspace(_) => conn.execute(
                    &format!("INSERT INTO {table} ({column}, number, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)"),
                    params![owner.id(), id, body, now],
                )?,
            };
            Ok(Done::Added(read(conn, owner)?.into_iter().find(|rule| rule.id == id).expect("just added")))
        }
        Change::Edit { id, body } | Change::EditLearned { id, body } => {
            let body = tidy(&body);
            if body.is_empty() {
                return Ok(Err(Refused::Asked("content is required: what the entry becomes. To drop it, remove it.".into())));
            }
            let old = match find(id) {
                Ok(rule) => rule,
                Err(refused) => return Ok(Err(refused)),
            };
            if by_bot && !old.origin.learned() {
                return Ok(Err(Refused::Mine(id)));
            }
            // Only the bot's own edit is held to the cap: the user's is theirs to make.
            if by_bot && over(0, body.chars().count() as isize - old.body.chars().count() as isize) {
                return Ok(Err(full));
            }
            conn.execute(
                &format!("UPDATE {table} SET body = ?3, updated_at = ?4 WHERE {column} = ?1 AND number = ?2"),
                params![owner.id(), id, body, now],
            )?;
            Ok(Done::Edited(read(conn, owner)?.into_iter().find(|rule| rule.id == id).expect("just edited")))
        }
        Change::Remove(id) | Change::RemoveLearned(id) => {
            let rule = match find(id) {
                Ok(rule) => rule,
                Err(refused) => return Ok(Err(refused)),
            };
            if by_bot && !rule.origin.learned() {
                return Ok(Err(Refused::Mine(id)));
            }
            conn.execute(&format!("DELETE FROM {table} WHERE {column} = ?1 AND number = ?2"), params![owner.id(), id])?;
            Ok(Done::Removed(rule))
        }
        Change::Own(id) => {
            if let Err(refused) = find(id) {
                return Ok(Err(refused));
            }
            if matches!(owner, Owner::Bot(_)) {
                conn.execute(
                    "UPDATE bot_rules SET source = 'user', updated_at = ?3 WHERE bot_id = ?1 AND number = ?2 AND source IN ('learned', 'dreaming')",
                    params![owner.id(), id, now],
                )?;
            }
            Ok(Done::Owned(read(conn, owner)?.into_iter().find(|rule| rule.id == id).expect("just owned")))
        }
    })
}

/// Puts an entry back as it was, with its number, text, origin and time: what
/// undoing a removal does. Numbers are never given twice, so the number is
/// free; the cap is not checked, since the entry was there before.
pub(crate) fn restore(conn: &Connection, bot_id: &str, rule: &Rule) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO bot_rules (bot_id, number, body, source, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![bot_id, rule.id, rule.body, rule.origin.source(), rule.created_at, rule.updated_at],
    )?;
    Ok(())
}

/// A message the user typed in this conversation, not a letter, a line of
/// Crew's or a routine's prompt: what the trail numbers.
pub fn typed_by_user(block: &Block) -> bool {
    block.role == BlockRole::User && block.from_bot.is_none() && block.hidden != Some(true)
}

/// The rules as the prompt shows them, one a line: `[r1] Never push to
/// master.` A rule is the user's text, so it cannot close the block it is in.
pub fn lines(owner: Owner, rules: &[Rule]) -> String {
    if rules.is_empty() {
        return "None yet.".into();
    }
    rules.iter().map(|rule| format!("[{}] {}", owner.label(rule.id), crate::prompts::tag::body(&tidy(&rule.body)))).collect::<Vec<_>>().join("\n")
}

/// A bot's memory as it is shown, one entry a line, each with who wrote it:
/// `m1 (user) Never push to master.` and `m4 (learned, 2026-11-12) The staging
/// deploy needs the VPN.`
pub fn memory_lines(rules: &[Rule]) -> String {
    if rules.is_empty() {
        return "None yet.".into();
    }
    rules.iter().map(memory_line).collect::<Vec<_>>().join("\n")
}

/// One entry as the memory shows it. The date is the day it was made. The text
/// is the user's or the bot's, so it cannot close the block it is in.
pub fn memory_line(rule: &Rule) -> String {
    let who = match rule.origin {
        Origin::User => "user".to_string(),
        Origin::Learned | Origin::Dreaming => {
            format!("learned, {}", crate::store::stamp(rule.created_at).split(' ').next().unwrap_or_default())
        }
    };
    format!("{} ({who}) {}", label(rule.id), crate::prompts::tag::body(&tidy(&rule.body)))
}

pub fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::blocks::new_block;

    fn store() -> (Store, String, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("crew-rules-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace").id;
        let bot = crate::session::create(
            &store,
            workspace,
            "bot".into(),
            "Home".into(),
            "claude".into(),
            "claude-opus-5-5".into(),
            String::new(),
            "ask".into(),
        )
        .expect("bot");
        (store, bot.id, dir)
    }

    fn add(body: &str) -> Change {
        Change::Add { body: body.into(), origin: Origin::User }
    }

    fn learn(body: &str) -> Change {
        Change::Add { body: body.into(), origin: Origin::Learned }
    }

    fn bodies(store: &Store, bot: &str) -> Vec<String> {
        list(store, Owner::Bot(bot)).unwrap().into_iter().map(|rule| rule.body).collect()
    }

    fn added(done: Result<Result<Vec<Done>, Refused>, String>) -> Rule {
        match done.unwrap().unwrap().pop() {
            Some(Done::Added(rule)) => rule,
            other => panic!("not added: {other:?}"),
        }
    }

    #[test]
    fn rules_are_kept_per_bot_and_go_with_it() {
        let (store, bot, _) = store();
        assert!(list(&store, Owner::Bot(&bot)).unwrap().is_empty());
        apply(&store, Owner::Bot(&bot), vec![add("Never push to master"), add("Run the tests\n  before pushing")]).unwrap().unwrap();
        assert_eq!(bodies(&store, &bot), ["Never push to master", "Run the tests before pushing"]);
        crate::session::delete(&store, bot.clone()).unwrap();
        let left: i64 = store.with(|conn| conn.query_row("SELECT COUNT(*) FROM bot_rules", [], |row| row.get(0))).unwrap();
        assert_eq!(left, 0);
    }

    /// An edit and a remove go by id and touch that one rule; a repeat is the
    /// rule already there.
    #[test]
    fn edits_and_removes_go_by_id() {
        let (store, bot, _) = store();
        let first = added(apply(&store, Owner::Bot(&bot), vec![add("Never push to master")]));
        let second = added(apply(&store, Owner::Bot(&bot), vec![add("Run the tests before pushing")]));
        let again = apply(&store, Owner::Bot(&bot), vec![add("Never push to master")]).unwrap().unwrap();
        assert!(matches!(&again[..], [Done::Repeated(rule)] if rule.id == first.id), "{again:?}");

        let edited = apply(&store, Owner::Bot(&bot), vec![Change::Edit { id: first.id, body: "Never push to main".into() }]);
        assert!(matches!(&edited.unwrap().unwrap()[..], [Done::Edited(rule)] if rule.body == "Never push to main"));
        assert_eq!(bodies(&store, &bot), ["Never push to main", "Run the tests before pushing"]);
        let kept = list(&store, Owner::Bot(&bot)).unwrap().remove(0);
        assert_eq!(kept.created_at, first.created_at);

        apply(&store, Owner::Bot(&bot), vec![Change::Remove(second.id)]).unwrap().unwrap();
        assert_eq!(bodies(&store, &bot), ["Never push to main"]);
        let unknown = apply(&store, Owner::Bot(&bot), vec![Change::Remove(second.id)]).unwrap().unwrap_err();
        assert_eq!(unknown, Refused::Unknown { id: second.id, ids: vec![first.id] });
        assert_eq!(unknown.say(), format!("No entry m{}. Your entries are m{}.", second.id, first.id));
        assert!(matches!(apply(&store, Owner::Bot(&bot), vec![add("  ")]).unwrap(), Err(Refused::Asked(_))));
    }

    /// A bot's rules are numbered within it, from r1, and a number is never
    /// given twice: not after the newest is removed, not to another bot.
    #[test]
    fn a_bots_rules_are_numbered_within_it_and_never_twice() {
        let (store, bot, dir) = store();
        let first = added(apply(&store, Owner::Bot(&bot), vec![add("Never push to master")]));
        let second = added(apply(&store, Owner::Bot(&bot), vec![add("Run the tests before pushing")]));
        assert_eq!((first.id, second.id), (1, 2));
        apply(&store, Owner::Bot(&bot), vec![Change::Remove(2)]).unwrap().unwrap();
        assert_eq!(added(apply(&store, Owner::Bot(&bot), vec![add("Ask before deleting a branch")])).id, 3);

        std::fs::create_dir_all(dir.join("x")).unwrap();
        let workspace = crate::workspace::create(&store, "x".into(), dir.join("x").to_string_lossy().into()).unwrap();
        let other = crate::session::create(
            &store,
            workspace.id,
            "bot".into(),
            "Other".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .unwrap()
        .id;
        assert_eq!(added(apply(&store, Owner::Bot(&other), vec![add("Never push to master")])).id, 1);
        // Each bot's r1 is its own.
        apply(&store, Owner::Bot(&other), vec![Change::Remove(1)]).unwrap().unwrap();
        assert_eq!(bodies(&store, &bot), ["Never push to master", "Ask before deleting a branch"]);
    }

    /// A workspace's rules are its own, named `w`, numbered from w1 and gone
    /// with it; a bot's r1 is another rule.
    #[test]
    fn a_workspaces_rules_are_its_own() {
        let (store, bot, dir) = store();
        std::fs::create_dir_all(dir.join("ws")).unwrap();
        let workspace = crate::workspace::create(&store, "ws".into(), dir.join("ws").to_string_lossy().into()).unwrap().id;
        let owner = Owner::Workspace(&workspace);
        apply(&store, Owner::Bot(&bot), vec![add("Ask first")]).unwrap().unwrap();
        let first = added(apply(&store, owner, vec![add("Commits in English")]));
        assert_eq!(first.id, 1);
        assert_eq!(lines(owner, &list(&store, owner).unwrap()), "[w1] Commits in English");
        assert_eq!(owner.parse("W1"), Some(1));
        assert_eq!(bodies(&store, &bot), ["Ask first"]);
        crate::workspace::delete(&store, workspace.clone()).unwrap();
        assert!(list(&store, owner).unwrap().is_empty());
    }

    #[test]
    fn an_entry_is_named_m_and_its_id() {
        assert_eq!(label(3), "m3");
        for written in ["m3", "M3", "3", " m3 ", "r3", "R3"] {
            assert_eq!(parse_label(written), Some(3), "{written}");
        }
        for wrong in ["", "r", "m", "rx", "0", "-1", "3a", "w3"] {
            assert_eq!(parse_label(wrong), None, "{wrong}");
        }
    }

    /// Only a message the user typed is the user's: not a letter, not the
    /// bot's own words, not Crew's line, not a routine's prompt.
    #[test]
    fn a_message_the_user_typed_is_told_apart() {
        let mut letter = new_block(BlockRole::User, "push it");
        letter.from_bot = Some(crew_protocol::BotRef::bot("x", "Otro"));
        let mut routine = new_block(BlockRole::User, "every morning");
        routine.hidden = Some(true);
        let blocks = [
            new_block(BlockRole::User, "nunca push a master"),
            new_block(BlockRole::Assistant, "ok"),
            letter,
            new_block(BlockRole::System, "Description updated by itself"),
            routine,
        ];
        let typed: Vec<bool> = blocks.iter().map(typed_by_user).collect();
        assert_eq!(typed, [true, false, false, false, false]);
    }

    /// The prompt's lines for now: each rule's id and its words, nothing of who.
    #[test]
    fn each_rule_is_one_line() {
        let (store, bot, _) = store();
        apply(&store, Owner::Bot(&bot), vec![add("Never push to master."), add("Run the tests.")]).unwrap().unwrap();
        assert_eq!(lines(Owner::Bot(&bot), &list(&store, Owner::Bot(&bot)).unwrap()), "[m1] Never push to master.\n[m2] Run the tests.");
        assert_eq!(lines(Owner::Bot(&bot), &[]), "None yet.");
    }

    /// A v40 database: every bot's notes become its rules, an entry a rule
    /// numbered in order, with the time the notes were written, and the notes
    /// table goes; the next rule the bot adds takes the next number.
    #[test]
    fn a_v40_database_turns_each_note_into_a_rule() {
        let (store, bot, dir) = store();
        let path = dir.join("crew.sqlite3");
        store
            .with(|conn| {
                conn.execute_batch(
                    "DROP TABLE bot_rules;
                     DELETE FROM schema_migrations WHERE version >= 41;",
                )?;
                conn.execute_batch(MIGRATION_V40)?;
                conn.execute(
                    "INSERT INTO bot_notes (session_id, body, updated_at) VALUES (?1, ?2, 1792000000000)",
                    params![bot, "Never push to master\n§\nThe staging password\nis in 1Password\n§\n\n§\n"],
                )
            })
            .unwrap();
        drop(store);

        let store = Store::open(path).expect("reopen");
        let rules = list(&store, Owner::Bot(&bot)).unwrap();
        assert_eq!(
            rules.iter().map(|rule| (rule.id, rule.body.as_str())).collect::<Vec<_>>(),
            [(1, "Never push to master"), (2, "The staging password is in 1Password")]
        );
        for rule in &rules {
            assert_eq!((rule.created_at, rule.updated_at), (1_792_000_000_000, 1_792_000_000_000));
        }
        assert!(!store.with(|conn| crate::store::has_table(conn, "bot_notes")).unwrap());
        assert_eq!(added(apply(&store, Owner::Bot(&bot), vec![add("Ask first")])).id, 3);
    }

    /// What is in `source` decides who wrote an entry, and only `learned` and
    /// `dreaming` are not the user's: a `bot` from before the memory, a `notes` from
    /// before the rules, or the column's default (an `INSERT` that forgot to
    /// say) are all the user's, ids and words as they were.
    #[test]
    fn old_sources_read_as_the_users_and_keep_their_ids() {
        let (store, bot, _) = store();
        store
            .with(|conn| {
                conn.execute_batch("UPDATE bots SET rules_made = 4;")?;
                for (number, source) in [(1, "notes"), (2, "bot"), (3, "learned"), (4, "dreaming")] {
                    conn.execute(
                        "INSERT INTO bot_rules (bot_id, number, body, source, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, 1)",
                        params![bot, number, format!("entry {number}"), source],
                    )?;
                }
                // Written without a source, as the code used to: the default is `bot`.
                conn.execute(
                    "INSERT INTO bot_rules (bot_id, number, body, created_at, updated_at) VALUES (?1, 5, 'entry 5', 1, 1)",
                    params![bot],
                )
            })
            .unwrap();
        let rules = list(&store, Owner::Bot(&bot)).unwrap();
        assert_eq!(
            rules.iter().map(|rule| (rule.id, rule.origin)).collect::<Vec<_>>(),
            [(1, Origin::User), (2, Origin::User), (3, Origin::Learned), (4, Origin::Dreaming), (5, Origin::User)]
        );
        assert!(!Origin::User.learned() && Origin::Learned.learned() && Origin::Dreaming.learned());
    }

    /// The learned hold 200 entries or 8,000 characters, only they count, and
    /// the user's have no cap.
    #[test]
    fn learned_entries_stop_at_their_cap_and_user_entries_do_not() {
        let fresh = store;
        let (store, bot, _) = fresh();
        let owner = Owner::Bot(&bot);
        for n in 0..LEARNED_MAX_ENTRIES {
            apply(&store, owner, vec![learn(&format!("fact {n}"))]).unwrap().unwrap();
        }
        let refused = apply(&store, owner, vec![learn("one more")]).unwrap().unwrap_err();
        assert_eq!(refused, Refused::Full { entries: LEARNED_MAX_ENTRIES, chars: learned_usage(&list(&store, owner).unwrap()).1 });
        assert!(refused.say().starts_with("Your learned entries are full (200 entries or 8,000 characters)."), "{}", refused.say());
        // The user's own are not held back by it, and do not count.
        for n in 0..5 {
            apply(&store, owner, vec![add(&format!("order {n}"))]).unwrap().unwrap();
        }
        assert_eq!(learned_usage(&list(&store, owner).unwrap()).0, LEARNED_MAX_ENTRIES);
        // Removing one makes room.
        apply(&store, owner, vec![Change::Remove(1)]).unwrap().unwrap();
        apply(&store, owner, vec![learn("one more")]).unwrap().unwrap();

        // By characters: a long entry is refused, and so is an edit that grows over.
        let (store, bot, _) = fresh();
        let owner = Owner::Bot(&bot);
        let long = "x".repeat(LEARNED_MAX_CHARS - 10);
        let first = added(apply(&store, owner, vec![learn(&long)]));
        assert!(matches!(apply(&store, owner, vec![learn(&"y".repeat(11))]).unwrap(), Err(Refused::Full { .. })));
        assert!(matches!(
            apply(&store, owner, vec![Change::EditLearned { id: first.id, body: "z".repeat(LEARNED_MAX_CHARS + 1) }]).unwrap(),
            Err(Refused::Full { .. })
        ));
        // A user entry of any size goes in, and shortening a learned one is always fine.
        apply(&store, owner, vec![add(&"u".repeat(LEARNED_MAX_CHARS * 2))]).unwrap().unwrap();
        apply(&store, owner, vec![Change::EditLearned { id: first.id, body: "short".into() }]).unwrap().unwrap();
        // The user's own edit of a learned entry is held to no cap.
        apply(&store, owner, vec![Change::Edit { id: first.id, body: "z".repeat(LEARNED_MAX_CHARS + 1) }]).unwrap().unwrap();
    }

    /// The bot's edit or removal of what it believed learned is refused once the entry is the
    /// user's: decided against what is stored when it is written, not what the tool read.
    #[test]
    fn the_bot_cannot_change_an_entry_that_became_the_users() {
        let (store, bot, _) = store();
        let owner = Owner::Bot(&bot);
        let entry = added(apply(&store, owner, vec![learn("Staging needs the VPN")]));
        apply(&store, owner, vec![Change::Own(entry.id)]).unwrap().unwrap();
        for change in [Change::EditLearned { id: entry.id, body: "Staging is open".into() }, Change::RemoveLearned(entry.id)] {
            let refused = apply(&store, owner, vec![change]).unwrap().unwrap_err();
            assert_eq!(refused, Refused::Mine(entry.id));
            assert!(refused.say().starts_with("m1 is the user's."), "{}", refused.say());
        }
        assert_eq!(bodies(&store, &bot), ["Staging needs the VPN"]);
        // The user's own changes go through, and a learned entry is the bot's to change.
        let other = added(apply(&store, owner, vec![learn("Tests live in spec/")]));
        apply(&store, owner, vec![Change::EditLearned { id: other.id, body: "Tests live in test/".into() }]).unwrap().unwrap();
        apply(&store, owner, vec![Change::RemoveLearned(other.id)]).unwrap().unwrap();
        apply(&store, owner, vec![Change::Remove(entry.id)]).unwrap().unwrap();
    }

    /// An entry an old transcript or a model's memory calls `r3` is found by it.
    #[test]
    fn an_old_r_label_still_finds_its_entry() {
        let (store, bot, _) = store();
        let owner = Owner::Bot(&bot);
        let first = added(apply(&store, owner, vec![add("Never push to master")]));
        let id = owner.parse("r1").expect("parsed");
        assert_eq!(id, first.id);
        apply(&store, owner, vec![Change::Edit { id, body: "Never push to main".into() }]).unwrap().unwrap();
        assert_eq!(bodies(&store, &bot), ["Never push to main"]);
        // A workspace has no `r`.
        assert_eq!(Owner::Workspace("w").parse("r1"), None);
    }

    /// An edit keeps who wrote it, "make it mine" changes only that, and the
    /// user saying what a learned entry says makes it theirs.
    #[test]
    fn who_wrote_an_entry_changes_only_when_the_user_takes_it() {
        let (store, bot, _) = store();
        let owner = Owner::Bot(&bot);
        let learned = added(apply(&store, owner, vec![learn("The VPN is needed")]));
        let edited = apply(&store, owner, vec![Change::Edit { id: learned.id, body: "The VPN is needed for staging".into() }]).unwrap().unwrap();
        assert!(matches!(&edited[..], [Done::Edited(rule)] if rule.origin == Origin::Learned));
        let owned = apply(&store, owner, vec![Change::Own(learned.id)]).unwrap().unwrap();
        assert!(matches!(&owned[..], [Done::Owned(rule)] if rule.origin == Origin::User && rule.body == "The VPN is needed for staging"));
        assert_eq!(learned_usage(&list(&store, owner).unwrap()), (0, 0));

        let other = added(apply(&store, owner, vec![learn("Tests live in spec/")]));
        let same = apply(&store, owner, vec![add("Tests live in spec/")]).unwrap().unwrap();
        assert!(matches!(&same[..], [Done::Owned(rule)] if rule.id == other.id && rule.origin == Origin::User), "{same:?}");
        // The other way round it is just the same entry.
        let again = apply(&store, owner, vec![learn("Tests live in spec/")]).unwrap().unwrap();
        assert!(matches!(&again[..], [Done::Repeated(rule)] if rule.origin == Origin::User));
    }

    #[test]
    fn lines_say_each_entrys_origin() {
        let (store, bot, _) = store();
        let owner = Owner::Bot(&bot);
        apply(&store, owner, vec![add("Never push to master."), learn("The staging deploy needs the VPN.")]).unwrap().unwrap();
        store.with(|conn| conn.execute("UPDATE bot_rules SET created_at = ?1", params![1_792_000_000_000i64])).unwrap();
        let day = crate::store::stamp(1_792_000_000_000).split(' ').next().unwrap().to_string();
        assert_eq!(
            memory_lines(&list(&store, owner).unwrap()),
            format!("m1 (user) Never push to master.\nm2 (learned, {day}) The staging deploy needs the VPN.")
        );
        assert_eq!(memory_lines(&[]), "None yet.");
    }
}
