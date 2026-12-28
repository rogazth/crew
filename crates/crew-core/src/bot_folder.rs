//! A bot's folder: a place of its own, outside any checkout, for anything it
//! wants to keep. `<workspace root>/.crew/bots/<bot>/` (see `placement`).
//!
//! The path is stored on the bot (`bots.folder`), set the first time a turn
//! needs it from the workspace's folder and the bot's name then. Stored, not
//! derived: a rename would otherwise move a bot away from what it kept, and
//! two bots whose names make the same folder would share it; the second gets
//! `-2`. The workspace's folder comes from its slug, fixed when it was made,
//! so renaming the workspace does not move its next bot either. Folders set
//! before there were slugs stay where they are. Crew says nothing about what
//! goes in it.

use std::path::{Path, PathBuf};

use rusqlite::{params, OptionalExtension};

use crate::store::Store;

/// The variable a bot's CLI finds its folder in.
pub const ENV: &str = "CREW_SCRATCH_SELF";

/// The column v42 adds to `bots`.
pub const MIGRATION_V42: &str = "ALTER TABLE bots ADD COLUMN folder TEXT;";

/// The bot's folder, made if it is not there. `None` for a session that is no
/// bot, or a folder that could not be made (the turn goes on without one).
pub fn ensure(store: &Store, bot_id: &str) -> Option<PathBuf> {
    let folder = assign(store, bot_id).ok()??;
    match std::fs::create_dir_all(&folder) {
        Ok(()) => Some(folder),
        Err(error) => {
            tracing::warn!(folder = %folder.display(), error = %crate::trace::error_text(&error.to_string()), "bot_folder.failed");
            None
        }
    }
}

/// The bot's folder: the stored one, or a new one stored now.
fn assign(store: &Store, bot_id: &str) -> Result<Option<PathBuf>, String> {
    store.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let row: Option<(Option<String>, String, String)> = tx
            .query_row("SELECT b.folder, b.name, b.workspace_id FROM bots b WHERE b.id = ?1", params![bot_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .optional()?;
        let Some((stored, bot, workspace)) = row else {
            return Ok(None);
        };
        if let Some(stored) = stored.filter(|path| !path.is_empty()) {
            return Ok(Some(PathBuf::from(stored)));
        }
        let Some(own) = crate::placement::own_folder(&tx, &workspace)? else {
            return Ok(None);
        };
        let base = crate::placement::own_dir(&own, "bots").join(slug(&bot, "bot"));
        let taken = |path: &Path| -> rusqlite::Result<bool> {
            tx.prepare_cached("SELECT 1 FROM bots WHERE folder = ?1")?.exists(params![path.to_string_lossy()])
        };
        let mut folder = base.clone();
        let mut n = 2;
        while taken(&folder)? {
            folder = base.with_file_name(format!("{}-{n}", slug(&bot, "bot")));
            n += 1;
        }
        tx.execute("UPDATE bots SET folder = ?2 WHERE id = ?1", params![bot_id, folder.to_string_lossy()])?;
        tx.commit()?;
        Ok(Some(folder))
    })
}

/// The bot's folder as stored, without making one.
pub fn get(store: &Store, bot_id: &str) -> Result<Option<PathBuf>, String> {
    store.with(|conn| {
        conn.query_row("SELECT folder FROM bots WHERE id = ?1", params![bot_id], |row| row.get::<_, Option<String>>(0))
            .optional()
            .map(|folder| folder.flatten().filter(|path| !path.is_empty()).map(PathBuf::from))
    })
}

/// The folders of a workspace's bots, read before the workspace goes.
pub fn of_workspace(store: &Store, workspace_id: &str) -> Result<Vec<PathBuf>, String> {
    store.with(|conn| {
        conn.prepare_cached("SELECT folder FROM bots WHERE workspace_id = ?1 AND COALESCE(folder, '') <> ''")?
            .query_map(params![workspace_id], |row| row.get::<_, String>(0))?
            .map(|folder| folder.map(PathBuf::from))
            .collect()
    })
}

/// Deletes a folder that was a bot's, with what it held. Only one under a
/// `workspaces/` folder Crew puts bots' folders in (the workspaces dir, or the
/// work dir's from before it): a path that is not (a stored value gone wrong)
/// is left alone.
pub fn remove(folder: &Path) {
    let layout = crate::paths::layout();
    let roots = [layout.workspaces.clone(), layout.work.join("workspaces")];
    remove_under(folder, &roots);
}

fn remove_under(folder: &Path, roots: &[PathBuf]) {
    let plain = !folder.components().any(|part| matches!(part, std::path::Component::ParentDir));
    let ours = plain && roots.iter().any(|root| folder.starts_with(root) && folder != root);
    if !ours {
        tracing::warn!(folder = %folder.display(), "bot_folder.refused_outside_root");
        return;
    }
    if let Err(error) = std::fs::remove_dir_all(folder) {
        if error.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(folder = %folder.display(), error = %crate::trace::error_text(&error.to_string()), "bot_folder.failed");
        }
    }
}

/// A name as one folder name: lowercase letters and digits, without accents, the rest a dash.
/// At most 60 characters, cut between words when there is one to cut at, so
/// a long name ends on a whole word ("…-every-region", not "…-every-region-a").
pub(crate) fn slug(name: &str, otherwise: &str) -> String {
    let mut out = String::new();
    for c in name.trim().chars().map(plain) {
        // An accent written apart from its letter says nothing here.
        if ('\u{300}'..='\u{36f}').contains(&c) {
            continue;
        }
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-');
    if out.is_empty() {
        return otherwise.to_string();
    }
    if out.len() <= SLUG_MAX {
        return out.to_string();
    }
    // ASCII only by now, so bytes are characters. The dash right after the cut counts: a word that ends there is whole.
    let cut = out[..=SLUG_MAX].rfind('-').filter(|&at| at >= SLUG_MAX / 2).unwrap_or(SLUG_MAX);
    out[..cut].trim_end_matches('-').to_string()
}

const SLUG_MAX: usize = 60;

/// A letter without its accent, so "Vibra clásica" is `vibra-clasica` and not `vibra-cl-sica`. Any other is itself.
fn plain(c: char) -> char {
    match c {
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'Á' | 'À' | 'Â' | 'Ä' | 'Ã' | 'Å' => 'a',
        'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' | 'Ø' => 'o',
        'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
        'ñ' | 'Ñ' => 'n',
        'ç' | 'Ç' => 'c',
        'ý' | 'ÿ' | 'Ý' => 'y',
        _ => c,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    fn bot(store: &Store, workspace: &str, name: &str) -> String {
        crate::session::create(
            store,
            workspace.into(),
            "bot".into(),
            name.into(),
            "claude".into(),
            "claude-opus-5-5".into(),
            String::new(),
            "ask".into(),
        )
        .expect("bot")
        .id
    }

    #[test]
    fn a_name_is_one_folder_name() {
        assert_eq!(slug("Brisa", "bot"), "brisa");
        assert_eq!(slug("  Tienda Demo / v2 ", "bot"), "tienda-demo-v2");
        assert_eq!(slug("¿?", "bot"), "bot");
        assert_eq!(slug("Vibra clásica", "workspace"), "vibra-clasica");
        assert_eq!(slug("Diseño Ágil", "workspace"), "diseno-agil");
        assert_eq!(slug("cla\u{301}sica", "workspace"), "clasica");
    }

    #[test]
    fn a_long_name_is_cut_between_words() {
        let long = "Marketing site for the spring campaign across every region and language we sell in";
        assert_eq!(slug(long, "workspace"), "marketing-site-for-the-spring-campaign-across-every-region");
        // A word that ends right at the limit stays whole.
        let exact = format!("{} tail", "a".repeat(SLUG_MAX));
        assert_eq!(slug(&exact, "workspace"), "a".repeat(SLUG_MAX));
        // No dash to cut at: the first 60 letters.
        assert_eq!(slug(&"b".repeat(90), "workspace"), "b".repeat(SLUG_MAX));
        // A dash only near the start is not worth losing most of the name for.
        let early = format!("ab {}", "c".repeat(90));
        assert_eq!(slug(&early, "workspace").len(), SLUG_MAX);
    }

    /// The folder is set once: a rename of the bot or of its workspace keeps
    /// it, a second bot of the same name gets one of its own, and a workspace
    /// renamed sends its next bot to the same folder it had.
    #[test]
    fn a_bots_folder_is_set_once_and_is_its_own() {
        let dir = temp("bot-folder");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        for folder in ["a", "b"] {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
        }
        let one = crate::workspace::create(&store, "Tienda".into(), dir.join("a").to_string_lossy().into()).unwrap();
        let two = crate::workspace::create(&store, "tienda".into(), dir.join("b").to_string_lossy().into()).unwrap();
        assert_ne!(one.root, two.root, "two workspaces of one name have their own folders");
        let brisa = bot(&store, &one.id, "Brisa");
        let other = bot(&store, &two.id, "brisa");

        let folder = assign(&store, &brisa).unwrap().unwrap();
        assert_eq!(folder, PathBuf::from(&one.root).join(".crew/bots/brisa"));
        crate::session::rename(&store, brisa.clone(), "Alba".into()).unwrap();
        assert_eq!(assign(&store, &brisa).unwrap(), Some(folder.clone()));
        assert_eq!(assign(&store, &other).unwrap(), Some(PathBuf::from(&two.root).join(".crew/bots/brisa")));
        assert_eq!(get(&store, &brisa).unwrap(), Some(folder.clone()));
        let again = bot(&store, &one.id, "Brisa");
        assert_eq!(assign(&store, &again).unwrap(), Some(PathBuf::from(&one.root).join(".crew/bots/brisa-2")));

        crate::workspace::rename(&store, one.id.clone(), "Mercado".into()).unwrap();
        let next = bot(&store, &one.id, "Ceci");
        assert_eq!(
            assign(&store, &next).unwrap(),
            Some(PathBuf::from(&one.root).join(".crew/bots/ceci")),
            "the rename moved nothing"
        );

        let shell = crate::session::create(
            &store,
            one.id,
            "terminal".into(),
            "shell".into(),
            "claude".into(),
            String::new(),
            String::new(),
            "ask".into(),
        )
        .unwrap();
        assert_eq!(assign(&store, &shell.id).unwrap(), None, "a session is no bot");
    }

    /// Deleting a bot deletes its folder with what it held. Deleting its
    /// workspace keeps it, with the rest of the workspace's folder.
    #[test]
    fn a_bots_folder_goes_with_it_but_stays_with_its_workspace() {
        let dir = temp("bot-folder-gone");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let mut made = Vec::new();
        for name in ["Uno", "Dos"] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
            let workspace = crate::workspace::create(
                &store,
                format!("{name} {}", uuid::Uuid::new_v4()),
                dir.join(name).to_string_lossy().into(),
            )
            .unwrap()
            .id;
            let id = bot(&store, &workspace, "Brisa");
            let folder = ensure(&store, &id).expect("a folder");
            assert!(folder.starts_with(crate::paths::workspaces()), "{}", folder.display());
            std::fs::write(folder.join("report.md"), "x").unwrap();
            made.push((workspace, id, folder));
        }
        crate::session::delete(&store, made[0].1.clone()).unwrap();
        assert!(!made[0].2.exists());
        crate::workspace::delete(&store, made[1].0.clone()).unwrap();
        assert!(made[1].2.join("report.md").exists(), "the workspace's folder keeps its bots'");
    }

    /// A folder goes only from where Crew puts them.
    #[test]
    fn only_a_folder_under_the_work_dir_is_removed() {
        let dir = temp("bot-folder-rm");
        let work = dir.join("work");
        let ours = work.join("workspaces/w/bots/brisa");
        let theirs = dir.join("elsewhere");
        for folder in [&ours, &theirs] {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("notes.md"), "x").unwrap();
        }
        let roots = [work.join("workspaces")];
        remove_under(&theirs, &roots);
        remove_under(&work.join("workspaces"), &roots);
        remove_under(&work.join("workspaces/w/bots/../../.."), &roots);
        assert!(theirs.join("notes.md").exists() && work.join("workspaces").exists());
        remove_under(&ours, &roots);
        assert!(!ours.exists());
    }
}
