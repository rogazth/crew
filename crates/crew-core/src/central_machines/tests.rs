use std::path::PathBuf;

use super::*;
use crate::central_registry::tests::{known, pull, store, temp};
use crate::central_registry::{create, places, prepare_missing, refresh, stop_following, take_over, EntryRepo};
use crate::central_repos::{bring, brought, next_to_bring};
use crate::store::ON_DISK;
use crate::{connectors, session, workspace};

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

/// A database as each of its writes left it: what a machine that went off just
/// then comes back to. When the power goes, all but what was put on the disk
/// (`Store::to_disk`) may be lost.
struct Film {
    path: PathBuf,
}

impl Film {
    /// From here on, every write of `store` is kept apart.
    fn of(store: &Store) -> Film {
        let path = store.dir().unwrap().join("crew.sqlite3");
        store
            .with(|conn| {
                conn.query_row("PRAGMA wal_autocheckpoint = 0", [], |_| Ok(()))?;
                conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
                    assert_eq!(row.get::<_, i64>(0)?, 0, "nobody was reading");
                    Ok(())
                })
            })
            .unwrap();
        ON_DISK.with_borrow_mut(|all| all.retain(|(kept, _)| *kept != path));
        Film { path }
    }

    /// The first write this machine is sure to come back to once another
    /// machine knows its list as of `rev`.
    fn sure_of(&self, rev: i64) -> usize {
        let kept =
            ON_DISK.with_borrow(|all| all.iter().filter(|(path, _)| *path == self.path).map(|(_, cut)| *cut).collect::<Vec<_>>());
        let mut kept = std::iter::once(0).chain(kept);
        kept.find(|cut| rev_of(&self.back_at(*cut)) >= rev).expect("what was told is on the disk")
    }

    /// Where each write ends in the log, and first where none has.
    fn cuts(&self) -> Vec<usize> {
        let log = std::fs::read(self.path.with_extension("sqlite3-wal")).unwrap();
        let mut cuts = vec![0];
        if log.len() > 32 {
            let word = |at: usize| u32::from_be_bytes(log[at..at + 4].try_into().unwrap());
            let frame = 24 + word(8) as usize;
            // A frame that ends a write says how large the database is after it.
            cuts.extend((32..log.len()).step_by(frame).filter(|at| word(at + 4) > 0).map(|at| at + frame));
        }
        cuts
    }

    /// The machine as it starts again after the write that ends at `cut`.
    fn back_at(&self, cut: usize) -> Store {
        let path = temp("cut").join("crew.sqlite3");
        std::fs::copy(&self.path, &path).unwrap();
        let log = std::fs::read(self.path.with_extension("sqlite3-wal")).unwrap();
        std::fs::write(path.with_extension("sqlite3-wal"), &log[..cut]).unwrap();
        let store = Store::open(path).unwrap();
        placement::settle_interrupted(&store).unwrap();
        store
    }
}

fn rev_of(store: &Store) -> i64 {
    store.with(|conn| Ok(read_state(conn, "central:rev")?.unwrap().parse().unwrap())).unwrap()
}

/// `tell` puts a workspace on the laptop. Wherever it and Central are cut, and
/// whatever Central does `meanwhile`, the laptop has it once both are back.
fn every_cut(tell: impl Fn(&Store, &Store) -> String, meanwhile: impl Fn(&Store)) {
    let (central, laptop, _desk) = three();
    let films = [Film::of(&central), Film::of(&laptop)];
    let id = tell(&central, &laptop);
    sync(&central, &[&laptop]);
    let [centrals, laptops] = films.each_ref().map(Film::cuts);
    assert!(centrals.len() > 2 && laptops.len() > 3, "{centrals:?} {laptops:?}");
    let mut lost = Vec::new();
    for (j, laptop_cut) in laptops.iter().enumerate() {
        let sure = films[0].sure_of(rev_of(&films[1].back_at(*laptop_cut)));
        for (i, central_cut) in centrals.iter().enumerate().filter(|(_, cut)| **cut >= sure) {
            let (central, laptop) = (films[0].back_at(*central_cut), films[1].back_at(*laptop_cut));
            let node = node(&laptop);
            let said = |store: &Store| words(store).unwrap().iter().any(|w| w.workspace_id == id && w.node == node && w.on);
            if !said(&central) && !said(&laptop) {
                continue;
            }
            meanwhile(&central);
            sync(&central, &[&laptop]);
            if !is_on(&laptop, &id) || !on(&central, &id).contains(&node) || !on(&laptop, &id).contains(&node) {
                lost.push((i, j));
            }
        }
    }
    assert!(lost.is_empty(), "of {} x {} it is lost at {lost:?}", centrals.len(), laptops.len());
}

fn made_there(central: &Store, laptop: &Store) -> String {
    create(central, "Shop", &[shop()], &[node(laptop)]).unwrap().id
}

fn said_there(central: &Store, laptop: &Store) -> String {
    let id = create(central, "Shop", &[shop()], &[node(central)]).unwrap().id;
    pull(laptop, central);
    set(laptop, &id, &node(laptop), true).unwrap();
    id
}

#[test]
fn whenever_either_goes_off_the_workspace_put_on_a_machine_ends_up_there() {
    every_cut(made_there, |_| {});
    every_cut(said_there, |_| {});
}

#[test]
fn also_when_the_list_moved_before_that_machine_is_back() {
    for times in 1..=2 {
        every_cut(made_there, |central| {
            for n in 0..times {
                create(central, &format!("Other {n}"), &[], &[node(central)]).unwrap();
                refresh(central).unwrap();
            }
        });
    }
}

#[test]
fn one_wanted_here_is_got_after_a_stop_half_way() {
    let (central, laptop, _desk) = three();
    let id = create(&central, "Shop", &[shop()], &[node(&laptop)]).unwrap().id;
    let away = create(&central, "Garden", &[], &[node(&central)]).unwrap().id;
    sync(&central, &[&laptop]);
    for (store, id) in [(&central, &id), (&laptop, &away)] {
        let film = Film::of(store);
        wanted_here(store, id).unwrap();
        // Central is off, or it is this one.
        let back = film.back_at(*film.cuts().last().unwrap());
        settle_all(&back);
        assert!(is_on(&back, id));
    }
}

/// The laptop as the Central that follows `central`, with the desk off since
/// before the shop was put on it and the garden taken off it.
fn moved_with_the_desk_off() -> (Store, Store, Store, String, String) {
    let (central, laptop, desk) = three();
    let garden = create(&central, "Garden", &[], &[node(&central), node(&desk)]).unwrap().id;
    sync(&central, &[&laptop, &desk]);
    let shop = create(&central, "Shop", &[shop()], &[node(&central), node(&desk)]).unwrap().id;
    set(&central, &garden, &node(&desk), false).unwrap();
    sync(&central, &[&laptop]);
    (central, laptop, desk, shop, garden)
}

fn says_of(store: &Store, node: &str) -> usize {
    words(store).unwrap().iter().filter(|word| word.node == node).count()
}

#[test]
fn the_next_central_keeps_what_was_said_of_a_machine_until_it_comes() {
    let (central, laptop, desk, shop, garden) = moved_with_the_desk_off();
    take_over(&laptop).unwrap();
    known(&laptop, &central, "Mac mini");
    connectors::machines::revoke_all(&central).unwrap();
    sync(&laptop, &[&central]);
    assert_eq!(says_of(&laptop, &node(&desk)), 2);
    // It is still a machine to say things of, and so for the one after this.
    set(&laptop, &shop, &node(&central), false).unwrap();
    sync(&laptop, &[&central]);
    take_over(&central).unwrap();
    known(&central, &laptop, "Laptop");
    connectors::machines::revoke_all(&laptop).unwrap();
    sync(&central, &[&laptop]);

    known(&central, &desk, "Desk");
    sync(&central, &[&laptop, &desk]);
    assert!(is_on(&desk, &shop) && !is_on(&desk, &garden));

    // Once it came, it is one like any other: taken out, it is forgotten.
    let row = connectors::machines::machines(&central).unwrap().into_iter().find(|machine| machine.name == "Desk").unwrap();
    connectors::machines::revoke(&central, &row.id).unwrap();
    refresh(&central).unwrap();
    assert_eq!(says_of(&central, &node(&desk)), 0);
}

#[test]
fn a_machine_taken_out_before_it_came_is_not_waited_for() {
    for by_node in [true, false] {
        let (central, laptop, desk, ..) = moved_with_the_desk_off();
        take_over(&laptop).unwrap();
        known(&laptop, &central, "Mac mini");
        let id = if by_node { node(&desk) } else { connectors::machines::mint(&laptop, "Desk").unwrap().0.id };
        refresh(&laptop).unwrap();
        assert_eq!(says_of(&laptop, &node(&desk)), 2);
        connectors::machines::revoke(&laptop, &id).unwrap();
        refresh(&laptop).unwrap();
        assert_eq!(says_of(&laptop, &node(&desk)), 0);
        assert!(says_of(&laptop, &node(&central)) > 0, "the other stays");
    }
}

/// The next Central stops after any of its writes, and the desk after any of its own.
#[test]
fn stopped_half_way_the_next_central_still_says_it() {
    let (_central, laptop, desk, shop, garden) = moved_with_the_desk_off();
    let films = [Film::of(&laptop), Film::of(&desk)];
    let go_on = |laptop: &Store, desk: &Store| {
        take_over(laptop).unwrap();
        refresh(laptop).unwrap();
        let there = laptop.with(connectors::machines::names).unwrap().into_iter().any(|(other, _)| other == node(desk));
        if !there {
            known(laptop, desk, "Desk");
        }
        sync(laptop, &[desk]);
    };
    go_on(&laptop, &desk);
    let [laptops, desks] = films.each_ref().map(Film::cuts);
    assert!(laptops.len() > 3 && desks.len() > 3, "{laptops:?} {desks:?}");
    for desk_cut in &desks {
        let sure = films[0].sure_of(rev_of(&films[1].back_at(*desk_cut)));
        for laptop_cut in laptops.iter().filter(|cut| **cut >= sure) {
            let (laptop, desk) = (films[0].back_at(*laptop_cut), films[1].back_at(*desk_cut));
            go_on(&laptop, &desk);
            assert!(is_on(&desk, &shop) && !is_on(&desk, &garden), "cut at {laptop_cut} and {desk_cut}");
        }
    }
}

/// The one that kept the list comes back, having changed something nobody
/// heard or not: what was done without it stands.
#[test]
fn the_central_there_was_undoes_nothing_when_it_is_back() {
    for changed in [false, true] {
        let (central, laptop, desk) = three();
        let all = [node(&central), node(&laptop), node(&desk)];
        let [gone, renamed, moved] = ["Gone", "Old name", "Moved"].map(|name| create(&central, name, &[], &all).unwrap().id);
        sync(&central, &[&laptop, &desk]);
        if changed {
            create(&central, "Late", &[], &all[..1]).unwrap();
        }

        take_over(&laptop).unwrap();
        workspace::delete(&laptop, gone.clone()).unwrap();
        workspace::rename(&laptop, renamed.clone(), "New name".into()).unwrap();
        workspace::set_description(&laptop, &renamed, "Said since").unwrap();
        set(&laptop, &moved, &node(&central), false).unwrap();
        known(&laptop, &desk, "Desk");
        sync(&laptop, &[&desk]);

        // As it connects: it serves no one from then on.
        connectors::machines::revoke_all(&central).unwrap();
        known(&laptop, &central, "Mac mini");
        sync(&laptop, &[&central, &desk]);
        for store in [&laptop, &central, &desk] {
            let mut names: Vec<String> = workspace::list(store).unwrap().into_iter().map(|one| one.name).collect();
            names.sort();
            let late = if changed { vec!["Home", "Late", "Moved", "New name"] } else { vec!["Home", "Moved", "New name"] };
            assert_eq!(names, late);
            assert_eq!(workspace::description(store, &renamed).unwrap(), "Said since");
            assert_eq!(on(store, &moved), HashSet::from([node(&laptop), node(&desk)]));
        }
        assert!(!is_on(&central, &moved));
    }
}
