//! What Crew tells the models, fixed by tests (plan `docs/subagent-context-plan.md`, trabajo 0b).
//!
//! Three tests over the same fixed inputs (date, folder, branch, names and ids):
//! - `the_prompts_stay_within_their_budget`: each text's bytes, against
//!   `prompt_budget.json` (the cap is today's size plus a small margin);
//! - `the_prompts_match_their_snapshots`: each text, byte for byte, against
//!   `tests/prompt_snapshots/<name>.txt`;
//! - `crew_is_named_no_more_than_today`: how many times "Crew" appears in each,
//!   against the same JSON.
//!
//! To regenerate the snapshots after a deliberate change to a prompt:
//! `UPDATE_PROMPT_SNAPSHOTS=1 cargo test -p crew-core prompt_budget`. That
//! rewrites only the `.txt` files and prints each text's size and "Crew" count.
//! The caps in `prompt_budget.json` are edited by hand and only go down: a text
//! that has to grow is compensated by cutting another, and when that cannot be
//! done the user decides whether the cap rises (workspace rule, plan "Reglas de
//! trabajo"). The "Crew" counts only go down too: job 11 takes each to one.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::caller::{Caller, CallerKind};
use crate::prompts::{self, Bot, Harness, Parent, Place, Session as ChildPrompt, Workspace};
use crate::session;
use crate::store::Store;
use crate::tools::{self, Host, Toolbox};
use crate::transcript::TranscriptHub;

const PLACE: Place<'static> = Place { date: "Monday, 5 October 2026", cwd: "/work/app", branch: Some("main") };

fn every(kind: CallerKind) -> Vec<&'static str> {
    tools::all_visible_names(kind)
}

fn store() -> Store {
    let dir = crate::test_dir::root().join(format!("crew-prompt-budget-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("dir");
    Store::open(dir.join("crew.sqlite3")).expect("store")
}

/// A caller of the given kind with fixed identity. Only its kind, name,
/// provider and parent reach the texts below.
fn caller(store: &Store, kind: &str) -> Caller {
    let root = crate::test_dir::root().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root).expect("root");
    let workspace = crate::workspace::create(store, "w".into(), root.to_string_lossy().into()).expect("workspace");
    let mut row = session::create(
        store,
        workspace.id,
        "bot".into(),
        "Someone".into(),
        "claude".into(),
        "claude-opus-5".into(),
        "".into(),
        "ask".into(),
    )
    .expect("session");
    row.id = "s1".into();
    row.kind = kind.into();
    row.parent_id = (kind == "child").then(|| "p1".to_string());
    Caller::from_session(row)
}

fn callers(store: &Store) -> [(&'static str, Caller); 4] {
    [
        ("bot", caller(store, "bot")),
        ("terminal", caller(store, "terminal")),
        ("child", caller(store, "child")),
        ("user", Caller::User { workspace_id: None }),
    ]
}

fn harnesses() -> [(&'static str, Harness); 3] {
    [("mcp", Harness::Mcp), ("opencode", Harness::Opencode), ("grok", Harness::Grok)]
}

fn workspace() -> Workspace {
    Workspace {
        name: "App".into(),
        id: "w1".into(),
        description: "A small web app.".into(),
        rules: vec![crate::rules::Rule {
            id: 1,
            body: "Reply in plain language.".into(),
            origin: crate::rules::Origin::User,
            created_at: 0,
            updated_at: 0,
        }],
        folders: crate::central_repos::Told::default(),
    }
}

/// Every text, by the name its snapshot and its budget go by.
fn texts() -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let store = store();
    let transcripts = TranscriptHub::new(store.clone());
    // The families' tools as the daemon lists them, and what they say in `initialize`.
    let toolbox = Toolbox::default();
    toolbox.register(Arc::new(tools::CatalogAndNote(crate::session_tools::catalog, crate::session_tools::note)));
    toolbox.register(Arc::new(tools::CatalogAndNote(crate::process_tools::catalog, crate::process_tools::note)));
    toolbox.register(Arc::new(tools::CatalogOnly(crate::browser_tools::catalog)));

    for (label, harness) in harnesses() {
        let bot_tools = every(CallerKind::Bot);
        out.insert(
            format!("bot_{label}"),
            prompts::bot(&Bot {
                name: "Lead",
                id: "b0b",
                description: "You keep the roadmap.",
                cwd: PLACE.cwd,
                harness,
                tools: &bot_tools,
                rules: &[],
                workspace: None,
                folder: Some("/work/bots/lead"),
            }),
        );
        // The same bot in a run of one of its routines: its own conversation, with the one tool only a run has.
        let run_tools = every(CallerKind::Routine);
        out.insert(
            format!("routine_run_{label}"),
            prompts::routine_run(&Bot {
                name: "Lead",
                id: "b0b",
                description: "You keep the roadmap.",
                cwd: PLACE.cwd,
                harness,
                tools: &run_tools,
                rules: &[],
                workspace: None,
                folder: Some("/work/bots/lead"),
            }),
        );
        let child_tools = every(CallerKind::Child);
        out.insert(
            format!("session_bot_{label}"),
            prompts::session(&ChildPrompt {
                parent: Parent::Bot { name: "Lead", id: "b0b" },
                place: PLACE,
                harness,
                tools: &child_tools,
                question_tool: true,
                workspace: None,
            }),
        );
        out.insert(
            format!("user_session_{label}"),
            prompts::user_session(harness, &every(CallerKind::Terminal), Some(&workspace())),
        );
    }
    let child_tools = every(CallerKind::Child);
    for (label, parent) in [("terminal", Parent::Terminal { name: "Shell", id: "t3r" }), ("user", Parent::User)] {
        out.insert(
            format!("session_{label}_mcp"),
            prompts::session(&ChildPrompt {
                parent,
                place: PLACE,
                harness: Harness::Mcp,
                tools: &child_tools,
                question_tool: false,
                workspace: None,
            }),
        );
    }
    // What a run is handed as its turn: the job, its last reports and its notes.
    let memory = crate::routine::Memory {
        reports: vec![crate::routine::Report {
            id: "p1".into(),
            routine_id: "r1".into(),
            routine_name: "Mail".into(),
            at: one_in_the_morning(),
            text: "Two new mails: Ana asks for the invoice, Bruno confirms Friday.".into(),
        }],
        notes: "Read up to the mail from Bruno.".into(),
    };
    out.insert(
        "routine_wake".into(),
        crate::routine::wake_prompt(
            "Mail",
            &crate::schedule::Schedule::Interval { minutes: 240 },
            crate::routine::RunTrigger::Schedule,
            "Read the new mail and tell me what needs an answer.",
            None,
            &memory,
        ),
    );
    // A new bot's first turn: with nothing said of what it is for, with a description, and made by another bot.
    let others = [prompts::other_bot_line("Mail", "Reads the inbox and drafts replies.")];
    let apps = ["Spendo".to_string(), "Figma".to_string()];
    out.insert("first_message".into(), prompts::first_message("Lead", None, false, &others, &apps, Some("es-CL")));
    out.insert("first_message_described".into(), prompts::first_message("Lead", None, true, &[], &[], Some("es-CL")));
    // One another bot made at the user's request: create_bot asks for a description.
    out.insert("first_message_by_bot".into(), prompts::first_message("Lead", Some("Mail"), true, &others, &[], Some("es-CL")));
    out.insert("dream_system".into(), prompts::dream_system("Lead"));

    for (label, who) in callers(&store) {
        out.insert(format!("mcp_instructions_{label}"), tools::instructions(&toolbox, &who));
        let host = Host {
            store: &store,
            transcripts: &transcripts,
            on_created: &|_| {},
            greet: &|_, _| false,
            on_routines: &|| {},
            toolbox: &toolbox,
            user_turn: &|_| false,
        };
        let list = tools::handle(&host, &who, "tools/list", json!({})).expect("tools/list");
        out.insert(format!("tools_list_{label}"), list["tools"].to_string());
    }
    // opencode's server lists one core to every session of a folder: its first request.
    let host = Host {
        store: &store,
        transcripts: &transcripts,
        on_created: &|_| {},
        greet: &|_, _| false,
        on_routines: &|| {},
        toolbox: &toolbox,
        user_turn: &|_| false,
    };
    let list = tools::handle_opencode(&host, None, "tools/list", json!({})).expect("tools/list");
    out.insert("tools_list_opencode".into(), list["tools"].to_string());
    let told = tools::handle_opencode(&host, None, "instructions", json!({})).expect("instructions");
    out.insert("mcp_instructions_opencode".into(), told["instructions"].as_str().expect("a text").to_string());
    out
}

/// Oct 3, 2026, 1:00 AM on this machine's clock: the snapshot reads the same in every zone.
fn one_in_the_morning() -> i64 {
    let utc = 1_790_989_200_000;
    utc - crate::schedule::local_tm(utc).tm_gmtoff * 1000
}

fn budget() -> BTreeMap<String, Value> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("prompt_budget.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn snapshot_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/prompt_snapshots").join(format!("{name}.txt"))
}

fn crew_mentions(text: &str) -> usize {
    text.matches("Crew").count()
}

#[test]
fn the_prompts_stay_within_their_budget() {
    let budget = budget();
    let texts = texts();
    assert_eq!(
        budget.keys().collect::<Vec<_>>(),
        texts.keys().collect::<Vec<_>>(),
        "prompt_budget.json and the prompts must list the same names"
    );
    for (name, text) in &texts {
        let cap = budget[name]["maxBytes"].as_u64().unwrap_or_else(|| panic!("{name}: maxBytes")) as usize;
        assert!(
            text.len() <= cap,
            "{name} is {} bytes, over its cap of {cap}. Cut something else instead of raising the cap; only the user raises it.",
            text.len()
        );
    }
}

#[test]
fn the_prompts_match_their_snapshots() {
    let regenerate = std::env::var_os("UPDATE_PROMPT_SNAPSHOTS").is_some_and(|value| value == "1");
    let mut changed = Vec::new();
    for (name, text) in texts() {
        let path = snapshot_path(&name);
        if regenerate {
            std::fs::create_dir_all(path.parent().expect("dir")).expect("create snapshots dir");
            std::fs::write(&path, &text).expect("write snapshot");
            println!("{name}: {} bytes, Crew x{}", text.len(), crew_mentions(&text));
            continue;
        }
        match std::fs::read_to_string(&path) {
            Ok(expected) if expected == text => {}
            _ => changed.push(name),
        }
    }
    assert!(
        changed.is_empty(),
        "these prompts differ from tests/prompt_snapshots/<name>.txt: {changed:?}. If the change is deliberate: \
         UPDATE_PROMPT_SNAPSHOTS=1 cargo test -p crew-core prompt_budget, then read the diff."
    );
}

#[test]
fn crew_is_named_no_more_than_today() {
    let budget = budget();
    for (name, text) in texts() {
        let cap = budget[&name]["crewMentions"].as_u64().unwrap_or_else(|| panic!("{name}: crewMentions")) as usize;
        let now = crew_mentions(&text);
        assert!(now <= cap, "{name} names Crew {now} times, over {cap}. The count only goes down (job 11).");
    }
}
