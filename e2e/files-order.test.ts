// What the person does to files where they are, in the Files tree and against the real daemon: new folders, other names, moving, deleting with
// the way back, and what is let go of on it. The disk is looked at each time. It is acted out by
// the window (src/state/pretendFiles.pretend.ts), and the disk has to be as it was, unless crewd does it (E2E_LIBRARY_CREWD=1).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { editorIn, launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let repo: string;
const acted = !process.env.E2E_LIBRARY_CREWD;

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true });
const tree = () => page().getByRole("tree", { name: "Files" });
const row = (name: string) => tree().getByRole("treeitem", { name, exact: true });
const tab = (name: string) => crew.window.getByRole("tablist", { name: "Right side tabs", exact: true }).getByRole("tab", { name, exact: true });
const item = (name: string) => crew.window.getByRole("menuitem", { name, exact: true });
const press = (keys: string) => crew.window.keyboard.press(keys);
const names = async () => (await tree().getByRole("treeitem").allInnerTexts()).map((name) => name.trim());
const shows = (all: string[]) => waitFor(async () => (await names()).join() === all.join(), { message: `the tree has ${all.join()}` });
/** It is so on the disk, or was never touched. */
const onDisk = (name: string, there: boolean) => waitFor(async () => existsSync(path.join(repo, name)) === there, { message: `${name} is ${there ? "" : "not "}on the disk` });
const moved = async (from: string, to: string) => {
  await onDisk(from, acted);
  await onDisk(to, !acted);
};
const undo = () => crew.window.getByRole("button", { name: "Undo", exact: true });
const toFiles = async () => {
  await tab("Files").click();
  await tree().waitFor();
};

before(async () => {
  crew = await launchCrew({ repos: [{ name: "garden", files: { "src/plan.txt": "Plan\n", "src/more/deep.txt": "Deep\n", "list.txt": "List\n", "seeds.txt": "Seeds\n", "notes.md": "# Notes\n" } }] });
  crew.window.setDefaultTimeout(15_000);
  repo = path.join(crew.root, "repos/garden");
  await press(`${MOD}+p`);
  await shows(["src", "list.txt", "notes.md", "seeds.txt"]);
});
after(() => crew?.close());

test("a folder is made where it was asked for, and its name can't be another's", async () => {
  await row("src").click({ button: "right" });
  await item("New folder").click();
  const field = tree().getByRole("textbox", { name: "Name of the new folder" });
  await field.fill("more");
  await press("Enter");
  await tree().getByRole("alert").getByText("That name is taken").waitFor();
  await field.fill("beds");
  await press("Enter");
  await shows(["src", "beds", "more", "plan.txt", "list.txt", "notes.md", "seeds.txt"]);
  await onDisk("src/beds", true);
});

test("a file is renamed in its line, and its tab follows", async () => {
  await row("notes.md").click();
  await tab("notes.md").waitFor();
  await toFiles();
  await row("notes.md").click({ button: "right" });
  await item("Rename").click();
  await tree().getByRole("textbox", { name: "Name of notes.md" }).fill("diary.md");
  await press("Enter");
  await tab("diary.md").waitFor();
  assert.equal(await tab("notes.md").count(), 0);
  await moved("notes.md", "diary.md");
  await tab("diary.md").click();
  await page().getByRole("heading", { name: "Notes" }).waitFor();
  await toFiles();
});

test("several move to a folder by the menu, and go back with the keys", async () => {
  await row("list.txt").click({ modifiers: [MOD] });
  await row("seeds.txt").click({ modifiers: [MOD] });
  await row("seeds.txt").click({ button: "right" });
  await crew.window.getByText("2 files", { exact: true }).waitFor();
  await item("Move to…").click();
  const dialog = crew.window.getByRole("dialog", { name: "Move 2 files to" });
  await dialog.getByRole("option", { name: "src" }).click();
  await dialog.getByRole("option", { name: "beds" }).click();
  await dialog.getByRole("button", { name: "Move here" }).click();
  await shows(["src", "beds", "more", "plan.txt", "diary.md"]);
  await moved("list.txt", "src/beds/list.txt");
  await tree().focus();
  await press(`${MOD}+z`);
  await shows(["src", "beds", "more", "plan.txt", "diary.md", "list.txt", "seeds.txt"]);
  await onDisk("list.txt", true);
});

test("one with something unsaved is not moved", async () => {
  await row("list.txt").click();
  await editorIn(page()).click();
  await crew.window.keyboard.type("More ");
  await toFiles();
  await row("list.txt").click({ button: "right" });
  await item("Delete").click();
  await crew.window.getByText("Save list.txt first").waitFor();
  await row("list.txt").waitFor();
  await tab("list.txt").click();
  await press(`${MOD}+s`);
  await waitFor(async () => (await readFile(path.join(repo, "list.txt"), "utf8")).includes("More"), { message: "it is saved" });
  await toFiles();
});

test("pulled onto a folder it moves, and what comes from outside is copied, by another name when its own is taken", async () => {
  const [from, to] = [(await row("seeds.txt").boundingBox())!, (await row("beds").boundingBox())!];
  const { mouse } = crew.window;
  await mouse.move(from.x + 60, from.y + 14);
  await mouse.down();
  await mouse.move(from.x + 70, from.y + 4, { steps: 3 });
  await mouse.move(to.x + 80, to.y + 14, { steps: 6 });
  await mouse.up();
  await crew.window.getByText("seeds.txt moved to beds").waitFor();
  await moved("seeds.txt", "src/beds/seeds.txt");
  await undo().click();
  await row("seeds.txt").waitFor();
  await row("seeds.txt").evaluate((element) => {
    const data = new DataTransfer();
    data.items.add(new File(["From outside"], "seeds.txt"));
    const { left, top } = element.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: left + 40, clientY: top + 10, dataTransfer: data };
    element.dispatchEvent(new DragEvent("dragover", at));
    element.dispatchEvent(new DragEvent("drop", at));
  });
  await row("seeds-2.txt").waitFor();
  if (!acted) assert.equal(await readFile(path.join(repo, "seeds-2.txt"), "utf8"), "From outside");
  await row("seeds-2.txt").click();
  await editorIn(page()).getByText("From outside").waitFor();
  await toFiles();
});

test("a folder is deleted with what is in it, and comes back", async () => {
  await row("more").click({ button: "right" });
  await item("Delete").click();
  await row("more").waitFor({ state: "detached" });
  await onDisk("src/more", acted);
  await undo().click();
  await row("more").waitFor();
  // It is as open as it was: a slow pull over it may have opened it.
  if ((await row("more").getAttribute("aria-expanded")) === "false") await row("more").click();
  await row("deep.txt").waitFor();
  assert.deepEqual(await readdir(path.join(repo, "src/more")), ["deep.txt"]);
});

test("what crewd keeps from being moved says why", { skip: acted ? "nothing is asked of it" : false }, async () => {
  const failed = await crew.request("path_trash", { path: repo }).then(() => null, (failure: Error) => failure.message);
  assert.match(failed ?? "", /repository/);
});
