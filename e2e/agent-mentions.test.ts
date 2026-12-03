// `[@Name](crew:id)`: one way to name a bot or a session, for the user and the agent. The `@` menu sends the link,
// the bubble draws the chip with the name the session has now, and an agent's reply that holds one draws it too.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import { composerOf, launchCrew, newSession, sendInChat, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let workspace: Workspace;

before(async () => {
  crew = await launchCrew();
  await crew.request("settings_set", {
    key: "providers:default", scope: "global",
    value: JSON.stringify({ provider: "claude", model: "", effort: "", access: "auto" }),
  });
  const repo = await crew.makeRepo("mentions", { "README.md": "# mentions\n" });
  workspace = await crew.addWorkspace(repo);
});

after(async () => {
  await crew?.close();
});

async function rename(session: Session, name: string): Promise<void> {
  await crew.request("session_update", {
    id: session.id,
    name,
    provider: session.provider,
    model: session.model ?? "",
    description: session.description ?? "",
    notifications: session.notifications,
    autonomy: session.autonomy,
  });
}

/** What the fake claude has taken in as a user's message in `session`'s conversation. */
async function heard(session: Session): Promise<string[]> {
  const file = path.join(crew.home, ".claude/projects", workspace.path.replace(/[^a-zA-Z0-9]/g, "-"), `${session.id}.jsonl`);
  const text = await readFile(file, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { type?: string; message?: { content?: unknown } })
    .flatMap((record) => (record.type === "user" && typeof record.message?.content === "string" ? [record.message.content] : []));
}

test("a session picked from the @ menu goes to the agent as a link and shows as a chip, before and after a rename", async () => {
  const target = await newSession(crew, workspace.id);
  await rename(target, "Pelican notes");
  const session = await newSession(crew, workspace.id);
  const field = composerOf(crew, session);

  await field.fill("compare with @Pelic");
  await crew.window.getByRole("listbox", { name: "Mentions" }).getByRole("option").filter({ hasText: "Pelican notes" }).first().click();
  await field.pressSequentially("please");
  await sendInChat(crew, "compare with @Pelican notes please");

  // The agent reads the id; there is no note of ids under it any more.
  const link = `[@Pelican notes](crew:${target.id})`;
  await waitFor(async () => (await heard(session)).length === 1, { message: "the CLI took the message in" });
  const [told] = await heard(session);
  assert.equal(told, `compare with ${link} please`);

  // The user's bubble and the agent's echo of it both draw the chip.
  const chips = crew.window.locator(`[data-agent-ref="${target.id}"]`).filter({ visible: true });
  await crew.window.getByText(/Reply 1: compare/).first().waitFor();
  await waitFor(async () => (await chips.count()) >= 2, { message: "the bubble and the reply draw the chip" });
  assert.equal(await chips.first().textContent(), "Pelican notes");
  assert.equal(await crew.window.getByText("[Crew mentions", { exact: false }).count(), 0, "the note of ids is gone");
  assert.equal(await crew.window.getByText("crew:" + target.id, { exact: false }).count(), 0, "raw markdown shows");

  // A rename does not break it: the chip carries the name the session has now.
  await rename(target, "Heron notes");
  await waitFor(async () => (await chips.first().textContent()) === "Heron notes", { message: "the chip follows the rename" });
});

test("a link to a session the app does not know reads as plain @Name, never as markdown", async () => {
  const session = await newSession(crew, workspace.id);
  await sendInChat(crew, "see [@Ghost](crew:00000000-0000-4000-8000-000000000000) now");
  await crew.window.getByText("see @Ghost now", { exact: false }).first().waitFor();
  assert.equal(await crew.window.locator('[data-agent-ref="00000000-0000-4000-8000-000000000000"]').count(), 0);
  assert.equal(await crew.window.getByText("](crew:", { exact: false }).count(), 0, "raw markdown shows");
  void session;
});
