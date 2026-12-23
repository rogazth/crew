// Which machines a workspace is on is said by hand. "New workspace" ticks this Mac and leaves the others; its settings
// list the ones it is on, add another, or take it off one. One that is off gets it when it is back. Taken off a machine, no file goes, its
// chats there stay to read, and go on once it is there again. It is always on one, at least.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { CentralStatus } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  machineIs,
  MOD,
  pressChord,
  remoteRequest,
  sessionRow,
  startChat,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

/** `E2E_SHOTS=<dir>` leaves pictures there, light and dark, with longer names and more machines. */
const SHOTS = process.env.E2E_SHOTS;
const STUDIO = SHOTS ? "studio-in-the-back-office-second-floor" : "studio";
const NAME = SHOTS ? "Spring launch campaign for the northern region" : "Launch";

let crew: Crew;
let studio: RemoteDaemon;
const others: RemoteDaemon[] = [];
let made: Workspace;
let chat: Session;

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
}

const here = async () => (await crew.request<Workspace[]>("workspace_list")).find((row) => row.name === NAME);
const there = async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).find((row) => row.name === NAME);
const notHere = () => crew.window.locator("[data-not-here]").filter({ visible: true });

async function openSettings() {
  await crew.window.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = crew.window.getByRole("dialog", { name: "Workspace settings" });
  await dialog.waitFor();
  const row = (name: string) => dialog.locator(`[data-workspace-machine="${name}"]`);
  return {
    dialog,
    row,
    says: (name: string, text: string | RegExp) => row(name).locator("[data-state]").getByText(text).waitFor({ timeout: 30_000 }),
    close: async () => {
      await crew.window.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    },
  };
}

async function takeOff(settings: Awaited<ReturnType<typeof openSettings>>, name: string): Promise<void> {
  await settings.row(name).getByRole("button", { name: `Remove from ${name}` }).click();
  const ask = crew.window.getByRole("alertdialog");
  await ask.getByText("No files are deleted", { exact: false }).waitFor();
  await shot("04-remove");
  await ask.getByRole("button", { name: "Remove", exact: true }).click();
  await ask.waitFor({ state: "detached" });
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
});

after(async () => {
  await studio?.stop();
  for (const other of others) await other.stop();
  await crew?.close();
});

test("with one machine nothing asks for one", async () => {
  await pressChord(crew, `${MOD}+o`);
  const dialog = crew.window.getByRole("dialog", { name: "New workspace" });
  await dialog.waitFor();
  assert.equal(await dialog.locator("[data-machine-picks]").count(), 0);
  await crew.window.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "app").click();
  const settings = await openSettings();
  assert.equal(await settings.dialog.getByRole("list", { name: "Machines" }).count(), 0);
  await settings.close();
});

test("a new workspace is on this Mac alone unless another is ticked", async () => {
  studio = await addRemote(crew, STUDIO, { direct: true });
  await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, {
    message: "studio follows this Mac's list",
    timeout: 20_000,
  });
  await machineIs(crew, STUDIO, "on");
  for (const name of SHOTS ? ["Mac mini at the front desk", "gpu-box", "laptop", "build-server-rack-two"] : []) {
    others.push(await addRemote(crew, name, { direct: true }));
    await machineIs(crew, name, "on");
  }
  await pressChord(crew, `${MOD}+o`);
  const dialog = crew.window.getByRole("dialog", { name: "New workspace" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(NAME);
  if (SHOTS) {
    await others[2]!.stop();
    await machineIs(crew, others[2]!.name, "off");
  }
  const picks = dialog.locator("[data-machine-picks]");
  assert.equal((await picks.innerText()).trim(), "This Mac");
  await shot("01-new-workspace");
  await picks.click();
  const mac = crew.window.getByRole("menuitemcheckbox", { name: "This Mac" });
  const other = crew.window.getByRole("menuitemcheckbox", { name: STUDIO });
  assert.equal(await mac.getAttribute("aria-checked"), "true");
  assert.equal(await other.getAttribute("aria-checked"), "false");
  // One machine, at least.
  await mac.click({ force: true });
  assert.equal(await mac.getAttribute("aria-checked"), "true");
  await other.click();
  assert.equal((await picks.innerText()).trim(), `This Mac and ${STUDIO}`);
  await shot("01-new-workspace-menu");
  await other.click();
  assert.equal(await other.getAttribute("aria-checked"), "false");
  // Escape closes the menu, and leaves the dialog as it was.
  await crew.window.keyboard.press("Escape");
  await other.waitFor({ state: "detached" });
  assert.equal(await dialog.getByRole("textbox", { name: "Name" }).inputValue(), NAME);
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await waitFor(async () => (await here())?.path, { message: "this Mac has it" });
  made = (await here())!;
  // Its folder is `launch` on disk, and "Launch" everywhere in the app.
  const start = crew.window.locator("[data-workspace-start]").filter({ visible: true });
  await start.locator(".ds-fact").getByText(NAME, { exact: true }).waitFor();
  await crew.window.locator("[data-sidebar-panel] button[aria-expanded]").and(crew.window.getByTitle(made.path, { exact: true })).getByText(NAME, { exact: true }).waitFor();
  await shot("01-made");
  await waitFor(there, { message: "studio lists it" });
  await crew.window.waitForTimeout(1500);
  assert.equal((await there())!.path, "", "and has nothing of it");
  chat = await startChat(crew, "Hello from this Mac", () => crew.request<Session[]>("session_list", { workspaceId: made.id }));
});

test("its settings put it on another machine, and say how it goes", async () => {
  const settings = await openSettings();
  await settings.says("This Mac", "Ready");
  assert.equal(await settings.row(STUDIO).count(), 0, "only the ones it is on are listed");
  assert.equal(await settings.row("This Mac").getByRole("button").count(), 0, "it is its only machine");
  await settings.row("This Mac").scrollIntoViewIfNeeded();
  await shot("02-settings");
  await settings.dialog.getByRole("button", { name: "Add machine" }).click();
  await crew.window.getByRole("menuitem", { name: STUDIO }).waitFor();
  await shot("02-settings-add");
  await crew.window.getByRole("menuitem", { name: STUDIO }).click();
  await settings.says(STUDIO, "Ready");
  assert.ok((await there())!.path, "studio has its folder");
  assert.equal(await settings.row("This Mac").getByRole("button", { name: "Remove from This Mac" }).isDisabled(), false, "now it can go from here");
  await shot("03-settings-on-both");
  await settings.close();
});

test("taken off this Mac its chats stay to read, no file goes, and it goes on once it is back", async () => {
  const root = (await here())!.path;
  const settings = await openSettings();
  await takeOff(settings, "This Mac");
  await settings.row("This Mac").waitFor({ state: "detached" });
  await settings.close();
  assert.ok(existsSync(root), "its folder stays");

  await sessionRow(crew, chat).click({ force: true });
  await notHere().getByText("This workspace is no longer on this Mac.").waitFor();
  await crew.window.getByText("Hello from this Mac").filter({ visible: true }).first().waitFor();
  assert.equal(await composerOf(crew, chat).count(), 0, "nothing to write in");
  await shot("05-chat-only-read");
  await notHere().getByRole("button", { name: "Set up" }).click();
  const field = composerOf(crew, chat);
  await field.waitFor();
  assert.equal((await here())!.path, root, "in the folder it had");
  await field.fill("Back again");
  await field.press("Enter");
  await crew.window.getByText(/^Reply \d+: Back again/).filter({ visible: true }).first().waitFor();
});

test("a machine that is off is taken off at once, and gets it again when it is back", async () => {
  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  const settings = await openSettings();
  await settings.says(STUDIO, /^Off/);
  await takeOff(settings, STUDIO);
  await settings.row(STUDIO).waitFor({ state: "detached" });
  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await waitFor(async () => (await there())?.path === "", { message: "studio lets go of it once it is back", timeout: 30_000 });

  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await settings.dialog.getByRole("button", { name: "Add machine" }).click();
  await crew.window.getByRole("menuitem", { name: STUDIO }).click();
  await settings.says(STUDIO, /It gets it when it’s back/);
  await settings.row(STUDIO).scrollIntoViewIfNeeded();
  await shot("06-settings-waiting");
  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await settings.says(STUDIO, "Ready");
  assert.ok((await there())!.path);
  await settings.close();
});
