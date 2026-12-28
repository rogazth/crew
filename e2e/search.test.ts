// Search, in the real window against the real daemon: files in the palette and the way from it to the page, what the page finds in messages and in
// files, where it opens and how it is come back to, how words are matched, other workspaces, one chat, and a machine that is off and comes back.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, editorIn, launchCrew, MOD, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

let crew: Crew;
let remote: RemoteDaemon | undefined;

const PLAN = "export const beds = 4;\n\n/** Every Walrus has a bed. */\nexport const walrus = (bed: number) => bed;\n// walruses sleep\n";
const FILES = { "src/walrusPlan.ts": PLAN, "src/deep/tide.ts": "export const tide = 'walrus time';\n", "README.md": "# Garden\n", "long/list.txt": Array.from({ length: 900 }, (_, at) => `heron ${at}\n`).join("") };

const blank = (workspaceId: string, name: string) => ({ workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
type Line = { role: string; text: string; at?: number };
function keep(dataDir: string, session: string, blocks: Line[]) {
  const database = new DatabaseSync(path.join(dataDir, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
  database.exec("BEGIN");
  blocks.forEach(({ role, text, at }, n) => insert.run(session, n + 1, `${session}-${n + 1}`, role, text, at ?? Date.now() - (blocks.length - n) * 1000));
  database.exec("COMMIT");
  database.close();
}

const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (text: string) => crew.window.keyboard.type(text);
const page = () => crew.window.getByRole("region", { name: "Search", exact: true });
const field = () => page().getByRole("combobox", { name: "Search messages and files" });
const list = () => page().getByRole("listbox", { name: "Found" });
const row = (name: string | RegExp) => list().getByRole("option", { name });
const texts = () => list().getByRole("option").allInnerTexts();
const strip = (side: "Tabs" | "Right side tabs") => crew.window.getByRole("tablist", { name: side, exact: true });
const palette = () => crew.window.getByRole("dialog", { name: "Search" });
const has = (what: () => Promise<boolean>, message: string) => waitFor(what, { message, timeout: 15_000 });
const typing = () => field().evaluate((input) => input === document.activeElement);

async function find(words: string) {
  await field().fill(words);
}
async function lookIn(name: string) {
  await page().getByRole("button", { name: /^Look in/ }).click();
  await crew.window.getByRole("menuitemradio", { name, exact: true }).click();
}

before(async () => {
  crew = await launchCrew({ repos: [{ name: "garden", files: FILES }, "harbor"] });
  const [garden, harbor] = crew.workspaces;
  const [a, b, c, long] = await Promise.all([
    crew.request<Session>("session_create", blank(garden!.id, "Zoo notes")),
    crew.request<Session>("session_create", blank(garden!.id, "Feeding")),
    crew.request<Session>("session_create", blank(harbor!.id, "Boats")),
    crew.request<Session>("session_create", blank(garden!.id, "Archive")),
  ]);
  crew = await crew.restart(async () => {
    const day = 86_400_000;
    keep(crew.userData, a!.id, [{ role: "user", text: "Who feeds the walrus?", at: Date.now() - 2 * day }, ...Array.from({ length: 60 }, (_, at) => ({ role: "assistant", text: `Filler ${at}`, at: Date.now() - day })), { role: "assistant", text: "The **walrus** eats at noon", at: Date.now() - 60_000 }]);
    keep(crew.userData, b!.id, [...Array.from({ length: 8 }, (_, at) => ({ role: at % 2 ? "assistant" : "user", text: `Fish ${at} for the walrus` , at: Date.now() - day - at * 1000 })), { role: "tool", text: "grep walrus" }]);
    keep(crew.userData, c!.id, [{ role: "user", text: "A walrus is on the boat" }]);
    keep(crew.userData, long!.id, Array.from({ length: 1300 }, (_, at) => ({ role: at % 2 ? "assistant" : "user", text: `Entry ${at} about pelicans` })));
  });
  await crew.window.getByRole("button", { name: "Zoo notes" }).first().waitFor();
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

test("the palette finds a file by its name, under what is found by name and over what was said", async () => {
  await press(`${MOD}+k`);
  await palette().getByRole("combobox").waitFor();
  await has(async () => {
    await palette().getByRole("combobox").fill("");
    await palette().getByRole("combobox").fill("walrus");
    return (await palette().getByRole("group", { name: "Files" }).count()) > 0;
  }, "the files are known");
  await palette().getByRole("group", { name: "Messages" }).waitFor();
  assert.deepEqual(await palette().getByRole("group").evaluateAll((all) => all.map((group) => group.ariaLabel)), ["Files", "Messages", "More"]);
  assert.equal(await palette().getByRole("option", { selected: true }).getAttribute("title"), "walrusPlan.ts");
  await press("Enter");
  await palette().waitFor({ state: "detached" });
  // With no chat in front it is in the middle.
  await strip("Tabs").getByRole("tab", { name: "walrusPlan.ts" }).waitFor();
  await press(`${MOD}+w`);
});

test("its last row takes the words to the page, and so does the page's own key", async () => {
  await press(`${MOD}+k`);
  await palette().getByRole("combobox").fill("walrus");
  await palette().getByRole("group", { name: "Messages" }).waitFor();
  await press("ArrowUp");
  assert.equal(await palette().getByRole("option", { selected: true }).getAttribute("title"), "See everything for “walrus”");
  await press("Enter");
  await row("Zoo notes").waitFor();
  assert.equal(await field().inputValue(), "walrus");
  await has(typing, "the keys are in the field");

  await press(`${MOD}+k`);
  await palette().getByRole("combobox").fill("tide");
  await press(`${MOD}+Shift+f`);
  await palette().waitFor({ state: "detached" });
  await row(/^tide\.ts/).waitFor();
  assert.equal(await field().inputValue(), "tide");
});

test("what is found is under what it belongs to, and each kind can be seen alone", async () => {
  await find("walrus");
  await row("Zoo notes").waitFor();
  const all = await texts();
  assert.match(all[0]!, /^Zoo notes/);
  assert.match(all[1]!, /^The walrus eats at noon/);
  assert.equal(all.filter((one) => /^(You: )?Fish/.test(one)).length, 3, "with both, a part of each");
  assert.ok(!all.some((one) => /grep|boat/.test(one)), "neither what a tool ran nor another workspace");
  assert.equal(await list().locator("mark").first().textContent(), "walrus");
  assert.equal(await row(/^walrusPlan\.ts/).count(), 1, "a file with the name that says it is there once");

  await row("More messages").click();
  await has(async () => (await texts()).filter((one) => /^(You: )?Fish/.test(one)).length === 5, "more of each chat");
  await row("More in this chat").click();
  await has(async () => (await texts()).filter((one) => /^(You: )?Fish/.test(one)).length === 8, "all of it");
  assert.equal(await page().getByRole("button", { name: "Match case" }).count(), 0, "messages are not matched so");
  await page().getByRole("radio", { name: "Files" }).click();
  await row(/^tide\.ts/).waitFor();
  assert.equal(await row("Zoo notes").count(), 0);
  await page().getByRole("radio", { name: "All" }).click();
});

test("it opens at the place, on the other side, and the results stay with the keys", async () => {
  await field().click();
  await press("ArrowDown");
  await press("Enter");
  const talk = crew.window.getByRole("log", { name: "Conversation" });
  await talk.getByText("Who feeds the walrus?").waitFor();
  await strip("Right side tabs").getByRole("tab", { name: "Zoo notes", selected: true }).waitFor();
  assert.equal(await strip("Tabs").getByRole("tab", { name: "Search" }).getAttribute("aria-selected"), "true");
  assert.ok(await typing(), "the keys stay");

  await row("export const walrus = (bed: number) => bed;").click();
  const right = crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true });
  await editorIn(right).waitFor();
  await has(() => right.locator(".cm-activeLineGutter").innerText().then((line) => line === "4"), "at its line");
});

test("it is come back to as it was left, with the caret where it was, and asked for again its words are selected", async () => {
  await find("heron");
  await page().getByText("heron 1", { exact: true }).waitFor();
  await list().evaluate((box) => box.scrollTo(0, 7700));
  await has(async () => (await list().getByText("heron 325", { exact: true }).count()) > 0, "far down");
  await strip("Tabs").getByRole("tab", { name: "Search" }).waitFor();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();
  await page().waitFor({ state: "detached" });
  await strip("Tabs").getByRole("tab", { name: "Search" }).click();
  await list().getByText("heron 325", { exact: true }).waitFor();
  const chosen = (from: number, to: number) => field().evaluate((input: HTMLInputElement, [from, to]) => input === document.activeElement && input.selectionStart === from && input.selectionEnd === to, [from, to] as const);
  await has(() => chosen(5, 5), "the caret is at the end of what was typed");
  await press(`${MOD}+Shift+f`);
  await has(() => chosen(0, 5), "to be typed over");
  await crew.reload();
  await page().getByText("heron 1", { exact: true }).waitFor();
  assert.equal(await field().inputValue(), "heron");
});

test("words are matched in files as they are asked to", async () => {
  await find("walrus");
  await page().getByRole("radio", { name: "Files" }).click();
  const lines = async () => (await texts()).filter((one) => /^\d/.test(one)).length;
  await has(async () => (await lines()) === 4, "all of them");
  await page().getByRole("button", { name: "Match case" }).click();
  await has(async () => (await lines()) === 3, "not the capital");
  // What was turned on does not act on All, where it can't be seen, and is there again on Files.
  await page().getByRole("radio", { name: "All" }).click();
  await row("/** Every Walrus has a bed. */").waitFor();
  assert.equal(await page().getByRole("button", { name: "Match case" }).count(), 0);
  await page().getByRole("radio", { name: "Files" }).click();
  await has(async () => (await lines()) === 3, "matched again");
  await page().getByRole("button", { name: "Whole word" }).click();
  await has(async () => (await lines()) === 2, "nor the plural");
  await page().getByRole("button", { name: "Match case" }).click();
  await page().getByRole("button", { name: "Whole word" }).click();
  await page().getByRole("button", { name: "Regular expression" }).click();
  await find("wal(rus|nut)es");
  await row("// walruses sleep").waitFor();
  await find("wal(");
  await page().getByText("Unclosed group").waitFor();
  await page().getByRole("button", { name: "Regular expression" }).click();
  await page().getByText("Nothing found").waitFor();
  await page().getByRole("radio", { name: "All" }).click();

  // The Files tab has the same three, its own.
  await press(`${MOD}+p`);
  const files = crew.window.getByLabel("Find a file, or what one says");
  await files.fill("Walrus");
  const found = () => crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true }).getByRole("option").allInnerTexts();
  await has(async () => (await found()).includes("// walruses sleep"), "any case");
  await crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true }).getByRole("button", { name: "Match case" }).click();
  await has(async () => !(await found()).includes("// walruses sleep") && (await found()).includes("/** Every Walrus has a bed. */"), "only the capital");
});

test("it looks in every workspace, or in one chat", async () => {
  await find("walrus");
  await row("Zoo notes").waitFor();
  await lookIn("Feeding");
  await has(async () => (await row("Zoo notes").count()) === 0 && (await row("Feeding").count()) === 1, "only that chat");
  assert.equal(await row(/\.ts/).count(), 0, "and no files");
  await lookIn("All workspaces");
  await row(/^Boats/).waitFor();
  assert.match(await row(/^Boats/).innerText(), /harbor/);
  await lookIn("This workspace");
  await row(/^Boats/).waitFor({ state: "detached" });
});

test("it reads on as the end comes near", async () => {
  await find("pelicans");
  await row("More in this chat").first().waitFor();
  const box = list();
  await has(async () => {
    const more = row("More in this chat");
    // Pressed where it is: by the time a pointer comes, the list may have moved on.
    if (await more.count()) await more.last().evaluate((one: HTMLElement) => one.click(), undefined, { timeout: 500 });
    await box.evaluate((one) => one.scrollTo(0, one.scrollHeight));
    return (await row(/^You: Entry 0 about/).count()) > 0;
  }, "the very first");
});

test("one letter asks nobody for messages, and what is typed at once is asked once", async () => {
  const asked: string[] = [];
  crew.window.on("websocket", (socket) => socket.on("framesent", ({ payload }) => void (String(payload).includes('"messages_search"') && asked.push(String(payload)))));
  await crew.reload();
  await field().waitFor();
  await has(async () => asked.length > 0, "the words from before");
  await find("");
  asked.length = 0;
  await field().focus();
  await type("w");
  await row(/^walrusPlan\.ts/).waitFor();
  assert.equal(asked.length, 0);
  await type("alrus");
  await row("Zoo notes").waitFor();
  assert.equal(asked.length, 1);
  await find("nothing like it at all");
  await page().getByText("Nothing found").waitFor();
  await press("Escape");
  assert.equal(await field().inputValue(), "");
  assert.equal(await list().getByRole("option").count(), 0);
});

test("a machine that is off is said, and what it has comes under the rest when it is back", async () => {
  remote = await addRemote(crew, "devbox");
  const garden = await remoteRequest<Workspace>(remote, "workspace_create", { name: "far", path: path.join(crew.root, "repos/harbor") });
  const session = await remoteRequest<Session>(remote, "session_create", blank(garden.id, "Far away"));
  await remote.stop();
  keep(remote.dataDir, session.id, [{ role: "user", text: "The walrus is far" }]);
  await remote.start();
  await crew.reload();
  await press(`${MOD}+Shift+f`);
  await field().waitFor();
  await find("walrus");
  await lookIn("All workspaces");
  await row(/^Far away/).waitFor({ timeout: 30_000 });
  await remote.stop();
  await page().getByRole("radio", { name: "Messages" }).click();
  await has(async () => {
    await find("walrus is");
    await find("walrus");
    await new Promise((done) => setTimeout(done, 600));
    return (await page().getByText("devbox is off").count()) > 0;
  }, "it is said");
  await row(/^Boats/).waitFor();
  const before = await texts();
  await remote.start();
  await row(/^Far away/).waitFor({ timeout: 40_000 });
  const now = await texts();
  assert.deepEqual(now.slice(0, before.length), before, "nothing moved");
  assert.equal(await page().getByText("devbox is off").count(), 0);
});

test("what is found in messages is not shown as all there is when the files could not be looked in", async () => {
  await crew.window.routeWebSocket(/127\.0\.0\.1/, (socket) => {
    const server = socket.connectToServer();
    // Asked for something it does not have, crewd refuses, as with any failure.
    socket.onMessage((message) => server.send(typeof message === "string" ? message.replace('"method":"search_files"', '"method":"search_files_gone"') : message));
  });
  await crew.reload();
  await field().waitFor();
  await lookIn("This workspace");
  await find("walrus");
  await row(/Who feeds the walrus/).waitFor();
  await page().getByRole("status").filter({ hasText: /^In files: / }).waitFor();
});
