// A new workspace, one question at a time over the window: with its name alone, with a folder of the person's, which is linked where it
// is, with a repository of theirs on GitHub, through a `gh` that is a fake on the sandbox's PATH, and without a connector that every
// workspace has. The sidebar draws it meanwhile, and it ends inside it, on a new session.
import assert from "node:assert/strict";
import { chmod, lstat, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Connector, WorkspaceIcon } from "../src/lib/protocol.ts";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const named = async (name: string) => (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.name === name);
const onScreen = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const page = () => crew.window.getByRole("main", { name: "New workspace" });
const question = (words: string) => page().getByRole("region", { name: words });
const nameField = () => page().getByRole("textbox", { name: "Name" });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const added = () => page().getByRole("list", { name: "Folders and repositories" }).getByRole("listitem");
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const focused = (message: string) => waitFor(() => nameField().evaluate((el) => el === document.activeElement), { message });
const gone = () => page().waitFor({ state: "detached" });
const press = (key: string) => crew.window.keyboard.press(key);
/** Inside the one that was made, with the keys where the first thing is said. */
async function inside(name: string) {
  await gone();
  await onScreen(name).waitFor();
  const field = crew.window.getByRole("form", { name: "Message" }).locator("textarea");
  await field.waitFor();
  await waitFor(() => field.evaluate((el) => el === document.activeElement), { message: "the keys are in the new session" });
  await crew.window.getByRole("tab", { name: "New session" }).waitFor();
}
const imageOf = async (id: string) => (await crew.request<WorkspaceIcon>("workspace_icon_get", { id })).image;

test("with a name alone, from the keyboard: leaving asks, and what is made opens on a new session", async () => {
  const tabs = crew.window.getByRole("tablist", { name: "Tabs", exact: true });
  const open = await tabs.getByRole("tab").count();
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  assert.equal(await tabs.count(), 0, "no tabs");
  assert.ok(await button("Continue").isDisabled(), "a name is needed");
  assert.equal(await button("Create now").count(), 0, "one button");
  // With nothing typed there is nothing to ask.
  await press("Escape");
  await gone();
  assert.equal(await tabs.getByRole("tab").count(), open, "back where it was");

  await press(`${MOD}+o`);
  await focused("it opens on the name again");
  await crew.window.keyboard.type("Lisbon trip");
  await sidebar().getByText("Lisbon trip", { exact: true }).waitFor();
  await press("Escape");
  await crew.window.getByRole("dialog", { name: "Discard this workspace?" }).waitFor();
  await press("Escape");
  assert.equal(await nameField().inputValue(), "Lisbon trip", "it is all there still");
  // What closes a tab asks too.
  await press(`${MOD}+w`);
  await crew.window.getByRole("dialog", { name: "Discard this workspace?" }).getByRole("button", { name: "Discard" }).click();
  await gone();
  assert.equal(await named("Lisbon trip"), undefined, "nothing was made");

  await press(`${MOD}+o`);
  await focused("it opens once more");
  assert.equal(await nameField().inputValue(), "", "what was discarded is gone");
  await crew.window.keyboard.type("Lisbon trip");
  await press(`${MOD}+Enter`);
  await inside("Lisbon trip");
  const made = (await named("Lisbon trip"))!;
  assert.ok(made.root, "it has a folder of its own");
  assert.match((await imageOf(made.id)) ?? "", /^data:image\/png/, "and the picture its name draws");
});

test("each question goes on with Enter and back with Escape, and nothing typed is lost", async () => {
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await crew.window.keyboard.type("Thesis");
  await page().getByRole("radio", { name: "Initials" }).click();
  await nameField().press("Enter");
  await question("Where are its files?").waitFor();
  await press("Escape");
  await focused("back on the name");
  assert.equal(await nameField().inputValue(), "Thesis");
  assert.equal(await page().getByRole("radio", { name: "Initials" }).getAttribute("aria-checked"), "true");
  await press("Enter");
  await question("Where are its files?").waitFor();
  // No account is signed in, so there is no question about them: this is the last one.
  await page().getByRole("img", { name: "Question 2 of 2" }).waitFor();
  await waitFor(() => button("Create").evaluate((el) => el === document.activeElement), { message: "the keys are on the way on" });
  await press("Enter");
  await inside("Thesis");
  assert.equal(await imageOf((await named("Thesis"))!.id), null, "its initials were picked");
});

test("with a folder, which stays where it is", async () => {
  const source = await crew.makeRepo("notes");
  // The system's folder window answers with it.
  await crew.app.evaluate(({ dialog: system }, dir) => {
    system.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof system.showOpenDialog;
  }, source);

  await crew.window.getByRole("button", { name: "New", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "New workspace" }).click();
  await focused("it opens on the name");
  assert.equal(await nameField().inputValue(), "", "the last one's draft is forgotten");
  await nameField().fill("Notebook");
  await button("Continue").click();
  await button("A folder on this computer").click();
  await added().filter({ hasText: "notes" }).waitFor();
  await button("A folder on this computer").click();
  await page().getByRole("alert").filter({ hasText: "Already added as “notes”" }).waitFor();
  assert.equal(await added().count(), 1);
  await sidebar().getByText("notes", { exact: true }).waitFor();
  await button("Create").click();
  await inside("Notebook");
  const workspace = await waitFor(
    async () => {
      const made = await named("Notebook");
      return made?.repos?.[0]?.state === "ready" ? made : undefined;
    },
    { message: "the folder is linked" },
  );
  const link = path.join(workspace!.root!, "notes");
  assert.ok((await lstat(link)).isSymbolicLink(), "a link, not a copy");
  assert.equal(await realpath(link), await realpath(source));
});

test("with a repository from GitHub: signing in, the list, and Escape's way back", async () => {
  const shop = await crew.makeRepo("shop");
  const listed = JSON.stringify([{ nameWithOwner: "ana/shop", description: "The store front", isPrivate: false, pushedAt: "2026-12-01T10:00:00Z", url: `file://${shop}` }]);
  const gh = path.join(crew.home, ".local/bin/gh");
  await writeFile(
    gh,
    `#!/bin/sh
case "$*" in
  "auth login "*) touch "$HOME/signed-in" ;;
  "auth status "*) [ -f "$HOME/signed-in" ] && echo "Logged in to github.com account ana" || exit 1 ;;
  "repo list ana "*) echo '${listed}' ;;
  "api "*) ;;
  *) echo '[]' ;;
esac
`,
  );
  await chmod(gh, 0o755);
  const { keyboard } = crew.window;

  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await keyboard.type("Store");
  await press("Enter");
  await button("GitHub").click();
  await button("Connect GitHub").click();
  const repository = page().getByRole("option", { name: /^shop/ });
  await repository.waitFor();

  // The keys went back to the field, where Enter picks what is lit.
  await keyboard.type("sho");
  await keyboard.press("Enter");
  await waitFor(async () => (await repository.getAttribute("aria-selected")) === "true", { message: "it is picked" });
  await keyboard.press("Escape");
  assert.equal(await page().getByRole("combobox").inputValue(), "", "Escape clears the search first");
  await keyboard.press("Escape");
  await added().waitFor();
  await button("Create").click();
  await inside("Store");
  await waitFor(async () => (await named("Store"))?.repos?.[0]?.state === "ready", { timeout: 20_000, message: "the copy finishes" });
});

test("without a connector the others keep", async () => {
  // Signed in as the vault keeps it: a sign-in needs a browser.
  await crew.request("connector_add", { registryName: null, builtin: null, url: "https://linear.invalid/mcp", name: "Linear" });
  const linear = async () => (await crew.request<Connector[]>("connectors_list")).find((connector) => connector.name === "Linear")!;
  const db = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"), { timeout: 5000 });
  db.prepare("INSERT INTO connector_accounts (id, connector_id, label, state, created_at) VALUES ('ana', ?, 'Account 1', 'connected', 1)").run((await linear()).id);
  db.exec("INSERT INTO connector_bindings (account_id, scope_kind, scope_id, is_on) VALUES ('ana', 'everywhere', '', 1)");
  db.close();
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await crew.window.keyboard.type("Quiet");
  await sidebar().getByRole("heading", { name: "Connectors" }).waitFor();
  await press("Enter");
  // Nothing was added, so this one can only be skipped.
  await button("Skip").click();
  await question("What can it use?").waitFor();
  await page().getByRole("switch", { name: "Linear, Account 1", checked: true }).click();
  await page().getByRole("switch", { name: "Linear, Account 1", checked: false }).waitFor();
  await sidebar().getByRole("heading", { name: "Connectors" }).waitFor({ state: "detached" });
  await button("Create").click();
  await inside("Quiet");

  const made = (await named("Quiet"))!;
  const others = (await crew.request<Workspace[]>("workspace_list")).map((workspace) => workspace.id).filter((id) => id !== made.id);
  assert.deepEqual((await linear()).accounts[0]!.workspaces?.toSorted(), others.toSorted(), "every other one keeps it");
});
