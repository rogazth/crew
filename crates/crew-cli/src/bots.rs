//! `crew peers`, `crew send` and `crew tabs list`: who is there, writing to
//! them, and the browser, as `list_peers`, `send_message` and `list_tabs`
//! answer them.

use std::process::ExitCode;

use serde_json::{json, Value};

use crate::args::SendArgs;
use crate::output::{self, Column};
use crate::{read_stdin, CliError, Ctx};

const PEER_COLUMNS: &[Column] = &[
    Column::new("NAME", &["name"]),
    Column::new("ID", &["id"]),
    Column::new("TYPE", &["type"]),
    Column::new("STATUS", &["status"]),
    Column::new("PARENT", &["parent", "launched_by"]),
    Column::new("WORKTREE", &["worktree"]),
    Column::with("WRITE", &["write"], yes),
];

fn yes(value: &Value) -> String {
    if value.as_bool() == Some(true) {
        "yes".into()
    } else {
        "no".into()
    }
}

/// `list_peers` leaves out what holds for most rows; a table says it.
fn with_defaults(rows: &[Value]) -> Vec<Value> {
    rows.iter()
        .cloned()
        .map(|mut row| {
            if let Some(row) = row.as_object_mut() {
                row.entry("write").or_insert(json!(true));
                row.entry("worktree").or_insert(json!("main checkout"));
            }
            row
        })
        .collect()
}

pub fn peers(ctx: &Ctx, args: Value) -> Result<ExitCode, CliError> {
    let reply = ctx.client()?.run("list_peers", args)?;
    ctx.show(&reply, |value| {
        let rows = output::rows(value, &["peers"])?;
        if rows.is_empty() {
            return Some("Nobody else in this workspace.".into());
        }
        let mut text = output::table(&with_defaults(rows), PEER_COLUMNS).render(output::styled());
        if let Some(hidden) = value.get("hidden").and_then(Value::as_str) {
            text.push_str(&format!("\n{hidden}"));
        }
        if let Some(next) = value.get("next").and_then(Value::as_str) {
            text.push_str(&format!("\nMore: --cursor {next}"));
        }
        Some(text)
    });
    Ok(ExitCode::SUCCESS)
}

/// `send_message` takes an id and only an id, because a name the user
/// changes goes stale in a bot's memory. A person typing at a shell has no
/// such memory, so a name is looked up here, once, and the id is what is sent.
pub fn send(ctx: &Ctx, args: &SendArgs) -> Result<ExitCode, CliError> {
    let (who, words) = (args.to.as_str(), &args.text);
    let text = if words.len() == 1 && words[0] == "-" { read_stdin()? } else { words.join(" ") };
    if text.trim().is_empty() {
        return Err(CliError::Usage("Nothing to send.".into()));
    }
    let client = ctx.client()?;
    // The ones by that name or id, wherever they are: the default list leaves out the idle.
    let roster = client.run("list_peers", json!({ "q": who, "filter": "all", "limit": 100 }))?.value();
    let to = pick_peer(output::rows(&roster, &["peers"]).map(Vec::as_slice).unwrap_or(&[]), who)?;
    let mut call = json!({ "to": to, "text": text });
    if args.queue {
        call["steer"] = json!(false);
    } else if args.steer {
        call["steer"] = json!(true);
    }
    let reply = client.run("send_message", call)?;
    ctx.show(&reply, |value| value.get("note").and_then(Value::as_str).map(str::to_string));
    Ok(ExitCode::SUCCESS)
}

/// The id `who` means: an id as it is, else the one peer by that name. Two
/// by one name is a question only the person can answer.
fn pick_peer(rows: &[Value], who: &str) -> Result<String, CliError> {
    let who = who.trim();
    let field = |row: &Value, key: &str| row.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    if rows.iter().any(|row| field(row, "id") == who) {
        return Ok(who.to_string());
    }
    let named: Vec<&Value> = rows.iter().filter(|row| field(row, "name").eq_ignore_ascii_case(who)).collect();
    match named.as_slice() {
        [one] => Ok(field(one, "id")),
        // Not one of the peers listed: send it as it is, and let the tool say why.
        [] => Ok(who.to_string()),
        many => Err(CliError::Failed(format!(
            "{} peers are called {who}; name one by id: {}",
            many.len(),
            many.iter().map(|row| field(row, "id")).collect::<Vec<_>>().join(", ")
        ))),
    }
}

/// `list_tabs` answers in lines already written for a reader, one per tab,
/// and those are printed as they come; an answer in JSON gets a table.
pub fn tabs(ctx: &Ctx) -> Result<ExitCode, CliError> {
    let reply = ctx.client()?.run("list_tabs", json!({}))?;
    ctx.show(&reply, |value| {
        let rows = output::rows(value, &["tabs"])?;
        let columns = [
            Column::new("ID", &["id", "pageId", "tab"]),
            Column::new("TITLE", &["title"]),
            Column::new("URL", &["url"]),
            Column::new("HOLDER", &["holder", "lease", "usedBy"]),
        ];
        Some(output::table(rows, &columns).render(output::styled()))
    });
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roster() -> Vec<Value> {
        vec![
            json!({ "id": "a1", "name": "Reviewer", "kind": "bot" }),
            json!({ "id": "b2", "name": "Coder", "kind": "bot" }),
            json!({ "id": "c3", "name": "coder", "kind": "session" }),
        ]
    }

    #[test]
    fn a_peer_is_named_by_id_or_by_its_one_name() {
        assert_eq!(pick_peer(&roster(), "b2").expect("id"), "b2");
        assert_eq!(pick_peer(&roster(), " reviewer ").expect("name"), "a1");
        assert_eq!(pick_peer(&roster(), "Tester").expect("as it is"), "Tester");
    }

    #[test]
    fn a_shared_name_is_refused_with_what_to_do() {
        let CliError::Failed(twice) = pick_peer(&roster(), "Coder").unwrap_err() else { panic!() };
        assert!(twice.contains("b2") && twice.contains("c3"), "{twice}");
    }

    #[test]
    fn the_peers_table_says_who_can_be_written_to() {
        let rows = vec![json!({ "id": "a1", "name": "Lead", "type": "bot", "status": "idle" })];
        let table = output::table(&with_defaults(&rows), PEER_COLUMNS);
        assert_eq!(table.headers, ["NAME", "ID", "TYPE", "STATUS", "WORKTREE", "WRITE"]);
        assert_eq!(table.rows[0], ["Lead", "a1", "bot", "idle", "main checkout", "yes"]);
    }
}
