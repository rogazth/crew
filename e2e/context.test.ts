// How full a chat's context is, in the tray under Send: against the real daemon and a provider that says it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, wordsOf, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const form = () => page().getByRole("form", { name: "Message" });
const ring = () => page().getByRole("button", { name: /^Context:/ });
const card = () => crew.window.getByRole("dialog", { name: "Context window" });
const reads = (used: string) => page().getByRole("button", { name: `Context: ${used} used`, exact: true }).waitFor();

async function chat(name: string, more: Partial<Session> = {}) {
  const made = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null, ...more });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
  await form().locator("[data-write]").waitFor();
  return made;
}

async function send(text: string) {
  await form().locator("[data-write]").fill(text);
  await form().locator("[data-write]").press("Enter");
}

test("the ring comes with the first reading, and nothing beside it moves", async () => {
  await chat("Counting");
  const model = form().getByRole("button", { name: /^Model:/ });
  const across = async () => model.boundingBox().then((box) => [box!.x, box!.width]);
  const before = await across();
  assert.equal(await ring().count(), 0);
  await send("one");
  await reads("20k of 200k tokens, 10%");
  assert.deepEqual(await across(), before);
  const middle = async (button: Locator) => button.boundingBox().then((box) => box!.x + box!.width / 2);
  assert.equal(await middle(ring()), await middle(form().getByRole("button", { name: "Send" })));
  await crew.reload();
  await reads("20k of 200k tokens, 10%");
});

test("it opens and closes with the keys, and compacts when it is asked", async () => {
  await send("two");
  await reads("40k of 200k tokens, 20%");
  await form().getByRole("button", { name: "Send" }).waitFor();
  await ring().focus();
  await crew.window.keyboard.press("Enter");
  await card().getByText("Compacts at 160k").waitFor();
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "detached" });
  await waitFor(() => ring().evaluate((button) => button === document.activeElement), { message: "the focus is back on the ring" });

  await form().locator("[data-write]").fill("still writing");
  await ring().click();
  await card().getByRole("button", { name: "Compact now" }).click();
  await card().getByText("Compacting", { exact: true }).waitFor();
  await reads("20k of 200k tokens, 10%");
  await card().getByText("Compacts at 160k").waitFor();
  await waitFor(() => card().getByRole("button", { name: "Compact now" }).isEnabled(), { message: "it can be asked again" });
  assert.equal(await wordsOf(form().locator("[data-write]")), "still writing");
  await page().getByRole("log", { name: "Conversation" }).getByText("Context compacted").waitFor();
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "detached" });

  await send("work 20");
  await form().getByRole("button", { name: "Stop" }).waitFor();
  await ring().click();
  await waitFor(() => card().getByRole("button", { name: "Compact now" }).isDisabled(), { message: "not while it works" });
  await crew.window.keyboard.press("Escape");
  await form().getByRole("button", { name: "Stop" }).click();
});

test("a bot has none: it starts anew by itself", async () => {
  const { id } = await chat("Keeper", { kind: "bot" });
  await send("hello");
  await waitFor(() => crew.request<{ used: number } | null>("session_context", { sessionId: id }).then((reading) => Boolean(reading?.used)), { message: "its reading is known" });
  assert.equal(await ring().count(), 0);
});
