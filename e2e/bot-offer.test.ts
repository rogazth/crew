// What a bot offers to choose, against the real daemon: it is under its message, choosing one says it, and once the person said anything it is gone.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Routine } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ greeting: true });
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const offer = () => page().getByRole("group", { name: "Suggested replies" });
const choice = (label: string) => offer().getByRole("button", { name: label });
const field = () => page().getByRole("form", { name: "Message" }).locator("textarea");
const mine = () => page().locator('[data-by="me"]').allInnerTexts();

/** A new bot, that says hello with three choices. */
async function greeted(name: string): Promise<Session> {
  const bot = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null, greet: { locale: "en-US" } });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  await waitFor(async () => (await offer().getByRole("button").count()) === 3, { message: "it offers three" });
  return bot;
}

test("choosing one says it, and leaves what was being written", async () => {
  await greeted("Atlas");
  await field().fill("not yet");
  await choice("Plan my week").click();
  assert.equal(await offer().count(), 0);
  assert.ok(await field().evaluate((area) => area === document.activeElement));
  await page().getByText(/^Reply \d/).waitFor();
  assert.equal((await mine()).length, 1);
  assert.match((await mine())[0]!, /^Plan my week/);
  assert.equal(await field().inputValue(), "not yet");
  assert.equal(await offer().count(), 0);
});

test("saying something else closes it, and it stays while nothing is said", async () => {
  await greeted("Beacon");
  await crew.reload();
  await offer().waitFor();
  await field().fill("something else");
  await field().press("Enter");
  await waitFor(async () => (await offer().count()) === 0, { message: "it is gone" });
  await page().getByText("something else").first().waitFor();
});

test("a routine's report after it leaves it, and it can still be chosen", async () => {
  const bot = await greeted("Cinder");
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "3 emails need an answer.");
  const routine = { id: null, sessionId: bot.id, name: "Mail", enabled: false, prompt: "look\nreplyfile", schedule: JSON.stringify({ kind: "daily", hour: 8, minute: 0, days: [1] }), nextRunAt: null, createdBy: null };
  const { id } = await crew.request<Routine>("routine_upsert", routine);
  await crew.request("routine_run_now", { routineId: id });
  await page().getByText("3 emails need an answer.").first().waitFor({ timeout: 60_000 });
  assert.equal(await offer().getByRole("button").count(), 3);
  await choice("Plan my week").click();
  await waitFor(async () => (await offer().count()) === 0, { message: "it is gone" });
  assert.match((await mine()).at(-1)!, /^Plan my week/);
});
