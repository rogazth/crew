// The compiled pages, each in a folder of its own, and `current`, a link to
// the one the phone gets. A page that is open goes on asking for the pieces of
// its own release after another is published, so the last few are kept.
import { existsSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const KEPT = 4;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};
const TIGHTENS = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest", ".wasm"]);
const zip = promisify(gzip);

/** The names of the releases there are, the oldest first. */
export const releasesIn = (home) => (existsSync(home) ? readdirSync(home).filter((name) => /^\d/.test(name) && statSync(join(home, name)).isDirectory()).sort() : []);

export function currentOf(home) {
  try {
    const name = readlinkSync(join(home, "current"));
    return existsSync(join(home, name, "index.html")) ? name : null;
  } catch {
    return null;
  }
}

/** The phone gets this one from its next page on. In one step: there is always a whole one. */
export function pointTo(home, name) {
  const link = join(home, `.current-${process.pid}`);
  rmSync(link, { force: true });
  symlinkSync(name, link);
  renameSync(link, join(home, "current"));
}

export function dropOld(home) {
  const current = currentOf(home);
  for (const name of releasesIn(home).slice(0, -KEPT)) if (name !== current) rmSync(join(home, name), { recursive: true, force: true });
}

/** Reads what a path asks for. Only a file a release has is ever read: the path itself never reaches the disk. */
export function pagesOf(home) {
  const listed = new Map();
  const zipped = new Map();

  function filesOf(name) {
    if (!listed.has(name)) {
      const root = join(home, name);
      const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
      listed.set(name, new Map(files.map((entry) => [`/${relative(root, join(entry.parentPath, entry.name))}`, join(entry.parentPath, entry.name)])));
    }
    return listed.get(name);
  }

  return async function read(path, { gzip: tight = false } = {}) {
    const current = currentOf(home);
    if (!current) return null;
    const asked = path === "/" ? "/index.html" : path;
    // What is named by its content is the same in any release.
    const lasting = asked.startsWith("/assets/");
    const names = lasting ? [current, ...releasesIn(home).reverse()] : [current];
    const file = names.map((name) => filesOf(name).get(asked)).find((found) => found && existsSync(found));
    if (!file) return null;
    const type = extname(file);
    const headers = { "content-type": TYPES[type] ?? "application/octet-stream", "cache-control": lasting ? "private, max-age=31536000, immutable" : "no-cache" };
    if (!tight || !TIGHTENS.has(type)) return { headers, body: readFileSync(file) };
    if (!zipped.has(file)) {
      for (const old of zipped.keys()) if (!existsSync(old)) zipped.delete(old);
      zipped.set(file, zip(readFileSync(file)));
    }
    return { headers: { ...headers, "content-encoding": "gzip", vary: "accept-encoding" }, body: await zipped.get(file) };
  };
}
