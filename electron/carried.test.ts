import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile, mkdir } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MOST_CARRIED } from "../src/lib/carry";
import { CarriedFiles } from "./carried";

let root: string;
let server: Server;
let answer: RequestListener;
let asked: string[];
let copies: CarriedFiles;
const go = () => new AbortController().signal;
const file = (at: string) => ({ envId: "box", path: at, name: path.basename(at) });

/** A machine's `GET /fs`, over some files. */
const serving = (files: Record<string, string | Buffer>): RequestListener => (request, response) => {
  const url = new URL(request.url!, "http://box");
  const at = `${url.searchParams.get("root")}${url.searchParams.get("path")}`;
  asked.push(`${request.method} ${at}`);
  const body = request.headers.authorization === "Bearer key" ? files[at] : undefined;
  if (body === undefined) return response.writeHead(404).end();
  response.writeHead(200, { "content-length": Buffer.byteLength(body) }).end(request.method === "HEAD" ? undefined : body);
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "carried-"));
  asked = [];
  server = createServer((request, response) => answer(request, response));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  copies = new CarriedFiles(path.join(root, "copies"), async (envId) => (envId === "box" ? { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "key" } : null), fetch);
});
afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive: true, force: true });
});

const paths = (ready: Awaited<ReturnType<CarriedFiles["bring"]>>) => ("paths" in ready ? ready.paths : expect.fail(ready.problem));

it("copies them by their own names, also two of one name, in their order", async () => {
  answer = serving({ "/a/report.md": "one", "/b/report.md": "two", "/a/ñandú #1.txt": "three" });
  let last = [0, 0];
  const there = paths(await copies.bring(["/a/report.md", "/b/report.md", "/a/ñandú #1.txt"].map(file), go(), (...now) => (last = now)));
  expect(there.map((one) => path.basename(one))).toEqual(["report.md", "report.md", "ñandú #1.txt"]);
  expect(await Promise.all(there.map((one) => readFile(one, "utf8")))).toEqual(["one", "two", "three"]);
  expect((await stat(there[0]!)).mode & 0o777).toBe(0o600);
  expect(last).toEqual([11, 11]);
});

it("asks for a small one again, and not for a large one", async () => {
  answer = serving({ "/a/small.txt": "one", "/a/large.bin": Buffer.alloc(2_000_000) });
  const first = paths(await copies.bring([file("/a/small.txt"), file("/a/large.bin")], go()));
  asked = [];
  const second = paths(await copies.bring([file("/a/small.txt"), file("/a/large.bin")], go()));
  expect(second[1]).toBe(first[1]);
  expect(asked.toSorted()).toEqual(["GET /a/small.txt", "HEAD /a/large.bin", "HEAD /a/small.txt"]);
});

it("copies nothing that is too large for a drag", async () => {
  answer = (request, response) => {
    asked.push(request.method!);
    response.writeHead(200, { "content-length": MOST_CARRIED + 1 }).end();
  };
  expect(await copies.bring([file("/a/film.mov")], go())).toEqual({ problem: "large" });
  expect(asked).toEqual(["HEAD"]);
});

it("says what kept it, and leaves nothing half copied", async () => {
  answer = serving({});
  expect(await copies.bring([file("/a/gone.md")], go())).toEqual({ problem: "gone" });
  expect(await copies.bring([{ ...file("/a/b.md"), envId: "other" }], go())).toEqual({ problem: "away" });
  // Its link is cut half way.
  answer = (request, response) => {
    response.writeHead(200, { "content-length": 10 });
    if (request.method === "HEAD") return response.end();
    response.write("half");
    setTimeout(() => response.destroy(), 20);
  };
  expect(await copies.bring([file("/a/cut.md")], go())).toEqual({ problem: "away" });
  expect(await readdir(path.join(root, "copies"))).toEqual([]);
  // Something is where the copies go.
  answer = serving({ "/a/b.md": "one" });
  await rm(path.join(root, "copies"), { recursive: true });
  await writeFile(path.join(root, "copies"), "");
  expect(await copies.bring([file("/a/b.md")], go())).toHaveProperty("problem");
});

it("stops when it is not wanted any more", async () => {
  const stop = new AbortController();
  answer = (request, response) => {
    response.writeHead(200, { "content-length": 10 });
    if (request.method === "HEAD") return response.end();
    response.write("half");
    stop.abort();
  };
  expect(await copies.bring([file("/a/b.md")], stop.signal)).toHaveProperty("problem");
  expect(await readdir(path.join(root, "copies"))).toEqual([]);
});

it("saves into a folder by a name that is free there, whatever it takes to find it", async () => {
  answer = serving({ "/a/report.md": "new" });
  const downloads = path.join(root, "downloads");
  await mkdir(downloads);
  await writeFile(path.join(downloads, "report.md"), "old");
  const [saved] = paths(await copies.save([file("/a/report.md")], downloads, (name) => name, go()));
  expect(path.basename(saved!)).toBe("report-2.md");
  expect(await readFile(saved!, "utf8")).toBe("new");
  expect(await readFile(path.join(downloads, "report.md"), "utf8")).toBe("old");
});

it("lets go of the copies of days ago", async () => {
  answer = serving({ "/a/old.md": "one", "/a/new.md": "two" });
  const [old, fresh] = paths(await copies.bring([file("/a/old.md"), file("/a/new.md")], go()));
  const days = new Date(Date.now() - 2 * 86_400_000);
  await utimes(path.dirname(old!), days, days);
  await copies.sweep();
  expect(await stat(old!).catch(() => null)).toBeNull();
  expect(await readFile(fresh!, "utf8")).toBe("two");
});
