//! What subagents wait on: a question, or leave to do something.
//!
//! A subagent asks whoever delegated to it, and nobody else. When that is a
//! subagent too and cannot answer, what it asked goes up one at a time. Only
//! the chat at the top asks the user, on a card of its own that says which
//! subagent it is for and carries what that one asked to do, as its provider
//! said it. A yes there answers that one request.
//!
//! In memory, beside the provider's own list of what it waits on: a restart
//! forgets both, and a subagent that carries on asks again. Which cards are
//! open is on disk too ([`CARD_KEY`]), to take them down then.

use super::*;
use crate::session::Session;
use crew_protocol::SubagentRef;

/// `app_state`: an open card, `ask_card:<chat>:<request id>`. Its session's row counts them.
pub const CARD_KEY: &str = "ask_card:";

/// How long the letter of an ask may be out of its box with no turn on it,
/// before what it asks goes up all the same. Past what a CLI is given to let
/// go of what it holds ([`STEER_GRACE`], [`TAKE_BACK_TRIES`] times).
const CARRIED_GRACE: Duration = STEER_GRACE.saturating_mul(TAKE_BACK_TRIES + 1);

#[derive(Clone, Debug)]
pub struct Ask {
    /// Its own, and its card's request id: past what any provider counts to,
    /// and never one an earlier crewd gave.
    id: u64,
    pub child: String,
    name: String,
    /// The id the subagent's provider gave it, which only that process knows.
    pub request_id: u64,
    pub request: Value,
    cursor: i64,
    /// Whom it has waited on, the last being who has it now.
    path: Vec<String>,
    letter: Option<String>,
    /// On a card in the chat of who has it, for the user.
    carded: bool,
}

impl Ask {
    pub fn is_question(&self) -> bool {
        self.request.get("kind").and_then(Value::as_str) == Some("question")
    }

    pub fn holder(&self) -> &str {
        self.path.last().map(String::as_str).unwrap_or_default()
    }

    pub fn has_reached(&self, session_id: &str) -> bool {
        self.path.iter().any(|id| id == session_id)
    }

    pub fn is_with_the_user(&self) -> bool {
        self.carded
    }

    /// What it wants to do, in a line.
    pub fn title(&self) -> String {
        let text = |key: &str| self.request.get(key).and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty());
        text("title").or_else(|| text("tool")).unwrap_or("its request").to_string()
    }

    fn card_key(&self) -> String {
        format!("{CARD_KEY}{}:{}", self.holder(), self.id)
    }
}

/// Where an approval went when allowing it was past the caller's autonomy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Raised {
    /// On a card in the caller's chat.
    ToTheUser,
    /// To the session that started the caller, by name.
    To(String),
}

/// Ends an ask with the provider's wait for it, however that ends.
#[must_use]
pub(super) struct Asking {
    host: TurnHost,
    id: u64,
}

impl Drop for Asking {
    fn drop(&mut self) {
        let ask = self.host.take_ask(|ask| ask.id == self.id);
        if let Some(ask) = ask {
            self.host.ask_over(ask, ApprovalResolution::Cancelled);
        }
    }
}

impl TurnHost {
    fn lock_asks(&self) -> std::sync::MutexGuard<'_, Vec<Ask>> {
        self.asks.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn row(&self, session_id: &str) -> Option<Session> {
        session::get(&self.store, session_id.to_string()).ok().flatten()
    }

    /// The oldest question or approval `child` waits on.
    pub fn ask_of(&self, child: &str, question: bool) -> Option<Ask> {
        self.lock_asks().iter().find(|ask| ask.child == child && ask.is_question() == question).cloned()
    }

    /// What reached `holder` from below its own subagent `under`, and it has not read.
    pub fn ask_from_below(&self, holder: &str, under: &str) -> Option<Ask> {
        let held: Vec<Ask> =
            self.lock_asks().iter().filter(|ask| ask.holder() == holder && ask.child != under).cloned().collect();
        if held.is_empty() {
            return None;
        }
        held.into_iter().find(|ask| {
            self.is_unread(ask) && crate::browser_access::chain_of(&self.store, &ask.child).iter().any(|id| id == under)
        })
    }

    /// The letter of what waits on `holder`.
    #[cfg(test)]
    pub(crate) fn letter_on_for_test(&self, holder: &str) -> Option<String> {
        self.held_by(holder).pop()?.letter
    }

    /// `ask_from_below` was handed over in a call: its letter would say it again.
    pub fn ask_told(&self, ask: &Ask) {
        self.drop_letter(ask);
    }

    pub fn has_card(&self, chat: &str) -> bool {
        self.lock_asks().iter().any(|ask| ask.carded && ask.holder() == chat)
    }

    /// The cards in `chat` for its subagents that still wait on the user.
    pub fn open_cards(&self, chat: &str) -> Vec<crew_protocol::Block> {
        if !self.has_card(chat) {
            return Vec::new();
        }
        self.transcripts.read(chat, |blocks| {
            blocks
                .iter()
                .filter(|block| {
                    block.approval.as_ref().is_some_and(|approval| approval.subagent.is_some() && approval.decided.is_none())
                })
                .cloned()
                .collect()
        })
    }

    /// A child stopped to ask. Only a child has anyone to tell.
    pub(super) fn child_asks(&self, session_id: &str, mut request: Value) -> Option<Asking> {
        let session = self.row(session_id).filter(|row| row.kind == "child")?;
        request["asks_of"] = json!("parent");
        let holder = self.who_answers(&session);
        let cursor = self.transcripts.len(session_id) as i64;
        let ask = {
            let mut asks = self.lock_asks();
            let last = asks.iter().map(|ask| ask.id).max().unwrap_or(0);
            let id = last.max(self.last_ask.load(std::sync::atomic::Ordering::Relaxed)) + 1;
            let id = id.max(crate::store::now_millis() as u64);
            self.last_ask.store(id, std::sync::atomic::Ordering::Relaxed);
            let mut ask = Ask {
                id,
                child: session.id.clone(),
                name: session.name.clone(),
                request_id: request.get("request_id").and_then(Value::as_u64).unwrap_or_default(),
                request,
                cursor,
                path: holder.iter().map(|row| row.id.clone()).collect(),
                letter: None,
                carded: false,
            };
            let letter = holder.as_ref().map(|holder| self.ask_letter(&ask, holder));
            ask.letter = letter.as_ref().map(|letter| letter.id.clone());
            // Before the event, which wakes whoever waits: they read it here.
            asks.push(ask.clone());
            (ask, letter)
        };
        let (ask, letter) = ask;
        let asking = Asking { host: self.clone(), id: ask.id };
        #[cfg(test)]
        if let Some(hook) = self.before_ask_letter.lock().unwrap_or_else(|e| e.into_inner()).take() {
            hook();
        }
        let written = crate::session_events::record_reporting(
            &self.store,
            session_id,
            cursor,
            "needs-input",
            "",
            "",
            Some(&ask.request),
            letter.as_ref(),
        );
        if let Err(error) = &written {
            tracing::warn!(session_id, error = %crate::trace::error_text(error), "transcript.event_unwritten");
        }
        self.signal.notify();
        match holder {
            Some(_) => {
                self.letter_put(&ask);
            }
            None => self.nobody_answers(&ask),
        }
        Some(asking)
    }

    /// The first above `session` that can answer for it. A subagent that no
    /// letter wakes is passed over: nobody would come to it. The chat at the
    /// top is not, even waiting for its plan's limit: the user comes to it.
    fn who_answers(&self, session: &Session) -> Option<Session> {
        let mut at = session.parent_id.clone();
        // Bounded: a line of parents never loops, and is never this deep.
        for _ in 0..32 {
            let row = self.row(&at?)?;
            if driven(&row)? != Driven::Child {
                return Some(row);
            }
            if self.can_answer(&row) {
                return Some(row);
            }
            at = row.parent_id;
        }
        None
    }

    /// Whether a letter still comes to `row`, a subagent.
    fn can_answer(&self, row: &Session) -> bool {
        let asleep = !self.is_running(&row.id) && self.is_stalled(&row.id);
        !asleep && row.status != "exited" && session::refuse_closed(&self.store, row).is_ok()
    }

    fn ask_letter(&self, ask: &Ask, to: &Session) -> mailbox::Letter {
        let from =
            crew_protocol::BotRef { id: ask.child.clone(), name: ask.name.clone(), kind: Some("session".into()), machine: None };
        let (kind, body) = if ask.is_question() {
            (mailbox::QUESTION, mailbox::questions_text(&ask.request))
        } else {
            (mailbox::APPROVAL, mailbox::approval_text(&ask.request))
        };
        let parent = self.row(&ask.child).and_then(|row| row.parent_id).filter(|parent| *parent != to.id);
        let body = match parent.and_then(|id| self.row(&id)) {
            Some(parent) => format!("It works for {} ({}), which could not answer this.\n\n{body}", parent.name, parent.id),
            None => body,
        };
        mailbox::Letter::new(&to.id, &from, &body, kind, Some(ask.cursor))
    }

    /// Where its letter is. `None` with no such letter: it is being written, or could not be.
    fn stage_of(&self, ask: &Ask) -> Option<mailbox::Stage> {
        mailbox::stage(&self.store, ask.letter.as_deref()?).ok().flatten()
    }

    fn is_unread(&self, ask: &Ask) -> bool {
        self.stage_of(ask) == Some(mailbox::Stage::Waiting)
    }

    /// `ask` as it is now, if it still waits on whom it did.
    fn still_held(&self, ask: &Ask) -> bool {
        self.lock_asks().iter().any(|held| held.id == ask.id && held.holder() == ask.holder())
    }

    /// The letter of `ask` was put in the box of who has it, which may have
    /// ended meanwhile: its end looked at what waited on it before this was
    /// there to be read, and nothing looks again. Returns who has it then.
    fn letter_put(&self, ask: &Ask) -> Option<Session> {
        if !self.still_held(ask) {
            // Answered, or gone up: the letter would ask for nothing.
            self.drop_letter(ask);
            let now = self.lock_asks().iter().find(|held| held.id == ask.id).map(|held| held.holder().to_string());
            return self.row(&now?);
        }
        let holder = self.row(ask.holder());
        let comes = |row: &Session| driven(row) != Some(Driven::Child) || self.can_answer(row);
        let Some(holder) = holder.filter(|row| self.stage_of(ask).is_some() && comes(row)) else {
            return self.pass_up(ask);
        };
        self.signal.notify();
        self.wake(&holder.id);
        Some(holder)
    }

    fn drop_letter(&self, ask: &Ask) {
        if let Some(letter) = &ask.letter {
            let _ = mailbox::dispose_letter(&self.store, ask.holder(), letter);
        }
    }

    /// Hands what `ask` asks to the next one up. `None` when there is none,
    /// and then it has been answered with a no.
    fn pass_up(&self, ask: &Ask) -> Option<Session> {
        self.drop_letter(ask);
        if !self.still_held(ask) {
            return None;
        }
        let Some(next) = self.row(ask.holder()).and_then(|holder| self.who_answers(&holder)) else {
            self.nobody_answers(ask);
            return None;
        };
        let letter = self.ask_letter(ask, &next);
        let ask = {
            let mut asks = self.lock_asks();
            // Answered meanwhile, or already passed on.
            let held = asks.iter_mut().find(|held| held.id == ask.id && held.holder() == ask.holder())?;
            held.path.push(next.id.clone());
            held.letter = Some(letter.id.clone());
            held.clone()
        };
        tracing::info!(session_id = %ask.child, request_id = ask.request_id, "ask.passed_up");
        if let Err(error) = mailbox::put(&self.store, letter) {
            tracing::warn!(session_id = %ask.child, error = %crate::trace::error_text(&error), "ask.unwritten");
        }
        self.letter_put(&ask)
    }

    /// Nobody is left to ask: a no, so the subagent goes on and says so in its result.
    fn nobody_answers(&self, ask: &Ask) {
        let done = if ask.is_question() {
            self.answer(&ask.child, ask.request_id, None)
        } else {
            self.respond(&ask.child, ask.request_id, ApprovalDecision::Deny)
        };
        if done.is_ok() {
            self.transcripts.append_system(&ask.child, "Nobody was left to answer this", NoteKind::Quiet);
        }
    }

    /// `holder` allows what is past its own autonomy, which grants nothing:
    /// a subagent's goes up to who started it, and the top chat's to the user.
    pub fn raise(&self, ask: &Ask, holder: &Session) -> Result<Raised, String> {
        if holder.kind == "routine" {
            return Err(
                "No user reads a routine's run, so nobody can be asked. Nothing was decided: deny it, or tell it another way."
                    .into(),
            );
        }
        if driven(holder) == Some(Driven::Child) {
            // Only its own to pass on: another's would go up past whoever has it.
            let next = if ask.holder() == holder.id { self.pass_up(ask) } else { None };
            return next.map(|next| Raised::To(next.name)).ok_or_else(|| {
                "It is no longer waiting on you: it was answered, or nobody is left to ask. Nothing was decided.".into()
            });
        }
        self.drop_letter(ask);
        let name = ask.request.get("tool").and_then(Value::as_str).unwrap_or("a tool").to_string();
        {
            // Held while the card goes up, so what ends the ask takes the card down after it.
            let mut asks = self.lock_asks();
            let held = asks
                .iter_mut()
                .find(|held| held.id == ask.id && held.holder() == holder.id)
                .ok_or("It is no longer waiting on this: it was already answered. Nothing was decided.")?;
            if held.carded {
                return Ok(Raised::ToTheUser);
            }
            crate::store::set(&self.store, held.card_key(), held.child.clone())?;
            held.carded = true;
            self.transcripts.apply(
                &holder.id,
                HarnessEvent::ApprovalRequested {
                    request_id: held.id,
                    name,
                    title: held.title(),
                    input: held.request.get("input").cloned(),
                    always: Some(false),
                    remember: None,
                    subagent: Some(SubagentRef { id: held.child.clone(), name: held.name.clone() }),
                },
            );
        }
        self.store.session_changed(&holder.id);
        self.store.user_asked(&holder.id, &holder.id, "approval", &mailbox::user_asked_text(&ask.name, &ask.request));
        Ok(Raised::ToTheUser)
    }

    /// The user's answer to a card in `chat`: it decides what the subagent
    /// asked, this once. `None` when `request_id` is no such card.
    pub(super) fn respond_card(&self, chat: &str, request_id: u64, decision: &ApprovalDecision) -> Option<Result<(), String>> {
        let ask = self.lock_asks().iter().find(|ask| ask.carded && ask.id == request_id && ask.holder() == chat).cloned()?;
        let allow = *decision != ApprovalDecision::Deny;
        let once = if allow { ApprovalDecision::Allow } else { ApprovalDecision::Deny };
        let done = self.respond(&ask.child, ask.request_id, once);
        if done.is_ok() {
            let said = format!("The user {}: {}", if allow { "allowed" } else { "denied" }, ask.title());
            self.transcripts.append_system(&ask.child, &said, NoteKind::Quiet);
        }
        Some(done)
    }

    pub(super) fn take_ask(&self, is: impl Fn(&Ask) -> bool) -> Option<Ask> {
        let mut asks = self.lock_asks();
        let at = asks.iter().position(is)?;
        Some(asks.remove(at))
    }

    /// `ask`, already off the list, was answered or let go: nothing more is said of it.
    pub(super) fn ask_over(&self, ask: Ask, decision: ApprovalResolution) {
        self.drop_letter(&ask);
        if !ask.carded {
            return;
        }
        self.answered.lock().unwrap_or_else(|e| e.into_inner()).insert((ask.holder().to_string(), ask.id));
        self.take_card_down(ask.holder(), ask.id, decision);
        let _ = crate::store::delete(&self.store, ask.card_key());
        self.store.session_changed(ask.holder());
    }

    fn take_card_down(&self, chat: &str, request_id: u64, decision: ApprovalResolution) {
        if self.row(chat).is_some() {
            self.transcripts.apply(chat, HarnessEvent::ApprovalResolved { request_id, decision });
        }
    }

    fn held_by(&self, holder: &str) -> Vec<Ask> {
        self.lock_asks().iter().filter(|ask| ask.holder() == holder).cloned().collect()
    }

    /// `holder`'s turn ended. What it read and left unanswered goes up, and
    /// all it has when nothing wakes it again; `rests`: its box waits for the
    /// user to write to it.
    ///
    /// Out of its box is not read: another turn may have it. One started
    /// meanwhile, or the one a CLI starts by itself on what came as this one
    /// ended, which is for that turn to answer, and its end looks here again.
    pub(super) fn pass_up_unanswered(&self, holder: &str, rests: bool) {
        let held = self.held_by(holder);
        if held.is_empty() {
            return;
        }
        let gone = self.row(holder).is_none_or(|row| !self.can_answer(&row)) || (rests && !self.is_running(holder));
        let mut carried = Vec::new();
        for ask in held {
            // Before whether a turn runs: one that has read it is running by then.
            match self.stage_of(&ask) {
                _ if gone => {
                    self.pass_up(&ask);
                }
                Some(mailbox::Stage::Over) if !self.is_running(holder) => {
                    self.pass_up(&ask);
                }
                Some(mailbox::Stage::Carried) => carried.extend(ask.letter),
                // One being written is looked at once it is (`letter_put`).
                _ => {}
            }
        }
        if !carried.is_empty() {
            let (host, holder) = (self.clone(), holder.to_string());
            self.after(CARRIED_GRACE, move || {
                thread::spawn(move || host.look_again(&holder, &carried));
            });
        }
    }

    /// `letters` of what waits on `holder` were out of its box when its turn
    /// ended, for a turn that was about to start. With none by now, nobody
    /// has them and none is coming.
    fn look_again(&self, holder: &str, letters: &[String]) {
        for ask in self.held_by(holder) {
            if !ask.letter.as_ref().is_some_and(|letter| letters.contains(letter)) {
                continue;
            }
            let stage = self.stage_of(&ask);
            if self.is_running(holder) {
                return;
            }
            if stage == Some(mailbox::Stage::Waiting) {
                self.wake(holder);
            } else {
                self.pass_up(&ask);
            }
        }
    }

    /// `holder` is gone for good, its row with it or about to be: what waited on it is answered with a no.
    pub fn holder_gone(&self, holder: &str) {
        for ask in self.held_by(holder) {
            self.nobody_answers(&ask);
        }
    }

    /// At start: the cards an earlier crewd left up are for requests that went with it.
    pub fn sweep_cards(&self) {
        let keys = self.store.with(|conn| {
            conn.prepare("SELECT key FROM app_state WHERE key >= ?1 AND key < ?2")?
                .query_map([CARD_KEY, "ask_card;"], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        });
        for key in keys.unwrap_or_default() {
            let at = key.strip_prefix(CARD_KEY).and_then(|rest| rest.rsplit_once(':'));
            if let Some((chat, id)) = at.and_then(|(chat, id)| Some((chat, id.parse().ok()?))) {
                self.take_card_down(chat, id, ApprovalResolution::Cancelled);
                self.transcripts.flush(chat);
            }
            let _ = crate::store::delete(&self.store, key);
        }
    }
}
