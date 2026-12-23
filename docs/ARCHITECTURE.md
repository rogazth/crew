# Architecture

Crew is two processes. Electron is the window. `crewd` is the daemon: it holds the bots, sessions, terminals, processes, transcripts and a SQLite file. The window is only a client, so sessions keep running when it closes.

```mermaid
flowchart TB
  UI["Window (Electron, React)"]
  Daemon["crewd"]
  Store[("SQLite")]
  CLI["claude, codex, opencode, grok"]
  Bridge["Bridge (UNIX socket)"]
  User["crew command"]

  UI -->|"WebSocket"| Daemon
  Daemon --> Store
  Daemon -->|"spawns and streams"| CLI
  CLI -->|"MCP tools"| Bridge
  User --> Bridge
  Bridge --> Daemon
```

```
electron/              the window; connects to crewd, or spawns it in dev
src/                   the React client
crates/crewd/          the daemon process
crates/crew-cli/       the `crew` command line
crates/crew-core/      turns, store, providers, tools
crates/crew-protocol/  the messages; generates src/lib/protocol.ts
```

## The words

These are said the same way here, in what the `crew` command line's caller is told and in every session tool's description.

- **Bot**: a persistent identity with a name, a description, an autonomy, a mailbox and a history. It outlives its sessions.
- **Autonomy**: `auto` or `full`, Crew's own, which the daemon says in each CLI's terms. Auto is the provider's auto mode, whose reviewer asks only for risky actions (opencode has none: Crew lets its edits through and has its commands ask); full runs without asking. A stored `ask` or `edits`, from before Crew had two, reads as auto.
- **Session**: one provider CLI running a conversation, driven over the provider's protocol. It belongs to a bot, to the session that started it, or to the user.
- **Subagent**: a session started with `delegate` to do one job for its parent. Nested, returns its result to its parent, and keeps its conversation, which each of its requests reads again: a message resumes it, and the guidance is one job per subagent (what follows from its job goes to it, a new job to a new one).
- **Independent session**: a session started with `start_session`. It belongs to the user and returns its result to nobody. `launched_by` records who started it and grants nothing.
- **Message**: a letter written with `send_message`. It arrives as a turn, in a `<message from="…" id="…" kind="…">` tag naming the writer (a subagent's result is a `<result>`, which carries as data its `context_used`, the `tokens` its turns for that result read and wrote (cache included, from the usage Crew keeps per turn; absent for a provider that reports none, today Codex and Grok) and the `compactions` in them (absent at 0); its question a `<question>`, its approval an `<approval>`, a routine a `<routine>`).
- **Result**: a subagent's final message of a turn its parent started. It needs no tool.

The window adds four, which the daemon does not use:

- **Agent**: anything with its own transcript that a session started: a native subagent, a Crew subagent or an independent session.
- **Work**: everything a session started that runs beside its turn: agents, shells, monitors and processes.
- **Thread**: one agent's full transcript, opened over its parent's chat.
- **Conversation**: the letters between two bots.

## Where `crewd` runs

Packaged, `crewd` is the LaunchAgent `rogazth.crew.crewd`: closing the window leaves it running, a crash restarts it, and **Crew › Quit Crew and Stop Everything** stops it. It does not start at login, only when Crew or `crew daemon` starts it.

Nothing that ends a part of Crew without asking keeps it down, since an agent's `pkill` can match any of them. A signal to `crewd` exits as a kill (128 plus its number), so launchd starts it again; only `daemon/shutdown` or a `bootout` stops it for good. The packaged app asks `crewd` to watch it (`app/watch`) and says when the user quits (`app/unwatch`): an app that goes otherwise, by a signal, a SIGKILL or a crash, is opened again, also by a `crewd` that went down with it, through `app-watch.json`. A window whose page died reloads. Each comes back a few times at most.

In dev, it is the window's child and stops with it. Linux machines run it as a systemd user service (see [Remote machines](#remote-machines)).

On launch, the packaged app decides from `daemon.json` and a `whoami` on the bridge:

```mermaid
flowchart TD
  Start["Read daemon.json, ask whoami"] --> State{"Daemon?"}
  State -->|"same version"| Use["Use it"]
  State -->|"another version"| Replace["Ask it to exit, start again"]
  State -->|"none, or pid dead"| Boot["launchctl bootstrap, kickstart"]
  State -->|"alive but silent"| Kick["kickstart -k"]
  Replace --> Check{"Up within 20 s?"}
  Boot --> Check
  Kick --> Check
  Check -->|"yes"| Use
  Check -->|"no"| Child["Boot out the agent, run crewd as a child"]
```

While open, the window checks every two seconds and follows a restarted daemon. One Crew and one `crewd` run per data dir.

A turn cut short is carried on, not failed, for every session Crew drives (a subagent, a bot, the user's own). When the provider's process dies mid-turn and Crew did not ask it to (a stop, an exit), `TurnHost::carry_on` relaunches it on the same conversation inside the same turn, so the user, the parent and the letters see one turn that ended normally. When the daemon itself stopped, `settle_open_turns` leaves those sessions `starting` and `TurnHost::resume_interrupted` starts their turn again at boot. A bot or the user's session still carrying a letter the provider had not confirmed is left idle instead: that letter is handed over again (`deliver_waiting`) and is its turn. Either way the model gets a hidden message saying why its turn was cut and asking it to check that an action did not take effect before repeating it. What the provider never confirmed it read, or a first turn with no conversation yet, goes again as it was. A provider that keeps dying is carried on 3 times within 5 minutes, then the turn fails as before.

## Environments

The data dir is the environment: installed app, dev build, linked checkout, e2e sandbox and remote build each have their own, and Crew writes nothing of its own outside it (`crates/crew-core/src/paths.rs`). It holds the database, socket, logs, `trace/`, `media/` and `tmp/`. The work dir holds what the user works in: worktrees and, by default, the Home workspace's folder. `layout.json` in the data dir says where the work dir is. Every process Crew starts gets `CREW_DATA_DIR`, so `crew` reaches the daemon that started it. The provider CLIs' own state (`~/.claude`, `~/.codex`, ...) stays theirs. A second Claude Code account is a second config folder of its own, sharing nothing (`~/.claude-<uuid>`, `crates/crew-core/src/agent_accounts.rs`): a workspace runs on one, its sessions get `CLAUDE_CONFIG_DIR`, and a session's conversation moves to the folder of the account its workspace runs on when its CLI next starts.

## A turn

A turn is one run of a provider conversation. Each provider is a module in `crates/crew-core/src/providers/` that knows how to spawn its CLI and read its stream.

```mermaid
sequenceDiagram
  participant UI as Window
  participant D as crewd
  participant CLI as Provider CLI
  participant DB as SQLite

  UI->>D: start turn
  D->>DB: read the context
  D->>CLI: send the prompt
  CLI-->>D: stream
  D-->>UI: transcript events
  CLI->>D: tool call on the bridge
  D-->>CLI: tool result
  CLI-->>D: turn ends
  D->>DB: persist the transcript
```

All sessions go through `TurnHost` (`crates/crew-core/src/turns.rs`). They differ in what they start from:

| | Starts from | Prompt | Process between turns |
|---|---|---|---|
| Bot | its episode's provider session, or a clean one when the episode is cut | a new session: description, memory, folder, conversation tail; a carried one: the turn's `<turn block="N" date branch/>` heading and any notes of what changed | kept while its cache is warm |
| Subagent | its own provider conversation | an envelope naming its parent | kept |
| User's session | its own provider conversation | the `<session>` prompt, after the user's CLI's own: that the user drives it, who else may write to it, its workspace and its tools | kept |

A kept process is released after a failed turn or 30 idle minutes, and the next message resumes the conversation by its provider id.

Every prompt Crew injects is built from tags, never markdown headings: `<bot>`, `<subagent>` or `<session>` as the root, a block per layer inside it (`<description>`, `<workspace>`, `<conversation>`, `<memory>`, `<turns>`, `<handing_off>`, `<tools>`, `<processes>`, `<browser>`), and, in a turn, `<history>` (the tail of a cut episode), `<turn block="N" date="…" branch="…"/>` with the notes under it (`<description_update>`, `<workspace_update>`, `<memory_update>`), and the letters (`<message>`, `<result>`, `<question>`, `<approval>`, `<routine>`). `crates/crew-core/src/prompts/tag.rs` holds the names, the only list of them. What is not Crew's (a description, a rule, a letter) goes through `tag::body`, which turns a closing tag of ours into `<\/name>`, and its names through `tag::attr`, so it cannot end the block that holds it. Grok's history reader drops a user message that opens with `<`, except one that opens with a tag Crew writes (`tag::opens_with_tag`): a session of the user's opens with its `<session>`, and without the exception it would look empty and be cleared as disposable.

### What goes where

Every agent hears how Crew works in the same place, its system prompt, and in the same order: what Crew is and who the reader is, the `<workspace>`, what is only its kind's, and `<tools>`, `<processes>` and `<browser>`, which are the same words for all. `crates/crew-core/src/prompts.rs` holds them.

- **The system prompt**: what holds for the whole conversation.
- **A tool's description**: how to use that tool.
- **A note at the start of a turn**: what changed since the prompt was written.
- **A tool's answer**: what is so right now. The processes and the subagents are not listed in any prompt, where they would be stale: `list_processes` and `list_peers` have them.
- **The MCP server's `instructions()`**: one line that points to the prompt. Claude cuts them at 4096 characters, and opencode's one server cannot tell the sessions of a folder apart. Only a caller from the `crew` command line, which has no prompt of Crew's, is told the words and the tools there.

`everyone_is_told_the_same_base_in_the_same_place` (`turns.rs`) builds what each kind is told on each provider and fails when a piece is missing or differs, and `prompt_budget.rs` holds each text's size and snapshot.

### The prompt a conversation keeps, and what changes after it

A provider caches the prompt it was given, so a session keeps the system prompt its conversation began with (`session_prompts`, `crates/crew-core/src/prompt_state.rs`) and every process or turn that carries the conversation on is handed that same text: Claude's `--append-system-prompt` on a relaunch, Codex's instructions on every turn, opencode's instruction entry and Grok's `session/new` `_meta.rules` when they open a session (a Grok before 1.0.112 drops the rules in silence, so it gets the text ahead of its first message, unless that message is a command). The row is for one provider conversation. When the session's conversation is another (the provider or model changed, the episode was cut, the CLI began a new one after `/clear`), the text is written again from what the user has now. A session of the user's from before it had a `<session>` prompt gets it once as it carries on, in Claude and Codex; opencode and Grok read theirs only as a conversation begins, so there only a new one has it.

What the user changes afterwards is not a new prompt: the next turn opens with a note, only of what changed, which replaces what the prompt says. A bot is told of its name and description (`<description_update>`), the workspace's description and rules, whole (`<workspace_update>`), and its own memory, as the entries added, edited and removed with who wrote them (`<memory_update>`; making a learned entry the user's is an edit, because the digest holds the origin). A subagent and a session of the user's are told only of the workspace. The row keeps a digest of each part (`seen`) and compares at the start of each turn. What a bot changed itself with `update_description` and `memory` moves `seen` with it, and is not told back. A bot with no description, in its first conversation with the user (no message of theirs before this turn, and the user is in it), also gets a `<first_turn>` note asking it to write its description when the exchange is done; it is not part of `seen`, so no later turn repeats it. The date and branch are not in the prompt: they head every bot turn, in `<turn>`. Notes of a bot go under that heading; for the others they go ahead of the message, in the block before a skill's slash, and a turn that is a command leaves them for the next. A message that joins a turn already running carries none.

What a turn's notes make the session know is written when the provider reads the turn, not when it is dispatched: a turn that fails or is stopped first leaves them to the next. The row also keeps the parts the text was written with (`base`). A compaction, or the CLI moving to a new conversation under the same text, loses the notes, so `seen` goes back to `base` and what changed since the text is said again. For Claude the compaction says them at once: every Claude Crew launches registers a `SessionStart` hook (`matcher: "compact"`, `timeout: 10`) in its `--settings` that runs `crewd --hook`, which asks the daemon (`hook/session_start`, `TurnHost::compact_hook`) for the notes, as `seen` back at `base` would give them, marks them told and prints them as `additionalContext`; the model reads them right after the compaction, in the same turn. Crew sees the hook end (`system/hook_response`, `hook_name: SessionStart:compact`, `outcome: success`) before the `compact_boundary` of that compaction, and only then leaves `seen` where the hook put it. Without that (the daemon did not answer: the command exits 1, `outcome: error`, and the turn goes on) `seen` goes back to `base` and the next turn says them, as it does for Codex, whose compaction has no hook.

A bot's chat and a session of the user's also hear of their plan: a `<usage_update>` note as a window passes 75% and then 90%, with when it resets and whether it lasts at the current pace. It opens the next turn, or steers into the running one where the CLI takes it (`crates/crew-core/src/turns/quota.rs`; the pace is `usage/pace.rs`, from the readings of the last hour). The model's own weekly window is left out, and a session is told only of what is crossed after it was first looked at. It never stops work.

### A bot's episode

A bot carries one provider session on, an episode, while that costs less than starting another (`crates/crew-core/src/bot_episode.rs`). Before each turn Crew decides:

| Before the turn | Then |
|---|---|
| no episode, the last turn failed, or the model, effort or folder changed, or the template did (Crew's own prompt text, the harness or the tools: not what the user wrote) | cut |
| context past the cap: the least of the setting (`bots:context-cap`, 200k by default, 100k to 1M), 90% of the model's window, and 90% of where its provider compacts by itself when that is known; unless the cut that began the episode left it near the cap, in which case it has to outgrow by 25% what it was right after that cut (`Episode.after_cut`, the context after the episode's first turn, kept in `bot_episodes`), or reach the model's window or where its provider compacts, which cuts whatever the margin | cut |
| idle less than the cache's window | carry on |
| idle past the window, under 50k tokens of context | carry on: writing it again costs about a new session's prefix |
| otherwise | cut |

A cut lets go of the provider session and its process, says why in the chat, and the turn starts a clean session with the tail, as every bot turn once did. Crew never lets a provider compact a bot: the cap is under every provider's own threshold, which stays as a safety net for a turn that grows past it. (Claude's 200k window compacts near 167k, so its cap lands near 150k; a 1M model is held by the setting.) The 25% margin exists for a bot whose prompt and tail alone are most of the cap: without it every turn would cut and start a new session again. An episode from before `after_cut` was kept has none, and is cut at the cap.

A subagent is the opposite: nothing cuts it, so its provider compacts it, where it would compact a session of the user's. Crew sets no window of its own. A compaction goes on inside the turn, which does not stop, so a job that never fits could compact for good: at every third compaction in one job (`mailbox::COMPACTIONS_TOLD`) the parent gets a `notice` letter, which wakes it or goes into its running turn, and a `delegate` with `wait` returns with `status: running`. The parent decides: leave it, narrow the job, or stop it. A notice still waiting is dropped when a newer one comes or the turn ends.

The window is how long the provider keeps its prompt cache after the last request, less a minute:

| Provider | Window |
|---|---|
| Claude | the lifetime its last write was given (`ephemeral_5m` or `ephemeral_1h`); bots ask for an hour (`CLAUDE_CODE_PROMPT_CACHE_TTL=1h`), and subagents, which work without pauses, for five minutes (`5m`), as Claude's own do |
| Codex | 25 minutes on GPT-5.6 and later (OpenAI keeps a prefix at least 30), else 4 |
| Grok, opencode | learned, from 4 minutes |

A learned window grows when a small episode carried on past it finds its cache still warm, and shrinks when one carried on within it finds the cache gone (`cache_windows` in the store). A bot's idle process goes when its window closes.

## The `/` menu

What a session's `/` lists is one catalog per session, built by the daemon (`crates/crew-core/src/commands.rs`) and pushed to the window as `commands-changed` (`src/lib/slashCommands.ts`). It is curated, not the CLI's whole list:

- **Crew's actions** run when picked and leave nothing in the draft: `model`, `effort`, `access`, `fast` (only where the provider offers it) and `reload`. `reload` answers to `/restart` too. It lets go of the CLI so the next message starts it again on the same conversation, reading skills, plugins, settings and servers afresh. It writes nothing in the transcript (a toast says it was done), waits for the reply to finish, and asks first when background work would stop with it.
- **The provider's commands** are only `compact` and a short list per provider (Claude `goal`; Codex `review`, `goal`). Any other is hidden from the menu and still runs if typed in full. A command only works as the message's first word, so mid-message the menu offers skills and Crew's actions alone.
- **Skills** keep the place their reader gave them. Those that came with the CLI wait behind one closed row until it is opened or something is typed.
- **Who has what:** sessions and subagents have all of it, `/reload` and `/compact` included. A bot has Crew's actions without `reload` and none of the provider's commands: it starts a new conversation by itself when its context goes cold or fills.

## MCP servers added while a session is open

A server the user adds, changes or removes in their CLI's config reaches the sessions already open at their next message, with no `/reload` and no line in the transcript. Before each turn the session compares a fingerprint of the files that name the servers (`crates/crew-core/src/mcp_config.rs`, kept in `Launch.mcp_config`) with the one its process last read. It fingerprints the servers, not whole files, because Claude rewrites `~/.claude.json` and Codex `config.toml` for their own reasons and a hash of them would change on every turn. A bot is in it too.

| | Reads | On a change |
|---|---|---|
| Claude | `~/.claude.json` (`mcpServers` and the folder's `projects[cwd].mcpServers`; `<config dir>/.claude.json` under an account or `CLAUDE_CONFIG_DIR`), every `.mcp.json` from the folder up | `reload_plugins` on the kept process, before the message (`Change::McpConfig`) |
| Codex | `$CODEX_HOME/config.toml` and `.codex/config.toml`, their `[mcp_servers.*]` tables | `config/mcpServer/reload` on the kept thread |
| opencode | `opencode.json[c]` in `~/.config/opencode`, the folder and above, `.opencode/` | `location/reload` of the shared server, once per folder and run (what the server last read is kept there, not per session); while another session has an ask open or a turn running, it waits for the next message |
| Grok | `~/.grok/config.toml`, `.grok/config.toml` (`[mcp_servers.*]`) | no request reads them again: the session is opened again on its conversation, and only when nothing runs in its background (grok's own record: calls with a task id until `task_completed`) |

A reload that fails or waits leaves the old fingerprint, and so does one of Claude's within two seconds of a write to its config (the CLI keeps the file for about a second), so the next message tries again; nothing is relaunched for it. The state of each server is in the MCP panel, which is read again after the reload. A project's `.mcp.json` servers keep the approval Claude asks for them: the reload changes no approval setting. (Measured headless, where Claude connected a new `.mcp.json` server without asking; what it asks in an interactive session was not measured here, and the panel shows it if it asks.)

**What `reload_plugins` re-reads in Claude** (measured on 2.1.x, with the CLI Crew launches: stream-json, `--permission-prompt-tool stdio`, a scratch `CLAUDE_CONFIG_DIR`, a stub MCP server, `mcp_status` after each step):

- A server written to `.claude.json` (user scope or local scope) or to a project `.mcp.json` after the CLI started is not in `mcp_status` until `reload_plugins`; right after it, `mcp_status` says `pending` and then `connected` a few seconds later. So Crew needs no relaunch.
- A server changed in the file is applied by the next `reload_plugins` and one removed leaves the list: both fail only if the reload comes within about a second of the write (the CLI caches the file for that long). The user's edit comes well before their next message, so one reload is enough.
- The CLI's `mcp_status` list is kept at the end of each reload by `ask_claude_mcp`, which asks again until no server is `pending`.

**Cost.** A change of tools rewrites the session's whole prompt cache at its next message, in every open session. That is accepted: it happens once per edit of the config and only in the sessions that were open. A message with the config as it was reloads nothing.

## System lines

A note in a transcript is a `system` block with a `kind` set by whoever writes it (`NoteKind` in `crates/crew-protocol/src/blocks.rs`): `error` (something failed), `note` (one quiet line worth reading) or `quiet` (kept because a position or a later reader needs the block, and said nowhere). Every reader decides from it: the window drops a `quiet` line and moves its `usage` to the block before (`tidyNotes`), `read_session`, a bot's history and search leave it out, and the reducer in `src/lib/blocks.ts` sets it as the daemon's does. A block with no `kind` was saved before there was one: the window tells it by its words (`QUIET_NOTES`), and every other reader says it. A new notice is written with a kind, in one sentence of plain words: no "turn", "session" or "Crew" as the subject.

## A bot's quiet reply and its bubbles

A bot with nothing to tell the user answers exactly `NO_REPLY` (another bot only acknowledged, a routine found no news). `is_no_reply` (`crates/crew-core/src/blocks.rs`, mirrored by `isNoReply` in `src/lib/noReply.ts`, one table of cases in both tests) takes the spaces, the `*`, `_`, backticks and quotes a model wraps it in, and a closing full stop; the marker next to other words is an ordinary reply. When a bot's turn completes (`settle_turn`, `Driven::Bot` only: a subagent's or a session's `NO_REPLY` is their result), the daemon emits `reply.quiet`, and both reducers set the turn's last reply `hidden` (the block stays put, as `hide_duplicate_reply` leaves one) and move its `usage` to the step before it when that step is the turn's and has none. The turn ends `idle` and not `done`, so it leaves no unread mark and no banner. Every reader skips a hidden reply: the chat (which also holds back a reply that is still streaming and could become the marker, so no bubble flashes), search, `lastReply` for the banner, `read_session` (the numbering keeps the gap) and the history tail of a bot (`working_set::parts`). The marker is stored as the bot wrote it; nothing of the turn is shown but its steps.

A bot may also write to the user in the middle of a turn: `send_message` with `to: "user"` (`say_to_user` in `crates/crew-core/src/session_tools.rs`). Only a bot may: a subagent's last message is its report to whoever started it, a session's words are its own chat's, and the user has no one to write to. It is no letter: the daemon applies `message.sent`, which both reducers turn into an assistant block marked `sent` (`Block.sent`), written to the transcript at once (so it is in the bot's history and `read_session` like a reply, and its bubbles are cut by `---` the same way). The window draws it where it came, though the chat hides every other message that is not the turn's answer (`dmTurns`), and the turn's answer is the last text that is not a `sent` one. The banner goes out when the message is sent (`turnRuntime.onHarness`), not at the turn's end; the row is marked unread (`done`) only when the turn ends. Text sent as the quiet marker (`NO_REPLY`) is refused: the marker is how the turn ends, and when it ends so after a sent message, `settle_turn` hides only the marker, leaves the row `done` (the sent message is the reply) and the window announces nothing more (`endedQuiet`). Text the bot wrote between calls in such a quiet turn is not drawn either (`quietNarration`). The bot prompt asks for one short `send_message` to the user before a job that takes tools, so the chat is not silent until the answer.

A bot's reply may be several bubbles, cut by a line of three or more hyphens from column 0 (`src/lib/markdownRuns.ts`). Where there are no bubbles to draw (a bot's history tail, `read_session` of a bot) `join_bubbles` reads them as paragraphs, with the same fence rule as `joinBubbles`; a session's own `---` is left as it wrote it.

A message to the user may offer choices: `send_message` with `options` (2 to 5, each `{label, description?}`) puts them on the block (`Block.choices`, through `message.sent`). Nothing waits on them and nothing is stored beside the block, so they outlast a restart and work the same on every provider: this is not the blocking question card, which a bot does not have. The window draws them under the message (`ChoiceList`) while no visible user block comes after it (`openChoices`); a click sends the label as the user's own message, by the composer's path, and the letters A to E answer the newest list when no text field has the keys. When the last message and its choices do not fit, the view stops once at the top of that message instead of the foot (`tallOffer`). The history a clean session is given says what was offered (`working_set`).

## A bot's first message

A bot the user makes in the window speaks first. The window passes `greet: { locale }` to `session_create`, and `TurnHost::greet` starts a hidden turn in the bot's chat, on its own model, with a `<first_message>` note (`prompts::first_message`): greet in one line and ask what it will be used for, or, with a description, say what it does and offer where to start, as choices on a message to the user, then `NO_REPLY`. The note carries what the system prompt does not show (the other bots, the connector accounts, the window's locale), and the bot starts no work in that turn. Nothing else greets: `create_bot`, `crew bots create`, an edit, and any `session_create` without `greet`; `CREW_NO_GREETING=1` makes the daemon ignore it (the e2e harness sets it). It only starts for a bot with an empty transcript, no turn and nothing in its box. The greeting is not the user talking, so their first message to a bot with no description still carries `<first_turn>`; one written while the greeting runs is not steered into it (`TurnHost::greeting`, refused in `steer_files`) but waits and opens a turn of its own. The note is the app's, so a clean session's history leaves it out (`working_set`). A greeting that fails leaves no error and the row `idle` (`settle_turn`, told by `is_greeting` from the transcript), except for a lapsed sign-in, which shows and whose login sends the greeting again. Until something drawable is there and with no turn running, the chat shows its first screen (`showsNothing`).

## Routines

A routine is a standing order of one bot: a name, a job, a schedule, and a history of runs (`crates/crew-core/src/routine.rs`, fired by `scheduler.rs`). A run does not happen in the bot's chat. It happens in a conversation of its own, and the chat gets only what the run says.

**Where a run lives.** `session::create_run` makes a hidden session row of kind `routine` for the run (`run-<run id>`, `bot_id` the bot's, so its name, description, memory, autonomy and folder are the bot's) on the provider, model and folder the bot has now. No list reads it, the daemon sends no event of it to the windows (`session::is_run_id`), search skips it, and it is deleted when the run ends (`TurnHost::end_run`), or swept at boot. `driven` takes it as a bot's turn without a bot's episode: no cut, no tail, no header, a fresh provider session every run (there is no cache to keep warm), so a run never touches the chat's session, its episode or its `<history>` tail. A hidden turn cannot ask: an approval is denied and a question dismissed as soon as it is raised (`Scheduler::decline_asks`), and the run says in its message what it could not do. A run does not `delegate` (`Audience::EVERYONE_BUT_RUNS`): it is not in the run's tool list, the call answers with why, and the prompt does not name it, because the run ends before a subagent's result would come back and it would land in the chat with no context. Nor does it have `create_bot`, `save_routine` or `delete_routine`, which only the user asks for and nobody is there to: it suggests them in its message. The lists of every other caller are unchanged. A run speaks to the user only of what it found, never of its reports, notes or earlier runs. It is skipped only while the same routine's last run is still going; the chat being busy holds nothing back.

**What it is handed.** The bot prompt for a run (`prompts::routine_run`: the same bot and memory, told what a run is, with no history, no turn headers and no line to the user before the work), and one turn, the `<routine>` envelope (`routine::wake_prompt`): the job, the last two reports of this routine (800 characters each, `<earlier_report>`) with the rule not to repeat what they said, and its notes (`<notes>`). The snapshots `routine_run_*` and `routine_wake` have their own caps in `prompt_budget.json`.

**Notes.** `routine_notes` replaces the routine's notes whole (4000 characters; past it the call is refused, not cut). It is a tool and not text at the end of the reply because a run that has nothing to say must still be able to keep where it stopped, and its notes survive a run that fails. Only a run is listed it: its caller is `Caller::Routine` (`CallerKind::Routine`, `Audience::ROUTINE_RUN`), which is the bot for every other tool (memory, `read_session`, connectors, browser) and also has it. No other kind's tool list or description changes. On opencode the shared server lists a core to every session and the tool is not in it, so a run finds it with `tool_search`.

**What it says.** At the end, the last assistant text is the run's message. `NO_REPLY` publishes nothing and keeps no report. Otherwise `Scheduler::publish` applies `MessageSent` to the bot's transcript: a bubble like any other (`---` cuts bubbles), no row and no notice (point 18), unread and announced like any message of the bot's (the row goes `done` when it was idle). `send_message` to the user is refused in a run: it says one thing, at the end. The text is kept as a report (`routine_reports`, the newest 10 per routine). The chat's own conversation reads it as the history it is: a bot that starts a clean session finds it in its tail, and one that carries its session on is told once under the turn's heading (`<routine_report>`, `TurnHost::routines_said`). If the run needs something from the chat it searches or reads it with `read_session` on the bot, which a run does as the bot.

**Failures and old data.** A run that fails says why on its history line (`error`) and nothing in the chat. A run the daemon was in the middle of when it stopped ends as failed at boot (`routine::fail_unfinished`). Schema 62 adds `routines.notes` and `routine_reports`; routines from before start with none, and old `runs_json` lines read as they did. There is no per-routine switch to run in the chat: reading the chat with `read_session` covers it.

## Changes that wait on the user

An agent that asks for a change to the workspace (its description or its rules) without full autonomy does not block: the tool answers at once that it is pending, and `confirmations::ask` (`crates/crew-core/src/confirmations.rs`) keeps a row in `confirmations` and a card in its chat. The card is a `system` block of kind `note` with a `confirm` (`BlockConfirm`), so every reader that does not draw cards (`read_session`, search, an old window) reads it as the note its `text` is; `HarnessEvent::SystemMessage` carries it, and `confirm.resolved` settles it. The window draws it from the fields (`src/lib/confirmCopy.ts`, `ConfirmCard.tsx`): while pending it sits at the foot of the chat, and settled it returns to its place as a `decision` row. Nothing expires: the user answers with `confirm_answer`, which applies the change only if what it replaces is still what the agent saw (`before`), else the card reads `stale` and nothing is touched; a second answer to a settled card changes nothing. A new request for the same target replaces the pending one; an `add` never does. The row is written first and the card follows it. The sidebar shows a session with a pending card as needing input (`Session.pendingConfirms`), and the agent hears each outcome once, at the start of a later turn (`untold` and `told`). With full autonomy there is no card: the change is made. What an agent changes of its own, its description and its memory (the user's entries and the learned), is made at once with Auto as with Full and asks nobody (`tools::update_description` and `memory` write directly; the only barrier is `rules::typed_by_user`, below). The `description` and `memory` kinds of `confirmations` stay only for a row an earlier build left pending, which `confirmations::settle_own` answers at startup. The protection prevents mistakes, not a malicious bot: with a shell it can call the `crew` CLI as the user.

## A bot's memory

A bot's rules are its memory: one list in `bot_rules`, each entry with an id (`m3`; `r3`, what it was called, still finds it) and an origin in `source`: `user` (the user's decision, or what they told the bot to remember), `learned` (what the bot noticed) or `dreaming`. Any other value, `bot` and `notes` from before the memory included, reads as the user's, so an `INSERT` that forgets its origin fails toward the protected side (`crates/crew-core/src/rules.rs`). The user's entries have no cap and win over the learned; the learned hold 200 entries or 8,000 characters between them (`LEARNED_MAX_*`), and a write over the cap is refused with a line the bot can act on. The workspace's rules (`w3`) are a separate table and always the user's.

The tool is `memory` (`add` with an `origin`, `edit`, `remove`; the CLI keeps `crew bots rules` as an alias). Protection is in code, not in the prompt: a bot may save an entry as the user's, or change or remove one, only in a turn the user wrote in, which `TurnHost::user_wrote_this_turn` answers from a set marked at the user's own doors (`start_by_user`, a letter whose sender is the user, a steer by the user, a sign-in retry of their message) and cleared when the turn ends, never inferred from the shape of a `TurnStart`. The change is then made at once, whatever the autonomy: there is no card, so this guard is the only barrier (a test covers it under Auto and Full). Each change leaves a `note` in the chat and a `session_changed`, which is what makes an open bot dialog read its list again (`useRules`). The guard stops mistakes, not a bot with a shell: through the `crew` CLI it is the user as far as `caller.rs` can tell.

The window shows one list (`MemoryCard.tsx`) with a badge on each entry, "From you" or "Learned" with its day, and offers edit, remove and, on a learned one, "Keep as mine" (`own` in `bot_rules_save`).

Overnight a bot tidies its own learned memory (`crates/crew-core/src/dreaming.rs`). It is mandatory and internal: there is no setting per bot, nothing is written in the chat and nothing is undone from the app. A daemon tick every 10 minutes (`DREAM_EVERY`, first after 5) asks `dreaming::due` for the bots on Claude or Codex whose user typed something after the cursor (`to_block` of the last `ok`, `empty` or `undone` row of `dream_passes`), not tidied since the last 3:00 local (`boundary`), and quiet: the user wrote nothing in that bot's chat for 30 minutes (`QUIET_MS`). It runs only between 3:00 and 8:00 local; a machine that was off or asleep through the window runs it at the first tick after waking (catch-up: the daemon notes the last tick it heard inside a window in `app_state` `dreaming:awake_at`, and a window with none is the one slept through), and a bot that was in use all through the window waits for the next night. A failed run is retried 30 minutes later and however many fail, with no limit and no switch that goes off; only the latest failed row is kept so failures do not push the runs that changed something out of the 30 kept. A bot with a turn running waits for the next tick. `TurnHost::dream` reads the user's messages and the bot's replies after the cursor (40,000 characters at most, the newest first) and the memory, and runs the provider's cheap model with no tools (`crates/crew-core/src/oneshot.rs`: for Claude `claude -p --output-format json --json-schema` with `--tools ""`, no MCP, a `PreToolUse` hook that blocks everything but `StructuredOutput`, no token, no session persistence; for Codex the isolated `codex exec` of `titles.rs` with `--output-schema`). The model takes up to two minutes, so right before applying `dream` looks again: if a turn of the bot is running or the user wrote since it read, the pass is dropped with nothing written (not even a failed row) and the next tick retries once the user is quiet. The answer is operations (add, edit, remove by id), never text that replaces the memory. Crew checks each one and drops the invalid ones, not the run: only learned entries are touched, never the user's; a new entry must quote words the user wrote in what was read (12 characters at least); at most 6 are added and a fifth of the learned removed; nothing that reads like a credential is written or touched; the learned cap holds. The valid ones are applied in one transaction with a row of history (`apply`), against the memory as it was when the run began, so an entry the user changed meanwhile is left alone. The bot learns of it as a `<memory_update>` at its next turn, like any change it did not make. An answer that is not the schema, an error, or a timeout is a failed run that changes nothing. The use of the run is in the trace (`dream.finished`) and in `dream_passes.usage`, not in any bot's.

### The workspace's description and rules, from a session

A workspace says things for everyone who works in it: a description (what the project is) and rules (`w3`, the orders). The user writes both in the workspace's settings, and a session writes them too when the user asks, with two tools for bots and the user's own sessions (`update_workspace_description` and `workspace_rules`, `add`, `edit`, `remove` by id; the CLI is `crew workspace`). A subagent has neither. Where an order goes is said in four places and no more: the two tools' descriptions (each says what goes in it and what goes in the other), one line in `<memory>` of the bot's prompt and one in `TERMINAL`: how anyone works here (git, commits, language, how to reply) goes to the workspace's rules, what is about one bot's own work or way of being goes to that bot's memory. The `<workspace>` block says it is for everyone here (you, the other bots, subagents and the user's sessions) and `<memory>` says it is yours alone; the scope line is left out of the digest (`prompts::workspace_digest`) so adding it told no session the workspace had changed.

The guard is the memory's: every entry is the user's word, so a tool writes only in a turn the user wrote in (`user_wrote_this_turn`), and without full autonomy the change waits on a card (`confirmations::Proposal::Workspace*`, kinds `workspaceDescription` and `workspaceRules`), revalidated against the text it replaces when the user answers. The card's title says it is for the whole workspace, which is where the user can tell it went to the wrong place; with full autonomy the chat says "Saved for the whole workspace: …" instead (`workspace_edit.rs`, which is also what a confirmed card runs). The session that wrote knows it (`prompt_state::absorb_workspace`, only if it knew the workspace as it was), and every other bot, subagent and session of the user's hears the change as a `<workspace_update>` at its next turn. A session of the user's asks for confirmations too, so the outcome of one is not put in front of a command (`params.command`): it waits for the next message.

The icon has the same gate and its own tool, `set_workspace_icon` (`from`: `auto`, `repo` with `path`, `upload` with `file`, `initials`; kind `workspaceIcon`). The tool reads the image when it is called, and the card keeps a copy (`<data>/workspace-icons/proposed/`, named by its hash and dropped once no card waits on it), because the agent may change or delete its file meanwhile: what is applied is what the user saw, kept as an upload when the file no longer holds it. A file of the workspace is one in the folder its sessions start in, in its own folder or in one of its repositories, links followed (`workspace_icon::Places`); one in a worktree is copied, since the worktree goes one day.

## Sessions a caller starts

`delegate` starts a subagent. Its result wakes the parent, or answers a `wait: true`. What a subagent's own CLI asks goes to whoever can decide it, and wakes the parent only when that is the parent: a question always does (the parent wrote the task; if it does not know, it asks the user with its own question tool), an approval only when the parent runs with full autonomy, which allows or denies it. An approval the parent cannot decide, or anything a paused parent would sit on, goes to the user instead: they are notified in the chat they drive, however deep the subagent, and a `wait: true` on it returns `waiting_for_user` at once. Either way the card stays on the subagent's transcript, and the first answer counts. The event says whom it asked (`asksOf`), so the chat's agent clip counts as needing the user only what is theirs; it opens upward into a row each, with Deny and Allow for an approval or a request for the user's browser, while a question opens its agent. At start, questions and approvals still waiting in a box are disposed: their subagent asks again as it carries on.

```mermaid
sequenceDiagram
  participant P as Parent
  participant D as crewd
  participant C as Subagent CLI

  P->>D: delegate
  D->>C: first turn
  C-->>D: stream, process stays up
  D->>D: record the end of the turn
  alt wait: true
    D-->>P: the result
  else no wait
    D->>P: a turn holding the result
  end
  P->>D: send_message
  D->>C: next turn, same process
```

Limits: a subagent may `delegate` in turn, at any depth, but not `start_session` or `start_sessions`: those open a tab the user sees. A subagent's autonomy is at most its parent's. A parent has no cap on how many it starts. A subagent that delegated returns its result up only when it ends a turn with nothing it started still running (working, waiting on an answer or approval, or with letters on their way, or their results waiting to start its next turn), so its parent hears one result, not one per turn; a grandchild's result, question and approval go to the subagent that started it, which decides an approval by the same rule as a bot (its autonomy is full). `stop_session` ends a subagent's own children first, deepest first, and a subagent may stop only what it started. `read_session` reads any session in the caller's workspace, subagents included; only the session a subagent returns its result to advances what it has seen of it. An idle subagent's process is let go after 30 minutes; the subagent stays, and a message resumes it on its conversation, as it does one stopped with `stop_session`.

## Writing to each other

`send_message` writes to any bot or session in the workspace whose autonomy is not higher than the caller's. The user is exempt, and a subagent may always write to its parent. A bot alone may write to the user with `to: "user"`, which is a chat message and no letter (see "A bot's quiet reply and its bubbles").

```mermaid
sequenceDiagram
  participant A as Writer
  participant D as crewd
  participant M as Mailbox
  participant B as Reader

  A->>D: send_message
  D->>M: insert the letter
  alt reader idle
    D->>B: start a turn with the sender on it
  else reader mid-turn
    D-->>A: delivery: queued
    B-->>D: turn ends
    D->>B: waiting letters, as one turn
  end
```

`send_message` steers by default: it writes into the running turn where the CLI allows it (`steer: false`, or `crew send --queue`, holds it until the turn ends). A steer from a session counts toward the pause like the turn it spares would, and a paused session queues it instead. A letter stays claimed until the provider confirms it read it, so one a stopped daemon never delivered goes back in the box. A session pauses after 20 turns in a row started by letters, until the user writes; letters from its own subagents do not count, as a subagent and its parent looping still stop on the subagent's side.

## Turns that start by themselves

A bot's chat and a session of the user's can take a turn nobody wrote (`crates/crew-core/src/wakes.rs` keeps when, in `app_state`, so a restart loses none; `turns/waking.rs` starts it, on the scheduler's tick):

- **The plan's 5-hour limit cut a turn.** The turn is not a failure: the session waits, letters queue, and a minute after the reset it carries on where it was. A message from the user, or Cancel at the foot of the chat, ends the wait. The weekly limit, and any other, fails as it always did. A subagent never carries on by itself: its parent is told which ones failed meanwhile and decides.
- **It asked to be woken.** `wake_me` sets one turn with a note, up to a week away. A bot or session holds one at a time; it counts toward the 20 turns in a row that pause a session, and the user can cancel it at the foot of the chat.

`usage` answers what each plan has left, for whoever can start sessions.

## Who is calling

Every bridge request carries a token, and the token alone says who is calling (`crates/crew-core/src/caller.rs`):

- **A bot or session**: a token minted for its process or turn. A routine's run has one of its own hidden session, and speaks as its bot (see Routines).
- **opencode**: one shared server, so a host token that can only list tools. The bridge takes the session id opencode puts on each call, and only for ids Crew bound on that run.
- **The user**: `userToken` in `<data-dir>/daemon.json` (0600), which the `crew` command reads.

This is policy, not isolation. Everything Crew starts runs under the user's UID and could read `daemon.json`. A session keeps its identity because its tools use its own token, and `crew` inside a session never falls back to the file.

Tools reach models through an MCP server (`crew mcp`), and each answers according to the caller. The `crew` command is a client of the same bridge: each tool declares its command in `Tool.cli`, and `crates/crew-cli/src/commands.rs` builds the tree from those, so the CLI and MCP cannot drift apart.

### What a turn is shown of the tools

The tool list is paid for in every request of every session, so what it holds is kept short and fixed:

- **Claude** keeps the tools `tools::on_demand` names behind its own tool search: each is listed by name and marked `anthropic/alwaysLoad: false`, and the schema arrives with the first search.
- **opencode** puts every tool of a server in every request, so its server (`crewd --mcp --defer-tools`, set in `providers/opencode.rs`) lists a core (`tools::opencode_core`: `list_peers`, `send_message`, `read_session`, `delegate`, `memory`) and `tool_search`. A search (`tools::search_tools`) ranks the tools the caller may call by name and description and answers their names; the server keeps them, lists them from then on and sends `notifications/tools/list_changed`, which opencode answers with a new `tools/list` in the same turn (measured on 2.4.3). One server serves a folder, so what one session loads is listed to all of them there.
- **Grok** defers the tools of every MCP server by itself (its own `search_tool` and `use_tool`; measured on 1.0.97: sixty more tools did not change a request's size). It does not re-list after `list_changed`, so Crew sends it the whole list. **Codex** has a tool search of its own.
- **The models** are not in any schema: a list that changes when a model ships would change every tool listing and cost each open session its prompt cache. `list_models` (deferred) answers them, with the efforts each provider takes, and the `model` and `effort` parameters point to it.
- **`list_peers`** answers one JSON row per line: the bots, the caller's own subagents that have not exited and the busy sessions, with `hidden` counting the rest. `filter` (`bots`, `subagents`, `sessions`, `all`) and `q` reach them, `limit` and `cursor` page. A row leaves out `worktree` for the main checkout and `write` when true. For the caller's own subagents it adds `context_used`, and `tokens` and `compactions` over everything they have done (the result envelope says them for the last work only).

`crates/crew-core/tests/prompt_snapshots/tools_list_*.txt` and `prompt_budget.json` fix the sizes; `tools_list_opencode` is opencode's first request.

## Drafts

What is being written in a composer is never only in the window's memory (`src/lib/drafts.ts`, `src/hooks/useDraft.ts`). Each composer has a key in this Mac's `app_state`, also for a workspace on another machine: `draft:session:<sessionId>` for a session's, `draft:start:<workspaceId>` for a start screen's, Home's included. The value is `{ text, files, picked?, at }`; an empty draft deletes its key, and whitespace alone is empty. A change lands in memory and in a journal in the window's localStorage as it is made, and in the daemon once the typing pauses (400 ms) or the page is about to go; the journal's copy is removed when the daemon has answered, and at boot one newer than the daemon's is written to it. The stored drafts are read at boot, again every two seconds until one read succeeds, and nothing is written to the daemon before that, so a draft it holds is never overwritten unread: what was typed meanwhile stays in the journal, and when the stored draft arrives the composer keeps both, the stored one first.

Sending does not destroy the words. The composer empties and the message is kept, still stored under the same key, as one on its way, until the daemon has accepted the turn (`send`'s `taken`, `pass`'s answer); refused, it returns to the composer in front of what was written since, and several refused come back oldest first. What the start screen sends becomes the new session's draft on its way the moment the session exists, so a window lost before the first turn finds it in that session's composer. A draft read back loses the attached files that are no longer on disk.

The daemon deletes a session's draft with the session and a start screen's with the workspace. The window does the same for what it deletes or hears deleted, since a session on another machine has its draft here: the key is forgotten for good, a write that was waiting is dropped, and nothing is written under it again. Closing the tab of a session nothing was said in deletes the session, unless its composer holds a draft: then the window keeps it, and lists it in the sidebar.

## Tracing

A bug seen yesterday is diagnosed from files. `<data>/trace/` holds JSON lines from the daemon and the window: `crewd.ndjson`, `errors.ndjson` (WARN and up, which outlive the main file's rotation) and `app.ndjson`. `crew trace` merges and filters them without the daemon, so it works while `crewd` is stalled or stopped.

Traces hold ids, kinds, names, durations, sizes and sanitized error text. They never hold prompts, replies, tool arguments or results, terminal input or output, file contents, tokens or env values; a test fails if a marker reaches them.

To add a line, name it `domain.action` with `tracing` (or `trace.info` in the window), and put ids and counts in fields. `eprintln!` is forbidden in `crates/` by clippy: a closed stderr would panic the daemon.

## A workspace's folder

Every workspace has a folder of its own (`paths::workspaces()/<slug>`), and everything it runs starts there (`crates/crew-core/src/placement.rs`).

- **What is right in it is the user's**: each repository Crew cloned, and a link to each folder of theirs. Removing a linked one takes only the link.
- **`.crew/` is Crew's**: `worktrees/`, `bots/`, `screenshots/`, `library/`, each made when it is first used (`placement::own_dir`). The name is reserved: a repository called `.crew` is kept as `.crew-2`.
- The explorer, @ and the searches show the folder without `.crew/`, and follow the links right in it, only when it is a workspace's (`placement::is_root`). A session in a worktree inside `.crew/` lists that worktree as any other.
- Development builds once had `repos/`, `worktrees/`, `scratch/` and `bots/` in it. `placement::lay_out` takes them out at startup: a clone moves only when no session, process, saved tab, git worktree or other workspace has a path in it, and otherwise stays with a link to it; an old folder goes only when empty.

### Which machines a workspace is on, and what it works with there

With other machines connected, one of them (Central) keeps the list of workspaces and their repositories, and the others follow a copy (`crates/crew-core/src/central_registry.rs`). The list is shared, the files are each machine's, and code travels by git: Crew never fetches or pulls.

- **What a machine says it has only adds to the list** (`place`). Adding or taking out a repository is a person's word, a `RepoChange` (`crates/crew-core/src/central_repos.rs`): it holds at once where it was said, waits in `central_repo_changes` while Central is off, and the later of two stands.
- **What was taken out stays written** (`central_repos_gone`), so a machine that had not heard brings nothing back. Each lets go of its own (`let_go`): the row, the link and a clone under way, never the files.
- **Which machines a workspace is on is a person's word** (`crates/crew-core/src/central_machines.rs`, table `central_machines`): on or off, for one workspace on one machine, the later one standing. "New workspace" says it of this Mac and of what else was ticked; the workspace's settings and the machine selector change it (`workspace_machine_set`, `workspace_prepare`). A workspace with a folder on a machine and no word of it is there: it is from before anyone chose. Every machine has every workspace's name and rules all the same.
- **What a machine gets by itself** is in its own `central_to_bring`: a workspace put on it, and a repository added since to one with a folder there. `crates/crewd/src/central/bring.rs` gets them one clone at a time, after startup settled what was cut short; a machine that was off does it when it is back. A clone that failed waits for the person. Nothing else puts a workspace on a machine: `session_create` and `workspace_repo_add` are refused where it isn't.
- **Taken off a machine** (`leave`), nothing more starts there and what runs stops: turns, processes, browser tabs, a clone under way. No file goes: `workspaces.path` is emptied and `root` stays, so it is the same folder if it comes back. Its chats are read and not gone on with (`session::refuse_closed`). It is always on one machine, at least.
- **Agents are told names only** (`central_repos::told`): what is in the workspace's folder, and what only another machine has. States are left out, so a session hears of a change when the list changes and not when a clone moves.

## Files that go through a chat

Each workspace has a library, `.crew/library/` in its folder and the table `library_files` (`crates/crew-core/src/library.rs`): every file a conversation got or sent, with who sent it, when, its size and whether it is kept. A row outlives its conversation, whose name it holds.

- **What the user sends** is taken in where a message comes in (`TurnHost::start_by_user`, and `mailbox_edit` for one waiting), before anything holds it: the letter, the transcript and the provider all name the same path. A paste or an upload, in `tmp/files/` until then, goes to the library, and so does what Crew holds of any workspace (its library, its screenshots, `media/`), since the original expires. A file of the user's own is only noted by its path, and Crew never moves or deletes it. One already in the workspace's folder, its repositories or the session's worktree is not noted. What is pasted in a terminal stays in `tmp/`.
- **What an agent sends** (`send_message` with `files`, or Claude's `SendUserFile`) is copied there with `media::copy_sent`'s checks; `keep: true` keeps it past its days.
- Names are the files' own, with `-2` when one is taken, in any case or spelling of its accents (`library::place`). A conversation that sends the same bytes under the same name twice holds them once; two names are two files. Every copy is a file of its own, so an agent that edits one changes no other: a clone on a Mac, which costs no space until then, and plain bytes elsewhere. A path is given once: an old message names it, so when its copy expires or is deleted the row stays, marked `gone`, and the next file of that name gets the next number.
- The tool **`library`** (`crew library`) lists, keeps and deletes the files of the caller's own conversation: a session's, or a bot's across its sessions. Deleting a noted file only takes it off the list.
- **`media/`** in the data dir holds the images tools showed, named by content. A browser screenshot is also cloned into `.crew/screenshots/`, for a reply to show.

One rule clears them (`library::sweep`, at startup on its own thread and every six hours): **30 days from a file's date, unless it is kept**. It covers the library, `.crew/screenshots/` and `media/`. The sweep follows no link, and of screenshots and images it takes only what has a name Crew gives. Sending or showing a file again starts its days again; an image met while reading an old history is dated when it was shown, so what expired does not come back. `tmp/` keeps its own seven days, for what was never sent. The chat says a file expired where it would have drawn it (`src/lib/goneFile.ts`).

## Files

`crewd` answers every question about a worktree's files, so they work the same on a remote machine.

- **⌘K's Files** matches in memory against one list per worktree (`crates/crew-core/src/files.rs`): what git tracks or has not seen, plus small ignored folders.
- **⌘⇧E** reads one folder at a time from disk, everything included (`src/chrome/explorer`).
- **⌘⇧F** searches the same files with ripgrep's engine (`crates/crew-core/src/file_search.rs`).

## Settings

A setting is a `defineSetting` listed in `src/lib/settingsEngine/defs.ts` and read with `useSetting`. Its scope is `global` (every daemon), `env` (one machine) or `device` (this computer). Daemons do not talk to each other, so the window carries global settings between them, and the newest revision wins.

## Notifications

Every notification goes through `dispatchNotification` (`src/lib/notifications.ts`), which shows it or says why not. Crew in the background gets a native banner; in front, a toast.

## Browser

Agents have two browsers, and `crates/crew-core/src/browser_tools.rs` is the gate to both (workspace, lease, timeout):

- **Their own**, the default: a Google Chrome that `crewd` runs headless (`crates/crew-core/src/agent_browser`), started by the first `open_tab` and stopped five minutes after its last tab. The user does not see it and it works with the window closed. Tabs are `agent:<uuid>`.
- **The user's**: the window's tabs, `browser:<uuid>`, driven in Electron main through the relay. An agent uses it when asked to, with `browser: "user"`, or when its own cannot start here.

A machine with no Chrome of its own gets a pinned Chrome for Testing, downloaded once into `<data>/agent-browser/chrome/` (`agent_browser/install.rs`). The window lists these tabs, previews one, closes one, and moves a page into the user's browser with its site's cookies (`show_tab`).

In their own browser each session has its own cookies, and a named `identity` is shared by the workspace's sessions and saved in `<data>/agent-browser/identities/` across restarts. Reading a page's console is something the page can detect, so it is done on dev hosts only: loopback, private networks, `browser.dev_hosts.<workspace id>` and `browser.cert_exceptions`. An invalid certificate is accepted on loopback and for the hosts in `browser.cert_exceptions`, which only the user adds, from their own browser.

Both settings are global and hold a JSON array of lowercase hostnames.

An element keeps its uid from one `browser_snapshot` to the next, while its document lives: both browsers give the same node the uid it had (`electron/browser/ax-snapshot.ts`, `agent_browser/snapshot.rs`), and refuse one read in the document before. That is what lets `browser_act` answer what changed: `crewd` keeps the page as each tab's driver last read it, reads it again after acting, and says the lines that are new, with their uids, and what is gone. It takes up to 10 `steps` in one call, checked before the first and stopped at the first that fails. `browser_wait_for` ignores case and line breaks, waits for a text to leave with `gone`, and says what is on the page when it gives up.

A session uses the user's browser only with their leave (`crates/crew-core/src/browser_access.rs`): the first call asks them, inline in the session's chat, and waits as an approval does until they answer or the turn ends; a yes lasts 30 minutes after the session last used it, and covers the session and the subagents under it, never its parent or a sibling. A subagent whose parent runs with full autonomy asks that parent, as an approval letter, which lets it in or says no; any other asks the user directly, as does one whose parent cannot be woken. The chat's agent clip lists the ones the user answers, a row each, with Deny and Allow. `browser.user_access` is `ask` (the default), `always` or `never`. The user can stop a session on a tab, which bars it from that tab, or take control of the tab and hand it back. A session lets go of the user's tabs when its turn ends; it keeps its own browser's, which nobody else needs.

## Remote machines

The window keeps one connection per daemon and routes each call to the daemon that owns its workspace, session or path (`src/lib/client/route.ts`). Sessions and routines on a remote keep running while the Mac sleeps.

```mermaid
flowchart LR
  subgraph Mac
    Window
    Main["Electron main"]
    Local["crewd"]
  end
  subgraph Machine
    Remote["crewd (systemd user service)"]
    CLI["Provider CLIs"]
  end

  Window -->|"WebSocket"| Local
  Window -->|"WebSocket over Tailscale or an SSH tunnel"| Remote
  Main -->|"ssh: install, update, revive"| Remote
  Main -->|"browser host"| Remote
  Remote --> CLI
```

`crewd` listens on the Tailscale address or on loopback, never on a public address, since it speaks plain WebSocket. This Mac's daemon keeps the address book and preferences, the keychain keeps the tokens, and everything else follows the daemon that owns it. Main updates a machine to this Mac's version only when nothing works there (`electron/remote-updates.ts`).

The user's browser tabs live on the Mac: a machine's tools reach them through main, and `localhost` in a remote workspace goes through the machine's SOCKS5 proxy. The agents' own browser runs on the machine itself. Accepted risk: all pages share one browser session, so a remote agent that can open a tab reaches every site the user is signed in to here.
