// A subagent that fails is its parent's news, not the workspace's: the rail's
// mark stays quiet, while a failed session of the user's still lights it.
// Opening the failed subagent beside its parent's chat clears its failure.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Session } from "../src/lib/types.ts";
import { installFakeOpencode, launchCrew, newSession, sendInChat, waitFor, type Crew } from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");

const sessions = (crew: Crew, workspaceId: string) => crew.request<Session[]>("session_list", { workspaceId });
const statusOf = async (crew: Crew, workspaceId: string, id: string) =>
  (await sessions(crew, workspaceId)).find((row) => row.id === id)?.status;

test("a failed subagent leaves the workspace's mark quiet and clears once opened", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [main] = crew.workspaces;
  assert.ok(main);
  await installFakeOpencode(crew);

  const shell = await newSession(crew, main.id);
  await sendInChat(crew, `!'${CREW}' sessions delegate --provider opencode --model opencode/nemotron-3.5-lightning-free --effort none --name "Lint pass" -- tidy the imports`);
  const child = await waitFor(
    async () => (await sessions(crew, main.id)).find((row) => row.kind === "child"),
    { timeout: 20_000, message: "the child reaches crewd" },
  );
  await waitFor(async () => (await statusOf(crew, main.id, child.id)) === "idle", { timeout: 20_000, message: "its first turn ends" });

  // Another workspace on screen, so the rail speaks for the first one. A workspace's sessions load
  // when it is first shown, so each check reloads, visits the first and comes back.
  const other = await crew.addWorkspace(await crew.makeRepo("other"));
  const markOf = (id: string) => crew.window.locator(`[data-sidebar-rail] [data-rail-id="${id}"]`);
  const mark = markOf(main.id);
  const railAfter = async (id: string, status: string) => {
    await crew.request("session_set_status", { id, status });
    // The parent's own finished turn is read, so only the subagent has anything to say.
    await waitFor(async () => !["working", "starting"].includes((await statusOf(crew, main.id, shell.id)) ?? ""), { timeout: 20_000, message: "the parent's turn ends" });
    await crew.request("session_mark_read", { id: shell.id });
    await crew.reload();
    await mark.click();
    await crew.window.locator("[data-agents-segment]").first().waitFor();
    await markOf(other.id).click();
  };

  // A subagent at work still shows on the workspace: the rail sees it.
  await railAfter(child.id, "working");
  await mark.getByRole("img", { name: "Working" }).waitFor({ timeout: 10_000 });

  // Failed, it does not: that is its parent's news.
  await railAfter(child.id, "error");
  await mark.getByRole("img", { name: "Working" }).waitFor({ state: "detached", timeout: 10_000 });
  assert.equal(await mark.getByRole("img").count(), 0, "a failed subagent does not light the workspace");

  // Opened beside its parent's chat, the failed subagent is read.
  await mark.click();
  await crew.window.locator("[data-agents-segment]").first().click();
  await crew.window.locator("[data-agent-list] [data-entry]").filter({ hasText: "Lint pass" }).click();
  await crew.window.locator("[data-agent-view]").waitFor();
  await waitFor(async () => (await statusOf(crew, main.id, child.id)) === "idle", { timeout: 10_000, message: "opening it clears its failure" });
});
