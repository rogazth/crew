// PROTOTYPE, throwaway. The library: what everyone here made, as things you can recognize.
/* A file's sheet: its first lines, its first cells or its picture, small, with what kind it is on its corner. */
function sheetOf(n) {
  const f = FILES[n],
    ext = /\.([a-z0-9]{1,5})$/i.exec(n)?.[1];
  return `<span class="leaf"><span class="leaf-in" ${f.image ? "data-pic" : ""}>${
    f.image
      ? f.image
      : f.rows
        ? `<span class="cells">${f.rows
            .slice(0, 9)
            .map((r) => `<i>${esc(r[0])}</i><i>${esc(money(r[r.length - 1]))}</i>`)
            .join("")}</span>`
        : `<span class="lines">${f.blocks
            .slice(0, 9)
            .map((b) => `<i data-t="${b.t}">${esc(b.x)}</i>`)
            .join("")}</span>`
  }</span>${ext ? `<span class="leaf-k" style="--c:${kindOf(n)[1]}">${esc(ext)}</span>` : ""}</span>`;
}
/* What it is, and when it last changed. The prototype's files carry no date: the ones it starts with take one by their place, the ones made since are new. */
const LIBKIND = { md: "Document", docx: "Document", pdf: "PDF", xlsx: "Spreadsheet", svg: "Image", png: "Image", jpg: "Image", tsx: "Code", json: "Code", gz: "Archive" },
  LIBAGO = ["2 hours ago", "yesterday", "yesterday", "3 days ago", "last week", "last week", "2 weeks ago", "last month"],
  libAges = Object.keys({ ...CONTENT.files(), ...CONTENT.more() }),
  libWhen = (n) => {
    const i = libAges.indexOf(n);
    return i < 0 ? "just now" : LIBAGO[Math.min(i, LIBAGO.length - 1)];
  },
  libLine = (n) => `${LIBKIND[n.split(".").pop().toLowerCase()] ?? "File"}, ${libWhen(n)}`,
  /* A folder changed when the newest of its files did. */
  dirWhen = (d) => {
    const w = libWhen(kept().find((n) => FILES[n].folder === d));
    return w[0].toUpperCase() + w.slice(1);
  };
const kept = () => (space().name === "Crew" ? Object.keys(FILES) : []);
/* The shelf: folders, then files. Inside a folder, its files. A search looks at every name here. */
const shelfOf = () => {
  if (!kept().length) return pageIn("<h1>Library</h1>", nothing(folder16(24), "No files yet"));
  const q = (U.libq ?? "").trim().toLowerCase(),
    l = kept().filter((n) => (!U.lib || FILES[n].folder === U.lib) && (!q || n.toLowerCase().includes(q))),
    g = U.lib ? [] : folders().filter((f) => !q || f.toLowerCase().includes(q)),
    shot = (n) => {
      const by = fileBy(FILES[n]),
        on = U.libOpen && (wide() >= 1080 || U.over) && tools().l[tools().at]?.n === n;
      return `<button data-file="${esc(n)}" ${n.length > 22 ? `title="${esc(n)}"` : ""} ${on ? 'aria-current="true"' : ""}><span class="card cover">${sheetOf(n)}</span><span class="cap"><b>${esc(bare(n))}</b><small>${esc(libLine(n))}</small>${by ? byFace(by, 18, "By") : ""}</span></button>`;
    };
  /* The title names the folder, or the library; its row ends with the search. */
  return pageIn(
    `<h1>${esc(U.lib || "Library")}</h1>`,
    (g.length
      ? sec(
          "Folders",
          [
            `<div class="dirs">${g
              .map((f) => `<button class="card" data-lib="${esc(f)}" data-k="d:${esc(f)}" ${f.length > 22 ? `title="${esc(f)}"` : ""}>${folder16(26)}<span class="t"><b>${esc(f)}</b><small>${dirWhen(f)}</small></span></button>`)
              .join("")}</div>`,
          ],
          { bare: true },
        )
      : "") +
      (l.length
        ? sec(U.lib ? "" : "Files", [`<div class="shots">${l.map(shot).join("")}</div>`], { bare: true })
        : g.length
          ? ""
          : nothing(ic("search", 24), "No files match", press("clearLib", "Clear search"))),
    { back: U.lib ? wayBack() : "", lead: U.lib ? folder16(24) : "", right: findBox("data-libq", U.lib ? `Search ${U.lib}` : "Search files", U.libq ?? "") },
  );
};
/* A folder opens with its whole inside, not what the search found. */
document.addEventListener("click", (e) => e.target.closest?.("[data-lib]") && (U.libq = ""), true);
document.addEventListener("input", (e) => {
  if (!e.target.matches?.("[data-libq]")) return;
  U.libq = e.target.value;
  draw();
});
/* In the search, Escape empties it first, then leaves it. */
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || !e.target.matches?.("[data-libq]")) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.target.value) {
      e.target.value = U.libq = "";
      draw();
    } else e.target.blur();
  },
  true,
);
Object.assign(ACT, {
  clearLib() {
    U.libq = "";
    later(0, () => $("[data-libq]")?.focus());
  },
});
const folders = () => [
  ...new Set(
    Object.values(FILES)
      .map((f) => f.folder)
      .filter(Boolean),
  ),
];
