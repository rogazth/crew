// The agent of a chat, cared for from its composer: resumed after it paused by itself, started again with /reload, and made faster where its provider can.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, wordsOf, type Crew } from "./harness.ts";
import { shotOf } from "./pictures.ts";

let crew: Crew;

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => messageField(page());
const said = (text: string | RegExp) => page().getByRole("log", { name: "Conversation" }).getByText(text).first();
const row = (id: string) => crew.request<Session>("session_get", { id });
const open = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
const shot = (name: string) => shotOf(crew.window, name);

async function chat(name: string): Promise<Session> {
  const made = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await open(name);
  await field().waitFor();
  return made;
}

async function send(text: string) {
  await field().fill(text);
  // The list of commands takes the first Enter while it is open.
  if (text.startsWith("/")) await field().press("Escape");
  await field().press("Enter");
}

before(async () => {
  crew = await launchCrew();
  // Read as crewd starts: this account can run its models faster.
  await writeFile(path.join(crew.home, "fake-claude-fast"), "");
  crew = await crew.restart();
  crew.window.setDefaultTimeout(15_000);
});
after(() => crew?.close());

test("a chat that paused after 20 turns on its own says so, and Resume lets letters wake it", async () => {
  const { id } = await chat("Paused");
  await send("hello");
  await said(/Reply 1/).waitFor();
  await crew.request("state_set", { key: `auto_turns:${id}`, value: "20" });
  await crew.reload();
  const line = page().getByRole("status").filter({ hasText: "Paused after 20 turns on its own" });
  await line.waitFor();
  await shot("chat-paused");
  await line.getByRole("button", { name: "Resume" }).click();
  await line.waitFor({ state: "detached" });
  assert.equal((await row(id)).paused ?? false, false);
});
