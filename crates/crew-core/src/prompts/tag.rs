//! The tags every prompt Crew injects is built from, named once (plan, trabajo 11).
//!
//! The text of the prompts, the envelopes, the notes, grok's exception and the
//! tests all read the names from here. A name has no `crew_` prefix, is
//! snake_case and sits one level under the root of its prompt. Content that is
//! not Crew's (a description, a rule, a letter) goes through [`body`] and
//! [`attr`] on its way in, so it cannot close the block that holds it.

pub const BOT: &str = "bot";
pub const SUBAGENT: &str = "subagent";
pub const SESSION: &str = "session";
pub const DESCRIPTION: &str = "description";
pub const WORKSPACE: &str = "workspace";
pub const CONVERSATION: &str = "conversation";
pub const MEMORY: &str = "memory";
pub const TURNS: &str = "turns";
pub const HANDING_OFF: &str = "handing_off";
pub const TOOLS: &str = "tools";
pub const PROCESSES: &str = "processes";
pub const BROWSER: &str = "browser";
pub const HOW_YOU_TALK: &str = "how_you_talk";
pub const HISTORY: &str = "history";
pub const TURN: &str = "turn";
pub const MESSAGE: &str = "message";
pub const RESULT: &str = "result";
pub const QUESTION: &str = "question";
pub const APPROVAL: &str = "approval";
pub const ROUTINE: &str = "routine";
pub const ROUTINE_RUN: &str = "routine_run";
pub const EARLIER_REPORT: &str = "earlier_report";
pub const NOTES: &str = "notes";
pub const ROUTINE_REPORT: &str = "routine_report";
pub const DESCRIPTION_UPDATE: &str = "description_update";
pub const WORKSPACE_UPDATE: &str = "workspace_update";
pub const MEMORY_UPDATE: &str = "memory_update";
pub const INSTRUCTIONS_UPDATE: &str = "instructions_update";
pub const USAGE_UPDATE: &str = "usage_update";
pub const CONFIRMATION: &str = "confirmation";
pub const FIRST_TURN: &str = "first_turn";
pub const FIRST_MESSAGE: &str = "first_message";
pub const OTHER_BOTS: &str = "other_bots";
pub const CONNECTED_APPS: &str = "connected_apps";

/// Every name, the only list of them. Some are reserved for later jobs
/// (`how_you_talk`, the notes): a name here that no text uses yet costs nothing.
pub const TAGS: &[&str] = &[
    BOT,
    SUBAGENT,
    SESSION,
    DESCRIPTION,
    WORKSPACE,
    CONVERSATION,
    MEMORY,
    TURNS,
    HANDING_OFF,
    TOOLS,
    PROCESSES,
    BROWSER,
    HOW_YOU_TALK,
    HISTORY,
    TURN,
    MESSAGE,
    RESULT,
    QUESTION,
    APPROVAL,
    ROUTINE,
    ROUTINE_RUN,
    EARLIER_REPORT,
    NOTES,
    ROUTINE_REPORT,
    DESCRIPTION_UPDATE,
    WORKSPACE_UPDATE,
    MEMORY_UPDATE,
    INSTRUCTIONS_UPDATE,
    USAGE_UPDATE,
    CONFIRMATION,
    FIRST_TURN,
    FIRST_MESSAGE,
    OTHER_BOTS,
    CONNECTED_APPS,
];

/// The names a text that Crew sends can open with: the roots, the turn's own
/// markers, the envelopes and the notes. The rest (`memory`, `tools`, `browser`,
/// `description`…) are generic words a CLI could wrap one of its own injected
/// messages in, so a reader that drops injected text must not spare them.
pub const OPENERS: &[&str] = &[
    BOT,
    SUBAGENT,
    SESSION,
    WORKSPACE,
    HISTORY,
    TURN,
    MESSAGE,
    RESULT,
    QUESTION,
    APPROVAL,
    ROUTINE,
    ROUTINE_REPORT,
    DESCRIPTION_UPDATE,
    WORKSPACE_UPDATE,
    MEMORY_UPDATE,
    INSTRUCTIONS_UPDATE,
    USAGE_UPDATE,
    CONFIRMATION,
    FIRST_TURN,
    FIRST_MESSAGE,
];

/// An opening tag, `<name a="b">`; the values go through [`attr`].
pub fn open(name: &str, attrs: &[(&str, &str)]) -> String {
    let mut out = format!("<{name}");
    for (key, value) in attrs {
        out.push_str(&format!(" {key}=\"{}\"", attr(value)));
    }
    out.push('>');
    out
}

pub fn close(name: &str) -> String {
    format!("</{name}>")
}

/// A block: the opening tag, a line break, the body, a line break, the closing
/// tag. The body is written as given; pass what is not Crew's through [`body`].
pub fn block(name: &str, attrs: &[(&str, &str)], body: &str) -> String {
    format!("{}\n{body}\n{}", open(name, attrs), close(name))
}

/// A tag that closes itself, `<turn block="3"/>`.
pub fn marker(name: &str, attrs: &[(&str, &str)]) -> String {
    let opening = open(name, attrs);
    format!("{}/>", &opening[..opening.len() - 1])
}

/// Text that is not Crew's, made safe inside a block: a closing tag of any of
/// [`TAGS`], in any case, loses its `/` to a backslash (`</rules>` becomes
/// `<\/rules>`). An opening tag is left alone: it does not break the block
/// that holds it.
pub fn body(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    let mut at = 0;
    while let Some(found) = text[at..].find("</") {
        let start = at + found;
        let rest = &bytes[start + 2..];
        let closes = TAGS.iter().any(|name| rest.len() >= name.len() && rest[..name.len()].eq_ignore_ascii_case(name.as_bytes()));
        if closes {
            out.push_str(&text[from..start]);
            out.push_str("<\\/");
            from = start + 2;
        }
        at = start + 2;
    }
    out.push_str(&text[from..]);
    out
}

/// A value inside an attribute: `&`, `"`, `<` and `>` escaped, line breaks
/// turned into spaces.
pub fn attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\n' | '\r' => out.push(' '),
            other => out.push(other),
        }
    }
    out
}

/// Whether the text, past its leading whitespace, opens with a tag a Crew
/// text can open with ([`OPENERS`]): `<name` followed by `>`, a space, a line
/// break or `/`.
pub fn opens_with_tag(text: &str) -> bool {
    let Some(rest) = text.trim_start().strip_prefix('<') else { return false };
    let rest = rest.as_bytes();
    OPENERS.iter().any(|name| {
        rest.len() > name.len()
            && rest[..name.len()].eq_ignore_ascii_case(name.as_bytes())
            && matches!(rest[name.len()], b'>' | b' ' | b'/' | b'\n' | b'\t' | b'\r')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_names_are_one_list_without_repeats_and_the_openers_are_among_them() {
        let mut seen = std::collections::BTreeSet::new();
        for name in TAGS {
            assert!(seen.insert(*name), "{name} twice");
            assert!(name.chars().all(|c| c.is_ascii_lowercase() || c == '_'), "{name} is not snake_case");
            assert!(!name.starts_with("crew"), "{name}");
        }
        for name in OPENERS {
            assert!(TAGS.contains(name), "{name} is not in TAGS");
        }
    }

    #[test]
    fn a_tag_is_written_with_its_attributes_escaped() {
        assert_eq!(open("message", &[("from", "Coder"), ("id", "s1")]), "<message from=\"Coder\" id=\"s1\">");
        assert_eq!(open("workspace", &[("name", "a\"b<c>&\nd")]), "<workspace name=\"a&quot;b&lt;c&gt;&amp; d\">");
        assert_eq!(close("rules"), "</rules>");
        assert_eq!(block("rules", &[], "[r1] Hi."), "<rules>\n[r1] Hi.\n</rules>");
        assert_eq!(marker("turn", &[("block", "3")]), "<turn block=\"3\"/>");
        assert_eq!(marker("turn", &[]), "<turn/>");
    }

    #[test]
    fn a_closing_tag_in_content_is_defused_in_any_case_and_an_opening_one_is_not() {
        assert_eq!(body("a </description> b </MEMORY> c </Message>"), "a <\\/description> b <\\/MEMORY> c <\\/Message>");
        assert_eq!(body("<memory>open</history"), "<memory>open<\\/history");
        assert_eq!(body("</<//memory></ memory></unknown> </"), "</<//memory></ memory></unknown> </");
        assert_eq!(body("</</memory>"), "</<\\/memory>");
        assert_eq!(body("plain ñ text"), "plain ñ text");
        for name in TAGS {
            let held = block(MEMORY, &[], &body(&format!("x </{name}> y")));
            assert_eq!(held.matches("</memory>").count(), 1, "{name}: {held}");
        }
    }

    #[test]
    fn only_a_text_that_can_come_from_crew_opens_with_a_tag() {
        for yes in [
            "<message from=\"a\" id=\"b\">hola</message>",
            "<turn block=\"1\"/>\n\nhola",
            "  \n<workspace name=\"x\">\nA small app.\n</workspace>",
            "<bot>\nYou are Lead",
            "<subagent>",
            "<history>\n[you] hi",
            "<ROUTINE name=\"a\">",
            "<turn/>",
        ] {
            assert!(opens_with_tag(yes), "{yes}");
        }
        for no in [
            "<user_info>home</user_info>",
            "<git_status>clean</git_status>",
            "<system-reminder>x</system-reminder>",
            "<rules>x</rules>",
            "<tools>",
            "<browser>",
            "<description>x",
            "<messages>",
            "<turned>",
            "<turn",
            "<messagefrom>",
            "message>",
            "hola <message>",
            "",
        ] {
            assert!(!opens_with_tag(no), "{no}");
        }
    }
}
