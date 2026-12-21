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

use std::collections::HashMap;
use std::sync::Mutex;

use crew_protocol::{Connector, NodeStatus, VaultMachine};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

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

pub fn revoke(store: &Store, id: &str) -> Result<(), String> {
    store.with(|conn| conn.execute("DELETE FROM vault_machines WHERE id = ?1 AND token_hash IS NOT NULL", [id]).map(drop))
}

/// Forgets every machine: a vault that was replaced serves none.
pub fn revoke_all(store: &Store) -> Result<(), String> {
    store.with(|conn| conn.execute("DELETE FROM vault_machines WHERE token_hash IS NOT NULL", []).map(drop))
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Registered {
    /// Known by its id from now on; `acked` is the last of its changes kept here.
    Known { acked: i64 },
    /// Another machine here has that id: this one's data folder is a copy.
    Taken,
}

/// Writes down who the machine `id` says it is. The first to say a node id
/// keeps it. A machine that changed its id starts over.
pub fn register(store: &Store, id: &str, report: &Report) -> Result<Registered, String> {
    // These come from another machine: nothing of any size is kept.
    if uuid::Uuid::parse_str(&report.node).is_err() {
        return Err("That is not a machine's id".into());
    }
    if report.version.len() > 64 || report.caps.len() > 64 || report.caps.iter().any(|cap| cap.len() > 64) {
        return Err("That says too much about the machine".into());
    }
    let caps = serde_json::to_string(&report.caps).map_err(|e| e.to_string())?;
    store.with_tx(|conn| {
        let taken = conn
            .query_row("SELECT 1 FROM vault_machines WHERE node_id = ?1 AND id <> ?2", params![report.node, id], |_| Ok(()))
            .optional()
            .map_err(|e| e.to_string())?;
        if taken.is_some() {
            return Ok(Registered::Taken);
        }
        let known = conn
            .execute(
                "UPDATE vault_machines
                    SET acked_seq = CASE WHEN node_id = ?2 THEN acked_seq ELSE 0 END,
                        node_id = ?2, version = ?3, caps = ?4, last_seen = ?5
                  WHERE id = ?1",
                params![id, report.node, report.version, caps, now_millis()],
            )
            .map_err(|e| e.to_string())?;
        if known == 0 {
            return Err("This machine is no longer known here".into());
        }
        let acked = conn
            .query_row("SELECT acked_seq FROM vault_machines WHERE id = ?1", [id], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        Ok(Registered::Known { acked })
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
}

pub fn snapshot(store: &Store) -> Result<Snapshot, String> {
    let connectors = super::list(store)?;
    let tools_raw = store.with(|conn| {
        conn.prepare("SELECT account_id, tools_raw FROM connector_tools_raw")?
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<HashMap<_, _>>>()
    })?;
    Ok(Snapshot { connectors, tools_raw })
}

/// Replaces this machine's copy of the config with the vault's.
pub fn import(store: &Store, snap: &Snapshot) -> Result<(), String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM connectors", [])?;
        for c in &snap.connectors {
            tx.execute(
                "INSERT INTO connectors (id, name, registry_name, url, icon_url, description, publisher, refused, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![c.id, c.name, c.registry_name, c.url, c.icon_url, c.description, c.publisher, c.refused, c.created_at],
            )?;
            for a in &c.accounts {
                tx.execute(
                    "INSERT INTO connector_accounts (id, connector_id, label, identity, state, error, tools_json, tools_off_json, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![
                        a.id,
                        c.id,
                        a.label,
                        a.identity,
                        super::state_text(a.state),
                        a.error,
                        serde_json::to_string(&a.tools).unwrap_or_default(),
                        serde_json::to_string(&a.tools_off).unwrap_or_default(),
                        a.created_at
                    ],
                )?;
                super::write_workspaces(&tx, &a.id, a.workspaces.as_deref())?;
                if let Some(raw) = snap.tools_raw.get(&a.id) {
                    tx.execute("INSERT INTO connector_tools_raw (account_id, tools_raw) VALUES (?1, ?2)", params![a.id, raw])?;
                }
            }
        }
        tx.commit()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::{self, NewConnector};
    use crew_protocol::AccountState;

    fn store() -> Store {
        Store::open(std::env::temp_dir().join(format!("machines-{}", uuid::Uuid::new_v4())).join("crew.db")).unwrap()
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

    fn report(node: &str) -> Report {
        Report { node: node.into(), version: "0.13.0".into(), caps: vec!["central-v1".into()] }
    }

    #[test]
    fn a_machine_is_known_by_its_id_and_a_copy_of_it_is_told_to_change() {
        let s = store();
        let (mac, _) = mint(&s, "mac").unwrap();
        let (copy, _) = mint(&s, "copy").unwrap();
        let node = uuid::Uuid::new_v4().to_string();
        assert_eq!(register(&s, &mac.id, &report(&node)).unwrap(), Registered::Known { acked: 0 });
        assert_eq!(register(&s, &mac.id, &report(&node)).unwrap(), Registered::Known { acked: 0 }, "again, as it reconnects");
        assert_eq!(register(&s, &copy.id, &report(&node)).unwrap(), Registered::Taken);
        assert_eq!(status(&s, &copy.id, true).unwrap().unwrap().node, None, "the copy took nothing");
        assert_eq!(status(&s, &mac.id, true).unwrap().unwrap().node, Some(node.clone()), "the first keeps it");

        // Added again under a new token, its old one revoked: the same machine.
        revoke(&s, &mac.id).unwrap();
        let (again, _) = mint(&s, "mac").unwrap();
        assert_eq!(register(&s, &again.id, &report(&node)).unwrap(), Registered::Known { acked: 0 });

        assert!(register(&s, "gone", &report(&uuid::Uuid::new_v4().to_string())).is_err());
        assert!(register(&s, &again.id, &report("not an id")).is_err());
    }

    #[test]
    fn a_machine_with_a_new_id_starts_over() {
        let s = store();
        let (mac, _) = mint(&s, "mac").unwrap();
        let (one, two) = (uuid::Uuid::new_v4().to_string(), uuid::Uuid::new_v4().to_string());
        register(&s, &mac.id, &report(&one)).unwrap();
        s.with(|c| c.execute("UPDATE vault_machines SET acked_seq = 7", [])).unwrap();
        assert_eq!(register(&s, &mac.id, &report(&one)).unwrap(), Registered::Known { acked: 7 });
        assert_eq!(register(&s, &mac.id, &report(&two)).unwrap(), Registered::Known { acked: 0 });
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
