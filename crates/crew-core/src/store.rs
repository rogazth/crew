use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::{params, Connection, OptionalExtension};

use crate::central_changes::{Asking, Told};
use crate::memory::Applied;
use crate::reading::{Lane, Readers};
use crate::store_guard;

/// The last step of `migrate_all`: the newest database this build can open.
pub(crate) const SCHEMA: i64 = 75;

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS workspaces (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  path       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind                TEXT NOT NULL,
  name                TEXT NOT NULL,
  provider            TEXT NOT NULL,
  model               TEXT NOT NULL DEFAULT '',
  provider_session_id TEXT,
  blocks_json         TEXT NOT NULL DEFAULT '[]',
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_workspace_updated_idx
  ON sessions (workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS app_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"#;

/// What changed, for whoever shows it: a session's box, or what a session's
/// row derives from other tables (its last event, how far the user read it).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Changed<'a> {
    Mailbox(&'a str),
    Session(&'a str),
    /// A workspace's description or rules changed (a session wrote them): a page showing them reads again.
    Workspace(&'a str),
    /// What `subagent`, of `session`'s, waits on has reached the user.
    UserAsked {
        session: &'a str,
        subagent: &'a str,
        kind: &'a str,
        text: &'a str,
    },
    /// The user sent a message to a session, from any window. `nonce`: the one that window gave it.
    UserWrote {
        session: &'a str,
        nonce: Option<&'a str>,
    },
}

/// Told what changed (see [`Store::set_listener`]).
pub type Listener = Arc<dyn Fn(Changed<'_>) + Send + Sync>;

/// Takes an agent's change to the machine that keeps the workspaces, and says
/// how it stands there and, when it was made, what it did (see [`Store::set_central`]).
pub type Central = Arc<dyn Fn(Asking) -> Result<(Told, Option<Applied>), String> + Send + Sync>;

#[cfg(test)]
thread_local! {
    /// How much of which log each `to_disk` left on the disk.
    pub(crate) static ON_DISK: std::cell::RefCell<Vec<(PathBuf, usize)>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[derive(Clone)]
pub struct Store {
    /// Dropped before `conn`: the last connection to close is the one that empties the WAL, and these cannot.
    readers: Arc<Readers>,
    conn: Arc<Mutex<Connection>>,
    listener: Arc<Mutex<Option<Listener>>>,
    central: Arc<Mutex<Option<Central>>>,
    /// The folder the database is in: Crew's data dir, where what is kept beside it goes.
    dir: Option<PathBuf>,
    said: Arc<Mutex<crate::last_message::Cache>>,
    turns: Arc<Mutex<crate::live_turn::LiveTurns>>,
}

/// A failed step of opening the database, written down before it is handed back as text.
fn failed<E: std::fmt::Display>(stage: &'static str) -> impl Fn(E) -> String {
    move |error| {
        let error = error.to_string();
        tracing::error!(stage, error = %crate::trace::error_text(&error), "store.failed");
        format!("database: {error}")
    }
}

impl Store {
    pub fn open(path: PathBuf) -> Result<Self, String> {
        let dir = path.parent().filter(|parent| !parent.as_os_str().is_empty()).map(Path::to_path_buf);
        if let Some(parent) = &dir {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut conn = Connection::open(&path).map_err(failed("open"))?;
        // Before the first write to it.
        let damaged = |what: &str| {
            tracing::error!(stage = "check", error = %crate::trace::error_text(what), "store.failed");
            store_guard::damaged(&path, what)
        };
        let began = std::time::Instant::now();
        let from = schema(&conn).map_err(|error| {
            if store_guard::is_damage(&error) {
                damaged(&error.to_string())
            } else {
                failed("check")(error)
            }
        })?;
        if from > SCHEMA {
            tracing::error!(from, to = SCHEMA, "store.newer");
            return Err(store_guard::newer(from, SCHEMA));
        }
        if let Some(what) = store_guard::damage(&conn).map_err(failed("check"))? {
            return Err(damaged(&what));
        }
        tracing::info!(took_ms = crate::trace::ms(began.elapsed()), "store.checked");
        // WAL keeps reads from blocking the write that persists a turn.
        conn.pragma_update(None, "journal_mode", "WAL").map_err(failed("pragma"))?;
        // With WAL a NORMAL sync only loses the last transactions on power loss, never
        // integrity; FULL would fsync on every tab switch and status change.
        conn.pragma_update(None, "synchronous", "NORMAL").map_err(failed("pragma"))?;
        conn.pragma_update(None, "foreign_keys", "ON").map_err(failed("pragma"))?;
        // 8 MiB instead of 2: browser history at its cap is just over the default,
        // and every suggestion scan re-read it from the OS.
        conn.pragma_update(None, "cache_size", -8192).map_err(failed("pragma"))?;
        let began = std::time::Instant::now();
        let copy =
            (from > 0 && from < SCHEMA).then(|| store_guard::copy(&conn, &path, from)).transpose().inspect_err(|error| {
                tracing::error!(stage = "copy", error = %crate::trace::error_text(error), "store.failed");
            })?;
        let copied_ms = crate::trace::ms(began.elapsed());
        if let Err(error) = migrate_all(&conn) {
            let said = failed("migrate")(&error);
            return Err(copy.map_or(said, |copy| store_guard::undo(&mut conn, &copy, &error.to_string())));
        }
        if from != SCHEMA {
            tracing::info!(from, to = SCHEMA, copied_ms, took_ms = crate::trace::ms(began.elapsed()), "store.migrated");
        }
        if copy.is_some() {
            store_guard::tidy(&path);
        }
        // The seeded design profile keeps its working and waiting rows as seeded,
        // so every status can be looked at without a live turn behind it.
        // Before the letters go back in the box: which turns were carrying one
        // decides how they start again.
        if !keep_status() {
            settle_open_turns(&conn).map_err(|e| e.to_string())?;
        }
        crate::messages::drop_unkept_nonces(&conn).map_err(|e| e.to_string())?;
        // Letters a turn was carrying when the daemon stopped: that turn is
        // gone, so they are handed over again (`TurnHost::deliver_waiting`).
        let handed_back = crate::mailbox::release_unfinished(&conn).map_err(|e| e.to_string())?;
        if handed_back > 0 {
            tracing::info!(letters = handed_back, "store.recovered_letters");
        }
        conn.execute_batch(crate::last_message::WATCH).map_err(failed("watch"))?;
        // Once the schema is whole and what the last daemon left open is settled.
        let readers = Arc::new(Readers::open(&conn));
        Ok(Self {
            readers,
            said: Arc::default(),
            turns: Arc::default(),
            conn: Arc::new(Mutex::new(conn)),
            listener: Arc::new(Mutex::new(None)),
            central: Arc::new(Mutex::new(None)),
            dir,
        })
    }

    /// The last message of each session, as far as it has been read.
    pub(crate) fn said(&self) -> std::sync::MutexGuard<'_, crate::last_message::Cache> {
        self.said.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The turn each subagent is on. Taken last, under whatever else is held.
    pub(crate) fn live_turns(&self) -> std::sync::MutexGuard<'_, crate::live_turn::LiveTurns> {
        self.turns.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Crew's data dir, the database's folder.
    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    /// After a panic under it, the lock would refuse every call from then on. A
    /// transaction it cut short has rolled back as it unwound.
    fn conn(&self) -> MutexGuard<'_, Connection> {
        crate::fault::lock(&self.conn)
    }

    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let conn = self.conn();
        f(&conn).map_err(|e| e.to_string())
    }

    /// A long read, on a connection of its own, so that nobody waits for it: `with` holds every other
    /// call meanwhile. It sees all that was committed before it began. `f` only reads, and runs
    /// again on the main connection if it could not here.
    pub(crate) fn read<T>(&self, lane: Lane, f: impl Fn(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        match self.readers.read(lane, &f) {
            Some(read) => Ok(read),
            None => self.with(f),
        }
    }

    /// `with`, in one transaction: committed when `f` succeeds, rolled back
    /// when it fails with its own message.
    pub fn with_tx<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let conn = self.conn();
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let out = f(&tx)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(out)
    }

    /// Puts all that was committed on the disk, before anyone outside is told of it: the last
    /// commits are otherwise lost with the power (`synchronous`, in `open`).
    pub(crate) fn to_disk(&self) -> Result<(), String> {
        // Held, so that nobody empties the log meanwhile.
        let conn = self.conn();
        let Some(path) = conn.path().filter(|path| !path.is_empty()) else { return Ok(()) };
        let log = match std::fs::OpenOptions::new().write(true).open(format!("{path}-wal")) {
            Ok(log) => log,
            // It is all in the database, which is synced as it gets there.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.to_string()),
        };
        log.sync_all().map_err(|e| e.to_string())?;
        #[cfg(test)]
        ON_DISK.with_borrow_mut(|all| all.push((path.into(), log.metadata().unwrap().len() as usize)));
        Ok(())
    }

    /// Who hears what changed: the daemon, which tells the window.
    pub fn set_listener(&self, listener: Listener) {
        *self.listener.lock().unwrap_or_else(|e| e.into_inner()) = Some(listener);
    }

    /// Who asks Central: the daemon, which holds the way there.
    pub fn set_central(&self, central: Central) {
        *self.central.lock().unwrap_or_else(|e| e.into_inner()) = Some(central);
    }

    /// Asks Central for an agent's change, and waits for the answer: never from a thread that serves others, nor
    /// under the connection's lock.
    pub(crate) fn ask_central(&self, asking: Asking) -> Result<(Told, Option<Applied>), String> {
        let central = self.central.lock().unwrap_or_else(|e| e.into_inner()).clone();
        central.ok_or("Your main machine can't be reached. Nothing was changed")?(asking)
    }

    fn changed(&self, what: Changed<'_>) {
        let listener = self.listener.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(listener) = listener {
            listener(what);
        }
    }

    /// A letter for `session_id` arrived, was handed to a turn, went back, was
    /// delivered or set aside. Called once the write is done, never under the
    /// connection's lock.
    pub fn mailbox_changed(&self, session_id: &str) {
        self.changed(Changed::Mailbox(session_id));
    }

    /// What a subagent waits on has reached the user.
    pub fn user_asked(&self, session: &str, subagent: &str, kind: &str, text: &str) {
        self.changed(Changed::UserAsked { session, subagent, kind, text });
    }

    /// The user sent a message to a session, before anything is done with it.
    pub fn user_wrote(&self, session: &str, nonce: Option<&str>) {
        self.changed(Changed::UserWrote { session, nonce });
    }

    /// The workspace's description or rules changed. Called once the write is done.
    pub fn workspace_changed(&self, workspace_id: &str) {
        self.changed(Changed::Workspace(workspace_id));
    }

    /// Something a session's row is read with changed: an event of its own,
    /// or how far the user has read it. Called once the write is done.
    pub fn session_changed(&self, session_id: &str) {
        self.changed(Changed::Session(session_id));
    }
}

pub(crate) fn has_column(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    conn.prepare("SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2")?.exists(params![table, column])
}

const MIGRATION_REMOTES: &str = "CREATE TABLE IF NOT EXISTS remotes (
   id         TEXT PRIMARY KEY,
   name       TEXT NOT NULL,
   host       TEXT NOT NULL,
   port       INTEGER NOT NULL,
   user       TEXT NOT NULL,
   created_at INTEGER NOT NULL
 );
 CREATE UNIQUE INDEX IF NOT EXISTS remotes_endpoint ON remotes (host, port);";

/// How `ssh` reaches a machine: a Host from ~/.ssh/config, or an address.
/// Empty for a machine added before, which is reached at `host`.
fn migrate_remotes_ssh(conn: &Connection) -> rusqlite::Result<()> {
    if !has_column(conn, "remotes", "ssh")? {
        conn.execute_batch("ALTER TABLE remotes ADD COLUMN ssh TEXT NOT NULL DEFAULT '';")?;
    }
    Ok(())
}

/// The schema a database is at: 0 when it is new, and has no table yet.
fn schema(conn: &Connection) -> rusqlite::Result<i64> {
    let known: bool =
        conn.query_row("SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'schema_migrations')", [], |row| row.get(0))?;
    if !known {
        return Ok(0);
    }
    conn.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |row| row.get(0))
}

/// Brings the schema up to date.
fn migrate_all(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
           version    INTEGER PRIMARY KEY,
           applied_at INTEGER NOT NULL
         )",
        [],
    )?;
    let current: i64 = conn.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |row| row.get(0))?;
    if current < 1 {
        conn.execute_batch(MIGRATION_V1)?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)", params![now_millis()])?;
    }
    if current < 2 {
        conn.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS workspaces_path_idx ON workspaces (path);")?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)", params![now_millis()])?;
    }
    if current < 3 {
        conn.execute_batch(
            "ALTER TABLE sessions ADD COLUMN description TEXT NOT NULL DEFAULT '';
             ALTER TABLE sessions ADD COLUMN notifications INTEGER NOT NULL DEFAULT 1;",
        )?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)", params![now_millis()])?;
    }
    if current < 4 {
        conn.execute_batch(
            "ALTER TABLE sessions ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
             UPDATE sessions SET sort_order = created_at;
             ALTER TABLE workspaces ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
             UPDATE workspaces SET sort_order = created_at;",
        )?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)", params![now_millis()])?;
    }
    if current < 5 {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN status TEXT NOT NULL DEFAULT 'idle';")?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?1)", params![now_millis()])?;
    }
    if current < 6 {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN autonomy TEXT NOT NULL DEFAULT 'ask';")?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?1)", params![now_millis()])?;
    }
    if current < 7 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS routines (
               id          TEXT PRIMARY KEY,
               session_id  TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
               enabled     INTEGER NOT NULL DEFAULT 1,
               prompt      TEXT NOT NULL,
               schedule    TEXT NOT NULL,
               last_run_at INTEGER,
               next_run_at INTEGER,
               created_at  INTEGER NOT NULL,
               updated_at  INTEGER NOT NULL
             );",
        )?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?1)", params![now_millis()])?;
    }
    if current < 8 {
        // Several routines per bot, each with a name and a run history. SQLite
        // cannot drop the UNIQUE on session_id, so the table is rebuilt.
        conn.execute_batch(
            "CREATE TABLE routines_v8 (
               id          TEXT PRIMARY KEY,
               session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
               name        TEXT NOT NULL DEFAULT '',
               enabled     INTEGER NOT NULL DEFAULT 1,
               prompt      TEXT NOT NULL,
               schedule    TEXT NOT NULL,
               last_run_at INTEGER,
               next_run_at INTEGER,
               runs_json   TEXT NOT NULL DEFAULT '[]',
               created_at  INTEGER NOT NULL,
               updated_at  INTEGER NOT NULL
             );
             INSERT INTO routines_v8
               (id, session_id, name, enabled, prompt, schedule, last_run_at, next_run_at, created_at, updated_at)
             SELECT id, session_id, 'Routine', enabled, prompt, schedule, last_run_at, next_run_at, created_at, updated_at
             FROM routines;
             DROP TABLE routines;
             ALTER TABLE routines_v8 RENAME TO routines;
             CREATE INDEX IF NOT EXISTS routines_session_idx ON routines (session_id);",
        )?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (8, ?1)", params![now_millis()])?;
    }
    if current < 9 {
        conn.execute("ALTER TABLE routines ADD COLUMN created_by TEXT", [])?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (9, ?1)", params![now_millis()])?;
    }
    if current < 10 {
        conn.execute_batch(crate::messages::MIGRATION_V10)?;
        // The transcripts that already exist are the ones worth searching.
        crate::messages::backfill(conn)?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (10, ?1)", params![now_millis()])?;
    }
    if current < 11 {
        conn.execute_batch(crate::mailbox::MIGRATION_V11)?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (11, ?1)", params![now_millis()])?;
    }
    if current < 12 {
        // No query ever used it: search is driven by the FTS match and every
        // other read goes by primary key. It was write amplification only.
        conn.execute_batch("DROP INDEX IF EXISTS messages_at_idx;")?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (12, ?1)", params![now_millis()])?;
    }
    if current < 13 {
        // The first destructive migration, so it is also the first that has to
        // be all or nothing: dying between the DROP and the version row would
        // leave a database that can never be opened again, because the retry
        // starts by reading the column that is gone.
        let tx = conn.unchecked_transaction()?;
        // Belt and braces: a database half-migrated by an older build has
        // no column left, and reading it again would lock the user out.
        if has_column(&tx, "sessions", "blocks_json")? {
            // The rows become the only copy, so repair any that fell behind.
            crate::messages::backfill_missing(&tx)?;
            tx.execute_batch("ALTER TABLE sessions DROP COLUMN blocks_json;")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (13, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 14 {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN provider_title TEXT;")?;
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (14, ?1)", params![now_millis()])?;
    }
    // From here on each step is all or nothing, like 13: dying between the
    // DDL and its version row must not leave a step applied but unrecorded.
    // The transaction rolls back when dropped on an error.
    if current < 15 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(crate::browser::MIGRATION_V15)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (15, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 16 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(crate::browser::MIGRATION_V16)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (16, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 17 {
        // NULL is the workspace folder, which is where every session so far ran.
        // A database wound back to an earlier version still has the column.
        let tx = conn.unchecked_transaction()?;
        if !has_column(&tx, "sessions", "worktree")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN worktree TEXT;")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (17, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 18 {
        // Machines the window connects to. Tokens stay in the keychain, not here.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_REMOTES)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (18, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 19 {
        let tx = conn.unchecked_transaction()?;
        migrate_remotes_ssh(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (19, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 20 {
        // A dev database from before the processes branch met master numbered
        // its own migrations 18 to 20 and never got `remotes`; both are
        // idempotent, so running them again is harmless.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_REMOTES)?;
        migrate_remotes_ssh(&tx)?;
        if !has_column(&tx, "mailbox", "from_kind")? {
            tx.execute_batch(crate::mailbox::MIGRATION_FROM_KIND)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (20, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 21 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(crate::process::MIGRATION_PROCESSES)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (21, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 22 {
        let tx = conn.unchecked_transaction()?;
        crate::process::migrate_unique_names(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (22, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 23 {
        let tx = conn.unchecked_transaction()?;
        split_agents_from_sessions(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (23, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 24 {
        let tx = conn.unchecked_transaction()?;
        // How hard its model thinks, beside the model; '' is the CLI's own setting.
        if !has_column(&tx, "sessions", "effort")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN effort TEXT NOT NULL DEFAULT '';")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (24, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 25 {
        let tx = conn.unchecked_transaction()?;
        rename_agents_to_bots(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (25, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 26 {
        let tx = conn.unchecked_transaction()?;
        // Letter kinds and their lifecycle (see `mailbox`).
        crate::mailbox::migrate_lifecycle(&tx)?;
        // Who handed a session over to whom, and how far the user has read
        // it: kept for the phases that use them.
        if !has_column(&tx, "sessions", "handed_off_by")? && !has_column(&tx, "sessions", "launched_by")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN handed_off_by TEXT REFERENCES sessions(id) ON DELETE SET NULL;")?;
        }
        if !has_column(&tx, "sessions", "user_seen")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN user_seen INTEGER NOT NULL DEFAULT 0;")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (26, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 27 {
        let tx = conn.unchecked_transaction()?;
        cursor_children_to_acp(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (27, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 28 {
        let tx = conn.unchecked_transaction()?;
        // The threads, one per pair, read the mailbox by sender and by reader.
        tx.execute_batch(crate::mailbox::MIGRATION_V28)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (28, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 29 {
        let tx = conn.unchecked_transaction()?;
        // Codex's service tier. Empty is the CLI's own; the row stores an
        // explicit pick, `default` included.
        if !has_column(&tx, "sessions", "service_tier")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN service_tier TEXT NOT NULL DEFAULT '';")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (29, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 30 {
        let tx = conn.unchecked_transaction()?;
        // Which view owns a terminal session's conversation, fixed at creation.
        if !has_column(&tx, "sessions", "view")? {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN view TEXT NOT NULL DEFAULT 'terminal';")?;
        }
        crate::mailbox::migrate_queue(&tx)?;
        // The chat setting was global. Its terminals that Crew can read
        // (Claude, Codex, opencode) keep showing the chat; Cursor's CLI
        // chat is not read by Crew, so its terminals stay terminals.
        tx.execute_batch(
            "UPDATE sessions SET view = 'chat'
              WHERE kind = 'terminal' AND provider IN ('claude', 'codex', 'opencode')
                AND EXISTS (SELECT 1 FROM app_state WHERE key = 'sessions:view' AND value = 'chat');",
        )?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (30, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 31 {
        let tx = conn.unchecked_transaction()?;
        // What a session's CLI left running in the background, kept for the
        // life of the session (see `background`).
        tx.execute_batch(crate::background::MIGRATION_V31)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (31, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 32 {
        let tx = conn.unchecked_transaction()?;
        // The command and skills the user picked for a letter in the box.
        crate::mailbox::migrate_dispatch(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (32, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 33 {
        let tx = conn.unchecked_transaction()?;
        // The children and process runs a session's panel was cleared of.
        tx.execute_batch(crate::background::MIGRATION_V33)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (33, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 34 {
        let tx = conn.unchecked_transaction()?;
        // `launched_by` replaces `handed_off_by`: the session that started a
        // top-level session. It records who launched it and grants nothing.
        if has_column(&tx, "sessions", "handed_off_by")? && !has_column(&tx, "sessions", "launched_by")? {
            tx.execute_batch("ALTER TABLE sessions RENAME COLUMN handed_off_by TO launched_by;")?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (34, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 35 {
        let tx = conn.unchecked_transaction()?;
        // What a starting tool made, under the caller's `request_id`.
        tx.execute_batch(crate::requests::MIGRATION_V35)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (35, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 36 {
        let tx = conn.unchecked_transaction()?;
        // A session an agent or the user archived: ended, hidden, transcript kept.
        if !has_column(&tx, "sessions", "archived")? {
            tx.execute_batch(crate::session::MIGRATION_V36)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (36, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 37 {
        let tx = conn.unchecked_transaction()?;
        // Archiving a session is gone (only delete stays): the column 36 added goes.
        if has_column(&tx, "sessions", "archived")? {
            tx.execute_batch(crate::session::MIGRATION_V37)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (37, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 38 {
        let tx = conn.unchecked_transaction()?;
        // Every provider session is a chat: the view column goes (see the constant).
        if has_column(&tx, "sessions", "view")? {
            tx.execute_batch(crate::session::MIGRATION_V38)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (38, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 39 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(crate::usage::MIGRATION_V39)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (39, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 40 {
        let tx = conn.unchecked_transaction()?;
        // A bot's notes: what it keeps for later turns, apart from its description.
        tx.execute_batch(crate::rules::MIGRATION_V40)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (40, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 41 {
        let tx = conn.unchecked_transaction()?;
        // The notes become rules, a row each numbered within its bot, and the
        // notes table goes.
        crate::rules::migrate_v41(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (41, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 42 {
        let tx = conn.unchecked_transaction()?;
        // A bot's folder, set the first time a turn needs it (see `bot_folder`).
        if !has_column(&tx, "bots", "folder")? {
            tx.execute_batch(crate::bot_folder::MIGRATION_V42)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (42, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 43 {
        let tx = conn.unchecked_transaction()?;
        // v43 gave each bot a cap on its rules; v51 takes it away again.
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (43, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 44 {
        let tx = conn.unchecked_transaction()?;
        // Settings leave `app_state` for a table of their own (see `settings`).
        tx.execute_batch(crate::settings::MIGRATION_V44)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (44, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 45 {
        let tx = conn.unchecked_transaction()?;
        // The daemon's copy of the MCP Registry, for Integrations to browse.
        tx.execute_batch(crate::registry::MIGRATION_V45)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (45, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 46 {
        let tx = conn.unchecked_transaction()?;
        // Crew's connectors, their accounts and where each is on.
        tx.execute_batch(crate::connectors::MIGRATION_V46)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (46, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 47 {
        let tx = conn.unchecked_transaction()?;
        // The machines using this daemon when it is the vault.
        tx.execute_batch(crate::connectors::machines::MIGRATION_V47)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (47, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 48 {
        let tx = conn.unchecked_transaction()?;
        if has_column(&tx, "vault_machines", "last_lease")? {
            tx.execute_batch(crate::connectors::machines::MIGRATION_V48)?;
        }
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (48, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 49 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(crate::usage::MIGRATION_V49)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (49, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 50 {
        let tx = conn.unchecked_transaction()?;
        // Agents manage processes without asking: nothing waits on the user.
        tx.execute_batch(crate::process::MIGRATION_V50)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (50, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 51 {
        let tx = conn.unchecked_transaction()?;
        // Rules without a cap, and a workspace's description and rules.
        crate::rules::migrate_v51(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (51, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 52 {
        let tx = conn.unchecked_transaction()?;
        // A workspace's icon: what the user chose, the repo's file and the upload it names.
        crate::workspace_icon::migrate_v52(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (52, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 53 {
        let tx = conn.unchecked_transaction()?;
        // A bot's episode, and how long each provider's cache was seen to stay warm.
        tx.execute_batch(crate::bot_episode::MIGRATION_V53)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (53, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 54 {
        let tx = conn.unchecked_transaction()?;
        // How full each session's context window last was, for the meter after a restart.
        tx.execute_batch(crate::session_context::MIGRATION_V54)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (54, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 55 {
        let tx = conn.unchecked_transaction()?;
        // The accounts a CLI signs in to besides its own, the one each workspace runs on,
        // and the config folder each session's Claude conversation is in.
        crate::agent_accounts::migrate_v55(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (55, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 56 {
        let tx = conn.unchecked_transaction()?;
        // A workspace may pick the CLI's own account, which no row of agent_accounts names.
        crate::agent_accounts::migrate_v56(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (56, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 57 {
        let tx = conn.unchecked_transaction()?;
        // Cursor became Grok Build and Crew no longer drives it (see the function).
        retire_cursor(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (57, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 58 {
        let tx = conn.unchecked_transaction()?;
        // What an agent asked for and waits on the user to confirm in its chat.
        tx.execute_batch(crate::confirmations::MIGRATION_V58)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (58, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 59 {
        let tx = conn.unchecked_transaction()?;
        // The system prompt each session's conversation started with, and what it has been told since.
        tx.execute_batch(crate::prompt_state::MIGRATION_V59)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (59, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 60 {
        let tx = conn.unchecked_transaction()?;
        // The overnight tidy-up of each bot's memory, and its runs.
        crate::dreaming::migrate_v60(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (60, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 61 {
        let tx = conn.unchecked_transaction()?;
        // The size a bot's conversation had right after the cut that began its episode, so a cut waits
        // for it to outgrow that by a quarter.
        crate::bot_episode::migrate_v61(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (61, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 62 {
        let tx = conn.unchecked_transaction()?;
        // What a routine said in its last runs, and the notes it keeps for itself.
        crate::routine::migrate_v62(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (62, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 63 {
        let tx = conn.unchecked_transaction()?;
        // A session's unsent draft goes with its row (see the constant).
        tx.execute_batch(crate::session::MIGRATION_V63)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (63, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 64 {
        let tx = conn.unchecked_transaction()?;
        // Each workspace's slug and folder of its own, its repos, and the
        // folder each session started in (see `placement::migrate_v64`).
        crate::placement::migrate_v64(&tx, &crate::paths::workspaces())?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (64, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 65 {
        let tx = conn.unchecked_transaction()?;
        // Machines behind an ssh tunnel all sit at 127.0.0.1: one per ssh destination.
        tx.execute_batch(crate::remote::MIGRATION_ENDPOINT_BY_SSH)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (65, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 66 {
        let tx = conn.unchecked_transaction()?;
        // Who each machine using this one is, and when it was last heard from.
        tx.execute_batch(crate::connectors::machines::MIGRATION_V66)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (66, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 67 {
        let tx = conn.unchecked_transaction()?;
        // The list of workspaces the machines share, and each one's id in it.
        crate::central_registry::migrate_v67(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (67, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 68 {
        let tx = conn.unchecked_transaction()?;
        // Which machine an account waits for, apart from the line that says so.
        crate::connectors::migrate_v68(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (68, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 69 {
        let tx = conn.unchecked_transaction()?;
        // The icons every machine shows, and what agents ask to change and changed in a workspace.
        crate::central_icons::migrate_v69(&tx)?;
        crate::central_changes::migrate_v69(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (69, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 70 {
        let tx = conn.unchecked_transaction()?;
        // Messages between machines: who wrote one, and the ones on their way.
        crate::mailbox::migrate_remote(&tx)?;
        crate::letters_remote::migrate_v70(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (70, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 71 {
        let tx = conn.unchecked_transaction()?;
        // The files that went through each workspace's conversations.
        crate::library::migrate_v71(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (71, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 72 {
        let tx = conn.unchecked_transaction()?;
        // A repository added or taken out on one machine is for all of them.
        crate::central_repos::migrate_v72(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (72, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 73 {
        let tx = conn.unchecked_transaction()?;
        // A path given to a file of a library is never given to another.
        crate::library::migrate_v73(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (73, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 74 {
        let tx = conn.unchecked_transaction()?;
        crate::central_machines::migrate_v74(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (74, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    if current < 75 {
        let tx = conn.unchecked_transaction()?;
        // The person says which files stay, and what they gave stays by itself.
        crate::library::migrate_v75(&tx)?;
        tx.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (75, ?1)", params![now_millis()])?;
        tx.commit()?;
    }
    Ok(())
}

/// Cursor's CLI became Grok Build, and Crew no longer drives it. What Crew
/// kept of its use goes: its usage readings and tokens, its cache windows and
/// bot episodes, and what was off in Crew among its servers. A bot on Cursor
/// moves to Grok, on Grok's own model and effort, and its next turn starts a
/// new conversation with the tail Crew hands it. A session of the user's or a
/// subagent stays on Cursor, read only: its transcript is Crew's to show, and
/// anything sent to it is refused (`turns::retired_provider`). The notes
/// migrations 27 and 38 left (`CURSOR_ACP_NOTE`) stay: they name the chat a
/// terminal's history is read from, once, by `history_import`.
pub(crate) fn retire_cursor(conn: &Connection) -> rusqlite::Result<()> {
    for table in ["usage_readings", "usage_history", "usage_tokens", "usage_tokens_read", "cache_windows", "bot_episodes"] {
        if has_table(conn, table)? {
            conn.execute(&format!("DELETE FROM {table} WHERE provider = 'cursor'"), [])?;
        }
    }
    conn.execute_batch(
        "DELETE FROM app_state WHERE key IN ('provider_servers:cursor_dirs', 'provider_servers:off:cursor');
         UPDATE sessions
            SET provider = 'grok', provider_session_id = NULL, provider_title = NULL,
                model = '', effort = '', service_tier = ''
          WHERE kind = 'bot' AND provider = 'cursor';",
    )
}

/// The `app_state` key, before a session's id, that marks a Cursor child
/// whose `-p` chat stayed behind: its next turn says it starts anew.
pub const CURSOR_ACP_NOTE: &str = "cursor:acp-note:";

/// Crew drives Cursor over ACP now (plan §7e.6), and an ACP session cannot
/// load a chat `cursor-agent -p` kept: they live apart, in `acp-sessions/`
/// and `chats/`. A Cursor child forgets its chat, so its next turn opens a
/// new conversation instead of failing to load the old one; what it said
/// stays in Crew's transcript. One that had a chat is marked, and that turn
/// tells the user. A bot never resumed one; a terminal still runs the TUI.
pub(crate) fn cursor_children_to_acp(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR REPLACE INTO app_state (key, value)
         SELECT ?1 || id, provider_session_id FROM sessions
          WHERE kind = 'child' AND provider = 'cursor' AND COALESCE(provider_session_id, '') <> ''",
        params![CURSOR_ACP_NOTE],
    )?;
    conn.execute_batch(
        "UPDATE sessions SET provider_session_id = NULL
          WHERE kind = 'child' AND provider = 'cursor' AND provider_session_id IS NOT NULL;",
    )
}

pub(crate) fn has_table(conn: &Connection, table: &str) -> rusqlite::Result<bool> {
    conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1")?.exists(params![table])
}

/// What Crew called an agent — a persistent identity: a name, a description,
/// a mailbox, a history, routines — is a bot. An agent is a model in a harness,
/// which in Crew is a session. Everything stored under the old word moves:
/// the table and its index, the session's column and kind, the sender on a
/// message, and the window's keys in `app_state`.
///
/// Renaming the table rewrites the foreign keys that point at it (SQLite does
/// since 3.26, unless `legacy_alter_table` is on). Each step checks before it
/// acts, so a database wound back to an earlier version gets here again intact.
pub(crate) fn rename_agents_to_bots(conn: &Connection) -> rusqlite::Result<()> {
    if has_table(conn, "agents")? && !has_table(conn, "bots")? {
        conn.execute_batch("ALTER TABLE agents RENAME TO bots;")?;
    }
    conn.execute_batch(
        "DROP INDEX IF EXISTS agents_workspace_idx;
         CREATE INDEX IF NOT EXISTS bots_workspace_idx ON bots (workspace_id);",
    )?;
    if has_column(conn, "sessions", "agent_id")? && !has_column(conn, "sessions", "bot_id")? {
        conn.execute_batch("ALTER TABLE sessions RENAME COLUMN agent_id TO bot_id;")?;
    }
    conn.execute_batch(
        "UPDATE sessions SET kind = 'bot' WHERE kind = 'agent';
         UPDATE messages
            SET extra_json = json_remove(json_set(extra_json, '$.from_bot', json_extract(extra_json, '$.from_agent')), '$.from_agent')
          WHERE json_valid(extra_json) AND json_type(extra_json, '$.from_agent') IS NOT NULL;
         INSERT OR IGNORE INTO app_state (key, value) SELECT 'bot:faces', value FROM app_state WHERE key = 'agent:faces';
         DELETE FROM app_state WHERE key = 'agent:faces';
         INSERT OR IGNORE INTO app_state (key, value) SELECT 'bot:avatar', value FROM app_state WHERE key = 'agent:avatar';
         DELETE FROM app_state WHERE key = 'agent:avatar';",
    )?;
    // The sidebar's kind filter names kinds by their stored spelling.
    if let Some(raw) = read_state(conn, "sidebar:prefs")? {
        if let Ok(mut prefs) = serde_json::from_str::<serde_json::Value>(&raw) {
            let mut changed = false;
            if let Some(kinds) = prefs.get_mut("hiddenKinds").and_then(|kinds| kinds.as_array_mut()) {
                for kind in kinds.iter_mut().filter(|kind| kind.as_str() == Some("agent")) {
                    *kind = serde_json::Value::String("bot".into());
                    changed = true;
                }
            }
            if changed {
                write_state(conn, "sidebar:prefs", Some(&prefs.to_string()))?;
            }
        }
    }
    Ok(())
}

/// Two words that shared one table. An agent is an identity Crew keeps — a
/// name, a description, an autonomy, its mailbox and its history; a session is
/// one provider CLI, and can be thrown away. `agents` takes the identity;
/// `sessions` keeps the CLIs, now with who started each one and how far its
/// transcript had got at its last event.
///
/// An agent keeps the session its turns already ran in, under the agent's own
/// id, so its transcript, its mailbox and its routines keep their keys and no
/// row that points at them moves. Each step checks before it acts: a database
/// wound back to an earlier version keeps whatever this left.
///
/// The names are the ones of its time: v25 renames them to bots. A database
/// wound back from there already keeps its identities in `bots`, so this
/// leaves them where they are and does only the rest.
pub(crate) fn split_agents_from_sessions(conn: &Connection) -> rusqlite::Result<()> {
    let renamed = has_table(conn, "bots")?;
    if !renamed {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS agents (
               id            TEXT PRIMARY KEY,
               workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
               name          TEXT NOT NULL,
               description   TEXT NOT NULL DEFAULT '',
               notifications INTEGER NOT NULL DEFAULT 1,
               autonomy      TEXT NOT NULL DEFAULT 'ask',
               created_at    INTEGER NOT NULL,
               updated_at    INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS agents_workspace_idx ON agents (workspace_id);
             INSERT OR IGNORE INTO agents
               (id, workspace_id, name, description, notifications, autonomy, created_at, updated_at)
             SELECT id, workspace_id, name, description, notifications, autonomy, created_at, updated_at
             FROM sessions WHERE kind = 'agent';",
        )?;
        // NULL defaults, so SQLite takes a column with a foreign key on it.
        if !has_column(conn, "sessions", "agent_id")? {
            conn.execute_batch("ALTER TABLE sessions ADD COLUMN agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE;")?;
        }
        conn.execute_batch("UPDATE sessions SET agent_id = id WHERE kind = 'agent' AND agent_id IS NULL;")?;
    }
    if !has_column(conn, "sessions", "parent_id")? {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN parent_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;")?;
    }
    if !has_column(conn, "sessions", "cursor")? {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN cursor INTEGER NOT NULL DEFAULT 0;")?;
    }
    if !has_column(conn, "sessions", "seen")? {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;")?;
    }
    conn.execute_batch("CREATE INDEX IF NOT EXISTS sessions_parent_idx ON sessions (parent_id) WHERE parent_id IS NOT NULL;")?;
    conn.execute_batch(crate::session_events::MIGRATION)
}

/// Small durable key/value for chrome that has to survive a restart: the active
/// workspace, the open tabs of each one.
pub fn get(store: &Store, key: String) -> Result<Option<String>, String> {
    store.with(|conn| read_state(conn, &key))
}

pub fn set(store: &Store, key: String, value: String) -> Result<(), String> {
    store.with(|conn| write_state(conn, &key, Some(&value)))
}

pub fn delete(store: &Store, key: String) -> Result<(), String> {
    store.with(|conn| write_state(conn, &key, None))
}

/// The keys that start with `prefix`, in order.
pub fn keys(store: &Store, prefix: String) -> Result<Vec<String>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT key FROM app_state WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key")?
            .query_map(params![prefix], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()
    })
}

pub fn read_state(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.prepare_cached("SELECT value FROM app_state WHERE key = ?1")?
        .query_row(params![key], |row| row.get::<_, String>(0))
        .optional()
}

pub fn write_state(conn: &Connection, key: &str, value: Option<&str>) -> rusqlite::Result<()> {
    match value {
        Some(value) => conn
            .prepare_cached(
                "INSERT INTO app_state (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            )?
            .execute(params![key, value]),
        None => conn.prepare_cached("DELETE FROM app_state WHERE key = ?1")?.execute(params![key]),
    }
    .map(|_| ())
}

/// One transaction, one fsync: row by row, a drag over twenty rows would sync twenty times.
pub fn set_order(conn: &Connection, table: &str, ids: &[String]) -> rusqlite::Result<()> {
    let sql = format!("UPDATE {table} SET sort_order = ?2 WHERE id = ?1");
    let tx = conn.unchecked_transaction()?;
    let mut stmt = tx.prepare_cached(&sql)?;
    for (index, id) in ids.iter().enumerate() {
        stmt.execute(params![id, index as i64])?;
    }
    drop(stmt);
    tx.commit()
}

/// A turn that was running when the daemon stopped left tool rows spinning.
///
/// The turn of a session Crew drives (a child, a bot, the user's own) is not
/// given up: it goes back to `starting`, and the daemon resumes it once it is
/// up (`TurnHost::resume_interrupted`), so whoever waits on it still gets a
/// report. A bot's or the user's whose letter was still being carried goes back
/// to idle instead: that letter is handed over again, and is the turn. So does
/// any other session.
pub(crate) fn settle_open_turns(conn: &Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare(
        "SELECT id, kind,
                EXISTS (SELECT 1 FROM mailbox
                         WHERE to_session = sessions.id AND claimed_at IS NOT NULL
                           AND delivered_at IS NULL AND disposed_at IS NULL)
           FROM sessions
         WHERE status IN ('working', 'background', 'needs-input')
            OR (kind IN ('child', 'bot', 'terminal') AND status = 'starting')",
    )?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, bool>(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    for (id, kind, carrying) in rows {
        let settled = crate::blocks::settle_turn(crate::messages::all(conn, &id)?, crew_protocol::ToolStatus::Interrupted);
        let mut prior = crate::messages::fingerprints(conn, &id)?;
        crate::messages::sync(conn, &id, &settled, &mut prior)?;
        let resumes = kind == "child" || (matches!(kind.as_str(), "bot" | "terminal") && !carrying);
        let status = if resumes { "starting" } else { "idle" };
        conn.execute("UPDATE sessions SET status = ?3, updated_at = ?2 WHERE id = ?1", params![id, now_millis(), status])?;
        tracing::info!(session_id = %id, kind = %kind, "store.settled_open_turn");
    }
    Ok(())
}

/// Whether the seeded design profile (`npm run app:design`) wants its working and
/// waiting rows left as seeded, with no live turn behind them (`CREW_KEEP_STATUS`).
/// Only a debug build honours it: a release build always settles what a stopped
/// daemon left open.
pub fn keep_status() -> bool {
    cfg!(debug_assertions) && std::env::var_os("CREW_KEEP_STATUS").is_some()
}

pub fn now_millis() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// A moment, written the way a model can do arithmetic on it: local time, and
/// the date as well as the clock. Without the date "yesterday" has nothing to
/// resolve against, and a turn is a fresh session that knows only what today is.
pub fn stamp(ms: i64) -> String {
    let secs = (ms / 1000) as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    unsafe {
        libc::localtime_r(&secs, &mut tm);
    }
    format!("{:04}-{:02}-{:02} {:02}:{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min)
}

#[cfg(test)]
mod migration_tests {
    use super::*;

    /// A database from before worktrees keeps every session, each one back in
    /// the workspace folder it always ran in.
    #[test]
    fn sessions_from_before_worktrees_stay_in_the_workspace_folder() {
        let dir = crate::test_dir::root().join(format!("crew-v17-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let id = {
            let store = Store::open(path.clone()).expect("first open");
            let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
            let session = crate::session::create(
                &store,
                workspace.id,
                "bot".into(),
                "Planner".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "ask".into(),
            )
            .expect("session");
            // Back to a v16 database: no column, no version row for it or anything after.
            store
                .with(|conn| {
                    conn.execute_batch(
                        "ALTER TABLE sessions DROP COLUMN worktree;
                         DELETE FROM schema_migrations WHERE version >= 17;",
                    )
                })
                .expect("downgrade");
            session.id
        };

        let store = Store::open(path).expect("reopen");

        let session = crate::session::get(&store, id).unwrap().expect("the session survived");
        assert_eq!(session.worktree, None);
        assert_eq!(crate::session::cwd(&store, &session).unwrap(), dir.to_string_lossy());
    }
}

#[cfg(test)]
mod split_tests {
    use super::*;

    fn fresh() -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = crate::test_dir::root().join(format!("crew-v23-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        (dir.join("crew.sqlite3"), dir)
    }

    /// A v22 database — agents and terminals in one table, the agent's
    /// identity on its session's row — comes out of migration 23 with the
    /// identity in `agents`, under the same id, and out of 25 with it in
    /// `bots`, nothing lost on the way: the transcript, the mailbox and the
    /// routine keep their keys.
    #[test]
    fn a_v22_database_keeps_every_bot_terminal_and_transcript() {
        let (path, dir) = fresh();
        let (bot, terminal) = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let bot = crate::session::create(
                &store,
                ws.id.clone(),
                "bot".into(),
                "Planner".into(),
                "claude".into(),
                "m".into(),
                "You keep the roadmap.".into(),
                "full".into(),
            )
            .expect("bot");
            let terminal = crate::session::create(
                &store,
                ws.id.clone(),
                "terminal".into(),
                "Refactor".into(),
                "codex".into(),
                "".into(),
                "".into(),
                "ask".into(),
            )
            .expect("terminal");
            let blocks = vec![crate::blocks::new_block(crew_protocol::BlockRole::User, "what did we decide?")];
            store.with(|conn| crate::messages::sync(conn, &bot.id, &blocks, &mut Vec::new())).expect("transcript");
            let from = crew_protocol::BotRef::bot(terminal.id.clone(), terminal.name.clone());
            crate::mailbox::enqueue(&store, &bot.id, &from, "a letter").expect("letter");
            // Back to v22: the identity on the session row, under the old
            // kind, and nothing else.
            store
                .with(|conn| {
                    conn.execute_batch(
                        "DROP TABLE session_events;
                         DROP INDEX sessions_parent_idx;
                         ALTER TABLE sessions DROP COLUMN bot_id;
                         ALTER TABLE sessions DROP COLUMN parent_id;
                         ALTER TABLE sessions DROP COLUMN cursor;
                         ALTER TABLE sessions DROP COLUMN seen;
                         DROP TABLE bots;
                         UPDATE sessions SET kind = 'agent' WHERE kind = 'bot';
                         DELETE FROM schema_migrations WHERE version >= 23;",
                    )
                })
                .expect("downgrade");
            (bot.id, terminal.id)
        };

        let store = Store::open(path).expect("reopen");

        let row = crate::session::get(&store, bot.clone()).unwrap().expect("the bot survived");
        assert_eq!(
            (row.kind.as_str(), row.bot_id.as_deref(), row.name.as_str(), row.description.as_str(), row.autonomy.as_str()),
            ("bot", Some(bot.as_str()), "Planner", "You keep the roadmap.", "full")
        );
        let shell = crate::session::get(&store, terminal.clone()).unwrap().expect("the terminal survived");
        assert_eq!((shell.kind.as_str(), shell.bot_id), ("terminal", None));
        let named: Vec<(String, String)> = store
            .with(|conn| {
                conn.prepare("SELECT id, name FROM bots")?.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect()
            })
            .unwrap();
        assert_eq!(named, vec![(bot.clone(), "Planner".to_string())], "a terminal became a bot, or the bot was lost");
        let transcript = store.with(|conn| crate::messages::all(conn, &bot)).unwrap();
        assert_eq!(transcript.len(), 1);
        assert_eq!(crate::mailbox::waiting_count(&store, &bot).unwrap(), 1);

        // Opening again changes nothing: every step looks before it acts.
        drop(store);
        let store = Store::open(dir.join("crew.sqlite3")).expect("third open");
        assert_eq!(crate::session::get(&store, bot).unwrap().unwrap().name, "Planner");
    }

    /// Identity is written where it lives: the bot's, to `bots`; a
    /// terminal's, to its own row. Deleting either id takes both rows.
    #[test]
    fn a_bots_identity_is_written_to_bots_and_goes_with_its_session() {
        let (path, dir) = fresh();
        let store = Store::open(path).expect("open");
        let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
        let bot = crate::session::create(
            &store,
            ws.id.clone(),
            "bot".into(),
            "Planner".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .expect("bot");
        crate::session::update(
            &store,
            bot.id.clone(),
            "Architect".into(),
            "codex".into(),
            "gpt".into(),
            "Design it.".into(),
            false,
            "full".into(),
        )
        .expect("update");
        crate::session::rename(&store, bot.id.clone(), "Lead".into()).expect("rename");
        let (name, description, autonomy, notifications): (String, String, String, bool) = store
            .with(|conn| {
                conn.query_row(
                    "SELECT name, description, autonomy, notifications FROM bots WHERE id = ?1",
                    params![bot.id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
            })
            .unwrap();
        assert_eq!(
            (name.as_str(), description.as_str(), autonomy.as_str(), notifications),
            ("Lead", "Design it.", "full", false)
        );
        let row = crate::session::get(&store, bot.id.clone()).unwrap().unwrap();
        assert_eq!((row.name.as_str(), row.provider.as_str(), row.autonomy.as_str()), ("Lead", "codex", "full"));

        crate::session::delete(&store, bot.id.clone()).expect("delete");
        assert!(crate::session::get(&store, bot.id.clone()).unwrap().is_none());
        let left: i64 = store.with(|conn| conn.query_row("SELECT COUNT(*) FROM bots", [], |row| row.get(0))).unwrap();
        assert_eq!(left, 0, "the bot outlived its session's deletion");
    }

    /// A child names who started it; deleting the parent leaves the child, the
    /// user's now, with its transcript.
    #[test]
    fn a_child_outlives_its_parent_as_the_users() {
        let (path, dir) = fresh();
        let store = Store::open(path).expect("open");
        let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
        let parent = crate::session::create(
            &store,
            ws.id.clone(),
            "terminal".into(),
            "Shell".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "full".into(),
        )
        .expect("terminal");
        let child = crate::session::create_child(
            &store,
            ws.id.clone(),
            "codex: fix".into(),
            "codex".into(),
            "m".into(),
            "full".into(),
            None,
            Some(parent.id.clone()),
        )
        .expect("child");
        assert_eq!((child.kind.as_str(), child.status.as_str()), ("child", "starting"));
        assert_eq!(crate::session::get(&store, child.id.clone()).unwrap().unwrap().parent_id, Some(parent.id.clone()));
        crate::session::delete(&store, parent.id).expect("delete");
        let orphan = crate::session::get(&store, child.id).unwrap().expect("the child went with its parent");
        assert_eq!(orphan.parent_id, None);
    }
}

#[cfg(test)]
mod rename_tests {
    use super::*;

    /// A v24 database — identities in `agents`, sessions pointing at them by
    /// `agent_id`, the old kind, the old sender key on a message and the
    /// window's old keys — comes out of migration 25 speaking of bots
    /// everywhere, with the foreign keys following the table.
    #[test]
    fn a_v24_database_comes_out_of_25_with_bots() {
        let dir = crate::test_dir::root().join(format!("crew-v25-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let (bot, child, terminal) = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let bot = crate::session::create(
                &store,
                ws.id.clone(),
                "bot".into(),
                "Planner".into(),
                "claude".into(),
                "m".into(),
                "You keep the roadmap.".into(),
                "full".into(),
            )
            .expect("bot");
            let terminal = crate::session::create(
                &store,
                ws.id.clone(),
                "terminal".into(),
                "Shell".into(),
                "claude".into(),
                "".into(),
                "".into(),
                "ask".into(),
            )
            .expect("terminal");
            let child = crate::session::create_child(
                &store,
                ws.id.clone(),
                "codex: fix".into(),
                "codex".into(),
                "m".into(),
                "full".into(),
                None,
                Some(bot.id.clone()),
            )
            .expect("child");
            let mut letter = crate::blocks::new_block(crew_protocol::BlockRole::User, "the branch is green");
            letter.from_bot = Some(crew_protocol::BotRef::bot(bot.id.clone(), "Planner"));
            store
                .with(|conn| {
                    // A child that runs for the bot, so the column carries a value across.
                    conn.execute("UPDATE sessions SET bot_id = ?2 WHERE id = ?1", params![child.id, bot.id])?;
                    crate::messages::sync(conn, &child.id, &[letter], &mut Vec::new())?;
                    write_state(conn, "bot:faces", Some(r#"{"x":{"seed":"y"}}"#))?;
                    write_state(conn, "bot:avatar", Some("robot"))?;
                    write_state(conn, "sidebar:prefs", Some(r#"{"hiddenKinds":["bot","terminal"],"hiddenProviders":["codex"]}"#))
                })
                .expect("seed");
            // Back to v24: every name as it was before the rename.
            store
                .with(|conn| {
                    conn.execute_batch(
                        r#"ALTER TABLE bots RENAME TO agents;
                         DROP INDEX bots_workspace_idx;
                         CREATE INDEX agents_workspace_idx ON agents (workspace_id);
                         ALTER TABLE sessions RENAME COLUMN bot_id TO agent_id;
                         UPDATE sessions SET kind = 'agent' WHERE kind = 'bot';
                         UPDATE messages
                            SET extra_json = json_remove(json_set(extra_json, '$.from_agent', json_extract(extra_json, '$.from_bot')), '$.from_bot')
                          WHERE json_type(extra_json, '$.from_bot') IS NOT NULL;
                         UPDATE app_state SET key = 'agent:faces' WHERE key = 'bot:faces';
                         UPDATE app_state SET key = 'agent:avatar' WHERE key = 'bot:avatar';
                         UPDATE app_state SET value = '{"hiddenKinds":["agent","terminal"],"hiddenProviders":["codex"]}'
                          WHERE key = 'sidebar:prefs';
                         DELETE FROM schema_migrations WHERE version >= 25;"#,
                    )
                })
                .expect("downgrade");
            let old = store
                .with(|conn| {
                    Ok((
                        has_column(conn, "sessions", "agent_id")?,
                        conn.query_row("SELECT extra_json FROM messages WHERE session_id = ?1", params![child.id], |row| {
                            row.get::<_, String>(0)
                        })?,
                    ))
                })
                .expect("v24");
            assert!(old.0 && old.1.contains("from_agent"), "the downgrade did not reach v24: {old:?}");
            (bot.id, child.id, terminal.id)
        };

        let store = Store::open(path.clone()).expect("reopen");

        let (tables, columns, references, version): (Vec<String>, Vec<String>, Vec<String>, i64) = store
            .with(|conn| {
                let names = |sql: &str| -> rusqlite::Result<Vec<String>> {
                    conn.prepare(sql)?.query_map([], |row| row.get(0))?.collect()
                };
                Ok((
                    names("SELECT name FROM sqlite_master WHERE name IN ('agents', 'bots', 'agents_workspace_idx', 'bots_workspace_idx') ORDER BY name")?,
                    names("SELECT name FROM pragma_table_info('sessions') WHERE name IN ('agent_id', 'bot_id')")?,
                    names("SELECT DISTINCT \"table\" FROM pragma_foreign_key_list('sessions') ORDER BY 1")?,
                    conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0))?,
                ))
            })
            .unwrap();
        assert_eq!(tables, ["bots", "bots_workspace_idx"]);
        assert_eq!(columns, ["bot_id"]);
        assert_eq!(references, ["bots", "sessions", "workspaces"], "a foreign key still points at the old table");
        assert!(version >= 25, "{version}");

        let row = crate::session::get(&store, bot.clone()).unwrap().expect("the bot survived");
        assert_eq!(
            (row.kind.as_str(), row.bot_id.as_deref(), row.name.as_str(), row.description.as_str()),
            ("bot", Some(bot.as_str()), "Planner", "You keep the roadmap.")
        );
        let ran = crate::session::get(&store, child.clone()).unwrap().expect("the child survived");
        assert_eq!(
            (ran.kind.as_str(), ran.bot_id.as_deref(), ran.parent_id.as_deref()),
            ("child", Some(bot.as_str()), Some(bot.as_str()))
        );
        assert_eq!(crate::session::get(&store, terminal).unwrap().expect("terminal").kind, "terminal");

        let transcript = store.with(|conn| crate::messages::all(conn, &child)).unwrap();
        assert_eq!(
            transcript[0].from_bot.as_ref().map(|from| (from.id.as_str(), from.name.as_str())),
            Some((bot.as_str(), "Planner"))
        );
        let extra: String = store
            .with(|conn| {
                conn.query_row("SELECT extra_json FROM messages WHERE session_id = ?1", params![child], |row| row.get(0))
            })
            .unwrap();
        assert!(!extra.contains("from_agent"), "{extra}");

        assert_eq!(get(&store, "bot:faces".into()).unwrap().as_deref(), Some(r#"{"x":{"seed":"y"}}"#));
        assert_eq!(crate::settings::get(&store, "bot:avatar").unwrap().as_deref(), Some("robot"));
        assert_eq!(get(&store, "agent:faces".into()).unwrap(), None);
        assert_eq!(get(&store, "agent:avatar".into()).unwrap(), None);
        let prefs: serde_json::Value = serde_json::from_str(&get(&store, "sidebar:prefs".into()).unwrap().unwrap()).unwrap();
        assert_eq!(prefs, serde_json::json!({ "hiddenKinds": ["bot", "terminal"], "hiddenProviders": ["codex"] }));

        // The foreign key follows the table: a bot deleted takes the sessions
        // that run for it.
        store.with(|conn| conn.execute("DELETE FROM bots WHERE id = ?1", params![bot])).unwrap();
        assert!(crate::session::get(&store, child.clone()).unwrap().is_none(), "the child outlived its bot");

        // Opening again changes nothing: every step looks before it acts.
        drop(store);
        let store = Store::open(path).expect("third open");
        let prefs = get(&store, "sidebar:prefs".into()).unwrap().unwrap();
        assert!(prefs.contains(r#""bot""#), "{prefs}");
    }
}

#[cfg(test)]
mod lifecycle_tests {
    use super::*;

    /// A v25 database: letters with no kind and no lifecycle, delivered ones
    /// marked by `delivered_at` alone. Migration 26 gives each a kind (a
    /// letter a child left its parent is a report, of the child's last event
    /// before it), counts the delivered as claimed and delivered, and leaves
    /// the waiting ones pending.
    #[test]
    fn a_v25_database_comes_out_of_26_with_kinds_and_states() {
        let dir = crate::test_dir::root().join(format!("crew-v26-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let (bot, child, shell) = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let bot = crate::session::create(
                &store,
                ws.id.clone(),
                "bot".into(),
                "Planner".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("bot");
            let shell = crate::session::create(
                &store,
                ws.id.clone(),
                "terminal".into(),
                "Shell".into(),
                "claude".into(),
                "".into(),
                "".into(),
                "ask".into(),
            )
            .expect("terminal");
            let child = crate::session::create_child(
                &store,
                ws.id.clone(),
                "codex: fix".into(),
                "codex".into(),
                "m".into(),
                "full".into(),
                None,
                Some(bot.id.clone()),
            )
            .expect("child");
            crate::session_events::record(&store, &child.id, 4, "turn", "completed", "done", None).expect("event");
            // Back to v25, and the letters written the way v25 wrote them.
            store
                .with(|conn| {
                    conn.execute_batch(
                        "DROP INDEX mailbox_pending_idx;
                         CREATE INDEX mailbox_waiting_idx ON mailbox (to_session, at) WHERE delivered_at IS NULL;
                         ALTER TABLE mailbox DROP COLUMN kind;
                         ALTER TABLE mailbox DROP COLUMN event_cursor;
                         ALTER TABLE mailbox DROP COLUMN claimed_at;
                         ALTER TABLE mailbox DROP COLUMN disposed_at;
                         ALTER TABLE sessions DROP COLUMN launched_by;
                         ALTER TABLE sessions DROP COLUMN user_seen;
                         DELETE FROM schema_migrations WHERE version >= 26;",
                    )?;
                    let at = now_millis();
                    let letter = conn.prepare(
                        "INSERT INTO mailbox (id, to_session, from_session, from_name, text, at, from_kind, delivered_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    )?;
                    let mut letter = letter;
                    letter.execute(params![
                        "report",
                        bot.id,
                        child.id,
                        "codex: fix",
                        "Its turn ended.",
                        at,
                        "session",
                        None::<i64>
                    ])?;
                    letter.execute(params!["read", bot.id, shell.id, "Shell", "old news", at - 10, "terminal", Some(at - 5)])?;
                    letter.execute(params![
                        "waiting",
                        bot.id,
                        shell.id,
                        "Shell",
                        "tests pass",
                        at + 1,
                        "terminal",
                        None::<i64>
                    ])?;
                    Ok(())
                })
                .expect("downgrade");
            (bot.id, child.id, shell.id)
        };

        let store = Store::open(path).expect("reopen");
        let version: i64 =
            store.with(|conn| conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0))).unwrap();
        assert!(version >= 26, "{version}");
        let rows: Vec<(String, String, Option<i64>, bool, bool, bool)> = store
            .with(|conn| {
                conn.prepare(
                    "SELECT id, kind, event_cursor, claimed_at IS NOT NULL, delivered_at IS NOT NULL, disposed_at IS NOT NULL
                       FROM mailbox ORDER BY id",
                )?
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)))?
                .collect()
            })
            .unwrap();
        assert_eq!(
            rows,
            [
                ("read".to_string(), "message".to_string(), None, true, true, false),
                ("report".to_string(), "report".to_string(), Some(4), false, false, false),
                ("waiting".to_string(), "message".to_string(), None, false, false, false),
            ]
        );
        let waiting: Vec<String> = crate::mailbox::waiting(&store, &bot).unwrap().into_iter().map(|letter| letter.id).collect();
        assert_eq!(waiting, ["report", "waiting"]);
        let (columns, index): (Vec<String>, Vec<String>) = store
            .with(|conn| {
                let names = |sql: &str| -> rusqlite::Result<Vec<String>> {
                    conn.prepare(sql)?.query_map([], |row| row.get(0))?.collect()
                };
                Ok((
                    names(
                        "SELECT name FROM pragma_table_info('sessions') WHERE name IN ('launched_by', 'user_seen') ORDER BY name",
                    )?,
                    names("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'mailbox_%' ORDER BY name")?,
                ))
            })
            .unwrap();
        assert_eq!(columns, ["launched_by", "user_seen"]);
        assert_eq!(index, ["mailbox_from_idx", "mailbox_from_remote_idx", "mailbox_pending_idx", "mailbox_to_idx"]);
        // The new reference holds: whoever handed a session over can go.
        store.with(|conn| conn.execute("UPDATE sessions SET launched_by = ?2 WHERE id = ?1", params![shell, child])).unwrap();
        crate::session::delete(&store, child).unwrap();
        let handed: Option<String> = store
            .with(|conn| conn.query_row("SELECT launched_by FROM sessions WHERE id = ?1", params![shell], |row| row.get(0)))
            .unwrap();
        assert_eq!(handed, None);

        // Opening again changes nothing.
        drop(store);
        let store = Store::open(dir.join("crew.sqlite3")).expect("third open");
        assert_eq!(crate::mailbox::waiting_count(&store, &bot).unwrap(), 2);
    }
}

#[cfg(test)]
mod acp_tests {
    use super::*;

    /// A v26 database with Cursor sessions of every kind. Migration 27 drops
    /// the `-p` chat of each Cursor child, marks the ones that had one for the
    /// note, and leaves everything else as it was. It is run on its own here:
    /// migration 57, which follows it on an old database, retires Cursor.
    #[test]
    fn a_v26_database_comes_out_of_27_with_its_cursor_children_unbound() {
        let dir = crate::test_dir::root().join(format!("crew-v27-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let ids = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let make = |kind: &str, provider: &str, bound: Option<&str>| {
                let row = if kind == "child" {
                    crate::session::create_child(
                        &store,
                        ws.id.clone(),
                        format!("{provider}: x"),
                        provider.into(),
                        "m".into(),
                        "full".into(),
                        None,
                        None,
                    )
                } else {
                    crate::session::create(
                        &store,
                        ws.id.clone(),
                        kind.into(),
                        "x".into(),
                        provider.into(),
                        "m".into(),
                        "".into(),
                        "full".into(),
                    )
                }
                .expect("session");
                if let Some(bound) = bound {
                    crate::session::set_provider_session(&store, row.id.clone(), bound.into()).unwrap();
                }
                row.id
            };
            let ids = [
                make("child", "cursor", Some("chat-1")),
                make("child", "cursor", None),
                make("bot", "cursor", Some("chat-2")),
                make("terminal", "cursor", Some("chat-3")),
                make("child", "codex", Some("thread-1")),
            ];
            store.with(cursor_children_to_acp).expect("migration 27");
            ids
        };

        let store = Store::open(path.clone()).expect("reopen");
        let bound = |id: &str| crate::session::get(&store, id.to_string()).unwrap().unwrap().provider_session_id;
        let noted = |id: &str| get(&store, format!("{CURSOR_ACP_NOTE}{id}")).unwrap();
        assert_eq!(bound(&ids[0]), None);
        assert_eq!(noted(&ids[0]).as_deref(), Some("chat-1"));
        assert_eq!((bound(&ids[1]), noted(&ids[1])), (None, None));
        assert_eq!((bound(&ids[2]).as_deref(), noted(&ids[2])), (Some("chat-2"), None), "a bot never resumed");
        // A terminal keeps its chat: migration 38 is the one that moves it.
        assert_eq!((bound(&ids[3]).as_deref(), noted(&ids[3])), (Some("chat-3"), None));
        assert_eq!((bound(&ids[4]).as_deref(), noted(&ids[4])), (Some("thread-1"), None));

        // Opening again changes nothing: a child bound over ACP since keeps it.
        crate::session::set_provider_session(&store, ids[1].clone(), "acp-1".into()).unwrap();
        drop(store);
        let store = Store::open(path).expect("third open");
        let bound = crate::session::get(&store, ids[1].clone()).unwrap().unwrap().provider_session_id;
        assert_eq!(bound.as_deref(), Some("acp-1"));
        assert!(get(&store, format!("{CURSOR_ACP_NOTE}{}", ids[0])).unwrap().is_some());
    }
}

#[cfg(test)]
mod retire_cursor_tests {
    use super::*;

    /// A v56 database that used Cursor. Migration 57 moves a Cursor bot to
    /// Grok on Grok's own model and effort, with no conversation; forgets
    /// Cursor's usage, cache windows and server settings; and leaves the
    /// user's Cursor sessions and subagents where they are, to be read, with
    /// the note that names the chat their history is read from.
    #[test]
    fn a_v56_database_comes_out_of_57_with_cursor_retired() {
        let dir = crate::test_dir::root().join(format!("crew-v57-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let (bot, claude_bot, terminal, child) = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let make = |kind: &str, provider: &str, model: &str, bound: &str| {
                let row = crate::session::create(
                    &store,
                    ws.id.clone(),
                    kind.into(),
                    "x".into(),
                    provider.into(),
                    model.into(),
                    "".into(),
                    "full".into(),
                )
                .expect("session");
                crate::session::set_provider_session(&store, row.id.clone(), bound.into()).unwrap();
                store.with(|conn| conn.execute("UPDATE sessions SET effort = 'high' WHERE id = ?1", params![row.id])).unwrap();
                row.id
            };
            let bot = make("bot", "cursor", "grok-4.7-high", "chat-b");
            let claude_bot = make("bot", "claude", "claude-opus-5-5", "claude-b");
            let terminal = make("terminal", "cursor", "auto", "chat-t");
            let child = crate::session::create_child(
                &store,
                ws.id.clone(),
                "cursor: x".into(),
                "cursor".into(),
                "auto".into(),
                "full".into(),
                None,
                None,
            )
            .expect("child")
            .id;
            store
                .with(|conn| {
                    conn.execute_batch(
                        "INSERT INTO usage_readings (provider, account, reading, updated_at)
                              VALUES ('cursor', '', '{}', 1), ('claude', '', '{}', 1);
                         INSERT INTO usage_history (provider, account, day, percent)
                              VALUES ('cursor', '', '2026-11-01', 10), ('claude', '', '2026-11-01', 10);
                         INSERT INTO usage_tokens (provider, day, model, input, output, cache_write, cache_read)
                              VALUES ('cursor', '2026-11-01', 'auto', 1, 1, 0, 0), ('codex', '2026-11-01', 'gpt', 1, 1, 0, 0);
                         INSERT INTO usage_tokens_read (provider, next_day)
                              VALUES ('cursor', '2026-11-02'), ('codex', '2026-11-02');
                         INSERT INTO cache_windows (provider, model, window_ms, updated_at)
                              VALUES ('cursor', 'auto', 1, 1), ('grok', 'grok-4.7', 1, 1);",
                    )
                })
                .expect("usage");
            for key in [
                format!("{CURSOR_ACP_NOTE}{child}"),
                "provider_servers:cursor_dirs".into(),
                "provider_servers:off:cursor".into(),
                "provider_servers:off:grok".into(),
            ] {
                set(&store, key, "[\"x\"]".into()).expect("state");
            }
            store.with(|conn| conn.execute_batch("DELETE FROM schema_migrations WHERE version >= 57;")).expect("downgrade");
            (bot, claude_bot, terminal, child)
        };

        let store = Store::open(path.clone()).expect("reopen");
        let raw = |id: &str| {
            store
                .with(|conn| {
                    conn.query_row(
                        "SELECT provider, provider_session_id, model, effort FROM sessions WHERE id = ?1",
                        params![id],
                        |row| {
                            Ok((
                                row.get::<_, String>(0)?,
                                row.get::<_, Option<String>>(1)?,
                                row.get::<_, String>(2)?,
                                row.get::<_, String>(3)?,
                            ))
                        },
                    )
                })
                .unwrap()
        };
        assert_eq!(raw(&bot), ("grok".into(), None, String::new(), String::new()), "the bot moves on Grok's defaults");
        assert_eq!(
            crate::session::get(&store, bot.clone()).unwrap().unwrap().model,
            crate::tools::unnamed_model("grok"),
            "an empty model reads as Grok's own"
        );
        assert_eq!(raw(&claude_bot), ("claude".into(), Some("claude-b".into()), "claude-opus-5-5".into(), "high".into()));
        assert_eq!(raw(&terminal), ("cursor".into(), Some("chat-t".into()), "auto".into(), "high".into()), "left to be read");
        assert_eq!(raw(&child).0, "cursor");

        let providers = |table: &str| -> Vec<String> {
            store
                .with(|conn| {
                    conn.prepare(&format!("SELECT DISTINCT provider FROM {table} ORDER BY provider"))?
                        .query_map([], |row| row.get(0))?
                        .collect()
                })
                .unwrap()
        };
        assert_eq!(providers("usage_readings"), ["claude"]);
        assert_eq!(providers("usage_history"), ["claude"]);
        assert_eq!(providers("usage_tokens"), ["codex"]);
        assert_eq!(providers("usage_tokens_read"), ["codex"]);
        assert_eq!(providers("cache_windows"), ["grok"]);
        assert!(get(&store, format!("{CURSOR_ACP_NOTE}{child}")).unwrap().is_some(), "history import reads it");
        assert_eq!(get(&store, "provider_servers:cursor_dirs".into()).unwrap(), None);
        assert_eq!(get(&store, "provider_servers:off:cursor".into()).unwrap(), None);
        assert!(get(&store, "provider_servers:off:grok".into()).unwrap().is_some(), "Grok's own stays");

        // Opening again changes nothing.
        drop(store);
        let store = Store::open(path).expect("third open");
        assert_eq!(crate::session::get(&store, terminal).unwrap().unwrap().provider, "cursor");
    }
}

#[cfg(test)]
mod thread_index_tests {
    use super::*;

    /// A v27 database has no index on the mailbox but the pending one.
    /// Migration 28 adds the two a thread reads by, and a thread's query
    /// uses them rather than scanning the box.
    #[test]
    fn a_v27_database_comes_out_of_28_with_the_thread_indexes() {
        let dir = crate::test_dir::root().join(format!("crew-v28-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        {
            let store = Store::open(path.clone()).expect("open");
            store
                .with(|conn| {
                    conn.execute_batch(
                        "DROP INDEX mailbox_to_idx;
                         DROP INDEX mailbox_from_idx;
                         DELETE FROM schema_migrations WHERE version >= 28;",
                    )
                })
                .expect("downgrade");
        }
        let store = Store::open(path).expect("reopen");
        let (version, index, plan): (i64, Vec<String>, Vec<String>) = store
            .with(|conn| {
                Ok((
                    conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0))?,
                    conn.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'mailbox_%' ORDER BY name")?
                        .query_map([], |row| row.get(0))?
                        .collect::<rusqlite::Result<_>>()?,
                    conn.prepare(
                        "EXPLAIN QUERY PLAN SELECT id FROM mailbox
                          WHERE (from_session = 'a' AND to_session = 'b') OR (from_session = 'b' AND to_session = 'a')",
                    )?
                    .query_map([], |row| row.get(3))?
                    .collect::<rusqlite::Result<_>>()?,
                ))
            })
            .unwrap();
        assert!(version >= 28, "{version}");
        assert_eq!(index, ["mailbox_from_idx", "mailbox_from_remote_idx", "mailbox_pending_idx", "mailbox_to_idx"]);
        assert!(plan.iter().all(|step| !step.starts_with("SCAN mailbox")), "{plan:?}");
    }
}

#[cfg(test)]
mod view_tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    /// A new database has no view column (every session is a chat), and the
    /// queue columns migration 30 added.
    #[test]
    fn a_fresh_database_has_no_view_column_and_keeps_the_queue_columns() {
        let dir = temp_dir("v38-fresh");
        let store = Store::open(dir.join("crew.sqlite3")).expect("open");
        assert!(!store.with(|conn| has_column(conn, "sessions", "view")).unwrap());
        let mailbox: Vec<String> = store
            .with(|conn| {
                conn.prepare(
                    "SELECT name FROM pragma_table_info('mailbox') WHERE name IN ('files_json', 'queue_order') ORDER BY name",
                )?
                .query_map([], |row| row.get(0))?
                .collect()
            })
            .unwrap();
        assert_eq!(mailbox, ["files_json", "queue_order"]);
    }

    /// A v37 database with sessions in the terminal view. Migration 38 drops
    /// the column and the setting. Claude, Codex and opencode sessions keep the
    /// conversation they were in (the chat resumes it); a Cursor terminal's
    /// chat cannot be loaded over ACP, so it is marked like a child's was in
    /// migration 27 and starts anew; a Cursor session already in the chat is
    /// untouched. It is run on its own here: migration 57, which follows it on
    /// an old database, retires Cursor.
    #[test]
    fn a_v37_database_moves_its_terminal_view_sessions_into_the_chat() {
        let dir = temp_dir("v38");
        let path = dir.join("crew.sqlite3");
        let ids = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let make = |provider: &str, bound: &str, view: &str| {
                let id = crate::session::create(
                    &store,
                    ws.id.clone(),
                    "terminal".into(),
                    provider.into(),
                    provider.into(),
                    "m".into(),
                    "".into(),
                    "full".into(),
                )
                .expect("session")
                .id;
                store
                    .with(|conn| {
                        conn.execute(
                            "UPDATE sessions SET provider_session_id = ?2, view = ?3 WHERE id = ?1",
                            params![id, bound, view],
                        )
                    })
                    .expect("set");
                id
            };
            store
                .with(|conn| conn.execute_batch("ALTER TABLE sessions ADD COLUMN view TEXT NOT NULL DEFAULT 'terminal';"))
                .expect("view column");
            let ids = [
                make("claude", "claude-1", "terminal"),
                make("codex", "rollout-1", "terminal"),
                make("opencode", "ses_1", "terminal"),
                make("cursor", "cli-chat", "terminal"),
                make("cursor", "acp-chat", "chat"),
            ];
            set(&store, "sessions:view".into(), "chat".into()).expect("setting");
            store.with(|conn| conn.execute_batch(crate::session::MIGRATION_V38)).expect("migration 38");
            ids
        };

        let store = Store::open(path.clone()).expect("reopen");
        assert!(!store.with(|conn| has_column(conn, "sessions", "view")).unwrap());
        let bound: Vec<Option<String>> =
            ids.iter().map(|id| crate::session::get(&store, id.clone()).unwrap().expect("row").provider_session_id).collect();
        assert_eq!(
            bound,
            [Some("claude-1".into()), Some("rollout-1".into()), Some("ses_1".into()), None, Some("acp-chat".into())]
        );
        assert_eq!(get(&store, format!("{CURSOR_ACP_NOTE}{}", ids[3])).unwrap().as_deref(), Some("cli-chat"));
        assert_eq!(get(&store, format!("{CURSOR_ACP_NOTE}{}", ids[4])).unwrap(), None);
        assert_eq!(get(&store, "sessions:view".into()).unwrap(), None);
        // Opening again changes nothing.
        drop(store);
        let store = Store::open(path).expect("third open");
        let again = crate::session::get(&store, ids[0].clone()).unwrap().expect("row");
        assert_eq!(again.provider_session_id.as_deref(), Some("claude-1"));
    }
}

#[cfg(test)]
mod background_entries_tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    /// A v30 database has no table for background entries. Migration 31 adds
    /// it, empty, and opening again changes nothing: the entries written in
    /// between are still there, and go with their session.
    #[test]
    fn a_v30_database_gains_the_background_entries_table() {
        let dir = temp_dir("v31");
        let path = dir.join("crew.sqlite3");
        let id = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let session = crate::session::create(
                &store,
                ws.id,
                "terminal".into(),
                "x".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("session");
            store
                .with(|conn| {
                    conn.execute_batch("DROP TABLE background_entries; DELETE FROM schema_migrations WHERE version >= 31;")
                })
                .expect("downgrade");
            session.id
        };

        let store = Store::open(path.clone()).expect("reopen");
        let version: i64 =
            store.with(|conn| conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0))).unwrap();
        assert!(version >= 31, "{version}");
        let rows: i64 =
            store.with(|conn| conn.query_row("SELECT COUNT(*) FROM background_entries", [], |row| row.get(0))).unwrap();
        assert_eq!(rows, 0);

        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO background_entries (session_id, position, id, entry_json) VALUES (?1, 0, 'b1', '{}')",
                    params![id],
                )
            })
            .expect("insert");
        drop(store);
        let store = Store::open(path).expect("third open");
        let rows: i64 =
            store.with(|conn| conn.query_row("SELECT COUNT(*) FROM background_entries", [], |row| row.get(0))).unwrap();
        assert_eq!(rows, 1, "opening again left the entries alone");
        crate::session::delete(&store, id).expect("delete");
        let rows: i64 =
            store.with(|conn| conn.query_row("SELECT COUNT(*) FROM background_entries", [], |row| row.get(0))).unwrap();
        assert_eq!(rows, 0, "the session took its entries with it");
    }

    /// A v31 database has no column for what a letter asks of the provider.
    /// Migration 32 adds it, and the letters already in the box read as asking
    /// for nothing.
    #[test]
    fn a_v31_database_gains_the_dispatch_column_and_its_letters_ask_for_nothing() {
        let dir = temp_dir("v32");
        let path = dir.join("crew.sqlite3");
        let to = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let session = crate::session::create(
                &store,
                ws.id,
                "terminal".into(),
                "x".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("session");
            crate::mailbox::enqueue(&store, &session.id, &crate::mailbox::user(), "before").expect("enqueue");
            store
                .with(|conn| {
                    conn.execute_batch(
                        "ALTER TABLE mailbox DROP COLUMN dispatch_json; DELETE FROM schema_migrations WHERE version >= 32;",
                    )
                })
                .expect("downgrade");
            session.id
        };

        let store = Store::open(path).expect("reopen");
        let version: i64 =
            store.with(|conn| conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0))).unwrap();
        assert!(version >= 32, "{version}");
        let waiting = crate::mailbox::waiting(&store, &to).expect("waiting");
        assert_eq!((waiting.len(), waiting[0].dispatch.clone()), (1, None));
    }
}

#[cfg(test)]
mod stamp_tests {
    #[test]
    fn a_stamp_carries_the_date_and_the_clock() {
        let out = super::stamp(super::now_millis());
        assert_eq!(out.len(), 16, "{out}");
        assert_eq!(&out[4..5], "-");
        assert_eq!(&out[10..11], " ");
        assert_eq!(&out[13..14], ":");
    }
}

#[cfg(test)]
mod archived_column_tests {
    use super::*;

    /// A database that had migration 36 has the `archived` column; 37 takes it
    /// out and the session rows survive it.
    #[test]
    fn a_v36_database_loses_the_archived_column_and_keeps_its_sessions() {
        let dir = crate::test_dir::root().join(format!("crew-v37-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let id = {
            let store = Store::open(path.clone()).expect("open");
            let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
            let session = crate::session::create(
                &store,
                ws.id,
                "terminal".into(),
                "x".into(),
                "claude".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("session");
            store
                .with(|conn| {
                    conn.execute_batch(crate::session::MIGRATION_V36)?;
                    conn.execute_batch("DELETE FROM schema_migrations WHERE version >= 37;")
                })
                .expect("downgrade");
            session.id
        };
        let store = Store::open(path).expect("reopen");
        let has = store.with(|conn| has_column(conn, "sessions", "archived")).expect("column");
        assert!(!has, "the column is gone");
        assert!(crate::session::get(&store, id).expect("get").is_some());
    }
}

#[cfg(test)]
mod trace_tests {
    use super::*;
    use crate::trace::capture;

    /// A turn a stopped daemon left open is settled when the store is opened again: one line for each
    /// session, by id and kind, and none for a session that was at rest.
    #[test]
    fn opening_a_database_traces_each_turn_it_had_to_settle() {
        capture::install();
        let dir = crate::test_dir::root().join(format!("crew-store-settle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let (working, child, resting, carrying) = {
            let store = Store::open(path.clone()).expect("open");
            let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
            let bot = |name: &str| {
                crate::session::create(
                    &store,
                    workspace.id.clone(),
                    "bot".into(),
                    name.into(),
                    "claude".into(),
                    "m".into(),
                    "".into(),
                    "ask".into(),
                )
                .expect("session")
                .id
            };
            let (working, resting) = (bot("Working"), bot("Resting"));
            crate::session::set_status(&store, working.clone(), "working".into()).expect("status");
            let child = crate::session::create_child(
                &store,
                workspace.id.clone(),
                "codex: fix".into(),
                "codex".into(),
                "m".into(),
                "full".into(),
                None,
                Some(working.clone()),
            )
            .expect("child")
            .id;
            crate::session::set_status(&store, child.clone(), "working".into()).expect("status");
            let carrying = bot("Carrying");
            crate::session::set_status(&store, carrying.clone(), "working".into()).expect("status");
            crate::mailbox::record_claimed(&store, &carrying, &crate::mailbox::user(), "do it").expect("letter");
            (working, child, resting, carrying)
        };
        let store = Store::open(path).expect("reopen");
        let bot = capture::expect("store.settled_open_turn", "session_id", &working);
        assert_eq!((bot.level, bot.get("kind")), (tracing::Level::INFO, Some("bot")));
        assert_eq!(capture::expect("store.settled_open_turn", "session_id", &child).get("kind"), Some("child"));
        assert!(capture::find("store.settled_open_turn", "session_id", &resting).is_empty());
        // Neither turn is given up: the bot and the child wait to be resumed.
        let status = |id: &str| crate::session::get(&store, id.to_string()).unwrap().expect("session").status;
        assert_eq!((status(&working).as_str(), status(&child).as_str()), ("starting", "starting"));
        assert_eq!(status(&resting), "idle");
        // The letter it carried is its turn, handed over again: nothing to resume beside it.
        assert_eq!(status(&carrying), "idle");
        assert_eq!(crate::mailbox::waiting_count(&store, &carrying), Ok(1));
    }

    /// A database made now was migrated from nothing; one opened again, from where it was left;
    /// one that is not a database is a line with the step that failed.
    #[test]
    fn opening_a_database_traces_the_versions_it_migrated_and_why_it_could_not() {
        capture::install();
        let dir = crate::test_dir::root().join(format!("crew-store-trace-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("crew.sqlite3");
        let latest = {
            let store = Store::open(path.clone()).expect("open");
            store
                .with(|conn| conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get::<_, i64>(0)))
                .expect("latest")
        };
        let fresh = capture::all("store.migrated")
            .into_iter()
            .any(|e| e.get("from") == Some("0") && e.get("to") == Some(latest.to_string().as_str()));
        assert!(fresh, "{:?}", capture::all("store.migrated"));
        // One step behind: only that step is a migration.
        {
            let store = Store::open(path.clone()).expect("open");
            store.with(|conn| conn.execute("DELETE FROM schema_migrations WHERE version = ?1", [latest])).expect("downgrade");
        }
        Store::open(path.clone()).expect("reopen");
        let behind = capture::all("store.migrated").into_iter().any(|e| {
            e.get("from") == Some((latest - 1).to_string().as_str()) && e.get("to") == Some(latest.to_string().as_str())
        });
        assert!(behind, "{:?}", capture::all("store.migrated"));

        let broken = dir.join("broken.sqlite3");
        std::fs::write(&broken, "this is not a database, and SECRET-CONTENT says so, at length ".repeat(80)).expect("garbage");
        let before = capture::all("store.failed").len();
        assert!(Store::open(broken).is_err());
        let failed = capture::all("store.failed");
        assert!(failed.len() > before);
        let last = failed.last().expect("a failure");
        assert_eq!(last.level, tracing::Level::ERROR);
        assert_eq!(last.get("stage"), Some("check"), "{last:?}");
        assert!(failed.iter().all(|e| e.fields.values().all(|v| !v.contains("SECRET-CONTENT"))));
    }
}

#[cfg(test)]
mod order_tests {
    use super::*;

    /// Without WAL a reader makes the commit wait, and then it is refused with its transaction still open.
    #[test]
    fn a_refused_order_leaves_no_transaction_open() {
        let dir = crate::test_dir::root().join(format!("crew-order-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = Connection::open(dir.join("x.sqlite3")).unwrap();
        conn.execute_batch("CREATE TABLE t (id TEXT, sort_order INTEGER); INSERT INTO t VALUES ('a', 0), ('b', 0)").unwrap();
        conn.busy_timeout(std::time::Duration::ZERO).unwrap();
        let reader = Connection::open(dir.join("x.sqlite3")).unwrap();
        let mut reading = reader.prepare("SELECT id FROM t").unwrap();
        let mut rows = reading.query([]).unwrap();
        rows.next().unwrap();
        assert!(set_order(&conn, "t", &["b".into(), "a".into()]).is_err());
        assert!(conn.is_autocommit());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
