// Writing in a chat against the real daemon: what is sent shows at once and once, a draft outlives the window, what the menus find is written
// where it was asked, files go with the message, and what a chat runs with is changed from its foot.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ThreadLetter } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { installFakeOpencode, launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await installFakeOpencode(crew);
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const form = () => page().getByRole("form", { name: "Message" });
const field = () => form().locator("textarea");
const menu = (name: string) => page().getByRole("listbox", { name });
const mine = () => page().locator('[data-by="me"] .talk-fill').allInnerTexts();
const said = (text: string | RegExp) => page().getByRole("log", { name: "Conversation" }).getByText(text).first();
const reads = (text: string) => waitFor(async () => (await field().inputValue()) === text, { message: `the field reads "${text}"` });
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
  assert.equal(await field().inputValue(), "");
  await said(/Reply 1/).waitFor();
  assert.deepEqual(await mine(), ["first\nsecond"]);

  await field().press("ArrowUp");
  await reads("first\nsecond");
  await field().fill("");
});

test("while it works a message goes into the turn, and Stop ends it", async () => {
  await chat("Steering");
  await send("work 20");
  await form().getByRole("button", { name: "Stop" }).waitFor();
  await field().fill("and this");
  await form().getByRole("button", { name: "Send" }).click();
  await waitFor(async () => (await mine()).join() === "work 20,and this", { message: "both are there" });
  await form().getByRole("button", { name: "Stop" }).click();
  await form().getByRole("button", { name: "Send" }).waitFor();
});

test("what waits for the turn to end is over the field, goes back to it, or goes at once", async () => {
  const session = await chat("Waiting");
  await send("work 30");
  await form().getByRole("button", { name: "Stop" }).waitFor();
  for (const text of ["one", "two"]) await crew.request("turn_start", { sessionId: session.id, cwd: "", text, mode: "queue" });
  const queue = page().getByRole("list", { name: "Waiting to be sent" }).getByRole("listitem");
  await waitFor(async () => (await queue.count()) === 2, { message: "both wait" });
  await field().fill("three");
  await queue.nth(1).getByRole("button", { name: "Edit" }).click();
  await reads("two\n\nthree");
  await waitFor(async () => (await queue.count()) === 1, { message: "it left the queue" });
  await queue.first().getByRole("button", { name: "Send now" }).click();
  await said(/Reply \d: one/).waitFor();
  await waitFor(async () => (await crew.request<ThreadLetter[]>("mailbox_pending", { sessionId: session.id })).length === 0, { message: "nothing waits" });
  await field().fill("");
});

test("a draft is back after another chat and after the window reloads", async () => {
  await chat("Drafting");
  await field().fill("not sent yet");
  await chat("Another");
  assert.equal(await field().inputValue(), "");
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
