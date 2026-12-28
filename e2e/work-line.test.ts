// What an agent does between two things it says: one line that changes while it works, in the same place and as high however many steps it takes,
// and that says in the end what was done. It opens by kinds of work, and the command and what it printed are one more step in.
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
const chapters = () => page().locator(".chat-chapter");
const texts = async () => (await chapters().allInnerTexts()).map((text) => text.trim());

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
  assert.equal(await said(), "Edited 2 files, ran the tests and committed the changes");
  const seen = await crew.window.evaluate(() => {
    const { words, heights } = (window as unknown as { seen: { words: Set<string>; heights: Set<number> } }).seen;
    return { words: [...words], heights: [...heights] };
  });
  assert.deepEqual(seen.heights, [28]);
  assert.ok(seen.words.length >= 3, String(seen.words));
  for (const words of seen.words) assert.match(words, /^(?:Reading|Editing|Searching the project|Running (?:a command|the tests)|Using Linear|Committing the changes|Thinking)/);
  // One failed on the way, and was put right.
  assert.equal(await line().locator(".text-bad").count(), 0);
});

test("it opens by kinds, then what there was of one, and only then what a step ran", async () => {
  await line().click();
  assert.deepEqual(await texts(), ["Read 2 files", "Searched the project 10 times", "Edited 2 files", "Ran 10 commands", "Used Linear 10 times", "Ran the tests 9 times", "Committed the changes"]);
  assert.equal(await page().getByText("npm test").count(), 0, "no command yet");
  const commands = chapters().filter({ hasText: "Ran 10 commands" });
  await commands.click();
  const inside = commands.locator("xpath=..").locator("[data-block]");
  assert.equal(await inside.count(), 6);
  await page().getByRole("button", { name: "4 more" }).click();
  assert.equal(await inside.count(), 10);
  await page().getByRole("button", { name: "Show fewer" }).click();
  assert.equal(await inside.count(), 6);
  await inside.first().getByRole("button").click();
  await inside.first().getByText("40 total").waitFor();
  await inside.first().getByRole("button").first().click();
  await inside.first().getByText("40 total").waitFor({ state: "detached" });
  await line().click();
  assert.equal(await chapters().count(), 0);
});

test("one that ends failing says what failed, there and on its own line", async () => {
  await works("Failing", "steps 6 20 bad");
  await answers("Two tests still fail.");
  await waitFor(async () => (await line().locator(".text-bad").count()) === 1, { message: "it says so" });
  assert.equal(await line().locator(".text-bad").innerText(), "The tests failed");
  assert.match(await said(), /^Edited App\.tsx, used Linear and ran a command\. The tests failed$/);
  await line().click();
  assert.equal((await texts()).at(-1)!.replace(/\s+/g, " "), "Ran the tests Failed");
});

test("one that is stopped says at what", async () => {
  const chat = await works("Stopped", "steps 6 4000");
  await page().getByText("Reading invoice.ts").waitFor();
  await crew.request("turn_stop", { sessionId: chat.id });
  await waitFor(async () => (await page().locator(".talk-work").innerText()).startsWith("Stopped while reading invoice.ts"), { message: "it was stopped" });
});

test("a single step opens straight onto what it ran", async () => {
  await works("Single", "!echo hello");
  await waitFor(async () => (await said()) === "Ran a command", { message: "it ran" });
  await line().click();
  await page().getByText("echo hello", { exact: true }).last().waitFor();
  assert.equal(await chapters().count(), 0);
  assert.deepEqual(errors, []);
});
