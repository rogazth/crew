// crewd dies right after Enter: the window comes back, and the message is in the chat once, whether crewd had it or not, with what was being written.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { crewdPid, launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => page().getByRole("form", { name: "Message" }).locator("textarea");
const mine = () => page().locator('[data-by="me"] .talk-fill').allInnerTexts();

test("a message sent as crewd dies is there once", async () => {
  const session = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Dying", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Dying", exact: true }).click();
  await field().fill("only once");
  const pid = await crewdPid(crew);
  await crew.window.evaluate(() => Object.assign(window, { old: true }));
  await field().press("Enter");
  await field().pressSequentially("and next");
  process.kill(pid, "SIGKILL");
  await waitFor(() => crew.window.evaluate(() => !("old" in window)).catch(() => false), { timeout: 30_000, message: "the window comes back" });
  await waitFor(async () => (await field().inputValue()) === "and next", { message: "what was being written is back" });
  await page().getByText(/Reply \d/).first().waitFor();
  assert.deepEqual(await mine(), ["only once"]);
  const { blocks } = await crew.request<{ blocks: { role: string; text: string }[] }>("transcript_tail", { sessionId: session.id, limit: 50 });
  assert.equal(blocks.filter(({ role, text }) => role === "user" && text === "only once").length, 1);
  assert.equal(await page().getByRole("alert").count(), 0);
  await crew.reload();
  await waitFor(async () => (await mine()).join() === "only once", { message: "and still once after another reload" });
});
