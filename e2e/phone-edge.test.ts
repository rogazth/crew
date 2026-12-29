// A finger from the left edge takes the screen in front with it, with the one under it seen, and lets go of it here or there. As an app of its own
// on the phone it is all one entry of the history, for the phone has a gesture of its own over any other.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { CDPSession, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let hand: CDPSession;

before(async () => {
  crew = await launchCrew({ repos: ["app"] });
  const workspaceId = crew.workspaces[0]!.id;
  await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name: "Trips", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.request("process_create", { workspaceId, name: "Web", command: "true", cwd: "", env: {}, autoRestart: false });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await side().getByRole("button", { name: "Trips", exact: true }).waitFor();
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const side = () => phone.getByRole("complementary", { name: "Sidebar" });
const inSide = (name: string) => side().getByRole("button", { name, exact: true }).tap();
const button = (name: string) => phone.getByRole("button", { name, exact: true });

type Kept = { way: { screen: { on: string; section?: string | null; tab?: { key: string }; inside?: unknown } }[] };
const way = () => phone.evaluate(() => (history.state as Kept).way.map(({ screen }) => [screen.on, screen.section, screen.tab?.key.split(":")[0], screen.inside && "inside"].filter(Boolean).join(" ")));
const wayIs = async (...steps: string[]) => {
  await phone.waitForTimeout(700);
  assert.deepEqual(await way(), steps);
  await waitFor(async () => (await phone.locator("[data-pass], [data-copy], .phone-dim, [data-shown]:not(.pg)").count()) === 0, { message: "nothing is left of what moved" });
};

const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y = 420) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y }] });
/** From the edge, through `xs`, and it is not let go. */
const drag = async (...xs: number[]) => {
  await touch("touchStart", 4);
  for (const x of xs) {
    await touch("touchMove", x);
    await phone.waitForTimeout(16);
  }
};
const FAR = [20, 60, 100, 140, 180, 220, 260];
const swipe = async (...xs: number[]) => {
  await drag(...(xs.length ? xs : FAR));
  await touch("touchEnd");
};
const leftOf = (what: string) => phone.locator(what).first().evaluate((one) => Math.round(one.getBoundingClientRect().left));

test("the screen goes with the finger, one to one, and the list is seen under it", async () => {
  await inSide("Trips");
  await wayIs("list", "page session");
  await drag(20, 60, 120, 200);
  assert.equal(await leftOf(".win-main"), 196, "as far as the finger went");
  const { x, seen } = await side().evaluate((one) => ({ x: one.getBoundingClientRect().left, seen: getComputedStyle(one).visibility }));
  assert.ok(x < 0 && x > -117 && seen === "visible", `the list is ${x} from its place, ${seen}`);
  assert.ok(Number(await phone.locator(".win-side > .phone-dim").evaluate((one) => getComputedStyle(one).opacity)) > 0, "and darker");
  await touch("touchMove", 260);
  await touch("touchEnd");
  await wayIs("list");
  assert.equal(await leftOf(".win-side"), 0);
});

test("let go near, or on the way back, it stays; and quickly, it goes from anywhere", async () => {
  await inSide("Trips");
  await wayIs("list", "page session");
  await drag(12, 30, 50);
  await phone.waitForTimeout(150);
  await touch("touchEnd");
  await wayIs("list", "page session");
  assert.equal(await leftOf(".win-main"), 0);
  await swipe(60, 140, 240, 300, 220, 140, 80);
  await wayIs("list", "page session");
  await swipe(20, 60, 110);
  await wayIs("list");
});

test("down first, or from the middle, it is not the screen's", async () => {
  await inSide("Trips");
  await wayIs("list", "page session");
  await touch("touchStart", 4, 300);
  for (const at of [20, 60, 120]) await touch("touchMove", 4 + at / 4, 300 + at);
  await touch("touchMove", 200, 420);
  assert.equal(await leftOf(".win-main"), 0);
  await touch("touchEnd");
  await touch("touchStart", 120);
  for (const x of FAR) await touch("touchMove", 120 + x / 2);
  assert.equal(await leftOf(".win-main"), 0);
  await touch("touchEnd");
  await wayIs("list", "page session");
  await swipe();
  await wayIs("list");
});

test("a section goes back to the settings, the app's and the workspace's, and those to the list", async () => {
  for (const [name, section] of [
    ["Settings", "Devices"],
    ["Workspace settings", "General"],
  ] as const) {
    await inSide(name);
    await phone.getByRole("navigation", { name }).getByRole("button", { name: section, exact: true }).tap();
    await wayIs("list", "settings", `settings ${section.toLowerCase()}`);
    await swipe();
    await wayIs("list", "settings");
    await phone.getByRole("navigation", { name }).waitFor();
    await swipe();
    await wayIs("list");
  }
});

test("what was changed and not saved is asked about once the page is in its place again", async () => {
  await inSide("Services");
  await button("Web").first().tap();
  await phone.waitForTimeout(700);
  assert.equal((await way()).length, 3);
  await phone.getByRole("textbox", { name: "Name", exact: true }).fill("Another name");
  await swipe();
  await phone.getByText("Discard your changes?", { exact: true }).waitFor();
  assert.equal((await way()).length, 3);
  await phone.waitForTimeout(500);
  await button("Discard").tap();
  await phone.getByRole("heading", { name: "Services", level: 1 }).waitFor();
  await phone.waitForTimeout(700);
  assert.equal((await way()).length, 2);
  await swipe();
  await wayIs("list");
});

test("as an app of its own there is no history for the phone to go through, and it goes back all the same", async () => {
  await phone.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await phone.reload();
  await side().getByRole("button", { name: "Trips", exact: true }).waitFor();
  const entries = () => phone.evaluate(() => history.length);
  const before = await entries();
  await inSide("Services");
  await button("Web").first().tap();
  await phone.waitForTimeout(700);
  assert.deepEqual([(await way()).length, await entries()], [3, before]);
  await swipe();
  await phone.waitForTimeout(700);
  assert.equal((await way()).length, 2);
  await phone.getByRole("button", { name: "Back", exact: true }).filter({ visible: true }).last().tap();
  await wayIs("list");
  assert.equal(await entries(), before);
  assert.deepEqual(opened.errors, []);
});
