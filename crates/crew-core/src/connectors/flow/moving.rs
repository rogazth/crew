//! The accounts' trip to another machine, when the vault changes
//! (`docs/proposals/workspaces-multi-entorno.md`, 3.9).
//!
//! A service that rotates its refresh tokens takes a second copy in use for a
//! theft and signs the account out, so at every moment one machine at most may
//! refresh an account:
//!
//! - **The old vault** stops using its accounts, lets what was running end, and
//!   only then seals them. From there it is frozen, on disk, so a restart finds
//!   it so. It thaws only when the window says that nothing landed, and lets the
//!   accounts go only against the receipt that they did.
//! - **The new one** opens the box once, keeps the grants aside, reads them back
//!   from the disk, and then writes down that they landed: that line is what
//!   decides. Putting them in use comes after, and is picked up again if cut.
//!   Asked for a move that didn't land, it spends the key before it answers, so
//!   the answer stays true.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use crew_protocol::{AccountState, ConnectorAccount, VaultMoveOpened, VaultMoveSealed, VaultMoveSettled, VaultMoving};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::{revoke_at_service, Connectors, Grant, Unavailable};
use crate::connectors::machines::{self, Snapshot};
use crate::connectors::seal::{self, Opener};
use crate::connectors::{self, on_hold};
use crate::store::{self as app_state, now_millis, Store};

/// How long the calls already running have to end before the accounts are sealed.
const DRAIN: Duration = if cfg!(test) { Duration::from_secs(2) } else { Duration::from_secs(30) };
const CALLED_OFF: &str = "The move was called off.";
/// How long a key waits for its box.
const KEY_TTL: Duration = Duration::from_secs(120);
const STATE_LEAVING: &str = "vault:leaving";
const STATE_ARRIVING: &str = "vault:arriving";
/// Grants that came in and are not in use yet are kept under their key after this.
const ASIDE: &str = "arriving:";
/// The moves that landed here and are remembered, for a window that asks late.
const LANDED_KEPT: usize = 8;

/// Whether this vault may use its accounts.
#[derive(Clone, Copy, PartialEq, Eq, Default)]
enum Phase {
    #[default]
    Open,
    /// What runs may end, and refresh to do so; nothing starts.
    Draining,
    /// Another machine may hold the accounts: they are not used here.
    Frozen,
}

#[derive(Default)]
struct Gate {
    phase: Phase,
    /// Where the accounts are going, for the line a call gets.
    to: String,
    working: usize,
    /// The key of a move the window gave up while it hadn't heard of its box:
    /// a request still running, or still on its way, seals nothing to it.
    called_off: Option<String>,
}

#[derive(Default)]
pub(super) struct Moving {
    gate: std::sync::Mutex<Gate>,
    /// The key of the move this machine waits for.
    opener: std::sync::Mutex<Option<(Opener, Instant)>>,
    /// Held while accounts land, so a question about them waits for the answer.
    landing: tokio::sync::Mutex<()>,
}

/// The old vault's side, kept from before the box leaves until it is over.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Leaving {
    key: String,
    to: String,
    receipt: String,
    since: i64,
    /// The new vault has them: what is left is to delete the ones here.
    #[serde(default)]
    gone: bool,
}

/// The new vault's side.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Arriving {
    /// Stored, and not in use yet.
    landing: Option<Landing>,
    landed: Vec<Landed>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Landing {
    from: String,
    /// They come late, to a vault that already runs without them.
    late: bool,
    keys: Vec<String>,
    config: Snapshot,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Landed {
    key: String,
    receipt: String,
}

/// What travels sealed.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bundle {
    /// Makes the receipt say nothing about the tokens.
    nonce: String,
    config: Snapshot,
    grants: HashMap<String, Grant>,
}

/// Something using the accounts: the freeze waits for it to end.
pub(super) struct Working<'a>(&'a Moving);

impl Drop for Working<'_> {
    fn drop(&mut self) {
        self.0.gate().working -= 1;
    }
}

/// Lets the accounts be used again unless the box left.
struct Thaw<'a>(Option<&'a Moving>);

impl Drop for Thaw<'_> {
    fn drop(&mut self) {
        if let Some(moving) = self.0 {
            moving.gate().phase = Phase::Open;
        }
    }
}

impl Moving {
    /// As the last run of the daemon left it.
    pub(super) fn resume(store: &Store) -> Result<Self, String> {
        let moving = Self::default();
        if let Some(leaving) = read::<Leaving>(store, STATE_LEAVING)? {
            let mut gate = moving.gate();
            gate.phase = Phase::Frozen;
            gate.to = leaving.to;
        }
        Ok(moving)
    }

    fn gate(&self) -> std::sync::MutexGuard<'_, Gate> {
        self.gate.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn read<T: serde::de::DeserializeOwned>(store: &Store, key: &str) -> Result<Option<T>, String> {
    match app_state::get(store, key.into())? {
        Some(text) => serde_json::from_str(&text).map(Some).map_err(|e| format!("Couldn't read the vault's move: {e}")),
        None => Ok(None),
    }
}

/// Written through to the disk: the store's own writes may be lost to a power
/// cut, and after this one another machine is told to act on it.
fn keep<T: Serialize>(store: &Store, key: &str, value: &T) -> Result<(), String> {
    let text = serde_json::to_string(value).map_err(|e| e.to_string())?;
    let _ = store.with(|conn| conn.pragma_update(None, "synchronous", "FULL"));
    let kept = app_state::set(store, key.into(), text);
    let _ = store.with(|conn| conn.pragma_update(None, "synchronous", "NORMAL"));
    kept
}

fn receipt_of(plain: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(plain))
}

/// Of two grants for the same thing, the one to keep. A Google account's is
/// shared by its apps, and one that allows more of them serves them all;
/// otherwise the one of the machine in charge.
fn choose(in_charge: Grant, other: Grant) -> Grant {
    fn scopes(grant: &Grant) -> HashSet<&str> {
        grant.scope.as_deref().unwrap_or_default().split_whitespace().collect()
    }
    let more = {
        let (ours, theirs) = (scopes(&in_charge), scopes(&other));
        theirs.len() > ours.len() && theirs.is_superset(&ours)
    };
    if more {
        other
    } else {
        in_charge
    }
}

impl Connectors {
    /// Taken by whatever uses or changes the accounts, for as long as it does.
    pub(super) fn working(&self) -> Result<Working<'_>, String> {
        let mut gate = self.moving.gate();
        if gate.phase != Phase::Open {
            return Err(moving_line(&gate.to));
        }
        gate.working += 1;
        Ok(Working(&self.moving))
    }

    /// Refuses once another machine may hold the accounts. Asked under the
    /// grant's lock, which sealing takes too.
    pub(super) fn not_frozen(&self) -> Result<(), String> {
        let gate = self.moving.gate();
        match gate.phase {
            Phase::Frozen => Err(moving_line(&gate.to)),
            _ => Ok(()),
        }
    }

    /// The answer for an account whose sign-in is on a machine that is off.
    pub(super) fn held_elsewhere(&self, account_id: &str) -> Option<Unavailable> {
        let machine = connectors::account(&self.store, account_id).ok().flatten()?.waiting_for?;
        Some(Unavailable(format!(
            "{} is on hold: its sign-in is on {machine}, which is off. It works again once {machine} is back on, or after signing in again in Settings › Integrations.",
            self.label(account_id)
        )))
    }

    /// Whether a machine may leave its part as vault now.
    pub fn may_let_go(&self) -> Result<(), String> {
        match self.leaving()? {
            Some(leaving) if !leaving.gone => {
                Err(format!("This vault's accounts are on their way to {}. Finish the move first.", leaving.to))
            }
            _ => Ok(()),
        }
    }

    /// The move this vault waits on, if any.
    pub fn moving(&self) -> Result<Option<VaultMoving>, String> {
        Ok(self.leaving()?.filter(|l| !l.gone).map(|l| VaultMoving { key: l.key, to: l.to, since: l.since }))
    }

    fn leaving(&self) -> Result<Option<Leaving>, String> {
        read(&self.store, STATE_LEAVING)
    }

    fn arriving(&self) -> Result<Arriving, String> {
        Ok(read(&self.store, STATE_ARRIVING)?.unwrap_or_default())
    }

    /// The move is over for this machine, whatever it is from now on.
    pub fn forget_leaving(&self) -> Result<(), String> {
        app_state::delete(&self.store, STATE_LEAVING.into())?;
        self.moving.gate().phase = Phase::Open;
        Ok(())
    }

    /* ── The old vault ────────────────────────────────────────────────── */

    /// Freezes the accounts and seals them to the new vault's `key`. Those in
    /// `skip` stay behind: the new vault has its own.
    pub async fn move_seal(&self, key: &str, to: &str, skip: &[String]) -> Result<VaultMoveSealed, String> {
        if self.link().is_some() {
            return Err("This machine isn't the vault".into());
        }
        {
            let mut gate = self.moving.gate();
            if gate.phase != Phase::Open {
                return Err(format!("This vault is already moving to {}.", gate.to));
            }
            if gate.called_off.as_deref() == Some(key) {
                return Err(CALLED_OFF.into());
            }
            gate.phase = Phase::Draining;
            gate.to = to.to_string();
        }
        let mut thaw = Thaw(Some(&self.moving));
        let until = Instant::now() + DRAIN;
        loop {
            {
                let mut gate = self.moving.gate();
                if gate.called_off.as_deref() == Some(key) {
                    return Err(CALLED_OFF.into());
                }
                if gate.working == 0 || Instant::now() >= until {
                    gate.phase = Phase::Frozen;
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }

        let config = machines::snapshot(&self.store)?;
        let mut wanted = HashSet::new();
        for account in config.connectors.iter().flat_map(|c| &c.accounts).filter(|a| !skip.contains(&a.id)) {
            wanted.extend(self.grant_key(&account.id)?);
        }
        let mut grants = HashMap::new();
        for key in wanted {
            // A refresh that was past the freeze ends, and its token is the one that goes.
            let lock = self.refresh_lock(&key);
            let _held = lock.lock().await;
            if let Some(grant) = self.vault.get(&key)? {
                grants.insert(key, grant);
            }
        }
        let bundle = Bundle { nonce: URL_SAFE_NO_PAD.encode(rand::random::<[u8; 16]>()), config, grants };
        let plain = Zeroizing::new(serde_json::to_vec(&bundle).map_err(|e| e.to_string())?);
        let sealed = seal::seal(key, &plain)?;
        // From here only an abort or a receipt ends it, a restart included.
        let leaving = Leaving { key: key.into(), to: to.into(), receipt: receipt_of(&plain), since: now_millis(), gone: false };
        {
            // Under the gate, as giving it up is: one of the two sees the other.
            let gate = self.moving.gate();
            if gate.called_off.as_deref() == Some(key) {
                return Err(CALLED_OFF.into());
            }
            keep(&self.store, STATE_LEAVING, &leaving)?;
            thaw.0 = None;
        }
        self.changed();
        Ok(VaultMoveSealed { bundle: sealed })
    }

    /// Nothing landed, says the window, which asked the new vault: this one
    /// uses its accounts again.
    pub fn move_abort(&self, key: &str) -> Result<(), String> {
        let leaving = {
            let mut gate = self.moving.gate();
            let leaving = self.leaving()?;
            if leaving.is_none() {
                gate.called_off = Some(key.into());
            }
            leaving
        };
        match leaving {
            None => Ok(()),
            Some(leaving) if leaving.key != key => Err("That isn't the move this vault waits on.".into()),
            Some(leaving) if leaving.gone => Err(format!("{} has the accounts already.", leaving.to)),
            Some(_) => {
                self.forget_leaving()?;
                self.changed();
                Ok(())
            }
        }
    }

    /// The new vault stored the accounts, and `receipt` proves it: the ones
    /// here are no one's any more. They are deleted, never given back to their
    /// services, which would sign the new vault out.
    pub fn move_done(&self, receipt: &str) -> Result<(), String> {
        let Some(mut leaving) = self.leaving()? else {
            // Asked again after it all ended.
            return if self.vault.all()?.is_empty() { Ok(()) } else { Err("This vault isn't moving.".into()) };
        };
        if leaving.receipt != receipt {
            return Err("That receipt isn't for the accounts this vault sealed.".into());
        }
        if !leaving.gone {
            leaving.gone = true;
            keep(&self.store, STATE_LEAVING, &leaving)?;
        }
        self.finish_leaving().map(drop)
    }

    /// Deletes what a finished move left here. Whether there was one.
    pub fn finish_leaving(&self) -> Result<bool, String> {
        if !self.leaving()?.is_some_and(|l| l.gone) {
            return Ok(false);
        }
        self.vault.change(&mut |grants| grants.clear())?;
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        Ok(true)
    }

    /* ── The new vault ────────────────────────────────────────────────── */

    /// A key for one move. It takes the place of any before it.
    pub async fn move_open(&self) -> Result<VaultMoveOpened, String> {
        let _landing = self.moving.landing.lock().await;
        self.may_let_go()?;
        self.sweep_aside()?;
        let opener = Opener::new();
        let key = opener.public();
        *self.opener() = Some((opener, Instant::now()));
        let mut held = Vec::new();
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if account.waiting_for.is_none() && self.grant_of(&account.id)?.is_some() {
                held.push(account.id);
            }
        }
        Ok(VaultMoveOpened { key, held })
    }

    /// Stores what the old vault sealed to `key`. After this answers, the
    /// accounts are this machine's; `move_apply` puts them in use.
    pub async fn move_store(&self, key: &str, bundle: &str, from: &str, late: bool) -> Result<String, String> {
        let _landing = self.moving.landing.lock().await;
        let opener = {
            let mut waiting = self.opener();
            if waiting.as_ref().is_none_or(|(opener, _)| opener.public() != key) {
                return Err("This machine isn't waiting for those accounts.".into());
            }
            waiting.take()
        };
        let opener = opener.filter(|(_, at)| at.elapsed() < KEY_TTL).ok_or("The move took too long. Try again.")?.0;
        let plain = opener.open(bundle)?;
        let bundle: Bundle = serde_json::from_slice(&plain).map_err(|_| "The accounts came in a form Crew can't read.")?;
        let receipt = receipt_of(&plain);

        let mut arriving = self.arriving()?;
        if arriving.landing.is_some() {
            return Err("This machine is still taking in the accounts of another move.".into());
        }
        let mut coming = bundle.grants;
        if late {
            let mut needed = HashSet::new();
            for account in self.waiting_on(from)? {
                needed.extend(self.grant_key(&account.id)?);
            }
            coming.retain(|key, _| needed.contains(key));
        }
        let stored = self
            .vault
            .change(&mut |grants| {
                for (key, grant) in &coming {
                    grants.insert(format!("{ASIDE}{key}"), grant.clone());
                }
            })
            .and_then(|()| self.vault.stored())
            .and_then(|kept| {
                let whole = coming.iter().all(|(key, grant)| kept.get(&format!("{ASIDE}{key}")) == Some(grant));
                whole.then_some(()).ok_or_else(|| "This machine couldn't save the accounts.".to_string())
            });
        if let Err(e) = stored {
            let _ = self.sweep_aside();
            return Err(e);
        }
        arriving.landing = Some(Landing { from: from.into(), late, keys: coming.into_keys().collect(), config: bundle.config });
        arriving.landed.push(Landed { key: key.into(), receipt: receipt.clone() });
        let extra = arriving.landed.len().saturating_sub(LANDED_KEPT);
        arriving.landed.drain(..extra);
        if let Err(e) = keep(&self.store, STATE_ARRIVING, &arriving) {
            let _ = self.sweep_aside();
            return Err(e);
        }
        Ok(receipt)
    }

    /// How the move of `key` ended here. Not landed, the key is spent first: a
    /// box still on its way finds nothing to open it.
    pub async fn move_settle(&self, key: &str) -> Result<VaultMoveSettled, String> {
        let _landing = self.moving.landing.lock().await;
        if let Some(landed) = self.arriving()?.landed.into_iter().find(|l| l.key == key) {
            return Ok(VaultMoveSettled { landed: true, receipt: Some(landed.receipt) });
        }
        self.opener().take_if(|(opener, _)| opener.public() == key);
        Ok(VaultMoveSettled { landed: false, receipt: None })
    }

    /// Whether accounts that landed are still to be put in use, and make this
    /// machine the vault.
    pub fn landing_waits(&self) -> Result<Option<bool>, String> {
        Ok(self.arriving()?.landing.map(|l| l.late))
    }

    /// Puts the accounts that landed in use. Cut half way, it is done again
    /// from the start and ends the same.
    pub async fn move_apply(&self) -> Result<(), String> {
        let _landing = self.moving.landing.lock().await;
        let mut arriving = self.arriving()?;
        let Some(landing) = arriving.landing.clone() else { return Ok(()) };
        let waited: Vec<ConnectorAccount> = if landing.late { self.waiting_on(&landing.from)? } else { Vec::new() };
        if !landing.late {
            machines::import(&self.store, &landing.config)?;
            self.drop_own_grants(&landing.keys, true).await?;
        }
        {
            // A refresh of a grant about to be replaced must not write over it.
            let mut keys = landing.keys.clone();
            keys.sort();
            let locks: Vec<_> = keys.iter().map(|key| self.refresh_lock(key)).collect();
            let mut held = Vec::new();
            for lock in &locks {
                held.push(lock.lock().await);
            }
            self.vault.change(&mut |grants| {
                for key in &landing.keys {
                    let Some(came) = grants.remove(&format!("{ASIDE}{key}")) else { continue };
                    let kept = match grants.remove(key) {
                        Some(own) if landing.late => choose(own, came),
                        Some(own) => choose(came, own),
                        None => came,
                    };
                    grants.insert(key.clone(), kept);
                }
            })?;
        }
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        if landing.late {
            let there: HashMap<&str, &ConnectorAccount> =
                landing.config.connectors.iter().flat_map(|c| &c.accounts).map(|a| (a.id.as_str(), a)).collect();
            for account in waited {
                let (state, error) = match (self.grant_of(&account.id)?, there.get(account.id.as_str())) {
                    (Some(_), Some(was)) if was.state != AccountState::Expired => (was.state, was.error.as_deref()),
                    (Some(_), _) => (AccountState::Connected, None),
                    (None, _) => (AccountState::Expired, Some("Its sign-in ran out")),
                };
                connectors::set_state(&self.store, &account.id, state, error)?;
            }
        } else {
            for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
                let here = self.grant_of(&account.id)?.is_some();
                match account.state {
                    _ if account.waiting_for.is_some() && here => {
                        connectors::set_state(&self.store, &account.id, AccountState::Connected, None)?
                    }
                    AccountState::Connected | AccountState::Failed | AccountState::NeedsScope if !here => {
                        connectors::set_state(&self.store, &account.id, AccountState::Expired, Some("Its sign-in ran out"))?
                    }
                    _ => {}
                }
            }
            self.forget_unfinished_sign_ins()?;
        }
        self.check_google_scopes();
        arriving.landing = None;
        keep(&self.store, STATE_ARRIVING, &arriving)?;
        self.changed();
        Ok(())
    }

    /// This machine becomes the vault while `from`, the old one, is off: its
    /// config comes, its accounts wait for it.
    pub async fn start_waiting(&self, config: Option<Snapshot>, from: &str) -> Result<(), String> {
        self.set_link(None);
        if let Some(config) = &config {
            machines::import(&self.store, config)?;
        }
        self.drop_own_grants(&[], false).await?;
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if self.grant_of(&account.id)?.is_some() {
                connectors::set_state(&self.store, &account.id, AccountState::Connected, None)?;
            } else if matches!(account.state, AccountState::Connected | AccountState::Failed | AccountState::NeedsScope) {
                connectors::set_state(&self.store, &account.id, AccountState::Expired, Some(&on_hold(from)))?;
            }
        }
        self.forget_unfinished_sign_ins()?;
        self.changed();
        Ok(())
    }

    /// `from` isn't coming back: the accounts that waited for it ask for a sign-in.
    pub fn stop_waiting(&self, from: &str) -> Result<(), String> {
        for account in self.waiting_on(from)? {
            let line = format!("Its sign-in stayed on {from}");
            connectors::set_state(&self.store, &account.id, AccountState::Expired, Some(&line))?;
        }
        self.changed();
        Ok(())
    }

    fn waiting_on(&self, machine: &str) -> Result<Vec<ConnectorAccount>, String> {
        Ok(connectors::list(&self.store)?
            .into_iter()
            .flat_map(|c| c.accounts)
            .filter(|a| a.waiting_for.as_deref() == Some(machine))
            .collect())
    }

    /// Removes what this machine held from before it took in another vault's
    /// config, but for the accounts there that wait for just this machine. Its
    /// own accounts are given back to their services. One the config knows is
    /// not: its service may sign out the other vault's too.
    async fn drop_own_grants(&self, arriving: &[String], landing: bool) -> Result<(), String> {
        let mut known = HashSet::new();
        let mut wanted = HashSet::new();
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if let Some(key) = self.grant_key(&account.id)? {
                if account.waiting_for.is_some() {
                    wanted.insert(key.clone());
                }
                known.insert(key);
            }
        }
        for key in self.vault.all()?.into_keys() {
            if (landing && key.starts_with(ASIDE)) || arriving.contains(&key) || wanted.contains(&key) {
                continue;
            }
            let lock = self.refresh_lock(&key);
            let _held = lock.lock().await;
            let Some(grant) = self.vault.get(&key)? else { continue };
            if !known.contains(&key) && !key.starts_with(ASIDE) {
                revoke_at_service(&key, &grant).await;
            }
            self.vault.delete(&key)?;
        }
        Ok(())
    }

    fn grant_of(&self, account_id: &str) -> Result<Option<Grant>, String> {
        match self.grant_key(account_id)? {
            Some(key) => self.vault.get(&key),
            None => Ok(None),
        }
    }

    fn opener(&self) -> std::sync::MutexGuard<'_, Option<(Opener, Instant)>> {
        self.moving.opener.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Forgets grants kept aside by a landing that didn't end: no line says
    /// they landed, so they are still the old vault's.
    fn sweep_aside(&self) -> Result<(), String> {
        if self.arriving()?.landing.is_some() || !self.vault.all()?.keys().any(|key| key.starts_with(ASIDE)) {
            return Ok(());
        }
        self.vault.change(&mut |grants| grants.retain(|key, _| !key.starts_with(ASIDE)))
    }
}

/// How many of a vault's grants are in use, or ready to be.
pub(super) fn in_use<'a>(keys: impl Iterator<Item = &'a String>) -> usize {
    keys.filter(|key| !key.starts_with(ASIDE)).count()
}

fn moving_line(to: &str) -> String {
    format!("Crew's connectors are moving to {to}. Nothing was sent, so it is safe to try again in a minute.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::vault::{MemoryVault, VaultStore};
    use crate::connectors::NewConnector;
    use std::sync::Arc;

    struct Side {
        store: Store,
        vault: Arc<MemoryVault>,
        connectors: Arc<Connectors>,
    }

    impl Side {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("cm-{}", uuid::Uuid::new_v4()));
            let store = Store::open(dir.join("crew.db")).expect("store");
            let vault = Arc::new(MemoryVault::default());
            let connectors = Connectors::new(store.clone(), vault.clone(), Arc::new(|| {})).expect("connectors");
            Side { store, vault, connectors }
        }

        /// The daemon stops where it is and starts again.
        fn restart(&mut self) {
            self.connectors = Connectors::new(self.store.clone(), self.vault.clone(), Arc::new(|| {})).expect("connectors");
        }

        fn account(&self) -> String {
            let new = NewConnector {
                name: "Fake".into(),
                registry_name: None,
                url: "https://fake.example/mcp".into(),
                icon_url: None,
                description: String::new(),
                publisher: "x".into(),
            };
            let connector = connectors::add(&self.store, new).unwrap();
            let account = connectors::add_account(&self.store, &connector.id, None, None).unwrap();
            connectors::set_state(&self.store, &account.id, AccountState::Connected, None).unwrap();
            self.vault.put(&account.id, &grant("of the old vault", "")).unwrap();
            account.id
        }
    }

    fn grant(token: &str, scope: &str) -> Grant {
        serde_json::from_value(serde_json::json!({
            "issuer": "https://fake.example", "tokenEndpoint": "https://fake.example/token",
            "revocationEndpoint": null, "resource": "https://fake.example/mcp", "clientId": "c",
            "refreshToken": token, "accessToken": token, "expiresAt": null, "scope": scope,
        }))
        .unwrap()
    }

    /// The box is open and its accounts stored: from there a daemon that
    /// stops takes them up when it starts, and says so when asked.
    #[test]
    fn accounts_stored_before_a_stop_are_taken_up_after_it() {
        let (old, mut new) = (Side::new(), Side::new());
        let account = old.account();
        let opened = new.connectors.block_on(new.connectors.move_open()).unwrap();
        let sealed = old.connectors.block_on(old.connectors.move_seal(&opened.key, "cloud", &[])).unwrap();
        let stored = new.connectors.move_store(&opened.key, &sealed.bundle, "studio", false);
        let receipt = new.connectors.block_on(stored).unwrap();
        assert!(new.vault.get(&account).unwrap().is_none(), "not in use yet");
        assert_eq!(new.connectors.grant_count().unwrap(), 0);

        new.restart();
        assert_eq!(new.connectors.landing_waits().unwrap(), Some(false));
        new.connectors.block_on(new.connectors.move_apply()).unwrap();
        // Cut before the line that says it is done, it is done again.
        new.connectors.block_on(new.connectors.move_apply()).unwrap();
        assert_eq!(new.vault.get(&account).unwrap().unwrap().refresh_token.as_deref(), Some("of the old vault"));
        assert_eq!(new.connectors.grant_count().unwrap(), 1);
        let settled = new.connectors.block_on(new.connectors.move_settle(&opened.key)).unwrap();
        assert_eq!((settled.landed, settled.receipt), (true, Some(receipt.clone())));

        // And the old one, stopped between hearing it and deleting, deletes at its start.
        old.connectors.move_done("another").unwrap_err();
        let mut leaving = old.connectors.leaving().unwrap().unwrap();
        leaving.gone = true;
        keep(&old.store, STATE_LEAVING, &leaving).unwrap();
        assert!(old.connectors.finish_leaving().unwrap());
        assert!(old.vault.all().unwrap().is_empty());
    }

    /// Stored without the line that says they landed: they are still the old vault's.
    #[test]
    fn accounts_without_their_line_never_landed() {
        let new = Side::new();
        new.vault.put(&format!("{ASIDE}a"), &grant("half way", "")).unwrap();
        let settled = new.connectors.block_on(new.connectors.move_settle("k")).unwrap();
        assert!(!settled.landed);
        assert_eq!(new.connectors.landing_waits().unwrap(), None);
        new.connectors.block_on(new.connectors.move_open()).unwrap();
        assert!(new.vault.all().unwrap().is_empty());
    }

    #[test]
    fn of_two_grants_the_one_that_serves_every_app_stays() {
        let token = |grant: Grant| grant.refresh_token.unwrap();
        assert_eq!(token(choose(grant("mine", "mail"), grant("other", "mail"))), "mine");
        assert_eq!(token(choose(grant("mine", "mail"), grant("other", "mail drive"))), "other");
        assert_eq!(token(choose(grant("mine", "mail drive"), grant("other", "mail docs files"))), "mine");
    }
}
