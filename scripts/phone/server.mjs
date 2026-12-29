// What answers the phone, behind `tailscale serve`: the compiled page, and its
// sockets to the crewds of this machine.
import { createServer } from "node:http";
import { refusal } from "./gate.mjs";
import { currentOf, pagesOf } from "./releases.mjs";
import { carry, refuse } from "./socket.mjs";

const SOCKETS = "/__crew/ws/";
const LINKS = /^\/__crew\/links\/(icon|page)$/;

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
 * the versions there are (src/lib/releases.ts).
 */
export function phoneServer({ owner, machines, releases, links, published, log = () => {} }) {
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

  async function answer(request, response) {
    const end = (status, headers = {}, body = "") => {
      response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
      response.end(request.method === "HEAD" ? "" : body);
    };
    const why = await check(request);
    if (why) return end(why === "owner" ? 503 : 403);
    if (request.method !== "GET" && request.method !== "HEAD") return end(405);
    const { pathname, searchParams } = new URL(request.url, "http://x");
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
