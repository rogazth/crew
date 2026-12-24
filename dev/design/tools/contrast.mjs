// Real contrast of every text of a style against the worst pixel painted behind it.
// node dev/design/tools/contrast.mjs "direcciones/sala?view=chat&theme=dark" ...   Lists what is under 4.5.
import { chromium } from "playwright-core";
const base = process.env.BASE ?? "http://127.0.0.1:1450";
const b = await chromium.launch({ ignoreDefaultArgs: ["--disable-dev-shm-usage"], args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const queue = process.argv.slice(2);
let bad = 0;
await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
  while (queue.length) {
    const at = queue.shift();
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await p.goto(`${base}/#/${at}&porque=no`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(900);
    const items = await p.evaluate(() => {
      const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
      const out = []; const root = document.querySelector(".cw-window");
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) { const n = walk.currentNode, e = n.parentElement; if (!n.textContent.trim() || e.closest(".cw-site, :disabled, s")) continue; const r = document.createRange(); r.selectNodeContents(n); const q = r.getBoundingClientRect(); if (q.width < 2 || q.height < 2) continue; if (!root.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)) || !e.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2))) continue; out.push({ t: n.textContent.trim().slice(0, 28), c: rgba(getComputedStyle(e).color), size: parseFloat(getComputedStyle(e).fontSize), box: [q.x, q.y, q.width, q.height] }); }
      for (const e of root.querySelectorAll("textarea,input")) if (!e.value && e.placeholder) { const q = e.getBoundingClientRect(); out.push({ t: "placeholder " + e.placeholder.slice(0, 16), c: rgba(getComputedStyle(e, "::placeholder").color), size: 14, box: [q.x + 12, q.y + 8, 100, 16] }); }
      const s = document.createElement("style"); s.textContent = ".cw *,.cw *::placeholder{color:transparent !important;transition:none !important} .cw svg,.cw img{visibility:hidden}"; document.head.append(s);
      return out;
    });
    await p.waitForTimeout(200);
    const png = (await p.screenshot()).toString("base64");
    const res = await p.evaluate(async ({ png, items }) => {
      const i = new Image(); i.src = "data:image/png;base64," + png; await i.decode();
      const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height }).getContext("2d", { willReadFrequently: true }); c.drawImage(i, 0, 0);
      const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); const L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      return items.map((t) => { const [x, y, w, h] = t.box.map(Math.round); const d = c.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data; const all = []; for (let k = 0; k < d.length; k += 4) { const bg = [d[k], d[k + 1], d[k + 2]], a = t.c[3] / 255; const l1 = L(...bg.map((v, j) => t.c[j] * a + v * (1 - a))), l2 = L(...bg); all.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)); } all.sort((m, n) => m - n); return { t: t.t, size: t.size, r: all[Math.floor(all.length * 0.02)] }; });
    }, { png, items });
    const low = res.filter((r) => r.r < (r.size >= 24 ? 3 : 4.5)).sort((a, b) => a.r - b.r);
    bad += low.length;
    console.log(at, `min ${Math.min(...res.map((r) => r.r)).toFixed(2)}`, `${res.length} texts`, low.slice(0, 8).map((r) => `${r.t} ${r.r.toFixed(2)}`).join(" | "));
    await p.close();
  }
}));
await b.close();
process.exit(bad ? 1 : 0);
