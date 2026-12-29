//! The accounts an agent CLI signs in to on this machine. Claude Code keeps
//! its sign-in, settings and conversations in one config folder (`~/.claude`,
//! or `CLAUDE_CONFIG_DIR`), so a second account is a second folder: Crew
//! makes one (`~/.claude-<uuid>`), signs it in there, and runs a workspace's sessions with
//! `CLAUDE_CONFIG_DIR` pointing at it. The CLI's own folder is an account too
//! (`own`), never stored but for its name. One account is the default: a
//! workspace with no account of its own runs on it, so moving the default
//! moves every such workspace.
//!
//! Each account's folder is wholly its own: sign-in, settings, skills, plugins,
//! MCP servers and history. Nothing is shared with the CLI's own.
//!
//! A session remembers the folder its conversation is in (`sessions.claude_dir`,
//! NULL for the default). When its workspace moves to another account, the
//! conversation moves with it the next time the CLI starts.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crew_protocol::{AgentAccount, ProviderAccount, ProviderLoginCommand};
use rusqlite::{params, Connection, OptionalExtension};

use crate::store::{now_millis, read_state, write_state, Store};

/// The CLI's own account: its own config folder.
pub const OWN: &str = "own";
/// What the CLI's own account is called until the user names it.
const OWN_NAME: &str = "Main";
/// What a config folder is named in Crew's environment.
pub const CLAUDE_ENV: &str = "CLAUDE_CONFIG_DIR";

const STATUS_TTL: Duration = Duration::from_secs(30);
const STATUS_TIMEOUT: Duration = Duration::from_secs(10);

pub const MIGRATION_V55: &str = "
CREATE TABLE IF NOT EXISTS agent_accounts (
  id         TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  name       TEXT NOT NULL,
  dir        TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_accounts (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,
  -- `own`, or one of agent_accounts; removing an account removes its rows.
  account_id   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, provider)
);
";

/// The tables, and the folder each session's Claude conversation is in.
pub(crate) fn migrate_v55(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(MIGRATION_V55)?;
    if !crate::store::has_column(conn, "sessions", "claude_dir")? {
        conn.execute_batch("ALTER TABLE sessions ADD COLUMN claude_dir TEXT;")?;
    }
    Ok(())
}

/// A build before this one tied `workspace_accounts.account_id` to `agent_accounts`,
/// which the CLI's own account (`own`) cannot satisfy: the table is made again without it.
pub(crate) fn migrate_v56(conn: &Connection) -> rusqlite::Result<()> {
    let sql: Option<String> = conn
        .query_row("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_accounts'", [], |r| r.get(0))
        .optional()?;
    if !sql.is_some_and(|sql| sql.contains("REFERENCES agent_accounts")) {
        return Ok(());
    }
    conn.execute_batch(
        "ALTER TABLE workspace_accounts RENAME TO workspace_accounts_v55;
         CREATE TABLE workspace_accounts (
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           provider     TEXT NOT NULL,
           account_id   TEXT NOT NULL,
           PRIMARY KEY (workspace_id, provider)
         );
         INSERT INTO workspace_accounts SELECT workspace_id, provider, account_id FROM workspace_accounts_v55;
         DROP TABLE workspace_accounts_v55;",
    )
}

#[derive(Clone, Debug)]
struct Row {
    id: String,
    provider: String,
    name: String,
    dir: String,
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").filter(|home| !home.is_empty()).map(PathBuf::from)
}

/// Claude's own config folder: the daemon's `CLAUDE_CONFIG_DIR`, else `~/.claude`.
pub fn default_claude_dir() -> Option<PathBuf> {
    match std::env::var_os(CLAUDE_ENV) {
        Some(dir) if !dir.is_empty() => Some(PathBuf::from(dir)),
        _ => home().map(|home| home.join(".claude")),
    }
}

fn read_rows(conn: &Connection, provider: &str) -> rusqlite::Result<Vec<Row>> {
    conn.prepare_cached("SELECT id, provider, name, dir FROM agent_accounts WHERE provider = ?1 ORDER BY created_at")?
        .query_map(params![provider], row)?
        .collect()
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row { id: r.get(0)?, provider: r.get(1)?, name: r.get(2)?, dir: r.get(3)? })
}

fn get(store: &Store, id: &str) -> Result<Row, String> {
    store
        .with(|conn| {
            conn.query_row("SELECT id, provider, name, dir FROM agent_accounts WHERE id = ?1", params![id], row).optional()
        })?
        .ok_or_else(|| "That account is gone".to_string())
}

fn default_key(provider: &str) -> String {
    format!("agent_accounts.default.{provider}")
}

fn own_name_key(provider: &str) -> String {
    format!("agent_accounts.own_name.{provider}")
}

/// The account a workspace with none of its own runs on: `own` unless the user moved it.
fn default_of(conn: &Connection, provider: &str, rows: &[Row]) -> rusqlite::Result<String> {
    let set = read_state(conn, &default_key(provider))?;
    Ok(set.filter(|id| rows.iter().any(|row| row.id == *id)).unwrap_or_else(|| OWN.into()))
}

/// The account each workspace runs on: its own pick, else the default.
fn effective(conn: &Connection, provider: &str, rows: &[Row]) -> rusqlite::Result<(String, HashMap<String, String>)> {
    let default = default_of(conn, provider, rows)?;
    let known = |id: &str| id == OWN || rows.iter().any(|row| row.id == id);
    let picked = conn
        .prepare_cached("SELECT workspace_id, account_id FROM workspace_accounts WHERE provider = ?1")?
        .query_map(params![provider], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .into_iter()
        .filter(|(_, account)| known(account))
        .collect();
    Ok((default, picked))
}

/// A provider's accounts, the CLI's own first, each with who it is signed in as.
pub fn list(store: &Store, provider: &str, refresh: bool) -> Result<Vec<AgentAccount>, String> {
    supported(provider)?;
    let (rows, default, picked, own_name) = store.with(|conn| {
        let rows = read_rows(conn, provider)?;
        let (default, picked) = effective(conn, provider, &rows)?;
        let own_name = read_state(conn, &own_name_key(provider))?;
        Ok((rows, default, picked, own_name))
    })?;
    let all = crate::workspace::list(store)?;
    let on = |account: &str| -> Vec<String> {
        all.iter().filter(|ws| picked.get(&ws.id).unwrap_or(&default) == account).map(|ws| ws.id.clone()).collect()
    };
    let own_dir = default_claude_dir().map(|dir| dir.to_string_lossy().into_owned()).unwrap_or_default();
    let mut accounts = vec![AgentAccount {
        id: OWN.into(),
        provider: provider.into(),
        name: own_name.unwrap_or_else(|| OWN_NAME.into()),
        dir: own_dir,
        own: true,
        default: default == OWN,
        workspaces: on(OWN),
        status: None,
    }];
    accounts.extend(rows.iter().map(|row| AgentAccount {
        id: row.id.clone(),
        provider: row.provider.clone(),
        name: row.name.clone(),
        dir: row.dir.clone(),
        own: false,
        default: default == row.id,
        workspaces: on(&row.id),
        status: None,
    }));
    // Each CLI answers in about a second; asked together, the page waits for the slowest.
    let statuses: Vec<Option<ProviderAccount>> = std::thread::scope(|scope| {
        let asks: Vec<_> = accounts
            .iter()
            .map(|account| {
                let dir = (!account.own).then(|| PathBuf::from(&account.dir));
                scope.spawn(move || status(dir.as_deref(), refresh))
            })
            .collect();
        asks.into_iter().map(|ask| ask.join().ok().flatten()).collect()
    });
    for (account, status) in accounts.iter_mut().zip(statuses) {
        account.status = status;
    }
    Ok(accounts)
}

/// Makes account `id` the default; returns the workspaces that move with it.
pub fn set_default(store: &Store, provider: &str, id: &str) -> Result<Vec<String>, String> {
    supported(provider)?;
    if id != OWN {
        get(store, id)?;
    }
    let picked = store.with(|conn| {
        let rows = read_rows(conn, provider)?;
        let (_, picked) = effective(conn, provider, &rows)?;
        write_state(conn, &default_key(provider), (id != OWN).then_some(id))?;
        Ok(picked)
    })?;
    Ok(crate::workspace::list(store)?.into_iter().map(|ws| ws.id).filter(|ws| !picked.contains_key(ws)).collect())
}

fn supported(provider: &str) -> Result<(), String> {
    match provider {
        "claude" => Ok(()),
        other => Err(format!("{other} has one account per machine for now")),
    }
}

/// Who an account is signed in as, and in which organization: one email can
/// be in several (a personal plan and a team's), each an account of its own.
#[derive(Clone, Debug, Default, PartialEq)]
struct Seen {
    account: ProviderAccount,
    org: Option<String>,
}

impl Seen {
    fn parse(json: &str) -> Seen {
        let org = serde_json::from_str::<serde_json::Value>(json).ok().and_then(|value| {
            value.get("orgId").and_then(serde_json::Value::as_str).filter(|org| !org.is_empty()).map(str::to_string)
        });
        Seen { account: crate::provider_status::parse_claude_auth(json), org }
    }

    /// Both signed in as the same person in the same organization; where one
    /// does not name its organization, the email alone says.
    fn same(&self, other: &Seen) -> bool {
        let email =
            |seen: &Seen| seen.account.email.as_deref().filter(|_| seen.account.signed_in == Some(true)).map(str::to_lowercase);
        let orgs_differ = matches!((&self.org, &other.org), (Some(a), Some(b)) if a != b);
        email(self).is_some() && email(self) == email(other) && !orgs_differ
    }
}

/// Who each account was last seen as, by config folder (None: the default), and when.
type Statuses = HashMap<Option<PathBuf>, (Instant, Seen)>;
static STATUS: Mutex<Option<Statuses>> = Mutex::new(None);

/// `claude auth status` in `dir` (the default's without one), from the last
/// half minute unless `refresh`.
fn status(dir: Option<&Path>, refresh: bool) -> Option<ProviderAccount> {
    seen(dir, refresh).map(|seen| seen.account)
}

fn seen(dir: Option<&Path>, refresh: bool) -> Option<Seen> {
    let key = dir.map(Path::to_path_buf);
    if !refresh {
        let cache = STATUS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, seen)) = cache.as_ref().and_then(|cache| cache.get(&key)) {
            if at.elapsed() < STATUS_TTL {
                return Some(seen.clone());
            }
        }
    }
    let binary = crate::shell_path::resolve("claude")?;
    let env: Vec<(&str, &Path)> = dir.map(|dir| (CLAUDE_ENV, dir)).into_iter().collect();
    let text = crate::provider_status::run_env(&binary, &["auth", "status"], &env, STATUS_TIMEOUT)?;
    let seen = Seen::parse(&text);
    STATUS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(key, (Instant::now(), seen.clone()));
    Some(seen)
}

/// The provider's account already signed in as whoever `dir` is, if one is:
/// its name, and the email they share.
fn already(store: &Store, provider: &str, dir: &Path) -> Result<Option<(String, Option<String>)>, String> {
    let Some(new) = seen(Some(dir), true) else { return Ok(None) };
    let (rows, own_name) = store.with(|conn| Ok((read_rows(conn, provider)?, read_state(conn, &own_name_key(provider))?)))?;
    let accounts: Vec<(Option<PathBuf>, String)> = std::iter::once((None, own_name.unwrap_or_else(|| OWN_NAME.into())))
        .chain(rows.into_iter().map(|row| (Some(PathBuf::from(row.dir)), row.name)))
        .collect();
    // Each CLI answers in about a second; asked together, the wait is the slowest's.
    let found = std::thread::scope(|scope| {
        let asks: Vec<_> = accounts.iter().map(|(dir, _)| scope.spawn(move || seen(dir.as_deref(), false))).collect();
        asks.into_iter()
            .zip(&accounts)
            .find_map(|(ask, (_, name))| ask.join().ok().flatten().filter(|other| other.same(&new)).map(|_| name.clone()))
    });
    Ok(found.map(|name| (name, new.account.email.clone())))
}

pub(crate) fn forget_status(dir: Option<&Path>) {
    crate::provider_session::forget_claude_fast_mode(dir);
    if let Some(cache) = STATUS.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        cache.remove(&dir.map(Path::to_path_buf));
    }
}

/// The folders of accounts being added, by id, with their provider: not
/// accounts yet, only somewhere to sign in.
static ADDING: Mutex<Option<HashMap<String, (String, PathBuf)>>> = Mutex::new(None);

/// Starts adding an account: a folder of its own beside the default's, named by
/// a fresh id (`~/.claude-<uuid>`) so its name can change whenever the user
/// likes, for the sign-in to run in. It is an account only once that sign-in
/// succeeds ([`settle`]); until then nothing lists it.
pub fn begin(provider: &str) -> Result<(String, PathBuf), String> {
    supported(provider)?;
    let id = uuid::Uuid::new_v4().to_string();
    let dir = home().ok_or("No home folder")?.join(format!(".claude-{id}"));
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    ADDING
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(HashMap::new)
        .insert(id.clone(), (provider.into(), dir.clone()));
    Ok((id, dir))
}

/// Ends adding account `id` as its sign-in ended: signed in as someone no
/// other account is, it is added, called "Claude Code N"; otherwise its folder
/// goes (signed out first, so its sign-in is not left behind) and nothing is
/// left. None when `id` is not one being added.
pub fn settle(store: &Store, id: &str, signed_in: bool) -> Option<Result<AgentAccount, String>> {
    let (provider, dir) = ADDING.lock().unwrap_or_else(|e| e.into_inner()).as_mut()?.remove(id)?;
    let added = if !signed_in {
        Err("Not signed in".into())
    } else {
        match already(store, &provider, &dir) {
            Ok(Some((_, email))) => Err(format!("{} is already added", email.as_deref().unwrap_or("This account"))),
            Ok(None) => adopt(store, &provider, id, &dir),
            Err(error) => Err(error),
        }
    };
    if added.is_err() {
        if signed_in {
            let _ = sign_out(Some(&dir));
        }
        forget_status(Some(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
    Some(added)
}

fn adopt(store: &Store, provider: &str, id: &str, dir: &Path) -> Result<AgentAccount, String> {
    let name = free_name(store, provider)?;
    let row = Row { id: id.into(), provider: provider.into(), name, dir: dir.to_string_lossy().into_owned() };
    store.with(|conn| {
        conn.execute(
            "INSERT INTO agent_accounts (id, provider, name, dir, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![row.id, row.provider, row.name, row.dir, now_millis()],
        )
    })?;
    Ok(AgentAccount {
        id: row.id,
        provider: row.provider,
        name: row.name,
        dir: row.dir,
        own: false,
        default: false,
        workspaces: Vec::new(),
        status: None,
    })
}

/// What a new account is called: the CLI's name and the first number none of
/// the provider's accounts goes by ("Claude Code 2"); the CLI's own counts as
/// the first.
fn free_name(store: &Store, provider: &str) -> Result<String, String> {
    let (rows, own) = store.with(|conn| Ok((read_rows(conn, provider)?, read_state(conn, &own_name_key(provider))?)))?;
    let own = own.unwrap_or_else(|| OWN_NAME.into());
    let taken = |name: &str| {
        std::iter::once(own.as_str())
            .chain(rows.iter().map(|row| row.name.as_str()))
            .any(|other| other.eq_ignore_ascii_case(name))
    };
    let cli = match provider {
        "claude" => "Claude Code",
        other => other,
    };
    Ok((2..).map(|n| format!("{cli} {n}")).find(|name| !taken(name)).expect("a free name"))
}

/// Fails when another of the provider's accounts than `except` is called `name`.
fn taken_name(store: &Store, provider: &str, except: Option<&str>, name: &str) -> Result<(), String> {
    let (rows, own) = store.with(|conn| Ok((read_rows(conn, provider)?, read_state(conn, &own_name_key(provider))?)))?;
    let own = own.unwrap_or_else(|| OWN_NAME.into());
    let names = std::iter::once((OWN, own.as_str())).chain(rows.iter().map(|row| (row.id.as_str(), row.name.as_str())));
    for (id, other) in names {
        if Some(id) != except && other.eq_ignore_ascii_case(name) {
            return Err(format!("There is already an account named \"{name}\""));
        }
    }
    Ok(())
}

/// Renames account `id`; `own` names the CLI's own. `provider` is the own one's.
pub fn rename(store: &Store, provider: &str, id: &str, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Name the account".into());
    }
    let provider = if id == OWN { provider.to_string() } else { get(store, id)?.provider };
    taken_name(store, &provider, Some(id), name)?;
    if id == OWN {
        store.with(|conn| write_state(conn, &own_name_key(&provider), Some(name)))?;
    } else {
        store.with(|conn| conn.execute("UPDATE agent_accounts SET name = ?2 WHERE id = ?1", params![id, name]))?;
    }
    Ok(())
}

/// Forgets the account; its workspaces go back to the default, and the CLI's
/// own account is the default again if it was. Its folder stays on disk: the
/// conversations in it move out as their sessions run again. Returns the
/// workspaces that were on it.
pub fn remove(store: &Store, id: &str) -> Result<Vec<String>, String> {
    if id == OWN {
        return Err("The CLI's own account stays".into());
    }
    let row = get(store, id)?;
    let on = list_on(store, &row.provider, id)?;
    store.with(|conn| {
        conn.execute("DELETE FROM workspace_accounts WHERE account_id = ?1", params![id])?;
        conn.execute("DELETE FROM agent_accounts WHERE id = ?1", params![id])?;
        if read_state(conn, &default_key(&row.provider))?.as_deref() == Some(id) {
            write_state(conn, &default_key(&row.provider), None)?;
        }
        Ok(())
    })?;
    forget_status(Some(Path::new(&row.dir)));
    Ok(on)
}

/// The workspaces account `id` runs, its own picks and the default's.
fn list_on(store: &Store, provider: &str, id: &str) -> Result<Vec<String>, String> {
    let (default, picked) = store.with(|conn| effective(conn, provider, &read_rows(conn, provider)?))?;
    Ok(crate::workspace::list(store)?.into_iter().map(|ws| ws.id).filter(|ws| picked.get(ws).unwrap_or(&default) == id).collect())
}

/// Signs the account out: `claude auth logout` in its folder.
pub fn logout(store: &Store, id: &str) -> Result<(), String> {
    sign_out(account_dir(store, id)?.as_deref())
}

/// `claude auth logout` in `dir` (the default's without one).
fn sign_out(dir: Option<&Path>) -> Result<(), String> {
    let binary = crate::shell_path::resolve("claude").ok_or("Claude Code is not installed")?;
    let mut command = Command::new(binary);
    command.args(["auth", "logout"]).env("PATH", crate::shell_path::joined()).env("NO_COLOR", "1");
    if let Some(dir) = dir {
        command.env(CLAUDE_ENV, dir);
    }
    let out = command.output().map_err(|e| format!("claude auth logout: {e}"))?;
    forget_status(dir);
    if !out.status.success() {
        let said = String::from_utf8_lossy(if out.stderr.is_empty() { &out.stdout } else { &out.stderr }).trim().to_string();
        return Err(if said.is_empty() { "Sign-out failed".into() } else { said });
    }
    Ok(())
}

/// The folder of account `id`; None for the default.
pub fn account_dir(store: &Store, id: &str) -> Result<Option<PathBuf>, String> {
    if id == OWN {
        return Ok(None);
    }
    Ok(Some(PathBuf::from(get(store, id)?.dir)))
}

/// What to type in a terminal on this machine to sign account `id` in or out.
pub fn login_command(store: &Store, provider: &str, id: Option<&str>) -> Result<ProviderLoginCommand, String> {
    let mut command = crate::provider_login::command(provider)?;
    let Some(dir) = id.map(|id| account_dir(store, id)).transpose()?.flatten() else {
        return Ok(command);
    };
    supported(provider)?;
    forget_status(Some(&dir));
    let prefix = format!("{CLAUDE_ENV}={} ", shell_quote(&dir.to_string_lossy()));
    command.login = format!("{prefix}{}", command.login);
    command.logout = format!("{prefix}{}", command.logout);
    Ok(command)
}

fn shell_quote(text: &str) -> String {
    if text.chars().all(|c| c.is_ascii_alphanumeric() || "/._-~".contains(c)) {
        text.into()
    } else {
        format!("'{}'", text.replace('\'', r"'\''"))
    }
}

/// Puts workspace `workspace_id` on account `id` (`own` included); with none,
/// it follows the default.
pub fn set_workspace(store: &Store, workspace_id: &str, provider: &str, id: Option<&str>) -> Result<(), String> {
    supported(provider)?;
    match id {
        Some(id) => {
            if id != OWN {
                get(store, id)?;
            }
            store.with(|conn| {
                conn.execute(
                    "INSERT INTO workspace_accounts (workspace_id, provider, account_id) VALUES (?1, ?2, ?3)
                     ON CONFLICT (workspace_id, provider) DO UPDATE SET account_id = excluded.account_id",
                    params![workspace_id, provider, id],
                )
            })?;
        }
        None => {
            store.with(|conn| {
                conn.execute(
                    "DELETE FROM workspace_accounts WHERE workspace_id = ?1 AND provider = ?2",
                    params![workspace_id, provider],
                )
            })?;
        }
    }
    Ok(())
}

/// The account a workspace runs `provider` on: its own pick, else the default;
/// None for the CLI's own.
pub fn workspace_account(store: &Store, workspace_id: &str, provider: &str) -> Result<Option<String>, String> {
    store.with(|conn| {
        let rows = read_rows(conn, provider)?;
        let (default, picked) = effective(conn, provider, &rows)?;
        let id = picked.get(workspace_id).unwrap_or(&default);
        Ok((id != OWN).then(|| id.clone()))
    })
}

/// The config folder of the account a workspace runs Claude on; None for the CLI's own.
pub fn workspace_claude(store: &Store, workspace_id: &str) -> Result<Option<PathBuf>, String> {
    store.with(|conn| {
        let rows = read_rows(conn, "claude")?;
        let (default, picked) = effective(conn, "claude", &rows)?;
        let id = picked.get(workspace_id).unwrap_or(&default);
        Ok(rows.iter().find(|row| row.id == *id).map(|row| PathBuf::from(&row.dir)))
    })
}

/// The account whose config folder is `dir`: None is the CLI's own.
pub fn account_of(store: &Store, provider: &str, dir: Option<&Path>) -> Result<String, String> {
    let Some(dir) = dir else { return Ok(OWN.to_string()) };
    let rows = store.with(|conn| read_rows(conn, provider))?;
    let row = rows.into_iter().find(|row| Path::new(&row.dir) == dir);
    row.map(|row| row.id).ok_or_else(|| "no such account".to_string())
}

/// The folder session `id`'s Claude conversation is in; None for the default's.
pub fn session_claude_dir(store: &Store, id: &str) -> Option<PathBuf> {
    store
        .with(|conn| {
            conn.query_row("SELECT claude_dir FROM sessions WHERE id = ?1", params![id], |r| r.get::<_, Option<String>>(0))
                .optional()
        })
        .ok()
        .flatten()
        .flatten()
        .map(PathBuf::from)
}

pub fn set_session_claude_dir(store: &Store, id: &str, dir: Option<&Path>) -> Result<(), String> {
    let dir = dir.map(|dir| dir.to_string_lossy().into_owned());
    store.with(|conn| conn.execute("UPDATE sessions SET claude_dir = ?2 WHERE id = ?1", params![id, dir]))?;
    Ok(())
}

/// Moves conversation `ids`, filed under any of `cwds`, from config folder
/// `from` to `to`: its transcript and the folder beside it (subagents, tool
/// results). What `to` already holds stays; a move that fails is copied.
pub fn move_conversation(from: &Path, to: &Path, cwds: &[String], ids: &[&str]) {
    if from == to {
        return;
    }
    for cwd in cwds {
        let slug = crate::claude_title::project_slug(cwd);
        let (source, target) = (from.join("projects").join(&slug), to.join("projects").join(&slug));
        for id in ids {
            for name in [format!("{id}.jsonl"), id.to_string()] {
                let (old, new) = (source.join(&name), target.join(&name));
                if std::fs::symlink_metadata(&old).is_err() || std::fs::symlink_metadata(&new).is_ok() {
                    continue;
                }
                if let Err(error) = relocate(&old, &new) {
                    tracing::warn!(%error, from = %old.display(), "agent_accounts.move");
                }
            }
        }
    }
}

fn relocate(old: &Path, new: &Path) -> std::io::Result<()> {
    if let Some(parent) = new.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::rename(old, new).is_ok() {
        return Ok(());
    }
    copy_all(old, new)?;
    if old.is_dir() {
        std::fs::remove_dir_all(old)
    } else {
        std::fs::remove_file(old)
    }
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    if !from.is_dir() {
        return std::fs::copy(from, to).map(|_| ());
    }
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        copy_all(&entry.path(), &to.join(entry.file_name()))?;
    }
    Ok(())
}

/// Every config folder Claude may have written to here: the default's and each account's.
pub fn claude_dirs(store: &Store) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = default_claude_dir().into_iter().collect();
    if let Ok(rows) = store.with(|conn| read_rows(conn, "claude")) {
        dirs.extend(rows.into_iter().map(|row| PathBuf::from(row.dir)));
    }
    dirs
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-accounts-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_conversation_moves_with_its_folder_and_leaves_what_is_there() {
        let root = temp();
        let (from, to) = (root.join("a"), root.join("b"));
        let slug = crate::claude_title::project_slug("/repo");
        std::fs::create_dir_all(from.join("projects").join(&slug).join("s1/subagents")).unwrap();
        std::fs::write(from.join("projects").join(&slug).join("s1.jsonl"), "one").unwrap();
        std::fs::write(from.join("projects").join(&slug).join("s1/subagents/x.jsonl"), "sub").unwrap();
        std::fs::write(from.join("projects").join(&slug).join("s2.jsonl"), "old").unwrap();
        std::fs::create_dir_all(to.join("projects").join(&slug)).unwrap();
        std::fs::write(to.join("projects").join(&slug).join("s2.jsonl"), "new").unwrap();
        move_conversation(&from, &to, &["/repo".into()], &["s1", "s2"]);
        let moved = to.join("projects").join(&slug);
        assert_eq!(std::fs::read_to_string(moved.join("s1.jsonl")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(moved.join("s1/subagents/x.jsonl")).unwrap(), "sub");
        assert!(!from.join("projects").join(&slug).join("s1.jsonl").exists());
        assert_eq!(std::fs::read_to_string(moved.join("s2.jsonl")).unwrap(), "new", "what the account holds stays");
    }

    #[test]
    fn a_workspace_that_picked_none_follows_the_default() {
        let dir = temp();
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let work_dir = dir.join("w");
        std::fs::create_dir_all(&work_dir).unwrap();
        let ws = crate::workspace::create(&store, "w".into(), work_dir.to_string_lossy().into_owned()).unwrap();
        let row = Row { id: "acct".into(), provider: "claude".into(), name: "Work".into(), dir: "/x/.claude-acct".into() };
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO agent_accounts (id, provider, name, dir, created_at) VALUES (?1, ?2, ?3, ?4, 0)",
                    params![row.id, row.provider, row.name, row.dir],
                )
            })
            .unwrap();
        assert_eq!(workspace_claude(&store, &ws.id).unwrap(), None, "the CLI's own is the default at first");
        assert_eq!(set_default(&store, "claude", "acct").unwrap(), vec![ws.id.clone()], "it moves with the default");
        assert_eq!(workspace_claude(&store, &ws.id).unwrap(), Some(PathBuf::from("/x/.claude-acct")));
        assert_eq!(workspace_account(&store, &ws.id, "claude").unwrap().as_deref(), Some("acct"));
        assert_eq!(workspace_claude(&store, "").unwrap(), Some(PathBuf::from("/x/.claude-acct")), "no workspace: the default");
        assert_eq!(account_of(&store, "claude", Some(Path::new("/x/.claude-acct"))).unwrap(), "acct");
        assert_eq!(account_of(&store, "claude", None).unwrap(), OWN);
        assert!(account_of(&store, "claude", Some(Path::new("/x/.claude-gone"))).is_err());
        set_workspace(&store, &ws.id, "claude", Some(OWN)).unwrap();
        assert_eq!(workspace_claude(&store, &ws.id).unwrap(), None, "its own pick stands");
        assert_eq!(workspace_account(&store, &ws.id, "claude").unwrap(), None);
        assert!(set_default(&store, "claude", OWN).unwrap().is_empty(), "a workspace with a pick does not move");
        set_workspace(&store, &ws.id, "claude", Some("acct")).unwrap();
        set_default(&store, "claude", "acct").unwrap();
        assert_eq!(remove(&store, "acct").unwrap(), vec![ws.id.clone()]);
        assert_eq!(workspace_claude(&store, &ws.id).unwrap(), None, "removed, its workspaces and the default go back");
        assert!(rename(&store, "claude", OWN, "main").is_ok());
        assert!(remove(&store, OWN).is_err());
    }

    #[test]
    fn a_new_account_takes_the_first_free_number() {
        let dir = temp();
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        assert_eq!(free_name(&store, "claude").unwrap(), "Claude Code 2", "the CLI's own is the first");
        for (id, name) in [("a", "claude code 2"), ("b", "Claude Code 4")] {
            store
                .with(|conn| {
                    conn.execute(
                        "INSERT INTO agent_accounts (id, provider, name, dir, created_at) VALUES (?1, 'claude', ?2, ?1, 0)",
                        params![id, name],
                    )
                })
                .unwrap();
        }
        assert_eq!(free_name(&store, "claude").unwrap(), "Claude Code 3");
        rename(&store, "claude", OWN, "Claude Code 3").unwrap();
        assert_eq!(free_name(&store, "claude").unwrap(), "Claude Code 5");
    }

    #[test]
    fn an_account_being_added_is_one_only_once_signed_in() {
        let dir = temp();
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        let adding = |id: &str| {
            let folder = dir.join(format!(".claude-{id}"));
            std::fs::create_dir_all(&folder).unwrap();
            ADDING.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.into(), ("claude".into(), folder.clone()));
            folder
        };
        let given_up = adding("gone");
        assert!(settle(&store, "gone", false).unwrap().is_err());
        assert!(!given_up.exists(), "its folder goes");
        assert!(settle(&store, "gone", false).is_none(), "and it is no longer being added");
        let kept = adding("kept");
        assert_eq!(settle(&store, "kept", true).unwrap().unwrap().name, "Claude Code 2");
        assert!(kept.exists());
        assert_eq!(get(&store, "kept").unwrap().dir, kept.to_string_lossy());
        assert!(settle(&store, "own", true).is_none(), "a sign-in of an account that is one already");
    }

    #[test]
    fn the_same_person_in_another_organization_is_another_account() {
        let seen = |json: &str| Seen::parse(json);
        let personal = seen(r#"{"loggedIn":true,"email":"Me@x.dev","orgId":"p"}"#);
        assert!(personal.same(&seen(r#"{"loggedIn":true,"email":"me@x.dev","orgId":"p"}"#)), "emails match whatever their case");
        assert!(!personal.same(&seen(r#"{"loggedIn":true,"email":"me@x.dev","orgId":"team"}"#)));
        assert!(personal.same(&seen(r#"{"loggedIn":true,"email":"me@x.dev"}"#)), "no organization: the email says");
        assert!(!personal.same(&seen(r#"{"loggedIn":false,"email":"me@x.dev","orgId":"p"}"#)), "a signed-out folder is no one");
        assert!(!seen(r#"{"loggedIn":true}"#).same(&seen(r#"{"loggedIn":true}"#)), "no email, nothing to match");
    }

    #[test]
    fn signing_in_to_an_account_names_its_folder() {
        assert_eq!(shell_quote("/Users/me/.claude-work"), "/Users/me/.claude-work");
        assert_eq!(shell_quote("/Users/my name/.claude-x"), "'/Users/my name/.claude-x'");
    }
}
