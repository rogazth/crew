//! Turns nobody writes: a session the plan's 5-hour limit cut carries on once
//! it resets, and one that asked to be woken (`wake_me`) is.

use super::*;
use crate::wakes::{self, PlanLimit};

const CUT_BY_LIMIT: &str =
    "The plan's 5-hour limit cut your last turn short, and it has reset now. If you had not answered the last message, answer it.";

/// How far back a subagent's failure is one this same limit can explain.
const LIMIT_REACH_MS: i64 = 5 * 60 * 60 * 1000;

/// Whether `session` may wake by itself: a bot's chat or a session of the
/// user's. A subagent's next turn is its parent's to start, and a routine's
/// run has one.
pub(crate) fn wakes_itself(session: &crate::session::Session) -> bool {
    matches!(driven(session), Some(Driven::Bot | Driven::User)) && session.kind != "routine"
}

impl TurnHost {
    /// Claude said how a request stood against the plan. Kept past the turn:
    /// the CLI need not repeat it on the next one.
    pub(super) fn heard_claude_limit(&self, session_id: &str, rec: &Map<String, Value>) {
        if let Some(info) = rec.get("rate_limit_info") {
            self.note_limit(session_id, PlanLimit::from_claude(info));
        }
    }

    /// A Codex turn the plan turned down: which window, by its last reading.
    pub(super) fn heard_codex_limit(&self, session_id: &str) {
        let windows = self
            .usage
            .snapshot()
            .map(|snapshot| snapshot.readings)
            .unwrap_or_default()
            .into_iter()
            .filter(|reading| reading.provider == "codex")
            .max_by_key(|reading| reading.updated_at)
            .map(|reading| reading.windows)
            .unwrap_or_default();
        self.note_limit(session_id, PlanLimit::from_windows(&windows));
    }

    fn note_limit(&self, session_id: &str, limit: Option<PlanLimit>) {
        let mut limits = self.limits.lock().unwrap_or_else(|e| e.into_inner());
        match limit {
            Some(limit) => limits.insert(session_id.to_string(), limit),
            None => limits.remove(session_id),
        };
    }

    /// A turn the 5-hour limit cut has not failed: it waits for the reset.
    /// Any other limit, and any other session, fails as it says. A greeting
    /// nobody asked for has nothing to carry on.
    pub(super) fn limited(&self, row: &crate::session::Session, outcome: TurnOutcome) -> TurnOutcome {
        let TurnOutcome::Failed(message) = &outcome else {
            return outcome;
        };
        if !wakes_itself(row)
            || !message.to_lowercase().contains("limit")
            || (row.kind == "bot" && self.transcripts.read(&row.id, is_greeting))
        {
            return outcome;
        }
        let limit = self.limits.lock().unwrap_or_else(|e| e.into_inner()).get(&row.id).cloned();
        match limit.and_then(|limit| Some((limit.until(crate::store::now_millis())?, limit.label))) {
            Some((until, label)) => TurnOutcome::Limited { until, label },
            None => outcome,
        }
    }

    /// Whether the session waits for its plan's limit to reset.
    pub(super) fn waits_for_limit(&self, session_id: &str) -> bool {
        wakes::limited_until(&self.store, session_id).is_some()
    }

    /// Wakes every session whose time has come: the scheduler's tick. One with
    /// a turn running is left for the next tick.
    pub(crate) fn wake_due(&self, now: i64) {
        for id in wakes::due(&self.store, now) {
            if self.is_running(&id) {
                continue;
            }
            let row = match session::get(&self.store, id.clone()) {
                Ok(row) => row,
                Err(_) => continue,
            };
            let Some(row) =
                row.filter(|row| wakes_itself(row) && row.status != "exited" && session::refuse_closed(&self.store, row).is_ok())
            else {
                wakes::clear_limit(&self.store, &id);
                wakes::cancel(&self.store, &id);
                continue;
            };
            if self.waits_for_limit(&id) {
                self.carry_on_after_limit(&row, now);
            } else if !session::paused(&self.store, &id) {
                self.wake_as_asked(&row, now);
            }
        }
    }

    fn carry_on_after_limit(&self, row: &crate::session::Session, now: i64) {
        wakes::clear_limit(&self.store, &row.id);
        self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(&row.id);
        tracing::info!(session_id = %row.id, "turn.limit_reset");
        if conversation_to_resume(row).is_none() {
            self.start_again(row, CUT_BY_LIMIT);
            return;
        }
        let mut text = carry_on_text(row, CUT_BY_LIMIT);
        if let Some(cut) = self.cut_subagents(row, now) {
            text = format!("{text} {cut}");
        }
        self.resuming.lock().unwrap_or_else(|e| e.into_inner()).insert(row.id.clone());
        let started = self.hand_over(&row.id, Some(text));
        self.resuming.lock().unwrap_or_else(|e| e.into_inner()).remove(&row.id);
        self.say_not_started(row, started);
    }

    /// The subagents that failed while the limit held: they do not carry on by themselves.
    fn cut_subagents(&self, row: &crate::session::Session, now: i64) -> Option<String> {
        let failed: Vec<String> = session::list(&self.store, row.workspace_id.clone())
            .ok()?
            .into_iter()
            .filter(|kid| kid.kind == "child" && kid.parent_id.as_deref() == Some(row.id.as_str()) && kid.status == "error")
            .filter(|kid| kid.last_event.as_ref().is_some_and(|event| event.kind == "failed" && now - event.at < LIMIT_REACH_MS))
            .map(|kid| format!("{} ({})", kid.name, kid.id))
            .collect();
        let send = crate::prompts::Harness::for_provider(&row.provider).spell("send_message");
        (!failed.is_empty()).then(|| {
            format!(
                "These subagents of yours failed meanwhile and do not carry on by themselves: {}. If you still need one's work, \
                 {send} it to go on.",
                failed.join(", ")
            )
        })
    }

    fn wake_as_asked(&self, row: &crate::session::Session, now: i64) {
        let Some(wake) = wakes::asked(&self.store, &row.id) else {
            return;
        };
        wakes::cancel(&self.store, &row.id);
        tracing::info!(session_id = %row.id, late_ms = now - wake.at, "turn.wake_asked");
        let text = format!(
            "You asked to be woken now ({}). Your note: {}\nWith nothing to tell the user, end with exactly `NO_REPLY`.",
            crate::store::stamp(now),
            wake.note
        );
        let started = self.hand_over(&row.id, Some(text));
        if started.as_ref().is_err_and(|error| error == ALREADY_RUNNING) {
            let _ = wakes::ask(&self.store, &row.id, &wake);
            return;
        }
        if started.is_ok() {
            session::set_auto_turns(&self.store, &row.id, session::auto_turns(&self.store, &row.id) + 1);
        }
        self.say_not_started(row, started);
    }

    /// A turn that could not start says why, as one the user sent would. One
    /// that found another running has nothing to say: that turn is at work.
    fn say_not_started(&self, row: &crate::session::Session, started: Result<bool, String>) {
        match started {
            Err(error) if error != ALREADY_RUNNING => {
                self.transcripts.apply(&row.id, HarnessEvent::SessionError { message: error, kind: None });
                self.transcripts.set_status(&row.id, "error", None);
                self.transcripts.flush(&row.id);
            }
            _ => {}
        }
    }
}
