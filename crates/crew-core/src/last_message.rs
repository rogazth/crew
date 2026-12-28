//! The last thing said in a chat, as a list shows it under a name: what the user typed or what the
//! agent said, in one plain line. Tools, reasoning, system lines, hidden and quiet replies, the letters
//! of other bots and what a bot notes between two calls are not it. It follows what the chat draws
//! (`src/state/transcriptRows.ts`).

use std::collections::HashMap;

use crew_protocol::{Block, BlockRole, LastMessage};
use rusqlite::Connection;

use crate::blocks::is_no_reply;
use crate::session::Session;
use crate::store::Store;

const LIMIT: usize = 140;
/// Enough of a long message to fill the line, its marks and links included.
const READ: usize = 4_000;
/// A text longer than this was written to be read, wherever in the turn it is (`isOutput` in the window).
const NOTE_MAX: usize = 400;

/// The last message of a transcript. `working`: its last turn is still going.
pub fn latest(blocks: &[Block], bot: bool, working: bool) -> Option<LastMessage> {
    let mut reader = Reader::new(bot, working);
    blocks.iter().rev().find_map(|block| reader.read(block))
}

/// Reads a transcript from its end, a block at a time, until one is a message.
pub struct Reader {
    bot: bool,
    /// The turn being read is still going.
    live: bool,
    /// The turn's answer, its last text, has been passed.
    answered: bool,
    /// And it was the quiet marker: the chat draws only what was sent.
    quiet: bool,
}

impl Reader {
    pub fn new(bot: bool, working: bool) -> Self {
        Self { bot, live: working, answered: false, quiet: false }
    }

    pub fn read(&mut self, block: &Block) -> Option<LastMessage> {
        let hidden = block.hidden == Some(true);
        let from = match block.role {
            BlockRole::User => {
                *self = Self::new(self.bot, false);
                if hidden || block.from_bot.is_some() {
                    return None;
                }
                "user"
            }
            BlockRole::Assistant => {
                let silent = is_no_reply(&block.text);
                let sent = block.sent == Some(true);
                let answer = !sent && !self.answered;
                if answer {
                    self.answered = true;
                    self.quiet = silent;
                }
                // Of a bot's turn: what it sent, what it closed with, and what reads as written for the user.
                // While it goes, any other text may still turn out to be a note.
                let drawn = !self.bot || sent || (!self.quiet && ((answer && !self.live) || is_output(&block.text)));
                if !drawn || hidden || silent || block.streaming == Some(true) {
                    return None;
                }
                "agent"
            }
            _ => return None,
        };
        let head = block.text.char_indices().nth(READ).map_or(block.text.as_str(), |(end, _)| &block.text[..end]);
        // The user's words are theirs, marks and all.
        let mut text = if from == "user" { head.split_whitespace().collect::<Vec<_>>().join(" ") } else { plain(head) };
        if text.is_empty() {
            text = block.files.as_ref()?.first()?.name.clone();
        }
        Some(LastMessage { text: crate::routine::clip(&text, LIMIT), at: block.at.unwrap_or_default(), from: from.into() })
    }
}

/// A list, a table, code, or long.
fn is_output(text: &str) -> bool {
    let text = text.trim();
    text.encode_utf16().count() > NOTE_MAX
        || text.lines().any(|line| {
            let after_hashes = line.trim_start_matches('#');
            let after_digits = line.trim_start_matches(|c: char| c.is_ascii_digit());
            (1..=6).contains(&(line.len() - after_hashes.len())) && after_hashes.starts_with(' ')
                || ["```", "~~~", "|", "> ", "- ", "* ", "+ "].iter().any(|mark| line.starts_with(mark))
                || after_digits.len() < line.len() && (after_digits.starts_with(". ") || after_digits.starts_with(") "))
        })
}

const NAME: usize = 60;

/// What a session nobody named is listed as: the first line of what the user first wrote in it. Its
/// stored name stays the placeholder, so its provider is still asked for one, which then takes over.
fn opening(conn: &Connection, session_id: &str) -> rusqlite::Result<Option<String>> {
    crate::messages::find_oldest_said(conn, session_id, |block| {
        if block.role != BlockRole::User || block.hidden == Some(true) || block.from_bot.is_some() {
            return None;
        }
        let text = crate::titles::plain_mentions(&block.text);
        let line = text.lines().map(plain).find(|line| !line.is_empty());
        let line = line.or_else(|| Some(block.files.as_ref()?.first()?.name.clone()))?;
        Some(crate::routine::clip(&line, NAME))
    })
}

/// What the cache was read with: the same transcript reads another way for a bot, while it works, for
/// a session with no name of its own, and for a subagent.
type Key = (bool, bool, bool, bool);

/// Each session's last message, unnamed its [`opening`], and a subagent's tokens, so that a list reads a
/// transcript again only after it was written.
#[derive(Default)]
pub(crate) struct Cache(HashMap<String, (Key, Option<LastMessage>, Option<String>, Option<u64>)>);

/// Notes every write to a transcript, whoever makes it, on this connection and for as long as it lasts.
pub(crate) const WATCH: &str = "
    CREATE TEMP TABLE said_stale (session_id TEXT NOT NULL);
    CREATE TEMP TRIGGER said_stale_ai AFTER INSERT ON main.messages BEGIN
      INSERT INTO said_stale SELECT new.session_id WHERE NOT EXISTS (SELECT 1 FROM said_stale WHERE session_id = new.session_id);
    END;
    CREATE TEMP TRIGGER said_stale_au AFTER UPDATE ON main.messages BEGIN
      INSERT INTO said_stale SELECT new.session_id WHERE NOT EXISTS (SELECT 1 FROM said_stale WHERE session_id = new.session_id);
    END;
    CREATE TEMP TRIGGER said_stale_ad AFTER DELETE ON main.messages BEGIN
      INSERT INTO said_stale SELECT old.session_id WHERE NOT EXISTS (SELECT 1 FROM said_stale WHERE session_id = old.session_id);
    END;";

/// Puts on each session its last message, on an unnamed one the name it is listed by, and on a subagent
/// the tokens it has spent. A transcript that cannot be read leaves them as they are, and the session is
/// still listed.
pub(crate) fn fill(store: &Store, conn: &Connection, sessions: &mut [Session]) -> rusqlite::Result<()> {
    let mut cache = store.said();
    let stale: Vec<String> = conn
        .prepare_cached("DELETE FROM temp.said_stale RETURNING session_id")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in stale {
        cache.0.remove(&id);
    }
    for session in sessions {
        let unnamed = session.kind == "terminal" && crate::session::is_placeholder_name(&session.name, &session.provider);
        let child = session.kind == "child";
        let key = (session.kind == "bot", session.status == "working" || session.status == "needs-input", unnamed, child);
        let (said, name, tokens) = match cache.0.get(&session.id).filter(|(read, ..)| *read == key) {
            Some((_, said, name, tokens)) => (said.clone(), name.clone(), *tokens),
            None => {
                let mut reader = Reader::new(key.0, key.1);
                let Ok(said) = crate::messages::find_newest_said(conn, &session.id, |block| reader.read(block)) else { continue };
                let name = if unnamed { opening(conn, &session.id).unwrap_or_default() } else { None };
                let tokens = if child { crate::messages::spent(conn, &session.id).unwrap_or_default() } else { None };
                cache.0.insert(session.id.clone(), (key, said.clone(), name.clone(), tokens));
                (said, name, tokens)
            }
        };
        session.last_message = said;
        session.tokens = tokens;
        if let Some(name) = name {
            session.name = name;
        }
    }
    Ok(())
}

/// Markdown as words on one line. Simple on purpose: it is a preview, not a rendering. Code is kept as it
/// is, and so is a mark that is part of a word (`__init__.py`, `2**3`, `#42`).
fn plain(text: &str) -> String {
    let mut words: Vec<String> = Vec::new();
    let mut fenced = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        // Rules, bubble separators and the rule under a table's head.
        if !fenced && line.chars().all(|c| "-*_=|: ".contains(c)) && line.len() > 2 {
            continue;
        }
        let line = if fenced { line.to_string() } else { inline(unmarked(line)) };
        words.extend(line.split_whitespace().map(str::to_string));
    }
    words.join(" ")
}

/// A line without the marks that open it: heading, quote, list and task box.
fn unmarked(mut line: &str) -> &str {
    loop {
        let heading = line.trim_start_matches('#');
        let rest = heading.strip_prefix(' ').filter(|_| line.len() - heading.len() <= 6).unwrap_or(line);
        let rest = ["> ", "- ", "* ", "+ ", "[ ] ", "[x] "].iter().find_map(|mark| rest.strip_prefix(mark)).unwrap_or(rest);
        let digits = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let rest = match rest[digits..].strip_prefix(". ") {
            Some(item) if digits > 0 && digits < 4 => item,
            _ => rest,
        };
        if rest.len() == line.len() {
            return rest;
        }
        line = rest.trim_start();
    }
}

/// Stands for a code span while the marks around it are read.
const CODE: char = '\u{1}';

/// The text of a line: links as their labels, emphasis without its marks, code untouched.
fn inline(line: &str) -> String {
    let mut code = Vec::new();
    let mut open = String::new();
    let parts: Vec<&str> = line.split('`').collect();
    for (index, part) in parts.iter().enumerate() {
        if index % 2 == 0 {
            open.push_str(part);
        } else if index + 1 < parts.len() {
            code.push(*part);
            open.push(CODE);
        } else {
            open.push('`');
            open.push_str(part);
        }
    }
    let mut said = unlinked(&open);
    if said.starts_with('|') {
        said = said.replace('|', " ");
    }
    let mut code = code.into_iter();
    let mut out = String::new();
    for c in unemphasized(&said).chars() {
        match c {
            CODE => out.push_str(code.next().unwrap_or_default()),
            c => out.push(c),
        }
    }
    out
}

/// Without the `*`, `_` and `~~` that pair around words. A mark inside a word, or alone, is text.
fn unemphasized(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut dropped = vec![false; chars.len()];
    let mut open: Vec<(char, usize, usize)> = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        let mark = chars[at];
        let end = at + chars[at..].iter().take_while(|c| **c == mark).count();
        let length = end - at;
        if matches!(mark, '*' | '_') || mark == '~' && length == 2 {
            let before = at.checked_sub(1).map(|i| chars[i]);
            let after = chars.get(end);
            // Closing: it follows a word, and what comes after its punctuation is not one.
            let closes = before.is_some_and(|c| !c.is_whitespace())
                && chars[end..]
                    .iter()
                    .find(|c| c.is_whitespace() || c.is_alphanumeric() || **c == CODE)
                    .is_none_or(|c| c.is_whitespace());
            let opens = after.is_some_and(|c| !c.is_whitespace())
                && before.is_none_or(|c| c.is_whitespace() || "([{\"'\u{201c}\u{2018}\u{2014}-*_~".contains(c));
            let pair = open.iter().rposition(|(c, n, _)| *c == mark && *n == length).filter(|_| closes);
            if let Some(pair) = pair {
                let from = open[pair].2;
                dropped[from..from + length].fill(true);
                dropped[at..end].fill(true);
                open.truncate(pair);
            } else if opens {
                open.push((mark, length, at));
            }
        }
        at = end.max(at + 1);
    }
    chars.iter().zip(dropped).filter_map(|(c, dropped)| (!dropped).then_some(*c)).collect()
}

/// `[label](url)` as its label, and an image with none as its file's name.
fn unlinked(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        let found = rest[open + 1..].split_once("](").and_then(|(label, after)| {
            let (url, after) = after.split_once(')')?;
            (!label.contains('[')).then_some((label, url, after))
        });
        let Some((label, url, after)) = found else {
            out.push_str(&rest[..=open]);
            rest = &rest[open + 1..];
            continue;
        };
        let before = &rest[..open];
        let image = before.ends_with('!');
        out.push_str(before.strip_suffix('!').unwrap_or(before));
        out.push_str(if image && label.is_empty() { url.rsplit('/').next().unwrap_or(url) } else { label });
        rest = after;
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::blocks::new_block;
    use crew_protocol::{AttachedFile, BotRef};

    fn said(role: BlockRole, text: &str) -> Block {
        new_block(role, text.to_string())
    }

    fn text_of(blocks: &[Block]) -> Option<String> {
        latest(blocks, true, false).map(|last| last.text)
    }

    fn sent(text: &str) -> Block {
        let mut block = said(BlockRole::Assistant, text);
        block.sent = Some(true);
        block
    }

    #[test]
    fn it_is_what_the_user_typed_or_the_agent_said() {
        let mut blocks = vec![said(BlockRole::User, "check the deploy")];
        let last = latest(&blocks, true, false).expect("the user's");
        assert_eq!((last.text.as_str(), last.from.as_str()), ("check the deploy", "user"));
        assert_eq!(Some(last.at), blocks[0].at);
        blocks.push(said(BlockRole::Assistant, "It is green."));
        let last = latest(&blocks, true, false).expect("the agent's");
        assert_eq!((last.text.as_str(), last.from.as_str()), ("It is green.", "agent"));
        assert_eq!(latest(&[], true, false), None);
    }

    #[test]
    fn what_nobody_would_call_a_message_is_skipped() {
        let mut hidden = said(BlockRole::User, "<routine>wake</routine>");
        hidden.hidden = Some(true);
        let mut letter = said(BlockRole::User, "a letter");
        letter.from_bot = Some(BotRef { id: "b".into(), name: "Lead".into(), kind: None, machine: None });
        let mut streaming = said(BlockRole::Assistant, "half a");
        streaming.streaming = Some(true);
        let mut dropped = said(BlockRole::Assistant, "API Error");
        dropped.hidden = Some(true);
        for block in [
            hidden,
            letter,
            streaming,
            dropped,
            said(BlockRole::Tool, "ls"),
            said(BlockRole::Reasoning, "hmm"),
            said(BlockRole::System, "Stopped"),
            said(BlockRole::Approval, "run rm?"),
            said(BlockRole::Question, "which one?"),
            said(BlockRole::Assistant, "**NO_REPLY**"),
            said(BlockRole::Assistant, "  \n---\n"),
        ] {
            let text = block.text.clone();
            assert_eq!(text_of(&[said(BlockRole::User, "before"), block]).as_deref(), Some("before"), "{text}");
        }
    }

    #[test]
    fn a_note_between_two_calls_is_not_a_message_of_a_bot() {
        let ask = said(BlockRole::User, "check");
        let note = said(BlockRole::Assistant, "Looking now.");
        let call = said(BlockRole::Tool, "ls");
        let answer = said(BlockRole::Assistant, "All good.");
        let turn = vec![ask.clone(), note.clone(), call.clone(), answer];
        assert_eq!(text_of(&turn[..]).as_deref(), Some("All good."));
        // While the turn goes, nothing unsent is a message yet, unless it was written to be read.
        let going = |blocks: &[Block]| latest(blocks, true, true).map(|last| last.text);
        assert_eq!(going(&turn).as_deref(), Some("check"));
        let list = said(BlockRole::Assistant, "- one\n- two");
        assert_eq!(going(&[ask.clone(), list.clone(), call.clone(), note.clone()]).as_deref(), Some("one two"));
        assert_eq!(going(&[ask.clone(), sent("On it."), call.clone()]).as_deref(), Some("On it."));
        // The turn before is over, and its answer stands.
        let next = [ask.clone(), note.clone(), ask.clone(), call.clone(), note.clone()];
        assert_eq!(latest(&next[..3], true, false).unwrap().text, "check");
        // An ended turn's notes stay notes: here the answer is hidden, and they are not it.
        let mut error = said(BlockRole::Assistant, "API Error");
        error.hidden = Some(true);
        assert_eq!(text_of(&[ask.clone(), note.clone(), call.clone(), error]).as_deref(), Some("check"));
        // A session's chat draws every text.
        assert_eq!(latest(&[ask, note, call], false, true).unwrap().text, "Looking now.");
    }

    #[test]
    fn a_quiet_turn_shows_only_what_was_sent_in_it() {
        let mut quiet = said(BlockRole::Assistant, "NO_REPLY");
        quiet.hidden = Some(true);
        let mut wake = said(BlockRole::User, "wake");
        wake.hidden = Some(true);
        let list = said(BlockRole::Assistant, "- looked");
        let before = said(BlockRole::Assistant, "Yesterday's news.");
        let mut blocks = vec![before, wake.clone(), list.clone(), quiet.clone()];
        assert_eq!(text_of(&blocks).as_deref(), Some("Yesterday's news."));
        blocks.extend([wake, sent("The deploy failed."), list, quiet]);
        assert_eq!(text_of(&blocks).as_deref(), Some("The deploy failed."));
    }

    #[test]
    fn the_agents_text_is_one_line_without_markdown_marks() {
        let line = |text: &str| text_of(&[said(BlockRole::Assistant, text)]).unwrap();
        assert_eq!(
            line("## Done\n\n- **moved** the _two_ cards on the [board](https://x.test/b)\n> `npm test`   passed\n```sh\nls\n```\n---\n| a | b |\n|---|---|\n2 * 3 in snake_case [1]"),
            "Done moved the two cards on the board npm test passed ls a b 2 * 3 in snake_case [1]"
        );
        assert_eq!(line("![](/tmp/shot.png)"), "shot.png");
        for kept in ["__init__.py", "2**3 is 8", "#42 is fixed", "*.ts and *.rs", "a_b_c", "https://x.test/_next/_app.js"] {
            assert_eq!(line(kept), kept);
        }
        assert_eq!(line("**Done.** See `__init__` and (*this*), then ~~that~~."), "Done. See __init__ and (this), then that.");
        assert_eq!(line("**_both_** and __bold__"), "both and bold");
    }

    #[test]
    fn the_users_words_are_left_as_typed() {
        let typed = "# why is **2**3**   in\n__init__.py `x`?";
        assert_eq!(text_of(&[said(BlockRole::User, typed)]).unwrap(), "# why is **2**3** in __init__.py `x`?");
    }

    #[test]
    fn a_long_one_is_cut_on_a_character() {
        for letter in ["a", "ñ", "日", "🎉"] {
            let text = text_of(&[said(BlockRole::User, &letter.repeat(9_000))]).expect("text");
            assert_eq!(text.chars().count(), 140, "{letter}");
            assert!(text.ends_with('…') && text.starts_with(letter), "{text}");
        }
        assert_eq!(text_of(&[said(BlockRole::User, &"é".repeat(140))]).expect("text"), "é".repeat(140));
    }

    #[test]
    fn a_file_with_no_text_is_its_name() {
        let mut block = said(BlockRole::User, "");
        block.files = Some(vec![AttachedFile { name: "invoice.pdf".into(), path: "/tmp/x".into(), kind: None, size: None }]);
        assert_eq!(text_of(&[block]).as_deref(), Some("invoice.pdf"));
    }
}
