// Who works for a chat, against the real daemon: a deck of cards under the writer that says how many are at what, opens the menu of them, the
// same as the composer's other menus.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork, type Agent } from "./agents.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";
import { picturesOf } from "./pictures.ts";

let crew: Crew;
let boss: Agent;

before(async () => {
  crew = await launchCrew();
  boss = await agentAtWork(crew, { name: "Planner", kind: "terminal" });
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const chip = () => page().locator(".deck-chip:not([data-gone])");
const sheet = () => crew.window.getByRole("dialog", { name: "Subagents" });
const names = () => sheet().locator("[data-mate]").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).title));
const says = (words: string) => waitFor(async () => (await chip().count()) === 1 && (await chip().getAttribute("aria-label")) === words, { message: `the tray says "${words}"` });
/** The words have gone to where they belong. A light three words wide, or a move that did not come back, leaves a word of room before "working". */
const sits = async () => {
  await chip().evaluate((one) => Promise.all(one.getAnimations({ subtree: true }).flatMap((move) => (move.effect?.getTiming().iterations === Infinity ? [] : [move.finished.catch(() => {})]))));
  const got = await chip().locator(".deck-words").evaluate((row) => {
    const words = [...row.querySelectorAll<HTMLElement>("[data-word]")];
    const gap = parseFloat(getComputedStyle(row).columnGap || getComputedStyle(row).gap) || 0;
    return words.map((word, i) => {
      const light = word.querySelector(".talk-light");
      const held = light?.querySelector(":scope > span:not(.talk-light-size) > span");
      const range = document.createRange();
      range.selectNodeContents(held ?? word);
      const text = range.getBoundingClientRect();
      const before = i === 0 ? text.left : words[i - 1]!.getBoundingClientRect().right;
      return { lead: text.left - before, gap, transform: getComputedStyle(word).transform, box: light ? light.getBoundingClientRect().width : null, wide: held ? text.width : null, shift: held ? text.left - light!.getBoundingClientRect().left : 0 };
    });
  });
  for (const [i, one] of got.entries()) {
    if (i > 0) assert.ok(Math.abs(one.lead - one.gap) <= 2, `a word stands apart: ${one.lead}, the gap is ${one.gap}`);
    assert.ok(one.transform === "none" || one.transform === "matrix(1, 0, 0, 1, 0, 0)", `a move is still on a word: ${one.transform}`);
    if (one.box !== null && one.wide !== null) {
      assert.ok(Math.abs(one.box - one.wide) <= 1, `the light is the word: ${one.box} and ${one.wide}`);
      assert.ok(Math.abs(one.shift) <= 1, `the word stays in its box: ${one.shift}`);
    }
  }
};
const cards = () => chip().locator("[data-card]:not([data-gone])").count();
const children = async () => (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).filter(({ parentId }) => parentId === boss.session.id);
const backToBoss = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Planner" }).first().click();

/** Starts one that works until it is stopped or the app closes: what it is told comes to it inside a letter, so only a command holds it. */
async function start(name: string, text = `!while [ -d '${crew.root}' ]; do sleep 0.3; done`): Promise<Session> {
  const said = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--autonomy", "auto", "--name", name, "--", text);
  assert.ok(said.ok, said.text);
  return waitFor(async () => (await children()).find((row) => row.name === name), { message: `${name} is there` });
}
/** One that has already finished what it was started for. */
async function startDone(name: string): Promise<Session> {
  const row = await start(name, "hello");
  await waitFor(async () => !["starting", "working"].includes((await children()).find(({ id }) => id === row.id)!.status), { message: `${name} is done` });
  return row;
}
/** The person writes to one: this comes to it bare. */
const tell = (row: Session, text: string) => crew.request("turn_start", { sessionId: row.id, cwd: "", text, nonce: crypto.randomUUID() });
const shot = async (name: string) => {
  if (process.env.E2E_SHOTS) await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS, `${name}.png`) });
};
const stop = (row: Session) => crew.request("turn_stop", { sessionId: row.id });

/** It has come all the way, and so has who came to it: a busy machine shows few frames. The light over a step never ends. */
const isStill = (sheet: Locator) => waitFor(() => sheet.evaluate((sheet) => sheet.getAnimations({ subtree: true }).every(({ timeline, effect }) => timeline !== document.timeline || effect!.getTiming().iterations === Infinity)), { message: "the sheet is still" });

/** Where a sheet over the composer is, and what it is drawn as. */
const madeOf = (sheet: Locator) =>
  sheet.evaluate((sheet) => {
    const [box, look] = [sheet.getBoundingClientRect(), getComputedStyle(sheet)];
    return { left: box.left, wide: box.width, foot: Math.round(box.bottom), box: [look.padding, look.borderRadius, look.boxShadow, look.backgroundColor] };
  });

test("one alone is said without its name, and opens as the chat it is", async () => {
  await start("The one with a name that would never fit in the middle of a sentence");
  await says("1 agent working");
  assert.equal(await cards(), 1);
  await sits();
  await shot("equipo-1");
  await chip().click();
  await crew.window.getByRole("tab", { name: /^The one with a name/, selected: true }).waitFor();
  assert.equal(await sheet().count(), 0);
  await backToBoss();
});

test("three cards at most stand for them all, and one that asks waits as quietly as the rest work", async () => {
  await start("Two");
  await start("Three");
  await says("3 agents working");
  await sits();
  await shot("equipo-3");
  await start("Four");
  await tell(await startDone("Asks"), "ask");
  await says("4 working, 1 waiting");
  await sits();
  assert.equal(await cards(), 3);
  assert.equal(await chip().getByText("Asks").count(), 0);
  await picturesOf(crew, "equipo-5");
});

test("the deck opens into all of them, and closes with Escape, a press outside and another on it", async () => {
  await chip().click();
  await sheet().waitFor();
  // A step that is cut fills its column. Three times that, and the mask would run out of the menu.
  const cut = await sheet().locator("[data-doing] .talk-light").first().evaluate((one) => {
    const column = one.parentElement!.getBoundingClientRect().width;
    return { column, box: one.getBoundingClientRect().width };
  });
  assert.ok(cut.box <= cut.column + 4 && cut.box + 1 >= cut.column, `a cut line keeps its column: ${cut.box} of ${cut.column}`);
  const [first, ...rest] = await names();
  assert.match(first!, /^The one with a name/);
  assert.deepEqual(rest, ["Two", "Three", "Four", "Asks"]);
  await sheet().getByRole("button", { name: /^Asks Waiting/ }).waitFor();
  await picturesOf(crew, "equipo-5-abierto");
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
  await chip().click();
  await sheet().waitFor();
  await page().getByRole("log", { name: "Conversation" }).click({ position: { x: 5, y: 5 } });
  await sheet().waitFor({ state: "detached" });
  await chip().click();
  await sheet().waitFor();
  await chip().click();
  await sheet().waitFor({ state: "detached" });
});

test("it is in the place of the / menu and drawn as it, and the deck stays in its place under it", async () => {
  const deck = () => chip().locator(".deck").boundingBox();
  const before = await deck();
  await chip().click();
  await sheet().waitFor();
  assert.deepEqual(await deck(), before);
  assert.equal(await cards(), 3);
  await crew.window.mouse.move(5, 5);
  await isStill(sheet());
  const mine = await madeOf(sheet());
  await shot("equipo-al-lado-a");
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
  await messageField(page()).fill("/");
  const slash = page().locator(".sheet:has([role=listbox])");
  await slash.waitFor();
  await isStill(slash);
  await shot("equipo-al-lado-b");
  assert.deepEqual(mine, await madeOf(slash));
  await messageField(page()).fill("");
});

test("each has its lines on the same two edges, however long its name is, and says its model", async () => {
  await chip().click();
  await sheet().waitFor();
  await isStill(sheet());
  const edges = await sheet().locator("[data-mate]").evaluateAll((rows) =>
    rows.map((row) => {
      const box = (part: string) => row.querySelector(part)!.getBoundingClientRect();
      return { edges: [box(".mate-name").left, box(".mate-model").left, box(".mate-at").right, row.clientHeight].map(Math.round), apart: box(".mate-at").left - box(".mate-name").right, model: row.querySelector(".mate-model")!.textContent, spent: row.querySelector(".mate-spent")?.textContent ?? "" };
    }),
  );
  assert.equal(new Set(edges.map(({ edges }) => edges.join())).size, 1);
  assert.equal(edges[0]!.edges[0], edges[0]!.edges[1]);
  assert.ok(edges.every(({ apart }) => apart > 8));
  assert.ok(edges.every(({ model }) => model === "Sonnet 5.5"), JSON.stringify(edges));
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
  // Only the last one, "Asks", has ended a turn: the rest have nothing to say yet, and say no zero.
  assert.deepEqual(edges.map(({ spent }) => spent), ["", "", "", "", "20k tokens"]);
});

test("pressed many times in a row, the last press rules", async () => {
  await chip().evaluate(async (chip: HTMLElement) => {
    for (let press = 0; press < 7; press++) {
      chip.click();
      await new Promise((later) => setTimeout(later, 60));
    }
  });
  await isStill(sheet());
  assert.equal(await sheet().count(), 1);
  assert.equal(await chip().getAttribute("aria-expanded"), "true");
});

test("one that comes enters the open sheet, one that ends leaves it, and the rest stay in their order", async () => {
  assert.equal(await sheet().count(), 1);
  const before = await names();
  await start("Late");
  await waitFor(async () => (await names()).at(-1) === "Late", { message: "it is the last" });
  assert.deepEqual(await names(), [...before, "Late"]);
  await stop((await children()).find(({ name }) => name === "Two")!);
  await waitFor(async () => (await names()).length === before.length, { message: "it left" });
  assert.deepEqual(await names(), [...before.filter((name) => name !== "Two"), "Late"]);
  await says("4 working, 1 waiting");
  await sits();
});

test("one that fails says so in the sheet and nowhere else, until it is at work again", async () => {
  const row = await startDone("Fails");
  const limited = path.join(crew.home, "fake-claude-limited");
  await writeFile(limited, String(Math.floor(Date.now() / 1000) + 3600));
  await tell(row, "hello");
  await sheet().getByRole("button", { name: /^Fails Stopped/ }).waitFor();
  assert.equal((await names()).at(-1), "Fails");
  await rm(limited);
  await says("4 working, 1 waiting");
  assert.equal(await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("img", { name: "Stopped" }).count(), 0);
  assert.equal(await cards(), 3);
  await shot("equipo-falla-abierto");
  await tell(row, "hello");
  await waitFor(async () => !(await names()).includes("Fails"), { message: "it is done, and leaves" });
  await says("4 working, 1 waiting");
});

test("twelve: the same three cards, and a list that scrolls", async () => {
  for (let n = 6; n <= 12; n++) await start(`Mate ${n}`);
  await says("11 working, 1 waiting");
  await sits();
  assert.equal(await cards(), 3);
  assert.equal((await names()).length, 12);
  // Each opens its place as it comes.
  await isStill(sheet());
  await shot("equipo-12-abierto");
  assert.ok(await sheet().locator(".mates").evaluate((list) => list.scrollHeight > list.clientHeight));
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
});

test("each says the step it is at, and another step moves nothing and draws only its row", async () => {
  await chip().click();
  await sheet().waitFor();
  const busy = (await children()).find(({ name }) => name === "Mate 12")!;
  const mate = (row: Session) => sheet().locator(`[data-mate="${row.id}"]`);
  await stop(busy);
  await mate(busy).waitFor({ state: "detached" });
  await tell(busy, "steps 8 2500");
  await mate(busy).waitFor();
  await mate(busy).scrollIntoViewIfNeeded();
  await isStill(sheet());
  await sheet().evaluate((sheet) => {
    const seen = { steps: [] as string[], places: [] as string[], others: [] as string[] };
    (window as unknown as { seen: typeof seen }).seen = seen;
    const places = () => JSON.stringify([...sheet.querySelectorAll("[data-mate], .mate-line, .mate-line > *")].map((part) => { const box = part.getBoundingClientRect(); return [box.left, box.top, box.width, box.height]; }));
    const last = [...sheet.querySelectorAll<HTMLElement>("[data-mate]")].at(-1)!;
    seen.steps.push(last.querySelector("[data-doing]")!.textContent!);
    seen.places.push(places());
    new MutationObserver((changes) => {
      for (const { target, type } of changes) {
        const at = target instanceof Element ? target : target.parentElement!;
        if (!last.contains(at)) seen.others.push(`${type} ${at.outerHTML.slice(0, 120)}`);
      }
      const step = last.querySelector("[data-doing]")?.textContent;
      if (!step || step === seen.steps.at(-1)) return;
      seen.steps.push(step);
      seen.places.push(places());
    }).observe(sheet, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const seen = () => crew.window.evaluate(() => (window as unknown as { seen: { steps: string[]; places: string[]; others: string[] } }).seen);
  await waitFor(async () => (await seen()).steps.includes("Running the tests"), { message: "it runs the tests", timeout: 60_000 });
  const { steps, places, others } = await seen();
  assert.ok(steps.length >= 4);
  assert.equal(new Set(places).size, 1);
  assert.deepEqual(others, []);
  await picturesOf(crew, "equipo-pasos");
  await waitFor(async () => (await children()).find(({ id }) => id === busy.id)!.status !== "working", { message: "its turn is over", timeout: 60_000 });
  await mate(busy).waitFor({ state: "detached" });
  await start("Mate 13");
  await waitFor(async () => (await names()).length === 12, { message: "twelve again" });
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
});

test("pressed, who asks opens as the chat it is, where what it asked of its starter is told and not put to the person", async () => {
  await chip().click();
  await sheet().getByRole("button", { name: /Asks/ }).click();
  await crew.window.getByRole("tab", { name: "Asks", selected: true }).waitFor();
  await page().getByText("Asked Planner").waitFor();
  assert.equal(await page().getByRole("button", { name: /^(Allow|Deny)$/ }).count(), 0);
  await backToBoss();
  assert.equal(await page().getByRole("button", { name: /^(Allow|Deny)$/ }).count(), 0);
  await stop((await children()).find(({ name }) => name === "Asks")!);
  await says("11 agents working");
  await sits();
});

test("with less motion asked for, it opens and closes at once", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  await chip().click();
  assert.equal(await sheet().evaluate((sheet) => sheet.getAnimations({ subtree: true }).filter(({ timeline }) => timeline === document.timeline).length), 0);
  await crew.window.keyboard.press("Escape");
  await sheet().waitFor({ state: "detached" });
  await crew.window.emulateMedia({ reducedMotion: "no-preference" });
});

test("when all of them end the tray says nothing of them", async () => {
  await boss.end();
  await Promise.all((await children()).filter(({ status }) => status === "working").map(stop));
  await waitFor(async () => (await page().locator(".deck-chip").count()) === 0, { message: "the deck is gone" });
});

test("agents started one after the other are one line of the chat, that opens onto each", async () => {
  await waitFor(async () => !["starting", "working"].includes((await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).find(({ id }) => id === boss.session.id)!.status), { message: "its turn is over" });
  await crew.request("turn_start", { sessionId: boss.session.id, cwd: "", text: "crew", nonce: crypto.randomUUID() });
  const line = page().getByRole("button", { name: /^Started \d+ agents$/ }).first();
  await line.click();
  await page().getByRole("button", { name: /Scout refund callers/ }).waitFor();
  await shot("equipo-resultados");
});
