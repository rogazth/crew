//! A vault on one machine, and the others sending it their calls (plans
//! `2026-10-23-integrations.md`, phase 3, and `2026-11-02-vault-calls.md`).
//!
//! - **Machines** the vault knows each come with a token of their own, minted
//!   by the vault for that machine and revocable on its own. The vault keeps
//!   only its hash. Such a token reads the connectors and runs tools on the
//!   vault; it can do nothing else (`crewd`'s peer connections).
//! - **The config** (connectors, accounts, bindings, tool switches and the
//!   tools' definitions) is the vault's; every other machine keeps a copy,
//!   replaced whole each time the vault's changes (`snapshot`, `import`), and
//!   spawns from it. No grant is in it.
//! - **A call** runs on the vault, with the vault's token. No connection
//!   between machines ever carries an access or refresh token, not even when
//!   the vault changes: every account signs in again on the new one.

use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;

use crew_protocol::{Connector, ConnectorAccount, NodeStatus, VaultMachine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::central_registry as list;
use crate::store::{now_millis, Store};

pub const MIGRATION_V47: &str = r#"
-- The machines using this vault: each one's token, hashed.
CREATE TABLE IF NOT EXISTS vault_machines (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_lease INTEGER
);
"#;

/// A machine's calls run on the vault now: it no longer leases anything.
pub const MIGRATION_V48: &str = "ALTER TABLE vault_machines RENAME COLUMN last_lease TO last_call;";

/// What a machine says of itself, and this one's own row, which has no token.
/// SQLite can't make `token_hash` nullable in place.
pub const MIGRATION_V66: &str = r#"
CREATE TABLE vault_machines_v66 (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  -- None on this machine's own row, so no token can ever be it.
  token_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  last_call  INTEGER,
  -- `node` runs sessions; `device` only looks and gives orders.
  kind       TEXT NOT NULL DEFAULT 'node',
  node_id    TEXT UNIQUE,
  version    TEXT,
  caps       TEXT NOT NULL DEFAULT '[]',
  acked_seq  INTEGER NOT NULL DEFAULT 0,
  -- By this machine's clock.
  last_seen  INTEGER
);
INSERT INTO vault_machines_v66 (id, name, token_hash, created_at, last_call)
  SELECT id, name, token_hash, created_at, last_call FROM vault_machines;
DROP TABLE vault_machines;
ALTER TABLE vault_machines_v66 RENAME TO vault_machines;
"#;

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// A new machine's token, shown once: the vault keeps only its hash.
pub fn mint(store: &Store, name: &str) -> Result<(VaultMachine, String), String> {
    let id = uuid::Uuid::new_v4().to_string();
    let token = format!("machine-{}", super::oauth::random_token());
    let now = now_millis();
    store.with(|conn| {
        conn.execute(
            "INSERT INTO vault_machines (id, name, token_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, name, hash(&token), now],
        )
        .map(drop)
    })?;
    Ok((VaultMachine { id, name: name.to_string(), created_at: now, last_call: None }, token))
}

/// The machines using this one: its own row isn't one of them.
pub fn machines(store: &Store) -> Result<Vec<VaultMachine>, String> {
    store.with(|conn| {
        conn.prepare(
            "SELECT id, name, created_at, last_call FROM vault_machines WHERE token_hash IS NOT NULL ORDER BY created_at",
        )?
        .query_map([], |row| {
            Ok(VaultMachine { id: row.get(0)?, name: row.get(1)?, created_at: row.get(2)?, last_call: row.get(3)? })
        })?
        .collect()
    })
}

/// The name of each machine that said who it is, by its id.
pub fn names(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<(String, String)>> {
    conn.prepare(
        "SELECT node_id, name FROM vault_machines WHERE token_hash IS NOT NULL AND node_id IS NOT NULL ORDER BY created_at",
    )?
    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
    .collect()
}

/// A person takes a machine out: by its row's `id`, or by its node id when
/// this one took the place of the Central it used and it never connected here.
pub fn revoke(store: &Store, id: &str) -> Result<(), String> {
    store.with_tx(|conn| {
        let done: rusqlite::Result<()> = (|| {
            let row: Option<(Option<String>, String)> = conn
                .query_row("SELECT node_id, name FROM vault_machines WHERE id = ?1 AND token_hash IS NOT NULL", [id], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .optional()?;
            conn.execute("DELETE FROM vault_machines WHERE id = ?1 AND token_hash IS NOT NULL", [id])?;
            match row {
                Some((None, name)) => list::await_no_more_named(conn, &name),
                Some((Some(node), _)) => list::await_no_more(conn, &node),
                None => list::await_no_more(conn, id),
            }
        })();
        done.map_err(|e| e.to_string())
    })
}

/// Forgets every machine: a vault that was replaced serves none, and waits for none.
pub fn revoke_all(store: &Store) -> Result<(), String> {
    store.with_tx(|conn| {
        conn.execute("DELETE FROM vault_machines WHERE token_hash IS NOT NULL", [])
            .and_then(|_| list::await_none(conn))
            .map_err(|e| e.to_string())
    })
}

/// The machine a token is, if any.
pub fn machine_of(store: &Store, token: &str) -> Result<Option<VaultMachine>, String> {
    store.with(|conn| {
        conn.query_row("SELECT id, name, created_at, last_call FROM vault_machines WHERE token_hash = ?1", [hash(token)], |row| {
            Ok(VaultMachine { id: row.get(0)?, name: row.get(1)?, created_at: row.get(2)?, last_call: row.get(3)? })
        })
        .optional()
    })
}

/// Whether a machine is still known here: revoking one ends what it has open.
pub fn is_known(store: &Store, id: &str) -> Result<bool, String> {
    store.with(|conn| {
        conn.query_row("SELECT 1 FROM vault_machines WHERE id = ?1", [id], |_| Ok(())).optional().map(|row| row.is_some())
    })
}

pub fn called(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| conn.execute("UPDATE vault_machines SET last_call = ?2 WHERE id = ?1", params![id, now_millis()]).map(drop))
}

/* ── Who each machine is ──────────────────────────────────────────────── */

/// What a machine says of itself each time it connects.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Report {
    pub node: String,
    pub version: String,
    #[serde(default)]
    pub caps: Vec<String>,
    /// The computer and folder it runs from (`host`). None when it can't tell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Registered {
    /// Known by its id from now on; `acked` is the last of its changes kept
    /// here. `replaced` when it had another row, now gone with its token.
    Known { acked: i64, replaced: bool },
    /// Another machine here has that id: this one's data folder is a copy.
    Taken,
    /// Another machine uses this very token: the data folder was copied with
    /// its connection in it. Nothing was written down.
    Copy,
}

/// The computer and the folder this daemon keeps its data in, hashed. A copy of
/// the folder says another one, so it is worked out each time and never saved.
pub fn host(store: &Store) -> Option<String> {
    let folder = store.with(|conn| Ok(conn.path().map(std::path::PathBuf::from))).ok()??;
    let folder = folder.parent()?.canonicalize().ok()?;
    Some(hash(&format!("{} {}", computer()?, folder.display())))
}

/// The computer's own id, from its system.
#[cfg(target_os = "macos")]
fn computer() -> Option<String> {
    let mut id = [0u8; 16];
    let wait = libc::timespec { tv_sec: 1, tv_nsec: 0 };
    // SAFETY: it writes the 16 bytes `id` has, and only reads `wait`.
    let failed = unsafe { libc::gethostuuid(id.as_mut_ptr(), &wait) };
    (failed == 0).then(|| uuid::Uuid::from_bytes(id).to_string())
}

#[cfg(not(target_os = "macos"))]
fn computer() -> Option<String> {
    let id = std::fs::read_to_string("/etc/machine-id").ok()?;
    let id = id.trim();
    // "uninitialized" is what an image nobody started yet holds.
    (id.len() == 32).then(|| id.to_string())
}

/// Writes down who the machine `id` says it is. The first to say a node id
/// keeps it, unless the same computer says it again from the same folder: it
/// was added again, and its old row goes. A machine that changed its id
/// starts over.
pub fn register(store: &Store, id: &str, report: &Report) -> Result<Registered, String> {
    // These come from another machine: nothing of any size is kept.
    if uuid::Uuid::parse_str(&report.node).is_err() {
        return Err("That is not a machine's id".into());
    }
    if report.version.len() > 64
        || report.caps.len() > 64
        || report.caps.iter().any(|cap| cap.len() > 64)
        || report.host.as_ref().is_some_and(|host| host.len() > 64)
    {
        return Err("That says too much about the machine".into());
    }
    let caps = serde_json::to_string(&report.caps).map_err(|e| e.to_string())?;
    store.with_tx(|conn| {
        let own: Option<String> = conn
            .query_row("SELECT host FROM vault_machines WHERE id = ?1", [id], |row| row.get(0))
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or("This machine is no longer known here")?;
        // Whether or not the first is connected now: they would take turns otherwise.
        if own.is_some() && report.host.is_some() && own != report.host {
            return Ok(Registered::Copy);
        }
        let other: Option<(String, Option<String>, i64)> = conn
            .query_row(
                "SELECT id, host, acked_seq FROM vault_machines WHERE node_id = ?1 AND id <> ?2",
                params![report.node, id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let replaced = other.is_some();
        if let Some((other, host, acked)) = other {
            if host.is_none() || host != report.host {
                return Ok(Registered::Taken);
            }
            conn.execute("DELETE FROM vault_machines WHERE id = ?1", [&other]).map_err(|e| e.to_string())?;
            conn.execute("UPDATE vault_machines SET node_id = ?2, acked_seq = ?3 WHERE id = ?1", params![id, report.node, acked])
                .map_err(|e| e.to_string())?;
        }
        conn.execute(
            "UPDATE vault_machines
                SET acked_seq = CASE WHEN node_id = ?2 THEN acked_seq ELSE 0 END,
                    node_id = ?2, version = ?3, caps = ?4, last_seen = ?5, host = COALESCE(?6, host)
              WHERE id = ?1",
            params![id, report.node, report.version, caps, now_millis(), report.host],
        )
        .map_err(|e| e.to_string())?;
        let acked = conn
            .query_row("SELECT acked_seq FROM vault_machines WHERE id = ?1", [id], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        Ok(Registered::Known { acked, replaced })
    })
}

/// This machine's own row, so it is a machine like the others: it holds its
/// node id, which a copy of its data folder is then refused.
pub fn register_self(store: &Store, name: &str, version: &str, caps: &[&str]) -> Result<(), String> {
    let caps = serde_json::to_string(caps).map_err(|e| e.to_string())?;
    store.with_tx(|conn| {
        let write = || {
            let node = crate::placement::node_id(conn)?;
            conn.execute("DELETE FROM vault_machines WHERE token_hash IS NULL AND node_id IS NOT ?1", [&node])?;
            conn.execute("UPDATE vault_machines SET node_id = NULL WHERE node_id = ?1 AND token_hash IS NOT NULL", [&node])?;
            let now = now_millis();
            conn.execute(
                "INSERT INTO vault_machines (id, name, created_at, node_id, version, caps, last_seen)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?3)
                 ON CONFLICT (node_id) DO UPDATE SET name = excluded.name, version = excluded.version,
                   caps = excluded.caps, last_seen = excluded.last_seen",
                params![uuid::Uuid::new_v4().to_string(), name, now, node, version, caps],
            )
        };
        write().map(drop).map_err(|e: rusqlite::Error| e.to_string())
    })
}

/// This machine uses another one now, and is known there.
pub fn forget_self(store: &Store) -> Result<(), String> {
    store.with(|conn| conn.execute("DELETE FROM vault_machines WHERE token_hash IS NULL", []).map(drop))
}

pub fn seen(store: &Store, id: &str, at: i64) -> Result<(), String> {
    store.with(|conn| conn.execute("UPDATE vault_machines SET last_seen = ?2 WHERE id = ?1", params![id, at]).map(drop))
}

/// A machine as `node-status` tells it. None once it was revoked.
pub fn status(store: &Store, id: &str, online: bool) -> Result<Option<NodeStatus>, String> {
    store.with(|conn| {
        conn.query_row("SELECT id, node_id, name, version, last_seen FROM vault_machines WHERE id = ?1", [id], |row| {
            Ok(NodeStatus {
                machine_id: row.get(0)?,
                node: row.get(1)?,
                name: row.get(2)?,
                version: row.get(3)?,
                online,
                last_seen: row.get(4)?,
            })
        })
        .optional()
    })
}

/// How often one machine may call: enough for sessions at work, not a loop
/// that drains the vault.
pub struct RateLimit {
    per_minute: usize,
    seen: Mutex<HashMap<String, Vec<i64>>>,
}

impl RateLimit {
    pub fn new(per_minute: usize) -> Self {
        RateLimit { per_minute, seen: Mutex::new(HashMap::new()) }
    }

    pub fn allow(&self, machine: &str) -> bool {
        let now = now_millis();
        let mut seen = self.seen.lock().unwrap_or_else(|e| e.into_inner());
        let times = seen.entry(machine.to_string()).or_default();
        times.retain(|t| now - t < 60_000);
        if times.len() >= self.per_minute {
            return false;
        }
        times.push(now);
        true
    }
}

/// Calls one machine may have running at once.
#[derive(Clone)]
pub struct InFlight {
    most: usize,
    counts: std::sync::Arc<Mutex<HashMap<String, usize>>>,
}

/// A call counted as running, until it is dropped.
pub struct Running {
    machine: String,
    counts: std::sync::Arc<Mutex<HashMap<String, usize>>>,
}

impl InFlight {
    pub fn new(most: usize) -> Self {
        InFlight { most, counts: Default::default() }
    }

    pub fn enter(&self, machine: &str) -> Option<Running> {
        let mut counts = self.counts.lock().unwrap_or_else(|e| e.into_inner());
        let count = counts.entry(machine.to_string()).or_default();
        if *count >= self.most {
            return None;
        }
        *count += 1;
        Some(Running { machine: machine.to_string(), counts: self.counts.clone() })
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let mut counts = self.counts.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = counts.get_mut(&self.machine) {
            *count = count.saturating_sub(1);
        }
    }
}

/* ── Calling the vault ────────────────────────────────────────────────── */

/// The most a call's arguments or its answer may be between machines. A
/// WebSocket frame stops at 16 MiB, and one past that closes the connection
/// with every call on it.
pub const MAX_RELAYED_BYTES: usize = 8 << 20;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RelayError {
    /// The vault can't be reached: the call was not sent.
    Offline,
    /// The call was sent and its answer never came: it may have run.
    Lost,
    /// The vault answered no, in a line for the model.
    Refused(String),
}

/// How a machine that is not the vault reaches it (`crewd`'s link).
pub trait VaultLink: Send + Sync {
    /// Runs a tool on the vault. A call that may have run is never sent
    /// twice to be run again: it may send an email. Only a `repeatable` one
    /// (a tool that says it changes nothing) is, once, when the vault
    /// restarted before it answered.
    fn call<'a>(
        &'a self,
        account_id: &'a str,
        tool: &'a str,
        arguments: serde_json::Value,
        repeatable: bool,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<serde_json::Value, RelayError>> + Send + 'a>>;
    /// Asks the vault to list the account's tools again if its list is old. A
    /// change comes back with the config.
    fn refresh_tools(&self, account_id: &str);
    /// The vault's machine, for the lines a model reads: "devbox".
    fn vault_name(&self) -> String;
    /// Since when the vault can't be reached, while it can't.
    fn offline_since(&self) -> Option<i64>;
}

/// "14:02", for "offline since".
pub fn clock(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let local = unsafe {
        let t = secs as libc::time_t;
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&t, &mut tm);
        tm
    };
    format!("{:02}:{:02}", local.tm_hour, local.tm_min)
}

/* ── The config every machine keeps a copy of ────────────────────────── */

/// The vault's connectors whole, as a machine replaces its copy with them.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub connectors: Vec<Connector>,
    /// Each account's tools as the server listed them, for the shim.
    pub tools_raw: HashMap<String, String>,
    /// The accounts the person removed, for a vault that has to tell them from
    /// ones it never heard of.
    #[serde(default)]
    pub removed: BTreeSet<String>,
}

pub fn snapshot(store: &Store) -> Result<Snapshot, String> {
    let mut connectors = super::list(store)?;
    let (tools_raw, removed) = store.with(|conn| {
        // Each machine has its own id for some: they are said by the one all know.
        for account in connectors.iter_mut().flat_map(|c| &mut c.accounts) {
            for id in account.workspaces.iter_mut().flatten() {
                *id = crate::central_registry::global_id(conn, id)?;
            }
        }
        let tools_raw = conn
            .prepare("SELECT account_id, tools_raw FROM connector_tools_raw")?
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        Ok((tools_raw, super::removed(conn)?))
    })?;
    Ok(Snapshot { connectors, tools_raw, removed })
}

/// Replaces this machine's copy of the config with the vault's.
pub fn import(store: &Store, snap: &Snapshot) -> Result<(), String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM connectors", [])?;
        for c in &snap.connectors {
            insert_connector(&tx, c)?;
            for a in &c.accounts {
                insert_account(&tx, &c.id, a, snap.tools_raw.get(&a.id))?;
            }
        }
        super::keep_removed(&tx, snap.removed.iter().cloned())?;
        tx.commit()
    })
}

fn insert_connector(conn: &Connection, c: &Connector) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO connectors (id, name, registry_name, url, icon_url, description, publisher, refused, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![c.id, c.name, c.registry_name, c.url, c.icon_url, c.description, c.publisher, c.refused, c.created_at],
    )
    .map(drop)
}

/// An account as another machine has it, its workspaces by the ids this one gives them.
fn insert_account(
    conn: &Connection,
    connector_id: &str,
    a: &ConnectorAccount,
    tools_raw: Option<&String>,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO connector_accounts (id, connector_id, label, identity, state, error, tools_json, tools_off_json, created_at, waits_on, waits_name)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            a.id,
            connector_id,
            a.label,
            a.identity,
            super::state_text(a.state),
            a.error,
            serde_json::to_string(&a.tools).unwrap_or_default(),
            serde_json::to_string(&a.tools_off).unwrap_or_default(),
            a.created_at,
            a.waiting_on,
            a.waiting_for
        ],
    )?;
    let here = a.workspaces.as_ref().map(|all| all.iter().map(|id| crate::central_registry::local_id(conn, id)).collect());
    let here: Option<rusqlite::Result<Vec<String>>> = here;
    super::write_workspaces(conn, &a.id, here.transpose()?.as_deref())?;
    if let Some(raw) = tools_raw {
        conn.execute("INSERT INTO connector_tools_raw (account_id, tools_raw) VALUES (?1, ?2)", params![a.id, raw])?;
    }
    Ok(())
}

/// Adds to this machine's config the accounts in `ids` it doesn't have, as
/// `snap` has them, each to the connector of its service, which comes along
/// where there is none. They wait for `from`, called `name`, until what became
/// of their sign-ins is settled. One removed here is left out, and those `snap`
/// says were removed are remembered. Done again, it adds nothing.
pub(super) fn add_missing(store: &Store, snap: &Snapshot, ids: &[String], from: &str, name: &str) -> Result<(), String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let removed = super::removed(&tx)?;
        for c in &snap.connectors {
            for a in c.accounts.iter().filter(|a| ids.contains(&a.id) && !removed.contains(&a.id)) {
                if tx.prepare("SELECT 1 FROM connector_accounts WHERE id = ?1")?.exists([&a.id])? {
                    continue;
                }
                let here: Option<String> = tx
                    .query_row(
                        "SELECT id FROM connectors WHERE id = ?1 OR url = ?2 ORDER BY id = ?1 DESC",
                        [&c.id, &c.url],
                        |row| row.get(0),
                    )
                    .optional()?;
                if here.is_none() {
                    insert_connector(&tx, c)?;
                }
                let mut a = a.clone();
                if a.waiting_on.is_none() {
                    (a.waiting_on, a.waiting_for) = (Some(from.to_string()), Some(name.to_string()));
                }
                insert_account(&tx, here.as_ref().unwrap_or(&c.id), &a, snap.tools_raw.get(&a.id))?;
            }
        }
        super::keep_removed(&tx, snap.removed.iter().cloned())?;
        tx.commit()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::{self, NewConnector};
    use crew_protocol::AccountState;

    fn store() -> Store {
        Store::open(crate::test_dir::root().join(format!("machines-{}", uuid::Uuid::new_v4())).join("crew.db")).unwrap()
    }

    #[test]
    fn a_machine_comes_with_its_own_token_until_it_is_revoked() {
        let s = store();
        let (devbox, token) = mint(&s, "devbox").unwrap();
        assert_eq!(machine_of(&s, &token).unwrap().unwrap().id, devbox.id);
        assert!(machine_of(&s, "machine-guess").unwrap().is_none());
        assert!(machine_of(&s, "the daemon's own token").unwrap().is_none());
        let stored: String = s.with(|c| c.query_row("SELECT token_hash FROM vault_machines", [], |r| r.get(0))).unwrap();
        assert_ne!(stored, token, "only the hash is kept");
        revoke(&s, &devbox.id).unwrap();
        assert!(machine_of(&s, &token).unwrap().is_none());
    }

    fn known(acked: i64) -> Registered {
        Registered::Known { acked, replaced: false }
    }

    fn report(node: &str) -> Report {
        Report { node: node.into(), version: "0.13.0".into(), caps: vec!["central-v1".into()], host: None }
    }

    #[test]
    fn a_machine_is_known_by_its_id_and_a_copy_of_it_is_told_to_change() {
        let s = store();
        let (mac, _) = mint(&s, "mac").unwrap();
        let (copy, _) = mint(&s, "copy").unwrap();
        let node = uuid::Uuid::new_v4().to_string();
        assert_eq!(register(&s, &mac.id, &report(&node)).unwrap(), known(0));
        assert_eq!(register(&s, &mac.id, &report(&node)).unwrap(), known(0), "again, as it reconnects");
        assert_eq!(register(&s, &copy.id, &report(&node)).unwrap(), Registered::Taken);
        assert_eq!(status(&s, &copy.id, true).unwrap().unwrap().node, None, "the copy took nothing");
        assert_eq!(status(&s, &mac.id, true).unwrap().unwrap().node, Some(node.clone()), "the first keeps it");

        // Added again under a new token, its old one revoked: the same machine.
        revoke(&s, &mac.id).unwrap();
        let (again, _) = mint(&s, "mac").unwrap();
        assert_eq!(register(&s, &again.id, &report(&node)).unwrap(), known(0));

        assert!(register(&s, "gone", &report(&uuid::Uuid::new_v4().to_string())).is_err());
        assert!(register(&s, &again.id, &report("not an id")).is_err());
    }

    fn on(host: &str, node: &str) -> Report {
        Report { host: Some(host.into()), ..report(node) }
    }

    #[test]
    fn a_machine_added_again_under_another_name_takes_its_old_place() {
        let s = store();
        let node = uuid::Uuid::new_v4().to_string();
        let (old, old_token) = mint(&s, "mac").unwrap();
        assert_eq!(register(&s, &old.id, &on("a", &node)).unwrap(), known(0));
        s.with(|c| c.execute("UPDATE vault_machines SET acked_seq = 7", [])).unwrap();

        // The data folder on another computer, or on one that can't say which it is, is a copy.
        let (copy, _) = mint(&s, "copy").unwrap();
        assert_eq!(register(&s, &copy.id, &on("b", &node)).unwrap(), Registered::Taken);
        assert_eq!(register(&s, &copy.id, &report(&node)).unwrap(), Registered::Taken);
        assert!(machine_of(&s, &old_token).unwrap().is_some());

        let (again, _) = mint(&s, "studio").unwrap();
        assert_eq!(register(&s, &again.id, &on("a", &node)).unwrap(), Registered::Known { acked: 7, replaced: true });
        assert!(machine_of(&s, &old_token).unwrap().is_none(), "its old token went with its old row");
        assert_eq!(status(&s, &again.id, true).unwrap().unwrap().node, Some(node.clone()));
        assert_eq!(register(&s, &again.id, &on("a", &node)).unwrap(), known(7));
    }

    #[test]
    fn a_token_serves_the_computer_that_used_it_first() {
        let s = store();
        let node = uuid::Uuid::new_v4().to_string();
        let (mac, _) = mint(&s, "mac").unwrap();
        assert_eq!(register(&s, &mac.id, &report(&node)).unwrap(), known(0), "it can't tell which computer it is");
        assert_eq!(register(&s, &mac.id, &on("a", &node)).unwrap(), known(0));
        assert_eq!(register(&s, &mac.id, &on("b", &node)).unwrap(), Registered::Copy);
        let renewed = uuid::Uuid::new_v4().to_string();
        assert_eq!(register(&s, &mac.id, &on("b", &renewed)).unwrap(), Registered::Copy, "nor with an id of its own");
        assert_eq!(status(&s, &mac.id, true).unwrap().unwrap().node, Some(node.clone()), "nothing was written");
        assert_eq!(register(&s, &mac.id, &on("a", &node)).unwrap(), known(0));
    }

    #[test]
    fn a_copied_folder_says_another_host() {
        let (one, two) = (store(), store());
        assert!(host(&one).is_none_or(|host| host.len() == 64));
        assert_eq!(host(&one), host(&one));
        #[cfg(target_os = "macos")]
        assert_ne!(host(&one), host(&two));
        let _ = two;
    }

    #[test]
    fn a_machine_with_a_new_id_starts_over() {
        let s = store();
        let (mac, _) = mint(&s, "mac").unwrap();
        let (one, two) = (uuid::Uuid::new_v4().to_string(), uuid::Uuid::new_v4().to_string());
        register(&s, &mac.id, &report(&one)).unwrap();
        s.with(|c| c.execute("UPDATE vault_machines SET acked_seq = 7", [])).unwrap();
        assert_eq!(register(&s, &mac.id, &report(&one)).unwrap(), known(7));
        assert_eq!(register(&s, &mac.id, &report(&two)).unwrap(), known(0));
    }

    #[test]
    fn its_own_row_holds_its_id_and_is_no_machine_to_list_or_revoke() {
        let s = store();
        register_self(&s, "falcon", "0.13.0", &["central-v1"]).unwrap();
        register_self(&s, "falcon-2", "0.13.1", &["central-v1"]).unwrap();
        let (id, name, token): (String, String, Option<String>) = s
            .with(|c| {
                c.query_row("SELECT id, name, token_hash FROM vault_machines", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            })
            .unwrap();
        assert_eq!((name.as_str(), token), ("falcon-2", None), "one row, brought up to date");
        assert!(machines(&s).unwrap().is_empty());
        revoke(&s, &id).unwrap();
        revoke_all(&s).unwrap();
        assert!(is_known(&s, &id).unwrap());

        // A machine whose data folder is a copy of this one's.
        let node = s.with(crate::placement::node_id).unwrap();
        let (copy, _) = mint(&s, "copy").unwrap();
        assert_eq!(register(&s, &copy.id, &report(&node)).unwrap(), Registered::Taken);
        forget_self(&s).unwrap();
        assert!(!is_known(&s, &id).unwrap());
        assert_eq!(machines(&s).unwrap().len(), 1, "only its own row went");
    }

    #[test]
    fn a_new_id_is_taken_only_while_the_old_one_is_the_one_refused() {
        let s = store();
        let old = s.with(crate::placement::node_id).unwrap();
        let new = s.with(|c| crate::placement::renew_node_id(c, &old)).unwrap();
        assert_ne!(old, new);
        assert_eq!(s.with(|c| crate::placement::renew_node_id(c, &old)).unwrap(), new, "asked twice, changed once");
        assert_eq!(s.with(crate::placement::node_id).unwrap(), new);
    }

    #[test]
    fn the_machines_known_before_v66_keep_their_tokens() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(MIGRATION_V47).unwrap();
        conn.execute_batch(MIGRATION_V48).unwrap();
        conn.execute(
            "INSERT INTO vault_machines (id, name, token_hash, created_at, last_call) VALUES ('m', 'devbox', ?1, 1, 2)",
            [hash("machine-x")],
        )
        .unwrap();
        conn.execute_batch(MIGRATION_V66).unwrap();
        let row: (String, i64, String, Option<String>, Option<i64>) = conn
            .query_row(
                "SELECT name, last_call, kind, node_id, last_seen FROM vault_machines WHERE token_hash = ?1",
                [hash("machine-x")],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(row, ("devbox".into(), 2, "node".into(), None, None));
    }

    #[test]
    fn a_copy_of_the_config_is_the_vaults_whole() {
        let vault = store();
        let c = connectors::add(
            &vault,
            NewConnector {
                name: "Notion".into(),
                registry_name: Some("com.notion/mcp".into()),
                url: "https://mcp.notion.com/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: "notion.com".into(),
            },
        )
        .unwrap();
        let a = connectors::add_account(&vault, &c.id, None, None).unwrap();
        connectors::set_state(&vault, &a.id, AccountState::Connected, None).unwrap();
        connectors::set_workspaces(&vault, &a.id, Some(&["w1".into()])).unwrap();
        connectors::set_tools(&vault, &a.id, &[serde_json::json!({ "name": "search", "annotations": { "readOnlyHint": true } })])
            .unwrap();
        let copy = store();
        connectors::add(
            &copy,
            NewConnector {
                name: "Stale".into(),
                registry_name: None,
                url: "https://x.dev/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: "x.dev".into(),
            },
        )
        .unwrap();
        let snap = snapshot(&vault).unwrap();
        import(&copy, &snap).unwrap();
        assert_eq!(snapshot(&copy).unwrap(), snap);
        assert_eq!(connectors::listed_tools(&copy, &a.id).unwrap().len(), 1);
    }

    #[test]
    fn a_machine_that_calls_too_often_is_held_back() {
        let limit = RateLimit::new(3);
        assert!((0..3).all(|_| limit.allow("m")));
        assert!(!limit.allow("m"));
        assert!(limit.allow("other"));
    }

    #[test]
    fn a_machine_with_too_many_calls_running_waits_for_one_to_end() {
        let running = InFlight::new(2);
        let (one, _two) = (running.enter("m").unwrap(), running.enter("m").unwrap());
        assert!(running.enter("m").is_none());
        assert!(running.enter("other").is_some());
        drop(one);
        assert!(running.enter("m").is_some());
    }
}
