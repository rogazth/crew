// A new workspace, one question at a time in a dialog: with its name alone, described in the person's words, with a folder of the person's, which is linked where it
// is, with a repository of theirs on GitHub, through a `gh` that is a fake on the sandbox's PATH, and without a connector that every
// workspace has. It ends inside it, on a new session.
import assert from "node:assert/strict";
import { chmod, lstat, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Connector, WorkspaceIcon, WorkspaceProfile } from "../src/lib/protocol.ts";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, messageField, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const named = async (name: string) => (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.name === name);
const onScreen = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const page = () => crew.window.getByRole("dialog", { name: "New workspace" });
const question = (words: string) => page().getByRole("region", { name: words });
const nameField = () => page().getByRole("textbox", { name: "Name" });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const added = () => page().getByRole("list", { name: "Folders and repositories" }).getByRole("listitem");
const focused = (message: string) => waitFor(() => nameField().evaluate((el) => el === document.activeElement), { message });
const gone = () => page().waitFor({ state: "detached" });
const press = (key: string) => crew.window.keyboard.press(key);
/** Inside the one that was made, with the keys where the first thing is said. */
async function inside(name: string) {
  await gone();
  await onScreen(name).waitFor();
  const field = messageField(crew.window);
  await field.waitFor();
  await waitFor(() => field.evaluate((el) => el === document.activeElement), { message: "the keys are in the new session" });
  await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name: "New tab" }).waitFor();
}
const imageOf = async (id: string) => (await crew.request<WorkspaceIcon>("workspace_icon_get", { id })).image;

test("with a name alone, from the keyboard: leaving asks nothing, and what is made opens on a new session", async () => {
  const tabs = crew.window.getByRole("tablist", { name: "Tabs", exact: true });
  const open = await tabs.getByRole("tab").count();
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  assert.ok(await button("Continue").isDisabled(), "a name is needed");
  assert.equal(await button("Create now").count(), 0, "one button");
  await press("Escape");
  await gone();
  assert.equal(await tabs.getByRole("tab").count(), open, "back where it was");

  await press(`${MOD}+o`);
  await focused("it opens on the name again");
  await crew.window.keyboard.type("Lisbon trip");
  await press("Escape");
  await gone();
  await press(`${MOD}+o`);
  await focused("it opens empty");
  assert.equal(await nameField().inputValue(), "");
  // From another step, by a press outside.
  await crew.window.keyboard.type("Lisbon trip");
  await press("Enter");
  await question("What should agents know about?").waitFor();
  await crew.window.mouse.click(8, 400);
  await gone();
  // And by what closes a tab.
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await crew.window.keyboard.type("Lisbon trip");
  await press(`${MOD}+w`);
  await gone();
  assert.equal(await crew.window.getByRole("alertdialog").count(), 0);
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

test("each question goes on with Enter and back with its step, and nothing typed is lost", async () => {
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await crew.window.keyboard.type("Thesis");
  await page().getByRole("radio", { name: "Initials" }).click();
  await nameField().press("Enter");
  await question("What should agents know about?").waitFor();
  await button("Back to Name").click();
  await focused("back on the name");
  assert.equal(await nameField().inputValue(), "Thesis");
  assert.equal(await page().getByRole("radio", { name: "Initials" }).getAttribute("aria-checked"), "true");
  await press("Enter");
  await question("What should agents know about?").waitFor();
  // No account is signed in, so there is no question about them: this is the last one.
  assert.equal(await page().getByRole("list", { name: "Steps" }).getByRole("listitem").count(), 2);
  await waitFor(() => button("Create").evaluate((el) => el === document.activeElement), { message: "the keys are on the way on" });
  await press("Enter");
  await inside("Thesis");
  assert.equal(await imageOf((await named("Thesis"))!.id), null, "its initials were picked");
});

test("described in the person's words, which its agents read, and are kept from step to step and through a reload", async () => {
  const words = () => page().getByRole("textbox", { name: "Description" });
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  await crew.window.keyboard.type("Bakery");
  await press("Enter");
  await button("Create").waitFor();
  await words().fill("Sells bread online.");
  // A line of its own, and not the way on.
  await words().press("End");
  await words().press("Enter");
  await words().pressSequentially("Opens in May.");
  await button("Back").click();
  await focused("back on the name");
  await press("Enter");
  assert.equal(await words().inputValue(), "Sells bread online.\nOpens in May.");
  await crew.window.reload();
  await question("What should agents know about?").waitFor();
  assert.equal(await words().inputValue(), "Sells bread online.\nOpens in May.");
  await words().press(`${MOD}+Enter`);
  await inside("Bakery");
  const { description } = await crew.request<WorkspaceProfile>("workspace_profile_get", { id: (await named("Bakery"))!.id });
  assert.equal(description, "Sells bread online.\nOpens in May.");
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
  await button("Link a folder").click();
  await added().filter({ hasText: "notes" }).waitFor();
  await button("Link a folder").click();
  await page().getByRole("alert").filter({ hasText: "Already added as “notes”" }).waitFor();
  assert.equal(await added().count(), 1);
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
  await button("Add a repository").click();
  await button("Connect GitHub").click();
  const repository = page().getByRole("option", { name: /^shop/ });
  await repository.waitFor();

  assert.ok(await button("Add").isDisabled(), "nothing is chosen");
  assert.equal(await button("Create").count(), 0, "on the page to add from there is no Create");

  // The keys went back to the field, where Enter picks what is lit.
  await keyboard.type("sho");
  await keyboard.press("Enter");
  await waitFor(async () => (await repository.getAttribute("aria-selected")) === "true", { message: "it is picked" });
  await button("Add shop").waitFor();
  await keyboard.press("Escape");
  assert.equal(await page().getByRole("combobox").inputValue(), "", "Escape clears the search first");
  await button("Add shop").waitFor();
  // The way back lets go of it.
  await keyboard.press("Escape");
  await button("Create").waitFor();
  assert.equal(await added().count(), 0);
  await button("Add a repository").click();
  await repository.waitFor();
  assert.ok(await button("Add").isDisabled(), "it was let go of");
  await repository.click();
  await keyboard.press(`${MOD}+Enter`);
  await added().filter({ hasText: "shop" }).waitFor();
  assert.equal(await named("Store"), undefined, "nothing is made from there");
  // What is in is taken out where it is listed.
  await button("Add a repository").click();
  await repository.getByText("Added").waitFor();
  assert.equal(await repository.getAttribute("aria-disabled"), "true");
  await repository.click({ force: true });
  assert.ok(await button("Add").isDisabled());
  await keyboard.press("Escape");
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
  await page().getByRole("list", { name: "Steps" }).getByText("Connectors").waitFor();
  await press("Enter");
  // Nothing was added, so this one can only be skipped.
  await button("Skip").click();
  await question("What can it use?").waitFor();
  await page().getByRole("switch", { name: "Linear, Account 1", checked: true }).click();
  await page().getByRole("switch", { name: "Linear, Account 1", checked: false }).waitFor();
  await button("Create").click();
  await inside("Quiet");

  const made = (await named("Quiet"))!;
  const others = (await crew.request<Workspace[]>("workspace_list")).map((workspace) => workspace.id).filter((id) => id !== made.id);
  assert.deepEqual((await linear()).accounts[0]!.workspaces?.toSorted(), others.toSorted(), "every other one keeps it");
});

test("a folder that is dropped names it, and is seen in its context", async () => {
  const source = await crew.makeRepo("recipes");
  await press(`${MOD}+o`);
  await focused("it opens on the name");
  // What the system hands over cannot be made in a page: a file whose path the window is told.
  const session = await crew.window.context().newCDPSession(crew.window);
  const over = { x: 640, y: 400, data: { items: [], files: [source], dragOperationsMask: 1 } };
  await session.send("Input.dispatchDragEvent", { type: "dragEnter", ...over });
  await session.send("Input.dispatchDragEvent", { type: "dragOver", ...over });
  await page().getByText("Drop the folder to link it").waitFor();
  await session.send("Input.dispatchDragEvent", { type: "drop", ...over });
  await added().filter({ hasText: "recipes" }).waitFor();
  await question("What should agents know about?").waitFor();
  await button("Back").click();
  assert.equal(await nameField().inputValue(), "recipes");
  await press("Escape");
  await gone();
  assert.equal(await named("recipes"), undefined);
});
