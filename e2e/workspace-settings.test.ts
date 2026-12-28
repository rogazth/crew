// The settings of a workspace, in a dialog over the window: what it is called and looks like, what agents know of it, the accounts it uses, its
// rules and its machines, each written in crewd as it is changed. What is typed and not saved is asked about on every way out. With
// E2E_REMOTE_CREWD the other machine runs an older crewd; with E2E_SHOTS=<dir> it leaves pictures there.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, afterEach, before, describe, test } from "node:test";
import { promisify } from "node:util";
import type { CentralStatus, Connector, VaultMinted, WorkspaceIcon, WorkspaceProfile } from "../src/lib/protocol.ts";
import type { Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, nodeOf, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;

const page = () => crew.window.getByRole("dialog", { name: "Workspace settings", exact: true });
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const rows = (list: string) => page().getByRole("list", { name: list }).getByRole("listitem");
const press = (key: string) => crew.window.keyboard.press(key);
const question = (name: string) => crew.window.getByRole("dialog", { name }).or(crew.window.getByRole("alertdialog", { name }));
const gone = () => page().waitFor({ state: "detached" });
const card = () => crew.window.getByRole("dialog", { name: "Add", exact: true });
/** A folder or a repository: one of the two cards while there are none, or else from the button that adds. */
async function add(what: string) {
  if (await button(what).count()) return button(what).click();
  await button("Add").click();
  await card().getByRole("option", { name: what }).click();
}
/** Taken out of a list of this workspace's, once it is asked. */
async function takeOut(what: string, from: string) {
  await button(`Remove ${what}`).click();
  await question(from).getByRole("button", { name: "Remove" }).click();
}

async function open(section?: string) {
  if (!(await page().count())) await sidebar().getByRole("button", { name: "Workspace settings" }).click();
  await page().waitFor();
  if (section) await goTo(section);
}
async function goTo(section: string) {
  await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: section, exact: true }).click();
  await page().getByRole("region", { name: section, exact: true }).waitFor();
}
async function shot(name: string) {
  if (!SHOTS) return;
  // One that is out of sight is not painted.
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(300);
    await crew.window.screenshot({ path: path.join(SHOTS, `ws-${name}-${colorScheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

describe("on one machine", () => {
  let id: string;
  const kept = async () => (await crew.request<Workspace[]>("workspace_list")).find((one) => one.id === id);
  const profile = () => crew.request<WorkspaceProfile>("workspace_profile_get", { id });

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    ({ id } = await crew.request<Workspace>("workspace_create_new", { name: "Trip", repos: [] }));
    await crew.request("active_workspace_set", { id });
    await crew.reload();
  });
  after(async () => {
    await crew?.close();
  });
  // One that failed leaves nothing open over the next.
  afterEach(async () => {
    for (let at = 0; at < 4 && (await crew.window.locator("[aria-modal][data-open]").count()); at++) {
      const discard = crew.window.getByRole("button", { name: "Discard" });
      await ((await discard.count()) ? discard.click() : press("Escape"));
      await crew.window.waitForTimeout(200);
    }
    await gone();
  });

  test("come in by their button, leave by Close, Escape and the keys that close, and give the window back", async () => {
    const tab = crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab");
    const tabs = await tab.count();
    await open();
    await page().getByRole("heading", { name: "Trip" }).waitFor();
    await button("Close").click();
    await gone();
    for (const key of ["Escape", `${MOD}+w`]) {
      await open();
      await press(key);
      await gone();
    }
    assert.equal(await tab.count(), tabs, "what was under it is as it was");
    await waitFor(() => sidebar().getByRole("button", { name: "Workspace settings" }).evaluate((el) => el === document.activeElement), { message: "the keys are back where they were" });
  });

  test("it is as high in every section, and fits the smallest window", async () => {
    const box = async () => (await page().boundingBox())!;
    const size = (width: number, height: number) => crew.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.setContentSize(...to), [width, height] as [number, number]);
    const [width, height] = await crew.window.evaluate(() => [innerWidth, innerHeight] as const);
    await open();
    // Once it is all there.
    await waitFor(async () => (await box()).width === 860, { message: "it has come" });
    const first = await box();
    for (const section of ["Context", "Connectors", "Rules", "Machines", "General"]) {
      await goTo(section);
      assert.deepEqual(await box(), first, section);
    }
    await size(800, 520);
    await waitFor(async () => (await box()).width < 800 && (await box()).height < 520, { message: "it fits" });
    for (const section of ["Machines", "General"]) await goTo(section);
    await size(width, height);
    await press("Escape");
    await gone();
  });

  test("a name, and what agents should know, each saved in its place and asked about on the way out", async () => {
    const goes = (section: string) => crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: section }).click();
    await open();
    const name = page().getByRole("textbox", { name: "Name" });
    const words = page().getByRole("textbox", { name: "Description" });
    assert.equal(await words.count(), 0, "it is said in Context alone");
    assert.ok(await button("Save").isDisabled(), "nothing to save yet");
    await name.fill("");
    assert.ok(await button("Save").isDisabled(), "it needs a name");
    await name.fill("Lisbon");
    await name.press("Enter");
    await page().getByRole("heading", { name: "Lisbon" }).waitFor();
    await waitFor(() => button("Save").isDisabled(), { message: "it is saved" });
    assert.equal((await kept())!.name, "Lisbon");
    // Going on to where one was going, once it is let go of.
    await name.fill("Porto");
    await goes("Context");
    await question("Discard changes?").getByRole("button", { name: "Discard" }).click();
    await page().getByRole("region", { name: "Context", exact: true }).waitFor();
    assert.equal((await kept())!.name, "Lisbon");

    await words.fill("Everything for May");
    for (const leave of [() => press("Escape"), () => press(`${MOD}+w`), () => goes("Rules")]) {
      await leave();
      await question("Discard changes?").getByRole("button", { name: "Keep editing" }).click();
      assert.equal(await words.inputValue(), "Everything for May");
    }
    // It is still there after looking for a repository, and is asked about from in there.
    await button("Add a repository").click();
    await page().getByRole("region", { name: "Add repository" }).waitFor();
    await press("Escape");
    assert.equal(await words.inputValue(), "Everything for May");
    await button("Add a repository").click();
    await page().getByRole("region", { name: "Add repository" }).waitFor();
    await goes("Rules");
    await question("Discard changes?").getByRole("button", { name: "Keep editing" }).click();
    await words.press(`${MOD}+Enter`);
    await waitFor(() => button("Save").isDisabled(), { message: "it is saved" });
    assert.equal((await profile()).description, "Everything for May");
  });

  test("a picture: one its name draws, and its initials again", async () => {
    await open("General");
    const image = async () => (await crew.request<WorkspaceIcon>("workspace_icon_get", { id })).image;
    const pictures = page().getByRole("radiogroup", { name: "Picture" });
    assert.equal(await pictures.getByRole("radio", { name: "Initials" }).getAttribute("aria-checked"), "true");
    await pictures.getByRole("radio", { name: "Picture 2" }).click();
    await waitFor(async () => (await image())?.startsWith("data:image/png"), { message: "it is kept" });
    await waitFor(async () => (await pictures.getByRole("radio", { name: "Picture 2" }).getAttribute("aria-checked")) === "true", { message: "and the one that is marked" });
    await pictures.getByRole("radio", { name: "Initials" }).click();
    await waitFor(async () => (await image()) === null, { message: "it has none" });
  });

  test("folders: one of the person's, a repository of theirs, and out again, with its files where they were", async () => {
    const [notes, shop] = [await crew.makeRepo("notes"), await crew.makeRepo("shop")];
    await crew.app.evaluate(({ dialog: system }, dir) => {
      system.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof system.showOpenDialog;
    }, notes);
    const gh = path.join(crew.home, ".local/bin/gh");
    await mkdir(path.dirname(gh), { recursive: true });
    await writeFile(gh, `#!/bin/sh\ncase "$*" in\n"auth status "*) echo "Logged in to github.com account ana" ;;\n"repo list ana "*) echo '${JSON.stringify([{ nameWithOwner: "ana/shop", description: "", isPrivate: false, pushedAt: "2026-12-01T10:00:00Z", url: `file://${shop}` }])}' ;;\n"api "*) ;;\n*) echo '[]' ;;\nesac\n`);
    await chmod(gh, 0o755);

    await open("Context");
    await button("Add a repository").waitFor();
    assert.equal(await button("Add").count(), 0, "the two cards are the way to add");
    await add("Link a folder");
    await rows("Folders and repositories").filter({ hasText: "notes" }).waitFor();
    await add("Link a folder");
    await page().getByRole("alert").waitFor();
    assert.equal(await rows("Folders and repositories").count(), 1, "once is enough");

    await add("Add a repository");
    const option = page().getByRole("option", { name: /^shop/ });
    await option.click();
    await waitFor(async () => (await option.getAttribute("aria-selected")) === "true", { message: "it is in" });
    await press("Escape");
    await rows("Folders and repositories").filter({ hasText: "shop" }).waitFor();
    await waitFor(async () => (await kept())?.repos?.every(({ state }) => state === "ready"), { message: "its copy ends", timeout: 20_000 });

    await button("Remove notes").click();
    await rows("Folders and repositories").filter({ hasText: "notes" }).waitFor({ state: "detached" });
    assert.ok(existsSync(path.join(notes, "README.md")), "the folder is the person's");
    assert.deepEqual((await kept())!.repos!.map(({ name }) => name), ["shop"]);
  });

  test("the accounts it uses, one by one, and the others keep theirs", async () => {
    await crew.request("connector_add", { registryName: null, builtin: null, url: "https://linear.invalid/mcp", name: "Linear" });
    const linear = async () => (await crew.request<Connector[]>("connectors_list")).find((connector) => connector.name === "Linear")!;
    const db = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"), { timeout: 5000 });
    db.prepare("INSERT INTO connector_accounts (id, connector_id, label, state, created_at) VALUES ('ana', ?, 'Account 1', 'connected', 1)").run((await linear()).id);
    db.exec("INSERT INTO connector_bindings (account_id, scope_kind, scope_id, is_on) VALUES ('ana', 'everywhere', '', 1)");
    db.close();
    await open("Connectors");
    await rows("Connected").filter({ hasText: "Account 1" }).waitFor();
    await button("Remove Linear, Account 1").click();
    await question("Remove Linear from Lisbon?").getByText("Your other workspaces keep it. Workspaces you make later won’t have it by themselves.").waitFor();
    await question("Remove Linear from Lisbon?").getByRole("button", { name: "Remove" }).click();
    await waitFor(async () => (await linear()).accounts[0]!.workspaces !== null, { message: "it is told" });
    assert.ok(!(await linear()).accounts[0]!.workspaces!.includes(id));
    const others = (await crew.request<Workspace[]>("workspace_list")).map((one) => one.id).filter((one) => one !== id);
    assert.deepEqual((await linear()).accounts[0]!.workspaces!.toSorted(), others.toSorted());
    await page().getByText("No connectors here yet").waitFor();
    await button("Add").click();
    await card().getByRole("option", { name: /^Linear/ }).click();
    await rows("Connected").filter({ hasText: "Account 1" }).waitFor();
    await waitFor(async () => (await linear()).accounts[0]!.workspaces?.includes(id), { message: "and back on" });

    // Its page is the one the app's settings have.
    await button("Linear").click();
    await page().getByRole("heading", { name: "Accounts" }).waitFor();
    await press("Escape");
    await rows("Connected").first().waitFor();
  });

  test("rules: written, changed, let go of and taken out, and one an agent writes shows", async () => {
    const bodies = async () => (await profile()).rules.map(({ body }) => body);
    await open("Rules");
    await button("Add rule").click();
    await crew.window.keyboard.type("Not this one");
    await press("Escape");
    await question("Discard changes?").getByRole("button", { name: "Discard" }).click();
    await button("Add rule").click();
    await crew.window.keyboard.type("Commits in English");
    await press("Enter");
    await rows("Rules").filter({ hasText: "Commits in English" }).waitFor();
    assert.deepEqual(await bodies(), ["Commits in English"]);

    await button("Edit rule: Commits in English").click();
    await crew.window.keyboard.type(", and short");
    await press("Enter");
    await rows("Rules").filter({ hasText: "Commits in English, and short" }).waitFor();
    assert.deepEqual(await bodies(), ["Commits in English, and short"]);

    await crew.request("workspace_profile_save", { id, add: ["Ask before paying"], edit: [], remove: [] });
    await rows("Rules").filter({ hasText: "Ask before paying" }).waitFor();
    await button("Remove rule: Commits in English, and short").click();
    await rows("Rules").filter({ hasText: "Commits" }).waitFor({ state: "detached" });
    assert.deepEqual(await bodies(), ["Ask before paying"]);
  });

  test("Home has no name, picture or machines to choose, and can't be deleted", async () => {
    const home = (await crew.request<Workspace[]>("workspace_list")).find((one) => one.home)!;
    await press("Escape");
    await gone();
    await crew.window.keyboard.press(`${MOD}+1`);
    await open();
    await page().getByRole("heading", { name: home.name }).waitFor();
    await page().getByRole("textbox", { name: "Description" }).waitFor();
    assert.equal(await page().getByRole("textbox", { name: "Name" }).count(), 0);
    assert.equal(await button("Delete workspace").count(), 0);
    for (const section of ["General", "Machines"]) assert.equal(await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: section }).count(), 0);
    await press("Escape");
    await gone();
  });

  test("deleted, once it is asked, with its folder left on disk, and another takes its place", async () => {
    const { root } = (await kept())!;
    const at = (await crew.request<Workspace[]>("workspace_list")).toSorted((a, b) => Number(b.home ?? false) - Number(a.home ?? false)).findIndex((one) => one.id === id);
    await press(`${MOD}+${at + 1}`);
    await open();
    await button("Delete workspace").click();
    await press("Escape");
    assert.ok(await kept(), "it only asked");
    await button("Delete workspace").click();
    await question("Delete Lisbon?").getByRole("button", { name: "Delete" }).click();
    await gone();
    assert.equal(await kept(), undefined);
    assert.ok(existsSync(root!));
    await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).waitFor();
    assert.equal(await sidebar().getByRole("button", { name: "Lisbon", exact: true }).count(), 0);
  });
});

/** One that is older shares no list, and nothing is made on it from here. */
const OLD = process.env.E2E_REMOTE_CREWD !== undefined;

describe("of a workspace on another machine", () => {
  let box: RemoteDaemon;
  let id: string;
  let notes: string;
  const kept = async (name: string) => (await remoteRequest<Workspace[]>(box, "workspace_list")).find((one) => one.name === name);
  const making = () => crew.window.getByRole("dialog", { name: "New workspace" });

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    const repo = await crew.makeRepo("server");
    notes = path.join(crew.home, "Notes");
    await mkdir(notes, { recursive: true });
    await promisify(execFile)("git", ["init", "-q", path.join(crew.home, "attic-site")]);
    box = await addRemote(crew, "devbox", { latencyMs: 20 });
    ({ id } = await remoteRequest<Workspace>(box, "workspace_create", { name: "Server", path: repo }));
    await crew.reload();
    await sidebar().getByRole("button", { name: "app", exact: true }).click();
    await crew.window.getByRole("menuitemradio", { name: "Server" }).click();
    await sidebar().getByRole("button", { name: "Server", exact: true }).waitFor();
  });
  after(async () => {
    await box?.stop();
    await crew?.close();
  });

  test("each page is of that machine, and what is changed is kept there", async () => {
    await open();
    await page().getByRole("textbox", { name: "Name" }).fill("Attic");
    await button("Save").click();
    await page().getByRole("heading", { name: "Attic" }).waitFor();
    assert.equal((await kept("Attic"))!.id, id);
    await page().getByRole("radiogroup", { name: "Picture" }).getByRole("radio", { name: "Picture 1" }).click();
    await waitFor(async () => (await remoteRequest<WorkspaceIcon>(box, "workspace_icon_get", { id })).image?.startsWith("data:image/png"), { message: "its picture is there" });
    await goTo("Context");
    await page().getByRole("textbox", { name: "Description" }).fill("The box in the attic");
    await button("Save").click();
    await waitFor(() => button("Save").isDisabled(), { message: "it is saved" });
    await goTo("Rules");
    await button("Add rule").click();
    await crew.window.keyboard.type("Never restart at night");
    await press("Enter");
    await rows("Rules").filter({ hasText: "Never restart at night" }).waitFor();
    const { description, rules } = await remoteRequest<WorkspaceProfile>(box, "workspace_profile_get", { id });
    assert.equal(description, "The box in the attic");
    assert.deepEqual(rules.map(({ body }) => body), ["Never restart at night"]);
    await goTo("Connectors");
    await page().getByText("Nothing connected yet").or(page().getByRole("region", { name: "Popular" })).first().waitFor();
    await goTo("Machines");
    await rows("Machines").filter({ hasText: "devbox" }).waitFor();
    assert.equal(await button("Remove devbox").count(), 0, "it is only there");
  });

  test("its folders are chosen among those of that machine, also when its Crew is too old to have them", async () => {
    await goTo("Context");
    if (OLD) {
      await rows("Folders and repositories").filter({ hasText: "server" }).waitFor();
      // It can't have more than that one there, so the window acts it out, and that machine hears nothing.
      await add("Link a folder on devbox");
      await page().getByRole("option", { name: "Notes" }).click();
      await button("Link").click();
      await button("Linked").waitFor();
      await press("Escape");
      await rows("Folders and repositories").filter({ hasText: "Notes" }).waitFor();
      await crew.window.reload();
      await button("Remove Notes").click();
      await rows("Folders and repositories").filter({ hasText: "Notes" }).waitFor({ state: "detached" });
      return;
    }
    await add("Link a folder on devbox");
    await page().getByRole("option", { name: "Notes" }).click();
    await button("Link").click();
    await button("Linked").waitFor();
    await press("Escape");
    await rows("Folders and repositories").filter({ hasText: "Notes" }).waitFor();
    await waitFor(async () => (await kept("Attic"))?.repos?.some(({ name }) => name === "Notes"), { message: "it is kept there" });
  });

  test("a new one can be made there, unless its Crew is too old for it", async () => {
    await press("Escape");
    await gone();
    await press(`${MOD}+o`);
    await making().getByRole("textbox", { name: "Name" }).fill("Attic notes");
    await press("Enter");
    await making().getByRole("combobox", { name: "Machine" }).click();
    const there = crew.window.getByRole("option", { name: /devbox/ });
    await shot("new-machine");
    if (OLD) {
      assert.equal(await there.getAttribute("aria-disabled"), "true");
      await there.getByText("Can’t be used").waitFor();
      await press("Escape");
      await making().getByRole("button", { name: "Create", exact: true }).click();
      await making().waitFor({ state: "detached" });
      assert.ok((await crew.request<Workspace[]>("workspace_list")).some(({ name }) => name === "Attic notes"));
      return;
    }
    await there.click();
    await making().getByRole("button", { name: "Link a folder on devbox" }).click();
    await making().getByRole("region", { name: "Which folder on devbox?" }).waitFor();
    // It opens where it was left, which was in there.
    const way = () => making().getByRole("navigation", { name: "Path" }).getByRole("button").allTextContents();
    const wayIs = (steps: string, message: string) => waitFor(async () => (await way()).join(" > ") === steps, { message: `${message}: ${steps}` });
    await making().getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Home" }).click();
    await wayIs("Home", "back at the home");
    const search = making().getByRole("combobox", { name: "Search, or paste a path" });
    const options = making().getByRole("option");
    // What is typed is worked out: ../ and the home again is the home.
    await search.fill("../");
    await options.filter({ hasText: path.basename(crew.home) }).first().click();
    await wayIs("Home", "the home, by any way to it");
    assert.ok(await making().getByRole("button", { name: "Link", exact: true }).isDisabled(), "all of the home is too much");
    assert.equal(await making().getByRole("button", { name: "Create", exact: true }).count(), 0, "on the page to link from there is no Create");
    await search.fill("../".repeat(30));
    await wayIs("/", "and no further than the root");
    await search.fill("~/nothing/here/");
    await making().getByText(/^There is no folder at .*\/nothing\/here$/).waitFor();
    await search.fill("");
    await wayIs("Home", "where it was");
    // By the keys alone.
    await search.fill("Not");
    await options.filter({ hasText: "Notes" }).waitFor();
    await press("Tab");
    await waitFor(async () => (await search.inputValue()) === "Notes/", { message: "Tab writes the rest" });
    await wayIs("Home > Notes", "and it is gone into");
    await search.fill("");
    await wayIs("Home", "back");
    await search.fill("Notes");
    await options.filter({ hasText: "Notes" }).waitFor();
    await press("Enter");
    await wayIs("Home > Notes", "Enter goes in");
    await press("Backspace");
    await wayIs("Home", "Backspace goes up");
    await search.fill("Notes");
    await options.filter({ hasText: "Notes" }).waitFor();
    await press(`${MOD}+Enter`);
    await wayIs("Home", "the home can't be linked, and nothing is made");
    await search.fill("");
    // A repository is picked in its row, and let go of by going somewhere else.
    await options.filter({ hasText: "attic-site" }).click();
    await making().getByRole("button", { name: "Link attic-site", exact: true }).waitFor();
    await making().getByRole("option", { name: "Notes" }).click();
    const link = making().getByRole("button", { name: "Link Notes", exact: true });
    await link.waitFor();
    assert.equal(await making().getByRole("button", { name: /^Link/ }).count(), 1, "there is one way to link it");
    // Pressed twice in a row, near its end, where Create comes after.
    const { width, height } = (await link.boundingBox())!;
    await link.dblclick({ position: { x: width - 12, y: height / 2 } });
    const question = making().getByRole("region", { name: "What should agents know about?" });
    await question.waitFor();
    const listed = making().getByRole("list", { name: "Folders and repositories" }).getByRole("listitem");
    await listed.filter({ hasText: "Notes" }).waitFor();
    await making().getByRole("button", { name: "Link a folder on devbox" }).click();
    await wayIs("Home > Notes", "where it was left");
    await waitFor(() => making().getByRole("button", { name: "Linked", exact: true }).isDisabled(), { message: "it is there already" });
    await making().getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Home" }).click();
    await options.filter({ hasText: "attic-site" }).click();
    // Enter, held down well past where Create has the keys.
    await making().getByRole("button", { name: "Link attic-site", exact: true }).focus();
    for (let at = 0; at < 30; at++) {
      await crew.window.keyboard.down("Enter");
      await crew.window.waitForTimeout(40);
    }
    await crew.window.keyboard.up("Enter");
    await listed.filter({ hasText: "attic-site" }).waitFor();
    assert.ok(await question.isVisible());
    assert.equal(await kept("Attic notes"), undefined, "neither made it");
    await waitFor(() => making().getByRole("button", { name: "Create", exact: true }).evaluate((el) => el === document.activeElement), { message: "the keys are on the way on" });
    await making().getByRole("button", { name: "Create", exact: true }).click();
    await making().waitFor({ state: "detached" });
    const made = await waitFor(() => kept("Attic notes"), { message: "it is there" });
    assert.deepEqual(made!.repos?.map(({ name }) => name), ["Notes", "attic-site"]);
  });
});

describe("on two machines that share their workspaces", { skip: OLD && "an older one shares no list" }, () => {
  let studio: RemoteDaemon;
  let repo: string;
  const NAME = "Launch";
  const here = async () => (await crew.request<Workspace[]>("workspace_list")).find((one) => one.name === NAME);
  const there = async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).find((one) => one.name === NAME);

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    studio = await addRemote(crew, "studio", { direct: true });
    const { token } = await crew.request<VaultMinted>("vault_mint", { name: "studio" });
    const { host } = new URL(await crew.window.evaluate(() => window.crewHost!.daemonInfo().then(({ url }) => url)));
    await remoteRequest(studio, "vault_join", { address: host, token, vaultName: "this one" });
    await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, { message: "studio follows this one's list", timeout: 20_000 });
    await crew.reload();
    repo = await crew.makeRepo("shop");
  });
  after(async () => {
    await studio?.stop();
    await crew?.close();
  });

  test("a new one goes on those that are picked, with its folder where it is", async () => {
    await crew.app.evaluate(({ dialog: system }, dir) => {
      system.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof system.showOpenDialog;
    }, repo);
    const making = crew.window.getByRole("dialog", { name: "New workspace" });
    await press(`${MOD}+o`);
    await making.getByRole("textbox", { name: "Name" }).fill(NAME);
    await press("Enter");
    const machines = making.getByRole("button", { name: /^Machines: / });
    assert.doesNotMatch((await machines.getAttribute("aria-label"))!, /studio/);
    await machines.click();
    const picks = crew.window.getByRole("dialog", { name: "Machines" }).getByRole("checkbox");
    assert.equal(await picks.count(), 2);
    assert.ok(await picks.first().isDisabled(), "it has to be on one");
    await picks.filter({ hasText: "studio" }).click();
    await shot("new-machines");
    await press("Escape");
    await waitFor(async () => /studio/.test((await machines.getAttribute("aria-label"))!), { message: "both are picked" });
    await making.getByRole("button", { name: "Link a folder" }).click();
    await making.getByRole("list", { name: "Folders and repositories" }).getByRole("listitem").waitFor();
    await making.getByRole("button", { name: "Create", exact: true }).click();
    await making.waitFor({ state: "detached" });
    await waitFor(async () => (await here())?.path && (await there())?.path, { message: "it is on both", timeout: 30_000 });
    assert.equal((await here())!.repos?.[0]?.name, "shop");
    assert.ok(await nodeOf(crew, studio));
  });

  test("taken off one, once it is asked, and put on it again; and it is always on one", async () => {
    await open("Machines");
    const other = rows("Machines").filter({ hasText: "studio" });
    await other.waitFor();
    await shot("machines");
    await button("Remove studio").click();
    await question("Remove Launch from studio?").waitFor();
    await shot("machines-ask");
    await press("Escape");
    await other.waitFor();
    await takeOut("studio", "Remove Launch from studio?");
    await other.waitFor({ state: "detached" });
    assert.equal(await page().getByRole("button", { name: /^Remove / }).count(), 0, "this one has to keep it");
    await button("Add").click();
    await shot("machines-add");
    await card().getByRole("option", { name: /^studio/ }).click();
    await other.waitFor();
    await waitFor(async () => (await there())?.path, { message: "studio has it", timeout: 30_000 });
    await waitFor(() => button("Remove studio").count(), { message: "and it can be taken off it" });
  });

  test("a folder says which machine it is on, and one that is off says so", async () => {
    await goTo("Context");
    await rows("Folders and repositories").filter({ hasText: "shop" }).waitFor();
    await shot("folders-two");
    // The list they share has to know it is there again: studio alone knew, for a moment.
    const node = await nodeOf(crew, studio);
    const id = (await here())!.id;
    await waitFor(async () => {
      const { words, placements } = await crew.request<CentralStatus>("central_status");
      const mine = (one: { workspaceId: string; node: string }) => one.workspaceId === id && one.node === node;
      return words?.find(mine)?.on !== false && placements.some(mine);
    }, { message: "the list has it on studio" });
    await studio.stop();
    await goTo("Machines");
    await rows("Machines").filter({ hasText: /studio\s*Off/ }).waitFor({ timeout: 20_000 });
    await shot("machines-off");
  });
});
