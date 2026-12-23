// Finds handlers that silently replace each other: an Object.assign onto a table (ACT, POPS...) that overwrites
// an existing function key with another function from a different file. Exit 1 if any.
import { launch } from "./browser.mjs";
const b = await launch(); const p = await b.newPage(); const hits = [];
p.on("console", (m) => m.text().startsWith("CLASH ") && hits.push(m.text().slice(6)));
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.addInitScript(() => {
  const at = () => (new Error().stack.split("\n")[3] || "").replace(/.*\/(\w+\/\w+\.js):(\d+).*/, "$1:$2");
  const where = new WeakMap(), oa = Object.assign;
  Object.assign = function (t, ...srcs) {
    if (t && typeof t === "object") { const f = at(), m = where.get(t) ?? {}; where.set(t, m);
      for (const s of srcs) if (s) for (const k of Object.keys(s))
        if (typeof s[k] === "function" && typeof t[k] === "function" && t[k] !== s[k] && m[k] && m[k].split(":")[0] !== f.split(":")[0]) console.log(`CLASH ${k}  ${m[k]}  replaced by  ${f}`);
      for (const s of srcs) if (s) for (const k of Object.keys(s)) if (typeof s[k] === "function") m[k] = f; }
    return oa.call(this, t, ...srcs);
  };
});
await p.goto(new URL("../index.html", import.meta.url).href); await p.waitForTimeout(600); await b.close();
for (const h of hits) console.log(h);
console.log(hits.length ? `${hits.length} handlers replaced across files` : "no handlers replaced across files");
process.exit(hits.length ? 1 : 0);
