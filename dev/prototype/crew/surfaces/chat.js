// PROTOTYPE, throwaway. The talk, in the center: what was said, what the agent did on the way, and what it waits for.
/* Every chat has its own talk (chTalks, keyed by the id's name, so the stress names keep theirs). A message is one of:
   {me, quote, with, imgs}  you, with what you attached          {t}  the agent's words: **bold**, `code`, "- " lists
   {did, steps, open}       what it did, folded: a step is [icon, words, detail], detail {out} {hits} {words}, opened on its own
   {work, steps, live, end} working now: live steps come one by one, then it ends in end and becomes a did
   {approve, kind}          asks to do something (a command, a mail): Allow or Deny, the card shows what it will do
   {ask, answers, free}     a question; {asks: [...]} several, one at a time       {fail, again, then}  it failed: Try again
   {code, file}  {diff, lines}  {imgs}  {draft, title}  {table}  {files}  {step}  {letter: to|from|start|by, peer, words}
   Pictures are drawn here as SVG, so the prototype needs no image files. */
const chSrc = (s, w = 400, h = 300) =>
  "data:image/svg+xml," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="-apple-system,Segoe UI,Helvetica,Arial,sans-serif">${s}</svg>`);
const chPhoto = (top, low, land, more = "", front = "") =>
  chSrc(
    `<defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${low}"/></linearGradient></defs><rect width="400" height="300" fill="url(#a)"/>${more}<path d="M0 232C80 206 150 216 220 229S340 242 400 222V300H0Z" fill="${land}"/>${front}`,
  );
const chLines = (x, y, n, w, c = "#d4d4d8", gap = 16) =>
  Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${y + i * gap}" width="${w - ((i * 37) % 3) * 16}" height="7" rx="3.5" fill="${c}"/>`).join("");
/* A window of the app, as the redesign draws it: now, a rail, a folding sidebar, tabs on top. */
function chWire(k) {
  const pane = "#f1f1f2",
    tile = (x, y) => `<rect x="${x}" y="${y}" width="16" height="16" rx="5" fill="#d4d4d8"/>`;
  let s = `<rect width="400" height="250" fill="#fafafa"/><g fill="#d9d9dc"><circle cx="14" cy="13" r="4"/><circle cx="27" cy="13" r="4"/><circle cx="40" cy="13" r="4"/></g>`;
  if (k === "now") s += `<rect y="26" width="122" height="224" fill="${pane}"/>${chLines(14, 42, 10, 92)}<rect x="138" y="40" width="248" height="196" rx="8" fill="#fff"/>${chLines(154, 58, 7, 196)}`;
  if (k === "A")
    s += `<rect y="26" width="36" height="224" fill="${pane}"/>${[44, 70, 96, 122].map((y) => tile(10, y)).join("")}<rect x="50" y="40" width="336" height="196" rx="8" fill="#fff"/>${chLines(68, 58, 7, 280)}`;
  if (k === "B")
    s += `<rect y="26" width="96" height="224" fill="${pane}"/>${chLines(14, 42, 3, 64)}<path d="M14 98h60" stroke="#e4e4e7"/>${chLines(14, 110, 2, 64)}<path d="M14 142h60" stroke="#e4e4e7"/>${chLines(14, 154, 2, 52, "#e4e4e7")}<rect x="110" y="40" width="276" height="196" rx="8" fill="#fff"/>${chLines(128, 58, 7, 220)}`;
  if (k === "C")
    s += `<g>${[60, 140, 220].map((x, i) => `<rect x="${x}" y="6" width="72" height="16" rx="6" fill="${i ? "#ececee" : "#fff"}"/>`).join("")}</g><rect x="14" y="34" width="372" height="202" rx="8" fill="#fff"/>${chLines(34, 54, 8, 320)}`;
  return chSrc(s, 400, 250);
}
/* A receipt: shop, lines, total. */
const chReceipt = (shop, rows, total) =>
  chSrc(
    `<rect width="300" height="360" fill="#ecebe8"/><path d="M60 24h180v300l-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8z" fill="#fff"/><text x="150" y="62" text-anchor="middle" font-size="15" font-weight="600" fill="#27272a">${shop}</text>${rows
      .map(([n, v], i) => `<text x="78" y="${104 + i * 24}" font-size="12" fill="#52525b">${n}</text><text x="222" y="${104 + i * 24}" text-anchor="end" font-size="12" fill="#52525b">${v}</text>`)
      .join("")}<path d="M78 ${96 + rows.length * 24}h144" stroke="#d4d4d8" stroke-dasharray="3 3"/><text x="78" y="${120 + rows.length * 24}" font-size="13" font-weight="600" fill="#27272a">Total</text><text x="222" y="${120 + rows.length * 24}" text-anchor="end" font-size="13" font-weight="600" fill="#27272a">${total}</text>`,
    300,
    360,
  );
const CH_PICS = {
  "Beach in Nazaré, 1978.jpg": () =>
    chPhoto("#d9b38b", "#f1dcc0", "#e3cb9c", `<circle cx="292" cy="118" r="30" fill="#fbecd2"/><rect y="186" width="400" height="44" fill="#6f8f9c"/>`, `<rect x="120" y="198" width="8" height="34" rx="4" fill="#5b4032"/><circle cx="124" cy="192" r="7" fill="#5b4032"/>`),
  "Garden, spring 1985.jpg": () =>
    chPhoto("#bcd7e8", "#edf3e2", "#6f9a5a", `<circle cx="80" cy="70" r="22" fill="#fff" opacity=".8"/><circle cx="104" cy="66" r="18" fill="#fff" opacity=".8"/>`, `<g fill="#f2a7b8">${[40, 90, 150, 250, 320, 360].map((x, i) => `<circle cx="${x}" cy="${256 + (i % 3) * 12}" r="6"/>`).join("")}</g><g fill="#f6d56b">${[66, 200, 290].map((x) => `<circle cx="${x}" cy="270" r="5"/>`).join("")}</g>`),
  "Her 80th birthday.jpg": () =>
    chPhoto("#3a2418", "#6a4029", "#2b1a12", `<circle cx="200" cy="160" r="110" fill="#ffb347" opacity=".16"/>`, `<rect x="140" y="176" width="120" height="52" rx="8" fill="#f3e6d3"/><rect x="140" y="176" width="120" height="12" rx="6" fill="#e9a6b4"/><g fill="#ffd27a">${[160, 180, 200, 220, 240].map((x) => `<rect x="${x - 2}" y="150" width="4" height="26" fill="#f6f1e7"/><circle cx="${x}" cy="144" r="5"/>`).join("")}</g>`),
  "Lake Geneva, 1992.jpg": () =>
    chPhoto("#9cc3e4", "#dcebf5", "#4e7c9a", `<path d="M0 206L70 124 130 184 200 96 282 178 340 132 400 192V236H0Z" fill="#8ea4b8"/><path d="M182 116L200 96 222 120 206 114Z" fill="#fff"/><path d="M326 146L340 132 354 148Z" fill="#fff"/>`),
  "Snow at the cabin.jpg": () =>
    chPhoto("#c6d0db", "#eef2f6", "#fbfcfd", `<path d="M40 232L70 150 100 232Z M330 232L356 164 382 232Z" fill="#41604e"/>`, `<rect x="226" y="186" width="92" height="56" fill="#7a4b32"/><path d="M214 190L272 146 330 190Z" fill="#f4f6f8"/><rect x="262" y="206" width="18" height="36" fill="#4a2c1d"/><rect x="238" y="200" width="16" height="14" fill="#ffd98a"/>`),
  "Sunday lunch.jpg": () =>
    chSrc(
      `<rect width="400" height="300" fill="#b98057"/><rect x="34" y="34" width="332" height="232" rx="18" fill="#f6efe2"/>${[
        [110, 100],
        [290, 100],
        [110, 200],
        [290, 200],
      ]
        .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="38" fill="#fff"/><circle cx="${x}" cy="${y}" r="26" fill="#e9dcc6"/>`)
        .join("")}<circle cx="200" cy="150" r="34" fill="#d9874b"/><circle cx="200" cy="150" r="22" fill="#eab06f"/>`,
    ),
  "Current layout.png": () => chWire("now"),
  "Direction A, a narrow rail.png": () => chWire("A"),
  "Direction B, a sidebar that folds.png": () => chWire("B"),
  "Direction C, tabs on top.png": () => chWire("C"),
  "Marta's email.png": () =>
    chSrc(
      `<rect width="400" height="300" fill="#fff"/><circle cx="40" cy="44" r="14" fill="#f2a7b8"/><text x="64" y="41" font-size="13" font-weight="600" fill="#27272a">Marta Silva</text><text x="64" y="57" font-size="11" fill="#71717a">to me</text><text x="26" y="100" font-size="17" font-weight="600" fill="#18181b">Dinner at ours?</text>${[
        "Hi! We'd love to have you over for dinner",
        "before the holidays. Would Saturday the 28th",
        "work? Around 20:00. Bring nothing but",
        "yourselves (and maybe that cake...).",
        "Love, Marta",
      ]
        .map((l, i) => `<text x="26" y="${134 + i * 24}" font-size="14" fill="#3f3f46">${l}</text>`)
        .join("")}`,
      400,
      300,
    ),
  "Taberna da Alfama.jpg": () => chReceipt("Taberna da Alfama", [["Bacalhau", "€16.50"], ["Salad", "€6.00"], ["Wine, 2", "€9.00"]], "€31.50"),
  "Train to Porto.jpg": () => chReceipt("CP Alfa Pendular", [["Lisbon to Porto", "€31.20"], ["Seat 42, car 3", ""], ["14 Nov, 8:39", ""]], "€31.20"),
  "Office chair.jpg": () => chReceipt("Hábitat Lisboa", [["Desk chair", "€189.00"], ["Delivery", "€15.00"]], "€204.00"),
  "Logo on navy.png": () =>
    chSrc(`<rect width="400" height="240" fill="#1b2a4a"/><circle cx="150" cy="120" r="26" fill="none" stroke="#fff" stroke-width="9"/><text x="190" y="134" font-size="40" font-weight="700" fill="#fff" letter-spacing="-1">acme</text>`, 400, 240),
  "Logo on white.png": () =>
    chSrc(`<rect width="400" height="240" fill="#fff"/><circle cx="150" cy="120" r="26" fill="none" stroke="#e8553d" stroke-width="9"/><text x="190" y="134" font-size="40" font-weight="700" fill="#1b2a4a" letter-spacing="-1">acme</text>`, 400, 240),
};
let chPicMemo = {};
const chPic = (name) => ({ name, src: (chPicMemo[name] ??= CH_PICS[name]()) });
/* What a session asks when nothing more is known than its line. */
const QUESTIONS = {
  "Payments migration": ["Move the old invoices too, or only the new ones?", ["Old ones too", "Only new"]],
  "Tidy up the design tokens": ["Rename grey-50 to surface across the app?", ["Rename it", "Not yet"]],
  "Clean up old branches": ["Delete the 14 branches merged over a year ago?", ["Delete them", "Keep them"]],
};
/* Every talk, by the chat's name. Built once, copied into a chat the first time it is read. */
let chMemo;
function chTalks() {
  if (chMemo) return chMemo;
  const me = (me, o = {}) => ({ me, ...o }),
    t = (t) => ({ t }),
    did = (n, ...steps) => ({ did: `Worked for ${n}`, steps }),
    out = (out, bad) => ({ out, bad }),
    files = (...files) => ({ files }),
    imgs = (...l) => ({ imgs: l.map(chPic) }),
    to = (peer, words) => ({ letter: "to", peer, words }),
    from = (peer, words) => ({ letter: "from", peer, words }),
    /* A plain chat: you ask, it works, it answers. */
    chat = (ask, steps, ...rest) => [me(ask), ...(steps ? [did(...steps)] : []), ...rest.map((r) => (typeof r === "string" ? t(r) : r))];
  return (chMemo = {
    /* Crew, the usual day and the busy one. */
    Manager: [
      me("Get this week's launch in order. The release is on Thursday."),
      did("3 minutes", ["git-merge", "Read the 23 changes merged since 2.3"], ["calendar", "Checked the calendar: the launch call is Thursday at 15:00"], ["users", "Split the work in three"]),
      t("Three things have to happen before Thursday: the release notes, the heat pump post for the blog, and a backup before we tag. I gave each one to someone."),
      { letter: "start", peer: "s:Approve the release notes", words: "Write the release notes for 2.4 from the merged changes. Keep it to one page, and ask before you publish." },
      to("b:Research", "Find three sources on what a heat pump costs to run, for the blog post. Numbers from this year only."),
      to("b:Home server", "Take a full backup tonight, before Thursday's release."),
      from("b:Home server", "Backup done at 02:14. 182 GB, checked, nothing missing."),
      from("b:Research", "Three sources are in Notes.md. The cheapest runs at €0.21 per kWh."),
      t("Two of the three are back. The release notes wait for you to approve them."),
      {
        work: "Checking the launch checklist",
        icon: "clipboard",
        since: 4,
        steps: [["check-check", "Backup is done"], ["file-text", "Heat pump sources are in Notes.md"]],
        live: [["mail", "Drafting the launch email"], ["calendar", "Moving the launch call to 15:30"], ["users", "Telling the team the plan"]],
      },
    ],
    Research: [
      from("b:Manager", "Find three sources on what a heat pump costs to run, for the blog post. Numbers from this year only."),
      did(
        "6 minutes",
        [
          "search",
          "Searched for heat pump running costs in 2026",
          {
            hits: [
              ["Heat pumps: what they really cost to run", "energysavingtrust.org.uk"],
              ["A year of bills with an air to water heat pump", "which.co.uk"],
              ["Preços da eletricidade 2026", "erse.pt"],
              ["Do heat pumps work in old houses?", "theguardian.com"],
            ],
          },
        ],
        ["globe", "Read 4 pages"],
        ["table", "Worked out a year of running costs for a 120 m² house"],
        ["pen-line", "Wrote the sources into Notes.md"],
      ),
      t("Here is what I found. A heat pump in a 120 m² house uses about 3,400 kWh a year. At €0.21 per kWh that is about **€715 a year**, against €1,480 for the gas boiler."),
      t("Old houses are fine if the radiators are big enough. Two of the sources say to insulate the loft first: it pays for itself in under three years."),
      files("Notes.md"),
      to("b:Manager", "Three sources are in Notes.md. The cheapest runs at €0.21 per kWh."),
    ],
    "Home server": [
      from("b:Manager", "Take a full backup tonight, before Thursday's release."),
      did(
        "41 minutes",
        ["hard-drive", "Backed up 182 GB to the external disk", out("restic backup /srv /home --tag nightly\nFiles:       84112 new,  1204 changed, 412880 unmodified\nAdded to the repository: 6.214 GiB\nprocessed 498196 files, 182.4 GiB in 40:52\nsnapshot 7f3c2a91 saved")],
        ["shield", "Checked the backup", out("restic check --read-data-subset=5%\nno errors were found")],
        ["trash-2", "Removed backups older than 90 days"],
      ),
      t("Last night's backup is done: 182 GB at 02:14, checked, nothing missing. The disk is 61% full, so there is room for about four more months."),
      to("b:Manager", "Backup done at 02:14. 182 GB, checked, nothing missing."),
    ],
    "Approve the release notes": [
      { letter: "by", peer: "b:Manager", words: "Write the release notes for 2.4 from the merged changes. Keep it to one page, and ask before you publish." },
      did(
        "4 minutes",
        ["git-merge", "Read the 23 changes merged since 2.3", out('gh pr list --state merged --search "merged:>2026-11-30"\n#412  Faster search in big folders\n#409  Export to PDF keeps the fonts\n#405  Dark mode in the settings\n#401  Tabs forgot their order after a restart\n… 19 more')],
        ["layers", "Grouped them into new, better and fixed"],
        ["pen-line", "Wrote RELEASE_NOTES.md"],
      ),
      t("The notes are ready. I left out the 9 changes that only touch the tests and the build."),
      {
        code: "## 2.4\n\n### New\n- Export to PDF keeps your fonts and images\n- Dark mode in the settings\n\n### Better\n- Search is three times faster in big folders\n- The sidebar remembers what you folded\n\n### Fixed\n- Tabs keep their order after a restart\n- Pasting a link no longer drops the last character",
        file: "RELEASE_NOTES.md",
      },
      {
        approve: "Publish 2.4 on GitHub?",
        kind: "shell",
        cmd: 'gh release create v2.4.0 --title "2.4" --notes-file RELEASE_NOTES.md',
        yes: "Publish",
        no: "Not yet",
        ran: "Published 2.4 on GitHub",
        then: [t("Published. Everyone who watches the repository gets the notes now."), to("b:Manager", "2.4 is published.")],
        nope: "Not published",
        nopeSay: "Nothing is published. Tell me what to change.",
        line: "2.4 is published",
        noLine: "Waits to be published",
      },
    ],
    "Redesign the app layout": [
      me("The sidebar takes too much room on a laptop. Can you try a few layouts?", { imgs: [chPic("Current layout.png")] }),
      did("2 minutes", ["file-text", "Read layout.css and Sidebar.tsx"], ["layout-grid", "Measured the sidebar: 300 px, a quarter of a 13 inch screen"]),
      t("The sidebar is fixed at 300 px, a quarter of the window on a 13 inch screen. First, it can shrink with the window:"),
      { diff: "src/layout.css", lines: ["@@ -12,6 +12,6 @@ .app", " .sidebar {", "-  width: 300px;", "+  width: clamp(220px, 22vw, 300px);", "   flex: none;", " }"] },
      t("Now three directions for the rest."),
      {
        work: "Drawing direction B, a sidebar that folds",
        icon: "palette",
        since: 2,
        steps: [["palette", "Drew direction A, a narrow rail"]],
        live: [["palette", "Drawing direction C, tabs on top"], ["camera", "Taking screenshots at three widths"]],
        end: [
          t("Here are the three. A keeps the most room, B is the closest to what you have now, and C works best with many tabs."),
          { imgs: ["Direction A, a narrow rail.png", "Direction B, a sidebar that folds.png", "Direction C, tabs on top.png"].map(chPic), named: true },
          t("I would go with **B**: nothing moves for people who know the app, and it folds when the window is small."),
        ],
        endLine: "Three directions to look at",
      },
    ],
    "Summarize this week's email": [
      me("Summarize this week's email. Only what needs an answer from me."),
      {
        work: "Reading 38 emails",
        icon: "mail",
        since: 1,
        steps: [["search", "Found 99 emails since Monday"], ["ban", "Left out 61 newsletters and receipts"]],
        live: [["mail", "Reading the thread with the Lisbon office"], ["calendar", "Checking which ones have a date"], ["pen-line", "Writing the summary"]],
        end: [
          t("Five emails need you. The rest can wait, or are only for your information."),
          {
            table: [
              ["From", "About", "By"],
              ["Lisbon office", "Sign the contract", "Friday"],
              ["Marta", "Dinner on the 28th", "Tomorrow"],
              ["Bank", "Confirm the new address", "Monday"],
              ["Pedro", "Questions on the offer", "This week"],
              ["Insurance", "Pick a quote", "5 January"],
            ],
          },
          t("I can draft the answers to Marta and Pedro. The contract needs your signature."),
        ],
        endLine: "Five emails need you",
      },
    ],
    "Compare insurance quotes": [
      me("Which of these is best for the car? The same cover as now.", { with: ["Fidelidade.pdf", "Allianz.pdf", "Tranquilidade.pdf", "Ageas.pdf", "Generali.pdf"] }),
      did("3 minutes", ["file-text", "Read the five quotes"], ["scale", "Matched each one to the cover you have now"], ["ban", "Left out Ageas, Generali and Tranquilidade: no glass cover"]),
      t("Two of the five are worth a look. Both cover what you have now, glass included."),
      {
        table: [
          ["", "Fidelidade", "Allianz"],
          ["A year", "€412", "€389"],
          ["You pay first", "€250", "€400"],
          ["Glass", "Included", "Included"],
          ["A car while yours is fixed", "15 days", "7 days"],
        ],
      },
      t("Allianz is €23 cheaper, but you pay €150 more if something happens. I would take **Fidelidade** if you drive in town every day."),
    ],
    "Fix the checkout test": [
      me("The checkout test fails on CI since this morning. Can you fix it?"),
      did("1 minute", ["git-branch", "Checked out main"], ["terminal", "Ran the checkout test", out("npm test -- checkout\n\n  ● checkout › total with a discount\n    connect ECONNREFUSED 127.0.0.1:5432\n      at TCPConnectWrap.afterConnect (node:net:1595:16)\n\nTests: 0 of 14 ran", true)]),
      {
        fail: "The test never started: it could not reach the database on port 5432.",
        again: [["server", "Started the test database"], ["terminal", "Ran the checkout test again"], ["search", "Found it: the discount is rounded before the tax"]],
        then: [
          t("The database was off, so the test never ran. With it on, one test really fails: the discount is rounded before the tax, so a €19.99 cart comes out a cent short."),
          { diff: "src/checkout.ts", lines: ["@@ -41,5 +41,5 @@ export function total(cart)", "   const sub = sum(cart.items);", "-  const off = round(sub * cart.discount);", "-  return round(sub - off) * (1 + TAX);", "+  const off = sub * cart.discount;", "+  return round((sub - off) * (1 + TAX));", " }"] },
          { code: "Tests: 14 passed, 14 total\nTime:  3.2 s", lang: "Output" },
        ],
        line: "All 14 tests pass",
      },
    ],
    "Photo book for Grandma": [
      me("Pick the best pictures of Grandma for a photo book. She turns 90 in March."),
      did("9 minutes", ["image", "Looked at 1,412 pictures in Family"], ["copy", "Left out 230 near copies"], ["sparkles", "Chose 62, from 1958 to last summer"]),
      t("62 pictures chosen, about one for every year and a half. Six of my favourites:"),
      imgs("Beach in Nazaré, 1978.jpg", "Garden, spring 1985.jpg", "Lake Geneva, 1992.jpg", "Snow at the cabin.jpg", "Sunday lunch.jpg", "Her 80th birthday.jpg"),
      t("The book has room for 60, on 30 pages, so I left out the two darkest ones. They are still in Family."),
    ],
    "Draft reply to Marta": [
      me("Help me answer Marta. Yes to dinner, but not on the 28th.", { imgs: [chPic("Marta's email.png")] }),
      did("30 seconds", ["mail", "Read Marta's email"], ["calendar", "Checked your calendar: free on the 29th and the 30th"]),
      t("A short and warm version:"),
      { draft: "Hi Marta,\n\nWe would love to come! The 28th doesn't work for us, sadly. Would the 29th or the 30th be all right? We'll bring the cake.\n\nSee you soon!", title: "Re: Dinner at ours?" },
      t("It's in your drafts, ready to send."),
    ],
    "Rename the photo folders": [
      me("My photo folders are a mess. Name them by date and place."),
      did("5 minutes", ["folder", "Read the dates and places in 412 photos"], ["pen-line", "Renamed 18 folders"], ["folder-plus", "Made 3 new folders for the loose photos"]),
      t("412 photos sorted into 21 folders. The names start with the date, so they sort by themselves:"),
      { code: "Pictures/\n  2024-07 Lisbon/\n  2024-12 Christmas at Grandma's/\n  2025-04 Sintra/\n  2025-08 Algarve/\n  2026-03 Porto/\n  2026-10 Marta's wedding/\n  … 15 more", lang: "Folders" },
      t("Nothing was deleted. The 9 photos with no date are in **Undated**."),
    ],
    "Invoice template": chat(
      "Make me an invoice template I can reuse. Logo top left, VAT at 23%.",
      ["2 minutes", ["file-text", "Made Invoice template.docx"], ["table", "Added the VAT and the totals, worked out by themselves"]],
      "Saved in Documents. Fill in the client and the lines, and the totals do the rest. The number goes up by one each time you save a copy.",
      { kept: ["Invoice template.docx"] },
    ),
    "Send the contract to the Lisbon office before the deadline on Friday": [
      me("Send the contract to the Lisbon office before Friday.", { with: ["Contract Lisbon 2027.pdf"] }),
      did("1 minute", ["file-text", "Read the contract, 14 pages"], ["search", "Looked for your signature on page 14: it isn't there yet"]),
      t("The contract is ready to go, but page 14 isn't signed. They can read it now, and you sign it when you meet on Friday."),
      {
        approve: "Send it without the signature?",
        kind: "mail",
        mail: { to: "contratos@acme-lisboa.pt", subject: "Contract 2027, for Friday", files: ["Contract Lisbon 2027.pdf"], body: "Hello,\n\nHere is the contract for 2027. The signed copy follows on Friday.\n\nThank you" },
        yes: "Send anyway",
        no: "Not yet",
        ran: "Sent to contratos@acme-lisboa.pt",
        then: [t("Sent. I put a reminder in your calendar to sign it on Friday morning.")],
        nope: "Not sent",
        nopeSay: "It waits in your drafts. Sign page 14 and tell me, and I'll send it.",
        line: "Sent, sign it on Friday",
        noLine: "Waits for your signature",
      },
    ],
    "Publish the job post": [
      me("Publish the job post for the support role, on our site and on LinkedIn."),
      did("2 minutes", ["file-text", "Read the job post"], ["globe", "Looked at 20 support jobs in Lisbon"], ["scale", "14 of the 20 show a salary range"]),
      t("The post is ready. 14 of the 20 similar posts in Lisbon show a salary range, and those get about twice the applications."),
      {
        ask: "Salary range in or out?",
        answers: ["In", "Out"],
        free: true,
        then: { In: [t("Added €28,000 to €34,000 a year under the title, and published it on the site and on LinkedIn.")], Out: [t("Published it without the range, on the site and on LinkedIn.")] },
        other: [t("Done as you said, and published on the site and on LinkedIn.")],
        line: "Published on the site and LinkedIn",
      },
    ],
    Bookkeeper: [
      me("Sort this month's receipts for the accountant."),
      did("4 minutes", ["mail", "Found 31 receipts in your mail and in Receipts.pdf"], ["check", "Sorted 28 of them"]),
      t("28 are sorted. Three I can't tell from the receipt alone:"),
      {
        asks: [
          { q: "Is this receipt personal or work?", img: chPic("Taberna da Alfama.jpg"), answers: ["Personal", "Work"] },
          { q: "And this one?", img: chPic("Train to Porto.jpg"), answers: ["Personal", "Work"] },
          { q: "And the last one?", img: chPic("Office chair.jpg"), answers: ["Personal", "Work"] },
        ],
        free: true,
        then: [t("Thanks, all 31 are sorted. Work receipts come to €1,240 this month."), files("Receipts.pdf")],
        line: "All 31 receipts are sorted",
      },
    ],
    Translator: [
      me("Translate the welcome email to Portuguese. Keep it warm."),
      did("1 minute", ["file-text", "Read the welcome email"], ["globe", "Translated it to European Portuguese"]),
      { draft: "Olá!\n\nQue bom ter-te connosco. Nos próximos dias vais receber três emails curtos com tudo o que precisas para começar.\n\nSe tiveres alguma dúvida, responde a este email. Estamos cá.\n\nAté já,\nA equipa Acme", title: "Bem-vindo à Acme" },
      t("Portuguese is ready. I used “tu”: it's warmer, and it's what your Portuguese site uses."),
    ],
    "Customer support night shift": [
      me("Answer the support messages tonight. Ask Bookkeeper before you refund anything."),
      did("2 hours", ["message-square", "Answered 31 messages"], ["book-open", "Used the help center for 22 of them"]),
      to("b:Bookkeeper", "A customer was charged twice for order 4471, €14 each. Can I refund one?"),
      from("b:Bookkeeper", "Yes, the second charge is a duplicate. Refund it."),
      { step: ["check", "Refunded €14 for order 4471"] },
      {
        work: "Answering 12 messages",
        icon: "message-square",
        since: 134,
        steps: [["message-square", "Answered a question about delivery to the islands"]],
        live: [["message-square", "Answering a question about the return window"], ["search", "Looking up order 4502"], ["message-square", "Answering a question about sizes"]],
      },
    ],
    Gardener: chat(
      "Water the garden when it needs it. Skip the days it rains.",
      ["20 seconds", ["globe", "Checked the forecast: 8 mm of rain tomorrow"], ["ban", "Turned off tomorrow's watering"]],
      "Rain tomorrow, about 8 mm, so no watering. The next one is on Saturday at 7:00: 15 minutes for the beds and 5 for the pots.",
    ),
    Scribe: chat(
      "Take notes in Tuesday's planning call and file them.",
      ["52 minutes", ["mic", "Listened to the call, 48 minutes"], ["pen-line", "Wrote the notes"], ["folder", "Filed them in Notes.md"]],
      "Notes are filed. Three decisions:",
      "- The launch moves to Thursday at 15:30\n- The FAQ is rewritten before the launch\n- Pedro starts on 12 January",
      "And four things to do, two each for Pedro and Ana. I sent them the list.",
      files("Notes.md"),
    ),
    Tester: [
      me("Test the shop's checkout on staging every night."),
      did("10 seconds", ["globe", "Opened staging.shop.test", out("GET https://staging.shop.test/checkout\nnet::ERR_NAME_NOT_RESOLVED", true)]),
      {
        fail: "No connection: staging.shop.test didn't answer.",
        again: [["wifi", "Connected again"], ["globe", "Opened staging.shop.test/checkout"], ["play", "Ran the 9 checkout steps"]],
        then: [t("It went through this time. All 9 steps pass, and paying takes 1.8 seconds, the same as last night.")],
        line: "All 9 steps pass",
      },
    ],
    Curator: chat(
      "Keep my saved links tidy. Tell me once a week what's new.",
      ["1 minute", ["star", "Read 9 new saves"], ["folder", "Filed them in 3 folders"]],
      "Nine new saves this week, most of them for the Lisbon trip:",
      "- **Lisbon**: 5, restaurants and the tram\n- **Work**: 3, two about pricing pages\n- **Reading**: 1, a long one about sleep",
      "Two links had stopped working. I kept a copy of each.",
    ),
    /* The busy day's long list. */
    "Payments migration": chat(
      "Move our payments from the old provider to Stripe.",
      ["6 minutes", ["git-branch", "Read the payments code, 14 files"], ["terminal", "Ran the migration on a copy of the data", out("migrate: 18204 customers\nmigrate: 41977 invoices\ndone in 4m 12s, 0 errors")]],
      "The migration works on a copy of the data: 18,204 customers and 41,977 invoices, no errors. It's ready to run for real on Sunday night, when almost nobody pays.",
    ),
    "Weekly menu and shopping list": chat(
      "Plan dinners for the week, nothing with mushrooms.",
      ["1 minute", ["utensils", "Planned 5 dinners"], ["clipboard", "Wrote the shopping list"]],
      "- Monday: lentil soup\n- Tuesday: salmon with rice\n- Wednesday: pasta with pesto\n- Thursday: chicken curry\n- Friday: pizza at home",
      "The shopping list has 23 things, about €64.",
    ),
    "Translate the onboarding emails to Portuguese and French": [
      me("Translate the 5 onboarding emails to Portuguese and French."),
      {
        work: "Translating email 3 to French",
        icon: "globe",
        since: 3,
        steps: [["globe", "Translated all 5 to Portuguese"], ["globe", "Translated emails 1 and 2 to French"]],
        live: [["globe", "Translating email 4 to French"], ["globe", "Translating email 5 to French"], ["check-check", "Checking both against the English"]],
        end: [t("All 10 are done. In French I used “vous”, as your French site does.")],
        endLine: "10 emails translated",
      },
    ],
    "Q3 numbers for the board": chat(
      "Put together Q3 for the board. One page.",
      ["2 minutes", ["table", "Read the Q3 sheet"], ["pen-line", "Wrote one page"]],
      "Revenue was €1.2M, up 18% on Q2. Costs grew 6%, so the margin went from 21% to 29%.",
      { table: [["", "Q2", "Q3"], ["Revenue", "€1.02M", "€1.20M"], ["Costs", "€0.81M", "€0.86M"], ["Margin", "21%", "29%"]] },
    ),
    "Tidy up the design tokens": chat(
      "Our design tokens have duplicates. Clean them up.",
      ["3 minutes", ["search", "Found 212 tokens, 37 of them copies"], ["pen-line", "Pointed each copy at the token it copied"]],
      { diff: "tokens.css", lines: ["@@ -8,6 +8,5 @@ :root", "   --grey-50: #fafafa;", "-  --surface: #fafafa;", "-  --bg-subtle: #fafafa;", "+  --surface: var(--grey-50);", "   --grey-100: #f4f4f5;"] },
      "37 copies now point at the token they copied. Nothing looks different.",
    ),
    "Why does the export take four minutes": chat(
      "Why does the export take four minutes?",
      ["2 minutes", ["terminal", "Timed the export", out("export: load orders   3m 41s\nexport: build csv        12s\nexport: upload            4s")], ["search", "Read the query that loads the orders"]],
      "Almost all of it is loading the orders: the query reads all 2.1 million rows to find one customer's. An index fixes that:",
      { code: "CREATE INDEX orders_customer_created\n  ON orders (customer_id, created_at);", file: "migrations/0042_orders_index.sql" },
      "With the index the export takes 9 seconds, on a copy of the data.",
    ),
    "Interview questions for the support role": chat(
      "Write interview questions for the support role.",
      ["1 minute", ["file-text", "Read the job post"]],
      "Eight questions, two for each thing the job needs. The first four:",
      "- Tell me about a customer you couldn't help. What did you do?\n- How would you explain a late refund to someone who is angry?\n- What do you do when you don't know the answer?\n- Which tools have you used to answer customers?",
    ),
    "Landing page copy": chat(
      "Write the copy for the new landing page.",
      ["2 minutes", ["globe", "Read the current page"], ["pen-line", "Wrote three headlines"]],
      "Three headlines, the shortest first:",
      "- Your work, done while you sleep\n- Agents that finish what you start\n- Hand it off. Get it back done.",
      "I would use the first: it says what happens, in six words.",
    ),
    "Clean up old branches": chat(
      "Delete the old branches that are already merged.",
      ["1 minute", ["git-branch", "Found 46 branches"], ["trash-2", "Deleted the 31 merged ones", out("git branch -r --merged origin/main | wc -l\n31\ngit push origin --delete … (31 branches)")]],
      "The 31 merged branches are gone. I kept 15: they have work that isn't merged, and 4 of them changed this month.",
    ),
    "Birthday gift ideas": chat(
      "Gift ideas for my sister. She's into climbing and coffee.",
      ["1 minute", ["globe", "Looked in 3 shops"]],
      "- A chalk bag with her initials, about €35\n- A hand grinder for coffee, about €60\n- A day at the climbing gym in Sintra, €28",
      "The grinder is the one she would use every day.",
    ),
    "Tax receipts 2026": chat(
      "Find all my tax receipts for 2026.",
      ["3 minutes", ["mail", "Searched your mail for receipts"], ["folder", "Saved 44 in Taxes 2026"]],
      "44 receipts, €3,912 in all. Health is the biggest part, €1,480.",
      files("Receipts.pdf"),
    ),
    "Accessibility pass on settings": chat(
      "Check the settings screens for accessibility.",
      ["4 minutes", ["eye", "Checked 9 screens"], ["keyboard", "Went through each one with the keyboard only"]],
      "Two problems: the switches don't say whether they are on when read aloud, and the grey labels are too light to read.",
      { diff: "settings.css", lines: ["@@ -31,3 +31,3 @@ .label", "-  color: #a1a1aa;", "+  color: #71717a;"] },
      "Both are fixed, and all 9 screens work with the keyboard.",
    ),
    "Rewrite the FAQ": chat(
      "Rewrite the FAQ in plain words. It's too long.",
      ["3 minutes", ["file-text", "Read the 40 questions"], ["copy", "Merged 12 that asked the same thing"]],
      "The FAQ is down from 40 questions to 22, and from 4,100 words to 1,600. The answers start with yes or no where they can.",
    ),
    "Podcast show notes": chat(
      "Write show notes for the last three episodes.",
      ["5 minutes", ["mic", "Listened to episodes 38, 39 and 40"]],
      "The show notes for all three are on the episode pages, each with the times of the main parts and the links mentioned.",
    ),
    "Competitor pricing table": chat(
      "Make a table of what our competitors charge.",
      ["2 minutes", ["globe", "Read 4 pricing pages"]],
      { table: [["", "Starter", "Team", "Business"], ["Us", "€0", "€12", "€29"], ["Northwind", "€0", "€15", "€35"], ["Globex", "€5", "€10", "€40"], ["Initech", "None", "€18", "€30"]] },
      "We are the cheapest for teams, except Globex, which leaves out sharing.",
    ),
    "Move the blog to the new site": chat(
      "Move the blog posts to the new site.",
      ["8 minutes", ["globe", "Copied 86 posts with their pictures"], ["link", "Sent the 86 old addresses to the new ones"]],
      "All 86 posts are on the new site. The old links still work: they take people to the new place.",
    ),
    "Contract review, second pass": chat(
      "Review the contract again, with the changes they made.",
      ["2 minutes", ["file-text", "Compared version 2 with version 1"]],
      "They changed three things. Two are fine. One isn't: payment went from 30 days to 90, on page 6.",
    ),
    "Meeting notes, Tuesday": chat(
      "Clean up my notes from Tuesday.",
      ["1 minute", ["pen-line", "Rewrote the notes"]],
      "Your notes are cleaned up and in Notes.md. Four things to do, two of them yours.",
      files("Notes.md"),
    ),
    "Garden watering schedule": chat("Make a watering schedule for the summer.", null, "Early in the morning, before 8:00. The beds every two days for 15 minutes, the pots every day in July and August for 5 minutes."),
    "Customer interviews, themes": chat(
      "Find the themes in the 12 customer interviews.",
      ["6 minutes", ["file-text", "Read 12 transcripts"]],
      "Three themes, by how often they came up:",
      "- Setting up takes too long: 9 of 12\n- They want to share with people outside: 7 of 12\n- The price is fine: 10 of 12 didn't mention it",
    ),
    "Release checklist": chat(
      "Write a checklist for each release.",
      null,
      "- Tests pass on main\n- Release notes approved\n- Backup taken\n- Tag and publish\n- Tell support what changed",
      "It's in Notes.md, and I'll go through it with you before each release.",
      files("Notes.md"),
    ),
    "Icons for the menu bar": chat("Make icons for the menu bar, in our style.", ["4 minutes", ["palette", "Drew 6 icons at 16 and 32 px"]], "Six icons at 16 and 32 pixels, for light and dark. They are in Design, in Menu bar."),
    "Spanish lesson plan": chat(
      "Plan Spanish lessons for 4 weeks, 20 minutes a day.",
      null,
      "Week 1 is greetings and numbers, week 2 food and shops, week 3 directions, week 4 talking about your day. Each day has 10 minutes of new words and 10 of listening.",
    ),
    "Read the lease": chat(
      "Read the lease and tell me what I should worry about.",
      ["2 minutes", ["file-text", "Read the lease, 11 pages"]],
      "Two things. The rent goes up with inflation each January, with no limit. And you have to give 120 days' notice to leave, not 60 like now.",
    ),
    "Slides for the offsite": chat(
      "Make slides for the offsite: 10 minutes about the year.",
      ["5 minutes", ["table", "Read the numbers from Q1 to Q3"], ["layout-grid", "Made 8 slides"]],
      "8 slides, about a minute each: the year in one number, three wins, two misses, and what comes next.",
    ),
    /* The other workspaces (data.js chooses who is in each). */
    Errands: chat("Book a slot for the parcel that didn't fit in the box.", ["1 minute", ["globe", "Opened the post office's site"], ["calendar", "Checked your calendar"]], "Booked for Friday between 9:00 and 13:00. You're at home then."),
    Planner: chat("Does anything clash this week?", ["20 seconds", ["calendar", "Read your 3 calendars"]], "Nothing clashes this week. Thursday is the full one: the launch call at 15:00 and dinner at 20:00."),
    "Plan Sunday lunch for eight": chat(
      "Plan Sunday lunch for eight. Two are vegetarian.",
      ["2 minutes", ["utensils", "Chose a menu"], ["clipboard", "Wrote the shopping list"]],
      "- Pumpkin soup\n- Roast chicken, and a mushroom pie for the two\n- Lemon cake",
      "The menu and the shopping list are ready: 19 things, about €70. Start the chicken at 11:30.",
    ),
    "Renew the passport": chat("My passport runs out in March. Renew it.", ["3 minutes", ["globe", "Looked for appointments"], ["calendar", "Booked the first free one"]], "Your appointment is on 14 January at 10:20, at the Loja do Cidadão. Bring the old passport and €65."),
    "Return the blue jacket": chat("Return the blue jacket, it's too small.", ["1 minute", ["mail", "Found the order"], ["file-text", "Asked for a return label"]], "The label is in your mail. Any post office takes it until 4 January."),
    "Call the dentist back": chat("The dentist called. Book something.", ["1 minute", ["calendar", "Checked your calendar"]], "Booked for Monday at 10:00. I said it's for the check-up."),
    Walker: chat("How much did Furry walk today?", null, "Walked 4.2 km today, in two walks. A little less than usual: it rained at noon."),
    "Vet visit for Furry": [
      me("Furry needs a vet visit for the limp. Find a time."),
      did("1 minute", ["globe", "Looked at the vet's free times"], ["calendar", "Checked your calendar"]),
      t("Two times work for you this week."),
      { ask: "Tuesday at 9:00 or Thursday at 17:00?", answers: ["Tuesday at 9:00", "Thursday at 17:00"], free: true, then: [t("Booked. I'll remind you an hour before.")], line: "Vet visit is booked" },
    ],
    "Find a dog sitter for August": chat("Find a dog sitter for the first two weeks of August.", ["3 minutes", ["search", "Wrote to 6 sitters near you"]], "Three sitters answered. Sofia has the best reviews and has looked after a big dog before: €25 a day."),
    "Switch to the grain-free food": chat("Switch Furry to the grain-free food without upsetting his stomach.", null, "The two week plan is ready: a quarter of the new food the first four days, then half, then three quarters, then all of it."),
    "Furry's vaccine card": chat("When is Furry's next vaccine?", ["20 seconds", ["file-text", "Read the vaccine card"]], "The next shot is due in March, the rabies one. I put it in your calendar."),
    Feeder: chat("Did Cuddles eat this morning?", null, "Breakfast at 7:00, all eaten. Dinner is at 19:00."),
    "Cat tree that fits by the window": chat("Find a cat tree that fits by the window, 60 cm wide at most.", ["2 minutes", ["search", "Looked in 4 shops"]], "Two fit, both under €90. The taller one has a hammock at the top, by the glass."),
    "Why Cuddles skips breakfast": chat("Why does Cuddles skip breakfast?", null, "Probably the new bowl: she started skipping it on the day it came. Cats often dislike deep bowls that touch their whiskers. Try a flat plate."),
    "Cat flap that reads her chip": chat("Order a cat flap that reads her chip.", ["1 minute", ["globe", "Ordered the flap"]], "It arrives on Thursday. It fits the door you measured."),
    Librarian: chat("File my new notes.", null, "Filed 6 new notes: 4 in Home, 2 in Work."),
    "Clean up my notes": chat("Clean up my notes. There are too many.", ["2 minutes", ["copy", "Found notes about the same thing"]], "Merged 31 notes into 9. Nothing is lost: the old ones are in Archive."),
    "Book list from my notes": chat("Make a list of every book in my notes.", null, "14 books, 3 of them started. The one you mention most is The Overstory."),
    "Ideas for the garden, sorted": chat("Sort my garden ideas.", null, "Sorted by season. Spring has the most: 7 ideas, starting with the herb bed."),
    Caretaker: chat("What does the house need soon?", null, "The boiler service is due in May. The gutters were cleaned in October, so they're fine until spring."),
    "Quotes for the new roof": chat("Get three quotes for the new roof.", ["4 days", ["mail", "Wrote to 3 roofers"]], "Two of the three are complete, €14,200 and €16,800. The third one hasn't sent the price for the gutters yet."),
    "Bathroom tiles": chat("Find tiles for the bathroom, light and not slippery.", ["2 minutes", ["globe", "Looked in 3 shops"]], "Samples are ordered: three greys and a white, all rated for wet floors."),
    "Fix the dripping tap": chat("The kitchen tap drips. What do I need?", null, "It needs a 1/2 inch washer, about €2 at any hardware shop. Turn off the water under the sink first."),
    "Electricity bill went up": chat("Why did the electricity bill go up?", ["1 minute", ["table", "Compared the last 3 bills"]], "The water heater runs at night now, on the old timer. That is €18 of the €23 more."),
    Deploy: chat("What's live on production?", null, "v3.8.1 is live since 11:04, with the faster search. No errors since."),
    "Rate limits for the public API": [
      me("Add rate limits to the public API. 500 requests a second, no more."),
      {
        work: "Load testing at 500 requests a second",
        icon: "gauge",
        since: 8,
        steps: [["file-text", "Read the API gateway setup"], ["pen-line", "Added a limit for each key"], ["gauge", "Load tested at 100 requests a second"]],
        live: [["gauge", "Load testing at 600 requests a second"]],
        end: [t("At 500 a second everything goes through in under 40 ms. Above that, the extra requests are told to wait and try again in a second.")],
        endLine: "Limits work at 500 a second",
      },
    ],
    "Upgrade to Node 24": [
      me("Upgrade the API to Node 24."),
      did("3 minutes", ["terminal", "Ran npm install on Node 24", out("npm error sharp@0.32.6 install: prebuild-install failed\nnpm error bcrypt@5.1.1 install: node-gyp rebuild failed", true)]),
      {
        fail: "Two packages don't build on Node 24: sharp and bcrypt.",
        again: [["download", "Upgraded sharp to 0.34 and bcrypt to 6"], ["terminal", "Ran npm install again"], ["check", "Ran the 212 tests"]],
        then: [t("It builds now. Both packages had newer versions made for Node 24, and all 212 tests pass.")],
        line: "Runs on Node 24",
      },
    ],
    "Webhook retries": chat("Retry failed webhooks instead of dropping them.", ["4 minutes", ["pen-line", "Added retries"]], "Retries back off up to an hour: after 1 minute, 5, 15 and 60. After that it gives up and tells you."),
    "OpenAPI docs for orders": chat("Write the OpenAPI docs for the orders endpoints.", ["5 minutes", ["file-text", "Read the orders code"]], "Docs for 14 endpoints, each with an example. They're on the docs site under Orders."),
    Guide: chat("When is sunset on Friday?", null, "Sunset is at 17:32 on Friday. The Graça viewpoint is 12 minutes on foot from the hotel."),
    "Restaurants near the hotel": chat("Find restaurants near the hotel. Not touristy.", ["2 minutes", ["map", "Looked within 10 minutes on foot"]], "Six places, two of them need booking: Taberna da Rua das Flores and O Velho Eurico."),
    "Tram 28 or a tuk-tuk": chat("Tram 28 or a tuk-tuk to the castle?", null, "The tram, before 9:00, when it's empty. After 10:00 the queue is often an hour."),
    "Day trip to Sintra": chat("Plan a day trip to Sintra.", ["2 minutes", ["train-front", "Looked at the trains"]], "The train at 9:11 from Rossio is there at 9:50. Pena Palace first, then lunch in the old town."),
    "Pack for rain": chat("Will it rain in Lisbon?", null, "Rain on Saturday, from noon. Take a light jacket and shoes that can get wet."),
    Designer: chat("Export the banners for the launch.", null, "Banners are exported in 12 sizes, in Design, in Launch."),
    "Logo on dark backgrounds": [
      me("The logo disappears on dark backgrounds. Fix it."),
      did("2 minutes", ["palette", "Tried the logo on navy, black and the dark grey"]),
      t("The red ring gets lost on navy. The white logo works on all three:"),
      { ask: "Use the white logo on navy?", img: chPic("Logo on navy.png"), answers: ["Use the white logo", "Keep the color logo"], free: true, then: [t("Done: the white logo is in the brand kit, for every dark background.")], line: "White logo for dark backgrounds" },
    ],
    "Brand colors for print": chat("Get the brand colors ready for print.", ["1 minute", ["palette", "Matched each color for print"]], "CMYK for all six colors is in the brand guide. The red needs a special ink to look the same."),
    "Tone of voice guide": chat("Write a tone of voice guide.", ["6 minutes", ["file-text", "Read 40 pages of the site"]], "A four page draft: how we sound, words we use, words we don't, and before and after examples."),
    "Social banners": chat("Make the social banners.", null, "12 sizes exported, one for every network you use."),
    Pantry: chat("What's running out?", null, "Out of rice and eggs, and low on olive oil. I added them to the list."),
    "Vegetarian dinners for the week": chat("Vegetarian dinners for the week, quick ones.", null, "Five dinners, 40 minutes or less. Chickpea curry on Monday uses what's in the pantry."),
    "Grandma's lemon cake, written down": chat("Write down Grandma's lemon cake from the voice note.", ["1 minute", ["mic", "Listened to the voice note"]], "Written down with her notes, like “a good handful of sugar”, which is about 120 g."),
    "Use up the pumpkin": chat("What can I make with half a pumpkin?", null, "Soup and a curry. The soup freezes well."),
    "Sourdough schedule": chat("Give me a sourdough schedule for the weekend.", null, "Feed it at 8:00 and 20:00 on Friday, mix on Saturday at 9:00, bake on Sunday morning."),
    Editor: chat("Anything to review?", null, "Two posts to review: the one about the move to Porto, and the December newsletter."),
    "Newsletter for December": [
      me("Write the December newsletter from this month's posts."),
      { work: "Writing the intro", icon: "pen-line", since: 3, steps: [["file-text", "Read this month's 4 posts"], ["layers", "Chose the order"]], live: [["pen-line", "Writing about the move to Porto"], ["pen-line", "Writing the links section"]] },
    ],
    "Post about the move to Porto": chat("Draft a post about the move to Porto.", ["4 minutes", ["pen-line", "Wrote the post"]], "The draft is ready, about 900 words, with the photos of the new office."),
    "Fix the broken links": chat("Fix the broken links on the blog.", ["2 minutes", ["link", "Checked 1,204 links"]], "Fixed 23 links. 4 pages no longer exist anywhere, so I linked to a saved copy."),
    "Better titles for old posts": chat("Write better titles for the old posts.", null, "New titles for 12 posts, each saying what you learn by reading it."),
    "Docs checker": chat("Check the docs.", null, "No broken links today. Two pages still show the old settings screen."),
    "Screenshots for 2.4": [
      me("Take new screenshots for the 2.4 docs."),
      { work: "Taking 28 screenshots", icon: "camera", since: 2, steps: [["camera", "Took 12 screenshots"]], live: [["camera", "Taking 16 more"], ["image", "Putting them in the pages"]], end: [t("All 28 are new, in light and dark. 3 pages needed new words too, I changed them.")], endLine: "28 new screenshots" },
    ],
    "Getting started, rewritten": chat("Rewrite the getting started page. People get lost.", ["3 minutes", ["file-text", "Read the page and 40 support questions about it"]], "Down from 9 steps to 4. The rest moved to the pages where people need it."),
    "Search on the docs site": chat("Add search to the docs site.", null, "Search is on. It finds words in headings first, then in the text."),
    "Dead pages": chat("Which docs pages does nobody read?", ["1 minute", ["table", "Read a year of visits"]], "11 pages nobody opens. 8 are about the old settings and can go."),
    Recruiter: chat("Any new applicants?", null, "Two new applicants today for the designer role. Both have a portfolio."),
    "Questions for the designer role": chat("Questions for the designer interviews.", null, "Ten questions, from the work they show to how they handle feedback."),
    "Schedule the second round": chat("Schedule the second round with the four candidates.", ["1 minute", ["calendar", "Found times that work for everyone"]], "All four are booked, next Tuesday and Wednesday."),
    "Notes from Tuesday's interviews": chat("Sum up Tuesday's interviews.", null, "Both are a yes from the panel. Pedro was the stronger in the exercise."),
    "Offer letter for Pedro": chat("Write the offer letter for Pedro.", null, "Ready to send, with the start date on 12 January."),
    Ledger: chat("How much can I claim so far?", null, "€1,240 to claim so far, most of it travel."),
    "Receipts for 2026": [
      me("Go through the 2026 receipts."),
      did("2 minutes", ["file-text", "Read 44 receipts"]),
      t("One is not clear:"),
      { ask: "Claim the Porto train as work?", img: chPic("Train to Porto.jpg"), answers: ["Claim it", "It was personal"], free: true, then: [t("Done. All 44 receipts are sorted.")], line: "All 44 receipts are sorted" },
    ],
    "Donations to claim": chat("Which donations can I claim?", null, "€320 from 4 charities, all with a receipt."),
    "Questions for the accountant": chat("What should I ask the accountant?", null, "Five questions, the first one about the home office."),
    "Last year's return": chat("Find last year's tax return.", null, "Saved as a PDF in Taxes."),
    Producer: chat("Is the new episode out?", null, "Episode 42 is out, on every app since 6:00."),
    "Cut the long pause in episode 41": [
      me("Cut the long pause in episode 41, around minute 23."),
      { work: "Cleaning the audio", icon: "volume-2", since: 1, steps: [["search", "Found a 14 second pause at 23:10"]], live: [["volume-2", "Cutting the pause"]], end: [t("The pause is gone and the episode is 14 seconds shorter. Nobody will hear the cut.")], endLine: "The pause is cut" },
    ],
    "Show notes for episode 42": chat("Write the show notes for episode 42.", null, "Published, with the times for the main parts."),
    "Guests for spring": chat("Ideas for spring guests.", null, "Eight names, three of them listeners who wrote in."),
    "Transcript for episode 40": chat("Make a transcript of episode 40.", null, "The transcript is up, next to the episode."),
    "Office manager": chat("When can we get into the new office?", null, "The keys are ready on the 13th. The movers come on the 14th."),
    "Book the movers": chat("Book the movers for the new office.", ["2 days", ["mail", "Asked 3 movers for prices"]], "The movers are booked for the 14th, from 8:00. €2,400, insurance included."),
    "Internet at the new office": chat("Get internet in the new office.", null, "Fiber on the 12th, two days before the move."),
    "Desk plan for the new floor": chat("Make a desk plan for the new floor.", null, "A plan for 24 desks, the quiet ones by the windows."),
    "Change the address everywhere": [
      me("Change the office address everywhere: bank, tax office, suppliers."),
      did("4 minutes", ["globe", "Changed it in 8 places"], ["lock", "Opened the bank's site"]),
      {
        fail: "The bank wants you to sign in before it changes the address.",
        again: [["log-in", "Signed in with the saved login"], ["pen-line", "Changed the address at the bank"]],
        then: [t("This time the bank let me in. All 9 places have the new address.")],
        line: "The address is changed everywhere",
      },
    ],
    Roadie: chat("Is the van booked for Saturday?", null, "The van is booked, pick up at 14:00."),
    "Set list for Saturday": chat("Make a set list for Saturday, under an hour.", null, "14 songs, 52 minutes. The new song goes fourth."),
    "Chords for the new song": chat("Write out the chords for the new song from the recording.", ["1 minute", ["mic", "Listened to the recording"]], "Written out in G, with the bridge in E minor."),
    "Rehearsal room for January": chat("Find a rehearsal room for January.", null, "Tuesdays at 20:00, €15 an hour."),
    "Poster for the gig": chat("Make a poster for the gig.", ["3 minutes", ["palette", "Made two versions"]], "Two versions to pick from, both in Design."),
    Interpreter: chat("Can you read menus for me in Japan?", null, "Yes. Point your camera at the menu and I read it in about 2 seconds."),
    "Ryokan in Hakone": chat("Find a ryokan in Hakone with a private bath.", ["2 minutes", ["search", "Looked at 20 ryokan"]], "Two with a private bath, both under ¥40,000 a night with dinner."),
    "Rail pass or single tickets": chat("Rail pass or single tickets?", ["1 minute", ["table", "Added up your trips"]], "Single tickets, €84 less than the pass for your trips."),
    "Phrases for the trip": chat("Teach me phrases for the trip.", null, "20 phrases with how they sound, starting with sumimasen."),
    "Kyoto in three days": chat("Plan three days in Kyoto.", null, "Three days, on foot and by bus. Fushimi Inari at 7:00 on the first day, before the crowds."),
  });
}
/* A chat with no talk of its own: you asked for it by its name, and it says where it is. No made-up lead-in. */
function chGuess(x) {
  const l = [{ me: x.kind === "bot" ? "What's new?" : x.name }];
  if (x.what !== "work" && x.what !== "ask") l.push({ t: x.what === "stop" ? "" : `${x.line || "Done"}.` });
  return l.filter((m) => m.t !== "");
}
/* How a chat ends has to be how the sidebar says it is: working, waiting on you, failed or done. */
function chEnd(x, l) {
  const sad = (s) => s.replace(/^Stopped, (.)/, (_, c) => c.toUpperCase()).replace(/\.?$/, ".");
  if (x.what !== "work")
    l = l.map((m) => (m.work !== undefined && m.live ? { did: `Worked for ${chMin(m.since)}`, steps: [...(m.steps ?? []), [m.icon ?? "sparkles", m.work]], id: m.id } : m)).filter((m) => m.work === undefined);
  const open = (m) => (m.approve || m.ask !== undefined || m.asks) && !m.done,
    bad = (m) => m.fail && !m.done;
  /* Not waiting on you any more: the question was answered, what it asked was allowed, the failure was tried again. */
  if (x.what !== "ask")
    l = l.flatMap((m) => {
      if (!open(m)) return [m];
      if (m.approve) return [{ ...m, done: "yes" }, { did: "Worked for 1 minute", steps: [chAsked(m)] }, ...(m.ran ? [{ step: ["check", m.ran] }] : []), ...(m.then ?? [])];
      const v = m.asks ? m.asks.map((a) => a.answers[0]) : [m.answers?.[0] ?? "Yes"];
      const then = Array.isArray(m.then) ? m.then : (m.then?.[v[0]] ?? []);
      return [{ ...m, done: true, said: v[0], got: m.asks ? v : undefined }, ...then];
    });
  if (x.what !== "stop")
    l = l.flatMap((m) => (bad(m) ? [{ ...m, done: true }, ...(m.again ? [{ did: "Worked for 1 minute", steps: m.again }] : []), ...(m.then ?? [])] : [m]));
  if (x.what === "work" && !l.some((m) => m.work !== undefined)) l.push({ work: x.line || "Working", live: [] });
  if (x.what === "ask" && !l.some(open)) {
    const [q, answers] = x.line?.endsWith("?")
      ? [x.line, /personal or work/.test(x.line) ? ["Personal", "Work"] : /in or out/.test(x.line) ? ["In", "Out"] : ["Yes, go ahead", "Not yet"]]
      : (QUESTIONS[x.name] ?? [`Can I finish ${x.name.charAt(0).toLowerCase() + x.name.slice(1)}?`, ["Yes, go ahead", "Not yet"]]);
    l.push({ ask: q, answers, free: true });
  }
  if (x.what === "stop" && !l.some(bad)) l.push({ fail: sad(x.line || "Stopped, something went wrong") });
  return l;
}
function msgs(x) {
  if (x.msgs) return x.msgs;
  if (x.name === "Personal" && /^Which flight/.test(x.line)) return (x.msgs = CONTENT.trip());
  /* Read again after someone emptied it (a system state that changed how it ends): only how it ends now, after a stand-in. */
  if (x.chRead) return (x.msgs = [{ me: "" }, ...chEnd(x, [])]);
  x.chRead = true;
  const c = chTalks()[x.id.slice(2)];
  return (x.msgs = chEnd(x, c ? structuredClone(c) : chGuess(x)));
}
const chMin = (n = 1) => (n >= 120 ? `${Math.round(n / 60)} hours` : n === 1 ? "1 minute" : `${n} minutes`);
/* A file, the same piece wherever it is: what you sent, what the agent made. One that is not in the files opens nothing. */
const fileChip = (n) => chip(FILES[n] ? `data-file="${esc(n)}"` : `title="${esc(n)}"`, `${doc16(n)}<b>${esc(bare(n))}</b>`, { md: true, look: "raise", tag: FILES[n] ? "" : "span" }),
  chSent = (l) => (l?.length ? `<span class="sent">${l.map(fileChip).join("")}</span>` : "");
/* Stopped: the stop button's own square, filled, so it can't read as a box to tick. */
const chStopIc = `<svg class="halted" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor"/></svg>`,
  chIc = (k, z = 14) => (k === "square" ? chStopIc : ic(k, z)),
  /* What an approval ran, as a step. */
  chAsked = (m) => (m.kind === "mail" ? ["send", `Sent the email to ${m.mail.to}`] : ["terminal", m.cmd.split(" ").slice(0, 3).join(" ")]);
/* The agent's words: paragraphs, "- " lists, **bold** and `code`. */
const chInl = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\n/g, "<br>"),
  chText = (s) =>
    s
      .split("\n\n")
      .map((p) => (/^- /.test(p) ? `<ul>${p.split("\n").map((l) => `<li>${chInl(l.replace(/^- /, ""))}</li>`).join("")}</ul>` : `<p>${chInl(p)}</p>`))
      .join("");
const chOf = (m) => `data-m="${m.id}"`;
/* A step's detail: what a command printed, what a search found, what was said. */
function chDetail(d) {
  if (d.out) return code(d.out);
  if (d.hits) return `<ol class="hits">${d.hits.map(([n, s]) => `<li>${ic("globe", 14)}<b>${esc(n)}</b><span>${esc(s)}</span></li>`).join("")}</ol>`;
  if (d.words) return `<blockquote>${chText(d.words)}</blockquote>`;
  return "";
}
function chSteps(m) {
  return `<ul>${m.steps
    .map(([k, n, d], s) => {
      const row = `${d?.bad ? ic("circle-alert", 14) : chIc(k)}<span>${chInl(n)}</span>`;
      if (!d) return `<li>${row}</li>`;
      return `<li class="det" ${d.bad ? "data-bad" : ""}><button type="button" data-act="chStep" ${chOf(m)} data-s="${s}" aria-expanded="${!!m.so?.[s]}">${row}${ic("chevron-down", 13)}</button><div class="fold"><div>${chDetail(d)}</div></div></li>`;
    })
    .join("")}</ul>`;
}
const chCopyBtn = (m) => btn("chCopy", U.chCopied === m.id ? "check" : "copy", "Copy", chOf(m), 14);
const chShot = (m, g, k) =>
  `<button type="button" class="pv" data-act="chLook" ${chOf(m)} data-i="${k}" aria-label="${esc(g.name)}"><img src="${g.src}" alt="" draggable="false"></button>`;
/* Someone you can open: a bot's face, a session's agent. */
const chWho = (id) => items().find((y) => y.id === id);
/* One filled button a view. The center's is Send, filled while there is something to send; the panel's is the review's Keep.
   So choices in the talk are equals, raised: the agent says in words which one it would take. */
function msg(m, i, x) {
  const a = `class="m KIND" data-k="${(m.id ??= "m" + uid())}"`,
    w = (k, h, t = "div") => `<${t} ${a.replace("KIND", k)}>${h}</${t}>`;
  if (m.me !== undefined) {
    const said =
      (m.quote ? `<span class="cite">${esc(m.quote)}</span>` : "") +
      (m.me ? `<span class="words">${esc(m.me)}</span>` : "");
    /* Pictures and files sit above the bubble; the words keep it. */
    /* Your last message, while nothing after it did something for good: copy it, or change it and send it again. */
    const mine = m === x?.chLast ? `<span class="macts">${btn("chEdit", "pencil", "Edit", chOf(m), 14)}${btn("chCopyMe", U.chCopied === m.id ? "check" : "copy", "Copy", chOf(m), 14)}</span>` : "";
    if (!m.imgs?.length && !m.with?.length) return w("me", said + mine);
    return w("me", (m.imgs?.length ? `<span class="pics">${m.imgs.map((g, k) => chShot(m, g, k)).join("")}</span>` : "") + chSent(m.with) + (said ? `<span class="said">${said}${mine}</span>` : mine));
  }
  if (m.t) return w("t", chText(m.t));
  if (m.did)
    return w(
      "did",
      bt(`data-act="chBeat" ${chOf(m)} aria-expanded="${!!m.open}"`, `${esc(m.did)}${ic("chevron-down", 13)}`, { k: "quiet", sm: true }) + `<div class="fold"><div>${chSteps(m)}</div></div>`,
    );
  /* "kept": a file saved somewhere the prototype has no page for; the panel lists only "files". */
  if (m.files || m.kept) return w("files", (m.files ?? m.kept).map(fileChip).join(""));
  if (m.work !== undefined) {
    const now = `${spin}<span class="shine">${esc(m.work)}</span>`;
    /* A run you started (allowed, answered, tried again) has its header from the start: it becomes "Worked for" in place. */
    if (!m.steps?.length && !m.fast) return w("now", now);
    return w(
      "did",
      bt(`data-act="chBeat" ${chOf(m)} aria-expanded="${!!m.open}"`, `Working for ${chMin(m.since)}${ic("chevron-down", 13)}`, { k: "quiet", sm: true }) +
        `<div class="fold"><div>${chSteps(m)}</div></div><div class="now">${now}</div>`,
    );
  }
  if (m.step) return w("step", `${chIc(m.step[0])}<span>${chInl(m.step[1])}</span>`);
  if (m.letter) {
    const p = chWho(m.peer),
      n = p?.name ?? m.peer.slice(2),
      say = { to: `Wrote to ${n}`, from: `${n} wrote`, start: `Started ${n}`, by: `${n} started this session` }[m.letter],
      lead = p ? (p.kind === "bot" ? face(p, 18) : logo(p.by, 15)) : ic(m.peer[0] === "b" ? "bot" : "message-square", 15);
    return w(
      "beat",
      `<button type="button" data-act="chBeat" ${chOf(m)} aria-expanded="${!!m.open}">${lead}<span>${esc(say)}</span>${ic("chevron-down", 13)}</button><div class="fold"><div><blockquote>${chText(m.words)}${p ? bt(`data-open="${esc(p.id)}"`, `Open ${esc(n)}`, { k: "quiet", sm: true }) : ""}</blockquote></div></div>`,
    );
  }
  if (m.code !== undefined)
    return w("src", `<header>${m.file ? doc16(m.file, 14) : ic("square-terminal", 14)}<span>${esc(m.file ?? m.lang ?? "Output")}</span>${chCopyBtn(m)}</header>${code(m.code, { bare: true })}`);
  if (m.diff)
    return w(
      "src",
      `<header>${doc16(m.diff, 14)}<span>${esc(m.diff)}</span>${chCopyBtn(m)}</header><pre class="code cdiff" data-bare>${m.lines
        .map((l) => {
          const k = l.startsWith("@@") ? "at" : l[0] === "+" ? "add" : l[0] === "-" ? "del" : "";
          return `<span ${k ? `data-d="${k}"` : ""}>${esc(k === "at" ? l : l.slice(1)) || " "}</span>`;
        })
        .join("")}</pre>`,
    );
  if (m.imgs) return w("imgs", m.imgs.map((g, k) => (m.named ? `<figure>${chShot(m, g, k)}<figcaption>${esc(g.name.replace(/\.\w+$/, ""))}</figcaption></figure>` : chShot(m, g, k))).join(""), "div").replace('class="m imgs"', `class="m imgs" style="--n:${Math.min(3, m.imgs.length)}"`);
  if (m.draft) return w("draft", `<header>${ic("mail", 14)}<span>${esc(m.title)}</span>${chCopyBtn(m)}</header><div class="dr">${chText(m.draft)}</div>`);
  if (m.table)
    return w("tbl", `<table>${m.table.map((r, k) => `<tr>${r.map((c) => (k ? `<td>${chInl(c)}</td>` : `<th>${esc(c)}</th>`)).join("")}</tr>`).join("")}</table>`);
  if (m.pick)
    return w(
      "pick",
      m.options
        .map(
          ([h, n, s, c], k) =>
            `<div class="fold" ${m.done === undefined || m.done === k ? "data-open" : ""}><div><button data-pick="${k}" ${m.done !== undefined ? "disabled" : ""}><time>${h}</time><span class="t"><b>${n}</b><small>${s}</small></span><em>$${c}</em>${m.done === k ? `<span class="took">${ic("check", 14)}</span>` : bt("", "Book", { tag: "span", sm: true })}</button></div></div>`,
        )
        .join(""),
    );
  if (m.fail && m.done) return w("step", `${ic("circle-alert", 14)}<span>${chInl(m.fail)}</span>`);
  if (m.fail)
    return w("fail", `${ic("circle-alert", 16)}<div><p>${chInl(m.fail)}</p>${m.done ? "" : `<div>${bt(`data-act="retry" ${chOf(m)}`, "Try again", { sm: true })}</div>`}</div>`);
  if (m.approve) {
    const body =
      m.kind === "mail"
        ? `<div class="mail"><p><span>To</span>${esc(m.mail.to)}</p><p><span>Subject</span>${esc(m.mail.subject)}</p><div class="dr">${chText(m.mail.body)}</div>${chSent(m.mail.files)}</div>`
        : code(m.cmd);
    if (m.done) return chSettled(m, w, m.kind === "mail" ? "mail" : "square-terminal", m.approve, m.done === "yes" ? (m.yes ?? "Allow") : (m.no ?? "Deny"), body);
    return w("ask", `<b>${esc(m.approve)}</b>${body}<div>${bt(`data-act="chYes" ${chOf(m)}`, esc(m.yes ?? "Allow"))}${bt(`data-act="chNo" ${chOf(m)}`, esc(m.no ?? "Deny"))}</div>`);
  }
  if ((m.ask !== undefined || m.asks) && m.done) {
    if (!m.asks) return chSettled(m, w, "circle-help", m.ask, m.said ?? "", m.img ? `<span class="qpic">${chShot(m, m.img, 0)}</span>` : "");
    const got = m.got ?? [];
    return chSettled(m, w, "circle-help", `${m.asks.length} questions`, got.join(", "), `<ul>${m.asks.map((a, i) => `<li>${ic(a.img ? "image" : "circle-help", 14)}<span>${esc(a.img ? a.img.name.replace(/\.\w+$/, "") : a.q)}</span><b>${esc(got[i] ?? "")}</b></li>`).join("")}</ul>`);
  }
  if (m.ask !== undefined || m.asks) {
    const at = m.at ?? 0,
      one = m.asks ? m.asks[at] : { q: m.ask, answers: m.answers, img: m.img },
      of = m.asks?.length > 1 ? `<span class="of">${at ? btn("chQBack", "arrow-left", "Back", chOf(m), 14) : ""}${at + 1} of ${m.asks.length}</span>` : "";
    return w(
      "ask",
      `<b>${esc(one.q)}${of}</b>${one.img ? `<span class="qpic">${chShot(m, one.img, at)}</span>` : ""}<div>${one.answers.map((s) => bt(`data-act="chAnswer" ${chOf(m)} data-v="${esc(s)}"`, esc(s))).join("")}</div>${
        m.free
          ? `<label class="find free"><input data-chfree="${m.id}" value="${esc(m.typed ?? "")}" placeholder="Something else" aria-label="Something else" spellcheck="false"><button type="button" class="sq" data-act="chFree" ${chOf(m)} aria-label="Send" title="Send" ${m.typed?.trim() ? "" : "disabled"}>${ic("arrow-up", 15)}</button></label>`
          : ""
      }`,
    );
  }
  return "";
}
/* A card you answered stays where it was asked, one line: what it asked, and what you said. It opens onto what the line leaves out. */
function chSettled(m, w, icon, q, a, more) {
  const line = `${ic(icon, 15)}<span>${esc(q)}</span><b>${esc(a)}</b>`;
  if (!more) return w("beat settled", `<p>${line}</p>`);
  return w("beat settled", `<button type="button" data-act="chBeat" ${chOf(m)} aria-expanded="${!!m.open}">${line}${ic("chevron-down", 13)}</button><div class="fold"><div><div class="more">${more}</div></div></div>`);
}
/* What you sent while it worked waits at the foot, in order: change it or take it back before it goes. */
/* The first can go now: while it works, the agent takes it at once; after Stop, it is how you go on. */
const chQueued = (x) =>
  (x.queue ?? [])
    .map(
      (q, i) =>
        `<div class="m me wait" data-k="${q.id}">${chSent(q.with)}<span class="said"><span class="words">${esc(q.me)}</span></span><span class="qacts">${i || window.sysOffline?.() ? "" : bt(`data-act="chQNow" data-qid="${q.id}"`, "Send now", { k: "quiet", sm: true })}${btn("chQEdit", "pencil", "Edit", `data-qid="${q.id}"`, 14)}${btn("chQDrop", "x", "Remove", `data-qid="${q.id}"`, 14)}</span></div>`,
    )
    .join("");
const talk = (x) => {
  const l = msgs(x),
    end = l.at(-1),
    at = l.findLastIndex((m) => m.me !== undefined);
  x.chLast = x.what !== "work" && !x.queue?.length && at >= 0 && l[at].me && !l.slice(at + 1).some((m) => m.approve || m.ask !== undefined || m.asks || m.pick || m.fail) ? l[at] : null;
  return `<div class="talk"><article>${l.map((m, i) => msg(m, i, x)).join("")}${(end?.t || end?.files || end?.kept) && x.what !== "work" && !x.queue?.length ? `<div class="acts">${btn("copy", "copy", "Copy", "", 14)}${btn("again", "rotate-cw", "Try again", "", 14)}</div>` : ""}${chQueued(x)}</article></div>`;
};
function say_(x, ...m) {
  x.msgs.push(...m);
}
const stopWork = (x) => (x.msgs = x.msgs.filter((m) => !m.work)),
  run = (x) => (x.run = uid());
function finish(x) {
  if (x.chH) {
    x.what = "";
    x.chH.w = "done";
    return;
  }
  x.what = who()?.id === x.id ? "" : "new";
}
function toEnd() {
  const t = $(".talk");
  if (t) t.scrollTo({ top: t.scrollHeight, behavior: calm.matches ? "auto" : "smooth" });
}
/* A message by its id: in the chat you are on, else in the subagent open on the right. */
const chFind = (id) => (who() ? msgs(who()).find((m) => m.id === id) : null) ?? chKidOn()?.msgs.find((m) => m.id === id) ?? null,
  /* Whose talk a message is in: the chat's, or the subagent's. */
  chOwner = (m) => (who() && msgs(who()).includes(m) ? who() : chKidOn());
const chCopies = new Set(["chCopy"]);
/* Working, live: each step comes after the last, the way the agent goes; it goes on while you look elsewhere. */
function chTick(x) {
  if (x.chTicking) return;
  x.chTicking = true;
  const go = () =>
    later(2600, () => {
      const m = x.msgs?.find((y) => y.work !== undefined && y.live);
      if (!m || x.what !== "work") return (x.chTicking = false);
      if (m.live.length) {
        (m.steps ??= []).push([m.icon ?? "sparkles", m.work]);
        [m.icon, m.work] = m.live.shift();
        draw();
        return go();
      }
      if (!m.end) return (x.chTicking = false);
      chDone(x, m);
      x.chTicking = false;
    });
  go();
}
/* The work ends: its line folds into what it did, the answer comes after it, and what you queued goes next. */
function chDone(x, m, also = []) {
  const at = x.msgs.indexOf(m);
  x.msgs[at] = { id: m.id, did: `Worked for ${chMin(m.since)}`, steps: [...(m.steps ?? []), [m.icon ?? "sparkles", m.work]], open: m.open, so: m.so };
  x.msgs.push(...also, ...structuredClone(m.end ?? []));
  if (m.endLine) x.line = m.endLine;
  finish(x);
  draw();
  if (who()?.id === x.id) toEnd();
  later(400, () => chNext(x));
}
/* A short live run: these steps one by one, then these messages. */
function chRun(x, steps, end, line, since = 1) {
  const [first, ...live] = steps;
  x.what = "work";
  if (x.chH) x.chH.w = "work";
  run(x);
  say_(x, { work: first[1], icon: first[0], steps: [], live, end, endLine: line, since, fast: true });
  x.chTicking = false;
  chTick(x);
}
/* Sending: what you queued goes when the agent is free and there is a connection. */
function chNext(x) {
  if (!x.queue?.length || x.what === "work" || window.sysOffline?.()) return;
  const q = x.queue.shift();
  chSay(x, q);
}
window.chatFlush = () => {
  for (const b of Object.values(D.by)) for (const x of [...b.bots, ...b.sessions]) chNext(x);
  draw();
};
function chSay(x, m) {
  const r = run(x),
    q = m.block;
  delete m.block;
  stopWork(x);
  say_(x, m, { work: q ? `Changing ${bare(q.name)}` : "Thinking" });
  x.what = "work";
  draw();
  toEnd();
  later(1700, () => {
    if (x.run !== r) return;
    stopWork(x);
    let say = "Got it.";
    const b = q && FILES[q.name]?.blocks?.find((n) => n.id === q.block);
    if (b) {
      const one = b.x.split(/(?<=\.)\s/);
      if (b.was === undefined) b.was = b.x;
      b.x = one.length > 1 ? one[0] : b.x.replace(/\.?$/, ", and nothing after that.");
      say = "Done, I kept it shorter. You can put it back from the file.";
    }
    finish(x);
    say_(x, { t: say });
    draw();
    toEnd();
    if (b) lookAt(b.id);
    later(400, () => chNext(x));
  });
}
function book(k, el) {
  // the choice settles where it was made, and the files next to it change by themselves
  const x = who(),
    i = msgs(x).findIndex((m) => m.pick),
    m = x.msgs[i],
    [h, , , cost] = m.options[k],
    r = run(x),
    f = FILES["Itinerary.md"],
    s = FILES["Budget.xlsx"],
    h2 = (U.runs[x.id] ??= { helpers: [], procs: [] });
  m.done = k;
  x.line = "The flight is booked";
  draw();
  later(300, () => {
    if (x.run !== r) return;
    x.what = "work";
    h2.helpers = [{ name: "Fill in the traveller details", by: "claude" }];
    say_(x, { work: "Booking the flight" });
    draw();
    toEnd();
  });
  later(1700, () => {
    if (x.run !== r) return;
    stopWork(x);
    h2.helpers = [];
    say_(x, { work: "Updating your files" });
    const b = f.blocks.find((q) => q.role === "land"),
      t = f.blocks.find((q) => q.role === "flight");
    if (b) {
      b.was = b.x;
      b.x = b.x.replace("Land before noon", `Land at ${h}`);
    }
    if (t) t.done = true;
    if (s.rows[0][2] !== cost) {
      s.was["0,2"] = s.rows[0][2];
      s.rows[0][2] = cost;
    }
    U.touch = { file: "Itinerary.md", id: b?.id, by: x.id };
    draw();
    toEnd();
    lookAt(b?.id);
  });
  later(3300, () => {
    if (x.run !== r) return;
    stopWork(x);
    U.touch = null;
    finish(x);
    say_(
      x,
      {
        t: `Booked, and the confirmation is in your mail. Thursday now starts at ${h}, and the budget has the real price.`,
      },
      { files: ["Itinerary.md", "Budget.xlsx"] },
    );
    draw();
    toEnd();
    later(400, () => chNext(x));
  });
}
function send() {
  const t = $(".composer textarea"),
    v = t.value.trim(),
    k = box(),
    at = U.atts[k] ?? [];
  if (!v && !at.length) return;
  let x = who();
  const m = {
    me: v || "Have a look at this.",
    quote: at.find((a) => a.quote)?.quote,
    with: at.filter((a) => a.file && !a.img).map((a) => a.file),
    imgs: at.filter((a) => a.img).map((a) => ({ name: a.file, src: a.img })),
    block: at.find((a) => a.block),
  };
  if (!m.imgs.length) delete m.imgs;
  U.drafts[k] = "";
  U.atts[k] = [];
  t.value = "";
  if (!x) {
    x = {
      kind: "session",
      id: "s:" + uid(),
      name: v || "New session",
      by: choice().by,
      what: "",
      line: "Done",
      age: "now",
      msgs: [],
    };
    bag(U.ws).sessions.unshift(x);
    U.picks[x.id] = U.picks[k];
    const s = T();
    s.l[s.at] = it(x.id);
  } else msgs(x);
  grow();
  /* Busy, or no connection: it waits at the foot of the talk, and goes by itself. */
  if (x.what === "work" || window.sysOffline?.()) {
    (x.queue ??= []).push({ ...m, id: "q" + uid() });
    draw();
    toEnd();
  } else chSay(x, m);
  $(".composer textarea")?.focus();
}
function halt() {
  const x = who();
  if (!x) return;
  const m = chFold(x);
  x.what = "";
  x.line = "Stopped";
  say_(x, m ? { step: ["square", "Stopped"] } : { t: "Stopped. Tell me how you want to go on." });
  draw();
  toEnd();
  /* Stop stops: what you queued stays, and the first offers "Send now". */
}
/* The work in hand ends where it is: its header becomes "Worked for", with what it was doing as the last step. */
/* steer: what you send now joins the turn, so its subagents keep going. */
function chFold(x, steer) {
  run(x);
  const m = x.msgs.find((y) => y.work !== undefined && (y.steps?.length || y.fast));
  if (m) x.msgs[x.msgs.indexOf(m)] = { id: m.id, did: `Worked for ${chMin(m.since)}`, steps: [...(m.steps ?? []), [m.icon ?? "sparkles", m.work]], open: m.open, so: m.so };
  stopWork(x);
  U.touch = null;
  if (U.runs[x.id] && !steer) U.runs[x.id].helpers = [];
  return m;
}
/* Lightbox: a picture big, over everything; arrows go through the others of the same message. */
function chLook() {
  let e = $("#chLook");
  const m = U.look && who() && U.place === "chats" ? chFind(U.look.m) : null,
    l = m ? (m.imgs ?? (m.asks ? m.asks.map((a) => a.img) : m.img ? [m.img] : [])) : [];
  const win = $("#win");
  if (!m || !l.length) {
    if (U.look) U.look = null;
    if (e) e.remove();
    if (win?._chInert) win.inert = win._chInert = false;
    return;
  }
  /* Open, it is the only thing Tab reaches. */
  if (win && !win.inert) win.inert = win._chInert = true;
  if (!e) {
    e = document.createElement("div");
    e.id = "chLook";
    document.body.append(e);
  }
  const at = Math.max(0, Math.min(U.look.at, l.length - 1)),
    g = l[at],
    many = l.length > 1 && !m.asks;
  put(
    e,
    `<div class="look" role="dialog" aria-modal="true" aria-label="${esc(g.name)}"><figure><img src="${g.src}" alt="${esc(g.name)}"><figcaption>${esc(g.name)}</figcaption></figure>${btn("chLookX", "x", "Close", 'data-k="x"', 18)}${
      many ? btn("chLookGo", "arrow-left", "Previous", 'data-k="prev" data-to="-1"', 20) + btn("chLookGo", "arrow-right", "Next", 'data-k="next" data-to="1"', 20) : ""
    }</div>`,
  );
}
/* Find in chat: a bar over the talk's corner, the count as "3 of 12", Enter for the next. */
function chFindBar() {
  if (!U.chf) return "";
  const f = U.chf,
    n = f.n ? `${f.at + 1} of ${f.n}` : f.q ? "None" : "";
  return `<div class="chfind" data-k="chfind" role="search">${findBox('data-chf aria-keyshortcuts="Meta+F"', "Find in chat", f.q, {})}<span class="n" aria-live="polite">${n}</span>${btn("chFindGo", "chevron-up", "Previous", 'data-to="-1" ' + (f.n ? "" : "disabled"), 15)}${btn("chFindGo", "chevron-down", "Next", 'data-to="1" ' + (f.n ? "" : "disabled"), 15)}${btn("chFindX", "x", "Close", "", 15)}</div>`;
}
let chHits = [];
function chMark(scroll) {
  const f = U.chf,
    t = $("#view .talk");
  CSS.highlights?.delete("ch-find");
  CSS.highlights?.delete("ch-find-at");
  chHits = [];
  if (!f || !t) return;
  const q = f.q.trim().toLowerCase();
  if (q) {
    const w = document.createTreeWalker($("article", t), NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode()); ) {
      if (n.parentElement.closest(".qacts, .acts, button.sq")) continue;
      if (!n.parentElement.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })) continue;
      const s = n.data.toLowerCase();
      for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        chHits.push(r);
      }
    }
  }
  f.n = chHits.length;
  f.at = f.n ? ((f.at % f.n) + f.n) % f.n : 0;
  if (window.Highlight && f.n) {
    CSS.highlights.set("ch-find", new Highlight(...chHits));
    CSS.highlights.set("ch-find-at", new Highlight(chHits[f.at]));
  }
  const n = $(".chfind .n");
  if (n) n.textContent = f.n ? `${f.at + 1} of ${f.n}` : f.q ? "None" : "";
  $$(".chfind [data-act=chFindGo]").forEach((b) => (b.disabled = !f.n));
  if (scroll && f.n) {
    const a = chHits[f.at].getBoundingClientRect(),
      b = t.getBoundingClientRect(),
      top = ($("#view > .chfind")?.getBoundingClientRect().bottom ?? b.top) + 12;
    /* Never under the bar: what is found goes to the middle of what the bar leaves free. */
    if (a.top < top || a.bottom > b.bottom - 40) {
      t._end = false;
      t.scrollTop += a.top - (top + b.bottom) / 2;
    }
  }
}
/* The bar takes room at the top of the talk (chat.css): what you were reading stays where it was. */
const CH_FIND_ROOM = 44;
function chFindRoom(f) {
  const t = $("#view .talk"),
    y = t?.scrollTop ?? 0;
  f();
  if (t?.isConnected) t.scrollTop = y + (U.chf ? CH_FIND_ROOM : -CH_FIND_ROOM);
}
function chFindOpen() {
  if (U.chf) {
    draw();
  } else
    chFindRoom(() => {
      U.chf = { q: getSelection().toString().trim().slice(0, 60), at: 0, n: 0, k: cur().key };
      draw();
    });
  const i = $(".chfind input");
  i?.focus();
  i?.select();
}
function chFindShut() {
  chFindRoom(() => {
    U.chf = null;
    draw();
  });
  $(".composer textarea")?.focus();
}
Object.assign(ACT, {
  halt,
  retry(q, b) {
    const m = (b && chFind(b.dataset.m)) || (who() && [...msgs(who())].reverse().find((y) => y.fail && !y.done)),
      x = m && chOwner(m);
    if (!m || !x) return;
    m.done = true;
    x.what = "work";
    chRun(x, m.again ?? [["rotate-cw", "Trying again"]], m.then ?? [{ t: "It went through this time." }], m.line ?? "Done");
    later(0, toEnd);
  },
  start(q) {
    ACT.tab();
    draw();
    const t = $(".composer textarea");
    t.value = q;
    send();
  },
  copy() {
    navigator.clipboard?.writeText(msgs(who()).findLast((m) => m.t)?.t ?? "").catch(() => {});
    const b = $(".acts [data-act=copy]");
    b.innerHTML = ic("check", 14);
    setTimeout(() => b.isConnected && (b.innerHTML = ic("copy", 14)), 1200);
  },
  again() {
    const x = who(),
      r = run(x);
    x.msgs.splice(
      x.msgs.findLastIndex((m) => m.t),
      1,
    );
    x.what = "work";
    say_(x, { work: "Thinking" });
    toEnd();
    later(1400, () => {
      if (x.run !== r) return;
      stopWork(x);
      finish(x);
      say_(x, { t: "Same answer, in fewer words: go for the calm one." });
      draw();
      toEnd();
    });
  },
  chStep(q, b) {
    const m = chFind(b.dataset.m);
    if (m) (m.so ??= {})[b.dataset.s] = !m.so[b.dataset.s];
  },
  chBeat(q, b) {
    const m = chFind(b.dataset.m);
    if (m) m.open = !m.open;
  },
  chCopy(q, b) {
    const m = chFind(b.dataset.m);
    if (!m) return;
    const s = m.code ?? m.draft ?? (m.me !== undefined ? m.me : undefined) ?? m.lines?.filter((l) => !/^(-|@@)/.test(l)).map((l) => l.slice(1)).join("\n") ?? "";
    navigator.clipboard?.writeText(s).catch(() => {});
    U.chCopied = m.id;
    later(1400, () => {
      if (U.chCopied === m.id) U.chCopied = null;
      draw();
    });
  },
  /* Allow or deny what it asked to do: the card becomes the line of what happened, the agent goes on from there. */
  chYes(q, b) {
    const m = chFind(b.dataset.m),
      x = m && chOwner(m);
    if (!m || m.done) return;
    m.done = "yes";
    x.what = "work";
    chRun(x, [[m.kind === "mail" ? "send" : "terminal", m.kind === "mail" ? "Sending" : m.cmd.split(" ").slice(0, 3).join(" ")]], [...(m.ran ? [{ step: ["check", m.ran] }] : []), ...(m.then ?? [{ t: "Done." }])], m.line ?? "Done");
    later(0, toEnd);
  },
  chNo(q, b) {
    const m = chFind(b.dataset.m),
      x = m && chOwner(m);
    if (!m || m.done) return;
    m.done = "no";
    say_(x, { t: m.nopeSay ?? "All right, I won't." });
    x.what = "";
    x.line = m.noLine ?? "Waits for you";
    later(0, toEnd);
  },
  chAnswer(q, b) {
    chAnswer(chFind(b.dataset.m), b.dataset.v);
  },
  chFree(q, b) {
    const m = chFind(b.dataset.m);
    if (m?.typed?.trim()) chAnswer(m, m.typed.trim(), true);
  },
  chLook(q, b) {
    U.look = { m: b.dataset.m, at: +b.dataset.i };
    later(0, () => $("#chLook [data-k=x]")?.focus());
  },
  chLookX() {
    const k = U.look?.m;
    U.look = null;
    later(0, () => $(`#view [data-k="${k}"] .pv`)?.focus());
  },
  chLookGo(q, b) {
    U.look.at += +b.dataset.to;
    const m = chFind(U.look.m),
      n = m?.imgs?.length ?? 1;
    U.look.at = (U.look.at + n) % n;
  },
  chFindGo(q, b) {
    if (!U.chf?.n) return;
    U.chf.at += +b.dataset.to;
    later(0, () => chMark(true));
  },
  chFindX: chFindShut,
  chQEdit(q, b) {
    const x = who(),
      i = x.queue.findIndex((y) => y.id === b.dataset.qid);
    if (i < 0) return;
    const [m] = x.queue.splice(i, 1),
      t = $(".composer textarea");
    U.drafts[box()] = t.value = (t.value.trim() ? t.value.trim() + "\n" : "") + m.me;
    if (m.with?.length) m.with.forEach((f) => attach({ file: f }));
    later(0, () => {
      t.focus();
      grow();
    });
  },
  chCopyMe(q, b) {
    ACT.chCopy(q, b);
  },
  /* Edit your last message: it goes back to the composer, with what it had, and what came after it goes. */
  chEdit(q, b) {
    const x = who(),
      i = x ? x.msgs.findIndex((m) => m.id === b.dataset.m) : -1;
    if (i < 0) return;
    const m = x.msgs[i],
      t = $(".composer textarea");
    run(x);
    x.msgs.splice(i);
    x.what = "";
    U.drafts[box()] = t.value = m.me;
    (m.with ?? []).forEach((f) => attach({ file: f }));
    (m.imgs ?? []).forEach((g) => attach({ file: g.name, img: g.src }));
    later(0, () => {
      t.focus();
      t.selectionStart = t.selectionEnd = t.value.length;
      grow();
    });
  },
  chQBack(q, b) {
    const m = chFind(b.dataset.m);
    if (!m?.got?.length || m.done) return;
    m.got.pop();
    m.at = m.got.length;
    later(0, () => $(`#view [data-k="${m.id}"] [data-act=chAnswer]`)?.focus());
  },
  /* Send now: the work in hand ends where it is, and the agent takes this one. */
  chQNow(q, b) {
    const x = who(),
      i = x?.queue?.findIndex((y) => y.id === b.dataset.qid) ?? -1;
    if (i < 0) return;
    const [m] = x.queue.splice(i, 1);
    delete m.id;
    if (x.what === "work") chFold(x, true);
    chSay(x, m);
  },
  chQDrop(q, b) {
    const x = who();
    x.queue = x.queue.filter((y) => y.id !== b.dataset.qid);
  },
});
/* An answer: the card becomes what you said, and the agent goes on. Several questions go one at a time. */
function chAnswer(m, v, typed) {
  const x = m && chOwner(m);
  if (!m || !x || m.done) return;
  if (m.asks) {
    (m.got ??= []).push(v);
    m.typed = "";
    if (m.got.length < m.asks.length) {
      m.at = m.got.length;
      return;
    }
  }
  m.done = true;
  m.open = false;
  if (!m.asks) m.said = v;
  const then = typed ? (m.other ?? m.then?.[v] ?? (Array.isArray(m.then) ? m.then : null)) : Array.isArray(m.then) ? m.then : m.then?.[v];
  chRun(x, [["sparkles", "Going on"]], then ?? [{ t: v === "Not yet" ? "All right, it waits." : "Thanks. I'll take it from here." }], m.line ?? "Everything is ready");
  later(0, toEnd);
}
/* Subagents: each has a talk of its own, drawn on the right with the same pieces as any chat (panel.js helper() calls chKid).
   The parent's words start it; then what it did, and how it is now: working, a question for you, a failure, done or stopped. */
const CH_KIDS = {
  "Quiet direction": { task: "Draw a quiet direction for the layout: fewer lines, more room for the chat, one accent color.", did: [["file-text", "Read layout.css and Sidebar.tsx"], ["palette", "Took the lines out of the sidebar"]], live: [["palette", "Drawing the sidebar at 220 px"], ["camera", "Taking screenshots at three widths"]] },
  "Dense direction": {
    task: "Draw a dense direction: as many rows as fit on a 13 inch screen, nothing cut.",
    did: [["palette", "Drew the sidebar at 200 px"], ["layout-grid", "Fit 14 rows on a 13 inch screen"]],
    say: "At 200 px the longer session names don't fit: they get cut after about 18 letters.",
    ask: ["Cut long names, or let them take two lines?", ["Cut them", "Two lines"]],
    then: "Done. The rows stay the same height, and the whole name shows when you point at it.",
  },
  "Collect references": {
    task: "Collect 10 to 15 sidebars from apps people like, for the three directions.",
    did: [["globe", "Saved 6 sidebars from dribbble.com"], ["globe", "Opened mobbin.com", { out: "GET https://mobbin.com/browse/ios/apps\n401 Unauthorized", bad: true }]],
    fail: "Mobbin wants you to sign in before it shows anything.",
    again: [["log-in", "Signed in with the saved login"], ["image", "Saved 8 sidebars from mobbin.com"]],
    then: "14 sidebars are in References, each with a line on what it does well.",
  },
  "Compare hotels in Alfama": { task: "Compare the hotels in Alfama for the trip: under €180 a night, with breakfast.", did: [["search", "Found 23 hotels in Alfama"], ["ban", "Left out 15 over €180 a night"]], live: [["star", "Reading the reviews of the other 8"], ["map", "Checking how far each is from the tram"]] },
  "Find a table for Friday": {
    task: "Find a table for two on Friday evening, near the hotel. Not touristy.",
    did: [["map", "Looked within 10 minutes on foot"], ["calendar", "Checked who has a table on Friday"]],
    say: "Two places have a table: Taberna da Rua das Flores at 20:30, and O Velho Eurico only at 22:00.",
    ask: ["Book 20:30 at Taberna da Rua das Flores?", ["Book it", "Not yet"]],
    then: "Booked for two at 20:30. The confirmation is in your mail.",
  },
  "Check the train to Sintra": {
    task: "Check the trains to Sintra on Saturday morning.",
    did: [["globe", "Opened cp.pt", { out: "GET https://www.cp.pt/passageiros/en/train-times\nnet::ERR_TIMED_OUT", bad: true }]],
    fail: "The CP site didn't answer, so there are no train times yet.",
    again: [["globe", "Opened cp.pt"], ["train-front", "Read Saturday's trains from Rossio"]],
    then: "The 9:11 from Rossio is in Sintra at 9:50, and one runs every 20 minutes after it.",
  },
  "Convert the budget to euros": { task: "Convert the trip budget to euros.", did: [["table", "Converted 31 lines from dollars"], ["pen-line", "Wrote the euros into Budget.xlsx"]], done: "Converted at €0.92 to the dollar. The trip comes to €2,940." },
  "Draft the launch post": { task: "Draft the launch post for 2.4, from the release notes.", did: [["file-text", "Read the release notes"]], live: [["pen-line", "Writing the first paragraph"], ["image", "Choosing a screenshot"]] },
  "Check last month's numbers": { task: "Check last month's numbers for the launch post.", did: [["table", "Read November's sign-ups"]], live: [["table", "Comparing them with October"]] },
  "Read the newsletters": { task: "Read this week's newsletters and keep only what needs an answer.", did: [["mail", "Found 61 newsletters"]], live: [["mail", "Reading the one from the Lisbon office"]] },
};
function chKidTalk(t, w) {
  const lc = t.n.charAt(0).toLowerCase() + t.n.slice(1),
    k = CH_KIDS[t.n] ?? {
      task: t.n,
      did: [["sparkles", "Read what it was given"]],
      live: [["sparkles", t.n]],
      ask: [`Can I go on with ${lc}?`, ["Yes, go ahead", "Not yet"]],
      fail: "Something went wrong, and it stopped.",
      again: [["rotate-cw", "Tried again"]],
      then: "It went through this time.",
      done: "Done. The result went back to the chat.",
    },
    l = [{ letter: "by", peer: t.of, words: k.task }],
    did = { did: "Worked for 2 minutes", steps: k.did };
  if (w === "work" || w === "gone") {
    const [first, ...live] = k.live ?? [["sparkles", t.n]];
    l.push({ work: first[1], icon: first[0], since: 2, steps: k.did, live });
  } else if (w === "ask") {
    const [q, answers] = k.ask ?? [`Can I go on with ${lc}?`, ["Yes, go ahead", "Not yet"]];
    l.push(did, ...(k.say ? [{ t: k.say }] : []), { ask: q, answers, free: true, then: [{ t: k.then ?? "Thanks, done." }], line: "Done" });
  } else if (w === "stop") {
    l.push({ ...did, open: true }, { fail: k.fail ?? "Something went wrong, and it stopped.", again: k.again ?? [["rotate-cw", "Tried again"]], then: [{ t: k.then ?? "It went through this time." }], line: "Done" });
  } else {
    const say = k.done ?? k.then ?? "Done. The result went back to the chat.";
    l.push(did, { t: say }, { letter: "to", peer: t.of, words: say });
  }
  return l;
}
/* The subagent open on the right, if one is. */
function chKidOn() {
  const t = typeof tools === "function" ? tools().l[tools().at] : null;
  return t?.k === "sub" ? U.chKids?.[t.of + ":" + t.n] : null;
}
function chKid(t, h, w) {
  const k = ((U.chKids ??= {})[t.of + ":" + t.n] ??= { msgs: chKidTalk(t, w), what: w === "work" ? "work" : "" });
  if (h) k.chH = h;
  /* Stopped from its tab or the tray: what it was doing ends where it was. */
  if (w === "gone" && !k.gone) {
    k.gone = true;
    k.run = uid();
    const m = k.msgs.find((y) => y.work !== undefined);
    if (m) k.msgs[k.msgs.indexOf(m)] = { id: m.id, did: `Worked for ${chMin(m.since)}`, steps: [...(m.steps ?? []), [m.icon ?? "sparkles", m.work]] };
    k.msgs = k.msgs.filter((y) => y.work === undefined);
    k.msgs.push({ step: ["square", "Stopped"] });
    k.what = "";
  }
  if (k.what === "work") chTick(k);
  return `<div class="talk"><article>${k.msgs.map((m, i) => msg(m, i, k)).join("")}</article></div>`;
}
/* Keys: Cmd+F finds in the chat; Escape, Enter and the arrows in the find bar, the lightbox and the cards. Runs before events.js. */
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey,
    stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
  if (U.look) {
    if (e.key === "Escape") {
      stop();
      ACT.chLookX();
      return draw();
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      stop();
      ACT.chLookGo(null, { dataset: { to: e.key === "ArrowLeft" ? -1 : 1 } });
      return draw();
    }
    /* Tab goes round the lightbox's own buttons and never leaves it. */
    if (e.key === "Tab") {
      const l = $$("#chLook button");
      if (!l.length) return;
      stop();
      const i = l.indexOf(document.activeElement);
      l[(i < 0 ? 0 : i + (e.shiftKey ? l.length - 1 : 1)) % l.length].focus();
    }
    return;
  }
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && U.place === "chats" && who() && !U.page) {
    stop();
    return chFindOpen();
  }
  const t = e.target;
  if (t.matches?.("[data-chf]")) {
    if (e.key === "Escape") {
      stop();
      return chFindShut();
    }
    if (e.key === "Enter") {
      stop();
      if (!U.chf.n) return;
      U.chf.at += e.shiftKey ? -1 : 1;
      return chMark(true);
    }
    return;
  }
  if (t.matches?.("[data-chfree]") && e.key === "Enter" && !e.isComposing) {
    stop();
    const m = chFind(t.dataset.chfree);
    if (m && t.value.trim()) {
      m.typed = t.value;
      chAnswer(m, t.value.trim(), true);
      draw();
    }
    return;
  }
  /* The answers of a card: the arrows go from one to the next. */
  if (/^Arrow(Left|Right|Up|Down)$/.test(e.key) && t.closest?.(".talk .m.ask > div") && t.matches("button")) {
    const l = [...t.parentElement.querySelectorAll("button")],
      i = l.indexOf(t) + (/Left|Up/.test(e.key) ? -1 : 1);
    stop();
    l[(i + l.length) % l.length].focus();
  }
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.matches?.("[data-chf]") && U.chf) {
    U.chf.q = t.value;
    U.chf.at = 0;
    chMark(true);
  } else if (t.matches?.("[data-chfree]")) {
    const m = chFind(t.dataset.chfree);
    if (m) m.typed = t.value;
    const s = t.nextElementSibling;
    if (s) s.disabled = !t.value.trim();
  }
});
/* A click on the dark around the picture closes it. */
document.addEventListener("click", (e) => {
  if (U.look && e.target.closest?.("#chLook") && !e.target.closest("button, img")) {
    U.look = null;
    draw();
  }
});
/* A chat you open takes the keys: the card that waits for you when you came by the keys, else the composer (no answer is armed,
   nor ringed, by a click on a tab). Not while you type somewhere else. */
let chKeyed = false;
document.addEventListener("keydown", () => (chKeyed = true), true);
document.addEventListener("pointerdown", () => (chKeyed = false), true);
function chFocus() {
  const a = document.activeElement;
  if (U.look || U.pop || U.menu || U.page) return;
  if (a?.matches?.("input, textarea, [contenteditable=true]") && !a.closest(".composer")) return;
  ((chKeyed && $("#view .talk .m.ask > div > button")) || $("#low .composer textarea"))?.focus({ preventScroll: true });
}
/* The center when it holds a chat: the talk and its composer, or a new chat with the composer alone. */
function center(v, low) {
  if (window.sysStart?.(v, low)) return;
  const x = who(),
    k = cur().key;
  if (U.chf && (!x || U.chf.k !== k)) U.chf = null;
  if (x) {
    const fresh = put(v, talk(x) + chFindBar(), k) === "fresh";
    if (x.what === "work") chTick(x);
    compose(low, x);
    /* Once the composer has its height, or the talk loses its place. One that asks opens on its question. */
    if (fresh) {
      const e = $(".talk", v),
        at = x.what === "ask" ? null : U.scroll[k];
      e._end = at == null;
      e.scrollTop = at ?? e.scrollHeight;
      later(0, chFocus);
    }
    chMark();
  } else {
    low.innerHTML = "";
    low._for = null;
    const bots = bag(U.ws).bots.slice(0, 4);
    if (v._k !== k) {
      v.innerHTML = '<div class="start"><h1>What’s next?</h1><div id="starter"></div><div class="folk"></div></div>';
      v._h = null;
      v._k = k;
    }
    put(
      $(".folk", v),
      bots.map((b) => chip(`data-open="${esc(b.id)}"`, `${face(b, 20)}${esc(b.name)}`, { md: true })).join(""),
    );
    compose($("#starter"), null);
  }
  chLook();
}
