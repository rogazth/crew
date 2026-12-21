//! One tab and the frames in it. Out-of-process iframes (another site's) are
//! targets of their own, with their own session: reading or finding a node in
//! one goes to that session, while mouse and keys always go to the page's,
//! as a person's input reaches the window and Chrome routes it to the frame.

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use super::browser::{page_of, State, Target};
use super::cdp::Event;
use super::identity::Identity;
use super::keys::{self, Key};
use super::Connection;

pub const NAVIGATION_TIMEOUT: Duration = Duration::from_secs(30);
/// What a wait on a tab that was closed under it answers.
pub const TAB_GONE: &str = "The tab closed.";
/// The isolated world reads run in: it shares the DOM, never the page's globals.
const WORLD: &str = "crew";

const SHIFT: u32 = 8;
const SELECT_ALL_MODIFIER: u32 = if cfg!(target_os = "macos") { 4 } else { 2 };

#[derive(Clone, Debug, Default)]
pub struct Activity {
    pub requests: VecDeque<Value>,
    pub log: VecDeque<Value>,
    /// `[level] message (source:line)`, only while the console is read.
    pub console: VecDeque<String>,
    /// Whether the page's console is being read now (see `Policy::console`).
    pub console_read: bool,
    /// What happened to the page on its own (a dialog answered, a download
    /// refused), numbered, for the call it happened during.
    pub notes: VecDeque<(u64, String)>,
}

#[derive(Clone, Debug)]
pub struct AxNode {
    pub role: String,
    pub name: String,
    pub value: Option<String>,
    pub backend_id: Option<i64>,
}

pub struct Page {
    conn: Connection,
    state: Arc<State>,
    pub target: Target,
}

impl Page {
    pub(crate) fn new(conn: Connection, state: Arc<State>, target: Target) -> Self {
        Self { conn, state, target }
    }

    pub fn connection(&self) -> &Connection {
        &self.conn
    }

    fn send(&self, method: &str, params: Value) -> Result<Value, String> {
        self.conn.send(Some(&self.target.session), method, params)
    }

    /// The number of the latest note about any page, to tell later which came during a call.
    pub fn notes_seen(&self) -> u64 {
        self.state.notes_seen()
    }

    /// What happened to this page on its own since note `seen`.
    pub fn notes_after(&self, seen: u64) -> Vec<String> {
        self.activity().notes.into_iter().filter(|(seq, _)| *seq > seen).map(|(_, said)| said).collect()
    }

    pub fn set_busy(&self, busy: bool) {
        self.state.set_busy(&self.target.target_id, busy);
    }

    /// Whether the tab is gone: closed, by the user or by the page itself.
    pub fn gone(&self) -> bool {
        !self.state.targets().contains_key(&self.target.session)
    }

    /// Evaluates in every frame of the page, out-of-process ones and the
    /// same-site ones in each, and gives back what each answered.
    pub fn evaluate_everywhere(&self, expression: &str) -> Vec<Result<Value, String>> {
        let mut sessions = vec![self.target.session.clone()];
        sessions.extend(self.frames().into_iter().map(|frame| frame.session));
        let mut out = Vec::new();
        for session in sessions {
            out.push(evaluate_isolated_in(&self.conn, &session, None, expression));
            for (frame, _) in child_frames(&self.conn, &session) {
                out.push(evaluate_isolated_in(&self.conn, &session, Some(&frame), expression));
            }
        }
        out
    }

    /// The out-of-process iframes in this page, at any depth.
    pub fn frames(&self) -> Vec<Target> {
        let targets = self.state.targets();
        targets
            .values()
            .filter(|target| {
                target.kind == "iframe"
                    && page_of(&targets, &target.session).is_some_and(|page| page.target_id == self.target.target_id)
            })
            .cloned()
            .collect()
    }

    /// The first out-of-process iframe whose URL holds `part`, waiting for it to attach.
    pub fn frame(&self, part: &str, timeout: Duration) -> Result<Target, String> {
        let until = Instant::now() + timeout;
        loop {
            let frame = self.frames().into_iter().find(|frame| frame.url.contains(part) || self.frame_url(frame).contains(part));
            if let Some(frame) = frame {
                return Ok(frame);
            }
            if Instant::now() >= until {
                return Err(format!("No out-of-process frame at {part}."));
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    fn frame_url(&self, frame: &Target) -> String {
        let tree = self.conn.send(Some(&frame.session), "Page.getFrameTree", json!({})).unwrap_or_default();
        tree["frameTree"]["frame"]["url"].as_str().unwrap_or("").to_string()
    }

    pub fn navigate(&self, url: &str) -> Result<(), String> {
        match self.load(url, NAVIGATION_TIMEOUT)? {
            true => Ok(()),
            false => Err(format!("Waited {} ms for the page.", NAVIGATION_TIMEOUT.as_millis())),
        }
    }

    /// Loads `url`: true once it fired `load`, false while it is still loading
    /// at `timeout`. A network failure is the error, in Chrome's words.
    pub fn load(&self, url: &str, timeout: Duration) -> Result<bool, String> {
        self.leaving_for(url);
        let started = crate::store::now_millis();
        let events = self.conn.events();
        let went = self.send("Page.navigate", json!({ "url": url }))?;
        if let Some(error) = went["errorText"].as_str().filter(|error| !error.is_empty()) {
            return self.aborted(url, error, started, &events, timeout);
        }
        if went.get("loaderId").is_none_or(Value::is_null) {
            return Ok(true);
        }
        Ok(self.wait_event(&events, timeout, |event| event.method == "Page.loadEventFired").is_ok())
    }

    /// A navigation that answered with an error. Accepting a certificate
    /// aborts the first attempt and loads the page in a second (Chrome 158):
    /// what the certificate events of this navigation said decides it, and
    /// a refused one names its code.
    fn aborted(
        &self,
        url: &str,
        error: &str,
        started: i64,
        events: &std::sync::mpsc::Receiver<Arc<Event>>,
        timeout: Duration,
    ) -> Result<bool, String> {
        let host = |url: &str| url::Url::parse(url).ok().and_then(|url| url.host_str().map(str::to_ascii_lowercase));
        let target = host(url);
        // The document's own host decides; a subresource refused elsewhere does not.
        let decided = |activity: &Activity| {
            activity.log.iter().rev().take_while(|line| line["at"].as_i64().is_none_or(|at| at >= started)).find_map(|line| {
                let kind = line["kind"].as_str()?;
                (host(line["url"].as_str()?) == target).then(|| (line["accepted"] == json!(true), kind.to_string()))
            })
        };
        // The certificate event and the answer arrive on different threads.
        let until = Instant::now() + Duration::from_millis(1500);
        let decision = loop {
            if let Some(decision) = decided(&self.activity()) {
                break Some(decision);
            }
            if error != "net::ERR_ABORTED" || Instant::now() >= until {
                break None;
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        match decision {
            Some((true, _)) => {
                let loaded = self.wait_event(events, timeout, |event| event.method == "Page.loadEventFired").is_ok();
                if self.failed() {
                    return Err(format!("{url}: {error}"));
                }
                Ok(loaded)
            }
            // Chrome 158 reports the type without the `net::` its error pages show.
            Some((false, kind)) if !kind.starts_with("net::") => Err(format!("{url}: net::{kind}")),
            Some((false, kind)) => Err(format!("{url}: {kind}")),
            None => Err(format!("{url}: {error}")),
        }
    }

    /// Whether the tab shows Chrome's error page for a load that failed.
    pub fn failed(&self) -> bool {
        let tree = self.send("Page.getFrameTree", json!({})).unwrap_or_default();
        tree["frameTree"]["frame"]["unreachableUrl"].as_str().is_some_and(|url| !url.is_empty())
    }

    /// Back (`-1`) or forward (`1`) in the tab's history; false when there is
    /// no page that way.
    pub fn go(&self, step: i64, timeout: Duration) -> Result<bool, String> {
        let history = self.send("Page.getNavigationHistory", json!({}))?;
        let at = history["currentIndex"].as_i64().unwrap_or(0) + step;
        let Some(entry) =
            history["entries"].as_array().and_then(|entries| usize::try_from(at).ok().and_then(|at| entries.get(at)))
        else {
            return Ok(false);
        };
        self.leaving_for(entry["url"].as_str().unwrap_or(""));
        let events = self.conn.events();
        self.send("Page.navigateToHistoryEntry", json!({ "entryId": entry["id"] }))?;
        let _ = self.wait_event(&events, timeout, |event| event.method == "Page.loadEventFired");
        Ok(true)
    }

    pub fn reload(&self, timeout: Duration) -> Result<(), String> {
        let events = self.conn.events();
        self.send("Page.reload", json!({}))?;
        let _ = self.wait_event(&events, timeout, |event| event.method == "Page.loadEventFired");
        Ok(())
    }

    /// Before a navigation this side starts: reading stops before a document
    /// that may not be read can run a line. It starts only at the commit
    /// (`TargetWorker::navigated`): turned on now, it would be on for the page
    /// being left, which hands over what it logged.
    ///
    /// Turned on at the commit, it may come after the dev page's first lines,
    /// so a dev page reached from one that is not read is reached through
    /// about:blank, where reading starts with nothing to hand over.
    fn leaving_for(&self, url: &str) {
        let page = &self.target.target_id;
        if !self.state.console_wanted(page, url) {
            self.state.switch_console(&self.conn, &self.target.session, false, true);
            return;
        }
        if self.state.console_read(&self.target.session) {
            return;
        }
        let (now, _) = self.location();
        if now != "about:blank" {
            let events = self.conn.events();
            if self.send("Page.navigate", json!({ "url": "about:blank" })).is_ok() {
                let _ = self.wait_event(&events, Duration::from_secs(5), |event| event.method == "Page.loadEventFired");
            }
        }
        self.state.read_for_host(&self.target.session, url);
        self.state.switch_console(&self.conn, &self.target.session, true, true);
    }

    /// Updates what the browser keeps of this page (for listings that do not ask Chrome).
    pub fn refresh(&self) {
        self.state.refresh_page(&self.conn, &self.target.target_id);
    }

    /// The page's URL and title, as Chrome lists the tab.
    pub fn location(&self) -> (String, String) {
        let info = self.conn.send(None, "Target.getTargetInfo", json!({ "targetId": self.target.target_id })).unwrap_or_default();
        let info = &info["targetInfo"];
        (info["url"].as_str().unwrap_or("").to_string(), info["title"].as_str().unwrap_or("").to_string())
    }

    /// Events from now on, for [`Page::settle`] after an action.
    pub fn watch(&self) -> std::sync::mpsc::Receiver<Arc<Event>> {
        self.conn.events()
    }

    /// Whether the page started a new document within `start` of the action
    /// `events` was taken before; if so, waits up to `load` for it to load.
    pub fn settle(&self, events: &std::sync::mpsc::Receiver<Arc<Event>>, start: Duration, load: Duration) -> bool {
        let main = self.target.target_id.clone();
        let started = self
            .wait_event(events, start, |event| {
                matches!(event.method.as_str(), "Page.frameStartedNavigating" | "Page.frameRequestedNavigation")
                    && event.params["frameId"].as_str() == Some(main.as_str())
                    && event.params["navigationType"].as_str().is_none_or(|kind| !kind.contains("sameDocument"))
            })
            .is_ok();
        if !started {
            return false;
        }
        // A download is a navigation that never loads: its start ends the wait too.
        let until = Instant::now() + load;
        while Instant::now() < until && !self.gone() {
            let Ok(event) = events.recv_timeout(until.saturating_duration_since(Instant::now()).min(Duration::from_millis(100)))
            else {
                continue;
            };
            let mine = event.session.as_deref() == Some(self.target.session.as_str());
            if (mine && event.method == "Page.loadEventFired") || event.method == "Browser.downloadWillBegin" {
                break;
            }
        }
        true
    }

    /// The frame a session is, or `None` for the page's own.
    pub fn frame_of(&self, session: &str) -> Result<Option<Target>, String> {
        if session == self.target.session {
            return Ok(None);
        }
        self.frames().into_iter().find(|frame| frame.session == session).map(Some).ok_or_else(|| "The frame is gone.".into())
    }

    fn wait_event(
        &self,
        events: &std::sync::mpsc::Receiver<Arc<Event>>,
        timeout: Duration,
        wanted: impl Fn(&Event) -> bool,
    ) -> Result<Arc<Event>, String> {
        let until = Instant::now() + timeout;
        loop {
            // A tab closed under the wait ends it: nothing more will come.
            if self.gone() {
                return Err(TAB_GONE.into());
            }
            let left = until.saturating_duration_since(Instant::now()).min(Duration::from_millis(100));
            match events.recv_timeout(left) {
                Ok(event) if event.session.as_deref() == Some(&self.target.session) && wanted(&event) => return Ok(event),
                Ok(_) => {}
                Err(_) if Instant::now() < until => {}
                Err(_) => return Err(format!("Waited {} ms for the page.", timeout.as_millis())),
            }
        }
    }

    /// Evaluates in the page's isolated world: the page cannot see it run.
    pub fn evaluate(&self, expression: &str) -> Result<Value, String> {
        evaluate_isolated(&self.conn, &self.target.session, expression)
    }

    pub fn evaluate_in(&self, frame: &Target, expression: &str) -> Result<Value, String> {
        evaluate_isolated(&self.conn, &frame.session, expression)
    }

    /// The accessibility tree of the page's own frames; an out-of-process
    /// iframe's is read from its own session with [`Page::snapshot_in`].
    pub fn snapshot(&self) -> Result<Vec<AxNode>, String> {
        snapshot(&self.conn, &self.target.session)
    }

    pub fn snapshot_in(&self, frame: &Target) -> Result<Vec<AxNode>, String> {
        snapshot(&self.conn, &frame.session)
    }

    /// A real click (move, press, release) at the middle of a node in the
    /// page or in one of its out-of-process iframes.
    pub fn hover(&self, frame: Option<&Target>, backend_id: i64) -> Result<(), String> {
        let (x, y) = self.point(frame, backend_id)?;
        self.send("Input.dispatchMouseEvent", json!({ "type": "mouseMoved", "x": x, "y": y, "pointerType": "mouse" })).map(|_| ())
    }

    pub fn click(&self, frame: Option<&Target>, backend_id: i64) -> Result<(), String> {
        let (x, y) = self.point(frame, backend_id)?;
        let mouse = |kind: &str, buttons: u32| {
            self.send(
                "Input.dispatchMouseEvent",
                json!({ "type": kind, "x": x, "y": y, "button": "left", "buttons": buttons, "clickCount": 1, "pointerType": "mouse" }),
            )
        };
        mouse("mouseMoved", 0)?;
        mouse("mousePressed", 1)?;
        mouse("mouseReleased", 0)?;
        Ok(())
    }

    /// The node's middle in the page's viewport: its own frame's coordinates
    /// plus each owning `<iframe>`'s content box on the way up.
    fn point(&self, frame: Option<&Target>, backend_id: i64) -> Result<(f64, f64), String> {
        let mut chain = Vec::new();
        let mut at = frame.cloned();
        while let Some(frame) = at.filter(|frame| frame.kind == "iframe") {
            let parent = frame.parent.clone().ok_or("The frame has no parent.")?;
            let owner = self.conn.send(Some(&parent), "DOM.getFrameOwner", json!({ "frameId": frame.target_id }))?;
            let owner = owner["backendNodeId"].as_i64().ok_or("The frame has no owner element.")?;
            chain.push((parent.clone(), owner));
            at = self.state.targets().get(&parent).cloned();
        }
        for (session, owner) in chain.iter().rev() {
            let _ = self.conn.send(Some(session), "DOM.scrollIntoViewIfNeeded", json!({ "backendNodeId": owner }));
        }
        let session = frame.map_or(self.target.session.as_str(), |frame| frame.session.as_str());
        let _ = self.conn.send(Some(session), "DOM.scrollIntoViewIfNeeded", json!({ "backendNodeId": backend_id }));
        if frame.is_some() {
            // Chrome routes a click to an out-of-process frame by the
            // compositor's hit-test data, which a frame that just loaded or
            // scrolled into view may not have submitted yet: the click then
            // lands on the parent. Two frames later it has; a frame out of
            // view gets none, hence the timer.
            evaluate_isolated(
                &self.conn,
                session,
                "new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 500); })",
            )?;
        }
        let (mut dx, mut dy) = (0.0, 0.0);
        for (session, owner) in chain.iter().rev() {
            // getContentQuads is in the frame's viewport (the border box);
            // getBoxModel is in its document, so it only gives the inset of
            // the content box (border and padding), which scrolling keeps.
            let border_box = quad(&self.conn, session, *owner)?;
            let model = self.conn.send(Some(session), "DOM.getBoxModel", json!({ "backendNodeId": owner }))?;
            let at = |key: &str, i: usize| model["model"][key][i].as_f64().unwrap_or(0.0);
            dx += border_box[0] + at("content", 0) - at("border", 0);
            dy += border_box[1] + at("content", 1) - at("border", 1);
        }
        let coords = quad(&self.conn, session, backend_id)?;
        let x = (coords[0] + coords[2] + coords[4] + coords[6]) / 4.0;
        let y = (coords[1] + coords[3] + coords[5] + coords[7]) / 4.0;
        Ok((x + dx, y + dy))
    }

    /// Types into whatever has focus, one key at a time.
    pub fn type_text(&self, text: &str) -> Result<(), String> {
        for c in text.chars() {
            match keys::for_char(c) {
                Some(key) => self.key(&key, 0)?,
                None => {
                    self.send("Input.insertText", json!({ "text": c.to_string() }))?;
                }
            }
        }
        Ok(())
    }

    pub fn press(&self, name: &str) -> Result<(), String> {
        let key = keys::named(name).ok_or(format!("No key named {name}."))?;
        self.key(&key, 0)
    }

    /// Clicks the field, selects what it holds, deletes it and types `text`.
    pub fn fill(&self, frame: Option<&Target>, backend_id: i64, text: &str) -> Result<(), String> {
        self.fill_at(frame, None, backend_id, text)
    }

    /// [`Page::fill`] for a node in a same-site frame (`frame_id`) of the page
    /// or of the out-of-process `frame`.
    pub fn fill_at(&self, frame: Option<&Target>, frame_id: Option<&str>, backend_id: i64, text: &str) -> Result<(), String> {
        self.click(frame, backend_id)?;
        let session = frame.map_or(self.target.session.as_str(), |frame| frame.session.as_str());
        if !has_focus(&self.conn, session, frame_id, backend_id)? {
            // A click into an iframe that was still settling can land on its
            // parent; one more after it painted does not.
            self.click(frame, backend_id)?;
            if !has_focus(&self.conn, session, frame_id, backend_id)? {
                // Covered, or not something a click focuses: focused as a script would.
                self.conn.send(Some(session), "DOM.focus", json!({ "backendNodeId": backend_id }))?;
            }
        }
        let a = keys::for_char('a').ok_or("no key")?;
        self.send(
            "Input.dispatchKeyEvent",
            json!({ "type": "rawKeyDown", "key": a.key, "code": a.code, "windowsVirtualKeyCode": a.key_code,
                    "modifiers": SELECT_ALL_MODIFIER, "commands": ["selectAll"] }),
        )?;
        self.send(
            "Input.dispatchKeyEvent",
            json!({ "type": "keyUp", "key": a.key, "code": a.code, "windowsVirtualKeyCode": a.key_code, "modifiers": SELECT_ALL_MODIFIER }),
        )?;
        self.press("Backspace")?;
        self.type_text(text)
    }

    fn key(&self, key: &Key, modifiers: u32) -> Result<(), String> {
        let modifiers = modifiers | if key.shift { SHIFT } else { 0 };
        if key.shift {
            self.send(
                "Input.dispatchKeyEvent",
                json!({ "type": "rawKeyDown", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16, "location": 1, "modifiers": SHIFT }),
            )?;
        }
        let mut down = json!({ "type": if key.text.is_some() { "keyDown" } else { "rawKeyDown" }, "key": key.key, "code": key.code,
                                "windowsVirtualKeyCode": key.key_code, "modifiers": modifiers });
        if let Some(text) = &key.text {
            down["text"] = json!(text);
            down["unmodifiedText"] = json!(text);
        }
        self.send("Input.dispatchKeyEvent", down)?;
        self.send(
            "Input.dispatchKeyEvent",
            json!({ "type": "keyUp", "key": key.key, "code": key.code, "windowsVirtualKeyCode": key.key_code, "modifiers": modifiers }),
        )?;
        if key.shift {
            self.send(
                "Input.dispatchKeyEvent",
                json!({ "type": "keyUp", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16, "location": 1, "modifiers": 0 }),
            )?;
        }
        Ok(())
    }

    /// A chord as key events: its modifiers down, the key (with the editing
    /// command it stands for, if any), then all of them up.
    pub fn press_chord(&self, chord: &keys::Chord) -> Result<(), String> {
        let held: Vec<(&str, &str, u32, u32)> = [
            (chord.alt, ("Alt", "AltLeft", 18u32, 1u32)),
            (chord.ctrl, ("Control", "ControlLeft", 17, 2)),
            (chord.meta, ("Meta", "MetaLeft", 91, 4)),
            (chord.shift, ("Shift", "ShiftLeft", 16, 8)),
        ]
        .into_iter()
        .filter_map(|(on, key)| on.then_some(key))
        .collect();
        let mut modifiers = 0;
        for (key, code, key_code, bit) in &held {
            modifiers |= bit;
            self.send(
                "Input.dispatchKeyEvent",
                json!({ "type": "rawKeyDown", "key": key, "code": code, "windowsVirtualKeyCode": key_code, "location": 1, "modifiers": modifiers }),
            )?;
        }
        let mut down = json!({ "type": if chord.text.is_some() { "keyDown" } else { "rawKeyDown" }, "key": chord.key,
                                "code": chord.code, "windowsVirtualKeyCode": chord.key_code, "modifiers": modifiers });
        if let Some(text) = &chord.text {
            down["text"] = json!(text);
            down["unmodifiedText"] = json!(text);
        }
        if let Some(command) = chord.command {
            down["commands"] = json!([command]);
        }
        self.send("Input.dispatchKeyEvent", down)?;
        self.send(
            "Input.dispatchKeyEvent",
            json!({ "type": "keyUp", "key": chord.key, "code": chord.code, "windowsVirtualKeyCode": chord.key_code, "modifiers": modifiers }),
        )?;
        for (key, code, key_code, bit) in held.iter().rev() {
            modifiers &= !bit;
            self.send(
                "Input.dispatchKeyEvent",
                json!({ "type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": key_code, "location": 1, "modifiers": modifiers }),
            )?;
        }
        Ok(())
    }

    /// The whole page, down to `max_height` CSS pixels, as a PNG.
    pub fn screenshot_full(&self, max_height: f64) -> Result<Vec<u8>, String> {
        let metrics = self.send("Page.getLayoutMetrics", json!({}))?;
        let size = &metrics["cssContentSize"];
        let width = size["width"].as_f64().unwrap_or(0.0).ceil();
        let height = size["height"].as_f64().unwrap_or(0.0).ceil().min(max_height);
        let shot = self.send(
            "Page.captureScreenshot",
            json!({ "format": "png", "captureBeyondViewport": true,
                    "clip": { "x": 0, "y": 0, "width": width, "height": height, "scale": 1 } }),
        )?;
        base64::engine::general_purpose::STANDARD.decode(shot["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())
    }

    /// What is in view as a JPEG no wider than `max_width` device pixels,
    /// with its size. Quick enough to poll: it waits at most `timeout` per
    /// command, so a page busy loading answers late rather than never.
    pub fn preview(&self, max_width: f64, quality: u32, timeout: Duration) -> Result<(Vec<u8>, u32, u32), String> {
        let session = Some(self.target.session.as_str());
        let metrics = self.conn.send_timeout(session, "Page.getLayoutMetrics", json!({}), timeout)?;
        let css = &metrics["cssVisualViewport"];
        let (width, height) = (css["clientWidth"].as_f64().unwrap_or(0.0), css["clientHeight"].as_f64().unwrap_or(0.0));
        if width <= 0.0 || height <= 0.0 {
            return Err("The page has nothing to show yet.".into());
        }
        // `visualViewport` is the same box in device pixels.
        let ratio = metrics["visualViewport"]["clientWidth"].as_f64().map_or(1.0, |device| device / width).max(0.1);
        let scale = (max_width / (width * ratio)).min(1.0);
        let shot = self.conn.send_timeout(
            session,
            "Page.captureScreenshot",
            json!({ "format": "jpeg", "quality": quality, "optimizeForSpeed": true,
                    "clip": { "x": css["pageX"], "y": css["pageY"], "width": width, "height": height, "scale": scale } }),
            timeout,
        )?;
        let bytes =
            base64::engine::general_purpose::STANDARD.decode(shot["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())?;
        let size = |css: f64| (css * ratio * scale).round() as u32;
        Ok((bytes, size(width), size(height)))
    }

    /// The viewport as a PNG. Headless draws it with no window on screen.
    pub fn screenshot(&self) -> Result<Vec<u8>, String> {
        let shot = self.send("Page.captureScreenshot", json!({ "format": "png" }))?;
        base64::engine::general_purpose::STANDARD.decode(shot["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())
    }

    /// A phone: its viewport, touch, and the phone's user agent on this page
    /// and on every frame and worker it starts from now on.
    pub fn emulate_phone(&self, width: u32, height: u32, scale: f64, desktop: &Identity) -> Result<(), String> {
        let phone = desktop.mobile();
        self.state.set_override(&self.target.target_id, phone.clone());
        self.send(
            "Emulation.setDeviceMetricsOverride",
            json!({ "width": width, "height": height, "deviceScaleFactor": scale, "mobile": true, "screenWidth": width, "screenHeight": height }),
        )?;
        self.send("Emulation.setTouchEmulationEnabled", json!({ "enabled": true, "maxTouchPoints": 5 }))?;
        self.send("Emulation.setUserAgentOverride", phone.override_params())?;
        for frame in self.frames() {
            let _ = self.conn.send(Some(&frame.session), "Emulation.setUserAgentOverride", phone.override_params());
        }
        Ok(())
    }

    /// Requests and Chrome's own log lines (network, CSP, interventions)
    /// from this page and its frames. Console output and uncaught errors are
    /// not here: only `Runtime.enable` reports them.
    pub fn activity(&self) -> Activity {
        self.state.caught_up(&self.conn);
        self.state.activity(&self.target.target_id, &self.target.session)
    }

    /// Opens `origin` in this page without reaching it: this side answers the
    /// request with an empty document, so the page holds that origin's storage.
    pub(crate) fn open_origin_offline(&self, origin: &str) -> Result<(), String> {
        open_offline(&self.conn, &self.target.session, &format!("{}/__crew_state", origin.trim_end_matches('/')))
    }

    pub fn close(&self) -> Result<(), String> {
        self.conn.send(None, "Target.closeTarget", json!({ "targetId": self.target.target_id })).map(|_| ())
    }
}

/// A node's first quad in its frame's viewport, as 8 numbers.
fn quad(conn: &Connection, session: &str, backend_id: i64) -> Result<Vec<f64>, String> {
    let quads = conn.send(Some(session), "DOM.getContentQuads", json!({ "backendNodeId": backend_id }))?;
    let quad =
        quads["quads"].as_array().and_then(|quads| quads.first()).and_then(Value::as_array).ok_or("The node is not visible.")?;
    let coords: Vec<f64> = quad.iter().filter_map(Value::as_f64).collect();
    if coords.len() != 8 {
        return Err("The node has no box.".into());
    }
    Ok(coords)
}

/// Navigates `session` to `url` and answers the request with an empty
/// document itself; no server is reached.
pub(crate) fn open_offline(conn: &Connection, session: &str, url: &str) -> Result<(), String> {
    let events = conn.events();
    conn.send(Some(session), "Page.enable", json!({}))?;
    conn.send(
        Some(session),
        "Fetch.enable",
        json!({ "patterns": [{ "urlPattern": format!("{url}*"), "requestStage": "Request" }] }),
    )?;
    let mine = |event: &Event| event.session.as_deref() == Some(session);
    let wait = |method: &str| -> Result<Arc<Event>, String> {
        let until = Instant::now() + NAVIGATION_TIMEOUT;
        loop {
            match events.recv_timeout(until.saturating_duration_since(Instant::now())) {
                Ok(event) if mine(&event) && event.method == method => return Ok(event),
                Ok(_) => {}
                Err(_) => return Err(format!("{url}: no {method}.")),
            }
        }
    };
    let went = (|| {
        conn.post(Some(session), "Page.navigate", json!({ "url": url }))?;
        let paused = wait("Fetch.requestPaused")?;
        let body = base64::engine::general_purpose::STANDARD.encode("<!doctype html><title></title><link rel=icon href=data:,>");
        conn.send(
            Some(session),
            "Fetch.fulfillRequest",
            json!({ "requestId": paused.params["requestId"], "responseCode": 200,
                    "responseHeaders": [{ "name": "Content-Type", "value": "text/html" }], "body": body }),
        )?;
        wait("Page.loadEventFired").map(|_| ())
    })();
    let _ = conn.send(Some(session), "Fetch.disable", json!({}));
    went
}

/// The isolated world of the session's main frame, as an execution context id.
/// The isolated world of a frame in the session: its main frame, or `frame`.
pub(crate) fn world_in(conn: &Connection, session: &str, frame: Option<&str>) -> Result<i64, String> {
    let main;
    let frame = match frame {
        Some(frame) => frame,
        None => {
            let tree = conn.send(Some(session), "Page.getFrameTree", json!({}))?;
            main = tree["frameTree"]["frame"]["id"].as_str().ok_or("The page has no frame.")?.to_string();
            &main
        }
    };
    let world = conn.send(
        Some(session),
        "Page.createIsolatedWorld",
        json!({ "frameId": frame, "worldName": WORLD, "grantUniveralAccess": true }),
    )?;
    world["executionContextId"].as_i64().ok_or("Chrome made no world.".into())
}

/// Whether the node or something inside it has focus in its frame.
fn has_focus(conn: &Connection, session: &str, frame: Option<&str>, backend_id: i64) -> Result<bool, String> {
    let context = world_in(conn, session, frame)?;
    let node =
        conn.send(Some(session), "DOM.resolveNode", json!({ "backendNodeId": backend_id, "executionContextId": context }))?;
    let object = node["object"]["objectId"].as_str().ok_or("The node is gone.")?;
    let result = conn.send(
        Some(session),
        "Runtime.callFunctionOn",
        json!({ "objectId": object, "returnByValue": true,
                "functionDeclaration": "function() { return document.hasFocus() && this.contains(document.activeElement); }" }),
    )?;
    let _ = conn.post(Some(session), "Runtime.releaseObject", json!({ "objectId": object }));
    Ok(result["result"]["value"] == json!(true))
}

fn evaluate_isolated(conn: &Connection, session: &str, expression: &str) -> Result<Value, String> {
    evaluate_isolated_in(conn, session, None, expression)
}

/// The loader of the session's document, which a navigation changes and a route inside the page does not.
pub(crate) fn document(conn: &Connection, session: &str) -> Option<String> {
    let tree = conn.send_timeout(Some(session), "Page.getFrameTree", json!({}), Duration::from_secs(10)).ok()?;
    tree["frameTree"]["frame"]["loaderId"].as_str().map(String::from)
}

/// The same-site frames under a session's main frame, at any depth, as (frame, parent frame).
/// Out-of-process ones are listed too; their own sessions read them.
pub(crate) fn child_frames(conn: &Connection, session: &str) -> Vec<(String, String)> {
    let Ok(tree) = conn.send_timeout(Some(session), "Page.getFrameTree", json!({}), Duration::from_secs(10)) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut stack = vec![tree["frameTree"].clone()];
    while let Some(node) = stack.pop() {
        let parent = node["frame"]["id"].as_str().unwrap_or("").to_string();
        for child in node["childFrames"].as_array().into_iter().flatten() {
            if let Some(id) = child["frame"]["id"].as_str() {
                out.push((id.to_string(), parent.clone()));
            }
            stack.push(child.clone());
        }
    }
    out
}

pub(crate) fn evaluate_isolated_in(
    conn: &Connection,
    session: &str,
    frame: Option<&str>,
    expression: &str,
) -> Result<Value, String> {
    let context = world_in(conn, session, frame)?;
    let result = conn.send(
        Some(session),
        "Runtime.evaluate",
        json!({ "expression": expression, "contextId": context, "returnByValue": true, "awaitPromise": true }),
    )?;
    if let Some(details) = result.get("exceptionDetails") {
        let text = details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or("exception");
        return Err(text.to_string());
    }
    Ok(result["result"]["value"].clone())
}

fn snapshot(conn: &Connection, session: &str) -> Result<Vec<AxNode>, String> {
    let tree = conn.send(Some(session), "Accessibility.getFullAXTree", json!({}))?;
    let text =
        |value: &Value| value["value"].as_str().map(String::from).or_else(|| value["value"].as_f64().map(|n| n.to_string()));
    Ok(tree["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|node| node["ignored"] != json!(true))
        .map(|node| AxNode {
            role: text(&node["role"]).unwrap_or_default(),
            name: text(&node["name"]).unwrap_or_default(),
            value: text(&node["value"]),
            backend_id: node["backendDOMNodeId"].as_i64(),
        })
        .collect())
}

/// The first node with this role whose name holds `name`.
pub fn find(nodes: &[AxNode], role: &str, name: &str) -> Option<i64> {
    nodes.iter().find(|node| node.role == role && node.name.contains(name)).and_then(|node| node.backend_id)
}
