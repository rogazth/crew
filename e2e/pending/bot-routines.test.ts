// A routine run happens in a conversation of its own (docs/agentes-feedback.md, point 20): the bot's chat
// is not touched by the wake-up, shows no row for it, and gets only what the run says, as a message like
// any other. The fake claude echoes what it was told, so what a run was handed shows in what it says.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { composerOf, launchCrew, newTabPick, sendInChat, sessionRow, sessions, storedStatus, turnOver, waitFor, type Crew } from "./harness.ts";

type Run = { id: string; status: string; error?: string };

async function runsOf(crew: Crew, sessionId: string): Promise<Run[]> {
  const rows = await crew.request<{ runsJson: string }[]>("routine_list_for_session", { sessionId });
  return rows.flatMap((row) => JSON.parse(row.runsJson) as Run[]);
}

/** Fires the routine and waits for that run, and no earlier one, to be over. */
async function runNow(crew: Crew, bot: Session, routineId: string): Promise<Run> {
  const before = (await runsOf(crew, bot.id)).length;
  await crew.request("routine_run_now", { routineId });
  return waitFor(
    async () => {
      const runs = await runsOf(crew, bot.id);
      return runs.length > before && runs[0]!.status !== "running" ? runs[0] : undefined;
    },
    { message: "the run is over", timeout: 60_000 },
  );
}

/** Everything the fake claude was handed in any conversation, as it recorded it. */
function handed(crew: Crew): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".jsonl")) out.push(fs.readFileSync(full, "utf8"));
    }
  };
  walk(path.join(crew.home, ".claude", "projects"));
  return out;
}

const bubbles = (crew: Crew) => crew.window.locator("[data-message='assistant']:visible");

/** The last bubble's text, once it matches: the fake claude reveals a reply a little at a time, and echoes what it was handed. */
async function lastSays(crew: Crew, pattern: RegExp): Promise<void> {
  await waitFor(async () => pattern.test((await bubbles(crew).last().innerText()).replace(/\s+/g, " ")), { message: `the last bubble says ${pattern}`, timeout: 90_000 });
}

test("a routine runs apart from the chat, says what it found, remembers what it said and stays quiet when it has nothing", { timeout: 600_000 }, async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await newTabPick(crew, "Bot");
  const dialog = crew.window.getByRole("dialog", { name: "New bot" });
  await dialog.waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill("Planner");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await dialog.waitFor({ state: "detached" });
  const bot = await waitFor(async () => (await sessions(crew, workspace.id)).find((row) => row.name === "Planner"), { message: "crewd has the bot" });
  await sessionRow(crew, bot).first().click({ force: true });
  await composerOf(crew, bot).waitFor();

  // The chat has a conversation going, warm.
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "Hola.");
  await sendInChat(crew, "hola replyfile");
  await turnOver(crew);
  await waitFor(async () => (await bubbles(crew).count()) === 1, { message: "the chat answered" });
  await waitFor(async () => (await storedStatus(crew, bot.id)) !== "working", { message: "the chat's turn is over" });
  const launched = (await crew.claudeLaunches()).length;

  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "There are 12 docs.");
  const routine = await crew.request<{ id: string }>("routine_upsert", {
    id: null,
    sessionId: bot.id,
    name: "Docs",
    enabled: true,
    prompt: "count the docs\nreplyfile",
    schedule: JSON.stringify({ kind: "interval", minutes: 600 }),
    nextRunAt: Date.now() + 36_000_000,
  });

  // The first run: its own process, its own words in the chat, nothing else of it.
  assert.equal((await runNow(crew, bot, routine.id)).status, "ok");
  await waitFor(async () => (await bubbles(crew).count()) === 2, { message: "what the run said is in the chat" });
  await lastSays(crew, /There are 12 docs\./);
  assert.equal(await crew.window.locator("[data-message]:visible").getByText(/^Routine/).count(), 0, "a row says a routine ran");
  assert.equal(await crew.window.locator("[data-message]:visible").getByText(/fresh|New session/i).count(), 0, "the chat announced a new session");
  assert.equal((await crew.claudeLaunches()).length, launched + 1, "the run did not get a process of its own");
  assert.ok(!(await sessions(crew, workspace.id)).some((row) => (row as { kind: string }).kind === "routine"), "the run's conversation is listed");
  assert.equal((await sessions(crew, workspace.id)).length, 1, "the run left a session behind");

  // The chat carries on where it was: its next turn is on the same process, and it knows what the routine said.
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "Ana wrote to you.");
  await sendInChat(crew, "qué dijo la rutina? replyfile");
  await turnOver(crew);
  await waitFor(async () => (await bubbles(crew).count()) === 3, { message: "the chat answered again" });
  assert.equal((await crew.claudeLaunches()).length, launched + 1, "the run cut the chat's conversation");
  assert.ok(handed(crew).some((log) => log.includes("A routine of yours said this to the user in your chat") && log.includes("qué dijo la rutina?")), "the chat was not told what its routine said");

  // The second run is handed the first's report, and says it only if it changed.
  assert.equal((await runNow(crew, bot, routine.id)).status, "ok");
  await waitFor(async () => (await bubbles(crew).count()) === 4, { message: "the second run said something" });
  assert.ok(handed(crew).some((log) => log.includes("Your last reports of this routine") && log.includes("<earlier_report")), "the second run was not handed the first's report");

  // A run with nothing to say leaves the chat as it is.
  await crew.request("routine_upsert", {
    id: routine.id,
    sessionId: bot.id,
    name: "Docs",
    enabled: true,
    prompt: "count the docs\nquiet",
    schedule: JSON.stringify({ kind: "interval", minutes: 600 }),
    nextRunAt: Date.now() + 36_000_000,
  });
  assert.equal((await runNow(crew, bot, routine.id)).status, "ok");
  await new Promise((done) => setTimeout(done, 1500));
  assert.equal(await bubbles(crew).count(), 4, "a run that answered NO_REPLY posted");
  assert.equal(await crew.window.getByText("NO_REPLY").count(), 0);
});
