// A chat that waits, or has something unread, past an edge of the sidebar's list: a pill at that edge says so and goes to it. With a pointer and
// on a phone.
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { drawn } from "./pictures.ts";

const SHOTS = process.env.E2E_SHOTS;

let crew: Crew;
let opened: Phone;
const ids: string[] = [];

before(async () => {
  crew = await launchCrew();
  for (let at = 1; at <= 34; at++) {
    const row = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: `Chat ${at}`, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    ids.push(row.id);
  }
  await drawn(crew);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const status = (id: string, status: string) => crew.request("session_set_status", { id, status });
const row = (page: Page, name: string) => page.locator(`.win-list [data-chat][title="${name}"]`);
const pill = (page: Page) => page.getByRole("button", { name: /(Unread|Waiting for you|Stopped) (above|below)$/ });
/** All of it is in the list, clear of where it fades. */
const inSight = (page: Page, name: string) =>
  waitFor(
    () =>
      row(page, name).evaluate((one) => {
        const [at, within] = [one.getBoundingClientRect(), one.closest(".win-list")!.getBoundingClientRect()];
        return at.top >= within.top && at.bottom <= within.bottom;
      }),
    { message: `${name} is in sight` },
  );
const scrollTo = (page: Page, where: "top" | "end") => page.locator(".win-list").evaluate((list, where) => list.scrollTo({ top: where === "top" ? 0 : list.scrollHeight }), where);
const dark = async (page: Page, photo: string) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(400);
  await shot(page, `${photo}-oscuro`);
  await page.emulateMedia({ colorScheme: null });
};
/** What a finger would press just inside and just outside the 44 px around the pill's middle, and how high it is drawn. */
const touch = (at: ReturnType<typeof pill>) =>
  at.evaluate((one) => {
    const box = one.getBoundingClientRect();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const hits = (dx: number, dy: number) => one.contains(document.elementFromPoint(x + dx, y + dy));
    const beside = document.elementFromPoint(box.right + 12, y)?.closest("[data-chat], [data-bot]");
    return { high: box.height, inside: [hits(0, -21.5), hits(0, 21.5)], outside: [hits(0, -23), hits(0, 23), hits(box.width / 2 + 6, 0)], beside: Boolean(beside) };
  });
const gone = (page: Page) => waitFor(async () => (await pill(page).count()) === 0, { message: "no pill" });

test("a pill leads to what waits past an edge, and goes once none is past it", async () => {
  const page = crew.window;
  await page.getByRole("button", { name: "Show more" }).click();
  await gone(page);
  // The list goes by what moved last: the first one waits, and the rest move after it.
  const [low, high] = ["Chat 1", "Chat 34"];
  await status(ids[0]!, "needs-input");
  for (const id of ids.slice(1)) await status(id, "idle");
  await page.reload();
  await page.getByRole("button", { name: "Show more" }).click();
  const below = page.getByRole("button", { name: "Waiting for you below" });
  await below.waitFor();
  await page.waitForTimeout(300);
  await shot(page, "mejora-6-escritorio");
  await dark(page, "mejora-6-escritorio");
  await below.click();
  await inSight(page, low);
  await gone(page);

  await status(ids.at(-1)!, "error");
  await page.reload();
  // A lit row shows whether the list is cut or not.
  await page.getByRole("button", { name: "Show more" }).click();
  await scrollTo(page, "end");
  const above = page.getByRole("button", { name: "Stopped above" });
  await above.waitFor();
  assert.equal(await pill(page).count(), 1);
  await above.click();
  await inSight(page, high);
  // The other one is now past the foot.
  await below.waitFor();
  await scrollTo(page, "end");
  await above.waitFor();
  await below.waitFor({ state: "detached" });
});

test("on a phone it is a finger's size and does the same", async () => {
  opened = await openPhone(crew);
  const { page } = opened;
  await page.getByRole("button", { name: "Show more" }).tap();
  const below = page.getByRole("button", { name: "Waiting for you below" });
  await below.waitFor();
  await page.waitForTimeout(300);
  await shot(page, "mejora-6-390");
  await dark(page, "mejora-6-390");
  assert.deepEqual(await touch(below), { high: 32, inside: [true, true], outside: [false, false, false], beside: true });
  await below.tap();
  await page.getByRole("button", { name: "Waiting for you below" }).waitFor({ state: "detached" });
  await scrollTo(page, "end");
  await page.getByRole("button", { name: "Stopped above" }).waitFor();
  assert.deepEqual(opened.errors, []);
});

test("a bot past an edge is told the same, in the list or featured", async () => {
  const bots: string[] = [];
  for (const name of ["Planner", "Scribe", "Scout"]) {
    bots.push((await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id);
  }
  for (const id of ids) await status(id, "idle");
  await status(bots[0]!, "done");
  const { page } = opened;
  for (const [window, photo, press] of [[crew.window, "bot-escritorio", "click"], [page, "bot-390", "tap"]] as const) {
    await window.reload();
    const bot = window.locator('.win-list [data-bot][aria-label="Planner"]');
    const above = window.getByRole("button", { name: "Unread above" });
    await window.getByRole("button", { name: "Show more" })[press]();
    await bot.waitFor();
    // Pressing "Show more" brought the list to it.
    await scrollTo(window, "top");
    await gone(window);
    await scrollTo(window, "end");
    await above.waitFor();
    await window.waitForTimeout(300);
    await shot(window, `mejora-6-${photo}`);
    await dark(window, `mejora-6-${photo}`);
    await above[press]();
    await gone(window);
  }
  // Featured, it is a cell of the grid.
  const window = crew.window;
  await scrollTo(window, "top");
  await window.locator('.win-list [data-bot][aria-label="Planner"]').click({ button: "right" });
  await window.getByRole("menuitem", { name: "Pin to top" }).click();
  await window.locator('[data-bot-cells] [data-bot][aria-label="Planner"]').waitFor();
  await scrollTo(window, "end");
  await window.getByRole("button", { name: "Unread above" }).waitFor();
  await shot(window, "mejora-6-bot-fijado");
  await window.getByRole("button", { name: "Unread above" }).click();
  await gone(window);
  assert.deepEqual(opened.errors, []);
});
