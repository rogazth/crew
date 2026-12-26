// The browser's history is a tab, one per workspace: every address once, by day, the last one first. It is looked through, searched and read on as it is
// scrolled, however long it is; what is opened from it lands beside it, and closing that comes back to it.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { bar, goTo, html, inPage, keysInPage, launchBrowser, loaded, openPage, panel, serveWeb, strip, stripIs, tabNamed, type Side, type Web } from "./browser.ts";
import { externalOpens, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
const at = (path: string) => web.origin + path;
const DAY = 86_400_000;

before(async () => {
  web = await serveWeb({ "/one": html("One"), "/two": html("Two"), "/untitled": html("") });
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
});

/** Visits of other days, as crewd keeps them. */
function visited(rows: { url: string; title: string; at: number }[]) {
  const base = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"), { timeout: 5000 });
  const add = base.prepare("INSERT OR REPLACE INTO browser_history (url_key, url, host, title, visit_count, last_visited_at) VALUES (?, ?, ?, ?, 1, ?)");
  base.exec("BEGIN");
  for (const { url, title, at } of rows) add.run(url, url, new URL(url).hostname, title, at);
  base.exec("COMMIT");
  base.close();
}
/** Noon of a day before today. */
const noon = (daysAgo: number) => new Date(new Date().setHours(12, 0, 0, 0) - daysAgo * DAY).getTime();
const dateOf = (at: number) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(new Date(at).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(at);

const page = (side: Side = "right") => panel(crew, side).getByRole("region", { name: "History" });
const day = (name: string, side?: Side) => page(side).getByRole("list", { name, exact: true });
const days = (side?: Side) => page(side).getByRole("heading", { level: 2 }).allInnerTexts();
const row = (name: string | RegExp, side?: Side) => page(side).getByRole("button", { name, exact: true });
const search = (side?: Side) => page(side).getByRole("textbox", { name: "Search history" });
const rows = () => page().locator("[data-visit]").count();
const hasKeys = (what: ReturnType<typeof row>) => what.evaluate((node) => node === document.activeElement);
async function open(side: Side = "right") {
  await bar(crew, "More", side).click();
  await crew.window.getByRole("menuitem", { name: "History" }).click();
}

test("it opens beside the page it was asked from, by day, with the search ready to type in", async () => {
  visited([
    { url: "https://far.example/", title: "Far away", at: noon(60) },
    { url: "https://old.example/", title: "Old one", at: noon(3) },
    { url: "https://old.example/late", title: "Later that day", at: noon(3) + 3_900_000 },
    { url: "https://near.example/", title: "The day before", at: noon(1) },
  ]);
  await openPage(crew, at("/one"));
  await loaded(crew, at("/one"));
  await goTo(crew, at("/untitled"));
  await loaded(crew, at("/untitled"));
  await openPage(crew, at("/two"));
  await stripIs(crew, `${web.host}/untitled [Two]`);
  await tabNamed(crew, `${web.host}/untitled`).click();
  await open();
  await stripIs(crew, `${web.host}/untitled [History] Two`);
  await waitFor(() => hasKeys(search()), { message: "the search has the keys" });
  await row("Two").waitFor();
  assert.deepEqual(await days(), ["Today", "Yesterday", dateOf(noon(3)), dateOf(noon(60))]);
  assert.deepEqual(await day("Today").getByRole("button", { name: /^(?!Remove)/ }).evaluateAll((all) => all.map((one) => one.ariaLabel)), ["Two", `${web.host}/untitled`, "One"]);
  const read = (await day(dateOf(noon(3))).getByRole("listitem").allInnerTexts()).map((text) => text.split(/\s*\n\s*/));
  assert.deepEqual(read, [["1:05 pm", "Later that day", "old.example"], ["12:00 pm", "Old one", "old.example"]]);
});

test("there is one in a workspace: asked for again it is gone to, wherever it is, and it moves as any other tab", async () => {
  await tabNamed(crew, "Two").click();
  await open();
  await stripIs(crew, `${web.host}/untitled [History] Two`);
  await tabNamed(crew, "History").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the middle" }).click();
  await stripIs(crew, "[History]", "middle");
  await row("Two", "middle").waitFor();
  await open();
  assert.equal(await strip(crew, "middle"), "[History]");
  assert.ok(!(await strip(crew)).includes("History"));
  await waitFor(() => hasKeys(search("middle")), { message: "the keys go to it" });
  // The sidebar has none.
  assert.equal(await crew.window.getByRole("complementary", { name: "Sidebar" }).getByText("History").count(), 0);
  const saved = await crew.window.evaluate(() => localStorage["crew:tabs"] as string);
  assert.match(saved, /"kind":"history"/);
  await crew.reload();
  await stripIs(crew, "[History]", "middle");
  await row("Two", "middle").waitFor();
  await tabNamed(crew, "History", "middle").click({ button: "middle" });
  await stripIs(crew, "[New tab]", "middle");
  await crew.window.keyboard.press(`${MOD}+Shift+T`);
  await stripIs(crew, "[History]", "middle");
  await tabNamed(crew, "History", "middle").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the right side" }).click();
});

test("a page opened from it lands beside, and closing that comes back to it as it was, with what was gone to since", async () => {
  await tabNamed(crew, "History").click();
  await search().fill(web.host);
  await waitFor(async () => (await rows()) === 3, { message: "it finds this site's" });
  await row("One").click();
  await loaded(crew, at("/one"));
  const before = await strip(crew);
  assert.match(before, /History \[One\]/);
  await goTo(crew, at("/new"));
  await loaded(crew, at("/new"));
  await keysInPage(crew, at("/new"), "w", [MOD === "Meta" ? "meta" : "control"]);
  await waitFor(async () => /\[History\]/.test(await strip(crew)), { message: "the history is on screen again" });
  assert.equal(await search().inputValue(), web.host);
  await row("/new").waitFor();
  assert.equal(await rows(), 4);
  await search().press("Escape");
  await row("Far away").waitFor();
  assert.equal(await search().inputValue(), "");

  await row("Two").click({ modifiers: [MOD] });
  await waitFor(async () => (await externalOpens(crew)).includes(at("/two")), { message: "with ⌘ it goes to the default browser" });
  assert.match(await strip(crew), /\[History\]/);
});

test("visits made on the other side while it is on screen are there as it is come back to", async () => {
  await tabNamed(crew, "Two").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the middle" }).click();
  await tabNamed(crew, "History").click();
  await goTo(crew, at("/beside"), "middle");
  await loaded(crew, at("/beside"));
  await crew.window.waitForTimeout(200);
  await row("One").hover();
  await row("/beside").waitFor();
});

test("the search goes by title and address, says when there is nothing, and only its last question is answered", async () => {
  await search().fill("DAY");
  await waitFor(async () => (await rows()) === 2, { message: "two have it" });
  assert.deepEqual(await days(), ["Yesterday", dateOf(noon(3))]);
  await search().fill("100%_nothing");
  await page().getByText("Nothing found").waitFor();
  await search().fill("");
  await search().pressSequentially("far.example", { delay: 15 });
  await waitFor(async () => (await rows()) === 1, { message: "it found the one" });
  await row("Far away").waitFor();
  await search().fill("");
  await row("Two").waitFor();
});

test("the keys go from the search along the rows, open one and remove one", async () => {
  await search().click();
  await crew.window.keyboard.press("ArrowDown");
  const first = await crew.window.evaluate(() => document.activeElement!.ariaLabel!);
  await crew.window.keyboard.press("ArrowDown");
  const second = await crew.window.evaluate(() => document.activeElement!.ariaLabel!);
  assert.notEqual(first, second);
  await crew.window.keyboard.press("ArrowUp");
  await crew.window.keyboard.press("ArrowUp");
  assert.ok(await hasKeys(search()));
  await search().fill("example");
  await waitFor(async () => (await rows()) === 4, { message: "the ones of other days" });
  await search().press("ArrowDown");
  assert.ok(await hasKeys(row("The day before")));
  await crew.window.keyboard.press("Tab");
  assert.ok(await hasKeys(row("Remove The day before")));
  await crew.window.keyboard.press("Enter");
  await row("The day before").waitFor({ state: "detached" });
  assert.ok(await hasKeys(row("Later that day")), "the next one has the keys");
  assert.deepEqual(await days(), [dateOf(noon(3)), dateOf(noon(60))]);
  await search().fill("");
  await row("Two").waitFor();
  // The pointer's way.
  await row("One").hover();
  await row("Remove One").click();
  await row("One").waitFor({ state: "detached" });
  const kept = await crew.request<{ title: string }[]>("browser_history_list", { limit: 100 });
  assert.ok(!kept.some(({ title }) => ["One", "The day before"].includes(title)));
  await search().press("ArrowDown");
  const name = await crew.window.evaluate(() => document.activeElement!.ariaLabel!);
  await crew.window.keyboard.press("Enter");
  await waitFor(async () => (await strip(crew)).includes(`[${name}]`), { message: "it opens" });
  await tabNamed(crew, name).last().click({ button: "middle" });
});

test("thousands are read on as they are scrolled to, quickly, and it is come back to where it was read", async () => {
  const start = noon(2) - 60 * 60_000;
  visited(Array.from({ length: 6000 }, (_, n) => ({ url: `https://many.example/${n}`, title: `Visit ${n}`, at: start - n * 4 * 60_000 })));
  await page().hover();
  await search().fill("many.example");
  await row("Visit 0").waitFor();
  assert.ok((await rows()) <= 200, "it is not read whole");
  // To the end, as a wheel would, with the longest frame on the way.
  const took = await page().evaluate(async (page) => {
    let longest = 0;
    let last = performance.now();
    const began = last;
    let still = 0;
    while (still < 40) {
      const height = page.scrollHeight;
      page.scrollTop += 2500;
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      const done = page.scrollTop + page.clientHeight >= page.scrollHeight - 2 && page.scrollHeight === height;
      still = done ? still + 1 : 0;
    }
    return { longest, whole: performance.now() - began };
  });
  console.log(`# 6000 visits, end to end: ${Math.round(took.whole)} ms, longest frame ${Math.round(took.longest)} ms`);
  assert.equal(await rows(), 6000);
  await row("Visit 5999").waitFor();
  assert.ok(took.longest < 250, JSON.stringify(took));

  await page().evaluate((page) => (page.scrollTop = 40_000));
  const read = () => page().evaluate((page) => page.scrollTop);
  const where = await read();
  await tabNamed(crew, "Two", "middle").or(tabNamed(crew, "/beside", "middle")).first().click();
  const other = (await strip(crew)).replace(/\[|\]/g, "").split(" ").find((name) => name !== "History")!;
  await tabNamed(crew, other).first().click();
  const back = await tabNamed(crew, "History").evaluate(async (tab: HTMLElement) => {
    const began = performance.now();
    tab.click();
    await new Promise(requestAnimationFrame);
    await new Promise((drawn) => setTimeout(drawn));
    return performance.now() - began;
  });
  await waitFor(async () => Math.abs((await read()) - where) < 2, { message: "it is where it was read" });
  console.log(`# back to it: ${Math.round(back)} ms`);
  await search().fill("Visit 4321");
  await waitFor(async () => (await rows()) === 1, { message: "it finds one of them" });
});

test("its data is cleared from its own title and from a page's menu, and an empty one says so", async () => {
  await search().fill("");
  await row("Two").or(row("/beside")).first().waitFor();
  await page().getByRole("button", { name: "Clear browsing data" }).click();
  const card = crew.window.getByRole("dialog", { name: "Clear browsing data" });
  await card.getByRole("button", { name: "Clear", exact: true }).click();
  await card.waitFor({ state: "detached" });
  await page().getByText("No history yet").waitFor();
  assert.deepEqual(await crew.request("browser_history_list", { limit: 10 }), []);

  await goTo(crew, at("/again"), "middle");
  await loaded(crew, at("/again"));
  await page().hover();
  await row("/again").waitFor();
  await bar(crew, "More", "middle").click();
  await crew.window.getByRole("menuitem", { name: "Clear browsing data" }).click();
  await card.getByRole("button", { name: "Clear", exact: true }).click();
  await page().getByText("No history yet").waitFor();
  assert.equal(await inPage(crew, at("/again"), "document.title"), "/again");
});

test("with a crewd that does not have it, it says so in its place and nothing else does", async () => {
  await crew.window.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const { id, method } = typeof message === "string" ? (JSON.parse(message) as { id?: number; method?: string }) : {};
      if (method?.startsWith("browser_history_")) socket.send(JSON.stringify({ id, ok: false, error: `Unknown method ${method}` }));
      else server.send(message);
    });
  });
  await crew.reload();
  await page().getByText("Your history can’t be read right now").waitFor();
  await search().fill("two");
  await crew.window.waitForTimeout(300);
  await page().getByText("Your history can’t be read right now").waitFor();
  assert.equal(await crew.window.getByRole("alert").count(), 0);
});
