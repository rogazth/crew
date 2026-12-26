// Routines against the real daemon: one is made from a draft that is on no list until then, runs and says what its bot answered,
// is changed and moved to another bot without losing a schedule nobody touched, paused, and deleted. The fake claude answers with a file's words.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ScheduledRoutine } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let bots: Session[];

before(async () => {
  crew = await launchCrew();
  bots = [];
  for (const name of ["Planner", "Scribe"]) {
    bots.push(
      await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null }),
    );
  }
});

after(async () => {
  await crew?.close();
});

const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const card = (name: string) => crew.window.getByRole("list", { name: "Routines" }).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name, exact: true }) });
const place = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Routines", exact: true });
const kept = async () => (await crew.request<ScheduledRoutine[]>("routine_list")).map(({ routine }) => routine);
const choose = async (list: string, option: string) => {
  await crew.window.getByRole("combobox", { name: list }).click();
  // The sidebar's rows are options too.
  await crew.window.locator("[data-open]").getByRole("option", { name: option, exact: true }).click();
};

test("a draft is on no list until it is made, and is asked about before it is let go", async () => {
  await place().click();
  await crew.window.getByRole("button", { name: "New routine" }).click();
  const draft = page("New routine");
  await waitFor(() => draft.getByRole("textbox", { name: "Name" }).evaluate((el) => el === document.activeElement), { message: "it opens on its name" });
  assert.ok(await draft.getByRole("button", { name: "Save", exact: true }).isDisabled());
  await crew.window.keyboard.type("Morning summary");
  await draft.getByRole("heading", { level: 1, name: "New routine" }).waitFor();
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("button", { name: "Keep editing" }).click();
  assert.equal((await kept()).length, 0);

  await crew.window.getByRole("textbox", { name: "Instructions" }).fill("say what is new\nreplyfile");
  await choose("Repeats", "Weekdays");
  await crew.window.getByRole("combobox", { name: "Time" }).fill("8:05");
  // The list it opens goes with the keys.
  await crew.window.keyboard.press("Tab");
  await crew.window.getByRole("button", { name: "Save", exact: true }).click();
  const [routine] = await waitFor(async () => ((await kept()).length ? kept() : null), { message: "crewd has it" });
  assert.deepEqual(JSON.parse(routine!.schedule), { kind: "daily", hour: 8, minute: 5, days: [1, 2, 3, 4, 5] });
  assert.equal(routine!.sessionId, bots[0]!.id);
  assert.ok(routine!.nextRunAt! > Date.now());
  await page("Morning summary").getByText(/^Next run .* at 8:05 am$/).waitFor();
});

test("it runs now, and its page says what it delivered", async () => {
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), "3 emails need an answer.");
  await page("Morning summary").getByRole("button", { name: "Run now" }).click();
  const runs = crew.window.getByRole("list", { name: "Last runs" });
  await runs.getByText("3 emails need an answer.").waitFor({ timeout: 60_000 });
});

test("a change is saved over what it is, and a cron with no plain words stays as it was", async () => {
  const [routine] = await kept();
  const { id, sessionId, name, prompt } = routine!;
  const schedule = JSON.stringify({ kind: "cron", expression: "0 9 1 1 *" });
  await crew.request("routine_upsert", { id, sessionId, name, enabled: true, prompt, schedule, nextRunAt: new Date(new Date().getFullYear() + 1, 0, 1, 9).getTime(), createdBy: null });
  await crew.reload();
  await place().click();
  await card("Morning summary").getByText("Cron 0 9 1 1 *").waitFor();
  await card("Morning summary").getByRole("button", { name: "Morning summary" }).click();
  assert.equal(await crew.window.getByRole("textbox", { name: "Cron" }).inputValue(), "0 9 1 1 *");

  await crew.window.getByRole("textbox", { name: "Name" }).fill("New year");
  assert.ok(await page("Morning summary").getByRole("button", { name: "Run now" }).isDisabled());
  await choose("Bot", "Scribe");
  await crew.window.getByRole("button", { name: "Save", exact: true }).click();
  await page("New year").getByRole("button", { name: "Run now" }).waitFor();
  const [saved] = await kept();
  assert.deepEqual([saved!.name, saved!.schedule, saved!.sessionId], ["New year", schedule, bots[1]!.id]);
});

test("coming back to its tab finds it, and the sidebar goes back to the list", async () => {
  const { window } = crew;
  await window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();
  await window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name: "Routines" }).click();
  await page("New year").waitFor();
  await place().click();
  await card("New year").waitFor();
});

test("closing its tab forgets it, asking first about what is typed", async () => {
  const { window } = crew;
  const tab = () => window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name: "Routines" });
  const open = () => card("New year").getByRole("button", { name: "New year" }).click();
  await open();
  await window.keyboard.press(`${MOD}+w`);
  await tab().waitFor({ state: "detached" });
  await place().click();
  await open();
  await window.getByRole("textbox", { name: "Name" }).fill("Old year");
  await tab().click({ button: "middle" });
  const asks = window.getByRole("dialog", { name: "Discard your changes?" });
  await asks.getByRole("button", { name: "Keep editing" }).click();
  assert.equal(await window.getByRole("textbox", { name: "Name" }).inputValue(), "Old year");
  await tab().click({ button: "middle" });
  await asks.getByRole("button", { name: "Discard" }).click();
  await tab().waitFor({ state: "detached" });
  await window.keyboard.press(`${MOD}+Shift+t`);
  await card("New year").waitFor();
  assert.equal((await kept())[0]!.name, "New year");
});

test("it is paused from its card, goes on from its page, and is deleted there once asked", async () => {
  const { window } = crew;
  await card("New year").getByRole("switch").click();
  await waitFor(async () => !(await kept())[0]!.enabled, { message: "it is paused" });
  await card("New year").getByRole("button", { name: "New year" }).click();
  await page("New year").getByText("Paused").waitFor();
  const more = () => window.getByRole("button", { name: "More for New year" }).click();
  await more();
  // Two groups, and one line between them.
  await window.getByRole("menuitem", { name: "Delete" }).waitFor();
  assert.deepEqual(await window.locator("[role=menu][data-open]").locator("[role=menuitem], [role=separator]").evaluateAll((all) => all.map((one) => one.textContent)), ["Resume", "", "Delete"]);
  await window.getByRole("menuitem", { name: "Resume" }).click();
  await waitFor(async () => (await kept())[0]!.enabled, { message: "it goes on" });
  await more();
  await window.getByRole("menuitem", { name: "Pause" }).waitFor();
  await window.getByRole("menuitem", { name: "Delete" }).click();
  assert.equal((await kept()).length, 1);
  await window.getByText("Delete New year?").waitFor();
  await window.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await window.getByText("No routines yet").waitFor();
  assert.equal((await kept()).length, 0);
});
