# R1g Routines, Services and Library

AUDITORIA: section 1 "Routines, Services y Library", plus the "Remove/Delete always visible red" part of "Texto y principios" for these screens.
You own: `surfaces/places.js/.css`, `surfaces/routines.js/.css`, `surfaces/services.js/.css`, `surfaces/library.js/.css`.

1. They're a place, not a tab or dialog (keep). Opening one, or creating one, is a subview of the same module in the center panel with a breadcrumb on top ("Routines / Morning summary", "Routines / New routine"). The first crumb goes back to the list, and so does Escape (today Escape does nothing in the detail: check.mjs reports 6 escape failures). Never in the right panel.
2. `refs/k-agent-schedules.png` (and `refs/agent-schedules.txt`) for the list and the detail, not for the detail's position.
3. New routine and New service: a draft with Create and Cancel; a draft never appears in the list until created; Cancel and Escape discard (ask only if something was typed). Today it instantly creates "New routine" with a delete button.
4. Routine editor at least as complete as the app (`refs/app-src/surfaces/RoutineEditor.tsx`, `RoutinesView.tsx`, `chrome/RoutineCard.tsx`, `RoutineTrigger.tsx`, `CronField.tsx`, `TimePicker.tsx`, `DatePicker.tsx`): trigger (schedule, once), bot, instructions, last runs with their state and opening a run.
5. Service: output, states (running, stopped, starting, crashed, restarting), a failed service explains what happened (exit code, last lines), restart, auto restart (`ServicesView.tsx`, `ServiceEditor.tsx`, `ServiceParts.tsx`, `EmptyServices.tsx`, `ProcessTerminal.tsx`).
6. Library: first idea today. Add opening a file from there (it opens in the right panel as a tab, like files elsewhere), search, a folder's inside with breadcrumb, and empty state.
7. Delete is not an always-visible red box: in a menu or neutral with confirm.
8. Second lines only as per-row data (schedule, status, error).
9. Escape everywhere, keyboard. All 32 combos, One/Places (Places rail has its own icons for these), wide/narrow, `state=new` (empty), `state=busy`, stress.
