// The heavier tools of a page: its developer tools, in a window of their own; a file of the computer by its path; and the
// sign-ins of another browser, for the sites the person chooses.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ImportedCookie } from "../src/lib/protocol.ts";
import { address, addressIs, bar, goTo, html, keysInPage, launchBrowser, loaded, openPage, over, serveWeb, stripIs, type Web } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
const cookies: string[] = [];

before(async () => {
  web = await serveWeb({
    "/page": html("Page"),
    "/cookies": (request, response) => {
      cookies.push(request.headers.cookie ?? "");
      response.writeHead(200, { "content-type": "text/html" }).end(html("Cookies"));
    },
  });
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const item = (name: string) => crew.window.getByRole("menu").getByRole("menuitem", { name });
const inspected = () =>
  crew.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => contents.getType() === "webview" && contents.isDevToolsOpened()).map((contents) => contents.getURL()));

test("developer tools open in a window of their own, and the same keys and line close them", async () => {
  await openPage(crew, at("/page"));
  await loaded(crew, at("/page"));
  await bar(crew, "More").click();
  await item("Developer tools").click();
  await waitFor(async () => (await inspected()).join() === at("/page"), { message: "they inspect the page" });
  const keys = process.platform === "darwin" ? (["meta", "alt"] as const) : (["control", "shift"] as const);
  await keysInPage(crew, at("/page"), "I", [...keys]);
  await waitFor(async () => (await inspected()).length === 0, { message: "its keys close them" });
  await crew.window.keyboard.press(process.platform === "darwin" ? "Meta+Alt+KeyI" : "Control+Shift+KeyI");
  await waitFor(async () => (await inspected()).length === 1, { message: "and open them" });
  await bar(crew, "More").click();
  await item("Developer tools").click();
  await waitFor(async () => (await inspected()).length === 0, { message: "the menu closes them too" });
});

test("a file is opened by its path, in a session that is not the web's, and one that is not there says so", async () => {
  const dir = path.join(crew.home, "docs");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "report 1.html"), `<title>Report</title><img src="one.svg" onload="document.title='Report with its picture'"><script>fetch("../other.html").then((r) => r.ok && (document.title = "Got out")).catch(() => {})</script>`);
  await writeFile(path.join(dir, "one.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>`);
  await writeFile(path.join(crew.home, "other.html"), "no");
  const report = `file://${dir}/report%201.html`;
  await goTo(crew, "~/docs/report 1.html");
  await stripIs(crew, "[Report with its picture]");
  await addressIs(crew, report);
  const guest = await crew.app.evaluate(({ webContents, session }) => {
    const page = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith("crew-file:"))!;
    return page.session === session.fromPartition("crew-files") && !webContents.getAllWebContents().some((contents) => contents.getURL().startsWith("file:") && contents.getType() === "webview");
  });
  assert.equal(guest, true);
  await writeFile(path.join(dir, "report 1.html"), "<title>Second</title>");
  await stripIs(crew, "[Second]");

  // Back to the web in the same tab, in the web's session.
  await goTo(crew, at("/page"));
  await stripIs(crew, "[Page]");
  await goTo(crew, "/nowhere/at-all.pdf");
  await over(crew).getByText("There is no file at-all.pdf there").waitFor();
  await goTo(crew, `file://${dir}/report%201.html`);
  await stripIs(crew, "[Second]");
  await crew.reload();
  await stripIs(crew, "[Second]");
  await goTo(crew, at("/page"));
  await stripIs(crew, "[Page]");
  assert.equal(await address(crew).inputValue(), at("/page"));
});

test("sign-ins come from another browser for the sites that are chosen, and nothing is read before", async () => {
  await bar(crew, "More").click();
  await item("Clear browsing data").waitFor();
  assert.equal(await item("Import from another browser").count(), 0, "with no other browser there is nothing to offer");
  await crew.window.keyboard.press("Escape");
  const profile = path.join(crew.home, "Library/Application Support/Google/Chrome/Default/Network");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "Cookies"), "");

  // Reading one takes the Mac's keychain, so its answer is made up here, on the window's own way to crewd.
  const cookie = (host: string, value: string): ImportedCookie => ({ host, name: "sid", value, path: "/", secure: false, httpOnly: true, sameSite: "lax", expires: Math.floor(Date.now() / 1000) + 3600 });
  let reads = 0;
  await crew.window.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const { id, method } = typeof message === "string" ? (JSON.parse(message) as { id?: number; method?: string }) : {};
      if (method !== "browser_cookies_read") return server.send(message);
      reads++;
      socket.send(JSON.stringify({ id, ok: true, result: { cookies: [cookie("127.0.0.1", "mine"), cookie("bank.example", "money"), cookie(".www.bank.example", "money")], skipped: 0, google: 0 } }));
    });
  });
  await crew.reload();
  await stripIs(crew, "[Page]");
  await bar(crew, "More").click();
  await item("Import from another browser").click();
  const card = crew.window.getByRole("dialog", { name: "Import from another browser" });
  await card.getByRole("radio", { name: "Chrome" }).waitFor();
  assert.equal(reads, 0);
  await card.getByRole("button", { name: "Choose sites" }).click();
  await card.getByRole("checkbox", { name: "bank.example" }).waitFor();
  assert.equal(await card.getByRole("button", { name: "Copy" }).isDisabled(), true, "none is chosen for them");
  await card.getByRole("checkbox", { name: "127.0.0.1" }).click();
  await card.getByRole("button", { name: "Copy" }).click();
  await card.getByText("Copied the sign-ins of 1 site").waitFor();
  await card.getByRole("button", { name: "Done" }).click();
  const kept = await crew.app.evaluate(async ({ session }) => (await session.fromPartition("persist:crew-browser").cookies.get({ name: "sid" })).map(({ domain }) => domain));
  assert.deepEqual(kept, ["127.0.0.1"]);
  await goTo(crew, at("/cookies"));
  await waitFor(() => cookies.at(-1) === "sid=mine", { message: "the site knows them" });
});
