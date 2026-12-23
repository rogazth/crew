# Common rules for every round-1 agent

You work on a throwaway HTML/CSS/JS prototype (no build) in `/home/rogazth/crew/dev/prototype/crew`: Crew, a desktop app where AI agents work for people. It's for anyone, not only developers; the tone follows that. Never commit, never touch anything outside that folder, no git commands that change state, no worktrees.

## Read first, in this order
1. `BRIEF.md`: rules over everything. The 12 rules are each a past rejection.
2. `AUDITORIA.md`: the full scope with the real state of each request. Your section of it is named in your brief. Section 4 says when something is done. If what you see in the prototype disagrees with the audit, what you see wins: say so in your report.
3. `KIT.md`: where code lives (`kit/`, `app/`, `surfaces/`) and the kit API (controls and containers). Use kit pieces. Don't draw a piece by hand on a screen.
4. Your own brief file.

## Ownership (six other agents work in parallel)
- You own only the files your brief names. Edit nothing else unless your brief says so.
- `kit/kit.js` and `kit/kit.css`: you may **append** a new piece in a group marked with your surface name, if no existing piece does the job. Never change an existing kit piece; if one is wrong for you, write to the director (the session that started you, with `send_message`) saying what and why, and work around it meanwhile in your own file, marked `/* KIT? */`.
- `app/events.js` (the central click/key dispatcher) and `app/state.js` / `app/data.js` are shared: small, local edits only, re-read the file right before editing, never reformat. Prefer registering your own actions with `Object.assign(ACT, {...})` from your own file.
- `app/shell.css` and `app/materials.css` belong to the Window agent. If a material or layout looks wrong on your surface, fix what's yours (use the surface tokens: `--pop`, `--sheet`, ink tokens...) and tell the director what you saw in the material.
- A `state=stress` data set (very long names, Japanese, emoji, many items) is being added to `app/data.js` while you work. Use it when it lands.

## Rules that get work rejected
No secondary description lines (placeholder guides, tooltip if truly needed; a second line only if it's per-row data). Everything that opens closes, with a visible way out and Escape. One visual language from the kit. Popovers as wide as their content. Nothing jumps (hover, selection, tabs, workspace switch): measure boxes, don't eyeball. Selection never changes weight. No double hover, no nested borders, no badges for the normal case, no counters, no visible keyboard shortcuts (only in Settings > Shortcuts). Color only with meaning (blue waits for you, red failed, amber trouble soon). One filled primary button per view, its label says the exact action. Don't remove or move what wasn't asked; if you must, say it in the report. UI text in English, literal, short, no middle dots or long dashes as separators. Files show their extension.
Every button does what it says. Anything that today answers "Not part of this prototype" (the `noop` action) or a fake toast on your surface: build it, or remove the button. No component asks which layout or style it is in.

## References
`refs/` has affectUI captures (`k-*.png`, `components_*.png`, `app-shell*.png`) and measured text dumps (`*.txt`): structure, sizes and weight come from there, not their texts. `refs/app-src/` is the real app's current source (read only): the prototype must be at least as complete as it, better presented. `work/before/audit/*.png` are the captures the audit cites.

## How to check
- `node tools/check.mjs [regex]`: fast pass, ~1 min. `node tools/check.mjs --all [regex]`: every layout x style x theme, One/Places, list/faces, wide/narrow (~5 min, filter it to your screens). Contact sheets in `shots/check/`. **Note:** check.mjs wipes `shots/check/` each run and other agents run it too: copy what you need into your own folder right away.
- `node tools/shot.mjs <dir> "name|query|w|h|selector>>selector"`: single captures. Params at the top of `index.html` (`layout=A|B|C|D`, `style=solid|frosted|liquid|grain`, `theme`, `state=usual|busy|new|stress`, `rail=one|places`, `bots=list|faces`, `place=`, `page=`, `narrow=1`).
- `work/snap-base/` is the prototype before this round: `mkdir -p <dir> && OUT=<dir> node work/compare/compare.mjs $PWD/work/snap-base $PWD [regex]` shows what changed (others' changes will show up too).
- Linux has no SF, no SF Mono, no emoji font: monospace and emoji look different from the Mac. At deviceScaleFactor 1.25 Hanken's spacing looks uneven ("T heme"); that's rasterizing, not a bug.

## Done means (AUDITORIA section 4)
1. Built with the kit; side by side with its reference it fits. You **opened your captures** at full size next to the refs.
2. The 12 rules hold.
3. Looked at in all 4 layouts x 4 styles x light/dark, One and Places, bots list and faces, wide and narrow. Fix failures in tokens/material, never with a component patch.
4. Normal, busy, new (empty) and stress data.
5. Every control works, with hover, focus, disabled, loading and error where they exist. Keyboard and Escape.
6. Nothing jumps, measured.
Put your captures in `work/r1/<your-surface>/`. Your final message: what you did per audit row (row, new state, capture path), what you removed or moved without being asked, what you need from the kit or another surface, what you'd ask the user (product decisions you made provisionally). Short.

## Shared global scope
All scripts are plain scripts in one global scope. A top-level `const`/`function` with a name another file already uses breaks the whole page for every agent ("Identifier 'go' has already been declared" happened in round 1). Grep the name across `kit/ app/ surfaces/` before adding any top-level name, prefix surface-only helpers, and keep the page booting between edits.
Run `node tools/globals.mjs` after adding top-level names: it lists names declared in more than one script (a `function` redeclared elsewhere silently overrides the first one, no error).
Run `node tools/acts.mjs` too: it lists ACT/POPS handlers that one file silently replaces in another (it happened three times in round 1).
Run `node tools/cssclash.mjs` too: it lists classes styled bare (selector starting with the class alone) in more than one CSS file. A bare `.fold` in sidebar.css broke the kit's folders everywhere in round 2. Scope your rules under your surface's element or prefix the class; never restyle a kit class bare from a surface file.
