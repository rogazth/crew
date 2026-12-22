use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crew_protocol::NodeStatus;
use serde_json::{json, Value};

use super::super::tests::{address, daemon, mint, WITHIN};
use crate::tests::{connect_authed, rpc, test_dir, Road};
use crate::Handle;

async fn ask(on: &Handle, method: &str, params: Value) -> Result<Value, String> {
    let mut window = connect_authed(on).await;
    let response = rpc(&mut window, 1, method, params).await;
    match response.error {
        Some(error) => Err(error),
        None => Ok(response.result.unwrap_or_default()),
    }
}

async fn workspace(on: &Handle, id: &str) -> Option<Value> {
    let all = ask(on, "workspace_list", json!({})).await.unwrap();
    all.as_array().unwrap().iter().find(|w| w["id"] == id).cloned()
}

/// Waits until `ready` takes what `read` gives, asked again each time.
async fn until(on: &Handle, id: &str, what: &str, ready: impl Fn(&Value) -> bool) -> Value {
    let began = Instant::now();
    loop {
        let found = workspace(on, id).await;
        if let Some(found) = found.clone().filter(|found| ready(found)) {
            return found;
        }
        assert!(began.elapsed() < WITHIN, "{what}: {found:?}");
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

/// Central and a machine that follows its list, through a road that can be cut.
async fn two(name: &str) -> (Handle, Handle, Road) {
    let (central, _) = daemon(&format!("{name}-central"));
    let (b, _) = daemon(&format!("{name}-b"));
    let road = Road::to(address(&central)).await;
    let minted = mint(&mut connect_authed(&central).await, "b").await;
    let join = json!({ "address": road.addr, "token": minted.token, "vaultName": "central" });
    ask(&b, "vault_join", join).await.unwrap();
    let began = Instant::now();
    while ask(&b, "central_status", json!({})).await.unwrap()["central"].is_null() {
        assert!(began.elapsed() < WITHIN, "follows");
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    (central, b, road)
}

fn folder(name: &str) -> PathBuf {
    let at = test_dir(&format!("{name}-src-{:x}", rand::random::<u32>())).join(name);
    std::fs::create_dir_all(&at).unwrap();
    at
}

fn repository(at: &Path) {
    std::fs::create_dir_all(at).unwrap();
    for args in
        [&["init", "-q"][..], &["-c", "user.name=c", "-c", "user.email=c@t", "commit", "-q", "--allow-empty", "-m", "one"][..]]
    {
        assert!(std::process::Command::new("git").arg("-C").arg(at).args(args).status().unwrap().success());
    }
}

fn state_of<'a>(w: &'a Value, name: &str) -> &'a str {
    w["repos"].as_array().unwrap().iter().find(|repo| repo["name"] == name).and_then(|r| r["state"].as_str()).unwrap_or("")
}

#[tokio::test(flavor = "multi_thread")]
async fn it_is_made_ready_here_and_asked_again_only_retries_what_failed() {
    let (central, b, _road) = two("pr").await;
    let (shop, api) = (folder("shop"), folder("api"));
    repository(&shop);
    let repos = [&shop, &api].map(|at| format!("file://{}", at.display()));
    let sources = ask(&b, "central_sources", json!({ "repos": [{ "url": repos[0] }, { "url": repos[1] }] })).await.unwrap();
    let made = ask(&central, "central_workspace_create", json!({ "name": "Shop", "repos": sources })).await.unwrap();
    let id = made["id"].as_str().unwrap().to_string();
    until(&b, &id, "in the list", |_| true).await;

    // `api` is not there to be cloned yet: the workspace is ready but for it.
    let first = ask(&b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    assert!(!first["path"].as_str().unwrap().is_empty());
    let here =
        until(&b, &id, "one in, one failed", |w| state_of(w, "shop") == "ready" && state_of(w, "api") == "no-access").await;
    let root = PathBuf::from(here["root"].as_str().unwrap());
    assert!(root.join("repos/shop/.git").exists());

    repository(&api);
    ask(&b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    let again = until(&b, &id, "both in", |w| state_of(w, "shop") == "ready" && state_of(w, "api") == "ready").await;
    assert_eq!(again["repos"].as_array().unwrap().len(), 2, "nothing was added twice");
    assert_eq!(again["root"], here["root"]);
    b.shutdown();
    central.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn it_is_made_ready_from_this_machine_s_copy_while_central_is_off() {
    let (central, b, road) = two("pr-off").await;
    let made = ask(&central, "central_workspace_create", json!({ "name": "Notes", "repos": [] })).await.unwrap();
    let id = made["id"].as_str().unwrap().to_string();
    until(&b, &id, "in the list", |_| true).await;
    road.close();
    road.cut();
    let began = Instant::now();
    loop {
        let nodes: Vec<NodeStatus> = serde_json::from_value(ask(&central, "central_nodes", json!({})).await.unwrap()).unwrap();
        if nodes.iter().any(|node| !node.online) {
            break;
        }
        assert!(began.elapsed() < WITHIN, "off");
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    let ready = ask(&b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    assert!(Path::new(ready["root"].as_str().unwrap()).is_dir());
    assert!(ask(&b, "workspace_prepare", json!({ "id": "nowhere" })).await.is_err());
    b.shutdown();
    central.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn its_row_says_how_many_repositories_getting_it_ready_would_bring() {
    let (central, b, _road) = two("pr-n").await;
    let (shop, notes) = (folder("shop"), folder("notes"));
    repository(&shop);
    let url = format!("file://{}", shop.display());
    let mut sources = ask(&b, "central_sources", json!({ "repos": [{ "url": url }] })).await.unwrap();
    // One with no address, on Central only: `b` would not get it.
    let only = ask(&central, "central_sources", json!({ "repos": [{ "path": notes }] })).await.unwrap();
    sources.as_array_mut().unwrap().extend(only.as_array().unwrap().clone());
    let made = ask(&central, "central_workspace_create", json!({ "name": "Shop", "repos": sources })).await.unwrap();
    let id = made["id"].as_str().unwrap().to_string();
    assert_eq!(made["toCopy"], 2, "Central would copy the folder and clone the other");
    let there = until(&b, &id, "in the list", |_| true).await;
    assert_eq!(there["toCopy"], 1);
    let ready = ask(&b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    assert!(ready.get("toCopy").is_none(), "it has its folder: {ready}");

    let empty = ask(&central, "central_workspace_create", json!({ "name": "Notes", "repos": [] })).await.unwrap();
    assert!(empty.get("toCopy").is_none(), "nothing to bring: {empty}");
    b.shutdown();
    central.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_session_meant_for_another_machine_is_not_started_here() {
    let (b, store) = daemon("pr-node");
    let home = ask(&b, "workspace_home", json!({})).await.unwrap()["id"].clone();
    let params = |node: Value| {
        json!({
            "workspaceId": home, "kind": "terminal", "name": "Tidy up", "provider": "claude",
            "model": "", "description": "", "autonomy": "full", "node": node
        })
    };
    ask(&b, "session_create", params(json!("another"))).await.unwrap_err();
    let node = store.with(crew_core::placement::node_id).unwrap();
    ask(&b, "session_create", params(json!(node))).await.unwrap();
    b.shutdown();
}
