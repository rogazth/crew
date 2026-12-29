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

## The window

`src/` is being written again, one surface at a time, after the design in `docs/design` (`BRIEF.md` has the decisions, `KIT.md` the pieces). The window before it is at the tag `ui-before-redesign`: a surface that is ported takes from there what is still right, with its tests, and brings back its specs from `e2e/pending/`.

```
src/lib/        plain TypeScript, no React: the link to crewd, the protocol, what Electron main shares
src/state/      what the window knows, in stores outside React (Zustand), and the events that change it
src/kit/        the pieces every surface draws with; they know nothing of Crew
src/features/   one folder per surface, none of which imports another
src/shell/      the frame: sidebar, tabs, middle, right panel, shortcuts
```

Each layer imports only the ones above it here, but for `kit`, which does not read `state`; ESLint fails on the rest (`eslint.config.js`).

- **State lives outside the components.** A component reads the smallest thing it draws, by a selector, so a session that changes draws its own row. A component near the root that holds a list draws the whole window each time one entry changes.
- **React Compiler memoizes**, so there is no `useMemo`, `useCallback` or `memo` by hand. It does not do everything: a list made with `.map` is drawn whole or skipped whole, so each row reads its own state and takes only its id. A ref is never passed as a prop: the compiler cannot tell it is one and may read it while drawing.
- **The compiler skips what it cannot read, without a word**: a computed key in a pattern (`({ [id]: row }) => …`), or a store asked by `useX.getState()` while drawing. That component is then drawn whole each time. Select with `state.rows[id]`, and read a store by a function outside the component.
- **A move costs no drawing.** What follows the pointer or slides is CSS (`shell/shell.css`); React hears of it when it ends.
- **A property that changes on each frame is not inherited** (`@property`, `inherits: false`), and whoever is laid out by it asks for it with `inherit`. One that everyone inherits styles every element of the window again.
- **What moves by itself moves by `transform` or `opacity`, on an element or a whole `<svg>`**: then the window's thread does nothing. An image that moves inside, or a part of an SVG, is drawn on that thread 60 times a second for as long as it shows.
- **A part that is loaded later comes through `kit/ahead.ts`** when it may be on screen first: React keeps the fallback of a plain `lazy` for 300 ms, however soon the code is there.
- **`node scripts/perf/window.mjs` measures the whole window** in about a minute, on machines it makes up: the first load, at rest, in use while three chats write, bursts, who draws, and what a long day leaves. `scripts/perf/chat.mjs` does it for one long chat.
- **A chat holds one stretch of its transcript** (`state/transcripts.ts`): from some block to the end, read further back as the reader goes up. Opened at a message far from it (`showMessage`, by the position `messages_search` gives), it holds a second one apart, the pages around that message, and draws that one until it touches the first and they are one again. What happens meanwhile lands in the first. A page ends at 256 KB, or at its number of blocks, and leaves out the steps of subagents, which nothing draws and can be most of a chat (`maxBytes` and `steps` of `transcript_tail`). The pages around a message are asked for by number alone: one cut short would leave a hole.
- **What the window starts from comes at once.** The first list it reads after a hello asks for `window_snapshot` (workspaces, sessions, processes and settings), and the lists read next are answered from it (`lib/client/snapshot.ts`). It lasts five seconds, an event makes its part old, and a call that changes something ends it. Without it, as up to 0.13.1, each list is asked for apart.
- **⌘F in a chat counts messages, and crewd's index finds them** (`state/chatFind.ts`): the window holds only a stretch. The index reads a message as it was written, so the few whose words may not be drawn (a link's address, what a bot noted in a turn that said nothing) are read and looked at before they count. Chinese, Japanese, Thai and the other scripts written without spaces are one word a run to the index, so inside a run only the messages the window holds are found; further back, only where a run begins (the search of all chats too). No more than 300 characters are looked for. The marks are the CSS Custom Highlight API's (`features/chat/find`), only near the screen, and are put right a moment after the page changes, never on each frame.
- **Search looks in messages and in files at once** (`state/search.ts`, `features/search`; ⇧⌘F, or the palette's last row). Each machine is asked for its own. What answers within 700 ms is put in order together, and what is later goes at the end, so no row moves. crewd can't stop a search of messages, so each machine runs one at a time for each workspace's page, and only the last words wait (`state/messageFinds.ts`). It does stop a folder's search for the next one of the same asker there; one from before askers, for any other, also another window's: it is asked for again (`state/fileFinds.ts`). Every row is as high as the next (`kit/FoundRows.tsx`), with room between some (`topsOf`), and only those near the screen are drawn.
- **Every page's head is `kit/Page`'s** (`Page`, or `ListedPage` when its list scrolls by itself), in the one column they share. `e2e/heads.test.ts` goes through all of them, watches every frame and fails on half a pixel: a new page is one line there.
- **A page comes back as far down as it was left** (`kit/useLeft.ts`): `Page` says what it is `of`, a key of `lib/left.ts`, and whoever opens or closes a place forgets it there. It is right in the first frame only if what is far from the screen has its height already: a row with `content-visibility` says it to the pixel.
- **A picture is read from its chat's machine in small pieces, two at a time** (`lib/readFile.ts`, `state/thumbnails.ts`), since what is said there goes by the same socket. Only those near the screen are read, and a worker makes them small. The viewer (`features/pictures`) reads the whole file of the one that is open and the two beside it, and lets go of them as it closes. A picture of the web is never asked for.
- **While something floats over the window, nothing drags it.** On a Mac the system keeps the press of a `-webkit-app-region: drag`, so the page never hears it and what a press outside closes would stay. `shell/shell.css` turns those regions off while there is a `.floats` (`kit/popup.ts`: every menu, card and list has it), a dialog or the composer's sheet open. What floats without the kit has to be named there. `e2e/menus.test.ts` checks each kind.
- **A file's icon comes from its name** (`kit/FileIcon.tsx`, `lib/fileIcons.ts`). The set (the Symbols theme, MIT, `scripts/file-icons.mjs`) is a part of its own, some 350 KB, loaded with the first file that is drawn; until then its room is empty. Each drawing goes into the page once, when it is first needed.
- **A diagram and a formula of an answer are drawn once they are near the screen** (`kit/Diagram.tsx`, `kit/Formula.tsx`), each by a chunk that comes with the first one, and each kind of diagram by its own. Diagrams are drawn by `pele`, in the page's own colours (`--pele-*` in `kit/markdown.css`), so nothing is drawn again when they change. What an agent writes can't reach out of its drawing: images are off, only shapes, words and web links are kept (`lib/cleanSvg.ts`), and a link opens as any other does (`lib/links.ts`). Past some size a diagram is left as its source. Under a drawing its source stays in the page, unseen, which is what ⌘F counts and finds (`lib/drawnText.ts` has to say the same), what a selection copies and what a screen reader reads.
- **The accounts of a git are acted out** until crewd can connect them. `state/gitAccounts.ts` is what the window reads: accounts, what is being connected, and `ways`, null where there are none (a release). `state/gitAccounts.pretend.ts` fills it. It hears no token: the field gives none away and is emptied as it is sent. Its repositories have `account://` addresses, which no program can go to, and `createWorkspace` and `addFolder` keep them from crewd; `state/workspaceFolders.pretend.ts` holds those that were put in a workspace. GitHub by a machine's own `gh` is real (`features/workspace/pages/github.ts`, `state/gitConnect.ts`), and where there is one it is used.
- **What takes something that is let go says so once, as a zone** (`kit/drop.ts`). It hears the same whether that is a file of the app, carried by the pointer, or one the system drags from another app, so there is one look, one refusal, and tabs and folders that open by themselves. A zone is asked on every move and is not drawn for it: what lies over a whole place (`kit/DropHere.tsx`) is the kit's.
- **A file is picked up by the pointer, and handed to the system only at the window's edge** (`shell/fileDrag.ts`; what wears `data-carry` can be, `state/carry.ts`). There it has to be a real file of this computer, which is what every other app takes, so main copies one of another machine first, over its crewd's `GET /fs` (`electron/carry.ts`). That starts at the press, or before for a small one the pointer rests on, and one that is late says so while it is still inside. It goes by itself when it arrives, but only if main has seen the button down until then: a drag that starts with it up stays stuck to the pointer. Let go before, it is told of in a notice. Copies are never deleted right after: nothing says when the other app has read them.
- **The system says nothing of a drag's end, and gives back only paths.** So one of ours that comes back over the window is known by them, and it is over at the first move with no button down. `crewd` on "local" may be on another computer: who asks main for a file says whether it is here (`isHere`).
- **A workspace's Connectors and Machines are the app's own, seen from it.** Both live in `features/settings/{connectors,machines}` (`InWorkspace.tsx` beside the app's page), and the shell hands them to the workspace's settings, since no feature imports another (`FOR_WORKSPACE`). Someone sent from there to make something new carries an errand (`state/settings.ts`): what is made goes into that workspace, and they are taken back.
- **The design's numbers are tokens** (`styles/tokens.css`), and Tailwind knows only those.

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

A cut lets go of the provider session and its process, and the turn starts a clean session with the tail, as every bot turn once did. Nobody is told: a bot is the same one whatever happens to the conversation behind it. Why it was cut is a `quiet` note in the transcript, and so are, in a bot's chat, a compaction by the provider and a Grok conversation that could not be loaded (`is_of_the_conversation`). Crew never lets a provider compact a bot: the cap is under every provider's own threshold, which stays as a safety net for a turn that grows past it. (Claude's 200k window compacts near 167k, so its cap lands near 150k; a 1M model is held by the setting.) The 25% margin exists for a bot whose prompt and tail alone are most of the cap: without it every turn would cut and start a new session again. An episode from before `after_cut` was kept has none, and is cut at the cap.

A subagent is the opposite: nothing cuts it, so its provider compacts it, where it would compact a session of the user's. Crew sets no window of its own. A compaction goes on inside the turn, which does not stop, so a job that never fits could compact for good: at every third compaction in one job (`mailbox::COMPACTIONS_TOLD`) the parent gets a `notice` letter, which wakes it or goes into its running turn, and a `delegate` with `wait` returns with `status: running`. The parent decides: leave it, narrow the job, or stop it. A notice still waiting is dropped when a newer one comes or the turn ends.

The window is how long the provider keeps its prompt cache after the last request, less a minute:

| Provider | Window |
|---|---|
| Claude | the lifetime its last write was given (`ephemeral_5m` or `ephemeral_1h`); every Claude Crew launches asks for an hour, for itself (`CLAUDE_CODE_PROMPT_CACHE_TTL=1h`) and for the subagents it runs itself (`CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL=1h`) |
| Codex | 25 minutes on GPT-5.6 and later (OpenAI keeps a prefix at least 30), else 4 |
| Grok, opencode | learned, from 4 minutes |

A learned window grows when a small episode carried on past it finds its cache still warm, and shrinks when one carried on within it finds the cache gone (`cache_windows` in the store). A bot's idle process goes when its window closes.

## The `/` menu

What a session's `/` lists is one catalog per session, built by the daemon (`crates/crew-core/src/commands.rs`) and pushed to the window as `commands-changed` (`src/state/composerCommands.ts`). It is curated, not the CLI's whole list:

- **Crew's actions** run when picked and leave nothing in the draft: `model`, `effort`, `access`, `fast` (only where the provider offers it) and `reload`. `reload` answers to `/restart` too. It lets go of the CLI so the next message starts it again on the same conversation, reading skills, plugins, settings and servers afresh. It writes nothing in the transcript (a toast says it was done), waits for the reply to finish, and asks first when background work would stop with it.
- **The provider's commands** are only `compact` and a short list per provider (Claude `goal`; Codex `review`, `goal`). Any other is hidden from the menu and still runs if typed in full. A command only works as the message's first word, so mid-message the menu offers skills and Crew's actions alone.
- **Skills** keep the place their reader gave them. Those that came with the CLI wait behind one closed row until it is opened or something is typed.
- **Who has what:** sessions and subagents have all of it, `/reload` and `/compact` included. A bot has Crew's actions without `reload`, the skills, and none of the provider's commands: it starts a new conversation by itself when its context goes cold or fills. The skills are the ones its CLI has: a Claude bot runs without the user's own settings (`~/.claude`), so its menu is read that way and kept apart from its folder's, and lists the project's skills and the CLI's own. Any other provider's bot has the same skills as a session in its folder.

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

A message to the user may offer choices: `send_message` with `options` (2 to 5, each `{label, description?}`) puts them on the block (`Block.choices`, through `message.sent`). Nothing waits on them and nothing is stored beside the block, so they outlast a restart and work the same on every provider: this is not the blocking question card, which a bot does not have. The window draws them under the message (`features/chat/Offer.tsx`) while it is the last thing said in the chat, by anyone; a click sends the label as the user's own message, by the composer's path, and leaves what was being written. The history a clean session is given says what was offered (`working_set`).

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

`delegate` starts a subagent. Its result wakes the parent, or answers a `wait: true`. A subagent never waits on the user: what its CLI asks, a question or an approval, goes as a letter to whoever delegated to it, and wakes them (`crew-core/src/turns/asks.rs`, `asksOf` always `parent`).

- **An answer.** Denying always holds. `allow` grants only what the one who says it could do itself, so with full autonomy. Short of that it grants nothing: a subagent's goes up to whoever delegated to it, one at a time, and the top chat's opens a card in its own chat (`approval.requested` with `subagent`), whose words are the subagent's real request and never the parent's. The user's yes there allows that one request, once. The call answers at once and does not wait for them. The card outlives the chat's turn, is counted in `pendingConfirms` and is taken down when the subagent stops waiting.
- **Nobody comes.** What a subagent asks wakes a paused session. One that waits for its plan's limit, or whose last turn failed, is not woken: the chat at the top keeps the letter, and the user sees how that chat is, not the subagent; a subagent in the middle is passed over, as is one that ended, and one that ends its turn without answering what it read passes it up. Read means a turn of its own read it: one started meanwhile, or by its CLI on what came as the last one ended, keeps it until that turn ends, and a letter no turn takes goes up after `CARRIED_GRACE`. One that is stopped passes up what it had not read either, since its box then waits for the user. With nobody left (a deleted parent, a routine's run that ended), an approval is denied and a question dismissed, and the subagent goes on. A routine's run cannot raise a card, since nobody reads it.
- **`wait: true`** returns `question` or `approval` at once, also for one that came up from further down: whoever has to answer is never the one blocked.
- The request's own card stays on the subagent's transcript, where the user may answer it too; the first answer counts.
- At start, the letters and cards still waiting are taken down: their subagent asks again as it carries on.

The chat's agent clip opens upward into a row for each agent.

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

Limits: a subagent may `delegate` in turn, at any depth, but not `start_session` or `start_sessions`: those open a tab the user sees. A subagent's autonomy is at most its parent's. A parent has no cap on how many it starts. A subagent that delegated returns its result up only when it ends a turn with nothing it started still running (working, waiting on an answer or approval, or with letters on their way, or their results waiting to start its next turn), so its parent hears one result, not one per turn; a grandchild's result, question and approval go to the subagent that started it, which decides an approval by the same rule as a bot. `stop_session` ends a subagent's own children first, deepest first, and a subagent may stop only what it started. `read_session` reads any session in the caller's workspace, subagents included; only the session a subagent returns its result to advances what it has seen of it. An idle subagent's process is let go after 30 minutes; the subagent stays, and a message resumes it on its conversation, as it does one stopped with `stop_session`.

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

What is being written in a composer is never only in the window's memory (`src/state/drafts.ts`). Each chat has a key in this Mac's `app_state`, also for a workspace on another machine: `draft:session:<sessionId>`. The value is `{ text, files, named, at, out }`: `named` is who was picked by name and where in the words, since two sessions can have one name, and `out` the messages on their way. An empty draft deletes its key, and whitespace alone is empty. A change is written to the daemon once the typing rests (400 ms). What the daemon has not said it holds when the page goes stays in the window's localStorage, and when a chat is opened again the newest of the two comes back, ahead of anything typed meanwhile. The one thing that is only in the window's memory is what a file holds while it goes to the chat's machine: a window that is lost meanwhile comes back with the file's name, marked as not attached, and a message with one is not sent without it.

Windows share a draft. Each says on a `BroadcastChannel` when it has written one, and the others read it again, as they do when they get the focus. A window with something of its own that is not kept yet keeps it; written while the answer was on its way, theirs goes ahead of it.

Sending does not destroy the words (`src/state/composer.ts`). The field empties, and the message is kept with the draft as one on its way, drawn at the foot of the chat, until the daemon has it. One that did not go says why there, with a way to send it again or to write it again. A window that is lost meanwhile, as when the daemon goes and the page with it, sends it again by itself when it is back, in every chat that had one, with the nonce it had: the daemon takes a nonce once (`send_nonces`), so one it already had is not said twice. After 10 minutes nobody expects it any more, and it is there as one that did not go.

The daemon deletes a session's draft with the session and a start screen's with the workspace. The window does the same for what it deletes or hears deleted, since a session on another machine has its draft here: the key is forgotten for good, a write that was waiting is dropped, and nothing is written under it again. Closing the tab of a session nothing was said in deletes the session, unless its composer holds a draft: then the window keeps it, and lists it in the sidebar.

### A new session

The middle's New tab is a session nothing was said in. It shows its page at once, under an id of the window's own, and `session_create` runs meanwhile (`src/state/newSessions.ts`). The session crewd answers takes that one's place: its tab, its draft and its page, so nothing is drawn anew. Choosing another machine or folder before the first message is the same thing again: another is made there, takes the place of the first with its words and files, and the first is deleted. The window keeps which sessions nothing was said in (`src/state/unsaid.ts`, in localStorage): they are on no list until something is said, and one that crewd swept as it started (`sweep_disposable`; another machine does not know of a draft, which is here) is made again in its tab. What it runs with starts from `providers:last` and `providers:default`, with `providers:last-picked` saying which provider was the last; its permissions from `sessions:access`, else Auto, and never from another session's.

### A new bot

New bot is a dialog over the window (`src/state/newBots.ts`). What is typed is in the window's sessionStorage while the dialog is open, so a reload leaves both as they were. `session_create` runs when the person asks for it, with `greet`, and the bot is on no list until its face is kept (`bot:faces`) and its chat has been read (`openAhead`). Then the dialog goes, its chat opens in the middle, and draws its face from where the dialog had it (`src/state/arriving.ts`). crewd takes two bots with one name, so only the window says that a name is taken.

A bot's face is kept in `bot:faces` on the bot's own machine, by its parts in one line where a seed used to be (`src/lib/botFace.ts`), so a window up to 0.13.1 keeps it when it writes the others. A bot with none draws one by its id. What this computer had for a bot of another machine is only a fallback. `state_set` tells nobody: other open windows read it again when they get the focus or reconnect.

What a face shows is what its bot is on (`src/state/botMood.ts`, from its status and `src/state/doing.ts`), and once what just happened to it (`src/state/botGestures.ts` has the table and which goes first). Those come only from events as they arrive (`src/state/gesturesOfBots.ts`), so nothing past is repeated after a reload or a reconnection. `src/state/bloubPlay.ts` has the look and the movement of each. They are drawn a picture at a time while the window is idle, kept, and shown by the time that passed (`src/state/bloubFilms.ts`); a device that draws one in little enough of a frame draws some of them live instead (`src/state/bloubLive.ts`), by what it took and not by its graphics card's name. Neither draws while something scrolls or slides (`src/lib/windowMoves.ts`).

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

- **A folder is picked by its real path.** `dir_list` (`crates/crewd/src/machine.rs`) answers where the folder is, with no `..` nor link left in it, and through the home as the machine calls it; the window works out what is typed before it asks (`src/lib/folders.ts`), so an older crewd gets a plain path too, and draws only what was answered to its last question (`features/workspace/pages/browse.ts`). It names 5,000 folders at most and says if there are more, and lists on a thread of its own, left behind after 10 s when a disk does not answer.
- **Some are refused, wherever they were picked** (`placement::inspect_folder`): the disk, the home and what holds it, Crew's own data, the system's top folders and all of `/proc`, `/sys`, `/dev`, `/boot`. Agents work in the whole of a folder, and Crew's own files would be in it. What is deeper in the system, as `/etc/nginx`, is the person's to say.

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

- **What the user sends** is taken in where a message comes in (`TurnHost::start_by_user`, and `mailbox_edit` for one waiting), before anything holds it: the letter, the transcript and the provider all name the same path. A paste or an upload, in `tmp/files/` until then, goes to the library, and so does what Crew holds of any workspace (its library, its screenshots, `media/`), since the original expires. A file of the user's own is only noted by its path, and Crew never moves or deletes it. One already in the workspace's folder, its repositories or the session's worktree is not noted. What is pasted in a terminal stays in `tmp/`. All of it is born kept: nothing of the user's goes by itself, until they let go of it.
- **What an agent sends** (`send_message` with `files`, or Claude's `SendUserFile`) is copied there with `media::copy_sent`'s checks; `keep: true` keeps it past its days.
- Names are the files' own, with `-2` when one is taken, in any case or spelling of its accents (`library::place`). A conversation that sends the same bytes under the same name twice holds them once; two names are two files. Every copy is a file of its own, so an agent that edits one changes no other: a clone on a Mac, which costs no space until then, and plain bytes elsewhere. A path is given once: an old message names it, so when its copy expires or is deleted the row stays, marked `gone`, and the next file of that name gets the next number.
- **Keeping** (`library_keep`) answers with what changed, as it was, which `library_undo` takes back. A file let go of has its thirty days again from then: `days_from` holds that date, apart from when it was sent. Both send `library-changed`.
- **Ordering it is acted out by the window for now**, in development only: the person's folders, moving, deleting and adding files, and undoing that (`src/lib/libraryContract.ts` is what the window would ask, `pretendLibrary.pretend.ts` answers it, and asks crewd for what it does know). crewd has none of it, until its design is settled. A folder is its path of names, `Quotes/2026`, so it is one folder on every machine, and a file that is moved keeps its path on disk, which old messages name.
- The tool **`library`** (`crew library`) lists, keeps and deletes the files of the caller's own conversation: a session's, or a bot's across its sessions. Deleting a noted file only takes it off the list.
- **`media/`** in the data dir holds the images tools showed, named by content. A browser screenshot is also cloned into `.crew/screenshots/`, for a reply to show.

One rule clears them (`library::sweep`, at startup on its own thread and every six hours): **30 days from a file's date, or from when it was let go of, unless it is kept**. It covers the library, `.crew/screenshots/` and `media/`. The sweep follows no link, and of screenshots and images it takes only what has a name Crew gives. Sending or showing a file again starts its days again; an image met while reading an old history is dated when it was shown, so what expired does not come back. `tmp/` keeps its own seven days, for what was never sent. The chat says a file expired where it would have drawn it (`src/lib/goneFile.ts`).

## Files

`crewd` answers every question about a worktree's files, so they work the same on a remote machine.

- **Moving and deleting files on disk is acted out too** (`path_move`, `path_trash`, `path_restore` and `upload_place`, in `src/lib/libraryContract.ts`): `pretendFiles.pretend.ts` answers, and the disk stays as it is. Nothing is put over anything: what is taken answers `clash`.
- **In the window**, what the person does to the Library is in `src/state/libraryFiling.ts` and to a disk in `src/state/diskFiling.ts`; `src/state/undo.ts` says what was done with its Undo, which ⌘Z is too while it is said. A folder on several machines is moved on all of those that answer or on none. Open tabs follow a file that moves, and one with something unsaved does not move. Files on their way in are in `src/state/libraryUploads.ts`, drawn where they will be. `kit/drop.ts` tells a place what is held over it (`features/library/dropping.ts`, `features/files/dropInTree.ts`).
- **What a machine's crewd can't do is acted out in development only** (`src/lib/pretend.ts`). `lib/client/acting.ts` lets a `*.pretend.ts` answer a call in crewd's place, by the same contract, so no surface knows: `pretendLibrary.pretend.ts` keeps a library in IndexedDB, and `pretendFiles.pretend.ts` lists what was moved where it went, with nothing changed on the disk. A release has none of it, and offers what the machine answers.
- **What a machine's crewd has not is not offered, and nothing says so.** Its hello lists the methods a window can ask it (`crates/crewd/src/methods.rs`; a test holds that list to what is answered). Up to 0.13.1 it says none, and what that one had stands for it (`src/lib/client/old.ts`). `state/machineCan.ts` is what a surface asks before it shows a thing: `can(method, machine)`, true too for what is acted out, and for a machine that has yet to say hello.
- **The Files tab** (`src/features/files`, ⌘P) reads one folder at a time from disk, everything included (`src/state/folders.ts`). Its field finds names in memory against one list per folder (`crates/crew-core/src/files.rs`: what git tracks or has not seen, plus small ignored folders), and lines with ripgrep's engine (`crates/crew-core/src/file_search.rs`).
- **A file has one tab,** opened by `openFile` (`src/state/fileTabs.ts`). A linked repository's file goes by two paths, and the tab has the workspace's (`lib/fileRoots.ts`, `asListed`).
- **A file that is open is a `Doc`** (`features/files/doc.ts`), whether or not its page shows. The disk is read again when the window or the tab comes back and when a turn ends there (`state/diskNews.ts`), and right before each save: a change comes in by lines while nothing is unsaved, and otherwise the person chooses.
- **A save never loses the text that was there** (`crates/crew-core/src/files/write.rs`): it goes to a new file beside it, which takes its place with its mode, owner and attributes. Links are followed. A file with hard links, or that can't be replaced as it is, is written over in place and put back if that fails. A pipe or a device is refused.
- **Nor what somebody wrote meanwhile.** `write_text_file` takes the stamp of the text the window last read (`expect`; `stampOf` in `lib/fileText.ts`, the same in Rust), looks again right before the change, and answers `conflict` when it is another. Between that look and the rename there is still an instant. A 0.13.1 `crewd` ignores `expect`, and there only the read before the save protects.
- **A save whose answer was lost** leaves its stamp in the `Doc`: a disk that has that text has the person's own.
- **What is unsaved** is kept with its undo in IndexedDB (`state/fileWritten.ts`), which also says which files have some: localStorage holds 5 MB for the whole window, and two places could disagree. `state/fileEdits.ts` has the list in memory. When it can't be kept, a notice says so once, and what was kept before stays.
- **It goes only when the person says so of that text.** Closing holds every file with something unsaved and asks about one after another; only closing the tab that is asking, on screen, is a yes (`CloseAct` in `state/tabs.ts`, for whatever else asks too). Such a file never passes, in any workspace. One whose tab is lost some other way gets it back when the window opens.
- **Line ends, a byte order mark and a missing last line end stay as they were** (`lib/fileText.ts`).

## The database

`crewd` keeps everything in one SQLite file, in WAL. Every write and almost every read goes through one connection behind a lock (`Store::with`), so whatever is slow there holds every other call. A search and reading a whole transcript have a read only connection each (`Store::read`, `crates/crew-core/src/reading.rs`): they see all that was committed before they began. Without them, or on an error, the main one reads.

A commit the disk refuses can leave SQLite inside the transaction, and then every later write looks saved and none is: transactions go through `Store::with_tx` or `unchecked_transaction`, which roll back when dropped, and code that writes its own `SAVEPOINT` rolls back until `is_autocommit()` is what it was.

A transcript is read into memory the first time somebody asks for it, and from then on `TranscriptHub` (`crates/crew-core/src/transcript.rs`) answers from there: what it holds is ahead of the file by up to 600 ms. While its rows cannot be read, `transcript_tail` answers with an error, never with a part of it. After 15 minutes with nobody asking, its blocks are let go of if no turn is going, nothing is unsaved and the rows, read back, are those blocks. The live counter (`seq`), the status and the last message stay, so a window that shows the chat notices nothing and the next event is the next number.

**A panic in a call ends that call and nothing else** (`crates/crew-core/src/fault.rs`): whoever asked gets an error, and a lock it held stays usable. This covers the calls of windows, agents, connectors and other machines, and starting a turn. A panic anywhere else (a running turn, the scheduler, a reader's thread) still ends `crewd`, which starts again clean. So code that empties a shared value to work on it (`mem::take`) must not be able to panic before it puts it back.

Before the first write, a start looks at the file (`crates/crew-core/src/store_guard.rs`). Whatever it refuses, it changes nothing, and what it says is what the person reads in the app's dialog:

- **From a newer Crew** (its schema is past `SCHEMA`, `store.rs`): refused. A new migration raises that number.
- **Damaged** (`PRAGMA quick_check`): refused, and the message names the last copy and how to go back to it. A value against its column's rule, or a search index that does not match, only goes to the trace: everything can still be read.
- **From an older Crew**: copied whole to `backups/crew-v<schema>.sqlite3` in the data dir and then migrated. With no copy there is no migration. When a step fails, the copy is put back as one write, so the Crew from before still opens it. The last two copies stay.

A subagent's turn, when it began and the step it is at, is kept beside the transcripts (`live_turn.rs`), in memory only. The list has it (`Session.turn`), and `session-turn` says each change of it: a new turn, a new step, its end. The output of a step changes nothing there.

## Settings

A setting is a `defineSetting` listed in `src/lib/settingsEngine/defs.ts` and read with `useSetting`. Its scope is `global` (every daemon), `env` (one machine) or `device` (this computer). Daemons do not talk to each other, so the window carries global settings between them, and the newest revision wins.

## Notifications

One piece of news has one notice. `state/newsOfChats.ts` and `state/newsOfServices.ts` hear every machine and say what is news: what was so when the window opened is not, nor what a link that comes back says again; what ended while it was away is. `tell` (`state/notices.ts`) then says it in one place:

- the thing's own page is on screen in the window in front: nowhere (`state/onScreen.ts`);
- the window is in front: a toast in it (`state/toasts.ts`, `features/notices`);
- it is not: the system's (`electron/notifications.ts`).

It holds to the person's choices (`lib/noticePrefs.ts`, the setting the window before this one kept) and to each chat's own switch, says the same news once in five seconds, and takes a notice away, wherever it is, once the thing is seen or no longer so. The Dock's badge counts the chats that began to wait while the window was behind (`state/badge.ts`).

- **Whether the window is in front is main's word** (`state/front.ts`). With the focus in a page of the browser, `document.hasFocus()` says no and the window gets a `blur`. For the same reason the toasts' time is counted in `state/toasts.ts` and not by Base UI.
- **`showToast` is for any part of the window** that has something to say of itself, with an `action` such as Undo.
- **The toasts stand on the foot of the chat by CSS anchor** (`shell.css`, `.win-notices`), so they go with the composer in the same frame.

## Browser

Agents have two browsers, and `crates/crew-core/src/browser_tools.rs` is the gate to both (workspace, lease, timeout):

- **Their own**, the default: a Google Chrome that `crewd` runs headless (`crates/crew-core/src/agent_browser`), started by the first `open_tab` and stopped five minutes after its last tab. The user does not see it and it works with the window closed. Tabs are `agent:<uuid>`.
- **The user's**: the window's tabs, `browser:<uuid>`, driven in Electron main through the relay. An agent uses it when asked to, with `browser: "user"`, or when its own cannot start here.

A machine with no Chrome of its own gets a pinned Chrome for Testing, downloaded once into `<data>/agent-browser/chrome/` (`agent_browser/install.rs`). The window lists these tabs, previews one, closes one, and moves a page into the user's browser with its site's cookies (`show_tab`).

In their own browser each session has its own cookies, and a named `identity` is shared by the workspace's sessions and saved in `<data>/agent-browser/identities/` across restarts. Reading a page's console is something the page can detect, so it is done on dev hosts only: loopback, private networks, `browser.dev_hosts.<workspace id>` and `browser.cert_exceptions`. An invalid certificate is accepted on loopback and for the hosts in `browser.cert_exceptions`, which only the user adds, from their own browser.

Both settings are global and hold a JSON array of lowercase hostnames.

An element keeps its uid from one `browser_snapshot` to the next, while its document lives: both browsers give the same node the uid it had (`electron/browser/ax-snapshot.ts`, `agent_browser/snapshot.rs`), and refuse one read in the document before. That is what lets `browser_act` answer what changed: `crewd` keeps the page as each tab's driver last read it, reads it again after acting, and says the lines that are new, with their uids, and what is gone. It takes up to 10 `steps` in one call, checked before the first and stopped at the first that fails. `browser_wait_for` ignores case and line breaks, waits for a text to leave with `gone`, and says what is on the page when it gives up.

### Leave to use the user's browser

**The window that holds the user's sign-ins is the one that decides.** Electron main keeps the list of what they allowed there (`electron/browser/guard.ts`, `leaves.ts`): which machine, which session, which workspace, which site, until when. Every call from any `crewd` is held to it, whatever that `crewd` says and whoever it says it is for. No session named, a workspace the window does not have, a private page, a tab that is not on the list: refused, in words the agent can act on.

- **A yes is a press.** The card is drawn from what `crewd` or main asks, in the chat of who asks and of whoever started it. Main writes the yes down only from its own window, and only within two seconds of a press or a key it saw there itself, one yes for each: neither a `crewd`'s word, nor what it sends the window, nor a page can give it. A card takes no answer in its first half second.
- **It is for a site**, named on the card (`src/lib/browser/site.ts`), and covers its pages in that workspace's tabs for that session until 30 minutes after it last used them and for 2 hours at most, however busy it is (`LEAVE_MS`, `LEAVE_MOST_MS`); the card says so. The yes for the page the user is on adds nothing to it. "Any site" is a choice on the card; it does not cover this computer nor its network for an agent of another machine.
- **A no lasts until the user writes in that chat again** (`leave-asks.ts`, `browserNos.ts`). It is of the chat at the head of the line, so a subagent does not ask again what another of the same chat was denied, and it is for that machine, workspace and site, or for that page. To a site it is also to going there with a sign-in, and to its name with a dot at the end. Meanwhile the agent is told so with no card, by main or, for what a `crewd` asks, by the window. The window says when they write, and in a chat of which machine: as they send it from there, and for what they send from a phone or another window as its `crewd` says so (`user-wrote`), for that machine's own chats only. One that goes again by itself as the window opens lifts none, nor does one that waited in the queue as it is read, nor answering a question or an approval. A phone's message does not count from a `crewd` that predates `user-wrote`, nor while the window has no link to it.
- **It is held to the document and not to the address** (`document.ts`). An address says where a page was when it was last heard of. Each step looks at the origin of the document that is there and acts through a handle to that document, which means nothing in the next one; what comes back after the page went on is dropped. A blank, `blob:` or `data:` page is of the origin it inherited, and of nobody when it has none.
- **A page an agent has goes to another site only by the same yes** as `browser_navigate`, whatever takes it there: a script, a press, a form, a redirect, the way back. The page stays while main asks. A tab to such a site is held back, a window or frame its scripts open does not load, and the frames a page already had are drawn empty in screenshots and get no press (`frames.ts`, `frame-presses.ts`).
- **A picture of another site that came with the person's cookies is painted grey** (`images.ts`). Main notes what each address asked for led to and whether cookies went along, and never by document: Chromium shows one from memory without asking again, so an address it does not know counts as private. As a screenshot is taken the page is frozen, its animations stand still and what changes in it is watched from a world of Crew's own; its scripts are not turned off, or what comes meanwhile would be lost. What shows such an address is looked for before and after, and one that came and went spoils the picture (`img`, SVG, posters, objects, backgrounds, canvases that drew one, frames in the same process), and its boxes are painted on the picture itself. What may be drawn outside its box (`border-image`, a reflection, an SVG pattern) leaves no picture. The agent is told how many and of which sites. A site's own load balancer cookie counts as any. Not covered: pseudo-elements the snapshot does not list (`::first-line`, a scrollbar's), what a service worker of the site answers under its own address, SVG's own animations, one that a script brings for a moment by a class, a style sheet or in a shadow, and the pictures inside a frame of a site it has leave for, when that runs in another process.
- **It goes down and never up.** A session passes on the leave it has to those it starts, and none that it does not have: without it a subagent's request is the user's to answer, whatever its parent's autonomy, and the card says who started it.
- **The page the user is in is theirs.** Reading a page (snapshot, screenshot, wait, activity) takes nothing from them. The first call that does more locks it for the agent. To act on a page they pressed or typed in within the last minute it needs a yes for that page. One they took back it does not even read, until they hand it back or, once its agent let go of it, say yes again; what the page logs and requests meanwhile is not kept for it.
- **What the user let a site use is not the agent's.** While a page, or the one that opened its window, is an agent's or has a script of one, an "Allow" kept for the camera, the microphone, the location, the clipboard or notifications is asked again over the page each time (`servesAgent`, `guests.ts`). A "Block" stays one. What was kept for apps on this computer and the network is the site's, as for the person, while the agent is of this computer; for one of another machine it is asked again, once for each page that loads, but for what is on its own machine (`strangerTo`, `guard.ts`). A service worker's request names no page, so it counts as one of every page and frame of its site (`strangersAt`, `guests.ts`); with none of them open it reaches nothing nearer than the web.
- **Take control, Stop and taking leave back count in main at once**, and stand until the user says otherwise. A call that was let through may still wait for its turn on the tab, for the clipboard or for a page to come up: whether it stands (`BrowserCall.stands`) is asked again right before it runs and at each of its steps, with nothing waited for in between, and it can be stopped from the moment it comes in. Main tells `crewd` after; one that does not listen changes nothing. Stop ends every call, tab and leave of the session and of those above and below it, until its next turn (`BrowserCaller.turn_ms`), or for ten minutes when its `crewd` says nothing of turns. Taking its leave back is the same.
- **What a script left goes too** (`scripts.ts`). After `browser_evaluate`, each of the three loads the page again and never sends a form twice. First it closes every window the page opened, also one of another site that the person had there before: the script could send it to a blank page of its own and come back by it (`popupsOf`, `guests.ts`). Until the new document is there the old one opens no other. So does the agent letting go of the page, by itself, at the end of its turn or with its machine out of reach, and the end of the leave it ran by, at the moment it ends: its session deleted, 30 minutes with no use, or its 2 hours over. From the press until the next document is there, main gives the old one no key, pointer or paste and lets none of its requests out; the bar says "Reloading". With something written in the page the user is asked first, in its bar, and on "Not now" the bar goes on saying that the script may still read what they write.
- **A machine hears how many pages there are**, and the address and title only of those its sessions have leave for (`BrowserHostPage.seen_by`). Of one the user took it hears the site and no more, until they hand it back (`pageAsTold`).
- **`crewd` asks first, as a courtesy** (`crates/crew-core/src/browser_access.rs`): so its session waits as for an approval, `browser.user_access` can be `never`, and it lets go of the user's tabs when its turn ends. A subagent's request names the chat at the top, where the user is asked (`askedIn`); the yes still covers only the one that asked and those under it. `always` spares only that question: main still asks its own. An older `crewd` that knows none of this is refused until the user says yes on the card main raises for the session its lease names; its call answers that it is still waiting, and is made again.

This is as good as the machine a session is on: any program there that runs as that user can speak for its sessions (see "Who is calling").

An agent that has a page puts nothing over the user's screen nor on their clipboard. A file field opens no dialog, and takes files with `browser_act` attach: paths in the workspace, read by `crewd` and sent as what is in them (`attach.rs`). The clipboard is looked at from main ten times a second while an agent acts or a script of its is left (`clipboard-guard.ts`): Chromium writes with each copy the frame it is of, and one of such a page, with no press of the user's in it, is undone. A download goes to their downloads folder and the page's list, under a name with nothing hidden in it; one that runs when it is opened waits in that list until they keep it, and is in no folder of theirs before. `print()`, another app and the mail app do nothing. A page handed over brings the agent's sign-in only where the user has no cookie of that site, and the card says so.

### The window's pages

A page is a `<webview>`, and one that is moved in the document loads again. So pages are not in their tabs: `features/browser/PageLayer.tsx` keeps every loaded one as a child of the window, and each lies over the place its tab keeps for it (`.pg-area`) by CSS anchors. Whatever moves that place moves the page in the same frame, with no measuring. What lies over a page (what it asks, its find bar, why it did not load) is drawn with it, in `PageHolder.tsx`; what opens from its bar floats over everything, as any popover.

- **The tab holds an id.** `state/browserPages.ts` has the rest: what is kept of each page (its address, title, icon and machine), and what a loaded one is doing. A private page is in memory only.
- **`runPage.ts` runs one page**: it builds the guest, turns its events into that state, and holds its controls (`state/browserControls.ts`), which the bar, the keys and the menus use without knowing where it is.
- **`state/browserLoaded.ts` says which pages are loaded**: those on screen, those that were gone to, and those with something to lose. Only while the system is out of memory does one go to sleep (`lib/browser/retention.ts`); its back and forward list, with where each was read, is in crewd, and it comes back from it.
- **A page has the pointer and the keys to itself.** Main sends back the keys that are the window's (`shell/pageKeys.ts`) and says each press, which `PageLayer` repeats on the page's holder so a menu closes. While a button is held that was pressed outside, pages let the pointer by.
- **What a page asks is answered over it.** `alert`, `confirm` and `prompt` stop the page until main has the answer (`electron/browser/page-dialogs.ts`). Chromium does not wait to know whether a page with unsaved changes may be left: it stays, the person is asked, and on a yes it goes again (`electron/browser/leave.ts`). An agent that drives the page keeps its own rules for both.
- **A file is a page too**, only when its path is typed (`state/browserFiles.ts`): main serves it with what is beside it (`electron/browser/files.ts`), in a session of its own that has none of the person's sign-ins. The web and a file never share a guest.
- **A page can be held to a size** (`state/browserSizes.ts`), a phone's or any other. Its element is told by CSS variables, so a drag draws nothing in React, and it is drawn smaller to fit with `scale`: the page still has that size to itself. Not while an agent has it.
- **The history is a tab**, one per workspace (`features/browser/HistoryPage.tsx`). `state/visits.ts` holds what each has read of it, a page at a time, so its tab is come back to as it was; coming back reads its start again and joins the two (`lib/browser/visited.ts`).
- **Developer tools are a window of their own.** Docked, they would be a native view over everything the window draws: each menu, drag and slide would have to hide it and put a picture in its place, for a strip some 340 wide in the right side.
- **`openPage` (`state/links.ts`) is how anything opens an address**: on the right side, or in the tab that has it. A link says it through `lib/links.ts`, which the kit can use too; ⌘ sends it to the default browser, and so does every link when Settings' Browser says so (`linksGoOut`), but for another machine's `localhost`, which only opens here.

### Agents in the window's pages

Agents may use the browser unless the person says no in that window, in Settings' Browser, and they ask first all the same. `state/browserForAgents.ts` keeps it in one key of its `localStorage`, `crew:browserForAgents`, and only when it is on loads the rest and calls `ready()`. `UNSAID` there is what it is where nobody has said, which is on; an `off` that was said stays. `browser.user_access`, which crewd reads too, is over it: `never` stops every window, so that is what turning it off leaves. While it is off main dials no crewd as a browser, on any machine.

Turning it off is one word to main, `unready()` (`offerBrowser`, `electron/browser/agent-host.ts`), and leaves nothing of theirs: main forgets every leave and every yes, closes the windows they opened, cleans every page with a script of theirs, also those where the user said "Not now", ends every call, tells the window how it ended, and only then stops. "Reload" and "Not now" still work, for the pages with something written in them. From then on `ready()` counts only with a press main saw in the last two seconds, so nothing but the user turns it on again; where main says no, the window stays off. A window that loads again or crashes is not that: main stops with it, and what was allowed stands when it is back.

- **The window says which pages and workspaces there are** (`state/browserAgents.ts`), never a private page, a file or an empty one. Main lets in only calls on those of a workspace both have, or on a tab that machine opened (`machine-hosts.ts`).
- **Main knows who uses what from the calls that run** (`holds.ts`), and leases only say when a tab is let go of: a machine that says none has its bar and its Stop as any other. All of it goes to the window as one thing, `AgentsSay`.
- **Who uses the browser is said in every workspace** (`shell/BrowserMark.tsx`), with a Stop: in the sidebar's foot, or over the window while the sidebar is away.
- **A page an agent acts in takes nothing from the person** (`state/browserHolds.ts`), and one it only reads takes all as before. The window's own cover takes what they press, main drops the keys that get to it, and `controlsOf` gives no controls, so neither do the bar, the menus and the keys. An agent's press gives its page the window's keyboard, as any press does: `lib/browser/keepFocus.ts` has it back before the next letter.
- **It is drawn wherever its tab is** (`browser.css`): out of sight it lies under the side that is there, as wide as it is on it, since a page with no size cannot be pressed nor photographed. Its pointer moves by `transform` (`state/browserHands.ts`), and React does not hear of it.
- **What it does is said by its pointer** (`lib/browser/deeds.ts`), and the bar says who. Main tells it as each call begins and ends (`Page.tells`, `agent-tools.ts`), one way and with nothing waiting on it: what kind of thing it is, and the name of the element it is done to. What is written in a field, a script and an address are never told, a letter pressed is only `type`, and the name, which is the page's own words, comes cut short and is drawn quoted, as plain text.
- **Leave to use the browser is not in the transcript.** `state/browserAccessLive.ts` hears what each machine and main ask; the card is at the end of the chat the user drives (`askedIn`, or else who asks), and once answered its row stays under the row that was the last then, until the window loads again.
- **An agent's own pages** come the same way (`state/ownPagesLive.ts`), and a picture of one is asked for only while it is looked at.
- **A browser tool's error is not logged**, only its size: it may be the page's own words (`crates/crew-core/src/trace.rs`).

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

The user's browser tabs live on the Mac: a machine's tools reach them through main, and `localhost` in a remote workspace goes through the machine's SOCKS5 proxy, under the name `<machine>.localhost`. So does the `localhost` of the window's own `crewd` when that one is on another computer, as with `npm run app:host`: the window can tell by its home folder. The agents' own browser runs on the machine itself. A page of a machine is the user's own to that machine alone (`electron/browser/local-network.ts`): to reach this computer, another machine, their network or the tailnet it is asked about, as one from the web is. A request that says nobody's name goes to the web and no nearer, unless main said it is its own (`expect`). A socket of a worker that has no page never comes by `webRequest`: so there are no shared workers, and a service worker has nothing to open a socket with (`worker-sockets.ts`). Nothing is loaded ahead of a visit (speculation rules, `rel="prefetch"`): the request is dropped by its `Sec-Purpose` header (`guests.ts`). All pages share one browser session: what a remote agent may use of it is what the user said yes to, site by site ("Leave to use the user's browser").
