# Calibration (counts only, read-only on user's crew.sqlite3, 2026-11-30)

"nerblabs" = workspace "KnowHub V2" (path .../Developer/nerblabs/projects/knowhub-v2).
Note: in the DB `sessions.kind='terminal'` means a normal chat session; 'child' = sub-agent; 'bot' = bot's chat.

| workspace | sessions | bots | chat/child/bot | processes | worktree sessions | open tabs | msgs total | msgs max/session | msgs p50 | msgs p95 | MB total (text+extra) | MB max session |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew | 576 | 0 | 508/68/0 | 2 | 129 | 2 | 52704 | 858 | 50 | 321 | 160.7 | 8.3 |
| cuddles | 220 | 1 | 91/128/1 | 10 | 0 | 2 | 39384 | 7889 (bot) | 75 | 544 | 83.0 | 15.5 |
| KnowHub V2 (nerblabs) | 52 | 1 | 40/11/1 | 3 | 0 | 1 | 10004 | 3403 (bot) | 110 | 306 | 25.5 | 7.1 |
| (Home) | 88 | 3 | 84/1/3 | 0 | 0 | 2 | 3040 | 344 | 14 | 155 | 5.6 | 0.5 |
| (furryapp) | 59 | 1 | 44/14/1 | 6 | 0 | 10 | 4898 | 344 | 29 | 281 | 15.8 | 2.5 |
| (furryapp-website) | 29 | 0 | 29/0/0 | 5 | 0 | 1 | 2301 | 332 | 59 | 312 | 3.4 | 0.7 |

Whole DB: 6 workspaces, 112329 messages, 413 MB file, 0 routines, 612 background_entries, 4100 session_events.
Message mix: tool 85468 (avg extra_json 3.2 KB, max 1.29 MB), assistant 17625 (avg text 585 B, max 24 KB), user 5564, reasoning 1901, system 1709, question 44, approval 20.
Session status: idle ~all, 1 working, ~79 exited children.
Open tabs are few (1-10 per workspace); the heaviness is in session/bot counts and transcript sizes, not tabs.
No data contents were read.
