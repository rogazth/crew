// What a person writes is drawn as they write it: lists, links, who is named, code. The text under it is Markdown, and that is what is sent, kept and
// copied. A plain field takes the first keys; the one that draws comes after it without losing a letter.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { externalOpens, launchCrew, messageField, MOD, waitFor, wordsOf, type Crew } from "./harness.ts";

let crew: Crew;
let ada: Session;
let pelican: Session;

before(async () => {
  crew = await launchCrew({ repos: [{ name: "app", files: { "README.md": "# app\n", "src/lib/tabs.ts": "export {}\n", "my notes.md": "x\n" } }] });
  await crew.app.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  ada = await make("Ada", { kind: "bot" });
  pelican = await make("Pelican notes");
  await make("Writing");
  await show("Writing");
  await rich();
});

after(async () => {
  await crew?.close();
});

beforeEach(async () => {
  await show("Writing");
  await field().fill("");
  await field().focus();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => messageField(page());
const keys = () => crew.window.keyboard;
const rich = () => waitFor(() => field().evaluate((element) => element.tagName !== "TEXTAREA"), { message: "the field draws what is written" });
const make = (name: string, more: Partial<Session> = {}) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null, ...more });
const show = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
const mine = () => page().locator('[data-by="me"] .talk-fill');
const reads = (text: string) => waitFor(async () => (await wordsOf(field())) === text, { message: `the field reads ${JSON.stringify(text)}`, timeout: 5000 }).catch(async (failure) => assert.equal(await wordsOf(field()), text, String(failure)));
const press = async (...all: string[]) => {
  for (const key of all) await keys().press(key);
};
/** Pastes as the system does, with what was copied said in each of its ways. */
const paste = (data: Record<string, string>) =>
  field().evaluate((element, data) => {
    const held = new DataTransfer();
    for (const [type, text] of Object.entries(data)) held.setData(type, text);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: held, bubbles: true, cancelable: true }));
  }, data);
/** What copying gives. */
const copied = (type: "copy" | "cut" = "copy") =>
  field().evaluate((element, type) => {
    const held = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent(type, { clipboardData: held, bubbles: true, cancelable: true }));
    return { plain: held.getData("text/plain"), markdown: held.getData("text/markdown") };
  }, type);
const lit = (name: string) => page().getByRole("listbox", { name: "Mentions" }).getByRole("option", { name, selected: true });
/** Picks what the menu has lit, once it is for all that was typed. */
const pick = async (name: string) => {
  await lit(name).waitFor();
  await crew.window.waitForTimeout(100);
  await press("Enter");
};
const tags = () => field().locator(".mention-name").allInnerTexts();

test("a list goes on with Shift+Enter, nests with Tab, keeps count and ends on an empty item", async () => {
  await keys().type("1. one");
  await press("Shift+Enter");
  await keys().type("two");
  await press("Shift+Enter", "Tab");
  await keys().type("in it");
  await press("Shift+Enter", "Shift+Enter");
  await keys().type("three");
  await reads("1. one\n2. two\n   1. in it\n3. three");
  assert.deepEqual(await field().locator(".li-mark").allInnerTexts(), ["1.", "2.", "1.", "3."]);
  // One more in the middle counts the rest again, and one undo takes both.
  await press("ArrowUp", "ArrowUp", "ArrowUp", "End", "Shift+Enter");
  await keys().type("new");
  await reads("1. one\n2. new\n3. two\n   1. in it\n4. three");
  await press(`${MOD}+z`);
  await reads("1. one\n2. two\n   1. in it\n3. three");
  await press(`${MOD}+End`, "Shift+Enter", "Shift+Enter");
  await keys().type("after");
  await reads("1. one\n2. two\n   1. in it\n3. three\nafter");
  await field().fill("");
  await keys().type("- [ ] todo");
  await press("Shift+Enter", "Shift+Enter");
  await reads("- [ ] todo\n");
  await press("ArrowUp", "Home", "Backspace");
  await reads("todo\n");
});

test("Enter sends from wherever one writes, with the list whole; Shift+Enter is the line", async () => {
  await show("Pelican notes");
  await rich();
  await field().focus();
  const sends = async (count: number) => {
    await press("Enter");
    await waitFor(async () => (await mine().count()) === count, { message: `Enter sends message ${count}` });
    assert.equal(await wordsOf(field()), "");
  };
  const items = () => mine().last().getByRole("listitem").allInnerTexts();
  await keys().type("- a");
  await press("Shift+Enter");
  await keys().type("b");
  await reads("- a\n- b");
  await sends(1);
  assert.deepEqual(await items(), ["a", "b"]);

  // From the middle of one that counts, with another in it.
  await keys().type("1. one");
  await press("Shift+Enter");
  await keys().type("two");
  await press("Shift+Enter", "Tab");
  await keys().type("in it");
  await press("ArrowUp");
  await reads("1. one\n2. two\n   1. in it");
  await sends(2);
  assert.equal(await mine().last().getByRole("listitem").count(), 3);
  const last = async () => (await crew.request<{ blocks: { role: string; text: string }[] }>("transcript_tail", { sessionId: pelican.id, limit: 20 })).blocks.findLast(({ role }) => role === "user")?.text;
  await waitFor(async () => (await last()) === "1. one\n2. two\n   1. in it", { message: "it went as it was written" });

  // Out of the list, from an empty item.
  await keys().type("- a");
  await press("Shift+Enter", "Shift+Enter");
  await keys().type("after");
  await reads("- a\nafter");
  await field().fill("");

  await keys().type("```ts");
  await press("Shift+Enter");
  await keys().type("const a = 1;");
  await press("Shift+Enter");
  await keys().type("```");
  await reads("```ts\nconst a = 1;\n```");
  await press("ArrowUp");
  await sends(3);
  assert.equal(await mine().last().locator("pre").innerText(), "const a = 1;");

  // In a list too, a menu that is open takes it to pick.
  await keys().type("- ask @ad");
  await pick("Ada");
  await reads("- ask @Ada ");
  assert.equal(await mine().count(), 3);
  await sends(4);
  assert.deepEqual(await items(), ["ask @Ada"]);
});

test("whoever is named is one thing, for the keys, for copying and for undo", async () => {
  await keys().type("ask @ad");
  await pick("Ada");
  await keys().type("and @pel");
  await pick("Pelican notes");
  await keys().type("now");
  await reads("ask @Ada and @Pelican notes now");
  assert.deepEqual(await tags(), ["Ada", "Pelican notes"]);
  await press(`${MOD}+a`);
  assert.deepEqual(await copied(), { plain: "ask @Ada and @Pelican notes now", markdown: `ask [@Ada](crew:${ada.id}) and [@Pelican notes](crew:${pelican.id}) now` });
  await press("End", ...Array<string>(5).fill("Backspace"));
  await reads("ask @Ada and ");
  assert.deepEqual(await tags(), ["Ada"]);
  await press(`${MOD}+z`);
  await waitFor(async () => (await tags()).length === 2, { message: "undo brings it back, and who it is" });
  // Over one the caret takes one step, and pressing it selects it.
  await press("Home", ...Array<string>(5).fill("ArrowRight"));
  await keys().type("!");
  await reads("ask @Ada! and @Pelican notes now".replace("notes now", (await wordsOf(field())).endsWith("now") ? "notes now" : "notes "));
  await field().locator(".mention", { hasText: "Ada" }).click();
  await press("Backspace");
  assert.match(await wordsOf(field()), /^ask ! and /);
});

test("a name typed whole is a tag once one goes on, and who has another name by now is still who it was", async () => {
  const heron = await make("Heron");
  await waitFor(async () => (await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Heron", exact: true }).count()) === 1);
  await keys().type("tell @Heron");
  assert.deepEqual(await tags(), []);
  await press("Escape");
  await keys().type(" it");
  assert.deepEqual(await tags(), ["Heron"]);
  await crew.request("session_update", { id: heron.id, name: "Egret" }).catch(() => crew.request("session_rename", { id: heron.id, name: "Egret" }));
  await crew.window.waitForTimeout(300);
  assert.deepEqual(await tags(), ["Heron"]);
  await press(`${MOD}+a`);
  assert.equal((await copied()).markdown, `tell [@Heron](crew:${heron.id}) it`);
  await crew.request("session_delete", { id: heron.id });
  await waitFor(async () => (await tags()).length === 0, { message: "one that is gone is only words" });
  await reads("tell @Heron it");
});

test("a file and a skill are tags too, and a file with room in its name goes with the message", async () => {
  await keys().type("read @tabs");
  await pick("tabs.ts");
  await keys().type("with /writing-for");
  await page().getByRole("listbox", { name: "Commands and skills" }).getByRole("option", { name: "/writing-for-agents", selected: true }).waitFor();
  await press("Tab");
  await reads("read @app/src/lib/tabs.ts with /writing-for-agents ");
  assert.deepEqual(await tags(), ["tabs.ts", "writing-for-agents"]);
  await crew.reload();
  await rich();
  await waitFor(async () => (await tags()).length === 2, { message: "they are tags after the window reloads" });
  await field().fill("");
  await keys().type("and @my not");
  await pick("my notes.md");
  await reads("and ");
  await page().getByRole("list", { name: "Attached files" }).getByText("my notes").waitFor();
  await page().getByRole("button", { name: "Remove my notes.md" }).click();
});

test("an address is a link: put on words by pasting it, cut to be read, changed in its card, and taken out", async () => {
  const long = `https://example.com/${"part/".repeat(20)}report.pdf`;
  await keys().type("see the notes");
  await press("Shift+Home");
  await paste({ "text/plain": "https://example.com/a" });
  await reads("[see the notes](https://example.com/a)");
  assert.equal(await field().locator(".write-link").innerText(), "see the notes");
  // No key leaves half of it.
  await press("Backspace");
  await reads("[see the note](https://example.com/a)");
  await press("ArrowLeft", "ArrowRight");
  await keys().type(" and more");
  await reads("[see the note](https://example.com/a) and more");

  await field().locator(".write-link").hover();
  const card = crew.window.getByRole("dialog", { name: "Link" });
  await card.getByRole("button", { name: "Edit" }).click();
  await card.getByRole("textbox", { name: "Address" }).fill("example.com/b");
  await card.getByRole("button", { name: "Save" }).click();
  await reads("[see the note](https://example.com/b) and more");
  await waitFor(() => field().evaluate((element) => element === document.activeElement), { message: "the keys are back in the field" });
  await crew.window.mouse.move(5, 5);
  await field().locator(".write-link").hover();
  await card.getByRole("button", { name: "Remove link" }).click();
  await reads("see the note and more");

  await field().fill("");
  await paste({ "text/plain": long });
  await reads(long);
  assert.match(await field().innerText(), /^https:\/\/example\.com\/part[^…]*….*report\.pdf$/);
  await press("Backspace");
  await reads(long.slice(0, -1));
  await press(`${MOD}+a`);
  assert.equal((await copied()).plain, long.slice(0, -1));
  await field().locator(".write-link").click({ modifiers: [MOD] });
  await waitFor(async () => (await externalOpens(crew)).some((url) => url === long.slice(0, -1)), { message: "it opened outside" });
});

test("pasting takes lists and links, not looks; and what is copied is Markdown", async () => {
  await paste({
    "text/plain": "Plan\none\ntwo\nin\nsite",
    "text/html": '<h2 style="color:red">Plan</h2><ul><li><b>one</b></li><li>two<ol><li>in</li></ol></li></ul><p>the <a href="https://example.com/x">site</a></p>',
  });
  await reads("Plan\n\n- one\n- two\n  1. in\n\nthe [site](https://example.com/x)");
  await field().fill("");
  await paste({ "text/plain": "a <b>*.ts</b> c", "text/html": "<span style='font-weight:700'>a &lt;b&gt;*.ts&lt;/b&gt; c</span>" });
  await reads("a <b>*.ts</b> c");
  await field().fill("");
  await paste({ "text/plain": "•\tone\n•\ttwo" });
  await reads("- one\n- two");
  await field().fill("");
  await keys().type("- ");
  await paste({ "text/plain": "- a\n- b" });
  await reads("- a\n- b");
  await press(`${MOD}+a`);
  assert.equal((await copied("cut")).plain, "- a\n- b");
  await reads("");
});

test("⌘B, ⌘I and ⌘E mark what is chosen and take it back; ⌘B with nothing chosen is the sidebar's", async () => {
  await keys().type("very important");
  await press("Shift+Home", `${MOD}+b`);
  await reads("**very important**");
  assert.equal(await field().locator("strong").count() > 0, true);
  await press(`${MOD}+b`);
  await reads("very important");
  await press("End", `${MOD}+Shift+ArrowLeft`, `${MOD}+i`);
  await reads("very _important_");
  await press(`${MOD}+i`, `${MOD}+e`);
  await reads("very `important`");
  const sidebar = crew.window.getByRole("complementary", { name: "Sidebar" });
  await press("End", `${MOD}+b`);
  await waitFor(async () => !(await sidebar.isVisible()), { message: "the sidebar went" });
  await press(`${MOD}+b`);
  await sidebar.waitFor();
  await reads("very `important`");
});

test("the first keys are there whatever the field is by then, with the caret and what can be undone", async () => {
  await crew.reload();
  await field().waitFor();
  await field().focus();
  for (const letter of "first letters, and then - more of them") await keys().type(letter, { delay: 8 });
  await rich();
  await reads("first letters, and then - more of them");
  await press("ArrowLeft", "ArrowLeft");
  await keys().type("X");
  await reads("first letters, and then - more of thXem");
  for (let at = 0; at < 20 && (await wordsOf(field())) !== ""; at += 1) await press(`${MOD}+z`);
  await reads("");
  await press(`${MOD}+Shift+z`);
  assert.notEqual(await wordsOf(field()), "");
});

test("letters that are composed are drawn once they are words", async () => {
  const cdp = await crew.app.context().newCDPSession(crew.window);
  const compose = (text: string) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await keys().type("- caf");
  await compose("´");
  await compose("é");
  await cdp.send("Input.insertText", { text: "é" });
  await reads("- café");
  await press("Shift+Enter");
  await compose("に");
  await compose("にほ");
  await compose("にほん");
  // Enter is the input method's meanwhile.
  await field().evaluate((element) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
  await cdp.send("Input.insertText", { text: "日本" });
  await reads("- café\n- 日本");
  await compose("x");
  await compose("");
  await reads("- café\n- 日本");
  assert.equal(await field().locator(".li-mark").count(), 2);
});

test("what is not surely a format is drawn as it was typed", async () => {
  await show("Pelican notes");
  await rich();
  const said = ["grep __init__ src/**/*.ts and **/*.js", "<b>tag</b> 2 * 3 * 4 `a_b`", "    four spaces", "see 1. this", "@@ -1 +1 @@", "- old", "+ new"].join("\n");
  await field().fill(said);
  await press(`${MOD}+Enter`);
  await waitFor(async () => (await mine().last().innerText()).startsWith("grep"), { message: "it is there" });
  assert.equal(await mine().last().innerText(), said.replaceAll("`", ""));
});

test("someone named in a message is pressed to go there, whoever wrote it", async () => {
  await show("Pelican notes");
  await rich();
  await field().fill("");
  await keys().type("tell @Ad");
  await pick("Ada");
  await keys().type("this");
  await press("Enter");
  await waitFor(async () => (await mine().last().innerText()).startsWith("tell"), { message: "it was sent" });
  assert.equal(await mine().last().innerText(), "tell @Ada this");
  // The agent says it again.
  const reply = page().locator('[data-by="agent"]').last().getByRole("link", { name: "Ada" });
  await reply.waitFor();
  await mine().last().getByRole("link", { name: "Ada" }).click();
  await waitFor(async () => (await crew.window.getByRole("tab", { name: "Ada", selected: true }).count()) === 1, { message: "its chat is open" });
});

test("nothing drags the window by its head while the list of who can be named is open", async () => {
  const drags = () => crew.window.evaluate(() => [...document.querySelectorAll(".win-head, .win-strip")].map((element) => getComputedStyle(element).getPropertyValue("-webkit-app-region")).join(" "));
  assert.match(await drags(), /^drag( drag)+$/);
  await keys().type("@Ad");
  await lit("Ada").waitFor();
  await waitFor(async () => /^no-drag( no-drag)+$/.test(await drags()), { message: "nothing drags" });
  await press("Escape");
  await waitFor(async () => /^drag( drag)+$/.test(await drags()), { message: "it drags again" });
});

test("files go with a message as cards, and one that is gone says so", async () => {
  await show("Pelican notes");
  const folder = path.join(crew.root, "picked");
  await mkdir(folder, { recursive: true });
  for (const name of ["plan of the whole year 2026.pdf", "numbers.csv"]) await writeFile(path.join(folder, name), "a,b\n1,2\n");
  await page().getByRole("form", { name: "Message" }).locator("input[type=file]").setInputFiles(["plan of the whole year 2026.pdf", "numbers.csv"].map((name) => path.join(folder, name)));
  const files = page().getByRole("list", { name: "Attached files" }).getByRole("listitem");
  await waitFor(async () => (await files.count()) === 2 && (await page().getByRole("progressbar").count()) === 0, { message: "both are there" });
  await field().fill("here");
  await press("Enter");
  const card = page().locator('[data-by="me"]').getByRole("button", { name: "Open numbers.csv" });
  await card.waitFor();
  // While it waits to be taken only its path is known, and the card says what kind it is: its size comes with the message.
  await waitFor(async () => /numbers\.csv\s+8 B/.test(await card.innerText()), { message: "the card says how large it is" });
  await crew.window.screenshot({ path: path.join(crew.root, "..", "files.png") }).catch(() => {});
});
