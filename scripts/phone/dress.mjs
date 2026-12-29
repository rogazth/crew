// What makes a compiled page the phone's: something to keep on the home screen, and a word that says which one it is.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = fileURLToPath(new URL("../../dev/phone", import.meta.url));

export function dress(folder, name) {
  for (const file of ["manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask-512.png"]) copyFileSync(join(KIT, file), join(folder, file));
  const page = join(folder, "index.html");
  const html = readFileSync(page, "utf8");
  const viewport = /<meta name="viewport"[^>]*>/;
  if (!viewport.test(html)) throw new Error("index.html has no viewport to change");
  const head = `${readFileSync(join(KIT, "head.html"), "utf8").trim()}\n    <meta name="crew-release" content="${name}" />`;
  // Named by the release, it is kept by the phone as the rest of its code is.
  const last = `assets/last-${name}.js`;
  copyFileSync(join(KIT, "last.js"), join(folder, last));
  const root = '<div id="root"></div>';
  if (!html.includes(root)) throw new Error("index.html has no root to put the last list after");
  writeFileSync(page, html.replace(viewport, () => head).replace(root, () => `${root}\n    <script src="/${last}"></script>`));
}
