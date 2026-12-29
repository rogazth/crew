// What a phone's screens do under a finger: a chat never goes sideways, whatever is written in it, and only the row of the main panel stays
// as a page goes up.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

const WORD = "Supercalifragilistic".repeat(8);
const URL = `https://example.com/${"segment".repeat(20)}?query=${"x".repeat(80)}`;
const FILE = `/home/me/${"deeply_nested_folder/".repeat(6)}AVeryLongNameThatNeverEnds.test.tsx:120`;
const WIDE = [
  `${WORD} ${URL} [${URL}](${URL}) ${FILE}`,
  `Use \`${WORD}\` and \`${FILE}\``,
  `\`\`\`ts\nconst line = "${"abc ".repeat(60)}";\n\`\`\``,
  `| Name | Path | What it does | Link |\n|---|---|---|---|\n| one | \`${FILE}\` | some words that are long enough to wrap | ${URL} |`,
  `- one\n  - two ${WORD}\n    - three \`${FILE}\`\n      - four\n        - five ${URL}\n\n> ${WORD}\n> > ${URL}`,
  `# ${WORD}\n\n**${WORD}**`,
  "```mermaid\nflowchart LR\n  A[A very long name for a node] --> B[Another long name here] --> C[And a third] --> D[Fourth of them] --> E[Fifth]\n```",
  `![a picture](${URL}.png)`,
];

let crew: Crew;
let opened: Phone;
let phone: Page;

before(async () => {
  crew = await launchCrew();
  const { id } = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Wide talk", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    let at = 0;
    const put = (role: string, text: string, extra: object = {}) => insert.run(id, ++at, `${id}-${at}`, role, text, Date.now() - 600_000 + at * 1000, JSON.stringify(extra));
    const work = (title: string, detail: object) => put("tool", "", { tool: { callId: `call-${at}`, name: title, title: `${title} ${FILE}`, status: "completed", detail } });
    for (const text of WIDE) {
      put("user", text);
      work("Bash", { kind: "command", command: `cat ${FILE} | grep ${WORD}`, exitCode: 0, output: `${WORD}${WORD}\n` });
      work("Read", { kind: "read", path: FILE });
      put("assistant", text);
    }
    database.close();
  });
  opened = await openPhone(crew);
  phone = opened.page;
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const side = () => phone.getByRole("complementary", { name: "Sidebar" });
const back = () => phone.getByRole("button", { name: "Back", exact: true }).filter({ visible: true });
const top = async (one: Locator) => (await one.boundingBox())!.y;
/** How much there is of it past its own edge. */
const beyond = (one: Locator) => one.evaluate((element) => element.scrollWidth - element.clientWidth);

test("a chat does not go sideways, and its name stays as it goes up", async () => {
  await side().getByRole("button", { name: /^Wide talk/ }).tap();
  const view = phone.locator(".win-main .talk-view");
  await phone.locator(".win-main .talk-row").last().waitFor();
  const stood = await top(back());
  for (const width of [390, 360]) {
    await phone.setViewportSize({ width, height: 844 });
    await view.evaluate((one) => (one.scrollTop = one.scrollHeight));
    // A row is drawn as it comes near: all of them, one screen after another.
    for (let left = true; left; ) {
      await phone.waitForTimeout(50);
      assert.equal(await beyond(view), 0, `at ${width}`);
      left = await view.evaluate((one) => {
        const from = one.scrollTop;
        one.scrollTop -= 600;
        return one.scrollTop < from;
      });
    }
  }
  assert.equal(await top(back()), stood);
  await phone.setViewportSize({ width: 390, height: 844 });
  await back().tap();
});

test("in Settings the way back goes up with the page, and the list is where it was on coming back", async () => {
  await phone.setViewportSize({ width: 390, height: 380 });
  await side().getByRole("button", { name: "Settings", exact: true }).tap();
  const front = phone.locator(".phone-page");
  const nav = phone.getByRole("navigation", { name: "Settings" });
  await nav.waitFor();
  await waitFor(async () => (await phone.locator("[data-pass]").count()) === 0, { message: "they have come" });
  assert.ok((await top(back())) >= 0);
  const went = await front.evaluate((one) => (one.scrollTop = 80));
  assert.equal(went, 80);
  await waitFor(async () => (await back().count()) === 0 || (await top(back())) < 0, { message: "it went up with the list" });
  const place = await front.evaluate((one) => one.scrollTop);
  await nav.getByRole("button", { name: "Notifications", exact: true }).tap();
  const page = phone.locator(".win-settings [role=region]");
  await phone.getByRole("heading", { name: "Notifications", exact: true }).waitFor();
  await waitFor(() => page.evaluate((one) => one.scrollHeight - one.clientHeight > 100), { message: "the page is there" });
  assert.equal(await beyond(page), 0);
  const [arrow, title] = [page.getByRole("button", { name: "Back", exact: true }), page.getByRole("heading", { name: "Notifications", exact: true })];
  const before = [await top(arrow), await top(title)];
  await page.evaluate((one) => (one.scrollTop = 100));
  assert.deepEqual([await top(arrow), await top(title)], before.map((y) => y - 100));
  await phone.goBack();
  await nav.waitFor();
  assert.equal(await front.evaluate((one) => one.scrollTop), place);
  assert.deepEqual(opened.errors, []);
});
