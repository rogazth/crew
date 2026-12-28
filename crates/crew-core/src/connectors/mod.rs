//! Crew's connectors: remote MCP servers installed from Crew, signed in to
//! once per account, each account for the workspaces picked (plan
//! `2026-10-23-integrations.md`).
//!
//! What lives here is what concerns the person: the connectors, their
//! accounts, the workspaces each is for and the tool switches, in the vault's store. The
//! grants (refresh and access tokens) are not here: they are in the vault
//! (`vault.rs`), which this store never copies.
//!
//! A session gets each account bound to it as one more stdio server in its
//! spawn (`crewd --mcp-connector <name>`). The shim names a server, never an
//! account: which account a name means is worked out here from the session,
//! so a session cannot reach an account by naming it.

pub mod builtin;
#[cfg(any(test, feature = "fakes"))]
pub mod fake_server;
pub mod flow;
pub mod google;
pub mod gws;
pub mod local_files;
pub mod machines;
pub mod net;
pub mod oauth;
pub mod remote;
pub mod seal;
pub mod vault;

use std::collections::BTreeSet;

use crew_protocol::{AccountState, Connector, ConnectorAccount, ConnectorTool};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use crate::session::Session;
use crate::store::{now_millis, read_state, write_state, Store};

/// The machine an account's sign-in is on while that machine is off, and its name.
pub(crate) fn migrate_v68(conn: &Connection) -> rusqlite::Result<()> {
    for column in ["waits_on", "waits_name"] {
        if !crate::store::has_column(conn, "connector_accounts", column)? {
            conn.execute_batch(&format!("ALTER TABLE connector_accounts ADD COLUMN {column} TEXT;"))?;
        }
    }
    Ok(())
}

pub const MIGRATION_V46: &str = r#"
CREATE TABLE IF NOT EXISTS connectors (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  registry_name TEXT,
  url           TEXT NOT NULL,
  icon_url      TEXT,
  description   TEXT NOT NULL DEFAULT '',
  publisher     TEXT NOT NULL DEFAULT '',
  refused       TEXT,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_accounts (
  id             TEXT PRIMARY KEY,
  connector_id   TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  label          TEXT NOT NULL,
  identity       TEXT,
  state          TEXT NOT NULL,
  error          TEXT,
  tools_json     TEXT NOT NULL DEFAULT '[]',
  tools_at       INTEGER,
  tools_off_json TEXT NOT NULL DEFAULT '[]',
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connector_bindings (
  account_id TEXT NOT NULL REFERENCES connector_accounts(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,
  scope_id   TEXT NOT NULL DEFAULT '',
  is_on      INTEGER NOT NULL,
  PRIMARY KEY (account_id, scope_kind, scope_id)
);

-- The definitions whole, as the server listed them, for the shim's tools/list.
CREATE TABLE IF NOT EXISTS connector_tools_raw (
  account_id TEXT PRIMARY KEY REFERENCES connector_accounts(id) ON DELETE CASCADE,
  tools_raw  TEXT NOT NULL
);

-- One registration per authorization server and redirect, reused by every
-- account. A public client: nothing here is a secret.
CREATE TABLE IF NOT EXISTS oauth_clients (
  issuer        TEXT NOT NULL,
  redirect_uri  TEXT NOT NULL,
  client_id     TEXT NOT NULL,
  registered_at INTEGER NOT NULL,
  PRIMARY KEY (issuer, redirect_uri)
);
"#;

/// What the server name of every connector ends in. A CLI merges Crew's servers
/// with the user's own by name: under a name the user has too, Claude left the
/// connector off where theirs was switched off and replaced theirs where it was
/// on, and Codex refused to start the thread (measured on 2.1.355 and 0.179.0).
/// It is an ending because opencode allows every tool that starts with `crew_`.
pub const SERVER_SUFFIX: &str = "_crew";

/* ── Connectors ───────────────────────────────────────────────────────── */

/// What a connector is installed with, once the RPC has resolved it.
#[derive(Clone, Debug)]
pub struct NewConnector {
    pub name: String,
    pub registry_name: Option<String>,
    pub url: String,
    pub icon_url: Option<String>,
    pub description: String,
    pub publisher: String,
}

/// Installs a connector, or answers the one already installed with that URL.
pub fn add(store: &Store, new: NewConnector) -> Result<Connector, String> {
    let id = new.registry_name.clone().unwrap_or_else(|| format!("url:{}", uuid::Uuid::new_v4()));
    add_as(store, id, new)
}

/// `add`, under an id the caller picked: a built-in's is `builtin:<its id>`.
fn add_as(store: &Store, id: String, new: NewConnector) -> Result<Connector, String> {
    let id = store.with(|conn| {
        let existing: Option<String> =
            conn.query_row("SELECT id FROM connectors WHERE url = ?1", [&new.url], |row| row.get(0)).optional()?;
        if let Some(id) = existing {
            return Ok(id);
        }
        conn.execute(
            "INSERT INTO connectors (id, name, registry_name, url, icon_url, description, publisher, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, new.name, new.registry_name, new.url, new.icon_url, new.description, new.publisher, now_millis()],
        )?;
        Ok(id)
    })?;
    get(store, &id)?.ok_or_else(|| "The connector was not saved".to_string())
}

pub fn list(store: &Store) -> Result<Vec<Connector>, String> {
    store.with(|conn| {
        let ids: Vec<String> = conn
            .prepare("SELECT id FROM connectors ORDER BY created_at")?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        ids.iter().filter_map(|id| read_connector(conn, id).transpose()).collect()
    })
}

pub fn get(store: &Store, id: &str) -> Result<Option<Connector>, String> {
    store.with(|conn| read_connector(conn, id))
}

/// Drops a connector and its accounts. Their grants are the caller's to
/// revoke and delete from the vault first.
pub fn remove(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| conn.execute("DELETE FROM connectors WHERE id = ?1", [id]).map(drop))
}

/// Keeps why Crew can't sign in to a connector, or clears it.
pub fn set_refused(store: &Store, id: &str, why: Option<&str>) -> Result<(), String> {
    store.with(|conn| conn.execute("UPDATE connectors SET refused = ?2 WHERE id = ?1", params![id, why]).map(drop))
}

fn read_connector(conn: &Connection, id: &str) -> rusqlite::Result<Option<Connector>> {
    let row = conn
        .query_row(
            "SELECT id, name, registry_name, url, icon_url, description, publisher, refused, created_at
             FROM connectors WHERE id = ?1",
            [id],
            |row| {
                Ok(Connector {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    registry_name: row.get(2)?,
                    url: row.get(3)?,
                    icon_url: row.get(4)?,
                    description: row.get(5)?,
                    publisher: row.get(6)?,
                    refused: row.get(7)?,
                    builtin: None,
                    accounts: Vec::new(),
                    created_at: row.get(8)?,
                })
            },
        )
        .optional()?;
    let Some(mut connector) = row else { return Ok(None) };
    connector.builtin = builtin::id_of(&connector.id).map(str::to_string);
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM connector_accounts WHERE connector_id = ?1 ORDER BY created_at")?
        .query_map([id], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    connector.accounts = ids.iter().filter_map(|id| read_account(conn, id).transpose()).collect::<rusqlite::Result<_>>()?;
    Ok(Some(connector))
}

/* ── Accounts ─────────────────────────────────────────────────────────── */

/// A new account, pending until its first sign-in lands, named "Account N"
/// until the service says who signed in, and for the workspaces given
/// (`None`, every one). Tools the server marks destructive start off once
/// they are listed (`set_tools`).
pub fn add_account(
    store: &Store,
    connector_id: &str,
    label: Option<&str>,
    workspaces: Option<&[String]>,
) -> Result<ConnectorAccount, String> {
    let id = uuid::Uuid::new_v4().to_string();
    store.with(|conn| {
        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM connector_accounts WHERE connector_id = ?1", [connector_id], |row| row.get(0))?;
        let label = label
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Account {}", count + 1));
        conn.execute(
            "INSERT INTO connector_accounts (id, connector_id, label, state, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, connector_id, label, state_text(AccountState::Pending), now_millis()],
        )?;
        write_workspaces(conn, &id, workspaces)
    })?;
    account(store, &id)?.ok_or_else(|| "The account was not saved".to_string())
}

pub fn account(store: &Store, id: &str) -> Result<Option<ConnectorAccount>, String> {
    store.with(|conn| read_account(conn, id))
}

/// The connector an account belongs to, without its other accounts' detail.
pub fn connector_of(store: &Store, account_id: &str) -> Result<Option<Connector>, String> {
    let connector_id: Option<String> = store.with(|conn| {
        conn.query_row("SELECT connector_id FROM connector_accounts WHERE id = ?1", [account_id], |row| row.get(0)).optional()
    })?;
    match connector_id {
        Some(id) => get(store, &id),
        None => Ok(None),
    }
}

/// The accounts the person removed, by their ids, which are never used again.
/// Another machine that was off may still have one: this tells it from one
/// that was added there and this machine never heard of.
const STATE_REMOVED: &str = "vault:removed";

pub(crate) fn removed(conn: &Connection) -> rusqlite::Result<BTreeSet<String>> {
    Ok(read_state(conn, STATE_REMOVED)?.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default())
}

/// Adds to the removed ones, but for those this machine has.
pub(crate) fn keep_removed(conn: &Connection, ids: impl IntoIterator<Item = String>) -> rusqlite::Result<()> {
    let before = removed(conn)?;
    let mut all = before.clone();
    all.extend(ids);
    let mut here = conn.prepare("SELECT 1 FROM connector_accounts WHERE id = ?1")?;
    let mut kept = BTreeSet::new();
    for id in all {
        if !here.exists([&id])? {
            kept.insert(id);
        }
    }
    if kept != before {
        write_state(conn, STATE_REMOVED, Some(&serde_json::to_string(&kept).unwrap_or_default()))?;
    }
    Ok(())
}

/// Removed by the person: no copy of the config from before brings it back.
pub fn remove_account(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        if tx.execute("DELETE FROM connector_accounts WHERE id = ?1", [id])? > 0 {
            keep_removed(&tx, [id.to_string()])?;
        }
        tx.commit()
    })
}

/// Forgets an account that never signed in, in one step with the check, so one
/// that just did stays. Whether it was removed.
pub fn remove_pending_account(store: &Store, id: &str) -> Result<bool, String> {
    store.with(|conn| {
        conn.execute(
            "DELETE FROM connector_accounts WHERE id = ?1 AND state = ?2",
            params![id, state_text(AccountState::Pending)],
        )
        .map(|removed| removed > 0)
    })
}

pub fn set_state(store: &Store, id: &str, state: AccountState, error: Option<&str>) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE connector_accounts SET state = ?2, error = ?3 WHERE id = ?1", params![id, state_text(state), error])
            .map(drop)
    })
}

/// Who signed in. An account still called "Account N" takes that as its name.
pub fn set_identity(store: &Store, id: &str, identity: Option<&str>) -> Result<(), String> {
    store.with(|conn| {
        conn.execute("UPDATE connector_accounts SET identity = ?2 WHERE id = ?1", params![id, identity])?;
        let Some(identity) = identity else { return Ok(()) };
        let label: String = conn.query_row("SELECT label FROM connector_accounts WHERE id = ?1", [id], |row| row.get(0))?;
        if is_default_label(&label) {
            conn.execute("UPDATE connector_accounts SET label = ?2 WHERE id = ?1", params![id, identity])?;
        }
        Ok(())
    })
}

fn is_default_label(label: &str) -> bool {
    label.strip_prefix("Account ").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

pub fn rename(store: &Store, id: &str, label: &str) -> Result<(), String> {
    let label = label.trim();
    if label.is_empty() {
        return Err("A label can't be empty".into());
    }
    store.with(|conn| conn.execute("UPDATE connector_accounts SET label = ?2 WHERE id = ?1", params![id, label]).map(drop))
}

/// The tools as the server, or a built-in, just listed them: what the page
/// shows, and the definitions whole for the shim's `tools/list`, so the CLI
/// gets exactly what the server said. A tool listed for the first time
/// starts off when it is destructive; any other starts on, and one the
/// server rewords stays as the user had it.
pub fn set_tools(store: &Store, id: &str, listed: &[Value]) -> Result<(), String> {
    keep_tools(store, id, listed)?;
    keep_raw(store, id, listed)
}

fn keep_tools(store: &Store, id: &str, listed: &[Value]) -> Result<(), String> {
    let tools: Vec<ConnectorTool> = listed.iter().filter_map(to_tool).collect();
    store.with(|conn| {
        let (old, mut off): (Vec<ConnectorTool>, Vec<String>) =
            conn.query_row("SELECT tools_json, tools_off_json FROM connector_accounts WHERE id = ?1", [id], |row| {
                let tools: String = row.get(0)?;
                let off: String = row.get(1)?;
                Ok((serde_json::from_str(&tools).unwrap_or_default(), serde_json::from_str(&off).unwrap_or_default()))
            })?;
        for tool in &tools {
            let new = !old.iter().any(|known| known.name == tool.name);
            if new && tool.destructive && !off.contains(&tool.name) {
                off.push(tool.name.clone());
            }
        }
        conn.execute(
            "UPDATE connector_accounts SET tools_json = ?2, tools_off_json = ?3, tools_at = ?4 WHERE id = ?1",
            params![
                id,
                serde_json::to_string(&tools).unwrap_or_default(),
                serde_json::to_string(&off).unwrap_or_default(),
                now_millis()
            ],
        )
        .map(drop)
    })
}

/// The raw definitions as last listed, for the shim's `tools/list`, without
/// the ones switched off.
pub fn listed_tools(store: &Store, id: &str) -> Result<Vec<Value>, String> {
    let raw: Option<String> = store.with(|conn| {
        conn.query_row("SELECT tools_raw FROM connector_tools_raw WHERE account_id = ?1", [id], |row| row.get(0)).optional()
    })?;
    let off = account(store, id)?.map(|a| a.tools_off).unwrap_or_default();
    let tools: Vec<Value> = raw.and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default();
    Ok(tools
        .into_iter()
        .filter(|tool| tool.get("name").and_then(Value::as_str).is_some_and(|name| !off.iter().any(|o| o == name)))
        .collect())
}

fn keep_raw(store: &Store, id: &str, listed: &[Value]) -> Result<(), String> {
    let raw = serde_json::to_string(listed).map_err(|e| e.to_string())?;
    store.with(|conn| {
        conn.execute(
            "INSERT INTO connector_tools_raw (account_id, tools_raw) VALUES (?1, ?2)
             ON CONFLICT(account_id) DO UPDATE SET tools_raw = excluded.tools_raw",
            params![id, raw],
        )
        .map(drop)
    })
}

/// Whether a tool is switched off for an account.
pub fn tool_off(store: &Store, id: &str, tool: &str) -> Result<bool, String> {
    Ok(account(store, id)?.is_some_and(|a| a.tools_off.iter().any(|t| t == tool)))
}

pub fn set_tool(store: &Store, id: &str, tool: &str, on: bool) -> Result<(), String> {
    store.with(|conn| {
        let off: String =
            conn.query_row("SELECT tools_off_json FROM connector_accounts WHERE id = ?1", [id], |row| row.get(0))?;
        let mut off: Vec<String> = serde_json::from_str(&off).unwrap_or_default();
        off.retain(|t| t != tool);
        if !on {
            off.push(tool.to_string());
        }
        conn.execute(
            "UPDATE connector_accounts SET tools_off_json = ?2 WHERE id = ?1",
            params![id, serde_json::to_string(&off).unwrap_or_default()],
        )
        .map(drop)
    })
}

/// Its sign-in is on `machine`, called `name`, which is off. Only a sign-in, or
/// the machine's return, ends it (`settle`): what a call or a listing finds out
/// meanwhile says nothing about it.
pub fn hold(store: &Store, id: &str, machine: &str, name: &str) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "UPDATE connector_accounts SET state = ?2, error = ?3, waits_on = ?4, waits_name = ?5 WHERE id = ?1",
            params![id, state_text(AccountState::Expired), format!("On hold: waiting for {name}"), machine, name],
        )
        .map(drop)
    })
}

/// `set_state` for an account that waits for no machine from here on.
pub fn settle(store: &Store, id: &str, state: AccountState, error: Option<&str>) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "UPDATE connector_accounts SET state = ?2, error = ?3, waits_on = NULL, waits_name = NULL WHERE id = ?1",
            params![id, state_text(state), error],
        )
        .map(drop)
    })
}

fn read_account(conn: &Connection, id: &str) -> rusqlite::Result<Option<ConnectorAccount>> {
    let row = conn
        .query_row(
            "SELECT id, connector_id, label, identity, state, error, tools_json, tools_off_json, created_at, waits_on, waits_name
             FROM connector_accounts WHERE id = ?1",
            [id],
            |row| {
                let state: String = row.get(4)?;
                let tools: String = row.get(6)?;
                let off: String = row.get(7)?;
                Ok(ConnectorAccount {
                    id: row.get(0)?,
                    connector_id: row.get(1)?,
                    label: row.get(2)?,
                    identity: row.get(3)?,
                    state: parse_state(&state),
                    error: row.get(5)?,
                    waiting_on: row.get(9)?,
                    waiting_for: row.get(10)?,
                    workspaces: None,
                    tools: serde_json::from_str(&tools).unwrap_or_default(),
                    tools_off: serde_json::from_str(&off).unwrap_or_default(),
                    created_at: row.get(8)?,
                })
            },
        )
        .optional()?;
    let Some(mut account) = row else { return Ok(None) };
    // One `everywhere` row, or one `workspace` row each (`write_workspaces`).
    let rows: Vec<(String, String)> = conn
        .prepare("SELECT scope_kind, scope_id FROM connector_bindings WHERE account_id = ?1 AND is_on = 1 ORDER BY scope_id")?
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    account.workspaces = if rows.iter().any(|(kind, _)| kind == "everywhere") {
        None
    } else {
        Some(rows.into_iter().filter(|(kind, _)| kind == "workspace").map(|(_, id)| id).collect())
    };
    Ok(Some(account))
}

fn state_text(state: AccountState) -> &'static str {
    match state {
        AccountState::Pending => "pending",
        AccountState::Connected => "connected",
        AccountState::Expired => "expired",
        AccountState::NeedsScope => "needs-scope",
        AccountState::Failed => "failed",
    }
}

fn parse_state(text: &str) -> AccountState {
    match text {
        "connected" => AccountState::Connected,
        "expired" => AccountState::Expired,
        "needs-scope" => AccountState::NeedsScope,
        "failed" => AccountState::Failed,
        _ => AccountState::Pending,
    }
}

/// A tool definition as the page shows it.
fn to_tool(def: &Value) -> Option<ConnectorTool> {
    let name = def.get("name")?.as_str()?.to_string();
    let hints = def.get("annotations");
    let hint = |key: &str| hints.and_then(|h| h.get(key)).and_then(Value::as_bool);
    let read_only = hint("readOnlyHint").unwrap_or(false);
    // MCP's default: a tool that is not read only may be destructive unless it says it is not.
    let destructive = !read_only && hint("destructiveHint").unwrap_or(true);
    let title = def.get("title").or_else(|| hints.and_then(|h| h.get("title"))).and_then(Value::as_str).map(str::to_string);
    Some(ConnectorTool {
        name,
        title,
        description: def.get("description").and_then(Value::as_str).unwrap_or_default().to_string(),
        read_only,
        destructive,
        tokens: tokens_of(def),
    })
}

/// About what a definition costs in context: four characters a token.
fn tokens_of(def: &Value) -> u32 {
    (def.to_string().len() as u32).div_ceil(4)
}

/* ── Workspaces ───────────────────────────────────────────────────────── */

/// Which workspaces an account is for: `None` is every one, those added later too.
pub fn set_workspaces(store: &Store, account_id: &str, workspaces: Option<&[String]>) -> Result<(), String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        write_workspaces(&tx, account_id, workspaces)?;
        tx.commit()
    })
}

/// Kept as one `everywhere` row, or one `workspace` row each.
pub(crate) fn write_workspaces(conn: &Connection, account_id: &str, workspaces: Option<&[String]>) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM connector_bindings WHERE account_id = ?1", [account_id])?;
    let rows: Vec<(&str, &str)> = match workspaces {
        None => vec![("everywhere", "")],
        Some(ids) => ids.iter().map(|id| ("workspace", id.as_str())).collect(),
    };
    for (kind, id) in rows {
        conn.execute(
            "INSERT OR IGNORE INTO connector_bindings (account_id, scope_kind, scope_id, is_on) VALUES (?1, ?2, ?3, 1)",
            params![account_id, kind, id],
        )?;
    }
    Ok(())
}

/// Whether an account is for a session's workspace.
pub fn is_on(account: &ConnectorAccount, session: &Session) -> bool {
    account.workspaces.as_ref().is_none_or(|ids| ids.contains(&session.workspace_id))
}

/* ── What a session gets ──────────────────────────────────────────────── */

/// One account as one server in a session's spawn.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BoundServer {
    /// What the CLI calls it: `notion_crew`, or `notion_work_crew` beside
    /// another.
    pub name: String,
    pub account_id: String,
    pub connector_id: String,
}

/// The accounts on for a session, each with the server name it gets. One
/// that has never signed in is left out; one whose grant ran out is kept, so
/// its calls say what to do instead of its tools vanishing.
pub fn bound_servers(store: &Store, session: &Session) -> Result<Vec<BoundServer>, String> {
    let mut bound: Vec<(Connector, ConnectorAccount)> = Vec::new();
    for connector in list(store)? {
        for account in &connector.accounts {
            if account.state != AccountState::Pending && is_on(account, session) {
                bound.push((connector.clone(), account.clone()));
            }
        }
    }
    Ok(name_servers(&bound))
}

/// The same for a workspace as a whole: opencode's one shared server per
/// folder lists the same tools to every session in it, so it gets what the
/// workspace has on, and each call is checked against its session's own.
pub fn bound_servers_for_workspace(store: &Store, workspace_id: &str) -> Result<Vec<BoundServer>, String> {
    let anyone: Session = serde_json::from_value(serde_json::json!({
        "id": "", "workspaceId": workspace_id, "kind": "child", "name": "", "provider": "", "model": "",
        "providerSessionId": null, "description": "", "notifications": false, "autonomy": "ask", "status": "idle",
        "worktree": null, "createdAt": 0, "updatedAt": 0,
    }))
    .map_err(|e| e.to_string())?;
    bound_servers(store, &anyone)
}

/// The server a session's shim means by `name`, if that name is one of the
/// session's.
pub fn resolve(store: &Store, session: &Session, name: &str) -> Result<Option<BoundServer>, String> {
    Ok(bound_servers(store, session)?.into_iter().find(|server| server.name == name))
}

fn name_servers(bound: &[(Connector, ConnectorAccount)]) -> Vec<BoundServer> {
    let mut taken: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for (connector, account) in bound {
        let mut base = slug(&connector.name).unwrap_or_else(|| "connector".into());
        // `crew_*` is allowed without asking in opencode: that is Crew's own server alone.
        if base == "crew" || base.starts_with("crew_") {
            base = format!("connector_{base}");
        }
        let siblings = bound.iter().filter(|(c, _)| c.id == connector.id).count();
        let labelled = match slug(&account.label) {
            Some(label) => format!("{base}_{label}"),
            None => base.clone(),
        };
        let mut stem = if siblings > 1 { labelled.clone() } else { base };
        if taken.contains(&format!("{stem}{SERVER_SUFFIX}")) {
            stem = labelled;
        }
        let mut name = format!("{stem}{SERVER_SUFFIX}");
        let mut n = 2;
        while taken.contains(&name) {
            name = format!("{stem}_{n}{SERVER_SUFFIX}");
            n += 1;
        }
        taken.push(name.clone());
        out.push(BoundServer { name, account_id: account.id.clone(), connector_id: connector.id.clone() });
    }
    out
}

/// A server name the CLIs all take: lowercase letters, digits and `_`.
fn slug(text: &str) -> Option<String> {
    let mut out = String::new();
    for ch in text.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('_') && !out.is_empty() {
            out.push('_');
        }
    }
    let out = out.trim_end_matches('_').to_string();
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let dir = crate::test_dir::root().join(format!("cc-{}", uuid::Uuid::new_v4()));
        Store::open(dir.join("crew.db")).expect("store")
    }

    fn session(id: &str, workspace: &str, bot: Option<&str>) -> Session {
        let mut s: Session = serde_json::from_value(serde_json::json!({
            "id": id, "workspaceId": workspace, "kind": "child", "name": "s", "provider": "claude", "model": "",
            "providerSessionId": null, "description": "", "notifications": false, "autonomy": "ask", "status": "idle",
            "worktree": null, "createdAt": 0, "updatedAt": 0,
        }))
        .expect("session");
        s.bot_id = bot.map(str::to_string);
        s
    }

    fn notion(store: &Store) -> Connector {
        add(
            store,
            NewConnector {
                name: "Notion".into(),
                registry_name: Some("com.notion/mcp".into()),
                url: "https://mcp.notion.com/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: "notion.com".into(),
            },
        )
        .expect("add")
    }

    #[test]
    fn a_new_account_is_for_the_workspaces_it_was_given() {
        let store = store();
        let c = notion(&store);
        let work = add_account(&store, &c.id, None, None).unwrap();
        let personal = add_account(&store, &c.id, Some("Personal"), Some(&["w2".into()])).unwrap();
        assert_eq!((work.label.as_str(), personal.label.as_str()), ("Account 1", "Personal"));
        assert_eq!((work.workspaces.clone(), personal.workspaces.clone()), (None, Some(vec!["w2".to_string()])));
        let s = session("s1", "w1", None);
        assert!(is_on(&work, &s), "every workspace, one added later too");
        assert!(!is_on(&personal, &s));
        assert!(is_on(&personal, &session("s2", "w2", Some("b1"))), "a bot follows its workspace");
    }

    #[test]
    fn an_account_takes_who_signed_in_as_its_name_unless_it_was_named() {
        let store = store();
        let c = notion(&store);
        let first = add_account(&store, &c.id, None, None).unwrap();
        let named = add_account(&store, &c.id, Some("Personal"), None).unwrap();
        set_identity(&store, &first.id, Some("ada@example.com")).unwrap();
        set_identity(&store, &named.id, Some("ada@home.com")).unwrap();
        assert_eq!(account(&store, &first.id).unwrap().unwrap().label, "ada@example.com");
        assert_eq!(account(&store, &named.id).unwrap().unwrap().label, "Personal");
    }

    #[test]
    fn an_account_set_to_no_workspace_reaches_none_and_every_one_again_after() {
        let store = store();
        let c = notion(&store);
        let a = add_account(&store, &c.id, None, None).unwrap();
        set_workspaces(&store, &a.id, Some(&["w1".into(), "w3".into()])).unwrap();
        let a = account(&store, &a.id).unwrap().unwrap();
        assert_eq!(a.workspaces, Some(vec!["w1".to_string(), "w3".to_string()]));
        assert!(is_on(&a, &session("s1", "w1", None)) && !is_on(&a, &session("s2", "w2", None)));
        set_workspaces(&store, &a.id, Some(&[])).unwrap();
        let a = account(&store, &a.id).unwrap().unwrap();
        assert_eq!(a.workspaces, Some(vec![]));
        assert!(!is_on(&a, &session("s1", "w1", None)));
        set_workspaces(&store, &a.id, None).unwrap();
        assert_eq!(account(&store, &a.id).unwrap().unwrap().workspaces, None);
    }

    #[test]
    fn a_pending_account_is_left_out_and_two_accounts_take_their_labels() {
        let store = store();
        let c = notion(&store);
        let work = add_account(&store, &c.id, None, None).unwrap();
        let s = session("s1", "w1", None);
        assert!(bound_servers(&store, &s).unwrap().is_empty());
        set_state(&store, &work.id, AccountState::Connected, None).unwrap();
        assert_eq!(bound_servers(&store, &s).unwrap()[0].name, "notion_crew");
        let personal = add_account(&store, &c.id, Some("Personal"), None).unwrap();
        set_state(&store, &personal.id, AccountState::Connected, None).unwrap();
        let names: Vec<String> = bound_servers(&store, &s).unwrap().into_iter().map(|b| b.name).collect();
        assert_eq!(names, ["notion_account_1_crew", "notion_personal_crew"]);
        assert_eq!(resolve(&store, &s, "notion_personal_crew").unwrap().unwrap().account_id, personal.id);
        assert!(resolve(&store, &s, "notion_crew").unwrap().is_none());
    }

    /// The server names one connected account of each of these gets.
    fn names_of(connectors: &[&str]) -> Vec<String> {
        let store = store();
        for (at, name) in connectors.iter().enumerate() {
            let new = NewConnector {
                name: (*name).into(),
                registry_name: None,
                url: format!("https://x{at}.dev/mcp"),
                icon_url: None,
                description: String::new(),
                publisher: "x.dev".into(),
            };
            let c = add(&store, new).unwrap();
            let a = add_account(&store, &c.id, None, None).unwrap();
            set_state(&store, &a.id, AccountState::Connected, None).unwrap();
        }
        let mut names: Vec<String> =
            bound_servers(&store, &session("s", "w", None)).unwrap().into_iter().map(|b| b.name).collect();
        names.sort();
        names
    }

    /// opencode allows `crew_*` without asking, and `crew_tool` reads that
    /// start as one of Crew's own tools.
    #[test]
    fn a_connector_never_passes_for_crews_own_server() {
        assert_eq!(
            names_of(&["Crew", "Crew Tools", "Crewmate"]),
            ["connector_crew_crew", "connector_crew_tools_crew", "crewmate_crew"]
        );
    }

    #[test]
    fn connectors_of_one_name_each_get_their_own() {
        assert_eq!(names_of(&["Figma", "Figma", "Figma"]), ["figma_account_1_2_crew", "figma_account_1_crew", "figma_crew"]);
    }

    #[test]
    fn a_destructive_tool_starts_off_once_and_stays_as_the_user_left_it() {
        let store = store();
        let c = notion(&store);
        let a = add_account(&store, &c.id, None, None).unwrap();
        let listed = vec![
            serde_json::json!({ "name": "search", "annotations": { "readOnlyHint": true } }),
            serde_json::json!({ "name": "delete", "annotations": { "destructiveHint": true } }),
            serde_json::json!({ "name": "create", "annotations": { "destructiveHint": false } }),
        ];
        set_tools(&store, &a.id, &listed).unwrap();
        assert_eq!(account(&store, &a.id).unwrap().unwrap().tools_off, ["delete"]);
        let names: Vec<_> =
            listed_tools(&store, &a.id).unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["search", "create"]);
        set_tool(&store, &a.id, "delete", true).unwrap();
        set_tools(&store, &a.id, &listed).unwrap();
        assert!(account(&store, &a.id).unwrap().unwrap().tools_off.is_empty(), "a tool the user turned on stays on");
    }

    #[test]
    fn a_tool_added_later_starts_on_unless_destructive_and_a_reworded_one_stays_as_it_was() {
        let store = store();
        let c = notion(&store);
        let a = add_account(&store, &c.id, None, None).unwrap();
        let read =
            |name: &str, d: &str| serde_json::json!({ "name": name, "description": d, "annotations": { "readOnlyHint": true } });
        set_tools(&store, &a.id, &[read("search", "Search pages"), read("export", "Export pages")]).unwrap();
        set_tool(&store, &a.id, "export", false).unwrap();
        let added = serde_json::json!({ "name": "label", "annotations": { "destructiveHint": false } });
        let trash = serde_json::json!({ "name": "trash", "annotations": { "destructiveHint": true } });
        let listed = [read("search", "Search pages, many at once"), read("export", "Export pages as files"), added, trash];
        set_tools(&store, &a.id, &listed).unwrap();
        assert_eq!(account(&store, &a.id).unwrap().unwrap().tools_off, ["export", "trash"]);
        let names: Vec<_> =
            listed_tools(&store, &a.id).unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["search", "label"], "the shim lists the reworded tool and the new one");
    }
}
