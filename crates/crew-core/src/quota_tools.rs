//! `usage`, what is left of the plans and at what pace it goes, and `wake_me`,
//! a turn a session sets itself for later. Listed and run with the session
//! tools ([`crate::session_tools`]).

use std::time::Duration;

use serde_json::{json, Value};

use crate::caller::Caller;
use crate::store::{now_millis, stamp, Store};
use crate::tools::{text, top, Audience, Tool};
use crate::turns::TurnHost;
use crate::usage::pace::span;
use crate::wakes::{self, Wake};

/// A plan read longer ago is read again before it is told.
const FRESH: Duration = Duration::from_secs(2 * 60);
const MINUTE_MS: i64 = 60_000;
/// The furthest a wake may be: past it, it is a routine.
const FURTHEST_MS: i64 = 7 * 24 * 60 * MINUTE_MS;
const NOTE_CHARS: usize = 2_000;

pub fn catalog() -> Vec<Tool> {
    vec![
        Tool {
            name: "usage",
            description: "What the user's plans have left: per provider and limit (5 hours, weekly), the share used, when it resets, and whether it lasts at the current pace. yours marks the plan you spend; your subagents spend their own provider's. Check it when the user asks you to mind the quota, or before starting many subagents.",
            schema: json!({
                "type": "object",
                "properties": {
                    "provider": { "type": "string", "enum": crate::provider_servers::PROVIDERS, "description": "Only this one's." }
                }
            }),
            audience: Audience::PARENTS,
            cli: vec![top("usage").about("What each plan has left, when it resets, and at what pace it goes.").eg("crew usage\n  crew usage --provider codex")],
        },
        Tool {
            name: "wake_me",
            description: "Starts a turn of yours later, with your note, to go on with work in hand: when a limit resets, or to look again at something nobody will tell you of. End your turn after it. One at a time: a new one replaces it. Not for what repeats (a routine) nor for your subagents' results, which wake you. The user sees it in the chat and can cancel it.",
            schema: json!({
                "type": "object",
                "properties": {
                    "at": { "type": "string", "description": "Local time: HH:MM, the next one, or YYYY-MM-DD HH:MM." },
                    "in_minutes": { "type": "integer", "minimum": 1, "description": "Instead of at." },
                    "note": { "type": "string", "description": "What to do then." },
                    "cancel": { "type": "boolean", "description": "Drops the one you set." }
                }
            }),
            audience: Audience::SESSIONS_BUT_RUNS,
            cli: vec![top("wake").about("Start a turn of yours later, with a note.").eg("crew wake --at 08:05 --note \"the limit has reset: go on with the tests\"\n  crew wake --cancel")],
        },
    ]
}

pub fn usage(store: &Store, turns: &TurnHost, caller: &Caller, args: &Value) -> Result<Value, String> {
    let only = text(args.get("provider"));
    let me = caller.session_id().and_then(|id| crate::session::get(store, id.to_string()).ok().flatten());
    let host = turns.usage();
    let held: Vec<String> = host.snapshot()?.readings.into_iter().map(|reading| reading.provider).collect();
    let wanted: Vec<&str> = crate::provider_servers::PROVIDERS
        .iter()
        .copied()
        .filter(|provider| match &only {
            Some(only) => only == provider,
            None => held.iter().any(|held| held == provider) || me.as_ref().is_some_and(|me| me.provider == *provider),
        })
        .collect();
    host.read_again(&wanted, FRESH);
    let mine = me.as_ref().and_then(|me| turns.plan_of(me));
    let mut readings = host.snapshot()?.readings;
    readings.retain(|reading| wanted.contains(&reading.provider.as_str()));
    let is_mine = |reading: &crew_protocol::PlanUsage| {
        mine.as_ref().is_some_and(|mine| mine.provider == reading.provider && mine.account == reading.account)
    };
    readings.sort_by_key(|reading| !is_mine(reading));
    let now = now_millis();
    let plans: Vec<Value> = readings
        .iter()
        .map(|reading| {
            let windows: Vec<Value> = reading
                .windows
                .iter()
                .map(|window| {
                    let mut row = json!({ "limit": window.label, "used": format!("{:.0}%", window.used_percent) });
                    if let Some(at) = window.resets_at {
                        row["resets"] = json!(format!("{}, in {}", stamp(at), span(at - now)));
                    }
                    if let Some(pace) = host.pace(reading, window) {
                        row["pace"] = json!(pace);
                    }
                    row
                })
                .collect();
            let mut row = json!({ "provider": reading.provider });
            if is_mine(reading) {
                row["yours"] = json!(true);
            }
            if let Some(plan) = &reading.plan {
                row["plan"] = json!(plan);
            }
            // An email only tells apart what the provider alone does not.
            if readings.iter().filter(|other| other.provider == reading.provider).count() > 1 {
                row["account"] = json!(reading.account);
            }
            if windows.is_empty() {
                row["note"] = json!("It says nothing of its limits.");
            } else {
                row["limits"] = json!(windows);
            }
            // One that could not be read now is told as old.
            let age = now - reading.updated_at;
            if age > FRESH.as_millis() as i64 {
                row["read"] = json!(format!("{} ago", span(age)));
            }
            row
        })
        .collect();
    let mut out = json!({ "now": stamp(now), "plans": plans });
    if plans.is_empty() {
        out["note"] = json!("No plan here says what it has left: a provider paid by use, or one that is signed out.");
    }
    Ok(out)
}

pub fn wake_me(store: &Store, caller: &Caller, args: &Value) -> Result<Value, String> {
    let me = caller.session_id().ok_or("wake_me wakes the session that calls it")?;
    if args.get("cancel").and_then(Value::as_bool) == Some(true) {
        return Ok(json!({ "cancelled": wakes::cancel(store, me) }));
    }
    let now = now_millis();
    let at = match (text(args.get("at")), args.get("in_minutes").and_then(Value::as_i64)) {
        (Some(at), None) => when(at.trim(), now).ok_or("at is a local time: HH:MM, or YYYY-MM-DD HH:MM")?,
        (None, Some(minutes)) if minutes >= 1 => now.saturating_add(minutes.saturating_mul(MINUTE_MS)),
        _ => return Err("Say when: at, or in_minutes (1 or more).".into()),
    };
    if at <= now {
        return Err(format!("{} has passed: it is {} now.", stamp(at), stamp(now)));
    }
    if at - now > FURTHEST_MS {
        return Err("wake_me reaches a week ahead. For anything later, suggest a routine to the user.".into());
    }
    let note = text(args.get("note")).ok_or("note is required: what to do then")?;
    if note.chars().count() > NOTE_CHARS {
        return Err(format!("note is at most {NOTE_CHARS} characters: this conversation is still yours then."));
    }
    wakes::ask(store, me, &Wake { at, note })?;
    let mut out = json!({ "wakes_at": stamp(at), "in": span(at - now), "note": "End your turn: this one starts by itself." });
    let left = crate::session::PAUSE_AFTER - crate::session::auto_turns(store, me);
    if left <= 5 {
        out["warning"] = json!(format!(
            "You pause after {} turns in a row without the user, and {} are left: past them this waits for the user to write.",
            crate::session::PAUSE_AFTER,
            left.max(0)
        ));
    }
    Ok(out)
}

/// `HH:MM`, the next time the clock reads it, or a date and time.
fn when(text: &str, now: i64) -> Option<i64> {
    if let Some(at) = crate::schedule::parse_time(text) {
        return Some(at);
    }
    let (hour, minute) = text.split_once(':')?;
    let (hour, minute): (u32, u32) = (hour.parse().ok()?, minute.parse().ok()?);
    if hour > 23 || minute > 59 {
        return None;
    }
    crate::schedule::next_run(&crate::schedule::Schedule::Daily { hour, minute, days: Vec::new() }, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_clock_time_is_the_next_one() {
        let now = crate::schedule::parse_time("2026-12-21 20:40").unwrap();
        let at = |text: &str| when(text, now).map(stamp);
        assert_eq!(at("20:50").as_deref(), Some("2026-12-21 20:50"));
        assert_eq!(at("7:05").as_deref(), Some("2026-12-22 07:05"));
        assert_eq!(at("2026-12-23 09:00").as_deref(), Some("2026-12-23 09:00"));
        assert_eq!([at("24:00"), at("soon"), at("9")], [None, None, None]);
    }
}
