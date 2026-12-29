use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crew_protocol::{Block, HarnessEvent, LastMessage, MessagePage, SessionTurn, ToolDetail, ToolStatus, TranscriptTail};
use tokio::task::AbortHandle;

use crate::blocks::apply_event_in;
use crate::last_message;
use crate::live_turn;
use crate::reading::Lane;
use crate::session;
use crate::store::{now_millis, Store};

const SAVE_MS: u64 = 600;
/// A chat opens on one window, so it asks for more than the fifty rows
/// `messages::tail` defaults to: two hundred blocks is several screens of
/// scrollback, and the "load earlier" affordance fetches the rest.
const WINDOW_LIMIT: u32 = 200;
/// The ceiling `messages::tail` uses, for the same reason: past this a window
/// is no cheaper than the whole transcript.
const MAX_WINDOW: u32 = 500;

pub trait TranscriptEvents: Send + Sync {
    fn apply(&self, session_id: &str, seq: u64, event: &HarnessEvent);
    fn status(&self, session_id: &str, status: &str, provider_session_id: Option<&str>, updated_at: i64);
    /// A subagent began a turn, is at another step of it, or ended it.
    fn turn(&self, _session_id: &str, _turn: Option<&SessionTurn>) {}
}

/// Where a transcript's blocks are.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Held {
    /// All of them in memory.
    Whole,
    /// Let go of: `messages` has them all, and the rest of the row stays.
    Resting,
    /// `messages` could not be read. In memory is only what was said since, which goes after what is
    /// there: nothing is written until that is known, or it would be written over it.
    Unread,
}

struct Live {
    held: Held,
    /// When somebody last asked for it.
    asked: Instant,
    blocks: Vec<Block>,
    working: bool,
    status: String,
    seq: u64,
    dirty: bool,
    save_gen: u64,
    save: Option<AbortHandle>,
    /// Held while its blocks are being written: one write at a time, so an older one never lands last.
    writing: Arc<Mutex<()>>,
    /// Blocks are on their way to `messages`.
    saving: bool,
    /// How many times its blocks were let go of.
    let_go: u64,
    /// Fingerprints of the rows already in `messages`, so a flush writes the
    /// blocks that moved instead of the whole transcript.
    synced: Vec<u64>,
    /// The last message the windows were told of.
    last: Option<LastMessage>,
    /// A bot talks: what it wrote between calls is not a message.
    bot: bool,
    /// A subagent: whoever lists it is told of its turn.
    child: bool,
}

impl Live {
    /// The blocks just read, before the ones said while they could not be. All else is as it was here:
    /// the row knows more of the session than the database does.
    fn take_back(&mut self, read: Live) {
        if self.held == Held::Whole {
            return;
        }
        self.held = read.held;
        if read.held == Held::Whole {
            self.synced = read.synced;
            let since = std::mem::replace(&mut self.blocks, read.blocks);
            self.blocks.extend(since);
        }
    }
}

#[derive(Clone)]
pub struct TranscriptHub {
    store: Store,
    inner: Arc<Mutex<HashMap<String, Live>>>,
    /// How many sessions were forgotten.
    forgotten: Arc<AtomicU64>,
    events: Arc<Mutex<Option<Arc<dyn TranscriptEvents>>>>,
    runtime: Arc<Mutex<Option<tokio::runtime::Handle>>>,
}

impl TranscriptHub {
    pub fn new(store: Store) -> Self {
        Self {
            store,
            inner: Arc::new(Mutex::new(HashMap::new())),
            forgotten: Arc::default(),
            events: Arc::new(Mutex::new(None)),
            runtime: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_events(&self, events: Arc<dyn TranscriptEvents>) {
        *self.events.lock().unwrap_or_else(|e| e.into_inner()) = Some(events);
    }

    pub fn set_runtime(&self, handle: tokio::runtime::Handle) {
        *self.runtime.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
    }

    fn events(&self) -> Option<Arc<dyn TranscriptEvents>> {
        self.events.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Live>> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Let go of a session in memory: it was deleted, and its rows went with it.
    pub fn forget(&self, session_id: &str) {
        let mut map = self.lock();
        map.remove(session_id);
        self.store.live_turns().remove(session_id);
        self.forgotten.fetch_add(1, Ordering::Relaxed);
    }

    /// Whether it has anything of the session in memory.
    pub fn holds(&self, session_id: &str) -> bool {
        self.lock().contains_key(session_id)
    }

    /// Every little while: forgets the sessions that are gone, tries again what the disk refused, for a
    /// chat that says nothing more, and lets go of the ones at rest. Says how many rest.
    pub fn tidy(&self, after: Duration) -> usize {
        let held: Vec<String> = self.lock().keys().cloned().collect();
        // After the look at what is held, so that one just made is there.
        let there = self.store.with(|conn| {
            conn.prepare_cached("SELECT id FROM sessions")?
                .query_map([], |row| row.get(0))?
                .collect::<Result<HashSet<String>, _>>()
        });
        if let Ok(there) = there {
            held.iter().filter(|id| !there.contains(*id)).for_each(|id| self.forget(id));
        }
        self.flush_all();
        self.rest(after)
    }

    /// Lets go of the blocks of every transcript nobody asked for in `after`, that is over and whole in
    /// `messages`, and says how many. The next to ask reads them again. The live counter stays, so to a
    /// window that shows the chat nothing happened: the next event is still the next number.
    fn rest(&self, after: Duration) -> usize {
        let at_rest = |row: &Live| {
            let busy = row.dirty || row.saving || row.working || matches!(row.status.as_str(), "working" | "needs-input");
            row.held == Held::Whole && !busy && !row.blocks.is_empty() && row.asked.elapsed() >= after
        };
        let idle: Vec<(String, Instant)> =
            self.lock().iter().filter(|(_, row)| at_rest(row)).map(|(id, row)| (id.clone(), row.asked)).collect();
        let mut rested = 0;
        for (id, asked) in idle {
            // Read back, and not trusted to be there: what is let go of is what the next one gets.
            let stored = self.store.read(Lane::Transcript, |conn| crate::messages::all(conn, &id));
            let blocks = {
                let mut map = self.lock();
                let Some(row) = map.get_mut(&id).filter(|row| at_rest(row) && row.asked == asked) else { continue };
                if !stored.is_ok_and(|stored| same(&row.blocks, &stored)) {
                    row.asked = Instant::now();
                    continue;
                }
                row.held = Held::Resting;
                row.synced = Vec::new();
                row.let_go += 1;
                std::mem::take(&mut row.blocks)
            };
            // Out of the lock: a long one takes a while to free.
            drop(blocks);
            rested += 1;
            // Whoever opens a chat meanwhile goes first.
            thread::sleep(Duration::from_millis(1));
        }
        if rested > 0 {
            give_back_memory();
        }
        rested
    }

    fn stored(&self, session_id: &str) -> Result<(Vec<Block>, Vec<u64>), String> {
        let blocks = self.store.read(Lane::Transcript, |conn| crate::messages::all(conn, session_id))?;
        // From the blocks just read, not a second pass over the same rows:
        // fingerprints() re-runs the whole SELECT and re-parses every payload.
        let synced = blocks.iter().map(crate::messages::fingerprint).collect();
        Ok((blocks, synced))
    }

    fn hydrate(&self, session_id: &str) -> Live {
        let (held, (blocks, synced)) = match self.stored(session_id) {
            Ok(stored) => (Held::Whole, stored),
            Err(error) => {
                tracing::warn!(session_id, error = %crate::trace::error_text(&error), "transcript.unread");
                (Held::Unread, Default::default())
            }
        };
        let session = session::get(&self.store, session_id.to_string()).ok().flatten();
        let bot = session.as_ref().is_some_and(|row| row.kind == "bot");
        let child = session.as_ref().is_some_and(|row| row.kind == "child");
        let status = session.map(|row| row.status).unwrap_or_else(|| "idle".into());
        let working = status == "working" || status == "needs-input";
        let last = last_message::latest(&blocks, bot, working);
        Live {
            held,
            asked: Instant::now(),
            bot,
            child,
            last,
            blocks,
            working,
            status,
            synced,
            seq: 0,
            dirty: false,
            save_gen: 0,
            save: None,
            writing: Arc::default(),
            saving: false,
            let_go: 0,
        }
    }

    /// `f` over the session's row, with its blocks in memory, under the lock. They are read outside it,
    /// so that a cold chat holds no other.
    fn with_row<R>(&self, session_id: &str, f: impl FnOnce(&mut Live) -> R) -> R {
        loop {
            let began = {
                let mut map = self.lock();
                if let Some(row) = map.get_mut(session_id).filter(|row| row.held == Held::Whole) {
                    row.asked = Instant::now();
                    return f(row);
                }
                self.let_go_of(&map, session_id)
            };
            let read = self.hydrate(session_id);
            let mut map = self.lock();
            if let Some(row) = self.take_in(&mut map, session_id, began, read) {
                row.asked = Instant::now();
                return f(row);
            }
        }
    }

    /// Changes each time the session's blocks are let go of.
    fn let_go_of(&self, map: &HashMap<String, Live>, session_id: &str) -> (u64, Option<u64>) {
        (self.forgotten.load(Ordering::Relaxed), map.get(session_id).map(|row| row.let_go))
    }

    /// Puts in the map what was read from `began` on. `None` if the session was let go of meanwhile: another
    /// thread may have read it, written more and let go, all since this one read, and these are the older rows.
    fn take_in<'a>(
        &self,
        map: &'a mut HashMap<String, Live>,
        session_id: &str,
        began: (u64, Option<u64>),
        read: Live,
    ) -> Option<&'a mut Live> {
        if self.let_go_of(map, session_id) != began {
            return None;
        }
        Some(match map.entry(session_id.to_string()) {
            Entry::Vacant(free) => free.insert(read),
            Entry::Occupied(row) => {
                let row = row.into_mut();
                row.take_back(read);
                row
            }
        })
    }

    /// A page of the chat, or an error while its rows cannot be read: what is in memory then is not the
    /// chat, and its `seq` would tell the window that it is.
    pub fn page(&self, session_id: &str, limit: Option<u32>, before_pos: Option<i64>) -> Result<MessagePage, String> {
        let (page, held) = self.page_and_held(session_id, limit, before_pos);
        if held == Held::Unread {
            return Err("This chat could not be read".into());
        }
        Ok(page)
    }

    /// `page` for a window that draws no steps of a subagent, or that wants no more than so many bytes at once.
    pub fn light_page(&self, ask: &TranscriptTail) -> Result<MessagePage, String> {
        let mut page = self.page(&ask.session_id, ask.limit, ask.before_pos)?;
        if ask.steps == Some(false) {
            page.blocks.iter_mut().for_each(drop_steps);
        }
        if let Some(most) = ask.max_bytes {
            keep_the_last(&mut page, most as usize);
        }
        Ok(page)
    }

    /// `page`, also of a chat that could not be read.
    #[cfg(test)]
    pub fn window(&self, session_id: &str, limit: Option<u32>, before_pos: Option<i64>) -> MessagePage {
        self.page_and_held(session_id, limit, before_pos).0
    }

    fn page_and_held(&self, session_id: &str, limit: Option<u32>, before_pos: Option<i64>) -> (MessagePage, Held) {
        let limit = limit.unwrap_or(WINDOW_LIMIT).clamp(1, MAX_WINDOW) as usize;
        // Sliced under the lock: copying a whole transcript to hand back a page
        // of it is the copy this window exists to avoid.
        self.with_row(session_id, |row| {
            let end = match before_pos {
                Some(pos) => (pos.max(1) as usize - 1).min(row.blocks.len()),
                None => row.blocks.len(),
            };
            let start = end.saturating_sub(limit);
            let blocks = row.blocks[start..end].to_vec();
            let from_pos = if blocks.is_empty() { 0 } else { start as i64 + 1 };
            let page = MessagePage {
                to_pos: if blocks.is_empty() { 0 } else { end as i64 },
                blocks,
                from_pos,
                more: from_pos > 1,
                working: row.working,
                status: row.status.clone(),
                seq: row.seq,
                waiting: None,
            };
            (page, row.held)
        })
    }

    /// `f` over the session's blocks, under the lock: for a reader that needs
    /// a few of them, or one line from each, and not a copy of all of them.
    /// Keep `f` short; every write to the transcript waits for it.
    pub fn read<R>(&self, session_id: &str, f: impl FnOnce(&[Block]) -> R) -> R {
        self.with_row(session_id, |row| f(&row.blocks))
    }

    /// How many blocks the transcript holds: the cursor a child session's
    /// events are written at.
    pub fn len(&self, session_id: &str) -> usize {
        self.with_row(session_id, |row| row.blocks.len())
    }

    /// The blocks from index `from` (0-based, so a cursor) to the end, and
    /// the final message of the turn the transcript ends on.
    pub fn since(&self, session_id: &str, from: usize) -> (Vec<Block>, String) {
        self.with_row(session_id, |row| {
            let start = from.min(row.blocks.len());
            (row.blocks[start..].to_vec(), crate::session_events::report(&row.blocks))
        })
    }

    pub fn append_user(
        &self,
        session_id: &str,
        text: &str,
        hidden: bool,
        files: Option<Vec<crew_protocol::AttachedFile>>,
        letter_id: Option<String>,
    ) {
        self.apply(
            session_id,
            HarnessEvent::UserMessage {
                text: text.to_string(),
                hidden: if hidden { Some(true) } else { None },
                files: files.filter(|rows| !rows.is_empty()),
                from_bot: None,
                letter_id,
                letter_kind: None,
            },
        );
    }

    /// A line another bot wrote into this transcript: the letter `letter_id`.
    pub fn append_from_bot(
        &self,
        session_id: &str,
        text: &str,
        from: crew_protocol::BotRef,
        letter_id: Option<String>,
        letter_kind: Option<crew_protocol::LetterKind>,
    ) {
        self.apply(
            session_id,
            HarnessEvent::UserMessage {
                text: text.to_string(),
                hidden: None,
                files: None,
                from_bot: Some(from),
                letter_id,
                letter_kind,
            },
        );
    }

    /// A note about a letter: one this session sent by starting a session
    /// (whatever its provider shows of the call), or one it is party to
    /// without writing or reading it (the user writing to its child).
    pub fn append_system_letter(&self, session_id: &str, text: &str, letter_id: &str) {
        self.apply(
            session_id,
            HarnessEvent::SystemMessage {
                text: text.to_string(),
                letter_id: Some(letter_id.to_string()),
                kind: None,
                confirm: None,
            },
        );
    }

    pub fn apply(&self, session_id: &str, event: HarnessEvent) -> u64 {
        // Whatever the provider, this is where a request for the user's word is raised and settled.
        // Ids and the way it was settled; never what it asks or the tool and its input.
        match &event {
            HarnessEvent::ApprovalRequested { request_id, .. } => {
                tracing::info!(session_id, request_id, kind = "approval", "request.raised")
            }
            HarnessEvent::QuestionRequested { request_id, questions } => {
                tracing::info!(session_id, request_id, kind = "question", questions = questions.len(), "request.raised")
            }
            HarnessEvent::ApprovalResolved { request_id, decision } => {
                tracing::info!(session_id, request_id, kind = "approval", decision = ?decision, "request.settled")
            }
            HarnessEvent::QuestionResolved { request_id, answers } => {
                tracing::info!(session_id, request_id, kind = "question", answered = answers.is_some(), "request.settled")
            }
            _ => {}
        }
        if let HarnessEvent::SessionProviderBound { provider_session_id } = &event {
            let _ = session::set_provider_session(&self.store, session_id.to_string(), provider_session_id.clone());
            // The text this conversation started with is kept for it; a new one gets a new text.
            crate::prompt_state::bind(&self.store, session_id, provider_session_id);
        }
        if matches!(&event, HarnessEvent::SessionNote { message, .. } if message == crate::prompt_state::COMPACTED) {
            // What a compaction summarises, the notes of changed instructions go with: say them
            // again, unless the compaction's own hook just handed them back.
            if !crate::prompt_state::take_handed_back(session_id) {
                crate::prompt_state::resend(&self.store, session_id);
            }
        }
        let flush_now = matches!(
            event,
            HarnessEvent::MessageCompleted { .. }
                // A message to the user is said once: a restart must not lose it.
                | HarnessEvent::MessageSent { .. }
                | HarnessEvent::TurnCompleted { .. }
                | HarnessEvent::SessionError { .. }
                | HarnessEvent::SessionEnded { .. }
                | HarnessEvent::SystemMessage { .. }
                // A card the user settled: what they decided is not to be lost to a restart.
                | HarnessEvent::ConfirmResolved { .. }
        ) || matches!(
            // What the user typed shows under the chat's name at once, not when the reply pauses.
            &event,
            HarnessEvent::UserMessage { hidden, from_bot: None, .. } if *hidden != Some(true)
        );
        let mut worked = false;
        let (seq, emit_event, turn) = self.with_row(session_id, |row| {
            let mut event = event;
            if let HarnessEvent::SessionNote { message, kind } = &mut event {
                if row.bot && crate::bot_episode::is_of_the_conversation(message) {
                    *kind = Some(crew_protocol::NoteKind::Quiet);
                }
            }
            apply_event_in(&mut row.blocks, event.clone());
            // Here and not in `apply_event_in`: a history read from a CLI's file is applied long after it happened.
            time_tool(&mut row.blocks, &event, now_millis());
            row.seq += 1;
            row.dirty = true;
            let turn = if row.child { self.step_on(session_id, &row.blocks, &event) } else { None };
            worked = does_work(&row.blocks, &event);
            (row.seq, event, turn)
        });
        if worked {
            session::worked(&self.store, session_id);
        }
        if let Some(events) = self.events() {
            events.apply(session_id, seq, &emit_event);
            if let Some(turn) = turn {
                events.turn(session_id, Some(&turn));
            }
        }
        if flush_now {
            self.flush(session_id);
        } else {
            self.schedule_save(session_id);
        }
        seq
    }

    /// Tells the windows of an event that is a reading of the moment, not
    /// history: it takes the next number in the live counter, so the windows
    /// stay in step, and goes no further. The blocks do not change, nothing is
    /// marked unsaved and no save is armed, so a reading per model request
    /// costs the transcript nothing.
    pub fn emit_live(&self, session_id: &str, event: HarnessEvent) -> u64 {
        let seq = self.with_row(session_id, |row| {
            row.seq += 1;
            row.seq
        });
        if let Some(events) = self.events() {
            events.apply(session_id, seq, &event);
        }
        seq
    }

    /// A line of the session's own, with what it is for (`NoteKind`): every
    /// reader decides from it whether to say it.
    pub fn append_system(&self, session_id: &str, text: &str, kind: crew_protocol::NoteKind) {
        self.apply(
            session_id,
            HarnessEvent::SystemMessage { text: text.to_string(), letter_id: None, kind: Some(kind), confirm: None },
        );
    }

    pub fn set_working(&self, session_id: &str, working: bool) {
        self.with_row(session_id, |row| row.working = working);
    }

    pub fn set_status(&self, session_id: &str, status: &str, provider_session_id: Option<&str>) {
        let _ = session::set_status(&self.store, session_id.to_string(), status.to_string());
        let updated_at = now_millis();
        let turn = self.with_row(session_id, |row| {
            row.status = status.to_string();
            row.working = status == "working" || status == "needs-input";
            if row.child {
                self.turn_on(session_id, row.working, updated_at)
            } else {
                None
            }
        });
        if let Some(events) = self.events() {
            events.status(session_id, status, provider_session_id, updated_at);
            if let Some(turn) = turn {
                events.turn(session_id, turn.as_ref());
            }
        }
        // A turn that is over makes a message of its last words.
        if status != "working" && status != "needs-input" {
            self.flush(session_id);
            self.announce(session_id);
        }
    }

    /// The turn a subagent began, or the end of the one it was on; `None` when neither.
    fn turn_on(&self, session_id: &str, working: bool, now: i64) -> Option<Option<SessionTurn>> {
        let mut turns = self.store.live_turns();
        if !working {
            return turns.remove(session_id).map(|_| None);
        }
        if turns.contains_key(session_id) {
            return None;
        }
        let turn = SessionTurn { started_at: now, step: None };
        turns.insert(session_id.to_string(), turn.clone());
        Some(Some(turn))
    }

    /// The turn, if `event` put it at another step.
    fn step_on(&self, session_id: &str, blocks: &[Block], event: &HarnessEvent) -> Option<SessionTurn> {
        let mut turns = self.store.live_turns();
        let turn = turns.get_mut(session_id)?;
        if !live_turn::may_move(event, blocks.last(), turn.step.as_ref()) {
            return None;
        }
        let step = live_turn::step(blocks)?;
        if turn.step.as_ref() == Some(&step) {
            return None;
        }
        turn.step = Some(step);
        Some(turn.clone())
    }

    /// Tells whoever shows the session that its last message is another one. A routine's run is in no list.
    fn announce(&self, session_id: &str) {
        if !self.lock().contains_key(session_id) {
            return;
        }
        let moved = self.with_row(session_id, |row| {
            let last = last_message::latest(&row.blocks, row.bot, row.working);
            let moved = row.last != last;
            row.last = last;
            moved
        });
        if moved && !session::is_run_id(session_id) {
            self.store.session_changed(session_id);
        }
    }

    /// Writes what is not written yet. One write of a session at a time: this waits for one that is on its way.
    pub fn flush(&self, session_id: &str) {
        let (writing, unread) = {
            let map = self.lock();
            let Some(row) = map.get(session_id) else { return };
            (row.writing.clone(), row.held == Held::Unread)
        };
        if unread {
            // Tries to read what these blocks go after.
            self.with_row(session_id, |_| ());
        }
        let turn = writing.lock().unwrap_or_else(|e| e.into_inner());
        let (blocks, mut synced) = {
            let mut map = self.lock();
            let Some(row) = map.get_mut(session_id) else {
                return;
            };
            if let Some(save) = row.save.take() {
                save.abort();
            }
            // Resting is never unsaved.
            if !row.dirty || row.held != Held::Whole {
                return;
            }
            row.dirty = false;
            row.saving = true;
            row.save_gen += 1;
            (row.blocks.clone(), std::mem::take(&mut row.synced))
        };
        // A write that panics is one that did not land, and is written again: `saving` left on would hold it back for good.
        let wrote = crate::fault::contain(|| {
            self.store.with(|conn| {
                #[cfg(test)]
                assert!(!rest_tests::PROVOKE.take(), "provoked");
                crate::messages::sync(conn, session_id, &blocks, &mut synced)
            })
        });
        let written = matches!(wrote, Ok(Ok(_)));
        if let Some(row) = self.lock().get_mut(session_id) {
            row.saving = false;
            if written {
                row.synced = synced;
            } else {
                // Nothing landed, and the last flush of a turn has no next
                // flush to fix it: the row stays dirty so a later one retries,
                // with an empty cache so it rewrites what never arrived.
                row.dirty = true;
            }
        }
        drop(turn);
        // After the write, so the row the windows are sent reads it.
        if written {
            self.announce(session_id);
        }
    }

    pub fn flush_all(&self) {
        let ids: Vec<String> = {
            let map = self.lock();
            map.iter().filter(|(_, row)| row.dirty || row.saving).map(|(id, _)| id.clone()).collect()
        };
        for id in ids {
            self.flush(&id);
        }
    }

    fn schedule_save(&self, session_id: &str) {
        let gen = {
            let mut map = self.lock();
            let Some(row) = map.get_mut(session_id) else {
                return;
            };
            if let Some(save) = row.save.take() {
                save.abort();
            }
            row.save_gen += 1;
            row.save_gen
        };
        let hub = self.clone();
        let id = session_id.to_string();
        if let Some(handle) = self.runtime.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            let wait_id = id.clone();
            let task = handle.spawn(async move {
                tokio::time::sleep(Duration::from_millis(SAVE_MS)).await;
                hub.flush_if(&wait_id, gen);
            });
            if let Some(row) = self.lock().get_mut(&id) {
                if row.save_gen == gen {
                    row.save = Some(task.abort_handle());
                } else {
                    task.abort();
                }
            }
        } else {
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(SAVE_MS));
                hub.flush_if(&id, gen);
            });
        }
    }

    fn flush_if(&self, session_id: &str, gen: u64) {
        {
            let map = self.lock();
            let Some(row) = map.get(session_id) else {
                return;
            };
            if row.save_gen != gen || !row.dirty {
                return;
            }
        }
        self.flush(session_id);
    }
}

/// Whether the rows are these blocks. What a turn cost may come back from its JSON off in the last digit.
fn same(blocks: &[Block], stored: &[Block]) -> bool {
    let cost = |block: &Block| block.usage.as_ref().and_then(|usage| usage.cost_usd);
    blocks.len() == stored.len()
        && blocks.iter().zip(stored).all(|(block, row)| {
            block == row
                || cost(block).zip(cost(row)).is_some_and(|(cost, read)| {
                    let mut block = block.clone();
                    if let Some(usage) = block.usage.as_mut().filter(|_| (cost - read).abs() <= f64::EPSILON * cost.abs()) {
                        usage.cost_usd = Some(read);
                    }
                    block == *row
                })
        })
}

/// What was freed goes back to the system: glibc keeps it, in small pieces, for itself.
fn give_back_memory() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: it takes no pointer and touches only free memory.
    unsafe {
        libc::malloc_trim(0);
    }
}

/// The tool `event` ended, its own or a subagent's step, keeps how long it took.
fn time_tool(blocks: &mut [Block], event: &HarnessEvent, now: i64) {
    match event {
        HarnessEvent::ToolUpdated { call_id, status: Some(status), .. } if *status != ToolStatus::Pending => {
            let found = blocks.iter_mut().rev().find(|block| block.tool.as_ref().is_some_and(|tool| tool.call_id == *call_id));
            let Some(block) = found else { return };
            if let (Some(tool), Some(started)) = (block.tool.as_mut(), block.at) {
                tool.duration_ms.get_or_insert((now - started).max(0));
            }
        }
        HarnessEvent::SubagentEvent { call_id, event } => {
            let agent = blocks.iter_mut().rev().filter_map(|block| block.tool.as_mut()).find(|tool| tool.call_id == *call_id);
            if let Some(ToolDetail::Agent { steps: Some(steps), .. }) = agent.and_then(|tool| tool.detail.as_mut()) {
                time_tool(steps, event, now);
            }
        }
        _ => {}
    }
}

/// Whether `event` is a session doing something other than writing to another:
/// a tool that starts, or ends, and is not one of Crew's message tools. One that
/// ends counts too, for the messages that came in while it ran.
fn does_work(blocks: &[Block], event: &HarnessEvent) -> bool {
    let writes = |name: &str| {
        let verb = crate::providers::crew_tool(name).unwrap_or(name);
        crate::providers::is_message_tool(verb)
    };
    match event {
        HarnessEvent::ToolStarted { name, .. } => !writes(name),
        HarnessEvent::ToolUpdated { call_id, status: Some(status), .. } if *status != ToolStatus::Pending => blocks
            .iter()
            .rev()
            .filter_map(|block| block.tool.as_ref())
            .find(|tool| tool.call_id == *call_id)
            .is_some_and(|tool| !writes(&tool.name)),
        _ => false,
    }
}

fn drop_steps(block: &mut Block) {
    if let Some(ToolDetail::Agent { steps, .. }) = block.tool.as_mut().and_then(|tool| tool.detail.as_mut()) {
        *steps = None;
    }
}

/// Leaves out the first blocks of a page that weighs more than `most`.
fn keep_the_last(page: &mut MessagePage, most: usize) {
    let mut weight = 0;
    let fits = page
        .blocks
        .iter()
        .rev()
        .take_while(|block| {
            weight += serde_json::to_vec(block).map_or(0, |json| json.len());
            weight <= most
        })
        .count()
        .max(1);
    let cut = page.blocks.len().saturating_sub(fits);
    if cut > 0 {
        page.blocks.drain(..cut);
        page.from_pos += cut as i64;
        page.more = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    use crew_protocol::{ApprovalResolution, BlockRole};

    fn tmp_store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-transcript-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        Store::open(dir.join("crew.sqlite3")).expect("store")
    }

    /// A bot is the same one whatever happens to the conversation behind it: its chat does not say so. A
    /// session's does.
    #[test]
    fn a_compaction_is_quiet_in_a_bots_chat_only() {
        let store = tmp_store();
        let workspace = crate::workspace::create(&store, "w".into(), std::env::temp_dir().to_string_lossy().into()).unwrap();
        let hub = TranscriptHub::new(store.clone());
        for (kind, said) in [("bot", crew_protocol::NoteKind::Quiet), ("terminal", crew_protocol::NoteKind::Note)] {
            let [workspace, kind, name, provider, model, effort, autonomy] =
                [&workspace.id, kind, "A", "claude", "m", "", "ask"].map(String::from);
            let id = crate::session::create(&store, workspace, kind.clone(), name, provider, model, effort, autonomy).unwrap().id;
            let message = crate::prompt_state::COMPACTED.to_string();
            hub.apply(&id, HarnessEvent::SessionNote { message, kind: Some(crew_protocol::NoteKind::Note) });
            assert_eq!(hub.window(&id, None, None).blocks[0].kind, Some(said), "{kind}");
        }
    }

    #[test]
    fn apply_increments_seq_and_persists_on_turn_end() {
        let store = tmp_store();
        let workspace = crate::workspace::create(&store, "w".into(), std::env::temp_dir().to_string_lossy().into()).unwrap();
        let session = crate::session::create(
            &store,
            workspace.id,
            "bot".into(),
            "A".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .unwrap();
        let hub = TranscriptHub::new(store.clone());
        hub.append_user(&session.id, "hi", false, None, None);
        hub.apply(&session.id, HarnessEvent::MessageDelta { text: "ok".into() });
        let seq = hub.apply(&session.id, HarnessEvent::TurnCompleted { usage: None });
        assert_eq!(seq, 3);
        let snap = hub.window(&session.id, None, None);
        assert_eq!(snap.blocks.iter().filter(|b| b.role == BlockRole::Assistant).count(), 1);
        let stored = store.with(|conn| crate::messages::all(conn, &session.id)).expect("read back");
        assert!(stored.iter().any(|block| block.text == "ok"));
    }

    /// The row carries the last message, and whoever shows it hears when it changes: not while a
    /// reply is still streaming.
    #[test]
    fn the_session_is_told_of_a_new_last_message() {
        let store = tmp_store();
        let id = super::review_tests::bot(&store);
        let told = Arc::new(Mutex::new(Vec::new()));
        let (heard, rows) = (told.clone(), store.clone());
        store.set_listener(Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                let row = session::get_listed(&rows, id.to_string()).unwrap().unwrap();
                heard.lock().unwrap().push(row.last_message.map(|last| last.text));
            }
        }));
        let hear = || std::mem::take(&mut *told.lock().unwrap());
        let hub = TranscriptHub::new(store.clone());
        hub.append_user(&id, "check the deploy", false, None, None);
        assert_eq!(hear(), [Some("check the deploy".to_string())]);

        hub.apply(&id, HarnessEvent::MessageDelta { text: "It is green.".into() });
        hub.flush(&id);
        assert_eq!(hear(), []);
        assert_eq!(session::get_listed(&store, id.clone()).unwrap().unwrap().last_message.unwrap().text, "check the deploy");

        hub.apply(&id, HarnessEvent::MessageCompleted {});
        hub.apply(&id, HarnessEvent::TurnCompleted { usage: None });
        assert_eq!(hear(), [Some("It is green.".to_string())]);

        // A new hub reads where the last one left it, and has nothing to say.
        let again = TranscriptHub::new(store.clone());
        again.append_system(&id, "Stopped", crew_protocol::NoteKind::Note);
        assert_eq!(hear(), []);
        let listed = session::list(&store, session::get(&store, id.clone()).unwrap().unwrap().workspace_id).unwrap();
        assert_eq!(listed[0].last_message.as_ref().map(|last| last.from.as_str()), Some("agent"));
    }

    /// A list of subagents says since when each works and at what, and hears of it only when it changes.
    #[test]
    fn a_subagents_turn_is_told_step_by_step() {
        #[derive(Default)]
        struct Heard(Mutex<Vec<Option<SessionTurn>>>);
        impl TranscriptEvents for Heard {
            fn apply(&self, _: &str, _: u64, _: &HarnessEvent) {}
            fn status(&self, _: &str, _: &str, _: Option<&str>, _: i64) {}
            fn turn(&self, _: &str, turn: Option<&SessionTurn>) {
                self.0.lock().unwrap().push(turn.cloned());
            }
        }
        let store = tmp_store();
        let bot = super::review_tests::bot(&store);
        let child = super::review_tests::bot(&store);
        store
            .with(|conn| {
                conn.execute("UPDATE sessions SET kind = 'child', bot_id = NULL, parent_id = ?1 WHERE id = ?2", [&bot, &child])
            })
            .unwrap();
        let heard = Arc::new(Heard::default());
        let hub = TranscriptHub::new(store.clone());
        hub.set_events(heard.clone());
        let hear = || std::mem::take(&mut *heard.0.lock().unwrap());
        let listed = || session::get_listed(&store, child.clone()).unwrap().unwrap().turn;
        let command = |output: Option<&str>| ToolDetail::Command {
            command: "cargo test".into(),
            description: Some("Run the tests".into()),
            exit_code: None,
            output: output.map(str::to_string),
        };
        let start = |call: &str| HarnessEvent::ToolStarted {
            call_id: call.into(),
            name: "Bash".into(),
            title: "cargo test".into(),
            detail: Some(command(None)),
        };
        let end = |call: &str| HarnessEvent::ToolUpdated {
            call_id: call.into(),
            title: None,
            status: Some(ToolStatus::Completed),
            detail: Some(command(Some("ok"))),
        };

        hub.set_status(&bot, "working", None);
        hub.apply(&bot, start("b1"));
        assert_eq!(hear(), []);

        hub.append_user(&child, "test it", false, None, None);
        hub.set_status(&child, "working", None);
        let began = listed().expect("a turn");
        assert_eq!((hear(), began.step.clone()), (vec![Some(began.clone())], None));

        hub.apply(&child, HarnessEvent::ReasoningDelta { text: "Let me".into() });
        hub.apply(&child, HarnessEvent::ReasoningDelta { text: " see".into() });
        let told = hear();
        assert_eq!(told.len(), 1, "{told:?}");
        let step = told[0].as_ref().unwrap().step.as_ref().unwrap();
        assert_eq!((step.role.clone(), step.text.as_str()), (crew_protocol::BlockRole::Reasoning, ""));

        // Two calls at once: the first runs until it ends. Asking for permission is part of the turn.
        hub.apply(&child, start("c1"));
        hub.apply(&child, start("c2"));
        hub.set_status(&child, "needs-input", None);
        hub.set_status(&child, "working", None);
        hub.apply(&child, end("c1"));
        hub.apply(&child, end("c2"));
        let told: Vec<_> = hear().into_iter().map(|turn| turn.unwrap()).collect();
        let calls: Vec<_> = told.iter().map(|turn| turn.step.as_ref().unwrap().tool.as_ref().unwrap()).collect();
        assert_eq!(calls.iter().map(|tool| tool.call_id.as_str()).collect::<Vec<_>>(), ["c1", "c2"]);
        assert_eq!(calls[0].detail, Some(command(None)));
        assert!(told.iter().all(|turn| turn.started_at == began.started_at));
        assert_eq!(listed().as_ref(), told.last());

        hub.set_status(&child, "done", None);
        assert_eq!((hear(), listed()), (vec![None], None));
    }

    /// A subagent's row says what all its turns spent, once one ends that says, and is told anew after each.
    #[test]
    fn a_subagents_row_says_the_tokens_of_all_its_turns() {
        let store = tmp_store();
        let bot = super::review_tests::bot(&store);
        let child = super::review_tests::bot(&store);
        store
            .with(|conn| {
                conn.execute("UPDATE sessions SET kind = 'child', bot_id = NULL, parent_id = ?1 WHERE id = ?2", [&bot, &child])
            })
            .unwrap();
        let hub = TranscriptHub::new(store.clone());
        let heard = Arc::new(Mutex::new(Vec::new()));
        let (rows, heard_too, of) = (store.clone(), heard.clone(), child.clone());
        store.set_listener(Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                if id == of {
                    heard_too.lock().unwrap().push(session::get_listed(&rows, id.to_string()).unwrap().unwrap().tokens);
                }
            }
        }));
        let turn = |id: &str, cursor: i64, input: Option<u64>, output: Option<u64>| {
            heard.lock().unwrap().clear();
            hub.append_user(id, "go on", false, None, None);
            hub.set_status(id, "working", None);
            hub.apply(id, HarnessEvent::MessageDelta { text: "Done.".into() });
            hub.apply(id, HarnessEvent::MessageCompleted {});
            let usage = crew_protocol::TurnUsage { input_tokens: input, output_tokens: output, ..Default::default() };
            hub.apply(id, HarnessEvent::TurnCompleted { usage: Some(usage) });
            hub.set_status(id, "done", None);
            crate::session_events::record(&store, id, cursor, "turn", "completed", "Done.", None).unwrap();
            let last = heard.lock().unwrap().last().copied();
            last.flatten()
        };

        // A provider that does not say leaves it with no figure, never a zero.
        assert_eq!(turn(&child, 2, None, None), None);
        assert_eq!(turn(&child, 4, Some(31_400), Some(1_020)), Some(32_420));
        assert_eq!(turn(&child, 6, Some(8_000), None), Some(40_420));
        assert_eq!(hub.read(&child, crate::blocks::spend_of_all_work).0, Some(40_420));

        // Whoever else lists it reads the same, and nobody but a subagent carries one.
        turn(&bot, 2, Some(5_000), Some(50));
        let workspace = session::get(&store, child.clone()).unwrap().unwrap().workspace_id;
        let listed = session::list(&store, workspace).unwrap();
        let tokens = |id: &str| listed.iter().find(|row| row.id == id).and_then(|row| row.tokens);
        assert_eq!((tokens(&child), session::get_listed(&store, bot).unwrap().unwrap().tokens), (Some(40_420), None));
    }

    #[test]
    fn an_unnamed_session_is_listed_by_what_was_first_said_in_it() {
        let store = tmp_store();
        let workspace = crate::workspace::create(&store, "w".into(), std::env::temp_dir().to_string_lossy().into()).unwrap();
        let name = session::PLACEHOLDER_NAME.to_string();
        let id = session::create(
            &store,
            workspace.id,
            "terminal".into(),
            name.clone(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .unwrap()
        .id;
        let listed = || session::get_listed(&store, id.clone()).unwrap().unwrap().name;
        assert_eq!(listed(), name);
        let hub = TranscriptHub::new(store.clone());
        hub.append_user(&id, "**Fix** the [login](https://x.y)\nand be quick", false, None, None);
        hub.append_user(&id, "and the footer", false, None, None);
        assert_eq!(listed(), "Fix the login");
        // Unnamed still, so the provider's name takes over.
        assert_eq!(session::get(&store, id.clone()).unwrap().unwrap().name, name);
        session::adopt_answered_title(&store, id.clone(), "Login fix".into()).unwrap();
        assert_eq!(listed(), "Login fix");
    }

    #[test]
    fn a_tool_that_ends_keeps_how_long_it_took() {
        let store = tmp_store();
        let id = super::review_tests::bot(&store);
        let hub = TranscriptHub::new(store.clone());
        let started = |call: &str| HarnessEvent::ToolStarted {
            call_id: call.into(),
            name: "bash".into(),
            title: "ls".into(),
            detail: None,
        };
        let ended = |call: &str| HarnessEvent::ToolUpdated {
            call_id: call.into(),
            title: None,
            status: Some(ToolStatus::Completed),
            detail: None,
        };
        hub.apply(&id, started("c1"));
        hub.apply(&id, started("c2"));
        thread::sleep(Duration::from_millis(20));
        hub.apply(&id, ended("c1"));
        hub.apply(&id, HarnessEvent::TurnCompleted { usage: None });
        let stored = store.with(|conn| crate::messages::all(conn, &id)).unwrap();
        let took: Vec<_> = stored.iter().map(|block| block.tool.as_ref().unwrap().duration_ms).collect();
        assert!(took[0].is_some_and(|ms| (20..5_000).contains(&ms)), "{took:?}");
        // Nobody saw the other end.
        assert_eq!(took[1], None);
    }

    #[test]
    fn a_bots_last_words_are_its_message_once_the_turn_is_over() {
        let store = tmp_store();
        let id = super::review_tests::bot(&store);
        let workspace = session::get(&store, id.clone()).unwrap().unwrap().workspace_id;
        let listed = || session::list(&store, workspace.clone()).unwrap()[0].last_message.clone().map(|last| last.text);
        let told = Arc::new(Mutex::new(Vec::new()));
        let (heard, rows) = (told.clone(), store.clone());
        store.set_listener(Arc::new(move |what| {
            if let crate::store::Changed::Session(id) = what {
                let row = session::get_listed(&rows, id.to_string()).unwrap().unwrap();
                heard.lock().unwrap().push(row.last_message.map(|last| last.text));
            }
        }));
        let hub = TranscriptHub::new(store.clone());
        hub.append_user(&id, "check", false, None, None);
        hub.set_status(&id, "working", None);
        hub.apply(&id, HarnessEvent::MessageDelta { text: "It is green.".into() });
        hub.apply(&id, HarnessEvent::MessageCompleted {});
        hub.apply(&id, HarnessEvent::TurnCompleted { usage: None });
        assert_eq!(listed().as_deref(), Some("check"));
        hub.set_status(&id, "done", None);
        assert_eq!(listed().as_deref(), Some("It is green."));
        assert_eq!(*told.lock().unwrap(), [Some("check".to_string()), Some("It is green.".to_string())]);
        // A write from anywhere else is read again too.
        store.with(|conn| conn.execute("DELETE FROM messages WHERE session_id = ?1 AND pos > 1", [&id])).unwrap();
        assert_eq!(listed().as_deref(), Some("check"));
        assert_eq!(session::get(&store, id.clone()).unwrap().unwrap().last_message, None);
    }

    /// Whatever the provider, a request settled passes through `apply`, and the trace says
    /// which one and how: ids and the outcome, never what was asked or the answers given.
    #[test]
    fn a_settled_request_is_traced_by_its_ids_and_outcome_only() {
        crate::trace::capture::install();
        let hub = TranscriptHub::new(tmp_store());
        let session = format!("settled-{}", uuid::Uuid::new_v4());
        hub.apply(&session, HarnessEvent::ApprovalResolved { request_id: 7, decision: ApprovalResolution::Always });
        hub.apply(
            &session,
            HarnessEvent::QuestionResolved {
                request_id: 8,
                answers: Some(HashMap::from([("q".into(), "SECRET-ANSWER".into())])),
            },
        );
        hub.apply(&session, HarnessEvent::QuestionResolved { request_id: 9, answers: None });
        let settled = crate::trace::capture::find("request.settled", "session_id", &session);
        let seen: Vec<_> = settled
            .iter()
            .map(|line| (line.get("request_id").unwrap(), line.get("kind").unwrap(), line.get("decision"), line.get("answered")))
            .collect();
        assert_eq!(
            seen,
            [
                ("7", "approval", Some("Always"), None),
                ("8", "question", None, Some("true")),
                ("9", "question", None, Some("false"))
            ]
        );
        assert!(settled.iter().all(|line| line.level == tracing::Level::INFO));
        assert!(settled.iter().all(|line| line.fields.values().all(|value| !value.contains("SECRET"))));
    }

    /// A live reading takes a number in the counter and reaches the windows,
    /// and leaves the transcript as it was: no block, nothing to save.
    #[test]
    fn a_live_event_is_heard_by_the_windows_and_never_saved() {
        let store = tmp_store();
        let workspace = crate::workspace::create(&store, "w".into(), std::env::temp_dir().to_string_lossy().into()).unwrap();
        let session = crate::session::create(
            &store,
            workspace.id,
            "bot".into(),
            "A".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .unwrap();
        let hub = TranscriptHub::new(store.clone());
        let heard = Arc::new(crate::turns::Applied::default());
        hub.set_events(heard.clone());
        hub.append_user(&session.id, "hi", false, None, None);
        hub.flush(&session.id);
        let before = hub.window(&session.id, None, None);
        let seq = hub.emit_live(
            &session.id,
            HarnessEvent::ContextUpdated { used: 10, window: Some(100), auto_compact_at: None, stale: None, reset: None },
        );
        assert_eq!(seq, before.seq + 1);
        assert_eq!(hub.window(&session.id, None, None).seq, seq);
        assert_eq!(hub.window(&session.id, None, None).blocks, before.blocks);
        assert!(matches!(heard.take().last(), Some(HarnessEvent::ContextUpdated { used: 10, .. })));
        // Nothing is unsaved, so a flush has nothing to write.
        assert!(!hub.lock().get(&session.id).expect("row").dirty);
        let stored = store.with(|conn| crate::messages::all(conn, &session.id)).expect("read back");
        assert_eq!(stored.len(), before.blocks.len());
    }
}

#[cfg(test)]
mod review_tests {
    use super::*;
    use crate::store::Store;

    pub(super) fn tmp_store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-flush-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        Store::open(dir.join("crew.sqlite3")).expect("store")
    }

    pub(super) fn bot(store: &Store) -> String {
        let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        let _ = std::fs::create_dir_all(&root);
        let workspace = crate::workspace::create(store, "w".into(), root.to_string_lossy().into()).unwrap();
        crate::session::create(
            store,
            workspace.id,
            "bot".into(),
            "A".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .unwrap()
        .id
    }

    /// `flush` clones the blocks under the lock and writes them outside it, so
    /// two flushes can be in flight at once and the older one can land last.
    /// Every event here is one the hub flushes immediately, which is what a
    /// provider stream and a turn ending do at the same moment.
    #[test]
    fn concurrent_flushes_do_not_lose_blocks() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());

        let threads: Vec<_> = (0..6)
            .map(|t| {
                let hub = hub.clone();
                let id = id.clone();
                thread::spawn(move || {
                    for n in 0..50 {
                        hub.append_system(&id, &format!("line {t}-{n}"), crew_protocol::NoteKind::Note);
                    }
                })
            })
            .collect();
        for handle in threads {
            handle.join().expect("thread");
        }
        hub.flush(&id);

        // An explicit limit: the default window is a page, and this compares
        // everything the hub holds against everything that landed.
        let live = hub.window(&id, Some(MAX_WINDOW), None).blocks.len();
        let rows = store.with(|conn| crate::messages::count(conn, &id)).expect("count") as usize;
        assert_eq!(rows, live, "the messages table holds {rows} of {live} blocks");
    }

    /// `flush` clears `dirty` before it writes, so a write that fails is never
    /// retried. Nothing else marks the session dirty again, and a turn that has
    /// just ended has no further events coming.
    #[test]
    fn a_flush_that_could_not_write_is_tried_again() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        hub.append_system(&id, "first", crew_protocol::NoteKind::Note);

        store.with(|conn| conn.pragma_update(None, "query_only", true)).expect("read only");
        hub.append_system(&id, "second", crew_protocol::NoteKind::Note);
        store.with(|conn| conn.pragma_update(None, "query_only", false)).expect("writable");

        hub.flush(&id);
        let stored = store.with(|conn| crate::messages::all(conn, &id)).expect("read back");
        assert!(
            stored.iter().any(|block| block.text == "second"),
            "the block whose write failed is gone from disk for good: {:?}",
            stored.iter().map(|b| b.text.clone()).collect::<Vec<_>>()
        );
    }
}

#[cfg(test)]
mod window_tests {
    use super::*;
    use crate::blocks::new_block;
    use crate::store::Store;
    use crew_protocol::BlockRole;

    fn tmp_store() -> Store {
        let dir = crate::test_dir::root().join(format!("crew-window-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        Store::open(dir.join("crew.sqlite3")).expect("store")
    }

    pub(super) fn bot(store: &Store) -> String {
        let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
        let _ = std::fs::create_dir_all(&root);
        let workspace = crate::workspace::create(store, "w".into(), root.to_string_lossy().into()).unwrap();
        crate::session::create(
            store,
            workspace.id,
            "bot".into(),
            "A".into(),
            "claude".into(),
            "m".into(),
            "".into(),
            "ask".into(),
        )
        .unwrap()
        .id
    }

    fn lines(hub: &TranscriptHub, session_id: &str, count: usize) {
        for n in 1..=count {
            hub.append_system(session_id, &format!("line {n}"), crew_protocol::NoteKind::Note);
        }
    }

    fn texts(page: &MessagePage) -> Vec<String> {
        page.blocks.iter().map(|block| block.text.clone()).collect()
    }

    #[test]
    fn a_window_is_the_last_blocks_with_their_positions() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store);
        lines(&hub, &id, 10);

        let page = hub.window(&id, Some(3), None);
        assert_eq!(texts(&page), vec!["line 8", "line 9", "line 10"]);
        assert_eq!(page.from_pos, 8);
        assert_eq!(page.to_pos, 10);
        assert!(page.more, "seven blocks sit before the window");
    }

    #[test]
    fn the_default_window_is_the_last_two_hundred_blocks() {
        let store = tmp_store();
        let id = bot(&store);
        let blocks: Vec<Block> = (1..=250).map(|n| new_block(BlockRole::Assistant, format!("line {n}"))).collect();
        store.with(|conn| crate::messages::sync(conn, &id, &blocks, &mut Vec::new())).expect("seed");

        let hub = TranscriptHub::new(store);
        let page = hub.window(&id, None, None);
        assert_eq!(page.blocks.len(), 200);
        assert_eq!(page.from_pos, 51);
        assert_eq!(page.to_pos, 250);
        assert!(page.more);
    }

    #[test]
    fn a_window_pages_backwards_without_a_gap_or_an_overlap() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store);
        lines(&hub, &id, 10);

        let last = hub.window(&id, Some(4), None);
        let earlier = hub.window(&id, Some(4), Some(last.from_pos));
        assert_eq!(earlier.to_pos + 1, last.from_pos, "the two pages do not meet");
        assert_eq!(texts(&earlier), vec!["line 3", "line 4", "line 5", "line 6"]);
        assert!(earlier.more);

        let first = hub.window(&id, Some(4), Some(earlier.from_pos));
        assert_eq!(texts(&first), vec!["line 1", "line 2"]);
        assert_eq!(first.from_pos, 1);
        assert!(!first.more);

        let walked: Vec<String> = texts(&first).into_iter().chain(texts(&earlier)).chain(texts(&last)).collect();
        assert_eq!(walked, texts(&hub.window(&id, Some(10), None)));
    }

    #[test]
    fn a_transcript_shorter_than_the_limit_says_there_is_nothing_older() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store);
        lines(&hub, &id, 2);

        let page = hub.window(&id, Some(50), None);
        assert_eq!(page.blocks.len(), 2);
        assert_eq!(page.from_pos, 1);
        assert_eq!(page.to_pos, 2);
        assert!(!page.more);
    }

    #[test]
    fn an_empty_transcript_answers_an_empty_page() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store);

        let page = hub.window(&id, None, None);
        assert!(page.blocks.is_empty());
        assert_eq!(page.from_pos, 0);
        assert_eq!(page.to_pos, 0);
        assert!(!page.more);

        // And so does a page asked for from before the first block.
        let nothing_older = hub.window(&id, None, Some(1));
        assert!(nothing_older.blocks.is_empty());
        assert!(!nothing_older.more);
    }

    /// The reason the window is served from the hub: a turn in flight holds
    /// blocks that will not reach `messages` for up to `SAVE_MS`. Writing is
    /// turned off here, so a window read from the table could not hold the
    /// streamed block by any timing.
    #[test]
    fn the_window_shows_a_block_that_has_not_reached_the_table() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        hub.append_system(&id, "flushed", crew_protocol::NoteKind::Note);

        store.with(|conn| conn.pragma_update(None, "query_only", true)).expect("read only");
        hub.apply(&id, HarnessEvent::MessageDelta { text: "still streaming".into() });

        let page = hub.window(&id, None, None);
        assert_eq!(texts(&page), vec!["flushed", "still streaming"]);
        assert_eq!(page.to_pos, 2);
        let stored = store.with(|conn| crate::messages::count(conn, &id)).expect("count");
        assert_eq!(stored, 1, "sanity: the table already holds the unflushed block");

        store.with(|conn| conn.pragma_update(None, "query_only", false)).expect("writable");
    }

    #[test]
    fn the_window_carries_the_live_state_the_hub_holds() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store);
        hub.set_status(&id, "working", None);
        let seq = hub.apply(&id, HarnessEvent::MessageDelta { text: "thinking".into() });

        let page = hub.window(&id, Some(1), None);
        assert_eq!(page.seq, seq);
        assert_eq!(page.status, "working");
        assert!(page.working);

        hub.set_status(&id, "idle", None);
        let done = hub.window(&id, Some(1), None);
        assert_eq!(done.status, "idle");
        assert!(!done.working);
        assert_eq!(done.seq, seq, "reading a window is not an event");
    }
}

#[cfg(test)]
mod cost_tests {
    use super::review_tests::{bot, tmp_store};
    use super::*;
    use crew_protocol::{BlockTool, ToolDetail, ToolStatus};

    fn tool_block(n: usize) -> Block {
        let mut block = crate::blocks::new_block(crew_protocol::BlockRole::Tool, format!("bash {n}"));
        block.tool = Some(BlockTool {
            call_id: format!("c{n}"),
            name: "Bash".into(),
            title: format!("bash {n}"),
            status: ToolStatus::Completed,
            detail: Some(ToolDetail::Command {
                command: format!("echo {n}"),
                description: None,
                exit_code: Some(0),
                output: Some("x".repeat(2048)),
            }),
            duration_ms: None,
        });
        block
    }

    /// What one streamed delta costs on a long transcript. `blocks_json` is
    /// rewritten whole every flush, so this is the number to beat.
    #[test]
    fn what_a_flush_costs_on_a_long_transcript() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        {
            let mut map = hub.lock();
            let row = map.entry(id.clone()).or_insert_with(|| hub.hydrate(&id));
            row.blocks = (0..500).map(tool_block).collect();
            row.dirty = true;
        }
        hub.flush(&id);

        let before = store.with(|conn| Ok(conn.total_changes())).expect("changes");
        let start = std::time::Instant::now();
        for n in 0..5 {
            hub.apply(&id, HarnessEvent::MessageDelta { text: format!("{n}") });
            hub.flush(&id);
        }
        let each = start.elapsed() / 5;
        let incremental = store.with(|conn| Ok(conn.total_changes())).expect("changes") - before;

        // What the same five flushes would cost if the diff stopped working.
        // The count includes what the FTS triggers write, which is why this
        // compares the two shapes rather than asserting an exact number.
        let blocks = hub.window(&id, Some(MAX_WINDOW), None).blocks;
        let before = store.with(|conn| Ok(conn.total_changes())).expect("changes");
        for _ in 0..5 {
            store.with(|conn| crate::messages::sync(conn, &id, &blocks, &mut Vec::new())).expect("rewrite");
        }
        let full = store.with(|conn| Ok(conn.total_changes())).expect("changes") - before;

        println!(
            "five flushes on a 500-block transcript: {each:?} each, {incremental} rows against \
             {full} for the same five as a full rewrite"
        );
        // Rows, not wall clock: a clock is too loose to tell a whole-transcript
        // rewrite from an incremental one, and too tight on a loaded machine.
        assert!(
            incremental * 10 < full,
            "a flush wrote {incremental} rows where a full rewrite writes {full}: the diff is not working"
        );
    }
}

/// Adversarial review of A5/A6. Added by review; no production code is touched.
#[cfg(test)]
mod window_review {
    use super::review_tests::{bot, tmp_store};
    use super::*;
    use crew_protocol::{BlockTool, ToolDetail, ToolStatus};

    fn tool_block(n: usize) -> Block {
        let mut block = crate::blocks::new_block(crew_protocol::BlockRole::Tool, format!("bash {n}"));
        block.tool = Some(BlockTool {
            call_id: format!("c{n}"),
            name: "Bash".into(),
            title: format!("bash {n}"),
            status: ToolStatus::Completed,
            detail: Some(ToolDetail::Command {
                command: format!("echo {n}"),
                description: None,
                exit_code: Some(0),
                output: Some("x".repeat(2048)),
            }),
            duration_ms: None,
        });
        block
    }

    pub(super) fn seed(store: &Store, id: &str, count: usize) -> Vec<Block> {
        let blocks: Vec<Block> = (0..count).map(tool_block).collect();
        store.with(|conn| crate::messages::sync(conn, id, &blocks, &mut Vec::new())).expect("seed");
        blocks
    }

    fn asked(id: &str, limit: u32, steps: Option<bool>, max_bytes: Option<u32>) -> TranscriptTail {
        TranscriptTail { session_id: id.into(), limit: Some(limit), before_pos: None, steps, max_bytes }
    }

    fn weight(blocks: &[Block]) -> usize {
        blocks.iter().map(|block| serde_json::to_vec(block).expect("json").len()).sum()
    }

    #[test]
    fn a_page_weighs_no_more_than_it_was_asked_to() {
        let store = tmp_store();
        let id = bot(&store);
        let blocks = seed(&store, &id, 40);
        let hub = TranscriptHub::new(store);
        let page = hub.light_page(&asked(&id, 30, None, Some(10_000))).expect("page");
        let held = page.blocks.len();
        assert_eq!(page.blocks, blocks[40 - held..], "the end of the chat, whole");
        assert!(weight(&page.blocks) <= 10_000 && weight(&blocks[39 - held..]) > 10_000, "as many as fit");
        assert_eq!((page.from_pos, page.to_pos, page.more), (41 - held as i64, 40, true));

        // Going back from there leaves nothing out.
        let before = TranscriptTail { before_pos: Some(page.from_pos), ..asked(&id, 30, None, Some(10_000)) };
        assert_eq!(hub.light_page(&before).expect("before").to_pos, page.from_pos - 1);

        let one = hub.light_page(&asked(&id, 30, None, Some(1))).expect("one");
        assert_eq!((one.blocks.len(), one.from_pos, one.more), (1, 40, true), "one that weighs more goes alone");
        let all = hub.light_page(&asked(&id, 40, None, Some(1_000_000))).expect("all");
        assert_eq!((all.blocks.len(), all.from_pos, all.more), (40, 1, false));
        assert!(hub.light_page(&asked(&bot(&tmp_store()), 40, None, Some(1))).expect("empty").blocks.is_empty());
    }

    #[test]
    fn the_steps_of_a_subagent_go_only_to_whoever_draws_them() {
        let store = tmp_store();
        let id = bot(&store);
        let mut call = tool_block(0);
        call.tool.as_mut().expect("tool").detail = Some(ToolDetail::Agent {
            description: "look".into(),
            agent_type: None,
            prompt: None,
            output: Some("found".into()),
            background: None,
            state: None,
            activity: None,
            steps: Some((1..50).map(tool_block).collect()),
            thread: None,
        });
        let blocks = vec![call];
        store.with(|conn| crate::messages::sync(conn, &id, &blocks, &mut Vec::new())).expect("seed");
        let hub = TranscriptHub::new(store);
        let light = hub.light_page(&asked(&id, 5, Some(false), None)).expect("light");
        assert!(weight(&light.blocks) < 1_000);
        let Some(ToolDetail::Agent { steps: None, output, .. }) =
            light.blocks[0].tool.as_ref().and_then(|tool| tool.detail.as_ref())
        else {
            panic!("the call stays, with no steps");
        };
        assert_eq!(output.as_deref(), Some("found"));
        // A window from before asks for nothing, and what the hub holds is whole.
        assert_eq!(hub.light_page(&asked(&id, 5, None, None)).expect("whole").blocks, blocks);
    }

    /// What `hydrate` leaves behind has to match what is on disk, or the first
    /// flush of every session rewrites a transcript that never changed. This is
    /// the deterministic half of the test above.
    #[test]
    fn hydrate_agrees_with_the_rows_it_read() {
        let store = tmp_store();
        let id = bot(&store);
        seed(&store, &id, 40);
        let row = TranscriptHub::new(store.clone()).hydrate(&id);
        let stored = store.with(|conn| crate::messages::fingerprints(conn, &id)).expect("fingerprints");
        assert_eq!(row.synced, stored, "a fresh hub would rewrite rows that never moved");
    }

    /// A window bigger than the ceiling comes back truncated — that is what a
    /// ceiling is — but it has to say where it actually starts and that there
    /// is more, because that is what a caller pages from. A reader who walked
    /// back through history and then resyncs depends on it.
    #[test]
    fn a_window_larger_than_the_ceiling_says_where_it_starts() {
        let store = tmp_store();
        let id = bot(&store);
        seed(&store, &id, 1000);
        let hub = TranscriptHub::new(store);

        let page = hub.window(&id, Some(600), None);
        assert_eq!(page.blocks.len(), MAX_WINDOW as usize);
        assert_eq!(page.from_pos, 501, "the page does not say where it begins");
        assert_eq!(page.to_pos, 1000);
        assert!(page.more, "500 blocks sit before it and the page denies it");
        // Which is enough to walk back to what was asked for.
        let earlier = hub.window(&id, Some(600), Some(page.from_pos));
        assert_eq!(earlier.to_pos, 500);
    }

    /// `hydrate` used to read every row into blocks and then call
    /// `fingerprints`, which is `all()` a second time: opening one chat parsed
    /// the whole transcript twice.
    ///
    /// An instrument, not an assertion — `cargo test -- --ignored --nocapture`.
    /// The saving is one read of the rows, and in a debug build that is ~13 ms
    /// inside a ~215 ms measurement dominated by hashing: less than the noise
    /// of a neighbouring test. What guards the change is that `hydrate` no
    /// longer calls `fingerprints` at all, which is five lines away.
    #[test]
    #[ignore]
    fn hydrating_a_session_reads_the_transcript_once() {
        let store = tmp_store();
        let id = bot(&store);
        seed(&store, &id, 2000);
        let hub = TranscriptHub::new(store.clone());

        // The best of a few runs each: the tests run in parallel, and a
        // neighbour hogging a core is not a regression.
        let best = |mut work: Box<dyn FnMut()>| {
            (0..3)
                .map(|_| {
                    let start = std::time::Instant::now();
                    work();
                    start.elapsed()
                })
                .min()
                .expect("a run")
        };

        let read_once = best(Box::new(|| {
            let rows = store.with(|conn| crate::messages::all(conn, &id)).expect("all");
            assert_eq!(rows.len(), 2000);
        }));
        let hydrated = best(Box::new(|| {
            assert_eq!(hub.hydrate(&id).blocks.len(), 2000);
        }));
        // What the old shape cost: the read, then the same read again to
        // fingerprint it.
        let read_twice = best(Box::new(|| {
            let _ = store.with(|conn| crate::messages::all(conn, &id)).expect("all");
            let _ = store.with(|conn| crate::messages::fingerprints(conn, &id)).expect("fingerprints");
        }));

        println!("2000 blocks — one read: {read_once:?}; hydrate: {hydrated:?}; read twice: {read_twice:?}");
        assert!(hydrated < read_twice, "hydrate cost more than reading the rows twice");
    }
}

#[cfg(test)]
mod window_cost_tests {
    use super::review_tests::{bot, tmp_store};
    use super::*;

    /// A page is a page. `window` used to clone the whole transcript before
    /// slicing 200 out of it, so every read of a chat — every resync, every
    /// page of history — copied the conversation.
    ///
    /// An instrument: `cargo test -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn a_window_does_not_cost_the_whole_transcript() {
        let big = tmp_store();
        let big_id = bot(&big);
        super::window_review::seed(&big, &big_id, 4000);
        let big_hub = TranscriptHub::new(big.clone());
        let _ = big_hub.window(&big_id, None, None);

        let small = tmp_store();
        let small_id = bot(&small);
        super::window_review::seed(&small, &small_id, 200);
        let small_hub = TranscriptHub::new(small.clone());
        let _ = small_hub.window(&small_id, None, None);

        let best = |mut work: Box<dyn FnMut()>| {
            (0..20)
                .map(|_| {
                    let start = std::time::Instant::now();
                    work();
                    start.elapsed()
                })
                .min()
                .expect("a run")
        };
        let wide = best(Box::new(|| {
            assert_eq!(big_hub.window(&big_id, None, None).blocks.len(), 200);
        }));
        let narrow = best(Box::new(|| {
            assert_eq!(small_hub.window(&small_id, None, None).blocks.len(), 200);
        }));
        println!("a 200-block window: {narrow:?} on 200 blocks, {wide:?} on 4000");
    }
}

/// Letting go of what is at rest. Each test is a way a message could be lost, doubled or hidden.
#[cfg(test)]
mod rest_tests {
    use super::review_tests::{bot, tmp_store};
    use super::*;
    use crew_protocol::{BlockRole, NoteKind};

    #[derive(Default)]
    struct Heard(Mutex<HashMap<String, Vec<u64>>>);

    impl TranscriptEvents for Heard {
        fn apply(&self, session_id: &str, seq: u64, _: &HarnessEvent) {
            self.0.lock().unwrap().entry(session_id.into()).or_default().push(seq);
        }
        fn status(&self, _: &str, _: &str, _: Option<&str>, _: i64) {}
    }

    fn held(hub: &TranscriptHub, id: &str) -> Held {
        hub.lock().get(id).expect("row").held
    }

    fn texts(blocks: &[Block]) -> Vec<&str> {
        blocks.iter().map(|block| block.text.as_str()).collect()
    }

    fn stored(store: &Store, id: &str) -> Vec<Block> {
        store.with(|conn| crate::messages::all(conn, id)).unwrap()
    }

    fn say(hub: &TranscriptHub, id: &str, text: &str) -> u64 {
        hub.apply(
            id,
            HarnessEvent::SystemMessage { text: text.into(), letter_id: None, kind: Some(NoteKind::Note), confirm: None },
        )
    }

    /// A window, here or on another machine, holds a page and the number of its last event. Neither
    /// moves, and the next event is the next number: with a new count it would read its page again.
    #[test]
    fn a_window_cannot_tell_that_a_chat_rested() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        hub.append_user(&id, "hi", false, None, None);
        hub.apply(&id, HarnessEvent::MessageDelta { text: "ok".into() });
        hub.apply(&id, HarnessEvent::MessageCompleted {});
        hub.set_status(&id, "done", None);
        let before = hub.window(&id, None, None);
        assert_eq!(hub.rest(Duration::ZERO), 1);
        assert_eq!((held(&hub, &id), hub.lock()[&id].blocks.capacity()), (Held::Resting, 0));
        let after = hub.window(&id, None, None);
        assert_eq!(after.blocks, before.blocks);
        assert_eq!((after.seq, after.status.as_str(), after.to_pos), (before.seq, "done", before.to_pos));
        hub.rest(Duration::ZERO);
        assert_eq!(say(&hub, &id, "more"), before.seq + 1);
        assert_eq!(texts(&stored(&store, &id)), ["hi", "ok", "more"]);
        // An event that is no block counts too.
        hub.rest(Duration::ZERO);
        let used = HarnessEvent::ContextUpdated { used: 1, window: None, auto_compact_at: None, stale: None, reset: None };
        assert_eq!(hub.emit_live(&id, used), before.seq + 2);
    }

    #[test]
    fn only_what_is_over_saved_and_not_asked_for_rests() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        assert_eq!(hub.rest(Duration::from_secs(60)), 0, "somebody has just asked for it");
        // Said, and on disk only in 600 ms.
        hub.apply(&id, HarnessEvent::MessageDelta { text: "not saved".into() });
        assert_eq!(hub.rest(Duration::ZERO), 0);
        hub.flush(&id);
        for status in ["working", "needs-input"] {
            hub.set_status(&id, status, None);
            assert_eq!(hub.rest(Duration::ZERO), 0, "{status}");
        }
        hub.set_status(&id, "idle", None);
        hub.set_working(&id, true);
        assert_eq!(hub.rest(Duration::ZERO), 0);
        hub.set_working(&id, false);
        assert_eq!(hub.rest(Duration::ZERO), 1);
        assert_eq!(hub.rest(Duration::ZERO), 0, "it rests already");
    }

    /// The flush takes the blocks, says there is nothing unsaved, and writes: until it has, the table is behind.
    #[test]
    fn a_chat_does_not_rest_while_it_is_being_written() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        hub.apply(&id, HarnessEvent::MessageDelta { text: "two".into() });
        let writing = store
            .with(|_| {
                // The write waits for this connection.
                let flush = thread::spawn({
                    let (hub, id) = (hub.clone(), id.clone());
                    move || hub.flush(&id)
                });
                while hub.lock()[&id].dirty {
                    thread::yield_now();
                }
                assert_eq!(hub.rest(Duration::ZERO), 0);
                Ok(flush)
            })
            .unwrap();
        writing.join().unwrap();
        assert_eq!(hub.rest(Duration::ZERO), 1);
        assert_eq!(texts(&hub.window(&id, None, None).blocks), ["one", "two"]);
    }

    /// What is not in the table as it is in memory stays in memory, whoever is to blame.
    #[test]
    fn a_chat_whose_rows_are_not_its_blocks_does_not_rest() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        say(&hub, &id, "two");
        store.with(|conn| conn.execute("UPDATE messages SET text = 'tw' WHERE session_id = ?1 AND pos = 2", [&id])).unwrap();
        assert_eq!(hub.rest(Duration::ZERO), 0);
        store.with(|conn| conn.execute("DELETE FROM messages WHERE session_id = ?1", [&id])).unwrap();
        assert_eq!(hub.rest(Duration::ZERO), 0);
        assert_eq!(texts(&hub.window(&id, None, None).blocks), ["one", "two"]);
    }

    /// One thread reads a chat to open it; before it is done another opens it too, a turn writes, and it
    /// rests again. What the first read is from before the turn.
    #[test]
    fn rows_read_before_a_rest_are_not_taken_in_after_it() {
        for cold in [true, false] {
            let store = tmp_store();
            let id = bot(&store);
            let mut hub = TranscriptHub::new(store.clone());
            say(&hub, &id, "one");
            hub.rest(Duration::ZERO);
            if cold {
                hub = TranscriptHub::new(store.clone());
            }
            let began = hub.let_go_of(&hub.lock(), &id);
            let old = hub.hydrate(&id);
            say(&hub, &id, "two");
            assert_eq!(hub.rest(Duration::ZERO), 1);
            assert!(hub.take_in(&mut hub.lock(), &id, began, old).is_none());
            assert_eq!(texts(&hub.window(&id, None, None).blocks), ["one", "two"]);

            // The same without the rest: what is in memory wins.
            hub.rest(Duration::ZERO);
            let began = hub.let_go_of(&hub.lock(), &id);
            let old = hub.hydrate(&id);
            say(&hub, &id, "three");
            assert_eq!(hub.take_in(&mut hub.lock(), &id, began, old).expect("row").blocks.len(), 3);

            // And a session that was forgotten meanwhile.
            hub.forget(&id);
            let began = hub.let_go_of(&hub.lock(), &id);
            let old = hub.hydrate(&id);
            hub.len(&id);
            hub.forget(&id);
            assert!(hub.take_in(&mut hub.lock(), &id, began, old).is_none());
        }
    }

    /// The rows cannot be read when a turn begins. Its blocks go after them, not over them.
    #[test]
    fn what_is_said_while_the_rows_cannot_be_read_goes_after_them() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        say(&hub, &id, "two");
        assert_eq!(hub.rest(Duration::ZERO), 1);
        let rename = |from: &str, to: &str| {
            store.with(|conn| conn.execute_batch(&format!("ALTER TABLE messages RENAME COLUMN {from} TO {to}"))).unwrap()
        };
        rename("extra_json", "lost");
        let seq = say(&hub, &id, "three");
        assert_eq!(held(&hub, &id), Held::Unread);
        assert_eq!(hub.rest(Duration::ZERO), 0);
        rename("lost", "extra_json");
        assert_eq!(stored(&store, &id).len(), 2, "written over the rows it had not read");
        hub.flush(&id);
        assert_eq!(texts(&stored(&store, &id)), ["one", "two", "three"]);
        let page = hub.window(&id, None, None);
        assert_eq!((texts(&page.blocks), page.seq), (vec!["one", "two", "three"], seq));
    }

    thread_local! {
        /// The next write on this thread panics.
        pub(super) static PROVOKE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    #[test]
    fn a_write_that_panics_loses_nothing_and_is_written_again() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        PROVOKE.set(true);
        say(&hub, &id, "two");
        assert_eq!(texts(&stored(&store, &id)), ["one"], "the lock is free, and what was there still is");
        assert!(hub.lock()[&id].dirty);
        say(&hub, &id, "three");
        assert_eq!(texts(&stored(&store, &id)), ["one", "two", "three"]);
    }

    /// Two writes of one chat at once: the older one must not be the last to land, now that the rows are
    /// all there is of a chat at rest.
    #[test]
    fn a_flush_waits_for_the_one_on_its_way() {
        let store = tmp_store();
        let id = bot(&store);
        let hub = TranscriptHub::new(store.clone());
        say(&hub, &id, "one");
        let writing = hub.lock()[&id].writing.clone();
        let on_its_way = writing.lock().unwrap();
        hub.apply(&id, HarnessEvent::MessageDelta { text: "two".into() });
        let second = thread::spawn({
            let (hub, id) = (hub.clone(), id.clone());
            move || hub.flush(&id)
        });
        thread::sleep(Duration::from_millis(50));
        assert!(!second.is_finished());
        assert!(hub.lock()[&id].dirty);
        drop(on_its_way);
        second.join().unwrap();
        assert_eq!(texts(&stored(&store, &id)), ["one", "two"]);
    }

    #[test]
    fn a_cost_off_in_its_last_digit_is_the_same_block() {
        let costing = |cost: f64| {
            let mut block = crate::blocks::new_block(BlockRole::Assistant, "ok");
            (block.id, block.at) = ("a".into(), Some(1));
            block.usage = Some(crew_protocol::TurnUsage { cost_usd: Some(cost), ..Default::default() });
            block
        };
        let cost = 0.10243125000000001_f64;
        assert!(same(&[costing(cost)], &[costing(f64::from_bits(cost.to_bits() + 1))]));
        assert!(!same(&[costing(cost)], &[costing(0.1024)]));
        let mut other = costing(f64::from_bits(cost.to_bits() + 1));
        other.text = "no".into();
        assert!(!same(&[costing(cost)], &[other]));
    }

    /// All of it at once: chats written to and read by several threads while they are let go of as fast
    /// as they can be, with the timers of a real daemon.
    #[test]
    fn nothing_is_lost_or_said_twice_while_chats_come_and_go() {
        const CHATS: usize = 3;
        const LINES: usize = 150;
        let store = tmp_store();
        let ids: Vec<String> = (0..CHATS).map(|_| bot(&store)).collect();
        let hub = TranscriptHub::new(store.clone());
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_time().build().unwrap();
        hub.set_runtime(runtime.handle().clone());
        let heard = Arc::new(Heard::default());
        hub.set_events(heard.clone());
        let over = std::sync::atomic::AtomicBool::new(false);
        let rested = thread::scope(|scope| {
            let resting = scope.spawn(|| {
                let mut rested = 0;
                while !over.load(Ordering::Relaxed) {
                    rested += hub.rest(Duration::ZERO);
                }
                rested
            });
            for id in &ids {
                scope.spawn(|| {
                    while !over.load(Ordering::Relaxed) {
                        let page = hub.window(id, Some(MAX_WINDOW), None);
                        // Each says how many were before it: a page with a hole or a repeat shows it.
                        let said: Vec<usize> = page.blocks.iter().map(|b| b.text.parse().expect("a number")).collect();
                        assert_eq!(said, (0..said.len()).collect::<Vec<_>>());
                        assert_eq!(page.seq as usize, said.len());
                        thread::sleep(Duration::from_millis(5));
                    }
                });
            }
            let writers: Vec<_> = ids
                .iter()
                .map(|id| {
                    let hub = &hub;
                    scope.spawn(move || {
                        for n in 0..LINES {
                            // Some are written at once, and some wait for the timer or for the next.
                            let kind = if n % 3 == 0 { None } else { Some(NoteKind::Note) };
                            let text = n.to_string();
                            if n % 3 == 0 {
                                hub.append_user(id, &text, true, None, None);
                            } else {
                                hub.apply(id, HarnessEvent::SystemMessage { text, letter_id: None, kind, confirm: None });
                            }
                            // Bursts, and gaps to rest in.
                            if n % 4 == 0 {
                                thread::sleep(Duration::from_millis(20));
                            }
                        }
                    })
                })
                .collect();
            let wrote: Vec<_> = writers.into_iter().map(|writer| writer.join()).collect();
            over.store(true, Ordering::Relaxed);
            assert!(wrote.iter().all(Result::is_ok));
            resting.join().unwrap()
        });
        assert!(rested > 10 * CHATS, "they hardly rested while it ran: {rested}");
        hub.flush_all();
        let all: Vec<String> = (0..LINES).map(|n| n.to_string()).collect();
        for id in &ids {
            assert_eq!(texts(&stored(&store, id)), all);
            assert_eq!(heard.0.lock().unwrap()[id].len(), LINES);
            let mut seqs = heard.0.lock().unwrap()[id].clone();
            seqs.sort();
            assert_eq!(seqs, (1..=LINES as u64).collect::<Vec<_>>());
        }
    }
}

#[cfg(test)]
mod failure_tests;
#[cfg(test)]
mod random_tests;
