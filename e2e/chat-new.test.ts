// The "New" line of a chat: over the first of what came while nobody looked, for as long as the chat is open, and gone the next time. With a
// pointer and on a phone.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { drawn } from "./pictures.ts";

const SHOTS = process.env.E2E_SHOTS;
const DAY = 86_400_000;
const names = ["Release notes", "By finger", "Long night", "Other"] as const;
const ids = {} as Record<(typeof names)[number], string>;
type Said = [role: "user" | "assistant", text: string];

let crew: Crew;
let opened: Phone | undefined;

/** What was said in some chats, straight in the database. */
const keep = (at: number, from: number, said: Partial<Record<(typeof names)[number], Said[]>>) => async () => {
  const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
  for (const [name, all] of Object.entries(said) as [(typeof names)[number], Said[]][]) all.forEach(([role, text], nth) => insert.run(ids[name], from + nth, `${ids[name]}-${from + nth}`, role, text, at + nth * 1000));
  database.close();
};
const START: Said[] = [["user", "Write the notes for 0.14"], ["assistant", "They are ready: what changed, and how to update."]];

before(async () => {
  crew = await launchCrew();
  for (const name of names) ids[name] = (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  crew = await crew.restart(keep(Date.now() - DAY, 1, { "Release notes": START, "By finger": START, "Long night": START, Other: START }));
  await drawn(crew);
  for (const name of names) await open(crew.window, name);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const rowIn = (page: Page, name: string) => page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const inChat = (page: Page) => page.locator(".talk-view:visible");
const open = async (page: Page, name: (typeof names)[number]) => {
  await rowIn(page, name).click();
  await page.locator(`.talk-view:visible [data-row]`).first().waitFor();
  // As long as it takes to say that it is on screen.
  await page.waitForTimeout(400);
};
const lines = (page: Page) => inChat(page).locator(".talk-day[data-new]");
/** What each line is over, and what it says. */
const over = (page: Page) => lines(page).evaluateAll((all) => all.map((line) => `${line.textContent}: ${line.nextElementSibling?.textContent?.trim()}`));
const isOver = async (page: Page, says: RegExp) => {
  const all = await over(page);
  assert.equal(all.length, 1, `one line: ${all.join(" | ")}`);
  assert.match(all[0]!, says);
};
const say = async (name: (typeof names)[number], text: string) => {
  await crew.request("turn_start", { sessionId: ids[name], cwd: "", text });
  await waitFor(async () => (await crew.request<{ blocks: { role: string; text: string }[] }>("transcript_tail", { sessionId: ids[name], limit: 1 })).blocks[0]?.text.includes(`: ${text}`), { message: "it answered" });
};
const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);

test("a chat seen for the first time has none, nor one that is opened again with nothing new", async () => {
  await open(crew.window, "Release notes");
  assert.deepEqual(await over(crew.window), []);
});

test("what came while the app was closed is under it, beside the day, and a long one still opens at its end", async () => {
  await open(crew.window, "Other");
  const night: Said[] = Array.from({ length: 160 }, (_, at) => ["assistant", `Step ${at + 1} of the night. ${"It went well. ".repeat(12)}`]);
  crew = await crew.restart(keep(Date.now() - 60_000, 3, { "Release notes": [["user", "And the phone?"], ["assistant", "The phone has its own part now."], ["assistant", "It says what changed in the drawers too."]], "Long night": night }));
  await drawn(crew);
  const page = crew.window;
  await open(page, "Release notes");
  await isOver(page, /^New: The phone has its own part now/);
  await shot(page, "mejora-2-escritorio");

  await open(page, "Long night");
  assert.ok(await inChat(page).evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight < 3), "it is at its end");
  await inChat(page).getByText("Step 160 of the night").waitFor();
  await waitFor(
    async () => {
      if ((await lines(page).count()) === 1) return true;
      await inChat(page).evaluate((view) => view.scrollTo(0, 0));
      return false;
    },
    { message: "it is there going up" },
  );
  await isOver(page, /^Today · New: Step 1 of/);
});

test("it stays while the chat is open, comes of nothing seen or said by the person, and is gone the next time", async () => {
  const page = crew.window;
  await open(page, "Other");
  await say("Release notes", "from elsewhere");
  await open(page, "Release notes");
  await isOver(page, /^New: Reply \d+: from elsewhere/);
  await messageField(page).fill("seen as it comes");
  await page.keyboard.press("Enter");
  await inChat(page).getByText(/Reply \d+: seen as it comes/).waitFor();
  await isOver(page, /^New: Reply \d+: from elsewhere/);
  await open(page, "Other");
  await open(page, "Release notes");
  assert.deepEqual(await over(page), []);
});

test("on a phone it is there on the way back to the chat", async () => {
  opened = await openPhone(crew);
  const { page } = opened;
  const enter = async () => {
    await rowIn(page, "By finger").tap();
    await inChat(page).locator("[data-row]").first().waitFor();
    await page.waitForTimeout(600);
  };
  const leave = async () => {
    await page.getByRole("button", { name: "Back", exact: true }).tap();
    await page.waitForTimeout(600);
  };
  await enter();
  assert.deepEqual(await over(page), []);
  await leave();
  await say("By finger", "are the drawers in it?");
  await enter();
  await isOver(page, /^New: Reply \d+: are the drawers in it/);
  const [line, view] = [(await lines(page).boundingBox())!, (await inChat(page).boundingBox())!];
  assert.ok(line.x >= view.x && line.x + line.width <= view.x + view.width, "it fits");
  await shot(page, "mejora-2-390");
  // Under the list, it is not read as it comes.
  await leave();
  await say("By finger", "and the menus?");
  await enter();
  await isOver(page, /^New: Reply \d+: and the menus/);
  await leave();
  await enter();
  assert.deepEqual(await over(page), []);
  assert.deepEqual(opened.errors, []);
});
