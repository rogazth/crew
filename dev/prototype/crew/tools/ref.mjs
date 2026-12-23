// Captures an affectUI screen: page, its preview alone and the measured boxes of the preview. node tools/ref.mjs slug [slug...]
import { writeFileSync } from "node:fs";
import { launch } from "./browser.mjs";
const b = await launch();
for (const slug of process.argv.slice(2)) {
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1.5 });
  try {
    const r = await p.goto("https://www.affectui.com/screens/" + slug, { waitUntil: "domcontentloaded", timeout: 45000 });
    await p.waitForTimeout(4000);
    await p.getByRole("button", { name: "Decline" }).click({ timeout: 2000 }).catch(() => {});
    await p.waitForTimeout(500);
    const n = slug.replace(/\W/g, "-");
    await p.screenshot({ path: `refs/affect/${n}.png` });
    const frames = await p.evaluate(() => [...document.querySelectorAll("iframe")].map(f => { const r = f.getBoundingClientRect(); return [f.src, r.x, r.y, r.width, r.height].join(" "); }));
    console.log(slug, r.status(), await p.title(), frames);
  } catch (e) { console.log(slug, "ERR", e.message.split("\n")[0]); }
  await p.close();
}
await b.close();
