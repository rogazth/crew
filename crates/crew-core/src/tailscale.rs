//! Puts Tailscale on this machine and signs in to it, once the person presses
//! it, and by itself never.
//!
//! What is installed is Tailscale's own, from its own site over HTTPS, and is
//! checked before anything opens or runs it: on a Mac, the package that
//! macOS's `pkgutil` says Tailscale signed, which macOS's installer opens and
//! asks for; on Linux, its `install.sh`, whole, run as an administrator from
//! memory. No password goes through here: the system asks for it.
//!
//! It has nothing to do with the person's phone being let in ([`crate::phone`]),
//! which has the same commands under it ([`cli`]).

pub(crate) mod cli;
mod fetch;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use crew_protocol::{PhoneAsk, TailscaleState, TailscaleStatus, TailscaleStep};

use cli::{Asking, Backend, Machine, Tailscale, Talk};
use fetch::Source;

const AGAIN: Duration = Duration::from_millis(if cfg!(test) { 30 } else { 2000 });
/// How long what the person does outside is waited for.
const PATIENCE: Duration = Duration::from_secs(if cfg!(test) { 20 } else { 30 * 60 });
/// How long an answer waits for a link, or for how it went.
const FIRST_TRY: Duration = Duration::from_secs(20);
/// How long what was just installed has to start.
const STARTS: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 30 });
const BLINK: Duration = Duration::from_millis(30);

type Listener = Box<dyn Fn(&TailscaleStatus) + Send + Sync>;

#[derive(Clone)]
pub struct Setup {
    inner: Arc<Inner>,
}

struct Inner {
    tools: Tailscale,
    from: Source,
    /// Where a Mac's package is while its installer has it.
    dir: PathBuf,
    mac: bool,
    now: Mutex<Now>,
    telling: Mutex<Telling>,
}

#[derive(Default)]
struct Now {
    /// What goes on: one that is no longer it stops.
    turn: u64,
    going: bool,
    /// The person was asked, in the system's dialog.
    asking: bool,
    said: TailscaleStatus,
}

#[derive(Default)]
struct Telling {
    listener: Option<Listener>,
    last: TailscaleStatus,
}

/// Why what went on ended before its end.
enum Stop {
    /// Cancelled, or waited for long enough: there is nothing to say of it.
    Left,
    Failed(String),
}

impl From<String> for Stop {
    fn from(problem: String) -> Self {
        Self::Failed(problem)
    }
}

type Went = Result<(), Stop>;

impl Setup {
    /// `dir`: a folder of its own, that is emptied.
    pub fn new(dir: PathBuf) -> Self {
        Self::with(Tailscale::here(), Source::here(), dir, cfg!(target_os = "macos"))
    }

    fn with(tools: Tailscale, from: Source, dir: PathBuf, mac: bool) -> Self {
        // What was left of one that ended halfway.
        let _ = std::fs::remove_dir_all(&dir);
        Self { inner: Arc::new(Inner { tools, from, dir, mac, now: Mutex::default(), telling: Mutex::default() }) }
    }

    pub fn set_listener(&self, listener: impl Fn(&TailscaleStatus) + Send + Sync + 'static) {
        self.telling().listener = Some(Box::new(listener));
    }

    /// How it is: what is going on, or what Tailscale says when nothing is.
    pub fn status(&self) -> TailscaleStatus {
        if self.now().going {
            return self.now().said.clone();
        }
        let state = self.read();
        let mut now = self.now();
        if !now.going && now.said.state != state {
            // What went wrong is of how it was.
            now.said = TailscaleStatus { state, ..TailscaleStatus::default() };
        }
        now.said.clone()
    }

    /// Installs it. The answer is that it began: the rest is told as it goes. Asked again while a Mac's installer waits, it opens again.
    pub fn install(&self) -> TailscaleStatus {
        if self.inner.tools.there() {
            return self.status();
        }
        if self.now().said.step == Some(TailscaleStep::Installer) {
            if let Err(Stop::Failed(problem)) = self.opens(&fetch::package_in(&self.inner.dir)) {
                self.now().said.problem = Some(problem);
                self.tell();
            }
            return self.now().said.clone();
        }
        self.start(TailscaleState::Missing, TailscaleStep::Downloading { percent: None }, Self::installs);
        self.now().said.clone()
    }

    /// Connects it, or gets where to sign in to it, and waits for that.
    pub fn connect(&self) -> TailscaleStatus {
        self.start(self.read(), TailscaleStep::Connecting, Self::connects);
        self.wait_past(|step| matches!(step, TailscaleStep::Connecting))
    }

    /// Lets whoever runs this daemon change Tailscale, once and for good. The person pressed it.
    pub fn allow(&self) -> TailscaleStatus {
        let (turn, ask) = {
            let mut now = self.now();
            let Some(TailscaleStep::Permission { ask, .. }) = now.said.step else { return now.said.clone() };
            if now.asking {
                return now.said.clone();
            }
            (now.asking, now.said.problem) = (true, None);
            (now.turn, ask)
        };
        self.tell();
        let allowed = self.inner.tools.allow(ask);
        {
            let mut now = self.now();
            now.asking = false;
            if now.turn == turn && now.going {
                match allowed {
                    Ok(()) => now.said.step = Some(TailscaleStep::Connecting),
                    Err(problem) => now.said.problem = Some(problem),
                }
            }
        }
        self.tell();
        self.wait_past(|step| matches!(step, TailscaleStep::Connecting))
    }

    /// Leaves what goes on. What an administrator runs by now goes on to its end: it would be left half installed.
    pub fn cancel(&self) -> TailscaleStatus {
        {
            let mut now = self.now();
            if matches!(now.said.step, Some(TailscaleStep::Installing { .. })) {
                return now.said.clone();
            }
            now.turn += 1;
            (now.going, now.said.step, now.said.problem) = (false, None, None);
        }
        self.tell();
        self.status()
    }

    /// Begins it, unless something goes on already.
    fn start(&self, state: TailscaleState, step: TailscaleStep, does: fn(&Self, u64) -> Went) {
        let turn = {
            let mut now = self.now();
            if now.going {
                return;
            }
            now.turn += 1;
            now.going = true;
            now.said = TailscaleStatus { state, step: Some(step), problem: None };
            now.turn
        };
        self.tell();
        let me = self.clone();
        let started = thread::Builder::new().name("tailscale".into()).spawn(move || me.end(turn, does(&me, turn)));
        if let Err(error) = started {
            self.end(turn, Err(Stop::Failed(error.to_string())));
        }
    }

    fn end(&self, turn: u64, went: Went) {
        let state = self.read();
        {
            let mut now = self.now();
            if now.turn != turn {
                return;
            }
            now.going = false;
            now.said = TailscaleStatus {
                state,
                step: None,
                problem: match went {
                    Err(Stop::Failed(problem)) => Some(problem),
                    _ => None,
                },
            };
        }
        self.tell();
    }

    /// Pressed once, it goes on to where to sign in.
    fn installs(&self, turn: u64) -> Went {
        if self.inner.mac {
            self.installs_on_a_mac(turn)?;
        } else {
            self.installs_on_linux(turn)?;
        }
        if self.read() != TailscaleState::SignedOut {
            return Ok(());
        }
        self.step(turn, TailscaleState::SignedOut, TailscaleStep::Connecting)?;
        self.connects(turn)
    }

    fn installs_on_linux(&self, turn: u64) -> Went {
        let tools = &self.inner.tools;
        match tools.asks() {
            PhoneAsk::Terminal => self.waits_for_the_command(turn),
            ask => {
                let script = self.inner.from.script(|| self.goes_on(turn))?;
                self.step(turn, TailscaleState::Missing, TailscaleStep::Installing { asks: ask == PhoneAsk::Dialog })?;
                let mut talk = tools.install(ask, script)?;
                let well = loop {
                    match talk.ended() {
                        Some(well) => break well,
                        None => thread::sleep(BLINK),
                    }
                };
                if !well && talk.dismissed() {
                    return Err(Stop::Left);
                }
                if !well && talk.unasked() {
                    return self.waits_for_the_command(turn);
                }
                if !well {
                    return Err(Stop::Failed(talk.last_words()));
                }
                if !tools.there() {
                    return Err(Stop::Failed("Its installer ended, and Tailscale isn’t on this computer".into()));
                }
                // Its service takes a moment to answer. Where it never does, that is what is said of it.
                self.until(turn, STARTS, || self.answers()).map(drop)
            }
        }
    }

    fn waits_for_the_command(&self, turn: u64) -> Went {
        self.step(turn, TailscaleState::Missing, TailscaleStep::Command { command: self.inner.tools.install_by_hand() })?;
        if self.until(turn, PATIENCE, || self.inner.tools.there())? {
            self.until(turn, STARTS, || self.answers())?;
        }
        Ok(())
    }

    fn installs_on_a_mac(&self, turn: u64) -> Went {
        let tools = &self.inner.tools;
        let package = self.inner.from.package(
            &self.inner.dir,
            || self.goes_on(turn),
            |percent| self.step(turn, TailscaleState::Missing, TailscaleStep::Downloading { percent: Some(percent) }).is_ok(),
        )?;
        let gone = || drop(std::fs::remove_dir_all(&self.inner.dir));
        // Cancelled by now, nothing opens it.
        self.step(turn, TailscaleState::Missing, TailscaleStep::Installer).inspect_err(|_| gone())?;
        self.opens(&package).inspect_err(|_| gone())?;
        if !self.until(turn, PATIENCE, || tools.there())? {
            return Ok(());
        }
        self.step(turn, TailscaleState::Quiet, TailscaleStep::Allowing)?;
        self.until(turn, PATIENCE, || self.answers())?;
        gone();
        Ok(())
    }

    /// Opens the package in macOS's installer, if Tailscale signed it.
    fn opens(&self, package: &Path) -> Went {
        let tools = &self.inner.tools;
        if !tools.signature(package).is_ok_and(|said| fetch::is_tailscales(&said)) {
            return Err(Stop::Failed("The download isn’t signed by Tailscale, so it wasn’t opened".into()));
        }
        Ok(tools.open(package)?)
    }

    fn connects(&self, turn: u64) -> Went {
        let tools = &self.inner.tools;
        let until = Instant::now() + PATIENCE;
        let mut upping: Option<Talk> = None;
        loop {
            if !self.goes_on(turn) || Instant::now() > until {
                return Err(Stop::Left);
            }
            let Some(machine) = tools.machine() else {
                return Err(Stop::Failed("Tailscale doesn’t answer on this computer".into()));
            };
            let state = state_of(&machine);
            match machine.backend {
                Backend::Running | Backend::Unapproved => return Ok(()),
                Backend::Starting => self.step(turn, state, TailscaleStep::Connecting)?,
                Backend::Off | Backend::SignedOut => {
                    let talk = match &mut upping {
                        Some(talk) => talk,
                        none => none.insert(tools.up()?),
                    };
                    let ended = self.hears(turn, talk);
                    match ended {
                        Some(false) if talk.denied() => {
                            let Asking { user, ask, command } = tools.permission();
                            self.step(turn, state, TailscaleStep::Permission { user, ask, command })?;
                        }
                        Some(false) => return Err(Stop::Failed(talk.words())),
                        Some(true) => {}
                        None => {
                            if let Some(url) = talk.link().or(machine.sign_in) {
                                self.step(turn, state, TailscaleStep::SignIn { url })?;
                            }
                        }
                    }
                    if ended.is_some() {
                        upping = None;
                    }
                }
            }
            self.pause(turn, AGAIN);
        }
    }

    /// Waits a little for it to end or to give a link: whether it ended, and well.
    fn hears(&self, turn: u64, talk: &mut Talk) -> Option<bool> {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            let ended = talk.ended();
            if ended.is_some() || talk.link().is_some() || Instant::now() > until || !self.goes_on(turn) {
                return ended;
            }
            thread::sleep(BLINK);
        }
    }

    fn answers(&self) -> bool {
        self.inner.tools.machine().is_some_and(|machine| machine.backend != Backend::Starting)
    }

    /// Whether it came to be in that time.
    fn until(&self, turn: u64, within: Duration, is: impl Fn() -> bool) -> Result<bool, Stop> {
        let until = Instant::now() + within;
        while !is() {
            if !self.goes_on(turn) {
                return Err(Stop::Left);
            }
            if Instant::now() > until {
                return Ok(false);
            }
            self.pause(turn, AGAIN);
        }
        Ok(true)
    }

    /// Lets that time go by, or less once it is not wanted.
    fn pause(&self, turn: u64, long: Duration) {
        let until = Instant::now() + long;
        while Instant::now() < until && self.goes_on(turn) {
            thread::sleep(BLINK.min(long));
        }
    }

    /// Waits for the step that is to pass, for the answer to have what comes of it.
    fn wait_past(&self, passing: fn(&TailscaleStep) -> bool) -> TailscaleStatus {
        let until = Instant::now() + FIRST_TRY;
        loop {
            let said = self.now().said.clone();
            if !said.step.as_ref().is_some_and(passing) || Instant::now() > until {
                return said;
            }
            thread::sleep(BLINK);
        }
    }

    fn goes_on(&self, turn: u64) -> bool {
        self.now().turn == turn
    }

    /// Goes on to that, unless it was left.
    fn step(&self, turn: u64, state: TailscaleState, step: TailscaleStep) -> Went {
        {
            let mut now = self.now();
            if now.turn != turn {
                return Err(Stop::Left);
            }
            if now.said.step.as_ref() != Some(&step) {
                now.said = TailscaleStatus { state, step: Some(step), problem: None };
            }
        }
        self.tell();
        Ok(())
    }

    fn read(&self) -> TailscaleState {
        let tools = &self.inner.tools;
        if !tools.there() {
            return TailscaleState::Missing;
        }
        tools.machine().as_ref().map_or(TailscaleState::Quiet, state_of)
    }

    fn now(&self) -> MutexGuard<'_, Now> {
        self.inner.now.lock().unwrap_or_else(|held| held.into_inner())
    }

    fn telling(&self) -> MutexGuard<'_, Telling> {
        self.inner.telling.lock().unwrap_or_else(|held| held.into_inner())
    }

    /// Tells it if it changed: one at a time, so the last told is how it is.
    fn tell(&self) {
        let mut telling = self.telling();
        let said = self.now().said.clone();
        if telling.last == said {
            return;
        }
        telling.last = said;
        if let Some(listener) = &telling.listener {
            listener(&telling.last);
        }
    }
}

fn state_of(machine: &Machine) -> TailscaleState {
    match machine.backend {
        Backend::Running => TailscaleState::On,
        Backend::Starting => TailscaleState::Quiet,
        Backend::Off => TailscaleState::Off,
        Backend::SignedOut => TailscaleState::SignedOut,
        Backend::Unapproved => TailscaleState::Unapproved,
    }
}
