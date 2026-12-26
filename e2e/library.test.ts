// A workspace's library against the real daemon, here and on another machine: every file that went through its chats, by date and by who,
// found, read in place and gone back to. E2E_REMOTE_CREWD runs the other machine on an older crewd, which does not say what is in a
// library: there what is shown is made up, and says so.
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { WorkspaceLibrary } from "../src/lib/protocol.ts";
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
const covers = () => library().locator("[data-cover]").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")!.replace(/^Open /, "")));
const hasKeys = (name: string) => waitFor(() => button(name).evaluate((held) => held === document.activeElement), { message: `${name} has the keys` });
const shows = (names: string[]) => waitFor(async () => (await covers()).join() === names.join(), { message: `it shows ${names.join()}` });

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
  });
  after(() => crew?.close());

  test("with nothing in it there is one thing to do", async () => {
    await open();
    await library().getByText("What your agents make is kept here").waitFor();
    await button("New session").waitFor();
  });

  test("what bots make shows by itself, the newest first, with who made it", async () => {
    ada = await agentAtWork(crew, { name: "Ada", shown: false });
    bea = await agentAtWork(crew, { name: "Bea", shown: false });
    await sends(ada, await make(folder(), { "quote.md": "# Quote\n\nThe tap costs eighteen.\n" }));
    await shows(["quote.md"]);
    await sends(bea, await make(folder(), { "guests.csv": "Name,Coming\nMarta,yes\n" }));
    await shows(["guests.csv", "quote.md"]);
    await library().getByRole("listitem").filter({ hasText: "guests.csv" }).getByText("Bea").waitFor();
    // A file of the person's own, given with a message.
    const [drawing] = await make(folder(), { "sketch.svg": SQUARE("teal") });
    await crew.request("turn_start", { sessionId: ada.session.id, cwd: "", text: "Look", nonce: crypto.randomUUID(), files: [{ name: "sketch.svg", path: drawing }] });
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    await library().getByRole("listitem").filter({ hasText: "sketch.svg" }).getByText("From you").waitFor();
    await library().getByRole("region", { name: "Today" }).waitFor();
  });

  test("it is narrowed by name, by who, and by kind", async () => {
    const search = library().getByRole("textbox", { name: "Search files" });
    await search.fill("GUEST");
    await shows(["guests.csv"]);
    await search.fill("ada");
    await shows(["quote.md"]);
    await search.fill("zebra");
    await library().getByText("Nothing found").waitFor();
    await search.press("Escape");
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    await button("From anyone").click();
    await crew.window.getByRole("menuitemradio", { name: "Bea" }).click();
    await shows(["guests.csv"]);
    await button("From Bea").click();
    await crew.window.getByRole("menuitemradio", { name: "Anyone" }).click();
    await library().getByRole("radio", { name: "Pictures" }).click();
    await shows(["sketch.svg"]);
    await library().getByRole("radio", { name: "All" }).click();
    await shows(["sketch.svg", "guests.csv", "quote.md"]);
    assert.equal(await library().getByRole("radio", { name: "Other" }).count(), 0, "there is nothing of that kind");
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
    assert.deepEqual(await crew.window.getByRole("menuitem").allInnerTexts(), ["Go to chat", "Open beside", "Copy path"]);
    await crew.window.getByRole("menuitem", { name: "Open beside" }).click();
    await crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true }).getByText("The tap costs eighteen.").waitFor();
    await shot("beside");
    await button("Open quote.md").click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Go to chat" }).click();
    await crew.window.getByRole("form", { name: "Message" }).waitFor();
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByRole("button", { name: /quote\.md/ }).first().waitFor();
    await open();
  });

  test("what has no tab of its own has a page, with the way to its chat", async () => {
    await sends(ada, await make(folder(), { "receipts.zip": "PK" }));
    await button("Open receipts.zip").click();
    const file = page("receipts.zip");
    await file.getByText("This file can’t be shown here").waitFor();
    await file.getByText(/^From Ada, today at /).waitFor();
    await file.getByRole("button", { name: "Copy path" }).waitFor();
    await file.getByRole("button", { name: "Go to chat" }).waitFor();
    await press("Escape");
    await hasKeys("Open receipts.zip");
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

  test("its files are asked of it, or what is shown is made up and says so", async () => {
    const agent = await agentAtWork(crew, { name: "Ada", shown: true, on: { machine: "devbox", workspaceId: workspace.id, request } });
    await open();
    if (!told) {
      await library().getByText("Preview", { exact: true }).waitFor();
      await button("Open Weekend in Lisbon.md").click();
      const sample = page("Weekend in Lisbon.md");
      await sample.getByText("Lunch at the river, table for four").waitFor();
      await sample.getByText("Preview", { exact: true }).waitFor();
      assert.equal(await sample.getByText(/^From /).count(), 0, "nobody is said to have made it");
      assert.equal(await sample.getByRole("button", { name: "Go to chat" }).count(), 0);
      await press("Escape");
      await library().getByRole("radio", { name: "Pictures" }).click();
      await waitFor(async () => (await covers()).every((name) => name.endsWith(".svg")), { message: "only pictures" });
      return;
    }
    await sends(agent, await make(path.join(crew.root, "remote-papers"), { "prices.csv": "Piece,Price\nCup,18\n" }));
    await shows(["prices.csv"]);
    assert.equal(await library().getByText("Preview", { exact: true }).count(), 0);
    await button("Open prices.csv").click();
    await crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByRole("cell", { name: "Cup" }).waitFor();
    await open();
    remote.link(false);
    await library().getByText("devbox is off").waitFor({ timeout: 20_000 });
    await button("Open prices.csv").waitFor();
    remote.link(true);
    await library().getByText("devbox is off").waitFor({ state: "detached", timeout: 30_000 });
  });
});
