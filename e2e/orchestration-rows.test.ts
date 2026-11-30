// Plan 2026-10-12 (decisions 19-24 and 15): how a session's orchestration reads
// in its transcript. The chat's CLI is the fake claude, which makes the Crew
// tool calls itself (`crew`): the calls and the answers Crew gives, with no
// session behind them, enough to draw the rows. A message that really reached
// a child (`crew send`, as the session) is named by `crewsent`, so its row can
// open that child's thread at the letter.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Session } from "../src/lib/types.ts";
import { holdsFor, installFakeOpencode, launchCrew, newSession, sessions, waitFor, type Crew, composerOf, turnOver } from "./harness.ts";

const run = promisify(execFile);
const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

let crew: Crew;
let chat: Session;

before(async () => {
  crew = await launchCrew();
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await crew.request("settings_set", {
    key: "providers:default", scope: "global",
    value: JSON.stringify({ provider: "claude", model: "", effort: "", access: "auto" }),
  });
  await crew.reload();
  await installFakeOpencode(crew);
  chat = await newSession(crew, workspace.id);
  await composer().waitFor();
});

after(async () => {
  await crew?.close();
});

const composer = () => composerOf(crew, chat);
// innerText puts a break after an inline-flex name; the window draws "billing-ui's" as one word.
const flat = (text: string) => text.replace(/\s+/g, " ").replace(/ 's\b/g, "'s").trim();

async function send(text: string): Promise<void> {
  await turnOver(crew);
  const field = composer();
  await field.fill(text);
  await waitFor(() => crew.window.getByRole("button", { name: "Send", exact: true }).isEnabled(), { message: "the composer can send" });
  await field.press("Enter");
}

const idle = () =>
  waitFor(async () => (await crew.request<Session>("session_get", { id: chat.id })).status === "idle", { timeout: 30_000, message: "the turn is over" });

/** With E2E_SHOTS set, the window as it is, light and dark. */
async function shoot(name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  await crew.window.emulateMedia({ colorScheme: "light" });
  await crew.window.screenshot({ path: path.join(dir, `${name}.png`) });
  await crew.window.emulateMedia({ colorScheme: "dark" });
  await crew.window.screenshot({ path: path.join(dir, `${name}-dark.png`) });
  await crew.window.emulateMedia({ colorScheme: null });
}

const row = (text: string | RegExp) => crew.window.locator("[data-block]").filter({ hasText: text }).last();

test("Crew calls draw as beats that say who and to whom, never the words: subagents, a report, sessions started, a message; control calls stay rows", async () => {
  await send("crew");
  await row("See who is in the workspace").waitFor({ timeout: 30_000 });
  await idle();

  // A subagent that answered: that it started, that it reported, and not what it said.
  const beats = () => crew.window.locator("[data-beat]");
  assert.equal(await crew.window.locator("[data-agent-start]").filter({ hasText: /scout|reviewer/ }).count(), 2, "the scout and the reviewer");
  const report = crew.window.locator("[data-report]");
  assert.equal(await report.count(), 1);
  assert.match(flat(await report.innerText()), /scout reported to/);
  assert.doesNotMatch(flat(await report.innerText()), /4 callers/, "no preview of the report");

  // Sessions started: a beat each, the one that failed saying why.
  assert.equal(await crew.window.locator("[data-agent-start]").filter({ hasText: /billing-ui|refunds-api/ }).count(), 2);
  const failed = beats().filter({ hasText: /could not start.*docs-sweep.*no free worktree name/ });
  assert.equal(await failed.count(), 1);
  await failed.scrollIntoViewIfNeeded();
  await shoot("transcript-start-sessions");

  // A message out: who, to whom and how it went over, and not what it said.
  const message = beats().filter({ hasText: /wrote to.*refunds-api/ }).last();
  assert.match(flat(await message.innerText()), /wrote to refunds-api · read mid-turn/);
  // A session is never drawn with the bot's face, even when the chat does not know which CLI it runs.
  assert.equal(await message.locator('[data-face="unknown"]').count(), 0);
  assert.equal(await crew.window.locator("[data-block]").getByRole("button").locator('[data-face="unknown"]').count(), 0);
  assert.equal(await crew.window.getByText("Decision: partial refunds keep the 90-day limit.").count(), 0, "no preview of the message");
  await message.getByRole("button").click();
  await crew.window.getByText("Decision: partial refunds keep the 90-day limit.").waitFor();
  await crew.window.keyboard.press("Escape");

  // The control rows: one line each.
  const text = flat(await crew.window.locator("[data-block]").allInnerTexts().then((all) => all.join(" | ")));
  for (const sentence of [
    "Interrupted billing-ui and redirected it",
    "Read billing-ui last 12 messages",
    "See who is in the workspace 3 sessions, 1 subagent, 3 bots",
    "Stopped docs-sweep",
    "Deleted docs-sweep",
  ]) {
    assert.ok(text.includes(sentence), `${sentence}\n${text}`);
  }
  assert.equal(await crew.window.getByText("Stop the illustration work: copy only.").count(), 0, "no preview of the redirect");
  // The checkpoint row is gone: no "wrote to" arrows.
  assert.equal(await crew.window.getByLabel("to", { exact: true }).count(), 0);

  await row("See who is in the workspace").scrollIntoViewIfNeeded();
  await shoot("transcript-orchestrator");
});

/** What the chat's CLI was launched with: the socket and token it speaks to crewd as the session. */
async function sessionEnv(): Promise<NodeJS.ProcessEnv> {
  const launch = (await crew.claudeLaunches()).find((one) => one.argv.includes(chat.id));
  assert.ok(launch, "the chat's CLI started");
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

test("a message to a child opens its thread in the right panel at the letter, with no highlight", async () => {
  const env = await sessionEnv();
  await run(CREW, ["sessions", "delegate", "--provider", "opencode", "--model", "opencode/big-pickle", "--effort", "none", "--name", "Lint pass", "--", "tidy the imports"], { env });
  const child = await waitFor(async () => (await sessions(crew, chat.workspaceId)).find((one) => one.parentId === chat.id), {
    timeout: 20_000,
    message: "the child reaches crewd",
  });
  await waitFor(async () => (await crew.request<Session>("session_get", { id: child.id })).lastEvent?.kind === "report", {
    timeout: 20_000,
    message: "the child reports",
  });
  await crew.window.locator("[data-report]").filter({ hasText: "Lint pass" }).first().waitFor({ timeout: 30_000 });
  await idle();
  const sent = await run(CREW, ["--json", "send", child.id, "Use the existing component"], { env });
  const letter = /"letter_id"\s*:\s*"([^"]+)"/.exec(sent.stdout)?.[1];
  assert.ok(letter, sent.stdout);

  // The child answers the letter and its report wakes the parent: let that turn end first.
  await waitFor(async () => (await crew.window.locator("[data-report]").filter({ hasText: "Lint pass" }).count()) >= 2, { timeout: 30_000, message: "the child's second report" });
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  await idle();
  await send(`crewsent ${child.id} ${letter} Lint pass`);
  const message = crew.window.locator(`[data-beat][data-letter="${letter}"]`);
  await message.waitFor({ timeout: 30_000 });
  await idle();
  assert.match(flat(await message.innerText()), /wrote to Lint pass/);
  await message.getByRole("button").click();

  const page = crew.window.locator("[data-agent-view]");
  await page.waitFor();
  const arrived = page.locator(`[data-letter="${letter}"]`);
  await arrived.waitFor();
  assert.match(flat(await arrived.innerText()), /Use the existing component/);
  assert.doesNotMatch((await arrived.getAttribute("class")) ?? "", /crew-found/, "the panel opens there without a flash");
  assert.equal(await crew.window.locator(`[data-beat][data-letter="${letter}"] button`).evaluate((el) => el.className.includes("bg-card")), true, "the beat says it is open");
  await shoot("thread-at-letter");
  await crew.window.keyboard.press("Escape");
  await page.waitFor({ state: "detached" });
});

/** A subagent that stops to ask, started from the chat's session. */
async function askingChild(name: string, prompt: string) {
  const env = await sessionEnv();
  const known = new Set((await sessions(crew, chat.workspaceId)).map((one) => one.id));
  await run(CREW, ["sessions", "delegate", "--provider", "opencode", "--model", "opencode/big-pickle", "--effort", "none", "--name", name, "--", prompt], { env });
  return waitFor(async () => (await sessions(crew, chat.workspaceId)).find((one) => one.parentId === chat.id && one.name === name && !known.has(one.id)), {
    timeout: 20_000,
    message: "the child reaches crewd",
  });
}

test("a child's question goes to its parent, not to the person: the clip counts it as working, and it can still be answered in its thread", async () => {
  // The prompt keeps its place whatever the clip over it says, or whether it says anything.
  const prompt = crew.window.locator("form[data-composer]:visible").first();
  const top = async () => (await prompt.boundingBox())?.y;
  const before = await top();
  const child = await askingChild("refunds-api", "Check the refund limits ASKQUESTION");
  await waitFor(async () => (await crew.request<Session>("session_get", { id: child.id })).status === "needs-input", {
    timeout: 30_000,
    message: "the child stops to ask",
  });
  const asked = await crew.request<Session>("session_get", { id: child.id });
  assert.equal(asked.lastEvent?.asksOf, "parent", "a question is its parent's, whatever its autonomy");
  const clip = crew.window.locator("[data-agent-clip]");
  await clip.waitFor({ timeout: 30_000 });
  assert.equal(await top(), before, "the prompt did not move when the clip came");
  await holdsFor(1500, async () => (await crew.window.locator("[data-notice]").count()) === 0 || "the clip asks the person", "the clip asked the person");
  assert.equal(await crew.window.locator("[data-beat]").filter({ hasText: /refunds-api.*asked/ }).count(), 0, "no beat for the question");
  assert.equal(await crew.window.getByText("Keep the 90-day limit", { exact: true }).count(), 0, "no card in the parent's chat");
  await shoot("question-to-parent");

  // The person may still answer it, in the subagent's thread: the clip opens the list, the list the agent.
  await clip.locator("[data-agents-working]").click();
  await crew.window.locator(`[data-entry="session:${child.id}"]`).first().click();
  const thread = crew.window.locator("[data-agent-view]");
  await thread.waitFor();
  await thread.getByText("Keep the 90-day limit", { exact: true }).click();
  await thread.getByRole("button", { name: /^Send/ }).click();
  await crew.window.getByText(/Done: Check the refund limits ASKQUESTION \[answers: .*keep/).first().waitFor({ timeout: 30_000 });
  await crew.window.keyboard.press("Escape");
  await thread.waitFor({ state: "detached" });
  await idle();
});

test("a child's approval its parent cannot decide goes to the person: the clip opens to Deny and Allow, and Allow there runs it", async () => {
  const child = await askingChild("billing-ui", "Run the billing fixtures ASKAPPROVAL");
  const clip = crew.window.locator("[data-notice]");
  await clip.waitFor({ timeout: 30_000 });
  assert.match(flat(await clip.innerText()), /1 agent needs you/);
  assert.equal(await clip.getByRole("button", { name: "Dismiss" }).count(), 0, "nothing to wave it away with");
  const asked = await crew.request<Session>("session_get", { id: child.id });
  assert.equal(asked.status, "needs-input");
  assert.equal(asked.lastEvent?.asksOf, "user", "the parent runs on auto: the approval is the person's");
  const rows = clip.locator("[data-clip-row]");
  assert.equal(await clip.getAttribute("data-expanded"), null, "closed until the line is clicked");
  await shoot("approval-clip-closed");

  await clip.locator("[data-agent-notice]").click();
  assert.equal(await clip.getAttribute("data-expanded"), "", "the line opens it");
  const row = rows.filter({ hasText: "billing-ui" });
  await row.getByRole("button", { name: "Allow", exact: true }).waitFor();
  // Past the spring that opens it, for the picture.
  if (process.env.E2E_SHOTS) await crew.window.waitForTimeout(700);
  await shoot("approval-clip-open");
  await row.getByRole("button", { name: "Allow", exact: true }).click();
  await crew.window.getByText(/Done: Run the billing fixtures ASKAPPROVAL \[decision: once\]/).first().waitFor({ timeout: 30_000 });
  await clip.waitFor({ state: "detached" });
  await idle();
});

test("A background subagent that finishes is said once, by its call's beat: what it woke takes no line of its own, and ends the turn that sent it", async () => {
  const footers = () => crew.window.locator("[data-turn-footer]").count();
  const before = await footers();
  await send("agentdone");
  await crew.window.getByText("Report read.", { exact: true }).waitFor({ timeout: 30_000 });
  await idle();
  assert.equal(await footers(), before + 1, "one line (copy, the time) for the turn and the one its report woke");
  assert.equal(await crew.window.getByText(/Reply \d+: agentdone/).count(), 1, "the reply between stays in sight");
  const beat = crew.window.locator("[data-beat]").filter({ hasText: /Explore the repo.*finished/ });
  assert.equal(await beat.count(), 1, "the call's beat says it finished");
  assert.equal(await crew.window.getByText(/Agent "Explore the repo" finished/).count(), 0, "no line beside the beat");
  await beat.scrollIntoViewIfNeeded();
  await shoot("transcript-subagent-finished");
});

test("a finished turn that folds behind \"Worked for\" keeps what it captured in sight under the line", async () => {
  await send("shots");
  await crew.window.getByText(/Reply \d+: shots/).waitFor({ timeout: 30_000 });
  await idle();
  const fold = crew.window.getByRole("button", { name: /^Worked/ }).last();
  await fold.waitFor();
  const captures = crew.window.locator(".crew-captures").last().locator(".crew-capture");
  await waitFor(async () => (await captures.count()) === 2, { message: "both screenshots under the fold's line" });
  await fold.scrollIntoViewIfNeeded();
  await shoot("transcript-fold-captures");
});
