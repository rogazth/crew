# R3f: dialogs without the glass frame. Captures: work/r3/dialogs/

The user, looking at the bot dialog (`work/r3/user/6.png`): "We're no longer using these windows with a halo / glass border. Careful there." BRIEF.md has the decision ("Dialogs: una sola hoja opaca").
Every window over the app: bot (new and edit), workspace settings (all sections), New workspace and its GitHub step, the confirmation (`.askbox`), the global search, and any other popover-window with a band around a sheet.
1. **One opaque sheet**: `--sheet`, one hairline, one soft shadow, one radius (16). No translucent band around an inner sheet, no inner radius, no inner ring, no backdrop-filter on the window, in all 4 styles and both themes. `.win > .pane` loses its margin, radius and ring and fills the window.
2. **Veil**: a plain dim like the app's `--backdrop` (`refs/app-src/index.css:80`; light about .3-.4, dark .6). No blur of what's behind.
3. **Workspace settings**: one sheet. Its nav on the left stays, on the same sheet or a very quiet flat tint reaching the window's edges, split by one hairline at most. No sheet inside a frame.
4. **New workspace**: same content, flow, positions, ball, draft-keeping and GitHub step, but on that opaque sheet: no smoked glass, no grain, no sheet floating on it; two columns on one sheet. The face stays a round picture place, drawn for a sheet (plain, not glass on smoke), text in ink colours, not white.
5. Size and top of every dialog stay as they are; nothing jumps between them; scroll fades, focus and Escape as now.
6. Remove what's left unused: `--winfill`, `--winblur`, `--winedge`, `--winpane`, `--veilblur`, `.glass` styles, their per-style rules in `app/materials.css`, and lines in KIT.md that describe them. If "glass" is only a name in JS, rename it if it's cheap.
You may edit kit/, app/materials.css, surfaces/bot.*, workspace.*, newworkspace.*, search.*, system.*. R3d is finishing a small pass (Memory rows' left edge in the bot dialog, dark logos in `app()`, a Full access confirmation): re-read files before editing.
Before/after captures of each window at 1418x852, light and dark, one of each in Liquid, Grain and Frosted, and narrow. Run the tools. Short report.
