//! The accounts' trip to another machine, when the vault changes
//! (`docs/proposals/workspaces-multi-entorno.md`, 3.9).
//!
//! A service that rotates its refresh tokens takes a second copy in use for a
//! theft and signs the account out, so at every moment one machine at most may
//! refresh an account:
//!
//! - **The old vault** stops using its accounts, lets what was running end, and
//!   only then seals them. From there it is frozen, on disk, so a restart finds
//!   it so. It thaws only when the window says that nothing landed, and lets go
//!   only the accounts its receipt names.
//! - **The new one** opens the box once, keeps the grants aside, reads them back
//!   from the disk, and then writes down that they landed: that line is what
//!   decides. Putting them in use comes after, and is picked up again if cut.
//!   Asked for a move that didn't land, it spends the key before it answers, so
//!   the answer stays true. An account the person signed in to here already is
//!   not written over: this sign-in stays, and the old vault's goes.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use crew_protocol::{AccountState, ConnectorAccount, VaultMoveOpened, VaultMoveSealed, VaultMoveSettled, VaultMoving};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::{revoke_at_service, Connectors, Grant, Unavailable};
use crate::connectors::builtin::Builtin;
use crate::connectors::machines::{self, Snapshot};
use crate::connectors::seal::{self, Opener};
use crate::connectors::{self, google};
use crate::store::{self as app_state, now_millis, Store};

/// How long the calls already running have to end before the accounts are sealed.
const DRAIN: Duration = if cfg!(test) { Duration::from_secs(2) } else { Duration::from_secs(30) };
const CALLED_OFF: &str = "The move was called off.";
/// How long a key waits for its box.
const KEY_TTL: Duration = Duration::from_secs(120);
const STATE_LEAVING: &str = "vault:leaving";
const STATE_ARRIVING: &str = "vault:arriving";
const STATE_WAITING: &str = "vault:waiting";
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
    /// The grants its receipt named, which are the ones to delete.
    #[serde(default)]
    taken: Vec<String>,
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
    /// The old vault, by the id the window gave.
    from: String,
    /// They come late, to a vault that already runs without them.
    late: bool,
    keys: Vec<String>,
    /// The accounts this machine never heard of, whose config comes too.
    #[serde(default)]
    missing: Vec<String>,
    config: Snapshot,
}

/// Of what the old vault sent, what this machine takes.
#[derive(Default)]
struct Sorted {
    coming: HashMap<String, Grant>,
    /// The keys the old vault is to delete.
    taken: Vec<String>,
    /// The accounts this machine never heard of.
    missing: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Landed {
    key: String,
    receipt: String,
}

/// The old vault was off when this machine took its place.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Waiting {
    /// Its id in the window that changed the vault.
    from: String,
    name: String,
    /// Written before the first step, so one cut half way goes on from here.
    config: Option<Snapshot>,
    ready: bool,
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
        Some(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|e| format!("Couldn't read how your main computer's move was going: {e}")),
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

/// The proof the box was opened, and the grants the old vault is to delete.
/// Opaque to the window, which only carries it.
fn receipt_for(plain: &[u8], taken: &[String]) -> Result<String, String> {
    let taken = serde_json::to_vec(taken).map_err(|e| e.to_string())?;
    Ok(format!("{}.{}", receipt_of(plain), URL_SAFE_NO_PAD.encode(taken)))
}

fn read_receipt(receipt: &str) -> Option<(&str, Vec<String>)> {
    let (proof, taken) = receipt.split_once('.')?;
    Some((proof, serde_json::from_slice(&URL_SAFE_NO_PAD.decode(taken).ok()?).ok()?))
}

/// Whether the old vault's grant takes the place of the one signed in here.
/// Only a Google account's that allows more: its apps share one grant, which
/// serves them all, and Google doesn't rotate it.
fn serves_more(key: &str, came: &Grant, own: &Grant) -> bool {
    fn scopes(grant: &Grant) -> HashSet<&str> {
        grant.scope.as_deref().unwrap_or_default().split_whitespace().collect()
    }
    let (came, own) = (scopes(came), scopes(own));
    google::is_grant_key(key) && came.len() > own.len() && came.is_superset(&own)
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
        let account = connectors::account(&self.store, account_id).ok().flatten()?;
        account.waiting_on?;
        let machine = account.waiting_for.unwrap_or_else(|| "another machine".into());
        Some(Unavailable(format!(
            "{} is on hold: its sign-in is on {machine}, which is off. It works again once {machine} is back on, or after signing in again in Settings › Connectors.",
            self.label(account_id)
        )))
    }

    /// Whether a machine may leave its part as vault now.
    pub fn may_let_go(&self) -> Result<(), String> {
        match self.leaving()? {
            Some(leaving) if !leaving.gone => {
                Err(format!("This computer's accounts are on their way to {}. Finish the move first.", leaving.to))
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
        // Its mark says what to delete: with none left, nothing would. The rest
        // goes too: it is of accounts the new vault doesn't have, and an old
        // sign-in found here later would pass for one made here since.
        if self.all_gone()? {
            self.vault.change(&mut |grants| grants.retain(|key, _| is_aside(key)))?;
            self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        }
        app_state::delete(&self.store, STATE_LEAVING.into())?;
        self.moving.gate().phase = Phase::Open;
        Ok(())
    }

    /* ── The old vault ────────────────────────────────────────────────── */

    /// Freezes the accounts and seals them to the new vault's `key`. Those in
    /// `skip` stay behind: the new vault has its own.
    pub async fn move_seal(&self, key: &str, to: &str, skip: &[String]) -> Result<VaultMoveSealed, String> {
        if self.link().is_some() {
            return Err("This isn't your main computer".into());
        }
        {
            let mut gate = self.moving.gate();
            if gate.phase != Phase::Open {
                return Err(format!("Your accounts are already moving to {}.", gate.to));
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
        let leaving = Leaving {
            key: key.into(),
            to: to.into(),
            receipt: receipt_of(&plain),
            since: now_millis(),
            gone: false,
            taken: Vec::new(),
        };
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
            Some(leaving) if leaving.key != key => Err("That isn't the move this computer waits on.".into()),
            Some(leaving) if leaving.gone => Err(format!("{} has the accounts already.", leaving.to)),
            Some(_) => {
                self.forget_leaving()?;
                self.changed();
                Ok(())
            }
        }
    }

    /// The new vault stored the accounts, and `receipt` proves it: those it
    /// names are no one's here any more. They are deleted, never given back to
    /// their services, which would sign the new vault out. Whether this
    /// machine is still to stop being the vault.
    pub fn move_done(&self, receipt: &str) -> Result<bool, String> {
        let Some(mut leaving) = self.leaving()? else {
            // Asked again after it all ended.
            let over = self.link().is_some() || self.grant_count()? == 0;
            return if over { Ok(false) } else { Err("This computer's accounts aren't moving.".into()) };
        };
        let Some((_, taken)) = read_receipt(receipt).filter(|(proof, _)| *proof == leaving.receipt) else {
            return Err("That receipt isn't for the accounts this computer sent.".into());
        };
        if !leaving.gone {
            leaving.gone = true;
            leaving.taken = taken;
            keep(&self.store, STATE_LEAVING, &leaving)?;
        }
        self.finish_leaving()?;
        Ok(true)
    }

    /// Whether another machine took this one's accounts: a grant left here is
    /// of an account that one doesn't have, and isn't used.
    pub(super) fn all_gone(&self) -> Result<bool, String> {
        Ok(self.leaving()?.is_some_and(|l| l.gone))
    }

    /// Deletes what a finished move left here. Whether there was one.
    pub fn finish_leaving(&self) -> Result<bool, String> {
        let Some(leaving) = self.leaving()?.filter(|l| l.gone) else { return Ok(false) };
        if self.vault.all()?.keys().any(|key| leaving.taken.contains(key)) {
            self.vault.change(&mut |grants| grants.retain(|key, _| !leaving.taken.contains(key)))?;
        }
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        Ok(true)
    }

    /* ── The new vault ────────────────────────────────────────────────── */

    /// A key for one move. It takes the place of any before it.
    pub async fn move_open(&self) -> Result<VaultMoveOpened, String> {
        let _landing = self.moving.landing.lock().await;
        self.may_let_go()?;
        // The accounts come back to a vault they left: its mark is of the trip
        // before, and would delete these at the next start.
        if self.leaving()?.is_some() {
            self.forget_leaving()?;
        }
        self.sweep_aside()?;
        let opener = Opener::new();
        let key = opener.public();
        *self.opener() = Some((opener, Instant::now()));
        let mut held = Vec::new();
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            // A Google account's comes even so: the old one may allow more apps (`serves_more`).
            let Some(key) = self.grant_key(&account.id)?.filter(|key| !google::is_grant_key(key)) else { continue };
            if self.vault.get(&key)?.is_some() {
                held.push(account.id);
            }
        }
        Ok(VaultMoveOpened { key, held })
    }

    /// Stores what the old vault sealed to `key`. After this answers, the
    /// accounts its receipt names are this machine's; `move_apply` puts them
    /// in use.
    pub async fn move_store(&self, key: &str, bundle: &str, from: &str, late: bool) -> Result<String, String> {
        let _landing = self.moving.landing.lock().await;
        let opener = {
            let mut waiting = self.opener();
            if waiting.as_ref().is_none_or(|(opener, _)| opener.public() != key) {
                return Err("This computer isn't waiting for those accounts.".into());
            }
            waiting.take()
        };
        let opener = opener.filter(|(_, at)| at.elapsed() < KEY_TTL).ok_or("The move took too long. Try again.")?.0;
        let plain = opener.open(bundle)?;
        let bundle: Bundle = serde_json::from_slice(&plain).map_err(|_| "The accounts came in a form Crew can't read.")?;

        let mut arriving = self.arriving()?;
        if arriving.landing.is_some() {
            return Err("This computer is still taking in the accounts of another move.".into());
        }
        let Sorted { coming, taken, missing } = self.sort_out(&bundle, late)?;
        let receipt = receipt_for(&plain, &taken)?;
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
                whole.then_some(()).ok_or_else(|| "This computer couldn't save the accounts.".to_string())
            });
        if let Err(e) = stored {
            let _ = self.sweep_aside();
            return Err(e);
        }
        arriving.landing =
            Some(Landing { from: from.into(), late, keys: coming.into_keys().collect(), missing, config: bundle.config });
        arriving.landed.push(Landed { key: key.into(), receipt: receipt.clone() });
        let extra = arriving.landed.len().saturating_sub(LANDED_KEPT);
        arriving.landed.drain(..extra);
        if let Err(e) = keep(&self.store, STATE_ARRIVING, &arriving) {
            let _ = self.sweep_aside();
            return Err(e);
        }
        Ok(receipt)
    }

    /// Of what came, the grants this machine takes, and the keys the old vault
    /// is to delete: those, and the ones of the accounts signed in here. What
    /// is on neither list stays there, since nothing here can use it. Late, an
    /// account that isn't here was either removed here, and has no place, or
    /// added there after the last copy of the config this machine got.
    fn sort_out(&self, bundle: &Bundle, late: bool) -> Result<Sorted, String> {
        let Sorted { mut coming, mut taken, mut missing } = Sorted::default();
        let removed = self.store.with(connectors::removed)?;
        let installed = connectors::list(&self.store)?;
        for connector in &bundle.config.connectors {
            let of_google = Builtin::of(connector).is_some_and(|b| b.family() == "google");
            for account in &connector.accounts {
                let there = match &account.identity {
                    Some(identity) if of_google => google::grant_key(identity),
                    _ if of_google => continue,
                    _ => account.id.clone(),
                };
                let known = installed.iter().flat_map(|c| &c.accounts).any(|a| a.id == account.id);
                // The config comes along with the accounts, unless they are late.
                let here = if !late {
                    there.clone()
                } else if known {
                    let Some(here) = self.grant_key(&account.id)? else { continue };
                    here
                } else if removed.contains(&account.id) {
                    continue;
                } else {
                    // Signed in here as the same Google account, it is here already under another id.
                    let twin = of_google
                        && installed
                            .iter()
                            .filter(|c| c.url == connector.url)
                            .flat_map(|c| &c.accounts)
                            .any(|a| a.identity.as_deref().is_some_and(|identity| google::grant_key(identity) == there));
                    let signed_in = bundle.grants.contains_key(&there) || account.state != AccountState::Pending;
                    if !twin && signed_in {
                        missing.push(account.id.clone());
                    }
                    there.clone()
                };
                let own = self.vault.get(&here)?;
                match bundle.grants.get(&there) {
                    Some(came) if here == there && own.as_ref().is_none_or(|own| serves_more(&there, came, own)) => {
                        coming.insert(there.clone(), came.clone());
                    }
                    _ if own.is_none() => continue,
                    _ => {}
                }
                if !taken.contains(&there) {
                    taken.push(there);
                }
            }
        }
        Ok(Sorted { coming, taken, missing })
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
        if !landing.late {
            machines::import(&self.store, &landing.config)?;
            self.drop_unknown_grants().await?;
        } else {
            let name = self.waiting()?.filter(|w| w.from == landing.from).map_or_else(|| "another machine".into(), |w| w.name);
            machines::add_missing(&self.store, &landing.config, &landing.missing, &landing.from, &name)?;
        }
        let mut known = HashSet::new();
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            known.extend(self.grant_key(&account.id)?);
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
                    // Its account was removed since it landed.
                    if !known.contains(key) {
                        continue;
                    }
                    let kept = match grants.remove(key) {
                        Some(own) if !serves_more(key, &came, &own) => own,
                        _ => came,
                    };
                    grants.insert(key.clone(), kept);
                }
            })?;
        }
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        if landing.late {
            let there: HashMap<&str, &ConnectorAccount> =
                landing.config.connectors.iter().flat_map(|c| &c.accounts).map(|a| (a.id.as_str(), a)).collect();
            for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
                let came = self.grant_key(&account.id)?.is_some_and(|key| landing.keys.contains(&key));
                if !came && account.waiting_on.as_ref() != Some(&landing.from) {
                    continue;
                }
                let (state, error) = match (self.grant_of(&account.id)?, there.get(account.id.as_str())) {
                    (Some(_), Some(was)) if was.state != AccountState::Expired => (was.state, was.error.as_deref()),
                    (Some(_), _) => (AccountState::Connected, None),
                    (None, _) => (AccountState::Expired, Some("Its sign-in ran out")),
                };
                connectors::settle(&self.store, &account.id, state, error)?;
            }
            self.forget_waiting(&landing.from)?;
        } else {
            for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
                let here = self.grant_of(&account.id)?.is_some();
                match account.state {
                    // Signed in here, while the old vault's had run out or waited.
                    AccountState::Expired | AccountState::Pending if here => {
                        connectors::settle(&self.store, &account.id, AccountState::Connected, None)?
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

    /// Whether this vault took the place of `from` already.
    pub fn waits_for(&self) -> Result<Option<String>, String> {
        Ok(self.waiting()?.filter(|w| w.ready).map(|w| w.from))
    }

    /// Whether it was taking a place when the daemon stopped.
    pub fn wait_waits(&self) -> Result<bool, String> {
        Ok(self.waiting()?.is_some_and(|w| !w.ready))
    }

    fn waiting(&self) -> Result<Option<Waiting>, String> {
        read(&self.store, STATE_WAITING)
    }

    /// Writes down that this machine is to take the place of `from`, which is
    /// off, with its config. `start_waiting` does it.
    pub fn will_wait(&self, config: Option<Snapshot>, from: &str, name: &str) -> Result<(), String> {
        keep(&self.store, STATE_WAITING, &Waiting { from: from.into(), name: name.into(), config, ready: false })
    }

    /// No machine is waited for from here on: `from` came back or was given
    /// up, or this one is not the vault any more.
    fn forget_waiting(&self, from: &str) -> Result<(), String> {
        if self.waiting()?.is_some_and(|w| w.from == from) {
            app_state::delete(&self.store, STATE_WAITING.into())?;
        }
        Ok(())
    }

    /// This machine is not the vault any more, or starts as one anew.
    pub fn stop_all_waiting(&self) -> Result<(), String> {
        app_state::delete(&self.store, STATE_WAITING.into())
    }

    /// This machine becomes the vault while the old one is off: its config
    /// comes, its accounts wait for it. Cut half way, it is done again.
    pub async fn start_waiting(&self) -> Result<(), String> {
        let _landing = self.moving.landing.lock().await;
        let Some(mut waiting) = self.waiting()?.filter(|w| !w.ready) else { return Ok(()) };
        self.set_link(None);
        self.sweep_aside()?;
        if let Some(config) = &waiting.config {
            machines::import(&self.store, config)?;
        }
        self.drop_unknown_grants().await?;
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if self.grant_of(&account.id)?.is_some() {
                connectors::settle(&self.store, &account.id, AccountState::Connected, None)?;
            } else if matches!(account.state, AccountState::Connected | AccountState::Failed | AccountState::NeedsScope) {
                connectors::hold(&self.store, &account.id, &waiting.from, &waiting.name)?;
            }
        }
        self.forget_unfinished_sign_ins()?;
        waiting.config = None;
        waiting.ready = true;
        keep(&self.store, STATE_WAITING, &waiting)?;
        self.changed();
        Ok(())
    }

    /// `from` isn't coming back: the accounts that waited for it ask for a sign-in.
    pub fn stop_waiting(&self, from: &str) -> Result<(), String> {
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if account.waiting_on.as_deref() == Some(from) {
                let line = format!("Its sign-in stayed on {}", account.waiting_for.as_deref().unwrap_or("another machine"));
                connectors::settle(&self.store, &account.id, AccountState::Expired, Some(&line))?;
            }
        }
        self.forget_waiting(from)?;
        self.changed();
        Ok(())
    }

    /// An account that waits for a machine and has a sign-in here waits no
    /// more: one of Google's apps signed in for all of them, or the daemon
    /// stopped between keeping the sign-in and saying so.
    pub fn end_waits_signed_in(&self) -> Result<(), String> {
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if account.waiting_on.is_some() && self.grant_of(&account.id)?.is_some() {
                connectors::settle(&self.store, &account.id, AccountState::Connected, None)?;
            }
        }
        Ok(())
    }

    /// Whether what a call or a listing found out says nothing of the account:
    /// its sign-in is on another machine.
    pub(super) fn on_hold(&self, account: &ConnectorAccount) -> bool {
        account.waiting_on.is_some() && !matches!(self.grant_of(&account.id), Ok(Some(_)))
    }

    /// Gives back what this machine held for accounts the config it took in
    /// doesn't have. One that it has is a sign-in made here, and stays.
    async fn drop_unknown_grants(&self) -> Result<(), String> {
        let mut known = HashSet::new();
        for account in connectors::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            known.extend(self.grant_key(&account.id)?);
        }
        for key in self.vault.all()?.into_keys().filter(|key| !key.starts_with(ASIDE) && !known.contains(key)) {
            let lock = self.refresh_lock(&key);
            let _held = lock.lock().await;
            let Some(grant) = self.vault.get(&key)? else { continue };
            revoke_at_service(&key, &grant).await;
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
    pub fn sweep_aside(&self) -> Result<(), String> {
        if self.arriving()?.landing.is_some() || !self.vault.all()?.keys().any(|key| key.starts_with(ASIDE)) {
            return Ok(());
        }
        self.vault.change(&mut |grants| grants.retain(|key, _| !key.starts_with(ASIDE)))
    }
}

/// Whether a grant is kept for a landing, and still the old vault's until its line says otherwise.
pub(super) fn is_aside(key: &str) -> bool {
    key.starts_with(ASIDE)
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
            let dir = crate::test_dir::root().join(format!("cm-{}", uuid::Uuid::new_v4()));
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
        leaving.taken = read_receipt(&receipt).unwrap().1;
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
    fn the_sign_in_made_here_stays_unless_the_one_that_came_allows_more() {
        let more = |key: &str, came: &str, own: &str| serves_more(key, &grant("came", came), &grant("own", own));
        assert!(!more("google:ada", "mail", "mail"));
        assert!(more("google:ada", "mail drive", "mail"));
        assert!(!more("google:ada", "mail docs files", "mail drive"), "one doesn't take the other's in");
        assert!(!more("an-account", "read write", "read"), "a service that rotates its tokens has one in use");
    }

    /// Where a daemon may stop in the middle of a move.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Stop {
        Opened,
        Sealed,
        /// The grants are on the new vault's disk, and no line says they landed.
        Aside,
        Stored,
        /// The grants are in use, and no line says it is done.
        PutInUse,
        Applied,
        /// The old vault wrote down that they are gone, and deleted none.
        Gone,
        Done,
    }
    const STOPS: [Stop; 8] =
        [Stop::Opened, Stop::Sealed, Stop::Aside, Stop::Stored, Stop::PutInUse, Stop::Applied, Stop::Gone, Stop::Done];

    impl Side {
        /// The daemon stops where it is, and takes up its part as `VaultHost::resume` does.
        fn come_back(&mut self) {
            self.restart();
            self.connectors.finish_leaving().unwrap();
            match self.connectors.landing_waits().unwrap() {
                None => self.connectors.sweep_aside().unwrap(),
                Some(late) => {
                    if !late && self.connectors.may_let_go().is_ok() {
                        self.connectors.forget_leaving().unwrap();
                    }
                    self.connectors.block_on(self.connectors.move_apply()).unwrap();
                }
            }
        }

        fn token(&self, key: &str) -> Option<String> {
            self.vault.get(key).unwrap().and_then(|grant| grant.refresh_token)
        }

        /// It has the account's grant and would use it.
        fn uses(&self, key: &str) -> bool {
            self.vault.get(key).unwrap().is_some() && self.connectors.working().is_ok()
        }
    }

    /// A move as the window makes it. Both daemons stop at `stop`, and the
    /// window, that heard nothing, asks how it went and goes on from there.
    fn trip(from: &mut Side, to: &mut Side, late: bool, stop: Option<Stop>, check: &dyn Fn(&Side, &Side)) {
        let cut = |from: &mut Side, to: &mut Side, at: Stop| {
            let stops = stop == Some(at);
            if stops {
                from.come_back();
                to.come_back();
            }
            check(from, to);
            stops
        };
        let opened = to.connectors.block_on(to.connectors.move_open()).unwrap();
        let key = opened.key;
        let skip = if late { opened.held } else { Vec::new() };
        let mut lost = cut(from, to, Stop::Opened);
        let sealed = from.connectors.block_on(from.connectors.move_seal(&key, "there", &skip)).unwrap();
        lost |= cut(from, to, Stop::Sealed);
        if stop == Some(Stop::Aside) {
            for (key, grant) in from.vault.all().unwrap() {
                to.vault.put(&format!("{ASIDE}{key}"), &grant).unwrap();
            }
            lost |= cut(from, to, Stop::Aside);
        }
        let stored = to.connectors.block_on(to.connectors.move_store(&key, &sealed.bundle, "a", late));
        assert_eq!(stored.is_err(), lost, "a key lives as long as its daemon");
        if lost {
            let settled = to.connectors.block_on(to.connectors.move_settle(&key)).unwrap();
            assert!(!settled.landed);
            from.connectors.move_abort(&key).unwrap();
            check(from, to);
            return trip(from, to, late, None, check);
        }
        cut(from, to, Stop::Stored);
        if stop == Some(Stop::PutInUse) {
            let line = app_state::get(&to.store, STATE_ARRIVING.into()).unwrap().unwrap();
            to.connectors.block_on(to.connectors.move_apply()).unwrap();
            app_state::set(&to.store, STATE_ARRIVING.into(), line).unwrap();
            cut(from, to, Stop::PutInUse);
        }
        to.connectors.block_on(to.connectors.move_apply()).unwrap();
        cut(from, to, Stop::Applied);
        let settled = to.connectors.block_on(to.connectors.move_settle(&key)).unwrap();
        assert!(settled.landed);
        let receipt = settled.receipt.unwrap();
        if stop == Some(Stop::Gone) {
            let mut leaving = from.connectors.leaving().unwrap().unwrap();
            leaving.gone = true;
            leaving.taken = read_receipt(&receipt).unwrap().1;
            keep(&from.store, STATE_LEAVING, &leaving).unwrap();
            cut(from, to, Stop::Gone);
        }
        from.connectors.move_done(&receipt).unwrap();
        cut(from, to, Stop::Done);
        // The window that didn't hear it asks again.
        from.connectors.move_done(&receipt).unwrap();
        check(from, to);
    }

    /// There and back, stopped at each step of either trip: the account is
    /// always somewhere, one machine at most uses it, and it ends where it went.
    #[test]
    fn a_stop_at_any_step_there_or_back_loses_nothing() {
        let stops: Vec<Option<Stop>> = std::iter::once(None).chain(STOPS.map(Some)).collect();
        for (there, back) in stops.iter().map(|s| (*s, None)).chain(stops.iter().map(|s| (None, *s))) {
            let (mut a, mut b) = (Side::new(), Side::new());
            let account = a.account();
            let check = |from: &Side, to: &Side| {
                let somewhere =
                    [from, to].iter().any(|side| side.vault.all().unwrap().values().any(|g| g.refresh_token.is_some()));
                assert!(somewhere, "lost: {there:?} {back:?}");
                assert!(!(from.uses(&account) && to.uses(&account)), "two use it: {there:?} {back:?}");
            };
            trip(&mut a, &mut b, false, there, &check);
            assert!(b.uses(&account) && a.vault.all().unwrap().is_empty(), "there: {there:?} {back:?}");
            trip(&mut b, &mut a, false, back, &check);
            assert!(a.uses(&account) && b.vault.all().unwrap().is_empty(), "back: {there:?} {back:?}");
            a.come_back();
            assert!(a.uses(&account), "and at its next start: {there:?} {back:?}");
            assert_eq!(connectors::account(&a.store, &account).unwrap().unwrap().state, AccountState::Connected);
        }
    }

    fn mail() -> String {
        format!("openid email {}", google::App::Gmail.scopes().join(" "))
    }

    /// Gmail as Ada on `a`, and `b` in its place while it is off.
    fn gmail_on_hold() -> (Side, Side, String) {
        let (a, b) = (Side::new(), Side::new());
        let connector = connectors::builtin::install(&a.store, "google.gmail").unwrap();
        let account = connectors::add_account(&a.store, &connector.id, None, None).unwrap();
        connectors::set_identity(&a.store, &account.id, Some("ada@example.com")).unwrap();
        connectors::set_state(&a.store, &account.id, AccountState::Connected, None).unwrap();
        a.vault.put("google:ada@example.com", &grant("a's", &mail())).unwrap();
        b.connectors.will_wait(Some(machines::snapshot(&a.store).unwrap()), "a", "studio").unwrap();
        b.connectors.block_on(b.connectors.start_waiting()).unwrap();
        (a, b, account.id)
    }

    /// What a session, or the daemon's start, finds out about an account on
    /// hold doesn't end its wait, so it is still taken when it comes.
    #[test]
    fn a_listing_leaves_an_account_on_hold_and_it_still_arrives() {
        for stop in std::iter::once(None).chain(STOPS.map(Some)) {
            let (mut a, mut b, account) = gmail_on_hold();
            let held = |b: &Side| connectors::account(&b.store, &account).unwrap().unwrap();
            b.connectors.set_gws(Default::default());
            let before = (held(&b).state, held(&b).error);
            let _ = b.connectors.block_on(b.connectors.tools_for_shim(&account));
            let _ = b.connectors.block_on(b.connectors.list_tools(&account));
            b.connectors.check_google_scopes();
            assert_eq!((held(&b).state, held(&b).error), before, "what they found says nothing of it");
            assert_eq!((held(&b).waiting_on.as_deref(), held(&b).waiting_for.as_deref()), (Some("a"), Some("studio")));

            trip(&mut a, &mut b, true, stop, &|_, _| {});
            assert_eq!(b.token("google:ada@example.com").as_deref(), Some("a's"), "{stop:?}");
            assert!(a.vault.all().unwrap().is_empty(), "{stop:?}");
            assert_eq!((held(&b).state, held(&b).waiting_on), (AccountState::Connected, None), "{stop:?}");
        }
    }

    /// The old vault deletes the grants the new one took, and no other.
    #[test]
    fn a_grant_the_new_vault_didnt_take_is_not_deleted_for_it() {
        let (mut a, mut b, account) = gmail_on_hold();
        // Removed there while it waited.
        connectors::remove_account(&b.store, &account).unwrap();
        trip(&mut a, &mut b, true, None, &|_, _| {});
        assert_eq!(a.token("google:ada@example.com").as_deref(), Some("a's"));
        assert!(b.vault.all().unwrap().is_empty());
        assert_eq!(a.connectors.grant_count().unwrap(), 0, "and it is used by no one");

        // Added again there, and then everything goes back: the one left here is old by now.
        let again = connectors::add_account(&b.store, "builtin:google.gmail", None, None).unwrap();
        connectors::set_identity(&b.store, &again.id, Some("ada@example.com")).unwrap();
        connectors::set_state(&b.store, &again.id, AccountState::Connected, None).unwrap();
        b.vault.put("google:ada@example.com", &grant("b's", &mail())).unwrap();
        trip(&mut b, &mut a, false, None, &|_, _| {});
        assert_eq!(a.token("google:ada@example.com").as_deref(), Some("b's"));
    }

    /// Signed in again on the new vault while it waited: that one stays.
    #[test]
    fn a_sign_in_made_while_the_other_was_off_wins() {
        for (scope, token) in [(mail(), "b's"), (format!("{} drive", mail()), "b's"), ("openid email".into(), "a's")] {
            let (mut a, mut b, account) = gmail_on_hold();
            b.vault.put("google:ada@example.com", &grant("b's", &scope)).unwrap();
            b.connectors.end_waits_signed_in().unwrap();
            trip(&mut a, &mut b, true, None, &|_, _| {});
            assert_eq!(b.token("google:ada@example.com").as_deref(), Some(token), "{scope}");
            assert!(a.vault.all().unwrap().is_empty());
            assert_eq!(connectors::account(&b.store, &account).unwrap().unwrap().waiting_on, None);
        }
    }

    /// Two machines may be called the same: the wait is for one, by its id.
    #[test]
    fn a_wait_is_for_one_machine_whatever_it_is_called() {
        let (_a, b, account) = gmail_on_hold();
        b.connectors.stop_waiting("studio").unwrap();
        let held = || connectors::account(&b.store, &account).unwrap().unwrap();
        assert_eq!(held().waiting_on.as_deref(), Some("a"));
        b.connectors.stop_waiting("a").unwrap();
        assert_eq!((held().state, held().waiting_on), (AccountState::Expired, None));
        assert_eq!(b.connectors.waits_for().unwrap(), None);
    }

    /// Stopped while it took the place of one that is off, it goes on from what it wrote.
    #[test]
    fn a_stop_while_taking_a_place_is_picked_up() {
        let (a, mut b) = (Side::new(), Side::new());
        let account = a.account();
        b.connectors.will_wait(Some(machines::snapshot(&a.store).unwrap()), "a", "studio").unwrap();
        b.restart();
        assert!(b.connectors.wait_waits().unwrap() && b.connectors.waits_for().unwrap().is_none());
        b.connectors.block_on(b.connectors.start_waiting()).unwrap();
        b.restart();
        assert!(!b.connectors.wait_waits().unwrap());
        assert_eq!(b.connectors.waits_for().unwrap().as_deref(), Some("a"));
        assert_eq!(connectors::account(&b.store, &account).unwrap().unwrap().waiting_on.as_deref(), Some("a"));
    }

    /// Notion on `a` and on `b`, which has the config of before `a` got anything else.
    fn on_hold_with_an_old_copy() -> (Side, Side, String) {
        let (a, b) = (Side::new(), Side::new());
        let known = a.account();
        machines::import(&b.store, &machines::snapshot(&a.store).unwrap()).unwrap();
        (a, b, known)
    }

    fn take_place(b: &Side) {
        b.connectors.will_wait(None, "a", "studio").unwrap();
        b.connectors.block_on(b.connectors.start_waiting()).unwrap();
    }

    /// Another account on `side`, signed in, of the connector at `url`.
    fn add_at(side: &Side, url: &str, workspaces: Option<&[String]>) -> String {
        let new = NewConnector {
            name: "Fake".into(),
            registry_name: None,
            url: url.into(),
            icon_url: None,
            description: "What it does".into(),
            publisher: "x".into(),
        };
        let connector = connectors::add(&side.store, new).unwrap();
        let account = connectors::add_account(&side.store, &connector.id, Some("Work"), workspaces).unwrap();
        connectors::set_tools(&side.store, &account.id, &[serde_json::json!({ "name": "search" })]).unwrap();
        connectors::set_state(&side.store, &account.id, AccountState::Connected, None).unwrap();
        side.vault.put(&account.id, &grant(url, "")).unwrap();
        account.id
    }

    const SAME: &str = "https://fake.example/mcp";
    const OTHER: &str = "https://other.example/mcp";

    /// Added on the old vault after the last copy the new one got: it comes
    /// whole, with its connector where that isn't here either.
    #[test]
    fn an_account_the_new_vault_never_heard_of_comes_late_with_its_config() {
        for stop in std::iter::once(None).chain(STOPS.map(Some)) {
            let (mut a, mut b, known) = on_hold_with_an_old_copy();
            let ours = ["w-1".to_string()];
            let of_known = add_at(&a, SAME, None);
            let of_new = add_at(&a, OTHER, Some(&ours));
            let ran_out = add_at(&a, OTHER, None);
            a.vault.delete(&ran_out).unwrap();
            connectors::set_state(&a.store, &ran_out, AccountState::Expired, Some("Its sign-in ran out")).unwrap();
            take_place(&b);
            trip(&mut a, &mut b, true, stop, &|from, to| {
                for id in [&known, &of_known, &of_new] {
                    assert!(
                        [from, to].iter().any(|side| side.vault.all().unwrap().keys().any(|k| k.ends_with(id.as_str()))),
                        "{stop:?}"
                    );
                    assert!(!(from.uses(id) && to.uses(id)), "{stop:?}");
                }
            });
            // The old vault joins it, and lets go of what is left.
            a.connectors.forget_leaving().unwrap();
            assert!(a.vault.all().unwrap().is_empty(), "{stop:?}");
            for id in [&known, &of_known, &of_new] {
                let account = connectors::account(&b.store, id).unwrap().expect("it is here");
                assert_eq!((account.state, &account.waiting_on), (AccountState::Connected, &None), "{stop:?}");
                assert!(b.uses(id), "{stop:?}");
            }
            let was = |side: &Side, id: &str| {
                let account = connectors::account(&side.store, id).unwrap().unwrap();
                (
                    account.label,
                    account.workspaces,
                    account.tools,
                    connectors::listed_tools(&side.store, id).unwrap(),
                    account.state,
                )
            };
            for id in [&of_known, &of_new, &ran_out] {
                assert_eq!(was(&a, id), was(&b, id), "{stop:?}");
            }
            assert_eq!(connectors::list(&b.store).unwrap().len(), 2, "{stop:?}");
        }
    }

    /// The new vault added the same service meanwhile, under an id of its own.
    #[test]
    fn an_account_that_comes_late_joins_the_connector_of_its_service() {
        let (mut a, mut b, _) = on_hold_with_an_old_copy();
        let came = add_at(&a, OTHER, None);
        take_place(&b);
        let own = add_at(&b, OTHER, None);
        trip(&mut a, &mut b, true, None, &|_, _| {});
        let of = |id: &str| connectors::connector_of(&b.store, id).unwrap().unwrap();
        assert_eq!(of(&came).id, of(&own).id);
        assert!(b.uses(&came) && b.uses(&own));
    }

    /// Google's grant is one for all its apps: an account it already has isn't there twice.
    #[test]
    fn a_google_account_added_on_both_is_one() {
        let (mut a, mut b, _) = on_hold_with_an_old_copy();
        let gmail = |side: &Side, token: &str| {
            let connector = connectors::builtin::install(&side.store, "google.gmail").unwrap();
            let account = connectors::add_account(&side.store, &connector.id, None, None).unwrap();
            connectors::set_identity(&side.store, &account.id, Some("ada@example.com")).unwrap();
            connectors::set_state(&side.store, &account.id, AccountState::Connected, None).unwrap();
            side.vault.put("google:ada@example.com", &grant(token, &mail())).unwrap();
            account.id
        };
        let there = gmail(&a, "a's");
        take_place(&b);
        let here = gmail(&b, "b's");
        trip(&mut a, &mut b, true, None, &|_, _| {});
        assert!(connectors::account(&b.store, &there).unwrap().is_none());
        assert_eq!(connectors::account(&b.store, &here).unwrap().unwrap().state, AccountState::Connected);
        assert_eq!(b.token("google:ada@example.com").as_deref(), Some("b's"));
        assert!(a.vault.all().unwrap().is_empty());
    }

    /// Removed by the person while the old vault was off, alone or with its
    /// connector: it doesn't come back, wherever the vault is by then.
    #[test]
    fn an_account_removed_while_the_old_vault_was_off_stays_removed() {
        for (connector_too, moved_on) in [(false, false), (true, false), (false, true), (true, true)] {
            let (mut a, mut b, known) = on_hold_with_an_old_copy();
            take_place(&b);
            if connector_too {
                let connector = connectors::connector_of(&b.store, &known).unwrap().unwrap();
                b.connectors.block_on(b.connectors.remove_connector(&connector.id)).unwrap();
            } else {
                b.connectors.block_on(b.connectors.remove_account(&known)).unwrap();
            }
            if moved_on {
                let mut c = Side::new();
                trip(&mut b, &mut c, false, None, &|_, _| {});
                b = c;
            }
            trip(&mut a, &mut b, true, None, &|_, _| {});
            assert!(connectors::account(&b.store, &known).unwrap().is_none(), "{connector_too} {moved_on}");
            assert!(b.vault.all().unwrap().is_empty());
            assert_eq!(connectors::list(&b.store).unwrap().is_empty(), connector_too);
        }
    }

    /// It arrived, the daemon stopped before saying so, and the person removed it.
    #[test]
    fn an_account_removed_before_its_landing_is_over_stays_removed() {
        let (a, mut b, _) = on_hold_with_an_old_copy();
        let came = add_at(&a, OTHER, None);
        take_place(&b);
        let opened = b.connectors.block_on(b.connectors.move_open()).unwrap();
        let sealed = a.connectors.block_on(a.connectors.move_seal(&opened.key, "there", &opened.held)).unwrap();
        b.connectors.block_on(b.connectors.move_store(&opened.key, &sealed.bundle, "a", true)).unwrap();
        let line = app_state::get(&b.store, STATE_ARRIVING.into()).unwrap().unwrap();
        b.connectors.block_on(b.connectors.move_apply()).unwrap();
        assert!(b.uses(&came));
        app_state::set(&b.store, STATE_ARRIVING.into(), line).unwrap();
        b.connectors.block_on(b.connectors.remove_account(&came)).unwrap();
        b.come_back();
        assert!(connectors::account(&b.store, &came).unwrap().is_none());
        assert!(b.vault.get(&came).unwrap().is_none());
    }
}
