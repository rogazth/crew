use std::path::PathBuf;

use super::*;
use crate::central_registry::tests::{known, pull, store, temp};
use crate::central_registry::{create, places, prepare_missing, refresh, stop_following, take_over, EntryRepo};
use crate::central_repos::{bring, brought, next_to_bring};
use crate::{session, workspace};

fn node(store: &Store) -> String {
    store.with(placement::node_id).unwrap()
}

/// Central and two machines that follow its list.
fn three() -> (Store, Store, Store) {
    let (central, laptop, desk) = (store(), store(), store());
    known(&central, &laptop, "Laptop");
    known(&central, &desk, "Desk");
    sync(&central, &[&laptop, &desk]);
    (central, laptop, desk)
}

/// What the daemon does by itself: tells, hears, gets what waits and lets go.
fn sync(central: &Store, machines: &[&Store]) {
    for _ in 0..3 {
        refresh(central).unwrap();
        settle_all(central);
        for machine in machines {
            pull(machine, central);
            settle_all(machine);
        }
    }
}

fn settle_all(store: &Store) {
    while let Some(waiting) = next_to_bring(store).unwrap() {
        bring(store, &waiting).unwrap();
        store.with(|conn| conn.execute("UPDATE placement_repos SET state = 'ready' WHERE state = 'cloning'", [])).unwrap();
        brought(store, &waiting).unwrap();
    }
    for id in leaving(store).unwrap() {
        assert!(leave(store, &id).unwrap());
    }
}

fn shop() -> EntryRepo {
    EntryRepo {
        key: "example.invalid/acme/shop".into(),
        url: Some("https://example.invalid/acme/shop.git".into()),
        name: "shop".into(),
        ..EntryRepo::default()
    }
}

fn is_on(store: &Store, id: &str) -> bool {
    workspace::get(store, id.into()).unwrap().is_some_and(|workspace| !workspace.path.is_empty())
}

/// The machines the list of `store` says `id` is on.
fn on(store: &Store, id: &str) -> HashSet<String> {
    places(store).unwrap().0.into_iter().filter(|placed| placed.workspace_id == id).map(|placed| placed.node).collect()
}

fn root(store: &Store, id: &str) -> PathBuf {
    PathBuf::from(workspace::get(store, id.into()).unwrap().unwrap().root)
}

fn chat(store: &Store, id: &str) -> Result<session::Session, String> {
    session::create(store, id.into(), "terminal".into(), "Tidy".into(), "claude".into(), "".into(), "".into(), "full".into())
}

#[test]
fn a_new_workspace_is_only_where_it_was_put() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[shop()], &[node(&laptop)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    assert_eq!([&central, &laptop, &desk].map(|store| is_on(store, &id)), [false, true, false]);
    for store in [&central, &laptop, &desk] {
        assert_eq!(workspace::get(store, id.clone()).unwrap().unwrap().name, "Shop", "every machine lists it");
        assert_eq!(on(store, &id), HashSet::from([node(&laptop)]));
    }
    assert_eq!(chat(&desk, &id).unwrap_err(), workspace::NOT_HERE_YET);
    assert_eq!(next_to_bring(&desk).unwrap(), None);
}

#[test]
fn put_on_a_machine_it_gets_ready_there_once_it_hears() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[shop()], &[node(&laptop)]).unwrap().id;
    sync(&central, &[&laptop]);
    set(&central, &id, &node(&desk), true).unwrap();
    sync(&central, &[&laptop]);
    assert!(!is_on(&desk, &id), "it is off");
    sync(&central, &[&laptop, &desk]);
    assert!(is_on(&desk, &id));
    assert_eq!(placement::repos(&desk, &id).unwrap()[0].state, "ready");
    assert_eq!(on(&laptop, &id), HashSet::from([node(&laptop), node(&desk)]));
}

#[test]
fn taken_off_it_leaves_all_it_had_and_is_the_same_folder_again() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[shop()], &[node(&central), node(&laptop)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    let (folder, talk) = (root(&laptop, &id), chat(&laptop, &id).unwrap());
    std::fs::write(folder.join("draft.md"), "mine").unwrap();

    set(&central, &id, &node(&laptop), false).unwrap();
    assert_eq!(on(&central, &id), HashSet::from([node(&central)]), "before that machine hears");
    sync(&central, &[&laptop, &desk]);
    assert!(!is_on(&laptop, &id));
    assert!(is_on(&central, &id));
    assert_eq!(std::fs::read_to_string(folder.join("draft.md")).unwrap(), "mine");
    let row = session::get(&laptop, talk.id.clone()).unwrap().unwrap();
    assert_eq!(session::refuse_closed(&laptop, &row).unwrap_err(), workspace::NOT_HERE_YET);
    let letter =
        crate::mailbox::put(&laptop, crate::mailbox::Letter::new(&row.id, &crate::mailbox::user(), "go on", "message", None));
    assert_eq!(letter.unwrap_err(), workspace::NOT_HERE_YET);
    // Its folder is still the row's, so no other workspace takes it.
    placement::start_in_own_folders(&laptop).unwrap();
    assert!(!is_on(&laptop, &id), "a restart doesn't bring it back");

    // What is added meanwhile comes with it.
    crate::central_repos::add(&central, &id, || placement::add_clone(&central, &id, "https://example.invalid/acme/api.git"))
        .unwrap();
    sync(&central, &[&laptop, &desk]);
    assert_eq!(placement::repos(&laptop, &id).unwrap().len(), 1);

    set(&central, &id, &node(&laptop), true).unwrap();
    sync(&central, &[&laptop, &desk]);
    assert_eq!(root(&laptop, &id), folder);
    assert!(is_on(&laptop, &id));
    assert_eq!(placement::repos(&laptop, &id).unwrap().len(), 2);
    assert!(session::refuse_closed(&laptop, &row).is_ok());
    assert_eq!(session::cwd(&laptop, &row).unwrap(), folder.to_string_lossy());
}

#[test]
fn a_machine_says_it_of_itself_with_central_off_and_the_last_word_stands() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[shop()], &[node(&central), node(&laptop)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    assert!(set(&laptop, &id, &node(&desk), true).unwrap_err().contains("Mac mini"), "only of itself");
    set(&laptop, &id, &node(&laptop), false).unwrap();
    settle_all(&laptop);
    assert!(!is_on(&laptop, &id));
    sync(&central, &[&laptop, &desk]);
    assert_eq!(on(&desk, &id), HashSet::from([node(&central)]));

    // A person sets it up there again: that is the later word, also over one that comes now.
    set(&central, &id, &node(&laptop), false).unwrap();
    refresh(&central).unwrap();
    wanted_here(&laptop, &id).unwrap();
    prepare_missing(&laptop, &id, None).unwrap();
    sync(&central, &[&laptop, &desk]);
    assert!(is_on(&laptop, &id));
    assert_eq!(on(&desk, &id), HashSet::from([node(&central), node(&laptop)]));
}

#[test]
fn it_is_always_on_one_machine_and_home_on_all() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[], &[node(&laptop)]).unwrap().id;
    // Not one that hasn't heard it yet, either.
    assert_eq!(set(&central, &id, &node(&laptop), false).unwrap_err(), LAST_ONE);
    set(&central, &id, &node(&desk), true).unwrap();
    set(&central, &id, &node(&laptop), false).unwrap();
    sync(&central, &[&laptop, &desk]);
    assert_eq!(set(&desk, &id, &node(&desk), false).unwrap_err(), LAST_ONE);
    let home = workspace::home(&central).unwrap().id;
    set(&central, &home, &node(&laptop), false).unwrap_err();
    set(&central, &id, "nobody", true).unwrap_err();
    // One a machine had from before it shared the list is on it, with no one having said so.
    let own = workspace::create_new(&central, "Garden".into()).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    assert_eq!(set(&central, &own, &node(&central), false).unwrap_err(), LAST_ONE);
}

#[test]
fn it_outlives_central_moving_and_goes_with_the_machine() {
    let (central, laptop, desk) = three();
    let id = create(&central, "Shop", &[], &[node(&central), node(&desk)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    set(&central, &id, &node(&desk), false).unwrap();
    refresh(&central).unwrap();
    pull(&laptop, &central);
    // The laptop keeps the list from now on, and the desk, off until now, hears it there.
    take_over(&laptop).unwrap();
    known(&laptop, &desk, "Desk");
    known(&laptop, &central, "Mac mini");
    sync(&laptop, &[&desk]);
    assert!(!is_on(&desk, &id));

    // On its own it is no one's to say; its folder is there if it is set up.
    stop_following(&desk).unwrap();
    assert_eq!(words(&desk).unwrap(), Vec::new());
    assert!(!is_on(&desk, &id));
    let folder = root(&desk, &id);
    wanted_here(&desk, &id).unwrap();
    prepare_missing(&desk, &id, None).unwrap();
    assert!(is_on(&desk, &id));
    assert_eq!(root(&desk, &id), folder);
    laptop.with(|conn| conn.execute("DELETE FROM vault_machines WHERE node_id = ?1", [node(&desk)])).unwrap();
    refresh(&laptop).unwrap();
    assert!(words(&laptop).unwrap().iter().all(|word| word.node != node(&desk)));
}

#[test]
fn two_joined_are_on_every_machine_either_was() {
    let (central, laptop, desk) = three();
    let into = create(&central, "Shop", &[shop()], &[node(&central), node(&laptop)]).unwrap().id;
    let from = create(&central, "Store", &[], &[node(&laptop), node(&desk)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    let talk = chat(&laptop, &from).unwrap();
    set(&central, &into, &node(&laptop), false).unwrap();
    sync(&central, &[&laptop, &desk]);
    let (was, store_folder) = (root(&laptop, &into), root(&laptop, &from));
    central_join::join(
        &central,
        &central_join::Join {
            from: from.clone(),
            into: into.clone(),
            name: "Shop".into(),
            description: String::new(),
            icon_of_from: false,
            leave_out: Vec::new(),
        },
    )
    .unwrap();
    sync(&central, &[&laptop, &desk]);
    assert_eq!([&central, &laptop, &desk].map(|store| is_on(store, &into)), [true; 3]);
    assert_eq!(root(&laptop, &into), store_folder, "the one it had by then");
    assert!(was.is_dir());
    let row = session::get(&laptop, talk.id).unwrap().unwrap();
    assert_eq!(session::cwd(&laptop, &row).unwrap(), store_folder.to_string_lossy());
}
