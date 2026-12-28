// What is under a new tab's composer, against the real daemon: only what there is to say, answered where it is said, and nothing of it moves the
// composer. With the first message all of it goes, and it is a chat.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { installFakeOpencode, launchCrew, messageField, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
  await installFakeOpencode(crew);
});
after(() => crew?.close());

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => messageField(page());
const cards = () => page().getByRole("region", { name: "Overview" });
const card = (name: string) => cards().getByRole("region", { name });
const rows = (name: string) => cards().getByRole("list", { name }).getByRole("listitem");
const names = () => cards().getByRole("heading").allInnerTexts();
/** What Settings acts out has a plan that is spent, which is something to say (src/state/plans.pretend.ts); with VITE_PRETEND=0 there is none. */
const ACTED = process.env.VITE_PRETEND === "0" ? [] : ["Usage"];
const cardsAre = (...said: string[]) => waitFor(async () => (await names()).join() === [...said, ...ACTED].join(), { message: `the cards are "${said}"` });
/** What else the tab can be. */
const tool = (name: string) => page().getByRole("toolbar", { name: "Open a tab" }).getByRole("button", { name, exact: true });
const press = (keys: string) => crew.window.keyboard.press(keys);
const focused = () => crew.window.evaluate(() => document.activeElement?.ariaLabel ?? document.activeElement?.textContent ?? "");
const hasKeys = () => waitFor(async () => (await focused()) === "Message", { message: "the field has the keys" });
/** Whatever is moving it: a hidden window draws no frames, and there what moves stays where it starts. */
const top = () => page().locator(".chat-foot").evaluate((foot: HTMLElement) => foot.offsetTop);
const tabs = () =>
  crew.window
    .getByRole("tablist", { name: "Tabs", exact: true })
    .getByRole("tab")
    .evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const all = () => crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id });

async function chat(name: string, provider: string, text: string) {
  const { id } = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider, model: "", description: "", autonomy: "auto", worktree: null });
  await crew.request("turn_start", { sessionId: id, cwd: crew.workspaces[0]!.path, text });
  return id;
}
const statusIs = (id: string, status: string) => waitFor(async () => (await crew.request<Session>("session_get", { id })).status === status, { message: `it is ${status}` });

test("a workspace with nothing to say has the composer alone, with the keys, and no session is made for it", async () => {
  await hasKeys();
  assert.equal(await tabs(), "[New tab]");
  // Time for a card that should not come.
  await crew.window.waitForTimeout(600);
  assert.deepEqual(await names(), ACTED);
  assert.equal((await all()).length, 0);
  // Its button in the strip has nothing else to open.
  assert.ok(await crew.window.locator(".win-main").getByRole("button", { name: "New tab", exact: true }).isDisabled());
});

test("it can be a page of the browser, a terminal or the files instead, in its own place", async () => {
  assert.deepEqual(await page().getByRole("toolbar", { name: "Open a tab" }).getByRole("button").allInnerTexts(), ["Browser", "Terminal", "Files"]);
  await press("ArrowDown");
  assert.equal(await focused(), "Browser");
  await press("ArrowRight");
  await press("ArrowRight");
  await press("ArrowRight");
  assert.equal(await focused(), "Files");
  await press("ArrowUp");
  await hasKeys();
  await press("ArrowDown");
  await press("Escape");
  await hasKeys();

  const before = await top();
  await press("ArrowDown");
  await press("Enter");
  await waitFor(async () => (await tabs()) === "[Browser]", { message: "a page takes its place" });
  await crew.window.locator(".win-main").getByRole("button", { name: "Close Browser" }).click();
  await tool("Files").click();
  await waitFor(async () => (await tabs()) === "[Files]", { message: "the files do" });
  await waitFor(async () => (await focused()) !== "" && (await focused()) !== "Message", { message: "with the keys in their field" });
  await press(`${MOD}+w`);
  await tool("Terminal").click();
  await waitFor(async () => page().getByRole("textbox", { name: "Terminal input" }).evaluate((input) => input === document.activeElement), { message: "a terminal does, with the keys" });
  assert.equal((await tabs()).startsWith("["), true, "alone in the strip");
  await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab").click({ button: "middle" });
  await waitFor(async () => (await tabs()) === "[New tab]", { message: "it is there again" });
  await hasKeys();
  assert.equal(await top(), before);
  assert.equal((await all()).length, 0);
});

test("what waits and what ended comes under the composer, which stays where it is", async () => {
  const before = await top();
  const asks = await chat("Allowing", "claude", "ask");
  const other = await chat("Asking", "opencode", "ASKQUESTION now");
  const done = await chat("Ending", "claude", "hello there");
  await Promise.all([statusIs(asks, "needs-input"), statusIs(other, "needs-input"), statusIs(done, "done")]);
  await cardsAre("Waiting for you", "While you were away");
  assert.equal(await top(), before);
  await rows("Waiting for you").filter({ hasText: "Run a command" }).getByText("touch asked").waitFor();
  await rows("While you were away").filter({ hasText: /Reply 1/ }).getByText("Ending").waitFor();
});

test("from the field the arrows go into the cards and back, and a permission is given there", async () => {
  await press("ArrowDown");
  assert.equal(await focused(), "Browser");
  await press("ArrowDown");
  await waitFor(() => rows("Waiting for you").locator(":focus").count().then(Boolean), { message: "the keys are in the cards" });
  await press("Escape");
  await hasKeys();
  const asked = rows("Waiting for you").filter({ hasText: "Allowing" });
  await asked.getByRole("button", { name: "Allow", exact: true }).focus();
  await press("Enter");
  // It says so where it was asked while the person is on the cards, and goes when they leave.
  await asked.getByText("Allowed").waitFor();
  assert.notEqual(await focused(), "", "the keys go to what is next");
  await press("Escape");
  await hasKeys();
  await waitFor(async () => (await rows("Waiting for you").allInnerTexts()).every((text) => !text.includes("Allowing")), { message: "the row goes" });
  await rows("While you were away").filter({ hasText: "ask allowed" }).waitFor();
  assert.equal(await tabs(), "[New tab]", "no chat was opened for it");
});

test("one that takes more than a press opens its chat, in the place of the page", async () => {
  await rows("Waiting for you").filter({ hasText: "Asking" }).getByRole("button", { name: "Open Asking" }).click();
  await page().getByRole("group", { name: /^Partial refunds/ }).waitFor();
  assert.equal(await tabs(), "[Asking]");
  await page().getByRole("group", { name: /^Partial refunds/ }).getByRole("button", { name: "Skip" }).click();
  await press(`${MOD}+t`);
  await hasKeys();
  assert.equal(await tabs(), "Asking [New tab]");
});

test("what ended is marked as read without opening it", async () => {
  await card("While you were away").getByRole("button", { name: "Mark as read" }).click();
  await waitFor(async () => (await card("While you were away").count()) === 0, { message: "the card goes" });
  await hasKeys();
  await waitFor(async () => (await all()).every(({ status }) => status !== "done"), { message: "its machine knows" });
});

test("a routine that is due has its card, also after a reload", async () => {
  const bot = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Nora", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.request("routine_upsert", { id: null, sessionId: bot.id, name: "Morning brief", enabled: true, prompt: "Say it", schedule: "0 8 * * *", nextRunAt: Date.now() + 5 * 3600_000, createdBy: null });
  await crew.reload();
  await card("Coming up").getByText("Morning brief").waitFor();
  await card("Coming up").getByRole("button", { name: "See all" }).click();
  await crew.window.getByRole("heading", { name: "Routines", level: 1 }).waitFor();
  assert.equal(await tabs(), "Asking [Routines]");
  await press(`${MOD}+n`);
  await card("Coming up").waitFor();
});

test("the first letter gives it a tab of its own and steps the cards back, and the first message takes them away", async () => {
  await field().evaluate((area) => Object.assign(area, { same: true }));
  const before = await top();
  const count = (await all()).length;
  await field().pressSequentially("hello");
  await waitFor(async () => (await all()).length === count + 1, { message: "its machine made one, and only one" });
  await waitFor(() => page().locator(".chat-under").evaluate((under) => Number(getComputedStyle(under).opacity) < 0.6), { message: "the cards step back" });
  assert.equal(await top(), before);
  await press("Enter");
  await waitFor(async () => (await cards().count()) === 0, { message: "they are gone" });
  await page().getByRole("log", { name: "Conversation" }).getByText(/Reply 1/).first().waitFor();
  assert.ok(await field().evaluate((area) => (area as unknown as { same?: boolean }).same), "it is the same field");
  await hasKeys();
  assert.ok((await top()) > before + 100);
});
