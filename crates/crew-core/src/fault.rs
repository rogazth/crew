//! A panic in one call ends that call, not crewd. Everywhere else crewd still
//! ends and starts again: a turn's thread or the scheduler left half way would
//! be a session that never answers, and nobody would know.

use std::any::Any;
use std::cell::Cell;
use std::future::Future;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::pin::Pin;
use std::sync::{Mutex, MutexGuard};
use std::task::{Context, Poll};

/// What whoever called is told.
pub const FAILED: &str = "Something went wrong inside Crew. Try again.";

thread_local! {
    static CONTAINED: Cell<bool> = const { Cell::new(false) };
}

/// Whether a panic on this thread, now, ends only a call. The panic hook asks.
pub fn is_contained() -> bool {
    CONTAINED.try_with(Cell::get).unwrap_or(false)
}

/// The end of the process for a panic outside a call. First thing in `main`:
/// a hook set later runs before it.
pub fn abort_outside_calls() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        previous(info);
        if !is_contained() {
            std::process::abort();
        }
    }));
}

/// Runs `work`; a panic in it is an `Err`. What it was doing must be able to
/// stand half done: see where each caller cleans up.
pub fn contain<T>(work: impl FnOnce() -> T) -> Result<T, Box<dyn Any + Send>> {
    let before = CONTAINED.replace(true);
    let out = catch_unwind(AssertUnwindSafe(work));
    CONTAINED.set(before);
    out
}

/// [`contain`] for a future: `None` when it panicked.
pub async fn contained<F: Future>(future: F) -> Option<F::Output> {
    Contained(Some(Box::pin(future))).await
}

struct Contained<F>(Option<Pin<Box<F>>>);

impl<F: Future> Future for Contained<F> {
    type Output = Option<F::Output>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let Some(future) = self.0.as_mut() else { return Poll::Ready(None) };
        match contain(|| future.as_mut().poll(cx)) {
            Ok(Poll::Pending) => Poll::Pending,
            Ok(Poll::Ready(out)) => Poll::Ready(Some(out)),
            Err(_) => {
                // What it held is dropped under the same care as its work.
                let future = self.0.take();
                let _ = contain(|| drop(future));
                Poll::Ready(None)
            }
        }
    }
}

/// The lock, also after a panic under it: what it guards is whole between any
/// two steps, or its owner repairs it.
pub fn lock<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_work_inside_is_contained() {
        assert!(!is_contained());
        assert!(contain(is_contained).unwrap());
        assert!(contain(|| panic!("provoked")).is_err());
        assert!(!is_contained());
        // Inside another, the outer one still holds after it.
        assert!(contain(|| {
            let _ = contain(|| panic!("provoked"));
            is_contained()
        })
        .unwrap());
        // What it starts elsewhere is not its own.
        assert!(!contain(|| std::thread::spawn(is_contained).join().unwrap()).unwrap());
    }

    #[test]
    fn a_future_that_panics_is_none_and_its_thread_goes_back() {
        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        runtime.block_on(async {
            assert_eq!(contained(async { 7 }).await, Some(7));
            let fails = async {
                tokio::task::yield_now().await;
                assert!(is_contained());
                panic!("provoked")
            };
            assert_eq!(
                contained::<_>(async {
                    fails.await;
                    1
                })
                .await,
                None
            );
            assert!(!is_contained());
        });
    }
}
