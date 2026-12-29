// What is done with a chat from its row in the sidebar, and only from there: read without opening it, and deleted, which asks first, closes its tab
// and takes its subagents with it. Its tab's menu is of the tab.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork } from "./agents.ts";
import { stripIs, tabNamed } from "./browser.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { shotOf } from "./pictures.ts";

let crew: Crew;

const create = (name: string) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
const list = () => crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id });

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  for (const name of ["Trips", "Taxes", "Garden"]) await create(name);
});
after(() => crew?.close());

const row = (name: string) => crew.window.locator(`.win-list [data-chat][title="${name}"]`);
const menu = () => crew.window.locator("[role=menu][data-open]");
const item = (name: string) => menu().getByRole("menuitem", { name, exact: true });
const said = () => menu().getByRole("menuitem").allTextContents();
const shot = (name: string) => shotOf(crew.window, name);

test("one with something new is read without opening it, and then there is only Delete, which is asked at once", async () => {
  const taxes = (await list()).find(({ name }) => name === "Taxes")!;
  await crew.request("turn_start", { sessionId: taxes.id, cwd: "", text: "hello", nonce: crypto.randomUUID() });
  await waitFor(async () => (await row("Taxes").getAttribute("data-news")) === "unread", { message: "it is unread" });
  await row("Taxes").hover();
  await crew.window.getByRole("button", { name: "More about Taxes" }).click();
  await item("Mark as read").waitFor();
  assert.deepEqual(await said(), ["Mark as read", "Delete"]);
  await shot("chat-menu");
  await item("Mark as read").click();
  await menu().waitFor({ state: "hidden" });
  await waitFor(async () => (await row("Taxes").getAttribute("data-news")) === null, { message: "it is read" });
  await waitFor(async () => (await list()).find(({ id }) => id === taxes.id)!.status === "idle", { message: "its machine knows" });
  for (const ask of [() => row("Taxes").click({ button: "right" }), () => crew.window.getByRole("button", { name: "Delete Taxes" }).click()]) {
    await row("Taxes").hover();
    await ask();
    await menu().getByText("Delete Taxes?").waitFor();
    assert.deepEqual(await said(), ["Cancel", "Delete"]);
    assert.equal(await row("Taxes").getAttribute("data-asked"), "true");
    await item("Cancel").click();
    await menu().waitFor({ state: "hidden" });
    assert.equal(await row("Taxes").getAttribute("data-asked"), null);
  }
});

test("the menu of its tab is only of the tab", async () => {
  await row("Trips").click();
  await tabNamed(crew, "Trips", "middle").click({ button: "right" });
  await item("Close").waitFor();
  assert.deepEqual(await said(), ["Close", "Close others", "Close to the right", "Reopen closed tab", "Move to the right side"]);
  await crew.window.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
});

test("deleting asks first, and its tab gives its place to the one beside it", async () => {
  await row("Taxes").click();
  await row("Garden").click();
  await stripIs(crew, "Trips Taxes [Garden]", "middle");
  await row("Garden").click({ button: "right" });
  await menu().getByText("Delete Garden?").waitFor();
  await shot("chat-delete");
  await item("Cancel").click();
  await menu().waitFor({ state: "hidden" });
  await row("Garden").click({ button: "right" });
  await item("Delete").click();
  await row("Garden").waitFor({ state: "detached" });
  await menu().waitFor({ state: "hidden" });
  await stripIs(crew, "Trips [Taxes]", "middle");
  assert.ok(!(await list()).some(({ name }) => name === "Garden"));
});

test("one at work with a subagent says so, and both go", async () => {
  const boss = await agentAtWork(crew, { name: "Planner", kind: "terminal" });
  const started = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--autonomy", "auto", "--name", "Helper", "--", `!while [ -d '${crew.root}' ]; do sleep 0.3; done`);
  assert.ok(started.ok, started.text);
  await waitFor(async () => (await list()).some(({ name }) => name === "Helper"), { message: "it has a subagent" });
  await row("Planner").click({ button: "right" });
  await menu().getByText("Delete Planner?").waitFor();
  await menu().getByText("It is still working, and its subagent goes too.").waitFor();
  await shot("chat-delete-working");
  await item("Delete").click();
  await row("Planner").waitFor({ state: "detached" });
  await waitFor(async () => !(await list()).some(({ name }) => name === "Planner" || name === "Helper"), { message: "both are deleted" });
  assert.equal(await row("Helper").count(), 0);
});
