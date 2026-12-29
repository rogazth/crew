use std::time::{SystemTime, UNIX_EPOCH};

use crew_protocol::{
    clip, ApprovalDecision, ApprovalResolution, AttachedFile, Block, BlockApproval, BlockQuestion, BlockRole, BlockTool,
    HarnessEvent, NoteKind, SubagentState, ToolDetail, ToolStatus, STEP_TEXT_LIMIT,
};

/// Whether a block is the note a new bot's first turn was handed (`prompts::first_message`): the app's, hidden,
/// and nothing anyone said.
pub fn is_first_message(block: &Block) -> bool {
    block.role == BlockRole::User
        && block.hidden == Some(true)
        && block.text.starts_with(&crate::prompts::tag::open(crate::prompts::tag::FIRST_MESSAGE, &[]))
}

pub fn new_block(role: BlockRole, text: impl Into<String>) -> Block {
    Block {
        id: uuid::Uuid::new_v4().to_string(),
        role,
        text: text.into(),
        at: Some(now_ms()),
        hidden: None,
        streaming: None,
        files: None,
        tool: None,
        approval: None,
        question: None,
        usage: None,
        from_bot: None,
        letter_id: None,
        letter_kind: None,
        kind: None,
        confirm: None,
        sent: None,
        choices: None,
    }
}

pub fn parse_blocks(raw: Option<&str>) -> Vec<Block> {
    let Some(raw) = raw.filter(|s| !s.is_empty()) else {
        return Vec::new();
    };
    let parsed: serde_json::Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    let serde_json::Value::Array(items) = parsed else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|item| {
            let obj = item.as_object()?;
            obj.get("id")?.as_str()?;
            obj.get("role")?.as_str()?;
            obj.get("text")?.as_str()?;
            serde_json::from_value(item).ok()
        })
        .collect()
}

pub fn is_open(block: &Block) -> bool {
    match block.role {
        BlockRole::Tool => block.tool.as_ref().is_some_and(|tool| tool.status == ToolStatus::Pending),
        // A subagent's card waits while its chat goes on under it.
        BlockRole::Approval => {
            block.approval.as_ref().is_some_and(|approval| approval.decided.is_none() && approval.subagent.is_none())
        }
        BlockRole::Question => {
            block.question.as_ref().is_some_and(|question| question.answers.is_none() && question.dismissed != Some(true))
        }
        _ => false,
    }
}

pub fn settle_streaming(mut blocks: Vec<Block>) -> Vec<Block> {
    settle_streaming_in(&mut blocks);
    blocks
}

fn settle_streaming_in(blocks: &mut [Block]) {
    for block in blocks.iter_mut().filter(|block| block.streaming == Some(true)) {
        block.streaming = Some(false);
    }
}

pub fn settle_turn(mut blocks: Vec<Block>, tools: ToolStatus) -> Vec<Block> {
    settle_turn_in(&mut blocks, tools);
    blocks
}

fn settle_turn_in(blocks: &mut [Block], tools: ToolStatus) {
    settle_streaming_in(blocks);
    for block in blocks {
        if let Some(tool) = block.tool.as_mut() {
            if tool.status == ToolStatus::Pending {
                tool.status = tools.clone();
            }
            // A turn that ends leaves a background subagent running; a
            // process that dies takes it along.
            if tools == ToolStatus::Interrupted {
                if let Some(ToolDetail::Agent { state, steps, .. }) = tool.detail.as_mut() {
                    if matches!(state, None | Some(SubagentState::Running)) {
                        if state.is_some() {
                            *state = Some(SubagentState::Stopped);
                        }
                        if let Some(steps) = steps {
                            settle_turn_in(steps, ToolStatus::Interrupted);
                        }
                    }
                }
            }
        }
        if let Some(approval) = block.approval.as_mut() {
            // A subagent's waits past the turn that asked for it.
            if approval.decided.is_none() && approval.subagent.is_none() {
                approval.decided = Some(ApprovalDecision::Deny);
            }
        }
        if let Some(question) = block.question.as_mut() {
            if question.answers.is_none() && question.dismissed != Some(true) {
                question.dismissed = Some(true);
            }
        }
    }
}

pub fn apply_event(mut blocks: Vec<Block>, event: HarnessEvent) -> Vec<Block> {
    apply_event_in(&mut blocks, event);
    blocks
}

/// In place, so a failure half way leaves the chat with its blocks.
pub fn apply_event_in(blocks: &mut Vec<Block>, event: HarnessEvent) {
    match event {
        HarnessEvent::MessageDelta { text } => append_streaming(blocks, BlockRole::Assistant, text),
        HarnessEvent::ReasoningDelta { text } => append_streaming(blocks, BlockRole::Reasoning, text),
        HarnessEvent::MessageCompleted {} => settle_streaming_in(blocks),
        HarnessEvent::MessageSent { text, choices, files } => {
            // Whole at once, after whatever the model had half-said before the call.
            settle_streaming_in(blocks);
            let mut block = new_block(BlockRole::Assistant, text);
            block.sent = Some(true);
            block.choices = choices;
            block.files = files.filter(|files| !files.is_empty());
            blocks.push(block);
        }
        HarnessEvent::TurnCompleted { usage } => {
            settle_turn_in(blocks, ToolStatus::Completed);
            let Some(usage) = usage else { return };
            // The last block of the turn, whatever it is. A run that ends on a
            // tool call would otherwise hang its cost on a reply fifty rows
            // above — which reads as what that reply cost — or lose it, when
            // the turn had no reply at all.
            if let Some(last) = blocks.last_mut() {
                last.usage = Some(usage);
                last.at = Some(now_ms());
            }
        }
        HarnessEvent::ToolStarted { call_id, name, title, detail } => {
            settle_streaming_in(blocks);
            let mut tool = new_block(BlockRole::Tool, title.clone());
            tool.tool = Some(BlockTool {
                call_id,
                name,
                title: title.clone(),
                status: ToolStatus::Pending,
                detail: detail.map(ToolDetail::clipped),
                duration_ms: None,
            });
            // The approval row was this same call asking first; one line, not two.
            if let Some(last) = blocks.last_mut() {
                if let Some(approval) = &last.approval {
                    if approval.decided != Some(ApprovalDecision::Deny) && last.text == title {
                        tool.id = last.id.clone();
                        tool.approval = last.approval.clone();
                        *last = tool;
                        return;
                    }
                }
            }
            blocks.push(tool);
        }
        HarnessEvent::ToolUpdated { call_id, title, status, detail } => {
            for block in blocks {
                let Some(tool) = block.tool.as_mut().filter(|tool| tool.call_id == call_id) else { continue };
                if let Some(title) = title.clone() {
                    block.text = title.clone();
                    tool.title = title;
                }
                if let Some(status) = status.clone() {
                    tool.status = status;
                }
                // An update that carries no detail is a status change, not an
                // erasure: the command a row already showed stays on it.
                if let Some(detail) = detail.clone() {
                    let detail = detail.clipped();
                    tool.detail = Some(merged(tool.detail.take(), detail));
                }
            }
        }
        HarnessEvent::ToolFiles { call_id, files } => {
            for block in blocks.iter_mut().filter(|block| block.tool.as_ref().is_some_and(|tool| tool.call_id == call_id)) {
                block.files = with_files(block.files.take(), &files);
            }
        }
        HarnessEvent::SubagentEvent { call_id, event } => {
            let Some(event) = step_event(*event) else { return };
            if let Some(ToolDetail::Agent { state, steps, .. }) = subagent_of(blocks, &call_id) {
                apply_event_in(steps.get_or_insert_default(), event);
                if state.is_none() {
                    *state = Some(SubagentState::Running);
                }
            }
        }
        HarnessEvent::SubagentUpdated {
            call_id,
            state: new_state,
            activity: new_activity,
            output: new_output,
            background: new_background,
        } => {
            if let Some(ToolDetail::Agent { state, activity, output, background, steps, .. }) = subagent_of(blocks, &call_id) {
                if new_background.is_some() {
                    *background = new_background;
                }
                if let Some(text) = new_output.filter(|text| !text.trim().is_empty()) {
                    *output = Some(clip(&text, crew_protocol::TOOL_TEXT_LIMIT));
                }
                if new_activity.is_some() {
                    *activity = new_activity;
                }
                if let Some(new_state) = new_state {
                    let ended = match new_state {
                        SubagentState::Running => None,
                        SubagentState::Done => Some(ToolStatus::Completed),
                        SubagentState::Failed | SubagentState::Stopped => Some(ToolStatus::Interrupted),
                    };
                    if let Some(tools) = ended {
                        if let Some(steps) = steps {
                            settle_turn_in(steps, tools);
                        }
                        *activity = None;
                    }
                    *state = Some(new_state);
                }
            }
        }
        HarnessEvent::ApprovalRequested { request_id, name, title, input, always, remember, subagent } => {
            settle_streaming_in(blocks);
            let mut card = new_block(BlockRole::Approval, title);
            card.approval = Some(BlockApproval { request_id, name, input, decided: None, always, remember, subagent });
            blocks.push(card);
        }
        HarnessEvent::ApprovalResolved { request_id, decision } => {
            let decided = match decision {
                ApprovalResolution::Cancelled => ApprovalDecision::Deny,
                ApprovalResolution::Allow => ApprovalDecision::Allow,
                ApprovalResolution::Always => ApprovalDecision::Always,
                ApprovalResolution::Deny => ApprovalDecision::Deny,
            };
            // Request ids restart with every turn, so the id alone names an
            // approval in every turn that ever ran. Only the newest one still
            // waiting can be the one being answered.
            let waiting = blocks.iter().rposition(|block| {
                block.approval.as_ref().is_some_and(|approval| approval.request_id == request_id && approval.decided.is_none())
            });
            if let Some(index) = waiting {
                if let Some(approval) = blocks[index].approval.as_mut() {
                    approval.decided = Some(decided);
                }
            }
        }
        HarnessEvent::QuestionRequested { request_id, questions } => {
            settle_streaming_in(blocks);
            let text = questions
                .first()
                .map(|first| {
                    if !first.header.is_empty() {
                        first.header.clone()
                    } else if !first.question.is_empty() {
                        first.question.clone()
                    } else {
                        "Question".into()
                    }
                })
                .unwrap_or_else(|| "Question".into());
            let mut card = new_block(BlockRole::Question, text);
            card.question = Some(BlockQuestion { request_id, questions, answers: None, dismissed: None });
            // The provider announced the ask as a tool call first; the card is that call.
            if let Some(last) = blocks.last_mut() {
                if last.tool.as_ref().is_some_and(|tool| tool.status == ToolStatus::Pending && is_question_tool(&tool.name)) {
                    card.id = last.id.clone();
                    *last = card;
                    return;
                }
            }
            blocks.push(card);
        }
        HarnessEvent::QuestionResolved { request_id, answers } => {
            // Same as an approval: the id is only unique within its turn.
            let waiting = blocks.iter().rposition(|block| {
                block.question.as_ref().is_some_and(|question| {
                    question.request_id == request_id && question.answers.is_none() && question.dismissed != Some(true)
                })
            });
            if let Some(index) = waiting {
                if let Some(question) = blocks[index].question.as_mut() {
                    match answers {
                        Some(answers) => question.answers = Some(answers),
                        None => question.dismissed = Some(true),
                    }
                }
            }
        }
        HarnessEvent::SessionError { message, kind } => {
            // The CLI says a failed turn twice: once as the assistant's text and
            // once as this error. Hiding the reply leaves the note. The block
            // stays put, because a transcript only grows at the end, and search
            // skips a hidden row.
            settle_turn_in(blocks, ToolStatus::Interrupted);
            let usage = hide_duplicate_reply(blocks, &message);
            let mut block = new_block(BlockRole::System, message);
            block.kind = Some(kind.unwrap_or(NoteKind::Error));
            block.usage = usage;
            blocks.push(block);
        }
        HarnessEvent::SessionEnded { .. } => settle_turn_in(blocks, ToolStatus::Interrupted),
        HarnessEvent::ReplyQuiet {} => {
            hide_quiet_reply(blocks);
        }
        HarnessEvent::SessionNote { message, kind } => {
            settle_streaming_in(blocks);
            let mut block = new_block(BlockRole::System, message);
            block.kind = kind;
            blocks.push(block);
        }
        HarnessEvent::UserMessage { text, hidden, files, from_bot, letter_id, letter_kind } => {
            let mut block = new_block(BlockRole::User, text);
            if hidden == Some(true) {
                block.hidden = Some(true);
            }
            if let Some(files) = files.filter(|rows| !rows.is_empty()) {
                block.files = Some(files);
            }
            block.from_bot = from_bot;
            block.letter_id = letter_id;
            block.letter_kind = letter_kind;
            blocks.push(block);
        }
        HarnessEvent::SystemMessage { text, letter_id, kind, confirm } => {
            // A card lands while the agent may be mid-sentence: its text is whole by now.
            if confirm.is_some() {
                settle_streaming_in(blocks);
            }
            let mut block = new_block(BlockRole::System, text);
            block.letter_id = letter_id;
            block.kind = kind;
            block.confirm = confirm;
            blocks.push(block);
        }
        HarnessEvent::ConfirmResolved { confirm_id, state, text } => {
            if let Some(block) =
                blocks.iter_mut().rev().find(|block| block.confirm.as_ref().is_some_and(|confirm| confirm.id == confirm_id))
            {
                if let Some(confirm) = block.confirm.as_mut() {
                    confirm.state = state;
                }
                block.text = text;
            }
        }
        HarnessEvent::SessionStarted {} | HarnessEvent::SessionProviderBound { .. } | HarnessEvent::ContextUpdated { .. } => {}
    }
}

/// A bot's reply as one text for the places that have no bubbles (its history
/// tail, `read_session`): the bubbles joined by a blank line, the `---` that cut
/// them gone. A fence is left whole, and so is a rule inside it. Mirrors
/// `joinBubbles` in `src/lib/markdownRuns.ts`.
pub fn join_bubbles(text: &str) -> String {
    let mut parts: Vec<Vec<&str>> = vec![Vec::new()];
    let mut fence: Option<String> = None;
    for line in text.split('\n') {
        match &fence {
            None => {
                fence = opens_fence(line);
                if fence.is_none() && is_cut(line) {
                    parts.push(Vec::new());
                    continue;
                }
            }
            Some(marker) => {
                if closes_fence(line, marker) {
                    fence = None;
                }
            }
        }
        if let Some(part) = parts.last_mut() {
            part.push(line);
        }
    }
    parts.iter().map(|part| part.join("\n").trim().to_string()).filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// A line that cuts a bubble: three or more hyphens from column 0 and nothing
/// after them but spaces.
fn is_cut(line: &str) -> bool {
    let rest = line.trim_end_matches([' ', '\t']);
    rest.len() >= 3 && rest.bytes().all(|byte| byte == b'-')
}

/// The marker of the fence `line` opens: three or more backticks or tildes,
/// after at most three spaces.
fn opens_fence(line: &str) -> Option<String> {
    let body = line.trim_start_matches(' ');
    if line.len() - body.len() > 3 {
        return None;
    }
    let mark = body.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let run = body.chars().take_while(|c| *c == mark).count();
    (run >= 3).then(|| mark.to_string().repeat(run))
}

/// Whether `line` closes a fence opened with `marker`: the same character, at
/// least as many, and nothing else.
fn closes_fence(line: &str, marker: &str) -> bool {
    let body = line.trim_start_matches(' ');
    if line.len() - body.len() > 3 {
        return false;
    }
    let body = body.trim_end();
    let Some(mark) = marker.chars().next() else { return false };
    body.len() >= marker.len() && body.chars().all(|c| c == mark)
}

pub fn is_question_tool(name: &str) -> bool {
    name.eq_ignore_ascii_case("askuserquestion")
}

/// The row's files and the new ones, each path once: a history read twice
/// names the same image by the same path.
fn with_files(old: Option<Vec<AttachedFile>>, new: &[AttachedFile]) -> Option<Vec<AttachedFile>> {
    let mut files = old.unwrap_or_default();
    for file in new {
        if !files.iter().any(|kept| kept.path == file.path) {
            files.push(file.clone());
        }
    }
    (!files.is_empty()).then_some(files)
}

/// A call's new detail, keeping what only its subagent's own events fill
/// in: the call's updates know its input and its result, not its steps.
fn merged(old: Option<ToolDetail>, new: ToolDetail) -> ToolDetail {
    match (old, new) {
        (
            Some(ToolDetail::Agent {
                output: old_output,
                background: old_background,
                state: old_state,
                activity: old_activity,
                steps: old_steps,
                thread: old_thread,
                ..
            }),
            ToolDetail::Agent { description, agent_type, prompt, output, background, state, activity, steps, thread },
        ) => ToolDetail::Agent {
            description,
            agent_type,
            prompt,
            output: output.or(old_output),
            background: background.or(old_background),
            state: state.or(old_state),
            activity: activity.or(old_activity),
            steps: steps.or(old_steps),
            thread: thread.or(old_thread),
        },
        (_, new) => new,
    }
}

/// The detail of the subagent call `call_id`, the newest one by that id.
fn subagent_of<'a>(blocks: &'a mut [Block], call_id: &str) -> Option<&'a mut ToolDetail> {
    let block = blocks.iter_mut().rev().find(|block| {
        block.tool.as_ref().is_some_and(|tool| tool.call_id == call_id && matches!(tool.detail, Some(ToolDetail::Agent { .. })))
    })?;
    block.tool.as_mut()?.detail.as_mut()
}

/// What of a subagent's own events goes in its steps, kept to the steps'
/// limit: its words and its calls. The rest (a turn's end, a question) is the
/// CLI's business with the agent, not a step.
pub fn step_event(event: HarnessEvent) -> Option<HarnessEvent> {
    Some(match event {
        HarnessEvent::MessageDelta { text } => HarnessEvent::MessageDelta { text: clip(&text, STEP_TEXT_LIMIT) },
        HarnessEvent::ReasoningDelta { text } => HarnessEvent::ReasoningDelta { text: clip(&text, STEP_TEXT_LIMIT) },
        HarnessEvent::MessageCompleted {} => HarnessEvent::MessageCompleted {},
        HarnessEvent::ToolStarted { call_id, name, title, detail } => {
            HarnessEvent::ToolStarted { call_id, name, title, detail: detail.map(|detail| detail.clipped_to(STEP_TEXT_LIMIT)) }
        }
        HarnessEvent::ToolUpdated { call_id, title, status, detail } => {
            HarnessEvent::ToolUpdated { call_id, title, status, detail: detail.map(|detail| detail.clipped_to(STEP_TEXT_LIMIT)) }
        }
        _ => return None,
    })
}

/// The reply of the turn now ending, when it says exactly what the error says.
/// Its cost moves onto the note, so "Worked" stays under the one line left.
/// What the turns behind a session's newest result cost, from its blocks: the tokens
/// they read and wrote (cache included) and how many times they compacted. The turns are the
/// ones since the last message that began a turn: a message written while a turn ran belongs
/// to it, since the turn before it ended with its usage. `tokens` is `None` when no turn of
/// them carries a usage, as with a provider that does not report one.
pub fn spend_of_latest_work(blocks: &[Block]) -> (Option<u64>, u64) {
    let Some(last_user) = blocks.iter().rposition(|block| block.role == BlockRole::User) else {
        return (None, 0);
    };
    let previous_end = blocks[..last_user].iter().rposition(|block| block.usage.is_some());
    let from = previous_end.map_or(0, |end| end + 1);
    let start = blocks[from..=last_user].iter().position(|block| block.role == BlockRole::User).map_or(last_user, |at| from + at);
    spend_of(&blocks[start..])
}

/// What all of a session's turns cost: the same count over its whole conversation.
pub fn spend_of_all_work(blocks: &[Block]) -> (Option<u64>, u64) {
    spend_of(blocks)
}

fn spend_of(blocks: &[Block]) -> (Option<u64>, u64) {
    let mut tokens: Option<u64> = None;
    let mut compactions = 0;
    for block in blocks {
        if let Some(usage) = &block.usage {
            if usage.input_tokens.is_some() || usage.output_tokens.is_some() {
                tokens = Some(tokens.unwrap_or(0) + usage.input_tokens.unwrap_or(0) + usage.output_tokens.unwrap_or(0));
            }
        }
        if block.role == BlockRole::System && block.text == crate::prompt_state::COMPACTED {
            compactions += 1;
        }
    }
    (tokens, compactions)
}

fn hide_duplicate_reply(blocks: &mut [Block], message: &str) -> Option<crew_protocol::TurnUsage> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return None;
    }
    let start = blocks.iter().rposition(|block| block.role == BlockRole::User).map_or(0, |index| index + 1);
    let at = (start..blocks.len()).rev().find(|index| {
        blocks[*index].role == BlockRole::Assistant && blocks[*index].sent != Some(true) && blocks[*index].text.trim() == trimmed
    })?;
    let usage = blocks[at].usage.take();
    blocks[at].hidden = Some(true);
    usage
}

/// What a bot answers when it has nothing to tell the user.
pub const NO_REPLY: &str = "NO_REPLY";

/// Whether `text` is the quiet marker and nothing else: after the spaces, the
/// `*`, `_`, backticks and quotes a model wraps it in, and a closing full stop,
/// exactly `NO_REPLY`, in any case. The marker next to other words is a reply.
/// Mirrors `isNoReply` in `src/lib/noReply.ts`; both are tested on one table.
pub fn is_no_reply(text: &str) -> bool {
    const WRAP: &[char] = &['*', '_', '`', '"', '\'', '\u{201c}', '\u{201d}', '\u{2018}', '\u{2019}'];
    let mut rest = text.trim();
    loop {
        let next = rest.trim_start_matches(WRAP).trim_end_matches(WRAP).trim_end_matches('.').trim();
        if next.len() == rest.len() {
            break;
        }
        rest = next;
    }
    rest.eq_ignore_ascii_case(NO_REPLY)
}

/// The reply of the turn now ending, when it is only the quiet marker: hidden,
/// so no row, no search hit and no line of anyone's reading shows it. Its cost
/// moves onto the step before when that step is this turn's and carries none;
/// otherwise it stays on the hidden block, and the turn's cost is not lost.
fn hide_quiet_reply(blocks: &mut [Block]) {
    let start = blocks.iter().rposition(|block| block.role == BlockRole::User).map_or(0, |index| index + 1);
    // What the bot sent on the way is a message of its own: the turn's answer is the text after it.
    let Some(at) = (start..blocks.len())
        .rev()
        .find(|index| blocks[*index].role == BlockRole::Assistant && blocks[*index].sent != Some(true))
    else {
        return;
    };
    if !is_no_reply(&blocks[at].text) {
        return;
    }
    blocks[at].hidden = Some(true);
    if at > start && blocks[at].usage.is_some() {
        let before = &blocks[at - 1];
        if before.hidden != Some(true) && before.usage.is_none() {
            // The turn closed with the marker: its footer carries the closing time with it.
            blocks[at - 1].usage = blocks[at].usage.take();
            blocks[at - 1].at = blocks[at].at;
        }
    }
}

fn append_streaming(blocks: &mut Vec<Block>, role: BlockRole, text: String) {
    if let Some(last) = blocks.last_mut().filter(|last| last.role == role && last.streaming == Some(true)) {
        last.text.push_str(&text);
        return;
    }
    settle_streaming_in(blocks);
    let mut block = new_block(role, text);
    block.streaming = Some(true);
    blocks.push(block);
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crew_protocol::{Question, QuestionOption, TurnUsage};
    use serde_json::json;

    fn questions() -> Vec<Question> {
        vec![
            Question {
                question: "Pick a color".into(),
                header: "Color".into(),
                multi_select: false,
                options: vec![
                    QuestionOption { label: "Red".into(), description: None },
                    QuestionOption { label: "Blue".into(), description: None },
                ],
            },
            Question {
                question: "Pick toppings".into(),
                header: "Toppings".into(),
                multi_select: true,
                options: vec![
                    QuestionOption { label: "Cheese".into(), description: None },
                    QuestionOption { label: "Ham".into(), description: None },
                ],
            },
        ]
    }

    fn run(events: Vec<HarnessEvent>, start: Vec<Block>) -> Vec<Block> {
        events.into_iter().fold(start, apply_event)
    }

    /// The table `joinBubbles` is tested with, in `markdownRuns.test.ts`.
    #[test]
    fn bubbles_join_with_a_blank_line_outside_fences() {
        assert_eq!(join_bubbles("One.\n---\nTwo:\n\n- a\n- b\n---\nThree?"), "One.\n\nTwo:\n\n- a\n- b\n\nThree?");
        assert_eq!(join_bubbles("---\nOne\n---\n---\n```\n---\n```\n---"), "One\n\n```\n---\n```");
        assert_eq!(join_bubbles("No separator here."), "No separator here.");
        // Only hyphens from column 0 cut: a table divider, a rule of stars and an indented rule stay.
        assert_eq!(join_bubbles("a\n***\nb\n  ---\nc\n|---|---|"), "a\n***\nb\n  ---\nc\n|---|---|");
        assert_eq!(join_bubbles("One\n-----  \nTwo"), "One\n\nTwo");
        // A fence closes only with its own character, at least as long.
        assert_eq!(join_bubbles("~~~\n---\n```\n---\n~~~\n---\nafter"), "~~~\n---\n```\n---\n~~~\n\nafter");
    }

    /// The table `isNoReply` is tested with, in `noReply.test.ts`.
    #[test]
    fn no_reply_is_told_in_every_way_a_model_writes_it() {
        for yes in [
            "NO_REPLY",
            " NO_REPLY\n",
            "**NO_REPLY**",
            "`NO_REPLY`",
            "NO_REPLY.",
            "no_reply",
            "\"NO_REPLY\"",
            "**NO_REPLY.**",
            "_NO_REPLY_",
            "\u{201c}NO_REPLY\u{201d}",
        ] {
            assert!(is_no_reply(yes), "{yes:?}");
        }
        for no in [
            "NO_REPLY, nothing changed",
            "Nothing new. NO_REPLY",
            "Done.\n---\nNO_REPLY",
            "NO REPLY",
            "NO_REPLY NO_REPLY",
            "",
            "   ",
            "NO",
            "NO_REPL",
            "**",
        ] {
            assert!(!is_no_reply(no), "{no:?}");
        }
    }

    fn turn(first: Vec<HarnessEvent>, reply: &str) -> Vec<HarnessEvent> {
        let mut events = first;
        events.extend([
            HarnessEvent::MessageDelta { text: reply.into() },
            HarnessEvent::TurnCompleted { usage: Some(TurnUsage { cost_usd: Some(0.03), ..TurnUsage::default() }) },
            HarnessEvent::ReplyQuiet {},
        ]);
        events
    }

    fn a_tool() -> Vec<HarnessEvent> {
        vec![
            HarnessEvent::ToolStarted { call_id: "c1".into(), name: "bash".into(), title: "git status".into(), detail: None },
            HarnessEvent::ToolUpdated { call_id: "c1".into(), title: None, status: Some(ToolStatus::Completed), detail: None },
        ]
    }

    #[test]
    fn a_quiet_reply_is_hidden_and_its_cost_moves_to_the_step_before() {
        let blocks = run(turn(a_tool(), "NO_REPLY"), vec![new_block(BlockRole::User, "check the deploy")]);
        let (tool, reply) = (&blocks[1], &blocks[2]);
        assert_eq!((tool.role.clone(), reply.role.clone()), (BlockRole::Tool, BlockRole::Assistant));
        assert_eq!(reply.hidden, Some(true));
        assert_eq!(reply.usage, None);
        assert_eq!(tool.usage.as_ref().and_then(|u| u.cost_usd), Some(0.03));
        assert_eq!(tool.at, reply.at, "the footer's time moves with its cost");
    }

    /// A routine that only said it: nothing before it in the turn to hold the cost.
    #[test]
    fn a_turn_that_is_only_no_reply_keeps_its_cost_on_the_hidden_block() {
        let mut routine = new_block(BlockRole::User, "any news?");
        routine.hidden = Some(true);
        let blocks = run(turn(Vec::new(), "**NO_REPLY**"), vec![new_block(BlockRole::Assistant, "earlier"), routine]);
        let reply = blocks.last().unwrap();
        assert_eq!(reply.hidden, Some(true));
        assert_eq!(reply.usage.as_ref().and_then(|u| u.cost_usd), Some(0.03));
        // The earlier turn's reply is not the step before: it is not this turn's, and stays as it was.
        assert_eq!(blocks[0].usage, None);
        assert_eq!(blocks[0].hidden, None);
    }

    /// What a bot sends to the user on the way is a block of its own: whole at once, after what the model
    /// had half said, and never the turn's reply, so the marker after it hides itself and not the message.
    #[test]
    fn a_message_sent_to_the_user_is_no_reply_and_the_marker_hides_alone() {
        let blocks = run(
            vec![
                HarnessEvent::MessageDelta { text: "Let me".into() },
                HarnessEvent::MessageSent { text: "Counting.\n---\nBack soon.".into(), choices: None, files: None },
                HarnessEvent::MessageDelta { text: "NO_REPLY".into() },
                HarnessEvent::TurnCompleted { usage: None },
                HarnessEvent::ReplyQuiet {},
            ],
            vec![new_block(BlockRole::User, "count")],
        );
        let roles: Vec<_> = blocks.iter().map(|block| (block.role.clone(), block.streaming, block.sent, block.hidden)).collect();
        assert_eq!(
            roles,
            [
                (BlockRole::User, None, None, None),
                (BlockRole::Assistant, Some(false), None, None),
                (BlockRole::Assistant, None, Some(true), None),
                (BlockRole::Assistant, Some(false), None, Some(true)),
            ]
        );
        assert_eq!(blocks[2].text, "Counting.\n---\nBack soon.");
        // With nothing after it, even a message that reads as the marker is not hidden by a quiet turn.
        let only = run(
            vec![HarnessEvent::MessageSent { text: "NO_REPLY".into(), choices: None, files: None }, HarnessEvent::ReplyQuiet {}],
            vec![new_block(BlockRole::User, "go")],
        );
        assert_eq!(only.last().unwrap().hidden, None);
    }

    #[test]
    fn a_message_with_choices_keeps_them_on_its_block() {
        let choices = vec![
            crew_protocol::QuestionOption { label: "Mail".into(), description: None },
            crew_protocol::QuestionOption { label: "Budget".into(), description: Some("The week".into()) },
        ];
        let blocks = run(
            vec![HarnessEvent::MessageSent { text: "Where to?".into(), choices: Some(choices.clone()), files: None }],
            Vec::new(),
        );
        assert_eq!(blocks[0].choices.as_ref(), Some(&choices));
        assert_eq!(blocks[0].sent, Some(true));
    }

    #[test]
    fn reply_quiet_leaves_a_real_reply_alone() {
        for said in ["Nothing new. NO_REPLY", "Done.", ""] {
            let blocks = run(turn(a_tool(), said), vec![new_block(BlockRole::User, "check the deploy")]);
            let reply = blocks.iter().find(|block| block.role == BlockRole::Assistant);
            assert!(reply.is_none_or(|reply| reply.hidden.is_none()), "{said:?}: {blocks:?}");
            assert_eq!(blocks[1].usage, None, "{said:?}");
        }
        // Without a reply to this turn, an earlier turn's marker is not touched.
        let mut old = new_block(BlockRole::Assistant, "NO_REPLY");
        old.hidden = None;
        let blocks = run(vec![HarnessEvent::ReplyQuiet {}], vec![old, new_block(BlockRole::User, "hi")]);
        assert_eq!(blocks[0].hidden, None);
    }

    /// What a system line is for: an error unless the writer said otherwise.
    #[test]
    fn a_system_line_carries_what_it_is_for() {
        let blocks = [
            HarnessEvent::SessionError { message: "boom".into(), kind: None },
            HarnessEvent::SessionError { message: "Interrupted".into(), kind: Some(NoteKind::Quiet) },
            HarnessEvent::SessionNote { message: "Context compacted".into(), kind: Some(NoteKind::Note) },
            HarnessEvent::SessionNote { message: "older".into(), kind: None },
            HarnessEvent::SystemMessage { text: "Stopped".into(), letter_id: None, kind: Some(NoteKind::Quiet), confirm: None },
        ]
        .into_iter()
        .fold(Vec::new(), apply_event);
        assert_eq!(
            blocks.iter().map(|block| block.kind).collect::<Vec<_>>(),
            [Some(NoteKind::Error), Some(NoteKind::Quiet), Some(NoteKind::Note), None, Some(NoteKind::Quiet)]
        );
    }

    /// The spend behind a result is that of the turns since the message that began them, a
    /// message steered into a turn included, and counts what the turn's usage read and wrote.
    #[test]
    fn the_spend_of_the_latest_work_is_what_its_turns_read_wrote_and_compacted() {
        let ended = |text: &str, input: u64, output: u64| {
            let mut block = new_block(BlockRole::Assistant, text);
            block.usage = Some(TurnUsage { input_tokens: Some(input), output_tokens: Some(output), ..TurnUsage::default() });
            block
        };
        let compacted = || new_block(BlockRole::System, "Context compacted");
        let blocks = vec![
            new_block(BlockRole::User, "first job"),
            ended("done", 1000, 100),
            new_block(BlockRole::System, "Stopped"),
            new_block(BlockRole::User, "second job"),
            new_block(BlockRole::Assistant, "working"),
            compacted(),
            new_block(BlockRole::User, "also this (steered)"),
            compacted(),
            ended("done", 5000, 500),
        ];
        assert_eq!(spend_of_latest_work(&blocks), (Some(5500), 2));
        // A provider that reports no usage has no tokens to say, and still compacts.
        let silent = vec![new_block(BlockRole::User, "job"), compacted(), new_block(BlockRole::Assistant, "done")];
        assert_eq!(spend_of_latest_work(&silent), (None, 1));
        assert_eq!(spend_of_latest_work(&[]), (None, 0));
        // All of it: the turns before the newest result count too.
        let twice = vec![
            new_block(BlockRole::User, "first"),
            ended("done", 1000, 100),
            new_block(BlockRole::User, "second"),
            compacted(),
            ended("again", 4000, 500),
        ];
        assert_eq!(spend_of_all_work(&twice), (Some(5600), 1));
        assert_eq!(spend_of_latest_work(&twice), (Some(4500), 1));
        assert_eq!(spend_of_all_work(&[]), (None, 0));
    }

    #[test]
    fn streaming_keeps_assistant_and_reasoning_apart() {
        let blocks = run(
            vec![
                HarnessEvent::ReasoningDelta { text: "Let me ".into() },
                HarnessEvent::ReasoningDelta { text: "think.".into() },
                HarnessEvent::MessageDelta { text: "Done.".into() },
                HarnessEvent::MessageDelta { text: " Really.".into() },
            ],
            vec![],
        );
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].role, BlockRole::Reasoning);
        assert_eq!(blocks[0].text, "Let me think.");
        assert_eq!(blocks[0].streaming, Some(false));
        assert_eq!(blocks[1].role, BlockRole::Assistant);
        assert_eq!(blocks[1].text, "Done. Really.");
        assert_eq!(blocks[1].streaming, Some(true));
    }

    #[test]
    fn question_replaces_pending_ask_tool() {
        let blocks = run(
            vec![
                HarnessEvent::ToolStarted {
                    call_id: "t1".into(),
                    name: "AskUserQuestion".into(),
                    title: "AskUserQuestion".into(),
                    detail: None,
                },
                HarnessEvent::QuestionRequested { request_id: 1, questions: questions() },
            ],
            vec![],
        );
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].role, BlockRole::Question);
        assert_eq!(blocks[0].text, "Color");
        assert!(is_open(&blocks[0]));
    }

    #[test]
    fn question_stores_answers() {
        let blocks = run(
            vec![
                HarnessEvent::QuestionRequested { request_id: 1, questions: questions() },
                HarnessEvent::QuestionResolved {
                    request_id: 1,
                    answers: Some([("Pick a color".into(), "Red".into())].into_iter().collect()),
                },
            ],
            vec![],
        );
        assert_eq!(
            blocks[0].question.as_ref().and_then(|q| q.answers.as_ref()).and_then(|a| a.get("Pick a color")),
            Some(&"Red".to_string())
        );
        assert!(!is_open(&blocks[0]));
    }

    #[test]
    fn question_null_answer_dismisses() {
        let blocks = run(
            vec![
                HarnessEvent::QuestionRequested { request_id: 1, questions: questions() },
                HarnessEvent::QuestionResolved { request_id: 1, answers: None },
            ],
            vec![],
        );
        assert_eq!(blocks[0].question.as_ref().and_then(|q| q.dismissed), Some(true));
    }

    #[test]
    fn settle_dismisses_unanswered_question() {
        let blocks = settle_turn(
            run(vec![HarnessEvent::QuestionRequested { request_id: 1, questions: questions() }], vec![]),
            ToolStatus::Interrupted,
        );
        assert_eq!(blocks[0].question.as_ref().and_then(|q| q.dismissed), Some(true));
        assert!(!is_open(&blocks[0]));
    }

    #[test]
    fn approval_folds_into_one_tool_row() {
        let blocks = run(
            vec![
                HarnessEvent::ApprovalRequested {
                    request_id: 1,
                    name: "Bash".into(),
                    title: "npm run lint".into(),
                    input: Some(json!({ "command": "npm run lint" })),
                    always: Some(false),
                    remember: None,
                    subagent: None,
                },
                HarnessEvent::ApprovalResolved { request_id: 1, decision: ApprovalResolution::Always },
                HarnessEvent::ToolStarted {
                    call_id: "t1".into(),
                    name: "Bash".into(),
                    title: "npm run lint".into(),
                    detail: None,
                },
            ],
            vec![],
        );
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].role, BlockRole::Tool);
        assert_eq!(blocks[0].approval.as_ref().and_then(|row| row.decided.clone()), Some(ApprovalDecision::Always));
    }

    /// A subagent's card in the chat above it waits past that chat's turn.
    #[test]
    fn a_subagents_card_outlives_the_turn() {
        let card = |request_id, subagent| HarnessEvent::ApprovalRequested {
            request_id,
            name: "Bash".into(),
            title: "npm run lint".into(),
            input: None,
            always: None,
            remember: None,
            subagent,
        };
        let who = crew_protocol::SubagentRef { id: "s1".into(), name: "Helper".into() };
        let mut blocks = run(vec![card(1, None), card(2, Some(who)), HarnessEvent::TurnCompleted { usage: None }], vec![]);
        let decided = |blocks: &[Block]| -> Vec<_> {
            blocks.iter().filter_map(|block| block.approval.as_ref()).map(|card| card.decided.clone()).collect()
        };
        assert_eq!(decided(&blocks), [Some(ApprovalDecision::Deny), None]);
        assert!(!blocks.iter().any(is_open), "it held the chat's transcript open");
        blocks = run(vec![HarnessEvent::ApprovalResolved { request_id: 2, decision: ApprovalResolution::Allow }], blocks);
        assert_eq!(decided(&blocks), [Some(ApprovalDecision::Deny), Some(ApprovalDecision::Allow)]);
    }

    #[test]
    fn denied_approval_stays_its_own_row() {
        let blocks = run(
            vec![
                HarnessEvent::ApprovalRequested {
                    request_id: 1,
                    name: "Bash".into(),
                    title: "rm -rf dist".into(),
                    input: None,
                    always: None,
                    remember: None,
                    subagent: None,
                },
                HarnessEvent::ApprovalResolved { request_id: 1, decision: ApprovalResolution::Deny },
                HarnessEvent::ToolStarted {
                    call_id: "t1".into(),
                    name: "Bash".into(),
                    title: "rm -rf dist".into(),
                    detail: None,
                },
            ],
            vec![],
        );
        assert_eq!(blocks.iter().map(|b| b.role.clone()).collect::<Vec<_>>(), vec![BlockRole::Approval, BlockRole::Tool]);
    }

    #[test]
    fn user_and_system_messages_append_rows() {
        let blocks = run(
            vec![
                HarnessEvent::UserMessage {
                    text: "hi".into(),
                    hidden: Some(true),
                    files: None,
                    from_bot: None,
                    letter_id: None,
                    letter_kind: None,
                },
                HarnessEvent::SystemMessage { text: "Stopped".into(), letter_id: None, kind: None, confirm: None },
            ],
            vec![],
        );
        assert_eq!(blocks[0].role, BlockRole::User);
        assert_eq!(blocks[0].text, "hi");
        assert_eq!(blocks[0].hidden, Some(true));
        assert_eq!(blocks[1].role, BlockRole::System);
        assert_eq!(blocks[1].text, "Stopped");
    }

    fn user(text: &str) -> HarnessEvent {
        HarnessEvent::UserMessage {
            text: text.into(),
            files: None,
            hidden: None,
            from_bot: None,
            letter_id: None,
            letter_kind: None,
        }
    }

    #[test]
    fn a_reply_that_repeats_the_error_is_hidden_and_its_cost_stays_on_the_note() {
        let text = "Failed to authenticate: OAuth session expired and could not be refreshed";
        let blocks = run(
            vec![
                user("hi"),
                HarnessEvent::MessageDelta { text: text.into() },
                HarnessEvent::TurnCompleted { usage: Some(TurnUsage { duration_ms: Some(1000), ..TurnUsage::default() }) },
                HarnessEvent::SessionError { message: format!("{text}\n"), kind: None },
            ],
            vec![],
        );
        let reply = blocks.iter().find(|block| block.role == BlockRole::Assistant).unwrap();
        assert_eq!(reply.hidden, Some(true));
        assert!(reply.usage.is_none());
        let note = blocks.last().unwrap();
        assert_eq!(note.role, BlockRole::System);
        assert_eq!(note.text, format!("{text}\n"));
        assert_eq!(note.usage.as_ref().and_then(|usage| usage.duration_ms), Some(1000));
    }

    #[test]
    fn a_reply_that_is_not_the_error_stays() {
        let blocks = run(
            vec![
                user("hi"),
                HarnessEvent::MessageDelta { text: "on it".into() },
                HarnessEvent::SessionError { message: "boom".into(), kind: None },
            ],
            vec![],
        );
        let reply = blocks.iter().find(|block| block.role == BlockRole::Assistant).unwrap();
        assert_eq!(reply.hidden, None);
        assert_eq!(blocks.last().unwrap().text, "boom");
        assert!(blocks.last().unwrap().usage.is_none());
    }

    #[test]
    fn an_earlier_turns_identical_reply_stays() {
        let blocks = run(
            vec![
                user("first"),
                HarnessEvent::MessageDelta { text: "boom".into() },
                HarnessEvent::MessageCompleted {},
                user("second"),
                HarnessEvent::SessionError { message: "boom".into(), kind: None },
            ],
            vec![],
        );
        let reply = blocks.iter().find(|block| block.role == BlockRole::Assistant).unwrap();
        assert_eq!(reply.hidden, None);
        assert_eq!(blocks.last().unwrap().role, BlockRole::System);
    }

    #[test]
    fn turn_completed_pins_usage_on_the_reply_the_turn_ended_with() {
        let blocks = run(
            vec![
                HarnessEvent::MessageDelta { text: "ok".into() },
                HarnessEvent::TurnCompleted { usage: Some(TurnUsage { cost_usd: Some(0.01), ..TurnUsage::default() }) },
            ],
            vec![new_block(BlockRole::User, "hi")],
        );
        let last = blocks.last().unwrap();
        assert_eq!(last.usage.as_ref().and_then(|u| u.cost_usd), Some(0.01));
        assert_eq!(last.streaming, Some(false));
    }

    /// An agentic run ends on its last tool call as often as on a sentence.
    /// The cost is the turn's either way, and hanging it on a reply from
    /// further up reads as what that reply cost.
    #[test]
    fn turn_completed_pins_usage_on_a_tool_row_when_the_turn_ended_on_one() {
        let blocks = run(
            vec![
                HarnessEvent::MessageDelta { text: "on it".into() },
                HarnessEvent::MessageCompleted {},
                HarnessEvent::ToolStarted { call_id: "c1".into(), name: "bash".into(), title: "npm test".into(), detail: None },
                HarnessEvent::ToolUpdated {
                    call_id: "c1".into(),
                    title: None,
                    status: Some(ToolStatus::Completed),
                    detail: None,
                },
                HarnessEvent::TurnCompleted { usage: Some(TurnUsage { cost_usd: Some(0.02), ..TurnUsage::default() }) },
            ],
            vec![new_block(BlockRole::User, "hi")],
        );
        let last = blocks.last().unwrap();
        assert_eq!(last.role, BlockRole::Tool);
        assert_eq!(last.usage.as_ref().and_then(|u| u.cost_usd), Some(0.02));
        assert!(blocks.iter().all(|b| b.role != BlockRole::Assistant || b.usage.is_none()), "the cost landed on a reply as well");
    }

    #[test]
    fn parse_blocks_keeps_optional_fields() {
        let raw = r#"[{"id":"a","role":"user","text":"hi","hidden":true,"files":[{"name":"x","path":"/x"}]}]"#;
        let blocks = parse_blocks(Some(raw));
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].hidden, Some(true));
        assert_eq!(blocks[0].files.as_ref().map(|f| f.len()), Some(1));
    }

    #[derive(serde::Deserialize)]
    struct Fixture {
        #[serde(default)]
        start: Vec<Block>,
        events: Vec<HarnessEvent>,
    }

    fn canon(blocks: &[Block]) -> serde_json::Value {
        let mut raw = serde_json::to_value(blocks).expect("blocks json");
        let mut ids = std::collections::HashMap::new();
        rewrite(&mut raw, &mut ids);
        raw
    }

    fn rewrite(value: &mut serde_json::Value, ids: &mut std::collections::HashMap<String, String>) {
        match value {
            serde_json::Value::Array(items) => {
                for item in items {
                    rewrite(item, ids);
                }
            }
            serde_json::Value::Object(map) => {
                if let Some(serde_json::Value::String(id)) = map.get("id").cloned() {
                    let next = ids.len();
                    let mapped = ids.entry(id).or_insert_with(|| format!("id-{next}")).clone();
                    map.insert("id".into(), serde_json::Value::String(mapped));
                }
                if map.contains_key("at") {
                    map.insert("at".into(), serde_json::Value::from(0));
                }
                for item in map.values_mut() {
                    rewrite(item, ids);
                }
            }
            _ => {}
        }
    }

    fn fold_typescript(payload: &str) -> Vec<Block> {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().expect("repo root");
        let script = root.join("scripts/fold-blocks.ts");
        let mut child = Command::new("npx")
            .args(["vite-node", script.to_str().expect("utf8 path")])
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn vite-node");
        child.stdin.as_mut().expect("stdin").write_all(payload.as_bytes()).expect("write fixture");
        let output = child.wait_with_output().expect("vite-node");
        assert!(output.status.success(), "vite-node failed: {}", String::from_utf8_lossy(&output.stderr));
        serde_json::from_slice(&output.stdout).expect("ts fold json")
    }

    /// Every event this reducer knows, against a transcript that already has
    /// history, so the invariant below is tested where it could break.
    fn every_event() -> Vec<HarnessEvent> {
        vec![
            HarnessEvent::SessionStarted {},
            HarnessEvent::UserMessage {
                text: "hi".into(),
                files: None,
                hidden: None,
                from_bot: None,
                letter_id: None,
                letter_kind: None,
            },
            HarnessEvent::SystemMessage { text: "note".into(), letter_id: None, kind: None, confirm: None },
            HarnessEvent::SessionNote { message: "note".into(), kind: None },
            HarnessEvent::ReasoningDelta { text: "hm".into() },
            HarnessEvent::MessageDelta { text: "ok".into() },
            HarnessEvent::MessageCompleted {},
            HarnessEvent::ToolStarted { call_id: "c9".into(), name: "bash".into(), title: "ls".into(), detail: None },
            HarnessEvent::ToolUpdated { call_id: "c9".into(), title: None, status: Some(ToolStatus::Completed), detail: None },
            HarnessEvent::ApprovalRequested {
                request_id: 7,
                name: "bash".into(),
                title: "rm".into(),
                input: None,
                always: None,
                remember: None,
                subagent: None,
            },
            HarnessEvent::ApprovalResolved { request_id: 7, decision: ApprovalResolution::Allow },
            HarnessEvent::QuestionRequested { request_id: 8, questions: Vec::new() },
            HarnessEvent::QuestionResolved { request_id: 8, answers: None },
            HarnessEvent::ReplyQuiet {},
            HarnessEvent::TurnCompleted { usage: None },
            HarnessEvent::SessionError { message: "boom".into(), kind: None },
            HarnessEvent::SessionEnded { code: Some(1) },
        ]
    }

    /// The `messages` table upserts by position, which is only cheap because
    /// blocks are append-only: a block arriving anywhere but the end rewrites
    /// every row after it. Nothing in the type system says so, so this does.
    ///
    /// "Append-only" allows a trailing block to go — an empty streaming reply
    /// is dropped when it settles — so the rule is that the shorter list is a
    /// prefix of the longer one. An insertion in the middle breaks that.
    #[test]
    fn no_event_puts_a_block_anywhere_but_the_end() {
        let history = run(
            vec![
                HarnessEvent::UserMessage {
                    text: "earlier".into(),
                    files: None,
                    hidden: None,
                    from_bot: None,
                    letter_id: None,
                    letter_kind: None,
                },
                HarnessEvent::MessageDelta { text: "earlier answer".into() },
                HarnessEvent::MessageCompleted {},
                HarnessEvent::ToolStarted { call_id: "c1".into(), name: "bash".into(), title: "npm test".into(), detail: None },
            ],
            Vec::new(),
        );
        let before: Vec<String> = history.iter().map(|block| block.id.clone()).collect();

        for event in every_event() {
            let after: Vec<String> = apply_event(history.clone(), event.clone()).iter().map(|block| block.id.clone()).collect();
            let shared = before.len().min(after.len());
            assert_eq!(before[..shared], after[..shared], "{event:?} moved a block that was already written");
        }
    }

    #[test]
    fn apply_event_matches_typescript() {
        let payload = include_str!("../tests/fixtures/blocks-parity.json");
        let fixture: Fixture = serde_json::from_str(payload).expect("parse fixture");
        let rust = run(fixture.events, fixture.start);
        let typescript = fold_typescript(payload);
        assert_eq!(canon(&rust), canon(&typescript));
    }

    #[test]
    fn a_calls_files_land_on_its_row_once() {
        let file = |path: &str| crew_protocol::AttachedFile {
            name: path.into(),
            path: path.into(),
            kind: Some(crew_protocol::AttachedFileKind::Image),
            size: None,
        };
        let blocks = apply_event(
            Vec::new(),
            HarnessEvent::ToolStarted { call_id: "t1".into(), name: "x".into(), title: "x".into(), detail: None },
        );
        let blocks = apply_event(blocks, HarnessEvent::ToolFiles { call_id: "t1".into(), files: vec![file("/a.png")] });
        let blocks =
            apply_event(blocks, HarnessEvent::ToolFiles { call_id: "t1".into(), files: vec![file("/a.png"), file("/b.png")] });
        let blocks = apply_event(blocks, HarnessEvent::ToolFiles { call_id: "other".into(), files: vec![file("/c.png")] });
        let paths: Vec<String> = blocks[0].files.as_ref().unwrap().iter().map(|file| file.path.clone()).collect();
        assert_eq!(paths, ["/a.png", "/b.png"]);
    }
}

/// Adversarial review. Added by review; no production code is touched.
#[cfg(test)]
mod id_reuse_review {
    use super::*;
    use crew_protocol::{ApprovalDecision, ApprovalResolution, HarnessEvent};

    /// `ApprovalResolved` rewrites every block in the transcript carrying that
    /// `request_id`, and `request_id` is `ClaudeLive::next_ui`, which is set
    /// back to 1 at the start of every turn (crates/crew-core/src/turns.rs:723).
    /// So the second turn's first approval rewrites the first turn's — and now
    /// that "Earlier messages" puts old turns back in the reader's hands, this
    /// is something they can watch happen.
    #[test]
    fn resolving_an_approval_does_not_rewrite_the_last_turns() {
        let events = vec![
            // Turn one: approval 1, denied.
            HarnessEvent::ApprovalRequested {
                request_id: 1,
                name: "Bash".into(),
                title: "rm -rf /".into(),
                input: None,
                always: None,
                remember: None,
                subagent: None,
            },
            HarnessEvent::ApprovalResolved { request_id: 1, decision: ApprovalResolution::Deny },
            HarnessEvent::TurnCompleted { usage: None },
            // Turn two: the counter started over, so this is approval 1 too.
            HarnessEvent::ApprovalRequested {
                request_id: 1,
                name: "Bash".into(),
                title: "ls".into(),
                input: None,
                always: None,
                remember: None,
                subagent: None,
            },
            HarnessEvent::ApprovalResolved { request_id: 1, decision: ApprovalResolution::Allow },
        ];
        let blocks = events.into_iter().fold(Vec::<Block>::new(), apply_event);
        let decisions: Vec<Option<ApprovalDecision>> = blocks
            .iter()
            .filter(|block| block.role == BlockRole::Approval)
            .map(|block| block.approval.as_ref().and_then(|row| row.decided.clone()))
            .collect();
        assert_eq!(
            decisions,
            vec![Some(ApprovalDecision::Deny), Some(ApprovalDecision::Allow)],
            "the transcript now says `rm -rf /` was allowed"
        );
    }
}
