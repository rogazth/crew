// The speed of a chat's model, picked from its composer where its provider can go faster.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";
import { shotOf } from "./pictures.ts";

let crew: Crew;

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => messageField(page());
const row = (id: string) => crew.request<Session>("session_get", { id });
const open = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
const shot = (name: string) => shotOf(crew.window, name);

async function chat(name: string): Promise<Session> {
  const made = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await open(name);
  await field().waitFor();
  return made;
}

before(async () => {
  crew = await launchCrew();
  // Read as crewd starts: this account can run its models faster.
  await writeFile(path.join(crew.home, "fake-claude-fast"), "");
  crew = await crew.restart();
  crew.window.setDefaultTimeout(15_000);
});
after(() => crew?.close());

test("Fast is beside the model, where the account has it", async () => {
  const { id } = await chat("Quick");
  const model = page().getByRole("form", { name: "Message" }).getByRole("button", { name: /^Model:/ });
  await model.click();
  const fast = crew.window.getByRole("switch", { name: "Fast" });
  await fast.click();
  await waitFor(async () => (await row(id)).serviceTier === "fast", { message: "it is kept" });
  await shot("chat-fast");
  await crew.window.keyboard.press("Escape");
  await waitFor(async () => /, Fast$/.test((await model.getAttribute("aria-label")) ?? ""), { message: "the chip says so" });
  await model.click();
  await fast.click();
  await waitFor(async () => !(await row(id)).serviceTier, { message: "and back" });
  await crew.window.keyboard.press("Escape");
});
