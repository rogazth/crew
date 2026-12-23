# R1f Workspace dialog, New workspace, New bot

AUDITORIA: section 1 "Dialog del workspace", section 2 first two bullets.
You own: `surfaces/workspace.js`, `surfaces/workspace.css`, and new files you create: `surfaces/newworkspace.js/.css`, `surfaces/bot.js/.css` (add them to index.html in the surfaces block).

1. New workspace (today a toast: `work/before/audit/n3.png`). Build it like the app's `refs/app-src/surfaces/NewWorkspace.tsx` (and `AddRepository.tsx`, `JoinWorkspaces.tsx`, `chrome/WorkspaceIcon.tsx`, `glass.tsx` for the material): it's the first piece of this redesign the user approved and the bar for every other dialog. Smoked glass, initials in the sphere, name and button fixed, one line per list element, GitHub as `{account}/{repo}`. Read the TSX carefully and reproduce the flow and the look in the prototype's kit.
2. Workspace dialog: same pieces and rhythm as Settings. Sections: General, Repos/folders, Connectors, Rules, Machines, Changes (the app: `WorkspaceDialog.tsx`, `WorkspaceRepos.tsx`, `WorkspaceMachines.tsx`, `WorkspaceRulesEditor.tsx`, `chrome/WorkspaceProfileSections.tsx`; content also in `work/legacy/prefs.js`). Today there are three of six.
3. Link a folder or repo from the workspace dialog with the same flow as New workspace (today "Add folder" invents a folder).
4. The dialog's material: like calm tech's (the user loves it): glass, not a colored background. It's restyled in materials.css through `.win` tokens (Window agent's file): tell the director what tokens you need.
5. New bot (today it creates a "Helper" without asking: `n1.png`): create and edit a bot: name, face, what it does, model, memory (`refs/app-src/chrome/BotDialog.tsx`, `MemoryCard.tsx`, `BotAvatar.tsx`, `DriverFace.tsx`, `BotPicker.tsx`). Editing opens from the bot's row menu or header (coordinate with the director: the sidebar is another agent's; expose `ACT.newBot` and `ACT.editBot(id)`, `ACT.newWorkspace`).
6. Remove workspace: neutral until confirm.
7. One primary per dialog with the exact action ("Create workspace", "Create bot", "Save"). Escape and a visible way out. Focus trapped in the dialog, first field focused.
8. All 32 combos, light/dark, wide/narrow, stress names.
