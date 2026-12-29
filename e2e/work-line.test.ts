// What an agent does between two things it says: one line that changes while it works, in the same place and as high however many steps it takes,
// and that stays at the last one. It opens onto all of them, each as the line was, and what one ran is one more step in.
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
const steps = () => page().locator(".talk-steps > [data-block]");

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

test("it opens onto its steps as they came, the last ones first seen, and each onto what it ran", async () => {
  await line().click();
  assert.match(await said(), /^60 steps/, "the step is among the others now");
  assert.equal(await line().locator(".step-title").count(), 0);
  assert.equal(await steps().count(), 12);
  assert.equal(await steps().last().locator(".step-title").innerText(), "Committed the changes");
  await page().getByRole("button", { name: "48 earlier" }).click();
  assert.equal(await steps().count(), 60);
  const texts = async (at: number) => [await steps().nth(at).locator(".step-title").innerText(), await steps().nth(at).locator(".step-detail").innerText()];
  const [read, where] = await texts(0);
  assert.equal(read, "Read invoice.ts");
  assert.match(where!, /(?:^|\/)src$/, "the folder it is in");
  assert.deepEqual(await texts(1), ["Searched the project", "total1"]);
  assert.equal(await steps().nth(5).locator(".step-ended").innerText(), "Failed");
  assert.equal(await steps().locator(".step-ended").count(), 1);
  const third = steps().nth(3);
  await third.getByRole("button").click();
  await third.getByText("40 total").waitFor();
  await third.getByRole("button").first().click();
  await third.getByText("40 total").waitFor({ state: "detached" });
  await page().getByRole("button", { name: "Show fewer" }).click();
  assert.equal(await steps().count(), 12);
  await line().click();
  assert.equal(await steps().count(), 0);
});

test("one that ends failing says so, there and on its own line", async () => {
  await works("Failing", "steps 6 20 bad");
  await answers("Two tests still fail.");
  await waitFor(async () => (await line().locator(".step-ended").count()) === 1, { message: "it says so" });
  assert.match(await said(), /^Ran the tests Failed npm test 6 steps/);
  await line().click();
  assert.equal(await steps().last().locator(".step-ended").innerText(), "Failed");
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
  await page().locator(".chat-opened").getByText("echo hello", { exact: true }).waitFor();
  assert.equal(await steps().count(), 0);
  assert.deepEqual(errors, []);
});
