use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crew_core::placement;
use crew_core::store::Store;
use crew_core::workspace;
use crew_protocol as proto;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message;

use super::super::registry::tests::{alone, ask, connect, home, named, status_of, three, until, workspaces, Three};
use super::super::tests::{address, WITHIN};
use crate::tests::{connect_authed, test_dir};
use crate::Handle;

fn folder(name: &str) -> PathBuf {
    let at = test_dir(&format!("bring-{:x}", rand::random::<u64>())).join(name);
    std::fs::create_dir_all(&at).unwrap();
    std::fs::canonicalize(at).unwrap()
}

/// A repository to clone, by its address.
fn repository(name: &str) -> String {
    let at = folder(name);
    for args in
        [&["init", "-q"][..], &["-c", "user.name=c", "-c", "user.email=c@t", "commit", "-q", "--allow-empty", "-m", "one"][..]]
    {
        assert!(std::process::Command::new("git").arg("-C").arg(&at).args(args).status().unwrap().success());
    }
    format!("file://{}", at.display())
}

/// An address that takes whoever calls and never says a word: a copy that doesn't end.
fn endless() -> (String, std::net::TcpListener) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    (format!("git://{}/acme/endless.git", listener.local_addr().unwrap()), listener)
}

/// A workspace put on every machine there is, also one that is off.
async fn make(on: &Handle, name: &str, urls: &[&str]) -> String {
    let all: Vec<String> = status_of(on).await.machines.into_iter().map(|machine| machine.node).collect();
    make_on(on, name, urls, &all).await
}

async fn make_on(on: &Handle, name: &str, urls: &[&str], machines: &[String]) -> String {
    let sources: Vec<Value> = urls.iter().map(|url| json!({ "url": url })).collect();
    let repos = ask(on, "central_sources", json!({ "repos": sources })).await.unwrap();
    let made = ask(on, "central_workspace_create", json!({ "name": name, "repos": repos, "machines": machines })).await.unwrap();
    made["id"].as_str().unwrap().to_string()
}

/// The repositories of a workspace on a machine, as (name, state), in order by name.
async fn repos(on: &Handle, id: &str) -> Vec<(String, String)> {
    let Some(found) = workspaces(on).await.into_iter().find(|w| w.id == id) else { return Vec::new() };
    let mut all: Vec<_> = found.repos.into_iter().map(|repo| (repo.name, repo.state)).collect();
    all.sort();
    all
}

fn are(wanted: &[(&str, &str)]) -> impl Fn(&Vec<(String, String)>) -> bool {
    let wanted: Vec<_> = wanted.iter().map(|(name, state)| (name.to_string(), state.to_string())).collect();
    move |found| *found == wanted
}

fn root(store: &Store, id: &str) -> PathBuf {
    PathBuf::from(workspace::get(store, id.to_string()).unwrap().unwrap().root)
}

fn key(store: &Store, id: &str, name: &str) -> String {
    placement::repos(store, id).unwrap().into_iter().find(|repo| repo.name == name).unwrap().key
}

fn listed(status: &proto::CentralStatus, id: &str) -> Vec<String> {
    let mut names: Vec<String> = status
        .workspaces
        .iter()
        .filter(|w| w.workspace_id == id)
        .flat_map(|w| w.repos.iter().map(|repo| repo.name.clone()))
        .collect();
    names.sort();
    names
}

async fn cut(t: &Three) {
    t.road.close();
    t.road.cut();
    until!("off", ask(&t.central, "central_nodes", json!({})).await.unwrap(), |nodes: &Value| nodes
        .as_array()
        .unwrap()
        .iter()
        .any(|node| node["online"] == false));
}

/// How many times a window hears `event` until it is quiet for a while.
async fn heard(window: &mut crate::tests::Ws, event: &str) -> usize {
    let mut count = 0;
    while let Ok(Some(Ok(message))) = tokio::time::timeout(Duration::from_millis(1500), window.next()).await {
        let Message::Text(text) = message else { continue };
        let value: Value = serde_json::from_str(text.as_ref()).unwrap();
        count += usize::from(value["event"] == event);
    }
    count
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workspace_put_on_every_machine_is_made_ready_there_and_each_window_sees_how_it_goes() {
    let t = three("br-new").await;
    let mut window = connect_authed(&t.b).await;
    let lost = format!("file://{}", folder("gone").join("nowhere").display());
    let id = make(&t.central, "Shop", &[&repository("shop"), &lost]).await;
    for on in t.all() {
        until!("ready by itself", repos(on, &id).await, are(&[("nowhere", "no-access"), ("shop", "ready")]));
    }
    // What came of it on one machine reaches the windows of another, in few words.
    let a = status_of(&t.a).await.node;
    let on_a = |status: &proto::CentralStatus| {
        let placed = status.placements.iter().find(|placed| placed.workspace_id == id && placed.node == a);
        placed.is_some_and(|placed| {
            let of = |name: &str| placed.repos.iter().find(|repo| repo.name == name);
            of("shop").is_some_and(|repo| repo.state == "ready")
                && of("nowhere").is_some_and(|repo| repo.state == "no-access" && repo.error.is_some())
        })
    };
    until!("how it went there", status_of(&t.b).await, on_a);
    let times = heard(&mut window, "central-registry").await;
    assert!((1..=20).contains(&times), "{times}");

    // The one that failed is not tried again by itself, and nothing goes on moving.
    ask(&t.central, "workspace_rename", json!({ "id": id, "name": "Store" })).await.unwrap();
    until!("renamed", named(&t.b, &id).await, |name: &Option<String>| name.as_deref() == Some("Store"));
    let times = heard(&mut window, "central-registry").await;
    assert!(times <= 3, "{times}");
    assert_eq!(repos(&t.b, &id).await[0].1, "no-access");
    // A window hears of a copy that ends on another machine with nothing else going on.
    ask(&t.a, "workspace_repo_retry", json!({ "id": id, "key": key(&t.a_store, &id, "nowhere") })).await.unwrap();
    let times = heard(&mut window, "central-registry").await;
    assert!((1..=4).contains(&times), "{times}");
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_was_off_catches_up_and_one_that_joins_waits() {
    let t = three("br-off").await;
    cut(&t).await;
    let id = make(&t.central, "Shop", &[&repository("shop")]).await;
    until!("ready", repos(&t.b, &id).await, are(&[("shop", "ready")]));
    assert_eq!(named(&t.a, &id).await, None);

    let (late, late_store) = alone("br-off-late").await;
    let its = ask(&late, "workspace_create_new", json!({ "name": "Garden", "repos": [{ "url": repository("garden") }] }));
    let its = its.await.unwrap()["id"].as_str().unwrap().to_string();
    until!("its own", repos(&late, &its).await, are(&[("garden", "ready")]));
    connect(&t.central, &late, &address(&t.central), "late").await;
    until!("in its list", named(&late, &id).await, |name: &Option<String>| name.is_some());

    t.road.reopen();
    until!("ready once back", repos(&t.a, &id).await, are(&[("shop", "ready")]));
    until!("what the other brought", named(&t.a, &its).await, |name: &Option<String>| name.is_some());
    tokio::time::sleep(Duration::from_millis(500)).await;
    for (store, waiting) in [(&late_store, &id), (&t.a_store, &its), (&t.b_store, &its)] {
        assert!(workspace::not_here_yet(store, waiting).unwrap(), "it waits until it is chosen");
    }
    ask(&late, "workspace_prepare", json!({ "id": id })).await.unwrap();
    until!("chosen", repos(&late, &id).await, are(&[("shop", "ready")]));
    late.shutdown();
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_repository_added_or_taken_out_on_one_machine_is_on_all() {
    let t = three("br-add").await;
    let shared = home(&t.central).await;
    let id = make(&t.central, "Shop", &[&repository("shop")]).await;
    for on in t.all() {
        until!("ready", repos(on, &id).await, are(&[("shop", "ready")]));
    }
    // From a machine that follows, and to Home as well.
    let api = repository("api");
    for workspace in [&id, &shared] {
        ask(&t.a, "workspace_repo_add", json!({ "id": workspace, "url": api })).await.unwrap();
    }
    let notes = folder("notes");
    std::fs::write(notes.join("a.md"), "mine").unwrap();
    ask(&t.a, "workspace_repo_add", json!({ "id": id, "path": notes })).await.unwrap();
    for on in [&t.central, &t.b] {
        until!("added", repos(on, &id).await, are(&[("api", "ready"), ("shop", "ready")]));
        until!("in Home", repos(on, &shared).await, are(&[("api", "ready")]));
        until!("the folder is known", listed(&status_of(on).await, &id), |names: &Vec<String>| names
            == &["api", "notes", "shop"]);
    }

    // Taken out with that machine off, from there and from here.
    let copy = root(&t.a_store, &id).join("shop");
    std::fs::write(copy.join("draft.md"), "mine").unwrap();
    cut(&t).await;
    let (api_key, notes_key) = (key(&t.a_store, &id, "api"), key(&t.a_store, &id, "notes"));
    ask(&t.a, "workspace_repo_remove", json!({ "id": id, "key": api_key })).await.unwrap();
    assert_eq!(listed(&status_of(&t.a).await, &id), ["notes", "shop"], "there at once");
    ask(&t.b, "workspace_repo_remove", json!({ "id": id, "key": key(&t.b_store, &id, "shop") })).await.unwrap();
    // One only that machine has, from one that doesn't.
    ask(&t.b, "workspace_repo_remove", json!({ "id": id, "key": notes_key })).await.unwrap();
    until!("here", repos(&t.central, &id).await, are(&[("api", "ready")]));
    t.road.reopen();
    for on in t.all() {
        until!("out of all", repos(on, &id).await, are(&[]));
        until!("out of the list", listed(&status_of(on).await, &id), |names: &Vec<String>| names.is_empty());
    }
    assert_eq!(std::fs::read_to_string(copy.join("draft.md")).unwrap(), "mine");
    assert_eq!(std::fs::read_to_string(notes.join("a.md")).unwrap(), "mine");
    assert!(std::fs::symlink_metadata(root(&t.a_store, &id).join("notes")).is_err());
    assert_eq!(repos(&t.b, &shared).await.len(), 1, "Home keeps its own");

    // The person adds it again.
    ask(&t.b, "workspace_repo_add", json!({ "id": id, "url": api })).await.unwrap();
    for on in t.all() {
        until!("back", repos(on, &id).await, are(&[("api", "ready")]));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn one_copy_at_a_time_and_one_taken_out_is_stopped() {
    let t = three("br-slow").await;
    let (slow, _calls) = endless();
    let id = make(&t.central, "Shop", &[&slow, &repository("shop")]).await;
    for on in t.all() {
        until!("waits its turn", repos(on, &id).await, are(&[("endless", "cloning"), ("shop", "cloning")]));
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(repos(&t.b, &id).await[1].1, "cloning", "not while the other one is");
    let dest = root(&t.a_store, &id).join("endless");
    let under_way = |dest: &Path| {
        let out = std::process::Command::new("ps").args(["-axo", "command"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .any(|line| line.contains("clone") && line.ends_with(&*dest.to_string_lossy()))
    };
    until!("git at work", under_way(&dest), |there: &bool| *there);
    ask(&t.b, "workspace_repo_remove", json!({ "id": id, "key": key(&t.b_store, &id, "endless") })).await.unwrap();
    for on in t.all() {
        until!("the rest", repos(on, &id).await, are(&[("shop", "ready")]));
    }
    until!("stopped", under_way(&dest), |there: &bool| !there);
    until!("nothing left of it", dest.exists(), |there: &bool| !there);

    // And a workspace deleted while it is being made ready goes everywhere too, without holding what comes next.
    let gone = make(&t.central, "Old", &[&slow]).await;
    until!("under way", repos(&t.a, &gone).await, are(&[("endless", "cloning")]));
    let dest = root(&t.a_store, &gone).join("endless");
    until!("git at work", under_way(&dest), |there: &bool| *there);
    ask(&t.central, "workspace_delete", json!({ "id": gone })).await.unwrap();
    until!("deleted", named(&t.a, &gone).await, |name: &Option<String>| name.is_none());
    until!("stopped", under_way(&dest), |there: &bool| !there);
    let next = make(&t.central, "Next", &[&repository("site")]).await;
    for on in t.all() {
        until!("the next one", repos(on, &next).await, are(&[("site", "ready")]));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workspace_is_only_on_the_machines_it_was_put_on() {
    let t = three("br-put").await;
    let (a, b) = (status_of(&t.a).await.node, status_of(&t.b).await.node);
    let id = make_on(&t.central, "Shop", &[&repository("shop")], &[a.clone()]).await;
    until!("ready there", repos(&t.a, &id).await, are(&[("shop", "ready")]));
    until!("in the list", named(&t.b, &id).await, |name: &Option<String>| name.is_some());
    for store in [&t.central_store, &t.b_store] {
        assert!(workspace::not_here_yet(store, &id).unwrap());
    }

    // Added while that machine is off, with a copy that never ends, and taken off again half way.
    let set = |node: &str, on: bool| json!({ "workspaceId": id, "node": node, "on": on });
    let (slow, _held) = endless();
    ask(&t.a, "workspace_repo_add", json!({ "id": id, "url": slow })).await.unwrap();
    ask(&t.central, "workspace_machine_set", set(&b, true)).await.unwrap();
    until!("under way", repos(&t.b, &id).await, |all: &Vec<(String, String)>| {
        all.contains(&("endless".into(), "cloning".into()))
    });
    let folder = root(&t.b_store, &id);
    ask(&t.central, "workspace_machine_set", set(&b, false)).await.unwrap();
    until!("off it", workspace::not_here_yet(&t.b_store, &id).unwrap(), |off: &bool| *off);
    until!("its copy stopped", repos(&t.b, &id).await, |all: &Vec<(String, String)>| {
        all.iter().all(|(_, state)| state != "cloning")
    });
    assert!(folder.join("shop/.git").exists(), "what it had stays");
    until!("known to all", status_of(&t.a).await, |status: &proto::CentralStatus| {
        let on = |node: &str| status.placements.iter().any(|placed| placed.workspace_id == id && placed.node == node);
        on(&a) && !on(&b)
    });

    let last = ask(&t.central, "workspace_machine_set", set(&a, false)).await.unwrap_err();
    assert!(last.contains("at least one machine"), "{last}");
    // From that machine's own window, and it is the same folder again.
    ask(&t.b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    until!("back", repos(&t.b, &id).await, |all: &Vec<(String, String)>| all.contains(&("shop".into(), "ready".into())));
    assert_eq!(root(&t.b_store, &id), folder);
    until!("known to all again", status_of(&t.a).await, |status: &proto::CentralStatus| {
        status.words.iter().any(|word| word.workspace_id == id && word.node == b && word.on)
    });
    t.shutdown();
}
