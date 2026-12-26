// A new bot speaks first, whoever made it and whatever runs it: it is told whether anybody said what it is for, and what it offers to choose
// is there after a restart. How one is made is in new-bot.test.ts, and what choosing does in bot-offer.test.ts.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Session } from "../src/lib/types.ts";
import { holdsFor, installFakeCodex, installFakeGrok, installFakeOpencode, launchCrew, sessions, waitFor, type Crew } from "./harness.ts";

const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

let crew: Crew;
/** A window that comes back lists Home first. */
let workspaceId: string;

before(async () => {
  crew = await launchCrew({ greeting: true });
  workspaceId = crew.workspaces[0]!.id;
  crew.window.setDefaultTimeout(15_000);
});

after(async () => {
  await crew?.close();
});

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const chat = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const offer = () => chat().getByRole("group", { name: "Suggested replies" });
const greeted = () => waitFor(async () => (await offer().getByRole("button").count()) === 3, { message: "it offers three" });
const mine = () => chat().locator('[data-by="me"]').count();
const goTo = (name: string) => sidebar().getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
const named = (name: string) => waitFor(async () => (await sessions(crew, workspaceId)).find((row) => row.name === name), { message: `there is ${name}` });

/** Makes one in its page. */
async function newBot(name: string, does = "") {
  await sidebar().getByRole("button", { name: "New", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "New bot" }).click();
  const page = crew.window.getByRole("region", { name: "New bot" });
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await crew.window.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "What it does" }).fill(does);
  await page.getByRole("button", { name: "Create" }).click();
  await greeted();
}

async function say(text: string) {
  const field = chat().getByRole("form", { name: "Message" }).locator("textarea");
  await field.fill(text);
  await field.press("Enter");
}

/** Every message the fake claude was handed, as it wrote them in its transcripts. */
async function prompts(): Promise<string[]> {
  const root = path.join(crew.home, ".claude/projects");
  const files = (await readdir(root, { recursive: true }).catch(() => [])).filter((file) => file.endsWith(".jsonl"));
  const records = await Promise.all(files.map((file) => readFile(path.join(root, file), "utf8")));
  return records
    .flatMap((text) => text.split("\n").filter(Boolean))
    .map((line) => JSON.parse(line) as { type: string; message?: { content?: unknown } })
    .flatMap((record) => (record.type === "user" && typeof record.message?.content === "string" ? [record.message.content] : []));
}
const told = (words: string) => waitFor(async () => (await prompts()).some((prompt) => prompt.includes("</first_message>") && prompt.includes(words)), { message: `one was told "${words}"` });

test("it is told whether anybody said what it is for, and nothing of that is drawn", async () => {
  await newBot("Atlas");
  await told("Nobody has said what you are for yet.");
  assert.equal(await mine(), 0);
  await newBot("Ledger", "Goes over the week's spending.");
  await told("Introduce yourself in one line as Ledger");
  await told("Your description already says what you are for");
  assert.equal(await mine(), 0);
});

test("what it offers is there after a reload and a restart", async () => {
  await crew.reload();
  await greeted();
  crew = await crew.restart();
  crew.window.setDefaultTimeout(15_000);
  await greeted();
});

test("one on Codex, OpenCode or Grok says hello too", async () => {
  await installFakeCodex(crew);
  await installFakeOpencode(crew);
  await installFakeGrok(crew);
  for (const provider of ["codex", "opencode", "grok"]) {
    await crew.request("session_create", { workspaceId, kind: "bot", name: `On ${provider}`, provider, model: "", description: "", autonomy: "full", greet: { locale: "es-CL" } });
    await goTo(`On ${provider}`);
    await greeted();
  }
});

test("one that another bot makes at the person's word says hello in its own chat, unless it is told not to", async () => {
  await newBot("Maker", "Sets up bots for me.");
  await say(`!${CREW} bots create Scout --model claude-sonnet-5-5 --effort low --description "Watches prices."`);
  await named("Scout");
  await told("Maker created you just now because the user asked it to");
  await goTo("Scout");
  await greeted();
  await goTo("Maker");
  await say(`!${CREW} bots create Runner --model claude-sonnet-5-5 --effort low --greet=false --description "Runs errands."`);
  const runner = await named("Runner");
  await holdsFor(1500, async () => !(await prompts()).some((prompt) => prompt.includes("one line as Runner")) || "Runner said hello", "Runner stays quiet");
  assert.equal((await crew.request<Session>("session_get", { id: runner.id })).status, "idle");
});
