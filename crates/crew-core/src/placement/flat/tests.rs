use super::*;
use crate::placement::{ensure_all, insert_linked, settle_interrupted};
use crate::workspace::{self, Workspace};

fn temp(tag: &str) -> PathBuf {
    let dir = crate::test_dir::root().join(format!("crew-flat-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(dir).unwrap()
}

fn git(dir: &Path, args: &[&str]) {
    let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
}

fn repo_at(dir: &Path) {
    std::fs::create_dir_all(dir).unwrap();
    git(dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("README.md"), "hi").unwrap();
    git(dir, &["add", "."]);
    git(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
    std::fs::write(dir.join("draft.md"), "not committed").unwrap();
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// A workspace as an earlier build left it.
struct Old {
    dir: PathBuf,
    store: Store,
    made: Workspace,
    root: PathBuf,
}

fn old(tag: &str) -> Old {
    let dir = temp(tag);
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let made = workspace::create_new(&store, format!("Old {tag}")).unwrap();
    let root = PathBuf::from(&made.root);
    for sub in ["repos", "worktrees", "scratch", "bots"] {
        std::fs::create_dir_all(root.join(sub)).unwrap();
    }
    Old { dir, store, made, root }
}

impl Old {
    fn row(&self, key: &str, name: &str, path: &Path, origin: &str, state: &str) {
        self.store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO placement_repos (workspace_id, key, also, name, path, origin, state, created_at) VALUES (?1, ?2, '[]', ?3, ?4, ?5, ?6, 0)",
                    params![self.made.id, key, name, text(path), origin, state],
                )
            })
            .unwrap();
    }

    fn clone(&self, name: &str) -> PathBuf {
        let folder = self.root.join("repos").join(name);
        repo_at(&folder);
        self.row(name, name, &folder, "cloned", "ready");
        folder
    }

    fn linked(&self, name: &str) -> PathBuf {
        let folder = self.dir.join(name);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("mine.md"), "mine").unwrap();
        self.store.with(|conn| insert_linked(conn, &self.made.id, &folder, "here", &self.root)).unwrap();
        std::os::unix::fs::symlink(&folder, self.root.join("repos").join(name)).unwrap();
        folder
    }

    fn session(&self, cwd: &Path) -> String {
        let one = crate::session::create(
            &self.store,
            self.made.id.clone(),
            "terminal".into(),
            "One".into(),
            "claude".into(),
            "claude-opus-5-5".into(),
            String::new(),
            "auto".into(),
        )
        .unwrap();
        self.store.with(|conn| conn.execute("UPDATE sessions SET cwd = ?2 WHERE id = ?1", params![one.id, text(cwd)])).unwrap();
        one.id
    }

    fn at(&self, key: &str) -> (String, PathBuf) {
        let repo = repos(&self.store, &self.made.id).unwrap().into_iter().find(|repo| repo.key == key).unwrap();
        (repo.name, PathBuf::from(repo.path))
    }

    fn pending(&self) -> bool {
        self.store.with(|conn| read_state(conn, &format!("{PENDING_KEY}{}", self.made.id))).unwrap().is_some()
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Everything a second run could change.
    fn all(&self) -> String {
        let mut disk = Vec::new();
        let mut stack = vec![self.root.clone()];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                if entry.file_type().unwrap().is_dir() {
                    stack.push(entry.path());
                }
                disk.push((entry.path(), std::fs::read_link(entry.path()).ok()));
            }
        }
        disk.sort();
        format!("{disk:?} {:?}", repos(&self.store, &self.made.id).unwrap())
    }
}

#[test]
fn clones_and_links_come_to_the_root_and_the_old_folders_go() {
    let old = old("whole");
    old.clone("shop");
    old.clone("api");
    let mine = old.linked("notes");
    std::fs::write(old.root.join("repos/.DS_Store"), "finder").unwrap();

    assert_eq!(lay_out(&old.store), Ok(2));

    assert_eq!(old.names(), ["api", "notes", "shop"]);
    assert_eq!(old.at("shop"), ("shop".into(), old.root.join("shop")));
    assert_eq!(std::fs::read_to_string(old.root.join("shop/draft.md")).unwrap(), "not committed");
    git(&old.root.join("shop"), &["log", "-1"]);
    assert_eq!(std::fs::read_link(old.root.join("notes")).unwrap(), mine);
    assert_eq!(std::fs::read_to_string(mine.join("mine.md")).unwrap(), "mine", "the user's folder is as it was");
    assert!(!old.pending());

    let after = old.all();
    assert_eq!(lay_out(&old.store), Ok(0), "once");
    settle_interrupted(&old.store).unwrap();
    ensure_all(&old.store).unwrap();
    assert_eq!(old.all(), after);
}

/// A daemon of this build made the links to the old clones before it moved them.
#[test]
fn a_clone_takes_the_name_of_the_link_to_it_and_another_when_it_is_taken() {
    let old = old("names");
    old.clone("shop");
    old.clone("api");
    // One named as a folder that goes.
    old.clone("scratch");
    ensure_all(&old.store).unwrap();
    assert!(old.root.join("shop").is_symlink(), "seen in the root while it waits");
    std::fs::remove_file(old.root.join("api")).unwrap();
    std::fs::write(old.root.join("api"), "the user's").unwrap();

    assert_eq!(lay_out(&old.store), Ok(3));

    assert!(old.root.join("shop").is_dir() && !old.root.join("shop").is_symlink());
    assert_eq!(old.at("api"), ("api-2".into(), old.root.join("api-2")));
    assert_eq!(std::fs::read_to_string(old.root.join("api")).unwrap(), "the user's");
    assert!(!old.root.join("repos").exists());
    assert!(old.root.join(old.at("scratch").0).join("README.md").exists());
}

#[test]
fn a_clone_something_refers_to_stays_and_is_seen_in_the_root() {
    let old = old("used");
    let by = |name: &str| old.clone(name);
    let (session, tree, process, relative, command, tab, other, free) =
        (by("session"), by("tree"), by("process"), by("relative"), by("command"), by("tab"), by("other"), by("free"));
    let chat = old.session(&session.join("src"));
    git(&tree, &["worktree", "add", "-q", &text(&old.root.join("worktrees/idea")), "-b", "idea"]);
    for (id, cwd, runs) in [
        ("a", text(&process), "npm run dev".to_string()),
        ("b", "repos/relative/web".to_string(), "npm run dev".to_string()),
        ("c", String::new(), format!("cd {} && make", command.display())),
    ] {
        old.store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO processes (id, workspace_id, name, command, cwd, created_at, updated_at) VALUES (?1, ?2, ?1, ?4, ?3, 0, 0)",
                    params![id, old.made.id, cwd, runs],
                )
            })
            .unwrap();
    }
    crate::store::set(&old.store, format!("tabs:{}", old.made.id), format!("[{{\"path\":\"{}/a.md\"}}]", tab.display())).unwrap();
    let beside = workspace::create_new(&old.store, "Beside".into()).unwrap();
    crate::placement::link(&old.store, &beside.id, &text(&other)).unwrap();

    assert_eq!(lay_out(&old.store), Ok(1), "the free one");

    for kept in [&session, &tree, &process, &relative, &command, &tab, &other] {
        let name = kept.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(old.at(&name), (name.clone(), kept.clone()));
        assert!(kept.join("draft.md").is_file());
        assert_eq!(&std::fs::read_link(old.root.join(&name)).unwrap(), kept);
    }
    assert!(!free.exists() && old.root.join("free/draft.md").is_file());
    git(&old.root.join("worktrees/idea"), &["status"]);
    assert!(!old.root.join("scratch").exists() && !old.root.join("bots").exists());
    assert!(old.pending());
    let after = old.all();
    assert_eq!(lay_out(&old.store), Ok(0));
    ensure_all(&old.store).unwrap();
    assert_eq!(old.all(), after, "again changes nothing");

    // The conversation goes, and at the next start its folder can move.
    old.store.with(|conn| conn.execute("DELETE FROM sessions WHERE id = ?1", [&chat])).unwrap();
    assert_eq!(lay_out(&old.store), Ok(1));
    assert_eq!(old.at("session").1, old.root.join("session"));
    assert!(!old.root.join("session").is_symlink());
}

#[test]
fn what_an_old_folder_holds_stays() {
    let old = old("kept");
    old.clone("shop");
    let notes = old.linked("notes");
    old.linked("plans");
    let bot = old.root.join("bots/brisa");
    std::fs::create_dir_all(&bot).unwrap();
    std::fs::write(old.root.join("scratch/draft.md"), "a draft").unwrap();
    std::fs::create_dir_all(old.root.join("repos/left behind")).unwrap();
    // A conversation that runs through the old link goes on.
    old.session(&old.root.join("repos/notes"));

    assert_eq!(lay_out(&old.store), Ok(1));

    assert_eq!(old.names(), ["bots", "notes", "plans", "repos", "scratch", "shop"]);
    assert!(bot.is_dir() && old.root.join("scratch/draft.md").is_file() && old.root.join("repos/left behind").is_dir());
    assert_eq!(std::fs::read_link(old.root.join("repos/notes")).unwrap(), notes);
    assert!(std::fs::symlink_metadata(old.root.join("repos/plans")).is_err(), "one nothing uses went");
    assert_eq!(std::fs::read_link(old.root.join("notes")).unwrap(), notes);
}

/// Stopped after any of its steps, the next start finishes.
#[test]
fn a_move_stopped_half_way_is_finished_at_the_next_start() {
    let moving = |old: &Old, dest: &Path| {
        let key = moving_key(&old.made.id, "shop");
        old.store.with(|conn| write_state(conn, &key, Some(&text(dest)))).unwrap();
    };
    // Before the rename.
    let one = old("before");
    one.clone("shop");
    note(&one.store).unwrap();
    moving(&one, &one.root.join("shop"));
    assert_eq!(lay_out(&one.store), Ok(1));
    // After it, the row still on the old path; startup looks at the rows first.
    let two = old("after");
    let folder = two.clone("shop");
    note(&two.store).unwrap();
    moving(&two, &two.root.join("shop-2"));
    std::fs::rename(&folder, two.root.join("shop-2")).unwrap();
    settle_interrupted(&two.store).unwrap();
    assert_eq!(lay_out(&two.store), Ok(1));
    ensure_all(&two.store).unwrap();
    for (old, name) in [(&one, "shop"), (&two, "shop-2")] {
        assert_eq!(old.at("shop"), (name.into(), old.root.join(name)));
        assert_eq!(repos(&old.store, &old.made.id).unwrap()[0].state, "ready");
        assert!(old.root.join(name).join("draft.md").is_file());
        assert_eq!(old.names(), [name]);
        let left = old.store.with(|conn| read_state(conn, &moving_key(&old.made.id, "shop"))).unwrap();
        assert_eq!(left, None);
        assert!(!old.pending());
    }
}

#[test]
fn a_copy_that_is_not_there_only_changes_where_it_goes_and_one_being_made_waits() {
    let old = old("absent");
    old.row("gone", "gone", &old.root.join("repos/gone"), "cloned", "no-access");
    old.row("busy", "busy", &old.root.join("repos/busy"), "cloned", "cloning");
    assert_eq!(lay_out(&old.store), Ok(0));
    assert_eq!(old.at("gone").1, old.root.join("gone"));
    assert_eq!(old.at("busy").1, old.root.join("repos/busy"));
}

/// Only what an earlier build made: one made since can have a `repos/` or a `scratch/` of its own.
#[test]
fn a_workspace_made_since_and_folders_of_no_workspace_are_left_alone() {
    let old = old("since");
    lay_out(&old.store).unwrap();
    let new = workspace::create_new(&old.store, "Since".into()).unwrap();
    let nobody = crate::paths::workspaces().join(format!("nobody-{}", uuid::Uuid::new_v4()));
    for root in [Path::new(&new.root), &nobody] {
        for sub in ["repos", "scratch"] {
            std::fs::create_dir_all(root.join(sub)).unwrap();
        }
    }
    assert_eq!(lay_out(&old.store), Ok(0));
    for root in [Path::new(&new.root), &nobody] {
        assert!(root.join("repos").is_dir() && root.join("scratch").is_dir());
    }
}

#[test]
fn a_removed_workspace_leaves_nothing_written_here() {
    let old = old("removed");
    note(&old.store).unwrap();
    old.store.with(|conn| write_state(conn, &moving_key(&old.made.id, "shop"), Some("/x"))).unwrap();
    workspace::delete(&old.store, old.made.id.clone()).unwrap();
    let left: i64 = old
        .store
        .with(|conn| conn.query_row("SELECT count(*) FROM app_state WHERE instr(key, ?1) > 0", [&old.made.id], |row| row.get(0)))
        .unwrap();
    assert_eq!(left, 0);
}
