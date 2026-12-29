//! Central asking a machine (`docs/proposals/workspaces-multi-entorno.md`).
//!
//! A machine opens the connection and asks; this is the way back. Central
//! pushes `central-ask {ask, method, params}` and the machine answers with a
//! `central_answer {ask, ok | error}` request, so both ends may ask at the
//! same time. For that, neither may stop reading to write: each connection has
//! a queue and [`write_all`] empties it beside the reading.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crew_protocol as proto;
use futures_util::SinkExt;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::Message;

use crate::crossed::Crossed;

/// The event a question comes in.
pub(crate) const ASK: &str = "central-ask";

type Answer = Result<Value, String>;

/// What came of a question.
#[derive(Debug)]
pub(crate) enum Asked {
    Answer(Answer),
    /// Never sent: the machine has no connection open.
    Off,
    /// Sent, and its connection ended before the answer.
    Dropped,
    TimedOut,
}

/// The connections questions go out on, and the questions waiting on them.
#[derive(Default)]
pub(crate) struct Asks {
    inner: Mutex<Inner>,
    next: AtomicU64,
}

#[derive(Default)]
struct Inner {
    /// In the order they opened: of two of the same machine, the last is the one alive.
    lines: Vec<Open>,
    pending: HashMap<String, Pending>,
}

struct Open {
    line: u64,
    node: String,
    out: UnboundedSender<Message>,
}

struct Pending {
    line: u64,
    answer: oneshot::Sender<Answer>,
}

/// One machine's connection, for as long as it lasts. Nobody is asked on it
/// until [`Line::open`].
pub(crate) struct Line {
    asks: Arc<Asks>,
    line: u64,
    out: UnboundedSender<Message>,
}

impl Asks {
    pub fn line(self: &Arc<Self>, out: UnboundedSender<Message>) -> Line {
        Line { asks: self.clone(), line: self.next.fetch_add(1, Ordering::Relaxed), out }
    }

    pub fn is_on(&self, node: &str) -> bool {
        self.lock().lines.iter().any(|open| open.node == node)
    }

    /// Asks a machine, waiting `wait` at most for its answer.
    pub async fn ask(&self, node: &str, method: &str, params: Value, wait: Duration) -> Asked {
        let ask = format!("{:032x}", rand::random::<u128>());
        let event = proto::event(ASK, json!({ "ask": ask, "method": method, "params": params }));
        let Ok(text) = event.and_then(|event| serde_json::to_string(&event)) else { return Asked::Off };
        let (answer, came) = oneshot::channel();
        {
            let mut inner = self.lock();
            let Some(open) = inner.lines.iter().rfind(|open| open.node == node) else { return Asked::Off };
            if open.out.send(Message::Text(text.into())).is_err() {
                return Asked::Off;
            }
            let line = open.line;
            inner.pending.insert(ask.clone(), Pending { line, answer });
        }
        // Whoever stops waiting, late or cancelled, leaves nothing behind.
        let _forget = Forget { asks: self, ask };
        match tokio::time::timeout(wait, came).await {
            Ok(Ok(answer)) => Asked::Answer(answer),
            Ok(Err(_)) => Asked::Dropped,
            Err(_) => Asked::TimedOut,
        }
    }

    /// Tells a machine something, if it is connected.
    pub fn tell(&self, node: &str, event: &proto::Event) {
        let Ok(text) = serde_json::to_string(event) else { return };
        if let Some(open) = self.lock().lines.iter().rfind(|open| open.node == node) {
            let _ = open.out.send(Message::Text(text.into()));
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
}

struct Forget<'a> {
    asks: &'a Asks,
    ask: String,
}

impl Drop for Forget<'_> {
    fn drop(&mut self) {
        self.asks.lock().pending.remove(&self.ask);
    }
}

impl Line {
    /// The machine said who it is: from here on it can be asked.
    pub fn open(&self, node: &str) {
        let mut inner = self.asks.lock();
        inner.lines.retain(|open| open.line != self.line);
        inner.lines.push(Open { line: self.line, node: node.to_string(), out: self.out.clone() });
    }

    /// Who the machine on it is, once it is open.
    pub fn node(&self) -> Option<String> {
        self.asks.lock().lines.iter().find(|open| open.line == self.line).map(|open| open.node.clone())
    }

    /// `central_answer`. Only the connection a question went out on answers it.
    pub fn answer(&self, params: Value) -> Result<Value, String> {
        #[derive(Deserialize)]
        struct Said {
            ask: String,
            #[serde(default)]
            ok: Value,
            #[serde(default)]
            error: Option<String>,
        }
        let said: Said = serde_json::from_value(params).map_err(|e| e.to_string())?;
        let mut inner = self.asks.lock();
        match inner.pending.get(&said.ask) {
            // Nobody waits any more.
            None => return Ok(Value::Null),
            Some(pending) if pending.line != self.line => {
                tracing::warn!("central.answer_from_another_machine");
                return Err("That was asked to another machine".into());
            }
            Some(_) => {}
        }
        if let Some(pending) = inner.pending.remove(&said.ask) {
            let _ = pending.answer.send(match said.error {
                Some(error) => Err(error),
                None => Ok(said.ok),
            });
        }
        Ok(Value::Null)
    }
}

impl Drop for Line {
    fn drop(&mut self) {
        let mut inner = self.asks.lock();
        inner.lines.retain(|open| open.line != self.line);
        inner.pending.retain(|_, pending| pending.line != self.line);
    }
}

/// Why a queue stopped being written.
pub(crate) enum Written<E> {
    /// Everything up to a close put in it went out.
    Closed,
    /// Nobody can put anything in it any more.
    Ended,
    Failed(E),
    /// The network takes nothing.
    Stuck,
}

/// Writes what comes to a connection's queue until it can't. `most` is how
/// long the network may take nothing of a message: once the socket's buffer is
/// full, a dead one gives no error, and something large goes out slowly.
/// `writing` is true while one goes out.
pub(crate) async fn write_all<S>(
    sink: &mut S,
    queue: &mut UnboundedReceiver<Message>,
    writing: &AtomicBool,
    crossed: &Crossed,
    most: Duration,
) -> Written<S::Error>
where
    S: futures_util::Sink<Message> + Unpin,
{
    while let Some(message) = queue.recv().await {
        if matches!(message, Message::Close(_)) {
            return Written::Closed;
        }
        writing.store(true, Ordering::Relaxed);
        let mut since = Instant::now();
        let mut sending = std::pin::pin!(sink.send(message));
        let sent = loop {
            match tokio::time::timeout_at((since + most).into(), &mut sending).await {
                Err(_) if crossed.went() > since => since = crossed.went(),
                sent => break sent,
            }
        };
        writing.store(false, Ordering::Relaxed);
        match sent {
            Ok(Ok(())) => {}
            Ok(Err(error)) => return Written::Failed(error),
            Err(_) => return Written::Stuck,
        }
    }
    Written::Ended
}
