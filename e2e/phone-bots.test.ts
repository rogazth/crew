// The bots of the list with a finger, as the icons of a phone's own home: held it comes up, moved it goes along, and let go of where it was
// it opens its menu. A finger that moves before scrolls, and one that taps opens the chat.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { CDPSession, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { shotOf } from "./pictures.ts";

type At = { x: number; y: number };
const NAMES = ["Ada", "Bea", "Cleo", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jan", "Kai", "Lou", "Max", "Ned"];

let crew: Crew;
let opened: Phone;
let phone: Page;
let hand: CDPSession;

before(async () => {
  crew = await launchCrew();
  for (const name of NAMES) await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await bot("Ned").waitFor();
});
after(async () => {
  await opened?.close();
  await crew?.close();
});

const bot = (name: string) => phone.locator(`.win-list [data-bot][aria-label="${name}"]`);
const menu = () => phone.locator("[role=menu][data-open]");
const list = () => phone.locator(".win-list");
const scrolled = () => list().evaluate((one) => one.scrollTop);
const stand = () => phone.evaluate(() => ["cells", "rows"].map((part) => [...document.querySelectorAll(`[data-bot-${part}] > *`)].map((one) => one.ariaLabel).join(" ")).join(" | "));
const stands = (said: string) => waitFor(async () => (await stand()) === said, { message: `the bots stand as "${said}"` });
const isHeld = async () => (await phone.locator(".bot-held").count()) > 0;
const settled = () => waitFor(async () => (await phone.locator(".bot-held, .bot-mark, [data-lifted]").count()) === 0, { message: "it lands" });

const middle = async (name: string): Promise<At> => {
  const { x, y, width, height } = (await bot(name).boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
};
/** All the fingers there are, where they are now. */
const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", ...fingers: At[]) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: fingers.map((at, id) => ({ ...at, id })) });
async function go(from: At, to: At) {
  for (let step = 1; step <= 8; step++) {
    await touch("touchMove", { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 });
    await phone.waitForTimeout(16);
  }
}
/** A finger that stays on it until it comes up. */
async function lift(name: string): Promise<At> {
  const at = await middle(name);
  await touch("touchStart", at);
  await phone.locator(".bot-held").waitFor();
  return at;
}
async function drag(name: string, to: At) {
  await go(await lift(name), to);
  await touch("touchEnd");
  await settled();
}
const down = ({ x, y }: At, by: number): At => ({ x, y: y + by });
const REST = NAMES.join(" ");

test("a finger that moves scrolls, and lifts nothing", async () => {
  const at = await middle("Hal");
  await touch("touchStart", at);
  await go(at, down(at, -200));
  // It stays there longer than what lifts one.
  await phone.waitForTimeout(700);
  assert.equal(await isHeld(), false);
  await touch("touchEnd");
  assert.ok((await scrolled()) > 100);
  assert.equal(await menu().count(), 0);
  await stands(` | ${REST}`);
  await list().evaluate((one) => (one.scrollTop = 0));
});

test("held it comes up with no menu, which opens as it is let go of", async () => {
  await lift("Bea");
  await phone.waitForTimeout(700);
  assert.equal(await isHeld(), true);
  assert.equal(await menu().count(), 0, "nothing opens under the finger");
  await touch("touchEnd");
  await menu().getByRole("menuitem", { name: "Pin to top" }).waitFor();
  await settled();
  await stands(` | ${REST}`);
  await phone.evaluate(() => history.back());
  await menu().waitFor({ state: "hidden" });
  assert.equal(await phone.locator(".win").getAttribute("data-peek"), "yes", "nor does it open the chat");
});

test("it is taken to the featured ones, put in order there and in the list, and out again", async () => {
  const from = await lift("Cleo");
  const top = down(await middle("Ada"), -60);
  await go(from, top);
  await phone.locator('.bot-held[data-as="cell"]').waitFor();
  assert.equal(await scrolled(), 0, "the list stays under it");
  await shotOf(phone, "bots-up-390");
  await touch("touchEnd");
  await settled();
  await stands("Cleo | Ada Bea Dan Eve Fay Gus Hal Ivy Jan Kai Lou Max Ned");
  assert.equal(await menu().count(), 0);

  await drag("Dan", await middle("Cleo"));
  await stands("Dan Cleo | Ada Bea Eve Fay Gus Hal Ivy Jan Kai Lou Max Ned");
  await drag("Dan", await middle("Cleo"));
  await stands("Cleo Dan | Ada Bea Eve Fay Gus Hal Ivy Jan Kai Lou Max Ned");

  const at = await lift("Ada");
  await go(at, down(at, 60));
  const [mark, row] = [(await phone.locator(".bot-mark").boundingBox())!, (await bot("Eve").boundingBox())!];
  assert.ok(Math.abs(mark.y + mark.height - row.y) < 2, "its place is marked, before the next one");
  await shotOf(phone, "bots-row-390");
  await touch("touchEnd");
  await settled();
  await stands("Cleo Dan | Bea Ada Eve Fay Gus Hal Ivy Jan Kai Lou Max Ned");

  await drag("Cleo", await middle("Eve"));
  await stands("Dan | Bea Ada Cleo Eve Fay Gus Hal Ivy Jan Kai Lou Max Ned");
});

test("near the end the list goes on by itself", async () => {
  await drag("Bea", { x: 200, y: 838 });
  const before = await stand();
  const from = await lift("Dan");
  await go(from, { x: 200, y: 838 });
  await waitFor(async () => (await scrolled()) > 40, { message: "it scrolls" });
  await waitFor(async () => list().evaluate((one) => one.scrollTop + one.clientHeight >= one.scrollHeight - 1), { message: "down to its end" });
  await touch("touchEnd");
  await settled();
  assert.notEqual(await stand(), before);
  await waitFor(async () => (await stand()).endsWith(" Dan"), { message: "it is the last" });
  await list().evaluate((one) => (one.scrollTop = 0));
});

test("another finger, the system, or another app in front puts it back", async () => {
  const before = await stand();
  const at = await lift("Eve");
  const over = down(at, 120);
  await go(at, over);
  await touch("touchStart", over, { x: 40, y: 700 });
  await settled();
  await touch("touchMove", down(over, -200), { x: 40, y: 700 });
  assert.equal(await scrolled(), 0, "nor does the finger that stays scroll");
  await touch("touchEnd");

  await go(await lift("Eve"), over);
  await touch("touchCancel");
  await settled();

  await go(await lift("Eve"), over);
  await phone.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await settled();
  await touch("touchEnd");
  assert.equal(await stand(), before);
  assert.equal(await menu().count(), 0);
  assert.equal(await phone.locator(".win").getAttribute("data-peek"), "yes");
});

test("a tap opens the chat, and with one behind the edge is no way back for the finger that lifted a bot", async () => {
  const { x, y } = await middle("Eve");
  await phone.touchscreen.tap(x, y);
  // That of the screen in front: as one goes and the other comes, both are seen.
  const back = phone.locator("button.phone-back:not([inert] *)").filter({ visible: true });
  await back.waitFor();
  await back.tap();
  await waitFor(async () => (await phone.locator(".win").getAttribute("data-peek")) === "yes", { message: "the list is back" });
  await phone.locator("[data-pass]").first().waitFor({ state: "detached" });
  const from = { x: 18, y };
  await touch("touchStart", from);
  await phone.locator(".bot-held").waitFor();
  await go(from, { x: 260, y });
  assert.equal(await phone.locator("[data-pass]").count(), 0);
  assert.equal(await isHeld(), true);
  await touch("touchEnd");
  await settled();
  assert.deepEqual(opened.errors, []);
});
