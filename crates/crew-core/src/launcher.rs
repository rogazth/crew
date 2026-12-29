//! Starts the processes that outlive the thread asking for them.
//!
//! `grok agent stdio` sets `PR_SET_PDEATHSIG` on itself, and on Linux that
//! signal fires when the thread that forked exits, not the process: started
//! from a turn's thread, it got SIGTERM as soon as the turn ended.

use std::io;
use std::process::{Child, Command};
use std::sync::{mpsc, Mutex};
use std::thread;

type Job = (Command, mpsc::Sender<io::Result<Child>>);

static JOBS: Mutex<Option<mpsc::Sender<Job>>> = Mutex::new(None);

/// `command.spawn()`, forked from the one thread that lives as long as the daemon.
pub(crate) fn spawn(command: Command) -> io::Result<Child> {
    let (reply, answer) = mpsc::channel();
    {
        let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        let jobs = match &mut *jobs {
            Some(jobs) => jobs,
            none => none.insert(start()?),
        };
        jobs.send((command, reply)).map_err(|_| gone())?;
    }
    answer.recv().unwrap_or_else(|_| Err(gone()))
}

fn start() -> io::Result<mpsc::Sender<Job>> {
    let (jobs, queue) = mpsc::channel::<Job>();
    thread::Builder::new().name("launcher".into()).spawn(move || {
        // A command that cannot start is its caller's error, and the next one is taken as usual.
        for (mut command, reply) in queue {
            let _ = reply.send(command.spawn());
        }
    })?;
    Ok(jobs)
}

fn gone() -> io::Error {
    io::Error::other("the thread that starts processes is gone")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_that_cannot_start_does_not_stop_the_next() {
        assert_eq!(spawn(Command::new("/nowhere/crew-no-such-program")).unwrap_err().kind(), io::ErrorKind::NotFound);
        assert!(spawn(Command::new("true")).expect("spawn").wait().expect("wait").success());
    }
}
