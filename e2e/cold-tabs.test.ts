// Which pages stay loaded: all that were gone to, however long unseen, until the system runs out of memory. Then one goes at a time, never one with
// something typed in it. One that went comes back where it was, and its tab never stops saying what it is.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { address, bar, html, inPage, keysInPage, launchBrowser, loaded, loadedPages, openPage, prepare, serveWeb, stripIs, stripOf, tabNamed, type Web } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

let web: Web;
const ICON = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
/** A second of a quiet tone. */
const SOUND = (() => {
  const wave = Buffer.alloc(44 + 8000, 128);
  wave.write("RIFF\0\0\0\0WAVEfmt ", 0, "latin1");
  wave.writeUInt32LE(8036, 4);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(8000, 28);
  wave.writeUInt16LE(1, 32);
  wave.writeUInt16LE(8, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(8000, 40);
  for (let i = 0; i < 8000; i++) wave[44 + i] = 128 + 20 * Math.sin(i / 6);
  return wave.toString("base64");
})();
const long = (title: string) => `<link rel="icon" href="/icon.png">${html(title, `<input id="t"><div style="height:4000px"></div>`)}`;

before(async () => {
  web = await serveWeb({
    "/icon.png": (_, response) => void response.writeHead(200, { "content-type": "image/png" }).end(ICON),
    "/one": long("One"),
    "/two": long("Two"),
    "/three": long("Three"),
    "/plays": (_, response) => void response.writeHead(200, { "content-type": "text/html" }).end(html("Plays", `<audio id="a" loop src="data:audio/wav;base64,${SOUND}"></audio>`)),
    // It fills its own field, with no person behind it.
    "/fills": html("Fills", `<input id="t"><script>onload = () => { t.focus(); document.execCommand("insertText", false, "x"); }</script>`),
  });
});
after(() => web?.close());

const at = (path: string) => web.origin + path;
const urls = (crew: Crew) =>
  crew.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => contents.getType() === "webview").map((contents) => new URL(contents.getURL()).pathname).sort());
const icon = (crew: Crew, name: string) => tabNamed(crew, name).locator("img").count();

/** The window reads its clock that much later, and looks at memory every few milliseconds, which main says is `level`. */
async function memory(crew: Crew, level: string, later: number) {
  await crew.app.evaluate(({ ipcMain }, level) => {
    ipcMain.removeHandler("browser:memory-pressure");
    ipcMain.handle("browser:memory-pressure", () => level);
  }, level);
  await crew.window.evaluate((later) => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + later;
  }, later);
}
/** The window looks at memory every 30 seconds: here, each time it is told to. */
const hurry = (crew: Crew) =>
  crew.window.addInitScript(() => {
    const every = window.setInterval.bind(window);
    window.setInterval = ((run: () => void, ms: number, ...rest: []) => {
      if (ms !== 30_000) return every(run, ms, ...rest);
      (window as unknown as { look: () => void }).look = run;
      return 0;
    }) as typeof window.setInterval;
  });
const look = async (crew: Crew) => {
  await crew.window.evaluate(() => (window as unknown as { look: () => void }).look());
  await crew.window.waitForTimeout(150);
};

test("a tab keeps its name and its icon over a restart, and its page comes back where it was", async (t) => {
  let crew = await launchBrowser();
  t.after(() => crew.close());
  await openPage(crew, at("/one"));
  await stripIs(crew, "[One]");
  await address(crew).fill(at("/two"));
  await address(crew).press("Enter");
  await stripIs(crew, "[Two]");
  await loaded(crew, at("/two"));
  await inPage(crew, at("/two"), "scrollTo(0, 1200); 1");
  await openPage(crew, at("/three"));
  await stripIs(crew, "Two [Three]");
  await waitFor(async () => (await icon(crew, "Two")) === 1, { message: "the tab has its icon" });
  // Its way back is written two seconds after it was last gone to.
  await waitFor(async () => {
    const id = await stripOf(crew).locator("[data-tab^='browser:']").first().getAttribute("data-tab");
    return crew.request("browser_page_get", { pageId: id });
  }, { message: "its way back is saved" });

  crew = await prepare(await crew.restart());
  await stripIs(crew, "Two [Three]");
  await waitFor(async () => (await icon(crew, "Two")) === 1, { message: "and has it before its page is loaded" });
  await loaded(crew, at("/three"));
  assert.deepEqual(await urls(crew), ["/three"], "only the page on screen is loaded");
  // Whatever its tab says while its page comes, it is still its name.
  await tabNamed(crew, "Two").evaluate((tab) => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    new MutationObserver(() => said.push((tab as HTMLElement).title)).observe(tab, { attributes: true, subtree: true, childList: true, characterData: true });
  });
  await tabNamed(crew, "Two").click();
  await loaded(crew, at("/two"));
  await waitFor(async () => (await inPage(crew, at("/two"), "scrollY")) === 1200, { message: "it is where it was read" });
  assert.deepEqual(await crew.window.evaluate(() => [...new Set((window as unknown as { said: string[] }).said)]), ["Two"]);
  await bar(crew, "Back").click();
  await stripIs(crew, "[One] Three");
});

test("pages out of sight stay, and only when memory runs out does the one unseen the longest go, but for one with something typed and one that plays", async (t) => {
  const crew = await launchBrowser();
  t.after(() => crew.close());
  await hurry(crew);
  await crew.reload();
  for (const path of ["/one", "/two", "/plays", "/fills", "/three"]) {
    await openPage(crew, at(path));
    await loaded(crew, at(path));
  }
  await inPage(crew, at("/plays"), "a.play().then(() => 1)");
  await tabNamed(crew, "One").click();
  await inPage(crew, at("/one"), "t.focus(); 1");
  await keysInPage(crew, at("/one"), "h");
  await crew.window.waitForTimeout(100);
  await tabNamed(crew, "Three").click();

  await memory(crew, "moderate", 24 * 3600_000);
  await look(crew);
  assert.equal(await loadedPages(crew), 5, "a day out of sight takes nothing away");
  await memory(crew, "critical", 0);
  await look(crew);
  await waitFor(async () => (await loadedPages(crew)) === 4, { message: "one goes" });
  assert.deepEqual(await urls(crew), ["/fills", "/one", "/plays", "/three"]);
  await look(crew);
  await waitFor(async () => (await loadedPages(crew)) === 3, { message: "then the next" });
  for (let i = 0; i < 3; i++) await look(crew);
  assert.deepEqual(await urls(crew), ["/one", "/plays", "/three"], "what the person typed in, what plays and what is on screen stay");
  // Gone to, it is back.
  await tabNamed(crew, "Two").click();
  await loaded(crew, at("/two"));
});

test("after the window went down as it opened, its page waits to be asked for", async (t) => {
  let crew = await launchBrowser();
  t.after(() => crew.close());
  await openPage(crew, at("/one"));
  await stripIs(crew, "[One]");
  crew = await crew.restart();
  await waitFor(async () => (await loadedPages(crew)) === 1, { message: "after a quit it comes back" });
  process.kill(crew.app.process().pid!, "SIGTRAP");
  web.asked.length = 0;
  crew = await prepare(await crew.restart());
  await crew.window.getByRole("button", { name: "Open it again" }).waitFor();
  assert.equal(await loadedPages(crew), 0);
  assert.ok(!web.asked.includes("/one"));
  await crew.window.getByRole("button", { name: "Open it again" }).click();
  await loaded(crew, at("/one"));
});
