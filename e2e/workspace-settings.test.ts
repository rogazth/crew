// The settings of a workspace, over the window as the app's are: what it is called and looks like, its folders, the accounts it uses, its
// rules and its machines, each written in crewd as it is changed. What is typed and not saved is asked about on every way out. With
// E2E_REMOTE_CREWD the other machine runs an older crewd; with E2E_SHOTS=<dir> it leaves pictures there.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import type { CentralStatus, Connector, VaultMinted, WorkspaceIcon, WorkspaceProfile } from "../src/lib/protocol.ts";
import type { Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, nodeOf, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;

const page = () => crew.window.getByRole("main", { name: "Workspace settings" });
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const rows = (list: string) => page().getByRole("list", { name: list }).getByRole("listitem");
const press = (key: string) => crew.window.keyboard.press(key);
const question = (name: string) => crew.window.getByRole("dialog", { name });
const gone = () => page().waitFor({ state: "detached" });
/** A folder or GitHub, from the one button that adds. */
async function add(what: string | RegExp) {
  await button("Add").click();
  await crew.window.getByRole("menuitem", { name: what }).click();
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

  test("come in by their button, leave by the arrow, Escape and the keys that close, and give the window back", async () => {
    const tabs = crew.window.getByRole("tablist", { name: "Tabs", exact: true });
    await open();
    assert.equal(await tabs.count(), 0, "no tabs");
    await sidebar().getByRole("button", { name: "Back to Trip" }).click();
    await gone();
    await tabs.waitFor();
    for (const key of ["Escape", `${MOD}+w`]) {
      await open();
      await press(key);
      await gone();
    }
    await open();
    // The app's own take their place.
    await press(`${MOD}+,`);
    await crew.window.getByRole("main", { name: "Settings", exact: true }).waitFor();
    await press("Escape");
    await tabs.waitFor();
  });

  test("a name and a description, saved together, and asked about on the way out", async () => {
    await open();
    const name = page().getByRole("textbox", { name: "Name" });
    const words = page().getByRole("textbox", { name: "Description" });
    assert.ok(await button("Save").isDisabled(), "nothing to save yet");
    await words.fill("Everything for May");
    for (const leave of [() => press("Escape"), () => press(`${MOD}+w`), () => crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Rules" }).click()]) {
      await leave();
      await question("Discard changes?").getByRole("button", { name: "Keep editing" }).click();
      assert.equal(await words.inputValue(), "Everything for May");
    }
    await name.fill("");
    assert.ok(await button("Save").isDisabled(), "it needs a name");
    await name.fill("Lisbon");
    await name.press("Enter");
    await sidebar().getByRole("button", { name: "Back to Lisbon" }).waitFor();
    await waitFor(() => button("Save").isDisabled(), { message: "it is saved" });
    assert.equal((await kept())!.name, "Lisbon");
    assert.equal((await profile()).description, "Everything for May");

    // Going on to where one was going, once it is let go of.
    await name.fill("Porto");
    await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Rules" }).click();
    await question("Discard changes?").getByRole("button", { name: "Discard" }).click();
    await page().getByRole("region", { name: "Rules", exact: true }).waitFor();
    assert.equal((await kept())!.name, "Lisbon");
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

    await open("Folders");
    await page().getByText("No folders yet").waitFor();
    await add("A folder on this computer");
    await rows("Folders and repositories").filter({ hasText: "notes" }).waitFor();
    await add("A folder on this computer");
    await page().getByRole("alert").waitFor();
    assert.equal(await rows("Folders and repositories").count(), 1, "once is enough");

    await add("GitHub");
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
    const turn = page().getByRole("switch", { name: "Linear, Account 1" });
    await turn.click();
    await waitFor(async () => (await linear()).accounts[0]!.workspaces !== null, { message: "it is told" });
    assert.ok(!(await linear()).accounts[0]!.workspaces!.includes(id));
    const others = (await crew.request<Workspace[]>("workspace_list")).map((one) => one.id).filter((one) => one !== id);
    assert.deepEqual((await linear()).accounts[0]!.workspaces!.toSorted(), others.toSorted());
    await turn.click();
    await waitFor(async () => (await linear()).accounts[0]!.workspaces?.includes(id), { message: "and back on" });
  });

  test("rules: written, changed, let go of and taken out, and one an agent writes shows", async () => {
    const bodies = async () => (await profile()).rules.map(({ body }) => body);
    await open("Rules");
    await button("Add rule").click();
    await crew.window.keyboard.type("Not this one");
    await press("Escape");
    await question("Discard this rule?").getByRole("button", { name: "Discard" }).click();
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
    await sidebar().getByRole("button", { name: `Back to ${home.name}` }).waitFor();
    await page().getByRole("textbox", { name: "Description" }).waitFor();
    assert.equal(await page().getByRole("textbox", { name: "Name" }).count(), 0);
    assert.equal(await button("Delete workspace").count(), 0);
    assert.equal(await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Machines" }).count(), 0);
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
  const making = () => crew.window.getByRole("main", { name: "New workspace" });

  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    const repo = await crew.makeRepo("server");
    notes = path.join(crew.home, "Notes");
    await mkdir(notes, { recursive: true });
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
    await page().getByRole("textbox", { name: "Description" }).fill("The box in the attic");
    await page().getByRole("textbox", { name: "Name" }).fill("Attic");
    await button("Save").click();
    await sidebar().getByRole("button", { name: "Back to Attic" }).waitFor();
    assert.equal((await kept("Attic"))!.id, id);
    await page().getByRole("radiogroup", { name: "Picture" }).getByRole("radio", { name: "Picture 1" }).click();
    await waitFor(async () => (await remoteRequest<WorkspaceIcon>(box, "workspace_icon_get", { id })).image?.startsWith("data:image/png"), { message: "its picture is there" });
    await goTo("Rules");
    await button("Add rule").click();
    await crew.window.keyboard.type("Never restart at night");
    await press("Enter");
    await rows("Rules").filter({ hasText: "Never restart at night" }).waitFor();
    const { description, rules } = await remoteRequest<WorkspaceProfile>(box, "workspace_profile_get", { id });
    assert.equal(description, "The box in the attic");
    assert.deepEqual(rules.map(({ body }) => body), ["Never restart at night"]);
    await goTo("Connectors");
    await page().getByRole("status").waitFor();
    await goTo("Machines");
    await rows("Machines").filter({ hasText: "devbox" }).waitFor();
    assert.equal(await page().getByRole("switch").count(), 0, "it is only there");
  });

  test("its folders are chosen among those of that machine, unless its Crew is too old for it", async () => {
    await goTo("Folders");
    if (OLD) {
      await rows("Folders and repositories").filter({ hasText: "server" }).waitFor();
      await page().getByText("Update Crew on devbox to add more").waitFor();
      assert.equal(await button("Add").count(), 0);
      return;
    }
    await add("A folder on devbox");
    await page().getByRole("option", { name: "Notes" }).click();
    await button("Add").click();
    await button("Added").waitFor();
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
    await making().getByRole("button", { name: /^Machine: / }).click();
    const there = crew.window.getByRole("menuitemradio", { name: /devbox/ });
    if (OLD) {
      assert.equal(await there.getAttribute("aria-disabled"), "true");
      await there.getByText("Needs update").waitFor();
      await press("Escape");
      await making().getByRole("button", { name: "Create", exact: true }).click();
      await making().waitFor({ state: "detached" });
      assert.ok((await crew.request<Workspace[]>("workspace_list")).some(({ name }) => name === "Attic notes"));
      return;
    }
    await there.click();
    await making().getByRole("button", { name: "A folder on devbox" }).click();
    await making().getByRole("region", { name: "Which folder on devbox?" }).waitFor();
    // It opens where it was left, which was in there.
    await making().getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Home" }).click();
    await making().getByRole("option", { name: "Notes" }).click();
    await making().getByRole("button", { name: "Add", exact: true }).click();
    await making().getByRole("button", { name: "Added" }).waitFor();
    await making().getByRole("button", { name: "Create", exact: true }).click();
    await making().waitFor({ state: "detached" });
    const made = await waitFor(() => kept("Attic notes"), { message: "it is there" });
    assert.equal(made!.repos?.[0]?.name, "Notes");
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
    const making = crew.window.getByRole("main", { name: "New workspace" });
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
    await making.getByRole("button", { name: "A folder on this computer" }).click();
    await making.getByRole("list", { name: "Folders and repositories" }).getByRole("listitem").waitFor();
    await making.getByRole("button", { name: "Create", exact: true }).click();
    await making.waitFor({ state: "detached" });
    await waitFor(async () => (await here())?.path && (await there())?.path, { message: "it is on both", timeout: 30_000 });
    assert.equal((await here())!.repos?.[0]?.name, "shop");
    assert.ok(await nodeOf(crew, studio));
  });

  test("taken off one, once it is asked, and put on it again; and it is always on one", async () => {
    await open("Machines");
    const other = page().getByRole("switch", { name: "studio" });
    await waitFor(async () => (await other.getAttribute("aria-checked")) === "true", { message: "it is on studio" });
    await shot("machines");
    await other.click();
    await question("Remove from studio?").waitFor();
    await shot("machines-ask");
    await press("Escape");
    assert.equal(await other.getAttribute("aria-checked"), "true");
    await other.click();
    await question("Remove from studio?").getByRole("button", { name: "Remove" }).click();
    await waitFor(async () => (await other.getAttribute("aria-checked")) === "false", { message: "it is off studio" });
    const mine = page().getByRole("switch").first();
    await waitFor(() => mine.isDisabled(), { message: "this one has to keep it" });
    await other.click();
    await waitFor(async () => (await other.getAttribute("aria-checked")) === "true" && !(await other.isDisabled()), { message: "and on it again", timeout: 30_000 });
    await waitFor(async () => (await there())?.path, { message: "studio has it", timeout: 30_000 });
  });

  test("a folder says which machine it is on, and one that is off says so", async () => {
    await goTo("Folders");
    await rows("Folders and repositories").filter({ hasText: "shop" }).waitFor();
    await shot("folders-two");
    await studio.stop();
    await goTo("Machines");
    await rows("Machines").filter({ hasText: /studio\s*Off/ }).waitFor({ timeout: 20_000 });
    await shot("machines-off");
  });
});
