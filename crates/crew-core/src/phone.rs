//! This machine on the person's phone: `tailscale serve` gives their tailnet,
//! over HTTPS, what a process of its own serves on this machine's loopback.
//! Who may in is that process's to say, by the name Tailscale puts on each
//! request; here it is only published, and taken back.
//!
//! Turned on, it is tried again every few seconds until it is there: whatever
//! it lacked (Tailscale itself, a sign-in, HTTPS on the tailnet) is given
//! outside, and nothing is to be pressed once back. What changes this machine
//! waits for the person: [`Phone::connect`] and [`Phone::allow`].
//!
//! Only a handler that leads to our own page is ever taken away, and a port
//! that opens something else is left alone: there are others.

#[cfg(test)]
mod tests;

use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use crew_protocol::{PhoneNeed, PhoneStatus};

use crate::tailscale::cli::{is_denied, Asking, Backend, Machine, Tailscale, Talk};

/// Where the page is served; `CREW_PHONE_PORT` says another.
const PAGE_PORT: u16 = 1460;
/// The ports it is published on, the first that opens nothing else: the first of all needs none in the address.
const PORTS: [u16; 3] = [443, 8443, 10443];
const AGAIN: Duration = Duration::from_millis(if cfg!(test) { 30 } else { 2500 });
/// How long what it lacks is waited for before it is off again.
const PATIENCE: Duration = Duration::from_secs(if cfg!(test) { 20 } else { 30 * 60 });
/// How long its address has to open: its first certificate takes seconds, or a minute.
const OPENS: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 3 * 60 });
/// How long an answer waits for how the first try went.
const FIRST_TRY: Duration = Duration::from_secs(20);

type Listener = Box<dyn Fn(&PhoneStatus) + Send + Sync>;

#[derive(Clone)]
pub struct Phone {
    inner: Arc<Inner>,
}

struct Inner {
    tools: Tailscale,
    page: u16,
    now: Mutex<Now>,
    listener: Mutex<Option<Listener>>,
}

#[derive(Default)]
struct Now {
    /// What it is being made to be; none once it is, and what Tailscale says is what there is.
    wanted: Option<bool>,
    /// The try that goes on: one that is no longer it stops.
    turn: u64,
    /// The person asked for Tailscale to be connected.
    connect: bool,
    /// The person was asked, in the system's dialog.
    asking: bool,
    said: PhoneStatus,
    /// What was told of it last.
    told: PhoneStatus,
    /// `serve` and `up` wait by themselves for what is done in the browser.
    serving: Option<Talk>,
    upping: Option<Talk>,
    /// Where HTTPS is turned on for the tailnet, once `serve` said it.
    https: Option<Option<String>>,
    /// Since when it is given out and its address does not open.
    opening: Option<Instant>,
}

impl Now {
    /// Stops what is going on, for another to go on in its place.
    fn stop(&mut self) -> u64 {
        self.turn += 1;
        (self.connect, self.serving, self.upping, self.https, self.opening) = (false, None, None, None, None);
        self.turn
    }

    /// Nothing goes on any more.
    fn finish(&mut self) {
        self.stop();
        self.wanted = None;
    }
}

/// How one try went.
enum Tried {
    Done,
    /// It is on its way: Tailscale is starting, or `serve` has not said anything yet.
    Soon,
    /// Nothing is in its way any more, and its address does not open yet.
    Opening,
    Needs(PhoneNeed),
    Failed(String),
}

impl Default for Phone {
    fn default() -> Self {
        Self::new()
    }
}

impl Phone {
    pub fn new() -> Self {
        let page = std::env::var("CREW_PHONE_PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(PAGE_PORT);
        Self::with(Tailscale::here(), page)
    }

    fn with(tools: Tailscale, page: u16) -> Self {
        Self { inner: Arc::new(Inner { tools, page, now: Mutex::default(), listener: Mutex::new(None) }) }
    }

    pub fn set_listener(&self, listener: impl Fn(&PhoneStatus) + Send + Sync + 'static) {
        *self.inner.listener.lock().unwrap_or_else(|held| held.into_inner()) = Some(Box::new(listener));
    }

    /// How it is: what is going on, or what Tailscale says when nothing is.
    pub fn status(&self) -> PhoneStatus {
        {
            let now = self.now();
            if now.wanted.is_some() || now.said.problem.is_some() {
                return now.said.clone();
            }
        }
        let read = self.read();
        let mut now = self.now();
        if now.wanted.is_none() {
            now.said = read;
        }
        now.said.clone()
    }

    pub fn on(&self) -> PhoneStatus {
        self.make(true, false)
    }

    pub fn off(&self) -> PhoneStatus {
        self.make(false, false)
    }

    /// Connects Tailscale, or asks where to sign in to it, and goes on from there.
    pub fn connect(&self) -> PhoneStatus {
        self.make(true, true)
    }

    /// Lets whoever runs this daemon change Tailscale, once and for good. The person pressed it.
    pub fn allow(&self) -> PhoneStatus {
        let ask = {
            let mut now = self.now();
            let Some(PhoneNeed::Permission { ask, .. }) = now.said.needs.clone() else { return now.said.clone() };
            if now.asking {
                return now.said.clone();
            }
            now.asking = true;
            ask
        };
        self.say(|said| (said.busy, said.problem) = (true, None));
        let allowed = self.inner.tools.allow(ask);
        self.now().asking = false;
        self.say(|said| match allowed {
            Ok(()) => said.needs = None,
            Err(problem) => (said.busy, said.problem) = (false, Some(problem)),
        });
        let turn = self.now().turn;
        self.wait_past(turn, |said| said.ready || said.needs.is_some() || said.problem.is_some() || !said.on)
    }

    fn make(&self, wanted: bool, connect: bool) -> PhoneStatus {
        let turn = {
            let mut now = self.now();
            let turn = now.stop();
            (now.wanted, now.connect) = (Some(wanted), connect);
            (now.said.on, now.said.ready, now.said.busy) = (wanted, false, true);
            (now.said.needs, now.said.problem) = (None, None);
            turn
        };
        self.tell();
        let phone = self.clone();
        let started = thread::Builder::new().name("phone".into()).spawn(move || phone.drive(turn, wanted));
        if let Err(error) = started {
            self.now().wanted = None;
            self.say(|said| (said.busy, said.problem) = (false, Some(error.to_string())));
        }
        self.wait_past(turn, |said| !said.busy)
    }

    /// Waits for the try to come to something, or for another to take its place.
    fn wait_past(&self, turn: u64, settled: impl Fn(&PhoneStatus) -> bool) -> PhoneStatus {
        let until = Instant::now() + FIRST_TRY;
        loop {
            {
                let now = self.now();
                if now.turn != turn || settled(&now.said) || Instant::now() > until {
                    return now.said.clone();
                }
            }
            thread::sleep(Duration::from_millis(30));
        }
    }

    /// Tries until it is as wanted, it can't be, or it waited enough.
    fn drive(&self, turn: u64, wanted: bool) {
        let until = Instant::now() + PATIENCE;
        loop {
            let tried = if wanted { self.publish(turn) } else { self.take_back() };
            // Read with no lock held: it asks Tailscale.
            let read = matches!(tried, Tried::Done).then(|| self.read());
            {
                let mut now = self.now();
                if now.turn != turn {
                    return;
                }
                let asking = now.asking;
                match tried {
                    Tried::Soon => now.said.busy = true,
                    Tried::Opening => (now.said.busy, now.said.needs, now.said.problem) = (true, None, None),
                    Tried::Needs(need) => {
                        // What went wrong with one of them is not of the next.
                        if now.said.needs.as_ref() != Some(&need) {
                            now.said.problem = None;
                        }
                        (now.said.busy, now.said.needs) = (asking, Some(need));
                    }
                    Tried::Done => {
                        now.finish();
                        now.said = read.unwrap_or_default();
                    }
                    Tried::Failed(problem) => {
                        now.finish();
                        (now.said.on, now.said.busy, now.said.needs, now.said.problem) = (!wanted, false, None, Some(problem));
                    }
                }
                if now.wanted.is_some() && Instant::now() > until {
                    now.finish();
                    now.said = PhoneStatus { on: !wanted, ..PhoneStatus::default() };
                }
            }
            self.tell();
            if self.now().wanted.is_none() {
                return;
            }
            thread::sleep(AGAIN);
        }
    }

    /// One try at giving it to the tailnet.
    fn publish(&self, turn: u64) -> Tried {
        let tools = &self.inner.tools;
        let machine = match self.connected(turn) {
            Ok(machine) => machine,
            Err(tried) => return tried,
        };
        self.say_whose(&machine);
        let served = match tools.served() {
            Ok(served) => served,
            Err(problem) => return Tried::Failed(problem),
        };
        let Some(name) = &machine.name else { return Tried::Failed("Tailscale gave this machine no name".into()) };
        if let Some(port) = served.ours(name, self.inner.page) {
            return if self.page_answers() { self.opens(turn, &machine, name, port) } else { Tried::Needs(PhoneNeed::Page) };
        }
        // Not given out while there is nothing to give.
        if !self.page_answers() {
            return Tried::Needs(PhoneNeed::Page);
        }
        let Some(port) = PORTS.into_iter().find(|port| served.taken_by(name, *port).is_none()) else {
            return Tried::Needs(PhoneNeed::Taken { by: served.taken_by(name, PORTS[0]).unwrap_or_default() });
        };
        let mut now = self.now();
        if now.turn != turn {
            return Tried::Soon;
        }
        if now.serving.is_none() {
            // It was said, and nobody has turned it on.
            if let Some(url) = now.https.clone().filter(|_| !machine.https) {
                return Tried::Needs(PhoneNeed::Https { url, admin: machine.not_admin });
            }
            match tools.serve(port, self.inner.page) {
                Ok(talk) => now.serving = Some(talk),
                Err(problem) => return Tried::Failed(problem),
            }
        }
        drop(now);
        let ended = self.hear(|now| &mut now.serving);
        let mut now = self.now();
        let Some(talk) = now.serving.as_mut() else { return Tried::Soon };
        let (link, denied) = (talk.link(), talk.denied());
        let words = talk.words();
        match ended {
            None if link.is_some() => {
                now.https = Some(link.clone());
                Tried::Needs(PhoneNeed::Https { url: link, admin: machine.not_admin })
            }
            None => Tried::Soon,
            Some(well) => {
                now.serving = None;
                drop(now);
                if denied {
                    return Tried::Needs(permission(tools));
                }
                if !well {
                    return Tried::Failed(words);
                }
                if let Some(port) = tools.served().ok().and_then(|served| served.ours(name, self.inner.page)) {
                    return self.opens(turn, &machine, name, port);
                }
                // It says where to turn it on and leaves, with nothing served.
                if link.is_none() && machine.https {
                    return Tried::Failed(words);
                }
                self.now().https = Some(link.clone());
                Tried::Needs(PhoneNeed::Https { url: link, admin: machine.not_admin })
            }
        }
    }

    /// Given out, it is there once a phone can open it: until then it would show an empty page.
    fn opens(&self, turn: u64, machine: &Machine, name: &str, port: u16) -> Tried {
        let since = {
            let mut now = self.now();
            if now.turn != turn {
                return Tried::Soon;
            }
            // It takes a while the first time, and that is said meanwhile.
            (now.said.busy, now.said.needs, now.said.problem) = (true, None, None);
            *now.opening.get_or_insert_with(Instant::now)
        };
        self.tell();
        match machine.at.and_then(|at| self.inner.tools.opens(name, at, port)) {
            Some(true) | None => Tried::Done,
            Some(false) if since.elapsed() < OPENS => Tried::Opening,
            Some(false) => Tried::Failed("Its address doesn’t open yet: Tailscale is still getting its certificate".into()),
        }
    }

    /// Tailscale on this machine, once it is connected.
    fn connected(&self, turn: u64) -> Result<Machine, Tried> {
        let tools = &self.inner.tools;
        if !tools.there() {
            return Err(Tried::Needs(PhoneNeed::Install));
        }
        let Some(machine) = tools.machine() else { return Err(Tried::Needs(PhoneNeed::Start)) };
        let need = match machine.backend {
            Backend::Running => return Ok(machine),
            Backend::Starting => return Err(Tried::Soon),
            Backend::Unapproved => return Err(Tried::Failed("An admin of the tailnet has to approve this machine".into())),
            Backend::Off => PhoneNeed::Connect,
            Backend::SignedOut => PhoneNeed::SignIn { url: machine.sign_in.clone() },
        };
        let mut now = self.now();
        if now.turn != turn || !now.connect {
            return Err(Tried::Needs(need));
        }
        if now.upping.is_none() {
            match tools.up() {
                Ok(talk) => now.upping = Some(talk),
                Err(problem) => return Err(Tried::Failed(problem)),
            }
        }
        drop(now);
        let ended = self.hear(|now| &mut now.upping);
        let mut now = self.now();
        let Some(talk) = now.upping.as_mut() else { return Err(Tried::Soon) };
        let (link, denied, words) = (talk.link(), talk.denied(), talk.words());
        if ended.is_some() {
            now.upping = None;
        }
        drop(now);
        Err(match ended {
            Some(_) if denied => Tried::Needs(permission(tools)),
            Some(false) => Tried::Failed(words),
            Some(true) => Tried::Soon,
            None => match link.or(machine.sign_in) {
                Some(url) => Tried::Needs(PhoneNeed::SignIn { url: Some(url) }),
                None => Tried::Soon,
            },
        })
    }

    /// Waits a little for a command to end or to give a link: whether it ended, and well.
    fn hear(&self, which: impl Fn(&mut Now) -> &mut Option<Talk>) -> Option<bool> {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            {
                let mut now = self.now();
                let talk = which(&mut now).as_mut()?;
                if let Some(well) = talk.ended() {
                    return Some(well);
                }
                if talk.link().is_some() || Instant::now() > until {
                    return None;
                }
            }
            thread::sleep(Duration::from_millis(30));
        }
    }

    /// One try at taking it from the tailnet: ours, on whichever port it is, and nothing else.
    fn take_back(&self) -> Tried {
        let tools = &self.inner.tools;
        if !tools.there() {
            return Tried::Done;
        }
        let Some(machine) = tools.machine() else { return Tried::Needs(PhoneNeed::Start) };
        let Some(name) = machine.name else { return Tried::Done };
        loop {
            let served = match tools.served() {
                Ok(served) => served,
                Err(problem) => return Tried::Failed(problem),
            };
            let Some(port) = served.ours(&name, self.inner.page) else { return Tried::Done };
            match tools.unserve(port) {
                Ok(()) => {}
                Err(said) if is_denied(&said) => return Tried::Needs(permission(tools)),
                Err(said) => return Tried::Failed(said),
            }
        }
    }

    /// What Tailscale says of it, with nothing going on.
    fn read(&self) -> PhoneStatus {
        let tools = &self.inner.tools;
        let Some(machine) = tools.there().then(|| tools.machine()).flatten() else { return PhoneStatus::default() };
        let mut said = PhoneStatus { account: machine.account, ..PhoneStatus::default() };
        let Some(name) = machine.name else { return said };
        let port = tools.served().ok().and_then(|served| served.ours(&name, self.inner.page));
        said.address = Some(address(&name, port.unwrap_or(PORTS[0])));
        if port.is_none() {
            return said;
        }
        said.on = true;
        said.needs = match machine.backend {
            Backend::Off => Some(PhoneNeed::Connect),
            Backend::SignedOut => Some(PhoneNeed::SignIn { url: None }),
            _ if !self.page_answers() => Some(PhoneNeed::Page),
            _ => None,
        };
        said.ready = said.needs.is_none() && machine.backend == Backend::Running;
        said
    }

    fn say_whose(&self, machine: &Machine) {
        self.say(|said| {
            said.account = machine.account.clone();
            said.address = machine.name.as_deref().map(|name| address(name, PORTS[0]));
        });
    }

    /// Whether something serves the page on this machine.
    fn page_answers(&self) -> bool {
        let at = SocketAddr::from((Ipv4Addr::LOCALHOST, self.inner.page));
        TcpStream::connect_timeout(&at, Duration::from_millis(500)).is_ok()
    }

    fn now(&self) -> MutexGuard<'_, Now> {
        self.inner.now.lock().unwrap_or_else(|held| held.into_inner())
    }

    /// Changes what is said, and tells it if it did.
    fn say(&self, change: impl FnOnce(&mut PhoneStatus)) {
        let mut now = self.now();
        change(&mut now.said);
        drop(now);
        self.tell();
    }

    fn tell(&self) {
        let said = {
            let mut now = self.now();
            if now.told == now.said {
                return;
            }
            now.told = now.said.clone();
            now.said.clone()
        };
        if let Some(listener) = self.inner.listener.lock().unwrap_or_else(|held| held.into_inner()).as_ref() {
            listener(&said);
        }
    }
}

fn permission(tools: &Tailscale) -> PhoneNeed {
    let Asking { user, ask, command } = tools.permission();
    PhoneNeed::Permission { user, ask, command }
}

/// `https://name`, with its port where a browser needs it said.
fn address(name: &str, port: u16) -> String {
    if port == PORTS[0] {
        format!("https://{name}")
    } else {
        format!("https://{name}:{port}")
    }
}
