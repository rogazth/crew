// Writing in a chat against the real daemon: what is sent shows at once and once, a draft outlives the window, what the menus find is written
// where it was asked, files go with the message, and what a chat runs with is changed from its foot.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ThreadLetter } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { picturesOf } from "./pictures.ts";
import { installFakeOpencode, launchCrew, messageField, MOD, waitFor, wordsOf, type Crew } from "./harness.ts";

let crew: Crew;
const pictures = (name: string) => picturesOf(crew, name);

before(async () => {
  crew = await launchCrew();
  await installFakeOpencode(crew);
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const form = () => page().getByRole("form", { name: "Message" });
const field = () => messageField(page());
const menu = (name: string) => page().getByRole("listbox", { name });
const mine = () => page().locator('[data-by="me"] .talk-fill').allInnerTexts();
const said = (text: string | RegExp) => page().getByRole("log", { name: "Conversation" }).getByText(text).first();
const reads = (text: string) => waitFor(async () => (await wordsOf(field())) === text, { message: `the field reads "${text}"` });
const row = (id: string) => crew.request<Session>("session_get", { id });

async function chat(name: string, more: Partial<Session> = {}): Promise<Session> {
  const made = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null, ...more });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
  await field().waitFor();
  return made;
}

async function send(text: string) {
  await field().fill(text);
  await field().press("Enter");
}

test("a message shows once from the moment it is sent, and the field is ready for the next", async () => {
  await chat("Sending");
  await waitFor(() => field().evaluate((area) => area === document.activeElement), { message: "opened with the pointer, it is ready to write in" });
  await field().pressSequentially("first");
  await field().press("Shift+Enter");
  await field().pressSequentially("second");
  await field().press("Enter");
  assert.deepEqual(await mine(), ["first\nsecond"]);
  assert.equal(await wordsOf(field()), "");
  await said(/Reply 1/).waitFor();
  assert.deepEqual(await mine(), ["first\nsecond"]);

  await field().press("ArrowUp");
  await reads("first\nsecond");
  await field().fill("");
});

const unread = () => page().getByRole("group", { name: "Not read yet" });
/** How what was not read yet stands: a word under each group of them. */
const stands = () => page().locator(".talk-stands");
const working = () => form().getByRole("button", { name: "Stop" }).waitFor();

test("while it works a message is not read yet, and is read where it was", async () => {
  await chat("Steering");
  await send("work 30");
  await working();
  await send("late and this");
  await waitFor(async () => (await mine()).join() === "work 30,late and this", { message: "both are there" });
  await waitFor(async () => (await stands().allInnerTexts()).join() === "Queued", { message: "it says how it stands" });
  assert.equal(await unread().count(), 1);
  const bubble = page().locator('[data-by="me"] .talk-fill').last();
  await page().getByText("Working", { exact: true }).waitFor();
  const before = await bubble.boundingBox();
  await pictures("cola-dentro");
  await waitFor(async () => (await unread().count()) === 0, { message: "it is read" });
  assert.deepEqual(await mine(), ["work 30", "late and this"]);
  assert.deepEqual(await bubble.boundingBox(), before);
  await form().getByRole("button", { name: "Stop" }).click();
  await form().getByRole("button", { name: "Send" }).waitFor();
});

test("what waits for the turn to end says so once, and can be taken back", async () => {
  const session = await chat("Waiting");
  await send("work 30");
  await working();
  const long = "And once that is done, look at the statement importer: it drops the last row of every file that ends without a new line";
  for (const text of ["one", long]) await crew.request("turn_start", { sessionId: session.id, cwd: "", text, mode: "queue" });
  await waitFor(async () => (await unread().count()) === 2, { message: "both wait" });
  assert.deepEqual(await stands().allInnerTexts(), ["Queued"]);
  await pictures("cola-espera");
  assert.equal(await unread().getByRole("button", { name: "Remove" }).count(), 2);
  // A stop leaves them, and the next message takes them along, in order.
  await form().getByRole("button", { name: "Stop" }).click();
  await form().getByRole("button", { name: "Send" }).waitFor();
  assert.equal(await unread().count(), 2);
  await send("three");
  await waitFor(async () => (await crew.request<ThreadLetter[]>("mailbox_pending", { sessionId: session.id })).length === 0, { message: "nothing waits" });
  await waitFor(async () => (await mine()).join("|") === ["work 30", "one", long, "three"].join("|"), { message: "all went, in order" });
});

test("⌘↵ while it works leaves the message for when the answer ends, and it can be removed before it goes", async () => {
  const session = await chat("Queueing");
  const pending = async () => (await crew.request<ThreadLetter[]>("mailbox_pending", { sessionId: session.id })).map(({ text, queue }) => `${queue} ${text}`);
  // With nothing running it is only Send.
  await field().fill("work 12");
  await field().press(`${MOD}+Enter`);
  await working();
  for (const text of ["never", "after that"]) {
    await field().fill(text);
    await field().press(`${MOD}+Enter`);
    await waitFor(async () => (await pending()).some((one) => one.endsWith(` ${text}`)), { message: `${text} waits` });
  }
  assert.ok((await pending()).every((one) => !one.startsWith("steering")), (await pending()).join());
  await waitFor(async () => (await stands().allInnerTexts()).join() === "Queued", { message: "it says how it stands" });
  // Under the line that says it works: it is of the next turn.
  const line = (await page().getByText("Working", { exact: true }).boundingBox())!;
  assert.ok((await unread().first().boundingBox())!.y > line.y);

  const first = unread().filter({ hasText: "never" });
  await first.locator(".talk-fill").hover();
  await pictures("cola-quitar");
  await first.getByRole("button", { name: "Remove" }).click();
  await waitFor(async () => (await pending()).length === 1, { message: "it no longer waits" });
  await said(/^Reply \d: after that$/).waitFor();
  assert.deepEqual(await mine(), ["work 12", "after that"]);
});

test("what waits goes by itself when the turn ends", async () => {
  const session = await chat("Going by itself");
  await send("work 4");
  await working();
  await crew.request("turn_start", { sessionId: session.id, cwd: "", text: "after that", mode: "queue" });
  await waitFor(async () => (await stands().allInnerTexts()).join() === "Queued", { message: "it says how it stands" });
  await said(/^Reply \d: after that$/).waitFor();
  assert.equal(await unread().count(), 0);
  assert.deepEqual(await mine(), ["work 4", "after that"]);
});

test("however many go one after another, one word under the last says how they stand, over none of them", async () => {
  const session = await chat("Several");
  await send("work 40");
  await working();
  const long = "and look at the statement importer, that drops the last row of every file that ends without a new line. ".repeat(4).trim();
  await page().getByText("Working", { exact: true }).waitFor();
  for (const [at, text] of ["short", long, "ok", "and this"].entries()) {
    await crew.request("turn_start", { sessionId: session.id, cwd: "", text, mode: "queue" });
    await waitFor(async () => (await mine()).length === at + 2, { message: "it is there" });
    await waitFor(async () => (await stands().allInnerTexts()).join() === "Queued", { message: "one word" });
    // Both at once: nothing comes in between.
    const { top, bottom } = await stands().evaluate((one) => {
      const words = document.createRange();
      words.selectNodeContents(one);
      const last = [...one.closest("[role=log]")!.querySelectorAll('[data-by="me"] .talk-fill')].at(-1)!;
      return { top: words.getBoundingClientRect().top, bottom: last.getBoundingClientRect().bottom };
    });
    assert.ok(top >= bottom, `under the last: ${top} ${bottom}`);
  }
  await pictures("cola-varios");
  await form().getByRole("button", { name: "Stop" }).click();
});

test("a draft is back after another chat and after the window reloads", async () => {
  await chat("Drafting");
  await field().fill("not sent yet");
  await chat("Another");
  assert.equal(await wordsOf(field()), "");
  await crew.window.getByRole("tab", { name: "Drafting" }).click();
  await reads("not sent yet");
  await field().press("End");
  await field().pressSequentially(", nor now");
  await crew.reload();
  await reads("not sent yet, nor now");
  await field().fill("");
});

test("a mention goes to the agent as a link and reads as a name", async () => {
  const target = await chat("Pelican notes");
  await chat("Mentioning");
  await field().pressSequentially("compare with @peli");
  await menu("Mentions").getByRole("option", { name: "Pelican notes", selected: true }).waitFor();
  await field().press("Enter");
  await reads("compare with @Pelican notes ");
  await field().pressSequentially("please");
  await field().press("Enter");
  await said(/Reply 1/).waitFor();
  assert.deepEqual(await mine(), ["compare with @Pelican notes please"]);
  const project = path.join(crew.home, ".claude/projects");
  const { stdout } = await import("node:child_process").then(({ spawnSync }) => spawnSync("grep", ["-rhoF", `[@Pelican notes](crew:${target.id})`, project], { encoding: "utf8" }));
  assert.match(stdout, /Pelican notes/);
});

test("the slash finds commands and skills, Escape leaves the words alone, and a skill reaches the provider", async () => {
  await chat("Commands");
  await field().press("/");
  await menu("Commands and skills").getByRole("option", { name: "/writing-for-agents" }).waitFor();
  await field().press("Escape");
  await waitFor(async () => (await menu("Commands and skills").count()) === 0, { message: "it closes" });
  await reads("/");
  await field().fill("");
  // In the middle of a message a command does not work, so it is not offered.
  await field().pressSequentially("use /w");
  await menu("Commands and skills").getByRole("option").first().waitFor();
  assert.deepEqual(await menu("Commands and skills").getByRole("option").evaluateAll((rows: HTMLElement[]) => rows.map((one) => one.dataset.word)), ["/writing-for-agents"]);
  await field().press("Tab");
  await reads("use /writing-for-agents ");
  await field().fill("");
});

/** What the window hears of a bot's skills, and what it sends. crewd 0.13 has none for a bot. */
async function botSkills(sessionId: string, skills: string[]) {
  const sent: { text: string; skills?: string[] }[] = [];
  const own = ["model", "effort", "access", "fast"].map((name) => ({ name, description: "", kind: "crew" }));
  const entries = [...own, ...skills.map((name) => ({ name, description: "", kind: "skill" }))];
  await crew.window.routeWebSocket(/127\.0\.0\.1/, (socket) => {
    const up = socket.connectToServer();
    const asks = new Set<number>();
    socket.onMessage((message) => {
      if (typeof message === "string" && message.includes(sessionId)) {
        const { id, method, params } = JSON.parse(message) as { id: number; method: string; params: { text: string } };
        if (method === "commands_list") asks.add(id);
        if (method === "turn_start") sent.push(params);
      }
      up.send(message);
    });
    up.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message);
      const said = JSON.parse(message) as { id?: number };
      if (message.includes('"commands-changed"') && message.includes(sessionId)) return;
      socket.send(said.id !== undefined && asks.has(said.id) ? JSON.stringify({ ...said, result: { entries } }) : message);
    });
  });
  await crew.reload();
  await field().click();
  return sent;
}

test("with the keys alone, the slash and the at sign work in a bot too: open, find, pick and close", async () => {
  const bot = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Keeper", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Keeper/ }).first().click();
  const { keyboard } = crew.window;
  const slash = menu("Commands and skills");

  // Without skills it opens nothing, and what is written goes as it is.
  const plain = await botSkills(bot.id, []);
  await keyboard.type("/mod");
  await crew.window.waitForTimeout(300);
  assert.equal(await slash.count(), 0);
  await keyboard.type("ern or /old");
  await keyboard.press("Enter");
  await said("/modern or /old").waitFor();
  await waitFor(() => plain.length === 1, { message: "it went" });
  assert.deepEqual([plain[0]!.text, plain[0]!.skills], ["/modern or /old", undefined]);

  const sent = await botSkills(bot.id, ["review", "writing"]);
  await keyboard.type("/");
  await slash.getByRole("option").first().waitFor();
  assert.deepEqual(await slash.getByRole("option").evaluateAll((rows: HTMLElement[]) => rows.map((one) => one.dataset.word)), ["/review", "/writing"]);
  await pictures("cola-barra-bot");
  await keyboard.press("Escape");
  await slash.waitFor({ state: "detached" });
  await reads("/");
  await keyboard.press("Backspace");
  await keyboard.type("/wri");
  await slash.getByRole("option", { name: "/writing", selected: true }).waitFor();
  await keyboard.press("Enter");
  await reads("/writing ");
  await keyboard.type("the notes");
  await keyboard.press("Enter");
  // After opening again, what went before may be sent once more: it is the same message.
  const writing = () => sent.find(({ text }) => text.startsWith("/writing"));
  await waitFor(() => writing(), { message: "it went" });
  assert.deepEqual([writing()!.text, writing()!.skills], ["/writing the notes", ["writing"]]);
  await reads("");

  await keyboard.type("ask @peli");
  await menu("Mentions").getByRole("option", { name: "Pelican notes", selected: true }).waitFor();
  await keyboard.press("Escape");
  await menu("Mentions").waitFor({ state: "detached" });
  await reads("ask @peli");
  // Another word asks again.
  for (const _ of "@peli") await keyboard.press("Backspace");
  await keyboard.type("@peli");
  await menu("Mentions").getByRole("option", { name: "Pelican notes", selected: true }).waitFor();
  await keyboard.press("Enter");
  await reads("ask @Pelican notes ");
  await field().fill("");
});

test("files go with the message: picked, by name, and taken back", async () => {
  const session = await chat("Files");
  const folder = path.join(crew.root, "picked");
  await mkdir(folder, { recursive: true });
  for (const name of ["one.md", "two.md"]) await writeFile(path.join(folder, name), `# ${name}\n`);
  await form().locator("input[type=file]").setInputFiles(["one.md", "two.md"].map((name) => path.join(folder, name)));
  const files = form().getByRole("list", { name: "Attached files" }).getByRole("listitem");
  await waitFor(async () => (await files.count()) === 2 && (await form().getByRole("progressbar").count()) === 0, { message: "both are there" });
  await files.nth(1).getByRole("button", { name: "Remove two.md" }).click();
  await send("read it");
  await said(/Reply 1/).waitFor();
  const { blocks } = await crew.request<{ blocks: { role: string; files?: { name: string; path: string }[] }[] }>("transcript_tail", { sessionId: session.id, limit: 10 });
  const sent = blocks.find((block) => block.role === "user")!.files!;
  assert.deepEqual(sent.map((file) => file.name), ["one.md"]);
  assert.equal(await readFile(sent[0]!.path, "utf8"), "# one.md\n");
});

test("what a chat runs with is changed from its foot, and another provider only before it has begun", async () => {
  const session = await chat("Choosing");
  const model = form().getByRole("button", { name: /^Model:/ });
  const models = crew.window.getByRole("listbox", { name: "Models" }).getByRole("option");
  await model.click();
  await crew.window.getByRole("combobox", { name: "Search models" }).fill("opencode");
  await crew.window.keyboard.press("Enter");
  await waitFor(async () => (await row(session.id)).provider === "opencode", { message: "it is opencode's" });

  await model.click();
  await crew.window.getByRole("combobox", { name: "Search models" }).fill("opus 5.5");
  await crew.window.keyboard.press("Enter");
  await model.click();
  await crew.window.getByRole("slider", { name: "Effort" }).press("ArrowRight");
  await waitFor(async () => (await row(session.id)).effort === "xhigh", { message: "it thinks harder" });
  await crew.window.keyboard.press("Escape");

  await form().getByRole("button", { name: "Permissions: Auto" }).click();
  await crew.window.getByRole("menuitemradio", { name: "Full access" }).click();
  await waitFor(async () => (await row(session.id)).autonomy === "full", { message: "at once" });
  assert.equal((await row(session.id)).effort, "xhigh");

  await send("hello");
  await said(/Reply 1/).waitFor();
  await model.click();
  await models.first().waitFor();
  const labels = await models.evaluateAll((rows: HTMLElement[]) => rows.map((one) => one.title));
  assert.ok(labels.length > 0 && labels.every((label) => label.startsWith("Claude ")), labels.join());
});

test("typing with the keys nowhere writes in the chat that is in sight, from the first letter", async () => {
  await chat("Anywhere");
  await send("hello");
  await said(/Reply 1/).waitFor();
  const { keyboard } = crew.window;
  const nowhere = () => crew.window.evaluate(() => (document.activeElement as HTMLElement).blur());
  const isIn = () => field().evaluate((element) => element === document.activeElement);
  await field().fill("so ");
  await nowhere();
  await keyboard.type("anyone");
  await reads("so anyone");
  // Where the caret was.
  await field().press("Home");
  await nowhere();
  await keyboard.type("1 ");
  await reads("1 so anyone");

  // An accent that waits for its letter, and what is composed.
  const cdp = await crew.app.context().newCDPSession(crew.window);
  for (const [composed, whole] of [["´", "á"], ["に", "日"]]) {
    await field().fill("");
    await nowhere();
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: composed === "´" ? "Dead" : "Process", code: "Quote", windowsVirtualKeyCode: 229 });
    await cdp.send("Input.imeSetComposition", { text: composed!, selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.insertText", { text: whole! });
    await reads(whole!);
  }

  // What is not writing goes on being what it was.
  await field().fill("");
  await nowhere();
  for (const key of ["Space", "Enter", "ArrowDown", "PageUp", "Home", "Tab", `${MOD}+c`]) {
    await nowhere();
    await keyboard.press(key);
    assert.equal(await isIn(), false, key);
  }
  await reads("");
  // A menu has its own keys.
  await form().getByRole("button", { name: /^Permissions/ }).click();
  await crew.window.getByRole("menuitemradio", { name: "Full access" }).waitFor();
  await keyboard.type("f");
  assert.equal(await isIn(), false);
  await keyboard.press("Escape");

  // Words that are selected in the talk are copied, and then pasted with the keys nowhere.
  await nowhere();
  await said(/Reply 1/).evaluate((words) => getSelection()!.selectAllChildren(words));
  await keyboard.press(`${MOD}+c`);
  await keyboard.press(`${MOD}+v`);
  await waitFor(async () => (await wordsOf(field())).startsWith("Reply 1"), { message: "it is pasted in the field" });
  await field().fill("");

  // The first letters are there also while the window has just opened.
  await crew.reload();
  await field().waitFor();
  await nowhere();
  await keyboard.type("first");
  await reads("first");
  await field().fill("");
});
