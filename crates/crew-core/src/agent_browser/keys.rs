//! The keys a US keyboard has for each character, so typing sends the
//! keydown, keypress and keyup a person's keyboard would. A character with no
//! key goes in as text (`Input.insertText`), as an IME would put it.

pub struct Key {
    pub key: String,
    pub code: &'static str,
    pub key_code: u32,
    pub shift: bool,
    /// What the key types; `None` for keys that type nothing.
    pub text: Option<String>,
}

const DIGIT_CODES: [&str; 10] =
    ["Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9"];
const LETTER_CODES: [&str; 26] = [
    "KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ", "KeyK", "KeyL", "KeyM", "KeyN", "KeyO",
    "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT", "KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ",
];
const SHIFTED_DIGITS: &str = ")!@#$%^&*(";

/// (unshifted, shifted, code, keyCode)
const PUNCTUATION: &[(char, char, &str, u32)] = &[
    ('-', '_', "Minus", 189),
    ('=', '+', "Equal", 187),
    ('[', '{', "BracketLeft", 219),
    (']', '}', "BracketRight", 221),
    ('\\', '|', "Backslash", 220),
    (';', ':', "Semicolon", 186),
    ('\'', '"', "Quote", 222),
    (',', '<', "Comma", 188),
    ('.', '>', "Period", 190),
    ('/', '?', "Slash", 191),
    ('`', '~', "Backquote", 192),
];

pub fn for_char(c: char) -> Option<Key> {
    let typed =
        |key: char, code, key_code, shift| Some(Key { key: key.to_string(), code, key_code, shift, text: Some(key.to_string()) });
    match c {
        'a'..='z' => typed(c, LETTER_CODES[c as usize - 'a' as usize], c.to_ascii_uppercase() as u32, false),
        'A'..='Z' => typed(c, LETTER_CODES[c as usize - 'A' as usize], c as u32, true),
        '0'..='9' => typed(c, DIGIT_CODES[c as usize - '0' as usize], c as u32, false),
        ' ' => typed(' ', "Space", 32, false),
        '\n' | '\r' => named("Enter"),
        '\t' => named("Tab"),
        _ => {
            if let Some(digit) = SHIFTED_DIGITS.find(c) {
                return typed(c, DIGIT_CODES[digit], '0' as u32 + digit as u32, true);
            }
            let &(plain, shifted, code, key_code) =
                PUNCTUATION.iter().find(|(plain, shifted, ..)| *plain == c || *shifted == c)?;
            typed(c, code, key_code, c == shifted && c != plain)
        }
    }
}

/// Keys by their `KeyboardEvent.key` name.
pub fn named(name: &str) -> Option<Key> {
    let (code, key_code, text) = match name {
        "Enter" => ("Enter", 13, Some("\r")),
        "Tab" => ("Tab", 9, None),
        "Backspace" => ("Backspace", 8, None),
        "Delete" => ("Delete", 46, None),
        "Escape" => ("Escape", 27, None),
        "ArrowLeft" => ("ArrowLeft", 37, None),
        "ArrowUp" => ("ArrowUp", 38, None),
        "ArrowRight" => ("ArrowRight", 39, None),
        "ArrowDown" => ("ArrowDown", 40, None),
        "Home" => ("Home", 36, None),
        "End" => ("End", 35, None),
        _ => return None,
    };
    Some(Key { key: name.to_string(), code, key_code, shift: false, text: text.map(String::from) })
}

/// One key press with what is held: `browser_act` press.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chord {
    pub key: String,
    pub code: String,
    pub key_code: u32,
    /// What it types; none under ⌘ or Ctrl, where a letter is a shortcut.
    pub text: Option<String>,
    pub alt: bool,
    pub ctrl: bool,
    pub meta: bool,
    pub shift: bool,
    /// The editing command the shortcut runs (`selectAll`), which Chrome
    /// only runs for a synthetic key when told to.
    pub command: Option<&'static str>,
}

impl Chord {
    /// CDP's modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8.
    pub fn modifiers(&self) -> u32 {
        u32::from(self.alt) | u32::from(self.ctrl) << 1 | u32::from(self.meta) << 2 | u32::from(self.shift) << 3
    }
}

/// Every key name `press` takes beyond single characters, as (name, key, code, keyCode, text).
const CHORD_NAMES: &[(&str, &str, &str, u32, Option<&str>)] = &[
    ("enter", "Enter", "Enter", 13, Some("\r")),
    ("return", "Enter", "Enter", 13, Some("\r")),
    ("tab", "Tab", "Tab", 9, None),
    ("escape", "Escape", "Escape", 27, None),
    ("esc", "Escape", "Escape", 27, None),
    ("backspace", "Backspace", "Backspace", 8, None),
    ("delete", "Delete", "Delete", 46, None),
    ("space", " ", "Space", 32, Some(" ")),
    ("arrowup", "ArrowUp", "ArrowUp", 38, None),
    ("up", "ArrowUp", "ArrowUp", 38, None),
    ("arrowdown", "ArrowDown", "ArrowDown", 40, None),
    ("down", "ArrowDown", "ArrowDown", 40, None),
    ("arrowleft", "ArrowLeft", "ArrowLeft", 37, None),
    ("left", "ArrowLeft", "ArrowLeft", 37, None),
    ("arrowright", "ArrowRight", "ArrowRight", 39, None),
    ("right", "ArrowRight", "ArrowRight", 39, None),
    ("home", "Home", "Home", 36, None),
    ("end", "End", "End", 35, None),
    ("pageup", "PageUp", "PageUp", 33, None),
    ("pagedown", "PageDown", "PageDown", 34, None),
];

/// The editing shortcuts, as the commands they run: ⌘ on macOS, Ctrl elsewhere.
const SHORTCUTS: &[(&str, &str)] =
    &[("a", "selectAll"), ("c", "copy"), ("x", "cut"), ("v", "paste"), ("z", "undo"), ("shift+z", "redo"), ("y", "redo")];

fn chord_key(name: &str) -> Option<(String, String, u32, Option<String>)> {
    let lower = name.to_ascii_lowercase();
    if let Some(&(_, key, code, key_code, text)) = CHORD_NAMES.iter().find(|(alias, ..)| *alias == lower) {
        return Some((key.into(), code.into(), key_code, text.map(String::from)));
    }
    if let Some(n) = lower.strip_prefix('f').and_then(|n| n.parse::<u32>().ok()).filter(|n| (1..=12).contains(n)) {
        return Some((format!("F{n}"), format!("F{n}"), 111 + n, None));
    }
    let mut chars = name.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else { return None };
    Some(match for_char(c.to_ascii_lowercase()).filter(|_| c.is_ascii_alphanumeric() || !c.is_ascii_uppercase()) {
        Some(key) => (c.to_string(), key.code.to_string(), key.key_code, Some(c.to_string())),
        // Anything else types as itself; the page sees the character, which is what text input reads.
        None => (c.to_string(), String::new(), 0, Some(c.to_string())),
    })
}

/// "Enter", "Meta+A", "Control+Shift+K", "Shift+Tab": modifiers first, the
/// key last, joined by "+". A "+" key is typed with `browser_act` type.
pub fn parse_chord(chord: &str, mac: bool) -> Result<Chord, String> {
    let mut parts: Vec<&str> = chord.split('+').map(str::trim).collect();
    let name = parts.pop().unwrap_or("");
    if name.is_empty() {
        return Err(format!("\"{chord}\" names no key. Try Enter, Tab, Escape, ArrowDown or Meta+A."));
    }
    let (mut alt, mut ctrl, mut meta, mut shift) = (false, false, false, false);
    for part in parts {
        match part.to_ascii_lowercase().as_str() {
            "alt" | "option" | "opt" => alt = true,
            "control" | "ctrl" => ctrl = true,
            "meta" | "cmd" | "command" => meta = true,
            "shift" => shift = true,
            _ => return Err(format!("\"{part}\" is not a modifier. Use Meta, Control, Alt or Shift.")),
        }
    }
    let (key, code, key_code, text) = chord_key(name)
        .ok_or_else(|| format!("\"{name}\" is not a key. Try Enter, Tab, Escape, Backspace, ArrowDown, a letter or F1-F12."))?;
    let shifted = match &text {
        Some(t) if shift && t.len() == 1 && t.chars().all(|c| c.is_ascii_lowercase()) => Some(t.to_ascii_uppercase()),
        other => other.clone(),
    };
    let typing = text.is_some() && !ctrl && !meta;
    let primary = if mac { meta && !ctrl } else { ctrl && !meta };
    let command = (primary && !alt)
        .then(|| {
            let wanted = format!("{}{}", if shift { "shift+" } else { "" }, key.to_ascii_lowercase());
            SHORTCUTS.iter().find(|(name, _)| *name == wanted).map(|(_, command)| *command)
        })
        .flatten();
    Ok(Chord {
        key: match (&shifted, shift) {
            (Some(t), true) => t.clone(),
            _ => key,
        },
        code,
        key_code,
        text: if typing { shifted } else { None },
        alt,
        ctrl,
        meta,
        shift,
        command,
    })
}

#[cfg(test)]
mod unit {
    use super::*;

    fn bare(key: &str, code: &str, key_code: u32, text: Option<&str>) -> Chord {
        Chord {
            key: key.into(),
            code: code.into(),
            key_code,
            text: text.map(String::from),
            alt: false,
            ctrl: false,
            meta: false,
            shift: false,
            command: None,
        }
    }

    #[test]
    fn a_named_key_carries_its_text_so_enter_submits() {
        assert_eq!(parse_chord("Enter", false).unwrap(), bare("Enter", "Enter", 13, Some("\r")));
        assert_eq!(parse_chord("Escape", false).unwrap(), bare("Escape", "Escape", 27, None));
    }

    #[test]
    fn under_ctrl_a_letter_is_a_shortcut_not_text() {
        let chord = parse_chord("Control+Shift+K", false).unwrap();
        assert_eq!((chord.key.as_str(), chord.code.as_str(), chord.key_code, chord.text.clone()), ("K", "KeyK", 75, None));
        assert!(chord.ctrl && chord.shift && !chord.meta && !chord.alt);
        assert_eq!(chord.modifiers(), 2 | 8);
    }

    #[test]
    fn editing_shortcuts_run_their_command_with_cmd_on_mac_and_ctrl_elsewhere() {
        assert_eq!(parse_chord("Meta+A", true).unwrap().command, Some("selectAll"));
        assert_eq!(parse_chord("Cmd+Shift+Z", true).unwrap().command, Some("redo"));
        assert_eq!(parse_chord("Control+A", false).unwrap().command, Some("selectAll"));
        assert_eq!(parse_chord("Meta+A", false).unwrap().command, None);
        assert_eq!(parse_chord("Control+A", true).unwrap().command, None);
    }

    #[test]
    fn takes_the_usual_aliases_in_any_case() {
        assert_eq!(parse_chord("esc", false).unwrap().key, "Escape");
        assert_eq!(parse_chord("Down", false).unwrap().key, "ArrowDown");
        let chord = parse_chord("cmd+option+i", false).unwrap();
        assert!(chord.key == "i" && chord.meta && chord.alt);
        assert!(parse_chord("Shift+Tab", false).unwrap().shift);
        assert_eq!(parse_chord("F5", false).unwrap().key_code, 116);
        assert_eq!(parse_chord("Space", false).unwrap().text.as_deref(), Some(" "));
        let a = parse_chord("Shift+a", false).unwrap();
        assert_eq!((a.key.as_str(), a.text.as_deref(), a.code.as_str()), ("A", Some("A"), "KeyA"));
    }

    #[test]
    fn refuses_what_it_cannot_press() {
        assert!(parse_chord("Hyper+A", false).unwrap_err().contains("not a modifier"));
        assert!(parse_chord("Enterr", false).unwrap_err().contains("not a key"));
        assert!(parse_chord("Meta+", false).unwrap_err().contains("names no key"));
    }
}
