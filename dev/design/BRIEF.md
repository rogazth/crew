# Crew redesign: the design workshop

Crew is a desktop app (Electron, React 19) where anyone, not only developers, works with AI agents. The owner is a programmer with a sharp eye and no design vocabulary. They want to discover a direction by seeing and touching real options, and to know **why** each decision is right. A previous attempt failed because it built everything before having a direction, was inconsistent, and looked like a coder's work.

Two tools, one Vite server (`node_modules/.bin/vite --config dev/design/vite.config.ts`, port 1450, `PORT=` to change it):

- `/shell.html`, the app shell: only what is approved. Today, a replica of affectUI's four shells.
- `/`, the lab ("Taller"), where everything is explored. What the user marks goes to `data/marks.json`: **read it before continuing.**

## Where it stands (23 December 2026)

- Nothing is approved yet. The shell is the plain replica, on purpose: only what the owner approves goes in.
- 14 styles: three proposals that mix others (`sala`, `imprenta`, `vigia`, field `mix`) and eleven pure ones. The recommendation given to the owner is `sala`.
- Sections: Estilos, Componentes, Texturas, Ideas (structure of each piece), Detalles (interaction, with and without), Decisiones (which container for each surface of the real app), Vocabulario, Referencias, Tus marcas.
- Next: read `data/marks.json`, turn the marks into one direction, refine that one, and only then start moving pieces to the shell, one at a time and each with the owner's yes.
- The shell replica copies the look of affectUI's paid screens, measured from their public previews and written from scratch. It is a private base to work on: replace their name, texts and logo before anything of it ships.
- Not measured anywhere: GPU and battery cost of the shaders and the glass on a real laptop. This machine renders in software.

## How the lab is made

- `lab/scene/Crew.tsx` is Crew in one window: the same markup for every style. Views `start`, `chat`, `dialog`, `settings`. `lab/scene/kit.tsx` has the pieces.
- `structure.css` (layer `structure`) is where things are. `neutral.css` (layer `neutral`) is a plain correct look driven by tokens. A style's CSS is unlayered, so any of its rules wins without `!important`.
- A style is a folder: `lab/directions/<id>/index.tsx` (default export `Direction`, see `lab/types.ts`) and `<id>.css`, every rule scoped under `[data-dir="<id>"]`. It is found by itself. `humo` and `trama` are the standard to meet: read both completely first.
- Hooks for CSS: `[data-theme]`, `[data-layout="inset|flat|floating|island"]`, `[data-view]`, `[data-v-<variant>]`. Slots let a style draw its own backdrop, canvas, working sign, faces and quota.
- `lab/gfx/Dither.tsx` prints a picture through a pattern (WebGL2). `art/` has public domain paintings.
- `lab/sections/<name>/index.tsx` exporting `section: Section` adds a page to the lab. Use `Page`, `Seg`, `Range`, `Mark`, `Copy` from `lab/ui/ui.tsx` and the `l-*` classes of `lab/ui/ui.css`.
- `node dev/design/tools/shot.mjs <folder> "name|/#/direcciones/trama?view=chat&theme=dark&layout=flat&porque=no|1440|900|js"` takes screenshots, several at once, and fails on page errors. `BASE=http://127.0.0.1:PORT`, `SCALE=2`, `WAIT=ms`.

## Research to use (outside the repo, which is public)

`/home/rogazth/crew-design-refs/research/`: `x-trends.md` (what designers say in 2026), `styles.md` (how each style is built, if already there), `interaction.md` (evidence for containers and interaction), `inventory.md` (every surface of the real app). Screenshots by style beside it: `calm dither futuristic glass other soft affect`. **Never copy those images into the repo**; the lab serves them at `/refs/<folder>/<file>.png`.

## Taste

1. A style is an idea that reaches everything: type, spacing, corners, depth, icons, states, motion, the small things (working sign, quota, selected row). Changing colours is not a style. If I cover the backdrop, the style must still be recognisable in a button.
2. Restraint is part of it: one memorable thing, everything else disciplined around it. It is a tool used eight hours a day.
3. Legibility always wins: body text at least 4.5:1 against what is really behind it, secondary text too; what identifies a control or its state at least 3:1. Measure it, on the worst spot of the backdrop.
4. Concentric corners: inner radius = outer radius minus the gap. Never two nested borders that fight.
5. Nothing moves its neighbours on hover, selection or typing. No weight change on selection.
6. Colour means something in the app: waiting for you, failed, running out. A style's character may use colour, but states must stay readable over it.
7. Motion: enter and leave under 300 ms, from where it was born, interruptible; nothing that is used a hundred times a day is animated for show; respect reduced motion.
8. Both themes are designed, not inverted. All four layouts must look intended.
9. Avoid the usual machine-made looks: purple gradients, cream with serif and terracotta, near-black with acid green, glow on everything, uppercase mono micro-labels, decorative numbers, pills everywhere, cards in cards.
10. The app's copy is English, short and literal, and never explains itself with subtitles.

The lab's texts are in neutral Spanish, for a programmer who does not know design terms: plain, concrete, with the reason. No long dashes, no middle dots, no marketing words, no "no es X, es Y". Spell every accent.

## Rules

- Do not commit, push, change branch, install packages or touch anything outside `dev/design/` (and `~/crew-design-refs/` for research).
- Touch only the files you were given. If the scene, kit or shared CSS needs a change, say it in your report instead of doing it.
- "It works" is not done. Open your screenshots with Read, look at them closely (SCALE=2 on details), and fix what a demanding designer would point at. Compare against `humo` and `trama`.
- `node dev/design/tools/contrast.mjs "direcciones/sala?view=chat&theme=dark" ...` measures every text against the worst pixel really painted behind it.
- Type check: `npx tsc --noEmit -p dev/design/tsconfig.json`. Zero page errors.
- The machine is shared by several agents: at most 5 pages at once, commands under a minute, stop your own dev server when you finish.
