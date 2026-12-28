import type { RequestListener } from "node:http";
import { gzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import { get, Refused, type Asked } from "./get";
import { serve } from "./web.testing";

const ASKED: Asked = { accept: "text/html", most: 1000, within: 3000 };
let close = async (): Promise<unknown> => undefined;
afterEach(() => close());

async function web(answer: RequestListener) {
  const served = await serve(answer);
  close = served.close;
  return { ...served, get: (url: string, asked: Partial<Asked> = {}) => get(url, { ...ASKED, ...asked }, served.reach) };
}
const leadsTo = (...path: string[]): RequestListener => (request, response) => {
  const to = path[Number(request.url!.slice(1)) || 0];
  if (to) response.writeHead(302, { location: to, "set-cookie": "who=me" }).end();
  else response.end("here");
};

test("it says nothing of whose it is: no cookie, not even one it was given, and not where it comes from", async () => {
  const { get, asked } = await web(leadsTo("http://site.com/1", "http://other.com/2"));
  expect(String((await get("http://site.com/0")).body)).toBe("here");
  expect(asked.map(({ url }) => url)).toEqual(["site.com/0", "site.com/1", "other.com/2"]);
  for (const { headers } of asked) expect(Object.keys(headers).sort()).toEqual(["accept", "accept-encoding", "connection", "host", "user-agent"]);
});

test.each(["http://inside.com/", "http://tailnet.com/", "http://half.com/", "http://nowhere.com/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest", "http://localhost/", "http://box.local/", "http://box.tail1234.ts.net/"])(
  "%s is not asked, as it is written or where another leads",
  async (address) => {
    const { get, opened } = await web(leadsTo(address));
    await expect(get(address)).rejects.toThrow(Refused);
    expect(opened).toEqual([]);
    await expect(get("http://site.com/0")).rejects.toThrow(Refused);
    expect(opened).toEqual(["93.184.215.14"]);
  },
);

test.each(["ftp://site.com/", "file:///etc/passwd", "data:text/html,hi", "javascript:1", "http://site.com:8080/", "http://me:word@site.com/", "http://me@site.com/", `http://site.com/${"a".repeat(5000)}`, "site.com", ""])("%s is no address to ask", async (address) => {
  const { get, opened } = await web((_, response) => void response.end());
  await expect(get(address)).rejects.toThrow(Refused);
  expect(opened).toEqual([]);
});

test("it connects to the address that was looked at, and the name is asked once for each place", async () => {
  const { reach, opened } = await web(leadsTo("http://other.com/9"));
  const resolve = vi.fn(reach.resolve);
  await get("http://site.com/0", ASKED, { ...reach, resolve });
  expect(resolve.mock.calls).toEqual([["site.com"], ["other.com"]]);
  expect(opened).toEqual(["93.184.215.14", "93.184.215.15"]);
});

test("a name that is at home the second time is not asked again", async () => {
  const { reach, opened } = await web(leadsTo("http://site.com/9"));
  const resolve = vi.fn().mockResolvedValueOnce(["93.184.215.14"]).mockResolvedValue(["127.0.0.1"]);
  await expect(get("http://site.com/0", ASKED, { ...reach, resolve })).rejects.toThrow("not public");
  expect(opened).toEqual(["93.184.215.14"]);
});

test("it follows five and no more", async () => {
  const { get, asked } = await web((_, response) => void response.writeHead(301, { location: "/again" }).end());
  await expect(get("http://site.com/")).rejects.toThrow("leads nowhere");
  expect(asked).toHaveLength(6);
});

test("too much is refused, or cut where that will do, also when it comes packed small", async () => {
  const { get } = await web((request, response) => {
    if (request.url === "/packed") response.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(20_000_000)));
    else response.end("a".repeat(1001));
  });
  for (const path of ["plain", "packed"]) {
    await expect(get(`http://site.com/${path}`)).rejects.toThrow("too big");
    expect((await get(`http://site.com/${path}`, { cut: true })).body).toHaveLength(1000);
  }
  expect((await get("http://site.com/plain", { most: 1001 })).body).toHaveLength(1001);
});

test("one that takes too long is left, before it answers and as it does", async () => {
  const { get: ask, reach } = await web((request, response) => {
    if (request.url === "/drops") {
      const drop = setInterval(() => response.write("a"), 20);
      response.on("close", () => clearInterval(drop));
    }
  });
  for (const path of ["silent", "drops"]) await expect(ask(`http://site.com/${path}`, { within: 200 })).rejects.toThrow();
  // Nor does a name that nobody says where it is.
  await expect(get("http://site.com/", { ...ASKED, within: 200 }, { ...reach, resolve: () => new Promise(() => {}) })).rejects.toThrow("too long");
});
