//! The vault at work: signing accounts in, keeping their access tokens
//! fresh, and calling their servers for the sessions they are bound to.
//!
//! One `Connectors` per daemon. Only it touches the grants: it refreshes an
//! account's access token when it is near its end, one refresh at a time per
//! account, so two calls that need a token at once share one refresh and a
//! rotating refresh token is never spent twice. `moving` keeps that true
//! across machines, when another one becomes the vault.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crew_protocol::{AccountState, ConnectorAccount, ConnectorConnect, ConnectorKeySet, SignIn};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

use super::builtin::Builtin;
use super::google;
use super::gws::{self, Gws, GwsError};
use super::machines::{RelayError, VaultLink, MAX_RELAYED_BYTES};
use super::oauth::{self, Client, ClientAuth, Discovery, OAuthError, Pkce, Tokens};
use super::remote::{RemoteClient, RemoteError};
use super::vault::{Grant, VaultStore};
use crate::store::{now_millis, Store};

mod moving;

/// Where every sign-in is sent back. Crew's browser catches the navigation,
/// except Google's, which main's loopback listener receives. Either way the URL
/// comes to `callback`.
pub const REDIRECT_URI: &str = "http://127.0.0.1:17899/callback";

/// How long a sign-in the user started may take to come back.
const FLOW_TTL_MS: i64 = 15 * 60 * 1000;
/// A token this close to its end is refreshed before it is used.
const REFRESH_MARGIN_MS: i64 = 60 * 1000;
/// The tools are listed again when the cache is older than this.
pub const TOOLS_TTL: Duration = Duration::from_secs(60 * 60);
/// How long a sign-in that landed waits for its tools before it answers: a
/// slow server lists them after, and the window hears it then.
const LIST_AFTER_SIGN_IN: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(5) };

#[derive(Clone)]
struct PendingFlow {
    account_id: String,
    /// The account was made for this sign-in, or for one this took over, and
    /// has never signed in: giving up on its last sign-in removes it.
    new_account: bool,
    /// Its redirect came back and is being redeemed: it is no one's to retire.
    landing: bool,
    /// A built-in's sign-in: Crew's own client, a grant shared by its family.
    builtin: Option<Builtin>,
    discovery: Discovery,
    client: Client,
    pkce: Pkce,
    started_at: i64,
}

/// What went wrong with an account, as a tool call tells the model.
pub struct Unavailable(pub String);

pub struct Connectors {
    store: Store,
    vault: Arc<dyn VaultStore>,
    flows: Mutex<HashMap<String, PendingFlow>>,
    /// One lock per account, held across a refresh.
    refreshing: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    remotes: Mutex<HashMap<String, RemoteClient>>,
    /// Where Google signs in, and with which client: Google's own and the
    /// build's, unless a test points them elsewhere.
    google: Mutex<(google::Endpoints, Option<Client>)>,
    /// The `gws` the Google apps' tools run.
    gws: Mutex<Gws>,
    /// Set on a machine that is not the vault: its calls run there.
    link: Mutex<Option<Arc<dyn VaultLink>>>,
    /// Whether its accounts are on their way to another machine.
    moving: moving::Moving,
    on_change: Arc<dyn Fn() + Send + Sync>,
    /// Its own: the bridge's calls come in on plain threads, and the window's
    /// on the daemon's runtime; both wait here for the network.
    runtime: Option<tokio::runtime::Runtime>,
}

/// Let go without waiting: the last handle may go on another runtime, where
/// a runtime can't be dropped by blocking.
impl Drop for Connectors {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl Connectors {
    pub fn new(store: Store, vault: Arc<dyn VaultStore>, on_change: Arc<dyn Fn() + Send + Sync>) -> Result<Arc<Self>, String> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("connectors")
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Arc::new(Self {
            moving: moving::Moving::resume(&store)?,
            store,
            vault,
            flows: Mutex::new(HashMap::new()),
            refreshing: Mutex::new(HashMap::new()),
            remotes: Mutex::new(HashMap::new()),
            google: Mutex::new((google::Endpoints::default(), None)),
            gws: Mutex::new(Gws::default()),
            link: Mutex::new(None),
            on_change,
            runtime: Some(runtime),
        }))
    }

    /// Runs `work` on the connectors' runtime and waits for it, from a
    /// thread that is on no runtime (the bridge's).
    pub fn block_on<T>(&self, work: impl std::future::Future<Output = T>) -> T {
        self.runtime().block_on(work)
    }

    /// Runs `work` on the connectors' runtime, for a caller on another one. A panic in it is that caller's error.
    pub async fn run<T, Fut>(self: &Arc<Self>, work: impl FnOnce(Arc<Self>) -> Fut) -> Result<T, String>
    where
        T: Send + 'static,
        Fut: std::future::Future<Output = Result<T, String>> + Send + 'static,
    {
        let work = crate::fault::contained(work(self.clone()));
        self.runtime().spawn(work).await.map_err(|e| e.to_string())?.unwrap_or_else(|| Err(crate::fault::FAILED.into()))
    }

    /// Points Google's sign-in elsewhere, with another client: the fake server, in tests.
    pub fn set_google(&self, at: google::Endpoints, client: Client) {
        *self.google.lock().unwrap_or_else(|e| e.into_inner()) = (at, Some(client));
    }

    /// Where `gws` is kept, or which one to run.
    pub fn set_gws(&self, gws: Gws) {
        *self.gws.lock().unwrap_or_else(|e| e.into_inner()) = gws;
    }

    /// Sends its calls to a vault on another machine; `None` makes this one the vault again.
    pub fn set_link(&self, link: Option<Arc<dyn VaultLink>>) {
        *self.link.lock().unwrap_or_else(|e| e.into_inner()) = link;
    }

    fn link(&self) -> Option<Arc<dyn VaultLink>> {
        self.link.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn runtime(&self) -> &tokio::runtime::Runtime {
        self.runtime.as_ref().expect("held until drop")
    }

    fn changed(&self) {
        (self.on_change)();
    }

    /// Tells every window, after a change made outside this type.
    pub fn notify(&self) {
        self.changed();
    }

    pub fn account(&self, account_id: &str) -> Result<ConnectorAccount, String> {
        super::account(&self.store, account_id)?.ok_or_else(|| "That account is gone".into())
    }

    /* ── Signing in ───────────────────────────────────────────────────── */

    /// Starts a sign-in: discovers the server, registers Crew once per
    /// authorization server, and answers the URL for the window to open.
    pub async fn connect(self: &Arc<Self>, req: ConnectorConnect) -> Result<SignIn, String> {
        let _working = self.working()?;
        let connector = super::get(&self.store, &req.connector_id)?.ok_or("That connector is not installed")?;
        if let Some(builtin) = Builtin::of(&connector) {
            return self.connect_builtin(builtin, &connector, req);
        }
        let found = match oauth::discover(&connector.url).await {
            Ok(discovery) => self.client_for(&discovery).await.map(|client| (discovery, client)),
            Err(e) => Err(e),
        };
        let (discovery, client) = match found {
            Ok(found) => found,
            Err(OAuthError::Refused(why)) => {
                // Kept on the connector: it won't change on the next try.
                super::set_refused(&self.store, &connector.id, Some(&why))?;
                self.changed();
                return Err(sign_in_error(&connector.name, OAuthError::Refused(why)));
            }
            Err(e) => return Err(sign_in_error(&connector.name, e)),
        };
        if connector.refused.is_some() {
            super::set_refused(&self.store, &connector.id, None)?;
        }
        let (account, new_account) = match &req.account_id {
            Some(id) => (super::account(&self.store, id)?.ok_or("That account is gone")?, false),
            None => (super::add_account(&self.store, &connector.id, req.label.as_deref(), req.workspaces.as_deref())?, true),
        };
        // Another account of this connector may be signed in to the browser,
        // and would answer for this one: ask which, where the service can.
        let another = connector.accounts.iter().any(|other| other.id != account.id && other.state != AccountState::Pending);
        let pkce = oauth::Pkce::new();
        let auth_url =
            oauth::authorize_url(&discovery, &client.id, REDIRECT_URI, &pkce).map_err(|e| sign_in_error(&connector.name, e))?;
        let auth_url = if another && discovery.select_account { oauth::choosing_account(auth_url) } else { auth_url };
        let state = pkce.state.clone();
        self.hold_flow(
            state.clone(),
            PendingFlow {
                account_id: account.id.clone(),
                new_account,
                landing: false,
                builtin: None,
                discovery,
                client,
                pkce,
                started_at: now_millis(),
            },
        )?;
        if new_account {
            self.changed();
        }
        Ok(SignIn { state, auth_url, redirect_uri: REDIRECT_URI.into(), account_id: account.id })
    }

    /// A built-in's sign-in: Google's page, with Crew's client, for the
    /// app's scopes. "Continue as" names the account to offer first; Google's
    /// own picker shows the others, so it needs no private window.
    fn connect_builtin(
        self: &Arc<Self>,
        builtin: Builtin,
        connector: &crew_protocol::Connector,
        req: ConnectorConnect,
    ) -> Result<SignIn, String> {
        let Builtin::Google(app) = builtin;
        let (at, client) = self.google.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let client = match client {
            Some(client) => client,
            None => google::require_client()?,
        };
        let discovery = google::discovery(app, &at, &client);
        let (account, new_account) = match &req.account_id {
            Some(id) => (super::account(&self.store, id)?.ok_or("That account is gone")?, false),
            None => (super::add_account(&self.store, &connector.id, req.label.as_deref(), req.workspaces.as_deref())?, true),
        };
        // Signing an account in again asks for the same Google account.
        let hint = req.login_hint.as_deref().or(account.identity.as_deref());
        let pkce = oauth::Pkce::new();
        let auth_url = google::authorize_url(&discovery, &client, REDIRECT_URI, &pkce, hint)
            .map_err(|e| format!("Couldn't start the sign-in to {}: {e}", connector.name))?;
        let state = pkce.state.clone();
        self.hold_flow(
            state.clone(),
            PendingFlow {
                account_id: account.id.clone(),
                new_account,
                landing: false,
                builtin: Some(builtin),
                discovery,
                client,
                pkce,
                started_at: now_millis(),
            },
        )?;
        if new_account {
            self.changed();
        }
        Ok(SignIn { state, auth_url, redirect_uri: REDIRECT_URI.into(), account_id: account.id })
    }

    /// Signs an account in with a key, for a server with no sign-in of its own.
    /// The key is tried first: one the server turns away changes nothing.
    pub async fn set_key(self: &Arc<Self>, req: ConnectorKeySet) -> Result<ConnectorAccount, String> {
        let _working = self.working()?;
        let connector = super::get(&self.store, &req.connector_id)?.ok_or("That connector is not installed")?;
        if Builtin::of(&connector).is_some() {
            return Err(format!("{} takes no key", connector.name));
        }
        let key = req.key.trim().to_string();
        if !key.chars().all(|c| c.is_ascii_graphic()) {
            return Err("That doesn't look like a key".into());
        }
        let remote = RemoteClient::new(&connector.url).map_err(|e| e.to_string())?;
        let tools = remote.list_tools(&key).await.map_err(|e| match e {
            RemoteError::Unauthorized { .. } | RemoteError::InsufficientScope { .. } | RemoteError::Http(401 | 403, _) => {
                match key.is_empty() {
                    true => format!("{} asks for a key", connector.name),
                    false => format!("{} did not take that key", connector.name),
                }
            }
            other => format!("Couldn't connect to {}: {other}", connector.name),
        })?;
        let (account, new_account) = match &req.account_id {
            Some(id) => match connector.accounts.iter().find(|a| &a.id == id) {
                Some(account) => (account.clone(), false),
                None => return Err("That account is gone".into()),
            },
            None => (super::add_account(&self.store, &connector.id, None, req.workspaces.as_deref())?, true),
        };
        let kept = self.keep_key(&account.id, key, &tools).await;
        if let (Err(_), true) = (&kept, new_account) {
            let _ = self.vault.delete(&account.id);
            let _ = super::remove_account(&self.store, &account.id);
        }
        kept?;
        super::set_refused(&self.store, &connector.id, None)?;
        self.changed();
        self.account(&account.id)
    }

    /// A key is a grant that never runs out and that nothing refreshes.
    async fn keep_key(&self, account_id: &str, key: String, tools: &[Value]) -> Result<(), String> {
        let grant = Grant {
            issuer: String::new(),
            token_endpoint: String::new(),
            revocation_endpoint: None,
            resource: String::new(),
            client_id: String::new(),
            client_secret: None,
            client_auth: ClientAuth::None,
            refresh_token: None,
            access_token: key,
            expires_at: None,
            scope: None,
        };
        let lock = self.refresh_lock(account_id);
        let _held = lock.lock().await;
        self.not_frozen()?;
        self.vault.put(account_id, &grant)?;
        super::settle(&self.store, account_id, AccountState::Connected, None)?;
        super::set_tools(&self.store, account_id, tools)?;
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).remove(account_id);
        Ok(())
    }

    /// Keeps a sign-in until its redirect comes back. Nothing comes back for
    /// one left open (a window reloaded, a tab closed unseen), so each is
    /// swept once it runs out, and its new account with it. An account waits
    /// on one sign-in at a time: this one takes the place of any before it.
    fn hold_flow(self: &Arc<Self>, state: String, mut flow: PendingFlow) -> Result<(), String> {
        {
            let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
            // An older sign-in may have run out and taken the account just now.
            if super::account(&self.store, &flow.account_id)?.is_none() {
                return Err("That account is gone".into());
            }
            flow.new_account |= retire_waiting(&mut flows, &flow.account_id);
            flows.insert(state, flow);
        }
        self.sweep_flows();
        let this = Arc::downgrade(self);
        self.runtime().spawn(async move {
            tokio::time::sleep(Duration::from_millis(FLOW_TTL_MS as u64 + 1000)).await;
            if let Some(c) = this.upgrade() {
                c.sweep_flows();
            }
        });
        Ok(())
    }

    /// Gives up on the sign-ins that ran out.
    fn sweep_flows(&self) {
        let now = now_millis();
        let expired: Vec<PendingFlow> = {
            let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
            let states: Vec<String> = flows
                .iter()
                .filter(|(_, flow)| !flow.landing && now - flow.started_at >= FLOW_TTL_MS)
                .map(|(state, _)| state.clone())
                .collect();
            states.iter().filter_map(|state| flows.remove(state)).collect()
        };
        for flow in &expired {
            self.give_up(flow);
        }
    }

    /// At the start of the vault: no sign-in outlives the daemon that began
    /// it, so an account still waiting for its first one never gets it.
    pub fn forget_unfinished_sign_ins(&self) -> Result<usize, String> {
        let open: Vec<String> =
            self.flows.lock().unwrap_or_else(|e| e.into_inner()).values().map(|flow| flow.account_id.clone()).collect();
        let mut forgot = 0;
        for account in super::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            if account.state == AccountState::Pending && !open.contains(&account.id) {
                forgot += usize::from(super::remove_pending_account(&self.store, &account.id)?);
            }
        }
        if forgot > 0 {
            self.changed();
        }
        Ok(forgot)
    }

    /// The redirect the window caught: redeem the code, keep the grant, and
    /// list the tools. A sign-in that fails on the way takes its new account
    /// with it, and the grant if one was kept.
    pub async fn callback(self: &Arc<Self>, state: &str, url: &str) -> Result<ConnectorAccount, String> {
        const RAN_OUT: &str = "This sign-in ran out. Try again.";
        let _working = self.working()?;
        let (flow, expired) = {
            let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
            // A code is redeemed once: the same redirect again finds nothing.
            let Some(flow) = flows.get_mut(state).filter(|flow| !flow.landing) else { return Err(RAN_OUT.into()) };
            let expired = now_millis() - flow.started_at >= FLOW_TTL_MS;
            flow.landing = !expired;
            (flow.clone(), expired)
        };
        if expired {
            self.cancel(state);
            return Err(RAN_OUT.into());
        }
        // Removed while it signed in: no code is redeemed, so no grant is kept for nobody.
        let landed = match super::account(&self.store, &flow.account_id) {
            Ok(Some(_)) => self.land(&flow, url).await,
            Ok(None) => Err("That account was removed while it signed in.".into()),
            Err(e) => Err(e),
        };
        let ended = {
            let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
            if landed.is_ok() {
                // Signed in: what still waits for it has nothing left to do.
                retire_waiting(&mut flows, &flow.account_id);
            }
            flows.remove(state)
        };
        if landed.is_err() {
            self.give_up(&ended.unwrap_or(flow));
        }
        landed
    }

    async fn land(self: &Arc<Self>, flow: &PendingFlow, url: &str) -> Result<ConnectorAccount, String> {
        let tokens =
            oauth::exchange(&flow.discovery, &flow.client, REDIRECT_URI, &flow.pkce, url).await.map_err(|e| e.to_string())?;
        if let Some(builtin) = flow.builtin {
            return self.land_builtin(builtin, flow, &tokens).await;
        }
        let grant = grant_from(&flow.discovery, &flow.client, &tokens, None);
        let identity = oauth::identity(&flow.discovery, &tokens).await;
        // Only one being added: an account that signed in before does it again
        // whoever else is there. The new grant is dropped, not given back: many
        // services end every grant a person gave Crew, the other account's too.
        let adding = super::account(&self.store, &flow.account_id)?.is_some_and(|a| a.state == AccountState::Pending);
        if let (true, Some(identity)) = (adding, &identity) {
            self.not_added_yet(&flow.account_id, identity)?;
        }
        {
            // Under the grant's lock: a move sealing the accounts reads this one
            // before or after, never in between, and nothing refreshes over it.
            let lock = self.refresh_lock(&flow.account_id);
            let _held = lock.lock().await;
            self.not_frozen()?;
            self.vault.put(&flow.account_id, &grant)?;
        }
        // Removed while the code was redeemed: the grant goes with it.
        if super::account(&self.store, &flow.account_id)?.is_none() {
            revoke_at_service(&flow.account_id, &grant).await;
            let _ = self.vault.delete(&flow.account_id);
            return Err("That account was removed while it signed in.".into());
        }
        super::set_identity(&self.store, &flow.account_id, identity.as_deref())?;
        super::settle(&self.store, &flow.account_id, AccountState::Connected, None)?;
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).remove(&flow.account_id);
        // A sign-in that landed is connected even when the listing fails;
        // the account then shows why. A slow server isn't waited on long:
        // its tools come after, and the window hears them then.
        let this = self.clone();
        let account_id = flow.account_id.clone();
        let listing = self.runtime().spawn(async move {
            let _ = this.list_tools(&account_id).await;
        });
        let _ = tokio::time::timeout(LIST_AFTER_SIGN_IN, listing).await;
        self.changed();
        super::account(&self.store, &flow.account_id)?.ok_or_else(|| "The account is gone".into())
    }

    /// Refuses an identity that another account of the same connector has.
    fn not_added_yet(&self, account_id: &str, identity: &str) -> Result<(), String> {
        let connector = super::connector_of(&self.store, account_id)?.ok_or("The connector is gone")?;
        let taken = connector
            .accounts
            .iter()
            .any(|a| a.id != account_id && a.identity.as_deref().is_some_and(|other| other.eq_ignore_ascii_case(identity)));
        if taken {
            return Err(format!(
                "{identity} is already added to {}. To add another account, try again and choose a different one.",
                connector.name
            ));
        }
        Ok(())
    }

    /// A built-in's sign-in landed: the grant joins the one its Google
    /// account has, if any, and the app's tools are its own list.
    async fn land_builtin(&self, builtin: Builtin, flow: &PendingFlow, tokens: &Tokens) -> Result<ConnectorAccount, String> {
        let Some(identity) = oauth::identity(&flow.discovery, tokens).await else {
            return Err("Google didn't say which account signed in. Try again.".into());
        };
        self.not_added_yet(&flow.account_id, &identity)?;
        let key = google::grant_key(&identity);
        let lock = self.refresh_lock(&key);
        let _held = lock.lock().await;
        self.not_frozen()?;
        let old = self.vault.get(&key)?;
        let mut grant = grant_from(&flow.discovery, &flow.client, tokens, old.as_ref());
        grant.scope = google::scope_union(old.as_ref().and_then(|g| g.scope.as_deref()), tokens.scope.as_deref());
        self.vault.put(&key, &grant)?;
        drop(_held);
        super::set_identity(&self.store, &flow.account_id, Some(&identity))?;
        super::settle(&self.store, &flow.account_id, AccountState::Connected, None)?;
        super::set_tools(&self.store, &flow.account_id, &builtin.tool_defs())?;
        // Another app of the same account may have waited on this consent.
        self.end_waits_signed_in()?;
        self.check_google_scopes();
        self.changed();
        super::account(&self.store, &flow.account_id)?.ok_or_else(|| "The account is gone".into())
    }

    /// The window closed the tab before the redirect. One already being
    /// redeemed runs to its end.
    pub fn cancel(&self, state: &str) {
        let flow = {
            let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
            if flows.get(state).is_none_or(|flow| flow.landing) {
                return;
            }
            flows.remove(state)
        };
        if let Some(flow) = flow {
            self.give_up(&flow);
        }
    }

    /// Ends a sign-in that won't land. Its new account goes with it only if it
    /// never signed in and no other sign-in of it is open: that one then
    /// answers for the account.
    fn give_up(&self, flow: &PendingFlow) {
        if !flow.new_account {
            return;
        }
        let mut flows = self.flows.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(other) = flows.values_mut().find(|other| other.account_id == flow.account_id) {
            other.new_account = true;
            return;
        }
        let removed = super::remove_pending_account(&self.store, &flow.account_id).unwrap_or(false);
        // A grant kept before the sign-in failed is the account's alone;
        // a built-in's is its Google account's, shared with its other apps.
        drop(flows);
        let gone = removed || matches!(super::account(&self.store, &flow.account_id), Ok(None));
        if gone && flow.builtin.is_none() {
            let _ = self.vault.delete(&flow.account_id);
        }
        if removed {
            self.changed();
        }
    }

    /// A public client is registered once per authorization server and
    /// kept in the store. One with a secret is registered for each sign-in,
    /// and its secret goes only to the vault, with the grant.
    async fn client_for(&self, d: &Discovery) -> Result<Client, OAuthError> {
        if d.client_auth != ClientAuth::None {
            return oauth::register(d, REDIRECT_URI).await;
        }
        let known: Option<String> = self
            .store
            .with(|conn| {
                conn.query_row(
                    "SELECT client_id FROM oauth_clients WHERE issuer = ?1 AND redirect_uri = ?2",
                    params![d.issuer, REDIRECT_URI],
                    |row| row.get(0),
                )
                .optional()
            })
            .map_err(OAuthError::Protocol)?;
        if let Some(id) = known {
            return Ok(Client::public(&id));
        }
        let client = oauth::register(d, REDIRECT_URI).await?;
        // Registered as public, answered with a secret: kept like one.
        if client.auth != ClientAuth::None {
            return Ok(client);
        }
        self.store
            .with(|conn| {
                conn.execute(
                    "INSERT OR REPLACE INTO oauth_clients (issuer, redirect_uri, client_id, registered_at) VALUES (?1, ?2, ?3, ?4)",
                    params![d.issuer, REDIRECT_URI, client.id, now_millis()],
                )
            })
            .map_err(OAuthError::Protocol)?;
        Ok(client)
    }

    /* ── Changing the vault ───────────────────────────────────────────── */

    pub fn grant_count(&self) -> Result<usize, String> {
        if self.all_gone()? {
            return Ok(0);
        }
        Ok(self.vault.all()?.keys().filter(|key| !moving::is_aside(key)).count())
    }

    /// This machine becomes the vault with no account signed in, for when the
    /// old one's are given up. `config` replaces its copy when the old vault
    /// could give one, and every account asks for a sign-in here.
    pub async fn start_empty(&self, config: Option<super::machines::Snapshot>) -> Result<(), String> {
        self.set_link(None);
        // Any it held of its own would be left behind by the config over them.
        self.retire_grants(true).await?;
        self.stop_all_waiting()?;
        if let Some(config) = &config {
            super::machines::import(&self.store, config)?;
        }
        for account in super::list(&self.store)?.into_iter().flat_map(|c| c.accounts) {
            super::settle(&self.store, &account.id, AccountState::Expired, Some("Your main computer changed. Sign in again"))?;
        }
        self.changed();
        Ok(())
    }

    /// Deletes every grant here: this machine is no longer the vault, or was
    /// replaced while it was off. With `revoke`, each is first given back to
    /// its service. Not when an account may have signed in on the new vault by
    /// now: Google revokes a whole account's access to a client, so it would
    /// sign out the new vault too.
    pub async fn retire_grants(&self, revoke: bool) -> Result<usize, String> {
        // What a finished move left here may be of a Google account the new vault signed in to since.
        let revoke = revoke && !self.all_gone()?;
        let keys: Vec<String> = self.vault.all()?.into_keys().collect();
        let mut retired = 0;
        for key in keys {
            // Waits for a refresh running, so it can't save a grant after this.
            let lock = self.refresh_lock(&key);
            let _held = lock.lock().await;
            let Some(grant) = self.vault.get(&key)? else { continue };
            // One kept aside is another machine's: given back, it would sign that one out.
            if revoke && !moving::is_aside(&key) {
                revoke_at_service(&key, &grant).await;
            }
            self.vault.delete(&key)?;
            retired += 1;
        }
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).clear();
        Ok(retired)
    }

    /* ── Removing ─────────────────────────────────────────────────────── */

    /// Revokes the grant at the service, then forgets it. A service that
    /// can't be reached doesn't keep the account: the user asked it gone.
    pub async fn remove_account(&self, account_id: &str) -> Result<(), String> {
        let _working = self.working()?;
        // A Google account's grant stays while another of its apps is installed.
        let key = match self.grant_key(account_id)? {
            Some(key) if key != account_id && !self.google_siblings(account_id)?.is_empty() => None,
            key => key,
        };
        if let Some((key, grant)) = match &key {
            Some(key) => self.vault.get(key)?.map(|grant| (key.clone(), grant)),
            None => None,
        } {
            revoke_at_service(account_id, &grant).await;
            self.vault.delete(&key)?;
        }
        self.remotes.lock().unwrap_or_else(|e| e.into_inner()).remove(account_id);
        // A sign-in of it that comes back later finds nothing to land on.
        self.flows.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, flow| flow.account_id != account_id);
        super::remove_account(&self.store, account_id)?;
        self.changed();
        Ok(())
    }

    pub async fn remove_connector(&self, connector_id: &str) -> Result<(), String> {
        let connector = super::get(&self.store, connector_id)?.ok_or("That connector is not installed")?;
        for account in &connector.accounts {
            self.remove_account(&account.id).await?;
        }
        super::remove(&self.store, connector_id)?;
        self.changed();
        Ok(())
    }

    /* ── Tokens ───────────────────────────────────────────────────────── */

    /// Where an account's grant is kept: its own id, or for one of Google's
    /// apps, the Google account it signed in as (none before it signs in).
    fn grant_key(&self, account_id: &str) -> Result<Option<String>, String> {
        let connector = super::connector_of(&self.store, account_id)?;
        if connector.as_ref().and_then(Builtin::of).is_none_or(|b| b.family() != "google") {
            return Ok(Some(account_id.to_string()));
        }
        Ok(super::account(&self.store, account_id)?.and_then(|a| a.identity).map(|identity| google::grant_key(&identity)))
    }

    /// The other accounts of Google's apps signed in as the same Google account.
    fn google_siblings(&self, account_id: &str) -> Result<Vec<String>, String> {
        let Some(identity) = super::account(&self.store, account_id)?.and_then(|a| a.identity) else { return Ok(Vec::new()) };
        Ok(super::list(&self.store)?
            .into_iter()
            .filter(|c| Builtin::of(c).is_some_and(|b| b.family() == "google"))
            .flat_map(|c| c.accounts)
            .filter(|a| a.id != account_id && a.identity.as_deref().is_some_and(|i| i.eq_ignore_ascii_case(&identity)))
            .map(|a| a.id)
            .collect())
    }

    /// One lock per grant, held across a refresh.
    fn refresh_lock(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.refreshing.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(key.to_string()).or_default().clone()
    }

    /// A live access token for an account, refreshed first when it is near
    /// its end, or when `stale` is the one a server just refused.
    async fn access_token(&self, account_id: &str, stale: Option<&str>) -> Result<String, Unavailable> {
        Ok(self.token_and_scope(account_id, stale).await?.0)
    }

    /// The token, and the scopes its grant holds.
    async fn token_and_scope(&self, account_id: &str, stale: Option<&str>) -> Result<(String, Option<String>), Unavailable> {
        let token = self.vault_token(account_id, stale).await?;
        let key = self.grant_key(account_id).map_err(Unavailable)?.ok_or_else(|| self.expired(account_id))?;
        let scope = self.vault.get(&key).map_err(Unavailable)?.and_then(|g| g.scope);
        Ok((token, scope))
    }

    /// The vault's own token for an account, refreshed when it is near its end.
    async fn vault_token(&self, account_id: &str, stale: Option<&str>) -> Result<String, Unavailable> {
        let key = self.grant_key(account_id).map_err(Unavailable)?.ok_or_else(|| self.expired(account_id))?;
        let lock = self.refresh_lock(&key);
        let _held = lock.lock().await;
        self.not_frozen().map_err(Unavailable)?;
        let grant = self.vault.get(&key).map_err(Unavailable)?.ok_or_else(|| self.expired(account_id))?;
        let fresh = grant.expires_at.is_none_or(|at| at - now_millis() > REFRESH_MARGIN_MS);
        // Someone refreshed while this waited for the lock: the token it holds now is new.
        if fresh && stale != Some(grant.access_token.as_str()) {
            return Ok(grant.access_token);
        }
        let Some(refresh_token) = grant.refresh_token.clone() else {
            return Err(self.expired(account_id));
        };
        match oauth::refresh(&grant.token_endpoint, &grant.client(), &grant.resource, &refresh_token).await {
            Ok(tokens) => {
                let next = Grant {
                    access_token: tokens.access_token.clone(),
                    refresh_token: tokens.refresh_token.clone().or(grant.refresh_token.clone()),
                    expires_at: tokens.expires_at,
                    scope: tokens.scope.clone().or(grant.scope.clone()),
                    ..grant
                };
                self.vault.put(&key, &next).map_err(Unavailable)?;
                Ok(next.access_token)
            }
            Err(OAuthError::InvalidGrant) => {
                let _ = self.vault.delete(&key);
                Err(self.expired(account_id))
            }
            Err(e) => Err(Unavailable(format!("{}: couldn't refresh its sign-in ({e})", self.label(account_id)))),
        }
    }

    fn expired(&self, account_id: &str) -> Unavailable {
        if let Some(held) = self.held_elsewhere(account_id) {
            return held;
        }
        self.mark(account_id, AccountState::Expired, Some("Its sign-in ran out"));
        Unavailable(format!("{} needs a sign-in again: Settings › Connectors › Sign in.", self.label(account_id)))
    }

    fn mark(&self, account_id: &str, state: AccountState, error: Option<&str>) {
        let before = super::account(&self.store, account_id).ok().flatten();
        if before.as_ref().is_some_and(|a| (a.state != state || a.error.as_deref() != error) && !self.on_hold(a)) {
            let _ = super::set_state(&self.store, account_id, state, error);
            self.changed();
        }
    }

    /// "Notion (Work)", for the lines a model reads.
    fn label(&self, account_id: &str) -> String {
        let account = super::account(&self.store, account_id).ok().flatten();
        let connector = super::connector_of(&self.store, account_id).ok().flatten();
        match (connector, account) {
            (Some(c), Some(a)) => format!("{} ({})", c.name, a.label),
            _ => "This connector".into(),
        }
    }

    fn remote(&self, account_id: &str) -> Result<RemoteClient, Unavailable> {
        let mut remotes = self.remotes.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(remote) = remotes.get(account_id) {
            return Ok(remote.clone());
        }
        let connector = super::connector_of(&self.store, account_id)
            .ok()
            .flatten()
            .ok_or_else(|| Unavailable("That account is gone".into()))?;
        let remote = RemoteClient::new(&connector.url).map_err(|e| Unavailable(e.to_string()))?;
        remotes.insert(account_id.to_string(), remote.clone());
        Ok(remote)
    }

    /// Runs `call` with a token, and once more with a refreshed one when the
    /// server refuses the first.
    async fn with_token<T, F, Fut>(&self, account_id: &str, call: F) -> Result<T, Unavailable>
    where
        F: Fn(RemoteClient, String) -> Fut,
        Fut: std::future::Future<Output = Result<T, RemoteError>>,
    {
        let remote = self.remote(account_id)?;
        let token = self.access_token(account_id, None).await?;
        let result = match call(remote.clone(), token.clone()).await {
            Err(RemoteError::Unauthorized { .. }) => {
                let token = self.access_token(account_id, Some(&token)).await?;
                call(remote, token).await
            }
            other => other,
        };
        match result {
            Ok(value) => {
                self.mark(account_id, AccountState::Connected, None);
                Ok(value)
            }
            Err(RemoteError::Unauthorized { .. }) => Err(self.expired(account_id)),
            Err(RemoteError::InsufficientScope { .. }) => {
                self.mark(account_id, AccountState::NeedsScope, Some("The service asks for more access"));
                Err(Unavailable(format!("{} needs a sign-in again: Settings › Connectors › Sign in.", self.label(account_id))))
            }
            Err(e) => {
                let line = e.to_string();
                self.mark(account_id, AccountState::Failed, Some(&line));
                Err(Unavailable(format!("{}: {line}", self.label(account_id))))
            }
        }
    }

    /* ── Tools ────────────────────────────────────────────────────────── */

    /// Lists the server's tools now and keeps them. A built-in's are its own.
    pub async fn list_tools(&self, account_id: &str) -> Result<(), String> {
        if let Some(link) = self.link() {
            link.refresh_tools(account_id);
            return Ok(());
        }
        let _working = self.working()?;
        if let Some(builtin) = super::connector_of(&self.store, account_id)?.as_ref().and_then(Builtin::of) {
            super::set_tools(&self.store, account_id, &builtin.tool_defs())?;
            self.changed();
            // Every built-in is one of Google's apps, run with `gws`.
            let Builtin::Google(app) = builtin;
            if super::account(&self.store, account_id)?.is_some_and(|a| a.state == AccountState::Connected) {
                self.check_google_scope(account_id, app);
            }
            return self.check_gws(account_id).await;
        }
        let listed = self
            .with_token(account_id, |remote, token| async move { remote.list_tools(&token).await })
            .await
            .map_err(|Unavailable(line)| line)?;
        super::set_tools(&self.store, account_id, &listed)?;
        self.changed();
        Ok(())
    }

    /// Marks each Google account whose grant lacks what its app asks for now
    /// as needing a sign-in, so a release that asks an app for more (Gmail's
    /// filters) shows it in Settings at once, not at the first call. Only
    /// the vault knows the grants; a machine shows what the vault marked.
    pub fn check_google_scopes(&self) {
        if self.link().is_some() {
            return;
        }
        let Ok(all) = super::list(&self.store) else { return };
        for connector in all {
            let Some(Builtin::Google(app)) = Builtin::of(&connector) else { continue };
            for account in connector.accounts.iter().filter(|a| a.state == AccountState::Connected) {
                self.check_google_scope(&account.id, app);
            }
        }
    }

    fn check_google_scope(&self, account_id: &str, app: google::App) {
        let Ok(Some(key)) = self.grant_key(account_id) else { return };
        let Ok(Some(grant)) = self.vault.get(&key) else { return };
        if !google::covers(grant.scope.as_deref(), app) {
            self.mark(account_id, AccountState::NeedsScope, Some("Google hasn't allowed this app for the account yet"));
        }
    }

    /// Tries `gws` again for a Google account: a setup that failed before
    /// (a download, an unpack) is cleared once it runs, and kept when it
    /// still fails. Other states (a sign-in, a scope) are not this one's.
    async fn check_gws(&self, account_id: &str) -> Result<(), String> {
        let gws = self.gws.lock().unwrap_or_else(|e| e.into_inner()).clone();
        match gws::ready(&gws).await {
            Ok(()) => {
                let failed = super::account(&self.store, account_id)?.is_some_and(|a| a.state == AccountState::Failed);
                if failed {
                    self.mark(account_id, AccountState::Connected, None);
                }
                Ok(())
            }
            Err(GwsError::Setup(line)) => {
                self.mark(account_id, AccountState::Failed, Some(&line));
                Err(line)
            }
            Err(_) => Ok(()),
        }
    }

    /// The tools a session's shim lists: the cached ones, switched-off ones
    /// left out. On the vault, a cache older than an hour is listed again
    /// first; when that fails, the old list still answers.
    pub async fn tools_for_shim(&self, account_id: &str) -> Result<Vec<Value>, String> {
        // A machine answers from its copy, so a spawn doesn't wait on the vault.
        if let Some(link) = self.link() {
            link.refresh_tools(account_id);
            return super::listed_tools(&self.store, account_id);
        }
        let at: Option<i64> = self.store.with(|conn| {
            conn.query_row("SELECT tools_at FROM connector_accounts WHERE id = ?1", [account_id], |row| row.get(0))
                .optional()
                .map(Option::flatten)
        })?;
        if at.is_none_or(|at| now_millis() - at > TOOLS_TTL.as_millis() as i64) {
            let _ = self.list_tools(account_id).await;
        }
        super::listed_tools(&self.store, account_id)
    }

    /// A tool call for a session. Failures are answers for the model. On a
    /// machine that is not the vault it runs on the vault, whose switches and
    /// scopes decide.
    pub async fn call(&self, account_id: &str, name: &str, arguments: Value) -> Value {
        if let Some(link) = self.link() {
            return self.forward(link.as_ref(), account_id, name, arguments).await;
        }
        let _working = match self.working() {
            Ok(working) => working,
            Err(line) => return tool_error(&line),
        };
        match super::tool_off(&self.store, account_id, name) {
            Ok(false) => {}
            Ok(true) => return tool_error(&format!("{name} is switched off for {} in Crew.", self.label(account_id))),
            Err(e) => return tool_error(&e),
        }
        if let Some(Builtin::Google(app)) =
            super::connector_of(&self.store, account_id).ok().flatten().as_ref().and_then(Builtin::of)
        {
            return self
                .call_google(account_id, app, name, arguments)
                .await
                .unwrap_or_else(|Unavailable(line)| tool_error(&line));
        }
        let call = self
            .with_token(account_id, |remote, token| {
                let arguments = arguments.clone();
                async move { remote.call_tool(&token, name, arguments, None).await }
            })
            .await;
        call.unwrap_or_else(|Unavailable(line)| tool_error(&line))
    }

    /// A call sent to the vault. The link waits a moment for a vault that
    /// dropped, and finds a call again after a drop; what reaches here is the
    /// rest, told so the model knows whether anything happened.
    async fn forward(&self, link: &dyn VaultLink, account_id: &str, name: &str, arguments: Value) -> Value {
        let label = self.label(account_id);
        let vault = link.vault_name();
        if arguments.to_string().len() > MAX_RELAYED_BYTES {
            return tool_error(&format!("{label}: the arguments of {name} are too large to send to {vault}."));
        }
        let repeatable = self.changes_nothing(account_id, name);
        match link.call(account_id, name, arguments, repeatable).await {
            Ok(answer) => answer,
            Err(RelayError::Offline) => {
                let since = link.offline_since().map(|t| format!(" since {}", super::machines::clock(t))).unwrap_or_default();
                tool_error(&format!(
                    "{label}: couldn't reach {vault}, where this account is signed in{since}. Nothing was sent, so it is safe to try again in a minute."
                ))
            }
            Err(RelayError::Lost) => tool_error(&format!(
                "{label}: lost the connection to {vault} during {name}. It may have run: check before trying it again."
            )),
            Err(RelayError::Refused(line)) => tool_error(&line),
        }
    }

    /// Whether the tool says it only reads, in the copy of its definition.
    fn changes_nothing(&self, account_id: &str, name: &str) -> bool {
        super::listed_tools(&self.store, account_id).ok().is_some_and(|tools| {
            tools.iter().any(|t| t["name"] == name && t["annotations"]["readOnlyHint"].as_bool() == Some(true))
        })
    }

    /// A call another machine sent: its answer, unless it is too large to go back.
    pub async fn call_for_machine(&self, account_id: &str, name: &str, arguments: Value) -> Value {
        let answer = self.call(account_id, name, arguments).await;
        if answer.to_string().len() > MAX_RELAYED_BYTES {
            return tool_error(&format!(
                "{}: the answer of {name} is too large to send to this machine.",
                self.label(account_id)
            ));
        }
        answer
    }

    /// One of Google's apps' tools, run with `gws` and the account's token,
    /// and once more with a refreshed one when Google refuses the first.
    async fn call_google(&self, account_id: &str, app: google::App, name: &str, arguments: Value) -> Result<Value, Unavailable> {
        let (token, scope) = self.token_and_scope(account_id, None).await?;
        if !google::covers(scope.as_deref(), app) {
            self.mark(account_id, AccountState::NeedsScope, Some("Google hasn't allowed this app for the account yet"));
            return Err(Unavailable(format!(
                "{} needs a sign-in again: Settings › Connectors › Sign in.",
                self.label(account_id)
            )));
        }
        let gws = self.gws.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let result = match gws::call(&gws, app, name, &arguments, &token).await {
            Err(GwsError::Unauthorized) => {
                let token = self.access_token(account_id, Some(&token)).await?;
                gws::call(&gws, app, name, &arguments, &token).await
            }
            other => other,
        };
        match result {
            Ok(value) => {
                self.mark(account_id, AccountState::Connected, None);
                Ok(value)
            }
            Err(GwsError::Unauthorized) => Err(self.expired(account_id)),
            Err(GwsError::Forbidden(line)) | Err(GwsError::Call(line)) => Ok(tool_error(&line)),
            Err(GwsError::Setup(line)) => {
                self.mark(account_id, AccountState::Failed, Some(&line));
                Err(Unavailable(format!("{}: {line}", self.label(account_id))))
            }
        }
    }
}

/// Gives a grant back to its service. Said in the log, since nothing else shows
/// whether the service took it. The answer never carries the token.
async fn revoke_at_service(name: &str, grant: &Grant) {
    let Some(endpoint) = &grant.revocation_endpoint else { return };
    let client = grant.client();
    let mut tokens = vec![(&grant.access_token, "access_token")];
    if let Some(refresh) = &grant.refresh_token {
        tokens.insert(0, (refresh, "refresh_token"));
    }
    for (token, hint) in tokens {
        match oauth::revoke(endpoint, &client, token, hint).await {
            Ok(()) => eprintln!("[crewd] {name}: the {hint} was revoked"),
            Err(error) => eprintln!("[crewd] {name}: the {hint} was not revoked: {error}"),
        }
    }
}

fn tool_error(line: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": line }], "isError": true })
}

fn sign_in_error(name: &str, error: OAuthError) -> String {
    match error {
        OAuthError::Refused(why) => format!("{name} doesn't let Crew sign in: {why}. Use it through a CLI's own sign-in."),
        other => format!("Couldn't start the sign-in to {name}: {other}"),
    }
}

/// Drops the sign-ins an account still waits on, leaving the account be.
/// Whether one of them had been made with it.
fn retire_waiting(flows: &mut HashMap<String, PendingFlow>, account_id: &str) -> bool {
    let mut new_account = false;
    flows.retain(|_, flow| {
        let retired = flow.account_id == account_id && !flow.landing;
        new_account |= retired && flow.new_account;
        !retired
    });
    new_account
}

fn grant_from(d: &Discovery, client: &Client, tokens: &Tokens, old: Option<&Grant>) -> Grant {
    Grant {
        issuer: d.issuer.clone(),
        token_endpoint: d.token_endpoint.clone(),
        revocation_endpoint: d.revocation_endpoint.clone(),
        resource: d.resource.clone(),
        client_id: client.id.clone(),
        client_secret: client.secret.clone(),
        client_auth: client.auth,
        refresh_token: tokens.refresh_token.clone().or_else(|| old.and_then(|g| g.refresh_token.clone())),
        access_token: tokens.access_token.clone(),
        expires_at: tokens.expires_at,
        scope: tokens.scope.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::fake_server::{self, FakeServer, Options};
    use crate::connectors::vault::MemoryVault;
    use crate::connectors::{net, NewConnector};

    #[test]
    fn a_server_with_no_sign_in_takes_a_key() {
        net::allow_insecure_for_tests();
        let dir = crate::test_dir::root().join(format!("cf-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).expect("store");
        let vault = Arc::new(MemoryVault::default());
        let c = Connectors::new(store.clone(), vault.clone(), Arc::new(|| {})).expect("connectors");
        let fake = c.block_on(fake_server::start(Options { key: Some("right".into()), ..Options::default() }));
        let connector = super::super::add(
            &store,
            NewConnector {
                name: "Fake".into(),
                registry_name: None,
                url: fake.mcp_url.clone(),
                icon_url: None,
                description: String::new(),
                publisher: "x".into(),
            },
        )
        .unwrap();
        let set = |key: &str, account_id: Option<String>| {
            c.block_on(c.set_key(ConnectorKeySet {
                connector_id: connector.id.clone(),
                account_id,
                key: key.into(),
                workspaces: Some(vec!["w1".into()]),
            }))
        };
        let refused = c
            .block_on(c.connect(ConnectorConnect {
                connector_id: connector.id.clone(),
                account_id: None,
                label: None,
                login_hint: None,
                workspaces: None,
            }))
            .unwrap_err();
        assert!(refused.contains("publishes no sign-in metadata"), "the window reads this to ask for a key: {refused}");
        assert_eq!(set("", None).unwrap_err(), "Fake asks for a key");
        assert_eq!(set("wrong", None).unwrap_err(), "Fake did not take that key");
        assert!(super::super::get(&store, &connector.id).unwrap().unwrap().accounts.is_empty(), "nothing stays of them");

        let account = set(" right ", None).unwrap();
        assert_eq!(account.state, AccountState::Connected);
        assert_eq!(account.workspaces, Some(vec!["w1".into()]));
        assert!(!account.tools.is_empty());
        let answer = c.block_on(c.call(&account.id, "echo", json!({ "text": "hi" })));
        assert_ne!(answer["isError"], true, "{answer}");

        // Another key over it: one that is not taken leaves the one there was.
        assert!(set("wrong", Some(account.id.clone())).is_err());
        assert_eq!(vault.get(&account.id).unwrap().unwrap().access_token, "right");
        let _ = std::fs::remove_dir_all(dir);
    }

    fn signed_in(opts: Options) -> (Arc<Connectors>, Arc<MemoryVault>, FakeServer, String) {
        net::allow_insecure_for_tests();
        let dir = crate::test_dir::root().join(format!("cf-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).expect("store");
        let vault = Arc::new(MemoryVault::default());
        let c = Connectors::new(store.clone(), vault.clone(), Arc::new(|| {})).expect("connectors");
        let fake = c.block_on(fake_server::start(opts));
        let connector = super::super::add(
            &store,
            NewConnector {
                name: "Fake".into(),
                registry_name: None,
                url: fake.mcp_url.clone(),
                icon_url: None,
                description: String::new(),
                publisher: "x".into(),
            },
        )
        .unwrap();
        let account = c.block_on(async {
            let sign_in = c
                .connect(ConnectorConnect {
                    connector_id: connector.id,
                    account_id: None,
                    label: None,
                    login_hint: None,
                    workspaces: None,
                })
                .await
                .unwrap();
            let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
            let caught = answer.headers()["location"].to_str().unwrap().to_string();
            c.callback(&sign_in.state, &caught).await.unwrap()
        });
        (c, vault, fake, account.id)
    }

    /// Gmail and Drive installed, over a fake Google signing in as Ada, and a
    /// fake `gws` that answers with the token it was given.
    fn google() -> (Arc<Connectors>, Arc<MemoryVault>, FakeServer, Store) {
        use std::os::unix::fs::PermissionsExt;
        net::allow_insecure_for_tests();
        let dir = crate::test_dir::root().join(format!("cf-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).expect("store");
        let vault = Arc::new(MemoryVault::default());
        let c = Connectors::new(store.clone(), vault.clone(), Arc::new(|| {})).expect("connectors");
        let fake = c.block_on(fake_server::start(Options { google: Some("ada@example.com".into()), ..Options::default() }));
        let at = google::Endpoints {
            issuer: fake.url.clone(),
            authorize: format!("{}/authorize", fake.url),
            token: format!("{}/token", fake.url),
            revoke: format!("{}/revoke", fake.url),
        };
        let (id, secret) = fake_server::GOOGLE_CLIENT;
        c.set_google(at, Client { id: id.into(), secret: Some(secret.into()), auth: ClientAuth::Post });
        let script = dir.join("gws");
        std::fs::write(
            &script,
            "#!/bin/sh\nprintf '{\"token\":\"%s\",\"args\":\"%s\"}' \"$GOOGLE_WORKSPACE_CLI_TOKEN\" \"$1 $2 $3 $4\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        c.set_gws(Gws::at(script));
        for app in ["google.gmail", "google.drive"] {
            super::super::builtin::install(&store, app).unwrap();
        }
        (c, vault, fake, store)
    }

    fn sign_in_google(c: &Arc<Connectors>, connector_id: &str, hint: Option<&str>) -> Result<ConnectorAccount, String> {
        c.block_on(async {
            let req = ConnectorConnect {
                connector_id: connector_id.into(),
                account_id: None,
                label: None,
                login_hint: hint.map(str::to_string),
                workspaces: None,
            };
            let sign_in = c.connect(req).await?;
            if let Some(hint) = hint {
                assert!(sign_in.auth_url.contains(&format!("login_hint={}", hint.replace('@', "%40"))), "{}", sign_in.auth_url);
            }
            let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
            let caught = answer.headers()["location"].to_str().unwrap().to_string();
            c.callback(&sign_in.state, &caught).await
        })
    }

    #[test]
    fn try_now_runs_gws_again_and_clears_a_failed_setup() {
        let (c, _vault, _fake, store) = google();
        let gmail = sign_in_google(&c, "builtin:google.gmail", None).unwrap();
        super::super::set_state(&store, &gmail.id, AccountState::Failed, Some("Couldn't unpack gws 0.22.5")).unwrap();

        c.block_on(c.list_tools(&gmail.id)).unwrap();
        let now = super::super::account(&store, &gmail.id).unwrap().unwrap();
        assert_eq!((now.state, now.error), (AccountState::Connected, None));

        c.set_gws(Gws::default());
        let line = c.block_on(c.list_tools(&gmail.id)).unwrap_err();
        let now = super::super::account(&store, &gmail.id).unwrap().unwrap();
        assert_eq!((now.state, now.error.as_deref()), (AccountState::Failed, Some(line.as_str())));
    }

    #[test]
    fn googles_apps_share_one_sign_in_and_the_last_one_removed_revokes_it() {
        let (c, vault, fake, _store) = google();
        let gmail = sign_in_google(&c, "builtin:google.gmail", None).unwrap();
        assert_eq!((gmail.state, gmail.label.as_str()), (AccountState::Connected, "ada@example.com"));
        assert!(gmail.tools.iter().any(|t| t.name == "search_emails"));
        assert!(gmail.tools_off.contains(&"send_email".to_string()), "what sends starts off");
        let first = vault.get("google:ada@example.com").unwrap().expect("one grant for the Google account");
        assert!(!first.scope.as_deref().unwrap().contains("auth/drive"));

        let drive = sign_in_google(&c, "builtin:google.drive", Some("ada@example.com")).unwrap();
        let grant = vault.get("google:ada@example.com").unwrap().unwrap();
        assert!(
            google::covers(grant.scope.as_deref(), google::App::Gmail)
                && google::covers(grant.scope.as_deref(), google::App::Drive)
        );
        assert!(vault.get(&gmail.id).unwrap().is_none() && vault.get(&drive.id).unwrap().is_none(), "no grant per app");

        let answer = c.block_on(c.call(&drive.id, "search_files", json!({ "query": "name contains 'x'" })));
        let text: Value =
            serde_json::from_str(answer["content"][0]["text"].as_str().unwrap()).unwrap_or_else(|_| panic!("{answer}"));
        assert_eq!(text["token"], grant.access_token.as_str());
        assert!(text["args"].as_str().unwrap().starts_with("drive files list"));

        let again = sign_in_google(&c, "builtin:google.gmail", Some("ada@example.com"));
        assert_eq!(
            again.unwrap_err(),
            "ada@example.com is already added to Gmail. To add another account, try again and choose a different one."
        );
        assert_eq!(c.account(&gmail.id).unwrap().state, AccountState::Connected);

        let refresh = grant.refresh_token.clone().unwrap();
        c.block_on(c.remove_account(&gmail.id)).unwrap();
        assert!(vault.get("google:ada@example.com").unwrap().is_some(), "Drive still uses it");
        assert!(!fake.is_revoked(&refresh));
        c.block_on(c.remove_account(&drive.id)).unwrap();
        assert!(vault.get("google:ada@example.com").unwrap().is_none());
        assert!(fake.is_revoked(&refresh), "the last app gives the grant back");
    }

    #[test]
    fn a_google_app_without_its_consent_asks_for_a_sign_in() {
        let (c, vault, _fake, _store) = google();
        let gmail = sign_in_google(&c, "builtin:google.gmail", None).unwrap();
        let mut grant = vault.get("google:ada@example.com").unwrap().unwrap();
        grant.scope = Some("openid email".into());
        vault.put("google:ada@example.com", &grant).unwrap();
        let answer = c.block_on(c.call(&gmail.id, "list_labels", json!({})));
        assert_eq!(answer["isError"], true);
        assert_eq!(c.account(&gmail.id).unwrap().state, AccountState::NeedsScope);
    }

    /// A release that asks an app for more shows the sign-in at start, before any call.
    #[test]
    fn an_app_that_asks_for_more_shows_its_sign_in_at_start() {
        let (c, vault, _fake, store) = google();
        let gmail = sign_in_google(&c, "builtin:google.gmail", None).unwrap();
        let drive = sign_in_google(&c, "builtin:google.drive", Some("ada@example.com")).unwrap();
        let mut grant = vault.get("google:ada@example.com").unwrap().unwrap();
        grant.scope =
            Some("openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive".into());
        vault.put("google:ada@example.com", &grant).unwrap();
        c.check_google_scopes();
        assert_eq!(c.account(&gmail.id).unwrap().state, AccountState::NeedsScope, "filters' scope is missing");
        assert_eq!(c.account(&drive.id).unwrap().state, AccountState::Connected);
        super::super::set_state(&store, &gmail.id, AccountState::Connected, None).unwrap();
        c.block_on(c.list_tools(&gmail.id)).unwrap();
        assert_eq!(c.account(&gmail.id).unwrap().state, AccountState::NeedsScope, "a refresh checks it too");
    }

    /// How the vault answers another machine, in this process.
    #[derive(Clone, Copy, PartialEq)]
    enum Reach {
        Online,
        Offline,
        /// The call runs there and its answer is lost on the way back.
        LosesAnswers,
    }

    struct TestLink {
        vault: Arc<Connectors>,
        reach: Mutex<Reach>,
        refreshes: Mutex<Vec<String>>,
    }

    impl VaultLink for TestLink {
        fn call<'a>(
            &'a self,
            account_id: &'a str,
            tool: &'a str,
            arguments: Value,
            _repeatable: bool,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, RelayError>> + Send + 'a>> {
            Box::pin(async move {
                let reach = *self.reach.lock().unwrap();
                if reach == Reach::Offline {
                    return Err(RelayError::Offline);
                }
                let (id, tool) = (account_id.to_string(), tool.to_string());
                let answer = self
                    .vault
                    .run(move |c| async move { Ok(c.call_for_machine(&id, &tool, arguments).await) })
                    .await
                    .map_err(RelayError::Refused)?;
                if reach == Reach::LosesAnswers {
                    return Err(RelayError::Lost);
                }
                Ok(answer)
            })
        }
        fn refresh_tools(&self, account_id: &str) {
            self.refreshes.lock().unwrap().push(account_id.to_string());
        }
        fn vault_name(&self) -> String {
            "devbox".into()
        }
        fn offline_since(&self) -> Option<i64> {
            Some(0)
        }
    }

    /// A machine that is not the vault: a copy of the config, no grant, and a
    /// `gws` that can't run, so nothing of a call can run here.
    fn member_of(vault: &Arc<Connectors>) -> (Arc<Connectors>, Arc<TestLink>, Arc<MemoryVault>) {
        let dir = crate::test_dir::root().join(format!("cf-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).unwrap();
        super::super::machines::import(&store, &super::super::machines::snapshot(&vault.store).unwrap()).unwrap();
        let grants = Arc::new(MemoryVault::default());
        let machine = Connectors::new(store, grants.clone(), Arc::new(|| {})).unwrap();
        machine.set_gws(Gws::at(dir.join("no-gws-here")));
        let link =
            Arc::new(TestLink { vault: vault.clone(), reach: Mutex::new(Reach::Online), refreshes: Mutex::new(Vec::new()) });
        machine.set_link(Some(link.clone()));
        (machine, link, grants)
    }

    fn tool_calls(fake: &FakeServer) -> usize {
        fake.requests().iter().filter(|r| r.body.contains("tools/call")).count()
    }

    fn line_of(answer: &Value) -> &str {
        answer["content"][0]["text"].as_str().unwrap_or_default()
    }

    #[test]
    fn a_machine_that_is_not_the_vault_runs_its_calls_there_and_holds_no_token() {
        let (vault, _grants, fake, id) = signed_in(Options::default());
        let (machine, link, grants) = member_of(&vault);

        let answer = machine.block_on(machine.call(&id, "search", json!({ "text": "a" })));
        assert_eq!(answer["structuredContent"]["arguments"]["text"], "a", "{answer}");
        assert_eq!(tool_calls(&fake), 1);
        assert_eq!(grants.all().unwrap().len(), 0, "the machine keeps no grant");

        // The vault away: the call says so at once, and nothing is sent.
        *link.reach.lock().unwrap() = Reach::Offline;
        let answer = machine.block_on(machine.call(&id, "search", json!({ "text": "b" })));
        assert!(line_of(&answer).contains("couldn't reach devbox, where this account is signed in since"), "{answer}");
        assert_eq!(answer["isError"], true);
        assert_eq!(tool_calls(&fake), 1);

        // The answer lost on its way back: said so, and not tried again.
        *link.reach.lock().unwrap() = Reach::LosesAnswers;
        let answer = machine.block_on(machine.call(&id, "create_page", json!({ "text": "c" })));
        assert!(line_of(&answer).contains("during create_page. It may have run"), "{answer}");
        assert_eq!(tool_calls(&fake), 2, "it ran once");
    }

    #[test]
    fn the_vaults_switches_decide_even_when_a_machines_copy_is_behind() {
        let (vault, _grants, fake, id) = signed_in(Options::default());
        let (machine, _link, _) = member_of(&vault);
        let tools: Vec<String> = vault.account(&id).unwrap().tools.iter().map(|t| t.name.clone()).collect();
        assert!(tools.contains(&"search".to_string()));
        super::super::set_tool(&vault.store, &id, "search", false).unwrap();
        assert!(!super::super::tool_off(&machine.store, &id, "search").unwrap(), "the copy hasn't heard");
        let answer = machine.block_on(machine.call(&id, "search", json!({})));
        assert!(line_of(&answer).contains("switched off"), "{answer}");
        assert_eq!(tool_calls(&fake), 0);
    }

    #[test]
    fn a_machine_lists_tools_from_its_copy_and_asks_the_vault_to_refresh() {
        let (vault, _grants, fake, id) = signed_in(Options::default());
        let (machine, link, _) = member_of(&vault);
        let before = fake.requests().len();
        let tools = machine.block_on(machine.tools_for_shim(&id)).unwrap();
        assert!(!tools.is_empty());
        assert_eq!(fake.requests().len(), before, "a spawn doesn't wait on the network");
        assert_eq!(*link.refreshes.lock().unwrap(), [id.clone()]);
        machine.block_on(machine.list_tools(&id)).unwrap();
        assert_eq!(link.refreshes.lock().unwrap().len(), 2);
        assert_eq!(machine.account(&id).unwrap().state, AccountState::Connected, "a machine marks nothing itself");
    }

    #[test]
    fn a_google_call_runs_gws_on_the_vault_only() {
        let (vault, _grants, _fake, _store) = google();
        let gmail = sign_in_google(&vault, "builtin:google.gmail", None).unwrap();
        let (machine, _link, _) = member_of(&vault);
        let answer = machine.block_on(machine.call(&gmail.id, "list_labels", json!({})));
        assert!(answer["isError"] != true, "the machine has no gws, the vault does: {answer}");
    }

    #[test]
    fn a_call_too_large_for_the_connection_is_an_answer_and_not_a_dropped_link() {
        let (vault, _grants, fake, id) = signed_in(Options::default());
        let (machine, _link, _) = member_of(&vault);
        let answer = machine.block_on(machine.call(&id, "search", json!({ "text": "x".repeat(MAX_RELAYED_BYTES + 1) })));
        assert!(line_of(&answer).contains("arguments of search are too large"), "{answer}");
        assert_eq!(tool_calls(&fake), 0);
        let answer = machine.block_on(machine.call(&id, "search", json!({ "answerBytes": MAX_RELAYED_BYTES + 1 })));
        assert!(line_of(&answer).contains("answer of search is too large"), "{}", line_of(&answer).len());
    }

    /// The old vault gives its grants back and keeps nothing.
    #[test]
    fn a_retired_vault_revokes_its_grants_and_keeps_none() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let refresh = vault.get(&id).unwrap().unwrap().refresh_token.unwrap();
        assert_eq!(c.block_on(c.retire_grants(true)).unwrap(), 1);
        assert_eq!(c.grant_count().unwrap(), 0);
        assert!(fake.is_revoked(&refresh));
        let answer = c.block_on(c.call(&id, "search", json!({})));
        assert!(line_of(&answer).contains("needs a sign-in again"), "{answer}");
    }

    /// One replaced while it was off: an account may have signed in on the new
    /// vault by now, and giving the old grant back could sign that out too.
    #[test]
    fn a_vault_replaced_while_off_deletes_its_grants_without_revoking() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let refresh = vault.get(&id).unwrap().unwrap().refresh_token.unwrap();
        c.block_on(c.retire_grants(false)).unwrap();
        assert_eq!(c.grant_count().unwrap(), 0);
        assert!(!fake.is_revoked(&refresh));
    }

    /// A copy kept aside by a landing that failed is still the old vault's.
    #[test]
    fn a_grant_kept_aside_is_deleted_and_never_given_back() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let grant = vault.get(&id).unwrap().unwrap();
        vault
            .change(&mut |grants| {
                let grant = grants.remove(&id).unwrap();
                grants.insert(format!("arriving:{id}"), grant);
            })
            .unwrap();
        assert_eq!(c.grant_count().unwrap(), 0, "it isn't one to use");
        c.block_on(c.start_empty(None)).unwrap();
        assert!(vault.all().unwrap().is_empty());
        assert!(!fake.is_revoked(&grant.refresh_token.unwrap()));
    }

    #[test]
    fn a_refresh_running_as_a_vault_retires_doesnt_bring_its_grant_back() {
        let (c, vault, _fake, id) = signed_in(Options::default());
        let mut grant = vault.get(&id).unwrap().unwrap();
        grant.expires_at = Some(now_millis());
        vault.put(&id, &grant).unwrap();
        c.block_on(async {
            let call = c.call(&id, "search", json!({}));
            let retire = c.retire_grants(true);
            let _ = tokio::join!(call, retire);
        });
        assert_eq!(c.grant_count().unwrap(), 0);
    }

    /// The new vault takes the config, no grant, and every account asks for a sign-in.
    #[test]
    fn a_new_vault_starts_with_the_config_and_no_sign_in() {
        let (old, _grants, fake, id) = signed_in(Options::default());
        let config = crate::connectors::machines::snapshot(&old.store).unwrap();
        let dir = crate::test_dir::root().join(format!("cf-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).unwrap();
        let grants = Arc::new(MemoryVault::default());
        let new = Connectors::new(store, grants.clone(), Arc::new(|| {})).unwrap();
        new.block_on(new.start_empty(Some(config))).unwrap();
        assert_eq!(grants.all().unwrap().len(), 0);
        let account = new.account(&id).unwrap();
        assert_eq!(account.state, AccountState::Expired);
        assert!(account.error.unwrap().contains("Sign in again"));
        let before = tool_calls(&fake);
        let answer = new.block_on(new.call(&id, "search", json!({})));
        assert!(line_of(&answer).contains("needs a sign-in again"), "{answer}");
        assert_eq!(tool_calls(&fake), before);
    }

    /// A machine holding its own grants when it becomes the vault gives them back too.
    #[test]
    fn a_machine_that_becomes_the_vault_gives_back_what_it_held() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let refresh = vault.get(&id).unwrap().unwrap().refresh_token.unwrap();
        c.block_on(c.start_empty(None)).unwrap();
        assert_eq!(c.grant_count().unwrap(), 0);
        assert!(fake.is_revoked(&refresh));
        assert_eq!(c.account(&id).unwrap().state, AccountState::Expired, "its own config stays, asking for a sign-in");
    }

    fn token_requests(fake: &FakeServer) -> usize {
        fake.requests().iter().filter(|r| r.path == "/token").count()
    }

    #[test]
    fn calls_that_need_a_new_token_at_once_share_one_refresh() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let mut grant = vault.get(&id).unwrap().unwrap();
        grant.expires_at = Some(now_millis());
        vault.put(&id, &grant).unwrap();
        let before = token_requests(&fake);
        let answers = c.block_on(async {
            let one = c.call(&id, "search", json!({ "text": "a" }));
            let two = c.call(&id, "search", json!({ "text": "b" }));
            tokio::join!(one, two)
        });
        assert!(answers.0["isError"] != true && answers.1["isError"] != true, "{answers:?}");
        assert_eq!(token_requests(&fake) - before, 1);
        assert_ne!(vault.get(&id).unwrap().unwrap().refresh_token, grant.refresh_token, "the refresh token rotated");
    }

    /// A refresh token spent elsewhere is dead, and the service revokes the
    /// grant: the account then says it needs a sign-in, in the call and on
    /// its row.
    #[test]
    fn a_dead_grant_turns_the_account_expired_and_the_call_says_what_to_do() {
        let (c, vault, _fake, id) = signed_in(Options::default());
        let grant = vault.get(&id).unwrap().unwrap();
        c.block_on(oauth::refresh(
            &grant.token_endpoint,
            &grant.client(),
            &grant.resource,
            grant.refresh_token.as_deref().unwrap(),
        ))
        .unwrap();
        vault.put(&id, &Grant { expires_at: Some(0), ..grant }).unwrap();
        let answer = c.block_on(c.call(&id, "search", json!({})));
        assert_eq!(answer["isError"], true);
        assert!(answer["content"][0]["text"].as_str().unwrap().contains("needs a sign-in again"), "{answer}");
        assert_eq!(c.account(&id).unwrap().state, AccountState::Expired);
        assert!(vault.get(&id).unwrap().is_none(), "a dead grant is not kept");
    }

    /// Supabase's case: a registration with a secret, sent as HTTP Basic on
    /// every token request, kept in the vault and nowhere in the store.
    #[test]
    fn a_server_that_takes_only_clients_with_a_secret_signs_in_and_refreshes() {
        let (c, vault, fake, id) = signed_in(Options { confidential: true, ..Options::default() });
        let grant = vault.get(&id).unwrap().unwrap();
        assert_eq!(grant.client_auth, ClientAuth::Basic);
        assert!(grant.client_secret.is_some());
        vault.put(&id, &Grant { expires_at: Some(now_millis()), ..grant.clone() }).unwrap();
        let answer = c.block_on(c.call(&id, "search", json!({})));
        assert!(answer["isError"] != true, "{answer}");
        assert_ne!(vault.get(&id).unwrap().unwrap().access_token, grant.access_token, "refreshed with the secret");
        let kept: i64 = c.store.with(|conn| conn.query_row("SELECT COUNT(*) FROM oauth_clients", [], |r| r.get(0))).unwrap();
        assert_eq!(kept, 0, "a client with a secret isn't kept in the store");
        let secret = grant.client_secret.unwrap();
        assert!(
            !fake.requests().iter().any(|r| r.body.contains(&secret) && r.path == "/token"),
            "sent as Basic, not in the form"
        );
    }

    #[test]
    fn a_sign_in_given_up_on_takes_its_new_account_with_it() {
        let (c, _vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let sign_in = c
            .block_on(c.connect(ConnectorConnect {
                connector_id: connector_id.clone(),
                account_id: None,
                label: Some("Personal".into()),
                login_hint: None,
                workspaces: None,
            }))
            .unwrap();
        assert!(!sign_in.auth_url.contains("prompt="), "not asked of a service that doesn't say it takes it");
        assert_eq!(super::super::get(&c.store, &connector_id).unwrap().unwrap().accounts.len(), 2);
        c.cancel(&sign_in.state);
        assert_eq!(super::super::get(&c.store, &connector_id).unwrap().unwrap().accounts.len(), 1);
    }

    #[test]
    fn another_account_asks_a_service_that_can_which_one() {
        let (c, _vault, _fake, id) = signed_in(Options { account_picker: true, ..Default::default() });
        let connector_id = c.account(&id).unwrap().connector_id;
        let again = add_account_sign_in(&c, &connector_id);
        assert!(again.auth_url.ends_with("&prompt=select_account"), "{}", again.auth_url);
    }

    fn add_account_sign_in(c: &Arc<Connectors>, connector_id: &str) -> SignIn {
        c.block_on(c.connect(ConnectorConnect {
            connector_id: connector_id.into(),
            account_id: None,
            label: None,
            login_hint: None,
            workspaces: None,
        }))
        .unwrap()
    }

    fn accounts(c: &Connectors, connector_id: &str) -> Vec<ConnectorAccount> {
        super::super::get(&c.store, connector_id).unwrap().unwrap().accounts
    }

    /// A sign-in nobody came back from (a window reloaded mid-way) is swept
    /// once it runs out, and the account made for it with it.
    #[test]
    fn a_sign_in_that_runs_out_takes_its_new_account_with_it() {
        let (c, _vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let sign_in = add_account_sign_in(&c, &connector_id);
        assert_eq!(accounts(&c, &connector_id).len(), 2);
        c.flows.lock().unwrap().get_mut(&sign_in.state).unwrap().started_at -= FLOW_TTL_MS;
        c.sweep_flows();
        assert_eq!(accounts(&c, &connector_id).len(), 1);
        assert!(c.flows.lock().unwrap().is_empty());
    }

    /// A daemon that restarts forgets its sign-ins: the accounts still
    /// waiting for their first one go, the others and the open ones stay.
    #[test]
    fn accounts_left_pending_by_the_last_run_are_forgotten() {
        let (c, _vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let open = add_account_sign_in(&c, &connector_id);
        let orphan = super::super::add_account(&c.store, &connector_id, None, None).unwrap();
        assert_eq!(accounts(&c, &connector_id).len(), 3);
        assert_eq!(c.forget_unfinished_sign_ins(), Ok(1));
        let left: Vec<String> = accounts(&c, &connector_id).into_iter().map(|a| a.id).collect();
        assert!(left.contains(&id) && left.contains(&open.account_id) && !left.contains(&orphan.id), "{left:?}");
    }

    /// An account removed while it signs in keeps no grant: its redirect
    /// lands on nothing.
    #[test]
    fn an_account_removed_while_it_signs_in_keeps_no_grant() {
        let (c, vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let sign_in = add_account_sign_in(&c, &connector_id);
        c.block_on(c.remove_account(&sign_in.account_id)).unwrap();
        let landed = c.block_on(async {
            let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
            let caught = answer.headers()["location"].to_str().unwrap().to_string();
            c.callback(&sign_in.state, &caught).await
        });
        assert!(landed.is_err(), "{landed:?}");
        assert!(vault.get(&sign_in.account_id).unwrap().is_none(), "no grant for an account that is gone");
        assert_eq!(accounts(&c, &connector_id).len(), 1);
    }

    /// Notion and the like: adding the account that is there already says so,
    /// and leaves the one there as it was.
    #[test]
    fn adding_an_account_twice_says_it_is_there() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let (first, own) = (c.account(&id).unwrap(), vault.get(&id).unwrap().unwrap());
        assert_eq!(first.identity.as_deref(), Some("ada@example.com"));

        fake.set_user(Some("Ada@Example.com"));
        let refused = come_back(&c, &add_account_sign_in(&c, &first.connector_id)).unwrap_err();
        assert_eq!(
            refused,
            "Ada@Example.com is already added to Fake. To add another account, try again and choose a different one."
        );
        assert_eq!(accounts(&c, &first.connector_id).len(), 1);
        assert_eq!(vault.all().unwrap().into_values().collect::<Vec<_>>(), vec![own.clone()], "the one there keeps its grant");
        assert!(!fake.requests().iter().any(|r| r.path == "/revoke"), "giving the new one back may end the other");

        // The same account again is a sign-in, not another account.
        assert_eq!(come_back(&c, &sign_in_again(&c, &first)).unwrap().id, id);
        assert_ne!(vault.get(&id).unwrap().unwrap(), own);
        fake.set_user(Some("grace@example.com"));
        come_back(&c, &add_account_sign_in(&c, &first.connector_id)).unwrap();
        // A service that doesn't say who signed in stops no one.
        fake.set_user(None);
        come_back(&c, &add_account_sign_in(&c, &first.connector_id)).unwrap();
        come_back(&c, &add_account_sign_in(&c, &first.connector_id)).unwrap();
        assert_eq!(accounts(&c, &first.connector_id).len(), 4);
    }

    /// A sign-in that lands while the accounts are being sealed waits its turn,
    /// and is refused once they left: kept here, it would be a second owner.
    #[test]
    fn a_sign_in_never_lands_behind_a_move() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let own = vault.get(&id).unwrap().unwrap();
        let sign_in = sign_in_again(&c, &c.account(&id).unwrap());
        let exchanges = token_requests(&fake);
        c.block_on(async {
            let lock = c.refresh_lock(&id);
            let held = lock.lock().await;
            let landing = tokio::spawn({
                let c = c.clone();
                async move {
                    let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
                    let caught = answer.headers()["location"].to_str().unwrap().to_string();
                    c.callback(&sign_in.state, &caught).await
                }
            });
            while token_requests(&fake) == exchanges {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            let sealing = tokio::spawn({
                let c = c.clone();
                let key = crate::connectors::seal::Opener::new().public();
                async move { c.move_seal(&key, "cloud", &[]).await }
            });
            while c.not_frozen().is_ok() {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            assert_eq!(vault.get(&id).unwrap().as_ref(), Some(&own), "nothing is kept without the grant's lock");
            drop(held);
            assert!(landing.await.unwrap().unwrap_err().contains("moving to cloud"));
            sealing.await.unwrap().unwrap();
        });
        assert_eq!(vault.get(&id).unwrap().unwrap(), own, "what stays is what went");
    }

    fn sign_in_again(c: &Arc<Connectors>, account: &ConnectorAccount) -> SignIn {
        c.block_on(c.connect(ConnectorConnect {
            connector_id: account.connector_id.clone(),
            account_id: Some(account.id.clone()),
            label: None,
            login_hint: None,
            workspaces: None,
        }))
        .unwrap()
    }

    fn come_back(c: &Arc<Connectors>, sign_in: &SignIn) -> Result<ConnectorAccount, String> {
        c.block_on(async {
            let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
            let caught = answer.headers()["location"].to_str().unwrap().to_string();
            c.callback(&sign_in.state, &caught).await
        })
    }

    /// A tab left open, then a second try that lands: the first one running
    /// out, or its tab closing, no longer touches the account.
    #[test]
    fn an_old_sign_in_leaves_the_account_a_later_one_connected() {
        let (c, vault, fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        fake.set_user(Some("grace@example.com"));
        let first = add_account_sign_in(&c, &connector_id);
        let waiting = c.flows.lock().unwrap()[&first.state].clone();
        let second = sign_in_again(&c, &c.account(&first.account_id).unwrap());
        assert_eq!(come_back(&c, &second).unwrap().state, AccountState::Connected);

        if let Some(flow) = c.flows.lock().unwrap().get_mut(&first.state) {
            flow.started_at -= FLOW_TTL_MS;
        }
        c.sweep_flows();
        c.cancel(&first.state);
        // Even one that was already on its way to be given up.
        c.give_up(&waiting);
        assert_eq!(c.account(&first.account_id).unwrap().state, AccountState::Connected);
        assert!(vault.get(&first.account_id).unwrap().is_some(), "and it keeps its grant");
        assert!(c.flows.lock().unwrap().is_empty());
    }

    /// The try that is still open answers for the account: an older one that
    /// fails leaves it be, and giving up on the last one takes it.
    #[test]
    fn a_new_account_goes_with_its_last_sign_in_not_an_older_one() {
        let (c, _vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let first = add_account_sign_in(&c, &connector_id);
        let waiting = c.flows.lock().unwrap()[&first.state].clone();
        // Ran out while the person starts another.
        c.flows.lock().unwrap().get_mut(&first.state).unwrap().started_at -= FLOW_TTL_MS;
        let second = sign_in_again(&c, &c.account(&first.account_id).unwrap());
        assert_eq!(c.flows.lock().unwrap().keys().collect::<Vec<_>>(), [&second.state], "one sign-in at a time");
        c.give_up(&waiting);
        assert_eq!(c.account(&first.account_id).unwrap().state, AccountState::Pending);
        assert!(come_back(&c, &first).is_err(), "the first tab no longer signs in");
        c.cancel(&second.state);
        assert_eq!(accounts(&c, &connector_id).len(), 1);
    }

    /// A redirect being redeemed is not swept nor cancelled under it.
    #[test]
    fn a_sign_in_being_redeemed_runs_to_its_end() {
        let (c, _vault, _fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        let sign_in = add_account_sign_in(&c, &connector_id);
        {
            let mut flows = c.flows.lock().unwrap();
            let flow = flows.get_mut(&sign_in.state).unwrap();
            flow.landing = true;
            flow.started_at -= FLOW_TTL_MS;
        }
        c.sweep_flows();
        c.cancel(&sign_in.state);
        assert!(come_back(&c, &sign_in).is_err(), "nor redeemed twice");
        assert_eq!(c.account(&sign_in.account_id).unwrap().state, AccountState::Pending);
    }

    /// A server slow to list its tools doesn't hold the sign-in up: it is
    /// connected at once, and its tools come after.
    #[test]
    fn a_sign_in_answers_before_a_slow_server_lists_its_tools() {
        let (c, _vault, fake, id) = signed_in(Options::default());
        let connector_id = c.account(&id).unwrap().connector_id;
        fake.set_user(Some("grace@example.com"));
        fake.set_list_delay(Duration::from_millis(1500));
        let sign_in = add_account_sign_in(&c, &connector_id);
        let began = std::time::Instant::now();
        let landed = c
            .block_on(async {
                let answer = net::client().get(&sign_in.auth_url).send().await.unwrap();
                let caught = answer.headers()["location"].to_str().unwrap().to_string();
                c.callback(&sign_in.state, &caught).await
            })
            .unwrap();
        assert!(began.elapsed() < Duration::from_millis(1200), "{:?}", began.elapsed());
        assert_eq!(landed.state, AccountState::Connected);
        for _ in 0..100 {
            if !c.account(&landed.id).unwrap().tools.is_empty() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("the tools came after");
    }
}

#[cfg(test)]
mod refused_tests {
    use super::*;
    use crate::connectors::fake_server::{self, Options};
    use crate::connectors::vault::MemoryVault;
    use crate::connectors::{net, NewConnector};

    /// GitHub's case: no registration endpoint. Nothing is left behind but
    /// the reason, kept on the connector for the page to show.
    #[test]
    fn a_server_that_takes_no_registration_is_refused_and_says_so_on_the_connector() {
        net::allow_insecure_for_tests();
        let dir = crate::test_dir::root().join(format!("cr-{}", uuid::Uuid::new_v4()));
        let store = Store::open(dir.join("crew.db")).expect("store");
        let c = Connectors::new(store.clone(), Arc::new(MemoryVault::default()), Arc::new(|| {})).expect("connectors");
        let fake = c.block_on(fake_server::start(Options { refuse_dcr: true, ..Options::default() }));
        let connector = super::super::add(
            &store,
            NewConnector {
                name: "Fake".into(),
                registry_name: None,
                url: fake.mcp_url.clone(),
                icon_url: None,
                description: String::new(),
                publisher: "x".into(),
            },
        )
        .unwrap();
        let error = c
            .block_on(c.connect(ConnectorConnect {
                connector_id: connector.id.clone(),
                account_id: None,
                label: None,
                login_hint: None,
                workspaces: None,
            }))
            .unwrap_err();
        assert!(error.contains("doesn't let Crew sign in"), "{error}");
        let after = super::super::get(&store, &connector.id).unwrap().unwrap();
        assert!(after.refused.is_some() && after.accounts.is_empty(), "{after:?}");
    }
}
