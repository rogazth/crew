// The command palette against the real daemon: it goes to a chat in any workspace, to a place and to a draft, finds what was said in a
// chat, renames the open one, lists what comes late, and gives the keys back where they were.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, remoteRequest, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ repos: ["app", "site"] });
});

after(async () => {
  await crew?.close();
});

const palette = () => crew.window.getByRole("dialog", { name: "Search" });
const field = () => palette().getByRole("combobox");
const option = (name: string) => palette().getByRole("option", { name, exact: true });
const titles = (group: string) => palette().getByRole("group", { name: group }).getByRole("option").evaluateAll((rows: HTMLElement[]) => rows.map((one) => one.title));
const lit = () => palette().getByRole("option", { selected: true }).getAttribute("title");
const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (text: string) => crew.window.keyboard.type(text);
const row = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const search = () => row("Search");
const stripIs = (name: string, said: string) =>
  waitFor(
    async () => {
      const tabs = crew.window.getByRole("tablist", { name, exact: true }).getByRole("tab");
      return (await tabs.evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "))) === said;
    },
    { message: `"${name}" is "${said}"` },
  );
const makeSession = (workspace: Workspace, name: string) =>
  crew.request<Session>("session_create", { workspaceId: workspace.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });

async function open() {
  await press(`${MOD}+k`);
  await field().waitFor();
}
const closed = () => palette().waitFor({ state: "detached" });

test("the keys go through every group and round, and come back to where they were", async () => {
  const [app, site] = crew.workspaces;
  for (const name of ["Alpha", "Beta"]) await makeSession(app!, name);
  await makeSession(site!, "Gamma");
  await row("Alpha").waitFor();

  await search().click();
  await field().waitFor();
  assert.deepEqual(await palette().getByRole("group").evaluateAll((all) => all.map((group) => group.ariaLabel)), ["New", "Go to", "Recent", "Workspaces", "Window"]);
  const first = await lit();
  assert.equal(first, "New tab");
  assert.deepEqual(await titles("New"), ["New tab", "New bot", "New browser tab", "New terminal", "New routine", "New service", "New workspace"]);
  assert.deepEqual((await titles("Recent")).toSorted(), ["Alpha", "Beta"]);
  assert.equal((await titles("Window"))[0], "Hide the sidebar");
  await press("Tab");
  assert.equal(await lit(), "Library");
  await press("Shift+Tab");
  await press("ArrowUp");
  assert.notEqual(await lit(), first);
  await press("ArrowDown");
  assert.equal(await lit(), first);
  // What can be made is beside each other: across with the arrows, down to the list, and back to the one it was on.
  await press("ArrowRight");
  await press("ArrowRight");
  await press("ArrowRight");
  assert.equal(await lit(), "New terminal");
  await press("ArrowDown");
  assert.equal(await lit(), "Library");
  await press("ArrowRight");
  assert.equal(await lit(), "Library");
  await press("ArrowUp");
  assert.equal(await lit(), "New terminal");

  // Escape empties it, and then closes it.
  await type("alp");
  await press("Escape");
  assert.equal(await field().inputValue(), "");
  await press("Escape");
  await closed();
  await waitFor(() => search().evaluate((button) => button === document.activeElement), { message: "the keys are back on Search" });
  await open();
  await type("x");
  await press(`${MOD}+k`);
  await closed();
});

test("it opens a chat, beside with the command key, and one of another workspace there", async () => {
  await open();
  await type("beta");
  await press(`${MOD}+Enter`);
  await stripIs("Right side tabs", "[Beta]");
  await stripIs("Tabs", "[New tab]");

  await open();
  await type("gam");
  await option("Gamma, site").click();
  await stripIs("Tabs", "[Gamma]");
  await row("Gamma").waitFor();
  await open();
  await type("app");
  await option("app").click();
  await row("Alpha").waitFor();
});

test("it opens a place, and a draft in it", async () => {
  await open();
  await type("new serv");
  await press("Enter");
  await crew.window.getByRole("region", { name: "New service", exact: true }).getByRole("button", { name: "Save", exact: true }).waitFor();
  await stripIs("Tabs", "[Services]");
  await open();
  await type("new");
  await option("New service").waitFor();
  // It is made over what one is doing.
  await option("New routine").click();
  const name = crew.window.getByRole("dialog", { name: "New routine", exact: true }).getByRole("textbox", { name: "Name" });
  await waitFor(() => name.evaluate((el) => el === document.activeElement), { message: "the keys are in its name" });
  await press("Escape");
  await stripIs("Tabs", "[Services]");
});

test("it finds what was said in a chat, also when Enter comes before the answer", async () => {
  const [app] = crew.workspaces;
  const said = await makeSession(app!, "Delta");
  await crew.request("turn_start", { sessionId: said.id, cwd: app!.path, text: "the walrus keeps the ledger" });
  await waitFor(async () => (await crew.request<unknown[]>("messages_search", { query: "walrus", sessionIds: [] })).length > 0, { message: "it is kept" });
  await open();
  await type("walr");
  const line = palette().getByRole("group", { name: "Messages" }).getByRole("option", { name: /^Delta, .*walrus/ });
  await line.waitFor();
  assert.equal(await line.locator("mark").first().textContent(), "walrus");
  await press(`${MOD}+a`);
  await type("ledger");
  await press("Enter");
  await stripIs("Tabs", "Services [Delta]");

  await open();
  await type("nothing like it");
  await palette().getByText("Nothing found").first().waitFor();
  await press(`${MOD}+w`);
  await closed();
});

test("it renames the open chat", async () => {
  await row("Alpha").click();
  await open();
  await type("rename");
  await press("Enter");
  const name = palette().getByRole("textbox", { name: "New name" });
  await name.waitFor();
  await type("Omega");
  await press("Enter");
  await closed();
  await row("Omega").waitFor();
});

test("it lists what a machine has that connects while it is open, with nothing typed and after a search that found nothing", async (t) => {
  const mine = await launchCrew({ repos: ["app"] });
  t.after(() => mine.close());
  const remote = await addRemote(mine, "devbox", { latencyMs: 20 });
  t.after(() => remote.stop());
  const { window } = mine;
  const list = window.getByRole("dialog", { name: "Search" });
  const shows = (name: string | RegExp) => list.getByRole("option", { name, exact: true }).waitFor({ timeout: 20_000 });

  for (const [name, query] of [["harbor", ""], ["lagoon", "lagoon"]] as const) {
    // Made while the window cannot hear of it, so not even what it keeps of the machine names it.
    remote.link(false);
    const path = await mine.makeRepo(name);
    const there = await remoteRequest<Workspace>(remote, "workspace_create", { name, path });
    await remoteRequest(remote, "session_create", { workspaceId: there.id, kind: "terminal", name: `Chat of ${name}`, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
    await mine.reload();
    await window.keyboard.press(`${MOD}+k`);
    const words = list.getByRole("combobox");
    await words.fill(query);
    if (query) await list.getByText("Nothing found").first().waitFor();
    else await shows("New workspace");
    const before = await list.getByRole("option", { selected: true }).evaluateAll((rows: HTMLElement[]) => rows.map((row) => row.title));

    remote.link(true);
    await shows(name);
    if (query) await shows(`Chat of ${name}, ${name}`);
    else assert.deepEqual(await list.getByRole("option", { selected: true }).evaluateAll((rows: HTMLElement[]) => rows.map((row) => row.title)), before);
    await window.keyboard.press("Escape");
    if (query) await window.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
  }
});
