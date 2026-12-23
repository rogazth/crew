// Lists top-level names declared in more than one script (they share one global scope). Exit 1 if any.
import fs from "node:fs";
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const files = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((f) => !/assets|icons/.test(f));
const seen = {};
for (const f of files) {
  const src = fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
  for (const m of src.matchAll(/^(?:async\s+)?(?:function\*?\s+([A-Za-z_$][\w$]*)|(?:const|let|var|class)\s+([A-Za-z_$][\w$]*))/gm)) {
    const n = m[1] || m[2]; (seen[n] ??= []).push(f);
  }
}
const dup = Object.entries(seen).filter(([, l]) => l.length > 1);
// A let/const clash throws on load; catch it by booting the page.
const { launch } = await import("./browser.mjs"); const br = await launch(); const pg = await br.newPage(); const errs = [];
pg.on("pageerror", (e) => errs.push(e.message)); await pg.goto(new URL("../index.html", import.meta.url).href); await pg.waitForTimeout(500); await br.close();
for (const e of errs) console.log("boot error:", e);
for (const [n, l] of dup) console.log(n.padEnd(20), l.join("  "));
console.log(dup.length ? `${dup.length} duplicated top-level names` : "no duplicated top-level names");
process.exit(dup.length || errs.length ? 1 : 0);
