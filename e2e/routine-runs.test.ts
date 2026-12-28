// How a routine went the last times, on its card: a mark each, told apart by shape and said in words, and none for one that never ran. With a
// pointer and on a phone.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { drawn } from "./pictures.ts";

const SHOTS = process.env.E2E_SHOTS;
/** The last one first, as crewd keeps them. */
const STATUSES = ["ok", "error", "ok", "skipped", "ok", "ok", "error", "ok", "ok"];

let crew: Crew;
let opened: Phone;

before(async () => {
  crew = await launchCrew();
  const bot = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Planner", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  const at = Date.now() + 86_400_000;
  for (const [id, name] of [["a", "Morning summary"], ["b", "Never ran"]]) {
    await crew.request("routine_upsert", { id, sessionId: bot.id, name, enabled: true, prompt: "Go", schedule: JSON.stringify({ kind: "daily", hour: 8, minute: 0 }), nextRunAt: at, createdBy: null });
  }
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const runs = STATUSES.map((status, index) => ({ id: `run-${index}`, startedAt: Date.now() - (index + 1) * 3_600_000, finishedAt: Date.now() - index * 3_600_000, status, trigger: "schedule" }));
    database.prepare("UPDATE routines SET runs_json = ? WHERE id = 'a'").run(JSON.stringify(runs));
    database.close();
  });
  await drawn(crew);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const card = (page: Page, name: string) => page.getByRole("list", { name: "Routines" }).getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

async function looks(page: Page) {
  const marks = card(page, "Morning summary").getByRole("img", { name: "Last 7 runs: 4 done, 2 failed, 1 skipped" });
  await marks.waitFor();
  const shapes = await marks.locator("[data-run]").evaluateAll((all) => all.map((mark) => `${mark.getAttribute("data-run")} ${mark.children.length}`));
  assert.deepEqual(shapes, ["error 2", "ok 1", "ok 1", "skipped 1", "ok 1", "error 2", "ok 1"]);
  await card(page, "Never ran").waitFor();
  assert.equal(await card(page, "Never ran").getByRole("img", { name: /^Last / }).count(), 0);
  const [box, name, control] = [(await marks.boundingBox())!, (await card(page, "Morning summary").locator("[data-name]").boundingBox())!, (await card(page, "Morning summary").getByRole("switch").boundingBox())!];
  assert.ok(box.x >= name.x + name.width && box.x + box.width <= control.x, "between the name and the switch");
}

/** One no bot runs is kept by each window for itself (sessionRoutines.pretend.ts): the same is put in it here. */
async function withoutBot(page: Page) {
  const runs = STATUSES.map((status, index) => ({ id: `own-${index}`, startedAt: Date.now() - (index + 1) * 3_600_000, finishedAt: Date.now() - index * 3_600_000, status, trigger: "schedule" }));
  const one = { id: "own", workspaceId: crew.workspaces[0]!.id, name: "On its own", prompt: "Go", schedule: JSON.stringify({ kind: "daily", hour: 9, minute: 0 }), enabled: true, nextRunAt: Date.now() + 86_400_000, chat: { kind: "new", provider: "claude", model: "" }, runs };
  await page.evaluate((one) => localStorage.setItem("crew:session-routines", JSON.stringify({ state: { rows: { own: one } }, version: 0 })), one);
  await page.reload();
}

/** The card of one no bot runs has the same marks, and both are read in the dark. */
async function alsoWithoutBot(page: Page, photo: string) {
  await card(page, "On its own").getByRole("img", { name: "Last 7 runs: 4 done, 2 failed, 1 skipped" }).waitFor();
  await shot(page, photo);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(400);
  await shot(page, `${photo}-oscuro`);
  await page.emulateMedia({ colorScheme: null });
}

test("a card shows the last seven runs, the oldest first", async () => {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Routines", exact: true }).click();
  await looks(crew.window);
  await withoutBot(crew.window);
  await alsoWithoutBot(crew.window, "mejora-5-escritorio");
});

test("on a phone too", async () => {
  opened = await openPhone(crew);
  const { page } = opened;
  await withoutBot(page);
  await page.getByRole("button", { name: "Routines", exact: true }).tap();
  await looks(page);
  await page.waitForTimeout(500);
  await alsoWithoutBot(page, "mejora-5-390");
  assert.deepEqual(opened.errors, []);
});
