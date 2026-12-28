//! A bot's episode: the one provider session its turns carry on while that
//! costs less than starting another.
//!
//! A provider caches the prompt it was sent, and a request that starts with
//! what an earlier one sent reads that part at about a tenth of the price. A
//! bot whose next message comes while its cache is warm carries on the same
//! provider session, and everything it read and did is still there, cheaply.
//! Once the cache has gone cold, carrying on writes the whole conversation
//! again (1.25× to 2× the price of input), so a large one is cut: the next
//! turn starts a new session with the tail Crew hands it, as every turn of a
//! bot once did. A small one carries on even cold, since writing it again
//! costs about what a new session's prefix costs, and nothing is lost.
//!
//! Crew never lets the provider compact a bot's conversation: past
//! [`cap`] the episode is cut instead. A cut is not repeated every turn when
//! what a new session starts with (the prompt and the tail) is already near
//! the cap: the next one waits until the conversation has outgrown by
//! [`REGROWTH`] what it was right after the last cut (see [`Episode::after_cut`]),
//! or reaches the model's own limit.
//!
//! How long a cache stays warm is the provider's to say. Claude says it with
//! every request it writes (`ephemeral_5m`, `ephemeral_1h`). OpenAI documents
//! at least 30 minutes for GPT-5.6 and later. xAI and the models behind
//! opencode publish nothing, so their window is learned (see [`learned_from`]).

use crew_protocol::NoteKind;
use rusqlite::{params, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::duration::minutes;
use crate::store::Store;

pub const MIGRATION_V53: &str = "
CREATE TABLE IF NOT EXISTS bot_episodes (
  session_id      TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  effort          TEXT NOT NULL,
  cwd             TEXT NOT NULL,
  persona         TEXT NOT NULL,
  started_at      INTEGER NOT NULL,
  last_request_at INTEGER NOT NULL,
  context_used    INTEGER,
  context_window  INTEGER,
  base_read       INTEGER,
  cache_ttl_ms    INTEGER,
  turns           INTEGER NOT NULL,
  failed          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cache_windows (
  provider   TEXT NOT NULL,
  model      TEXT NOT NULL,
  window_ms  INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, model)
);";

/// Where Settings keeps the most context a bot's episode may hold. Every
/// request of a turn reads the whole context again, at a tenth of the price
/// when cached: a turn of thirty tool calls on 500k tokens reads 15M.
pub const CONTEXT_CAP_KEY: &str = "bots:context-cap";
/// What the setting is when nobody chose.
pub const CONTEXT_CAP_DEFAULT: u64 = 200_000;
/// The values the setting takes: what others accept.
pub const CONTEXT_RANGE: std::ops::RangeInclusive<u64> = 100_000..=1_000_000;
/// The share of a model's window, and of the point where its provider
/// compacts by itself, an episode may fill: a turn's own growth must fit
/// under what is left.
pub const CAP_SHARE: (u64, u64) = (9, 10);
/// Under this much context an episode carries on with its cache cold:
/// writing it again costs about what a new session's own prefix (the
/// harness's prompt and tools) costs, and nothing of the conversation is lost.
pub const COLD_CARRY_UNDER: u64 = 50_000;
/// Taken off a cache's lifetime: the provider's clock starts at its last
/// request, a little before Crew hears the turn end.
pub const MARGIN_MS: i64 = 60_000;
/// A five-minute cache, less the margin: Anthropic's default, and the guess
/// for a model nobody says anything of.
pub const SHORT_WINDOW_MS: i64 = 5 * 60_000 - MARGIN_MS;
/// OpenAI keeps a prefix at least 30 minutes from its last read on GPT-5.6
/// and later, less a margin of its own: entries live on single machines.
pub const OPENAI_WINDOW_MS: i64 = 25 * 60_000;
/// The bounds a learned window stays within.
pub const LEARNED_FLOOR_MS: i64 = 60_000;
pub const LEARNED_CEILING_MS: i64 = 60 * 60_000;
/// A carried turn's first request found the cache warm when it read at least
/// this part of the conversation's own context (past the prefix every session
/// of the provider shares) from it. Not all of it: the last answer and this
/// turn's message were never sent as input, so never cached.
pub const WARM_PART: f64 = 0.7;
/// Below this much context of its own, a conversation says nothing of its
/// cache: the prefix every session shares is most of what it reads.
pub const MIN_SIGNAL: u64 = 2_000;
/// After a cut, the conversation has to outgrow by this share (1/4) what it was
/// right after it before it is cut for being full again.
pub const REGROWTH: (u64, u64) = (1, 4);

/// v61: the size a conversation had right after the cut that began its episode.
pub(crate) fn migrate_v61(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    if !crate::store::has_column(conn, "bot_episodes", "after_cut")? {
        conn.execute_batch("ALTER TABLE bot_episodes ADD COLUMN after_cut INTEGER;")?;
    }
    Ok(())
}

/// A bot's episode as its last turn left it.
#[derive(Clone, Debug, PartialEq)]
pub struct Episode {
    pub session_id: String,
    pub provider: String,
    pub model: String,
    pub effort: String,
    pub cwd: String,
    /// A digest of the template the episode's system prompt was built on:
    /// Crew's own text, the harness and the tools, without anything the user
    /// wrote (`prompts::bot_template`). What the user changes arrives as a
    /// note instead (`prompt_state`).
    pub persona: String,
    pub started_at: i64,
    /// When its last request went out, as near as Crew can tell: the cache's
    /// lifetime runs from there.
    pub last_request_at: i64,
    pub context_used: Option<u64>,
    pub context_window: Option<u64>,
    /// The context the conversation had after the first turn of the episode, which is
    /// what the cut before it left (the prompt, the tail and that turn). `None` for an
    /// episode from before it was kept: no margin then.
    pub after_cut: Option<u64>,
    /// What the episode's first request read from the cache: the prefix every
    /// session of the provider shares, which says nothing of this one's.
    pub base_read: Option<u64>,
    /// The lifetime the provider said its last write has (Claude only).
    pub cache_ttl_ms: Option<i64>,
    pub turns: i64,
    /// Its last turn failed: the provider session is in a state nobody vouches for.
    pub failed: bool,
}

/// What the turn about to start runs as.
#[derive(Clone, Debug, PartialEq)]
pub struct Next<'a> {
    /// The provider session the bot holds, if any.
    pub conversation: Option<&'a str>,
    pub provider: &'a str,
    pub model: &'a str,
    pub effort: &'a str,
    pub cwd: &'a str,
    pub persona: &'a str,
    pub at: i64,
}

/// Why an episode ends before a turn.
#[derive(Clone, Debug, PartialEq)]
pub enum Cut {
    /// No episode to carry on: the bot's first turn, or one after a restart
    /// that kept none.
    First,
    /// The provider no longer holds the conversation.
    Lost,
    Failed,
    /// Crew's own prompt, the harness or the tools changed: the one the episode
    /// froze describes things that are no longer there.
    Template,
    Model,
    Moved,
    Full {
        used: u64,
    },
    Cold {
        idle_ms: i64,
        window_ms: i64,
        used: u64,
    },
}

impl Cut {
    pub fn reason(&self) -> &'static str {
        match self {
            Cut::First => "first",
            Cut::Lost => "lost",
            Cut::Failed => "failed",
            Cut::Template => "template",
            Cut::Model => "model",
            Cut::Moved => "moved",
            Cut::Full { .. } => "full",
            Cut::Cold { .. } => "cold",
        }
    }

    /// The line kept in the chat's transcript, for whoever looks into it: `None` for a first turn, which
    /// cuts nothing. Always [`NoteKind::Quiet`]: a bot is one and the same whatever happens to the
    /// conversation behind it, so neither the user nor the bot is told.
    pub fn note(&self) -> Option<(String, NoteKind)> {
        let why = match self {
            Cut::First => return None,
            Cut::Lost => "the earlier conversation is no longer available".into(),
            Cut::Failed => "the last reply failed".into(),
            Cut::Template => "the bot's tools or built-in instructions changed".into(),
            Cut::Model => "the model changed".into(),
            Cut::Moved => "the bot now works in another folder".into(),
            Cut::Full { used } => format!("the conversation got too long, at {}", tokens(*used)),
            Cut::Cold { idle_ms, used: 0, .. } => format!("the cache went cold after {} idle", minutes(*idle_ms)),
            Cut::Cold { idle_ms, used, .. } => {
                format!("the cache went cold after {} idle, with {} to write again", minutes(*idle_ms), tokens(*used))
            }
        };
        Some((format!("New session: {why}."), NoteKind::Quiet))
    }
}

/// How a cut's line began up to 0.13.1, when the chat showed it. A stored one is read as quiet
/// (`messages::row_to_block`), and search leaves it out.
pub(crate) const OLD_NOTE: &str = "Started fresh because ";
/// Grok no longer had the conversation it was to load.
pub(crate) const GROK_LOST: &str = "Grok could not load the earlier conversation, so it started a new one.";

/// Whether a provider's note is about the conversation it holds and not about the work: quiet in a bot's
/// chat, as a cut is.
pub(crate) fn is_of_the_conversation(note: &str) -> bool {
    note == crate::prompt_state::COMPACTED || note == GROK_LOST
}

fn tokens(n: u64) -> String {
    format!("{}k tokens", n.div_ceil(1000))
}

#[derive(Clone, Debug, PartialEq)]
pub enum Decision {
    /// Carry on the provider session: `idle_ms` since its last request, which
    /// `window_ms` says is warm or not.
    Carry {
        idle_ms: i64,
        window_ms: i64,
    },
    Cut(Cut),
}

impl Decision {
    pub fn warm(&self) -> bool {
        matches!(self, Decision::Carry { idle_ms, window_ms } if idle_ms < window_ms)
    }
}

/// Carry on or cut, before a turn. `window_ms` is how long the episode's
/// cache stays warm (see [`window_ms`]); `limits` hold its context (see [`cap`]).
pub fn decide(episode: Option<&Episode>, next: &Next, window_ms: i64, limits: Limits) -> Decision {
    let (Some(episode), Some(_)) = (episode, next.conversation.filter(|id| !id.is_empty())) else {
        return Decision::Cut(Cut::First);
    };
    if episode.failed {
        return Decision::Cut(Cut::Failed);
    }
    if episode.provider != next.provider || episode.model != next.model || episode.effort != next.effort {
        return Decision::Cut(Cut::Model);
    }
    if episode.cwd != next.cwd {
        return Decision::Cut(Cut::Moved);
    }
    if episode.persona != next.persona {
        return Decision::Cut(Cut::Template);
    }
    if let Some(used) = episode.context_used.filter(|used| full(episode, *used, limits)) {
        return Decision::Cut(Cut::Full { used });
    }
    let idle_ms = (next.at - episode.last_request_at).max(0);
    // A context nobody measured is not known to be small.
    let small = episode.context_used.is_some_and(|used| used < COLD_CARRY_UNDER);
    if idle_ms < window_ms || small {
        return Decision::Carry { idle_ms, window_ms };
    }
    Decision::Cut(Cut::Cold { idle_ms, window_ms, used: episode.context_used.unwrap_or(0) })
}

/// Whether an episode holding `used` is to be cut for being full: it has reached [`cap`], unless
/// the cut it began with left it near that (the prompt and the tail alone are most of the cap)
/// and it has not outgrown that by [`REGROWTH`] yet. The model's own limit, where its provider
/// would compact it, cuts whatever the margin says.
fn full(episode: &Episode, used: u64, limits: Limits) -> bool {
    if used < cap(limits, episode.context_window) {
        return false;
    }
    let ceiling = [episode.context_window, limits.auto_compact_at].into_iter().flatten().filter(|limit| *limit > 0).min();
    if ceiling.is_some_and(|ceiling| used >= ceiling) {
        return true;
    }
    match episode.after_cut {
        Some(after) => used > after + after * REGROWTH.0 / REGROWTH.1,
        None => true,
    }
}

/// The context cap Settings holds: a number in [`CONTEXT_RANGE`], else the
/// default. Absent and unreadable are the default; a number out of range is
/// brought into it.
pub fn context_cap_of(raw: Option<&str>) -> u64 {
    raw.and_then(|raw| raw.trim().parse::<u64>().ok())
        .map_or(CONTEXT_CAP_DEFAULT, |cap| cap.clamp(*CONTEXT_RANGE.start(), *CONTEXT_RANGE.end()))
}

pub fn context_cap(store: &Store) -> u64 {
    context_cap_of(crate::settings::get(store, CONTEXT_CAP_KEY).ok().flatten().as_deref())
}

/// What an episode's cap is held under: `setting` (see [`context_cap`]), and
/// for a model whose limits are known, [`CAP_SHARE`] of its `window` and of
/// the context where its provider compacts by itself (`auto_compact_at`).
/// Claude's 200k window compacts near 167k, so its cap lands near 150k; a
/// model of 1M is held by the setting alone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limits {
    pub setting: u64,
    pub auto_compact_at: Option<u64>,
}

impl Limits {
    pub fn of(setting: u64) -> Self {
        Self { setting, auto_compact_at: None }
    }
}

/// The most context an episode carries on with, for a model of `window`.
pub fn cap(limits: Limits, window: Option<u64>) -> u64 {
    let share = |limit: u64| limit * CAP_SHARE.0 / CAP_SHARE.1;
    [Some(limits.setting), window.filter(|w| *w > 0).map(share), limits.auto_compact_at.filter(|at| *at > 0).map(share)]
        .into_iter()
        .flatten()
        .min()
        .unwrap_or(limits.setting)
}

/// How long a provider's cache stays warm after its last request, less the
/// margin. `ttl_ms` is what the provider said of its last write; `learned`
/// is what Crew has seen of this provider and model (see [`learned_from`]).
pub fn window_ms(provider: &str, model: &str, ttl_ms: Option<i64>, learned: Option<i64>) -> i64 {
    match provider {
        "claude" => ttl_ms.map(|ttl| (ttl - MARGIN_MS).max(0)).unwrap_or(SHORT_WINDOW_MS),
        _ => learned.unwrap_or_else(|| documented(model)),
    }
}

/// What the maker of the model behind `model` documents of its cache: OpenAI
/// at least 30 minutes for GPT-5.6 and later, Anthropic five minutes, and
/// five minutes for anyone who says nothing.
pub fn documented(model: &str) -> i64 {
    match gpt_version(model) {
        Some(version) if version >= (5, 6) => OPENAI_WINDOW_MS,
        _ => SHORT_WINDOW_MS,
    }
}

/// `(5, 6)` of `gpt-5.6-sol`, `openai/gpt-5.6`, `gpt-5.6-sol-medium`; `(6, 0)` of `gpt-6-astra`.
fn gpt_version(model: &str) -> Option<(u32, u32)> {
    let model = model.rsplit('/').next().unwrap_or(model).to_ascii_lowercase();
    let rest = model.strip_prefix("gpt-")?;
    let number: String = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
    let mut parts = number.split('.').filter(|part| !part.is_empty());
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    Some((major, minor))
}

/// Whether Crew learns the window of `provider` from its cache readings: one
/// that says how long its cache lives (Claude, OpenAI's Codex) is not learned.
pub fn learns(provider: &str) -> bool {
    matches!(provider, "grok" | "opencode")
}

/// Whether a carried turn's first request found the cache warm: it `read`
/// that much, the episode's first request `base`, and the conversation held
/// `previous` tokens. `None` when the conversation is too small to tell.
pub fn found_warm(read: u64, base: u64, previous: u64) -> Option<bool> {
    let own = previous.saturating_sub(base);
    (own >= MIN_SIGNAL).then(|| read.saturating_sub(base) as f64 >= WARM_PART * own as f64)
}

/// [`found_warm`] for a provider that reports a turn's calls summed (Grok):
/// the first call read the conversation from the cache or not, and the calls
/// after it read what the first wrote, so only what the turn read past the
/// cache tells. Reading its own context past it again is cold, reading little
/// is warm; in between, a turn whose calls added that much says nothing.
pub fn found_warm_summed(fresh: u64, base: u64, previous: u64) -> Option<bool> {
    let own = previous.saturating_sub(base);
    if own < MIN_SIGNAL {
        return None;
    }
    let part = fresh as f64 / own as f64;
    if part >= WARM_PART {
        Some(false)
    } else if part <= 1.0 - WARM_PART {
        Some(true)
    } else {
        None
    }
}

/// What a carried turn found of the cache (see [`found_warm`]) after the
/// episode carried on `idle_ms` past its last request, with `window_ms` the
/// window it was carried under. Returns the window to keep, if it changes.
///
/// A window only grows from a carry past it, and those are the small
/// conversations carried on cold anyway: one that finds the cache still warm
/// says it lasts at least that long. A carry within the window that finds it
/// cold says it lasts less.
pub fn learned_from(window_ms: i64, idle_ms: i64, warm: bool) -> Option<i64> {
    let next = if warm && idle_ms > window_ms {
        idle_ms.min(LEARNED_CEILING_MS)
    } else if !warm && idle_ms < window_ms {
        idle_ms.max(LEARNED_FLOOR_MS)
    } else {
        return None;
    };
    (next != window_ms).then_some(next)
}

/// A digest of a persona, to tell when it changes.
pub fn digest(persona: &str) -> String {
    let digest = Sha256::digest(persona.as_bytes());
    digest.iter().take(12).map(|byte| format!("{byte:02x}")).collect()
}

pub fn get(store: &Store, session_id: &str) -> Result<Option<Episode>, String> {
    store.with(|conn| {
        conn.query_row(
            "SELECT session_id, provider, model, effort, cwd, persona, started_at, last_request_at, context_used,
                    context_window, base_read, cache_ttl_ms, turns, failed, after_cut
             FROM bot_episodes WHERE session_id = ?1",
            params![session_id],
            |row| {
                Ok(Episode {
                    session_id: row.get(0)?,
                    provider: row.get(1)?,
                    model: row.get(2)?,
                    effort: row.get(3)?,
                    cwd: row.get(4)?,
                    persona: row.get(5)?,
                    started_at: row.get(6)?,
                    last_request_at: row.get(7)?,
                    context_used: row.get::<_, Option<i64>>(8)?.map(|n| n.max(0) as u64),
                    context_window: row.get::<_, Option<i64>>(9)?.map(|n| n.max(0) as u64),
                    base_read: row.get::<_, Option<i64>>(10)?.map(|n| n.max(0) as u64),
                    cache_ttl_ms: row.get(11)?,
                    turns: row.get(12)?,
                    failed: row.get::<_, i64>(13)? != 0,
                    after_cut: row.get::<_, Option<i64>>(14)?.map(|n| n.max(0) as u64),
                })
            },
        )
        .optional()
    })
}

pub fn put(store: &Store, episode: &Episode) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "INSERT INTO bot_episodes (session_id, provider, model, effort, cwd, persona, started_at, last_request_at,
                                       context_used, context_window, base_read, cache_ttl_ms, turns, failed, after_cut)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT (session_id) DO UPDATE SET
               provider = ?2, model = ?3, effort = ?4, cwd = ?5, persona = ?6, started_at = ?7, last_request_at = ?8,
               context_used = ?9, context_window = ?10, base_read = ?11, cache_ttl_ms = ?12, turns = ?13, failed = ?14,
               after_cut = ?15",
            params![
                episode.session_id,
                episode.provider,
                episode.model,
                episode.effort,
                episode.cwd,
                episode.persona,
                episode.started_at,
                episode.last_request_at,
                episode.context_used.map(|n| n as i64),
                episode.context_window.map(|n| n as i64),
                episode.base_read.map(|n| n as i64),
                episode.cache_ttl_ms,
                episode.turns,
                episode.failed as i64,
                episode.after_cut.map(|n| n as i64),
            ],
        )
        .map(|_| ())
    })
}

pub fn clear(store: &Store, session_id: &str) -> Result<(), String> {
    store.with(|conn| conn.execute("DELETE FROM bot_episodes WHERE session_id = ?1", params![session_id]).map(|_| ()))
}

pub fn learned(store: &Store, provider: &str, model: &str) -> Option<i64> {
    store
        .with(|conn| {
            conn.query_row(
                "SELECT window_ms FROM cache_windows WHERE provider = ?1 AND model = ?2",
                params![provider, model],
                |row| row.get(0),
            )
            .optional()
        })
        .ok()
        .flatten()
}

pub fn set_learned(store: &Store, provider: &str, model: &str, window_ms: i64) -> Result<(), String> {
    store.with(|conn| {
        conn.execute(
            "INSERT INTO cache_windows (provider, model, window_ms, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (provider, model) DO UPDATE SET window_ms = ?3, updated_at = ?4",
            params![provider, model, window_ms, crate::store::now_millis()],
        )
        .map(|_| ())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn episode() -> Episode {
        Episode {
            session_id: "b".into(),
            provider: "claude".into(),
            model: "opus".into(),
            effort: "high".into(),
            cwd: "/w".into(),
            persona: "p1".into(),
            started_at: 0,
            last_request_at: 1_000_000,
            context_used: Some(80_000),
            context_window: Some(1_000_000),
            after_cut: Some(30_000),
            base_read: Some(0),
            cache_ttl_ms: Some(3_600_000),
            turns: 3,
            failed: false,
        }
    }

    fn next(at: i64) -> Next<'static> {
        Next { conversation: Some("conv"), provider: "claude", model: "opus", effort: "high", cwd: "/w", persona: "p1", at }
    }

    const HOUR: i64 = 3_600_000;
    const LIMITS: Limits = Limits { setting: CONTEXT_CAP_DEFAULT, auto_compact_at: None };

    #[test]
    fn a_warm_episode_carries_on() {
        let decision = decide(Some(&episode()), &next(1_000_000 + 10 * 60_000), HOUR - MARGIN_MS, LIMITS);
        assert_eq!(decision, Decision::Carry { idle_ms: 10 * 60_000, window_ms: HOUR - MARGIN_MS });
        assert!(decision.warm());
    }

    #[test]
    fn a_cold_large_episode_is_cut_and_a_cold_small_one_carries_on() {
        let late = next(1_000_000 + 2 * HOUR);
        assert_eq!(
            decide(Some(&episode()), &late, HOUR - MARGIN_MS, LIMITS),
            Decision::Cut(Cut::Cold { idle_ms: 2 * HOUR, window_ms: HOUR - MARGIN_MS, used: 80_000 })
        );
        let small = Episode { context_used: Some(30_000), ..episode() };
        let decision = decide(Some(&small), &late, HOUR - MARGIN_MS, LIMITS);
        assert_eq!(decision, Decision::Carry { idle_ms: 2 * HOUR, window_ms: HOUR - MARGIN_MS });
        assert!(!decision.warm());
        // Unmeasured, it is not known to be small: cut when cold, carried on when warm.
        let unknown = Episode { context_used: None, ..episode() };
        assert_eq!(
            decide(Some(&unknown), &late, HOUR - MARGIN_MS, LIMITS),
            Decision::Cut(Cut::Cold { idle_ms: 2 * HOUR, window_ms: HOUR - MARGIN_MS, used: 0 })
        );
        assert!(decide(Some(&unknown), &next(1_000_001), HOUR, LIMITS).warm());
    }

    #[test]
    fn a_full_episode_is_cut_however_warm() {
        // Without a window known, the setting is the cap: 200k by default.
        let full = Episode { context_used: Some(CONTEXT_CAP_DEFAULT), context_window: None, ..episode() };
        assert_eq!(decide(Some(&full), &next(1_000_001), HOUR, LIMITS), Decision::Cut(Cut::Full { used: CONTEXT_CAP_DEFAULT }));
        let under = Episode { context_used: Some(CONTEXT_CAP_DEFAULT - 1), ..full.clone() };
        assert!(decide(Some(&under), &next(1_000_001), HOUR, LIMITS).warm());
        // A higher setting lets it grow; a lower one cuts sooner.
        let held = Episode { context_used: Some(300_000), ..full.clone() };
        assert!(decide(Some(&held), &next(1_000_001), HOUR, Limits::of(400_000)).warm());
        assert_eq!(decide(Some(&held), &next(1_000_001), HOUR, Limits::of(250_000)), Decision::Cut(Cut::Full { used: 300_000 }));
        // A small model's window caps it sooner: 90% of 128k.
        let small = Episode { context_used: Some(115_200), context_window: Some(128_000), ..episode() };
        assert_eq!(decide(Some(&small), &next(1_000_001), HOUR, LIMITS), Decision::Cut(Cut::Full { used: 115_200 }));
        let fits = Episode { context_used: Some(115_199), ..small };
        assert!(decide(Some(&fits), &next(1_000_001), HOUR, LIMITS).warm());
    }

    /// A cut that leaves the conversation near the cap (a long prompt and tail) is not repeated every
    /// turn: the next waits for it to outgrow what it was after the cut by a quarter.
    #[test]
    fn after_a_cut_the_next_waits_for_a_quarter_more() {
        let at = next(1_000_001);
        // The new session began at 160k, over the 150k cap of a 200k Claude window.
        let claude = Limits { setting: CONTEXT_CAP_DEFAULT, auto_compact_at: Some(167_000) };
        let began = |used: u64| Episode {
            context_used: Some(used),
            context_window: Some(200_000),
            after_cut: Some(160_000),
            ..episode()
        };
        assert!(decide(Some(&began(160_000)), &at, HOUR, claude).warm(), "not cut at once for being over the cap");
        assert!(decide(Some(&began(165_000)), &at, HOUR, claude).warm());
        // Short of the model's own limit it carries on up to the quarter; past 160k * 5/4 = 200k it is cut.
        let big = |used: u64| Episode {
            context_window: Some(1_000_000),
            after_cut: Some(160_000),
            context_used: Some(used),
            ..episode()
        };
        assert!(decide(Some(&big(200_000)), &at, HOUR, Limits::of(150_000)).warm(), "exactly a quarter more is not over it");
        assert_eq!(decide(Some(&big(200_001)), &at, HOUR, Limits::of(150_000)), Decision::Cut(Cut::Full { used: 200_001 }));
        assert!(decide(Some(&big(190_000)), &at, HOUR, Limits::of(150_000)).warm());
        // The model's own limit cuts whatever the margin: 200k window, compacting near 167k.
        assert_eq!(
            decide(Some(&Episode { after_cut: Some(165_000), ..began(167_000) }), &at, HOUR, claude),
            Decision::Cut(Cut::Full { used: 167_000 })
        );
        assert_eq!(
            decide(Some(&Episode { after_cut: Some(190_000), ..began(200_000) }), &at, HOUR, LIMITS),
            Decision::Cut(Cut::Full { used: 200_000 })
        );
        // An episode that began small is cut at the cap as before, and so is one from before the size was kept.
        let small_start =
            Episode { after_cut: Some(30_000), context_used: Some(CONTEXT_CAP_DEFAULT), context_window: None, ..episode() };
        assert_eq!(decide(Some(&small_start), &at, HOUR, LIMITS), Decision::Cut(Cut::Full { used: CONTEXT_CAP_DEFAULT }));
        let old = Episode { after_cut: None, ..small_start };
        assert_eq!(decide(Some(&old), &at, HOUR, LIMITS), Decision::Cut(Cut::Full { used: CONTEXT_CAP_DEFAULT }));
    }

    #[test]
    fn the_cap_is_the_least_of_the_setting_the_window_and_where_the_provider_compacts() {
        // Nothing known of the model: the setting.
        assert_eq!(cap(LIMITS, None), 200_000);
        assert_eq!(cap(Limits::of(1_000_000), None), 1_000_000);
        // A window of 1M leaves the setting in charge; 200k holds it to 180k.
        assert_eq!(cap(LIMITS, Some(1_000_000)), 200_000);
        assert_eq!(cap(Limits::of(1_000_000), Some(1_000_000)), 900_000);
        assert_eq!(cap(LIMITS, Some(200_000)), 180_000);
        assert_eq!(cap(LIMITS, Some(128_000)), 115_200);
        assert_eq!(cap(Limits::of(100_000), Some(128_000)), 100_000);
        // Claude's 200k window compacts near 167k: about 150k, what it was.
        let claude = Limits { setting: CONTEXT_CAP_DEFAULT, auto_compact_at: Some(167_000) };
        assert_eq!(cap(claude, Some(200_000)), 150_300);
        assert_eq!(cap(Limits { auto_compact_at: Some(167_000), ..Limits::of(1_000_000) }, Some(1_000_000)), 150_300);
        // Unknown or zero readings do not hold it down to nothing.
        assert_eq!(cap(Limits { auto_compact_at: Some(0), ..LIMITS }, Some(0)), 200_000);
    }

    #[test]
    fn the_setting_is_a_number_in_range_or_the_default() {
        assert_eq!(context_cap_of(None), 200_000);
        assert_eq!(context_cap_of(Some("350000")), 350_000);
        assert_eq!(context_cap_of(Some(" 350000 ")), 350_000);
        assert_eq!(context_cap_of(Some("50")), 100_000);
        assert_eq!(context_cap_of(Some("9000000")), 1_000_000);
        assert_eq!(context_cap_of(Some("off")), 200_000);
        assert_eq!(context_cap_of(Some("")), 200_000);
    }

    #[test]
    fn what_the_episode_started_under_must_still_hold() {
        let at = 1_000_001;
        assert_eq!(decide(None, &next(at), HOUR, LIMITS), Decision::Cut(Cut::First));
        assert_eq!(decide(Some(&episode()), &Next { conversation: None, ..next(at) }, HOUR, LIMITS), Decision::Cut(Cut::First));
        let failed = Episode { failed: true, ..episode() };
        assert_eq!(decide(Some(&failed), &next(at), HOUR, LIMITS), Decision::Cut(Cut::Failed));
        assert_eq!(decide(Some(&episode()), &Next { model: "sonnet", ..next(at) }, HOUR, LIMITS), Decision::Cut(Cut::Model));
        assert_eq!(decide(Some(&episode()), &Next { effort: "low", ..next(at) }, HOUR, LIMITS), Decision::Cut(Cut::Model));
        assert_eq!(decide(Some(&episode()), &Next { cwd: "/other", ..next(at) }, HOUR, LIMITS), Decision::Cut(Cut::Moved));
        assert_eq!(decide(Some(&episode()), &Next { persona: "p2", ..next(at) }, HOUR, LIMITS), Decision::Cut(Cut::Template));
    }

    #[test]
    fn the_window_is_the_providers_word_or_the_makers() {
        assert_eq!(window_ms("claude", "opus", Some(HOUR), None), HOUR - MARGIN_MS);
        assert_eq!(window_ms("claude", "opus", Some(300_000), None), SHORT_WINDOW_MS);
        assert_eq!(window_ms("claude", "opus", None, None), SHORT_WINDOW_MS);
        assert_eq!(window_ms("codex", "gpt-5.6-sol", None, None), OPENAI_WINDOW_MS);
        assert_eq!(window_ms("codex", "gpt-6-astra", None, None), OPENAI_WINDOW_MS);
        assert_eq!(window_ms("codex", "gpt-5.5", None, None), SHORT_WINDOW_MS);
        assert_eq!(window_ms("codex", "gpt-5.6-sol", None, Some(40 * 60_000)), 40 * 60_000);
        assert_eq!(window_ms("opencode", "openai/gpt-5.6", None, None), OPENAI_WINDOW_MS);
        assert_eq!(window_ms("grok", "grok-4.7-build", None, None), SHORT_WINDOW_MS);
        assert_eq!(window_ms("grok", "grok-4.7-build", None, Some(9 * 60_000)), 9 * 60_000);
    }

    #[test]
    fn a_window_grows_from_a_warm_carry_past_it_and_shrinks_from_a_cold_one_within() {
        let window = SHORT_WINDOW_MS;
        assert_eq!(learned_from(window, 20 * 60_000, true), Some(20 * 60_000));
        assert_eq!(learned_from(window, 5 * HOUR, true), Some(LEARNED_CEILING_MS));
        assert_eq!(learned_from(window, 2 * 60_000, false), Some(2 * 60_000));
        assert_eq!(learned_from(window, 10_000, false), Some(LEARNED_FLOOR_MS));
        // What agrees with the window changes nothing.
        assert_eq!(learned_from(window, 2 * 60_000, true), None);
        assert_eq!(learned_from(window, 20 * 60_000, false), None);
    }

    #[test]
    fn warmth_is_what_the_conversation_itself_read_from_the_cache() {
        // 75% of the input, but nearly all the conversation had: warm.
        assert_eq!(found_warm(16_600, 0, 17_400), Some(true));
        // The shared prefix alone: cold, however large a share of the input that is.
        assert_eq!(found_warm(12_000, 12_000, 40_000), Some(false));
        assert_eq!(found_warm(36_000, 12_000, 40_000), Some(true));
        // Too little of its own to say.
        assert_eq!(found_warm(12_000, 12_000, 13_000), None);
        // Calls summed: what the turn read past the cache.
        assert_eq!(found_warm_summed(19_667, 0, 21_000), Some(false));
        assert_eq!(found_warm_summed(2_000, 0, 21_000), Some(true));
        assert_eq!(found_warm_summed(10_000, 0, 21_000), None);
    }

    #[test]
    fn an_episode_and_a_learned_window_are_kept() {
        let dir = crate::test_dir::root().join(format!("crew-episode-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("workspace");
        let id = crate::session::create(
            &store,
            workspace.id,
            "bot".into(),
            "Ana".into(),
            "claude".into(),
            "opus".into(),
            "".into(),
            "ask".into(),
        )
        .expect("session")
        .id;
        let kept = Episode { session_id: id.clone(), ..episode() };
        put(&store, &kept).unwrap();
        assert_eq!(get(&store, &id).unwrap(), Some(kept.clone()));
        put(&store, &Episode { turns: 4, failed: true, ..kept.clone() }).unwrap();
        assert_eq!(get(&store, &id).unwrap().map(|e| (e.turns, e.failed)), Some((4, true)));
        clear(&store, &id).unwrap();
        assert_eq!(get(&store, &id).unwrap(), None);
        assert_eq!(learned(&store, "grok", "g"), None);
        set_learned(&store, "grok", "g", 600_000).unwrap();
        set_learned(&store, "grok", "g", 700_000).unwrap();
        assert_eq!(learned(&store, "grok", "g"), Some(700_000));
    }

    #[test]
    fn notes_say_why_in_a_line_nobody_is_shown() {
        assert_eq!(Cut::First.note(), None);
        assert_eq!(
            Cut::Cold { idle_ms: 75 * 60_000, window_ms: 0, used: 80_123 }.note().unwrap(),
            (
                "New session: the cache went cold after 75 minutes idle, with 81k tokens to write again.".to_string(),
                NoteKind::Quiet
            )
        );
        assert_eq!(
            Cut::Full { used: 200_000 }.note().unwrap(),
            ("New session: the conversation got too long, at 200k tokens.".to_string(), NoteKind::Quiet)
        );
        assert_eq!(
            Cut::Cold { idle_ms: 600_000, window_ms: 0, used: 0 }.note().unwrap(),
            ("New session: the cache went cold after 10 minutes idle.".to_string(), NoteKind::Quiet)
        );
        for cut in [Cut::Lost, Cut::Failed, Cut::Template, Cut::Model, Cut::Moved] {
            assert_eq!(cut.note().unwrap().1, NoteKind::Quiet, "{cut:?}");
        }
    }
}
