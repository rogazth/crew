// What a chat's own menu does, from its row in the sidebar and from its tab: another name, typed where it is read, read without opening it, and
// deleted, which asks first, closes its tab and takes its subagents with it.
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
const field = () => crew.window.getByRole("textbox", { name: "Name of the chat" });
const isNamed = (id: string, name: string) => waitFor(async () => (await list()).find((one) => one.id === id)?.name === name, { message: `it is called ${name}` });
const shot = (name: string) => shotOf(crew.window, name);

test("a chat gets another name on its own row, and Escape leaves the one it had", async () => {
  const { id } = (await list()).find(({ name }) => name === "Trips")!;
  await row("Trips").click({ button: "right" });
  await item("Rename").waitFor();
  assert.deepEqual(await said(), ["Rename", "Delete"]);
  await item("Rename").click();
  await field().waitFor();
  await waitFor(() => field().evaluate((input) => input === document.activeElement), { message: "the field has the keys" });
  await crew.window.keyboard.type("Never");
  await crew.window.keyboard.press("Escape");
  await row("Trips").waitFor();

  await row("Trips").hover();
  await crew.window.getByRole("button", { name: "More about Trips" }).click();
  await item("Rename").click();
  await field().waitFor();
  await crew.window.keyboard.type("Holidays");
  await crew.window.keyboard.press("Enter");
  await row("Holidays").waitFor();
  await isNamed(id, "Holidays");
});

test("and on its tab", async () => {
  const { id } = (await list()).find(({ name }) => name === "Holidays")!;
  await row("Holidays").click();
  await tabNamed(crew, "Holidays", "middle").click({ button: "right" });
  await item("Rename").click();
  await field().waitFor();
  await crew.window.keyboard.type("Summer");
  await crew.window.keyboard.press("Enter");
  await tabNamed(crew, "Summer", "middle").waitFor();
  await isNamed(id, "Summer");
});

test("one with something new is read without opening it, and then the line is gone", async () => {
  const taxes = (await list()).find(({ name }) => name === "Taxes")!;
  await crew.request("turn_start", { sessionId: taxes.id, cwd: "", text: "hello", nonce: crypto.randomUUID() });
  await waitFor(async () => (await row("Taxes").getAttribute("data-news")) === "unread", { message: "it is unread" });
  await row("Taxes").click({ button: "right" });
  await item("Mark as read").click();
  await menu().waitFor({ state: "hidden" });
  assert.equal(await row("Taxes").getAttribute("data-news"), null);
  await waitFor(async () => (await list()).find(({ id }) => id === taxes.id)!.status === "idle", { message: "its machine knows" });
  await row("Taxes").click({ button: "right" });
  await item("Rename").waitFor();
  assert.deepEqual(await said(), ["Rename", "Delete"]);
  await crew.window.keyboard.press("Escape");
});

test("deleting asks first, and its tab gives its place to the one beside it", async () => {
  await row("Taxes").click();
  await row("Garden").click();
  await stripIs(crew, "Summer Taxes [Garden]", "middle");
  await row("Garden").click({ button: "right" });
  await item("Delete").click();
  await menu().getByText("Delete Garden?").waitFor();
  await shot("chat-delete");
  await item("Cancel").click();
  await menu().waitFor({ state: "hidden" });
  await row("Garden").waitFor();

  // The question does not stay from one time to the next.
  await tabNamed(crew, "Garden", "middle").click({ button: "right" });
  await item("Delete").click();
  await menu().getByText("Delete Garden?").waitFor();
  await item("Delete").click();
  await row("Garden").waitFor({ state: "detached" });
  await menu().waitFor({ state: "hidden" });
  await stripIs(crew, "Summer [Taxes]", "middle");
  assert.ok(!(await list()).some(({ name }) => name === "Garden"));
});

test("one at work with a subagent says so, and both go", async () => {
  const boss = await agentAtWork(crew, { name: "Planner", kind: "terminal" });
  const started = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--autonomy", "auto", "--name", "Helper", "--", `!while [ -d '${crew.root}' ]; do sleep 0.3; done`);
  assert.ok(started.ok, started.text);
  await waitFor(async () => (await list()).some(({ name }) => name === "Helper"), { message: "it has a subagent" });
  await row("Planner").click({ button: "right" });
  await item("Delete").click();
  await menu().getByText("It is still working, and its subagent goes too.").waitFor();
  await shot("chat-delete-working");
  await item("Delete").click();
  await row("Planner").waitFor({ state: "detached" });
  await waitFor(async () => !(await list()).some(({ name }) => name === "Planner" || name === "Helper"), { message: "both are deleted" });
  assert.equal(await row("Helper").count(), 0);
});
