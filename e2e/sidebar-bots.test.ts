// The bots of the sidebar against the real daemon: each says the last thing said in its chat, and is featured in a grid over the others by
// dragging it there, from its menu or with the keys. What is featured, and the order of the rest, are there after a restart.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const bots = new Map<string, Session>();

const makeBot = async (name: string, description = "") => {
  const bot = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description, autonomy: "full", worktree: null });
  bots.set(name, bot);
};

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const section = () => crew.window.getByRole("region", { name: "Bots", exact: true });
const bot = (name: string) => section().getByRole("button", { name, exact: true });
/** The bots as they stand: the featured ones, then the list. */
const stand = () =>
  crew.window.evaluate(() => ["cells", "rows"].map((part) => [...document.querySelectorAll(`[data-bot-${part}] > *`)].map((one) => one.ariaLabel).join(" ")).join(" | "));
const stands = (said: string) => waitFor(async () => (await stand()) === said, { message: `the bots stand as "${said}"` });
const openTabs = () => crew.window.getByRole("tab").evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => tab.title).join(" "));
const settled = () => waitFor(async () => (await crew.window.locator(".bot-held, [data-lifted]").count()) === 0, { message: "it lands" });

/** Holds a bot over the middle of another, or `by` from there. */
async function hold(name: string, over: string, by = 0) {
  const [from, to] = [await bot(name).boundingBox(), await bot(over).boundingBox()];
  assert.ok(from && to);
  const { mouse } = crew.window;
  await mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await mouse.down();
  await mouse.move(to.x + to.width / 2, to.y + to.height / 2 + by, { steps: 4 });
  await crew.window.locator(".bot-held").waitFor();
  // The others make room on the next frame.
  await crew.window.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function drag(name: string, over: string, by = 0) {
  await hold(name, over, by);
  await crew.window.mouse.up();
  await settled();
}

test("nothing is said of bots until there is one, and under its name goes the last thing said", async () => {
  const [workspace] = crew.workspaces;
  await crew.request("session_create", { workspaceId: workspace!.id, kind: "terminal", name: "Fix the login", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.window.getByRole("button", { name: "Fix the login", exact: true }).waitFor();
  assert.equal(await section().count(), 0);

  await makeBot("Ada", "Watches the build");
  // With nothing said, the name alone, in the middle of its row. What it is for is not said.
  await bot("Ada").waitFor();
  assert.equal(await bot("Ada").textContent(), "Ada");
  const [row, name] = [await bot("Ada").boundingBox(), await bot("Ada").getByText("Ada", { exact: true }).boundingBox()];
  assert.ok(row && name && Math.abs(row.y + row.height / 2 - (name.y + name.height / 2)) <= 1);
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "The build is **green**.");
  await crew.request("turn_start", { sessionId: bots.get("Ada")!.id, cwd: workspace!.path, text: "How is it?\nreplyfile" });
  await bot("Ada").getByText("The build is green.").waitFor();
  // Theirs, and without its marks.
  await crew.request("turn_start", { sessionId: bots.get("Ada")!.id, cwd: workspace!.path, text: "**Ship** it `now` quiet" });
  await bot("Ada").getByText("You: Ship it now quiet").waitFor();
});

test("a bot is featured by dragging it over the list, a click opens it, and Escape puts it back", async () => {
  for (const name of ["Bea", "Cleo", "Dan"]) await makeBot(name);
  await stands(" | Ada Bea Cleo Dan");

  await drag("Cleo", "Ada", -40);
  await stands("Cleo | Ada Bea Dan");
  assert.equal(await openTabs(), "New tab New tab", "a drag opens nothing");

  await hold("Ada", "Cleo");
  await crew.window.keyboard.press("Escape");
  await settled();
  await crew.window.mouse.up();
  await stands("Cleo | Ada Bea Dan");
  assert.equal(await openTabs(), "New tab New tab", "nor does letting go of one given up");

  await drag("Ada", "Cleo");
  await stands("Ada Cleo | Bea Dan");
  await drag("Ada", "Cleo");
  await stands("Cleo Ada | Bea Dan");
  await bot("Cleo").click();
  await crew.window.getByRole("tab", { name: "Cleo" }).waitFor();
  assert.equal(await bot("Cleo").getAttribute("aria-current"), "page");
});

test("the list is put in order, a featured bot goes back to it, and all of it is there after a restart", async () => {
  await drag("Bea", "Dan", 10);
  await stands("Cleo Ada | Dan Bea");
  await drag("Ada", "Bea");
  await waitFor(async () => (await stand()).startsWith("Cleo |"), { message: "it leaves the grid" });
  const said = await stand();

  crew = await crew.restart();
  await bot("Cleo").waitFor();
  await stands(said);
});

test("one with something new is read from its menu, without opening it", async () => {
  const { id } = (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).find(({ name }) => name === "Dan")!;
  await crew.request("turn_start", { sessionId: id, cwd: "", text: "hello", nonce: crypto.randomUUID() });
  const news = () => bot("Dan").getAttribute("data-news");
  await waitFor(async () => (await news()) === "unread", { message: "it is unread" });
  await bot("Dan").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Mark as read" }).click();
  await waitFor(async () => (await news()) === null, { message: "it is read" });
});

test("the menu and the keys do it too, and the keys stay on the bot", async () => {
  await bot("Bea").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Pin to top" }).click();
  await waitFor(async () => (await stand()).startsWith("Cleo Bea |"), { message: "it is last in the grid" });
  const focused = () => crew.window.evaluate(() => document.activeElement?.ariaLabel);
  await waitFor(async () => (await focused()) === "Bea", { message: "it has the keys" });

  await crew.window.keyboard.press("Alt+ArrowLeft");
  await waitFor(async () => (await stand()).startsWith("Bea Cleo |"), { message: "it goes one before" });
  await crew.window.keyboard.press("Alt+ArrowRight");
  await crew.window.keyboard.press("Alt+ArrowRight");
  await waitFor(async () => /^Cleo \| Bea /.test(await stand()), { message: "past the last it is the first of the list" });
  assert.equal(await focused(), "Bea");

  await bot("Cleo").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Unpin" }).click();
  await waitFor(async () => (await stand()).startsWith(" |"), { message: "none is featured" });
});
