// The viewer of pictures under a finger, as a phone's own: aside to the next one, down to close, two fingers to zoom, and a tap for the picture alone.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { CDPSession, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let cdp: CDPSession;

const COLORS = { One: "tomato", Two: "seagreen", Three: "royalblue" };

before(async () => {
  crew = await launchCrew();
  const workspaceId = crew.workspaces[0]!.id;
  const shots = path.join(crew.root, "shots");
  await mkdir(shots);
  for (const [name, color] of Object.entries(COLORS))
    await writeFile(path.join(shots, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${color}"/></svg>`);
  const ids: string[] = [];
  for (const name of ["Album", "Alone"]) ids.push((await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id);
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const written = (names: string[]) => names.map((name) => `![${name}](${shots}/${name}.svg)`).join("\n\n");
    [written(Object.keys(COLORS)), written(["Two"])].forEach((text, at) => {
      insert.run(ids[at]!, 1, `${ids[at]}-1`, "user", "Show me", Date.now() - 2000, "{}");
      insert.run(ids[at]!, 2, `${ids[at]}-2`, "assistant", text, Date.now() - 1000, "{}");
    });
    database.close();
  });
  opened = await openPhone(crew);
  phone = opened.page;
  cdp = await phone.context().newCDPSession(phone);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

type At = [x: number, y: number];
let clock = 0;
/** `after`: how long after the last one it says it was, in ms, so a finger is as fast on a busy machine. Without it, when it is. */
const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: At[], after?: number) => {
  clock = after === undefined ? Math.max(clock, Date.now()) : clock + after;
  return cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })), timestamp: clock / 1000 });
};
/** Fingers from some places to others, a frame at a time. They stay down unless they are `lifted`. */
async function drag(from: At[], to: At[], { steps = 8, lifted = true } = {}) {
  await touch("touchStart", from);
  for (let step = 1; step <= steps; step += 1) {
    await touch("touchMove", from.map(([x, y], at): At => [x + ((to[at]![0] - x) * step) / steps, y + ((to[at]![1] - y) * step) / steps]), 16);
    await phone.waitForTimeout(16);
  }
  if (lifted) await touch("touchEnd", [], 16);
}
const tap = async (x: number, y: number) => {
  await touch("touchStart", [[x, y]]);
  await touch("touchEnd", []);
};

const viewer = () => phone.locator(".viewer");
const button = (name: string) => phone.getByRole("button", { name, exact: true });
const box = async (what: string) => (await phone.locator(what).boundingBox())!;
const isOn = (name: string) => waitFor(async () => (await viewer().getAttribute("aria-label")) === name, { message: `${name} is looked at` });
/** In its place, and whole. */
const rests = () =>
  waitFor(
    async () => {
      const { x, width } = await box(".viewer-hold");
      return Math.abs(x) < 0.5 && Math.abs(width - 390) < 0.5;
    },
    { message: "the picture is in its place" },
  );
const isGone = () => waitFor(async () => (await viewer().count()) === 0, { message: "the viewer is closed" });

async function goTo(name: string) {
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).tap();
  await phone.getByRole("log", { name: "Conversation" }).waitFor();
}
async function look(name: string) {
  await button(`Open ${name}`).tap();
  await isOn(name);
  await rests();
}

test("a finger takes the picture aside, with the one beside it coming in, and lets go of it in one or the other", async () => {
  await goTo("Album");
  await look("One");
  assert.equal(await button("Next picture").count(), 0);
  await drag([[300, 400]], [[180, 400]], { lifted: false });
  const [here, next] = [await box(".viewer-hold"), await box(".viewer-beside")];
  // It started to follow once it knew which way.
  assert.ok(here.x < -100 && here.x >= -120, `it is at ${here.x}`);
  assert.equal(Math.round(next.x - here.x - here.width), 24);
  // A finger that rests throws nothing.
  await phone.waitForTimeout(120);
  await touch("touchEnd", []);
  await rests();
  await isOn("One");

  await drag([[300, 400]], [[60, 400]]);
  await isOn("Two");
  await viewer().getByText("2 of 3", { exact: true }).waitFor();
  assert.equal(await phone.locator(".viewer-late").count(), 0);
  await rests();
  // Short and quick, one after the other.
  await drag([[300, 400]], [[240, 400]], { steps: 3 });
  await isOn("Three");
  await drag([[100, 400]], [[160, 400]], { steps: 3 });
  await isOn("Two");
  await drag([[100, 400]], [[160, 400]], { steps: 3 });
  await isOn("One");
  await rests();
  // There is none before the first: it gives, and comes back.
  await drag([[60, 400]], [[360, 400]], { lifted: false });
  const { x } = await box(".viewer-hold");
  assert.ok(x > 40 && x < 160, `it gives ${x}`);
  await touch("touchEnd", []);
  await rests();
  await isOn("One");
});

test("a tap leaves the picture alone, and two zoom", async () => {
  const head = () => phone.locator(".viewer-head").isVisible();
  await tap(200, 400);
  await waitFor(async () => !(await head()), { message: "it is alone" });
  await tap(200, 400);
  await waitFor(head, { message: "what is said of it is back" });
  await tap(200, 400);
  await phone.waitForTimeout(60);
  await tap(200, 400);
  await waitFor(async () => (await box(".viewer-hold")).width > 900, { message: "it is close" });
  await phone.waitForTimeout(300);
  // Up close a finger moves it, up to its edge, and goes to no other.
  await drag([[350, 400]], [[20, 400]]);
  await drag([[350, 400]], [[20, 400]]);
  await waitFor(async () => {
    const { x, width } = await box(".viewer-hold");
    return Math.abs(x + width - 390) < 1;
  }, { message: "it is at its edge" });
  await isOn("One");
  await tap(200, 400);
  await phone.waitForTimeout(60);
  await tap(200, 400);
  await rests();
  assert.ok(await head());
});

test("two fingers zoom around what is between them", async () => {
  await drag([[150, 400], [250, 400]], [[100, 400], [300, 400]]);
  await waitFor(async () => Math.abs((await box(".viewer-hold")).width - 780) < 2, { message: "it is twice as large" });
  await drag([[50, 400], [350, 400]], [[170, 400], [230, 400]]);
  await rests();
});

test("lowered it closes and goes back to its place, and the chat stays", async () => {
  await drag([[200, 400]], [[200, 440]], { lifted: false });
  await phone.waitForTimeout(120);
  await touch("touchEnd", []);
  await rests();
  await isOn("One");
  await drag([[200, 300]], [[220, 520]], { lifted: false });
  const { y, width } = await box(".viewer-hold");
  assert.ok(y > 400 && width < 380);
  assert.ok(Number(await viewer().evaluate((one) => getComputedStyle(one, "::before").opacity)) < 0.7);
  await touch("touchEnd", []);
  await isGone();
  await button("Open One").waitFor();
  assert.equal(await phone.locator("img").evaluateAll((all) => all.filter((one) => (one as HTMLElement).style.visibility === "hidden").length), 0);
});

test("the way back closes the picture, and then the chat", async () => {
  await look("Two");
  await phone.goBack();
  await isGone();
  await button("Open Two").waitFor();
  await look("Two");
  await button("Close").tap();
  await isGone();
  // It left no step behind.
  await phone.waitForTimeout(300);
  await button("Back").tap();
  await goTo("Alone");
});

test("one that is alone goes nowhere, and says no number", async () => {
  await look("Two");
  assert.equal(await viewer().getByText(/ of /).count(), 0);
  await drag([[300, 400]], [[60, 400]]);
  await rests();
  await isOn("Two");
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await drag([[300, 400]], [[200, 400]]);
  // The chat behind it has its own: what fades its ends goes with the scroll.
  assert.equal(await viewer().evaluate((all) => all.getAnimations({ subtree: true }).length), 0);
  await rests();
  await drag([[200, 300]], [[200, 600]]);
  await isGone();
  assert.deepEqual(opened.errors, []);
});
