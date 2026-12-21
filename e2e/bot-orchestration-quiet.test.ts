// A bot that orchestrates talks to the user twice: the line it opens with and its report. Its letters to other agents
// and the answers that wake it are its own work: those turns end in `NO_REPLY`, so they draw nothing, ring nothing and
// leave no unread mark. The fake claude's `fanout` line tells the user it asks three agents and sends each a letter over
// Crew's bridge; the answers come from a session through the CLI, `crew send`, each with `quiet` on a line of its own,
// and the last without it, which the bot answers in words: its report.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Session } from "../src/lib/types.ts";
import { composerOf, launchCrew, newSession, sendInChat, sessionRow, storedStatus, turnOver, waitFor, type Crew } from "./harness.ts";

const run = promisify(execFile);
const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

type Banner = { title: string; body: string };

let crew: Crew;
let sender: Session;
let lead: Session;
const helpers: Session[] = [];

before(async () => {
  crew = await launchCrew();
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  sender = await newSession(crew, workspace.id);
  // Its CLI starts with its first turn.
  await sendInChat(crew, "hello");
  await turnOver(crew);
  const bot = (name: string) =>
    crew.request<Session>("session_create", { workspaceId: workspace.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  lead = await bot("Lead");
  for (const name of ["Scout", "Tester", "Writer"]) helpers.push(await bot(name));
  await waitFor(async () => (await sessionRow(crew, lead).count()) > 0, { message: "the bot reaches the sidebar" });
});

after(async () => {
  await crew?.close();
});

/** What the sender's CLI was launched with: the socket and token it speaks to crewd as that session. */
async function senderEnv(): Promise<NodeJS.ProcessEnv> {
  const launches = async () => (await crew.claudeLaunches()).filter((one) => one.argv.includes(sender.id));
  // Its turn can look over in the moment before it begins.
  await waitFor(async () => (await launches()).length > 0, { message: "the sender's CLI started" });
  const [launch] = await launches();
  assert.ok(launch);
  const text =
    process.platform === "linux"
      ? (await readFile(`/proc/${launch.pid}/environ`, "utf8")).split("\0").join("\n")
      : (await run("ps", ["eww", "-o", "command=", "-p", String(launch.pid)])).stdout;
  const pick = (name: string) => new RegExp(`(?:^|\\s)${name}=(.+?)(?=\\s[A-Za-z_][A-Za-z0-9_]*=|$)`).exec(text)?.[1];
  const [socket, token] = [pick("CREW_SOCKET"), pick("CREW_TOKEN")];
  assert.ok(socket && token, "the CLI's environment names crewd");
  const { CREW_DATA_DIR: _dir, ...rest } = process.env;
  return { ...rest, HOME: crew.home, CREW_SOCKET: socket, CREW_TOKEN: token };
}

/** Takes over the banner channel: what the window asks to show is kept, not shown. */
async function recordBanners(): Promise<() => Promise<Banner[]>> {
  await crew.app.evaluate(({ ipcMain }) => {
    const shown: Banner[] = [];
    (globalThis as { banners?: Banner[] }).banners = shown;
    ipcMain.removeHandler("notify");
    ipcMain.handle("notify", (_event, banner: Banner) => {
      shown.push({ title: banner.title, body: banner.body });
      return "shown";
    });
  });
  // Crew behind other windows: every piece of news is a banner, none a toast.
  await crew.window.evaluate(() => {
    document.hasFocus = () => false;
  });
  // Only the lead's: the agents it wrote to answer in their own chats.
  return async () => (await crew.app.evaluate(() => [...((globalThis as { banners?: Banner[] }).banners ?? [])])).filter((banner) => banner.title === "Lead");
}

const settled = () => waitFor(async () => ["idle", "done"].includes((await storedStatus(crew, lead.id)) ?? ""), { timeout: 30_000, message: "the lead's turn is over" });

async function shoot(name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS;
  if (dir) await crew.window.screenshot({ path: path.join(dir, `${name}.png`) });
}

test("an orchestrating bot rings for its opening line and its report, and for none of the letters between", async () => {
  const env = await senderEnv();
  const banners = await recordBanners();
  await sessionRow(crew, lead).first().click({ force: true });
  await composerOf(crew, lead).waitFor();

  await sendInChat(crew, `fanout ${helpers.map((one) => one.id).join(" ")}`);
  await waitFor(async () => (await banners()).length === 1, { timeout: 30_000, message: "the opening line rang" });
  await settled();
  const opened = Date.now();
  assert.deepEqual((await banners()).map((banner) => banner.body), ["Asking 3 agents."]);

  // Three answers, each a turn of the bot's that ends quiet: nothing drawn, nothing rung.
  for (const [index, helper] of helpers.entries()) {
    await run(CREW, ["send", lead.id, `${helper.name} is done (${index + 1} of 3)\nquiet`], { env });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await settled();
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal((await banners()).length, 1, "a quiet turn rang");
  const replies = crew.window.locator("[data-message='assistant']:visible");
  assert.equal(await replies.filter({ hasText: /Reply \d+|NO_REPLY/ }).count(), 0, "a quiet turn drew a reply");

  // The last answer finishes the job: the report rings, though a letter woke the turn. Past the cooldown, so the
  // banner it gets is its own.
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 5500 - (Date.now() - opened))));
  await run(CREW, ["send", lead.id, "All three are in, report back."], { env });
  await waitFor(async () => (await banners()).length === 2, { timeout: 30_000, message: "the report rang" });
  assert.match((await banners())[1]!.body, /^Reply \d+: /);
  await waitFor(async () => (await replies.filter({ hasText: /Reply \d+: / }).count()) === 1, { message: "the report is drawn" });
  await shoot("orchestration-quiet");
});
