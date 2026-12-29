// A finger on a phone: what it taps is not left pointed at, and the talk of a chat ends where the composer starts, with the way back to
// its end over it, taking no room. The lines of what was done are pressed one at a time.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;

before(async () => {
  crew = await launchCrew();
  const id = (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Long talk", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  const ran = (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Ran things", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    for (let at = 1; at <= 60; at++) insert.run(id, at, `${id}-${at}`, at % 2 ? "user" : "assistant", at % 2 ? `Question ${at}` : `Answer ${at}, with as many words as it takes to be more than one line on a phone.`, Date.now() - (60 - at) * 1000);
    const step = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    [
      ["user", "Run them", {}],
      ["reasoning", "One and then the other", {}],
      ...["one", "two"].map((name) => ["tool", name, { tool: { callId: name, name: "Bash", title: name, status: "completed", detail: { kind: "command", command: name, output: name } } }] as const),
      ["assistant", "Both ran.", {}],
    ].forEach(([role, text, extra], at) => step.run(ran, at + 1, `${ran}-${at}`, role as string, text as string, Date.now(), JSON.stringify(extra)));
    database.close();
  });
  opened = await openPhone(crew);
  phone = opened.page;
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

/** The list is in front, and nothing is going: as one screen goes over another both are seen. */
const toList = () =>
  waitFor(
    async () => {
      if ((await phone.locator("[data-pass]").count()) > 0) return false;
      if (await phone.evaluate(() => (history.state as { way: unknown[] }).way.length === 1)) return true;
      await phone.goBack();
      return false;
    },
    { message: "the list" },
  );

const row = () => phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Long talk", exact: true });

/** The chat in front, from the list or from wherever it was left. */
const openChat = async () => {
  const back = phone.getByRole("button", { name: "Back", exact: true });
  if (!(await back.isVisible())) await row().tap();
  await back.waitFor();
  await phone.locator(".talk-row").last().waitFor();
};

/** How each thing that says :hover in the CSS looks, of what was tapped and what is around it. */
const looks = (of: ReturnType<typeof row>) =>
  of.evaluate((one) => {
    const style = getComputedStyle(one);
    return [style.backgroundColor, style.color, style.boxShadow, style.opacity].join(" ");
  });

/** Every `:hover` of the page that would hold here: in a rule, outside a media that shuts it for a finger. */
const held = () =>
  phone.evaluate(() => {
    const found: string[] = [];
    const walk = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
        if (rule instanceof CSSStyleRule && /(?<!\\):hover(?![\w-])/.test(rule.selectorText)) found.push(rule.selectorText);
        if ("cssRules" in rule) walk(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules);
    return found;
  });

test("a tap on a row and on a button leaves no hover on them", async () => {
  await row().waitFor();
  assert.ok(await phone.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches));
  assert.deepEqual(await held(), [], "no rule of the page holds :hover for a finger");
  await openChat();
  const back = phone.getByRole("button", { name: "Back", exact: true });
  await back.tap();
  await back.waitFor({ state: "hidden" });
  // The row is now the one that is open, which looks its own way: as it is left by the tap is how it is once the finger is elsewhere.
  const left = await looks(row());
  await phone.getByText("Sessions", { exact: true }).tap();
  assert.equal(await looks(row()), left, "the tap left nothing on the row");
  await openChat();
  const add = phone.locator(".win-main").getByRole("button", { name: "Add", exact: false }).first();
  const rest = await looks(add);
  await add.tap();
  // Escape before the menu has taken the focus goes past it.
  await waitFor(() => phone.evaluate(() => document.activeElement?.closest("[role=menu]") !== null), { message: "its menu has the keys" });
  await phone.keyboard.press("Escape");
  await waitFor(async () => (await add.getAttribute("aria-expanded")) !== "true", { message: "its menu is closed" });
  await waitFor(async () => (await looks(add)) === rest, { message: "the button is as before it was tapped" });
});

const measure = () =>
  phone.evaluate(() => {
    const box = (of: string) => document.querySelector(`.win-main ${of}`)!.getBoundingClientRect();
    const view = box(".talk-view");
    return { view: view.bottom, writer: box(".writer").top, last: [...document.querySelectorAll(".win-main .talk-row")].at(-1)!.getBoundingClientRect().bottom };
  });

test("the talk ends where the composer starts, and the way to its end takes no room", async () => {
  await openChat();
  await waitFor(async () => (await measure()).view === (await measure()).writer, { message: `they meet: ${JSON.stringify(await measure())}` });
  const at = await measure();
  console.log("gap", at.writer - at.view, "under the last", at.writer - at.last);
  assert.ok(at.writer - at.last >= 24, "the last thing said is clear of it");
  const view = phone.locator(".win-main .talk-view");
  await view.evaluate((one) => (one.scrollTop -= 600));
  const way = phone.getByRole("button", { name: "Go to the end" });
  await phone.locator(".talk-end[data-on]").waitFor();
  const shown = await measure();
  assert.equal(shown.view, at.view, "it showing moves nothing");
  assert.equal(await phone.locator(".talk-end").evaluate((one) => getComputedStyle(one).position), "absolute");
  if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, "chat-fade-390.png") });
  await way.tap();
  await phone.locator(".talk-end:not([data-on])").waitFor({ state: "attached" });
  assert.equal((await measure()).view, at.view);
  if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, "chat-abajo-390.png") });
  assert.deepEqual(opened.errors, []);
});

test("the composer goes with the keyboard, and with it the end of the talk, or nothing of what is read further up", async () => {
  await openChat();
  await phone.evaluate(() => {
    // As an iPhone does: the window is as high as it was, and what is seen of it is said once the keyboard is up.
    const seen = window.visualViewport!;
    let up = false;
    Object.defineProperty(seen, "height", { configurable: true, get: () => window.innerHeight - (up ? 336 : 0) });
    (window as unknown as { keyboard: (on: boolean) => void }).keyboard = (on) => {
      up = on;
      seen.dispatchEvent(new Event("resize"));
    };
  });
  type Seen = { foot: number; end: number; read: number };
  const watch = async (on: boolean): Promise<Seen[]> => {
    await phone.evaluate(() => {
      const view = document.querySelector(".win-main .talk-view")!;
      const rows = [...view.querySelectorAll(".talk-row")];
      const edge = view.getBoundingClientRect().top;
      const read = rows.find((row) => row.getBoundingClientRect().bottom > edge)!;
      const foot = document.querySelector(".win-main .chat-foot")!;
      const seen: Seen[] = [];
      let going = true;
      const look = () => {
        seen.push({ foot: foot.getBoundingClientRect().top, end: rows.at(-1)!.getBoundingClientRect().bottom, read: read.getBoundingClientRect().top });
        if (going) requestAnimationFrame(look);
      };
      look();
      (window as unknown as { stopLooking: () => Seen[] }).stopLooking = () => {
        going = false;
        return seen;
      };
    });
    await phone.evaluate((up) => {
      const field = document.querySelector<HTMLElement>(".win-main .chat-foot :is(textarea, [contenteditable=true])")!;
      if (up) field.focus();
      else field.blur();
      (window as unknown as { keyboard: (on: boolean) => void }).keyboard(up);
    }, on);
    await phone.waitForTimeout(900);
    return phone.evaluate(() => (window as unknown as { stopLooking: () => Seen[] }).stopLooking());
  };
  const wide = (all: number[]) => Math.max(...all) - Math.min(...all);
  for (const place of ["at its end", "further up"]) {
    if (place === "further up") {
      await phone.locator(".win-main .talk-view").evaluate((view) => {
        view.dispatchEvent(new Event("wheel"));
        view.scrollTop -= 500;
      });
      await phone.waitForTimeout(300);
    }
    for (const on of [true, false]) {
      const seen = await watch(on);
      const what = `${place}, the keyboard ${on ? "comes" : "goes"}`;
      const way = seen.at(-1)!.foot - seen[0]!.foot;
      assert.ok(Math.abs(way + (on ? 336 : -336)) <= 40, `${what}: the composer ends beside it: ${way}`);
      assert.ok(new Set(seen.map(({ foot }) => Math.round(foot))).size > 3, `${what}: it goes there, and does not jump`);
      const still = place === "at its end" ? seen.map(({ foot, end }) => foot - end) : seen.map(({ read }) => read);
      assert.ok(wide(still) <= 1.5, `${what}: ${wide(still)}`);
    }
  }
  assert.deepEqual(opened.errors, []);
});

test("a finger that takes the talk down to the composer puts the keyboard away, and not before it is there", async () => {
  await openChat();
  const field = phone.locator(".win-main .chat-foot :is(textarea, [contenteditable=true])").first();
  const keyboard = (on: boolean) => phone.evaluate((up) => (window as unknown as { keyboard: (on: boolean) => void }).keyboard(up), on);
  const foot = () => phone.locator(".win-main .chat-foot").evaluate((one) => one.getBoundingClientRect().top);
  const written = () => field.evaluate((one) => one.contains(document.activeElement));
  const low = await foot();
  await field.focus();
  await keyboard(true);
  await phone.waitForTimeout(900);
  const high = await foot();
  assert.ok(high < low - 200, "the composer is over the keyboard");
  const hand = await phone.context().newCDPSession(phone);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: 195, y }] });
  await touch("touchStart", 200);
  await touch("touchMove", high - 20);
  assert.equal(await written(), true, "it stays until the finger is there");
  await touch("touchMove", high + 10);
  await waitFor(async () => !(await written()), { message: "nothing is written in" });
  await keyboard(false);
  await touch("touchEnd");
  await waitFor(async () => Math.abs((await foot()) - low) < 2, { message: "the composer is down again" });
  assert.deepEqual(opened.errors, []);
});

test("in Providers an account's name is read whole beside what can be done with it", async () => {
  const back = phone.getByRole("button", { name: "Back", exact: true });
  if (await back.isVisible()) await back.tap();
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).tap();
  await phone.getByRole("button", { name: "Providers", exact: true }).tap();
  const tray = phone.getByRole("region", { name: "Claude", exact: true });
  await tray.waitFor();
  const cut = () => tray.evaluate((one) => [...one.querySelectorAll("span")].filter((span) => getComputedStyle(span).textOverflow === "ellipsis" && span.scrollWidth > span.clientWidth).map((span) => span.textContent));
  if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, "providers-390.png") });
  assert.deepEqual(await cut(), []);
});

test("a row of the search, a field and a small button take a thumb: 44 of the screen", async () => {
  const list = phone.getByRole("complementary", { name: "Sidebar" });
  const add = list.getByRole("button", { name: "New", exact: true });
  await toList();
  await add.tap();
  await phone.locator("[role=menuitem]", { hasText: "New bot" }).tap();
  const form = phone.getByRole("dialog", { name: "New bot" });
  assert.ok((await form.getByRole("textbox", { name: "Name" }).boundingBox())!.height >= 44, "a field");
  const close = await form.getByRole("button", { name: "Close", exact: true }).elementHandle();
  // Drawn smaller, it is still the one under a thumb 21 from its middle, up and down.
  const reached = () =>
    close!.evaluate((one) => {
      const { x, y, width, height } = one.getBoundingClientRect();
      return [-21, 21].every((off) => one.contains(document.elementFromPoint(x + width / 2, y + height / 2 + off)));
    });
  await waitFor(reached, { message: "the button that closes it" });
  await phone.goBack();
  await form.waitFor({ state: "detached" });
  await list.getByRole("button", { name: "Search", exact: true }).tap();
  const option = phone.getByRole("option").filter({ visible: true }).first();
  await option.waitFor();
  assert.ok((await option.boundingBox())!.height >= 44, "a row of the search");
  assert.deepEqual(opened.errors, []);
});

test("the line of what was done takes a finger past its edges, and each of those it opens has 44 of its own", async () => {
  await phone.goto(phone.url().split("#")[0]!);
  await phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Ran things", exact: true }).tap();
  const line = phone.locator("button.talk-work");
  await line.waitFor();
  /** How far up and down from its middle it is still the one under a finger. */
  const reach = (of: typeof line) =>
    of.evaluate((one) => {
      const { x, y, height } = one.getBoundingClientRect();
      return [-21, 21].every((off) => one.contains(document.elementFromPoint(x + 20, y + height / 2 + off)));
    });
  assert.equal((await line.boundingBox())!.height, 28, "it is drawn as it was");
  await waitFor(() => reach(line), { message: "it takes 44" });
  await line.tap();
  const steps = phone.locator(".talk-steps > li > button");
  await waitFor(async () => (await steps.count()) > 1, { message: "what it did" });
  for (const step of await steps.all()) await waitFor(() => reach(step), { message: "each takes 44" });
  assert.deepEqual(opened.errors, []);
});

test("a row of Files and how its search matches take a thumb", async () => {
  const add = phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "New", exact: true });
  await toList();
  // What was open over it is still leaving.
  await waitFor(async () => (await phone.getByRole("dialog").count()) === 0, { message: "nothing over the list" });
  await add.tap();
  await phone.getByRole("menuitem", { name: "New tab" }).tap();
  await phone.getByRole("toolbar", { name: "Open" }).getByRole("button", { name: "Files" }).tap();
  const row = phone.getByRole("treeitem").first();
  await row.waitFor();
  assert.ok((await row.boundingBox())!.height >= 44, "a row");
  const match = await phone.getByRole("button", { name: "Match case" }).elementHandle();
  const reached = () =>
    match!.evaluate((one) => {
      const { x, y, width, height } = one.getBoundingClientRect();
      const [left, top] = [x + width / 2, y + height / 2];
      return [
        [0, -21],
        [0, 21],
        [-21, 0],
        [21, 0],
      ].every(([across, down]) => one.contains(document.elementFromPoint(left + across!, top + down!)));
    });
  await waitFor(reached, { message: "how it matches" });
  assert.deepEqual(opened.errors, []);
});
