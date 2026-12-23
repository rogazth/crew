# Round 3, fixes after the critic

Read `work/r3/critic/REPORT.md` for the capture of each finding (paths relative to `work/r3/critic/`). Do only the numbers under your name. Common rules: `work/briefs/r3-common.md`. No commits, nothing outside this folder. Edit only your surface; if a fix needs the kit, say so in your result unless the line says it is yours.

Decisions already taken (they win over the report):
- **Full access:** choosing it for one session or one bot applies at once, with no confirmation. Only the default in Settings asks, because it changes every session. The chosen state looks the same everywhere: neutral icon and text, never red or blue.
- **Chosen** (a preview, a permission, a file card) is drawn one way: 1.5px ink edge. Never blue. It must not change the size of the thing.
- **Workspace menu:** as wide as its content, at least 200, at most 280. The composer's menus stay full width: do not touch them.

## R3a (window, sidebar, tip.js)
6 workspace menu width. 12 tooltips: show one only after the pointer really moves onto the thing, not when content changes under a still pointer. 13 a workspace image gets a hairline inner edge everywhere it is drawn (sidebar, menu, dialog), light and dark.

## R3b (composer)
1 the red of Full access in the composer goes neutral, and the same in the bot dialog's Permissions if it differs.

## R3c (dialogs)
2 New workspace narrow: close button in the corner, no hole under the image. 3 Escape clears the field together with the filter; a second Escape leaves the step. 4 one highlighted row only (the pointer and the keys move the same one), and focus stays in the search after a click. 7 the dialog keeps one height across its steps; the main button does not move. 8 the missing name works one way: the button is off until there is a name, in New workspace, New bot and New routine alike, with no red. Keep each dialog's button shape as it is. 14a the machine menu does not cover the name or the close button. 15b Edit bot: "Keep as mine" shares the right edge, without moving when its row is hovered.

## R3d (Settings and workspace dialog pages)
5 workspace dialog, Connectors: same component as Settings, two per row where they fit, same "Sign in" button. 14b the Usage tooltip never covers the filter chips. 15a the date beside "Undone" lines up with the rest. 9 in General previews and Permissions.

## R3e (Library, Routines, Services)
10 Run now stays in the same place with and without runs. 11 the service form and the created service share one column width, so nothing jumps on Create. 9 in the Library file card.

## Done when
Each fix clicked for real at 1418x852 in light and dark, plus `narrow=1` where it applies, captures at 2x in `work/r3/fix-<your letter>/` and opened by you. `node tools/globals.mjs`, `acts.mjs`, `cssclash.mjs` clean, and `SHARD=<your letter> PAR=4 node tools/check.mjs "<your screens>"` (SHARD keeps your output apart from the others working now). Text in captures now renders without hinting, so widths moved a little: look for anything newly cut in your surface. Result: one line per number and the capture names.
