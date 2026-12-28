// What opens over the window closes with a press anywhere outside it: also on the strips and the sidebar's head, which drag the window. On a Mac
// the system keeps the press of a region that drags, so none does while something is open.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import { bar, html, launchBrowser, loaded, openPage, pressInPage, serveWeb, stripIs, stripOf, tabNamed, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  web = await serveWeb({ "/page": html("Page"), "/second": html("Second") });
  crew = await launchBrowser();
  const bot = await crew.request<{ id: string }>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Planner", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.request("routine_upsert", { id: null, sessionId: bot.id, name: "Digest", enabled: true, prompt: "x", schedule: JSON.stringify({ kind: "daily", hour: 9, minute: 0, days: [] }), nextRunAt: Date.now() + 86_400_000, createdBy: null });
  await openPage(crew, `${web.origin}/page`);
  await loaded(crew, `${web.origin}/page`);
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const button = (name: string | RegExp) => crew.window.getByRole("button", { name, exact: true }).first();
/** The open one: another may still be on its way out. */
const menu = () => crew.window.locator("[role=menu][data-open]");
const drags = () => crew.window.evaluate(() => [...document.querySelectorAll(".win-head, .win-strip")].map((element) => getComputedStyle(element).getPropertyValue("-webkit-app-region")));
const all = async (region: string) => {
  const found = await drags();
  return found.length >= 3 && found.every((one) => one === region);
};
/** The strip's own ground, past its last tab: what drags the window. */
async function pressStrip() {
  // What is under a menu has no role while it is open.
  const box = (await crew.window.locator(".win-panel .win-strip").boundingBox())!;
  await crew.window.mouse.click(box.x + box.width - 60, box.y + box.height / 2);
}

async function opensAndCloses(name: string, open: () => Promise<unknown>, what: () => Locator, close: () => Promise<unknown> = pressStrip) {
  assert.ok(await all("drag"), `${name}: the window is dragged by its head before`);
  await open();
  await what().waitFor();
  await waitFor(() => all("no-drag"), { message: `${name}: nothing drags while it is open` });
  await close();
  await what().waitFor({ state: "hidden" });
  await waitFor(() => all("drag"), { message: `${name}: its head drags again` });
}

test("a press on the strip of tabs closes what is open, and nothing drags the window until then", async () => {
  await opensAndCloses("a page's menu", () => bar(crew, "More").click(), menu);
  await opensAndCloses("the workspaces", () => crew.window.locator(".win-side button[aria-haspopup=menu]").first().click(), menu);
  await opensAndCloses("a tab's menu", () => tabNamed(crew, "Page").click({ button: "right" }), menu);
  const card = () => crew.window.getByRole("dialog", { name: "Appearance" });
  await opensAndCloses("a card", () => button("Appearance").click(), card);
  const palette = () => crew.window.getByRole("dialog", { name: "Search" });
  await opensAndCloses("the palette", () => crew.window.keyboard.press(`${MOD}+KeyK`), palette);
});

test("so do a list of choices, a field's list and a day", async () => {
  await crew.window.getByRole("button", { name: "Routines", exact: true }).click();
  await crew.window.getByRole("button", { name: "Digest", exact: true }).click();
  // The sidebar's rows are in a list too.
  const list = () => crew.window.locator("[data-open] [role=listbox], [data-open][role=listbox]").first();
  await opensAndCloses("a select", () => crew.window.getByRole("combobox", { name: "Repeats" }).click(), list);
  await opensAndCloses("the hours", () => crew.window.getByRole("combobox", { name: "Time" }).click(), list);
  await crew.window.getByRole("combobox", { name: "Repeats" }).click();
  await crew.window.locator("[data-open]").getByRole("option", { name: "Once", exact: true }).click();
  await list().waitFor({ state: "hidden" });
  await opensAndCloses("a day", () => crew.window.getByRole("button", { name: /^Day: / }).click(), () => crew.window.getByRole("dialog", { name: "Day" }));
});

test("a press in a page, in another tab or on another menu's button closes it too, with that one press", async () => {
  await bar(crew, "More").click();
  await menu().waitFor();
  await pressInPage(crew, `${web.origin}/page`, 40, 300);
  await menu().waitFor({ state: "hidden" });

  await openPage(crew, `${web.origin}/second`);
  await loaded(crew, `${web.origin}/second`);
  await bar(crew, "More").click();
  await menu().waitFor();
  await crew.window.locator(".win-panel [role=tab][title=Page]").click();
  await menu().waitFor({ state: "hidden" });
  await stripIs(crew, "[Page] Second");

  await bar(crew, "More").click();
  await menu().getByRole("menuitem", { name: "Find in page" }).waitFor();
  await crew.window.locator(".win-side [aria-label=New]").click();
  await menu().getByRole("menuitem", { name: "New bot" }).waitFor();
  assert.equal(await menu().count(), 1);
  await crew.window.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
});

test("a menu goes when the person leaves for another app", async () => {
  const front = (is: boolean) => crew.app.evaluate(({ BrowserWindow }, is) => BrowserWindow.getAllWindows()[0]!.webContents.send("notify:front", is), is);
  await bar(crew, "More").click();
  await menu().waitFor();
  await front(false);
  await menu().waitFor({ state: "hidden" });
  await front(true);
});

test("a menu keeps room for pictures only when one of its lines has one", async () => {
  const rooms = () => menu().locator("[data-lead]").evaluateAll((leads) => leads.filter((lead) => lead.getBoundingClientRect().width > 0).length);
  await stripOf(crew).getByRole("tab").first().click({ button: "right" });
  await menu().waitFor();
  assert.equal(await rooms(), 0);
  await crew.window.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
  await bar(crew, "More").click();
  await menu().waitFor();
  assert.equal(await rooms(), await menu().locator("[data-lead]").count());
  await crew.window.keyboard.press("Escape");
});
