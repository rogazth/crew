# R1c Tabs and right panel

AUDITORIA: section 1 "Tabs" and "Right panel".
You own: `surfaces/tabs.js`, `surfaces/tabs.css`, `surfaces/panel.js`, `surfaces/panel.css`.

1. Center tabs as in the app (`refs/app-src/chrome/TabBar.tsx` and what it uses): open, pin, drag, close are there; add reopen closed tab (tab menu and Cmd+Shift+T handled silently), scroll arrows when tabs overflow, groups by worktree as the app does them. Nothing changes size on hover (measured, keep it).
2. Close X on hover without covering the name, in both strips; in the right panel with little room the X doesn't appear and the name gets wiped (`work/before/audit/tabhover.png`). The fade for the X never shows at rest: today long names look washed out at rest.
3. Names truncated too early: "Budget." loses its extension. Truncate the middle of the name, keep the extension, or give tabs room; the user asked to see extensions.
4. Last right-panel tab doesn't close: it becomes a New tab (keep).
5. New tab shows "Open" first, "From this chat" after (keep); remove "Document", "Table", "Picture" (`c8.png`).
6. Files, table, browser and terminal views: at least as good as the current app (`refs/app-src/surfaces/FileView.tsx`, `FileEditor.tsx`, `ImageView.tsx`, `browser/`, `TerminalView.tsx`, `ProcessTerminal.tsx`, `editor/`). Terminal today is two lines: make it a real-looking terminal session with a prompt, output, scrollback, a running process state. Table: sticky header, number alignment, selection. Browser: address bar, back/forward actually navigate within fake pages, loading state. File icons with color and depth stay (they were liked).
7. Panel `noop` items ("Open in its app", "Show in Finder", "Save a copy", browser Back/Forward): make them do something believable or remove them.
8. Opening Settings must not animate the right panel (keep).
9. All 32 combos, One/Places, wide/narrow, many tabs (`state=busy`, `state=stress`).
