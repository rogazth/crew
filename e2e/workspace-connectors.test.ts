// A workspace's Connectors in its dialog: the accounts it uses, "Add connector" to bring in one the app already has,
// and a way out on each. An account for every workspace taken out of one stays in the others, which the dialog says
// and can undo. A workspace being made picks the same way, and "New connector or account…" goes to Settings ›
// Connectors with the draft waiting, whole, for the next "New workspace". The connector is the fake MCP server of
// connector-workspaces.test.ts (crates/crewd/examples/fake_connector.rs).
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { approvingSignIns, launchCrew, MOD, openConnectorSettings, pressChord, waitFor, workspaceMark, type Crew } from "./harness.ts";
import type { Connector } from "../src/lib/protocol.ts";

const FAKE = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/examples/fake_connector");

let crew: Crew;
let fake: ChildProcess;
let mcpUrl = "";

before(async () => {
  fake = spawn(FAKE, [], { stdio: ["ignore", "pipe", "inherit"] });
  mcpUrl = await new Promise<string>((resolve, reject) => {
    fake.once("error", reject);
    createInterface({ input: fake.stdout! }).once("line", resolve);
  });
  process.env.CREW_CONNECTORS_INSECURE = "1";
  crew = await launchCrew({ repos: ["app", "site"] });
});

after(async () => {
  await crew?.close();
  fake?.kill();
});

const accountOfFake = async () => (await crew.request<Connector[]>("connectors_list", {})).find((c) => c.name === "Fake")?.accounts[0];

test("a workspace adds an account it doesn't use, takes one out, and a draft waits while Settings adds one", async () => {
  const [app, site] = crew.workspaces;
  await crew.request("connector_add", { registryName: null, builtin: null, url: mcpUrl, name: "Fake" });
  const page = crew.window;

  // An account for site alone.
  await openConnectorSettings(crew);
  await page.getByRole("button", { name: /^Fake/ }).click();
  await page.getByRole("button", { name: "Add an account" }).click();
  const add = page.getByRole("dialog", { name: "Add an account to Fake" });
  await add.getByRole("radio", { name: /^Specific workspaces/ }).click();
  await add.getByRole("checkbox", { name: /^site/ }).click();
  const account = await approvingSignIns(crew, async () => {
    await add.getByRole("button", { name: "Sign in" }).click();
    return waitFor(async () => {
      const a = await accountOfFake();
      return a?.state === "connected" ? a : undefined;
    }, { message: "the sign-in lands" });
  });

  // app doesn't use it: its dialog says so, and "Add connector" brings it in.
  await workspaceMark(crew, "app").click();
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  await settings.getByRole("tab", { name: "Connectors" }).click();
  const here = settings.getByRole("region", { name: "Connectors in this workspace" });
  await here.locator("[data-empty]").waitFor();
  await settings.getByRole("button", { name: "Add connector" }).click();
  const picker = page.getByRole("dialog", { name: "Add connector" });
  await picker.getByRole("option", { name: /^Fake/ }).click();
  await waitFor(async () => (await accountOfFake())?.workspaces?.slice().sort().join() === [app!.id, site!.id].sort().join(), { message: "it's for app too" });
  await here.locator(`[data-account="${account.label}"]`).waitFor();

  // Every workspace's: taken out of app, it stays in site and says so, and Undo takes it back.
  await crew.request("account_workspaces_set", { accountId: account.id, workspaces: null });
  await here.getByText("In every workspace", { exact: false }).waitFor();
  await here.getByRole("button", { name: `Remove Fake, ${account.label}` }).click();
  const out = settings.getByRole("status").filter({ hasText: "is out of this workspace" });
  await out.waitFor();
  await waitFor(async () => {
    const now = (await accountOfFake())?.workspaces;
    return Boolean(now && now.includes(site!.id) && !now.includes(app!.id));
  }, { message: "every one but app" });
  await out.getByRole("button", { name: "Undo" }).click();
  await waitFor(async () => (await accountOfFake())?.workspaces === null, { message: "every workspace again" });
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });

  // A workspace being made: takes the account out, then goes to Settings for a new one, and comes back as it was.
  await pressChord(crew, `${MOD}+o`);
  const dialog = page.getByRole("dialog", { name: "New workspace" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Taller");
  await dialog.getByRole("tab", { name: "Connectors" }).click();
  const drafted = dialog.getByRole("region", { name: "Connectors in this workspace" });
  await drafted.getByRole("button", { name: `Remove Fake, ${account.label}` }).click();
  await drafted.locator("[data-empty]").waitFor();
  await dialog.getByRole("button", { name: "Add connector" }).click();
  await page.getByRole("dialog", { name: "Add connector" }).getByRole("option", { name: /^New connector or account/ }).click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();

  await pressChord(crew, `${MOD}+o`);
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("textbox", { name: "Name" }).inputValue(), "Taller", "the name waited");
  assert.equal(await dialog.getByRole("tab", { name: "Connectors" }).getAttribute("aria-selected"), "true", "it opens where it was left");
  await drafted.locator("[data-empty]").waitFor();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await dialog.waitFor({ state: "detached" });
  const taller = await waitFor(async () => (await crew.request<{ id: string; name: string }[]>("workspace_list")).find((w) => w.name === "Taller"), {
    message: "it's made",
  });
  await waitFor(async () => {
    const now = (await accountOfFake())?.workspaces;
    return Boolean(now && !now.includes(taller.id) && now.includes(app!.id) && now.includes(site!.id));
  }, { message: "the account stays out of the new workspace and in the others" });
});
