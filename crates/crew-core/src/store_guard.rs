//! What keeps a start from ruining the database: one from a newer Crew, or damaged, is not opened, and
//! one of an older Crew is copied before its schema is brought up to date.

use std::path::{Path, PathBuf};

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, ErrorCode};

/// Beside the database, `crew-v<schema>.sqlite3` each.
const FOLDER: &str = "backups";
/// Each is as big as the database was, and only the last is likely to be wanted: the one before it is
/// for an update that went wrong unnoticed.
const KEPT: usize = 2;

pub(crate) fn newer(found: i64, known: i64) -> String {
    format!(
        "This data was last used by a newer version of Crew, and this one cannot read it. Update Crew to open it. \
         Nothing was changed. (Data version {found}; this Crew knows up to {known}.)"
    )
}

/// Whether SQLite says the file itself is broken, and not that it could not be read just now.
pub(crate) fn is_damage(error: &rusqlite::Error) -> bool {
    matches!(error.sqlite_error_code(), Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase))
}

/// What is broken in the file, if anything. A value that breaks a rule of its column, or a search index
/// that no longer matches, is written down and let through: everything can still be read.
pub(crate) fn damage(conn: &Connection) -> rusqlite::Result<Option<String>> {
    let found: rusqlite::Result<Vec<String>> =
        conn.prepare("PRAGMA quick_check").and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect());
    let found = match found {
        Ok(found) => found,
        Err(error) if is_damage(&error) => return Ok(Some(error.to_string())),
        Err(error) => return Err(error),
    };
    let (minor, broken): (Vec<_>, Vec<_>) = found.into_iter().filter(|line| line != "ok").partition(|line| is_minor(line));
    if let Some(first) = minor.first() {
        tracing::warn!(lines = minor.len(), error = %crate::trace::error_text(first), "store.minor_damage");
    }
    Ok(broken.into_iter().next())
}

fn is_minor(line: &str) -> bool {
    line.contains(" value in ") || line.starts_with("CHECK constraint failed in ") || line.contains("inverted index for FTS")
}

/// What the person is told of a damaged database, with the way back when there is a copy.
pub(crate) fn damaged(path: &Path, what: &str) -> String {
    let way = match copies(path).pop() {
        Some(copy) => format!(
            "There is a copy from before an earlier update: {}. To go back to it, quit Crew, move crew.sqlite3, crew.sqlite3-wal \
             and crew.sqlite3-shm out of that folder, and put the copy there as crew.sqlite3.",
            copy.display()
        ),
        None => "Put back a copy of that file from a backup of this computer, if you have one.".into(),
    };
    let what = what.lines().find(|line| !line.starts_with("***")).unwrap_or(what);
    format!(
        "The file with Crew's data is damaged, so Crew did not open it, and changed nothing: {}\n\n{way}\n\n({what})",
        path.display()
    )
}

/// Copies the database at `path`, at schema `version`, before that changes.
pub(crate) fn copy(conn: &Connection, path: &Path, version: i64) -> Result<PathBuf, String> {
    let made = || -> Result<PathBuf, Box<dyn std::error::Error>> {
        let folder = folder(path);
        std::fs::create_dir_all(&folder)?;
        #[cfg(unix)]
        std::fs::set_permissions(&folder, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
        let copy = folder.join(format!("crew-v{version}.sqlite3"));
        // Under its name only once whole.
        let partial = folder.join("partial");
        let _ = std::fs::remove_file(&partial);
        let done = Connection::open(&partial).and_then(|mut to| all(conn, &mut to));
        if let Err(error) = done {
            let _ = std::fs::remove_file(&partial);
            return Err(error.into());
        }
        std::fs::rename(&partial, &copy)?;
        Ok(copy)
    };
    made().map_err(|error| {
        let size = std::fs::metadata(path).map_or(0, |file| file.len()) / 1_000_000 + 1;
        format!(
            "Crew copies its data before updating it, and could not: {error}. Nothing was changed. The copy goes in {} and takes \
             about {size} MB.",
            folder(path).display()
        )
    })
}

/// Puts `copy` back over a database whose migration failed half way, and says what the person is told.
/// SQLite does it as one write: it is all back, or what was there stays.
pub(crate) fn undo(conn: &mut Connection, copy: &Path, error: &str) -> String {
    match Connection::open(copy).and_then(|from| all(&from, conn)) {
        Ok(()) => format!(
            "Crew could not update its data, and left it as it was: {error}. The version of Crew you had before still opens it."
        ),
        Err(undo) => {
            tracing::error!(error = %crate::trace::error_text(&undo.to_string()), "store.undo_failed");
            format!("Crew could not update its data: {error}. All of it, as it was before, is in {}.", copy.display())
        }
    }
}

/// Lets go of the copies past the last ones.
pub(crate) fn tidy(path: &Path) {
    let copies = copies(path);
    for old in copies.iter().take(copies.len().saturating_sub(KEPT)) {
        if let Err(error) = std::fs::remove_file(old) {
            tracing::warn!(error = %crate::trace::error_text(&error.to_string()), "store.copy_kept");
        }
    }
}

fn folder(path: &Path) -> PathBuf {
    path.with_file_name(FOLDER)
}

/// Oldest schema first.
fn copies(path: &Path) -> Vec<PathBuf> {
    let mut found: Vec<(i64, PathBuf)> = std::fs::read_dir(folder(path))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let version = entry.file_name().to_str()?.strip_prefix("crew-v")?.strip_suffix(".sqlite3")?.parse().ok()?;
            Some((version, entry.path()))
        })
        .collect();
    found.sort();
    found.into_iter().map(|(_, path)| path).collect()
}

fn all(from: &Connection, to: &mut Connection) -> rusqlite::Result<()> {
    match Backup::new(from, to)?.step(-1)? {
        StepResult::Done => Ok(()),
        // Nobody else has either file open: the data dir's lock is held.
        _ => Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY), None)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Store, SCHEMA};

    fn made() -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-guard-{}", uuid::Uuid::new_v4()));
        let path = dir.join("crew.sqlite3");
        let store = Store::open(path.clone()).expect("store");
        store.with(|conn| conn.execute("INSERT INTO app_state (key, value) VALUES ('kept', 'yes')", [])).expect("row");
        path
    }

    fn bare(path: &Path) -> Connection {
        Connection::open(path).expect("open")
    }

    fn version(conn: &Connection) -> i64 {
        conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row.get(0)).expect("version")
    }

    fn kept(conn: &Connection) -> String {
        conn.query_row("SELECT value FROM app_state WHERE key = 'kept'", [], |row| row.get(0)).expect("kept")
    }

    fn refused(path: &Path) -> String {
        Store::open(path.to_path_buf()).err().expect("refused")
    }

    /// Back to the schema before the last step, whose column goes.
    fn wound_back(path: &Path) {
        bare(path)
            .execute_batch(&format!(
                "ALTER TABLE library_files DROP COLUMN days_from; DELETE FROM schema_migrations WHERE version = {SCHEMA};"
            ))
            .expect("wind back");
    }

    #[test]
    fn a_new_database_is_at_the_schema_this_crew_knows() {
        let path = made();
        assert_eq!(version(&bare(&path)), SCHEMA);
        assert!(copies(&path).is_empty(), "there was nothing to copy");
    }

    #[test]
    fn one_from_a_newer_crew_is_refused_and_left_as_it_is() {
        let path = made();
        bare(&path).execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?1, 1)", [SCHEMA + 1]).expect("newer");
        let before = std::fs::read(&path).expect("read");
        assert!(refused(&path).contains("newer version of Crew"));
        assert!(std::fs::read(&path).expect("read") == before);
    }

    #[test]
    fn a_damaged_one_is_refused_and_left_as_it_is_with_the_copy_to_go_back_to() {
        let path = made();
        let mut bytes = std::fs::read(&path).expect("read");
        let page = 4096;
        // Every page but the first two: the file still opens, and what it holds is gone.
        bytes[page * 2..].fill(0xA5);
        std::fs::write(&path, &bytes).expect("damage");
        let said = refused(&path);
        assert!(said.contains("is damaged") && said.contains("if you have one"), "{said}");
        assert!(std::fs::read(&path).expect("read") == bytes);

        let copy = folder(&path).join("crew-v70.sqlite3");
        std::fs::create_dir_all(folder(&path)).expect("folder");
        std::fs::write(&copy, "").expect("copy");
        assert!(refused(&path).contains(&copy.display().to_string()));

        std::fs::write(&path, "not a database at all, and longer than a header of one hundred bytes ".repeat(4))
            .expect("overwrite");
        assert!(refused(&path).contains("is damaged"));
    }

    #[test]
    fn a_search_index_that_does_not_match_does_not_lock_the_person_out() {
        assert!(is_minor("malformed inverted index for FTS5 table main.messages_fts"));
        assert!(is_minor("NULL value in sessions.name"));
        assert!(!is_minor("Tree 12 page 40: btreeInitPage() returns error code 11"));
    }

    #[test]
    fn a_migration_that_fails_leaves_the_database_as_it_was() {
        let path = made();
        wound_back(&path);
        // An earlier step goes through and the last does not: both are undone.
        bare(&path)
            .execute_batch(&format!(
                "DELETE FROM schema_migrations WHERE version = {};
                 CREATE TRIGGER refuse BEFORE INSERT ON schema_migrations
                 WHEN NEW.version = {SCHEMA} BEGIN SELECT RAISE(ABORT, 'refused'); END;",
                SCHEMA - 1
            ))
            .expect("trigger");
        let said = refused(&path);
        assert!(said.contains("left it as it was: refused"), "{said}");
        let conn = bare(&path);
        assert_eq!((version(&conn), kept(&conn).as_str()), (SCHEMA - 2, "yes"));

        conn.execute_batch("DROP TRIGGER refuse;").expect("mend");
        drop(conn);
        let store = Store::open(path.clone()).expect("migrates now");
        assert_eq!(store.with(|conn| Ok((version(conn), kept(conn)))).expect("read"), (SCHEMA, "yes".into()));
    }

    #[test]
    fn a_migration_leaves_a_copy_and_only_the_last_two_stay() {
        let path = made();
        std::fs::create_dir_all(folder(&path)).expect("folder");
        for old in [9, 70] {
            std::fs::write(folder(&path).join(format!("crew-v{old}.sqlite3")), "").expect("old copy");
        }
        wound_back(&path);
        drop(Store::open(path.clone()).expect("migrates"));
        let left = copies(&path);
        let names: Vec<_> = left.iter().map(|copy| copy.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["crew-v70.sqlite3".to_string(), format!("crew-v{}.sqlite3", SCHEMA - 1)]);
        let copy = bare(&left[1]);
        assert_eq!((version(&copy), kept(&copy).as_str()), (SCHEMA - 1, "yes"));
        // Up to date: nothing to copy.
        drop(Store::open(path.clone()).expect("again"));
        assert_eq!(copies(&path).len(), 2);
    }
}
