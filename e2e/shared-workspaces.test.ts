// A workspace belongs to no machine. Two that share one list (this Mac keeps it, "studio" follows): one made here
// says which of them it goes on, shows on both at once, and opens ready, with its folder on this Mac. Its
// sessions are one list, whichever machine runs each. With studio off nothing changes on the rail: its session says
// "Off" in its row and where its composer was, and this Mac's go on. Its settings say how each machine
// has its repositories, and which folders are only on one.
// With the machine that keeps the list off, sessions still start here, and what everyone shares says why it can't change.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import type { CentralStatus, VaultStatus } from "../src/lib/protocol.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  machineIs,
  MOD,
  nodeOf,
  openConnectorSettings,
  pressChord,
  remoteRequest,
  sessionRow,
  startChat,
  waitFor,
  workspaceMark,
  workspaceRail,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

/** `E2E_SHOTS=<dir>` leaves pictures there, light and dark, with longer names. */
const SHOTS = process.env.E2E_SHOTS;
const STUDIO = SHOTS ? "studio-in-the-back-office-second-floor" : "studio";
const NAME = SHOTS ? "Spring launch campaign for the northern region" : "Launch";

let crew: Crew;
let studio: RemoteDaemon;
let made: Workspace;
let here: Session;
let there: Session;

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
}

const listHere = async () => (await crew.request<Workspace[]>("workspace_list")).filter((row) => !row.home);
const listThere = async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).filter((row) => !row.home);
const named = (rows: Workspace[], name: string) => rows.find((row) => row.name === name);
const offRow = () => crew.window.locator("[data-off-row]").filter({ visible: true });
const railNow = () => workspaceRail(crew).evaluate((rail) => rail.innerHTML);

async function openSettings() {
  await crew.window
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const dialog = crew.window.getByRole("dialog", { name: "Workspace settings" });
  await dialog.waitFor();
  return dialog;
}

/** The sidebar's "Group by", from its view menu. */
async function groupBy(label: "None" | "Worktree"): Promise<void> {
  const { window } = crew;
  await window.getByRole("button", { name: "Customize sidebar" }).click();
  await window.getByRole("menuitem", { name: /Group by/ }).click();
  await window.getByRole("menuitemradio", { name: new RegExp(`^${label}`) }).click();
  await window.keyboard.press("Escape");
  await window.keyboard.press("Escape");
  await window.getByRole("menu").first().waitFor({ state: "detached" });
}

async function make(name: string) {
  await pressChord(crew, `${MOD}+o`);
  const dialog = crew.window.getByRole("dialog", { name: "New workspace" });
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  return dialog;
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  studio = await addRemote(crew, STUDIO, { direct: true });
  await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, {
    message: "studio follows this Mac's list",
    timeout: 20_000,
  });
  await waitFor(async () => named(await listThere(), "app") !== undefined, { message: "studio lists this Mac's workspaces", timeout: 20_000 });
});

after(async () => {
  await crew?.close();
  await studio?.stop();
});

test("a folder with no address says it is only on this Mac before the workspace is made", async () => {
  const folders = [await crew.makeRepo(SHOTS ? "photography-and-video-from-the-spring-campaign" : "photos"), await crew.makeRepo("receipts")];
  await crew.app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog;
  }, folders);
  const dialog = await make("Drafted");
  await dialog.getByRole("button", { name: "Add folder" }).click();
  await dialog.locator('[data-draft="receipts"]').getByText("Only on this Mac").waitFor();
  await shot("00-draft-rows");
  await dialog.locator('[data-draft="receipts"]').getByRole("button", { name: "Remove receipts" }).click();
  await dialog.locator("[data-draft]").getByRole("button", { name: /^Remove / }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("");
  await crew.window.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

test("making a workspace starts on this Mac, takes the other with a click, and both machines list it at once", async () => {
  const dialog = await make(NAME);
  const machines = dialog.locator("[data-machine-picks]");
  assert.equal((await machines.innerText()).trim(), "This Mac", "no other machine by itself");
  await machines.click();
  await crew.window.getByRole("menuitemcheckbox", { name: STUDIO }).click();
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("menu").waitFor({ state: "detached" });
  assert.equal((await machines.innerText()).trim(), `This Mac and ${STUDIO}`);
  await shot("01-new-workspace");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, NAME).waitFor();
  await crew.window.locator("[data-banner]").getByText(NAME, { exact: true }).waitFor();

  made = named(await listHere(), NAME)!;
  assert.notEqual(made.path, "", "it opens with its folder here");
  const other = await waitFor(async () => named(await listThere(), NAME), { message: "studio lists it too" });
  assert.equal(other.id, made.id, "it is the same one on both");
  assert.equal(await workspaceRail(crew).locator('button[data-nav][aria-label="Home"]').count(), 1, "there is one Home");
  await shot("02-nothing-yet");
});

test("it has a folder on both machines, and one list has the sessions of both machines", async () => {
  here = await startChat(crew, "Hello from this Mac", () => crew.request<Session[]>("session_list", { workspaceId: made.id }));
  await waitFor(async () => named(await listThere(), NAME)?.path, { message: "studio gets its folder too, with nobody asking", timeout: 30_000 });

  there = await remoteRequest<Session>(studio, "session_create", {
    workspaceId: made.id,
    kind: "terminal",
    name: SHOTS ? "Draft the announcement for the press and the partners" : "Studio work",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
    worktree: null,
  });
  // By worktree, the other machine's sessions are a group with its name. As one list, each row names its machine.
  await sessionRow(crew, there).waitFor();
  await crew.window.locator("[data-sidebar-panel]").getByRole("button", { name: new RegExp(`^${STUDIO}`) }).waitFor();
  await shot("03-both-machines-by-worktree");
  await groupBy("None");
  await sessionRow(crew, there).locator("[data-row-machine]").getByText(STUDIO).waitFor();
  await sessionRow(crew, here).locator("[data-row-machine]").waitFor();
  assert.equal(await workspaceRail(crew).locator(`button[data-nav][aria-label="${NAME}"]`).count(), 1, "one row on the rail");
  await sessionRow(crew, there).click({ force: true });
  const field = composerOf(crew, there);
  await field.fill("Hello from studio");
  await field.press("Enter");
  await crew.window.getByText("Hello from studio").filter({ visible: true }).first().waitFor();
  await waitFor(async () => (await remoteRequest<Session[]>(studio, "session_list", { workspaceId: made.id })).some((row) => row.id === there.id && row.status !== "working"), {
    message: "its turn ends",
  });
  assert.equal((await crew.request<Session[]>("session_list", { workspaceId: made.id })).length, 1, "each session is on its own machine");
  await shot("03-both-machines");
});

test("its settings say how each machine has its repositories, and which folders are only on one", async () => {
  const source = await crew.makeRepo("campaign");
  await crew.git(crew.root, "clone", "--quiet", "--bare", source, `${source}.git`);
  await crew.request("workspace_repo_add", { id: made.id, url: `file://${source}.git` });
  const old = await crew.makeRepo("old-site");
  await crew.git(crew.root, "clone", "--quiet", "--bare", old, `${old}.git`);
  await crew.request("workspace_repo_add", { id: made.id, url: `file://${old}.git` });
  await crew.request("workspace_repo_add", { id: made.id, path: await crew.makeRepo("notes") });
  const dialog = await openSettings();
  const row = dialog.locator('[data-repo="campaign"]');
  await row.locator("[data-summary]").getByText("Ready on both machines").waitFor({ timeout: 30_000 });
  assert.equal(await row.locator("[data-repo-machine]").count(), 0, "nothing to say, so it is closed");
  await dialog.locator('[data-repo="old-site"] [data-summary]').getByText("Ready on both machines").waitFor({ timeout: 30_000 });
  await row.getByRole("button", { name: "Where campaign is" }).click();
  for (const name of ["This Mac", STUDIO]) await row.locator(`[data-repo-machine="${name}"]`).getByText("Copied by Crew").waitFor();
  const folder = dialog.locator('[data-only-on="This Mac"] [data-repo="notes"]');
  await folder.waitFor();
  assert.equal(await dialog.locator('[data-repo="notes"]').count(), 1);
  await shot("04-settings");
  await folder.scrollIntoViewIfNeeded();
  await shot("04-settings-folders");

  const root = named(await listHere(), NAME)!.root!;
  await dialog.locator('[data-repo="old-site"]').getByRole("button", { name: "Remove old-site" }).click();
  await dialog.locator('[data-repo="old-site"]').waitFor({ state: "detached" });
  await waitFor(async () => !named(await listThere(), NAME)!.repos?.some((repo) => repo.name === "old-site"), { message: "studio lets go of it too" });
  assert.ok(existsSync(path.join(root, "old-site", ".git")), "its files stay");
  await crew.window.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

test("with studio off the rail stays the same, its session says Off and this Mac's go on", async () => {
  await sessionRow(crew, here).click({ force: true });
  await composerOf(crew, here).waitFor();
  await sessionRow(crew, there).click({ force: true });
  await composerOf(crew, there).fill("Not sent yet");
  await waitFor(async () => (await crew.window.locator('[data-sidebar-rail] [aria-label="Working"]').count()) === 0, { message: "nothing works" });
  await crew.window.mouse.move(700, 300);
  const before = await railNow();

  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await sessionRow(crew, there).locator("[data-off]").getByText("Off").waitFor();
  assert.equal(await sessionRow(crew, here).locator("[data-off]").count(), 0);
  assert.equal(await railNow(), before, "nothing on the rail tells it");
  assert.equal(await crew.window.getByText(/offline|disconnected|not connected/i).count(), 0);

  // On screen: what was said stays, and the composer's place says why nothing can be written.
  await offRow().getByText(new RegExp(`${STUDIO} is off`)).waitFor();
  await crew.window.getByText("Hello from studio").filter({ visible: true }).first().waitFor();
  await shot("05-session-off");

  await sessionRow(crew, here).click({ force: true });
  const field = composerOf(crew, here);
  await field.fill("Still here");
  await field.press("Enter");
  await crew.window.getByText("Still here").filter({ visible: true }).first().waitFor();
  await waitFor(async () => (await crew.request<Session[]>("session_list", { workspaceId: made.id })).every((row) => row.status !== "working"), {
    message: "this Mac's session answers",
  });

  const dialog = await openSettings();
  await dialog.locator('[data-repo="campaign"]').getByRole("button", { name: "Where campaign is" }).click();
  await dialog.locator(`[data-repo-machine="${STUDIO}"]`).getByText(/Off/).waitFor();
  await crew.window.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await sessionRow(crew, there).locator("[data-off]").waitFor({ state: "detached" });
  await sessionRow(crew, there).click({ force: true });
  await waitFor(async () => (await composerOf(crew, there).innerText()).includes("Not sent yet"), { message: "what was being written is still there" });
});

test("a workspace with every one of its machines off opens the same, with its sessions", async () => {
  const only = await remoteRequest<Workspace>(studio, "workspace_create", { name: "Only there", path: await crew.makeRepo("only") }).catch(() => null);
  // A follower makes none by itself: Central makes it, for studio alone.
  const target = only ?? (await crew.request<Workspace>("central_workspace_create", { name: "Only there", repos: [], machines: [await nodeOf(crew, studio)] }));
  await workspaceMark(crew, "Only there").waitFor();
  await waitFor(async () => named(await listThere(), "Only there")?.path, { message: "studio has it" });
  const alone = await remoteRequest<Session>(studio, "session_create", {
    workspaceId: target.id,
    kind: "terminal",
    name: "Alone",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
    worktree: null,
  });
  await workspaceMark(crew, "Only there").click();
  await sessionRow(crew, alone).waitFor();
  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await crew.reload();
  await workspaceMark(crew, "Only there").waitFor();
  await workspaceMark(crew, "Only there").click();
  await crew.window.locator("[data-banner]").getByText("Only there", { exact: true }).waitFor();
  await sessionRow(crew, alone).locator("[data-off]").waitFor();
  // Its only machine is off, and it isn't put on this Mac by itself: that is a pick away.
  await offRow().getByText(new RegExp(`${STUDIO} is off`)).waitFor();
  assert.equal(named(await listHere(), "Only there")!.path, "", "nothing of it on this Mac");
  await shot("06-all-off");
  await sessionRow(crew, alone).click({ force: true });
  await offRow().waitFor();
  await shot("07-all-off-session");
  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await composerOf(crew, alone).waitFor();
});

test("with the machine that keeps the list off, work goes on and what is shared says why it can't change", async () => {
  const { window } = crew;
  await openConnectorSettings(crew);
  await window.getByRole("button", { name: "Machines", exact: true }).click();
  await window.getByRole("article").filter({ has: window.getByText("Central", { exact: true }) }).getByRole("button", { name: /^More for/ }).click();
  await window.getByRole("menuitem", { name: "Change Central" }).click();
  const change = window.getByRole("dialog", { name: "Change Central" });
  await change.getByRole("combobox", { name: "Central" }).click();
  await window.getByRole("option", { name: new RegExp(STUDIO) }).click();
  await change.getByRole("button", { name: "Change" }).click();
  await window.getByRole("alertdialog").getByRole("button", { name: "Change Central" }).click();
  await change.waitFor({ state: "detached", timeout: 30_000 });
  await waitFor(async () => (await crew.request<VaultStatus>("vault_status")).holds === false, { message: "studio is Central" });
  await waitFor(async () => (await crew.request<CentralStatus>("central_status")).central !== null, { message: "this Mac follows it" });

  await crew.reload();
  await workspaceMark(crew, NAME).click();
  await studio.stop();
  await machineIs(crew, STUDIO, "off");

  await workspaceMark(crew, NAME).press("F2");
  const field = window.getByRole("textbox", { name: "Workspace name" });
  await field.fill("Renamed");
  await field.press("Enter");
  await window.getByText("Could not rename the workspace").waitFor();
  await window.getByText(/keeps what your machines share/).first().waitFor();
  await workspaceMark(crew, NAME).waitFor();
  await shot("08-rename-refused");

  const dialog = await make("Too soon");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.getByText(/keeps what your machines share/).first().waitFor();
  await shot("09-create-refused");
  await window.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(named(await listHere(), "Too soon"), undefined);

  await workspaceMark(crew, NAME).click();
  await sessionRow(crew, here).click({ force: true });
  const composer = composerOf(crew, here);
  await composer.fill("Work goes on");
  await composer.press("Enter");
  await window.getByText("Work goes on").filter({ visible: true }).first().waitFor();
});
