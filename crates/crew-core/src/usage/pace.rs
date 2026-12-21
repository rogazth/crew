//! How fast a plan's window is being spent, and whether it lasts until it
//! resets: from the readings of the last hour, held in memory, or else from
//! what the window has spent since it began.

use std::collections::{HashMap, VecDeque};

use crew_protocol::{PlanUsage, UsageWindow};

const MINUTE_MS: i64 = 60_000;
/// How far back a pace looks.
const REACH_MS: i64 = 60 * MINUTE_MS;
/// The shortest stretch a pace is said of.
const LEAST_MS: i64 = 10 * MINUTE_MS;

/// Provider, account and window.
type Key = (String, String, String);

/// The readings of the last hour of every window.
#[derive(Default)]
pub(crate) struct Samples(HashMap<Key, VecDeque<(i64, f64)>>);

impl Samples {
    pub fn note(&mut self, reading: &PlanUsage) {
        for window in &reading.windows {
            let held = self.0.entry(key(reading, window)).or_default();
            // Less than before: the window reset, and what it had says nothing of this one.
            if held.back().is_some_and(|(_, used)| window.used_percent < *used) {
                held.clear();
            }
            if held.back().is_none_or(|(at, _)| reading.updated_at > *at) {
                held.push_back((reading.updated_at, window.used_percent));
            }
            while held.front().is_some_and(|(at, _)| reading.updated_at - at > REACH_MS) {
                held.pop_front();
            }
        }
    }

    /// Percent per millisecond, and over how long it was read; `None` when too little is known.
    fn rate(&self, reading: &PlanUsage, window: &UsageWindow) -> Option<(f64, i64)> {
        let recent = self.0.get(&key(reading, window)).and_then(|held| {
            let ((from, was), (to, is)) = (held.front()?, held.back()?);
            (to - from >= LEAST_MS).then(|| ((is - was) / (to - from) as f64, to - from))
        });
        recent.or_else(|| {
            let began = window.resets_at? - window.window_minutes? * MINUTE_MS;
            let elapsed = reading.updated_at - began;
            (elapsed >= LEAST_MS).then(|| (window.used_percent / elapsed as f64, elapsed))
        })
    }

    /// Whether the window lasts, in words: `At the pace of the last 45 min it runs out around …`.
    pub fn say(&self, reading: &PlanUsage, window: &UsageWindow) -> Option<String> {
        if window.used_percent >= 100.0 {
            return Some("It is spent.".into());
        }
        let (rate, over) = self.rate(reading, window)?;
        let pace = format!("At the pace of the last {}", span(over));
        if rate <= 0.0 {
            return Some(format!("{pace} it does not run out."));
        }
        let now = reading.updated_at;
        let out = now + ((100.0 - window.used_percent) / rate).min(1e12) as i64;
        Some(match window.resets_at {
            Some(reset) if out >= reset => {
                let then = window.used_percent + rate * (reset - now).max(0) as f64;
                format!("{pace} it resets first, at about {then:.0}% used.")
            }
            Some(reset) => {
                format!("{pace} it runs out around {}, {} before it resets.", crate::store::stamp(out), span(reset - out))
            }
            None => format!("{pace} it runs out around {}.", crate::store::stamp(out)),
        })
    }
}

fn key(reading: &PlanUsage, window: &UsageWindow) -> Key {
    (reading.provider.clone(), reading.account.clone().unwrap_or_default(), window.id.clone())
}

/// `45 min`, `1 h 40 min`, `3 days 2 h`.
pub(crate) fn span(ms: i64) -> String {
    let minutes = (ms.max(0) + MINUTE_MS / 2) / MINUTE_MS;
    let two = |big: i64, unit: &str, small: i64, rest: &str| {
        if small == 0 {
            format!("{big} {unit}")
        } else {
            format!("{big} {unit} {small} {rest}")
        }
    };
    match minutes {
        0..=59 => format!("{minutes} min"),
        60..=1439 => two(minutes / 60, "h", minutes % 60, "min"),
        _ => {
            let days = minutes / 1440;
            two(days, if days == 1 { "day" } else { "days" }, minutes % 1440 / 60, "h")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: i64 = 1_800_000_000_000;

    fn reading(minute: i64, used: f64, resets_in: i64) -> PlanUsage {
        PlanUsage {
            provider: "claude".into(),
            account: Some("a".into()),
            plan: None,
            windows: vec![UsageWindow {
                id: "five_hour".into(),
                label: "5 hours".into(),
                used_percent: used,
                window_minutes: Some(300),
                resets_at: Some(T + (minute + resets_in) * MINUTE_MS),
            }],
            tokens: None,
            cost: None,
            updated_at: T + minute * MINUTE_MS,
            source: "cli".into(),
        }
    }

    fn said(samples: &Samples, reading: &PlanUsage) -> String {
        samples.say(reading, &reading.windows[0]).unwrap_or_default()
    }

    #[test]
    fn the_last_hour_says_whether_the_window_lasts() {
        let mut samples = Samples::default();
        samples.note(&reading(0, 40.0, 180));
        let now = reading(30, 60.0, 150);
        samples.note(&now);
        // 40% left at 40% an hour: an hour, an hour and a half before the reset.
        let text = said(&samples, &now);
        assert!(text.starts_with("At the pace of the last 30 min it runs out around "), "{text}");
        assert!(text.ends_with(", 1 h 30 min before it resets."), "{text}");

        let calm = reading(60, 61.0, 120);
        samples.note(&calm);
        assert!(said(&samples, &calm).contains("runs out"), "the hour as a whole is what counts");
        let still = reading(130, 61.0, 50);
        samples.note(&still);
        let text = said(&samples, &still);
        assert!(
            text.contains("resets first, at about 7"),
            "one reading an hour old and none since is no pace of its own: {text}"
        );
    }

    #[test]
    fn with_one_reading_it_is_the_windows_own_average() {
        let samples = Samples::default();
        // Two hours in, 20%: 50% by the reset.
        assert_eq!(said(&samples, &reading(0, 20.0, 180)), "At the pace of the last 2 h it resets first, at about 50% used.");
        assert_eq!(said(&samples, &reading(0, 1.0, 295)), "", "it has just begun");
        assert_eq!(said(&samples, &reading(0, 100.0, 180)), "It is spent.");
    }

    #[test]
    fn a_reset_starts_the_pace_over() {
        let mut samples = Samples::default();
        samples.note(&reading(0, 90.0, 5));
        let fresh = reading(15, 5.0, 285);
        samples.note(&fresh);
        assert_eq!(said(&samples, &fresh), "At the pace of the last 15 min it resets first, at about 100% used.");
    }

    #[test]
    fn a_span_reads_in_its_two_largest_units() {
        let of = |minutes: i64| span(minutes * MINUTE_MS);
        assert_eq!([of(45), of(60), of(100), of(1440), of(4500)], ["45 min", "1 h", "1 h 40 min", "1 day", "3 days 3 h"]);
    }
}
