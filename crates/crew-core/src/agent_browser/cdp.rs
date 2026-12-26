//! One CDP connection over Chrome's pipe: commands with ids, answered on the
//! thread that sent them, and events for whoever listens. Sessions are
//! flattened (`Target.setAutoAttach` with `flatten`): every target's commands
//! and events travel on this one pipe, tagged with their `sessionId`.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);

/// Methods never sent. With `Runtime.enable` V8 builds console previews (an
/// Error's getters run once more per `console.log`), which pages read as a CDP
/// client (Chrome 153, measured by another app; the probe test here holds it on
/// 158). `addBinding` leaves a global; the others are as visible.
const NEVER: &[&str] = &["Runtime.enable", "Runtime.addBinding", "Console.", "Debugger.", "Profiler.", "HeapProfiler."];

#[derive(Debug)]
pub struct Event {
    /// Counts from 1 in the order the pipe delivered them.
    pub seq: u64,
    pub method: String,
    /// The target's session; `None` for the browser's own.
    pub session: Option<String>,
    pub params: Value,
}

type Answer = Result<Value, String>;

struct Inner {
    writer: Mutex<Option<File>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Answer>>>,
    listeners: Mutex<Vec<mpsc::Sender<Arc<Event>>>>,
    closed: Mutex<Option<String>>,
    next: AtomicU64,
    delivered: AtomicU64,
}

#[derive(Clone)]
pub struct Connection {
    inner: Arc<Inner>,
}

pub fn refusal(method: &str) -> Option<String> {
    NEVER
        .iter()
        .any(|never| if never.ends_with('.') { method.starts_with(never) } else { method == *never })
        .then(|| format!("{method} is never sent: pages can detect it."))
}

impl Connection {
    pub(crate) fn new(to_chrome: File, from_chrome: File) -> Self {
        let inner = Arc::new(Inner {
            writer: Mutex::new(Some(to_chrome)),
            pending: Mutex::new(HashMap::new()),
            listeners: Mutex::new(Vec::new()),
            closed: Mutex::new(None),
            next: AtomicU64::new(1),
            delivered: AtomicU64::new(0),
        });
        let reader = inner.clone();
        thread::Builder::new()
            .name("agent-browser-cdp".into())
            .spawn(move || read_loop(&reader, from_chrome))
            .expect("spawn the CDP reader");
        Self { inner }
    }

    pub fn send(&self, session: Option<&str>, method: &str, params: Value) -> Answer {
        self.send_timeout(session, method, params, DEFAULT_TIMEOUT)
    }

    pub fn send_timeout(&self, session: Option<&str>, method: &str, params: Value, timeout: Duration) -> Answer {
        let (tx, rx) = mpsc::channel();
        let id = self.inner.next.fetch_add(1, Ordering::Relaxed);
        lock(&self.inner.pending).insert(id, tx);
        if let Err(err) = self.write(id, session, method, params) {
            lock(&self.inner.pending).remove(&id);
            return Err(err);
        }
        match rx.recv_timeout(timeout) {
            Ok(answer) => answer,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                lock(&self.inner.pending).remove(&id);
                Err(format!("{method} got no answer within {} ms.", timeout.as_millis()))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(self.closed_reason()),
        }
    }

    /// Sends without waiting. Commands on one session run in order, so a run
    /// of posts followed by a `send` has them all applied once it answers.
    pub fn post(&self, session: Option<&str>, method: &str, params: Value) -> Result<(), String> {
        let id = self.inner.next.fetch_add(1, Ordering::Relaxed);
        self.write(id, session, method, params)
    }

    /// `Runtime.enable` or `Runtime.disable`, which [`refusal`] keeps from
    /// every other caller: only a page the owner chose to read is told.
    pub(crate) fn post_detectable(&self, session: Option<&str>, method: &str) -> Result<(), String> {
        if !matches!(method, "Runtime.enable" | "Runtime.disable") {
            return Err(format!("{method} is not a console switch."));
        }
        let id = self.inner.next.fetch_add(1, Ordering::Relaxed);
        self.write_unchecked(id, session, method, json!({}))
    }

    /// [`Connection::post_detectable`], waiting for Chrome's answer.
    pub(crate) fn send_detectable(&self, session: Option<&str>, method: &str) -> Answer {
        self.send_detectable_within(session, method, DEFAULT_TIMEOUT)
    }

    pub(crate) fn send_detectable_within(&self, session: Option<&str>, method: &str, timeout: Duration) -> Answer {
        if !matches!(method, "Runtime.enable" | "Runtime.disable") {
            return Err(format!("{method} is not a console switch."));
        }
        let (tx, rx) = mpsc::channel();
        let id = self.inner.next.fetch_add(1, Ordering::Relaxed);
        lock(&self.inner.pending).insert(id, tx);
        if let Err(err) = self.write_unchecked(id, session, method, json!({})) {
            lock(&self.inner.pending).remove(&id);
            return Err(err);
        }
        let answer = rx.recv_timeout(timeout).unwrap_or_else(|_| Err(format!("{method} got no answer.")));
        lock(&self.inner.pending).remove(&id);
        answer
    }

    /// Every event from now on. Dropping the receiver unsubscribes.
    pub fn events(&self) -> mpsc::Receiver<Arc<Event>> {
        let (tx, rx) = mpsc::channel();
        if self.is_closed() {
            return rx;
        }
        lock(&self.inner.listeners).push(tx);
        rx
    }

    /// How many events the pipe has delivered.
    pub fn delivered(&self) -> u64 {
        self.inner.delivered.load(Ordering::Acquire)
    }

    pub fn is_closed(&self) -> bool {
        lock(&self.inner.closed).is_some()
    }

    /// Closes this side of the pipe, which Chrome takes as its cue to quit.
    pub fn close(&self) {
        lock(&self.inner.writer).take();
    }

    fn write(&self, id: u64, session: Option<&str>, method: &str, params: Value) -> Result<(), String> {
        if let Some(refused) = refusal(method) {
            return Err(refused);
        }
        self.write_unchecked(id, session, method, params)
    }

    fn write_unchecked(&self, id: u64, session: Option<&str>, method: &str, params: Value) -> Result<(), String> {
        let mut message = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = session {
            message["sessionId"] = Value::String(session.to_string());
        }
        let mut bytes = serde_json::to_vec(&message).map_err(|e| e.to_string())?;
        bytes.push(0);
        let mut writer = lock(&self.inner.writer);
        let Some(file) = writer.as_mut() else { return Err(self.closed_reason()) };
        file.write_all(&bytes).map_err(|e| format!("Chrome's DevTools pipe is closed: {e}"))
    }

    fn closed_reason(&self) -> String {
        lock(&self.inner.closed).clone().unwrap_or_else(|| "Chrome's DevTools pipe is closed.".into())
    }
}

fn read_loop(inner: &Inner, from_chrome: File) {
    let mut reader = BufReader::with_capacity(1 << 20, from_chrome);
    let mut buf = Vec::new();
    let reason = loop {
        buf.clear();
        match reader.read_until(0, &mut buf) {
            Ok(0) => break "Chrome closed its DevTools pipe.".to_string(),
            Ok(_) => {}
            Err(err) => break format!("Chrome's DevTools pipe failed: {err}"),
        }
        if buf.last() == Some(&0) {
            buf.pop();
        }
        let Ok(mut message) = serde_json::from_slice::<Value>(&buf) else { continue };
        if let Some(id) = message.get("id").and_then(Value::as_u64) {
            let Some(tx) = lock(&inner.pending).remove(&id) else { continue };
            let answer = match message.get_mut("error") {
                Some(error) => Err(error.get("message").and_then(Value::as_str).unwrap_or("CDP error").to_string()),
                None => Ok(message.get_mut("result").map(Value::take).unwrap_or(Value::Null)),
            };
            let _ = tx.send(answer);
            continue;
        }
        let Some(method) = message.get("method").and_then(Value::as_str).map(String::from) else { continue };
        let session = message.get("sessionId").and_then(Value::as_str).map(String::from);
        let params = message.get_mut("params").map(Value::take).unwrap_or(Value::Null);
        let seq = inner.delivered.load(Ordering::Relaxed) + 1;
        let event = Arc::new(Event { seq, method, session, params });
        lock(&inner.listeners).retain(|tx| tx.send(event.clone()).is_ok());
        inner.delivered.store(seq, Ordering::Release);
    };
    *lock(&inner.closed) = Some(reason.clone());
    for (_, tx) in lock(&inner.pending).drain() {
        let _ = tx.send(Err(reason.clone()));
    }
    lock(&inner.listeners).clear();
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod unit {
    use super::refusal;

    #[test]
    fn refuses_the_domains_pages_detect() {
        for method in ["Runtime.enable", "Runtime.addBinding", "Console.enable", "Debugger.enable", "Profiler.start"] {
            assert!(refusal(method).is_some(), "{method}");
        }
        for method in ["Runtime.evaluate", "Runtime.runIfWaitingForDebugger", "Page.enable", "Log.enable", "Network.enable"] {
            assert!(refusal(method).is_none(), "{method}");
        }
    }
}
