// What an agent does between two things it says: one line that changes while it works, in the same place and as high however many steps it takes,
// and that stays at the last one. It opens under itself onto all of them, each as the line was, in a box that is a part of the chat, and what one ran is one more step in.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const errors: string[] = [];
before(async () => {
  crew = await launchCrew();
  crew.window.on("pageerror", (error) => errors.push(error.message));
});
after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const line = () => page().locator("button.talk-work");
const said = async () => (await line().innerText()).replace(/\s+/g, " ").trim();

/** A chat of its own on screen, that works on that. */
async function works(name: string, text: string) {
  const { id: workspaceId, path: cwd } = crew.workspaces[0]!;
  const chat = await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.window.locator(`.win-list button[title="${name}"]`).click();
  await crew.request("turn_start", { sessionId: chat.id, cwd, text, nonce: crypto.randomUUID() });
  return chat;
}
const answers = (text: string) => page().getByText(text, { exact: true }).waitFor({ timeout: 30_000 });

test("sixty steps are one line, which never moves while they go by", async () => {
  await works("Long", "steps 60 60");
  await line().waitFor();
  await line().evaluate((one) => {
    const seen = { words: new Set<string>(), heights: new Set<number>() };
    Object.assign(window, { seen });
    const look = () => {
      if (!one.isConnected) return;
      if (one.querySelector(".talk-light")) seen.words.add(one.querySelector(".talk-light .swap > :not([data-was])")!.textContent!);
      seen.heights.add(one.getBoundingClientRect().height);
      requestAnimationFrame(look);
    };
    look();
  });
  await answers("The totals add up.");
  await waitFor(async () => /^Committed the changes git commit -am "Round the totals" 60 steps/.test(await said()), { message: "it stays at the last one" });
  const seen = await crew.window.evaluate(() => {
    const { words, heights } = (window as unknown as { seen: { words: Set<string>; heights: Set<number> } }).seen;
    return { words: [...words], heights: [...heights] };
  });
  assert.deepEqual(seen.heights, [28]);
  assert.ok(seen.words.length >= 3, String(seen.words));
  for (const words of seen.words) assert.match(words, /^(?:Reading|Editing|Searching the project|Running (?:a command|the tests)|Using Linear|Committing the changes|Thinking)/);
  // One failed on the way, and was put right.
  assert.equal(await line().locator(".step-ended").count(), 0);
});

const panel = () => page().locator(".work-panel");
const inner = () => panel().locator(".work-steps");
const items = () => inner().locator(".talk-steps > li");
const talk = () => page().locator(".talk-view");
const top = () => line().evaluate((one) => one.getBoundingClientRect().top);

/** The top of the line, and how far the chat is scrolled, at every frame from now until `ms` have gone. Read with `sampled`. */
async function sampling(ms: number) {
  await line().evaluate((one, long) => {
    const view = one.closest(".talk-view")!;
    const seen = {
      tops: new Set<number>(),
      scrolls: new Set<number>(),
      heights: [] as number[],
      open: new Set<string>(),
    };
    Object.assign(window, { sampled: seen });
    const until = performance.now() + long;
    // By a timer, not by frames: the window of a test is not shown, and its frames come rarely.
    const take = () => {
      seen.tops.add(Math.round(one.getBoundingClientRect().top * 10) / 10);
      seen.scrolls.add(view.scrollTop);
      seen.heights.push(Math.round(one.parentElement?.querySelector(".work-panel")?.getBoundingClientRect().height ?? 0));
      seen.open.add(String(one.getAttribute("aria-expanded")));
    };
    take();
    const every = setInterval(() => {
      if (!one.isConnected || performance.now() >= until) clearInterval(every);
      else take();
    }, 8);
  }, ms);
}
const sampled = () =>
  crew.window.evaluate(() => {
    const { tops, scrolls, heights, open } = (
      window as unknown as {
        sampled: {
          tops: Set<number>;
          scrolls: Set<number>;
          heights: number[];
          open: Set<string>;
        };
      }
    ).sampled;
    return { tops: [...tops], scrolls: [...scrolls], heights, open: [...open] };
  });
/** Pressed in the page: a press by the test waits on frames, which a window that is not shown hardly draws. */
const press = () => line().evaluate((one) => (one as HTMLElement).click());
const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("it opens under its line onto all its steps, in a box of its own that is only a part of the chat, and the line does not move", async () => {
  await line().scrollIntoViewIfNeeded();
  await sampling(1200);
  await press();
  await waitFor(async () => (await panel().count()) === 1, { message: "it opened" });
  await rest(700);
  const seen = await sampled();
  assert.equal(seen.tops.length, 1, `the line moved: ${seen.tops}`);
  assert.equal(seen.scrolls.length, 1, `the chat jumped: ${seen.scrolls}`);
  assert.equal(seen.heights[0], 0, "it grows from nothing");
  // Half way is not seen here: the window of a test is not shown, and it draws few frames. The end is, once it has drawn them.
  await waitFor(async () => (await panel().evaluate((one) => one.getBoundingClientRect().height)) > 100, { message: "it opened" });
  assert.equal(await line().getAttribute("aria-expanded"), "true");
  assert.match(await said(), /^Committed the changes git commit -am "Round the totals" 60 steps/, "the line says the same, and how many");
  assert.equal(await items().count(), 60, "all of them, with no earlier ones to ask for");
  const { shown, held, view } = await inner().evaluate((box) => ({
    shown: box.clientHeight,
    held: box.scrollHeight,
    view: box.closest(".talk-view")!.clientHeight,
  }));
  assert.ok(shown <= 280 && shown <= view * 0.4 + 1, `${shown} of ${view}`);
  assert.ok(held > shown, "what is too much scrolls inside");
  assert.equal(await items().last().locator(".step-title").innerText(), "Committed the changes");
  const texts = async (at: number) => [await items().nth(at).locator(".step-title").innerText(), await items().nth(at).locator(".step-detail").innerText()];
  const [read, where] = await texts(0);
  assert.equal(read, "Read invoice.ts");
  assert.match(where!, /(?:^|\/)src$/, "the folder it is in");
  assert.deepEqual(await texts(1), ["Searched the project", "total1"]);
  assert.equal(await items().nth(5).locator(".step-ended").innerText(), "Failed");
  assert.equal(await items().locator(".step-ended").count(), 1);
});

test("a step opens onto what it ran inside the same box, and its wheel is its own", async () => {
  const third = items().nth(3);
  await third.getByRole("button").click();
  await third.getByText("40 total").waitFor();
  await third.getByRole("button").first().click();
  await third.getByText("40 total").waitFor({ state: "detached" });
  const before = await talk().evaluate((view) => view.scrollTop);
  const box = (await inner().boundingBox())!;
  await crew.window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await crew.window.mouse.wheel(0, 120);
  await waitFor(async () => (await inner().evaluate((one) => one.scrollTop)) > 0, { message: "it scrolls inside" });
  await rest(250);
  assert.equal(await line().getAttribute("aria-expanded"), "true", "scrolling inside it shuts nothing");
  assert.equal(await talk().evaluate((view) => view.scrollTop), before, "and the chat does not go with it");
});

test("it shuts on the chat being scrolled, on Escape, on a press elsewhere and on its own line, each by its height and without the line moving", async () => {
  const shuts = async (how: () => Promise<unknown>) => {
    await line().scrollIntoViewIfNeeded();
    const at = await top();
    await sampling(500);
    await how();
    await panel().waitFor({ state: "detached" });
    await rest(300);
    const seen = await sampled();
    assert.equal(await line().getAttribute("aria-expanded"), "false");
    assert.deepEqual(seen.tops, [at], `the line moved: ${seen.tops}`);
    assert.equal(await panel().count(), 0);
  };
  const opens = async () => {
    await line().scrollIntoViewIfNeeded();
    await line().click();
    await panel().waitFor();
    await waitFor(async () => (await inner().evaluate((one) => one.clientHeight)) > 100, { message: "it is open" });
  };
  await shuts(() => crew.window.keyboard.press("Escape"));
  await opens();
  await shuts(() => line().click());
  await opens();
  await shuts(() => talk().click({ position: { x: 6, y: 6 } }));
  await opens();
  const view = (await talk().boundingBox())!;
  // The chat, not the box, is under the wheel.
  await crew.window.mouse.move(view.x + 6, view.y + view.height / 2);
  await crew.window.mouse.wheel(0, -40);
  await panel().waitFor({ state: "detached" });
});

test("it is open as the agent writes, and neither shuts nor moves where it was pressed", async () => {
  await works("Writing", "steps 8 3000");
  await line().waitFor();
  await sampling(250);
  await press();
  await waitFor(async () => (await panel().count()) === 1, { message: "it opened" });
  await rest(300);
  const seen = await sampled();
  assert.equal(seen.tops.length, 1, `the line moved: ${seen.tops}`);
  assert.equal(seen.scrolls.length, 1, `the chat jumped: ${seen.scrolls}`);
  const count = await items().count();
  assert.ok(count < 8, `it was still at it: ${count}`);
  await waitFor(async () => (await items().count()) > count, { message: `what it went on to do is in it: ${count}`, timeout: 15_000 });
  assert.equal(await line().getAttribute("aria-expanded"), "true", "nothing it wrote shut it");
  await answers("The totals add up.");
  assert.equal(await line().getAttribute("aria-expanded"), "true", "nor its end");
  assert.equal(await panel().count(), 1);
});

test("a few steps are all it holds, and as tall as they are", async () => {
  await works("Few", "steps 3 20");
  await answers("The totals add up.");
  await line().click();
  await panel().waitFor();
  await waitFor(async () => (await items().count()) === 3, {
    message: "its three",
  });
  await waitFor(async () => (await inner().evaluate((one) => one.scrollHeight - one.clientHeight)) <= 1, { message: "nothing to scroll" });
  assert.ok((await inner().evaluate((one) => one.clientHeight)) < 200);
  await line().click();
  await panel().waitFor({ state: "detached" });
});

test("with the motion turned down it is there, and gone, at once", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  await line().scrollIntoViewIfNeeded();
  await sampling(1200);
  await press();
  await waitFor(async () => (await panel().count()) === 1, { message: "it opened" });
  await rest(500);
  const seen = await sampled();
  assert.deepEqual([...new Set(seen.heights.filter((height) => height > 0))].length, 1, `it grew by steps: ${seen.heights}`);
  await sampling(600);
  await press();
  await rest(300);
  assert.equal(await panel().count(), 0, "gone at once");
  const gone = await sampled();
  assert.equal(gone.tops.length, 1);
  await crew.window.emulateMedia({ reducedMotion: null });
});

test("one that ends failing says so, there and on its own line", async () => {
  await works("Failing", "steps 6 20 bad");
  await answers("Two tests still fail.");
  await waitFor(async () => (await line().locator(".step-ended").count()) === 1, { message: "it says so" });
  assert.match(await said(), /^Ran the tests Failed npm test 6 steps/);
  await line().click();
  assert.equal(await items().last().locator(".step-ended").innerText(), "Failed");
});

test("one that is stopped says at what", async () => {
  const chat = await works("Stopped", "steps 6 4000");
  await page().getByText("Reading invoice.ts").waitFor();
  await crew.request("turn_stop", { sessionId: chat.id });
  await waitFor(async () => (await page().locator(".talk-work").innerText()).replace(/\s+/g, " ").startsWith("Reading invoice.ts Stopped"), { message: "it was stopped" });
});

test("a single step opens straight onto what it ran", async () => {
  await works("Single", "!echo hello");
  await waitFor(async () => (await said()).startsWith("Ran a command echo hello"), { message: "it ran" });
  await line().click();
  await panel().getByText("echo hello", { exact: true }).waitFor();
  assert.equal(await items().count(), 0, "a list of one is not drawn");
  assert.deepEqual(errors, []);
});
