import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { linkReader } from "../../electron/links/reader.ts";
import { phoneServer } from "./server.mjs";

const OWNER = { login: "me@example.com", name: "box.tail1.ts.net" };
/** What the page's own fetch sends, as `tailscale serve` hands it on: a GET to its own host says no origin. */
const PAGE = { host: OWNER.name, "tailscale-user-login": OWNER.login, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

let home, server, port, links;

const start = async (reader) => {
  server = phoneServer({ owner: async () => OWNER, machines: {}, releases: home, links: reader });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  port = server.address().port;
};
const stop = () => new Promise((closed) => (server.closeAllConnections(), server.close(closed)));
const get = (path, headers = PAGE, method = "GET") =>
  new Promise((over, fail) => {
    request({ host: "127.0.0.1", port, path, headers, method }, (response) => {
      let body = "";
      response.on("data", (piece) => (body += piece)).on("end", () => over({ status: response.statusCode, body, headers: response.headers }));
    }).on("error", fail).end();
  });
const at = (what, url) => `/__crew/links/${what}?at=${encodeURIComponent(url)}`;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "phone-links-"));
  links = { icon: vi.fn(async () => "data:image/png;base64,AA=="), page: vi.fn(async () => null) };
  await start(links);
});
afterEach(async () => {
  await stop();
  rmSync(home, { recursive: true, force: true });
});

it("answers its page what the reader says", async () => {
  expect(await get(at("icon", "https://site.com"))).toMatchObject({ status: 200, body: '"data:image/png;base64,AA=="', headers: { "cache-control": "no-store", "content-type": "application/json" } });
  expect(links.icon).toHaveBeenCalledWith("https://site.com");
  const url = "https://site.com/a?b=1&c=ñ#d";
  expect(await get(at("page", url))).toMatchObject({ status: 200, body: "null" });
  expect(links.page).toHaveBeenCalledWith(url);
  links.page.mockResolvedValue(undefined);
  expect((await get(at("page", url))).status).toBe(502);
});

it("asks nothing for anyone but its own page", async () => {
  const { "tailscale-user-login": _, ...nobody } = PAGE;
  const { "sec-fetch-site": __, ...unsaid } = PAGE;
  const others = [
    nobody,
    unsaid,
    { ...PAGE, "tailscale-user-login": "you@example.com" },
    { ...PAGE, host: "evil.example" },
    { ...PAGE, origin: "https://evil.example" },
    // An image in a page of another machine of the tailnet, or on another port of this one, one of any site, and a link to it.
    { ...PAGE, "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" },
    { ...PAGE, "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" },
    { ...PAGE, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" },
    { ...PAGE, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" },
  ];
  for (const headers of others) for (const what of ["icon", "page"]) expect((await get(at(what, "https://site.com"), headers)).status, JSON.stringify(headers)).toBe(403);
  expect((await get(at("icon", "https://site.com"), PAGE, "POST")).status).toBe(405);
  await get(at("icon", "https://site.com"), PAGE, "HEAD");
  expect(links.icon).not.toHaveBeenCalled();
  expect(links.page).not.toHaveBeenCalled();
});

it("reaches nothing near with the real reader", async () => {
  await stop();
  const open = vi.fn();
  const near = { "inside.com": "192.168.1.1", "tail.com": "100.100.1.1", "six.com": "fd7a:115c:a1e0::1", "here.com": "127.0.0.1" };
  await start(linkReader({ resolve: async (host) => [near[host]], open }));
  for (const url of [`http://127.0.0.1:${port}/`, "http://localhost/", `https://${OWNER.name}/`, "http://100.100.1.1/", "http://192.168.1.1/", "http://[::1]/", "file:///etc/passwd", ...Object.keys(near).map((host) => `https://${host}/`)])
    for (const what of ["icon", "page"]) expect([200, 502], url).toContain((await get(at(what, url))).status);
  expect(open).not.toHaveBeenCalled();
});
