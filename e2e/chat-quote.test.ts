// What goes with the words of a message without being typed in them: something asked about an answer, and a long text that was pasted. With a
// pointer and on a phone.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, MOD, waitFor, wordsOf, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { drawn } from "./pictures.ts";

const SHOTS = process.env.E2E_SHOTS;
const LONG = Array.from({ length: 200 }, (_, at) => `line ${at + 1} of the log`).join("\n");
const SAYS = ["Why does it start so slowly?", "The window waits for the first answer of the daemon before it draws.\n\nIt could draw what it kept from last time, and ask later.", "And the sidebar?", "The sidebar reads every session at once."];

let crew: Crew;
let opened: Phone;
let id: string;

before(async () => {
  crew = await launchCrew();
  const create = async (name: string) => (await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  id = await create("Slow start");
  const other = await create("By finger");
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    for (const chat of [id, other]) SAYS.forEach((text, at) => insert.run(chat, at + 1, `${chat}-${at}`, at % 2 ? "assistant" : "user", text, Date.now() - (10 - at) * 1000));
    database.close();
  });
  await drawn(crew);
  await rowIn(crew.window).click();
  await rich(crew.window);
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const rowIn = (page: Page, name = "Slow start") => page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const rich = (page: Page) => waitFor(() => messageField(page).evaluate((element) => element.tagName !== "TEXTAREA"), { message: "the field draws what is written" });
const ask = (page: Page) => page.getByRole("button", { name: "Ask about this" });
const held = (page: Page) => page.getByRole("list", { name: "Attached files" }).getByRole("listitem");
const mine = (page: Page) => page.locator('[data-by="me"] .talk-fill');
const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const lastSaid = async () => (await crew.request<{ blocks: { role: string; text: string }[] }>("transcript_tail", { sessionId: id, limit: 20 })).blocks.findLast(({ role }) => role === "user")?.text;
const reads = (page: Page, text: string) => waitFor(async () => (await wordsOf(messageField(page))) === text, { message: `the field reads ${JSON.stringify(text)}` });
const has = (page: Page, count: number) => waitFor(async () => (await held(page).count()) === count, { message: `${count} go with it` });
const paste = (page: Page, text: string) =>
  messageField(page).evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
/** Selects as the handles of a phone do. */
const select = async (from: Locator, to = from) => {
  const ends = [await from.elementHandle(), await to.elementHandle()];
  await from.page().evaluate(([from, to]) => {
    const range = document.createRange();
    range.setStart(from!, 0);
    range.setEnd(to!, to!.childNodes.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  }, ends);
};

test("what is selected of an answer is asked about, once or more, and is sent as a quote", async () => {
  const page = crew.window;
  const first = page.getByText("The window waits for the first answer");
  await first.click({ clickCount: 3 });
  await ask(page).waitFor();
  const [button, words] = [(await ask(page).boundingBox())!, (await first.boundingBox())!];
  assert.ok(button.y + button.height <= words.y + 1 || button.y >= words.y + words.height - 1, "it does not cover what is selected");
  await page.keyboard.press("Escape");
  await ask(page).waitFor({ state: "detached" });

  await first.click({ clickCount: 3 });
  await ask(page).click();
  await has(page, 1);
  assert.ok(await messageField(page).evaluate((element) => element === document.activeElement || element.contains(document.activeElement)), "one goes on writing");
  assert.ok(await page.getByRole("button", { name: "Send", exact: true }).isDisabled(), "a quote alone asks nothing");
  await page.getByText("The sidebar reads every session").click({ clickCount: 3 });
  await ask(page).click();
  await has(page, 2);

  // Undone and done again, and taken away.
  await page.keyboard.press(`${MOD}+z`);
  await has(page, 1);
  await page.keyboard.press(`${MOD}+Shift+Z`);
  await has(page, 2);
  await page.keyboard.type("Can both wait?");
  await page.getByText("It could draw what it kept").click({ clickCount: 3 });
  await ask(page).waitFor();
  await shot(page, "mejora-1-escritorio");
  await page.getByRole("button", { name: "Remove quote" }).last().click();
  await has(page, 1);
  await reads(page, "Can both wait?");
  await page.keyboard.press("Enter");
  await waitFor(async () => (await lastSaid()) === `> ${SAYS[1]!.split("\n")[0]}\n\nCan both wait?`, { message: "it went with its quote" });
  assert.equal(await mine(page).last().locator("blockquote").innerText(), SAYS[1]!.split("\n")[0]);
  await has(page, 0);
  await reads(page, "");
});

test("what the person said is not asked about", async () => {
  const page = crew.window;
  await mine(page).first().click({ clickCount: 3 });
  await page.waitForTimeout(400);
  assert.equal(await ask(page).count(), 0);
  // Nor a stretch with something of theirs in it.
  await select(page.locator('[data-by="agent"] .talk-text').first(), page.locator('[data-by="agent"] .talk-text').nth(1));
  await page.waitForTimeout(400);
  assert.equal(await ask(page).count(), 0);
});

test("a long text that is pasted goes with the words, opens, is text again, and is sent whole", async () => {
  const page = crew.window;
  await messageField(page).focus();
  await page.keyboard.type("Look at this");
  await paste(page, "one\ntwo");
  await reads(page, "Look at thisone\ntwo");
  await page.keyboard.press(`${MOD}+z`);
  await reads(page, "Look at this");
  await paste(page, LONG);
  await has(page, 1);
  const open = page.getByRole("button", { name: "Open Pasted text, 200 lines" });
  await open.waitFor();
  await reads(page, "Look at this");
  await shot(page, "mejora-3-escritorio");
  await page.keyboard.press(`${MOD}+z`);
  await has(page, 0);
  await page.keyboard.press(`${MOD}+Shift+Z`);
  await has(page, 1);

  await open.click();
  const dialog = page.getByRole("dialog", { name: "Pasted text, 200 lines" });
  await dialog.getByText("line 200 of the log").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await open.click();
  await dialog.getByRole("button", { name: "Turn into text" }).click();
  await has(page, 0);
  await reads(page, `Look at this${LONG}`);
  await page.keyboard.press(`${MOD}+z`);
  await has(page, 1);
  await reads(page, "Look at this");

  await page.getByRole("button", { name: "Remove Pasted text, 200 lines" }).click();
  await has(page, 0);
  await page.keyboard.press(`${MOD}+z`);
  await has(page, 1);

  // It is kept with the draft.
  await page.waitForTimeout(700);
  await page.reload();
  await rowIn(page).click();
  await open.waitFor();
  await rich(page);
  await messageField(page).focus();
  await page.keyboard.press("Enter");
  await waitFor(async () => (await lastSaid()) === `Look at this\n\n${LONG}`, { message: "it went whole" });
  await has(page, 0);
});

test("on a phone both are done with a finger, clear of the system's menu", async () => {
  opened = await openPhone(crew);
  const { page } = opened;
  await rowIn(page, "By finger").tap();
  await rich(page);
  const answer = page.getByText("The sidebar reads every session").first();
  await select(answer);
  await ask(page).waitFor();
  const [button, composer] = [(await ask(page).boundingBox())!, (await messageField(page).boundingBox())!];
  assert.ok(button.height >= 44, `${button.height} is enough for a finger`);
  assert.ok(button.y + button.height <= composer.y && composer.y - button.y < 160, "it is over the composer");
  await shot(page, "mejora-1-390-boton");
  await ask(page).tap();
  await has(page, 1);
  await page.waitForTimeout(300);
  await shot(page, "mejora-1-390");
  await page.getByRole("button", { name: "Remove quote" }).tap();
  await has(page, 0);

  await paste(page, LONG);
  await has(page, 1);
  await shot(page, "mejora-3-390");
  await page.getByRole("button", { name: "Open Pasted text, 200 lines" }).tap();
  const drawer = page.getByRole("dialog", { name: "Pasted text, 200 lines" });
  await drawer.getByText("line 1 of the log").first().waitFor();
  await page.waitForTimeout(500);
  await shot(page, "mejora-3-390-abierto");
  const box = (await drawer.boundingBox())!;
  assert.ok(box.width === 390 && Math.abs(box.y + box.height - 844) < 2, "it is a drawer from the foot");
  await drawer.getByRole("button", { name: "Turn into text" }).tap();
  await reads(page, LONG);
  assert.deepEqual(opened.errors, []);
});
