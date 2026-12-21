// A new workspace from ⌘O on a Mac with no other machine: the workspace dialog
// makes it from its General section in a folder of its own, with a rule from
// its Rules section, copies a repository from a `file://` address into it in
// the background, and a terminal opened in it starts in that folder. A close
// with a draft asks first, in the footer. The same dialog, from the sidebar's
// Settings, lists the repository with its state, keeps the rule, and removing
// the workspace leaves the folder where it was. What couldn't be saved after
// it was made waits on its sections, as it was typed, to try again. A folder
// imported comes in as a copy with its commits, and stays as it was.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Workspace } from "../src/lib/types.ts";
import { launchCrew, MOD, openShell, pressChord, typeInTerminal, waitFor, workspaceMark, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew({ repos: [] });
});

after(async () => {
  await crew?.close();
});

const named = async (name: string) => (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.name === name);

test("a workspace made from the dialog copies its repository into its own folder and opens its terminal there", async () => {
  const source = await crew.makeRepo("shop", { "README.md": "# shop\n" });
  const page = crew.window;

  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.waitFor();

  // A name is needed to create it; the button says so where the name is.
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.getByText("Give the workspace a name").waitFor();
  const name = dialog.getByRole("textbox", { name: "Name" });
  await name.fill("Tienda");

  // Escape with a draft asks in the footer, with the focus on staying; Escape again keeps the draft.
  await name.press("Escape");
  const discard = dialog.getByRole("alertdialog", { name: "Discard this workspace?" });
  await discard.getByText("Nothing has been made yet.").waitFor();
  await waitFor(async () => (await page.evaluate(() => document.activeElement?.textContent ?? "")) === "Keep editing", {
    message: "the focus is on Keep editing",
  });
  await page.keyboard.press("Escape");
  await discard.waitFor({ state: "detached" });
  assert.equal(await name.inputValue(), "Tienda", "the draft stays");
  // The focus goes back to the name, where Escape asks again; Keep editing takes the question back too.
  await waitFor(() => name.evaluate((el) => el === document.activeElement), { message: "the focus is back on the name" });
  await page.keyboard.press("Escape");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await discard.waitFor({ state: "detached" });
  await waitFor(() => name.evaluate((el) => el === document.activeElement), { message: "the focus is back on the name after Keep editing" });

  // An address is checked before it is listed, and listed once. Without GitHub CLI the field takes an address.
  await dialog.getByRole("button", { name: "Add repository" }).click();
  const finder = page.getByRole("group", { name: "Add repository" });
  await finder.getByText("install GitHub CLI").waitFor();
  const address = finder.getByRole("combobox", { name: "Paste a repository address" });
  await address.fill("not an address");
  await address.press("Enter");
  await finder.getByText("That doesn't look like a repository address").waitFor();
  await address.fill(`file://${source}`);
  await address.press("Enter");
  await finder.waitFor({ state: "detached" });
  const list = dialog.getByRole("list", { name: "Repositories" });
  await list.getByText("shop", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Add repository" }).click();
  await address.fill(`file://${source}.git`);
  await address.press("Enter");
  await finder.getByText("Already added as “shop”").waitFor();
  // Escape empties the field first, then closes the list, and leaves the dialog open.
  await address.press("Escape");
  assert.equal(await address.inputValue(), "");
  await address.press("Escape");
  await finder.waitFor({ state: "detached" });
  await dialog.waitFor();

  // No accounts yet: Connectors says so. A rule from Rules.
  await dialog.getByRole("tab", { name: "Connectors" }).click();
  await dialog.locator("[data-empty]").waitFor();
  await dialog.getByRole("tab", { name: "Rules" }).click();
  await dialog.getByRole("button", { name: "Add a rule" }).click();
  const rule = dialog.getByRole("textbox", { name: "New rule" });
  await rule.fill("Never deploy on Fridays");
  await rule.press("Enter");
  const rules = dialog.getByRole("list", { name: "Rules", exact: true });
  await rules.getByRole("button", { name: "Never deploy on Fridays" }).waitFor();

  // A rule still being written keeps Create from guessing: it asks for Save or Cancel, and Cancel lets it go.
  await dialog.getByRole("button", { name: "Add a rule" }).click();
  await dialog.getByRole("textbox", { name: "New rule" }).fill("Half a thought");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.getByText("Save or cancel the rule you’re writing first.").waitFor();
  await rules.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByText("Save or cancel the rule you’re writing first.").waitFor({ state: "detached" });
  assert.equal(await rules.getByText("Half a thought").count(), 0, "Cancel lets it go");

  assert.equal(await named("Tienda"), undefined, "nothing is made before Create");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "Tienda").waitFor();

  // The copy runs behind the window and lands in the workspace's own folder.
  let workspace: Workspace | undefined;
  await waitFor(
    async () => {
      workspace = await named("Tienda");
      return workspace?.repos?.[0]?.state === "ready";
    },
    { timeout: 20_000, message: "the copy finishes" },
  );
  assert.ok(workspace?.root);
  assert.equal(workspace.path, workspace.root, "a session without a branch starts in the workspace's folder");
  for (const folder of ["repos", "worktrees", "scratch", "bots"]) assert.ok(existsSync(path.join(workspace.root, folder)), `${folder}/ is made`);
  assert.equal(await readFile(path.join(workspace.root, "repos/shop/README.md"), "utf8"), "# shop\n");

  // Its terminal starts in that folder.
  await openShell(crew);
  const written = path.join(crew.root, "pwd.txt");
  await typeInTerminal(crew, `pwd > '${written}'`);
  const pwd = await waitFor(async () => (await readFile(written, "utf8").catch(() => "")).trim(), {
    message: "the terminal writes where it started",
  });
  assert.equal(await realpath(pwd), await realpath(workspace.root));

  // Its settings, the same dialog: the repository, ready, and the rule kept; removing the workspace keeps the folder.
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  await settings.locator('[data-repo="shop"] [data-state="ready"]').waitFor();
  await settings.getByRole("tab", { name: "Rules" }).click();
  await settings.getByRole("list", { name: "Rules", exact: true }).getByRole("button", { name: "Never deploy on Fridays" }).waitFor();
  // Edited, it waits for Save: leaving the field keeps nothing, and Escape takes it back.
  await settings.getByRole("button", { name: "Never deploy on Fridays" }).click();
  const editing = settings.getByRole("textbox", { name: "Rule", exact: true });
  await editing.fill("Never deploy on Fridays or holidays");
  await editing.press("Escape");
  await settings.getByRole("button", { name: "Never deploy on Fridays" }).click();
  await editing.fill("Never deploy on Fridays or holidays");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await settings.getByRole("button", { name: "Never deploy on Fridays or holidays" }).waitFor();
  const tienda = (await named("Tienda"))!.id;
  assert.deepEqual(
    (await crew.request<{ rules: { body: string }[] }>("workspace_profile_get", { id: tienda })).rules.map((rule) => rule.body),
    ["Never deploy on Fridays or holidays"],
  );
  // Its name, atop the sidebar, renamed there.
  const head = settings.getByRole("textbox", { name: "Name" });
  await head.fill("Tienda online");
  await head.press("Enter");
  await waitFor(async () => (await named("Tienda online")) !== undefined, { message: "the rename is saved" });
  await settings.getByRole("tab", { name: "General" }).click();
  await settings.getByRole("button", { name: "Remove workspace" }).click();
  const alert = page.getByRole("alertdialog");
  await alert.getByText(/Its folder stays where it is/).waitFor();
  await alert.getByText(/\/workspaces\/tienda$/).waitFor();
  await alert.getByRole("button", { name: "Remove" }).click();
  await alert.waitFor({ state: "detached" });
  await waitFor(async () => (await named("Tienda online")) === undefined, { message: "crewd no longer lists it" });
  await settings.waitFor({ state: "detached" });
  assert.equal(await readFile(path.join(workspace.root, "repos/shop/README.md"), "utf8"), "# shop\n", "the folder stays");
});

test("a folder imported into a new workspace comes as a copy with its commits, and the folder stays as it was", async () => {
  const page = crew.window;
  const source = await crew.makeRepo("notes", { "README.md": "# notes\n" });
  await crew.git(source, "commit", "--quiet", "--allow-empty", "--message", "not pushed anywhere");
  // What isn't committed stays in the folder only.
  await writeFile(path.join(source, "README.md"), "# notes, half edited\n");
  await writeFile(path.join(source, "draft.txt"), "a draft\n");
  // The system's folder picker answers with it.
  await crew.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, source);

  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Notas");
  await dialog.getByRole("button", { name: "Add repository" }).click();
  const finder = page.getByRole("group", { name: "Add repository" });
  await finder.getByText("Changes not yet committed stay only in the folder.").waitFor();
  await finder.getByText("Import a folder…").click();
  await finder.waitFor({ state: "detached" });
  const list = dialog.getByRole("list", { name: "Repositories" });
  await list.getByText("notes", { exact: true }).waitFor();
  await list.getByText("Copied from").waitFor();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "Notas").waitFor();

  let workspace: Workspace | undefined;
  await waitFor(
    async () => {
      workspace = await named("Notas");
      return workspace?.repos?.[0]?.state === "ready";
    },
    { timeout: 20_000, message: "the copy finishes" },
  );
  assert.ok(workspace?.root);
  const copy = path.join(workspace.root, "repos/notes");
  assert.ok(!(await lstat(copy)).isSymbolicLink(), "a copy, not a link to the folder");
  assert.equal(workspace.repos?.[0]?.origin, "imported");
  assert.match(execFileSync("git", ["-C", copy, "log", "--format=%s"], { encoding: "utf8" }), /not pushed anywhere/, "its commits come along");
  assert.equal(await readFile(path.join(copy, "README.md"), "utf8"), "# notes\n", "what isn't committed stays behind");
  assert.ok(!existsSync(path.join(copy, "draft.txt")));
  assert.equal(await readFile(path.join(source, "README.md"), "utf8"), "# notes, half edited\n", "the folder stays as it was");
  assert.ok(existsSync(path.join(source, "draft.txt")));
});

test("what a new workspace couldn't save waits on its sections, as it was typed, to try again", async () => {
  const page = crew.window;
  const sql = (statements: string) => execFileSync("sqlite3", [path.join(crew.userData, "crew.sqlite3")], { input: statements });
  // Its description and its rules are refused once it exists.
  sql(`CREATE TRIGGER fail_rules BEFORE INSERT ON workspace_rules BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;
       CREATE TRIGGER fail_description BEFORE UPDATE OF description ON workspaces BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;`);

  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Recados");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Errands for the house");
  await dialog.getByRole("tab", { name: "Rules" }).click();
  await dialog.getByRole("button", { name: "Add a rule" }).click();
  const rule = dialog.getByRole("textbox", { name: "New rule" });
  await rule.fill("Ask before buying anything");
  await rule.press("Enter");
  await dialog.getByRole("button", { name: "Create workspace" }).click();

  // Made, it opens on the first section with something unsaved; each such section says so by its name.
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  const rules = settings.locator('[data-leftover="rules"]');
  await rules.getByText("Crew couldn’t save your rules. They’re below, try again. Your description wasn’t saved either: it’s waiting in General.").waitFor();
  await rules.getByRole("list", { name: "Rules not saved" }).getByText("Ask before buying anything").waitFor();
  await settings.getByRole("tab", { name: /^General.*Your description wasn’t saved/ }).waitFor();
  await settings.getByRole("tab", { name: /^Rules.*Your rules weren’t saved/ }).waitFor();
  assert.ok(await named("Recados"), "the workspace is made");

  // Closing would lose them: the footer asks, with the focus on staying, and Escape keeps them.
  await page.keyboard.press("Escape");
  const close = settings.getByRole("alertdialog", { name: "Close anyway?" });
  await close.getByText("Your rules and description weren’t saved.").waitFor();
  await waitFor(async () => (await page.evaluate(() => document.activeElement?.textContent ?? "")) === "Keep editing", {
    message: "the focus is on Keep editing",
  });
  await page.keyboard.press("Escape");
  await close.waitFor({ state: "detached" });
  await rules.waitFor();
  assert.ok(await settings.isVisible(), "Escape doesn't close it");
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await close.getByRole("button", { name: "Keep editing" }).click();
  await close.waitFor({ state: "detached" });

  // Saved again once it can be: the rule is listed, kept once, and the dot goes.
  sql("DROP TRIGGER fail_rules; DROP TRIGGER fail_description;");
  // Already there by then (as when a save that was told it failed went through): a try again doesn't add it twice.
  const recados = (await named("Recados"))!.id;
  await crew.request("workspace_profile_save", { id: recados, add: ["Ask before buying anything"] });
  await rules.getByRole("button", { name: "Try again" }).click();
  await rules.waitFor({ state: "detached" });
  const stored = await crew.request<{ rules: { body: string }[] }>("workspace_profile_get", { id: recados });
  assert.deepEqual(stored.rules.map((rule) => rule.body), ["Ask before buying anything"], "the rule is kept once");
  await settings.getByRole("list", { name: "Rules", exact: true }).getByRole("button", { name: "Ask before buying anything" }).waitFor();
  await settings.getByRole("tab", { name: "Rules", exact: true }).waitFor();
  // The description still waits unsaved: closing still asks, with only it named.
  await page.keyboard.press("Escape");
  await close.getByText("Your description wasn’t saved.").waitFor();
  await close.getByRole("button", { name: "Keep editing" }).click();
  await close.waitFor({ state: "detached" });

  await settings.getByRole("tab", { name: /^General/ }).click();
  const general = settings.locator('[data-leftover="general"]');
  await general.locator('[aria-label="Description not saved"]').getByText("Errands for the house").waitFor();
  // A description written here since wins over the one that waited.
  const description = settings.getByRole("textbox", { name: "Description" });
  await description.fill("Errands and bills for the house");
  await description.press("Tab");
  await general.waitFor({ state: "detached" });
  assert.equal((await crew.request<{ description: string }>("workspace_profile_get", { id: recados })).description, "Errands and bills for the house");
  await settings.getByRole("tab", { name: "General", exact: true }).waitFor();

  // Escape in a field lets it go and leaves the focus on the dialog, so the next Escape closes it.
  await description.click();
  await description.press("Escape");
  await waitFor(() => page.evaluate(() => document.activeElement?.getAttribute("role") === "dialog"), { message: "the dialog holds the focus" });
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
});
