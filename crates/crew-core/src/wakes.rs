//! When a session wakes by itself, and why: the plan's 5-hour limit cut its
//! turn and has reset, or it asked to be woken with `wake_me`. Kept in
//! `app_state`, so a restart forgets neither, and read with the session's row
//! (`session::SESSION_COLUMNS`). The scheduler's tick is what looks
//! ([`crate::turns::TurnHost::wake_due`]).

use serde::{Deserialize, Serialize};

use crate::store::Store;

const LIMIT_KEY: &str = "limit_until:";
const WAKE_KEY: &str = "wake:";

/// How long after a limit's reset a session carries on: the provider's clock
/// is not this machine's.
const RESET_MARGIN_MS: i64 = 60_000;

/// A plan limit that turned a session's request down.
#[derive(Clone, Debug, PartialEq)]
pub struct PlanLimit {
    /// `5-hour`.
    pub label: String,
    pub resets_at: i64,
}

impl PlanLimit {
    /// The limit in Claude's `rate_limit_event`, when it is one worth waiting
    /// for: the 5-hour window. `None` for any other, or for a request that went through.
    pub fn from_claude(info: &serde_json::Value) -> Option<Self> {
        let text = |key: &str| info.get(key).and_then(serde_json::Value::as_str);
        if text("status") != Some("rejected") || text("rateLimitType") != Some("five_hour") {
            return None;
        }
        let resets_at = info.get("resetsAt").and_then(serde_json::Value::as_i64)? * 1000;
        Some(Self { label: "5-hour".into(), resets_at })
    }

    /// The limit a plan's windows say was reached, when every one that is spent
    /// is under a day long; a spent weekly window waits for the user.
    pub fn from_windows(windows: &[crew_protocol::UsageWindow]) -> Option<Self> {
        let spent: Vec<_> = windows.iter().filter(|window| window.used_percent >= 100.0).collect();
        if spent.iter().any(|window| window.window_minutes.is_none_or(|minutes| minutes >= 24 * 60)) {
            return None;
        }
        let last = spent.into_iter().filter(|window| window.resets_at.is_some()).max_by_key(|window| window.resets_at)?;
        Some(Self { label: format!("{}-hour", last.window_minutes? / 60), resets_at: last.resets_at? })
    }

    /// When a turn it cut carries on; `None` once it has reset.
    pub fn until(&self, now: i64) -> Option<i64> {
        (self.resets_at > now).then_some(self.resets_at + RESET_MARGIN_MS)
    }
}

/// A wake a session asked for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Wake {
    pub at: i64,
    /// What it told itself to do then.
    pub note: String,
}

/// When the limit that cut a session's turn lets it carry on.
pub fn limited_until(store: &Store, session_id: &str) -> Option<i64> {
    crate::store::get(store, format!("{LIMIT_KEY}{session_id}")).ok().flatten()?.parse().ok()
}

pub fn set_limit(store: &Store, session_id: &str, until: i64) {
    let _ = crate::store::set(store, format!("{LIMIT_KEY}{session_id}"), until.to_string());
    store.session_changed(session_id);
}

/// The session no longer waits for a limit. Says whether it did.
pub fn clear_limit(store: &Store, session_id: &str) -> bool {
    clear(store, LIMIT_KEY, session_id)
}

/// The wake a session asked for and has not had.
pub fn asked(store: &Store, session_id: &str) -> Option<Wake> {
    serde_json::from_str(&crate::store::get(store, format!("{WAKE_KEY}{session_id}")).ok().flatten()?).ok()
}

/// Sets a session's wake, in place of any it had.
pub fn ask(store: &Store, session_id: &str, wake: &Wake) -> Result<(), String> {
    let value = serde_json::to_string(wake).map_err(|e| e.to_string())?;
    crate::store::set(store, format!("{WAKE_KEY}{session_id}"), value)?;
    store.session_changed(session_id);
    Ok(())
}

pub fn cancel(store: &Store, session_id: &str) -> bool {
    clear(store, WAKE_KEY, session_id)
}

fn clear(store: &Store, prefix: &str, session_id: &str) -> bool {
    let key = format!("{prefix}{session_id}");
    if !matches!(crate::store::get(store, key.clone()), Ok(Some(_))) {
        return false;
    }
    let _ = crate::store::delete(store, key);
    store.session_changed(session_id);
    true
}

/// Sessions with a limit or a wake, each once.
fn waiting(store: &Store) -> Vec<String> {
    let mut ids: Vec<String> = [LIMIT_KEY, WAKE_KEY]
        .into_iter()
        .flat_map(|prefix| {
            crate::store::keys(store, prefix.into())
                .unwrap_or_default()
                .into_iter()
                .map(move |key| key[prefix.len()..].to_string())
        })
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

/// Sessions whose limit has reset or whose wake has come. While a limit holds,
/// the wake waits for it.
pub fn due(store: &Store, now: i64) -> Vec<String> {
    waiting(store).into_iter().filter(|id| next_of(store, id).is_some_and(|at| at <= now)).collect()
}

fn next_of(store: &Store, session_id: &str) -> Option<i64> {
    limited_until(store, session_id).or_else(|| asked(store, session_id).map(|wake| wake.at))
}

/// The earliest a session wakes by itself.
pub fn next(store: &Store) -> Option<i64> {
    waiting(store).iter().filter_map(|id| next_of(store, id)).min()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crew_protocol::UsageWindow;
    use serde_json::json;

    fn window(minutes: i64, used: f64, resets_at: i64) -> UsageWindow {
        UsageWindow {
            id: "w".into(),
            label: "w".into(),
            used_percent: used,
            window_minutes: Some(minutes),
            resets_at: Some(resets_at),
        }
    }

    #[test]
    fn only_a_short_limit_is_waited_for() {
        let five = json!({ "status": "rejected", "resetsAt": 1_000, "rateLimitType": "five_hour" });
        let limit = PlanLimit::from_claude(&five).expect("the 5-hour one");
        assert_eq!(limit, PlanLimit { label: "5-hour".into(), resets_at: 1_000_000 });
        assert_eq!(limit.until(999_000), Some(1_060_000));
        assert_eq!(limit.until(1_000_000), None, "it has reset");
        let weekly = json!({ "status": "rejected", "resetsAt": 1_000, "rateLimitType": "seven_day" });
        assert_eq!(PlanLimit::from_claude(&weekly), None);
        let allowed = json!({ "status": "allowed_warning", "resetsAt": 1_000, "rateLimitType": "five_hour" });
        assert_eq!(PlanLimit::from_claude(&allowed), None);

        let short = PlanLimit::from_windows(&[window(300, 100.0, 7), window(10_080, 80.0, 90)]);
        assert_eq!(short, Some(PlanLimit { label: "5-hour".into(), resets_at: 7 }));
        assert_eq!(PlanLimit::from_windows(&[window(300, 100.0, 7), window(10_080, 100.0, 90)]), None, "the week is spent too");
        assert_eq!(PlanLimit::from_windows(&[window(300, 99.0, 7)]), None);
    }

    #[test]
    fn a_wake_waits_for_the_limit() {
        let dir = crate::test_dir::root().join(format!("crew-wakes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("t.sqlite3")).expect("open");
        assert_eq!(next(&store), None);
        ask(&store, "a", &Wake { at: 10, note: "look".into() }).expect("asked");
        assert_eq!(next(&store), Some(10));
        assert_eq!(due(&store, 9), Vec::<String>::new());
        assert_eq!(due(&store, 10), vec!["a".to_string()]);
        set_limit(&store, "a", 50);
        assert_eq!(due(&store, 10), Vec::<String>::new());
        assert_eq!(next(&store), Some(50));
        assert!(clear_limit(&store, "a"));
        assert!(!clear_limit(&store, "a"));
        assert!(cancel(&store, "a"));
        assert_eq!(next(&store), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
