//! Central: the machine the others report to (`docs/proposals/workspaces-multi-entorno.md`).

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crew_core::connectors::machines::{self, Registered, Report};
use crew_core::placement;
use crew_core::store::{now_millis, Store};
use crew_protocol::{self as proto, NodeStatus, VaultMachine};
use serde_json::{json, Value};
use tokio::sync::watch;

use asks::Line;

pub(crate) mod asks;
pub(crate) mod bring;
pub(crate) mod letters;
pub(crate) mod moving;
pub(crate) mod prepare;
pub(crate) mod proposals;
pub(crate) mod registry;
#[cfg(test)]
mod tests;

/// What this build can do, told in every hello.
const CAPS: &[&str] = &[proto::CAP_CENTRAL, proto::CAP_REGISTRY, proto::CAP_AGENTS, proto::CAP_MACHINES];
/// How often a connected machine's `last_seen` is written: it says something
/// at every ping, and a write for each would be a disk sync for nothing.
const SEEN_EVERY: Duration = if cfg!(test) { Duration::from_millis(500) } else { Duration::from_secs(60) };

/// The daemon's first words to whoever connects.
pub fn hello(store: &Store, boot: &str) -> proto::Hello {
    proto::Hello {
        protocol: proto::PROTOCOL,
        version: env!("CARGO_PKG_VERSION").to_string(),
        boot: Some(boot.to_string()),
        node: store.with(placement::node_id).ok(),
        caps: CAPS.iter().map(|cap| cap.to_string()).collect(),
        methods: None,
    }
}

/// Whether what a daemon said first says it can do `cap`.
pub fn says_it_can(hello: &str, cap: &str) -> bool {
    let hello: Value = serde_json::from_str(hello).unwrap_or_default();
    hello["payload"]["caps"].as_array().is_some_and(|caps| caps.iter().any(|said| said == cap))
}

/// What this machine says of itself to Central, with `central_register`.
pub fn report(store: &Store) -> Result<Report, String> {
    Ok(Report {
        node: store.with(placement::node_id)?,
        version: env!("CARGO_PKG_VERSION").to_string(),
        caps: CAPS.iter().map(|cap| cap.to_string()).collect(),
        host: machines::host(store),
    })
}

type Listener = Box<dyn Fn(NodeStatus) + Send + Sync>;

pub struct Central {
    store: Store,
    /// Each machine connected now, and how many connections it has: one that
    /// came back while its last connection is still being given up has two.
    online: Mutex<HashMap<String, Online>>,
    listener: OnceLock<Listener>,
    /// Bumped when a machine may have been revoked: each connection checks its own.
    revoked: watch::Sender<()>,
    /// The list of workspaces every machine has.
    pub(crate) registry: Arc<registry::Registry>,
    /// The messages between agents on different machines.
    pub(crate) letters: Arc<letters::Letters>,
}

struct Online {
    connections: usize,
    /// As last told, for a machine whose row is gone when it leaves.
    told: NodeStatus,
}

impl Central {
    pub fn new(store: Store) -> Arc<Self> {
        let registry = registry::Registry::new(store.clone());
        let letters = letters::Letters::new(store.clone());
        Arc::new(Central {
            store,
            online: Mutex::default(),
            listener: OnceLock::new(),
            revoked: watch::channel(()).0,
            registry,
            letters,
        })
    }

    /// Who hears `node-status`.
    pub fn set_listener(&self, listener: impl Fn(NodeStatus) + Send + Sync + 'static) {
        let _ = self.listener.set(Box::new(listener));
    }

    /// This machine is its own Central: it is a machine like the others, with no connection to itself.
    pub fn register_self(&self) {
        if let Err(error) = machines::register_self(&self.store, &crate::machine::hostname(), env!("CARGO_PKG_VERSION"), CAPS) {
            tracing::warn!(%error, "central.self_unregistered");
        }
    }

    /// Machines were revoked: whatever they have open ends now.
    pub fn cut_revoked(&self) {
        self.revoked.send_replace(());
    }

    pub fn revocations(&self) -> watch::Receiver<()> {
        self.revoked.subscribe()
    }

    /// A machine connected, until the seat is dropped.
    pub fn arrive(self: &Arc<Self>, machine: &VaultMachine) -> Seat {
        let _ = machines::seen(&self.store, &machine.id, now_millis());
        let mut online = self.lock();
        let status = self.status(&machine.id, true).unwrap_or_else(|| NodeStatus {
            machine_id: machine.id.clone(),
            node: None,
            name: machine.name.clone(),
            version: None,
            online: true,
            last_seen: Some(now_millis()),
        });
        let entry = online.entry(machine.id.clone()).or_insert_with(|| Online { connections: 0, told: status.clone() });
        entry.connections += 1;
        if entry.connections == 1 {
            self.tell(status);
        }
        drop(online);
        Seat { central: self.clone(), machine: machine.id.clone(), heard: Instant::now(), wrote: Instant::now() }
    }

    /// A `central_*` request on a machine's connection.
    pub async fn peer_call(&self, machine: &VaultMachine, line: &Line, method: &str, params: Value) -> Result<Value, String> {
        match method {
            "central_answer" => line.answer(params),
            "central_register" => {
                let report: Report = serde_json::from_value(params).map_err(|e| e.to_string())?;
                match machines::register(&self.store, &machine.id, &report)? {
                    Registered::Known { acked, replaced } => {
                        tracing::info!(machine = %machine.name, node = %report.node, version = %report.version, "central.registered");
                        if replaced {
                            self.cut_revoked();
                        }
                        self.introduced(&machine.id);
                        if report.caps.iter().any(|cap| cap == proto::CAP_AGENTS) {
                            line.open(&report.node);
                            self.letters.is_on(&report.node);
                        }
                        Ok(json!({ "acked": acked }))
                    }
                    Registered::Taken => {
                        tracing::warn!(machine = %machine.name, node = %report.node, "central.node_id_taken");
                        Ok(json!({ "renew": true }))
                    }
                    Registered::Copy => {
                        tracing::warn!(machine = %machine.name, node = %report.node, "central.token_copied");
                        Ok(json!({ "copy": true }))
                    }
                }
            }
            "central_agents" | "central_read" | "central_letter" | "central_letters" => {
                self.letters.peer_call(line, method, params).await
            }
            other => self.registry.peer_call(machine, other, params).await,
        }
    }

    /// Tells who a connected machine is, once it said so.
    fn introduced(&self, machine: &str) {
        let mut online = self.lock();
        let Some(entry) = online.get_mut(machine) else { return };
        let Some(status) = self.status(machine, true) else { return };
        entry.told = status.clone();
        self.tell(status);
    }

    fn leave(&self, machine: &str, heard: Instant) {
        // Under the lock, so what a machine that comes back tells is never overtaken.
        let mut online = self.lock();
        let Some(entry) = online.get_mut(machine) else { return };
        entry.connections -= 1;
        if entry.connections > 0 {
            return;
        }
        let Some(Online { told, .. }) = online.remove(machine) else { return };
        // A connection that died quietly is given up a while after its last word.
        let at = now_millis() - heard.elapsed().as_millis() as i64;
        let _ = machines::seen(&self.store, machine, at);
        self.tell(self.status(machine, false).unwrap_or(NodeStatus { online: false, last_seen: Some(at), ..told }));
    }

    fn status(&self, machine: &str, online: bool) -> Option<NodeStatus> {
        machines::status(&self.store, machine, online).ok().flatten()
    }

    fn tell(&self, status: NodeStatus) {
        if let Some(listener) = self.listener.get() {
            listener(status);
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Online>> {
        self.online.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// A machine's place while its connection is open.
pub struct Seat {
    central: Arc<Central>,
    machine: String,
    heard: Instant,
    wrote: Instant,
}

impl Seat {
    /// It said something, a ping at least.
    pub fn heard(&mut self) {
        self.heard = Instant::now();
        if self.wrote.elapsed() >= SEEN_EVERY {
            self.wrote = self.heard;
            // Whoever has the database doesn't keep the connection from being read.
            let (store, machine, at) = (self.central.store.clone(), self.machine.clone(), now_millis());
            tokio::task::spawn_blocking(move || machines::seen(&store, &machine, at));
        }
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        self.central.leave(&self.machine, self.heard);
    }
}

/// Where machines may connect: this machine itself, or its tailnet address.
/// Any other is open to whoever shares the network, or to the internet, with
/// nothing but the machine's token between them, sent in the clear.
fn is_private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => ip.is_loopback() || (ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64),
        IpAddr::V6(ip) => ip.is_loopback() || ip.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

/// The sockets `address` names, all of them ones machines may connect on.
pub async fn listen_addresses(address: &str) -> Result<Vec<SocketAddr>, String> {
    let found: Vec<SocketAddr> =
        tokio::net::lookup_host(address).await.map_err(|e| format!("Couldn't listen on {address}: {e}"))?.collect();
    if found.is_empty() || found.iter().any(|at| !is_private(at.ip())) {
        return Err(format!(
            "Your other machines connect to this one over Tailscale, and {address} isn't a Tailscale address. \
             On that address, anyone on the same network could try to connect."
        ));
    }
    Ok(found)
}
