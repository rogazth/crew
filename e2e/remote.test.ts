// A workspace on another machine: a second crewd (`crewd serve` on loopback)
// stands in for a Linux box on the tailnet. ⌘O picks it and makes a workspace
// there, its repository copied in by the machine; the rail badges the workspace, a session runs there, and the machine going
// away and coming back is told on the rail without touching this Mac's
// workspace. Settings › Environments lists it, and its menu closes on a click
// outside. Hovering a mark says which machine the workspace is on and whether it
// answers.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, pressChord, remoteRequest, SSH_USER, startChat, waitFor, workspaceMark, type Crew, type RemoteDaemon } from "./harness.ts";

function badge(crew: Crew, name: string): Promise<string | null> {
  return workspaceMark(crew, name)
    .locator("[data-remote-badge]")
    .getAttribute("data-remote-badge", { timeout: 1_000 })
    .catch(() => null);
}

/** Rests the pointer on a mark until its hover card shows, and reads it; then moves off it. */
async function peekOf(crew: Crew, name: string): Promise<{ machine: string; text: string }> {
  await crew.window.mouse.move(600, 400);
  await crew.window.locator("[data-workspace-peek]").waitFor({ state: "detached" });
  await workspaceMark(crew, name).hover();
  const card = crew.window.locator("[data-workspace-peek]");
  await card.waitFor();
  const machine = (await card.locator("[data-peek-machine]").getAttribute("data-peek-machine")) ?? "";
  const text = (await card.textContent()) ?? "";
  await crew.window.mouse.move(600, 400);
  await card.waitFor({ state: "detached" });
  return { machine, text };
}

test("a workspace on another machine opens from ⌘O, runs a session there, and rides out the machine going away", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "devbox");
    const api = await crew.makeRepo("api");
    const window = crew.window;

    // ⌘O lists this Mac and the machine; ⌘2 opens a new workspace on the machine, with no folder to pick.
    await pressChord(crew, `${MOD}+o`);
    const machine = window.getByRole("option", { name: /devbox/ });
    await machine.waitFor();
    await waitFor(() => machine.evaluate((row) => /\d+ ms/.test(row.textContent ?? "")), {
      message: "the machine answers its heartbeat",
    });
    await window.keyboard.press(`${MOD}+2`);
    const dialog = window.getByRole("dialog", { name: "New workspace" });
    await dialog.waitFor();
    await dialog.getByText("On devbox", { exact: true }).waitFor();
    await dialog.getByRole("textbox", { name: "Name" }).fill("api");

    // Its repository comes by address, and the machine copies it; a folder of this Mac can't be imported there.
    await dialog.getByRole("button", { name: "Add repository" }).click();
    const finder = window.getByRole("group", { name: "Add repository" });
    const address = finder.getByRole("combobox", { name: "Paste a repository address" });
    await address.waitFor();
    assert.equal(await finder.getByText("Import a folder…").count(), 0, "a folder of this Mac is not offered for another machine");
    await address.fill(`file://${api}`);
    await address.press("Enter");
    await finder.waitFor({ state: "detached" });
    await dialog.getByRole("list", { name: "Repositories" }).getByText("api", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Create workspace" }).click();
    await dialog.waitFor({ state: "detached" });

    // The workspace lives in the remote's database, not this Mac's, in a folder of its own there, and the rail badges it.
    await workspaceMark(crew, "api").waitFor();
    const remoteList = (await remoteRequest<Workspace[]>(remote, "workspace_list")).filter((row) => !row.home);
    assert.deepEqual(
      remoteList.map((row) => row.name),
      ["api"],
    );
    const workspace = remoteList[0]!;
    assert.equal(workspace.path, workspace.root, "its sessions start in its own folder");
    await waitFor(() => existsSync(path.join(workspace.root!, "repos/api/.git")), { message: "the machine copies the repository in" });
    const localList = await crew.request<Workspace[]>("workspace_list");
    assert.ok(!localList.some((row) => row.name === "api"), "the Mac's daemon does not hold the remote workspace");
    await waitFor(async () => (await badge(crew, "api")) === "online", { message: "the rail badges the workspace online" });

    // A session in it runs on the machine: its CLI runs in the workspace's folder, and a command lands there.
    const session = await startChat(crew, "!touch made-on-devbox", () =>
      remoteRequest<Session[]>(remote!, "session_list", { workspaceId: workspace.id }),
    );
    await waitFor(async () => (await crew.claudeLaunches()).some((launch) => launch.cwd === workspace.path), {
      message: "the machine's crewd starts the CLI in the workspace's folder",
      timeout: 15_000,
    });
    await waitFor(() => existsSync(path.join(workspace.path, "made-on-devbox")), { message: "the message reaches the remote session" });
    assert.equal((await crew.request<Session[]>("session_list", { workspaceId: workspace.id })).length, 0);
    assert.ok(session.id);

    // The machine goes away: its workspace reads offline, and this Mac's keeps working.
    await remote.stop();
    await waitFor(async () => (await badge(crew, "api")) === "offline", { message: "the rail marks the machine offline", timeout: 20_000 });
    await window.locator('[data-machine-banner="offline"]').waitFor();
    await workspaceMark(crew, "app").click();
    await window.locator("[data-sidebar-panel]").getByText("app", { exact: true }).first().waitFor();

    // It comes back on the same port: the badge follows without a reload.
    await remote.start();
    await waitFor(async () => (await badge(crew, "api")) === "online", { message: "the rail marks the machine online again", timeout: 20_000 });
    await workspaceMark(crew, "api").click();
    await window.locator("[data-machine-banner]").waitFor({ state: "detached" });

    // Settings › Environments lists it; its menu closes on a click outside.
    await pressChord(crew, `${MOD}+,`);
    await window.getByText("Environments", { exact: true }).first().click();
    const actions = window.getByRole("button", { name: "More for devbox" });
    await actions.click();
    const reconnect = window.getByRole("menuitem", { name: "Reconnect" });
    await reconnect.waitFor();
    await window.mouse.click(10, 700);
    await reconnect.waitFor({ state: "detached" });
  } finally {
    await remote?.stop();
    await crew.close();
  }
});

test("a machine that is off when Crew opens keeps its workspaces on the rail, and they join when it answers", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "homepc");
    const web = await crew.makeRepo("web");
    const created = await remoteRequest<Workspace>(remote, "workspace_create", { name: "web", path: web });
    assert.ok(created.id);

    // A workspace made on the machine behind the window's back shows once the machine is reached again.
    await crew.reload();
    await workspaceMark(crew, "web").waitFor({ timeout: 15_000 });

    // Off at launch: the rail still has it, offline, from what it saw last.
    await remote.stop();
    await crew.reload();
    await workspaceMark(crew, "web").waitFor();
    await waitFor(async () => (await badge(crew, "web")) === "offline", { message: "offline from the cache", timeout: 20_000 });
    assert.match((await peekOf(crew, "web")).text, /homepc[\s\S]*Offline/, "the card tells the machine is down");

    await remote.start();
    await waitFor(async () => (await badge(crew, "web")) === "online", { message: "online once it answers", timeout: 20_000 });

    // Hovering the mark tells which machine it lives on and how that is reached; this Mac's says so too.
    const remoteCard = await peekOf(crew, "web");
    assert.equal(remoteCard.machine, "remote");
    assert.match(remoteCard.text, /homepc/);
    assert.match(remoteCard.text, new RegExp(`${SSH_USER}@127\\.0\\.0\\.1`), "the card shows how the machine is reached");
    assert.match(remoteCard.text, /\d+ ms/, "the card shows the machine answering");
    assert.ok(remoteCard.text.includes(web), "the card shows the folder on the machine");
    const localCard = await peekOf(crew, "app");
    assert.equal(localCard.machine, "local");
    assert.match(localCard.text, /This Mac/);
    assert.doesNotMatch(localCard.text, /homepc/);
  } finally {
    await remote?.stop();
    await crew.close();
  }
});
