// A chat on a phone that still goes by itself after the finger left it, and what goes somewhere in it: the button to the end. This browser
// goes on by itself too, for most of a second, and gives a tap in that time no click. It does stop where the page writes, though, and Safari
// does not: the page acts that out, and writes its own place over any other, frame after frame, until the view cannot scroll. That Safari
// does stop then has to be seen on an iPhone.
import assert from "node:assert/strict";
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
let hand: CDPSession;
let id: string;

before(async () => {
  crew = await launchCrew();
  id = (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Long talk", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    database.exec("BEGIN");
    for (let at = 1; at <= 400; at++) insert.run(id, at, `${id}-${at}`, at % 2 ? "user" : "assistant", at % 2 ? `Question ${at}` : `Answer ${at}, with as many words as it takes to be more than one line on a phone, so that there is something to go through.`, Date.now() - (400 - at) * 1000);
    database.exec("COMMIT");
    database.close();
  });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Long talk", exact: true }).tap();
  await phone.locator(".talk-row").last().waitFor();
  await waitFor(async () => (await left()) <= 1, { message: "it opens at its end" });
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const view = () => phone.locator(".win-main .talk-view");
const left = () => view().evaluate((one) => one.scrollHeight - one.clientHeight - one.scrollTop);

const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined || y === undefined ? [] : [{ x, y }] });

/** A finger that throws the chat down, and lets go of it as it goes. */
async function fling() {
  await touch("touchStart", 200, 200);
  for (let y = 230; y <= 560; y += 55) await touch("touchMove", 200, y);
  await touch("touchEnd");
}

/** The same, and it goes on over whatever is written, as in Safari. */
async function flingAsSafari() {
  await fling();
  await view().evaluate((one) => {
    let at = one.scrollTop;
    let frames = 240;
    const goOn = () => {
      if (getComputedStyle(one).overflowY === "hidden" || frames-- === 0) return;
      one.scrollTop = at -= 12;
      requestAnimationFrame(goOn);
    };
    goOn();
  });
  // From the end, for what was said before is put over it as it goes.
  const at = await left();
  await waitFor(async () => (await left()) > at + 30, { message: "it goes on by itself" });
}

const button = () => phone.getByRole("button", { name: "Go to the end" });

/** How far it goes by itself in a few frames. */
const going = () =>
  view().evaluate(async (one) => {
    const at = one.scrollTop;
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
    return at - one.scrollTop;
  });

/** Presses the button while the chat does go: a busy machine may be late for it, and throws it again. */
async function pressAsItGoes(press: (x: number, y: number) => Promise<unknown>) {
  await phone.locator(".talk-end").waitFor({ state: "attached" });
  const { x, y } = await phone.locator(".talk-end").evaluate((one) => {
    const box = one.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  for (let time = 0; time < 5; time++) {
    await fling();
    await phone.locator(".talk-end[data-on]").waitFor();
    if ((await going()) > 12) return press(x, y);
  }
  assert.fail("it never went by itself");
}

/** Whether it is there now, and still is a moment later. */
async function staysAtEnd(message: string) {
  await phone.waitForTimeout(100);
  for (let look = 0; look < 12; look++) {
    assert.ok((await left()) <= 1, `${message}: ${await left()} left`);
    await phone.waitForTimeout(100);
  }
}

test("a tap on the button to the end while the chat goes by itself takes it there", async () => {
  await pressAsItGoes(async (x, y) => {
    await touch("touchStart", x, y);
    await touch("touchEnd");
  });
  await staysAtEnd("it is at the end");
  assert.deepEqual(opened.errors, []);
});

test("a finger that goes off the button takes it nowhere", async () => {
  await pressAsItGoes(async (x, y) => {
    await touch("touchStart", x, y);
    await touch("touchMove", x + 20, y);
    await touch("touchEnd");
  });
  await phone.waitForTimeout(400);
  assert.ok((await left()) > 240, `${await left()} left`);
  await button().focus();
  await phone.keyboard.press("Enter");
  await staysAtEnd("a key does");
});

test("the button to the end stops what still goes, and stays there with what comes", async () => {
  await flingAsSafari();
  await button().tap();
  await staysAtEnd("it is at the end");
  await crew.request("turn_start", { sessionId: id, cwd: crew.workspaces[0]!.path, text: "perfstream 12 60 4" });
  await phone.getByText("perfstream 12 60 4").waitFor();
  await staysAtEnd("and follows what is said");
  await waitFor(async () => (await phone.locator(".talk-row").last().textContent())!.length > 100, { message: "it answers" });
  assert.ok((await left()) <= 1);
  assert.deepEqual(opened.errors, []);
});

test("the finger has it again right after", async () => {
  await flingAsSafari();
  assert.ok((await left()) > 300);
  await phone.waitForTimeout(400);
  assert.ok((await left()) > 300, "nothing takes it back to the end");
  assert.equal(await view().evaluate((one) => one.style.overflow + one.style.overflowY), "");
});
