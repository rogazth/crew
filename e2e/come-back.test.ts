// A list that opened a page over itself is come back to exactly where it was, in the first frame that is painted and with the keys on what was
// opened: every place, a bot's Library and Settings. What is opened new starts at its top, and a tab that closed forgets.
// A tab is come back to as it was left, whichever way: how far down it was, where the caret was and what was chosen, and what had the keys.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import { agentAtWork, type Agent } from "./agents.ts";
import { address, html, inPage, loaded, openPage, panel, prepare, pressInPage, serveWeb, stripOf, tabNamed, type Side, type Web } from "./browser.ts";
import { listInRegistry, openConnectors, settings } from "./connectors.ts";
import { editorIn, editorLines, editorScrollerIn, launchCrew, messageField, MOD, waitFor, type Crew } from "./harness.ts";

const MANY = 48;
const names = (word: string) => Array.from({ length: MANY }, (_, at) => `${word} ${String(at + 1).padStart(2, "0")}`);

let crew: Crew;
let ada: Agent;
let web: Web;

before(async () => {
  const lines = names("Line");
  web = await serveWeb({ "/": html("Garden", `<input id="bed" value="tulips and roses">`) });
  crew = await prepare(await launchCrew({ repos: [{ name: "app", files: { "long.txt": [...lines, ...lines, ...lines].join("\n"), "guide.md": lines.map((line) => `## ${line}\n\nWhat it says.\n`).join("\n") } }, "other"] }));
  crew.window.setDefaultTimeout(15_000);
  const workspaceId = crew.workspaces[0]!.id;
  ada = await agentAtWork(crew, { name: "Ada", shown: false });
  const folder = path.join(crew.root, "papers");
  await mkdir(folder);
  const files = names("Paper").map((name) => path.join(folder, `${name}.zip`));
  await Promise.all(files.map((file) => writeFile(file, "x")));
  for (let at = 0; at < MANY; at += 8) {
    const sent = await ada.tool("send_message", { to: "user", text: "Here they are", files: files.slice(at, at + 8) });
    assert.ok(sent.ok, sent.text);
  }
  await crew.request("bot_rules_save", { id: ada.session.id, add: names("Remember to say"), edit: [], remove: [] });
  const schedule = JSON.stringify({ kind: "daily", hour: 9, minute: 0, days: [] });
  for (const name of names("Routine")) await crew.request("routine_upsert", { id: null, sessionId: ada.session.id, name, enabled: true, prompt: "x", schedule, nextRunAt: Date.now() + 86_400_000, createdBy: null });
  for (const name of names("Service")) await crew.request("process_create", { workspaceId, name, command: "true", cwd: "", env: {}, autoRestart: false });
  listInRegistry(crew.userData, names("Tool").map((title, at) => ({ name: `com.tool${at}/mcp`, title, description: "Does one thing", publisher: `tool${at}.com`, remoteUrl: `https://mcp.tool${at}.com/mcp` })));
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const region = (name: string) => crew.window.getByRole("region", { name, exact: true });
const button = (name: string, within: Locator) => within.getByRole("button", { name, exact: true });
const sidebar = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
const down = (list: Locator) => list.evaluate((page) => page.scrollTop);
const isDown = (list: Locator, wanted: number, message: string) => waitFor(async () => Math.abs((await down(list)) - wanted) < 1, { message: `${message}: ${wanted}` });

/** Puts what will be pressed in the middle of the screen, and says how far down that is. */
async function bring(row: Locator, list: Locator): Promise<number> {
  await row.evaluate((one) => one.scrollIntoView({ block: "center" }));
  await crew.window.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const at = await down(list);
  assert.ok(at > 8, `it is far down: ${at}`);
  return at;
}

/** How far down a page is in each frame from the first it is in. */
async function framesOf(name: string, act: () => Promise<unknown>): Promise<number[]> {
  await crew.window.evaluate((label) => {
    const seen = window as unknown as { downs: number[]; counting: boolean };
    seen.downs = [];
    seen.counting = true;
    const look = () => {
      if (!seen.counting) return;
      const page = document.querySelector(`[role=region][aria-label="${label}"]`);
      if (page) seen.downs.push(page.scrollTop);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, name);
  await act();
  await region(name).waitFor();
  await crew.window.waitForFunction(() => (window as unknown as { downs: number[] }).downs.length > 12);
  return crew.window.evaluate(() => {
    const seen = window as unknown as { downs: number[]; counting: boolean };
    seen.counting = false;
    return seen.downs;
  });
}

type Way = "button" | "Escape" | "Enter";

/** Opens one of a list and comes back. */
async function thereAndBack(name: string, row: Locator, way: Way, back: () => Locator) {
  const list = region(name);
  const at = await bring(row, list);
  await row.click();
  await list.waitFor({ state: "detached" });
  const opened = crew.window.locator("[role=region]:has(header button[aria-label^='Back to'])").last();
  assert.equal(await down(opened), 0, "what is opened starts at its top");
  const frames = await framesOf(name, async () => {
    if (way === "Escape") await crew.window.keyboard.press("Escape");
    else if (way === "button") await back().click();
    else await back().press("Enter");
  });
  assert.ok(frames.every((frame) => Math.abs(frame - at) < 1), `${name}, by ${way}: it was at ${at}, and was painted at ${[...new Set(frames)].join(", ")}`);
  await waitFor(() => row.evaluate((held) => held === document.activeElement), { message: `${name}, by ${way}: what was opened has the keys` });
}
const backTo = (name: string) => () => crew.window.getByRole("button", { name: `Back to ${name}`, exact: true });

for (const [place, one] of [["Routines", "Routine 30"], ["Services", "Service 30"]] as const)
  test(`${place} is come back to where it was, in every way`, async () => {
    await sidebar(place);
    await button(one, region(place)).waitFor();
    for (const way of ["button", "Escape", "Enter"] as const) await thereAndBack(place, button(one, region(place)), way, backTo(place));
  });

test("another tab and back leaves a place as it was, and closing its tab forgets it", async () => {
  await sidebar("Services");
  const at = await bring(button("Service 40", region("Services")), region("Services"));
  await sidebar("Routines");
  await region("Routines").waitFor();
  await sidebar("Services");
  await isDown(region("Services"), at, "it is where it was left");
  await crew.window.keyboard.press(`${MOD}+w`);
  await region("Services").waitFor({ state: "detached" });
  await sidebar("Services");
  await button("Service 01", region("Services")).waitFor();
  assert.equal(await down(region("Services")), 0);
});

test("the Library, with its pages of older ones, and a folder in it", async () => {
  await sidebar("Library");
  const file = (within: string) => button("Open Paper 12.zip", region(within));
  const last = region("Library").locator("[data-files] [data-cover]").last();
  await waitFor(async () => (await last.scrollIntoViewIfNeeded(), await file("Library").count()) > 0, { message: "the older ones came" });
  await thereAndBack("Library", file("Library"), "Escape", backTo("Library"));
  await button("Ada", region("Library")).click();
  await file("Ada").waitFor();
  await thereAndBack("Ada", file("Ada"), "button", backTo("Ada"));
});

test("a bot's Library, from its settings", async () => {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Ada/ }).click();
  await crew.window.getByRole("button", { name: "Profile", exact: true }).click();
  const dialog = crew.window.getByRole("dialog", { name: "Ada, settings" });
  await button("Library", dialog).click();
  await dialog.waitFor({ state: "detached" });
  await button("Open Paper 08.zip", region("Ada")).waitFor();
  await thereAndBack("Ada", button("Open Paper 08.zip", region("Ada")), "button", backTo("Ada"));
});

test("Connectors, with what they were narrowed to and what was looked for", async () => {
  await openConnectors(crew);
  const list = region("Connectors");
  const one = button("Tool 21", list);
  await list.getByRole("radio", { name: "Available" }).click();
  await list.getByRole("textbox", { name: "Search connectors" }).fill("tool");
  await one.waitFor();
  for (const way of ["button", "Escape"] as const) {
    await thereAndBack("Connectors", one, way, backTo("Connectors"));
    assert.equal(await list.getByRole("textbox", { name: "Search connectors" }).inputValue(), "tool");
    assert.ok(await list.getByRole("radio", { name: "Available" }).isChecked());
  }
  // Other words start from their top, and so do Settings opened again.
  await list.getByRole("textbox", { name: "Search connectors" }).fill("tool 1");
  await isDown(list, 0, "other words");
  await list.getByRole("textbox", { name: "Search connectors" }).fill("tool");
  await one.waitFor();
  await settings(crew).press("Escape");
});

/** What of a tab is looked at: a field of it, and what scrolls. */
type On = { side: Side; field: string; box?: string };
/** How it is: whether the field has the keys, its caret, or what is chosen, and how far down it is. */
type Seen = { keys: boolean; from: number | null; to: number | null; down: number };
type Looking = { look: () => Seen | null; seen: Seen[] };

/** Has the window look at a tab while it is the open one of its side. Another workspace may have one of that name, with other words in it. */
const watch = (name: string, { side, field, box }: On) =>
  crew.window.evaluate(
    ([at, field, box, name]) => {
      const words = document.querySelector<HTMLInputElement>(`${at} [role=tabpanel] :is(${field})`)?.value;
      (window as unknown as Looking).look = () => {
        const page = document.querySelector(`${at} [role=tabpanel]`)!;
        const element = page.querySelector<HTMLInputElement>(field);
        if (!element || element.value !== words || document.querySelector(`${at} [role=tab][aria-selected=true]`)?.getAttribute("title") !== name) return null;
        const { selectionStart: from = null, selectionEnd: to = null } = element;
        return { keys: element === document.activeElement, from, to, down: box ? Math.round(page.querySelector(box)!.scrollTop) : 0 };
      };
    },
    [side === "right" ? ".win-panel" : ".win-main", field, box ?? "", name] as const,
  );
const look = () => crew.window.evaluate(() => (window as unknown as Looking).look());

/** How it is in the first frames that are painted of it, once `act` brings it back. */
async function paintedBy(act: () => Promise<unknown>): Promise<Seen[]> {
  await crew.window.evaluate(() => {
    const here = window as unknown as Looking;
    here.seen = [];
    const { port1, port2 } = new MessageChannel();
    const next = () => requestAnimationFrame(() => port2.postMessage(0));
    // It comes right after the frame.
    port1.onmessage = () => {
      const now = here.look();
      if (now) here.seen.push(now);
      if (here.seen.length < 12) next();
    };
    next();
  });
  await act();
  await crew.window.waitForFunction(() => (window as unknown as Looking).seen.length >= 12);
  return crew.window.evaluate(() => (window as unknown as Looking).seen);
}

/** Goes from a tab and comes back to it, each way: in every frame that is painted it is as it was. */
async function asLeft(name: string, on: On) {
  await watch(name, on);
  const was = await look();
  assert.ok(was?.keys, `${name}: it has the keys`);
  const press = (keys: string) => () => crew.window.keyboard.press(keys);
  const beside = stripOf(crew, on.side).getByRole("tab", { selected: false }).first();
  const ways: Record<string, [go: () => Promise<void>, back: () => Promise<void>]> = {
    "its tab": [() => beside.click(), () => tabNamed(crew, name, on.side).click()],
    "Ctrl+Tab": [press("Control+Shift+Tab"), press("Control+Tab")],
    "another workspace": [press(`${MOD}+Alt+]`), press(`${MOD}+Alt+[`)],
  };
  for (const [way, [go, back]] of Object.entries(ways)) {
    await go();
    await waitFor(async () => (await look()) === null, { message: `${name}: gone, by ${way}` });
    const painted = await paintedBy(back);
    assert.deepEqual([...new Set(painted.map((one) => JSON.stringify(one)))], [JSON.stringify(was)], `${name}, by ${way}: as it was in every frame`);
  }
}

/** Opens a file by its name, and keeps it. */
async function openFile(name: string) {
  const palette = crew.window.getByRole("dialog", { name: "Search" });
  await crew.window.keyboard.press(`${MOD}+k`);
  const file = palette.getByRole("group", { name: "Files" }).getByRole("option").first();
  await waitFor(async () => {
    await palette.getByRole("combobox").fill("");
    await palette.getByRole("combobox").fill(name);
    return (await file.count()) > 0;
  }, { message: `${name} is known` });
  await file.click();
  await palette.waitFor({ state: "detached" });
  for (const side of ["middle", "right"] as const) {
    if ((await tabNamed(crew, name, side).count()) === 0) continue;
    await tabNamed(crew, name, side).dblclick();
    return side;
  }
  throw new Error(`${name} did not open`);
}

test("a message half written: its caret, what is chosen of it and how far down it is", async () => {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Ada/ }).click();
  const form = panel(crew, "middle").getByRole("form", { name: "Message" });
  const { keyboard } = crew.window;
  await messageField(panel(crew, "middle")).click();
  await editorIn(form).waitFor();
  for (const name of names("Word").slice(0, 30)) {
    await keyboard.insertText(name);
    await keyboard.press("Shift+Enter");
  }
  for (let at = 0; at < 12; at += 1) await keyboard.press("ArrowUp");
  for (let at = 0; at < 3; at += 1) await keyboard.press("Shift+ArrowRight");
  await editorScrollerIn(form).evaluate((box) => box.scrollTo(0, 200));
  await asLeft("Ada", { side: "middle", field: "[data-write]", box: ".write .cm-scroller" });
  await messageField(panel(crew, "middle")).fill("");
});

test("a file, to write in and to read", async () => {
  // There is another beside it to go to.
  await openFile("guide.md");
  const side = await openFile("long.txt");
  const { keyboard } = crew.window;
  await editorScrollerIn(panel(crew, side)).evaluate((box) => box.scrollTo(0, 900));
  await editorLines(panel(crew, side)).filter({ hasText: "Line 02" }).last().click();
  await keyboard.press("Home");
  await keyboard.press("Shift+ArrowRight");
  const caret = () => crew.window.evaluate(() => document.getSelection()!.toString());
  assert.equal(await caret(), "L");
  await asLeft("long.txt", { side, field: ".cm-content", box: ".cm-scroller" });
  assert.equal(await caret(), "L", "what was chosen");

  assert.equal(await openFile("guide.md"), side);
  const read = panel(crew, side).getByRole("document", { name: "guide.md" });
  await read.focus();
  await read.evaluate((box) => box.scrollTo(0, 700));
  await asLeft("guide.md", { side, field: "[role=document]", box: "[role=document]" });
  // Closed, it is left nowhere.
  await keyboard.press(`${MOD}+w`);
  await openFile("guide.md");
  await isDown(read, 0, "from its top");
});

test("what is being filled in, and what is looked for", async () => {
  await sidebar("Routines");
  await button("Routine 12", region("Routines")).click();
  const says = region("Routine 12").getByRole("textbox").filter({ hasText: /./ }).first();
  const { keyboard } = crew.window;
  await says.click();
  await keyboard.press("End");
  await keyboard.type(" and what it says");
  for (let at = 0; at < 5; at += 1) await keyboard.press("ArrowLeft");
  await asLeft("Routines", { side: "middle", field: "textarea" });

  await keyboard.press(`${MOD}+Shift+f`);
  const words = crew.window.getByRole("combobox", { name: "Search messages and files" });
  await words.fill("Line");
  await panel(crew, "middle").getByRole("option").nth(20).waitFor();
  await words.press("ArrowLeft");
  await panel(crew, "middle").getByRole("listbox", { name: "Found" }).evaluate((box) => box.scrollTo(0, 300));
  await asLeft("Search", { side: "middle", field: "[role=combobox]", box: "[role=listbox]" });
});

test("the arrows only pass by a tab, and the keys stay on the strip", async () => {
  const tab = tabNamed(crew, "Search", "middle");
  await tab.focus();
  await crew.window.keyboard.press("ArrowLeft");
  await waitFor(async () => (await tab.getAttribute("aria-selected")) === "false", { message: "it went to the one before" });
  await crew.window.keyboard.press("ArrowRight");
  await waitFor(async () => (await tab.getAttribute("aria-selected")) === "true", { message: "and back" });
  assert.ok(await tab.evaluate((one) => one === document.activeElement), "the keys are on the tab");
  // Gone to by its tab, they go where they were before that.
  await stripOf(crew, "middle").getByRole("tab", { selected: false }).first().click();
  await tab.click();
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Search messages and files"), { message: "the field has them again" });
});

test("a new tab has what was typed in it, and one that gave its place to another is forgotten: the next has the keys in its field", async () => {
  const { keyboard } = crew.window;
  const page = panel(crew, "middle");
  // The right side has a new tab of its own meanwhile.
  await crew.window.getByRole("complementary", { name: "Right side" }).getByRole("button", { name: "New tab", exact: true }).click();
  await tabNamed(crew, "New tab").waitFor();
  const finds = panel(crew, "right").getByRole("combobox", { name: "Search chats and places" });
  await finds.click();
  await finds.pressSequentially("nobody");
  await finds.press("ArrowLeft");
  await asLeft("New tab", { side: "right", field: "[role=combobox]" });
  assert.equal(await finds.inputValue(), "nobody");
  await finds.fill("");
  await keyboard.press(`${MOD}+n`);
  await messageField(page).waitFor();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await page.getByRole("group", { name: /^Terminal/ }).waitFor();
  // Its keys are the shell's.
  await stripOf(crew, "middle").getByRole("tab", { selected: true }).click({ button: "middle" });
  await page.getByRole("group", { name: /^Terminal/ }).waitFor({ state: "detached" });
  await keyboard.press(`${MOD}+n`);
  await waitFor(() => messageField(page).evaluate((field) => field === document.activeElement), { message: "one can write at once" });
});

test("a page of the browser and its address", async () => {
  await openPage(crew, web.origin);
  await loaded(crew, web.origin);
  await pressInPage(crew, web.origin, 60, 30);
  await inPage(crew, web.origin, "bed.focus(), bed.setSelectionRange(2, 5)");
  const inIt = () => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW");
  await waitFor(inIt, { message: "the page has the keys" });
  const strip = stripOf(crew, "right");
  const beside = strip.getByRole("tab", { selected: false }).first();
  const garden = tabNamed(crew, "Garden");
  await beside.click();
  await garden.click();
  await waitFor(inIt, { message: "it has them again" });
  assert.deepEqual(await inPage(crew, web.origin, "[bed.selectionStart, bed.selectionEnd, document.activeElement.id]"), [2, 5, "bed"]);

  await address(crew).click();
  await crew.window.keyboard.type("half an addr");
  for (let at = 0; at < 4; at += 1) await crew.window.keyboard.press("ArrowLeft");
  await asLeft("Garden", { side: "right", field: "[role=combobox]" });
  assert.equal(await address(crew).inputValue(), "half an addr");
});
