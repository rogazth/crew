// What is done with a chat from a phone: a long press on its row opens it as a drawer, and a bot has its settings behind its name.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { shotOf } from "./pictures.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;

const create = (name: string) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
const names = async () => (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).map(({ name }) => name);

before(async () => {
  crew = await launchCrew();
  for (const name of ["Trips", "Taxes"]) await create(name);
  opened = await openPhone(crew);
  phone = opened.page;
});
after(async () => {
  await opened?.close();
  await crew?.close();
});

const row = (name: string) => phone.locator(`.win-list [data-chat][title="${name}"]`);
const drawer = () => phone.locator("[role=menu][data-open]");
const item = (name: string) => drawer().getByRole("menuitem", { name, exact: true });
const shot = (name: string) => shotOf(phone, name);

/** A finger that stays on it. */
async function hold(on: Locator) {
  const { x, y, width, height } = (await on.boundingBox())!;
  const touch = await phone.context().newCDPSession(phone);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
  await drawer().waitFor();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await touch.detach();
}

/** All the way across, at the foot of the screen. */
async function isDrawer() {
  await waitFor(
    async () => {
      const box = await drawer().boundingBox();
      return box !== null && box.x === 0 && box.width === 390 && Math.abs(box.y + box.height - 844) < 1;
    },
    { message: "it is a whole drawer" },
  );
}

test("a long press on a chat with something new offers to read it, or to delete it", async () => {
  const { id } = (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).find(({ name }) => name === "Taxes")!;
  await crew.request("turn_start", { sessionId: id, cwd: "", text: "hello", nonce: crypto.randomUUID() });
  await waitFor(async () => (await row("Taxes").getAttribute("data-news")) === "unread", { message: "it is unread" });
  await hold(row("Taxes"));
  await isDrawer();
  assert.deepEqual(await drawer().getByRole("menuitem").allTextContents(), ["Mark as read", "Delete"]);
  await shot("chat-menu-390");
  await item("Mark as read").tap();
  await drawer().waitFor({ state: "hidden" });
  await waitFor(async () => (await row("Taxes").getAttribute("data-news")) === null, { message: "it is read" });
});

test("on any other it asks at once whether to delete it, and the list is back without it", async () => {
  await hold(row("Trips"));
  await drawer().getByText("Delete Trips?").waitFor();
  await isDrawer();
  await shot("chat-delete-390");
  await item("Cancel").tap();
  await drawer().waitFor({ state: "hidden" });
  await hold(row("Trips"));
  await drawer().getByText("Delete Trips?").waitFor();
  await item("Delete").tap();
  await row("Trips").waitFor({ state: "detached" });
  await waitFor(async () => !(await names()).includes("Trips"), { message: "it is deleted" });
});

test("its name over the chat is only its name", async () => {
  await row("Taxes").tap();
  await phone.locator(".phone-head").getByText("Taxes", { exact: true }).waitFor();
  assert.equal(await phone.locator(".phone-head").getByRole("button", { name: "Taxes", exact: true }).count(), 0);
  assert.deepEqual(opened.errors, []);
});

test("a bot's face and name over its chat open its profile, where the search is once something was said", async () => {
  const { id } = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Ada", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await phone.locator(".win-main .phone-back").tap();
  await phone.locator(".win-list").getByRole("button", { name: /^Ada/ }).tap();
  const face = phone.locator(".phone-head").getByRole("button", { name: "Ada", exact: true });
  const profile = phone.getByRole("dialog");
  const find = profile.getByRole("button", { name: "Find in chat", exact: true });
  await face.tap();
  await profile.getByRole("button", { name: /^Memory/ }).waitFor();
  assert.equal(await find.count(), 0, "nothing was said");
  await shot("bot-profile-empty-390");
  await crew.request("turn_start", { sessionId: id, cwd: "", text: "hello", nonce: crypto.randomUUID() });
  await find.tap();
  await profile.waitFor({ state: "detached" });
  const words = phone.getByRole("search", { name: "Find in chat" }).getByRole("textbox");
  await waitFor(() => words.evaluate((field) => field === document.activeElement), { message: "it is ready to be written in" });
  await shot("bot-find-390");
  assert.deepEqual(opened.errors, []);
});

test("its routines open in the same drawer, and going back leaves them a step at a time", async () => {
  await phone.locator(".win-main .phone-back").tap();
  await phone.locator(".win-list").getByRole("button", { name: /^Ada/ }).tap();
  await phone.locator(".phone-head").getByRole("button", { name: "Ada", exact: true }).tap();
  const profile = phone.getByRole("dialog", { name: "Ada, settings" });
  const button = (name: string) => profile.getByRole("button", { name, exact: true });
  await button("Routines, 0").tap();
  await button("New routine").tap();
  await profile.getByRole("textbox", { name: "Name" }).fill("Stock check");
  await profile.getByRole("textbox", { name: "Instructions" }).fill("Count the bowls");
  await phone.goBack();
  await phone.getByRole("button", { name: "Keep editing" }).tap();
  await button("Save").tap();
  await button("Run now").waitFor();
  await shot("bot-routine-390");
  // The drawer has its place in the history again a moment after each step.
  const back = async () => (await phone.waitForTimeout(400), phone.goBack());
  await back();
  await button("Stock check").waitFor();
  await shot("bot-routines-390");
  await back();
  await button("Routines, 1").waitFor();
  await back();
  await profile.waitFor({ state: "detached" });
  await phone.locator(".phone-head").getByRole("button", { name: "Ada", exact: true }).waitFor();
  assert.deepEqual(opened.errors, []);
});
