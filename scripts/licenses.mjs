// Writes target/licenses.txt: the licenses of what Crew ships, each with the text
// of its license files. The npm packages (the non-dev entries of package-lock.json),
// the crates built into crewd and crew, the Rust standard library, Electron and the
// pictures that are not ours. A text many share is printed once.
// electron-builder copies it into the bundle (package.json › extraResources) and
// Settings › About › Licenses opens it. Run by app:build and release-publish.
// Chromium's own list ships beside it as LICENSES.chromium.html: electron-builder
// leaves it in on Linux and takes it out on a Mac, where package.json puts it back.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Development packages that leave code of their own in what they build. */
const BUILT_IN = new Set(["node_modules/tailwindcss", "node_modules/vite"]);

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "target", "licenses.txt");
const LICENSE_FILE = /^((un)?licen[cs]e|copying|copyright|notice)([.-]|$)/i;
/** Where crewd and crew run: the Mac app carries the Linux ones for remote machines. */
const TARGETS = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu"];

/** What the MIT license asks to keep, for a package that names it and ships no file. */
const mit = (holders) => `MIT License

Copyright (c) ${holders}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

function licenseName(manifest) {
  const { license, licenses } = manifest;
  if (typeof license === "string") return license;
  if (license && typeof license.type === "string") return license.type;
  if (Array.isArray(licenses)) return licenses.map((entry) => entry.type ?? String(entry)).join(" OR ");
  return "UNKNOWN";
}

/** The texts of the license files of a package, those of code it carries inside included when `deep`. */
async function licenseTexts(dir, deep = false) {
  const files = (await readdir(dir, { recursive: deep }).catch(() => [])).filter((name) => LICENSE_FILE.test(path.basename(name)));
  const texts = await Promise.all(files.sort().map((name) => readFile(path.join(dir, name), "utf8").catch(() => "")));
  return texts.map((text) => text.trim()).filter(Boolean);
}

/** A package with its texts, or the license it names written out if it ships none. */
function entry(name, version, license, texts, holders) {
  const named = texts.length || !/\bMIT\b/.test(license) ? texts : [mit(holders || `the authors of ${name}`)];
  return { name, version, license, texts: named };
}

async function npmPackages() {
  const lock = JSON.parse(await readFile(path.join(ROOT, "package-lock.json"), "utf8"));
  const found = [];
  for (const [key, meta] of Object.entries(lock.packages ?? {})) {
    if (!key || (meta.dev && !BUILT_IN.has(key)) || meta.link) continue;
    const dir = path.join(ROOT, key);
    if (!existsSync(path.join(dir, "package.json"))) continue;
    const manifest = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
    const author = typeof manifest.author === "string" ? manifest.author : manifest.author?.name;
    found.push(entry(manifest.name ?? key.replace(/^.*node_modules\//, ""), manifest.version ?? "", licenseName(manifest), await licenseTexts(dir), author));
  }
  return found;
}

/** The crates crewd and crew are built from on every target, without what only tests use. */
async function crates() {
  const found = new Map();
  for (const target of TARGETS) {
    const args = ["metadata", "--locked", "--format-version", "1", "--filter-platform", target];
    const { packages, resolve } = JSON.parse(execFileSync("cargo", args, { cwd: ROOT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] }));
    const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
    const reached = new Set(packages.filter((one) => !one.source && ["crewd", "crew-cli"].includes(one.name)).map((one) => one.id));
    if (reached.size !== 2) throw new Error("licenses: crewd or crew-cli is not in the cargo workspace");
    for (const id of reached) for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((kind) => kind.kind !== "dev")) reached.add(dep.pkg);
    for (const one of packages) if (one.source && reached.has(one.id)) found.set(one.id, one);
  }
  return Promise.all(
    [...found.values()].map(async (one) => entry(one.name, one.version, one.license ?? "UNKNOWN", await licenseTexts(path.dirname(one.manifest_path), true), one.authors.join(", "))),
  );
}

/** The standard library is inside every Rust binary: its notices come with the toolchain. */
async function rustLibrary() {
  const sysroot = execFileSync("rustc", ["--print", "sysroot"], { cwd: ROOT, encoding: "utf8" }).trim();
  const docs = path.join(sysroot, "share", "doc", "rust");
  const plain = (html) => html.replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
  const [own, ...inside] = (await readFile(path.join(docs, "COPYRIGHT-library.html"), "utf8")).split("<h3>");
  const texts = await Promise.all(["MIT", "Apache-2.0", "Unicode-3.0", "LLVM-exception"].map((name) => readFile(path.join(docs, "licenses", `${name}.txt`), "utf8")));
  const notices = plain(own.slice(own.indexOf('<h2 id="in-tree-files"'))).replace(/^[ \t]+/gm, "").replace(/\n{2,}/g, "\n");
  if (!inside.length || !notices) throw new Error("licenses: the notices of the Rust standard library are not as expected");
  return [
    entry("Rust standard library", "", "MIT OR Apache-2.0", [notices, ...texts.map((text) => text.trim())]),
    ...inside.map((html) => {
      const [, name, version] = plain(html.slice(0, html.indexOf("</h3>"))).match(/([\w-]+?)-(\d.*)$/);
      const license = plain(html.match(/<b>License:<\/b>(.*?)<\/p>/s)?.[1] ?? "UNKNOWN");
      const holders = plain(html.match(/<b>Authors:<\/b>(.*?)<\/p>/s)?.[1] ?? "");
      return entry(name, version, license, [...html.matchAll(/<pre>(.*?)<\/pre>/gs)].map((match) => plain(match[1])).filter(Boolean), holders);
    }),
  ];
}

const electron = path.join(ROOT, "node_modules", "electron");
const [npm, rust, library, electronTexts, symbols] = await Promise.all([
  npmPackages(),
  crates(),
  rustLibrary(),
  licenseTexts(electron),
  readFile(path.join(ROOT, "src", "assets", "file-icons", "LICENSE.symbols"), "utf8"),
]);
const { version: electronVersion } = JSON.parse(await readFile(path.join(electron, "package.json"), "utf8"));
const sections = [
  ["The app and its pictures", [entry("Electron", electronVersion, "MIT", electronTexts), entry("Symbols (file icons)", "", "MIT", [symbols.trim()])]],
  ["npm packages", npm],
  ["Rust crates", rust],
  ["The Rust standard library and what it is built with", library],
];

const rule = "=".repeat(72);
const printed = new Map();
/** Each text the first time it comes up; after that, whose it was. */
function written({ name, version, license, texts }) {
  const title = `${name} ${version}`.trim();
  const body = [...new Set(texts)].map((text) => {
    const key = text.replace(/\s+/g, " ");
    if (printed.has(key)) return `(The same text as ${printed.get(key)}, above: "${key.slice(0, 60).trim()}...")`;
    printed.set(key, title);
    return text;
  });
  return `${rule}\n${title}\nLicense: ${license}\n${rule}\n\n${body.join("\n\n") || "(No license file ships with this package.)"}\n`;
}

const body = sections.map(([title, entries]) => {
  entries.sort((a, b) => (title === "npm packages" || title === "Rust crates" ? a.name.localeCompare(b.name) || a.version.localeCompare(b.version) : 0));
  return `\n${title.toUpperCase()}\n\n${entries.map(written).join("\n")}`;
});
const header = "Crew is MIT licensed. It includes the open source software below.\nThe licenses of Chromium, which Electron is built on, are in LICENSES.chromium.html.\n";
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, header + body.join("\n"));
const bare = sections.flatMap(([, entries]) => entries).filter((one) => !one.texts.length);
console.log(`licenses: ${npm.length} npm packages, ${rust.length} crates -> ${path.relative(ROOT, OUT)}${bare.length ? ` (no text for ${bare.map((one) => one.name).join(", ")})` : ""}`);
