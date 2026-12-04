// In a chat, two letters or more in a row are one fixed line ("{X} messaged {bot}"); a letter alone stays
// the row it is, which opens it. The letters here come from a
// session through the CLI, `crew send`, as that session; the bot answers each with `quiet` (on a line of its own), so nothing
// the reader sees comes between them.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, newSession, pressChord, sendInChat, sessionRow, turnOver, waitFor, type Crew } from "./harness.ts";

const run = promisify(execFile);
const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

let crew: Crew;
let sender: Session;
let bot: Session;

before(async () => {
  crew = await launchCrew();
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  sender = await newSession(crew, workspace.id);
  // Its CLI starts with its first turn.
  await sendInChat(crew, "hello");
  await turnOver(crew);
  bot = await crew.request<Session>("session_create", {
    workspaceId: workspace.id,
    kind: "bot",
    name: "Courier",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
    worktree: null,
  });
  await waitFor(async () => (await sessionRow(crew, bot).count()) > 0, { message: "the bot reaches the sidebar" });
});

after(async () => {
  await crew?.close();
});

/** What the sender's CLI was launched with: the socket and token it speaks to crewd as that session. */
async function senderEnv(): Promise<NodeJS.ProcessEnv> {
  const launch = (await crew.claudeLaunches()).find((one) => one.argv.includes(sender.id));
  assert.ok(launch, "the sender's CLI started");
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

const idle = () => waitFor(async () => (await crew.request<Session>("session_get", { id: bot.id })).status === "idle", { timeout: 30_000, message: "the bot's turn is over" });

/** A letter to the bot, and its turn through. */
async function write(env: NodeJS.ProcessEnv, text: string): Promise<void> {
  await run(CREW, ["send", bot.id, text], { env });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await idle();
}

async function shoot(name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS;
  if (dir) await crew.window.screenshot({ path: path.join(dir, `${name}.png`) });
}

test("a letter alone is a row, the second makes them one fixed line that opens nothing and the chat's search still reaches", async () => {
  const env = await senderEnv();
  await sessionRow(crew, bot).first().click({ force: true });
  const rows = () => crew.window.locator("[data-letter]:visible");
  const line = () => crew.window.locator("[data-block]:visible").filter({ hasText: /messaged\s*Courier/ });

  await write(env, "first note\nquiet");
  await waitFor(async () => (await rows().count()) === 1, { message: "a letter alone is a row" });
  assert.equal(await line().count(), 0, "no line yet");

  await write(env, "second note\nquiet");
  await line().first().waitFor();
  assert.equal(await rows().count(), 0, "the letters have no rows of their own");
  assert.equal(await line().count(), 1, "one line");
  // Fixed: the line opens nothing and clicking it changes nothing. Only a name is a button: it opens its agent.
  assert.equal(await line().first().locator("[aria-expanded], button:not(.crew-mention)").count(), 0);
  assert.ok((await line().first().locator("button.crew-mention").count()) > 0, "the names open their agents");
  await line().first().click();
  assert.equal(await rows().count(), 0);
  await shoot("letters-row");

  // The words of a letter are still found: the hit lands on the line.
  await pressChord(crew, `${MOD}+f`);
  const bar = crew.window.locator("[data-find-bar]");
  await bar.waitFor();
  await new Promise((resolve) => setTimeout(resolve, 800));
  await bar.getByRole("textbox").fill("second note");
  await bar.getByText(/1 of 1/).waitFor({ timeout: 15_000 });
  await waitFor(async () => (await crew.window.locator(".crew-found").filter({ hasText: /messaged\s*Courier/ }).count()) === 1, { message: "the hit marks the line" });
  await bar.getByRole("textbox").press("Escape");
});
