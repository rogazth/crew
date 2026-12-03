//! The overnight tidy-up of a bot's memory, as a turn (see `crate::dreaming`
//! for what it may change, when it is due and `crate::oneshot` for the run). It is not a turn of
//! the bot: it has no process of the bot's, no token and no message in its
//! conversation. The bot hears of what changed the way it hears of any change to
//! its memory the user made, as a `<memory_update>` at its next turn, and the chat
//! gets one line saying so.

use std::sync::Mutex;
use std::time::Instant;

use crew_protocol::NoteKind;

use super::TurnHost;
use crate::dreaming::{self as night, NewPass, Pass};
use crate::session;
use crate::store::now_millis;

/// The kind of the line a night that changed something leaves in the chat. Not
/// `Quiet`: that is not drawn, and this is the one place the user is told.
const PASS_NOTE: NoteKind = NoteKind::Note;

/// What the host keeps of the tidy-up.
#[derive(Default)]
pub(crate) struct Dreaming {
    /// One run at a time in the daemon: each is a process, and the nightly
    /// tick, the button and a test would otherwise start them side by side.
    gate: Mutex<()>,
}

impl TurnHost {
    /// The daemon's tick: tidies the memory of each bot that is due (`night::due`: in the
    /// window, after 30 quiet minutes), one after another. A bot with a turn running is left for
    /// the next tick; so is the whole tick when a run is already going.
    pub fn dream_due(&self) {
        self.dream_these(night::due(&self.store, &self.transcripts, now_millis()));
    }

    fn dream_these(&self, bots: Vec<String>) {
        let _one = match self.dreaming.gate.try_lock() {
            Ok(one) => one,
            // A run that panicked poisoned it: the next tick goes on, as `dream_now` does.
            Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return,
        };
        for bot_id in bots {
            if self.is_running(&bot_id) {
                continue;
            }
            let _ = self.dream(&bot_id);
        }
    }

    /// Tidies `bot_id`'s memory now, whatever the hour and the user's silence: the
    /// button, and a real test. Refused when the bot has a turn running or its
    /// user wrote nothing since the last run.
    pub fn dream_now(&self, bot_id: &str) -> Result<Pass, String> {
        let _one = self.dreaming.gate.lock().unwrap_or_else(|e| e.into_inner());
        if self.is_running(bot_id) {
            return Err("The bot is in the middle of a turn. Try again when it is done.".into());
        }
        let cursor = night::cursor(&self.store, bot_id)?;
        if !night::has_news(&self.transcripts, bot_id, cursor) {
            return Err("Nothing new since the last run.".into());
        }
        self.dream(bot_id)
    }

    /// One run for `bot_id`: reads, asks, checks and applies. Whatever goes wrong
    /// is a failed run, written down, and changes nothing; the next tick tries again
    /// after a pause. If a turn of the bot is running or its user wrote while the model
    /// worked, the pass is dropped before it applies, with nothing written (not even a
    /// failure), and the next tick tries again once the user is quiet.
    fn dream(&self, bot_id: &str) -> Result<Pass, String> {
        let row = session::get(&self.store, bot_id.to_string())?.filter(|row| row.kind == "bot").ok_or("No such bot.")?;
        if !matches!(row.provider.as_str(), "claude" | "codex") {
            return Err(format!("{} bots do not tidy their memory overnight.", row.provider));
        }
        let started_at = now_millis();
        let begun = Instant::now();
        let cursor = night::cursor(&self.store, bot_id)?;
        let blocks = self.transcripts.read(bot_id, |blocks| blocks.to_vec());
        let read = night::input(&blocks, cursor);
        let memory = crate::rules::list(&self.store, crate::rules::Owner::Bot(bot_id))?;
        tracing::info!(bot_id, provider = %row.provider, from_block = cursor, to_block = read.to_block, "dream.started");
        if read.clipped > 0 {
            tracing::info!(bot_id, blocks = read.clipped, "dream.clipped");
        }

        let pass = NewPass { started_at, to_block: read.to_block, usage: None };
        let asked =
            self.dream_ask(&row, &crate::prompts::dream_message(&crate::rules::memory_lines(&memory), &read.conversation));
        let outcome = asked.and_then(|reply| {
            let ops = night::parse(&reply.value)?;
            Ok((ops, reply.usage))
        });
        let (ops, usage) = match outcome {
            Ok(done) => done,
            Err(error) => return Err(self.dream_failed(bot_id, &error, pass, begun)),
        };
        // The model took a while: look again before changing anything under a bot that is in use.
        if self.is_running(bot_id) || night::has_news(&self.transcripts, bot_id, read.to_block) {
            tracing::info!(bot_id, duration_ms = begun.elapsed().as_millis() as u64, "dream.discarded");
            return Err("The bot was in use while it tidied, so nothing changed. It will try again later.".into());
        }
        let (ops, dropped) = night::validate(ops, &memory, &read.quotes);
        let pass = NewPass { usage: usage.clone(), ..pass };
        let done = match night::apply(&self.store, bot_id, ops, &memory, pass) {
            Ok(done) => done,
            Err(error) => {
                return Err(self.dream_failed(bot_id, &error, NewPass { started_at, to_block: read.to_block, usage }, begun))
            }
        };
        let (added, edited, removed) = done.counts();
        // The use is not any bot's (there is no use per bot): it is here and in the history.
        tracing::info!(
            bot_id,
            status = %done.status,
            added,
            edited,
            removed,
            dropped = dropped + done.dropped,
            duration_ms = begun.elapsed().as_millis() as u64,
            usage = %usage.as_ref().map(|usage| usage.to_string()).unwrap_or_default(),
            "dream.finished"
        );
        if let Some(note) = done.note() {
            self.transcripts.append_system(bot_id, &note, PASS_NOTE);
        }
        // A dialog open on this bot reads its memory again.
        self.store.session_changed(bot_id);
        Ok(done)
    }

    /// Asks the bot's provider for operations.
    fn dream_ask(&self, row: &session::Session, message: &str) -> Result<crate::oneshot::Reply, String> {
        let system = crate::prompts::dream_system(&row.name);
        let schema = night::schema();
        let binary = self.resolve_bin(&row.provider)?;
        let binary = std::path::Path::new(&binary);
        match row.provider.as_str() {
            "claude" => {
                let config = crate::agent_accounts::session_claude_dir(&self.store, &row.id);
                crate::oneshot::claude_json(binary, config.as_deref(), &system, message, &schema)
            }
            _ => crate::oneshot::codex_json(binary, &system, message, &schema),
        }
    }

    /// Writes down a failed run. Returns the error.
    fn dream_failed(&self, bot_id: &str, error: &str, pass: NewPass, begun: Instant) -> String {
        tracing::warn!(
            bot_id,
            error = %crate::trace::error_text(error),
            duration_ms = begun.elapsed().as_millis() as u64,
            "dream.failed"
        );
        if let Err(store_error) = night::failed(&self.store, bot_id, error, pass) {
            tracing::warn!(bot_id, error = %crate::trace::error_text(&store_error), "dream.unrecorded");
        }
        error.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::{Origin, Owner};
    use crew_protocol::{BlockRole, HarnessEvent};
    use std::os::unix::fs::PermissionsExt;

    /// A `claude` that writes what it was asked with to `seen.*` and answers `body`.
    fn fake_claude(dir: &std::path::Path, body: &str) -> String {
        let script = dir.join("claude");
        std::fs::write(
            &script,
            format!("#!/bin/sh\nenv > '{d}/seen.env'\ncat > '{d}/seen.stdin'\ntouch '{d}/ran'\n{body}\n", d = dir.display()),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        script.to_string_lossy().into_owned()
    }

    const ANSWER: &str = r#"printf '%s\n' '{"is_error":false,"structured_output":{"operations":[
        {"op":"add","id":null,"content":"The user wants answers in two lines","quote":"con dos líneas basta"},
        {"op":"add","id":null,"content":"Invented from nothing","quote":"this was never said"}]},"total_cost_usd":0.001}'"#;

    struct Night {
        host: TurnHost,
        dir: std::path::PathBuf,
        bot: session::Session,
    }

    fn night_with(provider: &str, body: &str) -> Night {
        let host = TurnHost::test_new();
        let dir = std::env::temp_dir().join(format!("crew-night-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        host.override_binary("claude", fake_claude(&dir, body));
        host.override_binary("codex", fake_claude(&dir, body));
        let store = host.test_store();
        let workspace = crate::workspace::create(store, "w".into(), dir.to_string_lossy().into_owned()).unwrap().id;
        let bot = session::create(
            store,
            workspace,
            "bot".into(),
            "Lead".into(),
            provider.into(),
            "m".into(),
            "You keep the roadmap.".into(),
            "full".into(),
        )
        .unwrap();
        let night = Night { host, dir, bot };
        night.said("deja de mandarme tablas, con dos líneas basta");
        night.host.transcripts().apply(&night.bot.id, HarnessEvent::MessageDelta { text: "Hecho: dos líneas.".into() });
        night
    }

    fn night(body: &str) -> Night {
        night_with("claude", body)
    }

    impl Night {
        fn said(&self, text: &str) {
            self.host.transcripts().append_user(&self.bot.id, text, false, None, None);
        }

        fn memory(&self) -> Vec<crate::rules::Rule> {
            crate::rules::list(self.host.test_store(), Owner::Bot(&self.bot.id)).unwrap()
        }

        fn notes(&self) -> Vec<String> {
            self.host.transcripts().read(&self.bot.id, |blocks| {
                blocks.iter().filter(|block| block.role == BlockRole::System).map(|block| block.text.clone()).collect()
            })
        }

        fn ran(&self) -> bool {
            self.dir.join("ran").exists()
        }
    }

    #[test]
    fn a_night_pass_changes_the_memory_and_says_so_once() {
        let night = night(ANSWER);
        let changed = std::sync::Arc::new(Mutex::new(0));
        let seen = changed.clone();
        night.host.test_store().set_listener(std::sync::Arc::new(move |change| {
            if matches!(change, crate::store::Changed::Session(_)) {
                *seen.lock().unwrap() += 1;
            }
        }));
        let pass = night.host.dream_now(&night.bot.id).unwrap();
        assert_eq!(pass.status, "ok");
        // The quoted one stands, as the dreaming's; the one with words nobody said does not.
        let memory = night.memory();
        assert_eq!(memory.len(), 1);
        assert_eq!((memory[0].body.as_str(), memory[0].origin), ("The user wants answers in two lines", Origin::Dreaming));
        assert_eq!(pass.dropped, 0);
        assert_eq!(night.notes(), ["Memory tidied overnight: 1 learned."]);
        assert!(*changed.lock().unwrap() >= 1, "a dialog is told");
        let stdin = std::fs::read_to_string(night.dir.join("seen.stdin")).unwrap();
        assert!(
            stdin.starts_with("<memory>\nNone yet.\n</memory>\n\n<conversation>\n[#1 user] deja de mandarme tablas"),
            "{stdin}"
        );
        assert!(stdin.contains("[you] Hecho: dos líneas."), "{stdin}");

        // Nothing new from the user: the tick and the button both leave it be, and the chat gets no second line.
        std::fs::remove_file(night.dir.join("ran")).unwrap();
        night.host.dream_due();
        assert_eq!(night.host.dream_now(&night.bot.id).unwrap_err(), "Nothing new since the last run.");
        assert!(!night.ran());
        assert_eq!(night.notes().len(), 1);
    }

    #[test]
    fn a_pass_that_changes_nothing_leaves_no_line() {
        let night = night(r#"printf '%s\n' '{"is_error":false,"structured_output":{"operations":[]}}'"#);
        let pass = night.host.dream_now(&night.bot.id).unwrap();
        assert_eq!(pass.status, "empty");
        assert!(night.notes().is_empty());
        assert!(night.memory().is_empty());
    }

    /// A run that panicked while it held the gate does not stop the tidy-up for good.
    #[test]
    fn a_poisoned_gate_does_not_stop_the_next_tick() {
        let night = night(ANSWER);
        let gate = night.host.dreaming.clone();
        let _ = std::thread::spawn(move || {
            let _held = gate.gate.lock().unwrap();
            panic!("a run that died");
        })
        .join();
        assert!(night.host.dreaming.gate.is_poisoned());
        night.host.dream_these(vec![night.bot.id.clone()]);
        assert!(night.ran());
        assert_eq!(night.memory().len(), 1);
    }

    #[test]
    fn a_running_bot_is_left_for_the_next_tick() {
        let night = night(ANSWER);
        night.host.running.lock().unwrap().insert(night.bot.id.clone());
        night.host.dream_these(vec![night.bot.id.clone()]);
        assert!(!night.ran(), "its turn is running");
        assert!(night.host.dream_now(&night.bot.id).unwrap_err().contains("middle of a turn"));
        night.host.running.lock().unwrap().remove(&night.bot.id);
        night.host.dream_these(vec![night.bot.id.clone()]);
        assert!(night.ran());
        assert_eq!(night.memory().len(), 1);
    }

    #[test]
    fn the_live_cli_keeps_its_token() {
        let night = night(ANSWER);
        // The token the bot's own CLI was started with.
        let token = night.host.bridge.mint(&night.bot.id);
        night.host.dream_now(&night.bot.id).unwrap();
        assert!(night.host.bridge.whose(&token).is_some(), "the pass retired it");
        let env = std::fs::read_to_string(night.dir.join("seen.env")).unwrap();
        assert!(!env.contains(&token) && !env.contains("CREW_TOKEN"), "the run was handed it");
    }

    #[test]
    fn the_bot_hears_of_the_change_as_a_diff() {
        let night = night(ANSWER);
        let cwd = night.dir.to_string_lossy().into_owned();
        let host = &night.host;
        // A first turn made the prompt and the provider bound its conversation.
        assert_eq!(host.instruction_notes(&night.bot, &cwd, false, None), "");
        host.transcripts().apply(&night.bot.id, HarnessEvent::SessionProviderBound { provider_session_id: "conv-1".into() });
        host.dream_now(&night.bot.id).unwrap();
        let bot = session::get(host.test_store(), night.bot.id.clone()).unwrap().unwrap();
        let told = host.instruction_notes(&bot, &cwd, true, None);
        assert!(told.starts_with("<memory_update>\n") && told.ends_with("\n</memory_update>"), "{told}");
        assert!(told.contains("Added m1 (learned, ") && told.contains("The user wants answers in two lines"), "{told}");
        host.confirm_carried(&bot.id);
        assert_eq!(host.instruction_notes(&bot, &cwd, true, None), "", "told once, and the episode was not cut");
    }

    #[test]
    fn a_grok_bot_never_dreams() {
        let night = night_with("grok", ANSWER);
        night.host.dream_due();
        assert!(!night.ran());
        assert!(night.host.dream_now(&night.bot.id).unwrap_err().contains("do not tidy"));
        assert!(!night.ran());
    }

    /// The tick is the schedule's: a bot whose user wrote a moment ago is not tidied, at any hour.
    #[test]
    fn the_tick_leaves_a_bot_its_user_just_wrote_to() {
        let night = night(ANSWER);
        night.host.dream_due();
        assert!(!night.ran(), "the user was quiet for less than 30 minutes");
        assert!(night.memory().is_empty());
    }

    #[test]
    fn a_failed_pass_changes_nothing_and_is_tried_again_however_many_fail() {
        let night = night(r#"echo 'Credit balance is too low' >&2; exit 1"#);
        crate::rules::apply(
            night.host.test_store(),
            Owner::Bot(&night.bot.id),
            vec![crate::rules::Change::Add { body: "Never push to master.".into(), origin: Origin::User }],
        )
        .unwrap()
        .unwrap();
        for _ in 0..(2 * 10 + 1) {
            let error = night.host.dream_now(&night.bot.id).unwrap_err();
            assert!(error.contains("Credit balance"), "{error}");
        }
        assert_eq!(night.memory().len(), 1);
        // No line in the chat and no switch that went off: it is the same bot, due the same way.
        assert!(night.notes().is_empty(), "{:?}", night.notes());
        // The cursor did not move: what was said is still to be read.
        assert_eq!(night::cursor(night.host.test_store(), &night.bot.id).unwrap(), 0);
        assert!(night.host.dream_now(&night.bot.id).is_err());
    }

    /// The model takes up to two minutes: if the user wrote in the meantime, or a turn started,
    /// nothing is applied, and nothing is written of the pass, so it is tried again later.
    #[test]
    fn a_pass_is_dropped_if_the_user_wrote_or_a_turn_started_while_the_model_worked() {
        let slow = format!("sleep 1\n{ANSWER}");
        for turn_started in [false, true] {
            let night = night(&slow);
            let error = std::thread::scope(|scope| {
                let run = scope.spawn(|| night.host.dream_now(&night.bot.id).unwrap_err());
                while !night.ran() {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                if turn_started {
                    night.host.running.lock().unwrap().insert(night.bot.id.clone());
                } else {
                    night.said("espera, una cosa mas");
                }
                run.join().unwrap()
            });
            assert!(error.contains("in use while it tidied"), "{error}");
            assert!(night.memory().is_empty(), "nothing was applied");
            assert!(night.notes().is_empty());
            let passes: i64 = night
                .host
                .test_store()
                .with(|conn| conn.query_row("SELECT COUNT(*) FROM dream_passes", [], |row| row.get(0)))
                .unwrap();
            assert_eq!(passes, 0, "not even a failed run is written");
            assert_eq!(night::cursor(night.host.test_store(), &night.bot.id).unwrap(), 0);
        }
    }
}
