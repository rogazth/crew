// The same path open from two machines is two files: what one tab holds (unsaved
// edits, undo, note mode) never shows in the other's, and each reads and saves
// on its own machine. A file of this Mac is not taken by the other's strip.
// The two machines share this disk here, which is what makes the paths the same.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  addRemote,
  holdsFor,
  launchCrew,
  MOD,
  openFolderOn,
  openPalette,
  pressChord,
  stripTabIds,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4z8DwnwEIGBgY/jMwAAAjBQP9jGqOQwAAAABJRU5ErkJggg==";

let crew: Crew;
let remote: RemoteDaemon;
let notes: string;

before(async () => {
  crew = await launchCrew({ repos: [{ name: "studio", files: { "notes.txt": "disk\n", "plan.md": "# plan\n" } }] });
  remote = await addRemote(crew, "devbox");
  const folder = crew.workspaces[0]!.path;
  notes = path.join(folder, "notes.txt");
  await writeFile(path.join(folder, "shot.png"), Buffer.from(PNG, "base64"));
  await openFolderOn(crew, remote, folder, "far");
});

after(async () => {
  await remote?.stop();
  await crew?.close();
});

type Where = "studio" | "far";

const editor = (name: string) => crew.window.getByRole("textbox", { name, exact: true }).filter({ visible: true });
const unsaved = () => crew.window.getByText("Unsaved", { exact: true }).filter({ visible: true });
const tab = (name: string) => crew.window.locator(`[data-tab-strip] [role="tab"]`).filter({ hasText: name });
const text = async () => (await editor("notes.txt").innerText()).trim();

async function go(where: Where) {
  await workspaceMark(crew, where).click();
  await waitFor(async () => (await workspaceMark(crew, where).getAttribute("aria-current")) !== null, { message: `${where} is on screen` });
}

/** The workspace's tab for the file, opened from ⌘K's Files the first time. */
async function show(where: Where, name: string) {
  await go(where);
  if ((await tab(name).count()) === 0) {
    await openPalette(crew, "Files");
    const palette = crew.window.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("textbox", { name: "Search" }).fill(name);
    await palette.getByRole("button", { name, exact: true }).click();
    await palette.waitFor({ state: "detached" });
  } else {
    await tab(name).click();
  }
}

/** Waits for the file on screen to read `expected`, then watches it stay so. */
async function reads(expected: string, message: string) {
  await editor("notes.txt").waitFor();
  await waitFor(async () => (await text()) === expected, { timeout: 5000, message });
  await holdsFor(300, async () => (await text()) === expected || (await text()), message);
}

async function typeAtEnd(words: string) {
  await editor("notes.txt").click();
  await crew.window.keyboard.press(`${MOD}+ArrowUp`);
  await crew.window.keyboard.press("End");
  await crew.window.keyboard.type(words);
}

test("unsaved edits, undo and a discard stay with the machine they were made on", async () => {
  await show("studio", "notes.txt");
  await reads("disk", "this Mac's file opens as disk has it");
  await typeAtEnd(" here");

  await show("far", "notes.txt");
  await reads("disk", "the other machine's opens without this Mac's edits");
  assert.equal(await unsaved().count(), 0, "nothing there is unsaved");
  await editor("notes.txt").click();
  await crew.window.keyboard.press(`${MOD}+z`);
  await reads("disk", "undo there takes back nothing typed here");
  await typeAtEnd(" there");

  await show("studio", "notes.txt");
  await reads("disk here", "this Mac's edits are its own");
  await show("far", "notes.txt");
  await reads("disk there", "the other machine's edits are its own");

  await pressChord(crew, `${MOD}+w`);
  await crew.window.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await show("studio", "notes.txt");
  await reads("disk here", "closing the other machine's tab keeps this Mac's edits");
  await show("far", "notes.txt");
  await reads("disk", "and drops its own");
});

test("a note's reading view is each machine's own", async () => {
  const toggle = (name: string) => crew.window.getByRole("button", { name, exact: true }).filter({ visible: true });
  // The button says the mode it turns to, and a note with text opens reading.
  await show("studio", "plan.md");
  await toggle("Edit").click();
  await toggle("Read").waitFor();
  await show("far", "plan.md");
  await toggle("Edit").waitFor({ timeout: 5000 });
  await show("studio", "plan.md");
  await toggle("Read").waitFor({ timeout: 5000 });
});

test("this Mac's file is offered to Finder though the other machine has the same folder", async () => {
  const reveal = crew.window.getByRole("button", { name: "Show in Finder", exact: true }).filter({ visible: true });
  const drawn = () => crew.window.getByRole("img", { name: "shot.png" }).filter({ visible: true }).waitFor();
  await show("far", "shot.png");
  await drawn();
  assert.equal(await reveal.count(), 0, "the other machine's is not");
  await show("studio", "shot.png");
  await drawn();
  await waitFor(async () => (await reveal.count()) === 1, { timeout: 5000, message: "this Mac's is" });
});

test("a save goes to the machine of its tab", async () => {
  await show("far", "notes.txt");
  await reads("disk", "as disk has it");
  await typeAtEnd(" there");
  await remote.stop();
  await pressChord(crew, `${MOD}+s`);
  // The other machine is off: nobody else may write its file for it.
  await holdsFor(1500, async () => (await readFile(notes, "utf8")) === "disk\n" || "written", "a save for a machine that is off");

  await show("studio", "notes.txt");
  await reads("disk here", "this Mac's edits are still here");
  await pressChord(crew, `${MOD}+s`);
  await waitFor(async () => (await readFile(notes, "utf8")) === "disk here\n", { message: "this Mac saves its own file" });
  await remote.start();
});

test("a file of this Mac is dropped on its tabs, and not on another machine's", async () => {
  const outside = path.join(crew.home, "Downloads");
  await mkdir(outside, { recursive: true });
  const [here, there] = [path.join(outside, "here.txt"), path.join(outside, "there.txt")];
  await writeFile(here, "here\n");
  await writeFile(there, "there\n");

  await go("studio");
  await dropOnStrip([here]);
  await tab("here.txt").waitFor();

  await go("far");
  const before = await stripTabIds(crew);
  await dropOnStrip([there]);
  await holdsFor(1500, async () => (await stripTabIds(crew)).join() === before.join() || (await stripTabIds(crew)).join(), "no tab opens there");
});

/** Drops files from disk on the tab strip the way Finder does, as `file-pages.test.ts` does. */
async function dropOnStrip(files: string[]): Promise<void> {
  await crew.window.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.id = "e2e-drop-source";
    input.hidden = true;
    document.body.append(input);
  });
  await crew.window.setInputFiles("#e2e-drop-source", files);
  const box = await crew.window.locator("[data-tab-strip]").boundingBox();
  assert.ok(box, "the strip is on screen");
  await crew.window.evaluate(
    ({ x, y }) => {
      const input = document.getElementById("e2e-drop-source") as HTMLInputElement;
      const data = new DataTransfer();
      for (const file of Array.from(input.files ?? [])) data.items.add(file);
      input.remove();
      const target = document.elementFromPoint(x, y) ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }
    },
    { x: box.x + box.width - 40, y: box.y + box.height / 2 },
  );
}
