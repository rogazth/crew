// What a notice opens has nothing to do with what was open: under it there is only the list, by the button, the finger and the browser's own way back.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { CDPSession, Page } from "playwright-core";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { makeChat, write } from "./notices.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let hand: CDPSession;

const ask = <T>(method: string, params?: object) => crew.request<T>(method, params);

before(async () => {
  crew = await launchCrew({ repos: ["app", "other"] });
  const app = crew.workspaces[0]!;
  await makeChat(ask, app, "Trips");
  await ask("process_create", { workspaceId: app.id, name: "Web", command: "true", cwd: "", env: {}, autoRestart: false });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await inSide("Trips").waitFor();
  await phone.getByRole("region", { name: "Notifications" }).waitFor({ state: "attached" });
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const side = () => phone.getByRole("complementary", { name: "Sidebar" });
const inSide = (name: string) => side().getByRole("button", { name, exact: true });
const button = (name: string) => phone.getByRole("button", { name, exact: true });
const back = () => button("Back").filter({ visible: true }).last().tap();

type Kept = { way: { screen: { on: string; section?: string | null; tab?: { key: string }; inside?: unknown } }[] };
const way = () => phone.evaluate(() => (history.state as Kept).way.map(({ screen }) => [screen.on, screen.section, screen.tab?.key, screen.inside && "inside"].filter(Boolean).join(" ")));
const wayIs = async (...steps: string[]) => {
  let now: string[] = [];
  await waitFor(async () => (now = await way()).join() === steps.join(), { message: `the way is ${steps.join(" > ")}` }).catch((error: unknown) => {
    throw new Error(`${String(error)}, and it is ${now.join(" > ")}`);
  });
  await phone.waitForTimeout(600);
  assert.deepEqual(await way(), steps, "and stays so");
  assert.equal(await phone.locator("[data-pass], [data-copy], .phone-dim").count(), 0, "nothing is left of what moved");
};

let last = 0;
/** So many are told of one by one in so long, and the rest as one. */
const APART_MS = 600;
/** Another chat ends, and what tells of it is there. */
const news = async (space: Workspace = crew.workspaces[0]!) => {
  await phone.waitForTimeout(Math.max(0, last + APART_MS - Date.now()));
  last = Date.now();
  const name = `Trip ${last}`;
  const chat = await makeChat(ask, space, name);
  await write(ask, chat, space.path, `To ${last}`);
  const notice = phone.getByRole("region", { name: "Notifications" }).getByRole("dialog", { name });
  await notice.waitFor();
  return { name, notice, page: `page session:${chat.id}` };
};
/** One that is told of, pressed: its chat is right over the list. */
const pressNews = async (space?: Workspace) => {
  const { name, notice, page } = await news(space);
  await notice.tap();
  await wayIs("list", page);
  await phone.getByText(`To ${last}`).first().waitFor();
  return name;
};
const inServices = async () => {
  await inSide("Services").tap();
  await button("Web").first().tap();
  await wayIs("list", "page place:services", "page place:services inside");
};
const listIsOn = async (row: string) => {
  await wayIs("list");
  await inSide(row).waitFor();
  assert.equal(await side().evaluate((one) => Math.round(one.getBoundingClientRect().left)), 0);
};

test("from inside of Services, a notice's chat goes back to the list: by the button, and by the browser", async () => {
  for (const goes of [back, () => phone.goBack()]) {
    await inServices();
    const name = await pressNews();
    await goes();
    await listIsOn(name);
  }
});

test("the finger takes the chat off the list, and not off how Services was", async () => {
  await inServices();
  const name = await pressNews();
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 420 }] });
  await touch("touchStart", 4);
  for (const x of [20, 60, 120, 200, 260]) await touch("touchMove", x);
  assert.deepEqual(await phone.evaluate(() => [document.querySelector("[data-pass=under]")?.className.includes("win-side"), document.querySelectorAll("[data-copy]").length]), [true, 0]);
  await touch("touchEnd");
  await listIsOn(name);
});

test("over another chat there is only the list under it too, and what is opened in a page still goes back to that page", async () => {
  await inSide("Trips").tap();
  await waitFor(async () => (await way()).length === 2, { message: "the chat is open" });
  const name = await pressNews();
  await back();
  await listIsOn(name);
  await inServices();
  await back();
  await wayIs("list", "page place:services");
  await back();
  await listIsOn(name);
});

test("of another workspace, it goes back to that one's list", async () => {
  const [app, other] = crew.workspaces as [Workspace, Workspace];
  await inServices();
  const name = await pressNews(other);
  await back();
  await listIsOn(name);
  assert.equal(await inSide("Trips").count(), 0);
  await pressNews(app);
  await back();
  await listIsOn("Trips");
});

test("what is typed in a workspace's settings is asked about first, and from the app's it goes at once", async () => {
  await inSide("Workspace settings").tap();
  await phone.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "General", exact: true }).tap();
  await wayIs("list", "settings", "settings general");
  await phone.getByRole("textbox", { name: "Name", exact: true }).fill("Another name");
  await (await news()).notice.tap();
  await phone.getByRole("alertdialog", { name: "Discard changes?" }).waitFor();
  assert.equal((await way()).length, 3);
  await button("Discard").tap();
  await listIsOn("Trips");

  await inSide("Settings").tap();
  await phone.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Devices", exact: true }).tap();
  await wayIs("list", "settings", "settings devices");
  const name = await pressNews();
  await back();
  await listIsOn(name);
});

test("a drawer that is open closes", async () => {
  await inServices();
  await phone.getByRole("button", { name: /^(More|Actions|Options)/ }).filter({ visible: true }).first().tap();
  await phone.locator("[data-drawer][data-open]").waitFor();
  const { name, notice, page } = await news();
  // It is under the drawer, where no finger gets to it. The system's own does the same.
  await notice.evaluate((one: HTMLElement) => one.click());
  await wayIs("list", page);
  assert.equal(await phone.locator("[data-drawer][data-open]").count(), 0);
  await back();
  await listIsOn(name);
});

test("as an app of its own it is the same, in one entry of the history", async () => {
  await phone.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await phone.reload();
  await inSide("Trips").waitFor();
  await phone.getByRole("region", { name: "Notifications" }).waitFor({ state: "attached" });
  const entries = () => phone.evaluate(() => history.length);
  const before = await entries();
  await inServices();
  const name = await pressNews();
  await back();
  await listIsOn(name);
  assert.equal(await entries(), before);
  assert.deepEqual(opened.errors, []);
});
