# The kit

> The paths here (`app/`, `kit/`, `surfaces/`, `tools/`) are the prototype's (`dev/prototype/crew`), kept out of git. The design lives in `src/`.

`kit/kit.js` holds the pieces every surface draws with. Each one returns an HTML string. A new piece goes here, not on a screen.

The kit reads globals from other files when it is called, never when it loads: `ICONS`, `FACES`, `MARKS` and `APPS` from assets/icons, `val`, `OPTS`, `U` and `say` from app.

Load order: `assets.js`, `icons.js`, `kit/`, then `app/` (data, content, state, patch, shell, values), `surfaces/`, and last `app/events.js`, `tip.js` and `boot.js`.

## The language

Read this before drawing anything. `node tools/system.mjs` fails when a surface breaks it.

- **The words.** A person reads "machine", never "computer"; the one that keeps everything is the "main machine". A percent goes with no comma: "Downloading 83%".
- **Three depths, nothing else.** The sheet; the tray (`--tray`), a group sunk into it by a tone, with no edge and no rules between its lines; and what you can press or type in, raised on `--card` with `--lift`. Never a white box on a white page, never lines loose on the page.
- **Corners, one scale.** `--r1` 5 inside a control, `--r2` 8 a control or a row, `--r3` 12 a surface (sheet, tray, card, popover, dialog), `--r4` 16 the composer. A thing inside another follows it: 12 = 8 + 4 of room.
- **One field.** `.fld` (`input()`, `area()`), its label beside it or over it. A name is a field like any other, never bare words. `.find` is the same with an icon. `.inp` only for a line of a list you can write over.
- **One dialog.** `frame()` with two columns: `idPane()` says whose it is (picture, name, what changes the picture, then its pages), the sheet holds `pageFixed()`. Making a bot, editing it, a workspace and a new workspace are the same window.
- **A dialog has one edge, 20 on each side**, wide and on the phone. On the left one stand the title, the first thing drawn of every row (its box where several are chosen, its tile, its icon, its words if it has none), a note and Back's chevron; on the right one, the stroke of the ×, the last thing of every row (chevron, switch) and the foot's last button. It is the ink that is in line, not the box around it. A list in a dialog has no card of its own, which would be a second margin: its rows lie on the sheet, and only what shows on hover or on choosing one goes out past the edge, 8 on each side. In the app: `src/kit/Dialog.tsx` (`data-flat`), `Card`, `PickList` and `DialogBack` do it by themselves.
- **A dialog that goes by steps does not show them.** No bar, no count, no numbers: its title is what it asks now, and Back is in the foot.
- **What is waited for is said in one line, never in a list of steps.** What is done now, in two or three words, with its percent when it has one, and nothing of how it works inside. The words roll when they change; the percent is only written anew. In the app: `src/kit/WaitLine.tsx`. What fails is said in its place, with what to do.
- **A dialog that is a drawing, or a code, with its words and one button has no title** (`head={null}`). Its name is only for who does not see it, the × stays where it is, and the rest is centred in the whole card. One has a title when it is a form, a list to choose from, or a question.
- **A button that has something to tell while it works leaves its place to that line** (`WaitLine`), as high as it was, and nothing around it moves. Each step says itself in the line and never under it; Cancel goes under it, only where it can be. The button is back when it is the person's turn: they came back without having done it, it failed («Try again»), or there is something to allow. One whose wait is short, with nothing to tell, waits inside itself (`busy`).
- **What is chosen** is raised out of the tray (`seg`, the permission pair, a face), or has a 1.5px ink edge when it is a picture.
- **What is chosen, in a menu or a list, never shows at the right**: no check there, and no room kept for one, which nobody sees and leaves the rest with a hole. **Of only one** (a model, a time, an order, an account), its row is filled with a soft blue and has no mark (`data-fill="one"`, in `src/styles/index.css`), never the ink of the light that follows the pointer, which goes over it. **Of several**, a box at the start of every row (`PickMark`), and no fill. **A switch alone in a menu** has its box at its start too, and the other rows keep no room for it. Who does not see it is told by `aria-checked` or `aria-selected`, which is also what fills the row. In the app `MenuPick`, `Select`, `TimeField`, `ModelMenu`, `PickList` (`several`) and `WorkspacePicker` do it by themselves.
- **A workspace is always chosen with the same piece**, one or several: a surface never draws its own list of them, its own row or its own picture. A row is its picture, its name, and where it is only when another is called the same; nothing goes at its end. What is chosen shows as in any list. With "All workspaces" on, all of them look chosen; without one it is the rest, and choosing the last by hand does not turn it on. "All workspaces", the ones to come too, goes over them where every one can be chosen; past eight there is a search. Choosing among several closes nothing. In the app: `src/kit/WorkspacePicker.tsx` in a `PopCard`, with the rows of `useWorkspaceRows()`; a menu with more of its own (the sidebar's, the search's) shares the row, `WorkspaceLine`, and the picture alone is `WorkspaceTile`. What sets in which workspaces something is used is `WorkspacesButton`: it always says "Workspaces", never which, so it is as wide in every row; which ones are in its tip and in its name for who does not see it. With one workspace there is nothing to choose, and none of it shows.
- **What leads a line:** a logo or a line icon on a small raised tile; a face or one of the app's own objects, bare.
- **A place always has its same drawing**, from `src/kit/Thing.tsx`: in the sidebar at 16, a row at 18, an empty list at 30. A surface never draws its own nor puts a line icon in its spot. Tabs are in line, and so are menus but for what makes a thing.
- **A thing has its picture, and an order has a grey icon**: a place, a chat, a workspace or what is made, against Rename, Find in chat or Hide the sidebar. A group is of one kind whole; only a search, best first, mixes them.
- **A menu with a single option is not drawn**: no ⋯, and a right click or a long press opens nothing. If it is the only way to that one, it is a button where the ⋯ was; if it is where the person already is, its name alone. `src/kit/Choices.tsx` counts them.
- **Styles reach everything.** Popovers, the search, questions and dialogs are the style's own glass (app/materials.css): the style's picture under its fill, nothing behind reading through, no frame and no halo. A surface never asks which style it is in.
- **One icon, one meaning.** Before using an icon, look for it in `app/` and `surfaces/`.
- **No piece for it?** Design it with the sizes of this file, and add it here. A screen never draws its own.

## Pieces

| Piece | What it draws | Classes and attributes |
| --- | --- | --- |
| `$`, `$$` | query one or all | — |
| `esc(s)` | escapes text for HTML | — |
| `ic(name, z)` | a line icon from `ICONS` | `svg` |
| `CREW` | Crew's own mark | `svg` |
| `initials(name)` | one or two letters | — |
| `tile(w, z)` | a workspace: house, Crew's mark or initials | `.tile`, `--z`, `[data-mark]` |
| `face(x, z)` | a bot's face, awake while it works | `img.face` |
| `mark(x, z)` | a bot's face or the maker of a session | `img.face`, `img.mk[data-by]`, `i.mk.ink` (grok) |
| `logo(by, z)` | a maker's logo on its own | `img`, `i.mk.ink` |
| `spin` | working | `svg.spin` |
| `sign(what, label)` | the light for what wants the person (blue asks, red stopped, spin works); `label` overrides the spoken name | `.dot[data-w][role=img]` or `svg.spin` |
| `KINDS`, `kindOf(n)`, `bare(n)` | a file's kind and colour from its extension, and its shown name | — |
| `doc16(n, z)` | a file, solid, with its glyph | `svg.kind` |
| `folder16(z)` | a folder | `svg.kind` |
| `obj(z, h)`, `THINGS`, `thing(n, z)` | web, terminal, routine and service, drawn the way files are | `svg.kind` |
| `app(n)` | an app's logo, or its first letter | `img`, `b` |
| `money(n)` | a number with thousands separators | — |
| `optIcon(i, z)` | an option's icon: a name or ready markup | — |
| `fieldOf(n, ctl, o)` | a field of a form: its name, then what you type or choose in | `.fi` > `.fl`, `.fc`, inside `.form` |
| `chips(k, label)` | choices as small buttons, to filter a list | `.chips` > `button[role=radio]` |
| `ln(t, s, ctl, o)` | one line of a card: lead, title, small line, control. `o.tall`: the control goes under (a text field). `o.body`: markup in place of the title (a rule's field). `o.c`: a class | `.ln(.tall)` with `.hit`, `.box`, `.t` (`b`, `small[data-bad]`), `[data-k]`, `[data-off]` |
| `none(icon, h, line, act)` | an empty place | `.none` with `.box` (44px), `b`, `p` |

### Containers

In the group "Containers (B4b)" in kit.js and in kit.css.

| Piece | What it draws | Classes and attributes |
| --- | --- | --- |
| `hd(h, as)` | the one small heading. `as` says how loud: `""` labels a group (popovers, the panel, side sections), `"nav"` a group in the sidebar, `"head"` a page's section | `h2.hd[data-as]`: 12.5/16 w500 t3; `nav` 13 w400 t4; `head` 14.5/20 t1 |
| `card(rows, c)` | the grouped box lines sit in. A `button.card` gets the hover | `.card` |
| `sec(h, rows, o)` | a section: `hd`, a line (`o.line`), then `card(rows)`. `o.bare`: rows as given, no card. `o.side`: the narrow kind for the panel. `o.after`: markup after the card | `section.sec[data-side]` |
| `pageOf(h, line, body, o)` | a page in the center or in the dialog. `o.lead`, `o.right`, `o.wide` | `.scroll.page` > `.pgin(.wide)` > `header` (`.lead`, `h1`, `p`, `.right`) |
| `frame(label)` | the dialog: veil, window, its nav and the pane a page goes in. One opaque sheet (`--sheet`) in every style | `.veil`, `.win[role=dialog]` > `nav`, `section.pane` |
| `pill(h, c)` | the quiet pill at the foot of a pane (review, zoom) | `.review.pop` |
| `byFace(by, z, verb)` | who made or changed something, as a small face | `span.who` > `img.face` |
| `low(p)` | the state of what is left: amber at 25% or less, red at 10% or less | `data-low="soon"\|"stop"` (sets `--low`) |
| `meter(p, o)` | a bar of what is left; `o.at` draws the pace mark, `o.title` | `span.track[data-low]` with `--p`, `--at`, `i` |
| `idPane(pic, name, hint, under)` | a dialog's first column | `.idp` > `.idpic`, `.idname`, what is given under |
| `ring(p, inner)` | the same as a ring, with something inside | `span.ring[data-low]` > `svg` |
| `code(t, o)` | what a program printed; `o.bare` where the place is already a box (the terminal) | `pre.code[data-bare]` |

Rules that go with them, in kit.css:

- **Rhythm.** A page's first section is 28px under the header, the next ones 32px apart, 12px when a tray follows another with no heading; heading to tray 10px; a line 44px, its words 12px in. Side sections (`[data-side]`): 22px apart, lines of 40px.
- **Titles by role.** Bare `h1` is a document's title (`--fs-h1`, 28px, `--w-strong`): the file, the site, the start of a session set only margin or colour. `.page h1` is a page's title (`--fs-title`/32). A frame that holds pages sets `--pt` and `--pt-lh` (the dialog: `--fs-dialog`/28).
- **Popovers.** `.pop` is every floating surface: `--pop` background, `--pop-shadow`, `--r3`. `.pop[data-ink]` is the dark one (toast, tooltip): `--pop-ink`, white text. `.float`, `.sheet`, `.review`, `#hint`, `#ask` carry `.pop`; `#toast` and `#tip` carry `.pop[data-ink]` (the tip with `--r2`). `app/materials.css` restyles `.pop:not([data-ink])` in one place, but not the search.
- **Dialogs.** The dialog, New workspace, a question (`.askbox`) and the search are one sheet, opaque in Default and the style's glass in the others: `--sheet`, `--r3`, `--dlg-edge` (one hairline and one shadow), over `--veil`, a plain dim. No frame around the sheet, no inner ring, nothing behind blurred. The dialog and New workspace share one top, `--dlg-top` (on `#dialog`), so nothing jumps from one to the other.
- **Holders.** `.box` is the one square holder, `--box` background, sized by `--z` (28px), radius 28% of it; `[data-round]` makes it round (the sidebar's bots placeholder).
- **Mono.** `--mono` is the one monospace font; `.mono` (the services command field) and `.code` use it.

### Controls

In the group "Controls (B4a)" in kit.js and in kit.css. `a` is the attributes the control carries (`data-…`), written out.

Tokens: two heights, `--h-sm` 28 and `--h-md` 32, both with `--r2`, and `--pad-sm` 10, `--pad-md` 12; rows `--h-row` 30, menu items `--h-item` 32. Selection and hover change colour only, never weight or size.

| Piece | What it draws | Classes and attributes |
| --- | --- | --- |
| `btn(act, icon, label, x, z)` | a square icon button, 28 | `button.sq[data-act]` |
| `bt(a, label, o)` | a button with words. `o.k`: `""` raised (default), `"main"` filled (one a view), `"quiet"` words only. `o.sm`: 28 (default 32). `o.tone`: `"bad"` red words, only while confirming what can't come back; `"info"`. `o.icon`, `o.c`, `o.tag: "span"` inside another button | `.bt[data-bt][data-z=sm][data-tone]` |
| `press(act, label, icon, x, o)` | `bt` with `data-act` | as `bt` |
| `chip(a, inner, o)` | something small to open, or a fact; `inner` drawn (icon, `b`, chevron). 28; `o.md` 32. `o.look`: `"soft"` quieter words, `"raise"` on a raised card. `o.tone: "bad"`, `o.tag: "span"`, `o.c` | `.chip[data-z=md][data-look][data-tone]` |
| `mi(a, h, n, o)` | a menu item: lead (`h`, optional, `o.z`), name, a short fact right after it (`o.s`), one trailing column, `o.end` (the prototype also put the check of `o.on` there: in the app the row is filled). `o.c` | `button.item[role=menuitem\|menuitemradio]` > `.lead`, `b`, `small`, `.ok` |
| `rowOf(a, lead, n, o)` | a row in a list (sidebar, places, settings and dialog nav, file tree): lead, name, trailing slot when `o.end` is given. `o.on` the one shown, `o.raw` name already drawn, `o.c` | `button.row[aria-current]` > `.lead`, `b`, `.tail` |
| `addRow(a, n)` | the quiet "New …" row at the end of a list | `.row.more` |
| `toggle(k, label, o)` | a switch bound to value `k`, or with `k` empty, `o.on` and `o.a` (attributes), any other | `button.sw[role=switch][data-sw]` with `i` |
| `seg(k)` | a segmented choice from `OPTS[k]`, 32 | `span.seg[role=radiogroup]` with `--n`, `--at`, `button[data-set][data-v]` |
| `picks(k, l)` | the same choice with a picture each, `l` = `[value, name, picture]` | `.picks` > `button[data-set][aria-pressed]` > `.shot` |
| `pickOf(k, label)` | a raised button that opens the `sel` menu for `OPTS[k]` | `button.bt[data-pop=sel][data-of]` |
| `findBox(a, hint, v, o)` | a search field, raised, 32. `o.top`: at the head of a popover, flat with a line under it, 42. `o.lead`: another icon (the browser's lock) | `label.find[data-z=top]` > `svg`, `input` |
| `input(k, label)` | a one-line field bound to `k` | `input.fld[data-box]` |
| `area(k, label, hint)` | a text field bound to `k` | `textarea.fld[data-box]` |

## The same thing, drawn two ways

Struck out: unified.

1. ~~**Meters.** Settings `bar_`, the usage popover's `lane` and the sidebar's `ring`.~~ All draw `meter()` or `ring()`.
2. ~~**Sidebar rows.** `row()` hand-built in `placeRows`, `libRows`, `tree`, the dialog nav, `prefsNav`, the place rows.~~ All draw `rowOf()`.
3. ~~**The "New …" row.** Built twice, and `more()`.~~ `addRow()`; `more()` is `rowOf()`.
4. ~~**Switches.** The routines list's own `button.sw`.~~ `toggle("", name, { on, a })`.
5. ~~**Raised buttons.** `stopGo`, Delete, the dialog's sure/not sure, Settings' Restart, written out with `data-warn`, `data-red`, `data-main`.~~ `press()` with `k` and `tone`.
6. ~~**Lines.** The rules lines and the `ln tall` rows.~~ `ln()` with `o.body` and `o.tall`.
7. ~~**Menu items.** `POPS.access` (`.item.two`), `POPS.sel`, `POPS.running`, models, usage, finder, the workspace list (`.item.ws`).~~ All draw `mi()`.
8. ~~**Cards.** The panel's `begin()` has its own `h3` + `.card` blocks.~~ `sec(h, rows, { side: true })` with `ln()`.
9. ~~**Sections.** The services Output section and the library's two sections.~~ `sec(h, [html], { bare: true })`.
10. ~~**Search fields.** `label.find.huge` (finder, models), `label.find` (`begin()`).~~ `findBox()`, and the browser's address too.
11. ~~**"Changed by" face.** The `.who` badge, three times.~~ `byFace()`.
12. ~~**Dots.** A bare `span.dot` beside `sign()`.~~ `sign("ask", label)`.
13. ~~**Workspace image.** `tile()` wrapped in another `span.tile.face`.~~ `tile()` alone.
14. ~~**Review pills.** `.review` written seven times in panel.js.~~ `pill()`.

## CSS

Load order in `index.html`: `kit/kit.css`, `app/shell.css`, the surfaces in the order their JS loads (sidebar, tabs, chat, composer, panel, settings, workspace, places, routines, services, library), and `app/materials.css` last. Paths inside the CSS are relative to its own folder (`../fonts/`, `../bg/`). Files are formatted with `prettier --print-width 120`.

The split is a pure move: computed styles of every element (and its `::before`/`::after`) are the same as before in all 62 compare specs plus open and new routines and services, library, a new workspace and the materials on pages. No tie between two rules changed sides: every pair of rules that changed order, with the same specificity and a property in common, was checked against the live pages and none ever styles the same element.

| File | What it holds |
| --- | --- |
| `kit/kit.css` | In groups. **Tokens**: fonts, `[data-font]`, `:root` and `[data-theme]` colour, ink, surfaces and shadows (and `--col`). **Base**: the reset, bare elements, `.scroll`, `.gap`, `.fold`, reduced motion. **Pieces** of kit.js: `.spin`, `.mk`, `.tile`, `.lead`, `.card`, `.t`, `.box`, the titles by role, the page (`.page`, `.pgin`, `header`, `.right`), `.hd`, `.sec` (and `[data-side]`), `.ln`, `.hit`, `[data-bad]`, `.fld`, `.none`. **Frames**: `.pop`, `.float`, the dialog (`#dialog`, `.veil`, `.win`, `.win > .pane`, `.win .pgin`). **Containers (B4b), the rest**: `.who`, `[data-low]`, `.track`, `.ring`, `.mono`, `.code`. **Shared, not yet in kit.js**: `.mk` in rows and tabs, `.shine`, `.more`, and the `rise` and `seen` animations. **Controls (B4a)**, last: the tokens, `.sq`, `.bt`, `.chip`, `.dot`, `.item`, `.ok`, `.hl`, `.row` (`.lead`, `.tail`, `.more`), `.sw`, `.seg`, `.picks`/`.shot`, `.find`. |
| `app/shell.css` | The window, `#back`, `#base`, the columns and their sliding, the rail's frame, the four layouts `[data-v]`, traffic lights, `#tl`/`#tr`, `#edge`, `#grip`, `#view`, `#over`, toast, tooltip, the selector bar `#bar`. Also the layout rules that came out of surfaces (below). |
| `app/materials.css` | Grain, the one style besides Default, and the backgrounds. |
| `surfaces/sidebar.css` | `#side` content, `#top`, `#who`, `.proj`, `.field`, `.add`, `#nav`, `#list`, faces, `#foot`, update card, usage button, the rail's `.rl`, and its popovers: usage (`.lane`, `.gapline`), workspaces (`.ws .tile`, dragging). |
| `surfaces/tabs.css` | `#strip`, `#ptabs`, `.tabs`, `.tab`, `.x`, `.end`, `.wall`, tab animations. |
| `surfaces/chat.css` | The talk (`.talk`, `.m`, `.me`, `.did`, files, `.pick`, `.took`, `.ask`) and the start of a session (`.start`, `.folk`). |
| `surfaces/composer.css` | `#low`, `.composer`, `.write`, `.tools`, `.send`, attachments, `.sheet`, the tray (`.under`, `.apps`, `.stack`), and the model popover (`.effort`, `.dial`). |
| `surfaces/panel.css` | `#body`, `.bar`, `.crumb`, `.begin`, document, `.review`, `.zoom`, `#hint`, `#ask` (their place and inside; the surface is `.pop`), table, picture, browser (`.addr`, `.site`, and the fake site's `.glob`), `.hand`, `.tree`, terminal. |
| `surfaces/settings.css` | The slide into settings, `#prefs`, `kbd`, the volume range, `.meter`, `.picks + .ln`, the pictures inside `.shot`, `.bgs`, `.hero`. |
| `surfaces/workspace.css` | `.rule`, `.whose`, `.win .fld`. The dialog's frame is in the kit. |
| `surfaces/places.css` | Nothing yet: places draws with kit pieces. |
| `surfaces/routines.css` | `.done`, `.tag`. |
| `surfaces/services.css` | `.big`. |
| `surfaces/library.css` | `.dirs`, `.shots`, `.cover`, `.cap`, `.lines`, `.cells`. |

### Surface rules that asked which layout they are in

Moved to `app/shell.css`, unchanged, to be undone by the owners (BRIEF: no component asks which layout or style it is in):

- sidebar: `#win[data-v="C"] #top`, and `#win[data-v="C"]:not([data-rail="one"]) #top`, which was already with the window.
- settings: `#win[data-v="C"] #prefs`, `#win[data-v="C"]:not([data-rail="one"]) #prefs`.
- tabs: `#win:is([data-v="B"], [data-v="D"]) #strip`, `#win:is([data-v="B"], [data-v="D"], [data-v="C"]) #ptabs`, `#win[data-v="C"] :is(#strip, #ptabs)`, `#win[data-v="C"][data-side="off"] #strip`.
- chat: `[data-v="B"] .me`.
- panel: `[data-v="C"] #body`, already with the window.

`app/materials.css` reaches into surfaces too, asking both style and layout: `.me` and `.ask` (grain, per layout), `#low .composer` and `.write`, `#view > .talk`, `.pop`, `.page`, `#strip`, `#body[data-kind]`. That is its place, but the owners of those surfaces cannot see these from their own files.

Not layout or style, left in surfaces: `[data-theme="dark"] .dial s` (composer), and rules that ask for the rail (`[data-rail]`) in sidebar and tabs.

### The same thing, drawn two ways, in CSS

Struck out: unified.

1. **Rules split in two** for the same selector: ~~`.tile` (kit, twice), `.term i`, `:root` and `[data-theme="dark"]` (`--col`)~~, `#ptabs .tab`, `.composer`, `.tools`.
2. ~~**Small headings.** `.sec h2`, `#list h2`, `.float h2`, the panel's `h3`, the usage popover's `header`.~~ `.hd`.
3. ~~**Titles.** Bare `h1`, `.page h1`, `.win h1`, `.doc`/`.site`/`.start h1`.~~ Titles by role.
4. ~~**Buttons outside `.raise` and `.sq`.** `.do`, `.ask button`, `.review` buttons, `#hint button`, `.up button`, `.begin .card button`, `.folk button`, `.did > button`, each with its own height, radius and padding.~~ `.bt` (and `.raise` is gone). `#bar button` stays: the selector bar is a dev tool.
5. ~~**Chips.** `.chip` (composer), `.filechip` (chat), `.folk button`.~~ `.chip`. `.pills i` stays: it is the fake website's content.
6. ~~**Floating frames.** `.float`, `.sheet`, `#hint`, `#ask`, `.review`, `#toast`/`#tip`.~~ `.pop`, `.pop[data-ink]`; the dialog is `frame()`.
7. ~~**Menu items.** `.item` with height and radius changed by `.sheet`, `.item.two`, usage, finder, `.ws`; `.hl` in two radii.~~ One `.item` (32, r8), one `.hl`.
8. ~~**Rows.** `.row` next to `.tree .row`.~~ One `.row`; `.tree .fold .row` only indents. Still apart: `.faces button` and the rail's `.rl`.
9. ~~**Square holders.** `.box` and the sidebar's `.hole`.~~ `.box` with `--z` and `[data-round]`.
10. ~~**Cards.** `.card`, `.card.up`, `.begin .card`, `.dirs .card`.~~ `.card` (and `button.card`'s hover); `.card.up`, the sidebar's update card, only lays out what is inside it.
11. ~~**Segmented choices.** `.seg` next to the settings `.picks`.~~ Both in the kit, from the same tokens; the name under a picture keeps one weight. `#bar .set` stays (dev tool).
12. ~~**Search fields.** `.find`, `.huge`, `.addr label`.~~ `.find` and `.find[data-z=top]`.
13. ~~**Meters.** `.track`, `.meter .track`, `.lane`, `.ring`.~~ `.track` and `.ring` with `[data-low]`; `.meter` and `.lane` only lay them out.
14. ~~**Monospace.** `.mono, .out` and `.term pre`.~~ `--mono`, `.code`.
15. **Kit rules that name a surface:** ~~`.picks + .ln` (moved to settings.css)~~, ~~and `:is(#nav, #prefs, .more, #list, #dialog) .lead`~~ (`.row .lead`).
