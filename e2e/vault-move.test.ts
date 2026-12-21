// Changing the vault takes the accounts along: two connectors signed in on this
// Mac stay signed in on the machine that becomes the vault, with no sign-in
// asked. With the old vault off they are on hold on the new one until it is
// back. A move cut half way says so and ends by itself, the accounts back where
// they were. The connectors are fake MCP servers with their own OAuth
// (crates/crewd/examples/fake_connector.rs).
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

const vaultLine = () => crew.window.getByRole("button", { name: /^Vault: / });

/** From a connector's page to the list of them. */
const installed = () => crew.window.getByRole("button", { name: "Go back" }).click();

/** Opens the vault's dialog, picks `name` and leaves the question open. */
async function pick(name: string) {
  const page = crew.window;
  if ((await page.getByRole("dialog", { name: "Vault" }).count()) === 0) await vaultLine().click();
  const dialog = page.getByRole("dialog", { name: "Vault" });
  await dialog.getByRole("combobox", { name: "Vault" }).click();
  await page.getByRole("option", { name: new RegExp(name) }).click();
  await dialog.getByRole("button", { name: "Change" }).click();
  const ask = page.getByRole("alertdialog");
  await ask.waitFor();
  return { dialog, ask };
}

before(async () => {
  // The fake servers are plain http on 127.0.0.1, which crewd's guard refuses otherwise.
  process.env.CREW_CONNECTORS_INSECURE = "1";
  crew = await launchCrew();
  crew.window.setDefaultTimeout(10_000);
  studio = await addRemote(crew, STUDIO, { direct: true });
  attic = await addRemote(crew, "attic", { direct: true });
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

test("the accounts go along, signed in", async () => {
  await shot("01-installed");
  const { dialog, ask } = await pick(STUDIO);
  await ask.getByText("Your accounts move there and stay signed in.").waitFor();
  await shot("02-old-on-confirm");
  await ask.getByRole("button", { name: "Change vault" }).click();
  // Behind the question the dialog is hidden, not gone.
  await ask.waitFor({ state: "detached" });
  await dialog.waitFor({ state: "detached" });
  await crew.window.getByRole("button", { name: `Vault: ${STUDIO}` }).waitFor();
  assert.deepEqual(await on(studio), every("connected"));
  assert.equal(await heldBy(studio), NAMES.length);
  assert.equal((await crew.request<VaultStatus>("vault_status")).holds, false, "this Mac keeps none");
  assert.equal(await crew.window.getByText("Sign in required").count(), 0);
  await waitFor(async () => (await remoteRequest<VaultStatus>(attic, "vault_status")).vaultAddress === `127.1:${studio.port}`, {
    message: "the other machine uses the new vault",
  });
  await shot("03-old-on-after");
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
  await ask.getByRole("button", { name: "Change vault" }).click();
  await ask.getByText(/^attic stopped answering before your accounts finished moving/).waitFor({ timeout: 30_000 });
  await shot("04-cut-confirm");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByText(/^attic stopped answering/).waitFor();
  await shot("05-cut-dialog");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.getByText(/Still no answer/).waitFor({ timeout: 30_000 });
  await shot("06-cut-still-off");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await crew.window.getByRole("button", { name: "Vault: move not finished" }).waitFor();
  await shot("07-cut-installed");
  assert.ok((await remoteRequest<VaultStatus>(studio, "vault_status")).moving, "the old vault waits");

  // Back on: the window asks it, and the accounts never got there.
  await attic.start();
  await crew.window.getByRole("button", { name: `Vault: ${STUDIO}` }).waitFor({ timeout: 40_000 });
  await waitFor(async () => !(await remoteRequest<VaultStatus>(studio, "vault_status")).moving, { message: "the old vault goes on" });
  assert.deepEqual(await on(studio), every("connected"));
  assert.equal(await heldBy(attic), 0);
});

test("with the old vault off, the accounts are on hold until it is back", async () => {
  await studio.stop();
  await waitFor(
    async () => {
      if ((await crew.window.getByRole("dialog", { name: "Vault" }).count()) === 0) await vaultLine().click();
      return (await crew.window.getByRole("dialog", { name: "Vault" }).getByText("Offline").count()) > 0;
    },
    { message: "the window sees it go", timeout: 30_000 },
  );
  const { dialog, ask } = await pick("attic");
  await ask.getByText(`${STUDIO} is off, so your accounts will be on hold until it’s back on.`).waitFor();
  await shot("08-old-off-confirm");
  await ask.getByRole("button", { name: "Change vault" }).click();
  await ask.waitFor({ state: "detached" });
  await dialog.waitFor({ state: "detached" });
  await crew.window.getByText(`On hold: waiting for ${STUDIO}`).first().waitFor();
  await shot("09-on-hold-installed");
  await vaultLine().click();
  await dialog.getByText(new RegExp(`^Accounts from ${STUDIO} are on hold`)).waitFor();
  await shot("10-on-hold-dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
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
