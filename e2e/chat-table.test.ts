// A table in a chat: copied, saved as a CSV and sorted by a column, without moving, with a pointer and on a phone.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, withSystemClipboard, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { drawn } from "./pictures.ts";

const SHOTS = process.env.E2E_SHOTS;
const TABLE = `Spend by team, against last month:

| Team | Spend | Change | Note |
|---|---:|---:|---|
| **Design** | $1,200 | -4 | on \`track\` |
| Backend | $980 | 12 | =1+1 |
| Phone | $10,400 | 0 | [the plan](https://example.com) |

Phone is the one to look at.`;
let crew: Crew;
let opened: Phone | undefined;

before(async () => {
  crew = await launchCrew();
  const { id } = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Spend", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    insert.run(id, 1, "asked", "user", "How is the spend?", Date.now() - 60_000);
    insert.run(id, 2, "said", "assistant", TABLE, Date.now() - 50_000);
    database.close();
  });
  await drawn(crew);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const open = (page: Page) => page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Spend", exact: true });
const table = (page: Page) => page.locator(".talk-view:visible").getByRole("group", { name: "Table" });
const teams = (page: Page) => table(page).locator("tbody td:first-child").allTextContents();
const act = (page: Page, name: string) => page.locator(".talk-view:visible").getByRole("button", { name, exact: true });
/** All of a name's cell sorts. */
const name = (page: Page, says: string) => table(page).getByRole("columnheader").filter({ has: page.getByRole("button", { name: `Sort by ${says}` }) });
const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const AS_WRITTEN = ["Design", "Backend", "Phone"];

test("a press on a name sorts by its numbers, another turns it round, and the third brings back the order it had, all without moving it", async () => {
  const page = crew.window;
  await open(page).click();
  await table(page).waitFor();
  const at = await table(page).boundingBox();
  // Anywhere in the name's cell.
  const spend = name(page, "Spend");
  await spend.click({ position: { x: 4, y: 4 } });
  assert.deepEqual(await teams(page), ["Backend", "Design", "Phone"]);
  assert.equal(await spend.getAttribute("aria-sort"), "ascending");
  await spend.click();
  assert.deepEqual(await teams(page), ["Phone", "Design", "Backend"]);
  assert.equal(await spend.getAttribute("aria-sort"), "descending");
  await page.waitForTimeout(250);
  await shot(page, "mejora-4-escritorio");
  assert.deepEqual(await table(page).boundingBox(), at);
  await spend.click();
  assert.deepEqual(await teams(page), AS_WRITTEN);
  assert.equal(await spend.getAttribute("aria-sort"), null);
});

test("it is copied and saved as it is seen, with its data and no formula that runs", async () => {
  const page = crew.window;
  await name(page, "Change").click();
  await withSystemClipboard(async () => {
    await act(page, "Copy table").click();
    await act(page, "Copied").waitFor();
    assert.equal(await crew.app.evaluate(({ clipboard }) => clipboard.readText()), "Team\tSpend\tChange\tNote\nDesign\t$1,200\t-4\ton track\nPhone\t$10,400\t0\tthe plan\nBackend\t$980\t12\t=1+1");
  });
  const saved = path.join(crew.root, "saved.csv");
  await crew.app.evaluate(({ session }, to) => {
    session.defaultSession.once("will-download", (_event, item) => {
      (globalThis as unknown as { named: string }).named = item.getFilename();
      item.setSavePath(to);
    });
  }, saved);
  await act(page, "Download CSV").click();
  await waitFor(async () => (await readFile(saved, "utf8").catch(() => "")).includes("Backend"), { message: "it is saved" });
  assert.equal(await readFile(saved, "utf8"), '\ufeffTeam,Spend,Change,Note\r\nDesign,"$1,200",-4,on track\r\nPhone,"$10,400",0,the plan\r\nBackend,$980,12,\'=1+1\r\n');
  assert.equal(await crew.app.evaluate(() => (globalThis as unknown as { named: string }).named), "table.csv");
});

test("on a phone all of it is there for a finger, with no hover", async () => {
  opened = await openPhone(crew);
  const { page } = opened;
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page).tap();
  await table(page).waitFor();
  await page.waitForTimeout(600);
  for (const says of ["Copy table", "Download CSV"]) {
    // Its look is smaller than what a finger has.
    const reach = await act(page, says).evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const [cx, cy] = [x + width / 2, y + height / 2];
      return [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => button.contains(document.elementFromPoint(cx + dx!, cy + dy!)));
    });
    assert.ok(reach, `${says} is 44 for a finger`);
  }
  for (const one of await table(page).locator("th").all()) {
    const box = (await one.boundingBox())!;
    assert.ok(box.width >= 44 && box.height >= 44, `a name: ${JSON.stringify(box)}`);
  }
  const at = await table(page).boundingBox();
  await name(page, "Spend").tap();
  await table(page).locator('th[aria-sort="ascending"]').waitFor();
  assert.deepEqual(await teams(page), ["Backend", "Design", "Phone"]);
  assert.deepEqual(await table(page).boundingBox(), at);
  await shot(page, "mejora-4-390");
  const [file] = await Promise.all([page.waitForEvent("download"), act(page, "Download CSV").tap()]);
  assert.equal(file.suggestedFilename(), "table.csv");
  await act(page, "Copy table").tap();
  await act(page, "Copied").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the phone");
  assert.deepEqual(opened.errors, []);
});
