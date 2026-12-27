//! A disk that refuses, rows that cannot be read, sessions that are gone.
use super::review_tests::{bot, tmp_store};
use super::*;
use crew_protocol::NoteKind;
use rusqlite::Connection;
use std::path::Path;

fn say(hub: &TranscriptHub, id: &str, text: &str) -> u64 {
    hub.apply(id, HarnessEvent::SystemMessage { text: text.into(), letter_id: None, kind: Some(NoteKind::Note), confirm: None })
}

/// What another program finds: only what was committed.
fn on_disk(path: &Path, id: &str) -> Vec<String> {
    let rows = crate::messages::all(&Connection::open(path).unwrap(), id).unwrap();
    rows.into_iter().map(|block| block.text).collect()
}

/// The size a file may have is the process's, so this runs in one of its own.
const CHILD: &str = "CREW_TEST_REFUSED_COMMIT";

/// The disk is full for one commit. SQLite stays in a transaction, and unless it is rolled back all that is
/// said after, in any chat, looks saved and is gone when crewd stops.
#[test]
fn one_refused_commit() {
    if let Ok(path) = std::env::var(CHILD) {
        return refuse_one_commit(Path::new(&path));
    }
    let path = tmp_store().dir().unwrap().join("refused.sqlite3");
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "transcript::failure_tests::one_refused_commit", "--nocapture"])
        .env(CHILD, &path)
        .output()
        .unwrap();
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(path.exists(), "it ran no test");
}

fn refuse_one_commit(path: &Path) {
    let store = Store::open(path.to_path_buf()).unwrap();
    let hub = TranscriptHub::new(store.clone());
    let (a, b) = (bot(&store), bot(&store));
    say(&hub, &a, "before");
    let full = |full: bool| {
        // SAFETY: plain calls on this process, over a struct of its own.
        unsafe {
            libc::signal(libc::SIGXFSZ, libc::SIG_IGN);
            let mut limit: libc::rlimit = std::mem::zeroed();
            assert_eq!(libc::getrlimit(libc::RLIMIT_FSIZE, &mut limit), 0);
            limit.rlim_cur = if full { 32 * 1024 } else { limit.rlim_max };
            assert_eq!(libc::setrlimit(libc::RLIMIT_FSIZE, &limit), 0);
        }
    };
    full(true);
    say(&hub, &a, "refused");
    assert!(hub.lock()[&a].dirty, "the disk was not full");
    full(false);
    assert!(store.with(|conn| Ok(conn.is_autocommit())).unwrap(), "still inside a transaction");
    say(&hub, &a, "after");
    say(&hub, &b, "in another chat");
    assert_eq!(on_disk(path, &a), ["before", "refused", "after"]);
    assert_eq!(on_disk(path, &b), ["in another chat"]);
}

/// The window is told so. A page of what little is in memory, with the number of a whole one, it would
/// take for the chat.
#[test]
fn a_chat_that_cannot_be_read_has_no_page() {
    let store = tmp_store();
    let id = bot(&store);
    let hub = TranscriptHub::new(store.clone());
    say(&hub, &id, "one");
    hub.rest(Duration::ZERO);
    let rename = |from: &str, to: &str| {
        store.with(|conn| conn.execute_batch(&format!("ALTER TABLE messages RENAME COLUMN {from} TO {to}"))).unwrap()
    };
    rename("extra_json", "lost");
    assert!(hub.page(&id, None, None).is_err());
    rename("lost", "extra_json");
    assert_eq!(hub.page(&id, None, None).unwrap().blocks.len(), 1);
}

#[test]
fn a_row_gone_bad_hides_no_other_and_what_is_said_after_is_saved() {
    let store = tmp_store();
    let id = bot(&store);
    let hub = TranscriptHub::new(store.clone());
    say(&hub, &id, "one");
    say(&hub, &id, "two");
    store.with(|conn| conn.execute("UPDATE messages SET text = CAST(X'74FF' AS TEXT) WHERE pos = 1", [])).unwrap();
    let hub = TranscriptHub::new(store.clone());
    say(&hub, &id, "three");
    assert_eq!(on_disk(&store.dir().unwrap().join("crew.sqlite3"), &id), ["t\u{fffd}", "two", "three"]);
}

#[test]
fn what_the_disk_refused_is_tried_again_with_nothing_said_since() {
    let store = tmp_store();
    let id = bot(&store);
    let hub = TranscriptHub::new(store.clone());
    store.with(|conn| conn.pragma_update(None, "query_only", true)).unwrap();
    say(&hub, &id, "one");
    store.with(|conn| conn.pragma_update(None, "query_only", false)).unwrap();
    hub.tidy(Duration::from_secs(60));
    assert_eq!(on_disk(&store.dir().unwrap().join("crew.sqlite3"), &id), ["one"]);
}

/// Deleted on its own or with its workspace, also with words that have nowhere to go.
#[test]
fn a_chat_of_a_session_that_is_gone_leaves_memory() {
    let store = tmp_store();
    let (gone, kept) = (bot(&store), bot(&store));
    let hub = TranscriptHub::new(store.clone());
    say(&hub, &gone, "one");
    say(&hub, &kept, "one");
    session::delete(&store, gone.clone()).unwrap();
    say(&hub, &gone, "late");
    hub.tidy(Duration::from_secs(60));
    assert!(!hub.holds(&gone) && hub.holds(&kept));
}
