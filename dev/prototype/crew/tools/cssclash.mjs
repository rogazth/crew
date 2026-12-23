// Lists classes styled bare (a selector that starts with the class, not scoped under a surface element) in more than one CSS file.
// A bare rule in one surface restyles that class everywhere: .fold in sidebar.css broke the kit's folders in round 2.
// Usage: node tools/cssclash.mjs   (exit 1 if any)
import { readFileSync, readdirSync } from "node:fs";
const files = ["kit", "app", "surfaces"].flatMap(d => readdirSync(d).filter(f => f.endsWith(".css")).map(f => `${d}/${f}`));
// Split a selector list at its top-level commas only: a list inside :is()/:not() belongs to one selector.
const top = (l) => { const out = [""]; let d = 0; for (const ch of l) { d += ch === "(" ? 1 : ch === ")" ? -1 : 0; if (ch === "," && !d) out.push(""); else out[out.length - 1] += ch; } return out; };
const seen = {};
for (const f of files) {
  const css = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of css.matchAll(/([^{}]+)\{/g)) {
    for (let sel of top(m[1])) {
      sel = sel.trim();
      if (sel.startsWith("@")) continue;
      const c = sel.match(/^\.([\w-]+)(?=$|[\s>+~:])/); // first compound is the bare class alone
      if (c) (seen[c[1]] ??= new Set()).add(f);
    }
  }
}
const bad = Object.entries(seen).filter(([, s]) => s.size > 1);
for (const [c, s] of bad) console.log(`.${c}: ${[...s].join(", ")}`);
console.log(bad.length ? `${bad.length} classes styled bare in more than one file` : "no bare class shared across files");
process.exit(bad.length ? 1 : 0);
