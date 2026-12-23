# R1d Composer and chat

AUDITORIA: section 1 "Composer", and from "Texto y principios" the one-primary rule in the chat (Book and Keep filled at once).
You own: `surfaces/composer.js`, `surfaces/composer.css`, `surfaces/chat.js`, `surfaces/chat.css`.

1. Composer like affectUI's chat composer: compare with `refs/composer-full.png` and `refs/components_chat-composer.png`, measured.
2. Bottom tray stays where it is, with machine, processes, subagents and apps. Processes and subagents only when one is active. Show subagents too, several at once and their states (working, waiting for you, failed, done), compact. Use `state=busy` for many.
3. Options menu above the composer: keep. Animated line break, equal when adding and removing lines: keep, it was measured. Don't break it.
4. Model and effort in one menu with search and all providers together (Claude, Codex, OpenCode, Grok: OpenCode and Grok must be visible), the icon says whose model it is, no provider filter. Remove the right-hand descriptions ("Most capable"): data only if it varies and matters.
5. Permissions menu: long descriptions go into tooltips (base already moved some: check `work/b3/after/access-tooltip.png`), one line per option.
6. One filled primary per view: in the chat today the flight card's Book and the review bar's Keep are both filled. Decide what's primary in that view (the review bar is in the right panel, the chat card in the center: they're two views? Decide and say why), and make the rest secondary or quiet.
7. Chat noop/toast stubs (attachments, `+`, etc.): build or remove.
8. All 32 combos (composer has material rules in materials.css; report what looks wrong to the director), wide/narrow, long text, stress data.
