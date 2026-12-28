//! The turn a subagent is on, as a list shows it: when it began and the step it is at. Kept in memory
//! only: a turn does not outlive the daemon that runs it.

use std::collections::HashMap;

use crew_protocol::{Block, BlockRole, HarnessEvent, SessionTurn, TodoStatus, ToolDetail, ToolStatus};

/// Of the texts of a step. A list shows one line of them.
const LIMIT: usize = 200;

/// The turn of each session that is on one.
pub(crate) type LiveTurns = HashMap<String, SessionTurn>;

/// Whether an event can put a session on another step. Text that goes on does not: `last` is the block it is in.
pub(crate) fn may_move(event: &HarnessEvent, last: Option<&Block>, now: Option<&Block>) -> bool {
    match event {
        HarnessEvent::ToolStarted { .. } | HarnessEvent::ToolUpdated { .. } => true,
        HarnessEvent::MessageDelta { .. } | HarnessEvent::ReasoningDelta { .. } => {
            last.map(|block| &block.id) != now.map(|step| &step.id)
        }
        _ => false,
    }
}

/// The step a turn is at: of several calls written at once the first is the one that runs, and with none
/// running it is what is being written or thought. `None` between two steps: the last one still stands.
pub(crate) fn step(blocks: &[Block]) -> Option<Block> {
    let turn = blocks.iter().rposition(|block| block.role == BlockRole::User).map_or(0, |at| at + 1);
    let steps = &blocks[turn..];
    let running = steps.iter().find(|block| block.tool.as_ref().is_some_and(|tool| tool.status == ToolStatus::Pending));
    let step =
        running.or_else(|| steps.last().filter(|block| matches!(block.role, BlockRole::Assistant | BlockRole::Reasoning)))?;
    Some(outline(step))
}

/// The block with only what names it: no output, no reasoning and no message.
fn outline(block: &Block) -> Block {
    let mut step = crate::blocks::new_block(block.role.clone(), String::new());
    step.id = block.id.clone();
    step.at = block.at;
    if let Some(tool) = &block.tool {
        step.text = cut(&block.text);
        let mut tool = tool.clone();
        tool.title = cut(&tool.title);
        tool.detail = tool.detail.and_then(named);
        step.tool = Some(tool);
    }
    step
}

fn cut(text: &str) -> String {
    text.chars().take(LIMIT).collect()
}

/// A call's detail without what it was given at length or gave back.
fn named(detail: ToolDetail) -> Option<ToolDetail> {
    Some(match detail {
        ToolDetail::Command { command, description, .. } => ToolDetail::Command {
            command: cut(&command),
            description: description.as_deref().map(cut),
            exit_code: None,
            output: None,
        },
        ToolDetail::File { path, line_start, line_end, .. } => ToolDetail::File { path, line_start, line_end, preview: None },
        ToolDetail::Edit { path, added, removed, .. } => ToolDetail::Edit { path, added, removed, hunks: None },
        ToolDetail::Search { query, .. } => ToolDetail::Search { query: cut(&query), matches: None, output: None },
        ToolDetail::Fetch { url, title, .. } => ToolDetail::Fetch { url, title, output: None },
        ToolDetail::Message { to, text, letter_id, to_id, to_name, machine, what, .. } => ToolDetail::Message {
            to,
            text: cut(&text),
            letter_id,
            to_id,
            to_name,
            machine,
            what,
            delivery: None,
            error: None,
            report: None,
        },
        ToolDetail::Crew { verb, targets, count, note, .. } => ToolDetail::Crew { verb, targets, text: None, count, note },
        ToolDetail::Todo { items } => {
            ToolDetail::Todo { items: items.into_iter().filter(|item| item.status == TodoStatus::InProgress).take(1).collect() }
        }
        ToolDetail::Agent { description, agent_type, .. } => ToolDetail::Agent {
            description,
            agent_type,
            prompt: None,
            output: None,
            background: None,
            state: None,
            activity: None,
            steps: None,
            thread: None,
        },
        ToolDetail::Mcp { server, tool, .. } => ToolDetail::Mcp { server, tool, input: None, output: None },
        ToolDetail::Plan { .. } => ToolDetail::Plan { text: String::new() },
        ToolDetail::Output { .. } => return None,
    })
}
