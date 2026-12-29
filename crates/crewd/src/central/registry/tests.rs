use std::time::Instant;

use crew_core::store::Store;
use crew_protocol::NodeStatus;

use super::super::tests::{address, daemon, mint, WITHIN};
use super::*;
use crate::tests::{connect_authed, rpc, Road};
use crate::Handle;

/// A window that only just came: what it is told is what anyone would be.
pub(in crate::central) async fn ask(on: &Handle, method: &str, params: Value) -> Result<Value, String> {
    let mut window = connect_authed(on).await;
    let response = rpc(&mut window, 1, method, params).await;
    match response.error {
        Some(error) => Err(error),
        None => Ok(response.result.unwrap_or_default()),
    }
}

pub(in crate::central) async fn workspaces(on: &Handle) -> Vec<proto::Workspace> {
    serde_json::from_value(ask(on, "workspace_list", json!({})).await.unwrap()).unwrap()
}

pub(in crate::central) async fn named(on: &Handle, id: &str) -> Option<String> {
    workspaces(on).await.into_iter().find(|w| w.id == id).map(|w| w.name)
}

pub(in crate::central) async fn home(on: &Handle) -> String {
    ask(on, "workspace_home", json!({})).await.unwrap()["id"].as_str().unwrap().to_string()
}

pub(in crate::central) async fn rules(on: &Handle, id: &str) -> Vec<String> {
    let profile = ask(on, "workspace_profile_get", json!({ "id": id })).await.unwrap();
    profile["rules"].as_array().unwrap().iter().map(|rule| rule["body"].as_str().unwrap().to_string()).collect()
}

pub(in crate::central) async fn status_of(on: &Handle) -> proto::CentralStatus {
    serde_json::from_value(ask(on, "central_status", json!({})).await.unwrap()).unwrap()
}

/// Waits until `$ready`, asked again each time, or says what it was at the end.
macro_rules! until {
    ($what:expr, $value:expr, $ready:expr) => {{
        let began = Instant::now();
        loop {
            let value = $value;
            #[allow(clippy::redundant_closure_call)]
            if ($ready)(&value) {
                break value;
            }
            assert!(began.elapsed() < WITHIN, "{}: {value:?}", $what);
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }};
}

pub(in crate::central) use until;

/// Central and two machines that use it, each with a Home of its own, a rule
/// of its own in it, and a session there.
pub(in crate::central) struct Three {
    pub central: Handle,
    pub central_store: Store,
    pub road: Road,
    pub a: Handle,
    pub a_store: Store,
    pub b: Handle,
    pub b_store: Store,
}

pub(in crate::central) async fn alone(name: &str) -> (Handle, Store) {
    let (handle, store) = daemon(name);
    let id = home(&handle).await;
    ask(&handle, "workspace_profile_save", json!({ "id": id, "add": ["Answer in Spanish", format!("Only of {name}")] }))
        .await
        .unwrap();
    (handle, store)
}

/// Connects `member` to `central` through `at`, and waits for it to follow its list.
pub(in crate::central) async fn connect(central: &Handle, member: &Handle, at: &str, name: &str) {
    let minted = mint(&mut connect_authed(central).await, name).await;
    let join = json!({ "address": at, "token": minted.token, "vaultName": "central" });
    ask(member, "vault_join", join).await.unwrap();
    until!("follows", status_of(member).await, |status: &proto::CentralStatus| status.central.is_some());
}

pub(in crate::central) async fn three(name: &str) -> Three {
    let (central, central_store) = alone(&format!("{name}-central")).await;
    let (a, a_store) = alone(&format!("{name}-a")).await;
    let (b, b_store) = alone(&format!("{name}-b")).await;
    let road = Road::to(address(&central)).await;
    connect(&central, &a, &road.addr, "a").await;
    connect(&central, &b, &address(&central), "b").await;
    Three { central, central_store, road, a, a_store, b, b_store }
}

impl Three {
    pub fn all(&self) -> [&Handle; 3] {
        [&self.central, &self.a, &self.b]
    }

    pub fn shutdown(self) {
        self.a.shutdown();
        self.b.shutdown();
        self.central.shutdown();
    }
}

pub(in crate::central) async fn nodes(on: &Handle) -> Vec<String> {
    status_of(on).await.machines.into_iter().map(|machine| machine.node).collect()
}

/// A workspace put on every machine there is.
pub(in crate::central) async fn make(on: &Handle, name: &str) -> String {
    let made =
        ask(on, "central_workspace_create", json!({ "name": name, "repos": [], "machines": nodes(on).await })).await.unwrap();
    made["id"].as_str().unwrap().to_string()
}

pub(in crate::central) async fn session_in(on: &Handle, workspace: &str) -> Result<Value, String> {
    let params = json!({
        "workspaceId": workspace, "kind": "terminal", "name": "Tidy up", "provider": "claude",
        "model": "", "description": "", "autonomy": "full"
    });
    ask(on, "session_create", params).await
}

#[tokio::test(flavor = "multi_thread")]
async fn every_machine_has_one_home_with_what_each_had_in_its_own() {
    let t = three("home").await;
    let shared = home(&t.central).await;
    for on in t.all() {
        let rules = until!("its rules", rules(on, &shared).await, |rules: &Vec<String>| rules.len() == 4);
        assert_eq!(rules.iter().filter(|rule| *rule == "Answer in Spanish").count(), 1, "{rules:?}");
        assert_eq!(home(on).await, shared, "a window has one Home, whichever machine it asks");
        assert_eq!(workspaces(on).await.iter().filter(|w| w.home).count(), 1);
    }
    // The row kept its own id, and no window ever hears it.
    let own = workspace::home(&t.a_store).unwrap().id;
    assert_ne!(own, shared);
    let session = session_in(&t.a, &shared).await.unwrap();
    assert_eq!(session["workspaceId"], shared);
    let listed = ask(&t.a, "session_list", json!({ "workspaceId": shared })).await.unwrap();
    assert_eq!(listed[0]["workspaceId"], shared);
    // A window that opened before the list was joined still says the old one.
    assert_eq!(ask(&t.a, "session_list", json!({ "workspaceId": own })).await.unwrap(), listed);

    ask(&t.central, "workspace_profile_save", json!({ "id": shared, "add": ["Ask before paying"] })).await.unwrap();
    for on in t.all() {
        until!("the new rule", rules(on, &shared).await, |rules: &Vec<String>| rules.contains(&"Ask before paying".to_string()));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workspace_made_on_central_gets_a_folder_on_each_machine_and_all_know_where() {
    let t = three("made").await;
    let made =
        ask(&t.central, "central_workspace_create", json!({ "name": "Shop", "repos": [], "machines": nodes(&t.central).await }))
            .await
            .unwrap();
    assert_eq!(made["path"], "", "it is in the list before it is anywhere");
    let id = made["id"].as_str().unwrap().to_string();
    let mut roots = Vec::new();
    for (on, store) in [(&t.a, &t.a_store), (&t.b, &t.b_store)] {
        let made =
            until!("its folder", workspaces(on).await.into_iter().find(|w| w.id == id), |made: &Option<proto::Workspace>| {
                made.as_ref().is_some_and(|made| !made.path.is_empty())
            });
        let root = workspace::get(store, id.clone()).unwrap().unwrap().root;
        assert_eq!(made.unwrap().root, root);
        assert!(std::path::Path::new(&root).is_dir());
        roots.push((status_of(on).await.node, root));
    }
    let session = session_in(&t.a, &id).await.unwrap();
    assert_eq!(session["workspaceId"], id);
    for on in t.all() {
        let of = |status: &proto::CentralStatus| -> Vec<(String, String)> {
            let placed = status.placements.iter().filter(|placed| placed.workspace_id == id);
            placed.map(|placed| (placed.node.clone(), placed.root.clone())).collect()
        };
        let status = until!("where it is", status_of(on).await, |status: &proto::CentralStatus| of(status).len() == 3);
        assert!(roots.iter().all(|root| of(&status).contains(root)), "{status:?}");
        assert_eq!(status.machines.len(), 3, "{status:?}");
        assert_eq!(status.central.as_ref().map(|c| &c.node), Some(&status_of(&t.central).await.node));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_session_starts_only_where_the_workspace_was_set_up() {
    let t = three("repos").await;
    let there = crate::tests::test_dir(&format!("repos-src-{:x}", rand::random::<u32>())).join("shop");
    std::fs::create_dir_all(&there).unwrap();
    for args in
        [&["init", "-q"][..], &["-c", "user.name=c", "-c", "user.email=c@t", "commit", "-q", "--allow-empty", "-m", "one"][..]]
    {
        assert!(std::process::Command::new("git").arg("-C").arg(&there).args(args).status().unwrap().success());
    }
    let url = format!("file://{}", there.display());
    let sources = ask(&t.b, "central_sources", json!({ "repos": [{ "url": url }] })).await.unwrap();
    assert_eq!((&sources[0]["name"], &sources[0]["url"]), (&json!("shop"), &json!(url)));
    let made = ask(&t.central, "central_workspace_create", json!({ "name": "Shop", "repos": sources })).await.unwrap();
    let id = made["id"].as_str().unwrap().to_string();
    until!("in the list", named(&t.b, &id).await, |name: &Option<String>| name.is_some());
    let why = session_in(&t.b, &id).await.unwrap_err();
    assert!(why.contains("isn’t set up on this machine"), "{why}");
    ask(&t.b, "workspace_repo_add", json!({ "id": id, "url": url })).await.unwrap_err();
    assert_eq!(workspaces(&t.b).await.into_iter().find(|w| w.id == id).unwrap().path, "", "asking made nothing");
    ask(&t.b, "workspace_prepare", json!({ "id": id })).await.unwrap();
    session_in(&t.b, &id).await.unwrap();
    let ready = |w: &Option<proto::Workspace>| w.as_ref().is_some_and(|w| w.repos.iter().any(|repo| repo.state == "ready"));
    let here = until!("cloned", workspaces(&t.b).await.into_iter().find(|w| w.id == id), ready).unwrap();
    assert!(std::path::Path::new(&here.root).join("shop/.git").exists());
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_rename_reaches_every_machine_and_of_two_at_once_all_keep_the_same() {
    let t = three("rename").await;
    let id = make(&t.central, "Shop").await;
    let (mut one, mut other) = (connect_authed(&t.central).await, connect_authed(&t.central).await);
    for n in 0..5u32 {
        let (first, second) = tokio::join!(
            rpc(&mut one, n + 1, "workspace_rename", json!({ "id": id, "name": format!("Store {n}") })),
            rpc(&mut other, n + 1, "workspace_rename", json!({ "id": id, "name": format!("Market {n}") })),
        );
        assert!(first.error.is_none() && second.error.is_none());
    }
    let kept = named(&t.central, &id).await.unwrap();
    assert!(kept == "Store 4" || kept == "Market 4", "{kept}");
    for on in [&t.a, &t.b] {
        until!("the same name", named(on, &id).await, |name: &Option<String>| name.as_deref() == Some(&kept));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_was_off_takes_what_changed_meanwhile() {
    let t = three("off").await;
    let (deleted, renamed) = (make(&t.central, "Old shop").await, make(&t.central, "Notes").await);
    // It is in the list before it has a folder, and a session needs one.
    until!("their folders", workspaces(&t.a).await, |all: &Vec<proto::Workspace>| {
        [&deleted, &renamed].iter().all(|id| all.iter().any(|w| w.id == **id && !w.path.is_empty()))
    });
    session_in(&t.a, &deleted).await.unwrap();
    session_in(&t.a, &renamed).await.unwrap();
    let root = workspace::get(&t.a_store, deleted.clone()).unwrap().unwrap().root;
    std::fs::write(std::path::Path::new(&root).join("draft.txt"), "mine").unwrap();
    until!("its folders", status_of(&t.central).await, |status: &proto::CentralStatus| status
        .placements
        .iter()
        .any(|placed| placed.workspace_id == renamed));

    t.road.close();
    t.road.cut();
    until!("off", ask(&t.central, "central_nodes", json!({})).await.unwrap(), |nodes: &Value| nodes
        .as_array()
        .unwrap()
        .iter()
        .any(|node| node["online"] == false));

    // What was here keeps working, and the list isn't edited from here.
    let refused = ask(&t.a, "workspace_rename", json!({ "id": renamed, "name": "Mine" })).await.unwrap_err();
    assert!(refused.contains("keeps what your machines share"), "{refused}");
    ask(&t.a, "central_workspace_create", json!({ "name": "Lost", "repos": [] })).await.unwrap_err();
    ask(&t.a, "workspace_delete", json!({ "id": renamed })).await.unwrap_err();
    session_in(&t.a, &renamed).await.unwrap();
    assert_eq!(named(&t.a, &renamed).await.as_deref(), Some("Notes"));
    assert_eq!(workspaces(&t.a).await.iter().filter(|w| w.name == "Lost").count(), 0);

    ask(&t.central, "workspace_delete", json!({ "id": deleted })).await.unwrap();
    ask(&t.central, "workspace_rename", json!({ "id": renamed, "name": "Field notes" })).await.unwrap();
    until!("gone from the one that is on", named(&t.b, &deleted).await, |name: &Option<String>| name.is_none());
    assert!(named(&t.a, &deleted).await.is_some(), "it doesn't know yet");

    t.road.reopen();
    until!("the new name", named(&t.a, &renamed).await, |name: &Option<String>| name.as_deref() == Some("Field notes"));
    assert_eq!(named(&t.a, &deleted).await, None);
    assert_eq!(ask(&t.a, "session_list", json!({ "workspaceId": deleted })).await.unwrap(), json!([]));
    assert_eq!(std::fs::read_to_string(std::path::Path::new(&root).join("draft.txt")).unwrap(), "mine", "the files stay");
    let sessions = ask(&t.a, "session_list", json!({ "workspaceId": renamed })).await.unwrap();
    assert_eq!(sessions.as_array().unwrap().len(), 2);
    tokio::time::sleep(Duration::from_millis(200)).await;
    for on in t.all() {
        assert_eq!(named(on, &deleted).await, None, "what it still had never brought it back");
        assert_eq!(named(on, &renamed).await.as_deref(), Some("Field notes"));
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_can_only_follow_the_list() {
    let (central, store) = alone("follow").await;
    let id = home(&central).await;
    let minted = mint(&mut connect_authed(&central).await, "devbox").await;
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;
    let (mut machine, _) = tokio_tungstenite::connect_async(central.url()).await.unwrap();
    machine.send(Message::Text(json!({ "auth": minted.token }).to_string().into())).await.unwrap();
    machine.next().await.unwrap().unwrap();
    for (n, method) in ["central_workspace_create", "central_delete", "central_rename"].into_iter().enumerate() {
        let refused = rpc(&mut machine, 10 + n as u32, method, json!({ "id": id, "name": "Mine", "repos": [] })).await;
        assert_eq!(refused.error.as_deref(), Some("forbidden"), "{method}");
    }
    for (n, method) in ["workspace_rename", "workspace_delete", "workspace_profile_save"].into_iter().enumerate() {
        let refused = rpc(&mut machine, 20 + n as u32, method, json!({ "id": id, "name": "Mine" })).await;
        assert!(refused.error.is_some(), "{method}");
    }
    // And it says where things are only once it said who it is.
    assert!(rpc(&mut machine, 30, "central_placements", json!({ "items": [] })).await.error.is_some());
    assert_eq!(workspace::list(&store).unwrap().len(), 1);
    central.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_window_that_just_came_reads_which_machines_are_on() {
    let t = three("nodes").await;
    let nodes = |value: Value| serde_json::from_value::<Vec<NodeStatus>>(value).unwrap();
    let all = until!("all on", nodes(ask(&t.central, "central_nodes", json!({})).await.unwrap()), |all: &Vec<NodeStatus>| all
        .iter()
        .all(|node| node.online && node.node.is_some()));
    assert_eq!(all.len(), 3);
    assert_eq!(all[0].node.as_deref(), Some(status_of(&t.central).await.node.as_str()), "Central first");
    assert!(nodes(ask(&t.a, "central_nodes", json!({})).await.unwrap()).is_empty(), "only Central knows");
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_leaves_keeps_all_it_had_as_its_own() {
    let t = three("leave").await;
    let shared = home(&t.central).await;
    let id = make(&t.central, "Shop").await;
    until!("in the list", named(&t.a, &id).await, |name: &Option<String>| name.is_some());
    ask(&t.a, "vault_leave", json!({})).await.unwrap();
    assert_ne!(home(&t.a).await, shared);
    assert_eq!(rules(&t.a, &home(&t.a).await).await.len(), 4);
    ask(&t.a, "workspace_rename", json!({ "id": id, "name": "Mine now" })).await.unwrap();
    ask(&t.central, "workspace_rename", json!({ "id": id, "name": "Theirs" })).await.unwrap();
    until!("only the one that stayed", named(&t.b, &id).await, |name: &Option<String>| name.as_deref() == Some("Theirs"));
    assert_eq!(named(&t.a, &id).await.as_deref(), Some("Mine now"));
    assert!(status_of(&t.a).await.central.is_none());
    t.shutdown();
}

/// Nothing changes for one machine: a workspace gets its folder when it is made.
#[tokio::test(flavor = "multi_thread")]
async fn without_other_machines_there_is_no_central_to_ask() {
    let (only, _) = alone("only").await;
    let status = status_of(&only).await;
    assert!(status.central.is_none() && status.machines.is_empty());
    let made = ask(&only, "workspace_create_new", json!({ "name": "Shop", "repos": [] })).await.unwrap();
    assert!(std::path::Path::new(made["root"].as_str().unwrap()).is_dir());
    only.shutdown();
}

#[test]
fn an_id_is_changed_everywhere_but_in_a_path() {
    let edge = Edge::default();
    edge.0.write().unwrap().now = vec![("here".into(), "there".into())];
    assert_eq!(
        edge.out(r#"{"id":"here","path":"/w/here/x","t":"tabs:here"}"#.into()),
        r#"{"id":"there","path":"/w/here/x","t":"tabs:there"}"#
    );
    assert_eq!(edge.back("there /there".into()), "here /there");
    assert_eq!(edge.out("nothing".into()), "nothing");
}
