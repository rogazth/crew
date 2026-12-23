use std::path::PathBuf;
use std::time::Instant;

use crew_core::caller::Caller;
use crew_core::confirmations::{Asked, Proposal};
use crew_core::session;
use crew_core::transcript::TranscriptHub;
use crew_core::workspace;
use crew_core::workspace_icon::{self, Choice, Proposed};
use crew_protocol::ConfirmState;
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::Message;

use super::super::registry::tests::{
    alone, ask as window, connect, home, make, named, rules, session_in, status_of, three, until, workspaces, Three,
};
use super::super::tests::{address, mint, WITHIN};
use super::*;
use crate::tests::{connect_authed, rpc, test_dir, Ws};
use crate::Handle;

const RED: &[u8] =
    br##"<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><path fill="#f00" d="M0 0h64v64H0z"/></svg>"##;
const BLUE: &[u8] =
    br##"<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><path fill="#00f" d="M0 0h64v64H0z"/></svg>"##;

/// An agent of the machine `on`, in `workspace`.
async fn agent(on: &Handle, workspace: &str, autonomy: &str) -> String {
    let params = json!({
        "workspaceId": workspace, "kind": "terminal", "name": "Tidy up", "provider": "claude",
        "model": "", "description": "", "autonomy": autonomy
    });
    window(on, "session_create", params).await.unwrap()["id"].as_str().unwrap().to_string()
}

/// What its tool does with `proposal`, from a thread like the bridge's.
async fn asks(store: &Store, agent: &str, proposal: Proposal) -> Result<Asked, String> {
    let (store, agent) = (store.clone(), agent.to_string());
    tokio::task::spawn_blocking(move || {
        let caller = Caller::Terminal(session::get(&store, agent)?.ok_or("no session")?);
        confirmations::ask(&store, &TranscriptHub::new(store.clone()), &caller, proposal)
    })
    .await
    .unwrap()
}

fn card(asked: Result<Asked, String>) -> String {
    match asked {
        Ok(Asked::Pending(id)) => id,
        Ok(Asked::Applied(answer)) => panic!("made at once: {answer}"),
        Err(error) => panic!("{error}"),
    }
}

fn made(asked: Result<Asked, String>) -> String {
    match asked {
        Ok(Asked::Applied(answer)) => answer,
        Ok(Asked::Pending(_)) => panic!("it waits"),
        Err(error) => panic!("{error}"),
    }
}

fn refused(asked: Result<Asked, String>) -> String {
    match asked {
        Err(why) => why,
        Ok(_) => panic!("it was taken"),
    }
}

/// The rules with their numbers, as a window reads them.
async fn numbered(on: &Handle, id: &str) -> Vec<(String, String)> {
    let profile = window(on, "workspace_profile_get", json!({ "id": id })).await.unwrap();
    let text = |value: &Value| value.as_str().unwrap().to_string();
    profile["rules"].as_array().unwrap().iter().map(|rule| (text(&rule["id"]), text(&rule["body"]))).collect()
}

async fn history_of(on: &Handle, id: &str) -> Vec<proto::WorkspaceChange> {
    serde_json::from_value(window(on, "central_registry_log", json!({ "workspaceId": id })).await.unwrap()).unwrap()
}

fn row_state(store: &Store, id: &str) -> ConfirmState {
    confirmations::get(store, id).unwrap().unwrap().state
}

/// Whether Central still keeps the request `id`.
fn held(store: &Store, id: &str) -> bool {
    let count = "SELECT COUNT(*) FROM central_proposals WHERE id = ?1";
    store.with(|conn| conn.query_row(count, [id], |row| row.get::<_, i64>(0))).unwrap() > 0
}

async fn stamp(on: &Handle, id: &str) -> Option<String> {
    window(on, "workspace_icon_get", json!({ "id": id })).await.unwrap()["stamp"].as_str().map(str::to_string)
}

/// A workspace every machine has on its list, with its folder, and an agent of `a` and of `b`.
async fn shop(t: &Three, autonomy: &str) -> (String, String, String) {
    let id = make(&t.central, "Shop").await;
    for on in [&t.a, &t.b] {
        until!("in the list", named(on, &id).await, |name: &Option<String>| name.is_some());
    }
    let (a, b) = (agent(&t.a, &id, autonomy).await, agent(&t.b, &id, autonomy).await);
    until!("its folders", status_of(&t.central).await, |status: &proto::CentralStatus| status
        .placements
        .iter()
        .filter(|placed| placed.workspace_id == id)
        .count()
        == 3);
    (id, a, b)
}

/// A machine's own connection, that said nothing of itself but its token and who it is.
async fn machine(central: &Handle, name: &str, node: &str) -> Ws {
    let minted = mint(&mut connect_authed(central).await, name).await;
    let (mut machine, _) = tokio_tungstenite::connect_async(central.url()).await.unwrap();
    machine.send(Message::Text(json!({ "auth": minted.token }).to_string().into())).await.unwrap();
    machine.next().await.unwrap().unwrap();
    let report = json!({ "node": node, "version": "9", "caps": [], "host": null });
    let registered = rpc(&mut machine, 1, "central_register", report).await;
    assert!(registered.error.is_none(), "{registered:?}");
    machine
}

/// A repository with `icon` in it, whose addresses are `remotes`.
fn repo(name: &str, remotes: &[(&str, &str)]) -> PathBuf {
    let dir = test_dir(&format!("{name}-{:x}", rand::random::<u32>())).join("shop");
    std::fs::create_dir_all(&dir).unwrap();
    let git =
        |args: &[&str]| assert!(std::process::Command::new("git").arg("-C").arg(&dir).args(args).status().unwrap().success());
    git(&["init", "-q"]);
    git(&["-c", "user.name=c", "-c", "user.email=c@t", "commit", "-q", "--allow-empty", "-m", "one"]);
    for (remote, url) in remotes {
        git(&["remote", "add", remote, url]);
    }
    dir
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_with_full_autonomy_changes_the_workspace_from_any_machine() {
    let t = three("full").await;
    let (id, _, agent) = shop(&t, "full").await;
    let answer = made(asks(&t.b_store, &agent, Proposal::WorkspaceRuleAdd { body: "Ship on Fridays".into() }).await);
    assert_eq!(answer, "added w1 to the workspace's rules");
    // Its next words find it here at once.
    assert_eq!(numbered(&t.b, &id).await, [("w1".to_string(), "Ship on Fridays".to_string())]);
    for on in t.all() {
        let rules = until!("the rule", numbered(on, &id).await, |rules: &Vec<_>| !rules.is_empty());
        assert_eq!(rules, [("w1".to_string(), "Ship on Fridays".to_string())]);
    }
    made(asks(&t.b_store, &agent, Proposal::WorkspaceDescription { body: "Where we sell".into() }).await);
    let described = |value: &Value| value["description"] == "Where we sell";
    until!("the description", window(&t.a, "workspace_profile_get", json!({ "id": id })).await.unwrap(), described);
    assert!(confirmations::waiting(&t.b_store).unwrap().is_empty(), "nobody is asked");

    // Who, from which machine, and what: and back to how it was, everywhere.
    let log = history_of(&t.central, &id).await;
    assert_eq!(log.len(), 2, "{log:?}");
    assert_eq!((log[0].kind, log[0].text.as_deref()), (proto::WorkspaceChangeKind::Description, Some("Where we sell")));
    assert_eq!((log[1].who.as_str(), log[1].machine.as_deref(), log[1].undoable), ("Tidy up", Some("b"), true));
    for change in &log {
        window(&t.central, "central_registry_undo", json!({ "id": change.id })).await.unwrap();
    }
    for on in t.all() {
        until!("no rule", numbered(on, &id).await, |rules: &Vec<_>| rules.is_empty());
        until!("no description", window(on, "workspace_profile_get", json!({ "id": id })).await.unwrap(), |value: &Value| {
            value["description"] == ""
        });
    }
    assert!(history_of(&t.central, &id).await.iter().all(|change| change.undone && !change.undoable));
    window(&t.a, "central_registry_undo", json!({ "id": log[0].id })).await.unwrap_err();
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn what_another_agent_asks_waits_for_the_person_on_any_window() {
    let t = three("ask").await;
    let (id, _, agent) = shop(&t, "auto").await;
    let first = card(asks(&t.b_store, &agent, Proposal::WorkspaceRuleAdd { body: "Ship on Fridays".into() }).await);
    assert_eq!(row_state(&t.b_store, &first), ConfirmState::Pending);
    tokio::time::sleep(Duration::from_millis(150)).await;
    for on in t.all() {
        assert!(rules(on, &id).await.is_empty(), "nothing changes meanwhile");
    }
    let here = json!({ "sessionId": agent, "confirmId": first, "apply": true });
    let why = window(&t.b, "confirm_answer", here).await.unwrap_err();
    assert!(why.contains("Approve this in Crew while"), "{why}");

    let decide = |id: &str, approve: bool| json!({ "id": id, "approve": approve });
    assert_eq!(window(&t.central, "central_proposal_decide", decide(&first, true)).await.unwrap(), "applied");
    for on in t.all() {
        until!("the rule", rules(on, &id).await, |rules: &Vec<String>| rules == &["Ship on Fridays"]);
    }
    until!("its card", row_state(&t.b_store, &first), |state: &ConfirmState| *state == ConfirmState::Applied);
    // Twice, or the other way later, changes nothing.
    assert_eq!(window(&t.central, "central_proposal_decide", decide(&first, false)).await.unwrap(), "applied");

    let second = card(asks(&t.b_store, &agent, Proposal::WorkspaceRuleRemove { id: 1 }).await);
    assert_eq!(window(&t.central, "central_proposal_decide", decide(&second, false)).await.unwrap(), "declined");
    until!("its card", row_state(&t.b_store, &second), |state: &ConfirmState| *state == ConfirmState::Declined);
    assert_eq!(rules(&t.a, &id).await, ["Ship on Fridays"]);
    let told = confirmations::render(&confirmations::untold(&t.b_store, &agent));
    assert!(told.contains("The user declined"), "{told}");

    // Declined on its own machine, Central stops holding it.
    let third = card(asks(&t.b_store, &agent, Proposal::WorkspaceDescription { body: "Sales".into() }).await);
    let no = json!({ "sessionId": agent, "confirmId": third, "apply": false });
    assert_eq!(window(&t.b, "confirm_answer", no).await.unwrap(), "declined");
    // Looked for in its store: approving it to find out would make the change if Central had yet to hear.
    until!("forgotten", held(&t.central_store, &third), |held: &bool| !held);
    window(&t.central, "central_proposal_decide", decide(&third, true)).await.unwrap_err();
    let profile = window(&t.central, "workspace_profile_get", json!({ "id": id })).await.unwrap();
    assert_eq!(profile["description"], "");
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_asks_only_for_what_agents_change_and_only_where_it_has_a_folder() {
    let (central, store) = alone("asks-only").await;
    let mut other = machine(&central, "devbox", "11111111-1111-4111-8111-111111111111").await;
    let (mine, far) = (make(&central, "Mine").await, make(&central, "Far").await);
    let items = json!({ "items": [{ "workspaceId": mine, "node": "11111111-1111-4111-8111-111111111111", "root": "/w", "repos": [], "updatedAt": 1 }] });
    let placed = rpc(&mut other, 2, "central_placements", items).await;
    assert!(placed.error.is_none(), "{placed:?}");
    let ask = |id: &str, workspace: &str, change: Value| json!({ "id": id, "sessionId": "s", "who": "Tidy up", "workspace": workspace, "change": change, "auto": true });
    let rule = json!({ "kind": "ruleAdd", "text": "Ship on Fridays" });
    let forbidden = [
        ("central_propose", ask("p1", &far, rule.clone())),
        ("central_propose", ask("p2", "nowhere", rule.clone())),
        ("central_propose", ask("p3", &mine, json!({ "kind": "name", "text": "Theirs" }))),
        ("central_propose", ask("p4", &mine, json!({ "kind": "repos", "repos": [] }))),
        ("central_proposal_decide", json!({ "id": "p1", "approve": true })),
        ("central_registry_undo", json!({ "id": 1 })),
        ("central_registry_log", json!({ "workspaceId": mine })),
        ("central_workspaces_merge", json!({ "from": far, "into": mine, "name": "One", "description": "" })),
        ("central_join_dismiss", json!({ "from": far, "into": mine })),
        ("central_icon_seen", json!({ "workspace": far, "image": { "mime": "image/svg+xml", "data": encoded(RED) } })),
    ];
    for (n, (method, params)) in forbidden.into_iter().enumerate() {
        let refused = rpc(&mut other, 10 + n as u32, method, params).await;
        assert_eq!(refused.error.as_deref(), Some("forbidden"), "{method} {n}");
    }
    // The same request again is the same one.
    for n in 0..3 {
        let done = rpc(&mut other, 30 + n, "central_propose", ask("p5", &mine, rule.clone())).await;
        let told = done.result.unwrap_or_else(|| panic!("{:?}", done.error));
        assert_eq!((&told["state"], &told["rule"]["id"], &told["repeated"]), (&json!("applied"), &json!(1), &json!(false)));
    }
    assert_eq!(rules(&central, &mine).await, ["Ship on Fridays"]);
    assert_eq!(history_of(&central, &mine).await.len(), 1);
    // Nor is it another machine's to ask after.
    let mut third = machine(&central, "laptop", "22222222-2222-4222-8222-222222222222").await;
    let peek = rpc(&mut third, 2, "central_propose", ask("p5", &mine, rule)).await;
    assert_eq!(peek.error.as_deref(), Some("forbidden"));
    assert_eq!(workspace::list(&store).unwrap().len(), 3);
    central.shutdown();
}

fn encoded(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[tokio::test(flavor = "multi_thread")]
async fn of_two_agents_that_edit_one_rule_the_second_is_told() {
    let t = three("both").await;
    let (id, one, other) = shop(&t, "full").await;
    made(asks(&t.a_store, &one, Proposal::WorkspaceRuleAdd { body: "Ship on Fridays".into() }).await);
    for on in t.all() {
        until!("the rule", rules(on, &id).await, |rules: &Vec<String>| rules.len() == 1);
    }
    let edit = |body: &str| Proposal::WorkspaceRuleEdit { id: 1, body: body.into() };
    let (first, second) =
        tokio::join!(asks(&t.a_store, &one, edit("Ship on Mondays")), asks(&t.b_store, &other, edit("Ship on Tuesdays")),);
    let (won, lost) = if first.is_ok() { ("Ship on Mondays", second) } else { ("Ship on Tuesdays", first) };
    let why = refused(lost);
    assert!(why.contains("changed on another machine first") && why.contains(won), "{why}");
    for on in t.all() {
        until!("one rule", numbered(on, &id).await, |rules: &Vec<_>| rules == &[("w1".to_string(), won.to_string())]);
    }
    // Removed there: here it is not an edit of nothing.
    window(&t.central, "workspace_profile_save", json!({ "id": id, "remove": ["w1"] })).await.unwrap();
    until!("gone", rules(&t.b, &id).await, |rules: &Vec<String>| rules.is_empty());
    let why = refused(asks(&t.b_store, &other, edit("Ship never")).await);
    assert!(!why.is_empty());
    assert!(rules(&t.central, &id).await.is_empty());
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn with_central_off_nothing_is_changed_nor_kept_for_later() {
    let t = three("away").await;
    let (id, full, _) = shop(&t, "full").await;
    let asked = agent(&t.a, &id, "auto").await;
    t.road.close();
    t.road.cut();
    for agent in [&full, &asked] {
        let why = refused(asks(&t.a_store, agent, Proposal::WorkspaceRuleAdd { body: "Lost".into() }).await);
        assert!(why.contains("central is off") && why.contains("Nothing was changed"), "{why}");
    }
    assert!(rules(&t.a, &id).await.is_empty());
    assert!(confirmations::waiting(&t.a_store).unwrap().is_empty());
    t.road.reopen();
    until!("on again", asks(&t.a_store, &full, Proposal::WorkspaceRuleAdd { body: "Kept".into() }).await.is_ok(), |ok: &bool| {
        *ok
    });
    for on in t.all() {
        until!("only the one asked for with it on", rules(on, &id).await, |rules: &Vec<String>| rules == &["Kept"]);
    }
    t.shutdown();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_icon_set_on_one_machine_is_the_same_image_on_all() {
    let t = three("icon").await;
    let (id, _, agent) = shop(&t, "full").await;
    let dir = test_dir(&format!("icon-src-{:x}", rand::random::<u32>()));
    std::fs::write(dir.join("logo.svg"), RED).unwrap();
    let before = stamp(&t.central, &id).await;
    let image = Proposed::upload(&dir, "logo.svg").unwrap();
    let red = image.image.as_ref().unwrap().stamp();
    made(asks(&t.b_store, &agent, Proposal::WorkspaceIcon(image)).await);
    assert_eq!(stamp(&t.b, &id).await.as_deref(), Some(red.as_str()), "at once where it was made");
    for on in t.all() {
        until!("the image", stamp(on, &id).await, |stamp: &Option<String>| stamp.as_deref() == Some(&red));
    }
    let log = history_of(&t.central, &id).await;
    window(&t.central, "central_registry_undo", json!({ "id": log[0].id })).await.unwrap();
    for on in t.all() {
        until!("the one before", stamp(on, &id).await, |stamp: &Option<String>| *stamp == before);
    }
    t.shutdown();
}

/// The best image of its repo, on the one machine that has it, is what the ones without the repo show too.
#[tokio::test(flavor = "multi_thread")]
async fn an_icon_from_a_repo_reaches_the_machines_without_it() {
    let (central, _) = alone("ri-c").await;
    let (a, _) = alone("ri-a").await;
    let (b, b_store) = alone("ri-b").await;
    let dir = repo("repo-icon", &[("origin", "https://github.com/me/shop.git")]);
    std::fs::write(dir.join("icon.svg"), RED).unwrap();
    // Its own name: the daemons here share one folder of workspaces, and with the
    // name another test uses, its folder and the image found in it could be that one's.
    let id = workspace::create(&b_store, "Painted".into(), dir.to_string_lossy().into()).unwrap().id;
    connect(&central, &a, &address(&central), "a").await;
    connect(&central, &b, &address(&central), "b").await;
    let red = workspace_icon::read_image(&dir.join("icon.svg")).unwrap().stamp();
    for on in [&central, &a, &b] {
        until!("in the list", named(on, &id).await, |name: &Option<String>| name.is_some());
        until!("its image", stamp(on, &id).await, |stamp: &Option<String>| stamp.as_deref() == Some(&red));
    }
    // Uploaded and taken back: the one of the repo shows again, on the machines without it too.
    let set = |choice: &str, upload: Value| json!({ "id": id, "choice": choice, "upload": upload });
    let blue_file = json!({ "mime": "image/svg+xml", "data": encoded(BLUE) });
    window(&central, "workspace_icon_set", set("upload", blue_file)).await.unwrap();
    for on in [&central, &a, &b] {
        until!("the one uploaded", stamp(on, &id).await, |stamp: &Option<String>| stamp
            .as_ref()
            .is_some_and(|stamp| *stamp != red));
    }
    window(&central, "workspace_icon_set", set("auto", Value::Null)).await.unwrap();
    for on in [&central, &a, &b] {
        until!("the repo's again", stamp(on, &id).await, |stamp: &Option<String>| stamp.as_deref() == Some(&red));
    }
    for handle in [a, b, central] {
        handle.shutdown();
    }
}

/// What was waiting when a machine started to use Central waits there from then on.
#[tokio::test(flavor = "multi_thread")]
async fn a_request_made_before_connecting_can_be_approved_after() {
    let (central, _) = alone("be-c").await;
    let (b, b_store) = alone("be-b").await;
    let dir = test_dir(&format!("before-{:x}", rand::random::<u32>()));
    let id = workspace::create(&b_store, "Shop".into(), dir.to_string_lossy().into()).unwrap().id;
    let agent = agent(&b, &id, "auto").await;
    let waits = card(asks(&b_store, &agent, Proposal::WorkspaceRuleAdd { body: "Ship on Fridays".into() }).await);
    connect(&central, &b, &address(&central), "b").await;
    let approve = json!({ "id": waits, "approve": true });
    let _ = until!("known there", window(&central, "central_proposal_decide", approve.clone()).await, |answer: &Result<
        Value,
        String,
    >| {
        answer.as_ref().is_ok_and(|state| state == "applied")
    });
    until!("its card", row_state(&b_store, &waits), |state: &ConfirmState| *state == ConfirmState::Applied);
    for on in [&central, &b] {
        until!("the rule", rules(on, &id).await, |rules: &Vec<String>| rules == &["Ship on Fridays"]);
    }
    b.shutdown();
    central.shutdown();
}

/// Two machines each had a workspace for one project: one from the fork, the
/// other from what it came from.
#[tokio::test(flavor = "multi_thread")]
async fn two_workspaces_of_one_project_are_suggested_and_joined_with_all_they_had() {
    let (central, central_store) = alone("jo-c").await;
    let (a, a_store) = alone("jo-a").await;
    let (b, b_store) = alone("jo-b").await;
    let up = "https://github.com/up/shop.git";
    let theirs = repo("join-up", &[("origin", up)]);
    let fork = repo("join-fork", &[("origin", "https://github.com/me/shop.git"), ("upstream", up)]);
    let into = workspace::create(&a_store, "Shop".into(), theirs.to_string_lossy().into()).unwrap().id;
    tokio::time::sleep(Duration::from_millis(5)).await;
    let from = workspace::create(&b_store, "Store".into(), fork.to_string_lossy().into()).unwrap().id;
    window(&a, "workspace_profile_save", json!({ "id": into, "add": ["Be brief", "Ship on Fridays"] })).await.unwrap();
    window(&b, "workspace_profile_save", json!({ "id": from, "add": ["Be brief", "Ask first"] })).await.unwrap();
    let (on_a, on_b) = (agent(&a, &into, "full").await, agent(&b, &from, "full").await);
    connect(&central, &a, &address(&central), "a").await;
    connect(&central, &b, &address(&central), "b").await;
    let pairs =
        until!("suggested", window(&central, "central_join_suggestions", json!({})).await.unwrap(), |pairs: &Value| pairs
            .as_array()
            .is_some_and(|pairs| !pairs.is_empty()));
    assert_eq!(pairs, json!([{ "from": from, "into": into }]));
    assert_eq!(window(&a, "central_join_suggestions", json!({})).await.unwrap(), json!([]), "only Central joins");

    let bind = |account: &str, kind: &str, scope: &str| {
        central_store
            .with(|conn| {
                conn.execute_batch(&format!(
                    "INSERT OR IGNORE INTO connectors (id, name, url, created_at) VALUES ('c', 'Mail', 'https://mail.example', 1);
                     INSERT OR IGNORE INTO connector_accounts (id, connector_id, label, state, created_at)
                       VALUES ('{account}', 'c', '{account}', 'ready', 1);
                     INSERT INTO connector_bindings (account_id, scope_kind, scope_id, is_on) VALUES ('{account}', '{kind}', '{scope}', 1);"
                ))
            })
            .unwrap();
    };
    for (account, kind, scope) in [
        ("mail", "workspace", from.as_str()),
        ("bank", "workspace", &from),
        ("chat", "everywhere", ""),
        ("both", "workspace", &from),
        ("both", "workspace", &into),
    ] {
        bind(account, kind, scope);
    }
    let gaining = window(&central, "central_join_preview", json!({ "from": from, "into": into })).await.unwrap();
    assert_eq!(gaining, json!([{ "accountId": "bank", "workspaceId": from }, { "accountId": "mail", "workspaceId": from }]));

    let merge = json!({ "from": from, "into": into, "name": "The shop", "description": "Where we sell", "leaveOut": ["bank"] });
    window(&a, "central_workspaces_merge", merge.clone()).await.unwrap_err();
    window(&central, "central_workspaces_merge", merge).await.unwrap();
    for on in [&central, &a, &b] {
        until!("one of them", named(on, &from).await, |name: &Option<String>| name.is_none());
        until!("its name", named(on, &into).await, |name: &Option<String>| name.as_deref() == Some("The shop"));
        let mut rules = until!("its rules", rules(on, &into).await, |rules: &Vec<String>| rules.len() == 3);
        rules.sort();
        assert_eq!(rules, ["Ask first", "Be brief", "Ship on Fridays"]);
    }
    let status = until!("both folders", status_of(&central).await, |status: &proto::CentralStatus| status
        .placements
        .iter()
        .filter(|placed| placed.workspace_id == into)
        .count()
        == 2);
    assert!(status.placements.iter().all(|placed| placed.workspace_id != from));
    // Each session is where it was, in the one there is; and the id it had still finds it.
    for (on, session) in [(&a, &on_a), (&b, &on_b)] {
        for id in [&into, &from] {
            let listed = window(on, "session_list", json!({ "workspaceId": id })).await.unwrap();
            let all = listed.as_array().unwrap();
            assert_eq!((all.len(), &all[0]["id"], &all[0]["workspaceId"]), (1, &json!(session), &json!(into)), "{listed}");
        }
    }
    assert!(theirs.join(".git").exists() && fork.join(".git").exists(), "the folders stay");
    let bound: Vec<(String, String, String)> = central_store
        .with(|conn| {
            conn.prepare("SELECT account_id, scope_kind, scope_id FROM connector_bindings WHERE is_on = 1 ORDER BY account_id")?
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect()
        })
        .unwrap();
    let on = |account: &str, kind: &str, scope: &str| (account.to_string(), kind.to_string(), scope.to_string());
    assert_eq!(bound, [on("both", "workspace", &into), on("chat", "everywhere", ""), on("mail", "workspace", &into)]);
    // An agent of the one that went works in the other from now on.
    made(asks(&b_store, &on_b, Proposal::WorkspaceRuleAdd { body: "Together".into() }).await);
    until!("its rule", rules(&a, &into).await, |rules: &Vec<String>| rules.contains(&"Together".to_string()));
    assert_eq!(window(&central, "central_join_suggestions", json!({})).await.unwrap(), json!([]));
    for handle in [a, b, central] {
        handle.shutdown();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn alone_everything_is_as_it_was_and_can_be_undone() {
    let (only, store) = alone("asks-alone").await;
    let id = home(&only).await;
    let before = rules(&only, &id).await;
    let full = session_in(&only, &id).await.unwrap()["id"].as_str().unwrap().to_string();
    made(asks(&store, &full, Proposal::WorkspaceRuleAdd { body: "Ship on Fridays".into() }).await);
    let log = history_of(&only, &id).await;
    assert_eq!((log.len(), log[0].machine.is_some()), (1, true));
    window(&only, "central_registry_undo", json!({ "id": log[0].id })).await.unwrap();
    assert_eq!(rules(&only, &id).await, before);
    let waits = agent(&only, &id, "auto").await;
    let waiting = card(asks(&store, &waits, Proposal::WorkspaceDescription { body: "Mine".into() }).await);
    let yes = json!({ "sessionId": waits, "confirmId": waiting, "apply": true });
    assert_eq!(window(&only, "confirm_answer", yes).await.unwrap(), "applied");
    assert_eq!(workspaces(&only).await.len(), 1);
    assert_eq!(Choice::parse("auto"), Choice::Auto);
    only.shutdown();
}
