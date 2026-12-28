use super::*;
use crate::placement::{ensure_all, link, repos, start_in_own_folders};
use crate::workspace::{self, Workspace};

fn temp(tag: &str) -> PathBuf {
    let dir = crate::test_dir::root().join(format!("crew-links-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(dir).unwrap()
}

fn git(dir: &Path, args: &[&str]) {
    let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
}

fn repo_at(dir: &Path, origin: Option<&str>) {
    std::fs::create_dir_all(dir.join("site")).unwrap();
    git(dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("site/index.md"), "hi").unwrap();
    git(dir, &["add", "."]);
    git(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
    if let Some(origin) = origin {
        git(dir, &["remote", "add", "origin", origin]);
    }
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The workspace as the window reads it: nothing else looks at its folders.
fn now(store: &Store, id: &str) -> Workspace {
    workspace::list(store).unwrap().into_iter().find(|one| one.id == id).unwrap()
}

/// Its disk unplugged, and plugged in again.
fn away(folder: &Path) -> PathBuf {
    let off = folder.with_extension("unplugged");
    std::fs::rename(folder, &off).unwrap();
    off
}

#[test]
fn a_linked_folder_that_comes_back_works_again_without_a_restart() {
    let dir = temp("back");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let mine = dir.join("shop");
    repo_at(&mine, Some("git@github.com:acme/shop.git"));
    let made = workspace::create_new(&store, "Back shop".into()).unwrap();
    let repo = link(&store, &made.id, &text(&mine)).unwrap();
    let told = std::sync::Arc::new(std::sync::Mutex::new(0));
    let heard = told.clone();
    store.set_listener(std::sync::Arc::new(move |_| *heard.lock().unwrap() += 1));

    let off = away(&mine);
    let gone = now(&store, &made.id);
    assert_eq!((gone.repos[0].state.as_str(), gone.branch_base.path.as_deref()), ("missing", None));
    assert!(gone.branch_base.blocked.unwrap().contains("Connect its disk"));
    std::fs::rename(&off, &mine).unwrap();
    let back = workspace::get(&store, made.id.clone()).unwrap().unwrap();
    assert_eq!((back.repos[0].state.as_str(), back.branch_base.path), ("ready", Some(text(&mine))));
    assert_eq!(back.repos[0].key, repo.key);
    for _ in 0..100 {
        if *told.lock().unwrap() == 2 {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(*told.lock().unwrap(), 2, "the window heard of each, once");
}

#[test]
fn a_linked_repository_whose_address_changes_goes_on_being_the_same_one() {
    let dir = temp("origin");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let (mine, other) = (dir.join("shop"), dir.join("other"));
    repo_at(&mine, Some("git@github.com:acme/shop.git"));
    repo_at(&other, Some("git@github.com:acme/other.git"));
    // One from before, so its branches are the first one's by name.
    let made = workspace::create(&store, "Origin shop".into(), text(&mine)).unwrap();
    assert_eq!(start_in_own_folders(&store), Ok(1));
    link(&store, &made.id, &text(&other)).unwrap();

    git(&mine, &["remote", "set-url", "origin", "git@github.com:newco/store.git"]);
    ensure_all(&store).unwrap();
    let after = now(&store, &made.id);
    assert_eq!((after.repos[0].key.as_str(), after.repos[0].state.as_str()), ("github.com/newco/store", "ready"));
    assert_eq!(after.repos[0].error, None);
    assert_eq!(after.branch_base.path, Some(text(&mine)), "its branches follow it");

    // One an earlier build left as another repository heals.
    store
        .with(|conn| {
            conn.execute(
                "UPDATE placement_repos SET state = 'missing', error = 'other-repository', key = 'github.com/acme/shop' WHERE path = ?1",
                [text(&mine)],
            )
        })
        .unwrap();
    assert_eq!(now(&store, &made.id).repos[0].key, "github.com/newco/store");

    // The other one's address is taken already: it is this machine's own repository then.
    git(&mine, &["remote", "set-url", "origin", "git@github.com:acme/other.git"]);
    ensure_all(&store).unwrap();
    let twin = now(&store, &made.id).repos;
    assert!(twin[0].key.starts_with("local:"), "{}", twin[0].key);
    assert_eq!((twin[0].state.as_str(), twin[1].key.as_str()), ("ready", "github.com/acme/other"));
    ensure_all(&store).unwrap();
    assert_eq!(now(&store, &made.id).repos[0].key, twin[0].key, "and stays so");
    assert_eq!(now(&store, &made.id).branch_base.path, Some(text(&mine)));

    // Git saying nothing is no reason to forget what it was.
    git(&other, &["remote", "remove", "origin"]);
    ensure_all(&store).unwrap();
    assert_eq!(now(&store, &made.id).repos[1].key, "github.com/acme/other");
}

/// The folder was away the day its workspace moved to its own: a repository,
/// a part of one, and a plain folder are each what they were once it is back.
#[test]
fn a_folder_away_when_its_workspace_moved_is_known_once_it_is_back() {
    let dir = temp("unseen");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let whole = dir.join("shop");
    repo_at(&whole, Some("git@github.com:acme/shop.git"));
    let big = dir.join("big");
    repo_at(&big, None);
    let plain = dir.join("notes");
    std::fs::create_dir_all(plain.join("site")).unwrap();
    let folders = [whole.clone(), big.join("site"), plain.clone()];
    let made: Vec<Workspace> = folders
        .iter()
        .map(|folder| workspace::create(&store, format!("Unseen {}", folder.display()), text(folder)).unwrap())
        .collect();
    for one in &made {
        store
            .with(|conn| {
                // With no row for it, or the one v64 wrote for a folder that wasn't there.
                match one.path == text(&whole) {
                    true => conn.execute("DELETE FROM placement_repos WHERE workspace_id = ?1", [&one.id]),
                    false => conn.execute(
                        "UPDATE placement_repos SET key = 'folder:x:' || ?1, also = '[]', origin = 'folder', state = 'missing' WHERE workspace_id = ?1",
                        [&one.id],
                    ),
                }?;
                conn.execute(
                    "INSERT INTO processes (id, workspace_id, name, command, cwd, created_at, updated_at) VALUES (?1, ?1, 'web', 'true', 'site', 0, 0)",
                    [&one.id],
                )
            })
            .unwrap();
    }
    let runs_in = |id: &str| -> String {
        store.with(|conn| conn.query_row("SELECT cwd FROM processes WHERE id = ?1", [id], |row| row.get(0))).unwrap()
    };
    let off = [&whole, &big, &plain].map(|folder| (away(folder), folder));
    assert_eq!(start_in_own_folders(&store), Ok(3));
    for one in &made {
        let after = now(&store, &one.id);
        assert_eq!((after.path, after.repos[0].state.as_str()), (one.root.clone(), "missing"));
        assert!(workspace::base_folder(&store, &one.id).is_err(), "what runs in it doesn't run elsewhere");
    }
    for (off, folder) in &off {
        std::fs::rename(off, folder).unwrap();
    }

    let after = now(&store, &made[0].id);
    assert_eq!((after.repos[0].key.as_str(), after.repos[0].origin.as_str()), ("github.com/acme/shop", "linked"));
    assert_eq!(after.branch_base.path, Some(text(&whole)));
    assert_eq!(runs_in(&made[0].id), "site", "in the repository, and in any branch of it");
    let after = now(&store, &made[1].id);
    assert_eq!(after.repos[0].origin, "local");
    assert_eq!(after.branch_base.path, Some(text(&big.join("site"))), "a part of a repository has its branches, as before");
    let after = now(&store, &made[2].id);
    assert_eq!((after.repos[0].origin.as_str(), after.repos[0].state.as_str()), ("folder", "ready"));
    assert_eq!(after.branch_base.path, None);
    assert_eq!(runs_in(&made[2].id), text(&plain.join("site")), "a plain folder's go on where they ran");
    assert_eq!(crate::store::Store::with(&store, |conn| branch_repo(conn, &made[2].id)).unwrap(), None);
}

#[test]
fn a_plain_folder_back_from_away_is_the_same_one() {
    let dir = temp("plain");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let notes = dir.join("notes");
    std::fs::create_dir_all(&notes).unwrap();
    let made = workspace::create_new(&store, "Plain back".into()).unwrap();
    let repo = link(&store, &made.id, &text(&notes)).unwrap();
    let off = away(&notes);
    assert_eq!(now(&store, &made.id).repos[0].state, "missing");
    std::fs::rename(off, &notes).unwrap();
    assert_eq!(now(&store, &made.id).repos, vec![repo]);
}

#[test]
fn a_disk_that_does_not_answer_leaves_its_folder_as_it_was() {
    let dir = temp("hung");
    asking().insert(dir.clone());
    assert_eq!(is_there(&dir), None);
    asking().remove(&dir);
    assert_eq!(is_there(&dir), Some(true));
    assert_eq!(is_there(&dir.join("nope")), Some(false));
}

#[test]
fn deleting_a_workspace_takes_its_links_and_nothing_they_lead_to() {
    let dir = temp("delete");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let mine = dir.join("shop");
    repo_at(&mine, None);
    let (other, gone) = (dir.join("other"), dir.join("gone"));
    std::fs::create_dir_all(&other).unwrap();
    std::fs::create_dir_all(&gone).unwrap();
    let made = workspace::create_new(&store, "Deleted links".into()).unwrap();
    for folder in [&mine, &other, &gone] {
        link(&store, &made.id, &text(folder)).unwrap();
    }
    let kept = PathBuf::from(&made.root);
    // The person's own in the place of a link: a folder with work, which stays.
    std::fs::remove_file(kept.join("other")).unwrap();
    std::fs::create_dir_all(kept.join("other")).unwrap();
    std::fs::write(kept.join("other/work.md"), "mine").unwrap();
    std::fs::remove_dir(&gone).unwrap();

    workspace::delete(&store, made.id.clone()).unwrap();

    assert!(std::fs::symlink_metadata(kept.join("shop")).is_err(), "the link went");
    assert!(std::fs::symlink_metadata(kept.join("gone")).is_err(), "one that led nowhere too");
    assert_eq!(std::fs::read_to_string(kept.join("other/work.md")).unwrap(), "mine");
    assert_eq!(std::fs::read_to_string(mine.join("site/index.md")).unwrap(), "hi");
    assert!(mine.join(".git").is_dir() && other.is_dir());
    assert!(repos(&store, &made.id).unwrap().is_empty());
}

/// Two workspaces with the same repository: a branch goes in the folder of the
/// one it was asked for in.
#[test]
fn a_branch_goes_in_the_workspace_that_asked_for_it() {
    let dir = temp("two");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let mine = dir.join("shop");
    repo_at(&mine, None);
    let [alpha, beta] = ["Alpha two", "Beta two"].map(|name| {
        let made = workspace::create_new(&store, name.into()).unwrap();
        link(&store, &made.id, &text(&mine)).unwrap();
        made
    });
    let made = |branch: &str, of: Option<&str>| {
        let tree = workspace::add_worktree(&store, &text(&mine), branch, of).unwrap();
        std::fs::canonicalize(tree.path).unwrap()
    };
    let within = |one: &Workspace| std::fs::canonicalize(&one.root).unwrap().join(".crew/worktrees");
    assert!(made("for-beta", Some(&beta.id)).starts_with(within(&beta)));
    assert!(made("for-alpha", Some(&alpha.id)).starts_with(within(&alpha)));
    assert!(made("from-before", None).starts_with(within(&alpha)), "a window that doesn't say goes on as it was");
}

#[test]
fn a_terminal_opens_in_its_workspace_folder_again_and_never_somewhere_else() {
    let dir = temp("terminal");
    let store = Store::open(dir.join("crew.sqlite3")).unwrap();
    let mine = dir.join("shop");
    repo_at(&mine, None);
    let made = workspace::create_new(&store, "Terminal again".into()).unwrap();
    link(&store, &made.id, &text(&mine)).unwrap();
    std::fs::remove_dir_all(&made.root).unwrap();

    workspace::open_terminal_in(&store, &made.root).unwrap();
    let kept = Path::new(&made.root).join("shop");
    assert_eq!(std::fs::read_link(kept).unwrap(), mine);
    assert!(mine.join("site/index.md").exists());

    let off = away(&mine);
    let refused = workspace::open_terminal_in(&store, &text(&mine)).unwrap_err();
    assert!(refused.contains(&text(&mine)), "{refused}");
    assert!(!mine.exists(), "the person's folder is not made");
    std::fs::rename(off, &mine).unwrap();
    workspace::open_terminal_in(&store, &text(&mine)).unwrap();
    workspace::open_terminal_in(&store, "").unwrap();
}
