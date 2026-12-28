// A workspace's library against the real daemon, here and on another machine: every file that went through its chats, by date and by who,
// found, read in place and gone back to. E2E_REMOTE_CREWD runs the other machine on an older crewd, which does not say what is in a
// library: there the window acts one out, with files that are made up (src/state/pretendLibrary.pretend.ts).
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { WorkspaceLibrary } from "../src/lib/libraryContract.ts";
import type { Workspace } from "../src/lib/types.ts";
import { agentAtWork, type Agent } from "./agents.ts";
import { addRemote, launchCrew, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const library = () => page("Library");
const button = (name: string | RegExp, within = library()) => within.getByRole("button", { name, exact: true });
const press = (keys: string) => crew.window.keyboard.press(keys);
const open = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();
const covers = (within = library()) => within.locator("[data-files] [data-cover]").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")!.replace(/^Open /, "")));
const hasKeys = (name: string) => waitFor(() => button(name).evaluate((held) => held === document.activeElement), { message: `${name} has the keys` });
const shows = (names: string[], within = library()) => waitFor(async () => (await covers(within)).join() === names.join(), { message: `it shows ${names.join()}` });

const SQUARE = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="${fill}"/></svg>`;

async function shot(name: string) {
  const to = process.env.E2E_SHOTS;
  if (!to) return;
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(300);
    await crew.window.screenshot({ path: path.join(to, `library-${name}-${colorScheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

async function make(folder: string, files: Record<string, string>): Promise<string[]> {
  await mkdir(folder, { recursive: true });
  return Promise.all(
    Object.entries(files).map(async ([name, body]) => {
      const file = path.join(folder, name);
      await writeFile(file, body);
      return file;
    }),
  );
}

const sends = async (agent: Agent, files: string[]) => {
  const sent = await agent.tool("send_message", { to: "user", text: "Here they are", files });
  assert.ok(sent.ok, sent.text);
};

describe("here", () => {
  let ada: Agent;
  let bea: Agent;
  const folder = () => path.join(crew.root, "papers");

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    // The folders it is acted out with are not there, as for a person who made none (src/state/pretendLibrary.pretend.ts).
    await crew.window.evaluate(
      (key) =>
        new Promise<void>((done, fail) => {
          const asked = indexedDB.open("crew:pretend-library", 1);
          asked.onupgradeneeded = () => asked.result.createObjectStore("kept");
          asked.onerror = () => fail(asked.error!);
          asked.onsuccess = () => {
            const turn = asked.result.transaction("kept", "readwrite");
            turn.objectStore("kept").put({ folders: [], added: [], put: {}, gone: [] }, key);
            turn.oncomplete = () => {
              asked.result.close();
              done();
            };
          };
        }),
      `local ${crew.workspaces[0]!.id}`,
    );
    // The window may have read it before it was written.
    await crew.reload();
    crew.window.setDefaultTimeout(15_000);
  });
  after(() => crew?.close());

  test("with nothing in it there is one thing to do", async () => {
    await open();
    await library().getByText("Your files, and those your agents make, are kept here").waitFor();
    await button("Add").waitFor();
    assert.equal(await library().getByRole("heading", { name: "Folders" }).count(), 0, "with no folders there is no part for them");
    await shot("empty");
  });

  test("what bots make shows by itself, the newest first, with who made it", async () => {
    ada = await agentAtWork(crew, { name: "Ada", shown: false });
    bea = await agentAtWork(crew, { name: "Bea", shown: false });
    await sends(ada, await make(folder(), { "quote.md": "# Quote\n\nThe tap costs eighteen.\n" }));
    await shows(["quote.md"]);
    await sends(bea, await make(folder(), { "guests.csv": "Name,Coming\nMarta,yes\n" }));
    await shows(["guests.csv", "quote.md"]);
    await library().getByRole("listitem").filter({ hasText: "guests.csv" }).getByText("created by Bea").waitFor();
    // A file of the person's own, given with a message.
    const [drawing] = await make(folder(), { "sketch.svg": SQUARE("teal") });
    await crew.request("turn_start", { sessionId: ada.session.id, cwd: "", text: "Look", nonce: crypto.randomUUID(), files: [{ name: "sketch.svg", path: drawing }] });
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    const own = await library().locator("[data-files]").getByRole("listitem").filter({ hasText: "sketch.svg" }).innerText();
    assert.doesNotMatch(own, /you|created/i, "of the person's own it says nothing");
    // Each has its folder, the one of the last file first.
    const folders = library().getByRole("list", { name: "Folders" }).getByRole("listitem");
    assert.deepEqual((await folders.allInnerTexts()).map((text) => text.replace(/\s+/g, " ")), ["From you 1 file", "Bea 1 file", "Ada 1 file"]);
  });

  test("it is narrowed by name, by who, and by kind", async () => {
    const search = library().getByRole("textbox", { name: "Search files" });
    await search.fill("GUEST");
    await shows(["guests.csv"]);
    await search.fill("ada");
    await shows(["quote.md"]);
    await search.fill("zebra");
    await library().getByText("No files found").waitFor();
    await search.press("Escape");
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    await library().getByRole("radio", { name: "Pictures" }).click();
    await shows(["sketch.svg"]);
    await library().getByRole("radio", { name: "All" }).click();
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    assert.equal(await library().getByRole("radio", { name: "Other" }).count(), 0, "there is nothing of that kind");
  });

  test("the folder of a bot has what is from it, and the way to its chat", async () => {
    await button("Bea").click();
    const folder = page("Bea");
    await shows(["guests.csv"], folder);
    assert.equal(await folder.getByRole("listitem").getByText(/created by/i).count(), 0, "said once, at its head");
    await button("Go to chat", folder).click();
    await crew.window.getByRole("form", { name: "Message" }).waitFor();
    await open();
    await button("Back to Library", folder).click();
    await hasKeys("Bea");
    await press("Enter");
    await folder.waitFor();
    await press("Escape");
    await hasKeys("Bea");
  });

  test("from a bot's profile, its files are kept and deleted as in the Library", async () => {
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Bea", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    await shot("bot-profile");
    await crew.window.getByRole("dialog", { name: "Bea" }).getByRole("button", { name: "Library", exact: true }).click();
    const folder = page("Bea");
    const file = button("Open guests.csv", folder);
    // By its machine, and not only here.
    const isKept = async (yes: boolean) => {
      await waitFor(async () => (await file.getAttribute("aria-description")) === (yes ? "Kept forever" : null), { message: `kept: ${yes}` });
      const { id } = crew.workspaces[0]!;
      const { files } = await crew.request<WorkspaceLibrary>("library_workspace", { workspaceId: id, query: "guests" });
      assert.deepEqual(files.map((one) => [one.name, one.kept, one.expiresAt !== undefined]), [["guests.csv", yes, !yes]]);
    };
    await file.click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Keep forever" }).waitFor();
    await shot("bot-menu");
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Go to chat", "Open beside", "Copy path", "Download", "Move to…", "Keep forever", "Delete"]);
    await crew.window.getByRole("menuitem", { name: "Keep forever" }).click();
    await isKept(true);
    await shot("bot-kept");
    assert.equal(await folder.getByText(/created by/i).count(), 0);
    // One that is kept is asked about too.
    await file.press("Delete");
    const asks = crew.window.getByRole("dialog", { name: "Delete “guests.csv”" });
    await asks.waitFor();
    await shot("bot-ask");
    await press("Escape");
    await asks.waitFor({ state: "detached" });
    await file.click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Don’t keep forever" }).click();
    await isKept(false);
    await button("Back to Library", folder).click();
  });

  test("how they are laid out, and in what order, is kept", async () => {
    await button(/^Order/).click();
    await crew.window.getByRole("menuitemradio", { name: "Name" }).click();
    await shows(["guests.csv", "quote.md", "sketch.svg"]);
    await library().getByRole("radio", { name: "List" }).click();
    await crew.window.reload();
    await shows(["guests.csv", "quote.md", "sketch.svg"]);
    assert.equal(await library().getByRole("radio", { name: "List" }).getAttribute("aria-checked"), "true");
    await library().getByRole("radio", { name: "Grid" }).click();
    await button("Order: Name").click();
    await crew.window.getByRole("menuitemradio", { name: "Last first" }).click();
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
  });

  test("the arrows go through them, and what is written opens in a tab of its own", async () => {
    await library().getByRole("textbox", { name: "Search files" }).press("ArrowDown");
    await hasKeys("Open sketch.svg");
    await press("ArrowRight");
    await press("ArrowRight");
    await hasKeys("Open quote.md");
    await press("Enter");
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByText("The tap costs eighteen.").waitFor();
    await crew.window.getByRole("tab", { name: "quote.md" }).waitFor();
    // Its tab says it is in the Library, not where that is kept on disk.
    const tab = crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
    const way = tab.getByRole("navigation", { name: "Where it is" });
    assert.equal((await way.innerText()).replace(/\s+/g, " "), "Library / quote.md");
    await shot("tab");
    const chooses = async (name: string) => {
      await tab.getByRole("button", { name: "More", exact: true }).click();
      await crew.window.getByRole("menuitem", { name, exact: true }).click();
    };
    await chooses("Keep forever");
    await crew.window.getByText("quote.md kept forever").waitFor();
    await chooses("Don’t keep forever");
    await crew.window.getByText("quote.md will be deleted in 30 days").waitFor();
    await tab.getByRole("button", { name: "More", exact: true }).click();
    await crew.window.getByRole("menuitem", { name: "Go to chat" }).click();
    await crew.window.getByRole("form", { name: "Message" }).waitFor();
    await tab.getByRole("button", { name: /quote\.md/ }).first().waitFor();
    await crew.window.getByRole("tab", { name: "quote.md" }).click();
    await way.getByRole("button", { name: "Library" }).click();
    await button("Open quote.md").waitFor();
    await button("Open quote.md").click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Open beside" }).waitFor();
    await shot("menu");
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Go to chat", "Open beside", "Copy path", "Download", "Move to…", "Keep forever", "Delete"]);
    await crew.window.getByRole("menuitem", { name: "Open beside" }).click();
    await crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true }).getByText("The tap costs eighteen.").waitFor();
    await shot("beside");
    await button("Open quote.md").click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Go to chat" }).click();
    await crew.window.getByRole("form", { name: "Message" }).waitFor();
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByRole("button", { name: /quote\.md/ }).first().waitFor();
    await open();
  });

  test("what has no tab of its own has a page, with the way to it and what is done to it", async () => {
    await sends(ada, await make(folder(), { "receipts.zip": "PK" }));
    await button("Open receipts.zip").click();
    const file = page("receipts.zip");
    const items = () => crew.window.getByRole("menuitem").allInnerTexts();
    const chooses = async (name: string) => {
      await button("More", file).click();
      await crew.window.getByRole("menuitem", { name }).click();
    };
    await file.getByText("This file can’t be shown here").waitFor();
    await button("Back to Library", file).waitFor();
    await button("Back to Ada", file).waitFor();
    await file.getByText(/^Created by Ada, today at /).waitFor();
    await button("More", file).click();
    await crew.window.getByRole("menu").waitFor();
    assert.deepEqual(await items(), ["Go to chat", "Copy path", "Download", "Move to…", "Keep forever", "Delete"]);
    await press("Escape");

    await chooses("Download");
    await crew.window.getByText("receipts.zip is in Downloads").waitFor();
    const downloads = await crew.app.evaluate(({ app }) => app.getPath("downloads"));
    assert.equal(await readFile(path.join(downloads, "receipts.zip"), "utf8"), "PK");

    // Moved, it is still the page, with the way to where it went.
    await chooses("Move to…");
    await crew.window.keyboard.type("Keep");
    await press("Enter");
    await button("Back to Keep", file).waitFor();
    await button("More", file).click();
    assert.equal(await crew.window.getByRole("menuitem", { name: "Kept while in a folder" }).getAttribute("aria-disabled"), "true");
    await press("Escape");
    await chooses("Take out of Keep");
    await button("Back to Ada", file).waitFor();
    // Kept, it says so, and not for good.
    await chooses("Keep forever");
    await file.getByText(/, kept forever$/).waitFor();
    await chooses("Don’t keep forever");
    await file.getByText(/, kept forever$/).waitFor({ state: "detached" });
    await press("Escape");
    await hasKeys("Open receipts.zip");

    // Not deleted unless it is said again.
    await button("Open receipts.zip").click();
    await chooses("Delete");
    const asks = crew.window.getByRole("dialog", { name: "Delete “receipts.zip”" });
    await asks.getByRole("button", { name: "Cancel" }).click();
    await asks.waitFor({ state: "detached" });
    await file.getByText("This file can’t be shown here").waitFor();
    // Deleted, it goes back to where it was opened from.
    await chooses("Delete");
    await asks.getByRole("button", { name: "Delete" }).click();
    await button("Open receipts.zip").waitFor({ state: "detached" });
  });

  test("every folder has its menu, with what there is to do with it", async () => {
    const card = (name: string) => library().getByRole("button", { name, exact: true });
    await card("Ada").click({ button: "right" });
    await crew.window.getByRole("menu").waitFor();
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Open", "Go to chat"]);
    await press("Escape");
    await button("More about From you").click();
    await crew.window.getByRole("menu").waitFor();
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Open", "Add files"]);
    await press("Escape");
    await button("More about Bea").click();
    await crew.window.getByRole("menuitem", { name: "Go to chat" }).click();
    await crew.window.getByRole("form", { name: "Message" }).waitFor();
    await open();
  });

  test("a picture opens in the viewer, which goes through those shown", async () => {
    await sends(ada, await make(folder(), { "plan.svg": SQUARE("navy") }));
    await open();
    await button("Open plan.svg").click();
    const viewer = (name: string) => crew.window.getByRole("dialog", { name, exact: true });
    await viewer("plan.svg").waitFor();
    await press("ArrowRight");
    await viewer("sketch.svg").waitFor();
    await press("Escape");
    await viewer("sketch.svg").waitFor({ state: "detached" });
    // The keys are back on what was pressed.
    await hasKeys("Open plan.svg");
  });

  test("one that is gone from the disk is dimmed, and says so", async () => {
    const { files } = await crew.request<WorkspaceLibrary>("library_workspace", { workspaceId: crew.workspaces[0]!.id });
    await rm(files.find((one) => one.name === "guests.csv")!.path);
    await crew.window.getByRole("tab", { name: "Ada" }).click();
    await open();
    await button("Open guests.csv, no longer there").click();
    await page("guests.csv").getByText("This file is no longer there").waitFor();
    await button("Back to Library", page("guests.csv")).click();
  });

  test("the older ones come as the end is reached", async () => {
    const many = Object.fromEntries(Array.from({ length: 120 }, (_, at) => [`note-${at}.txt`, `Note ${at}\n`]));
    const files = await make(path.join(folder(), "many"), many);
    // A message takes ten.
    for (let at = 0; at < files.length; at += 10) await sends(bea, files.slice(at, at + 10));
    await waitFor(async () => (await covers()).length >= 90, { message: "a page of them" });
    await waitFor(
      async () => {
        await library().evaluate((region) => (region.scrollTop = region.scrollHeight));
        return (await covers()).includes("quote.md");
      },
      { message: "the first one is there" },
    );
    assert.equal(new Set(await covers()).size, (await covers()).length, "none twice");
  });

  test("the folder of a chat that is gone has no menu, for opening it is all there is", async () => {
    const cal = await agentAtWork(crew, { name: "Cal", shown: false });
    await sends(cal, await make(folder(), { "left.md": "# Left\n" }));
    await open();
    await button("More about Cal").waitFor({ state: "attached" });
    await crew.request("session_delete", { id: cal.session.id });
    await button("More about Cal").waitFor({ state: "detached" });
    await button("Cal").click({ button: "right" });
    await crew.window.waitForTimeout(300);
    assert.equal(await crew.window.getByRole("menu").count(), 0);
    await button("More about Bea").waitFor({ state: "attached" });
  });

  test("it fits where there is little room", async () => {
    await library().evaluate((region) => ((region as HTMLElement).style.width = "360px"));
    const box = await library().evaluate((region) => [region.scrollWidth, region.clientWidth]);
    assert.equal(box[0], box[1]);
    await library().evaluate((region) => ((region as HTMLElement).style.width = ""));
  });
});

describe("on another machine", () => {
  let remote: RemoteDaemon;
  let workspace: Workspace;
  const told = !process.env.E2E_REMOTE_CREWD;
  const request = <T>(method: string, params?: object) => remoteRequest<T>(remote, method, method === "turn_start" ? { ...params, cwd: workspace.path } : params);

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    remote = await addRemote(crew, "devbox", { latencyMs: 60 });
    workspace = await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  });
  after(async () => {
    await remote?.stop();
    await crew?.close();
  });

  test("its files are asked of it, or acted out", async () => {
    const agent = await agentAtWork(crew, { name: "Ada", shown: true, on: { machine: "devbox", workspaceId: workspace.id, request } });
    await open();
    if (!told) {
      await button("Open Weekend in Lisbon.md").click();
      await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByText("Lunch at the river, table for four").waitFor();
      await open();
      await button("Nora").click();
      await waitFor(async () => (await covers(page("Nora"))).includes("Set table.svg"), { message: "folders too" });
      await press("Escape");
      await library().getByRole("radio", { name: "Pictures" }).click();
      await waitFor(async () => (await covers()).every((name) => name.endsWith(".svg")), { message: "only pictures" });
      return;
    }
    await sends(agent, await make(path.join(crew.root, "remote-papers"), { "prices.csv": "Piece,Price\nCup,18\n" }));
    await shows(["prices.csv"]);
    await button("Open prices.csv").click();
    const table = crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
    await table.getByRole("group", { name: "prices.csv", exact: true }).click({ position: { x: 90, y: 50 } });
    await press(`${process.platform === "darwin" ? "Meta" : "Control"}+Home`);
    await press("ArrowDown");
    const cell = table.getByRole("textbox", { name: "Cell A2", exact: true });
    await waitFor(async () => (await cell.count()) === 1 && (await cell.inputValue()) === "Cup", { message: "it says what is in it" });
    await open();
    // It comes whole to this computer.
    await button("Open prices.csv").click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Download" }).click();
    await crew.window.getByText("prices.csv is in Downloads").waitFor();
    const downloads = await crew.app.evaluate(({ app }) => app.getPath("downloads"));
    assert.equal(await readFile(path.join(downloads, "prices.csv"), "utf8"), "Piece,Price\nCup,18\n");
    remote.link(false);
    await library().getByText("devbox is off").waitFor({ timeout: 20_000 });
    await button("Open prices.csv").waitFor();
    remote.link(true);
    await library().getByText("devbox is off").waitFor({ state: "detached", timeout: 30_000 });
  });
});
