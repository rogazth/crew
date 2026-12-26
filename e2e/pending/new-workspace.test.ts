// A new workspace from ⌘O on a Mac with no other machine: its dialog makes it in a folder of its own, copies a
// repository from a `file://` address into it in the background, and a terminal opened in it starts in that folder.
// Its first folder names it until the person does, and a close keeps the draft for the next time. The sidebar's
// Settings lists the repository with its state and its rules, and removing the workspace leaves the folder where it
// was. A folder linked stays where it is, as it was, with a link to it in the workspace's.
import assert from "node:assert/strict";
import { lstat, readdir, readFile, realpath, writeFile } from "node:fs/promises";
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

  // It opens on its name, which is all it needs: no Create without one.
  const name = dialog.getByRole("textbox", { name: "Workspace name" });
  await waitFor(() => name.evaluate((el) => el === document.activeElement), { message: "the focus is on the name" });
  const create = dialog.getByRole("button", { name: "Create workspace" });
  assert.ok(await create.isDisabled(), "a name is needed");
  await name.fill("Tienda");
  await dialog.getByText("T", { exact: true }).waitFor();

  // Escape closes it without a question, and the next one opens as it was left.
  await name.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await pressChord(crew, `${MOD}+o`);
  await dialog.waitFor();
  assert.equal(await name.inputValue(), "Tienda", "the draft waited");

  // An address is checked before it is listed, and listed once. Without GitHub CLI the field takes an address.
  await dialog.getByRole("button", { name: "From GitHub" }).click();
  const finder = dialog.getByRole("group", { name: "From GitHub" });
  await finder.getByText("install GitHub CLI").waitFor();
  const address = finder.getByRole("combobox", { name: "Paste a link" });
  await address.fill("not an address");
  await address.press("Enter");
  await finder.getByText("That doesn't look like a repository address").waitFor();
  await address.fill(`file://${source}`);
  await address.press("Enter");
  await finder.waitFor({ state: "detached" });
  const list = dialog.getByRole("list", { name: "Folders and repositories" });
  await list.getByText("shop", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "From GitHub" }).click();
  await address.fill(`file://${source}.git`);
  await address.press("Enter");
  await finder.getByText("Already added as “shop”").waitFor();
  // Escape empties the field first, then closes the list, and leaves the dialog open.
  await address.press("Escape");
  assert.equal(await address.inputValue(), "");
  await address.press("Escape");
  await finder.waitFor({ state: "detached" });
  await dialog.waitFor();

  assert.equal(await named("Tienda"), undefined, "nothing is made before Create");
  assert.equal(await name.inputValue(), "Tienda", "what is added doesn't rename it");
  await create.click();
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
  assert.deepEqual(await readdir(workspace.root), ["shop"], "its repository right in it, and nothing else until it is needed");
  assert.equal(await readFile(path.join(workspace.root, "shop/README.md"), "utf8"), "# shop\n");

  // Its terminal starts in that folder.
  await openShell(crew);
  const written = path.join(crew.root, "pwd.txt");
  await typeInTerminal(crew, `pwd > '${written}'`);
  const pwd = await waitFor(async () => (await readFile(written, "utf8").catch(() => "")).trim(), {
    message: "the terminal writes where it started",
  });
  assert.equal(await realpath(pwd), await realpath(workspace.root));

  // Its settings: the repository, ready, and its rules; removing the workspace keeps the folder.
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  await settings.locator('[data-repo="shop"] [data-state="ready"]').waitFor();
  await settings.getByRole("tab", { name: "Rules" }).click();
  await settings.getByRole("button", { name: "Add a rule" }).click();
  const rule = settings.getByRole("textbox", { name: "New rule" });
  await rule.fill("Never deploy on Fridays");
  await rule.press("Enter");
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
  assert.equal(await readFile(path.join(workspace.root, "shop/README.md"), "utf8"), "# shop\n", "the folder stays");
});

test("a folder added to a new workspace is linked, and stays where it is as it was", async () => {
  const page = crew.window;
  const source = await crew.makeRepo("notes", { "README.md": "# notes\n" });
  await crew.git(source, "commit", "--quiet", "--allow-empty", "--message", "not pushed anywhere");
  await writeFile(path.join(source, "README.md"), "# notes, half edited\n");
  await writeFile(path.join(source, "draft.txt"), "a draft\n");
  // The system's folder picker answers with it.
  await crew.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, source);

  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.waitFor();
  // It names the workspace, until the person does; an emptied name can be given again.
  const name = dialog.getByRole("textbox", { name: "Workspace name" });
  await dialog.getByRole("button", { name: "Add folder" }).click();
  const list = dialog.getByRole("list", { name: "Folders and repositories" });
  await list.getByText("notes", { exact: true }).waitFor();
  assert.equal(await name.inputValue(), "notes", "the folder names it");
  await name.fill("Notas");
  // The same folder again is said, and listed once.
  await dialog.getByRole("button", { name: "Add folder" }).click();
  await dialog.getByText("Already added as “notes”").waitFor();
  assert.equal(await list.getByRole("listitem").count(), 1);
  assert.equal(await name.inputValue(), "Notas", "the person's name stays");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "Notas").waitFor();

  let workspace: Workspace | undefined;
  await waitFor(
    async () => {
      workspace = await named("Notas");
      return workspace?.repos?.[0]?.state === "ready";
    },
    { message: "the folder is linked" },
  );
  assert.ok(workspace?.root);
  assert.equal(workspace.path, workspace.root);
  const link = path.join(workspace.root, "notes");
  assert.ok((await lstat(link)).isSymbolicLink(), "a link, not a copy");
  assert.equal(await realpath(link), await realpath(source));
  assert.equal(workspace.repos?.[0]?.origin, "local");
  assert.equal(await readFile(path.join(link, "draft.txt"), "utf8"), "a draft\n", "what isn't committed is there too");

  // The same folder again, or one around the workspace's, is refused in plain words.
  await assert.rejects(crew.request("workspace_repo_add", { id: workspace.id, path: source }), /already in the workspace/);
  await assert.rejects(crew.request("workspace_repo_add", { id: workspace.id, path: crew.root }), /folder is inside that one/);

  // Removing the workspace leaves the folder as it was.
  await crew.request("workspace_delete", { id: workspace.id });
  assert.equal(await readFile(path.join(source, "README.md"), "utf8"), "# notes, half edited\n");
  assert.equal(await readFile(path.join(source, "draft.txt"), "utf8"), "a draft\n");
  assert.match(await crew.git(source, "log", "--format=%s"), /not pushed anywhere/);
});
