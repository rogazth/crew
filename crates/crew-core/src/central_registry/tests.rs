use super::*;
use crate::connectors::{self, NewConnector};
use crate::rules::{Change, Origin};
use crate::workspace;
use std::path::PathBuf;

pub(crate) fn temp(tag: &str) -> PathBuf {
    let dir = crate::test_dir::root().join(format!("crew-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(dir).unwrap()
}

pub(crate) fn store() -> Store {
    Store::open(temp("registry").join("crew.sqlite3")).unwrap()
}

fn rule(store: &Store, workspace: &str, text: &str) {
    let change = Change::Add { body: text.into(), origin: Origin::User };
    rules::apply(store, Owner::Workspace(workspace), vec![change]).unwrap().unwrap();
}

fn rules_of(store: &Store, workspace: &str) -> Vec<String> {
    rules::list(store, Owner::Workspace(workspace)).unwrap().into_iter().map(|rule| rule.body).collect()
}

fn names(store: &Store) -> Vec<String> {
    let mut all: Vec<String> = workspace::list(store).unwrap().into_iter().map(|workspace| workspace.name).collect();
    all.sort();
    all
}

fn home(store: &Store) -> String {
    workspace::home(store).unwrap().id
}

fn shared_id(store: &Store, id: &str) -> String {
    store.with(|conn| global_id(conn, id)).unwrap()
}

/// What a machine using Central does each time it is told the list changed.
pub(crate) fn pull(member: &Store, central: &Store) -> Applied {
    if !member.with(follows).unwrap().is_some() {
        refresh(member).unwrap();
    }
    let node = member.with(placement::node_id).unwrap();
    let (list, said) = match answer(central, "Mac mini", &at(member).unwrap()).unwrap() {
        Answer::Unchanged => {
            say(member, central, &node);
            return Applied::Done { changed: vec![], renamed: false, joined: vec![] };
        }
        Answer::Whole(list) => (list, None),
        Answer::Join => {
            let said = contribution(member).unwrap();
            contribute(central, &at(member).unwrap(), &said).unwrap();
            refresh(central).unwrap();
            let list = central.with(|conn| snapshot_in(conn, "Mac mini")).unwrap();
            (Box::new(list), Some(said))
        }
    };
    for id in gone(member, &list, said.as_deref()).unwrap().unwrap() {
        workspace::forget(member, id).unwrap();
    }
    let applied = apply(member, &list, said.as_deref()).unwrap();
    central_repos::let_go(member).unwrap();
    say(member, central, &node);
    applied
}

/// What a machine using Central does each time something of its own changed.
pub(crate) fn say(member: &Store, central: &Store, node: &str) {
    let changes = central_repos::unsaid(member).unwrap();
    central_repos::hear(central, &changes).unwrap();
    central_machines::hear(central, node, &central_machines::own_words(member).unwrap()).unwrap();
    place(central, node, &placements(member).unwrap()).unwrap();
    central_repos::heard(member, &changes).unwrap();
    central_repos::let_go(central).unwrap();
}

/// A machine Central knows, so its folders are kept.
pub(crate) fn known(central: &Store, member: &Store, name: &str) {
    let (machine, _) = connectors::machines::mint(central, name).unwrap();
    let node = member.with(placement::node_id).unwrap();
    central.with(|conn| conn.execute("UPDATE vault_machines SET node_id = ?2 WHERE id = ?1", [&machine.id, &node])).unwrap();
}

#[test]
fn the_migration_runs_again_after_a_cut_and_touches_no_folder() {
    let dir = temp("registry-v67");
    let folder = dir.join("shop");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("notes.md"), "mine").unwrap();
    let path = dir.join("crew.sqlite3");
    let id = {
        let store = Store::open(path.clone()).unwrap();
        let id = workspace::create(&store, "Shop".into(), folder.to_string_lossy().into()).unwrap().id;
        rule(&store, &id, "Ship on Fridays");
        // As a cut leaves it: some of it made, and the version not written.
        store
            .with(|conn| {
                conn.execute_batch(
                    "DROP INDEX workspaces_global_idx; ALTER TABLE workspaces DROP COLUMN rev;
                     DROP TABLE central_repos; DROP TABLE central_placements; DROP TABLE central_workspaces_merged;
                     DELETE FROM schema_migrations WHERE version >= 67;",
                )
            })
            .unwrap();
        id
    };
    for _ in 0..2 {
        let store = Store::open(path.clone()).unwrap();
        assert_eq!(names(&store), ["Shop"]);
        assert_eq!(rules_of(&store, &id), ["Ship on Fridays"]);
        assert_eq!(ids(&store).unwrap(), []);
        assert_eq!(places(&store).unwrap().0.len(), 1);
        store.with(migrate_v67).unwrap();
    }
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
    assert_eq!(std::fs::read_to_string(folder.join("notes.md")).unwrap(), "mine");
}

#[test]
fn a_revision_counts_only_what_changed() {
    let central = store();
    let first = refresh(&central).unwrap();
    assert_eq!(refresh(&central).unwrap(), first, "nothing new");
    let shop = create(&central, "Shop", &[], &[]).unwrap();
    let made = refresh(&central).unwrap();
    assert!(made > first);
    workspace::rename(&central, shop.id.clone(), "Store".into()).unwrap();
    rule(&central, &shop.id, "Ship on Fridays");
    let renamed = refresh(&central).unwrap();
    assert!(renamed > made);
    workspace::delete(&central, shop.id).unwrap();
    assert!(refresh(&central).unwrap() > renamed);
    let left: i64 = central.with(|conn| conn.query_row("SELECT COUNT(*) FROM central_workspaces", [], |row| row.get(0))).unwrap();
    assert_eq!(left, 1, "Home");
}

#[test]
fn every_machine_shares_one_home_with_what_each_had_in_it() {
    let (central, laptop) = (store(), store());
    let (ours, theirs) = (home(&central), home(&laptop));
    workspace::set_description(&central, &ours, "I run a shop.").unwrap();
    workspace::set_description(&laptop, &theirs, "Mornings only.").unwrap();
    rule(&central, &ours, "Answer in Spanish");
    rule(&laptop, &theirs, "Answer in Spanish");
    rule(&laptop, &theirs, "Never send mail on Sunday");
    let folder = temp("registry-shop");
    let shop = workspace::create(&laptop, "Shop".into(), folder.to_string_lossy().into()).unwrap();
    let chat = |workspace: &str, kind: &str| {
        let new = |text: &str| text.to_string();
        crate::session::create(&laptop, new(workspace), new(kind), new("Ana"), new("claude"), new("m"), new(""), new("ask"))
            .unwrap()
            .id
    };
    let (session, bot) = (chat(&theirs, "terminal"), chat(&theirs, "bot"));

    // A connector that was on in the laptop's Home, already given to Central as its config.
    let new = NewConnector {
        name: "Notion".into(),
        registry_name: None,
        url: "https://mcp.notion.com/mcp".into(),
        icon_url: None,
        description: String::new(),
        publisher: "notion.com".into(),
    };
    let notion = connectors::add(&central, new).unwrap();
    let account = connectors::add_account(&central, &notion.id, None, Some(&[theirs.clone()])).unwrap();

    assert_eq!(pull(&laptop, &central), Applied::Done { changed: vec![theirs.clone()], renamed: true, joined: vec![] });
    for (store, id) in [(&central, &ours), (&laptop, &theirs)] {
        assert_eq!(home(store), *id, "each keeps its own id for it");
        assert_eq!(shared_id(store, id), ours, "and says the same one");
        assert_eq!(rules_of(store, id), ["Answer in Spanish", "Never send mail on Sunday"]);
        assert_eq!(workspace::description(store, id).unwrap(), "I run a shop.\n\nMornings only.");
        assert_eq!(names(store), ["Home", "Shop"]);
    }
    let in_home: Vec<String> = crate::session::list(&laptop, theirs.clone()).unwrap().into_iter().map(|row| row.id).collect();
    assert!(in_home.contains(&session) && in_home.contains(&bot));
    let account = connectors::account(&central, &account.id).unwrap().unwrap();
    assert_eq!(account.workspaces, Some(vec![ours.clone()]), "on in the one Home");
    connectors::machines::import(&laptop, &connectors::machines::snapshot(&central).unwrap()).unwrap();
    let copied = connectors::account(&laptop, &account.id).unwrap().unwrap();
    assert_eq!(copied.workspaces, Some(vec![theirs]), "by the laptop's own id there");

    // Prepared where it was, and only there.
    let there = workspace::get(&central, shop.id.clone()).unwrap().unwrap();
    assert_eq!((there.path.as_str(), there.root.as_str()), ("", ""));
    assert_eq!(workspace::get(&laptop, shop.id.clone()).unwrap().unwrap().path, shop.path);

    // Said again, nothing is added twice.
    let said = contribution(&laptop).unwrap();
    contribute(&central, &at(&laptop).unwrap(), &said).unwrap();
    assert_eq!(rules_of(&central, &ours).len(), 2);
    assert_eq!(workspace::description(&central, &ours).unwrap(), "I run a shop.\n\nMornings only.");
    assert_eq!(names(&central), ["Home", "Shop"]);
}

#[test]
fn a_change_on_central_reaches_the_others_and_only_central_takes_one() {
    let (central, laptop, desk) = (store(), store(), store());
    for member in [&laptop, &desk] {
        pull(member, &central);
    }
    let shop = create(&central, "Shop", &[], &[]).unwrap();
    rule(&central, &shop.id, "Ship on Fridays");
    for member in [&laptop, &desk] {
        pull(member, &central);
        assert_eq!(names(member), ["Home", "Shop"]);
        assert_eq!(rules_of(member, &shop.id), ["Ship on Fridays"]);
        let row = workspace::get(member, shop.id.clone()).unwrap().unwrap();
        assert_eq!(row.path, "", "no folder is made for it");
        assert!(row.branch_base.blocked.is_some());
    }
    // A rule keeps its number everywhere: agents name one by it.
    let number = |store: &Store| rules::list(store, Owner::Workspace(&shop.id)).unwrap()[0].id;
    assert_eq!(number(&laptop), number(&central));

    let refused = "Mac mini keeps what your computers share";
    let home = home(&laptop);
    for error in [
        workspace::rename(&laptop, shop.id.clone(), "Mine".into()).unwrap_err(),
        workspace::set_description(&laptop, &home, "Mine").unwrap_err(),
        workspace::delete(&laptop, shop.id.clone()).unwrap_err(),
        workspace::create_new(&laptop, "Mine".into()).unwrap_err(),
        create(&laptop, "Mine", &[], &[]).unwrap_err(),
        contribute(&laptop, &At::default(), &[]).unwrap_err(),
    ] {
        assert!(error.contains(refused), "{error}");
    }
    let change = Change::Add { body: "Mine".into(), origin: Origin::User };
    assert!(rules::apply(&laptop, Owner::Workspace(&shop.id), vec![change]).unwrap().unwrap_err().say().contains(refused));
    assert_eq!(names(&laptop), ["Home", "Shop"], "nothing half done");
}

#[test]
fn two_renames_end_the_same_everywhere_and_an_old_copy_catches_up() {
    let (central, laptop, desk) = (store(), store(), store());
    let shop = create(&central, "Shop", &[], &[]).unwrap();
    let bakery = create(&central, "Bakery", &[], &[]).unwrap();
    for member in [&laptop, &desk] {
        pull(member, &central);
    }
    // The laptop is off while two windows rename it and one deletes the other.
    std::thread::scope(|scope| {
        for name in ["Store", "Market"] {
            let (central, id) = (&central, shop.id.clone());
            scope.spawn(move || workspace::rename(central, id, name.into()).unwrap());
        }
    });
    workspace::delete(&central, bakery.id.clone()).unwrap();
    pull(&desk, &central);
    pull(&laptop, &central);
    let name = |store: &Store| workspace::get(store, shop.id.clone()).unwrap().unwrap().name;
    assert_eq!(name(&laptop), name(&central));
    assert_eq!(name(&desk), name(&central));
    assert_eq!(names(&laptop).len(), 2, "Home and the renamed one");
    assert_eq!(
        pull(&laptop, &central),
        Applied::Done { changed: vec![], renamed: false, joined: vec![] },
        "it has the last word"
    );
}

#[test]
fn one_deleted_while_a_machine_was_off_leaves_its_folder_there() {
    let (central, laptop) = (store(), store());
    let folder = temp("registry-gone");
    std::fs::write(folder.join("plan.md"), "keep").unwrap();
    let shop = workspace::create(&laptop, "Shop".into(), folder.to_string_lossy().into()).unwrap();
    pull(&laptop, &central);
    workspace::delete(&central, shop.id.clone()).unwrap();
    pull(&laptop, &central);
    assert_eq!(names(&laptop), ["Home"]);
    assert_eq!(names(&central), ["Home"], "saying its folders again does not bring it back");
    assert_eq!(std::fs::read_to_string(folder.join("plan.md")).unwrap(), "keep");
}

#[test]
fn a_change_made_while_joining_is_not_lost() {
    let (central, laptop) = (store(), store());
    let said = contribution(&laptop).unwrap();
    contribute(&central, &at(&laptop).unwrap(), &said).unwrap();
    refresh(&central).unwrap();
    let list = central.with(|conn| snapshot_in(conn, "Mac mini")).unwrap();
    let late = temp("registry-late");
    workspace::create(&laptop, "Late".into(), late.to_string_lossy().into()).unwrap();
    assert_eq!(gone(&laptop, &list, Some(&said)).unwrap(), None);
    assert_eq!(apply(&laptop, &list, Some(&said)).unwrap(), Applied::Stale);
    assert_eq!(laptop.with(follows).unwrap(), None, "nothing half done");
    pull(&laptop, &central);
    assert_eq!(names(&central), ["Home", "Late"]);
    assert_eq!(names(&laptop), ["Home", "Late"]);
}

#[test]
fn a_machine_that_leaves_keeps_all_it_had_as_its_own() {
    let (central, laptop) = (store(), store());
    let (ours, theirs) = (home(&central), home(&laptop));
    let shop = create(&central, "Shop", &[], &[]).unwrap();
    pull(&laptop, &central);
    // Its copy of a connector on in Home, by its own id.
    assert_eq!(shared_id(&laptop, &theirs), ours);
    assert!(stop_following(&laptop).unwrap(), "Home goes back to its own id");
    assert!(!stop_following(&laptop).unwrap(), "once");
    assert_eq!(shared_id(&laptop, &theirs), theirs);
    assert_eq!(names(&laptop), ["Home", "Shop"]);
    workspace::rename(&laptop, shop.id.clone(), "Mine".into()).unwrap();
    assert_eq!(names(&central), ["Home", "Shop"]);
    // Back again: the list's word stands, and what it made meanwhile is added.
    let own = temp("registry-own");
    workspace::create(&laptop, "Own".into(), own.to_string_lossy().into()).unwrap();
    pull(&laptop, &central);
    assert_eq!(names(&central), ["Home", "Own", "Shop"]);
    assert_eq!(names(&laptop), ["Home", "Own", "Shop"]);
}

#[test]
fn the_list_goes_on_where_central_moves_to() {
    let (mac, mini, laptop) = (store(), store(), store());
    let shop = create(&mac, "Shop", &[], &[]).unwrap();
    pull(&mini, &mac);
    pull(&laptop, &mac);
    let list = at(&mac).unwrap().registry;

    // The mini keeps it now; the others follow it.
    take_over(&mini).unwrap();
    workspace::rename(&mini, shop.id.clone(), "Store".into()).unwrap();
    // The one that kept it had a change nobody saw yet.
    let late = create(&mac, "Late", &[], &[]).unwrap();
    pull(&mac, &mini);
    pull(&laptop, &mini);
    assert_eq!(at(&mac).unwrap().registry, list, "one list throughout");
    let homes: HashSet<String> = [&mac, &mini, &laptop].map(|store| shared_id(store, &home(store))).into();
    assert_eq!(homes.len(), 1);
    for store in [&mac, &mini, &laptop] {
        pull_if_following(store, &mini);
        assert_eq!(names(store), ["Home", "Late", "Store"]);
    }
    assert!(workspace::rename(&mac, late.id, "No".into()).unwrap_err().contains("keeps what your computers share"));
}

fn pull_if_following(store: &Store, central: &Store) {
    if store.with(follows).unwrap().is_some() {
        pull(store, central);
    }
}

#[test]
fn a_workspace_gets_its_folder_and_repositories_when_it_is_set_up() {
    let central = store();
    let node = central.with(placement::node_id).unwrap();
    let notes = temp("registry-notes");
    std::fs::write(notes.join("a.md"), "a").unwrap();
    let repo = |key: &str, url: Option<&str>, folder: Option<(&str, &Path)>| EntryRepo {
        workspace_id: String::new(),
        key: key.into(),
        url: url.map(str::to_string),
        name: key.into(),
        local_only: None,
        folder_node: folder.map(|(node, _)| node.to_string()),
        folder_path: folder.map(|(_, path)| path.to_string_lossy().into_owned()),
        added_at: 0,
    };
    let made = create(
        &central,
        "Shop",
        &[
            repo("github.com/acme/shop", Some("https://me:secret@github.com/acme/shop.git"), None),
            repo("folder:here", None, Some((&node, &notes))),
            repo("folder:there", None, Some(("another", &notes))),
        ],
        &[],
    )
    .unwrap();
    assert_eq!(made.path, "");
    refresh(&central).unwrap();
    let (kept, placed) = central.with(|conn| Ok((repos_in(conn, Some(&made.id))?, placements_in(conn)?))).unwrap();
    assert_eq!(kept.len(), 3);
    assert!(!kept[0].url.as_ref().unwrap().contains("secret"));
    assert!(!placed.iter().any(|placement| placement.workspace_id == made.id), "prepared on no machine");
    assert!(crate::session::create(
        &central,
        made.id.clone(),
        "terminal".into(),
        "Ana".into(),
        "claude".into(),
        "m".into(),
        "".into(),
        "ask".into()
    )
    .unwrap_err()
    .contains("isn’t set up on this machine"));

    let to_fetch = prepare(&central, &made.id).unwrap();
    let row = workspace::get(&central, made.id.clone()).unwrap().unwrap();
    assert!(Path::new(&row.path).is_dir());
    assert_eq!(row.repos.len(), 2, "the one only another machine has is left out");
    assert_eq!(to_fetch.len(), row.repos.iter().filter(|repo| repo.state == "cloning").count());
    assert!(to_fetch.contains(&"github.com/acme/shop".to_string()));
    assert_eq!(prepare(&central, &made.id).unwrap(), Vec::<String>::new(), "once");

    refresh(&central).unwrap();
    let kept = central.with(|conn| repos_in(conn, Some(&made.id))).unwrap();
    assert_eq!(kept.len(), 3, "the folder is known by its own key now, once: {kept:?}");
    central.with(|conn| conn.execute("UPDATE placement_repos SET state = 'ready'", [])).unwrap();
    placement::remove(&central, &made.id, "github.com/acme/shop").unwrap();
    refresh(&central).unwrap();
    assert_eq!(central.with(|conn| repos_in(conn, Some(&made.id))).unwrap().len(), 2);
}

#[test]
fn a_prepare_cut_half_way_goes_on_with_the_same_folder() {
    let central = store();
    let made = create(&central, "Cut", &[], &[]).unwrap();
    prepare(&central, &made.id).unwrap();
    let before = workspace::get(&central, made.id.clone()).unwrap().unwrap();
    central
        .with(|conn| {
            write_state(conn, &format!("{PREPARING_KEY}{}", made.id), Some("1"))?;
            add_repo(
                conn,
                &EntryRepo {
                    workspace_id: made.id.clone(),
                    key: "github.com/acme/shop".into(),
                    url: Some("https://github.com/acme/shop.git".into()),
                    name: "shop".into(),
                    ..EntryRepo::default()
                },
            )
        })
        .unwrap();
    assert_eq!(prepare(&central, &made.id).unwrap(), ["github.com/acme/shop"]);
    let after = workspace::get(&central, made.id).unwrap().unwrap();
    assert_eq!((after.path, after.repos.len()), (before.path, 1));
}

#[test]
fn where_each_is_prepared_is_known_with_central_off() {
    let (central, laptop) = (store(), store());
    known(&central, &laptop, "Laptop");
    let folder = temp("registry-where");
    let shop = workspace::create(&laptop, "Shop".into(), folder.to_string_lossy().into()).unwrap();
    pull(&laptop, &central);
    pull(&laptop, &central);
    let (placed, machines) = places(&laptop).unwrap();
    let node = laptop.with(placement::node_id).unwrap();
    let on: Vec<&str> = placed.iter().filter(|one| one.workspace_id == shop.id).map(|one| one.node.as_str()).collect();
    assert_eq!(on, [node.as_str()]);
    let mut names: Vec<&str> = machines.iter().map(|machine| machine.name.as_str()).collect();
    names.sort();
    assert_eq!(names, ["Laptop", "Mac mini"]);
    // One disconnected for good has no folders to show.
    central.with(|conn| conn.execute("DELETE FROM vault_machines", [])).unwrap();
    refresh(&central).unwrap();
    assert!(!central.with(placements_in).unwrap().iter().any(|placement| placement.node == node));
}
