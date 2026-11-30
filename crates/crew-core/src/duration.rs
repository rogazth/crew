//! Spans of time in words, for what agents read.

/// A span in whole minutes, or hours past two of them: "30 minutes", "3 hours".
pub fn minutes(ms: i64) -> String {
    match ms / 60_000 {
        0 => "under a minute".into(),
        1 => "1 minute".into(),
        n if n < 120 => format!("{n} minutes"),
        n => format!("{} hours", n / 60),
    }
}
