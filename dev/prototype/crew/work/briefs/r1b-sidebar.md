# R1b Sidebar, places rail and usage

AUDITORIA: section 1 "Sidebar y navegación" (all rows except "Collapse limpio", which is the Window agent's).
You own: `surfaces/sidebar.js`, `surfaces/sidebar.css`.

1. Workspace header and dropdown (`work/before/audit/*`, HANDOFF): last item cut against the line, dot and check in the same trailing column (base may have fixed: verify), selected not bold. Drag to reorder: a visible hint it can be dragged (handle on hover or cursor), a good dragging state (lifted item, gap where it drops), Escape cancels.
2. One and Places: Places is icons only, tooltip after ~130 ms; keep.
3. Visual weight like affectUI: measure against `refs/app-shell.txt` and `refs/k-app-shell.png`: row heights, text size, icon stroke, group label spacing. Write a small table: ours vs theirs.
4. Add button unified (the + menu): New session, New bot, New workspace... it must open the real flows (the Dialogs agent builds New workspace and New bot; register calls to `ACT.newWorkspace` / `ACT.newBot` or whatever names exist: coordinate via the director if unclear). No toast stubs.
5. "Less" on bots as faces uses an X that reads as close: use a chevron or "Show less" pattern, same as "More".
6. Usage: start from the real app (`refs/app-src/chrome/UsageButton.tsx`, `UsageWindow.tsx`, `UsageTokens.tsx`): one ring per provider with what's left. Polish thickness, size, contrast, alignment, low states (amber soon, red out). The popover: no unexplained black marks (today's pace ticks), not too much data per provider: per provider its name, plan, what's left now and when it resets, and a warning only if it will run out. Compact. Keep "Usage settings" link to Settings > Usage.
7. In New routine two sidebar rows look highlighted at once (Routines and Services, `work/before/audit/n2.png`): find out if it's a stuck hover or two selected and fix: one highlighted row max, and hover never sticks after navigation.
8. Many sessions (`state=busy`, `state=stress`): long names ellipsize, status dots in one column, nothing jumps when a status changes.
9. Bots as list and as faces, One and Places, wide and narrow, all 32 combos: look at them.
