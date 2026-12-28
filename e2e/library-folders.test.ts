// The person's own order in the Library, against the real daemon: folders, files that are added, moved, let go of on a folder, deleted and
// brought back. With an older crewd as target/debug/crewd the same is acted out by the window (src/state/pretendLibrary.pretend.ts), beside files that are
// made up, so nothing here counts what else there is.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { addRemote, launchCrew, MOD, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;
const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const library = () => page("Library");
const button = (name: string | RegExp, within = library()) => within.getByRole("button", { name, exact: true });
const item = (name: string) => crew.window.getByRole("menuitem", { name, exact: true });
const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (words: string) => crew.window.keyboard.type(words);
const open = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();
const files = (within = library()) => within.locator("[data-files] [data-cover]").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")!.replace(/^Open /, "").replace(/, selected$/, "")));
const has = (name: string, within = library()) => waitFor(async () => (await files(within)).includes(name), { message: `${name} is there` });
const lacks = (name: string, within = library()) => waitFor(async () => !(await files(within)).includes(name), { message: `${name} is not there` });
const folder = (name: string, within = library()) => within.getByRole("list", { name: "Folders" }).getByRole("button", { name, exact: true });
const says = (name: string, words: string) => waitFor(async () => (await folder(name).innerText()).includes(words), { message: `${name} says ${words}` });
// Of the last notice: the one before may still be there.
const undo = () => crew.window.getByRole("button", { name: "Undo", exact: true }).first();

// The one of the header: an empty place offers it in its middle too.
const addButton = (within = library()) => button("Add", within).first();

async function add(names: string[], within = library()) {
  await within.getByLabel("Files to add").first().setInputFiles(names.map((name) => ({ name, mimeType: "", buffer: Buffer.from(`# ${name}\n\nWords of ${name}\n`) })));
}
async function newFolder(within = library()) {
  await addButton(within).click();
  await item("New folder").click();
  await within.getByRole("textbox", { name: "Name of the new folder" }).waitFor();
}
async function make(name: string, within = library()) {
  await newFolder(within);
  await type(name);
  await press("Enter");
  await folder(name, within).waitFor();
}
/** Lets go of files from outside on something, as the system does. */
async function letGo(on: ReturnType<typeof button>, names: string[]): Promise<string | null> {
  return on.evaluate((element, names) => {
    const data = new DataTransfer();
    for (const name of names) data.items.add(new File([`Dropped ${name}`], name));
    const { left, top, width, height } = element.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: left + width / 2, clientY: top + height / 2, dataTransfer: data };
    element.dispatchEvent(new DragEvent("dragenter", at));
    element.dispatchEvent(new DragEvent("dragover", at));
    const lit = element.getAttribute("data-drop");
    element.dispatchEvent(new DragEvent("drop", at));
    return lit;
  }, names);
}
/** Pulls a file with the mouse, and holds it over something. */
async function pullTo(from: ReturnType<typeof button>, to: ReturnType<typeof button>) {
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!];
  const { mouse } = crew.window;
  await mouse.move(a.x + 40, a.y + 40);
  await mouse.down();
  await mouse.move(a.x + 60, a.y + 30, { steps: 3 });
  await mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
}

async function shot(name: string) {
  const to = process.env.E2E_SHOTS;
  if (!to) return;
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  await crew.window.waitForTimeout(300);
  await crew.window.screenshot({ path: path.join(to, `library3-${name}.png`) });
}

describe("here", () => {
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    await open();
  });
  after(() => crew?.close());
  // Each starts in the Library: one that fails anywhere else does not take the next ones with it.
  afterEach(async (t) => {
    if ("passed" in t && t.passed) return;
    await crew.window.mouse.up();
    await crew.window.reload();
    await open();
    const back = crew.window.getByRole("button", { name: /^Back to / });
    for (let up = 0; up < 5; up++) {
      await library().or(back).first().waitFor();
      if (await library().isVisible()) break;
      await back.first().click();
    }
    // The one that made a folder had them all shown.
    await library().getByRole("list", { name: "Folders" }).getByRole("listitem").first().waitFor();
    const rest = button("See all");
    if (await rest.isVisible()) await rest.click();
  });

  test("files are added from this computer, and one whose name is taken gets a number", async () => {
    await add(["menu.md", "list.txt"]);
    await has("menu.md");
    await has("list.txt");
    await library().getByLabel("Files to add").first().setInputFiles({ name: "menu.md", mimeType: "", buffer: Buffer.from("Another menu") });
    await has("menu-2.md");
    // Each is there once: the one on its way gave way to it.
    await waitFor(async () => (await library().getByRole("progressbar").count()) === 0, { message: "none is on its way" });
    await button("Open menu.md").click();
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByText("Words of menu.md").waitFor();
    await open();
  });

  test("a folder is made where it will be, and says at once that its name is taken", async () => {
    await make("Quotes");
    await says("Quotes", "Empty");
    await newFolder();
    await type("QUOTES");
    await library().getByRole("alert").getByText("That name is taken").waitFor();
    await press("Escape");
    assert.equal(await library().getByRole("textbox", { name: "Name of the new folder" }).count(), 0);
  });

  test("a file goes into a folder by its menu, leaves the list, and is found with where it is", async () => {
    await button("Open menu.md").click({ button: "right" });
    await item("Move to…").click();
    await shot("move");
    await crew.window.getByRole("option", { name: "Quotes" }).click();
    await lacks("menu.md");
    await says("Quotes", "1 file");
    const search = library().getByRole("textbox", { name: "Search files" });
    await search.fill("menu.md");
    await library().getByRole("listitem").filter({ hasText: "menu.md" }).getByText("Quotes").waitFor();
    await search.press("Escape");
    await undo().click();
    await has("menu.md");
    await says("Quotes", "Empty");
  });

  test("several that are chosen move together, into a folder that is made then", async () => {
    await button("Open menu.md").click({ modifiers: [MOD] });
    await button("Open list.txt").click({ modifiers: [MOD] });
    await button(/^Open list\.txt/).click({ button: "right" });
    await crew.window.getByText("2 files", { exact: true }).waitFor();
    await item("Move to…").click();
    await type("Parties");
    await crew.window.getByRole("option", { name: "New folder “Parties”" }).click();
    await says("Parties", "2 files");
    await lacks("menu.md");
    await lacks("list.txt");
  });

  test("a folder has folders, with the way back to each, and is renamed in its page", async () => {
    await folder("Parties").click();
    const parties = page("Parties");
    await make("June", parties);
    await folder("June", parties).click();
    const june = page("June");
    await june.getByText("This folder is empty").waitFor();
    await add(["june.md"], june);
    await has("june.md", june);
    assert.deepEqual(await june.getByRole("button", { name: /^Back to/ }).allInnerTexts(), ["Library", "Parties"]);
    await shot("nested");
    await button("More", june).click();
    await item("Rename").click();
    await june.getByRole("textbox", { name: "Name of the folder" }).fill("Summer");
    await press("Enter");
    await has("june.md", page("Summer"));
    await press("Escape");
    await folder("Summer", parties).waitFor();
    await button("Back to Library", parties).click();
    await says("Parties", "3 files");
  });

  test("a folder's page is laid out as the Library is, and its title stays while it is typed over", async () => {
    const at = async (on: ReturnType<typeof button>) => (await on.boundingBox())!;
    const home = await at(addButton());
    await folder("Parties").click();
    const parties = page("Parties");
    assert.deepEqual(await at(addButton(parties)), home);
    const card = await at(folder("Summer", parties));
    await folder("Summer", parties).click();
    // One with no folders in it has the same way to make one, and no part for them.
    const summer = page("Summer");
    assert.deepEqual(await at(addButton(summer)), home);
    assert.equal(await summer.getByRole("heading", { name: "Folders" }).count(), 0);
    await make("Photos", summer);
    assert.deepEqual(await at(folder("Photos", summer)), card);
    await button("More", summer).click();
    await item("Rename").click();
    const name = summer.getByRole("textbox", { name: "Name of the folder" });
    const typed = await at(name);
    await name.fill("a/b");
    await summer.getByRole("alert").getByText("No / in a name").waitFor();
    assert.equal((await at(name)).y, typed.y);
    await name.press("Escape");
    await button("Back to Library", summer).click();
  });

  test("files are let go of on a folder, from outside and from the page, and a folder that is held over opens", async () => {
    assert.equal(await letGo(folder("Quotes"), ["dropped.txt"]), "into", "it lights");
    await says("Quotes", "1 file");
    await letGo(library().getByRole("heading", { name: "Library" }), ["loose.txt"]);
    await has("loose.txt");
    await library().evaluate((region) => (region.scrollTop = 0));
    await pullTo(button("Open loose.txt"), folder("Quotes"));
    await crew.window.mouse.up();
    await lacks("loose.txt");
    await says("Quotes", "2 files");
    await pullTo(button("Open menu-2.md"), folder("Quotes"));
    await page("Quotes").waitFor();
    await crew.window.mouse.move(700, 500, { steps: 4 });
    await crew.window.mouse.up();
    await has("menu-2.md", page("Quotes"));
    await button("Back to Library", page("Quotes")).click();
  });

  test("one is taken out of its folder, and deleted ones come back with the keys", async () => {
    await folder("Quotes").click();
    const quotes = page("Quotes");
    await button("Open dropped.txt", quotes).click({ button: "right" });
    await item("Take out of Quotes").click();
    await lacks("dropped.txt", quotes);
    await press("Escape");
    await has("dropped.txt");
    await button("Open dropped.txt").focus();
    await press("Delete");
    // The keys are on what loses nothing, a frame later: up to a second in a window that is not shown.
    const cancel = crew.window.getByRole("dialog", { name: "Delete “dropped.txt”" }).getByRole("button", { name: "Cancel" });
    await waitFor(() => cancel.evaluate((held) => held === document.activeElement), { message: "Cancel has the keys" });
    await shot("ask");
    await press("Enter");
    await crew.window.getByRole("dialog", { name: "Delete “dropped.txt”" }).waitFor({ state: "detached" });
    await has("dropped.txt");
    await button("Open dropped.txt").focus();
    await press("Delete");
    await crew.window.getByRole("dialog", { name: "Delete “dropped.txt”" }).getByRole("button", { name: "Delete", exact: true }).click();
    await lacks("dropped.txt");
    await crew.window.getByText("dropped.txt deleted").waitFor();
    await library().focus();
    await press(`${MOD}+z`);
    await has("dropped.txt");
  });

  test("a folder that goes leaves its files or takes them, and comes back with them", async () => {
    await folder("Parties").click({ button: "right" });
    await item("Delete").click();
    await shot("delete");
    await crew.window.getByRole("button", { name: "Keep the files" }).click();
    await has("menu.md");
    assert.equal(await folder("Parties").count(), 0);
    await undo().click();
    await says("Parties", "3 files");
    await lacks("menu.md");
    await folder("Parties").click({ button: "right" });
    await item("Delete").click();
    await crew.window.getByRole("button", { name: "Delete the files too" }).click();
    await folder("Parties").waitFor({ state: "detached" });
    await lacks("menu.md");
    await undo().click();
    await folder("Parties").click();
    await folder("Summer", page("Parties")).waitFor();
    await has("menu.md", page("Parties"));
    await button("Back to Library", page("Parties")).click();
  });

  test("one that is about to go is kept with one press, and is let go of again", async () => {
    // Those the person adds are kept: let go of, it has all its days.
    const card = library().getByRole("listitem").filter({ has: crew.window.getByRole("button", { name: "Open dropped.txt", exact: true }) });
    const isKept = (yes: boolean) => waitFor(async () => (await button("Open dropped.txt").getAttribute("aria-description")) === (yes ? "Kept forever" : null), { message: `kept: ${yes}` });
    await isKept(true);
    await button("Open dropped.txt").click({ button: "right" });
    await item("Don’t keep forever").click();
    await isKept(false);
    assert.equal(await button("Keep dropped.txt forever").count(), 0, "it is not near yet");
    // Twenty-eight days later.
    await crew.window.clock.setFixedTime(Date.now() + 28 * 86_400_000);
    // Said again when it is shown again.
    await library().getByRole("textbox", { name: "Search files" }).fill("zebra");
    await library().getByText("No files found").waitFor();
    await library().getByRole("textbox", { name: "Search files" }).fill("");
    await card.getByText(/^Deleted in 2 days/).waitFor();
    await shot("soon");
    await button("Keep dropped.txt forever").click();
    await isKept(true);
    assert.equal(await card.getByText(/^Deleted/).count(), 0);
    await undo().click();
    await card.getByText(/^Deleted in 2 days/).waitFor();
    await button("Keep dropped.txt forever").click();
    await isKept(true);
  });

  test("every folder has its menu, with its dots in the same place", async () => {
    const dots = async (name: string) => {
      const [card, more] = [(await folder(name).boundingBox())!, (await button(`More about ${name}`).boundingBox())!];
      return [more.x - card.x - card.width, more.y - card.y];
    };
    assert.deepEqual(await dots("Quotes"), await dots("From you"));
    await button("More about Quotes").click();
    await item("Open").waitFor();
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Open", "Rename", "Move to…", "Delete"]);
    await press("Escape");
    await button("More about From you").click();
    await item("Open").click();
    await button("Back to Library", page("From you")).click();
  });

  test("the person's folders are told from those that fill themselves", async () => {
    await library().getByRole("radio", { name: "Yours" }).click();
    assert.equal(await folder("From you").count(), 0);
    await folder("Quotes").waitFor();
    await library().getByRole("radio", { name: "By chat" }).click();
    await folder("From you").waitFor();
    assert.equal(await folder("Quotes").count(), 0);
    await library().getByRole("radiogroup", { name: "Whose" }).getByRole("radio", { name: "All" }).click();
  });

  test("a folder of this computer goes in with its files", async () => {
    const root = path.join(crew.root, "Trip");
    await mkdir(path.join(root, "Day one"), { recursive: true });
    await writeFile(path.join(root, "plan.txt"), "Plan");
    await writeFile(path.join(root, "Day one", "walk.txt"), "Walk");
    // A page can't make one that is let go of: the entry is what the browser would give of it.
    await library().evaluate((region) => {
      const file = (name: string) => ({ name, isDirectory: false, file: (done: (file: File) => void) => done(new File([name], name)) });
      const tree = (name: string, inside: object[]) => ({ name, isDirectory: true, createReader: () => ({ readEntries: (done: (all: object[]) => void) => done(inside.splice(0)) }) });
      const data = new DataTransfer();
      data.items.add(new File([], "Trip"));
      const item = { kind: "file", type: "", getAsFile: () => new File([], "Trip"), webkitGetAsEntry: () => tree("Trip", [file("plan.txt"), file(".hidden"), tree("Day one", [file("walk.txt")])]) };
      Object.defineProperty(data, "items", { value: [item] });
      const { left, top } = region.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, clientX: left + 60, clientY: top + 60, dataTransfer: data };
      region.dispatchEvent(new DragEvent("dragover", at));
      region.dispatchEvent(new DragEvent("drop", at));
    });
    await says("Trip", "2 files");
    await folder("Trip").click();
    await has("plan.txt", page("Trip"));
    await folder("Day one", page("Trip")).waitFor();
    await button("Back to Library", page("Trip")).click();
  });

  test("it is all there after a reload", async () => {
    await crew.window.reload();
    await says("Quotes", "2 files");
    await folder("Quotes").click();
    await has("menu-2.md", page("Quotes"));
    await button("Open menu-2.md", page("Quotes")).click();
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByText("Another menu").waitFor();
    await open();
    await button("Back to Library", page("Quotes")).click();
  });

  test("it fits where there is little room", async () => {
    await folder("Quotes").click();
    const quotes = page("Quotes");
    await quotes.evaluate((region) => ((region as HTMLElement).style.width = "360px"));
    const box = await quotes.evaluate((region) => [region.scrollWidth, region.clientWidth]);
    assert.equal(box[0], box[1]);
    await shot("narrow");
  });
});

describe("on another machine", { skip: !process.env.E2E_LIBRARY_CREWD ? "acted out, none of it leaves the window" : false }, () => {
  let remote: RemoteDaemon;
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    remote = await addRemote(crew, "devbox", { latencyMs: 60 });
    await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
    await open();
  });
  after(async () => {
    await remote?.stop();
    await crew?.close();
  });

  test("one that can't get there says why, and is tried again", async () => {
    await add(["first.md"]);
    await has("first.md");
    remote.link(false);
    await library().getByText("devbox is off").first().waitFor({ timeout: 20_000 });
    await add(["late.md"]);
    await button("Try again to add late.md").waitFor({ timeout: 30_000 });
    await library().getByRole("alert").getByText("devbox is off").waitFor();
    await shot("failed");
    remote.link(true);
    await library().getByText("devbox is off", { exact: true }).and(library().locator("p")).waitFor({ state: "detached", timeout: 30_000 });
    await button("Try again to add late.md").click();
    await has("late.md");
  });
});
