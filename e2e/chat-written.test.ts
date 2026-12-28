// What an agent writes, as the chat draws it while it comes and once it is there: comments are left out and nothing after them, what is selected
// in a block of code stays as its colours come, and ⌘F sees the block that is still being written.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const errors: string[] = [];

before(async () => {
  crew = await launchCrew();
  crew.window.on("pageerror", (error) => errors.push(error.message));
});
after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const talk = () => page().getByRole("log", { name: "Conversation" });

/** A chat on screen that is answering with that text, a word at a time. */
async function answer(name: string, reply: string) {
  const { id: workspaceId, path: cwd } = crew.workspaces[0]!;
  await writeFile(path.join(crew.home, "fake-claude-reply.txt"), reply);
  const chat = await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.window.locator(`.win-list button[title="${name}"]`).click();
  await crew.request("turn_start", { sessionId: chat.id, cwd, text: "replyfile", nonce: crypto.randomUUID() });
  return chat;
}
const ended = (chat: Session) => waitFor(async () => !(await crew.request<{ working: boolean }>("transcript_tail", { sessionId: chat.id, limit: 1 })).working, { message: "the answer ended", timeout: 60_000 });
const words = (many: number) => "and some more words to say ".repeat(many);
const CODE = Array.from({ length: 12 }, (_, n) => `const value${n} = compute(${n}, "text");`).join("\n");

test("a comment is left out and nothing after it, and one that never ends does not show while it is written", async () => {
  const chat = await answer("Notes", `Here is the plan.\n\n<!-- summary --> The **invoice** is due on Friday.\n\nThen <!-- a note ${words(5)}--> the rest.\n\n<!-- TODO\nCall Ana before noon.\n\nPay the rent.\n`);
  await talk().getByText("The invoice is due on Friday.").waitFor();
  const seen: string[] = [];
  await waitFor(async () => {
    seen.push(await talk().innerText());
    return (await crew.request<{ working: boolean }>("transcript_tail", { sessionId: chat.id, limit: 1 })).working === false;
  }, { message: "it ended", timeout: 60_000 });
  assert.ok(!seen.slice(0, -2).some((text) => text.includes("a note")), "the comment in the line never showed");
  await talk().getByText("Pay the rent.").waitFor();
  const text = await talk().innerText();
  for (const line of ["the rest.", "<!-- TODO\nCall Ana before noon.\n\nPay the rent."]) assert.ok(text.includes(line), `${line} is in ${text}`);
  assert.ok(!text.includes("summary") && !text.includes("a note"), text);
});

test("the number of a note goes to it, at the foot of the message, and back to where it was pressed", async () => {
  const chat = await answer("Noted", `The timeline[^1] is new, and so is the timeline[^1] of ${words(6)}a gone one[^9].\n\n[^1]: Only *weekdays* count.\n`);
  await ended(chat);
  const note = talk().getByRole("region", { name: "Notes" });
  await note.getByText("Only weekdays count.").waitFor();
  assert.ok(!/\^|\]:/.test(await talk().innerText()), "no mark of it is on screen");
  const numbers = talk().getByRole("button", { name: "Note 1", exact: true });
  assert.equal(await numbers.count(), 2, "one that is not there leads nowhere");
  await numbers.nth(1).click();
  const back = note.getByRole("button", { name: "Back to note 1 in the text" });
  assert.ok(await back.evaluate((one) => one === document.activeElement), "the note has the keys");
  await crew.window.keyboard.press("Enter");
  assert.ok(await numbers.nth(1).evaluate((one) => one === document.activeElement), "back at the one that was pressed");
});

for (const language of ["ts", "text"])
  test(`what is selected in a block of ${language} stays as the answer goes on`, async () => {
    // Selected as the block comes, before any colour.
    await crew.window.evaluate(() => {
      const watch = new MutationObserver(() => {
        const block = [...document.querySelectorAll(".md-code code")].find((code) => code.textContent!.length >= 30);
        const letters = block && document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
        if (!letters || block.querySelector("[class]") || letters.textContent!.length < 30) return;
        watch.disconnect();
        getSelection()!.setBaseAndExtent(letters, 6, letters, 30);
      });
      watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const chat = await answer(`Code ${language}`, `Look:\n\n\`\`\`${language}\n${CODE}\n\`\`\`\n\n${words(6)}`);
    const code = talk().locator(".md-code code", { hasText: "value11" });
    await waitFor(async () => (await crew.window.evaluate(() => getSelection()!.toString().length)) > 0, { message: "something is selected" });
    const chosen = () => crew.window.evaluate(() => getSelection()!.toString());
    const was = await chosen();
    await ended(chat);
    // Long enough for the colours to have come, had they not waited.
    await crew.window.waitForTimeout(1000);
    assert.equal(await chosen(), was);
    await crew.window.evaluate(() => getSelection()!.removeAllRanges());
    if (language === "ts") await waitFor(async () => (await code.locator("[class]").count()) > 0, { message: "it is coloured once nothing is selected" });
  });

test("a diagram and a formula are drawn, with nothing in them that reaches out, and ⌘F finds what they say", async () => {
  const asked: string[] = [];
  crew.window.on("request", (request) => asked.push(request.url()));
  const hostile = 'flowchart LR\n  A[Heron] --> B["<img src=https://away.invalid/a.png onerror=alert(1)>Crane"]\n  C@{ img: "https://away.invalid/b.png", label: "Stork" }\n  click A "https://heron.invalid/c"\n  click B "javascript:alert(1)"\n  style A fill:#080,position:fixed';
  await answer("Drawn", `Look:\n\n\`\`\`mermaid\n%%{init: {"securityLevel": "loose", "themeCSS": "* { background: url(https://away.invalid/e) }"}}%%\n${hostile}\n\`\`\`\n\nIt costs $5 and $10, and $$\\frac{1}{2}$$ is \\(x^2\\).\n\n\`\`\`mermaid\nflowchart LR\n  A -->\n\`\`\`\n`);
  const large = talk().getByRole("button", { name: "Open large" });
  const diagram = talk().locator(".md-diagram");
  await diagram.waitFor({ timeout: 60_000 });
  await talk().getByText("This diagram can’t be drawn").waitFor();
  const inside = await diagram.evaluate((place) => ({
    says: place.textContent ?? "",
    odd: [...place.querySelectorAll("*")].filter((one) => /^(?:image|script|style|foreignObject)$/i.test(one.localName) || [...one.attributes].some(({ name, value }) => /^on/i.test(name) || /away\.invalid/.test(value))).length,
  }));
  assert.match(inside.says, /Heron/);
  assert.equal(inside.odd, 0, "only shapes and words");
  await waitFor(async () => (await talk().locator(".md-formula[data-drawn]").count()) === 2, { message: "both formulas are drawn, and the prices are prices" });
  assert.deepEqual(asked.filter((url) => url.includes("away.invalid")), []);

  // A link goes where any does: beside, in the window's browser.
  assert.deepEqual(await diagram.locator("a").evaluateAll((links) => links.map((link) => link.getAttribute("href"))), ["https://heron.invalid/c"]);
  await large.click();
  const viewer = crew.window.getByRole("dialog", { name: "Diagram" });
  await viewer.getByRole("img", { name: "Diagram" }).waitFor();
  await crew.window.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });

  await page().getByRole("form", { name: "Message" }).click();
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("heron");
  const count = page().getByRole("search", { name: "Find in chat" }).getByRole("status");
  await waitFor(async () => (await count.textContent()) === "1 of 1", { message: "it is found" });
  await crew.window.keyboard.press("Escape");
});

test("⌘F finds what is in the block that is still being written", async () => {
  const chat = await answer("Long", `\`\`\`ts\nconst walrus = 3;\n\`\`\`\n\n${words(120)}`);
  await talk().getByText("walrus", { exact: false }).waitFor();
  await page().getByRole("form", { name: "Message" }).click();
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("walrus");
  const count = page().getByRole("search", { name: "Find in chat" }).getByRole("status");
  await waitFor(async () => (await count.textContent()) === "1 of 1", { message: "it is found", timeout: 8_000 });
  assert.ok((await crew.request<{ working: boolean }>("transcript_tail", { sessionId: chat.id, limit: 1 })).working, "while it was being written");
  await crew.window.keyboard.press("Escape");
  await crew.request("turn_stop", { sessionId: chat.id });
  assert.deepEqual(errors, []);
});
