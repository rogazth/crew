// Settings › Machines says which machine is Central, the one that keeps the
// accounts, and changes it. Alone, this Mac names none. Changing it takes the
// accounts along: two connectors signed in on this Mac stay signed in on the new
// Central, with no sign-in asked, and a machine added later joins it. With the old
// one off they are on hold on the new one until it is back. A move cut half way
// says so on every account and ends by itself, the accounts back where they were.
// The connectors are fake MCP servers with their own OAuth (crates/crewd/examples/fake_connector.rs).
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { addRemote, approvingSignIns, launchCrew, openConnectorSettings, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import type { Connector, VaultStatus } from "../src/lib/protocol.ts";

const FAKE = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/examples/fake_connector");
/** `E2E_SHOTS=<dir>` leaves pictures there, with more connectors and a long machine name. */
const SHOTS = process.env.E2E_SHOTS;
const NAMES = SHOTS ? ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda"] : ["Alpha", "Beta"];
const STUDIO = SHOTS ? "studio-machine-in-the-back-office-second-floor-by-the-window" : "studio";

let crew: Crew;
let studio: RemoteDaemon;
let attic: RemoteDaemon;
const fakes: ChildProcess[] = [];

async function fakeService(): Promise<string> {
  const fake = spawn(FAKE, [], { stdio: ["ignore", "pipe", "inherit"] });
  fakes.push(fake);
  return new Promise((resolve, reject) => {
    fake.once("error", reject);
    createInterface({ input: fake.stdout! }).once("line", resolve);
  });
}

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  await crew.window.waitForTimeout(350);
  await crew.window.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

type States = Record<string, string>;
const statesOf = (connectors: Connector[]): States => Object.fromEntries(connectors.map((c) => [c.name, c.accounts[0]?.state ?? "none"]));
const every = (state: string): States => Object.fromEntries(NAMES.map((name) => [name, state]));
const on = async (remote: RemoteDaemon) => statesOf(await remoteRequest<Connector[]>(remote, "connectors_list"));
const heldBy = async (remote: RemoteDaemon) => (await remoteRequest<VaultStatus>(remote, "vault_status")).grants;

/** Opens a page of Settings from its nav. */
const page = (name: string) => crew.window.getByRole("button", { name, exact: true }).click();
/** Adding a machine reloads the window, which leaves Settings. */
async function machines() {
  await openConnectorSettings(crew);
  await page("Machines");
}
/** The card with the Central badge, and the rest. */
const badge = () => crew.window.getByText("Central", { exact: true });
const central = () => crew.window.getByRole("article").filter({ has: badge() });
const others = () => crew.window.getByRole("article").filter({ hasNot: badge() });
const card = (name: string) => crew.window.getByRole("article").filter({ has: crew.window.getByRole("heading", { name, exact: true }) });
/** The line on Connectors that says where the accounts are, and leads to Machines. */
const keptLine = () => crew.window.getByRole("button", { name: /^Accounts (kept|paused)/ });

/** From a connector's page to the list of them. */
const installed = () => crew.window.getByRole("button", { name: "Go back" }).click();

/** From Machines, picks `name` as Central and leaves the question open. */
async function pick(name: string) {
  const { window } = crew;
  await central().getByRole("button", { name: /^More for/ }).click();
  await window.getByRole("menuitem", { name: "Change Central" }).click();
  const dialog = window.getByRole("dialog", { name: "Change Central" });
  const now = await central().getByRole("heading").innerText();
  await dialog.getByRole("combobox", { name: "Central" }).click();
  await window.getByRole("option").first().waitFor();
  assert.equal(await window.getByRole("option", { name: new RegExp(`^${now}`) }).count(), 0, "the one that is Central now isn't offered");
  await shot(`pick-${name.slice(0, 6)}`);
  await window.getByRole("option", { name: new RegExp(name) }).click();
  await dialog.getByRole("button", { name: "Change" }).click();
  const ask = window.getByRole("alertdialog");
  await ask.waitFor();
  return { dialog, ask };
}

before(async () => {
  // The fake servers are plain http on 127.0.0.1, which crewd's guard refuses otherwise.
  process.env.CREW_CONNECTORS_INSECURE = "1";
  crew = await launchCrew();
  crew.window.setDefaultTimeout(10_000);
  for (const name of NAMES) await crew.request("connector_add", { registryName: null, builtin: null, url: await fakeService(), name });
  await openConnectorSettings(crew);
  for (const name of NAMES) {
    await crew.window.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await crew.window.getByRole("button", { name: "Add an account" }).click();
    await approvingSignIns(crew, async () => {
      await crew.window.getByRole("dialog", { name: `Add an account to ${name}` }).getByRole("button", { name: "Sign in" }).click();
      await waitFor(async () => statesOf(await crew.request<Connector[]>("connectors_list"))[name] === "connected", { message: `${name} signs in` });
    });
    await installed();
  }
});

after(async () => {
  await crew?.close();
  await studio?.stop();
  await attic?.stop();
  for (const fake of fakes) fake.kill();
});

test("alone, this Mac names no Central; a second machine shows which one it is", async () => {
  assert.equal(await keptLine().count(), 0, "Connectors says nothing of where the accounts are");
  await page("Machines");
  await crew.window.getByRole("heading", { name: "Machines", exact: true }).waitFor();
  await crew.window.getByRole("article").waitFor();
  await shot("00-alone");
  assert.equal(await crew.window.getByText("Central").count(), 0);

  studio = await addRemote(crew, STUDIO, { direct: true });
  await machines();
  await others().getByRole("heading", { name: STUDIO }).waitFor();
  assert.equal(await central().count(), 1);
  assert.equal(await central().getByRole("heading", { name: STUDIO }).count(), 0, "this Mac, which had the accounts, is Central");
  await others().getByText("On", { exact: true }).waitFor();
  await waitFor(async () => !(await remoteRequest<VaultStatus>(studio, "vault_status")).holds, { message: "the second machine uses it" });
});

test("a machine Central doesn't know any more says so, and connects again from its card", async () => {
  await shot("00b-badge");
  for (const machine of (await crew.request<VaultStatus>("vault_status")).machines) await crew.request("vault_revoke", { machineId: machine.id });
  const note = card(STUDIO).getByText("It isn’t connected to Central, so it can’t use your accounts");
  await note.waitFor({ timeout: 90_000 });
  await shot("00c-refused");
  await card(STUDIO).getByRole("button", { name: "Connect", exact: true }).click();
  await note.waitFor({ state: "detached" });
  await waitFor(async () => (await remoteRequest<VaultStatus>(studio, "vault_status")).online, { message: "it is on Central again" });
  await card(STUDIO).getByText("On", { exact: true }).waitFor();
});

test("the accounts go along, signed in", async () => {
  await shot("01-two-machines");
  const { dialog, ask } = await pick(STUDIO);
  await ask.getByText("Your accounts move there and stay signed in.").waitFor();
  await shot("02-old-on-confirm");
  await ask.getByRole("button", { name: "Change Central" }).click();
  // Behind the question the dialog is hidden, not gone.
  await ask.waitFor({ state: "detached" });
  await dialog.waitFor({ state: "detached" });
  await central().getByRole("heading", { name: STUDIO }).waitFor();
  assert.deepEqual(await on(studio), every("connected"));
  assert.equal(await heldBy(studio), NAMES.length);
  assert.equal((await crew.request<VaultStatus>("vault_status")).holds, false, "this Mac keeps none");
  // One added now joins the new Central by itself.
  attic = await addRemote(crew, "attic", { direct: true });
  await machines();
  await others().getByRole("heading", { name: "attic" }).waitFor();
  await waitFor(async () => (await remoteRequest<VaultStatus>(attic, "vault_status")).vaultAddress === `127.1:${studio.port}`, {
    message: "the machine added later uses the new Central",
  });
  await shot("03-old-on-after");
  // Connectors says it in one line, which leads back.
  await page("Connectors");
  await crew.window.getByRole("button", { name: `Accounts kept on ${STUDIO}` }).waitFor();
  assert.equal(await crew.window.getByText("Sign in required").count(), 0);
  await shot("03b-connectors");
  await keptLine().click();
  await central().waitFor();
});

test("a move cut half way says so, and the accounts go on where they were", async () => {
  // Attic goes off as the accounts leave for it: the window sends them nowhere.
  await crew.window.exposeFunction("e2eAtticOff", () => attic.stop());
  await crew.window.evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && data.includes('"vault_move_land"')) {
        WebSocket.prototype.send = send;
        void (window as unknown as { e2eAtticOff(): void }).e2eAtticOff();
        return;
      }
      send.call(this, data);
    };
  });
  const { dialog, ask } = await pick("attic");
  await ask.getByRole("button", { name: "Change Central" }).click();
  await ask.getByText(/^attic stopped answering before your accounts finished moving/).waitFor({ timeout: 30_000 });
  await shot("04-cut-confirm");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await central().getByText("Move not finished").waitFor();
  await central().getByText(/^attic stopped answering/).waitFor();
  await shot("05-cut-machines");
  await central().getByRole("status").getByRole("button", { name: "Try again" }).click();
  await central().getByText(/Still no answer/).waitFor({ timeout: 30_000 });
  await shot("06-cut-still-off");
  await page("Connectors");
  await crew.window.getByRole("button", { name: "Accounts paused: move not finished" }).waitFor();
  await crew.window.getByRole("button", { name: /^Alpha.*On hold: waiting for attic/ }).waitFor();
  await shot("07-cut-installed");
  await crew.window.getByRole("button", { name: /^Alpha/ }).click();
  await crew.window.getByRole("region", { name: "Accounts" }).getByText("On hold: waiting for attic").waitFor();
  await shot("07b-cut-account");
  await installed();
  assert.ok((await remoteRequest<VaultStatus>(studio, "vault_status")).moving, "the old vault waits");

  // Back on: the window asks it, and the accounts never got there.
  await attic.start();
  await crew.window.getByRole("button", { name: `Accounts kept on ${STUDIO}` }).waitFor({ timeout: 40_000 });
  assert.equal(await crew.window.getByText("On hold", { exact: false }).count(), 0);
  await waitFor(async () => !(await remoteRequest<VaultStatus>(studio, "vault_status")).moving, { message: "the old vault goes on" });
  assert.deepEqual(await on(studio), every("connected"));
  assert.equal(await heldBy(attic), 0);
});

test("with Central off, its card says so; replaced, the accounts are on hold until it is back", async () => {
  await studio.stop();
  await crew.window.getByRole("button", { name: `Accounts paused: ${STUDIO} is off` }).waitFor({ timeout: 30_000 });
  await keptLine().click();
  await central().getByText(/^Off, last seen /).waitFor();
  await central().getByText("Your accounts are paused until it’s back on").waitFor();
  await shot("08-central-off");
  const { dialog, ask } = await pick("attic");
  await ask.getByText(`${STUDIO} is off, so your accounts will be on hold until it’s back on.`).waitFor();
  await shot("08b-old-off-confirm");
  await ask.getByRole("button", { name: "Change Central" }).click();
  await ask.waitFor({ state: "detached" });
  await dialog.waitFor({ state: "detached" });
  await central().getByRole("heading", { name: "attic" }).waitFor();
  await central().getByText(new RegExp(`^Accounts from ${STUDIO} are on hold`)).waitFor();
  await card(STUDIO).getByText(/^Off, last seen /).waitFor();
  await shot("10-on-hold-machines");
  await page("Connectors");
  await crew.window.getByText(`On hold: waiting for ${STUDIO}`).first().waitFor();
  await shot("09-on-hold-installed");
  await crew.window.getByRole("button", { name: /^Alpha/ }).click();
  const accounts = crew.window.getByRole("region", { name: "Accounts" });
  await accounts.getByText(`On hold: waiting for ${STUDIO}`).waitFor();
  await accounts.getByRole("button", { name: "Sign in" }).waitFor();
  await shot("11-on-hold-account");

  await studio.start();
  await accounts.getByText("On hold", { exact: false }).waitFor({ state: "detached", timeout: 40_000 });
  await waitFor(async () => (await heldBy(studio)) === 0, { message: "the old vault lets go of its accounts" });
  assert.deepEqual(await on(attic), every("connected"));
  assert.equal(await heldBy(attic), NAMES.length);
  await installed();
  await shot("12-back");
});
