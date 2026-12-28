//! Connections that only read, for the reads that take tens of milliseconds: a search and a whole
//! transcript. On the store's one connection each held every other call for as long as it took.
//!
//! The file is in WAL, so they wait for no write and no write waits for them, and each read sees all
//! that was committed before it began. A read is over when its closure returns: one left open would
//! keep the WAL from ever starting again.

use std::sync::Mutex;

use rusqlite::{Connection, OpenFlags};

/// Which connection a read takes: opening a chat does not wait for a search.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Lane {
    Search,
    Transcript,
}

/// Without the connections (a database in memory, or one that would not open twice) the store reads on its own.
#[derive(Default)]
pub(crate) struct Readers(Option<[Mutex<Connection>; 2]>);

impl Readers {
    /// Beside `main`, at once and never again: a file put in the place of the database later is
    /// another database, and `main` still has the one it opened.
    pub fn open(main: &Connection) -> Self {
        let Some(path) = main.path().filter(|path| !path.is_empty()) else { return Self::default() };
        let open = || -> rusqlite::Result<Mutex<Connection>> {
            let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
            // The first read is what opens the WAL.
            conn.query_row("SELECT COUNT(*) FROM sqlite_master", [], |_| Ok(()))?;
            Ok(Mutex::new(conn))
        };
        match open().and_then(|search| Ok([search, open()?])) {
            Ok(lanes) => Self(Some(lanes)),
            Err(error) => {
                tracing::warn!(error = %crate::trace::error_text(&error.to_string()), "store.readers_failed");
                Self::default()
            }
        }
    }

    /// `None` when it could not be read here.
    pub fn read<T>(&self, lane: Lane, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Option<T> {
        let conn = self.0.as_ref()?[lane as usize].lock().unwrap_or_else(|e| e.into_inner());
        match f(&conn) {
            Ok(read) => Some(read),
            Err(error) => {
                tracing::warn!(?lane, error = %crate::trace::error_text(&error.to_string()), "store.read_failed");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use super::*;
    use crate::store::Store;

    fn store() -> (std::path::PathBuf, Store) {
        let dir = crate::test_dir::root().join(format!("crew-reading-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(dir.join("crew.sqlite3")).unwrap();
        (dir, store)
    }

    fn put(store: &Store, value: &str) {
        crate::store::set(store, "k".into(), value.into()).unwrap();
    }

    fn got(conn: &Connection) -> rusqlite::Result<String> {
        conn.query_row("SELECT value FROM app_state WHERE key = 'k'", [], |row| row.get(0))
    }

    /// Each side waits for the other to be inside its read: on one connection neither would come in.
    #[test]
    fn a_long_read_holds_nobody() {
        let (_, store) = store();
        put(&store, "v");
        let (inside, came_in) = mpsc::channel();
        let (go, gone) = mpsc::channel::<()>();
        let gone = Mutex::new(gone);
        let slow = store.clone();
        let reading = std::thread::spawn(move || {
            slow.read(Lane::Search, |conn| {
                inside.send(()).unwrap();
                gone.lock().unwrap().recv_timeout(Duration::from_secs(20)).expect("somebody waited for the search");
                got(conn)
            })
        });
        came_in.recv().unwrap();
        assert_eq!(crate::store::get(&store, "k".into()).unwrap().as_deref(), Some("v"));
        put(&store, "w");
        assert_eq!(store.read(Lane::Transcript, got).unwrap(), "w");
        go.send(()).unwrap();
        assert_eq!(reading.join().unwrap().unwrap(), "w");
    }

    #[test]
    fn a_read_sees_every_write_before_it() {
        let (_, store) = store();
        for n in 0..500 {
            put(&store, &n.to_string());
            assert_eq!(store.read(Lane::Transcript, got).unwrap(), n.to_string());
        }
    }

    #[test]
    fn nothing_is_written_by_a_reader_and_what_fails_there_runs_on_the_main_connection() {
        let (_, store) = store();
        put(&store, "v");
        let write = |conn: &Connection| conn.execute("UPDATE app_state SET value = 'x' WHERE key = 'k'", []);
        let readers = store.with(|conn| Ok(Readers::open(conn))).unwrap();
        assert!(readers.read(Lane::Search, write).is_none());
        assert_eq!(store.with(got).unwrap(), "v");
        assert_eq!(store.read(Lane::Search, write).unwrap(), 1);
        // And an error of the read itself is still an error.
        assert!(store.read(Lane::Search, |conn| conn.prepare("SELECT nothing FROM nowhere").map(|_| ())).is_err());
    }

    /// Whatever happens to the file's name, both read the database the store opened.
    #[test]
    fn a_database_put_in_its_place_is_not_read() {
        let (dir, store) = store();
        put(&store, "ours");
        for name in ["crew.sqlite3", "crew.sqlite3-wal", "crew.sqlite3-shm"] {
            std::fs::remove_file(dir.join(name)).unwrap();
        }
        assert_eq!(store.read(Lane::Search, got).unwrap(), "ours");
        put(&Store::open(dir.join("crew.sqlite3")).unwrap(), "theirs");
        assert_eq!(store.read(Lane::Transcript, got).unwrap(), "ours");
        put(&store, "ours still");
        assert_eq!(store.read(Lane::Search, got).unwrap(), "ours still");
    }

    #[test]
    fn a_database_in_memory_is_read_on_its_own_connection() {
        let store = Store::open(":memory:".into()).unwrap();
        put(&store, "v");
        assert_eq!(store.read(Lane::Search, got).unwrap(), "v");
    }

    /// While a read is open the WAL only grows; once it is over, the next writes start it again.
    #[test]
    fn the_wal_starts_again_when_a_long_read_ends() {
        let (dir, store) = store();
        let wal = || std::fs::metadata(dir.join("crew.sqlite3-wal")).unwrap().len();
        let write = || (0..30).for_each(|n| put(&store, &n.to_string().repeat(200_000)));
        put(&store, "v");
        store
            .read(Lane::Search, |conn| {
                let tx = conn.unchecked_transaction()?;
                got(&tx)?;
                write();
                assert_eq!(got(&tx)?, "v", "a read is of one moment");
                Ok(())
            })
            .unwrap();
        let grown = wal();
        assert!(grown > 8_000_000, "{grown}");
        (0..3).for_each(|_| write());
        // Three times as much again went through it.
        assert!(wal() < grown * 3 / 2, "{} from {grown}", wal());
    }

    #[test]
    fn closing_the_store_leaves_one_whole_file() {
        let (dir, store) = store();
        put(&store, "v");
        store.read(Lane::Search, got).unwrap();
        drop(store);
        assert!(!dir.join("crew.sqlite3-wal").exists());
    }
}
