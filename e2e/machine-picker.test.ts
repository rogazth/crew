// The machine is one more choice on a new session's first screen. With one machine there is none. With two, a
// workspace with no repository is set up on the other by its first message, with nothing said; one with
// repositories says they will be copied, and a message sent meanwhile waits and starts one session. Each workspace remembers its own machine; while that one is off the screen starts
// on this Mac, says so, and goes back once it answers. What was being written stays through every change. A
// repository the other machine can't copy is named there, with a way on.
import assert from "node:assert/strict";
import { chmod, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import type { CentralStatus } from "../src/lib/protocol.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  machineIs,
  MOD,
  pressChord,
  remoteRequest,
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
const sessionsHere = (id: string) => crew.request<Session[]>("session_list", { workspaceId: id });
const sessionsThere = (id: string) => remoteRequest<Session[]>(studio, "session_list", { workspaceId: id });

const start = () => crew.window.locator("[data-workspace-start]").filter({ visible: true });
const machine = () => start().locator("[data-machine-fact]");
const notice = () => start().locator("[data-start-notice]");
const field = () => start().locator(".cm-content");
const options = () => crew.window.getByRole("listbox", { name: "Machines" }).getByRole("option");
const option = (name: string) => options().filter({ hasText: name });

async function choose(name: string): Promise<void> {
  await machine().click();
  await option(name).click();
  await waitFor(async () => (await machine().innerText()).trim() === name, { message: `${name} is chosen` });
  await waitFor(() => field().evaluate((node) => node === document.activeElement), { message: "a pick gives the composer the keys" });
}

/** A workspace with these sources, made as the dialog makes it, then on screen. */
async function makeWorkspace(name: string, repos: { url: string }[] = []): Promise<Workspace> {
  // With no repository, as the dialog makes it: no machine gets a folder until something runs there.
  const row = repos.length
    ? await crew.request<Workspace>("workspace_create_new", { name, repos })
    : await crew.request<Workspace>("central_workspace_create", { name, sources: [] });
  await workspaceMark(crew, name).click();
  await start().waitFor();
  return row;
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
});

after(async () => {
  // The other machines first: the sessions they run go with them.
  await studio?.stop();
  for (const other of others) await other.stop();
  await crew?.close();
});

test("with one machine there is no machine to choose", async () => {
  await start().waitFor();
  await field().waitFor();
  assert.equal(await crew.window.locator("[data-machine-fact]").count(), 0);
  await shot("01-one-machine");
});

test("a second machine is one more choice, with nothing to say about a workspace with no repository", async () => {
  studio = await addRemote(crew, STUDIO, { direct: true });
  await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, {
    message: "studio follows this Mac's list",
    timeout: 20_000,
  });
  await machineIs(crew, STUDIO, "on");
  made = await makeWorkspace(NAME);
  await waitFor(async () => (await listThere()).some((row) => row.id === made.id), { message: "studio lists it too" });
  await waitFor(async () => (await machine().innerText()).trim() === "This Mac", { message: "it starts on this Mac" });
  await field().fill("Draft the announcement");

  await machine().click();
  await option(STUDIO).waitFor();
  assert.equal(await options().count(), 2);
  assert.equal(await option(STUDIO).getByText(/set up|copied/i).count(), 0);
  await shot("02-selector");
  // Escape closes it and gives the keyboard back to the badge, as the worktree's does.
  await crew.window.keyboard.press("Escape");
  await options().first().waitFor({ state: "detached" });
  await waitFor(() => machine().evaluate((node) => node === document.activeElement), { message: "the badge has the keys again" });

  await choose(STUDIO);
  assert.equal(await notice().count(), 0);
  assert.equal((await field().innerText()).trim(), "Draft the announcement", "what was written stays");
  await shot("03-nothing-to-copy");
});

test("sending sets it up there without a word: one session, on that machine", async () => {
  await field().press("Enter");
  const session = await waitFor(async () => (await sessionsThere(made.id))[0], { message: "the session runs on studio", timeout: 30_000 });
  await composerOf(crew, session).waitFor();
  await crew.window.getByText("Draft the announcement").filter({ visible: true }).first().waitFor();
  assert.equal((await sessionsThere(made.id)).length, 1, "one, however long it waited");
  assert.equal((await sessionsHere(made.id)).length, 0, "none on this Mac");
  assert.notEqual((await listThere()).find((row) => row.id === made.id)!.path, "", "studio has its folder");
  assert.equal((await listHere()).find((row) => row.id === made.id)!.path, "", "this Mac doesn't need one");
  // A started session says where it runs, with nothing to change.
  await crew.window.locator(`[data-status-line][data-session="${session.id}"]`).getByTitle(`Runs on ${STUDIO}`).waitFor();
  assert.equal(await crew.window.locator("[data-machine-fact]:visible").count(), 0);
  await shot("04-started");
});

test("each workspace remembers its own machine", async () => {
  await workspaceMark(crew, "app").click();
  await waitFor(async () => (await machine().innerText()).trim() === "This Mac", { message: "app starts on this Mac" });
  await workspaceMark(crew, NAME).click();
  await composerOf(crew).waitFor();
  await pressChord(crew, `${MOD}+w`);
  await start().waitFor();
  await waitFor(async () => (await machine().innerText()).trim() === STUDIO, { message: "it remembers studio" });
});

test("while the remembered machine is off it starts here, says so, and goes back after", async () => {
  await field().fill("Still writing");
  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await waitFor(async () => (await machine().innerText()).trim() === "This Mac", { message: "this Mac stands in" });
  await notice().getByText(`${STUDIO} is off. This session will start on This Mac.`).waitFor();
  assert.equal((await field().innerText()).trim(), "Still writing");
  await shot("05-remembered-off");

  await machine().click();
  await option(STUDIO).getByText(/^Off/).waitFor();
  assert.equal(await option(STUDIO).getAttribute("aria-disabled"), "true");
  await shot("06-selector-off");
  await option(STUDIO).click({ force: true });
  await options().first().waitFor();
  await crew.window.keyboard.press("Escape");

  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await waitFor(async () => (await machine().innerText()).trim() === STUDIO, { message: "the memory was kept" });
  assert.equal((await field().innerText()).trim(), "Still writing");
});

test("a workspace with repositories not here yet says the first message copies them", async () => {
  const source = await crew.makeRepo("site");
  await crew.git(crew.root, "clone", "--quiet", "--bare", source, `${source}.git`);
  const repos = await crew.request("central_sources", { repos: [{ url: `file://${source}.git` }] });
  // Made on Central with no folder anywhere, so not even this Mac has its repository.
  await crew.request("central_workspace_create", { name: "Website", sources: [], repos });
  await workspaceMark(crew, "Website").click();
  await start().waitFor();
  await notice().getByText("The first message copies this workspace's repositories to This Mac.").waitFor();
  await notice().getByRole("button", { name: "Copy now" }).waitFor();
  await machine().click();
  await option("This Mac").getByText("Not copied yet").waitFor();
  await crew.window.keyboard.press("Escape");
  await shot("14-not-copied");
});

test("a repository that machine can't copy is named, with a way on", async () => {
  const source = await crew.makeRepo("shop");
  await crew.git(crew.root, "clone", "--quiet", "--bare", source, `${source}.git`);
  const gate = path.join(crew.root, "gate");
  // Git's server side of a file:// copy runs through this: it waits while the gate is there.
  const hook = path.join(crew.root, "slow-pack.sh");
  await writeFile(hook, `#!/bin/sh\nwhile [ -e '${gate}' ]; do sleep 0.2; done\nexec "$@"\n`);
  await chmod(hook, 0o755);
  await crew.git(crew.root, "config", "--global", "uploadpack.packObjectsHook", hook);

  const shop = await makeWorkspace("Shop", [{ url: `file://${source}.git` }]);
  await waitFor(async () => (await listHere()).find((row) => row.id === shop.id)?.repos?.[0]?.state === "ready", { message: "this Mac has it" });
  await waitFor(async () => (await listThere()).some((row) => row.id === shop.id), { message: "studio lists it" });

  await writeFile(gate, "");
  await choose(STUDIO);
  await notice().getByText(`The first message copies this workspace's repositories to ${STUDIO}.`).waitFor();
  await notice().getByRole("button", { name: "Copy now" }).click();
  await notice().locator("[data-repo-progress]").first().waitFor();
  await shot("07-setting-up");
  // Sent while the copy is still coming: it waits.
  await field().fill("Count the orders");
  await field().press("Enter");
  await crew.window.waitForTimeout(500);
  assert.equal((await sessionsThere(shop.id)).length, 0, "it waits for the copy");
  await shot("08-send-waiting");
  await rm(gate);
  await waitFor(async () => (await sessionsThere(shop.id)).length === 1, { message: "then it starts, once", timeout: 30_000 });

  await crew.git(crew.root, "config", "--global", "--unset", "uploadpack.packObjectsHook");
  const gone = await crew.makeRepo("ledger");
  await crew.git(crew.root, "clone", "--quiet", "--bare", gone, `${gone}.git`);
  const books = await makeWorkspace("Books", [{ url: `file://${gone}.git` }]);
  await waitFor(async () => (await listHere()).find((row) => row.id === books.id)?.repos?.[0]?.state === "ready", { message: "this Mac has it" });
  await waitFor(async () => (await listThere()).some((row) => row.id === books.id), { message: "studio lists it" });
  await rm(`${gone}.git`, { recursive: true });

  await choose(STUDIO);
  await field().fill("Close the month");
  await notice().getByRole("button", { name: "Copy now" }).click();
  await notice().getByRole("button", { name: "Try again" }).waitFor({ timeout: 30_000 });
  const lacks = notice().getByText(`${STUDIO} has no access to ledger`);
  await lacks.waitFor();
  assert.match((await lacks.locator("xpath=ancestor::div[@title]").getAttribute("title")) ?? "", /file:\/\/.*ledger\.git/);
  await notice().getByRole("button", { name: `Open terminal on ${STUDIO}` }).waitFor();
  assert.equal((await field().innerText()).trim(), "Close the month");
  await shot("09-missing");
  await machine().click();
  await option(STUDIO).getByText(/^Missing/).waitFor();
  await shot("10-selector-missing");
  await crew.window.keyboard.press("Escape");
  // It can still be used.
  await field().press("Enter");
  await waitFor(async () => (await sessionsThere(books.id)).length === 1, { message: "a session starts there", timeout: 30_000 });
});

test("many machines and the smallest window", { skip: !SHOTS }, async () => {
  for (const name of ["Mac mini at the front desk", "gpu-box", "laptop", "build-server-rack-two", "old-imac"]) {
    others.push(await addRemote(crew, name, { direct: true }));
  }
  for (const other of others) await machineIs(crew, other.name, "on");
  const source = await crew.makeRepo("catalogue");
  await crew.git(crew.root, "clone", "--quiet", "--bare", source, `${source}.git`);
  await makeWorkspace("Many machines", [{ url: `file://${source}.git` }]);
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(800, 520));
  await choose(STUDIO);
  await notice().waitFor();
  await shot("11-small-window");
  await machine().click();
  await options().first().waitFor();
  await shot("12-many-machines");
  const search = crew.window.getByRole("textbox", { name: "Search machines" });
  await search.fill("gpu");
  await waitFor(async () => (await options().count()) === 1, { message: "search narrows the list" });
  await search.press("Enter");
  await waitFor(async () => (await machine().innerText()).trim() === "gpu-box", { message: "Enter picks it" });
  await shot("13-small-window-other");
});
