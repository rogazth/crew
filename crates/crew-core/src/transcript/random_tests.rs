//! Chats written to, read, searched, flushed and let go of all at once, against a model: the events, in the
//! order of their numbers. `cargo test -p crew-core --lib random_operations -- --ignored --nocapture` runs it
//! for RANDOM_SECS from RANDOM_SEED.
use super::review_tests::{bot, tmp_store};
use super::*;
use crew_protocol::{ApprovalResolution, NoteKind, SubagentState, TurnUsage};
use rand::{rngs::StdRng, Rng, SeedableRng};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicUsize};

#[derive(Default)]
struct Heard(Mutex<HashMap<String, Vec<(u64, HarnessEvent)>>>);
impl TranscriptEvents for Heard {
    fn apply(&self, id: &str, seq: u64, event: &HarnessEvent) {
        self.0.lock().unwrap().entry(id.into()).or_default().push((seq, event.clone()));
    }
    fn status(&self, _: &str, _: &str, _: Option<&str>, _: i64) {}
}

fn plain(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for key in ["id", "at", "durationMs"] {
                map.remove(key);
            }
            if let Some(cost) = map.get("costUsd").and_then(Value::as_f64) {
                map.insert("costUsd".into(), format!("{cost:.9}").into());
            }
            map.values_mut().for_each(plain);
        }
        Value::Array(all) => all.iter_mut().for_each(plain),
        _ => {}
    }
}
fn shape(blocks: &[Block]) -> Vec<String> {
    blocks
        .iter()
        .map(|block| {
            let mut value = serde_json::to_value(block).unwrap();
            plain(&mut value);
            value.to_string()
        })
        .collect()
}

fn note(text: String) -> HarnessEvent {
    HarnessEvent::SystemMessage { text, letter_id: None, kind: Some(NoteKind::Note), confirm: None }
}

fn step(rng: &mut StdRng, n: usize) -> HarnessEvent {
    let call = format!("c{}", rng.random_range(0..6));
    match rng.random_range(0..17) {
        0..=4 => HarnessEvent::MessageDelta { text: format!("w{n} ñ\u{1F600} ") },
        5 => HarnessEvent::ReasoningDelta { text: format!("r{n} ") },
        6 => HarnessEvent::MessageCompleted {},
        7 => HarnessEvent::ToolStarted { call_id: call, name: "Bash".into(), title: format!("t{n}"), detail: None },
        8 => HarnessEvent::ToolUpdated {
            call_id: call,
            title: Some(format!("u{n}")),
            status: Some(ToolStatus::Completed),
            detail: None,
        },
        9 => HarnessEvent::ToolStarted {
            call_id: call,
            name: "Agent".into(),
            title: format!("a{n}"),
            detail: serde_json::from_value(serde_json::json!({"kind":"agent","prompt":"p","description":"d","state":"running"}))
                .ok(),
        },
        10 => {
            HarnessEvent::SubagentEvent { call_id: call, event: Box::new(HarnessEvent::MessageDelta { text: format!("s{n}") }) }
        }
        11 => HarnessEvent::SubagentUpdated {
            call_id: call,
            state: Some(SubagentState::Done),
            activity: None,
            output: Some(format!("o{n}")),
            background: None,
        },
        12 => HarnessEvent::ApprovalRequested {
            request_id: n as u64 % 4,
            name: "Bash".into(),
            title: format!("ask{n}"),
            input: serde_json::from_value(serde_json::json!({"x": 1})).unwrap(),
            always: None,
            remember: None,
            subagent: None,
        },
        13 => HarnessEvent::ApprovalResolved { request_id: n as u64 % 4, decision: ApprovalResolution::Allow },
        14 => HarnessEvent::SessionNote { message: format!("n{n}"), kind: Some(NoteKind::Note) },
        15 => HarnessEvent::MessageSent { text: format!("sent{n}"), choices: None, files: None },
        _ => note(format!("sys{n}")),
    }
}

struct Page {
    seq: u64,
    from: i64,
    to: i64,
    tail: bool,
    blocks: Vec<String>,
}

/// The seq of each event is the order the hub applied them in: folding them is the model.
fn check(
    events: &mut [(u64, HarnessEvent)],
    start: Vec<String>,
    base: Vec<Block>,
    mut pages: Vec<Page>,
    what: &str,
) -> Vec<String> {
    events.sort_by_key(|(seq, _)| *seq);
    let seqs: Vec<u64> = events.iter().map(|(seq, _)| *seq).collect();
    assert_eq!(seqs, (1..=events.len() as u64).collect::<Vec<_>>(), "{what}: numbers");
    pages.sort_by_key(|page| page.seq);
    let mut pages = pages.into_iter().peekable();
    let mut blocks = base;
    assert_eq!(shape(&blocks), start);
    let mut at = 0;
    loop {
        if pages.peek().is_some_and(|page| page.seq == at) {
            let now = shape(&blocks);
            while let Some(page) = pages.next_if(|page| page.seq == at) {
                if page.tail {
                    assert_eq!(page.to as usize, now.len(), "{what}: a tail that is not the end at {at}");
                }
                let (from, to) = if page.to == 0 { (0, 0) } else { (page.from as usize - 1, page.to as usize) };
                assert_eq!(page.blocks, now[from..to], "{what}: page at seq {at}");
            }
        }
        let Some((_, event)) = events.get(at as usize) else { break };
        apply_event_in(&mut blocks, event.clone());
        at += 1;
    }
    assert!(pages.peek().is_none(), "{what}: a page from the future");
    shape(&blocks)
}

#[test]
fn random_operations_for_a_moment() {
    run(1, |round, _| round < 2);
}

#[test]
#[ignore]
fn random_operations_for_long() {
    let env = |name: &str, or: u64| std::env::var(name).ok().and_then(|raw| raw.parse().ok()).unwrap_or(or);
    let secs = Duration::from_secs(env("RANDOM_SECS", 300));
    run(env("RANDOM_SEED", 1), |_, ran| ran < secs);
}

/// Each round is a crewd that starts on what the last one left.
fn run(seed: u64, more: impl Fn(u64, Duration) -> bool) {
    let store = tmp_store();
    let path = store.dir().unwrap().join("crew.sqlite3");
    let ids: Vec<String> = (0..6).map(|_| bot(&store)).collect();
    drop(store);
    let began = Instant::now();
    let (mut round, mut rests, mut events_all, mut pages_all, mut found_all) = (0u64, 0, 0, 0, 0);
    while more(round, began.elapsed()) {
        round += 1;
        let failing = round % 2 == 0;
        let store = Store::open(path.clone()).unwrap();
        let hub = TranscriptHub::new(store.clone());
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_time().build().unwrap();
        if round % 3 != 0 {
            hub.set_runtime(runtime.handle().clone());
        }
        let heard = Arc::new(Heard::default());
        hub.set_events(heard.clone());
        let base: HashMap<String, Vec<Block>> =
            ids.iter().map(|id| (id.clone(), store.with(|conn| crate::messages::all(conn, id)).unwrap())).collect();
        let pages: Mutex<HashMap<String, Vec<Page>>> = Mutex::default();
        let (over, rested, found) = (AtomicBool::new(false), AtomicUsize::new(0), AtomicUsize::new(0));
        let beat = AtomicU64::new(0);
        thread::scope(|scope| {
            let mut writers = Vec::new();
            for (k, id) in ids.iter().enumerate() {
                // The turn.
                let (hub, store, beat, found) = (&hub, &store, &beat, &found);
                writers.push(scope.spawn(move || {
                    let mut rng = StdRng::seed_from_u64(seed * 1_000_003 + round * 101 + k as u64);
                    for turn in 0..rng.random_range(3..9) {
                        hub.append_user(id, &format!("go{turn}"), rng.random_bool(0.2), None, None);
                        hub.set_working(id, true);
                        hub.set_status(id, "working", None);
                        for n in 0..rng.random_range(0..25) {
                            hub.apply(id, step(&mut rng, n));
                            beat.fetch_add(1, Ordering::Relaxed);
                            if rng.random_bool(0.1) {
                                thread::sleep(Duration::from_millis(rng.random_range(0..8)));
                            }
                        }
                        let usage = TurnUsage { cost_usd: Some(rng.random::<f64>() / 7.0), ..Default::default() };
                        hub.apply(id, HarnessEvent::TurnCompleted { usage: Some(usage) });
                        if rng.random_bool(0.2) {
                            hub.apply(id, HarnessEvent::ReplyQuiet {});
                        }
                        hub.set_status(id, ["idle", "done", "error"][rng.random_range(0..3)], None);
                        thread::sleep(Duration::from_millis(rng.random_range(0..60)));
                        // Said while the chat is over, and found at once.
                        let word = format!("zq{seed}x{round}x{k}x{turn}");
                        hub.apply(id, note(word.clone()));
                        if !failing {
                            let query = crew_protocol::SearchQuery {
                                query: word.clone(),
                                ..serde_json::from_str("{\"query\":\"\"}").unwrap()
                            };
                            let hits = crate::messages::search(store, query).unwrap();
                            assert_eq!(hits.len(), 1, "{word}");
                            found.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                }));
                // Whoever else writes in the chat, at any time.
                writers.push(scope.spawn(move || {
                    let mut rng = StdRng::seed_from_u64(seed * 7_000_003 + round * 103 + k as u64);
                    for n in 0..rng.random_range(5..40) {
                        match rng.random_range(0..5) {
                            0 => hub.append_system(id, &format!("other{n}"), NoteKind::Quiet),
                            1 => {
                                hub.emit_live(
                                    id,
                                    HarnessEvent::ContextUpdated {
                                        used: 1,
                                        window: None,
                                        auto_compact_at: None,
                                        stale: None,
                                        reset: None,
                                    },
                                );
                            }
                            2 => hub.append_user(id, &format!("steer{n}"), false, None, Some(format!("l{n}"))),
                            // Not written at once: only the timer has it.
                            _ => {
                                hub.apply(id, HarnessEvent::MessageDelta { text: format!("late{n} ") });
                            }
                        }
                        beat.fetch_add(1, Ordering::Relaxed);
                        thread::sleep(Duration::from_millis(rng.random_range(0..40)));
                    }
                }));
            }
            for _ in 0..2 {
                scope.spawn(|| {
                    while !over.load(Ordering::Relaxed) {
                        rested.fetch_add(hub.rest(Duration::ZERO), Ordering::Relaxed);
                        thread::yield_now();
                    }
                });
            }
            for t in 0..3u64 {
                let (hub, ids, pages, over) = (&hub, &ids, &pages, &over);
                scope.spawn(move || {
                    let mut rng = StdRng::seed_from_u64(seed * 31 + round * 107 + t);
                    while !over.load(Ordering::Relaxed) {
                        let id = &ids[rng.random_range(0..ids.len())];
                        let before = rng.random_bool(0.3).then(|| rng.random_range(1..400));
                        let page = hub.window(id, Some(rng.random_range(1..60)), before);
                        let page = Page {
                            seq: page.seq,
                            from: page.from_pos,
                            to: page.to_pos,
                            tail: before.is_none(),
                            blocks: shape(&page.blocks),
                        };
                        pages.lock().unwrap().entry(id.clone()).or_default().push(page);
                        match rng.random_range(0..6) {
                            0 => hub.flush(id),
                            1 => hub.flush_all(),
                            2 => {
                                let least = hub.since(id, 3).0.len();
                                assert!(hub.len(id) >= least);
                            }
                            _ => {}
                        }
                        thread::sleep(Duration::from_micros(rng.random_range(0..3000)));
                    }
                });
            }
            if failing {
                // The disk refuses writes now and then.
                scope.spawn(|| {
                    while !over.load(Ordering::Relaxed) {
                        for on in [true, false] {
                            store.with(|conn| conn.pragma_update(None, "query_only", on)).unwrap();
                            thread::sleep(Duration::from_millis(15));
                        }
                    }
                });
            }
            scope.spawn(|| {
                let mut last = (0, Instant::now());
                while !over.load(Ordering::Relaxed) {
                    let now = beat.load(Ordering::Relaxed);
                    if now != last.0 {
                        last = (now, Instant::now());
                    }
                    if last.1.elapsed() > Duration::from_secs(60) {
                        // Not a panic: the threads that are stuck would never be joined.
                        println!("stuck: seed {seed} round {round}");
                        std::process::abort();
                    }
                    thread::sleep(Duration::from_millis(100));
                }
            });
            let ended: Vec<_> = writers.into_iter().map(|writer| writer.join()).collect();
            over.store(true, Ordering::Relaxed);
            assert!(ended.iter().all(Result::is_ok), "seed {seed} round {round}");
        });
        store.with(|conn| conn.pragma_update(None, "query_only", false)).unwrap();
        hub.flush_all();
        let mut heard = std::mem::take(&mut *heard.0.lock().unwrap());
        let mut pages = pages.into_inner().unwrap();
        for id in &ids {
            let what = format!("seed {seed} round {round} chat {id}");
            let events = heard.get_mut(id).unwrap();
            events_all += events.len();
            let base = base[id].clone();
            let seen = pages.remove(id).unwrap_or_default();
            pages_all += seen.len();
            let model = check(events, shape(&base), base, seen, &what);
            assert_eq!(shape(&hub.read(id, |blocks| blocks.to_vec())), model, "{what}: memory");
            let stored = store.with(|conn| crate::messages::all(conn, id)).unwrap();
            assert_eq!(shape(&stored), model, "{what}: disk");
            assert!(same(&hub.read(id, |blocks| blocks.to_vec()), &stored), "{what}: ids and times");
            assert!(!hub.lock()[id].dirty && !hub.lock()[id].saving);
        }
        rests += rested.load(Ordering::Relaxed);
        found_all += found.load(Ordering::Relaxed);
        drop(runtime);
        // Keeps the chats of a size where a round is quick.
        if round % 8 == 0 {
            store.with(|conn| conn.execute("DELETE FROM messages", [])).unwrap();
        }
    }
    println!("seed {seed}: {round} rounds, {events_all} events, {pages_all} pages, {found_all} searches, {rests} rests");
    assert!(rests > 20, "{rests}");
}
