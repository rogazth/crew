import type { RequestListener } from "node:http";
import { afterEach, expect, test } from "vitest";
import { linkReader } from "./reader";
import { serve } from "./web.testing";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const DRAWN = `data:image/png;base64,${PNG.toString("base64")}`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;

let close = async (): Promise<unknown> => undefined;
afterEach(() => close());

async function web(answer: RequestListener) {
  const served = await serve(answer);
  close = served.close;
  return { ...served, ...linkReader(served.reach), urls: () => served.asked.map(({ url }) => url) };
}
const page = (image: string) => `<title>Notes</title><meta property="og:image" content="${image}">`;

test("a site's icon is asked by its origin, and nothing else of the link goes out", async () => {
  const { icon, urls } = await web((_, response) => void response.end(PNG));
  expect(await icon("http://site.com/secret/path?token=1#there")).toBe(DRAWN);
  expect(urls()).toEqual(["site.com/favicon.ico"]);
});

test("one that has none is null, and one nobody could be asked about is not known", async () => {
  const says = new Map<string, [number, string]>([["site.com", [404, ""]], ["other.com", [503, ""]]]);
  const { icon } = await web(({ headers }, response) => void response.writeHead(...(says.get(headers.host!)!.slice(0, 1) as [number])).end());
  expect(await icon("http://site.com")).toBeNull();
  for (const site of ["http://other.com", "http://inside.com", "http://gone.com", "http://localhost"]) expect(await icon(site), site).toBeUndefined();
  expect(await icon("not one")).toBeNull();
});

test("what it is counts, and not what its server says: a drawing with code in it is no icon and no picture", async () => {
  const { icon, page: read } = await web(({ url }, response) => {
    if (url === "/") response.writeHead(200, { "content-type": "text/html" }).end(page("/picture.png"));
    else response.writeHead(200, { "content-type": "image/png" }).end(SVG);
  });
  expect(await icon("http://site.com")).toBeNull();
  expect(await read("http://site.com/")).toEqual({ title: "Notes", description: "", image: null });
});

test("a page's picture is had as the page was", async () => {
  const { page: read, urls } = await web(({ url }, response) => {
    if (url === "/picture") response.end(PNG);
    else if (url === "/moved") response.writeHead(302, { location: "http://127.0.0.1/admin" }).end();
    else response.writeHead(200, { "content-type": "text/html" }).end(page(decodeURIComponent(url!.slice(1))));
  });
  const imageAt = async (at: string) => (await read(`http://site.com/${encodeURIComponent(at)}`))?.image;
  expect(await imageAt("http://other.com/picture")).toBe(DRAWN);
  const before = urls().length;
  for (const at of ["http://192.168.1.1/a.png", "http://inside.com/a.png", "file:///etc/passwd", "data:image/svg+xml,<svg/>", "http://site.com/moved"]) expect(await imageAt(at), at).toBeNull();
  expect(urls().slice(before).filter((url) => !url.startsWith("site.com/"))).toEqual([]);
});

test("what is no page has no card", async () => {
  const { page: read } = await web(({ url }, response) => void response.writeHead(url === "/busy" ? 503 : url === "/gone" ? 404 : 200, { "content-type": url === "/file" ? "application/pdf" : "text/html" }).end("<title>Notes</title>"));
  expect(await read("http://site.com/file")).toBeNull();
  expect(await read("http://site.com/gone")).toBeNull();
  expect(await read("http://site.com/busy")).toBeUndefined();
  expect(await read("http://localhost/")).toBeUndefined();
});
