// Screenshots of the lab, several at once, and any page error.
// node dev/design/tools/shot.mjs <folder> "name|/path#hash|width|height|js to run before" ...
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const [dir, ...jobs] = process.argv.slice(2);
const base = process.env.BASE ?? "http://127.0.0.1:1450";
mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ ignoreDefaultArgs: ["--disable-dev-shm-usage"], args: ["--font-render-hinting=none", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const queue = [...jobs];
let bad = 0;
await Promise.all(Array.from({ length: Math.min(5, jobs.length) }, async () => {
  while (queue.length) {
    const [name, url, w, h, act] = queue.shift().split("|");
    const p = await b.newPage({ viewport: { width: +w || 1440, height: +h || 900 }, deviceScaleFactor: +(process.env.SCALE ?? 1) });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && !/404/.test(m.text()) && errors.push(m.text().slice(0, 300)));
    try {
      await p.goto(base + url, { waitUntil: "load", timeout: 20000 });
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(+(process.env.WAIT ?? 700));
      if (act) { await p.evaluate(act); await p.waitForTimeout(500); }
      await p.screenshot({ path: `${dir}/${name}.png`, timeout: 20000, fullPage: process.env.FULL === "1" });
    } catch (e) { errors.push(e.message.split("\n")[0]); }
    if (errors.length) { bad++; console.log(name, "ERRORS", [...new Set(errors)].slice(0, 4)); } else console.log(name, "ok");
    await p.close();
  }
}));
await b.close();
process.exit(bad ? 1 : 0);
