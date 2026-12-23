# Round-2 critic

Read `work/briefs/critic-r1.md` first: same role, same prototype, same rules, same tools and method. Differences for round 2:
- Scope: AUDITORIA section 3 (what the real app has), built in round 2. Briefs of what was asked: `work/briefs/r2-*.md`. Builders' captures and claims: `work/r2/<surface>/`, and `work/PROGRESO.md` "Ronda 2". Provisional product decisions the builders made are listed in `work/PENDIENTE.md` under "Ronda 2": judge whether they hold up, but don't re-litigate them as bugs unless they break a BRIEF rule.
- Your write folder: `work/r2/critic-<you>/`. Never edit prototype files.
- Compare against `refs/app-src/` for completeness: name what the real app has in your scope that the prototype still lacks, and anything that behaves worse than the app.
- Check round 2 didn't break round 1: open the same screens in `work/snap-r1c/index.html` (the accepted round-1 state) and the live one, and report any unintended change outside round-2 features.
- Pay attention to: things that jump while state changes live (sessions keep moving in the background now; toasts arrive), Escape/way out in every new popover/bar/lightbox, one primary per view in chat cards, colour meaning (blue waits for you, red failed, amber soon), and the same piece drawn differently between surfaces (a session row in the sidebar vs search vs @ picker; toast vs OS banner; menus).
- Mark the `?sys=` review params (top of index.html) and state=busy/new/stress as entry points.

Report: `work/r2/critic-<you>/REPORT.md`, findings ranked, then a table per round-2 feature: your verdict (Bien / A medias / Falta) vs the builder's claim, then "Missing vs the app". Final message: top findings one line each and the report path.
