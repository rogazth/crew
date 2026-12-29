import { beforeEach, describe, expect, it } from "vitest";
import { LocalNetwork, Places, type Going, type Reach } from "./local-network";

const dns: Record<string, string[]> = { "shop.com": ["93.184.216.34"], "cdn.net": ["1.1.1.1"], "127.0.0.1.nip.io": ["127.0.0.1"], "nas.shop.com": ["192.168.1.9"], "app.test": ["127.0.0.1"] };
let moved: Record<string, string[]>;
let time: number;
let asked: Reach[];
let answer: { allow: boolean; kept: boolean } | null;
let network: LocalNetwork;
let id = 0;
/** A tab of a workspace that is on the machine called devbox. */
const DEVBOX = 8;
const machineAt = (host: string) => (host === "100.65.1.1" ? "devbox" : (/^(devbox|falcon)\.localhost$/.exec(host)?.[1] ?? null));

beforeEach(() => {
  moved = {};
  time = 0;
  asked = [];
  answer = { allow: false, kept: true };
  network = new LocalNetwork({
    places: new Places(async (host) => moved[host] ?? dns[host] ?? [], (host) => host === "100.65.1.1", () => time),
    pageUrl: ({ webContentsId }) => (webContentsId === undefined ? null : "https://shop.com/cart"),
    // As the relay does: plain HTTP to `localhost` says whose it is, and nothing else does.
    machineOf: ({ url, webContentsId }) => (webContentsId === DEVBOX && new URL(url).host === "localhost:5000" && url.startsWith("http:") ? "devbox" : machineAt(new URL(url).hostname)),
    machineAt,
    allows: async (_, reach) => (asked.push(reach), answer),
  });
});

const from = (initiatorOrigin: string | undefined, url: string, more: Partial<Going> = {}) => Promise.resolve(network.may({ id: ++id, url, resourceType: "xhr", webContentsId: 7, initiatorOrigin, ...more }));
const shop = "https://shop.com";

describe("a page from the web", () => {
  it("is asked about, for this computer, a machine and the network", async () => {
    answer = { allow: true, kept: true };
    for (const url of ["http://localhost:3000/", "ws://127.0.0.1:9000/", "http://devbox.localhost/", "http://192.168.1.1/"]) expect(await from(shop, url)).toBe(true);
    expect(asked).toEqual([
      { origin: shop, kind: "local-apps", machine: null },
      { origin: shop, kind: "local-apps", machine: null },
      { origin: shop, kind: "machine-apps", machine: "devbox" },
      { origin: shop, kind: "local-network", machine: null },
    ]);
  });

  it("does not get there by another name", async () => {
    expect(await from(shop, "http://127.0.0.1.nip.io:3000/")).toBe(false);
    expect(await from(shop, "http://nas.shop.com/")).toBe(false);
    expect(asked.map(({ kind }) => kind)).toEqual(["local-apps", "local-network"]);
  });

  it("nor by moving its own name under it", async () => {
    await from(undefined, "https://shop.com/", { resourceType: "mainFrame" });
    await Promise.resolve();
    moved["shop.com"] = ["127.0.0.1"];
    time = 60_000;
    expect(await from(shop, "https://shop.com/admin")).toBe(false);
  });

  it("nor from a frame with no origin, or a request with none", async () => {
    const page = { url: "https://shop.com/", parent: null };
    expect(await from("null", "http://localhost/", { frame: { url: "about:srcdoc", parent: page } })).toBe(false);
    expect(await from(undefined, "http://localhost/", { frame: null })).toBe(false);
    expect(asked.map(({ origin }) => origin)).toEqual([shop, shop]);
  });

  it("goes anywhere else, and the person goes where they want, with no question", async () => {
    expect(await from(shop, "https://cdn.net/x.js")).toBe(true);
    expect(await from(shop, "data:text/plain,hi")).toBe(true);
    expect(await from(shop, "http://localhost:3000/callback?code=1", { resourceType: "mainFrame" })).toBe(true);
    expect(asked).toEqual([]);
  });

  it("asks once for many, and not again after a no until it goes", async () => {
    answer = { allow: false, kept: false };
    const all = await Promise.all([1, 2, 3].map((n) => from(shop, `http://localhost:${3000 + n}/`)));
    expect(all).toEqual([false, false, false]);
    expect(await from(shop, "http://localhost/")).toBe(false);
    expect(asked).toHaveLength(1);
    network.forget(7);
    await from(shop, "http://localhost/");
    expect(asked).toHaveLength(2);
  });

  it("is asked about again when nobody answered", async () => {
    answer = null;
    expect(await from(shop, "http://localhost/")).toBe(false);
    await from(shop, "http://localhost/");
    expect(asked).toHaveLength(2);
  });
});

it("lets this computer's own pages reach what they want", async () => {
  for (const page of ["http://localhost:3000", "http://app.localhost:5173", "http://127.0.0.1:1", "http://app.test"]) {
    expect([page, await from(page, "http://localhost:8080/api")]).toEqual([page, true]);
    expect([page, await from(page, "http://192.168.1.1/")]).toEqual([page, true]);
  }
  expect(asked).toEqual([]);
});

describe("a page of another machine", () => {
  const pages = ["http://devbox.localhost:5173", "http://100.65.1.1:5173"];
  it("reaches that machine, by whatever name", async () => {
    for (const page of pages) for (const url of ["ws://devbox.localhost:5173/", "http://devbox.localhost:8080/api", "http://localhost:5000/api", "http://100.65.1.1/", "https://cdn.net/x.js"]) expect([page, url, await from(page, url, { webContentsId: DEVBOX })]).toEqual([page, url, true]);
    expect(asked).toEqual([]);
  });

  it("is asked about for this computer, the network and the other machines, as one from the web", async () => {
    for (const origin of pages) {
      asked = [];
      for (const url of ["ws://localhost:5000/", "ws://127.0.0.1:9000/", "https://localhost:5000/", "http://127.0.0.1.nip.io/", "http://192.168.1.1/", "http://100.70.1.1/", "http://falcon.localhost/"]) expect([url, await from(origin, url, { webContentsId: DEVBOX })]).toEqual([url, false]);
      const own = { origin, kind: "local-apps", machine: null };
      const home = { origin, kind: "local-network", machine: null };
      expect(asked).toEqual([own, own, own, own, home, home, { origin, kind: "machine-apps", machine: "falcon" }]);
    }
  });

  it("does not send main there either", async () => {
    const page = "http://devbox.localhost:5173/";
    expect(await network.isWithin("http://devbox.localhost:5173/x.png", page)).toBe(true);
    expect(await network.isWithin("https://cdn.net/x.png", page)).toBe(true);
    for (const url of ["http://localhost:1/x.png", "http://192.168.1.1/x.png", "http://falcon.localhost/x.png"]) expect(await network.isWithin(url, page)).toBe(false);
    const ours = { webContentsId: undefined, id: 902 };
    network.expect("http://devbox.localhost/x");
    expect(await from(undefined, "http://devbox.localhost/x", ours)).toBe(true);
    expect(await from(undefined, "http://devbox.localhost/y", ours)).toBe(true);
    expect(await from(undefined, "http://localhost:1/x", ours)).toBe(false);
  });
});

it("asks for a page of the network that reaches this computer, not for one that stays in it", async () => {
  expect(await from("http://192.168.1.5", "http://192.168.1.9/")).toBe(true);
  expect(await from("http://192.168.1.5", "http://localhost/")).toBe(false);
  expect(asked).toEqual([{ origin: "http://192.168.1.5", kind: "local-apps", machine: null }]);
});

it("does not send main to a nearer place than a page is in", async () => {
  expect(await network.isWithin("http://localhost:1/x.png", "https://shop.com/")).toBe(false);
  expect(await network.isWithin("http://localhost:1/x.png", "http://localhost:3000/")).toBe(true);
  expect(await network.isWithin("https://cdn.net/x.png", "https://shop.com/")).toBe(true);
  const ours = { webContentsId: undefined };
  for (const url of ["https://cdn.net/x.png", "http://localhost:1/x"]) network.expect(url);
  expect(await from(undefined, "https://cdn.net/x.png", { ...ours, id: 900 })).toBe(true);
  expect(await from(undefined, "http://localhost:1/x", { ...ours, id: 900 })).toBe(false);
  expect(await from(undefined, "http://localhost:1/x", { ...ours, id: 901 })).toBe(true);
});

describe("a request that says nobody's name", () => {
  const near = ["http://127.0.0.1:9000/", "ws://127.0.0.1:9000/", "http://localhost:3000/", "http://127.0.0.1.nip.io/", "http://192.168.1.1/", "http://100.100.4.4/", "http://169.254.169.254/latest", "http://devbox.localhost/"];

  it("goes to the web and no nearer, as one of a worker made from `data:`", async () => {
    for (const initiatorOrigin of ["null", "", undefined]) {
      for (const url of near) expect([initiatorOrigin, url, await from(initiatorOrigin, url, { webContentsId: undefined })]).toEqual([initiatorOrigin, url, false]);
      expect(await from(initiatorOrigin, "https://cdn.net/x.js", { webContentsId: undefined })).toBe(true);
    }
    // Sent on from the web, under the same id.
    expect(await from(undefined, "https://cdn.net/x.js", { webContentsId: undefined, id: 910 })).toBe(true);
    expect(await from(undefined, "http://localhost:3000/", { webContentsId: undefined, id: 910 })).toBe(false);
    expect(asked).toEqual([]);
  });

  it("is main's own only when main said so, once and while it asks", async () => {
    const icon = "http://localhost:3000/icon.png";
    const over = network.expect(icon);
    expect(await from("null", icon, { webContentsId: undefined })).toBe(false);
    expect(await from(undefined, icon, { webContentsId: undefined })).toBe(true);
    expect(await from(undefined, icon, { webContentsId: undefined })).toBe(false);
    over();
    network.expect(icon)();
    expect(await from(undefined, icon, { webContentsId: undefined })).toBe(false);
  });
});
