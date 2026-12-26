// Another machine: a second crewd (`crewd serve` on loopback) stands in for a
// Linux box on the tailnet. This one shares no list with this Mac, so its
// workspaces are its own: they join the rail beside this Mac's, their sessions
// run there, and the machine going away and coming back is each session's to
// say, never the rail's. Making a workspace asks for no machine. Settings ›
// Machines lists it, and its menu closes on a click outside. Hovering a mark
// says which machine has it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  machineIs,
  MOD,
  openFolderOn,
  pressChord,
  remoteRequest,
  sessionRow,
  startChat,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

/** Rests the pointer on a mark until its hover card shows, and reads it; then moves off it. */
async function peekOf(crew: Crew, name: string): Promise<{ machines: string[]; text: string }> {
  await crew.window.mouse.move(600, 400);
  await crew.window.locator("[data-workspace-peek]").waitFor({ state: "detached" });
  await workspaceMark(crew, name).hover();
  const card = crew.window.locator("[data-workspace-peek]");
  await card.waitFor();
  const machines = await card.locator("[data-peek-machines] > *").allTextContents();
  const text = (await card.textContent()) ?? "";
  await crew.window.mouse.move(600, 400);
  await card.waitFor({ state: "detached" });
  return { machines, text };
}

test("a workspace on another machine runs its sessions there, and rides out the machine going away", async () => {
  const crew = await launchCrew();
  let remote: RemoteDaemon | null = null;
  try {
    remote = await addRemote(crew, "devbox");
    const window = crew.window;

    // ⌘O goes straight to the new workspace: no machine to pick, none named, and it is made here.
    await pressChord(crew, `${MOD}+o`);
    const dialog = window.getByRole("dialog", { name: "New workspace" });
    await dialog.waitFor();
    assert.equal(await window.getByText("devbox").count(), 0, "no machine is named");
    await dialog.getByRole("textbox", { name: "Name" }).fill("docs");
    await dialog.getByRole("button", { name: "Create workspace" }).click();
    await dialog.waitFor({ state: "detached" });
    await workspaceMark(crew, "docs").waitFor();
    assert.ok((await crew.request<Workspace[]>("workspace_list")).some((row) => row.name === "docs"), "this Mac has it");

    const workspace = await openFolderOn(crew, remote, await crew.makeRepo("api"));
    const localList = await crew.request<Workspace[]>("workspace_list");
    assert.ok(!localList.some((row) => row.name === "api"), "the Mac's daemon does not hold the remote workspace");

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

    // The machine goes away: its session says so in its row and where its composer was, and this Mac's workspaces go on.
    await remote.stop();
    await machineIs(crew, "devbox", "off");
    const row = sessionRow(crew, session);
    await row.locator("[data-off]").waitFor();
    const offRow = window.locator("[data-off-row]").filter({ visible: true });
    await offRow.getByText(/devbox is off/).waitFor();
    assert.equal(await composerOf(crew, session).count(), 0, "nothing offers to write to it");
    assert.equal(await workspaceMark(crew, "api").getAttribute("title"), null);
    await workspaceMark(crew, "app").click();
    await window.locator("[data-sidebar-panel]").getByText("app", { exact: true }).first().waitFor();

    // It comes back on the same port: its session can be written to without a reload.
    await remote.start();
    await machineIs(crew, "devbox", "on");
    await workspaceMark(crew, "api").click();
    await row.locator("[data-off]").waitFor({ state: "detached" });
    await composerOf(crew, session).waitFor();

    // Settings › Machines lists it; its menu closes on a click outside.
    await pressChord(crew, `${MOD}+,`);
    await window.getByRole("button", { name: "Machines", exact: true }).click();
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

    // Off at launch: the rail still has it as ever, from what it saw last, and it opens.
    await remote.stop();
    await crew.reload();
    await workspaceMark(crew, "web").waitFor();
    await machineIs(crew, "homepc", "off");
    assert.doesNotMatch((await peekOf(crew, "web")).text, /off|not connected/i, "the card says nothing of the machine being down");
    await workspaceMark(crew, "web").click();
    await crew.window.locator("[data-banner]").getByText("web", { exact: true }).waitFor();

    await remote.start();
    await machineIs(crew, "homepc", "on");

    // Hovering the mark tells which machine has it; this Mac's names none.
    const remoteCard = await peekOf(crew, "web");
    assert.deepEqual(remoteCard.machines, ["homepc"]);
    const there = (await remoteRequest<Workspace[]>(remote, "workspace_list")).find((row) => row.id === created.id)!;
    assert.equal(there.path, there.root, "it works in a folder of its own since that machine started again");
    assert.ok(remoteCard.text.includes(there.path), "the card shows the folder on the machine");
    const localCard = await peekOf(crew, "app");
    assert.deepEqual(localCard.machines, []);
    assert.doesNotMatch(localCard.text, /homepc|This Mac/);
  } finally {
    await remote?.stop();
    await crew.close();
  }
});
