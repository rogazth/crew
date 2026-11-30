//! The agents' own browser: a Google Chrome in `--headless=new` that `crewd`
//! launches and drives over CDP, so agents test web apps with the window
//! closed and never touch the user's tabs. Not wired into the tools yet.
//!
//! Everything blocks. Tools run on the bridge's threads, one per call (see
//! `browser_relay`), and Chrome's pipe is a pair of plain fds, so a reader
//! thread per browser hands each answer to the thread that waits for it and
//! nothing here needs a tokio runtime.
//!
//! What pages may notice is decided here: the binary's own headed identity on
//! every page, iframe and worker, and never the domains a page can detect
//! (`cdp::NEVER`).

mod browser;
mod cdp;
mod identity;
pub mod install;
mod keys;
mod launch;
mod own;
mod page;
mod resolve;
mod snapshot;

pub use browser::Target;
pub use browser::{Browser, BrowserOptions, Context, DEFAULT_CONTEXT};
pub use cdp::{Connection, Event};
pub use identity::Identity;
pub use launch::{ChromeProcess, LaunchOptions, Screen};
pub use own::{
    cert_exceptions, dev_hosts, is_local, is_loopback, Device, Handoff, OpenError, OwnBrowser, OwnTab, Resolver,
    CERT_EXCEPTIONS_KEY, DEV_HOSTS_KEY, TAB_PREFIX, USER_CLOSED,
};
pub use page::{find, Activity, AxNode, Page};
pub use resolve::{find_chrome, FoundChrome, Source};

#[cfg(test)]
mod tests;
