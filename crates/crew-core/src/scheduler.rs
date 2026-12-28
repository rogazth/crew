//! Standing orders fire here.
//!
//! A routine that only runs while a window is open is not a standing order, so
//! the timer lives in the daemon: one timer for the earliest due routine, and
//! a tick that wakes every routine whose time has passed. A run happens in a
//! conversation of its own (`session::create_run`): the bot, with its job, its
//! last reports and its notes, and nothing of its chat with the user. What it
//! says goes to that chat as one more message, and nothing else of the run is
//! seen there.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use crew_protocol::TurnStart;

use crew_protocol::{BlockRole, HarnessEvent};

use crate::routine::{self, wake_prompt, Routine, RoutineRun, RunStatus, RunTrigger, ScheduledRoutine};
use crate::schedule::{next_run, parse_schedule, Schedule};
use crate::session::{self, Session};
use crate::store::{now_millis, Store};
use crate::turns::TurnHost;

/// The bounds on one sleep; see `wait_for`.
const MAX_WAIT_MS: i64 = 60_000;
const MIN_WAIT_MS: i64 = 1_000;
/// How often the tail of a fire looks at the bot it woke.
const SETTLE_POLL: Duration = Duration::from_millis(100);
/// …backing off to this, so a turn waiting on the user costs a read every few seconds.
const SETTLE_MAX: Duration = Duration::from_secs(5);
/// How long a once routine that found its bot busy waits before trying again.
const ONCE_RETRY_MS: i64 = 60_000;
/// The longest one run may go: long enough for a night's work. A run that
/// hangs would otherwise hold its routine for good: every beat after it finds
/// it still going and skips.
const RUN_LIMIT: Duration = Duration::from_secs(6 * 60 * 60);
/// How long a run stopped at `RUN_LIMIT` gets to wind down before it is let go.
const STOP_GRACE: Duration = Duration::from_secs(15);

/// How the turn a run woke ended, as `await_turn` saw it.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Ended {
    /// It ended by itself: well, or not.
    Done(bool),
    /// It went past `RUN_LIMIT` and was stopped.
    OverTime,
}

/// A fire is the one thing that changes a routine without a client asking, so
/// it is the one thing the routines screen cannot learn any other way.
pub trait RoutineEvents: Send + Sync {
    fn routines_changed(&self);
}

/// How long to sleep before the next tick.
///
/// Nothing due still arms: a minute's heartbeat is what makes a lost write or a
/// failed read heal itself instead of stopping the clock. And the floor is what
/// keeps a timer that fires nothing from becoming a spin — whatever disagreement
/// arms it, it costs one read a second rather than a core.
fn wait_for(due: Option<i64>, now: i64) -> i64 {
    due.map(|at| at - now).unwrap_or(MAX_WAIT_MS).clamp(MIN_WAIT_MS, MAX_WAIT_MS)
}

#[derive(Clone)]
pub struct Scheduler {
    store: Store,
    turns: TurnHost,
    runtime: Arc<Mutex<Option<tokio::runtime::Handle>>>,
    events: Arc<Mutex<Option<Arc<dyn RoutineEvents>>>>,
    /// One tick at a time: two that overlap read the same due rows and fire
    /// the same routine twice.
    ticking: Arc<Mutex<()>>,
    /// Bumped on every arm: a timer that wakes with a stale one was replaced.
    generation: Arc<AtomicU64>,
    stopped: Arc<AtomicBool>,
    /// `RUN_LIMIT`, shorter in tests.
    run_limit: Duration,
    /// Runs the last daemon left going were just ended: the clients hear of it
    /// once there is someone to tell.
    ended_at_boot: Arc<AtomicBool>,
}

impl Scheduler {
    pub fn new(store: Store, turns: TurnHost) -> Self {
        // A run the last daemon was in the middle of has no one left to publish it.
        let ended = routine::fail_unfinished(&store, "Crew stopped while it ran.").unwrap_or(0);
        Self {
            store,
            turns,
            runtime: Arc::new(Mutex::new(None)),
            events: Arc::new(Mutex::new(None)),
            ticking: Arc::new(Mutex::new(())),
            generation: Arc::new(AtomicU64::new(0)),
            stopped: Arc::new(AtomicBool::new(false)),
            run_limit: RUN_LIMIT,
            ended_at_boot: Arc::new(AtomicBool::new(ended > 0)),
        }
    }

    pub fn set_runtime(&self, handle: tokio::runtime::Handle) {
        *self.runtime.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
    }

    pub fn set_events(&self, events: Arc<dyn RoutineEvents>) {
        *self.events.lock().unwrap_or_else(|e| e.into_inner()) = Some(events);
        if self.ended_at_boot.swap(false, Ordering::Relaxed) {
            self.changed();
        }
    }

    /// Re-read the routines and point the timer at the earliest one. Called at
    /// boot, after every tick, and whenever a routine is written.
    pub fn arm(&self) {
        if self.stopped.load(Ordering::Relaxed) {
            return;
        }
        let generation = self.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let due = self.due_at();
        let wait = wait_for(due, now_millis()) as u64;
        let scheduler = self.clone();
        self.after(Duration::from_millis(wait), move || scheduler.tick(generation));
    }

    /// The earliest time a tick would act on: a routine's, or a session's that wakes by itself.
    ///
    /// Only the rows a tick would actually fire. A disabled row that still
    /// carries a time would otherwise arm a timer that fires nothing, and the
    /// next arm would find the same row, at once, forever.
    fn due_at(&self) -> Option<i64> {
        routine::list(&self.store)
            .unwrap_or_default()
            .iter()
            .filter(|row| row.routine.enabled)
            .filter_map(|row| row.routine.next_run_at)
            .chain(crate::wakes::next(&self.store))
            .min()
    }

    /// The daemon is going away; timers still asleep do nothing when they wake.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
    }

    /// The user deletes a routine: it is gone, and so is any run of it still
    /// going. The run is stopped, not left to finish: its report would land in
    /// the bot's chat for a routine the user had just told to stop.
    pub fn delete(&self, routine_id: String) -> Result<(), String> {
        let going = {
            // The same door a fire goes through, so a fire that has written its
            // run but not yet started its turn finishes first and is stopped too.
            let _one_at_a_time = self.ticking.lock().unwrap_or_else(|e| e.into_inner());
            let going = routine::running(&self.store, &routine_id)?;
            routine::delete(&self.store, routine_id.clone())?;
            going
        };
        for run in going {
            let conversation = format!("{}{}", session::RUN_PREFIX, run);
            let _ = self.turns.stop(&conversation);
            self.turns.end_run(&conversation);
            tracing::info!(routine_id = %routine_id, "routine.run_stopped_by_delete");
        }
        self.arm();
        Ok(())
    }

    /// "Run now" on the routines screen, down the same path a due one takes.
    pub fn run_now(&self, routine_id: String) -> Result<(), String> {
        if self.stopped.load(Ordering::Relaxed) {
            return Err("The daemon is shutting down.".into());
        }
        let row = routine::scheduled(&self.store, routine_id.clone())?.ok_or_else(|| format!("No routine {routine_id}"))?;
        {
            // The same door a sweep goes through. Without it, Run now and a
            // tick that came due at the same moment both read a row nobody has
            // written yet and the bot is woken twice for one routine.
            let _one_at_a_time = self.ticking.lock().unwrap_or_else(|e| e.into_inner());
            self.fire(row, RunTrigger::Manual);
        }
        self.arm();
        Ok(())
    }

    fn tick(&self, generation: u64) {
        if self.stopped.load(Ordering::Relaxed) || self.generation.load(Ordering::Relaxed) != generation {
            return;
        }
        // Before the sweep, not after it: a fire that never returns would
        // otherwise stop the clock for good, and the heartbeat that would have
        // healed it is armed by the tick that never finished.
        self.arm();
        {
            // One sweep at a time. A second tick that arrives mid-sweep would
            // read the same rows, still due, and fire them again; it has
            // already armed the next timer, so it can simply leave.
            let Ok(_one_at_a_time) = self.ticking.try_lock() else {
                return;
            };
            let now = now_millis();
            for row in routine::list(&self.store).unwrap_or_default() {
                if row.routine.enabled && row.routine.next_run_at.is_some_and(|at| at <= now) {
                    self.fire(row, RunTrigger::Schedule);
                }
            }
            self.turns.wake_due(now);
            self.turns.watch_usage();
        }
        self.arm();
    }

    fn fire(&self, row: ScheduledRoutine, trigger: RunTrigger) {
        // The row as it is now, not as the sweep read it. Firing the routine
        // ahead of this one takes as long as a process spawn, and a save or a
        // delete in that window is the user's word — more recent than ours,
        // and about to be written over by the schedule this fire computes.
        let Ok(Some(row)) = routine::scheduled(&self.store, row.routine.id.clone()) else {
            return;
        };
        if trigger == RunTrigger::Schedule && !row.routine.enabled {
            return;
        }
        let started = now_millis();
        // An unreadable schedule reads as the app's default rather than as no
        // schedule at all, so a fired routine always gets a next time.
        let schedule = parse_schedule(&row.routine.schedule).unwrap_or(Schedule::Daily { hour: 9, minute: 0, days: Vec::new() });
        let next = if row.routine.enabled { next_run(&schedule, started) } else { None };
        // Whether this routine's own last run is still going. The bot's chat being busy is no reason to
        // wait: a run has a conversation of its own.
        let busy = self.is_running(&row.routine);
        let once = trigger == RunTrigger::Schedule && matches!(schedule, Schedule::Once { .. });
        // A recurring routine that finds its bot busy skips a beat; a once
        // routine has no next beat, so it waits for the bot instead, a
        // minute at a time, without a line in the history for each try.
        if once && busy {
            let _ = routine::reschedule(&self.store, &row.routine.id, started + ONCE_RETRY_MS);
            tracing::info!(routine_id = %row.routine.id, session_id = %row.session.id, "routine.deferred");
            self.changed();
            return;
        }
        let run = RoutineRun {
            id: uuid::Uuid::new_v4().to_string(),
            started_at: started,
            finished_at: if busy { Some(started) } else { None },
            status: if busy { RunStatus::Skipped } else { RunStatus::Running },
            trigger,
            error: None,
        };
        // The clock moves either way — a routine left past due fires again on
        // the next tick, and the next — but "last run" is for runs that ran.
        let moved = routine::record_run(&self.store, &row.routine.id, if busy { None } else { Some(started) }, next, &run);
        // A once routine that ran has had its time: it is switched off rather
        // than deleted, so its run stays in the history and Run now still
        // works. Run now ahead of its time leaves it armed.
        let moved = match moved {
            Ok(()) if once => routine::disable(&self.store, &row.routine.id),
            other => other,
        };
        self.changed();
        // The routine and where it went; its name and prompt are the user's.
        tracing::info!(
            routine_id = %row.routine.id,
            session_id = %row.session.id,
            trigger = ?trigger,
            result = if busy { "skipped_busy" } else if moved.is_err() { "history_unwritten" } else { "started" },
            "routine.fired"
        );
        // Without a written next_run_at nothing bounds a re-fire, so a history
        // we could not write is a turn we do not start.
        if moved.is_err() || busy {
            return;
        }
        // The run's own conversation: the bot's, on its provider, with nothing of its chat.
        let owner = match session::get(&self.store, row.session.id.clone()) {
            Ok(Some(owner)) => owner,
            _ => {
                self.finish(&row.routine.id, &run, RunStatus::Error, Some("The bot is gone.".into()));
                return;
            }
        };
        let conversation = match session::create_run(&self.store, &owner, &run.id, &row.routine.id) {
            Ok(conversation) => conversation,
            Err(error) => {
                self.finish(&row.routine.id, &run, RunStatus::Error, Some(error));
                return;
            }
        };
        let text = wake_prompt(
            &row.routine.name,
            &schedule,
            trigger,
            &row.routine.prompt,
            self.creator_name(&row.routine, &row.session).as_deref(),
            &routine::memory_of(&self.store, &row.routine.id),
        );
        let started_turn = self.turns.start(TurnStart {
            session_id: conversation.id.clone(),
            cwd: session::cwd(&self.store, &conversation).unwrap_or_else(|_| row.cwd.clone()),
            text,
            files: None,
            mentions: None,
            hidden: Some(true),
            from_bot: None,
            sent_at: None,
            nonce: None,
            letter_id: None,
            mode: None,
            command: None,
            skills: None,
        });
        if let Err(error) = started_turn {
            self.turns.end_run(&conversation.id);
            self.finish(&row.routine.id, &run, RunStatus::Error, Some(error));
            return;
        }
        // The run is over when its conversation is, so the history keeps saying
        // "running" while the turn it woke is still going.
        let scheduler = self.clone();
        thread::spawn(move || {
            if let Some(ended) = scheduler.await_turn(&conversation.id) {
                scheduler.conclude(&row, &run, &conversation.id, ended);
            }
        });
    }

    /// Whether a run of this routine is still going: one that says so and whose conversation is still
    /// there and not the one a run stopped at its limit left to read. A store that cannot say counts as going, so nothing is started on a guess.
    fn is_running(&self, routine: &Routine) -> bool {
        let Ok(Some(row)) = routine::scheduled(&self.store, routine.id.clone()) else {
            return true;
        };
        routine::parse_runs(&row.routine.runs_json).iter().filter(|run| run.status == RunStatus::Running).any(|run| {
            let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
            match session::get(&self.store, conversation.clone()) {
                Ok(found) => found.is_some() && !session::is_kept_run(&self.store, &conversation),
                Err(_) => true,
            }
        })
    }

    /// The end of a run: what it said goes to the bot's chat, and its conversation goes. One stopped at its
    /// limit says the last it had said, with that it was stopped, and leaves its conversation: hours of work
    /// may be in it and nowhere else.
    /// A routine deleted while it ran publishes nothing and has no history to write.
    fn conclude(&self, row: &ScheduledRoutine, run: &RoutineRun, conversation: &str, ended: Ended) {
        if matches!(routine::scheduled(&self.store, row.routine.id.clone()), Ok(None)) {
            self.turns.end_run(conversation);
            tracing::info!(routine_id = %row.routine.id, "routine.run_dropped_deleted");
            return;
        }
        let ok = ended == Ended::Done(true);
        let (reply, failure) = self.turns.transcripts().read(conversation, |blocks| {
            let start = blocks.iter().rposition(|block| block.role == BlockRole::User).map_or(0, |at| at + 1);
            let turn = &blocks[start..];
            let reply = turn
                .iter()
                .rev()
                .find(|block| block.role == BlockRole::Assistant && block.hidden != Some(true) && !block.text.trim().is_empty())
                .map(|block| block.text.clone());
            let failure = turn
                .iter()
                .rev()
                .find(|block| block.role == BlockRole::System && block.kind == Some(crew_protocol::NoteKind::Error))
                .map(|block| block.text.clone());
            (reply, failure)
        });
        let over_time = ended == Ended::OverTime;
        // A bot with nothing to say answers the quiet marker, and a run that failed has nothing to publish.
        if let Some(reply) = reply.filter(|reply| (ok || over_time) && !crate::blocks::is_no_reply(reply)) {
            let reply = match over_time {
                true => format!("{reply}\n\nStopped before finishing: it ran longer than {}.", spoken(self.run_limit)),
                false => reply,
            };
            self.publish(row, run, &reply);
        }
        match over_time {
            true => self.turns.keep_run(conversation),
            false => self.turns.end_run(conversation),
        }
        let error = match ended {
            Ended::Done(true) => None,
            Ended::Done(false) => Some(failure.unwrap_or_else(|| "The run did not finish.".into())),
            Ended::OverTime => Some(format!("It ran longer than {} and was stopped.", spoken(self.run_limit))),
        };
        self.finish(&row.routine.id, run, if ok { RunStatus::Ok } else { RunStatus::Error }, error);
    }

    /// What a run said, in the bot's chat as one more message of its own: the user can answer it, and the
    /// bot finds it in its history. No row says it was a routine. It is unread and announced as any
    /// message of the bot's is, and kept for the routine's next runs.
    fn publish(&self, row: &ScheduledRoutine, run: &RoutineRun, reply: &str) {
        let bot = &row.session.id;
        let transcripts = self.turns.transcripts();
        transcripts.apply(bot, HarnessEvent::MessageSent { text: reply.to_string(), choices: None, files: None });
        // A chat that is busy sets its own mark when its turn ends; one that is quiet has no turn to.
        if matches!(session::get(&self.store, bot.clone()), Ok(Some(live)) if live.status == "idle") {
            transcripts.set_status(bot, "done", None);
            transcripts.flush(bot);
        }
        if let Err(error) = routine::add_report(&self.store, &row.routine, &run.id, reply, now_millis()) {
            tracing::warn!(routine_id = %row.routine.id, error = %crate::trace::error_text(&error), "routine.report_unsaved");
        }
    }

    /// How the turn ended, or None when the daemon went away first: a run
    /// whose end nobody saw stays "running" rather than claiming it failed.
    /// One still going at `run_limit` is stopped.
    ///
    /// The poll backs off: the first seconds are worth 100 ms, an hour is not.
    fn await_turn(&self, session_id: &str) -> Option<Ended> {
        let mut wait = SETTLE_POLL;
        let began = std::time::Instant::now();
        let mut stopping: Option<std::time::Instant> = None;
        loop {
            thread::sleep(wait);
            wait = (wait * 2).min(SETTLE_MAX);
            if self.stopped.load(Ordering::Relaxed) {
                return None;
            }
            // A read that failed says nothing about the turn. A row that is
            // gone says everything: the bot was deleted, and the turn with
            // it. Only the failure is worth waiting through.
            let live = match session::get(&self.store, session_id.to_string()) {
                Ok(Some(live)) => live,
                Ok(None) => return Some(if stopping.is_some() { Ended::OverTime } else { Ended::Done(false) }),
                Err(_) => continue,
            };
            let going = live.status == "working" || live.status == "needs-input";
            match stopping {
                Some(_) if !going => return Some(Ended::OverTime),
                // Stopped, and still not quiet: it is let go as it is.
                Some(at) if at.elapsed() >= STOP_GRACE => return Some(Ended::OverTime),
                Some(_) => {
                    wait = SETTLE_POLL;
                    continue;
                }
                None => {}
            }
            if !going {
                return Some(Ended::Done(live.status != "error"));
            }
            if began.elapsed() >= self.run_limit {
                tracing::warn!(session_id, limit_s = self.run_limit.as_secs(), "routine.run_over_time");
                let _ = self.turns.stop(session_id);
                stopping = Some(std::time::Instant::now());
                wait = SETTLE_POLL;
                continue;
            }
            if live.status == "needs-input" {
                self.decline_asks(session_id);
            }
        }
    }

    /// Nobody reads a run's conversation, so a card it raises would wait for ever: an approval is denied and
    /// a question dismissed, and the run goes on and says in its message what it could not do.
    fn decline_asks(&self, run_id: &str) {
        let pending = self.turns.transcripts().read(run_id, |blocks| {
            let approvals: Vec<u64> = blocks
                .iter()
                .filter_map(|block| block.approval.as_ref().filter(|approval| approval.decided.is_none()))
                .map(|approval| approval.request_id)
                .collect();
            let questions: Vec<u64> = blocks
                .iter()
                .filter_map(|block| {
                    block.question.as_ref().filter(|question| question.answers.is_none() && question.dismissed != Some(true))
                })
                .map(|question| question.request_id)
                .collect();
            (approvals, questions)
        });
        for id in pending.0 {
            let _ = self.turns.respond(run_id, id, crew_protocol::ApprovalDecision::Deny);
        }
        for id in pending.1 {
            let _ = self.turns.answer(run_id, id, None);
        }
    }

    /// The end of a run, and only that. The schedule this fire computed is
    /// already written; a turn can outlast the row that started it, and the
    /// one the user saved in between is the one that stands.
    fn finish(&self, routine_id: &str, run: &RoutineRun, status: RunStatus, error: Option<String>) {
        let done = RoutineRun { finished_at: Some(now_millis()), status, error, ..run.clone() };
        tracing::info!(routine_id, status = ?status, duration_ms = done.finished_at.map(|at| at - run.started_at), "routine.finished");
        let _ = routine::finish_run(&self.store, routine_id, &done);
        self.changed();
    }

    /// The history moved, and no client asked for it.
    fn changed(&self) {
        let events = self.events.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(events) = events {
            events.routines_changed();
        }
    }

    /// None when the user or the bot itself wrote the routine.
    fn creator_name(&self, routine: &Routine, session: &Session) -> Option<String> {
        let by = routine.created_by.as_deref().filter(|id| !id.is_empty() && *id != session.id)?;
        Some(
            session::get(&self.store, by.to_string())
                .ok()
                .flatten()
                .map(|creator| creator.name)
                .unwrap_or_else(|| "another bot".into()),
        )
    }

    fn after(&self, wait: Duration, work: impl FnOnce() + Send + 'static) {
        let handle = self.runtime.lock().unwrap_or_else(|e| e.into_inner()).clone();
        match handle {
            Some(handle) => {
                handle.spawn(async move {
                    tokio::time::sleep(wait).await;
                    // A tick reads the database and starts turns; it has no
                    // business on an async worker.
                    tokio::task::spawn_blocking(work);
                });
            }
            None => {
                thread::spawn(move || {
                    thread::sleep(wait);
                    work();
                });
            }
        }
    }
}

/// A run limit in words: "an hour", "2 hours", "45 minutes".
fn spoken(limit: Duration) -> String {
    match limit.as_secs() {
        3600 => "an hour".into(),
        s if s % 3600 == 0 => format!("{} hours", s / 3600),
        60 => "a minute".into(),
        s if s % 60 == 0 => format!("{} minutes", s / 60),
        1 => "a second".into(),
        s => format!("{s} seconds"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routine::{RoutineRun, MAX_RUNS};
    use crew_protocol::BlockRole;

    /// opencode's server: a turn answers at once, enough for it to end, which
    /// is when a run stops being "running".
    fn fake_opencode(dir: &std::path::Path) -> String {
        crate::turns::fake_opencode_server(dir).0
    }

    /// The daemon wires the agent process's stdout back into the turn host; a
    /// test that spawns a real process has to do the same or nothing ever ends.
    struct Fanout(TurnHost);

    impl crate::agent::AgentEvents for Fanout {
        fn lines(&self, event: &str, session_id: &str, lines: Vec<String>) {
            self.0.on_agent_lines(event, session_id, lines);
        }
        fn exit(&self, session_id: &str, code: Option<i32>, _pid: u32) {
            self.0.on_agent_exit(session_id, code);
        }
    }

    struct World {
        scheduler: Scheduler,
        host: TurnHost,
        workspace: String,
        dir: std::path::PathBuf,
    }

    fn world() -> World {
        crate::trace::capture::install();
        let host = TurnHost::test_new();
        host.test_agents().set_events(Arc::new(Fanout(host.clone())));
        let dir = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).expect("dir");
        host.override_binary("opencode", fake_opencode(&dir));
        let workspace =
            crate::workspace::create(host.test_store(), "w".into(), dir.to_string_lossy().into_owned()).expect("workspace").id;
        let scheduler = Scheduler::new(host.test_store().clone(), host.clone());
        World { scheduler, host, workspace, dir }
    }

    impl World {
        fn store(&self) -> &Store {
            self.host.test_store()
        }

        fn bot(&self, name: &str) -> Session {
            session::create(
                self.store(),
                self.workspace.clone(),
                "bot".into(),
                name.into(),
                "opencode".into(),
                "m".into(),
                "".into(),
                "full".into(),
            )
            .expect("bot")
        }

        fn routine(&self, bot: &Session, name: &str, due: Option<i64>) -> Routine {
            routine::upsert(
                self.store(),
                None,
                bot.id.clone(),
                name.into(),
                true,
                "check the board".into(),
                Schedule::Interval { minutes: 30 }.to_json(),
                due,
                None,
            )
            .expect("routine")
        }

        /// The tick the armed timer would run, without waiting for the clock.
        fn tick(&self) {
            self.scheduler.tick(self.scheduler.generation.load(Ordering::Relaxed));
        }

        fn blocks(&self, session_id: &str) -> Vec<crew_protocol::Block> {
            self.host.transcripts().window(session_id, Some(500), None).blocks
        }

        /// A history from before this test, written the way the column holds it.
        fn seed_runs(&self, routine_id: &str, runs: &[RoutineRun]) {
            self.store()
                .with(|conn| {
                    conn.execute(
                        "UPDATE routines SET runs_json = ?2 WHERE id = ?1",
                        rusqlite::params![routine_id, routine::runs_json(runs)],
                    )
                })
                .expect("seed");
        }

        fn runs(&self, routine_id: &str) -> Vec<RoutineRun> {
            let row = routine::scheduled(self.store(), routine_id.to_string()).expect("scheduled").expect("routine");
            routine::parse_runs(&row.routine.runs_json)
        }

        fn reload(&self, routine_id: &str) -> Routine {
            routine::scheduled(self.store(), routine_id.to_string()).expect("scheduled").expect("routine").routine
        }

        /// A run of the routine that is still going: its line says so and its conversation is there.
        fn going(&self, bot: &Session, routine: &Routine) {
            let run = RoutineRun {
                id: "going".into(),
                started_at: now_millis(),
                finished_at: None,
                status: RunStatus::Running,
                trigger: RunTrigger::Schedule,
                error: None,
            };
            self.seed_runs(&routine.id, &[run]);
            session::create_run(self.store(), bot, "going", &routine.id).expect("the run's conversation");
        }

        /// What the bot's chat holds that is the bot's own words.
        fn said(&self, session_id: &str) -> Vec<String> {
            self.blocks(session_id)
                .into_iter()
                .filter(|block| block.role == BlockRole::Assistant && block.sent == Some(true))
                .map(|block| block.text)
                .collect()
        }

        /// The turns the provider was handed, as the fake server logged them: its persona and its message.
        fn launches(&self) -> Vec<serde_json::Value> {
            std::fs::read_to_string(self.dir.join("launches.jsonl"))
                .unwrap_or_default()
                .lines()
                .filter_map(|line| serde_json::from_str(line).ok())
                .collect()
        }

        /// The tail of a fire runs on its own thread; wait for it to land.
        fn settled_run(&self, routine_id: &str) -> RoutineRun {
            for _ in 0..200 {
                let runs = self.runs(routine_id);
                if let Some(run) = runs.first() {
                    if run.status != RunStatus::Running {
                        return run.clone();
                    }
                }
                thread::sleep(Duration::from_millis(30));
            }
            panic!("the run never finished");
        }
    }

    /// The routine's message as the provider read it, in the run's conversation.
    fn wake_text(world: &World, _bot: &str) -> String {
        for _ in 0..100 {
            if let Some(found) =
                world.launches().iter().filter_map(|launch| launch["prompt"].as_str()).find(|text| text.starts_with("<routine"))
            {
                return found.to_string();
            }
            thread::sleep(Duration::from_millis(30));
        }
        String::new()
    }

    /// A run is a conversation of its own: the bot's chat is not touched by the wake-up, and gets no row
    /// that says a routine ran. The provider is handed the bot's prompt for a run and the routine's job.
    #[test]
    fn a_due_routine_runs_in_a_conversation_of_its_own() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));

        world.tick();
        world.settled_run(&routine.id);

        let launches = world.launches();
        assert_eq!(launches.len(), 1, "{launches:?}");
        let woke = launches[0]["prompt"].as_str().unwrap();
        assert!(woke.starts_with("<routine name=\"Standup\">\nIt is due (every 30 minutes)"), "{woke}");
        assert!(woke.contains("check the board"), "{woke}");
        let persona = launches[0]["system"].as_str().unwrap();
        assert!(persona.contains("<routine_run>") && persona.contains("You are Coder"), "{persona}");
        assert!(!persona.contains("<history>"), "{persona}");
        // Nothing of the run is in the bot's chat but what it said: no hidden turn, no note.
        let blocks = world.blocks(&coder.id);
        assert!(blocks.iter().all(|block| block.role == BlockRole::Assistant), "{blocks:?}");
        // And its conversation is gone with it.
        assert!(session::get(world.store(), format!("{}{}", session::RUN_PREFIX, world.runs(&routine.id)[0].id))
            .unwrap()
            .is_none());
    }

    /// What the run said is in the bot's chat as a message of its own, unread; the chat's own session is
    /// the one it was, and it holds no conversation of the run's.
    #[test]
    fn what_a_run_says_lands_in_the_chat_and_leaves_the_chat_unread() {
        let world = world();
        let coder = world.bot("Coder");
        session::set_provider_session(world.store(), coder.id.clone(), "main-conversation".into()).expect("bind");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));

        world.tick();
        world.settled_run(&routine.id);

        let said = world.said(&coder.id);
        assert_eq!(said.len(), 1, "{:?}", world.blocks(&coder.id));
        assert!(said[0].starts_with("report: "), "{said:?}");
        let live = session::get(world.store(), coder.id.clone()).unwrap().unwrap();
        assert_eq!(live.status, "done", "an unread message is how a chat says news");
        assert_eq!(live.provider_session_id.as_deref(), Some("main-conversation"), "a run took the chat's own conversation");
        let kept = routine::last_reports(world.store(), &routine.id, 5).unwrap();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].text, said[0]);
    }

    /// A routine with nothing to say answers the quiet marker, and the chat gets nothing: not a message, not
    /// an unread mark, not a report for the next run.
    #[test]
    fn a_run_that_answers_no_reply_posts_nothing() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            true,
            "ROUTINE-QUIET".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 1_000),
            None,
        )
        .expect("routine");

        world.tick();
        let run = world.settled_run(&routine.id);

        assert_eq!(run.status, RunStatus::Ok);
        assert!(world.blocks(&coder.id).is_empty(), "{:?}", world.blocks(&coder.id));
        assert_eq!(session::get(world.store(), coder.id.clone()).unwrap().unwrap().status, "idle");
        assert!(routine::last_reports(world.store(), &routine.id, 5).unwrap().is_empty());
    }

    /// The next run reads what the last ones said, and the notes it kept, and its provider is handed a
    /// session of its own each time.
    #[test]
    fn the_next_run_reads_the_last_reports_and_the_notes() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        routine::set_notes(world.store(), &routine.id, "seen up to id 42").unwrap();

        world.tick();
        world.settled_run(&routine.id);
        world.scheduler.run_now(routine.id.clone()).expect("run now");
        for _ in 0..200 {
            if world.runs(&routine.id).iter().filter(|run| run.status == RunStatus::Ok).count() == 2 {
                break;
            }
            thread::sleep(Duration::from_millis(30));
        }

        let launches = world.launches();
        assert_eq!(launches.len(), 2, "{launches:?}");
        let first = launches[0]["prompt"].as_str().unwrap();
        assert!(!first.contains("<earlier_report"), "{first}");
        assert!(first.contains("<notes>\nseen up to id 42\n</notes>"), "{first}");
        let second = launches[1]["prompt"].as_str().unwrap();
        assert!(second.contains("<earlier_report at=") && second.contains("report: Carry it out now."), "{second}");
        assert!(second.contains("Do not tell them again what one already said"), "{second}");
        assert_ne!(launches[0]["session"], launches[1]["session"], "the second run carried the first's conversation");
    }

    /// Nobody reads a run's conversation, so an approval it raises is declined at once: the run goes on
    /// and says what it could not do, instead of waiting for ever for a card no one sees.
    #[test]
    fn an_approval_a_run_raises_is_declined_and_the_run_goes_on() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            true,
            "ROUTINE-ASK".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 1_000),
            None,
        )
        .expect("routine");

        world.tick();
        let run = world.settled_run(&routine.id);

        assert_eq!(run.status, RunStatus::Ok, "{run:?}");
        let said = world.said(&coder.id);
        assert!(said.len() == 1 && said[0].contains("decision: reject"), "{said:?}");
    }

    /// A run that fails leaves why on its line, says nothing in the chat, and its conversation goes.
    #[test]
    fn a_run_that_fails_says_why_on_its_line_and_nothing_in_the_chat() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", None);
        world.going(&coder, &routine);
        let run = world.runs(&routine.id).remove(0);
        let row = routine::scheduled(world.store(), routine.id.clone()).unwrap().unwrap();
        let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
        world.host.transcripts().apply(&conversation, HarnessEvent::SessionError { message: "boom".into(), kind: None });

        world.scheduler.conclude(&row, &run, &conversation, Ended::Done(false));

        let after = world.runs(&routine.id).remove(0);
        assert_eq!((after.status, after.error.as_deref()), (RunStatus::Error, Some("boom")));
        assert!(world.blocks(&coder.id).is_empty());
        assert!(session::get(world.store(), conversation).unwrap().is_none());
    }

    fn sleepy(world: &World, bot: &Session, seconds: u32) -> Routine {
        routine::upsert(
            world.store(),
            None,
            bot.id.clone(),
            "Standup".into(),
            true,
            format!("SLEEP {seconds}"),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 1_000),
            None,
        )
        .expect("routine")
    }

    /// Waits for the run of `routine` to have its conversation and its turn going.
    fn under_way(world: &World, routine: &Routine) -> String {
        for _ in 0..200 {
            if let Some(run) = world.runs(&routine.id).first().filter(|run| run.status == RunStatus::Running) {
                let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
                if matches!(session::get(world.store(), conversation.clone()), Ok(Some(live)) if live.status == "working") {
                    return conversation;
                }
            }
            thread::sleep(Duration::from_millis(30));
        }
        panic!("the run never got going");
    }

    /// Deleting a routine while it runs stops the run: its conversation goes at
    /// once, and what it would have said never reaches the bot's chat.
    #[test]
    fn a_routine_deleted_while_it_runs_is_stopped_and_posts_nothing() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = sleepy(&world, &coder, 2);
        world.tick();
        let conversation = under_way(&world, &routine);

        world.scheduler.delete(routine.id.clone()).expect("delete");

        assert!(routine::scheduled(world.store(), routine.id.clone()).unwrap().is_none());
        assert!(session::get(world.store(), conversation).unwrap().is_none(), "the run's conversation outlived its routine");
        // Past the time the run would have taken: still nothing in the chat.
        thread::sleep(Duration::from_secs(4));
        assert!(world.said(&coder.id).is_empty(), "{:?}", world.blocks(&coder.id));
        assert!(routine::last_reports(world.store(), &routine.id, 5).unwrap().is_empty());
    }

    /// A run whose turn ended after its routine was deleted (by a bot's tool,
    /// say) publishes nothing.
    #[test]
    fn a_run_that_ends_after_its_routine_is_gone_publishes_nothing() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", None);
        world.going(&coder, &routine);
        let run = world.runs(&routine.id).remove(0);
        let row = routine::scheduled(world.store(), routine.id.clone()).unwrap().unwrap();
        let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
        world
            .host
            .transcripts()
            .apply(&conversation, HarnessEvent::MessageSent { text: "report: x".into(), choices: None, files: None });
        routine::delete(world.store(), routine.id.clone()).unwrap();

        world.scheduler.conclude(&row, &run, &conversation, Ended::Done(true));

        assert!(world.blocks(&coder.id).is_empty(), "{:?}", world.blocks(&coder.id));
        assert!(session::get(world.store(), conversation).unwrap().is_none());
    }

    /// A run that goes past its limit is stopped and its line says why, so the
    /// routine's next beats are not skipped for good behind it.
    #[test]
    fn a_run_past_its_limit_is_stopped_and_says_why() {
        let mut world = world();
        world.scheduler.run_limit = Duration::from_secs(1);
        let coder = world.bot("Coder");
        let routine = sleepy(&world, &coder, 30);

        world.tick();
        let run = world.settled_run(&routine.id);

        assert_eq!(run.status, RunStatus::Error);
        assert_eq!(run.error.as_deref(), Some("It ran longer than a second and was stopped."));
        assert!(world.said(&coder.id).is_empty(), "{:?}", world.blocks(&coder.id));
        let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
        assert!(session::get(world.store(), conversation).unwrap().is_some(), "what it did went with it");
        assert_eq!(RUN_LIMIT, Duration::from_secs(6 * 3600));
        assert_eq!(spoken(RUN_LIMIT), "6 hours");
    }

    /// A run stopped at its limit leaves the last it said in the bot's chat,
    /// with that it was stopped, and its conversation stays, through a restart
    /// too, until its routine goes.
    #[test]
    fn a_run_stopped_at_its_limit_loses_nothing_it_said() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", None);
        world.going(&coder, &routine);
        let run = world.runs(&routine.id).remove(0);
        let row = routine::scheduled(world.store(), routine.id.clone()).unwrap().unwrap();
        let conversation = format!("{}{}", session::RUN_PREFIX, run.id);
        let left = session::create_run(world.store(), &coder, "left", &routine.id).unwrap().id;
        let quiet = session::create_run(world.store(), &coder, "quiet", &routine.id).unwrap().id;
        let say = |id: &str, text: &str| {
            world.host.transcripts().apply(id, HarnessEvent::MessageSent { text: text.into(), choices: None, files: None })
        };
        say(&conversation, "Reading the board");
        say(&conversation, "12 of 30 tickets are sorted");
        say(&quiet, crate::blocks::NO_REPLY);

        world.scheduler.conclude(&row, &run, &conversation, Ended::OverTime);

        let told = "12 of 30 tickets are sorted\n\nStopped before finishing: it ran longer than 6 hours.";
        assert_eq!(world.said(&coder.id), vec![told.to_string()]);
        let ended = world.runs(&routine.id).remove(0);
        assert_eq!(ended.status, RunStatus::Error);
        assert_eq!(ended.error.as_deref(), Some("It ran longer than 6 hours and was stopped."));
        assert_eq!(routine::last_reports(world.store(), &routine.id, 5).unwrap().len(), 1, "its next run knows");
        assert!(world.blocks(&conversation).iter().any(|block| block.text == "Reading the board"), "its conversation stays");
        assert!(!world.scheduler.is_running(&world.reload(&routine.id)));
        world.scheduler.conclude(&row, &RoutineRun { id: "quiet".into(), ..run.clone() }, &quiet, Ended::OverTime);
        assert_eq!(world.said(&coder.id).len(), 1, "one with nothing to say says nothing");

        session::sweep_runs(world.store()).unwrap();
        let there = |id: &str| session::get(world.store(), id.to_string()).unwrap().is_some();
        assert!(there(&conversation) && there(&quiet), "a restart took them");
        assert!(!there(&left), "one cut short by it does go");

        world.scheduler.delete(routine.id.clone()).unwrap();
        assert!(!there(&conversation) && !there(&quiet), "they outlived their routine");
        let marks: i64 = world
            .store()
            .with(|conn| conn.query_row("SELECT COUNT(*) FROM app_state WHERE key LIKE 'routine_run%'", [], |row| row.get(0)))
            .unwrap();
        assert_eq!(marks, 0);
    }

    /// Only as many stay as the history has lines, and none outlives its bot.
    #[test]
    fn the_conversations_kept_are_the_latest_and_go_with_the_bot() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", None);
        for n in 0..MAX_RUNS + 2 {
            let id = session::create_run(world.store(), &coder, &format!("r{n}"), &routine.id).unwrap().id;
            session::keep_run(world.store(), &id).unwrap();
        }
        let there = |n: usize| session::get(world.store(), format!("{}r{n}", session::RUN_PREFIX)).unwrap().is_some();
        assert!(!there(0) && !there(1) && (2..MAX_RUNS + 2).all(there));

        session::delete(world.store(), coder.id.clone()).unwrap();
        session::sweep_runs(world.store()).unwrap();
        assert!((0..MAX_RUNS + 2).all(|n| !there(n)));
    }

    #[test]
    fn an_armed_timer_fires_a_routine_that_is_already_due() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));

        world.scheduler.arm();

        assert_eq!(world.settled_run(&routine.id).status, RunStatus::Ok);
        world.scheduler.stop();
    }

    /// Nobody asked for this run, so nobody is holding a stale list on purpose:
    /// the screen only learns the history moved because the daemon says so.
    #[test]
    fn a_fire_tells_the_clients_the_history_moved() {
        struct Counter(Arc<AtomicU64>);
        impl RoutineEvents for Counter {
            fn routines_changed(&self) {
                self.0.fetch_add(1, Ordering::Relaxed);
            }
        }
        let world = world();
        let said = Arc::new(AtomicU64::new(0));
        world.scheduler.set_events(Arc::new(Counter(said.clone())));
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));

        world.tick();
        world.settled_run(&routine.id);

        // Once when the run starts and once when it ends: a history that only
        // arrives at the end leaves the screen showing nothing for a whole turn.
        assert!(said.load(Ordering::Relaxed) >= 2, "the daemon fired in silence");
    }

    /// A run the last daemon left going ends at boot, and a screen still open
    /// on the routines hears its line moved.
    #[test]
    fn the_runs_ended_at_boot_are_told_to_the_clients() {
        struct Counter(Arc<AtomicU64>);
        impl RoutineEvents for Counter {
            fn routines_changed(&self) {
                self.0.fetch_add(1, Ordering::Relaxed);
            }
        }
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", None);
        let going = RoutineRun {
            id: "going".into(),
            started_at: now_millis(),
            finished_at: None,
            status: RunStatus::Running,
            trigger: RunTrigger::Schedule,
            error: None,
        };
        routine::record_run(world.store(), &routine.id, None, None, &going).unwrap();

        let rebooted = Scheduler::new(world.store().clone(), world.host.clone());
        let said = Arc::new(AtomicU64::new(0));
        rebooted.set_events(Arc::new(Counter(said.clone())));
        rebooted.set_events(Arc::new(Counter(said.clone())));

        assert_eq!(said.load(Ordering::Relaxed), 1);
        assert_eq!(world.runs(&routine.id)[0].status, RunStatus::Error);
    }

    #[test]
    fn a_fire_moves_the_next_run_forward_and_records_ok() {
        let world = world();
        let coder = world.bot("Coder");
        let due = now_millis() - 1_000;
        let routine = world.routine(&coder, "Standup", Some(due));

        world.tick();

        let run = world.settled_run(&routine.id);
        assert_eq!(run.status, RunStatus::Ok);
        assert_eq!(run.trigger, RunTrigger::Schedule);
        assert!(run.finished_at.is_some_and(|at| at >= run.started_at));
        let after = world.reload(&routine.id);
        assert_eq!(after.last_run_at, Some(run.started_at));
        assert!(after.next_run_at.is_some_and(|at| at > due), "next_run_at stayed at {:?}", after.next_run_at);
    }

    fn once(world: &World, bot: &Session, at: i64) -> Routine {
        routine::upsert(
            world.store(),
            None,
            bot.id.clone(),
            "Check back".into(),
            true,
            "did CI pass?".into(),
            Schedule::Once { at }.to_json(),
            Some(at),
            None,
        )
        .expect("routine")
    }

    /// A once routine fires at its time, records the run like any other, and
    /// is then switched off, history kept: it never fires again.
    #[test]
    fn a_once_routine_fires_once_and_is_switched_off() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = once(&world, &coder, now_millis() - 1_000);

        world.tick();

        let run = world.settled_run(&routine.id);
        assert_eq!((run.status, run.trigger), (RunStatus::Ok, RunTrigger::Schedule));
        let after = world.reload(&routine.id);
        assert!(!after.enabled, "still on after its one run");
        assert_eq!(after.next_run_at, None);
        assert_eq!(after.last_run_at, Some(run.started_at));
        world.tick();
        assert_eq!(world.runs(&routine.id).len(), 1, "it fired twice");
    }

    /// A once routine has no next beat to wait for, so a run still going does not
    /// cost it its only run: it tries again in a minute, writing no history.
    #[test]
    fn a_once_routine_waits_for_its_own_running_run_instead_of_skipping() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = once(&world, &coder, now_millis() - 1_000);
        world.going(&coder, &routine);
        let before = now_millis();

        world.tick();

        assert_eq!(world.runs(&routine.id).len(), 1, "a retry is not a run");
        let after = world.reload(&routine.id);
        assert!(after.enabled);
        assert!(after.next_run_at.is_some_and(|at| at >= before + ONCE_RETRY_MS), "{:?}", after.next_run_at);
        // The wait is the one line it leaves, by the routine and the bot it is waiting for; it is not a `routine.fired`.
        let deferred = crate::trace::capture::expect("routine.deferred", "routine_id", &routine.id);
        assert_eq!((deferred.level, deferred.get("session_id")), (tracing::Level::INFO, Some(coder.id.as_str())));
        assert!(crate::trace::capture::find("routine.fired", "routine_id", &routine.id).is_empty());
    }

    /// Run now ahead of its time is a run, and the time still stands.
    #[test]
    fn running_a_once_routine_early_keeps_it_armed() {
        let world = world();
        let coder = world.bot("Coder");
        let at = now_millis() + 3_600_000;
        let routine = once(&world, &coder, at);

        world.scheduler.run_now(routine.id.clone()).expect("run now");

        world.settled_run(&routine.id);
        let after = world.reload(&routine.id);
        assert!(after.enabled);
        assert_eq!(after.next_run_at, Some(at));
    }

    #[test]
    fn a_disabled_routine_never_fires() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            false,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 60_000),
            None,
        )
        .expect("routine");

        world.tick();

        assert!(world.blocks(&coder.id).is_empty(), "a disabled routine woke its bot");
        assert!(world.runs(&routine.id).is_empty(), "a disabled routine wrote history");
    }

    #[test]
    fn a_routine_whose_last_run_is_still_going_skips_the_beat() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        world.going(&coder, &routine);

        world.tick();

        let runs = world.runs(&routine.id);
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].status, RunStatus::Skipped);
        assert!(runs[0].finished_at.is_some());
        assert!(world.launches().is_empty(), "a second run started on top of the first");
    }

    /// The bot's chat being busy is no reason to hold a routine back: its run has a conversation of its own.
    #[test]
    fn a_busy_chat_does_not_hold_a_run_back() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        session::set_status(world.store(), coder.id.clone(), "working".into()).expect("status");

        world.tick();

        assert_eq!(world.settled_run(&routine.id).status, RunStatus::Ok);
        assert_eq!(world.launches().len(), 1);
    }

    /// A tick reads every routine once and then fires them one after another: the history it holds is from
    /// before the run that started meanwhile.
    #[test]
    fn a_fire_reads_the_history_now_not_the_one_the_tick_read() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let row = routine::scheduled(world.store(), routine.id.clone()).expect("scheduled").expect("routine");
        assert!(row.routine.runs_json == "[]", "the snapshot should be the stale one");
        world.going(&coder, &routine);

        world.scheduler.fire(row, RunTrigger::Schedule);

        assert!(world.launches().is_empty(), "it started a run on top of one that was going");
        assert_eq!(world.runs(&routine.id)[0].status, RunStatus::Skipped);
    }

    /// "Last run" is for runs that ran. A skip moves the clock forward — a
    /// routine left past due fires again on the next tick — and leaves the
    /// last real run where it was.
    #[test]
    fn a_skip_moves_the_clock_but_not_the_last_run() {
        let world = world();
        let coder = world.bot("Coder");
        let due = now_millis() - 1_000;
        let routine = world.routine(&coder, "Standup", Some(due));
        world.tick();
        world.settled_run(&routine.id);
        let ran_at = world.reload(&routine.id).last_run_at.expect("the first run");

        // Now it comes due again while its last run is still going.
        routine::record_run(
            world.store(),
            &routine.id,
            None,
            Some(due),
            &RoutineRun {
                id: "seed".into(),
                started_at: ran_at,
                finished_at: Some(ran_at),
                status: RunStatus::Ok,
                trigger: RunTrigger::Schedule,
                error: None,
            },
        )
        .expect("seed");
        world.going(&coder, &routine);

        world.tick();

        let after = world.reload(&routine.id);
        assert_eq!(after.last_run_at, Some(ran_at), "a skip claimed to be the last run");
        assert!(after.next_run_at.is_some_and(|at| at > due), "a skip left the routine past due");
        assert_eq!(world.runs(&routine.id)[0].status, RunStatus::Skipped);
    }

    /// The row `arm` waits for is the row `tick` would fire. A row one counts
    /// and the other refuses is a timer that fires nothing and arms another
    /// just like it.
    #[test]
    fn a_disabled_row_is_not_a_time_to_wait_for() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 60_000));
        assert!(world.scheduler.due_at().is_some(), "an enabled routine was not waited for");

        routine::upsert(
            world.store(),
            Some(routine.id.clone()),
            coder.id.clone(),
            "Standup".into(),
            false,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 60_000),
            None,
        )
        .expect("disable");

        assert_eq!(world.scheduler.due_at(), None, "a disabled row still armed the timer");
    }

    /// Firing the routine before this one takes as long as a process spawn.
    /// What the user did in that window is newer than what the sweep read.
    #[test]
    fn a_routine_deleted_between_the_sweep_and_the_fire_wakes_nobody() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let row = routine::scheduled(world.store(), routine.id.clone()).expect("scheduled").expect("routine");
        routine::delete(world.store(), routine.id.clone()).expect("delete");

        world.scheduler.fire(row, RunTrigger::Schedule);

        assert!(world.blocks(&coder.id).is_empty(), "a deleted routine woke its bot");
    }

    #[test]
    fn a_routine_switched_off_between_the_sweep_and_the_fire_stays_off() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let row = routine::scheduled(world.store(), routine.id.clone()).expect("scheduled").expect("routine");
        routine::upsert(
            world.store(),
            Some(routine.id.clone()),
            coder.id.clone(),
            "Standup".into(),
            false,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            None,
            None,
        )
        .expect("disable");

        world.scheduler.fire(row, RunTrigger::Schedule);

        assert!(world.blocks(&coder.id).is_empty(), "a routine switched off still fired");
        assert_eq!(
            world.reload(&routine.id).next_run_at,
            None,
            "the fire wrote a schedule back onto a routine the user had just switched off"
        );
    }

    /// The bot was deleted while its turn ran. The turn went with it, and the
    /// thread watching for its end has to notice rather than poll for ever.
    #[test]
    fn a_session_that_is_gone_ends_the_run() {
        let world = world();
        let coder = world.bot("Coder");
        session::delete(world.store(), coder.id.clone()).expect("delete");

        // On its own thread with a deadline: the bug this pins is a loop that
        // never ends, and a test that hangs says less than one that fails.
        let (done, heard) = std::sync::mpsc::channel();
        let watcher = world.scheduler.clone();
        let id = coder.id.clone();
        thread::spawn(move || done.send(watcher.await_turn(&id)));

        let ended = heard.recv_timeout(Duration::from_secs(5));
        world.scheduler.stop();
        assert_eq!(ended.ok(), Some(Some(Ended::Done(false))), "the watcher never noticed the bot was gone");
    }

    /// A turn can outlast the row that started it. What the user saved while it
    /// ran is the row that stands; the watcher only closes its own entry.
    #[test]
    fn the_end_of_a_run_does_not_write_back_the_schedule_it_started_with() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let run = RoutineRun {
            id: "run-1".into(),
            started_at: now_millis(),
            finished_at: None,
            status: RunStatus::Running,
            trigger: RunTrigger::Schedule,
            error: None,
        };
        routine::record_run(world.store(), &routine.id, Some(run.started_at), Some(1), &run).expect("start");

        // The user edits the routine mid-run: every two minutes from now.
        let saved = now_millis() + 120_000;
        routine::upsert(
            world.store(),
            Some(routine.id.clone()),
            coder.id.clone(),
            "Standup".into(),
            true,
            "check the board".into(),
            Schedule::Interval { minutes: 2 }.to_json(),
            Some(saved),
            None,
        )
        .expect("save");
        // And a second run is recorded while the first is still going.
        let other = RoutineRun { id: "run-2".into(), status: RunStatus::Skipped, ..run.clone() };
        routine::record_run(world.store(), &routine.id, None, Some(saved), &other).expect("skip");

        world.scheduler.finish(&routine.id, &run, RunStatus::Ok, None);

        let after = world.reload(&routine.id);
        assert_eq!(after.next_run_at, Some(saved), "the watcher wrote back the old schedule");
        let runs = world.runs(&routine.id);
        assert_eq!(runs.len(), 2, "the watcher dropped a run written while it waited");
        assert_eq!(runs.iter().find(|row| row.id == "run-1").map(|row| row.status), Some(RunStatus::Ok));
    }

    /// A timer that arms for a row no tick will fire is a timer that arms
    /// again the moment it wakes: the same row, still past due, still refused.
    #[test]
    fn a_disabled_row_that_is_past_due_does_not_spin_the_timer() {
        let world = world();
        let coder = world.bot("Coder");
        routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            false,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 60_000),
            None,
        )
        .expect("routine");

        world.scheduler.arm();
        thread::sleep(Duration::from_millis(1_200));
        let arms = world.scheduler.generation.load(Ordering::Relaxed);
        world.scheduler.stop();

        assert!(arms < 10, "the timer armed {arms} times in a second");
    }

    /// The heartbeat: with nothing to wait for the scheduler still wakes, so a
    /// write that failed or a read that did is one minute of lost time, not all
    /// of it.
    #[test]
    fn the_wait_never_stops_the_clock_and_never_spins_it() {
        // Nothing due: wake anyway, so a lost write costs a minute, not the day.
        assert_eq!(wait_for(None, 0), MAX_WAIT_MS);
        // Long past due: soon, but never immediately.
        assert_eq!(wait_for(Some(-600_000), 0), MIN_WAIT_MS);
        assert_eq!(wait_for(Some(5_000), 0), 5_000);
        // Tomorrow: timers drift across a suspend, so look again in a minute.
        assert_eq!(wait_for(Some(86_400_000), 0), MAX_WAIT_MS);
    }

    /// Every arm replaces the timer before it. The one it replaced has to wake
    /// to nothing, or a routine written twice fires twice.
    #[test]
    fn a_timer_that_was_replaced_fires_nothing() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let stale = world.scheduler.generation.load(Ordering::Relaxed);
        world.scheduler.arm();

        world.scheduler.tick(stale);

        assert!(world.blocks(&coder.id).is_empty(), "a replaced timer still fired");
        assert!(world.runs(&routine.id).is_empty(), "a replaced timer wrote history");
        world.scheduler.stop();
    }

    /// Shutting down stops the clock: a timer already asleep wakes to nothing,
    /// and nothing new is armed.
    #[test]
    fn a_stopped_scheduler_does_not_fire_or_arm() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        world.scheduler.stop();
        let armed = world.scheduler.generation.load(Ordering::Relaxed);

        world.scheduler.arm();
        world.tick();

        assert_eq!(world.scheduler.generation.load(Ordering::Relaxed), armed, "it armed after stop");
        assert!(world.blocks(&coder.id).is_empty(), "it fired after stop");
        assert!(world.runs(&routine.id).is_empty());
        assert!(world.scheduler.run_now(routine.id).is_err(), "run now started after stop");
    }

    #[test]
    fn the_wake_prompt_says_who_set_the_routine_up() {
        let world = world();
        let coder = world.bot("Coder");
        let cuddles = world.bot("Cuddles");
        routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            true,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 1_000),
            Some(cuddles.id.clone()),
        )
        .expect("routine");

        world.tick();

        assert!(
            wake_text(&world, &coder.id).contains("a standing order Cuddles set up for you"),
            "{}",
            wake_text(&world, &coder.id)
        );
    }

    #[test]
    fn a_routine_a_bot_set_up_for_itself_names_nobody() {
        let world = world();
        let coder = world.bot("Coder");
        routine::upsert(
            world.store(),
            None,
            coder.id.clone(),
            "Standup".into(),
            true,
            "check the board".into(),
            Schedule::Interval { minutes: 30 }.to_json(),
            Some(now_millis() - 1_000),
            Some(coder.id.clone()),
        )
        .expect("routine");

        world.tick();

        let text = wake_text(&world, &coder.id);
        assert!(text.contains("your own standing order"), "{text}");
        assert!(!text.contains("set up for you"), "{text}");
    }

    #[test]
    fn run_now_fires_one_routine_on_demand() {
        let world = world();
        let coder = world.bot("Coder");
        // Not due for half an hour: only the manual trigger can start it.
        let routine = world.routine(&coder, "Standup", Some(now_millis() + 1_800_000));

        world.scheduler.run_now(routine.id.clone()).expect("run now");

        let run = world.settled_run(&routine.id);
        assert_eq!(run.trigger, RunTrigger::Manual);
        assert_eq!(run.status, RunStatus::Ok);
        assert!(wake_text(&world, &coder.id).contains("was run on demand"), "the manual cue is missing");
        // The routine and where it went, at both ends; never its name or its prompt.
        let fired = crate::trace::capture::expect("routine.fired", "routine_id", &routine.id);
        assert_eq!((fired.get("trigger"), fired.get("result")), (Some("Manual"), Some("started")));
        let finished = crate::trace::capture::expect("routine.finished", "routine_id", &routine.id);
        assert_eq!(finished.get("status"), Some("Ok"));
        for event in [fired, finished] {
            assert!(event.fields.values().all(|v| !v.contains("Standup")), "{event:?}");
        }
        world.scheduler.stop();
    }

    #[test]
    fn the_run_history_stays_capped_and_newest_first() {
        let world = world();
        let coder = world.bot("Coder");
        let routine = world.routine(&coder, "Standup", Some(now_millis() - 1_000));
        let old: Vec<RoutineRun> = (0..MAX_RUNS)
            .map(|i| RoutineRun {
                id: format!("old-{i}"),
                started_at: i as i64,
                finished_at: Some(i as i64),
                status: RunStatus::Ok,
                trigger: RunTrigger::Schedule,
                error: None,
            })
            .collect();
        world.seed_runs(&routine.id, &old);

        world.tick();

        let run = world.settled_run(&routine.id);
        let runs = world.runs(&routine.id);
        assert_eq!(runs.len(), MAX_RUNS);
        assert_eq!(runs[0].id, run.id, "the newest run is not first");
        assert_eq!(runs[1].id, "old-0");
        assert!(!runs.iter().any(|row| row.id == format!("old-{}", MAX_RUNS - 1)), "the oldest run survived the cap");
    }

    #[test]
    fn a_run_entry_is_the_json_the_routines_screen_reads() {
        let run = RoutineRun {
            id: "r1".into(),
            started_at: 1,
            finished_at: None,
            status: RunStatus::Skipped,
            trigger: RunTrigger::Manual,
            error: None,
        };
        assert_eq!(
            routine::runs_json(&[run]),
            r#"[{"id":"r1","startedAt":1,"finishedAt":null,"status":"skipped","trigger":"manual"}]"#
        );
    }
}
