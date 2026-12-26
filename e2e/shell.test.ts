// The window's frame against the real daemon: the sidebar lists what crewd has, a chat and a place open as tabs, and the two
// sides open and close; tabs go from side to side, and close and come back as in a browser.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const win = () => crew.window.locator(".win");
const row = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const tab = (name: string) => crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name, exact: true });
const strips = { middle: "Tabs", right: "Right side tabs" } as const;
/** A strip's tabs as they stand, the open one in brackets. */
const tabsIn = (side: keyof typeof strips) =>
  crew.window
    // Behind a dialog too, where nothing else is said to be there.
    .getByRole("tablist", { name: strips[side], exact: true, includeHidden: true })
    .getByRole("tab", { includeHidden: true })
    .evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const tabsAre = (side: keyof typeof strips, said: string) =>
  waitFor(async () => (await tabsIn(side)) === said, { message: `the ${side} strip is "${said}"` });
const makeSession = (workspaceId: string, name: string) =>
  crew.request<Session>("session_create", { workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
const press = (key: string) => crew.window.keyboard.press(`${MOD}+${key}`);

test("shows the workspace, and a session as soon as the daemon makes one", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await row(workspace.name).waitFor();
  const session = await makeSession(workspace.id, "Fix the login");
  await row(session.name).waitFor();
});

test("a chat and a place open as tabs, and the right side stays as it was left on both", async () => {
  const [workspace] = crew.workspaces;
  const session = await makeSession(workspace!.id, "Plan the trip");
  await row(session.name).click();
  await tab(session.name).waitFor();
  assert.equal(await win().getAttribute("data-panel"), "on");

  await row("Library").click();
  await tab("Library").waitFor();
  assert.equal(await win().getAttribute("data-panel"), "on");
  assert.equal(await row("Library").getAttribute("aria-current"), "page");

  await press("Alt+b");
  await waitFor(async () => (await win().getAttribute("data-panel")) === "off", { message: "the right side closes" });
  assert.equal(await win().getAttribute("data-side"), "on");
  await tab(session.name).click();
  assert.equal(await win().getAttribute("data-panel"), "off");
  await crew.window.getByRole("button", { name: "Show the right side" }).click();
  await waitFor(async () => (await win().getAttribute("data-panel")) === "on", { message: "the right side opens" });
  assert.equal(await row(session.name).getAttribute("aria-current"), "page");
});

test("the sides close and come back from the keyboard, and stay as they were left after a reload", async () => {
  await press("b");
  await waitFor(async () => (await win().getAttribute("data-side")) === "off", { message: "the sidebar closes" });
  await crew.window.reload();
  await win().waitFor();
  assert.equal(await win().getAttribute("data-side"), "off");
  await tab("Library").waitFor();
  await press("b");
  await waitFor(async () => (await win().getAttribute("data-side")) === "on", { message: "the sidebar opens" });
});

/** Drags what is there to the middle of the other, the way a hand does: pressed, pulled, held, let go. */
async function drag(from: Locator, to: Locator) {
  // Hovered first, each is waited for until nothing moves it.
  await to.hover();
  await from.hover();
  const [start, end] = [await from.boundingBox(), await to.boundingBox()];
  assert.ok(start && end);
  const { mouse } = crew.window;
  await mouse.move(start.x + 20, start.y + start.height / 2);
  await mouse.down();
  await mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 3 });
  await crew.window.waitForTimeout(250);
  await mouse.up();
}

test("a chat goes to the right side and back by dragging its tab, and stays where it was left after a reload", async () => {
  const [workspace] = crew.workspaces;
  await makeSession(workspace!.id, "Alpha");
  await makeSession(workspace!.id, "Beta");
  await tab("Library").click();
  await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name: "Library" }).click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Close others" }).click();
  await row("Alpha").click();
  await row("Beta").click();
  await tabsAre("middle", "Library Alpha [Beta]");

  await drag(tab("Alpha"), crew.window.getByRole("tabpanel", { name: "Open tab on the right side" }));
  await tabsAre("right", "[Alpha]");
  await tabsAre("middle", "Library [Beta]");
  assert.equal(await row("Alpha").getAttribute("aria-current"), "page");

  await crew.reload();
  await tabsAre("right", "[Alpha]");
  await tabsAre("middle", "Library [Beta]");
  // Its row goes to where it is, and shows the right side if it was closed.
  await press("Alt+b");
  await waitFor(async () => (await win().getAttribute("data-panel")) === "off", { message: "the right side closes" });
  await row("Alpha").click();
  await waitFor(async () => (await win().getAttribute("data-panel")) === "on", { message: "the right side opens" });
  await tabsAre("middle", "Library [Beta]");
  await drag(crew.window.getByRole("tablist", { name: "Right side tabs" }).getByRole("tab", { name: "Alpha" }), tab("Library"));
  await tabsAre("right", "[New tab]");
  await waitFor(async () => (await tabsIn("middle")).includes("[Alpha]"), { message: "it is the open tab of the middle" });
});

/** Pressed and pulled a little, given up with Escape, and let go over what was pressed. */
async function giveUp(what: Locator, by: { x: number; y: number }, held: Locator) {
  await what.hover();
  const box = await what.boundingBox();
  assert.ok(box);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const { mouse, keyboard } = crew.window;
  await mouse.move(x, y);
  await mouse.down();
  await mouse.move(x + by.x, y + by.y, { steps: 3 });
  await held.waitFor();
  await keyboard.press("Escape");
  await held.waitFor({ state: "detached" });
  await mouse.up();
}

test("a drag given up with Escape puts back what it held, and letting go of the button does not open it", async () => {
  await row("Beta").click();
  await tab("Library").click();
  const before = await tabsIn("middle");
  await giveUp(tab("Beta"), { x: 8, y: 0 }, crew.window.locator(".win-held"));
  assert.equal(await tabsIn("middle"), before);

  const [first] = crew.workspaces;
  await crew.addWorkspace(await crew.makeRepo("given-up"), "Given up");
  await crew.addWorkspace(await crew.makeRepo("stays"), "Stays");
  const sidebar = crew.window.getByRole("complementary", { name: "Sidebar" });
  await sidebar.getByRole("button", { name: "Stays" }).click();
  const item = crew.window.getByRole("menuitemradio", { name: "Given up" });
  await giveUp(item, { x: 0, y: 8 }, crew.window.locator("[data-sorting]"));
  assert.equal(await crew.window.getByRole("menuitemradio", { name: "Stays" }).getAttribute("aria-checked"), "true");
  // The next click is one again.
  await item.click();
  await sidebar.getByRole("button", { name: "Given up" }).click();
  await crew.window.getByRole("menuitemradio", { name: first!.name }).click();
  await row(first!.name).waitFor();
});

test("Ctrl+Tab goes round the tabs of the side in use, with the Control key on every system", async () => {
  await row("Beta").click();
  const before = await tabsIn("middle");
  const names = before.replaceAll(/[[\]]/g, "");
  const seen = new Set<string>();
  for (let i = 0; i < 3; i++) {
    await crew.window.keyboard.press("Control+Tab");
    seen.add(await tabsIn("middle"));
  }
  assert.equal(seen.size, 3);
  assert.equal(await tabsIn("middle"), before);
  await crew.window.keyboard.press("Control+Shift+Tab");
  assert.notEqual(await tabsIn("middle"), before);
  assert.equal((await tabsIn("middle")).replaceAll(/[[\]]/g, ""), names);
  await crew.window.keyboard.press("Control+Tab");
  await tabsAre("middle", before);
});

test("a closed tab comes back where it was, also after a reload, and a new tab closes back to where it was asked for", async () => {
  await tab("Library").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Close others" }).click();
  await row("Alpha").click();
  await row("Beta").click();
  await tab("Alpha").click();
  await tabsAre("middle", "Library [Alpha] Beta");

  await press("t");
  await tabsAre("middle", "Library Alpha Beta [New tab]");
  await press("w");
  await tabsAre("middle", "Library [Alpha] Beta");
  await press("w");
  await tabsAre("middle", "Library [Beta]");
  await tab("Library").click();
  await press("w");
  await tabsAre("middle", "[Beta]");

  await press("Shift+T");
  await tabsAre("middle", "[Library] Beta");
  await crew.reload();
  await tabsAre("middle", "[Library] Beta");
  await press("Shift+T");
  await tabsAre("middle", "Library [Alpha] Beta");
});

test("tabs that do not fit are scrolled to, and once they fit nothing says there are more", async () => {
  const [workspace] = crew.workspaces;
  const earlier = crew.window.getByRole("button", { name: "Earlier tabs" }).first();
  const names = Array.from({ length: 8 }, (_, at) => `Number ${at + 1}`);
  for (const name of names) await makeSession(workspace!.id, name);
  for (const name of names) await row(name).click();
  await earlier.waitFor();
  await tab(names.at(-1)!).click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Close others" }).click();
  await tabsAre("middle", `[${names.at(-1)}]`);
  await earlier.waitFor({ state: "hidden" });
});

test("while a workspace is being made what goes to a tab asks first, and so does what closes one", async () => {
  const before = await tabsIn("middle");
  const page = crew.window.getByRole("main", { name: "New workspace" });
  const question = crew.window.getByRole("dialog", { name: "Discard this workspace?" });
  await press("o");
  await page.getByRole("textbox", { name: "Name" }).fill("Half a name");
  await crew.window.keyboard.press("Control+Tab");
  await press("t");
  await question.waitFor();
  await crew.window.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  await press("w");
  await question.getByRole("button", { name: "Discard" }).click();
  await page.waitFor({ state: "detached" });
  assert.equal(await tabsIn("middle"), before);
  // Nothing typed, nothing asked: it goes there.
  await press("o");
  await page.waitFor();
  await press("t");
  await page.waitFor({ state: "detached" });
  await waitFor(async () => (await tabsIn("middle")).includes("[New tab]"), { message: "the new tab is open" });
});
