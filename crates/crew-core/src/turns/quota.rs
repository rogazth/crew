//! What a session knows of its plan without asking: a note as a window passes
//! 75% and then 90%, at the start of its turn or inside the one that runs.

use super::waking::wakes_itself;
use super::*;
use crate::prompts::tag;
use crate::usage::pace;
use crew_protocol::{PlanUsage, UsageWindow};

const LEVELS: [u8; 2] = [90, 75];
/// How often Claude is asked while a turn runs: a long one says nothing of its
/// plan until it ends.
const ASK_WHILE_WORKING: Duration = Duration::from_secs(5 * 60);

/// Session and window.
pub(super) type LevelKey = (String, String);

/// The sender of what Crew itself writes into a running turn: hidden in the
/// chat, and gone with the turn when it ends before reading it.
pub(super) fn crew_itself() -> crew_protocol::BotRef {
    crew_protocol::BotRef { id: String::new(), name: "Crew".into(), kind: Some("crew".into()), machine: None }
}

pub(super) fn from_crew(from: &crew_protocol::BotRef) -> bool {
    from.kind.as_deref() == Some("crew")
}

fn level(window: &UsageWindow) -> u8 {
    LEVELS.into_iter().find(|level| window.used_percent >= f64::from(*level)).unwrap_or(0)
}

/// A window every model spends: not the weekly one of a single model.
fn is_general(window: &UsageWindow) -> bool {
    !window.id.starts_with("seven_day_")
}

/// The window as a sentence names it: `5-hour`, `weekly`.
fn named(window: &UsageWindow) -> String {
    match window.window_minutes {
        Some(300) => "5-hour".into(),
        _ => window.label.to_lowercase(),
    }
}

impl TurnHost {
    /// The plan `session` spends, as last read: its Claude account's, or the
    /// only one its provider has here.
    pub(crate) fn plan_of(&self, session: &crate::session::Session) -> Option<PlanUsage> {
        let mut plans = self.usage.snapshot().ok()?.readings;
        plans.retain(|plan| plan.provider == session.provider);
        if session.provider == "claude" && plans.len() > 1 {
            let dir = crate::agent_accounts::session_claude_dir(&self.store, &session.id);
            let account = self.usage.claude_account_held(dir.as_deref())?;
            return plans.into_iter().find(|plan| plan.account.as_deref() == Some(account.as_str()));
        }
        plans.into_iter().max_by_key(|plan| plan.updated_at)
    }

    /// The windows that have passed a level since this session was last looked
    /// at, as a note, and what to hold once it is told. A session never looked
    /// at is told nothing of what was spent before it: only of what is crossed
    /// from now on.
    fn crossed(&self, session: &crate::session::Session) -> Option<(String, Vec<(LevelKey, u8)>)> {
        if !wakes_itself(session) {
            return None;
        }
        let plan = self.plan_of(session)?;
        let mut levels = self.usage_levels.lock().unwrap_or_else(|e| e.into_inner());
        let mut told = Vec::new();
        let mut lines = Vec::new();
        for window in plan.windows.iter().filter(|window| is_general(window)) {
            let key = (session.id.clone(), window.id.clone());
            let now = level(window);
            if levels.get(&key).is_none_or(|held| now <= *held) {
                levels.insert(key, now);
                continue;
            }
            let resets = window.resets_at.map(|at| {
                format!(" and resets at {}, in {}", crate::store::stamp(at), pace::span(at - crate::store::now_millis()))
            });
            let pace = self.usage.pace(&plan, window).map(|pace| format!(" {pace}")).unwrap_or_default();
            lines.push(format!(
                "Your plan's {} limit is at {:.0}%{}.{pace}",
                named(window),
                window.used_percent,
                resets.unwrap_or_default()
            ));
            told.push((key, now));
        }
        if lines.is_empty() {
            return None;
        }
        lines.push("For your planning: it is no reason to cut the work short, and it needs no answer.".into());
        Some((tag::block(tag::USAGE_UPDATE, &[], &lines.join("\n")), told))
    }

    fn hold_levels(&self, told: Vec<(LevelKey, u8)>) {
        self.usage_levels.lock().unwrap_or_else(|e| e.into_inner()).extend(told);
    }

    /// The note a turn opens with, once.
    pub(super) fn usage_note(&self, session: &crate::session::Session) -> Option<String> {
        let (note, told) = self.crossed(session)?;
        self.hold_levels(told);
        Some(note)
    }

    /// The scheduler's tick: running turns hear of a level as it is crossed,
    /// where their CLI takes a message in the middle of one; the rest hear of
    /// it as their next turn opens.
    pub(crate) fn watch_usage(&self) {
        let running: Vec<String> = self.running.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect();
        let rows: Vec<_> = running
            .into_iter()
            .filter_map(|id| session::get(&self.store, id).ok().flatten())
            .filter(|row| wakes_itself(row) && !self.greeting.lock().unwrap_or_else(|e| e.into_inner()).contains(&row.id))
            .collect();
        if rows.iter().any(|row| row.provider == "claude") {
            self.usage.claude_asked_within(ASK_WHILE_WORKING);
        }
        for row in rows.iter().filter(|row| STEERABLE.contains(&row.provider.as_str())) {
            let Some((note, told)) = self.crossed(row) else {
                continue;
            };
            if self.steer_into(&row.id, &note, crew_itself(), None, Vec::new(), Vec::new()).is_ok() {
                self.hold_levels(told);
            }
        }
    }
}
