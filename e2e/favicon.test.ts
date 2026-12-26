// A page's tab shows its site's icon, whatever way the page was come to and however its server sends it. Chromium says a page's icons only when they are
// not the ones of the page before, and one that could not be had may be there later.
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { after, before, test } from "node:test";
import { bar, goTo, html, launchBrowser, loaded, loadedPages, openPage, prepare, serveWeb, stripOf, tabNamed, type Web } from "./browser.ts";
import type { Workspace } from "../src/lib/types.ts";
import { addRemote, remoteRequest, waitFor, type Crew } from "./harness.ts";

const drawn = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${color}"/></svg>`;
const send = (type: string | null, body: string | Buffer, status = 200) => (_: IncomingMessage, response: ServerResponse) => void response.writeHead(status, type ? { "content-type": type } : {}).end(body);
const svg = (color: string) => send("image/svg+xml", drawn(color));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
/** A page and what its head says of its icons. */
const page = (title: string, ...icons: string[]) => html(title).replace("<title>", `${icons.map((icon) => (icon.startsWith("<") ? icon : `<link rel="icon" href='${icon}'>`)).join("")}<title>`);

let crew: Crew;
/** What two sites share, as a CDN does. */
let shared: Web;
let one: Web;
let other: Web;
let broken = true;

before(async () => {
  shared = await serveWeb({ "/icon.svg": svg("purple") });
  const common = `${shared.origin}/icon.svg`;
  one = await serveWeb({
    "/favicon.ico": svg("orange"),
    "/red.svg": svg("red"),
    "/dark.svg": svg("black"),
    "/shared": page("shared", common),
    "/red": page("red", "/red.svg"),
    "/usual": page("usual"),
    "/themed": page("themed", `<link rel="icon" href="/red.svg" media="(prefers-color-scheme: light)">`, `<link rel="icon" href="/dark.svg" media="(prefers-color-scheme: dark)">`),
    "/written": page("written", `data:image/svg+xml,${encodeURIComponent(drawn("green"))}`),
    "/long": page("long", `data:image/svg+xml;base64,${Buffer.from(`${drawn("teal")}<!--${"x".repeat(5000)}-->`).toString("base64")}`),
    "/bytes": page("bytes", "/bytes.ico"),
    "/bytes.ico": send("application/octet-stream", PNG),
    "/text": page("text", "/text.ico"),
    "/text.ico": send("text/plain", PNG),
    "/untyped": page("untyped", "/untyped.ico"),
    "/untyped.ico": send(null, PNG),
    "/big": page("big", "/big.png"),
    "/big.png": send("image/png", Buffer.concat([PNG, Buffer.alloc(300_000)])),
    // In the order of their names, which is how they are said.
    "/second": page("second", "/a-page.png", "/red.svg"),
    "/a-page.png": send("image/png", html("Not found")),
    "/gone": page("gone", "/gone.png"),
    "/gone.png": send("text/html", "", 404),
    "/none": page("none", "data:,"),
  });
  other = await serveWeb({
    "/blue.svg": svg("blue"),
    "/shared": page("also shared", common),
    "/blue": page("blue", "/blue.svg"),
    "/sends-on": (_, response) => void response.writeHead(302, { location: `${one.origin}/red` }).end(),
    "/later": page("later", "/later.svg"),
    "/later.svg": (request, response) => (broken ? send(null, "", 503) : svg("lime"))(request, response),
  });
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await Promise.all([shared, one, other].map((web) => web?.close()));
});

/** By its whole name. */
const tab = (name: string) => tabNamed(crew, new RegExp(`^${name}$`));
/** The colour of the icon a tab shows, `png`, or none while it has the globe. */
const iconOf = (name: string) =>
  tab(name).evaluate((node) => {
    const src = node.querySelector<HTMLImageElement>("[data-site-icon]")?.src;
    if (!src) return "none";
    const said = src.slice(src.indexOf(",") + 1);
    if (src.startsWith("data:image/png")) return "png";
    return /fill="(\w+)"/.exec(src.includes(";base64,") ? atob(said) : decodeURIComponent(said))?.[1] ?? src;
  });
async function shows(name: string, icon: string, when = "") {
  let seen = "";
  await waitFor(async () => (seen = await iconOf(name).catch(() => "no tab")) === icon, { message: `${name} shows ${icon} ${when}`, timeout: 6000 }).catch((error: Error) => {
    throw new Error(`${error.message}; it shows ${seen}`);
  });
}
const go = async (web: Web, path: string) => {
  await goTo(crew, web.origin + path);
  await loaded(crew, web.origin + path);
};

test("it is there on the first load, and still after a reload, another page and another site", async () => {
  await openPage(crew, `${one.origin}/red`);
  await shows("red", "red");
  await bar(crew, "Reload").click();
  await shows("red", "red", "after a reload");
  await go(one, "/usual");
  await shows("usual", "orange", "though no page says it");
  await go(other, "/blue");
  await shows("blue", "blue");
  await bar(crew, "Back").click();
  await shows("usual", "orange", "on the way back");
  await goTo(crew, `${other.origin}/sends-on`);
  await shows("red", "red", "when another site sent it there");
});

test("two sites with the same icon both show it, there and back", async () => {
  await go(one, "/shared");
  await shows("shared", "purple");
  await go(other, "/shared");
  await shows("also shared", "purple", "on the second site");
  await bar(crew, "Reload").click();
  await loaded(crew, `${other.origin}/shared`);
  await shows("also shared", "purple", "after a reload");
  await bar(crew, "Back").click();
  await shows("shared", "purple", "on the way back");
});

test("it is known by what is in it, and one that cannot be had gives way to the next", async () => {
  for (const [path, icon] of [["bytes", "png"], ["text", "png"], ["untyped", "png"], ["big", "png"], ["second", "red"], ["gone", "orange"], ["written", "green"], ["long", "teal"], ["themed", "red"]] as const) {
    await go(one, `/${path}`);
    await shows(path, icon);
  }
  // Playwright holds pages to the light, whatever the app is in.
  await crew.app.evaluate(async ({ webContents }) => {
    const { debugger: cdp } = webContents.getAllWebContents().find((contents) => contents.getType() === "webview")!;
    cdp.attach();
    await cdp.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  });
  await bar(crew, "Reload").click();
  await shows("themed", "black", "in the dark");
});

test("a page that says it has none has none", async () => {
  await go(one, "/none");
  await waitFor(async () => (await iconOf("none")) === "none", { message: "the globe" });
  await crew.window.waitForTimeout(500);
  assert.equal(await iconOf("none"), "none");
});

test("one that could not be had is asked for again when the page loads again", async () => {
  await go(other, "/later");
  await waitFor(() => other.asked.includes("/later.svg"), { message: "it was asked for" });
  await shows("later", "none");
  broken = false;
  await bar(crew, "Reload").click();
  await shows("later", "lime");
});

test("the tabs that come back have theirs, loaded or not", async () => {
  await go(one, "/long");
  await shows("long", "teal");
  for (const [web, path] of [[other, "/shared"], [one, "/red"]] as const) {
    await openPage(crew, web.origin + path);
    await loaded(crew, web.origin + path);
  }
  await shows("red", "red");
  crew = await prepare(await crew.restart());
  await stripOf(crew).getByRole("tab").first().waitFor();
  for (const [name, icon] of [["long", "teal"], ["also shared", "purple"], ["red", "red"]] as const) await shows(name, icon, "after the window opened again");
  await loaded(crew, `${one.origin}/red`);
  assert.equal(await loadedPages(crew), 1, "only the one on screen is loaded");
  await tab("also shared").click();
  await loaded(crew, `${other.origin}/shared`);
  await shows("also shared", "purple", "once it is loaded");
});

test("a tab kept by a version before, with one icon or none, has it", async () => {
  await crew.window.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem("crew:pages")!) as { version: number; state: Record<string, { title: string; icon?: string; icons?: string[] }> };
    kept.version = 1;
    for (const page of Object.values(kept.state)) {
      if (page.title === "red") page.icon = page.icons![0]!;
      delete page.icons;
    }
    localStorage.setItem("crew:pages", JSON.stringify(kept));
  });
  await crew.reload();
  await shows("red", "red", "from the one it had");
  await tab("also shared").click();
  await shows("also shared", "purple", "once its page says it");
});

test("a page on another machine's localhost has it from there, though the page calls it plain localhost", async () => {
  const dev = await serveWeb({ "/icon.svg": svg("navy"), "/dev": (_, response) => send("text/html", page("dev", `http://localhost:${dev.port}/icon.svg`))(_, response) });
  const remote = await addRemote(crew, "devbox");
  try {
    await remoteRequest<Workspace>(remote, "workspace_create", { name: "web", path: await crew.makeRepo("web") });
    await crew.reload();
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "app", exact: true }).click();
    await crew.window.getByRole("menuitemradio", { name: "web" }).or(crew.window.getByRole("menuitem", { name: "web" })).first().click();
    await openPage(crew, `localhost:${dev.port}/dev`);
    await shows("dev", "navy");
    const kept = await crew.window.evaluate(() => localStorage.getItem("crew:pages")!);
    assert.match(kept, new RegExp(`http://devbox\\.localhost:${dev.port}/icon\\.svg`));
  } finally {
    await remote.stop();
    await dev.close();
  }
});
