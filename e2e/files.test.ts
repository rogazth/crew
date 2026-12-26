// Files, in the real window against the real daemon: the tree, a file's tab to read and write in, what the disk does meanwhile, and the ways in from
// a chat and from another machine. What is saved is compared byte for byte.
import assert from "node:assert/strict";
import { chmod, link, lstat, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, editorIn, editorText, launchCrew, MOD, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

let crew: Crew;
let remote: RemoteDaemon | undefined;
let repo: string;
let chat: string;
let far: string;

const PLAN = 'export const days = 7;\n\nexport function next(day: number) {\n  return day + days;\n}\n';
/** Every way a file can end its lines, and start. */
const SHAPES: Record<string, string> = {
  "plain.txt": "one\ntwo\n",
  "no-end.txt": "one\ntwo",
  "windows.txt": "one\r\ntwo\r\n\r\n",
  "marked.txt": "\u{feff}one\r\ntwo",
  "mixed.txt": "one\r\ntwo\nthree\r\n",
  "tabs.mk": "all:\n\techo one\n\techo two\n",
};

const blank = (workspaceId: string, name: string) => ({ workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
function keep(dataDir: string, session: string, blocks: { role: string; text: string }[]) {
  const database = new DatabaseSync(path.join(dataDir, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
  blocks.forEach(({ role, text }, at) => insert.run(session, at + 1, `${session}-${at + 1}`, role, text, Date.now() - (blocks.length - at) * 1000));
  database.close();
}

const strip = (side: "middle" | "right" = "right") => crew.window.getByRole("tablist", { name: side === "right" ? "Right side tabs" : "Tabs", exact: true });
const page = (side: "middle" | "right" = "right") => crew.window.getByRole("tabpanel", { name: side === "right" ? "Open tab on the right side" : "Open tab", exact: true });
const tab = (name: string, side: "middle" | "right" = "right") => strip(side).getByRole("tab", { name, exact: true });
const row = (name: string) => page().getByRole("treeitem", { name, exact: true });
const text = () => editorText(editorIn(page()));
const unsaved = (name: string) => strip().locator("[data-tab]", { has: crew.window.getByRole("tab", { name, exact: true }) }).getByRole("img", { name: "Not saved" });
const onDisk = (name: string) => readFile(path.join(repo, name), "utf8");
const saved = (name: string) => unsaved(name).waitFor({ state: "detached" });

/** Shows the files, with no file open. */
async function toFiles() {
  await tab("Files").click();
  await page().getByLabel("Find a file, or what one says").fill("");
  await page().getByRole("tree", { name: "Files" }).waitFor();
}
async function openRow(name: string) {
  await toFiles();
  await row(name).click();
  await tab(name).waitFor();
  await editorIn(page()).waitFor();
}
const save = () => crew.window.keyboard.press(`${MOD}+s`);

before(async () => {
  crew = await launchCrew({ repos: [{ name: "garden", files: { "src/plan.ts": PLAN, "src/deep/er/index.ts": "export {};\n", "README.md": "# Garden\n\nSee [the plan](src/plan.ts).\n", "zones.csv": "Zone,Beds\nNorth,4\n", ".gitignore": "dist\n", "dist/out.js": "1\n" } }, { name: "other" }] });
  const workspace = crew.workspaces[0]!;
  repo = path.join(crew.root, "repos/garden");
  for (const [name, raw] of Object.entries(SHAPES)) await writeFile(path.join(repo, name), raw);
  await writeFile(path.join(repo, "picture.dat"), Buffer.from([0, 1, 2, 255, 254]));
  chat = (await crew.request<Session>("session_create", blank(workspace.id, "Watering"))).id;
  far = (await crew.request<Session>("session_create", blank(crew.workspaces[1]!.id, "Elsewhere"))).id;
  // Of no workspace, so each one's chat opens the same file.
  const loose = ["shared.txt", "second.txt"].map((name) => path.join(crew.root, name));
  for (const file of loose) await writeFile(file, "one\n");
  const both = { role: "assistant", text: `And in \`${loose[0]}\` and \`${loose[1]}\`.` };
  crew = await crew.restart(async () => {
    keep(crew.userData, chat, [
      { role: "user", text: "Where is it?" },
      { role: "assistant", text: "In `src/plan.ts:4`, and not in `src/lost.ts`. The readme is [here](README.md)." },
      { role: "user", text: "Where else?" },
      both,
    ]);
    keep(crew.userData, far, [{ role: "user", text: "Where?" }, both]);
  });
  await crew.window.getByRole("button", { name: "Watering" }).first().click();
  await crew.window.getByRole("log", { name: "Conversation" }).waitFor();
  await strip().getByRole("tab", { name: "New tab" }).click();
  await page().getByRole("option", { name: "Files" }).click();
  await row("README.md").waitFor();
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

test("the tree opens a folder at a time, with the keys as any tree", async () => {
  const { keyboard } = crew.window;
  const tree = page().getByRole("tree", { name: "Files" });
  assert.equal(await row("plan.ts").count(), 0);
  await tree.focus();
  await keyboard.type("sr");
  const lit = () => tree.evaluate((element) => document.getElementById(element.getAttribute("aria-activedescendant") ?? "")?.title);
  await waitFor(async () => (await lit()) === "src", { message: "typing goes to it" });
  await keyboard.press("ArrowRight");
  await row("plan.ts").waitFor();
  await keyboard.press("ArrowRight");
  assert.equal(await lit(), "deep");
  await keyboard.press("ArrowLeft");
  await keyboard.press("End");
  assert.equal(await lit(), "zones.csv");
  // What git ignores is there, and dimmed.
  assert.equal(await row("dist").getAttribute("data-ignored"), "true");
  assert.equal(await row("plan.ts").getAttribute("data-ignored"), null);
});

test("what an agent makes shows when the tab comes back, and the tree is as it was", async () => {
  await writeFile(path.join(repo, "src/new.ts"), "1\n");
  await openRow("plan.ts");
  await toFiles();
  await row("new.ts").waitFor();
  await rm(path.join(repo, "src/new.ts"));
});

test("a file passes until it is kept", async () => {
  await openRow("plan.ts");
  await openRow("plain.txt");
  assert.equal(await tab("plan.ts").count(), 0, "the next one took its place");
  await tab("plain.txt").dblclick();
  await openRow("plan.ts");
  assert.equal(await tab("plain.txt").count(), 1);
  await crew.window.keyboard.press(`${MOD}+w`);
});

test("each file is saved as it was, but for what was written", async () => {
  const { keyboard } = crew.window;
  for (const [name, raw] of Object.entries(SHAPES)) {
    await openRow(name);
    await editorIn(page()).click();
    await keyboard.press(`${MOD}+Home`);
    await keyboard.type("new");
    await keyboard.press("Enter");
    await unsaved(name).waitFor();
    assert.equal(await onDisk(name), raw, "nothing is written until it is asked for");
    await save();
    await saved(name);
    const mark = raw.startsWith("\u{feff}") ? "\u{feff}" : "";
    // In a file with several, a new line ends as one here does.
    const end = name === "mixed.txt" ? "\n" : raw.includes("\r\n") ? "\r\n" : "\n";
    assert.equal(JSON.stringify(await onDisk(name)), JSON.stringify(`${mark}new${end}${raw.slice(mark.length)}`), name);
    await keyboard.press(`${MOD}+z`);
    await keyboard.press(`${MOD}+z`);
    await waitFor(async () => !(await text()).startsWith("new"));
    await save();
    await saved(name);
    assert.equal(JSON.stringify(await onDisk(name)), JSON.stringify(raw), `${name} undone`);
    await keyboard.press(`${MOD}+w`);
  }
});

test("what changes on disk comes in by itself, and never over what is written", async () => {
  const { keyboard } = crew.window;
  await openRow("plan.ts");
  await writeFile(path.join(repo, "src/plan.ts"), `// agent\n${PLAN}`);
  await toFiles();
  await tab("plan.ts").click();
  await waitFor(async () => (await text()).startsWith("// agent"));
  assert.equal(await unsaved("plan.ts").count(), 0);

  await editorIn(page()).click();
  await keyboard.press(`${MOD}+End`);
  await keyboard.type("// mine");
  await writeFile(path.join(repo, "src/plan.ts"), PLAN);
  await save();
  const asked = page().getByRole("status").filter({ hasText: "This file was changed while you were editing" });
  await asked.waitFor();
  assert.equal(await onDisk("src/plan.ts"), PLAN, "it was not written over");
  await asked.getByRole("button", { name: "Load the new one" }).click();
  await waitFor(async () => !(await text()).includes("// mine"));
  await saved("plan.ts");

  // And what was mine comes back, to keep it this time.
  await keyboard.press(`${MOD}+z`);
  await waitFor(async () => (await text()).includes("// mine"));
  await writeFile(path.join(repo, "src/plan.ts"), "gone over\n");
  await save();
  await asked.getByRole("button", { name: "Keep mine" }).click();
  await waitFor(async () => (await onDisk("src/plan.ts")) === `// agent\n${PLAN}// mine`);
  await saved("plan.ts");
  await writeFile(path.join(repo, "src/plan.ts"), PLAN);
});

test("what is not saved is there after another tab, and after the window opens again, with its undo", async () => {
  const { keyboard } = crew.window;
  await openRow("plain.txt");
  await editorIn(page()).click();
  await keyboard.press(`${MOD}+End`);
  await keyboard.type("three");
  await toFiles();
  await tab("plain.txt").click();
  await waitFor(async () => (await text()).includes("three"));
  await crew.reload();
  await unsaved("plain.txt").waitFor();
  await editorIn(page()).waitFor();
  assert.match(await text(), /three/);
  await editorIn(page()).focus();
  await keyboard.press(`${MOD}+z`);
  await saved("plain.txt");
  assert.doesNotMatch(await text(), /three/);
});

test("closing one with something unsaved asks, and a second close lets it go", async () => {
  const { keyboard } = crew.window;
  await editorIn(page()).click();
  await keyboard.type("lost");
  await unsaved("plain.txt").waitFor();
  await keyboard.press(`${MOD}+w`);
  await page().getByRole("status").getByText("Not saved").waitFor();
  await page().getByRole("button", { name: "Keep editing" }).click();
  await page().getByRole("status").getByText("Not saved").waitFor({ state: "detached" });
  await keyboard.press(`${MOD}+w`);
  await page().getByRole("status").getByText("Not saved").waitFor();
  await keyboard.press(`${MOD}+w`);
  await tab("plain.txt").waitFor({ state: "detached" });
  assert.equal(await onDisk("plain.txt"), SHAPES["plain.txt"]);
  await openRow("plain.txt");
  assert.doesNotMatch(await text(), /lost/);
  await keyboard.press(`${MOD}+w`);
});

test("finds, replaces and goes to a line", async () => {
  const { keyboard } = crew.window;
  await openRow("plan.ts");
  await editorIn(page()).click();
  await keyboard.press(`${MOD}+Home`);
  await keyboard.press(`${MOD}+Alt+f`);
  await page().getByRole("textbox", { name: "Find in file" }).fill("days");
  await page().getByRole("search").getByText("1 of 2").waitFor();
  await page().getByRole("textbox", { name: "Replace with" }).fill("week");
  await page().getByRole("button", { name: "All", exact: true }).click();
  assert.match(await text(), /day \+ week/);
  await keyboard.press("Escape");
  await editorIn(page()).focus();
  await keyboard.press(`${MOD}+z`);
  await saved("plan.ts");
  await keyboard.press("Control+g");
  await keyboard.type("4");
  await keyboard.press("Enter");
  await waitFor(() => page().locator(".cm-activeLineGutter").innerText().then((line) => line === "4"));
});

test("finds a file by its name, and by what it says at its line", async () => {
  const { keyboard } = crew.window;
  await keyboard.press(`${MOD}+p`);
  const field = page().getByLabel("Find a file, or what one says");
  await waitFor(() => field.evaluate((input) => input === document.activeElement));
  await keyboard.type("return day");
  await page().getByRole("option", { name: "return day + days;" }).click();
  await waitFor(() => page().locator(".cm-activeLineGutter").innerText().then((line) => line === "4"));
  // Back in Files, what was looked for is still there.
  await tab("Files").click();
  assert.equal(await field.inputValue(), "return day");
  await field.fill("readme");
  await page().getByRole("option", { name: "README.md" }).first().waitFor();
  await keyboard.press("Enter");
  // A page is read first, and what it links to opens.
  await page().getByRole("document", { name: "README.md" }).getByRole("link", { name: "the plan" }).click();
  await tab("plan.ts").waitFor();
});

test("a path in a chat opens beside it at its line, and what is not there is only words", async () => {
  await toFiles();
  const talk = crew.window.getByRole("log", { name: "Conversation" });
  await talk.getByRole("link", { name: "src/plan.ts:4" }).click();
  await editorIn(page()).waitFor();
  await waitFor(() => page().locator(".cm-activeLineGutter").innerText().then((line) => line === "4"));
  assert.equal(await tab("Watering", "middle").getAttribute("aria-selected"), "true");
  await talk.getByRole("link", { name: "here" }).waitFor();
  assert.equal(await talk.getByRole("link", { name: "src/lost.ts" }).count(), 0);
});

test("says what can't be shown, and a deleted file can be put back", async () => {
  await toFiles();
  await row("picture.dat").click();
  await page().getByText("This file is not text").waitFor();
  await openRow("no-end.txt");
  await rm(path.join(repo, "no-end.txt"));
  await toFiles();
  await tab("no-end.txt").click();
  await page().getByRole("button", { name: "Put it back" }).click();
  await waitFor(async () => (await onDisk("no-end.txt")) === SHAPES["no-end.txt"]);
});

/** What happens to the next save on its way: something on the disk before it gets there, or its answer that never comes. */
const onSave: { before: (() => Promise<void>) | null; lost: boolean } = { before: null, lost: false };
async function meddle() {
  await crew.window.routeWebSocket(/.*/, (socket) => {
    const up = socket.connectToServer();
    const lost = new Set<number>();
    socket.onMessage(async (message) => {
      if (typeof message === "string" && message.includes('"write_text_file"')) {
        if (onSave.lost) lost.add((JSON.parse(message) as { id: number }).id);
        const { before } = onSave;
        Object.assign(onSave, { before: null, lost: false });
        await before?.();
      }
      up.send(message);
    });
    up.onMessage((message) => {
      const { id } = typeof message === "string" && lost.size > 0 ? (JSON.parse(message) as { id?: number }) : {};
      socket.send(id !== undefined && lost.has(id) ? JSON.stringify({ id, ok: false, error: "The connection was lost" }) : message);
    });
  });
  await crew.reload();
}
/** Whether this crewd looks at what it writes over: 0.13.1 does not. */
const looksFirst = async () => (await crew.request<unknown>("write_text_file", { path: path.join(repo, "asked.dat"), contents: "", expect: "" })) !== null;
const status = (words: string) => page().getByRole("status").filter({ hasText: words });
const button = (name: string) => page().getByRole("button", { name, exact: true });
async function write(words: string) {
  await editorIn(page()).click();
  await crew.window.keyboard.press(`${MOD}+End`);
  await crew.window.keyboard.type(words);
}
/** Lets go of what is written in the open file. */
async function discard(name: string) {
  await tab(name).click();
  await crew.window.keyboard.press(`${MOD}+w`);
  await button("Discard").click();
  await tab(name).waitFor({ state: "detached" });
}
async function make(name: string, raw = "one\n") {
  await writeFile(path.join(repo, name), raw);
  await crew.reload();
  await crew.window.keyboard.press(`${MOD}+p`);
  await openRow(name);
}

test("closing others asks about each file, and a question left there is no yes", async () => {
  const others = async () => {
    await tab("tabs.mk").click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Close others" }).click();
  };
  for (const name of ["plain.txt", "windows.txt"]) {
    await openRow(name);
    await write(`mine ${name}`);
    await unsaved(name).waitFor();
  }
  await openRow("tabs.mk");
  await tab("tabs.mk").dblclick();
  await others();
  await status("Not saved").waitFor();
  // The last one opened is the first in the strip.
  assert.equal(await tab("windows.txt").getAttribute("aria-selected"), "true");
  await button("Keep editing").click();
  await others();
  await status("Not saved").waitFor();
  // Not answered: more is written, and they are closed again.
  await write(" and more");
  await status("Not saved").waitFor({ state: "detached" });
  await others();
  await button("Discard").click();
  await waitFor(async () => (await tab("plain.txt").getAttribute("aria-selected")) === "true", { message: "the next one is asked about" });
  assert.equal(await tab("windows.txt").count(), 0);
  await status("Not saved").waitFor();
  assert.match(await text(), /mine plain\.txt/);
  await button("Discard").click();
  await tab("plain.txt").waitFor({ state: "detached" });
  await crew.window.keyboard.press(`${MOD}+w`);
  await crew.window.keyboard.press(`${MOD}+p`);
  await tab("Files").waitFor();
});

test("a file written in one workspace does not pass in another", async () => {
  const { keyboard } = crew.window;
  const talk = crew.window.getByRole("log", { name: "Conversation" });
  await talk.getByRole("link", { name: "shared.txt" }).click();
  await editorIn(page()).waitFor();
  await write("my words");
  await keyboard.press(`${MOD}+Alt+]`);
  await crew.window.getByRole("button", { name: "Elsewhere" }).first().click();
  await talk.getByRole("link", { name: "shared.txt" }).click();
  await waitFor(async () => (await text()).includes("my words"));
  await keyboard.press(`${MOD}+Alt+[`);
  await tab("Files").waitFor();
  await tab("shared.txt").click();
  await keyboard.press(`${MOD}+w`);
  await tab("shared.txt").waitFor({ state: "detached" });
  await keyboard.press(`${MOD}+Alt+]`);
  await tab("shared.txt").waitFor();
  await talk.getByRole("link", { name: "second.txt" }).click();
  await tab("second.txt").waitFor();
  await tab("shared.txt").click();
  await waitFor(async () => (await text()).includes("my words"));

  // Its workspace takes it along only when that is what the person was asked.
  await crew.window.getByRole("button", { name: "Workspace settings" }).click();
  await crew.window.getByRole("button", { name: "Delete workspace" }).click();
  const asked = crew.window.getByRole("dialog").filter({ hasText: "Delete “other”?" });
  await asked.getByText("What you wrote in shared.txt and didn’t save is lost.").waitFor();
  await asked.getByRole("button", { name: "Delete", exact: true }).click();
  await tab("Files").waitFor();
  await talk.getByRole("link", { name: "shared.txt" }).click();
  await waitFor(async () => (await text()) === "one\n");
  await keyboard.press(`${MOD}+w`);
});

test("what an agent writes as a file is being saved is not written over", async (t) => {
  if (!(await looksFirst())) return t.skip("this crewd does not look");
  await meddle();
  await make("race.txt");
  await write("mine");
  onSave.before = () => writeFile(path.join(repo, "race.txt"), "the agent's\n");
  await save();
  await status("This file was changed while you were editing").waitFor();
  assert.equal(await onDisk("race.txt"), "the agent's\n");
  // Another one while the answer is on its way is another question.
  onSave.before = () => writeFile(path.join(repo, "race.txt"), "the agent's, again\n");
  await button("Keep mine").click();
  await waitFor(() => onSave.before === null);
  await status("This file was changed while you were editing").waitFor();
  assert.equal(await onDisk("race.txt"), "the agent's, again\n");
  await button("Keep mine").click();
  await saved("race.txt");
  assert.equal(await onDisk("race.txt"), "one\nmine");

  // One that was deleted, and that somebody made again.
  await rm(path.join(repo, "race.txt"));
  await toFiles();
  await tab("race.txt").click();
  onSave.before = () => writeFile(path.join(repo, "race.txt"), "made again\n");
  await button("Put it back").click();
  await status("This file was changed while you were editing").waitFor();
  assert.equal(await onDisk("race.txt"), "made again\n");
  assert.equal(await text(), "one\nmine");
  await button("Load the new one").click();
  await waitFor(async () => (await text()) === "made again\n");
  await crew.window.keyboard.press(`${MOD}+w`);
});

test("a save whose answer is lost is the person's own", async () => {
  await meddle();
  await make("answer.txt");
  await write("mine");
  onSave.lost = true;
  await save();
  await page().getByRole("alert").filter({ hasText: "The connection was lost" }).waitFor();
  assert.equal(await onDisk("answer.txt"), "one\nmine");
  await write(" more");
  await save();
  await saved("answer.txt");
  assert.equal(await status("was changed while").count(), 0);
  assert.equal(await onDisk("answer.txt"), "one\nmine more");
  // Also when the window opened again in between.
  await write(" again");
  onSave.lost = true;
  await save();
  await page().getByRole("alert").waitFor();
  await write(" and on");
  await crew.reload();
  await waitFor(async () => (await text()).endsWith("again and on"));
  await editorIn(page()).click();
  await save();
  await saved("answer.txt");
  assert.equal(await onDisk("answer.txt"), "one\nmine more again and on");
  await crew.window.keyboard.press(`${MOD}+w`);
});

test("a file that is saved keeps its mode, its links and its other names", async () => {
  const at = (name: string) => path.join(repo, name);
  await writeFile(at("real.sh"), "one\n");
  await chmod(at("real.sh"), 0o755);
  await symlink("real.sh", at("linked.sh"));
  await writeFile(at("twin.txt"), "one\n");
  await link(at("twin.txt"), at("twin2.txt"));
  await crew.reload();
  for (const name of ["linked.sh", "twin.txt"]) {
    await openRow(name);
    await write("two");
    await save();
    await saved(name);
    await crew.window.keyboard.press(`${MOD}+w`);
  }
  assert.ok((await lstat(at("linked.sh"))).isSymbolicLink());
  assert.equal(await onDisk("real.sh"), "one\ntwo");
  assert.equal((await stat(at("real.sh"))).mode & 0o777, 0o755);
  assert.equal(await onDisk("twin2.txt"), "one\ntwo");
});

test("what goes wrong with a file is said where the question is, and in plain words", async () => {
  await make("wrong.txt");
  await write("mine");
  const at = path.join(repo, "wrong.txt");
  await writeFile(at, "theirs\n");
  await save();
  await status("This file was changed while you were editing").waitFor();
  await chmod(at, 0o000);
  await button("Load the new one").click();
  await page().getByRole("alert").filter({ hasText: "permission" }).waitFor();
  await chmod(at, 0o644);
  await writeFile(at, Buffer.from([0xff, 0xfe, 65, 0]));
  await button("Keep mine").click();
  await page().getByRole("alert").filter({ hasText: "This file is not text" }).waitFor();
  await writeFile(at, "theirs\n");
  await button("Keep mine").click();
  await saved("wrong.txt");
  assert.equal(await onDisk("wrong.txt"), "one\nmine");
  await crew.window.keyboard.press(`${MOD}+w`);
});

test("with no room left in localStorage, what is written is there after a reload", async () => {
  await make("full.txt");
  await crew.window.evaluate(() => {
    let words = "x".repeat(1 << 20);
    for (let at = 0; words.length > 0; ) {
      try {
        localStorage.setItem(`fill${at}`, words);
        at += 1;
      } catch {
        words = words.slice(0, words.length >> 1);
      }
    }
  });
  const errors: string[] = [];
  crew.window.on("pageerror", (error) => errors.push(error.message));
  await write("kept");
  // Its tabs can't be kept now: it gets one again.
  await openRow("plain.txt");
  await tab("full.txt").click();
  await crew.reload();
  await unsaved("full.txt").waitFor();
  await tab("full.txt").click();
  await waitFor(async () => (await text()) === "one\nkept");
  assert.deepEqual(errors, []);
  await crew.window.evaluate(() => Object.keys(localStorage).forEach((key) => key.startsWith("fill") && localStorage.removeItem(key)));
  await discard("full.txt");
});

test("what can't be kept is said once, and what was kept before stays", async () => {
  await make("kept.txt");
  await write("before");
  await crew.reload();
  await waitFor(async () => (await text()) === "one\nbefore");
  await crew.window.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      document.body.dataset.puts = String(Number(document.body.dataset.puts ?? 0) + 1);
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  const said = crew.window.getByText("Unsaved changes can’t be kept", { exact: true });
  await write(" after");
  await said.first().waitFor();
  await said.first().waitFor({ state: "detached" });
  const puts = () => crew.window.evaluate(() => Number(document.body.dataset.puts));
  const before = await puts();
  await write(" and after");
  await waitFor(async () => (await puts()) > before);
  await openRow("plain.txt");
  await tab("kept.txt").click();
  assert.equal(await said.count(), 0);
  assert.match(await text(), /before after and after/);
  await crew.reload();
  await waitFor(async () => (await text()) === "one\nbefore");

  // Kept, and not to be read just now: nothing is opened over it.
  await crew.window.addInitScript(() => {
    if (sessionStorage.getItem("deaf") !== "yes") return;
    const { get } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.get = function (key) {
      if (sessionStorage.getItem("deaf") === "yes") throw new DOMException("no", "UnknownError");
      return get.call(this, key);
    };
  });
  await crew.window.evaluate(() => sessionStorage.setItem("deaf", "yes"));
  await crew.reload();
  await page().getByText("What you wrote here could not be read").waitFor();
  await crew.window.evaluate(() => sessionStorage.removeItem("deaf"));
  await button("Try again").click();
  await waitFor(async () => (await text()) === "one\nbefore");
  await discard("kept.txt");
});

test("what is written right before Crew closes is there when it opens", async () => {
  await make("last.txt");
  await write("words");
  crew = await crew.restart();
  await unsaved("last.txt").waitFor();
  await waitFor(async () => (await text()) === "one\nwords");
  assert.equal(await onDisk("last.txt"), "one\n");
  await discard("last.txt");
});

test("the files of another machine are its own", async () => {
  const there = path.join(crew.root, "far");
  await mkdir(there);
  await writeFile(path.join(there, "notes.txt"), "far\r\naway\r\n");
  remote = await addRemote(crew, "devbox");
  const workspace = await remoteRequest<Workspace>(remote, "workspace_create", { name: "far", path: there });
  const session = await remoteRequest<Session>(remote, "session_create", blank(workspace.id, "Far away"));
  await remote.stop();
  keep(remote.dataDir, session.id, [{ role: "user", text: "Where?" }, { role: "assistant", text: `In \`${there}/notes.txt:2\`` }]);
  await remote.start();
  await crew.reload();
  const { keyboard } = crew.window;
  await keyboard.press(`${MOD}+k`);
  await crew.window.getByRole("dialog").getByRole("combobox").fill("Far away");
  await crew.window.getByRole("option", { name: /^Far away/ }).first().click();
  await crew.window.getByRole("link", { name: `${there}/notes.txt:2` }).click();
  await editorIn(page()).waitFor();
  assert.match(await text(), /away/);
  await editorIn(page()).click();
  await keyboard.press(`${MOD}+End`);
  await keyboard.type("now");
  await save();
  await saved("notes.txt");
  assert.equal(await readFile(path.join(there, "notes.txt"), "utf8"), "far\r\naway\r\nnow");
  // Off, what is written stays, and says why it could not go.
  await remote.stop();
  await keyboard.type(" then");
  await save();
  await page().getByRole("alert").waitFor({ timeout: 40_000 });
  await unsaved("notes.txt").waitFor();
  await remote.start();
  await waitFor(
    async () => {
      await save();
      return (await readFile(path.join(there, "notes.txt"), "utf8")) === "far\r\naway\r\nnow then";
    },
    { timeout: 40_000, interval: 1000, message: "it goes once the machine is back" },
  );
});
