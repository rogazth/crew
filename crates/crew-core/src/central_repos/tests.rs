use std::path::PathBuf;

use super::*;
use crate::central_registry::tests::{known, pull, say, store, temp};
use crate::central_registry::{places, refresh, stop_following, take_over};
use crate::workspace;

const SHOP: &str = "https://example.invalid/acme/shop.git";
const SHOP_KEY: &str = "example.invalid/acme/shop";
const API: &str = "https://example.invalid/acme/api.git";
const API_KEY: &str = "example.invalid/acme/api";

fn node(store: &Store) -> String {
    store.with(placement::node_id).unwrap()
}

/// Every machine `store` knows of, itself included.
fn everywhere(store: &Store) -> Vec<String> {
    store.with(|conn| Ok(list::nodes(conn)?.into_iter().chain([placement::node_id(conn)?]).collect())).unwrap()
}

/// A workspace put on every machine.
fn create(store: &Store, name: &str, repos: &[EntryRepo]) -> Result<workspace::Workspace, String> {
    list::create(store, name, repos, &everywhere(store))
}

/// Central and a machine that follows its list.
fn two() -> (Store, Store) {
    let (central, laptop) = (store(), store());
    known(&central, &laptop, "Laptop");
    pull(&laptop, &central);
    pull(&laptop, &central);
    (central, laptop)
}

fn url(url: &str, key: &str) -> EntryRepo {
    EntryRepo { key: key.into(), url: Some(url.into()), name: key.rsplit('/').next().unwrap().into(), ..EntryRepo::default() }
}

/// Does all that waits on this machine, as the daemon would, but the copies themselves.
fn get(store: &Store) -> Vec<String> {
    let mut all = Vec::new();
    while let Some(waiting) = next_to_bring(store).unwrap() {
        all.extend(bring(store, &waiting).unwrap());
        brought(store, &waiting).unwrap();
    }
    copied_all(store);
    all
}

fn copied_all(store: &Store) {
    store.with(|conn| conn.execute("UPDATE placement_repos SET state = 'ready' WHERE state = 'cloning'", [])).unwrap();
}

/// A person adds a repository here.
fn add(store: &Store, workspace: &str, url: &str) {
    super::add(store, workspace, || placement::add_clone(store, workspace, url)).unwrap();
    copied_all(store);
}

fn link(store: &Store, workspace: &str, folder: &str) -> (PathBuf, String) {
    let at = temp("repos-link").join(folder);
    std::fs::create_dir_all(&at).unwrap();
    std::fs::write(at.join("a.md"), "mine").unwrap();
    let repo = super::add(store, workspace, || placement::link(store, workspace, &at.to_string_lossy())).unwrap();
    (at, repo.key)
}

fn here(store: &Store, workspace: &str) -> Vec<String> {
    let mut all: Vec<String> = placement::repos(store, workspace).unwrap().into_iter().map(|repo| repo.key).collect();
    all.sort();
    all
}

fn listed(store: &Store, workspace: &str) -> Vec<String> {
    let all = store.with(|conn| list::repos_in(conn, Some(workspace))).unwrap();
    let mut all: Vec<String> = all.into_iter().map(|repo| repo.key).collect();
    all.sort();
    all
}

fn sync(central: &Store, machines: &[&Store]) {
    for _ in 0..2 {
        refresh(central).unwrap();
        for machine in machines {
            pull(machine, central);
        }
    }
}

/// A workspace every machine here has its folder of, with these in it.
fn shared(central: &Store, machines: &[&Store], repos: &[EntryRepo]) -> String {
    let id = create(central, "Shop", repos).unwrap().id;
    get(central);
    sync(central, machines);
    machines.iter().for_each(|machine| drop(get(machine)));
    sync(central, machines);
    id
}

#[test]
fn a_workspace_put_on_two_machines_comes_to_them_and_to_no_other() {
    let (central, laptop) = two();
    let made = create(&central, "Shop", &[url(SHOP, SHOP_KEY), url(API, API_KEY)]).unwrap();
    refresh(&central).unwrap();
    pull(&laptop, &central);

    // One that joins now finds it there, and waits; what it brings waits as well, on every machine.
    let late = store();
    known(&central, &late, "Late");
    let its = workspace::create(&late, "Garden".into(), temp("repos-garden").to_string_lossy().into()).unwrap().id;
    let home = workspace::home(&late).unwrap().id;
    placement::add_clone(&late, &home, "https://example.invalid/ana/dotfiles.git").unwrap();
    copied_all(&late);
    pull(&late, &central);
    sync(&central, &[&laptop, &late]);
    assert_eq!(next_to_bring(&late).unwrap(), None);
    assert!(workspace::not_here_yet(&late, &made.id).unwrap());

    for on in [&central, &laptop] {
        let mut keys = get(on);
        keys.sort();
        assert_eq!(keys, [API_KEY, SHOP_KEY], "all of it, and nothing of what the other brought");
        assert!(!workspace::not_here_yet(on, &made.id).unwrap());
        assert!(workspace::not_here_yet(on, &its).unwrap());
        assert_eq!(get(on), Vec::<String>::new(), "once");
    }
    // Chosen there, it is made ready like anywhere.
    let mut keys = list::prepare_missing(&late, &made.id, None).unwrap();
    keys.sort();
    assert_eq!(keys, [API_KEY, SHOP_KEY]);
}

#[test]
fn what_waits_outlives_a_restart_and_central_moving() {
    let central = store();
    let path = temp("repos-restart").join("crew.sqlite3");
    let away = store();
    let id = {
        let laptop = Store::open(path.clone()).unwrap();
        known(&central, &laptop, "Laptop");
        known(&central, &away, "Away");
        sync(&central, &[&laptop, &away]);
        let id = create(&central, "Shop", &[url(SHOP, SHOP_KEY)]).unwrap().id;
        refresh(&central).unwrap();
        pull(&laptop, &central);
        id
    };
    let laptop = Store::open(path.clone()).unwrap();
    let all = next_to_bring(&laptop).unwrap().unwrap();
    assert_eq!((&all.workspace, all.key.as_str()), (&id, ALL));

    // Stopped half way: its row says it was cut short, and it goes on; one that failed doesn't.
    assert_eq!(bring(&laptop, &all).unwrap(), [SHOP_KEY]);
    drop(laptop);
    let laptop = Store::open(path).unwrap();
    placement::settle_interrupted(&laptop).unwrap();
    assert_eq!(bring(&laptop, &all).unwrap(), [SHOP_KEY]);
    laptop.with(|conn| conn.execute("UPDATE placement_repos SET state = 'no-access', error = 'denied'", [])).unwrap();
    assert_eq!(bring(&laptop, &all).unwrap(), Vec::<String>::new());

    // The laptop keeps the list from now on: the machine that was off since before learns it there.
    take_over(&laptop).unwrap();
    known(&laptop, &away, "Away");
    pull(&away, &laptop);
    assert_eq!(get(&away), [SHOP_KEY]);
}

#[test]
fn one_added_anywhere_reaches_the_folders_there_are() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    let desk = store();
    known(&central, &desk, "Desk");
    sync(&central, &[&desk]);

    add(&laptop, &id, API);
    let (_, notes) = link(&laptop, &id, "notes");
    sync(&central, &[&laptop, &desk]);
    assert_eq!(listed(&desk, &id).len(), 3);
    assert_eq!(get(&central), [API_KEY], "the folder with no address stays where it is");
    assert_eq!(get(&laptop), Vec::<String>::new());
    assert_eq!(next_to_bring(&desk).unwrap(), None, "it has no folder there");
    assert_eq!(here(&central, &id), [API_KEY, SHOP_KEY]);
    assert!(here(&laptop, &id).contains(&notes));

    // And one a machine lacks from before is not fetched by itself, but is when asked for.
    central.with(|conn| conn.execute("DELETE FROM placement_repos WHERE key = ?1", [SHOP_KEY])).unwrap();
    sync(&central, &[&laptop, &desk]);
    assert_eq!(get(&central), Vec::<String>::new());
    assert_eq!(list::prepare(&central, &id).unwrap(), Vec::<String>::new(), "nor by a session that starts");
    assert_eq!(list::prepare_missing(&central, &id, None).unwrap(), [SHOP_KEY]);
}

#[test]
fn one_taken_out_goes_from_every_machine_and_its_files_stay() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY), url(API, API_KEY)]);
    let copy = PathBuf::from(&placement::repos(&central, &id).unwrap().iter().find(|repo| repo.key == SHOP_KEY).unwrap().path);
    std::fs::create_dir_all(&copy).unwrap();
    std::fs::write(copy.join("draft.md"), "mine").unwrap();

    remove(&laptop, &id, SHOP_KEY).unwrap();
    assert_eq!(listed(&laptop, &id), [API_KEY], "here at once");
    // Central is off: its word waits, and what it still says meanwhile changes nothing here.
    assert_eq!(unsaid(&laptop).unwrap().len(), 1);
    sync(&central, &[&laptop]);
    assert_eq!(unsaid(&laptop).unwrap(), []);
    for on in [&central, &laptop] {
        assert_eq!((here(on, &id), listed(on, &id)), (vec![API_KEY.to_string()], vec![API_KEY.to_string()]));
        assert_eq!(next_to_bring(on).unwrap(), None);
    }
    assert_eq!(std::fs::read_to_string(copy.join("draft.md")).unwrap(), "mine");
    assert_eq!(remove(&laptop, &id, SHOP_KEY).unwrap_err(), "Repository not found");
}

#[test]
fn a_late_word_brings_nothing_back_and_the_person_does() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY), url(API, API_KEY)]);
    remove(&central, &id, SHOP_KEY).unwrap();
    refresh(&central).unwrap();
    // It was off, and says what it has with something new in it.
    laptop.with(|conn| conn.execute("UPDATE placement_repos SET error = 'x' WHERE key = ?1", [API_KEY])).unwrap();
    say(&laptop, &central, &node(&laptop));
    assert_eq!(listed(&central, &id), [API_KEY]);
    // Nor does one that never said it had it.
    central.with(|conn| conn.execute("DELETE FROM central_placements", [])).unwrap();
    say(&laptop, &central, &node(&laptop));
    assert_eq!(listed(&central, &id), [API_KEY]);
    sync(&central, &[&laptop]);
    assert_eq!(here(&laptop, &id), [API_KEY]);

    // Added again, on the other one and with a clock that runs behind.
    central.with(|conn| conn.execute("UPDATE central_repos_gone SET at = at + 3600000", [])).unwrap();
    list::refresh(&central).unwrap();
    central.with(list::bump).unwrap();
    pull(&laptop, &central);
    add(&laptop, &id, SHOP);
    sync(&central, &[&laptop]);
    assert_eq!(get(&central), [SHOP_KEY]);
    for on in [&central, &laptop] {
        assert_eq!((here(on, &id).len(), listed(on, &id).len()), (2, 2));
        assert_eq!(on.with(|conn| gone_in(conn, None)).unwrap(), []);
    }
}

#[test]
fn of_two_words_said_apart_the_later_one_stands() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    // Taken out on the laptop with Central off, and told twice: the answer was lost.
    remove(&laptop, &id, SHOP_KEY).unwrap();
    let said = unsaid(&laptop).unwrap();
    hear(&central, &said).unwrap();
    let_go(&central).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(3));
    add(&central, &id, SHOP);
    hear(&central, &said).unwrap();
    assert_eq!(listed(&central, &id), [SHOP_KEY], "added since");
    sync(&central, &[&laptop]);
    assert_eq!(get(&laptop), [SHOP_KEY], "and it comes back here");
}

#[test]
fn a_folder_only_another_machine_has_is_taken_out_from_here() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[]);
    let (folder, key) = link(&laptop, &id, "notes");
    let root = workspace::get(&laptop, id.clone()).unwrap().unwrap().root;
    sync(&central, &[&laptop]);
    assert_eq!(listed(&central, &id), [key.clone()]);
    remove(&central, &id, &key).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!((here(&laptop, &id).len(), listed(&laptop, &id).len()), (0, 0));
    assert!(std::fs::symlink_metadata(PathBuf::from(root).join("notes")).is_err(), "its link goes");
    assert_eq!(std::fs::read_to_string(folder.join("a.md")).unwrap(), "mine", "and nothing in it does");
}

/// A folder is listed by the machine that will have it before it has a key of its own.
#[test]
fn a_folder_goes_also_by_where_it_is() {
    let (central, laptop) = two();
    let folder = temp("repos-early");
    let early = EntryRepo {
        key: "folder:early".into(),
        name: "notes".into(),
        local_only: Some(node(&laptop)),
        folder_node: Some(node(&laptop)),
        folder_path: Some(folder.to_string_lossy().into()),
        ..EntryRepo::default()
    };
    let id = create(&central, "Notes", &[early]).unwrap().id;
    refresh(&central).unwrap();
    pull(&laptop, &central);
    get(&laptop);
    let own = here(&laptop, &id).remove(0);
    assert_ne!(own, "folder:early");
    // Central has not heard its key, and takes it out as it knows it.
    remove(&central, &id, "folder:early").unwrap();
    sync(&central, &[&laptop]);
    assert_eq!((here(&laptop, &id), listed(&central, &id)), (vec![], vec![]));
}

/// A fork is known by what it comes from too, and either may be there for itself.
#[test]
fn one_known_by_another_address_goes_with_it_unless_that_one_stays() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    let fork = "example.invalid/ana/shop";
    laptop
        .with(|conn| {
            conn.execute("UPDATE placement_repos SET key = ?1, also = ?2", params![fork, format!("[\"{SHOP_KEY}\"]")])?;
            conn.execute("DELETE FROM central_placements", [])
        })
        .unwrap();
    let both = |also_listed: bool| {
        let entry = EntryRepo { workspace_id: id.clone(), ..url("https://example.invalid/ana/shop.git", fork) };
        central
            .with(|conn| {
                conn.execute("DELETE FROM central_repos WHERE key = ?1", [fork])?;
                if also_listed {
                    list::add_repo(conn, &entry)?;
                }
                list::bump(conn)
            })
            .unwrap();
        pull(&laptop, &central);
    };
    both(true);
    remove(&central, &id, SHOP_KEY).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!(here(&laptop, &id), [fork], "the fork is there for itself");
    remove(&laptop, &id, SHOP_KEY).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!((here(&laptop, &id), listed(&central, &id)), (vec![], vec![]));
}

#[test]
fn joining_two_leaves_what_either_has_and_brings_nothing_by_itself() {
    let (central, laptop) = two();
    let one = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY), url(API, API_KEY)]);
    let other = create(&central, "Store", &[url(SHOP, SHOP_KEY)]).unwrap().id;
    laptop.with(|conn| conn.execute("DELETE FROM central_to_bring", [])).unwrap();
    get(&central);
    add(&central, &other, "https://example.invalid/acme/site.git");
    remove(&central, &one, SHOP_KEY).unwrap();
    remove(&central, &other, SHOP_KEY).unwrap();
    add(&central, &other, SHOP);
    sync(&central, &[&laptop]);
    let join = central_join::Join {
        from: other.clone(),
        into: one.clone(),
        name: "Shop".into(),
        description: String::new(),
        icon_of_from: false,
        leave_out: vec![],
    };
    central_join::join(&central, &join).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!(listed(&laptop, &one), [API_KEY, SHOP_KEY, "example.invalid/acme/site"]);
    assert_eq!(central.with(|conn| gone_in(conn, None)).unwrap(), []);
    assert_eq!(here(&laptop, &one), [API_KEY]);
    assert_eq!(get(&laptop), Vec::<String>::new());
    // One added to what was the other is one of this.
    let site = placement::repos(&central, &one).unwrap().into_iter().find(|repo| repo.key == API_KEY).unwrap();
    let mut late = change_of(other, &node(&laptop), &site, true);
    late.at = now_millis() + 1;
    hear(&central, &[late]).unwrap();
    assert!(!listed(&central, &one).contains(&API_KEY.to_string()));
}

#[test]
fn home_works_like_any_other() {
    let (central, laptop) = two();
    let (there, own) = (workspace::home(&central).unwrap().id, workspace::home(&laptop).unwrap().id);
    assert_ne!(there, own);
    add(&laptop, &own, SHOP);
    sync(&central, &[&laptop]);
    assert_eq!(get(&central), [SHOP_KEY]);
    sync(&central, &[&laptop]);
    remove(&central, &there, SHOP_KEY).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!((here(&laptop, &own).len(), here(&central, &there).len()), (0, 0));
    // One that joins with it brings it again.
    let late = store();
    known(&central, &late, "Late");
    let its = workspace::home(&late).unwrap().id;
    placement::add_clone(&late, &its, SHOP).unwrap();
    copied_all(&late);
    pull(&late, &central);
    sync(&central, &[&laptop, &late]);
    assert_eq!((here(&late, &its), listed(&central, &there)), (vec![SHOP_KEY.to_string()], vec![SHOP_KEY.to_string()]));
}

#[test]
fn a_machine_on_its_own_only_takes_it_out_there() {
    let only = store();
    let home = workspace::home(&only).unwrap().id;
    add(&only, &home, SHOP);
    remove(&only, &home, SHOP_KEY).unwrap();
    assert_eq!((unsaid(&only).unwrap(), here(&only, &home)), (vec![], vec![]));

    // And one that left has nothing of the others' to say or to let go of.
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    remove(&laptop, &id, SHOP_KEY).unwrap();
    stop_following(&laptop).unwrap();
    assert_eq!(unsaid(&laptop).unwrap(), []);
    add(&laptop, &id, SHOP);
    assert_eq!(let_go(&laptop).unwrap(), Vec::<String>::new());
    assert_eq!(listed(&central, &id), [SHOP_KEY]);
}

#[test]
fn agents_are_told_names_and_only_the_list_changes_them() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    link(&laptop, &id, "notes");
    let (own, _) = link(&central, &id, "designs");
    sync(&central, &[&laptop]);
    let told = |store: &Store| store.with(|conn| told(conn, &id)).unwrap();
    let names = |all: &[&str]| all.iter().map(|name| name.to_string()).collect::<Vec<_>>();
    assert_eq!(told(&laptop), Told { here: names(&["shop", "notes"]), elsewhere: names(&["designs"]) });
    assert_eq!(told(&central), Told { here: names(&["shop", "designs"]), elsewhere: names(&["notes"]) });
    // Copying, failing or gone from the disk is not a change to tell.
    let before = told(&laptop);
    for state in ["cloning", "no-access", "missing"] {
        laptop.with(|conn| conn.execute("UPDATE placement_repos SET state = ?1", [state])).unwrap();
        assert_eq!(told(&laptop), before);
    }
    // One that holds the workspace's folder has no name there.
    central
        .with(|conn| conn.execute("UPDATE placement_repos SET state = 'overlap', error = 'holds' WHERE name = 'designs'", []))
        .unwrap();
    assert_eq!(told(&central).here, ["shop".to_string(), own.to_string_lossy().into_owned()]);
    assert_eq!(places(&laptop).unwrap().1.len(), 2);
}

/// Runs as a `git clone` into `dest` that takes seconds to be stopped.
fn stubborn(dest: &str) -> std::process::Child {
    let git = temp("repos-stubborn").join("git");
    std::fs::write(&git, "#!/bin/sh\ntrap '' TERM\nwhile :; do sleep 1; done\n").unwrap();
    std::fs::set_permissions(&git, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let child = std::process::Command::new(&git).args(["clone", "https://example.invalid/x.git", dest]).spawn().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    child
}

fn path_of(store: &Store, workspace: &str, key: &str) -> String {
    placement::repos(store, workspace).unwrap().into_iter().find(|repo| repo.key == key).unwrap().path
}

#[test]
fn the_one_that_kept_the_list_comes_back_as_any_that_was_off() {
    let (old, new) = two();
    let id = shared(&old, &[&new], &[url(SHOP, SHOP_KEY)]);
    take_over(&new).unwrap();
    known(&new, &old, "Old");
    remove(&new, &id, SHOP_KEY).unwrap();
    add(&new, &id, API);
    let made = create(&new, "Garden", &[url(SHOP, SHOP_KEY)]).unwrap().id;
    refresh(&new).unwrap();

    pull(&old, &new);
    assert_eq!((listed(&new, &id), here(&old, &id)), (vec![API_KEY.to_string()], vec![]), "it brings nothing back");
    assert_eq!(get(&old), [SHOP_KEY, API_KEY], "and gets what was made and added meanwhile");
    assert!(!workspace::not_here_yet(&old, &made).unwrap());
}

#[test]
fn what_it_changed_while_it_kept_the_list_is_heard_by_the_next_one() {
    let (old, new) = two();
    let id = shared(&old, &[&new], &[url(SHOP, SHOP_KEY)]);
    remove(&old, &id, SHOP_KEY).unwrap();
    add(&old, &id, API);
    take_over(&new).unwrap();
    known(&new, &old, "Old");
    refresh(&new).unwrap();
    pull(&old, &new);
    sync(&new, &[&old]);
    assert_eq!((listed(&new, &id), listed(&old, &id)), (vec![API_KEY.to_string()], vec![API_KEY.to_string()]));
    assert_eq!((here(&new, &id), get(&new)), (vec![], vec![API_KEY.to_string()]));
    assert_eq!(here(&old, &id), [API_KEY]);
}

/// A machine may say what it has between the row being made and the person's word about it.
#[test]
fn one_heard_of_before_the_word_that_added_it_is_fetched_all_the_same() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[]);
    let repo = placement::add_clone(&laptop, &id, API).unwrap();
    copied_all(&laptop);
    sync(&central, &[&laptop]);
    assert_eq!((listed(&central, &id), get(&central)), (vec![API_KEY.to_string()], vec![]));
    added(&laptop, &id, &repo).unwrap();
    sync(&central, &[&laptop]);
    assert_eq!(get(&central), [API_KEY]);
}

#[test]
fn one_added_again_while_another_is_let_go_of_stays() {
    let central = store();
    let id = create(&central, "Shop", &[url(SHOP, SHOP_KEY), url(API, API_KEY)]).unwrap().id;
    bring(&central, &next_to_bring(&central).unwrap().unwrap()).unwrap();
    let mut git = stubborn(&path_of(&central, &id, SHOP_KEY));
    let entries = central.with(|conn| list::repos_in(conn, Some(&id))).unwrap();
    let out = |entry: &EntryRepo| RepoChange {
        id: String::new(),
        repo: entry.clone(),
        also: vec![],
        removed: true,
        found: false,
        at: now_millis(),
    };
    central.with(|conn| entries.iter().try_for_each(|entry| apply(conn, &out(entry)).map(drop))).unwrap();
    std::thread::scope(|scope| {
        let letting = scope.spawn(|| let_go(&central).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(1000));
        // Central's list arrives, with it in again.
        let again =
            RepoChange { removed: false, at: now_millis() + 1, ..out(entries.iter().find(|e| e.key == API_KEY).unwrap()) };
        central.with(|conn| apply(conn, &again)).unwrap();
        assert!(!letting.is_finished(), "still stopping the first one");
        assert_eq!(letting.join().unwrap(), [id.clone()]);
    });
    assert_eq!(here(&central, &id), [API_KEY]);
    git.wait().unwrap();
}

#[test]
fn what_is_found_on_joining_comes_back_to_the_list_and_to_no_machine_by_itself() {
    let (central, laptop) = two();
    let (there, own) = (workspace::home(&central).unwrap().id, workspace::home(&laptop).unwrap().id);
    add(&laptop, &own, SHOP);
    sync(&central, &[&laptop]);
    get(&central);
    remove(&central, &there, SHOP_KEY).unwrap();
    sync(&central, &[&laptop]);
    let late = store();
    known(&central, &late, "Late");
    placement::add_clone(&late, &workspace::home(&late).unwrap().id, SHOP).unwrap();
    copied_all(&late);
    pull(&late, &central);
    sync(&central, &[&laptop, &late]);
    assert_eq!((listed(&central, &there), listed(&laptop, &there)), (vec![SHOP_KEY.to_string()], vec![SHOP_KEY.to_string()]));
    assert_eq!((next_to_bring(&central).unwrap().is_none(), next_to_bring(&laptop).unwrap().is_none()), (true, true));
}

#[test]
fn a_removal_is_written_before_git_is_waited_for() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[]);
    let repo = placement::add_clone(&laptop, &id, SHOP).unwrap();
    added(&laptop, &id, &repo).unwrap();
    sync(&central, &[&laptop]);
    let mut git = stubborn(&repo.path);
    std::thread::scope(|scope| {
        let removing = scope.spawn(|| remove(&laptop, &id, SHOP_KEY));
        // Another test may be taking one out of its own.
        while unsaid(&laptop).unwrap().is_empty() && !removing.is_finished() {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(!removing.is_finished(), "still stopping it: a restart now loses nothing");
        removing.join().unwrap().unwrap();
    });
    git.wait().unwrap();
}

#[test]
fn a_machine_that_left_keeps_out_what_it_takes_out_and_is_told_of_no_other() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[url(SHOP, SHOP_KEY)]);
    link(&central, &id, "designs");
    sync(&central, &[&laptop]);
    assert_eq!(laptop.with(|conn| told(conn, &id)).unwrap().elsewhere, ["designs"]);
    stop_following(&laptop).unwrap();
    assert_eq!(laptop.with(|conn| told(conn, &id)).unwrap(), Told { here: vec!["shop".into()], elsewhere: vec![] });
    remove(&laptop, &id, SHOP_KEY).unwrap();
    assert_eq!(list::prepare_missing(&laptop, &id, None).unwrap(), Vec::<String>::new());
    assert_eq!(here(&laptop, &id), Vec::<String>::new());
}

#[test]
fn one_added_again_while_it_is_being_fetched_is_fetched_again() {
    let (central, laptop) = two();
    let id = shared(&central, &[&laptop], &[]);
    add(&laptop, &id, API);
    sync(&central, &[&laptop]);
    let first = next_to_bring(&central).unwrap().unwrap();
    assert_eq!(bring(&central, &first).unwrap(), [API_KEY]);
    remove(&central, &id, API_KEY).unwrap();
    sync(&central, &[&laptop]);
    add(&laptop, &id, API);
    sync(&central, &[&laptop]);
    brought(&central, &first).unwrap();
    assert_eq!(get(&central), [API_KEY]);
}

#[test]
fn one_being_added_again_is_not_let_go_of_before_its_word_is_written() {
    let central = store();
    let id = create(&central, "Shop", &[url(SHOP, SHOP_KEY)]).unwrap().id;
    get(&central);
    remove(&central, &id, SHOP_KEY).unwrap();
    std::thread::scope(|scope| {
        let mut letting = None;
        super::add(&central, &id, || {
            let repo = placement::add_clone(&central, &id, SHOP)?;
            letting = Some(scope.spawn(|| let_go(&central).unwrap()));
            std::thread::sleep(std::time::Duration::from_millis(300));
            Ok(repo)
        })
        .unwrap();
        assert_eq!(letting.unwrap().join().unwrap(), Vec::<String>::new());
    });
    assert_eq!((here(&central, &id), listed(&central, &id)), (vec![SHOP_KEY.to_string()], vec![SHOP_KEY.to_string()]));
}
