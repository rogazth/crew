use super::*;
use crate::{session, workspace};
use std::path::PathBuf;

fn temp(tag: &str) -> PathBuf {
    let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(dir).unwrap()
}

/// A machine with two workspaces, each with its folder, a session and a command called "web".
fn two() -> (Store, [String; 2], [PathBuf; 2]) {
    let store = Store::open(temp("join").join("crew.sqlite3")).unwrap();
    let folders = [temp("join-from"), temp("join-into")];
    let ids = ["From", "Into"].map(|name| {
        let folder = &folders[usize::from(name == "Into")];
        let id = workspace::create(&store, name.into(), folder.to_string_lossy().into()).unwrap().id;
        let text = |text: &str| text.to_string();
        session::create(&store, id.clone(), text("terminal"), text(name), text("claude"), text(""), text(""), text("full")).unwrap();
        store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO processes (id, workspace_id, name, command, created_at, updated_at) VALUES (?1, ?2, 'web', 'true', 0, 0)",
                    params![name, id],
                )
            })
            .unwrap();
        id
    });
    (store, ids, folders)
}

fn joined(store: &Store, from: &str, into: &str) -> Result<(), String> {
    let join_of = Join {
        from: from.into(),
        into: into.into(),
        name: "One".into(),
        description: String::new(),
        icon_of_from: false,
        leave_out: vec![],
    };
    join(store, &join_of)
}

#[test]
fn with_a_folder_for_both_on_one_machine_each_session_and_command_stays_in_its_own() {
    let (store, [from, into], [was, now]) = two();
    joined(&store, &from, &into).unwrap();
    let kept = workspace::get(&store, into.clone()).unwrap().unwrap();
    assert_eq!(kept.path, now.to_string_lossy());
    let cwd = |table: &'static str, name: &'static str| {
        store
            .with(|conn| {
                conn.query_row(
                    &format!("SELECT COALESCE(cwd, '') FROM {table} WHERE name = ?1 AND workspace_id = ?2"),
                    [name, into.as_str()],
                    |row| row.get::<_, String>(0),
                )
            })
            .unwrap()
    };
    assert_eq!(cwd("sessions", "From"), was.to_string_lossy());
    assert_eq!(cwd("sessions", "Into"), now.to_string_lossy());
    assert_eq!(cwd("processes", "web (2)"), was.to_string_lossy(), "the one that came gets a number");
    assert_eq!(cwd("processes", "web"), "");
    assert!(was.is_dir() && now.is_dir());
}

#[test]
fn what_a_window_kept_of_the_one_that_goes_is_of_the_one_that_stays_unless_it_had_its_own() {
    let (store, [from, into], _) = two();
    let state = |key: String| store.with(|conn| read_state(conn, &key)).unwrap();
    store
        .with(|conn| {
            write_state(conn, &format!("start:{from}"), Some("vps"))?;
            write_state(conn, &format!("tabs:{from}"), Some("old"))?;
            write_state(conn, &format!("tabs:{into}"), Some("own"))?;
            write_state(conn, &format!("{}{from}", central_registry::PREPARING_KEY), Some("1"))
        })
        .unwrap();
    joined(&store, &from, &into).unwrap();
    assert_eq!(state(format!("start:{into}")).as_deref(), Some("vps"));
    assert_eq!(state(format!("tabs:{into}")).as_deref(), Some("own"));
    assert_eq!(state(format!("{}{into}", central_registry::PREPARING_KEY)), None, "it has its folder already");
    let left: i64 = store
        .with(|conn| conn.query_row("SELECT COUNT(*) FROM app_state WHERE instr(key, ?1) > 0", [&from], |row| row.get(0)))
        .unwrap();
    assert_eq!(left, 0);
}

/// A table added later that goes away with its workspace has to be moved by `fold`, or joining would lose its rows.
#[test]
fn every_table_of_a_workspace_is_known_to_joining() {
    let (store, _, _) = two();
    let mut of_one: Vec<String> = store
        .with(|conn| {
            conn.prepare(
                "SELECT DISTINCT m.name FROM sqlite_master m, pragma_table_info(m.name) c
                 WHERE m.type = 'table' AND c.name = 'workspace_id' ORDER BY m.name",
            )?
            .query_map([], |row| row.get(0))?
            .collect()
        })
        .unwrap();
    // The shared list's own: written again by `publish` and `refresh`.
    of_one.retain(|name| !["central_workspace_rules", "central_repos", "central_placements"].contains(&name.as_str()));
    // Written with the ids of the list, and asked by which one it is now (`central_repos::apply`).
    of_one.retain(|name| !["central_machines", "central_repos_gone", "central_repo_changes"].contains(&name.as_str()));
    // What was to come by itself does not after a joining.
    of_one.retain(|name| name != "central_to_bring");
    // Messages between machines keep the list's ids, and what one means by now is asked each time.
    of_one.retain(|name| !["central_agents", "central_letters", "outbox"].contains(&name.as_str()));
    let moved = [
        "bots",
        "browser_history",
        "central_proposals",
        "central_registry_log",
        "library_files",
        "placement_repos",
        "processes",
        "sessions",
        "workspace_accounts",
        "workspace_rules",
    ];
    assert_eq!(of_one, moved);
}

#[test]
fn home_is_not_joined_and_nothing_moves() {
    let (store, [from, _], _) = two();
    let home = workspace::home(&store).unwrap().id;
    assert!(joined(&store, &from, &home).unwrap_err().contains("Home"));
    assert!(joined(&store, &from, &from).is_err());
    assert_eq!(session::list(&store, from).unwrap().len(), 1);
}

/// The repository each one's branches come from, by name, once there are several together: the one that
/// stays keeps its own, and takes the other's when it had none.
#[test]
fn the_repository_its_branches_come_from_is_not_lost() {
    let base = |own: bool, its_repo: bool| {
        let (store, [from, into], [was, now]) = two();
        placement::start_in_own_folders(&store).unwrap();
        for (id, folder) in [(&from, &was), (&into, &now)] {
            std::fs::create_dir_all(folder.join(".git")).unwrap();
            let row = format!("repo-of-{}", if id == &from { "from" } else { "into" });
            store
                .with(|conn| {
                    conn.execute(
                        "UPDATE placement_repos SET key = ?2, origin = 'local', state = 'ready' WHERE workspace_id = ?1",
                        [id, &row],
                    )?;
                    placement::set_branch_repo(conn, id, Some(&row).filter(|_| id == &from || own).map(String::as_str))
                })
                .unwrap();
        }
        if !its_repo {
            store.with(|conn| conn.execute("DELETE FROM placement_repos WHERE workspace_id = ?1", [&into])).unwrap();
        }
        joined(&store, &from, &into).unwrap();
        assert_eq!(store.with(|conn| placement::branch_repo(conn, &from)).unwrap(), None);
        let kept = workspace::get(&store, into.clone()).unwrap().unwrap();
        (kept.branch_base.path, was.to_string_lossy().into_owned(), now.to_string_lossy().into_owned())
    };
    let (kept, was, _) = base(false, false);
    assert_eq!(kept, Some(was), "the one that stays had none");
    let (kept, _, now) = base(true, true);
    assert_eq!(kept, Some(now), "it had its own");
    let (kept, _, now) = base(false, true);
    assert_eq!(kept, Some(now), "its only one was it, though nothing said so");
}
