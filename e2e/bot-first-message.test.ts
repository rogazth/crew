// A bot made from the window speaks first: it greets with choices drawn under
// its message, a click sends one as the user's own message, typing instead
// closes them too, and they outlast a restart. The fake CLIs answer a
// `<first_message>` as a real bot is asked to: `send_message` to the user with
// three choices, then `NO_REPLY`.
import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import {
  chatLine,
  composerOf,
  holdsFor,
  installFakeCodex,
  installFakeGrok,
  installFakeOpencode,
  launchCrew,
  newTabPick,
  sessionRow,
  sessions,
  turnOver,
  waitFor,
  type Crew,
} from "./harness.ts";

const GREETING = "Hi, I'm new here. What will you mainly use me for?";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ greeting: true });
});

after(async () => {
  await crew?.close();
});

const choices = () => crew.window.getByRole("group", { name: "Suggested replies" }).filter({ visible: true });
const choice = (label: string) => choices().getByRole("button").filter({ hasText: label });
const userBubbles = () => crew.window.locator("[data-message='user']:visible");

async function named(name: string): Promise<Session> {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  return waitFor(async () => (await sessions(crew, workspace.id)).find((row) => row.name === name), { message: `crewd has "${name}"` });
}

/** The new-bot dialog; its chat opens on its own. */
async function newBot(name: string, description = ""): Promise<Session> {
  await newTabPick(crew, "Bot");
  const dialog = crew.window.getByRole("dialog", { name: "New bot" });
  await dialog.waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  if (description) await dialog.getByLabel("Description", { exact: true }).fill(description);
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await dialog.waitFor({ state: "detached" });
  const bot = await named(name);
  await composerOf(crew, bot).waitFor();
  return bot;
}

async function greeted(): Promise<void> {
  await chatLine(crew, GREETING).waitFor();
  await waitFor(async () => (await choices().getByRole("button").count()) === 3, { message: "three choices under the greeting" });
  await turnOver(crew);
}

/** Every message the fake claude was handed in any conversation, as it wrote them to its transcripts. */
async function claudePrompts(): Promise<string[]> {
  const root = path.join(crew.home, ".claude/projects");
  const files = (await readdir(root, { recursive: true }).catch(() => [])).filter((file) => file.endsWith(".jsonl"));
  const records = await Promise.all(files.map((file) => readFile(path.join(root, file), "utf8")));
  return records
    .flatMap((text) => text.split("\n").filter(Boolean))
    .map((line) => JSON.parse(line) as { type: string; message?: { content?: unknown } })
    .flatMap((record) => (record.type === "user" && typeof record.message?.content === "string" ? [record.message.content] : []));
}

const promptEndingWith = (word: string) =>
  waitFor(async () => (await claudePrompts()).find((prompt) => prompt.trim().split("\n").includes(word)), { message: `a turn was handed "${word}"` });

test("a new bot greets with choices before anything is typed, and a click answers with one", async () => {
  await newBot("Atlas");
  await greeted();
  assert.equal(await userBubbles().count(), 0, "the app's note is not drawn");
  assert.ok((await claudePrompts()).some((prompt) => prompt.includes("Nobody has said what you are for yet.")));

  // Letters typed in the composer are a draft, never a pick.
  const field = composerOf(crew);
  await field.click();
  await crew.window.keyboard.type("a");
  assert.equal(await choices().count(), 1);
  assert.equal(await userBubbles().count(), 0, "a letter typed picked a choice");
  await field.fill("");

  await choice("Plan my week").click();
  await chatLine(crew, "Plan my week").waitFor();
  await waitFor(async () => (await choices().count()) === 0, { message: "the choices go" });
  await crew.window.locator("[data-message='assistant']:visible").getByText(/Reply \d+:/).waitFor();
  assert.equal(await userBubbles().count(), 1, "sent once, its label alone");
  const answered = await promptEndingWith("Plan my week");
  assert.ok(answered.includes("<first_turn>"), answered);
});

test("a bot with a description is greeted as one that knows what it is for", async () => {
  await newBot("Ledger", "I go over the week's spending.");
  await greeted();
  const prompt = (await claudePrompts()).find((one) => one.includes("Introduce yourself in one line as Ledger"));
  assert.ok(prompt?.includes("Your description already says what you are for"), prompt);
});

test("typing something else closes the choices", async () => {
  await newBot("Scribe");
  await greeted();
  const field = composerOf(crew);
  await field.fill("something else entirely");
  await field.press("Enter");
  await chatLine(crew, "something else entirely").waitFor();
  await waitFor(async () => (await choices().count()) === 0, { message: "the choices go" });
});

test("the choices are still there after a reload and a restart, and a letter picks one", async () => {
  const bot = await newBot("Keeper");
  await greeted();
  const open = async () => {
    await sessionRow(crew, bot).first().click({ force: true });
    await greeted();
  };
  await crew.reload();
  await open();
  crew = await crew.restart();
  await open();
  await crew.window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await crew.window.keyboard.press("c");
  await chatLine(crew, "Watch my spending").waitFor();
  await waitFor(async () => (await choices().count()) === 0, { message: "the choices go" });
});

test("choices too tall for the smallest window leave the question at the top of the view", async (t) => {
  const description = "A summary of what changed since the last time, who is waiting on you and what I would do first, kept short.";
  const options = ["Sort my inbox", "Plan my week", "Prepare my meetings", "Watch three competitors", "Plan the next trip"].map((label) => ({ label, description }));
  const greeting = path.join(crew.home, "fake-claude-greeting.json");
  await writeFile(greeting, JSON.stringify({ text: "Hi, I'm Tall. What will you mainly use me for?", options }));
  t.after(() => rm(greeting, { force: true }));
  const frame = await crew.app.browserWindow(crew.window);
  await frame.evaluate((win) => win.setSize(800, 520));
  t.after(() => frame.evaluate((win) => win.setSize(1280, 860)));
  await newBot("Tall");
  await waitFor(async () => (await choices().getByRole("button").count()) === 5, { message: "five choices" });
  await turnOver(crew);
  const view = () =>
    crew.window.locator("[data-selectable='blocks']:visible").evaluate((scroller) => {
      const box = scroller.getBoundingClientRect();
      const rows = scroller.querySelectorAll("[data-message]");
      const row = rows[rows.length - 1]!.getBoundingClientRect();
      return { head: Math.round(row.top - box.top), below: Math.round(row.bottom - box.bottom) };
    });
  await holdsFor(
    1000,
    async () => {
      const at = await view();
      return (at.head >= 0 && at.head < 80 && at.below > 0) || JSON.stringify(at);
    },
    "the question is at the top and the choices go on below",
  );
  const dir = process.env.E2E_SHOTS;
  if (dir) {
    for (const scheme of ["light", "dark"] as const) {
      await crew.window.emulateMedia({ colorScheme: scheme });
      // The colours ease over; the shot is of where they land.
      await crew.window.waitForTimeout(800);
      await crew.window.screenshot({ path: path.join(dir, `anchored-800x520-${scheme}.png`) });
    }
    await crew.window.emulateMedia({ colorScheme: null });
  }
  // Going down to the choices stays there, and answering follows the foot again.
  await choice("Plan the next trip").scrollIntoViewIfNeeded();
  await holdsFor(500, async () => (await view()).below <= 40 || JSON.stringify(await view()), "the view did not jump back up");
  await choice("Plan the next trip").click();
  await chatLine(crew, "Plan the next trip").waitFor();
  await waitFor(async () => (await view()).below <= 0, { message: "the answer is followed to the foot" });
});

test("bots on codex, opencode and grok greet and take a pick the same way", async () => {
  await installFakeCodex(crew);
  await installFakeOpencode(crew);
  await installFakeGrok(crew);
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  for (const provider of ["codex", "opencode", "grok"]) {
    const bot = await crew.request<Session>("session_create", {
      workspaceId: workspace.id,
      kind: "bot",
      name: `on ${provider}`,
      provider,
      model: "",
      description: "",
      autonomy: "full",
      greet: { locale: "es-CL" },
    });
    await waitFor(async () => (await sessionRow(crew, bot).count()) > 0, { message: `${provider}'s bot reaches the sidebar` });
    await sessionRow(crew, bot).first().click({ force: true });
    await composerOf(crew, bot).waitFor();
    await greeted();
    await choice("Sort my inbox").click();
    await chatLine(crew, "Sort my inbox").waitFor();
    await waitFor(async () => (await choices().count()) === 0, { message: `${provider}: the choices go` });
    await turnOver(crew);
  }
});
