// A bot made from the window speaks first: it greets with choices drawn under
// its message, a click answers with one, which stays under the message as the
// choice picked and is no bubble of the user's, typing instead closes them as a
// message of its own, and they outlast a restart, answered or not. The fake CLIs answer a
// `<first_message>` as a real bot is asked to: `send_message` to the user with
// three choices, then `NO_REPLY`. A bot another bot makes at the user's word
// greets the same way, told who made it.
import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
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
  sendInChat,
  sessionRow,
  sessions,
  turnOver,
  waitFor,
  type Crew,
} from "./harness.ts";

const GREETING = "Hi, I'm new here. What will you mainly use me for?";
const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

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
/** The offer once answered: the choice picked, alone, under the bot's message. */
const answered = () => crew.window.locator("[data-answered-choice]:visible");

/** The click answered with `label`: the card shows it and only it, and no bubble says it. */
async function pickedOnly(label: string): Promise<void> {
  await answered().getByText(label, { exact: true }).waitFor();
  await waitFor(async () => (await choices().count()) === 0, { message: "the choices go" });
  assert.equal(await answered().locator("label").count(), 1, "only the choice picked stays");
  assert.equal(await userBubbles().filter({ hasText: label }).count(), 0, "a pick is no message of the user's");
}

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
  await pickedOnly("Plan my week");
  await crew.window.locator("[data-message='assistant']:visible").getByText(/Reply \d+:/).waitFor();
  assert.equal(await userBubbles().count(), 0, "no bubble for the pick");
  // The bot is handed the choice's words as they are.
  const handed = await promptEndingWith("Plan my week");
  assert.ok(handed.includes("<first_turn>"), handed);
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
  assert.equal(await answered().count(), 0, "nothing was picked");
  assert.equal(await userBubbles().filter({ hasText: "something else entirely" }).count(), 1, "what was typed is a message");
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
  await pickedOnly("Watch my spending");
  await turnOver(crew);
  // The pick outlasts a restart as the choice picked, still no bubble.
  crew = await crew.restart();
  await sessionRow(crew, bot).first().click({ force: true });
  await composerOf(crew, bot).waitFor();
  await pickedOnly("Watch my spending");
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
  await answered().getByText("Plan the next trip", { exact: true }).waitFor();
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
    await pickedOnly("Sort my inbox");
    await turnOver(crew);
  }
});

test("a bot another bot makes at the user's word greets in its own chat; one made with greet off stays quiet", async () => {
  const maker = await newBot("Maker", "I set up bots for you.");
  await greeted();
  // The user's own turn: the fake runs the command as the maker's shell would, as the maker.
  await sendInChat(crew, `!${CREW} bots create Scout --model claude-sonnet-5-5 --effort low --description "I watch prices for you."`);
  await turnOver(crew);
  const scout = await named("Scout");
  const told = await waitFor(async () => (await claudePrompts()).find((prompt) => prompt.includes("Introduce yourself in one line as Scout")), { message: "Scout was handed its greeting" });
  assert.ok(told.includes("Maker created you just now because the user asked it to"), told);
  await sessionRow(crew, scout).first().click({ force: true });
  await composerOf(crew, scout).waitFor();
  await greeted();

  await sessionRow(crew, maker).first().click({ force: true });
  await composerOf(crew, maker).waitFor();
  await sendInChat(crew, `!${CREW} bots create Runner --model claude-sonnet-5-5 --effort low --greet=false --description "I run errands."`);
  await turnOver(crew);
  const runner = await named("Runner");
  await holdsFor(1500, async () => !(await claudePrompts()).some((prompt) => prompt.includes("one line as Runner")) || "Runner greeted", "Runner stays quiet");
  assert.equal((await crew.request<Session>("session_get", { id: runner.id })).status, "idle");
});
