# R1e App Settings

AUDITORIA: section 1 "Settings". HANDOFF "Settings y dialog del workspace".
You own: `surfaces/settings.js`, `surfaces/settings.css`. Content source: `work/legacy/prefs.js` (an older, richer Settings that was never wired: connectors, machines, usage, editable shortcuts, workspace repos and changes). Use it as content, not design: pass everything through the kit and look at it critically. The real app: `refs/app-src/surfaces/settings/`, `SettingsView.tsx`, `NotificationSettings.tsx`, `TerminalSettings.tsx`, `chrome/SettingsSidebar.tsx`, `SettingsSection.tsx`, `SettingsDialog.tsx`.

1. Settings takes the whole sidebar with a back arrow; the sidebar slides to the sections. The user felt the opening animation got lost: compare also how the page enters, restore what was liked (sidebar slides, page fades/settles), and the right panel never animates at that moment.
2. At least as complete as the app, better presented: General (with the own-background picker: picture choice, your own image), Notifications, Shortcuts (editable: click a row, press keys, conflicts, reset; it's the only place shortcuts show), Browser, Agents, Connectors (the app calls them Connectors, not Accounts: explore, connect, accounts per connector, permissions, per workspace, add your own), Machines (add, status, central machine, update, remove, with real states), Usage (opens now: make it right, with the same meters as the sidebar's usage), About.
3. Looks like affectUI's settings (`refs/k-settings-*.png`, `refs/settings-*.txt` measured), minus their descriptions.
4. No descriptions anywhere (base removed them; don't bring them back from prefs.js).
5. Destructive actions (Remove, Delete) are not always-visible red boxes: neutral until confirm, or in a row's menu.
6. Every noop button on these pages: build the flow (inline, a small dialog from the kit, or a popover) or remove it.
7. All 32 combos (Settings in Island must keep the island: report to director if the material breaks it), One/Places, wide/narrow, stress data (many connectors, long names).
