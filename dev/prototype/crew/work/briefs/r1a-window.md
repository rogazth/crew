# R1a Window, layouts and materials

AUDITORIA: section 1 "Ventana, layouts y estilos", plus "Collapse limpio de los dos lados" (Sidebar table), plus section 2 last bullet (the black selector bar).
You own: `app/shell.css`, `app/materials.css`, `app/shell.js` (draw/layout/columns), the selector bar `#bar` (find where it's built: grep `#bar`/`bar` in app/), `bg/`.

1. Four layouts equal to their affectUI references, measured: Flat `refs/app-shell-flat*.png`, Floating `refs/app-shell-floating*.png`, Inset `refs/app-shell.png` and `refs/k-app-shell.png`, Island `refs/app-shell-island*.png`, plus `refs/app-shell.txt`. Compare gutters, radii, sheet edges, column widths, header heights. Make a side-by-side sheet per layout in `work/r1/window/`.
2. Surfaces (BRIEF): only two, background and sheet. Flat: background only the sidebar. Floating: background the whole window, sheets float (white in light; in dark, sheets should not look lighter than they should: decide and say). Inset: background the frame; second column plus center are one sheet with one border (done in base, keep it). Island: background only inside the islands, also in Settings and with Places (`work/before/audit/b3.png`, `a5.png` show it lost).
3. Flat: right panel tabs white, not the background color (audit "Ver": check and fix).
4. Styles with their own character: Frosted must read as glass, not a grey gradient; in dark, the sidebar has blotches (`a2.png`). Liquid. Grain: fine noise like calm tech, but it must not dim sidebar text contrast (`b1.png`); popovers in Grain look brown and dirty; a gradient leaks into the model picker's top right in Frosted. Popovers and dialogs are restyled through the surface tokens (`.pop`, `.win`, see KIT.md), in one place per style.
5. Own background, customizable in Settings > General with your own picture: it must read well in all four layouts (the Settings agent owns the picker; you own how a picture shows through).
6. Collapse both sides (`#tl`, `#tr`): text and color must not look meagre during the animation; nothing reflows mid-slide.
7. The layout-asking rules listed in KIT.md ("Surface rules that asked which layout they are in"): they're in shell.css now. Replace them with tokens set per layout in shell.css that surfaces read (e.g. `--strip-bg`, `--top-pad`), so no surface rule names a layout. Tell the director which tokens surfaces must use.
8. Selector bar: remove nothing more (fonts already gone). At 900 wide every option must be visible and nothing clipped (check.mjs flags "Flat" and "Wide" touching edges): wrap, shrink or collapse groups into dropdowns. Every combination must work.
9. Contrast: text over every material meets AA for body text in light and dark.
Run `node tools/check.mjs --all` and look at every layout's contact sheet. Your report lists each of the 32 combos you looked at with OK or what you fixed.
