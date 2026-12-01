# Crew performance baseline (daily usage)

Diagnosis only: nothing was fixed. Numbers are p50 / p95 with sd (standard deviation) across runs. Two environments:

- **Linux (primary for the fixers)**: devbox, AMD Ryzen 5 3600 (12 threads), 38 GB, Linux 7.0, Electron under `xvfb-run` (software rendering, so style/layout/paint cost is inflated against a real GPU), tag `linux`, files `.perf/raw/linux-*.json`.
- **macOS (reference, the user's class of machine)**: Apple silicon, Darwin 23.6, real GPU, tag `real-prod`, files `.perf/raw/real-prod-*.json`. All 15 scenarios ran here, Linux ran the six asked for.

Both: production renderer build with React's profiling build and component names (`scripts/perf/vite.perf.config.ts`, `VITE_CREW_PERF=1`), debug crewd, fake `claude` that streams (`e2e/bin/claude`, command `stream <s> <words/s> <tool every s>`), isolated profile `.perf/profile-real` (936 sessions, 105k blocks, 3 heavy workspaces matched to `.perf/calibration.md`). Background throttling disabled so frames are real. Each scenario restarts the app and restores the pristine DB.

Linux variance is large (sd often 30 to 100 percent of the mean at p95): xvfb software rendering and a shared devbox. Compare before/after with the same tag, 3 runs, and read p50 plus sd, not single runs.

## How to run

```
npm run perf -- --only switch,idle                              # seeds, builds, runs (locks, xvfb on linux)
npm run perf -- --profile <dir> --only burst --tag mine         # a profile copy of your own
CREW_PERF_CREWD=<hub>/target/debug/crewd ...                    # reuse a built crewd
```
Scenarios: switch switchload idle idlews stream working typing tabs scroll hidden burst lifecycle huge storm longrun. Other flags: `--mode dev`, `--tier stress`, `--runs`, `--cycles`, `--rebuild`, `--reseed`. See `.perf/READY` and the header of `scripts/perf/run.mjs`. The `longrun` scenario (heap/DOM/listeners over time) is built but was not run: no growth was seen in the 20-cycle switch loops (heap 39.9 to 42.2 MB, nodes and listeners flat), and the quick 1-minute smoke showed heap following mounted chats, not time.

## Headline numbers

| | macOS warm | macOS cold (first visit) | Linux warm | Linux cold |
|---|---|---|---|---|
| Workspace switch, click to settled | p50 270 / p95 531 ms (sd 98) | 329 / 474 | 306 / 606 (sd 132) | 515 / 2323 (sd 752) |
| Click to first frame of the target chat | 27 / 41 ms | 56 / 68 | 83 / 205 | 162 / 783 |
| Long tasks (over 50 ms) per switch | 0 | 1 (51 ms) | 1 (71 ms), p95 2 (196 ms) | 2, p95 11 (1177 ms) |
| React commits per switch | 9 | 17 | 6 | 16 |
| Components rendered per switch (census) | 1558 to 1891, p95 2549 to 3551 | | 671, p95 1532 | |
| IPC per switch | 5 requests, 42 KB | 26 requests, 760 KB | 5, 42 KB | 26, 756 KB |

A warm switch with short threads is not the problem: 270 ms settled but only 27 ms to the first frame and no long task. The user's "se pega" shows up when the target thread is long, when agents stream behind, and on first visits.

## Scenario results

### 5. Switching workspaces (warm, 20 cycles x 3 targets; cold, 5 runs)
- Warm macOS per target: crew 411 ms settled (it has the 576-row sidebar), cuddles 265, KnowHub 266. Script 31 ms, style 13 ms, layout 6.5 ms per switch.
- Per switch React renders 1.5k to 1.9k components across 5 to 9 commits. Top by count: sidebar row internals re-rendering with identical props (`TwoLines`, `RowMenuButton`, `TreeGlyph`, `StatusDot`, `ProviderIcon`, icon wrappers: 49 to 93 renders each, mostly "wasted"), `AskedOrSaid` 137 wasted, `MentionText` 114. By self time: `App` 15.6 ms, `SlideShell` 14.2, `WorkspacePanes` 6.7, `SidebarShell` 6.5, `TurnChats` 5.2.
- Cold: 17 commits, 26 requests, 760 KB; the first visit of a workspace fetches its session list and the transcript tails. Not refetched on a warm switch (5 requests).
- Heap before/after 20 cycles: 39.9 to 42.2 MB, DOM nodes 7895 to 7895, listeners 827 to 827: no leak in switching.
- CPU profile of 12 switches (macOS): 2041 ms busy, `scrollIntoView` 175 to 187 ms (9 percent), a forced synchronous layout (see hotspot 3).

### 5b. Switch by size of the target transcript (macOS, cuddles bot, 4 swings per size)
| Messages loaded in target | click to first frame | settled | long task | style recalc | layout | dropped frames |
|---|---|---|---|---|---|---|
| 80 | 39 ms | 247 | 0 | 9 ms | 10 ms | 3 |
| 407 | 209 | 260 | 204 ms | 123 | 48 | 26 |
| 820 | 432 | 483 | 425 | 262 | 91 | 55 |
| 1609 | 928 (p95 1114) | 1018 | 918 | 594 | 192 | 122 |

Cost is linear in loaded blocks and dominated by Recalculate Style, not script (script 40 to 112 ms). Un-hiding a pane forces style and layout of the whole un-virtualized transcript. With 5 agents streaming elsewhere at 1609 loaded: first frame 972 ms, one 961 ms long task, and 6.8k components rendered.

### 1. Sessions streaming at once (macOS, 25 words/s each plus a tool call every 2 s; 30 s windows x 3)
| Condition | script ms/s | style+layout ms/s | commits/s | components rendered per 15 s | crewd CPU |
|---|---|---|---|---|---|
| idle | 2.3 | 0 | 0 | 0 | 0 |
| 1 visible chat | 82 (sd 19) | 18 | 21 | 49k | 1.2% |
| 7 streams all hidden/off-screen | 62 (sd 19) | 26 | 16.5 | 31k | 7% |
| 1 visible + 7 hidden | 106 (sd 39) | 29 | 37 | 69k | 6% |

Per streamed word: 3.3 ms visible. Output in one chat re-renders the whole open chat (`TurnChat` 658 ms, `DefaultChatSurface` 583, `Transcript` 417, `Rows` 323 self time over 15 s), the folded turns of the old part of the thread (`TurnFold`, `Collapsible*`, `Under`, `Captures`, `AskedOrSaid` rendered 2.8k to 4.3k times per 15 s with unchanged props) and, with several streams, sidebar rows (`FloatingTree`, `MenuRoot`, `GitBranch` icons, `ProviderIcon`: 600 to 1155 renders). Streaming in hidden chats and in other workspaces costs almost as much as in the visible one. Dropped frames 3 to 5 per 30 s, no long task: it is steady CPU, not hitches.

### A1. Panes kept mounted: 5, 20, 50 visited chats (macOS, 4 hidden chats streaming, typing in the visible one)
| Mounted chats | heap | DOM nodes | listeners | script ms/s quiet | script ms/s, 4 hidden streaming | commits/s | key to paint p50 / p95 |
|---|---|---|---|---|---|---|---|
| 5 | 35 MB | 3.1k | 763 | 8.8 | 169 (sd 10) | 55.6 | 5.5 / 10.9 ms |
| 20 | 61 MB | 40.6k | 2035 | 27 | 160 (sd 12) | 55.2 | 5.0 / 10.9 |
| 50 | 107 MB | 114.6k | 4590 | 9.0 | 210 (sd 21) | 55.7 | 6.7 / 11.4 |

Confirmed with the profiler: hidden chats commit on every event (Rows renders 1005 to 1094 in 12 s with only hidden chats streaming; `AskedOrSaid` 15k renders, `TurnFold`/`Collapsible*` 14k to 15k). Memory grows about 1.4 MB and 2.3k DOM nodes per mounted chat. The streaming cost per hidden chat is roughly constant (about 40 ms of script per second per streaming chat); mounted-but-quiet chats cost nothing in script. Typing latency is NOT degraded (see 3).

### 3. Typing in the composer (key to next paint)
| | macOS p50 / p95 (sd) | Linux p50 / p95 (sd) |
|---|---|---|
| quiet | 8.8 / 12 (2.0) | 13.2 / 22.6 (4.8) |
| streaming in 6 hidden chats | 8.1 / 10.7 (1.4) | 15.1 / 28.7 (6.2) |
| streaming in this chat | 7.1 / 11.3 (2.3) | 15.1 / 30.2 (7.1) |
| streaming everywhere | 7.3 / 11.1 (2.0) | 19.5 / 59 (17.2), 2 long tasks |

Input latency is fine on a real GPU even under streaming; on the slower software-rendered Linux it degrades under load (p95 59 ms). Not the user-visible problem on macOS.

### 2. Long transcripts, loading earlier and scrolling (macOS / Linux)
| Loaded messages | heap | DOM nodes | listeners |
|---|---|---|---|
| 80 | 32 MB | 2.5k | 527 |
| 407 | 58 | 58k | 1.1k |
| 820 | 84 | 127k | 1.8k |
| 1609 | 137 | 281k | 3.3k |
(Linux: 40, 62, 87, 139 MB; 22k to 301k nodes.) About 0.17 MB heap and 175 DOM nodes per message; nothing is virtualized (`Rows.tsx:38` maps every row, `Transcript.tsx:297`).
- "Earlier messages" click, macOS: settled 698 ms p50 / 1051 p95, 428 ms long task, style recalc 388 ms (Linux: 1385 / 4245 ms, 1089 ms long tasks, style 660 ms).
- Scrolling up through the loaded history (60 wheel steps), macOS: 731 dropped frames, 4.6 s of long tasks, style recalc 4005 ms (script only 730). Linux: 959 dropped, 14.8 s long tasks, style 8777 ms. Scrolling down: 132 dropped (macOS), 254 (Linux), script 465 ms and an `elementFromPoint` loop in `rowAtTop` (`Transcript.tsx:63`) takes 514 to 665 ms of a 2.4 s profile.

### A3. Burst into a long bot thread (100 words/s plus tool calls, 15 s x 3)
- macOS: 80 loaded 41 ms/s script, 0 long tasks; 1500 loaded 424 ms/s script, 9 long tasks, longest 686 ms; 1767 loaded 451 ms/s, 7 long tasks, longest 889 ms. The same bot out of sight (another workspace on screen): 670 ms/s script on the first macOS pass, 1 ms/s on the rerun once its thread was no longer loaded: a hidden mounted thread keeps paying for as many blocks as it holds.
- Linux: 80 loaded 518 ms/s script (sd 204), 73 long tasks, longest 168 ms; 1508 loaded 928 ms/s (sd 127), 216 long tasks, longest 1063 ms. Hidden: 158 ms/s, 14 long tasks. Profile of the hidden case is dominated by React reconcile (`HE`, `n$`, 23 s and 18 s of self time over three runs).
- Cost scales with thread length (O(n) per event: `applyEvent` copies the array, `blocks.ts:370`, and `groupRows`/`foldTurns` recompute over all blocks at every frame, `Transcript.tsx:94-105`).

### 6/A4. Storm: 40 sessions finish within 9 s (macOS / Linux)
- macOS: settled 6977 ms, 134 commits, script 417 ms (sd 65), style 425 ms (sd 107), 3731 events, 763 KB, 41 dropped frames, crewd 1170 ms CPU, no long task. 16.2k components rendered, **`Toast` 2756 renders** and `TwoLines`/`RowMenuButton`/`StatusDot` 900 each.
- Linux: settled 14.7 s, 25 long tasks (1866 ms), longest 183 ms, 366 dropped frames, script 3310 ms, style 3025 ms. **`Toast` 5410 renders, `Toaster` 403 renders (449 ms self)**. 9.2k components.
- Wire: `transcript-apply` 3080 events (631 KB), `session-status` 80 (13 KB), `mailbox-changed` 80. crewd is not the bottleneck (1.2 to 1.9 s CPU for the whole storm).

### 7. Idle
- Nothing runs on a heavy workspace: 0.03 to 0.07 commits/s, 0 mutations/s, script 0.4 to 2 ms/s, renderer CPU 1.0 to 4.4 percent, crewd 0 to 0.3 percent (macOS and Linux agree: script 0.9 to 1.9 ms/s on Linux, Tab 2.5 to 3.5 percent). With 6 to 10 processes logging each second: no change in the renderer, crewd 0.2 to 0.3 percent.
- Only timers: `Connection.armPing` every 5 s, usage polls (30 s and 60 s). No infinite CSS animations (0 running animations in all three workspaces). The 1 s clocks (`Activity.tsx:285`, `:676`, `Panel.tsx:77`, `AgentView.tsx:130`) tick only while a turn is working: not an idle cost, but see hotspot 6.
- One outlier: idle on cuddles right after a switch showed 22 percent Tab and 25.7 percent GPU CPU for one window (the first run only, did not repeat in 3 runs).

### A4. Lifecycle (macOS)
- Kill crewd with 30 chats loaded: the app answers a new daemon by reloading the window (`electron/main.ts:127`, `onNewDaemon: () => win?.reload()`): 452 ms to a new daemon, 2967 ms to a settled window, 3 MB transferred, 48 commits, a 51 ms long task, the 30 loaded threads and their scroll state are gone.
- Renderer suspended 30 s (SIGSTOP) with 4 chats streaming: on resume 2580 events (454 KB) are applied in one go: 18 commits, 1910 components, no long task. Coalescing per frame works. A window hidden for 15 s then shown: no hitch (rAF paused, but nothing queued, 0 commits).

### A5. Huge tool output (1.29 MB, macOS)
Loading the page that holds it: one `transcript_tail` response of 1.17 MB in 26 ms; settled 253 to 288 ms, no long task; the app does not render the output until opened. Not a hotspot as a response. The profile shows `findNextMatchSync` (75 ms, the in-chat search/finder) on load.

### Tab switching inside a workspace (macOS, 6 tabs, 20 cycles)
Warm: first frame 30 / 48 ms, settled 52 / 82 ms, 0 long tasks, 5 commits, script 26 ms. Cold (first draw of a restored tab): 217 / 379 ms, one 59 to 183 ms long task. Sidebar toggle: 116 ms settled, 0 dropped. Tab switching is healthy.

## Ranked hotspots (impact on daily use = frequency x cost)

1. **Streaming re-renders the whole transcript on every event, in every mounted chat (frontend, systemic).** Evidence: 3.3 ms per streamed word visible; 31k to 69k component renders per 15 s; hidden chats commit as much as visible ones (Rows 1005 renders per 12 s with only hidden chats streaming, 55 commits/s with 4 hidden streams, 160 to 210 ms/s of script, linear in the number of streams). Cause: `useThread` subscribes every mounted pane to the transcript store (`src/hooks/useThread.ts:7-10`, `src/lib/transcript.ts:111` `subscribe`), `publish` hands a new `blocks` array per frame (`transcript.ts:292`), then `Transcript` recomputes `groupRows`/`splitQueued`/`foldTurns` for ALL blocks in a `useMemo([blocks,...])` (`Transcript.tsx:94-105`), and `Rows` (`Rows.tsx:38`) re-renders every row; `TurnFold`, `Collapsible`, `AskedOrSaid`, `Captures` are not memoized and render with unchanged props (`Rows.tsx:177`, `Orchestration.tsx:450`, `Activity.tsx:217`). The `memo` around `HeldChat` (`TurnChats.tsx:80-95`) cannot stop store-driven renders. Gain: 70 to 90 percent of streaming script time (hidden panes paused: about 100 ms/s per 4 hidden streams; incremental grouping plus memoized rows: most of the visible 82 ms/s). Confidence: high.
2. **Un-virtualized transcript: cost linear in loaded blocks, dominated by Recalculate Style (frontend).** Evidence: switch to a thread with 1609 loaded messages 928 ms to first frame and a 918 ms long task (macOS), 175 DOM nodes and 0.17 MB per message, "Earlier messages" 700 ms per click, scrolling up 731 dropped frames. `Rows.tsx:38`, `Transcript.tsx:297`. Gain: 80 to 95 percent of those long tasks with `content-visibility: auto` plus `contain-intrinsic-size` on rows (pattern exists at `index.css:1822`), safer than virtualizing (scroll anchoring in `Transcript.tsx`). Confidence: high on cause, medium on gain.
3. **`scrollIntoView` in a layout effect forces a synchronous full-document layout at every workspace switch (frontend).** Evidence: `scrollIntoView` self time 187 ms of 2041 ms busy over 12 switches on macOS (416 ms on Linux), 8990 ms over 10 switches with 1600 loaded blocks and 5 streaming agents (about 900 ms per switch); its call chain is React's layout-effect commit phase. Suspect: `RailScroll` `useLayoutEffect` on `activeId` (`src/chrome/WorkspaceRail.tsx:438-440`), which must read layout while the new pane is un-hidden. Gain: 10 to 40 percent of switch script time, up to 90 percent of the long-transcript switch if it is the flush that pays for the style recalculation of hidden 1609 blocks (moving it out of the layout phase only defers that cost; pair with hotspot 2). Confidence: medium (call chain proven, caller attribution by reading the code, not isolated by removal).
4. **Sidebar and chrome rows re-render with identical props on every switch and every status event (frontend).** Evidence: per switch `TwoLines`, `RowMenuButton`, `TreeGlyph`, `StatusDot`, `ProviderIcon`, `NavRow`, `FloatingTree` 49 to 93 renders each, almost all with the same props; in the storm `TwoLines`/`RowMenuButton` 900 to 940 and 190 on Linux. `App`, `SlideShell`, `WorkspacePanes` re-render on each switch (15.6, 14.2, 6.7 ms self). `src/chrome/WorkspaceSidebar.tsx:120,835,987`, `src/chrome/SettingsSidebar.tsx:195`. Gain: 20 to 35 percent of warm switch script, and the sidebar share of streaming/storm commits. Confidence: medium-high.
5. **Toast stack renders thousands of times in a storm (frontend).** Evidence: `Toast` 2756 renders (macOS) and 5410 plus `Toaster` 403 renders, 449 ms self (Linux) for 40 sessions finishing in 9 s; script 417 to 3310 ms, 25 long tasks on Linux. Cause: sonner's stack re-renders on each toast, plus the `MutationObserver` that calls `setLive(querySelectorAll(...))` on every attribute/childList change under the stack (`src/chrome/Toaster.tsx:66-72`). Gain: roughly 25 to 40 percent of storm script on both platforms; cap or coalesce toasts when many arrive together. Confidence: medium-high.
6. **Per-event O(n) work on long threads (frontend, scales with length).** Evidence: burst of 100 events/s on 1500 loaded blocks: 424 ms/s script and 9 long tasks (macOS), 928 ms/s and 216 long tasks (Linux). `appendStreaming` copies the whole array per delta (`src/lib/blocks.ts:365-371`, `applyEvent` at `blocks.ts:370`) before the per-frame batching in `transcript.ts:275`, and `Transcript` re-groups everything. Largely the same fix as hotspot 1 (incremental rows). Confidence: high on cause, gain overlaps hotspot 1.
7. **A new daemon reloads the whole window (IPC/lifecycle).** Evidence: kill to settled 2967 ms, 3 MB refetched, all loaded threads and scroll positions lost (`electron/main.ts:127,266,374`, `onNewDaemon: () => win?.reload()`). Rare event; gain: avoids a 3 s freeze and state loss on daemon updates. Confidence: high on cause, low frequency.
8. **Cold first visit of a workspace** (IPC plus frontend): 17 commits, 26 requests, 760 KB, 90 ms script (macOS), 515 ms settled and a 1177 ms p95 on Linux. Acceptable; session lists could be prefetched. Low priority.

Not hotspots (measured): idle CPU (about 0), typing latency on macOS (8 ms p50, no degradation under streaming), warm tab switching (52 ms), switching with short threads (27 ms to first frame), crewd CPU (1 to 7 percent while 7 chats stream; at most 1.9 s CPU for a 40-session storm), the 1.29 MB tool output (26 ms), JS heap leaks over 20 switch cycles (flat), window hidden then shown, renderer suspended 30 s.

## Caveats
- Linux runs under Xvfb with software rendering: style, layout and paint are about 3 to 10 times slower than macOS and variance is high; use it for relative before/after only. macOS numbers are from one machine and one day.
- The census walks React fibers (profiling build) and perturbs timing; counts are reliable, milliseconds of the census pass are not (the timed runs have the walk off).
- The burst and stream scenarios append real blocks to the thread; each scenario restores the pristine DB, but inside one scenario later sizes include earlier bursts.
- `scrollIntoView` attribution (hotspot 3) comes from the call chain and code reading; confirm by A/B before relying on the full gain.
- Not run: `longrun` (15 to 30 min), `tier stress`, `--mode dev`, remote latency, WebGL terminal contexts.
