// What answers the phone, behind `tailscale serve`: the compiled page, and its
// sockets to the crewds of this machine.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { refusal } from "./gate.mjs";
import { currentOf, pagesOf } from "./releases.mjs";
import { carry, refuse } from "./socket.mjs";

const SOCKETS = "/__crew/ws/";
const LINKS = /^\/__crew\/links\/(icon|page)$/;
const PACE = "/__crew/pace";
/** What pace.ts sends. A spare field would be a place for a name or a route, so anything else is refused. */
const KINDS = new Set(["chat", "list", "scroll", "pass", "drawer"]);
const TOP = new Set(["idle", "ios", "release", "moves"]);
const MOVE = new Set(["kind", "ms", "frames", "mid", "p95", "worst", "at", "writing"]);
const RELEASE = /^\d{8}-\d{6}$/;
const MAX_BODY = 32 * 1024;
/** The log is kept to this. Past it, the older half goes. */
const MAX_LOG = 2 * 1024 * 1024;

const finite = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e7;

/** The batch, or null. Only the known fields, and only finite numbers. */
export function readPace(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some((key) => !TOP.has(key))) return null;
  if (!Array.isArray(body.moves) || body.moves.length > 80) return null;
  const moves = [];
  for (const one of body.moves) {
    if (!one || typeof one !== "object" || Array.isArray(one)) return null;
    if (Object.keys(one).some((key) => !MOVE.has(key))) return null;
    if (!KINDS.has(one.kind)) return null;
    if (!Number.isInteger(one.frames) || one.frames < 2 || one.frames > 100_000) return null;
    if (!finite(one.ms) || !finite(one.mid) || !finite(one.p95) || !finite(one.worst)) return null;
    if (one.writing !== 0 && one.writing !== 1) return null;
    // A page from before it was sent is still open somewhere.
    if ("at" in one && !finite(one.at)) return null;
    moves.push({ kind: one.kind, ms: one.ms, frames: one.frames, mid: one.mid, p95: one.p95, worst: one.worst, ...("at" in one ? { at: one.at } : {}), writing: one.writing });
  }
  const kept = { moves };
  if ("idle" in body) {
    if (!finite(body.idle) || body.idle <= 0 || body.idle > 1000) return null;
    kept.idle = body.idle;
  }
  if ("ios" in body) {
    if (!Array.isArray(body.ios) || body.ios.length < 1 || body.ios.length > 3 || body.ios.some((part) => !Number.isInteger(part) || part < 0 || part > 999)) return null;
    kept.ios = body.ios;
  }
  if ("release" in body) {
    if (typeof body.release !== "string" || !RELEASE.test(body.release)) return null;
    kept.release = body.release;
  }
  if (moves.length === 0 && kept.idle === undefined) return null;
  return kept;
}

/**
 * One line, with the time. `max`: the file is cut back to its newer half once it is past this, so a test can use a small one.
 * Writes of one file happen one after another.
 */
const tails = new Map();
export function writePace(file, batch, { max = MAX_LOG, now = new Date() } = {}) {
  const line = JSON.stringify({ at: now.toISOString(), ...batch }) + "\n";
  const run = (tails.get(file) ?? Promise.resolve()).then(() => append(file, line, max), () => append(file, line, max));
  tails.set(file, run.then(() => {}, () => {}));
  return run;
}

function append(file, line, max) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, line);
  if (statSync(file).size <= max) return;
  const text = readFileSync(file);
  const mid = Math.floor(text.length / 2);
  const cut = text.lastIndexOf(0x0a, mid);
  writeFileSync(file, text.subarray(cut < 0 ? mid : cut + 1));
}

/** As the app's own window has it (electron/main.ts), but for what only Electron serves. */
const policy = (host) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.google.com https://*.gstatic.com",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    // Safari before 16 does not take a socket to the page's own host for 'self'.
    `connect-src 'self' wss://${host} ws://${host}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

/**
 * `owner`: answers `{ login, name }`, whose this is. `machines`: by the name in the address, `{ name, where }`; the
 * page takes `installed` for its own and the rest as other machines. `releases`: the folder of the compiled pages.
 * `links`: what asks the web for the links that are drawn (electron/links/reader.ts). `published`: what asks GitHub for
 * the versions there are (src/lib/releases.ts). `pace`: where a page's frame batches are appended (src/shell/phone/pace.ts).
 */
export function phoneServer({ owner, machines, releases, links, published, pace, log = () => {} }) {
  const pages = pagesOf(releases);
  const others = JSON.stringify(Object.entries(machines).flatMap(([id, { name }]) => (id === "installed" ? [] : [{ id, name }])));
  const said = new Set();
  // Once each: a page that is refused tries again and again.
  const note = (why, headers) => {
    const line = `refused: ${{ host: "a name that is not this machine's", origin: "a page of another site", login: headers["tailscale-user-login"] ? "someone else on the tailnet" : "no Tailscale identity" }[why]}`;
    if (!said.has(line)) log(line);
    said.add(line);
  };
  const check = async (request, how) => {
    const who = await owner().catch(() => null);
    if (!who) return "owner";
    const why = refusal(request.headers, who, how);
    if (why) note(why, request.headers);
    return why;
  };

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });

  async function acceptPace(request, end) {
    const type = (request.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
    if (type !== "application/json") return end(415);
    const claimed = Number(request.headers["content-length"]);
    if (Number.isFinite(claimed) && claimed > MAX_BODY) return end(413);
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY) return end(413);
      chunks.push(chunk);
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return end(400);
    }
    const kept = readPace(body);
    if (!kept) return end(400);
    await writePace(pace, kept);
    return end(204);
  }

  async function answer(request, response) {
    const end = (status, headers = {}, body = "") => {
      response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
      response.end(request.method === "HEAD" ? "" : body);
    };
    const why = await check(request);
    if (why) return end(why === "owner" ? 503 : 403);
    const { pathname, searchParams } = new URL(request.url, "http://x");
    if (request.method === "POST") return pathname === PACE && pace ? acceptPace(request, end) : end(pathname === PACE ? 404 : 405);
    if (request.method !== "GET" && request.method !== "HEAD") return end(405);
    if (pathname === "/__crew/machines") return end(200, { "content-type": "application/json" }, others);
    // An open page asks whether it is still the one.
    if (pathname === "/__crew/release") return end(200, { "content-type": "application/json" }, JSON.stringify({ name: currentOf(releases) }));
    // Asked by About. What it answers is public, and the same for whoever asks.
    if (pathname === "/__crew/releases") return published ? end(200, { "content-type": "application/json" }, JSON.stringify(await published())) : end(404);
    const [, what] = LINKS.exec(pathname) ?? [];
    if (what) {
      // Only the page itself: one of another machine of the tailnet, or on another port of this one, could use it to ask the web from here.
      if (request.headers["sec-fetch-site"] !== "same-origin") return end(403);
      const said = request.method === "GET" ? await links[what](searchParams.get("at") ?? "") : undefined;
      return said === undefined ? end(502) : end(200, { "content-type": "application/json" }, JSON.stringify(said));
    }
    const page = await pages(pathname, { gzip: /\bgzip\b/.test(request.headers["accept-encoding"] ?? "") });
    if (!page) return end(404);
    end(200, { ...page.headers, "content-security-policy": policy(request.headers.host) }, page.body);
  }

  server.on("upgrade", (request, socket, early) => {
    socket.on("error", () => socket.destroy());
    void check(request, { socket: true }).then((why) => {
      if (why) return refuse(socket, why === "owner" ? 503 : 403);
      const id = request.url.startsWith(SOCKETS) ? request.url.slice(SOCKETS.length) : "";
      if (!Object.hasOwn(machines, id)) return refuse(socket, 404);
      return carry(request, socket, early, machines[id].where);
    });
  });
  return server;
}
