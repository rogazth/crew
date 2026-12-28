// Routines. A bot's, against the real daemon: made in a dialog, it runs and says what its bot answered, is changed and moved to another bot without
// losing a schedule nobody touched, paused, and deleted. The fake claude answers with a file's words. Those no bot runs are acted out by the window
// (src/state/sessionRoutines.pretend.ts), and crewd hears nothing of them.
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
});

after(async () => {
  await crew?.close();
});

const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const card = (name: string) => crew.window.getByRole("list", { name: "Routines" }).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name, exact: true }) });
const place = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Routines", exact: true });
const kept = async () => (await crew.request<ScheduledRoutine[]>("routine_list")).map(({ routine }) => routine);
const choose = async (list: string, option: string) => {
  await crew.window.getByRole("combobox", { name: list, exact: true }).click();
  // The sidebar's rows are options too.
  await crew.window.locator("[data-open]").getByRole("option", { name: option, exact: true }).click();
};

const dialog = () => crew.window.getByRole("dialog", { name: "New routine", exact: true });
const field = (name: string, within = dialog()) => within.getByRole("textbox", { name, exact: true });
const add = () => page("Routines").getByRole("button", { name: "New routine" }).click();
const sessions = () => crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id });

test("with no bot one is made all the same, in a session of its own each time, and is there after a reload", async () => {
  await place().click();
  await crew.window.getByText("No routines yet").waitFor();
  await add();
  await waitFor(() => field("Name").evaluate((el) => el === document.activeElement), { message: "it opens on its name" });
  assert.equal(await dialog().getByRole("combobox", { name: "Chat" }).textContent(), "New session each time");
  await dialog().getByRole("button", { name: /^Model: Claude/ }).waitFor();
  await crew.window.keyboard.type("Morning news");
  assert.ok(await dialog().getByRole("button", { name: "Create" }).isDisabled());
  await field("Instructions").fill("The news on electric bikes");
  await crew.window.keyboard.press(`${MOD}+Enter`);
  const news = page("Morning news");
  await news.getByText(/^Next run .* at 9:00 am$/).waitFor();
  const before = (await sessions()).length;
  await news.getByRole("button", { name: "Run now" }).click();
  await news.getByText("Running now").waitFor();
  await crew.window.getByRole("list", { name: "Last runs" }).getByText("Done. There is nothing left for you to do.").waitFor();
  assert.equal((await kept()).length, 0);
  assert.equal((await sessions()).length, before);
  await crew.reload();
  await place().click();
  await card("Morning news").waitFor();
});

test("it goes on with a session instead, which its page opens, and says so once that one is deleted", async () => {
  const row = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Quarterly report", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await card("Morning news").getByRole("button", { name: "Morning news" }).click();
  await choose("Chat", "Quarterly report");
  const news = page("Morning news");
  assert.equal(await news.getByRole("button", { name: /^Model: / }).count(), 0);
  await news.getByRole("button", { name: "Save", exact: true }).click();
  await news.getByRole("button", { name: "Open chat" }).click();
  await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name: "Quarterly report", selected: true }).waitFor();
  // Its tab goes with it, back to where it was opened from.
  await crew.request("session_delete", { id: row.id });
  await news.getByText("The session Quarterly report was deleted").waitFor();
  assert.ok(await news.getByRole("button", { name: "Run now" }).isDisabled());
  await crew.window.keyboard.press("Escape");
  await card("Morning news").getByText("Session deleted").waitFor();
  assert.ok(await card("Morning news").getByRole("switch").isDisabled());
  await card("Morning news").getByRole("button", { name: "Morning news" }).click();
  await crew.window.getByRole("button", { name: "More for Morning news" }).click();
  await crew.window.getByRole("menuitem", { name: "Delete" }).click();
  await crew.window.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await crew.window.getByText("No routines yet").waitFor();
});

test("one for a bot is asked about before it is let go, and is made on its machine", async () => {
  bots = [];
  for (const name of ["Planner", "Scribe"]) {
    bots.push(
      await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null }),
    );
  }
  await add();
  await field("Name").fill("Morning summary");
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("alertdialog", { name: "Discard this routine?" }).getByRole("button", { name: "Keep editing" }).click();
  assert.equal(await field("Name").inputValue(), "Morning summary");
  await field("Instructions").fill("say what is new\nreplyfile");
  await choose("Chat", "Planner");
  await choose("Repeats", "Weekdays");
  await crew.window.getByRole("combobox", { name: "Time" }).fill("8:05");
  // The list it opens goes with the keys.
  await crew.window.keyboard.press("Tab");
  await dialog().getByRole("button", { name: "Create" }).click();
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
  await choose("Chat", "Scribe");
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
