// What is done with a chat from a phone: a long press on its row, and its own name over it, open the same as a drawer.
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
const field = () => phone.getByRole("textbox", { name: "Name of the chat" });
const title = (name: string) => phone.locator(".phone-head").getByRole("button", { name, exact: true });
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

test("a long press on the row of a chat opens its drawer, and its name is typed on the row", async () => {
  await row("Trips").waitFor();
  await hold(row("Trips"));
  await isDrawer();
  assert.deepEqual(await drawer().getByRole("menuitem").allTextContents(), ["Rename", "Delete"]);
  await shot("chat-menu-390");
  await item("Rename").tap();
  await field().fill("Holidays");
  await field().press("Enter");
  await row("Holidays").waitFor();
  assert.ok((await names()).includes("Holidays"));
});

test("its name over the chat opens the same, and is typed there", async () => {
  await row("Holidays").tap();
  await title("Holidays").tap();
  await isDrawer();
  assert.deepEqual(await drawer().getByRole("menuitem").allTextContents(), ["Rename", "Delete"]);
  await item("Rename").tap();
  await field().waitFor();
  await shot("chat-name-390");
  await field().fill("Summer");
  await field().press("Enter");
  await title("Summer").waitFor();
  await waitFor(async () => (await names()).includes("Summer"), { message: "its machine has it" });
});

test("deleted from there it asks first, and the list is back without it", async () => {
  await title("Summer").tap();
  await item("Delete").tap();
  await drawer().getByText("Delete Summer?").waitFor();
  await isDrawer();
  await shot("chat-delete-390");
  await item("Cancel").tap();
  await drawer().waitFor({ state: "hidden" });
  await title("Summer").tap();
  await item("Delete").tap();
  await drawer().getByText("Delete Summer?").waitFor();
  await item("Delete").tap();
  await row("Taxes").waitFor();
  assert.equal(await row("Summer").count(), 0);
  await waitFor(async () => !(await names()).includes("Summer"), { message: "it is deleted" });
  assert.deepEqual(opened.errors, []);
});
