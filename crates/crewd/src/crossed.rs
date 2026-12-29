//! When bytes last crossed a connection, each way.
//!
//! A message is only seen once all of it is in, and something large may take
//! longer than what a silent connection is allowed: what tells a slow network
//! from a dead one is the bytes.

use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

#[derive(Clone)]
pub(crate) struct Crossed {
    began: Instant,
    /// Milliseconds since `began`.
    came: Arc<AtomicU64>,
    went: Arc<AtomicU64>,
}

impl Crossed {
    pub fn new() -> Self {
        Crossed { began: Instant::now(), came: Arc::default(), went: Arc::default() }
    }

    /// When some last came in.
    pub fn came(&self) -> Instant {
        self.began + Duration::from_millis(self.came.load(Ordering::Relaxed))
    }

    /// When the network last took some.
    pub fn went(&self) -> Instant {
        self.began + Duration::from_millis(self.went.load(Ordering::Relaxed))
    }

    fn mark(&self, way: &AtomicU64) {
        way.store(self.began.elapsed().as_millis() as u64, Ordering::Relaxed);
    }
}

/// A connection that writes down when bytes cross it.
pub(crate) struct Counted<T> {
    inner: T,
    crossed: Crossed,
}

impl<T> Counted<T> {
    pub fn new(inner: T) -> Self {
        Counted { inner, crossed: Crossed::new() }
    }

    pub fn crossed(&self) -> Crossed {
        self.crossed.clone()
    }
}

impl<T: AsyncRead + Unpin> AsyncRead for Counted<T> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let read = Pin::new(&mut self.inner).poll_read(cx, buf);
        if buf.filled().len() > before {
            self.crossed.mark(&self.crossed.came);
        }
        read
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for Counted<T> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        let wrote = Pin::new(&mut self.inner).poll_write(cx, buf);
        if matches!(wrote, Poll::Ready(Ok(n)) if n > 0) {
            self.crossed.mark(&self.crossed.went);
        }
        wrote
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicBool;

    use futures_util::StreamExt;
    use tokio::io::AsyncReadExt;
    use tokio_tungstenite::tungstenite::protocol::Role;
    use tokio_tungstenite::tungstenite::Message;
    use tokio_tungstenite::WebSocketStream;

    use super::*;
    use crate::central::asks::{write_all, Written};

    #[tokio::test]
    async fn a_large_message_that_goes_out_slowly_is_not_stuck_and_one_that_stops_is() {
        const MOST: Duration = Duration::from_millis(500);
        let (near, mut far) = tokio::io::duplex(1024);
        let near = Counted::new(near);
        let crossed = near.crossed();
        let (mut sink, _source) = WebSocketStream::from_raw_socket(near, Role::Server, None).await.split();
        let (out, mut queue) = tokio::sync::mpsc::unbounded_channel();
        out.send(Message::Text("a".repeat(20 * 1024).into())).unwrap();
        let writing = AtomicBool::new(false);
        let began = Instant::now();
        let mut writer = std::pin::pin!(write_all(&mut sink, &mut queue, &writing, &crossed, MOST));
        let mut buf = [0u8; 1024];
        // A little at a time, for longer than it may take nothing.
        while began.elapsed() < MOST * 3 {
            tokio::select! {
                biased;
                _ = &mut writer => panic!("given up while it was moving"),
                _ = tokio::time::sleep(Duration::from_millis(100)) => {}
            }
            let _ = far.read(&mut buf).await.unwrap();
        }
        assert!(writing.load(Ordering::Relaxed), "it is still going out");
        // Nobody takes the rest.
        assert!(matches!(tokio::time::timeout(MOST * 3, writer).await, Ok(Written::Stuck)));
    }
}
