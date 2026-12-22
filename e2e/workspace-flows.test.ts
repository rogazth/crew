// What a workspace's flows do when something fails, is late or changes under
// them: a machine that is off, a name being typed, a slow git, another window.
import assert from "node:assert/strict";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import type { Workspace } from "../src/lib/types.ts";
import {
  MOD,
  addRemote,
  gitWorktrees,
  holdsFor,
  launchCrew,
  openFolderOn,
  openNewWorktree,
  openPalette,
  pressChord,
  remoteRequest,
  waitFor,
  workspaceMark,
  workspaceRail,
  worktreeHeader,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

const nameField = (crew: Crew) => crew.window.getByRole("textbox", { name: "Workspace name" });
const banner = (crew: Crew) => crew.window.locator("[data-banner]");
const names = async (crew: Crew) => (await crew.request<Workspace[]>("workspace_list")).filter((one) => !one.home).map((one) => one.name);

/** The workspace's Settings, from its places in the sidebar. */
async function openWorkspaceSettings(crew: Crew) {
  await crew.window
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const dialog = crew.window.getByRole("dialog", { name: "Workspace settings" });
  await dialog.waitFor();
  return dialog;
}

test("removing a workspace whose machine is off keeps its tabs and what was typed in them", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "devbox");
    const api = await crew.makeRepo("api");
    await writeFile(path.join(api, "app.ts"), "export const answer = 42;\n");
    const page = crew.window;
    await openFolderOn(crew, remote, api);

    await openPalette(crew, "Files");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("textbox", { name: "Search" }).fill("app.ts");
    await palette.getByRole("button", { name: "app.ts", exact: true }).click();
    await palette.waitFor({ state: "detached" });
    const editor = page.getByRole("textbox", { name: "app.ts", exact: true }).filter({ visible: true });
    await editor.click();
    await page.keyboard.press(`${MOD}+End`);
    await page.keyboard.type("// not saved yet");
    await page.getByText("Unsaved", { exact: true }).filter({ visible: true }).waitFor();

    const dialog = await openWorkspaceSettings(crew);
    await remote.stop();
    await dialog.getByRole("button", { name: "Remove workspace" }).click();
    const alert = page.getByRole("alertdialog");
    await alert.getByText('Remove workspace "api"?').waitFor();
    await alert.getByRole("button", { name: "Remove" }).click();
    await alert.getByText(/That machine is off|not connected|unreachable|answer|connection/i).waitFor({ timeout: 20_000 });
    await alert.getByRole("button", { name: "Cancel" }).click();
    await alert.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });

    await page.locator('[data-tab-strip] [role="tab"][data-tab-id*="/app.ts"]').waitFor({ timeout: 5_000 });
    assert.match(await editor.innerText(), /not saved yet/);
  } finally {
    await remote?.stop();
    await crew.close();
  }
});

test("a description that could not be read is not offered as an empty one, and comes back with its machine", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "devbox");
    const api = await crew.makeRepo("api");
    const workspace = await openFolderOn(crew, remote, api);
    const about = "The service everything else calls.";
    await remoteRequest(remote, "workspace_profile_save", { id: workspace.id, description: about, add: [], edit: [], remove: [] });

    await remote.stop();
    const dialog = await openWorkspaceSettings(crew);
    await dialog.getByText("The description could not be read.").waitFor({ timeout: 20_000 });
    const field = dialog.getByRole("textbox", { name: "Description" });
    assert.equal(await field.count(), 0, "no empty editor stands for text that was not read");

    await remote.start();
    await field.waitFor({ timeout: 60_000 });
    assert.equal(await field.inputValue(), about);
    assert.equal(await dialog.getByText("The description could not be read.").count(), 0, "the error goes once it reads");
  } finally {
    await remote?.stop();
    await crew.close();
  }
});

test("a name being typed never lands on the workspace switched to", async () => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  try {
    await workspaceMark(crew, "alpha").click();
    await workspaceMark(crew, "alpha").press("F2");
    await nameField(crew).fill("Typed for alpha");
    await crew.window.keyboard.press(`${MOD}+2`);
    await banner(crew).getByText("beta", { exact: true }).waitFor();
    await crew.window.keyboard.press("Enter");
    await holdsFor(500, async () => (await names(crew)).includes("beta"), "beta was renamed");

    // Going back does not find the field open again, waiting for an Enter.
    await pressChord(crew, `${MOD}+1`);
    await banner(crew).getByText("alpha", { exact: true }).waitFor();
    assert.equal(await nameField(crew).count(), 0);
  } finally {
    await crew.close();
  }
});

test("a rename its machine refuses goes back to the old name and says so", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "devbox");
    await openFolderOn(crew, remote, await crew.makeRepo("api"));
    await workspaceMark(crew, "api").press("F2");
    await remote.stop();
    await nameField(crew).fill("Backend");
    await nameField(crew).press("Enter");
    await crew.window.getByText("Could not rename the workspace").waitFor({ timeout: 20_000 });
    await banner(crew).getByText("api", { exact: true }).waitFor({ timeout: 5_000 });
  } finally {
    await remote?.stop();
    await crew.close();
  }
});

test("a workspace renamed, made or removed elsewhere shows here without a reload", async () => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  let remote: RemoteDaemon | null = null;
  try {
    const [, beta] = crew.workspaces;
    await crew.request("workspace_rename", { id: beta!.id, name: "Backend" });
    await workspaceMark(crew, "Backend").waitFor({ timeout: 5_000 });
    await crew.request("workspace_delete", { id: beta!.id });
    await workspaceMark(crew, "Backend").waitFor({ state: "detached", timeout: 5_000 });

    remote = await addRemote(crew, "devbox");
    const there = await openFolderOn(crew, remote, await crew.makeRepo("api"));
    await remoteRequest(remote, "workspace_rename", { id: there.id, name: "Renamed there" });
    await workspaceMark(crew, "Renamed there").waitFor({ timeout: 5_000 });
  } finally {
    await remote?.stop();
    await crew.close();
  }
});

test("a worktree that finishes after its dialog was closed does not move the window", async () => {
  const crew = await launchCrew();
  try {
    const page = crew.window;
    const [workspace] = crew.workspaces;
    const hooks = path.join(workspace!.path, ".git/hooks");
    await mkdir(hooks, { recursive: true });
    await writeFile(path.join(hooks, "post-checkout"), "#!/bin/sh\nsleep 3\n");
    await chmod(path.join(hooks, "post-checkout"), 0o755);

    await openNewWorktree(crew);
    const input = page.getByRole("textbox", { name: "Branch" });
    await input.fill("feat/slow");
    await input.press("Enter");
    // Busy, its field no longer has the focus: the page takes the key.
    await page.keyboard.press("Escape");
    await input.waitFor({ state: "detached", timeout: 2_000 });
    await workspaceRail(crew).getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("button", { name: "Connectors", exact: true });
    await settings.waitFor();

    await waitFor(async () => (await gitWorktrees(crew, workspace!.path)).length === 2, { message: "git makes the worktree" });
    await holdsFor(5_000, () => settings.isVisible(), "the late worktree closed what was open");
    await workspaceRail(crew).getByRole("button", { name: "Settings", exact: true }).click();
    await worktreeHeader(crew, "feat/slow").waitFor({ timeout: 5_000 });
  } finally {
    await crew.close();
  }
});

test("a workspace gone to while another is being removed stays on screen", async () => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  let remote: RemoteDaemon | null = null;
  try {
    // Far enough that the removal is still under way when the window moves.
    remote = await addRemote(crew, "devbox", { latencyMs: 1_000 });
    await openFolderOn(crew, remote, await crew.makeRepo("api"));
    const dialog = await openWorkspaceSettings(crew);
    await dialog.getByRole("button", { name: "Remove workspace" }).click();
    const alert = crew.window.getByRole("alertdialog");
    await alert.getByRole("button", { name: "Remove" }).click();
    await crew.window.keyboard.press(`${MOD}+2`);
    await banner(crew).getByText("beta", { exact: true }).waitFor();
    assert.equal(await workspaceMark(crew, "api").count(), 1, "the removal is still under way");

    await workspaceMark(crew, "api").waitFor({ state: "detached", timeout: 15_000 });
    await holdsFor(1_500, async () => (await banner(crew).innerText()).includes("beta"), "the late removal moved the window");
  } finally {
    await remote?.stop();
    await crew.close();
  }
});
