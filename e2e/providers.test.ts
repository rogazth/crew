// Settings' Providers: what to fix, what is left of each account, signing in by the browser, a code or a key, the default account and its star, the workspaces of another,
// the tokens of the last days, and the machines that have it.
// Its accounts are acted out (src/state/providerAccounts.pretend.ts). With E2E_SHOTS=<dir> it leaves pictures there.
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { launchBrowser } from "./browser.ts";
import { sections, settings } from "./connectors.ts";
import { addRemote, installFakeGrok, installFakeOpencode, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;
let attic: RemoteDaemon;

const page = () => settings(crew);
const list = (name: string) => page().getByRole("list", { name, exact: true });
const toFix = () => list("To fix").getByRole("listitem");
/** A provider the person is signed in to. */
const tray = (name: string) => page().getByRole("region", { name, exact: true });
/** The account agents use, and the rest. */
const lead = (provider: string) => tray(provider).getByRole("group");
const rest = (provider: string) => list(`Other accounts of ${provider}`).getByRole("listitem");
const other = (name: string) => list("Other providers").getByRole("listitem").filter({ hasText: name });
const machine = (name: string) => list("Machines").getByRole("listitem").filter({ hasText: name });
const button = (name: string) => page().getByRole("button", { name, exact: true });
const pick = (name: string) => crew.window.getByRole("menuitem", { name }).click();

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await crew.window.screenshot({ path: path.join(SHOTS, `providers-${name}.png`) });
}

/** Machines say what they have when the window comes to them. */
async function come() {
  await crew.reload();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Providers" }).click();
}

before(async () => {
  crew = await launchBrowser({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
  await installFakeGrok(crew);
  attic = await addRemote(crew, "attic");
  await come();
});
after(async () => {
  await attic?.stop();
  await crew?.close();
});

test("what to fix comes first, and signing in again puts it with those that work", async () => {
  await button("Sign in to Codex again").waitFor();
  await toFix().getByText("ana@acme.com").waitFor();
  assert.equal(await tray("Codex").count(), 0);
  await shot("whole");
  await button("Sign in to Codex again").click();
  await toFix().getByText("Finish in your browser").waitFor();
  await lead("Codex").getByText("ana@acme.com").waitFor();
  assert.equal(await toFix().count(), 0);
});

test("each account says what is left of its limits, and a spent one that it is", async () => {
  await lead("Claude").getByText("ana@acme.com").waitFor();
  await lead("Claude").getByRole("img", { name: "Default" }).waitFor();
  assert.equal(await lead("Claude").getByRole("meter", { name: "Claude, 5 hours, left" }).getAttribute("aria-valuenow"), "62");
  await lead("Claude").getByText("(Max)").waitFor();
  await lead("Claude").getByText("62%").waitFor();
  await lead("Claude").getByText(/^Renews /).first().waitFor();
  await rest("Claude").getByText("ana@example.com").waitFor();
  await rest("Claude").getByText("Limit reached").waitFor();
  // Of a provider with one account there is no default to say, and only Claude can have another.
  assert.equal(await lead("Codex").getByRole("img", { name: "Default" }).count(), 0);
  assert.equal(await page().getByRole("button", { name: /^Add account/ }).count(), 1);
});

test("the tokens of a day are read by the arrows", async () => {
  await list("Tokens by provider").getByText("Claude").waitFor();
  const days = page().getByRole("slider", { name: "Tokens by day" });
  assert.match((await days.getAttribute("aria-valuetext"))!, /^Today, \d/);
  await days.focus();
  await days.press("ArrowLeft");
  assert.equal(await days.getAttribute("aria-valuenow"), "28");
});

test("signing in by the browser: cancelled, failed, tried again and done", async () => {
  await button("Sign in to Grok").click();
  await pick("In your browser");
  await button("Cancel Grok").click();
  await button("Sign in to Grok").waitFor();
  await crew.window.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
  await button("Sign in to Grok").click();
  await pick("In your browser");
  await other("Grok").getByText("No connection").waitFor();
  await crew.window.evaluate(() => Reflect.deleteProperty(navigator, "onLine"));
  await button("Try Grok again").click();
  await other("Grok").getByText("KXQF-RTWB").waitFor();
  await lead("Grok").getByText("SuperGrok").waitFor();
  await lead("Grok").getByText("ana@acme.com").waitFor();
});

test("a code brought by hand, and one that is wrong", async () => {
  await button("Add account to Claude").click();
  await button("Enter a code").click();
  const code = page().getByRole("textbox", { name: "Code" });
  await code.fill("abc");
  await code.press("Enter");
  await page().getByText("That code did not work").waitFor();
  await code.fill("a-longer-code");
  await code.press("Enter");
  await rest("Claude").nth(1).getByText("ana@studio.example.com").waitFor();
  await shot("accounts");
});

test("a workspace runs on another account", async () => {
  await button("More for ana@example.com").click();
  await pick("Workspaces");
  const app = crew.window.getByRole("dialog", { name: "Workspaces of ana@example.com" }).getByRole("checkbox").first();
  await app.click();
  await waitFor(async () => (await app.getAttribute("aria-checked")) === "true", { message: "it is picked" });
  await shot("workspaces");
  await crew.window.keyboard.press("Escape");
  await app.waitFor({ state: "detached" });
});

test("the default is another, and an account is signed out once it is asked", async () => {
  await rest("Claude").filter({ hasText: "ana@example.com" }).getByRole("button", { name: "Make default" }).click();
  await lead("Claude").getByText("ana@example.com").waitFor();
  await lead("Claude").getByRole("img", { name: "Default" }).waitFor();
  assert.equal(await page().getByRole("img", { name: "Default" }).count(), 1);
  await button("More for ana@studio.example.com").click();
  await pick("Sign out");
  await crew.window.getByText("Sign out ana@studio.example.com?").waitFor();
  assert.equal(await rest("Claude").count(), 2);
  await pick("Sign out");
  await waitFor(async () => (await rest("Claude").count()) === 1, { message: "it is gone" });
});

test("a key, and how each machine is", async () => {
  // Grok has an account by now, and what no machine has is not on the page.
  await waitFor(async () => (await list("Other providers").count()) === 0, { message: "nothing is left to sign in to" });
  assert.equal(await page().getByText("Other providers").count(), 0);
  await installFakeOpencode(crew);
  // Settings is still open when the window comes back.
  await crew.window.reload();
  await button("Sign in to OpenCode").click();
  const key = page().getByLabel("API key");
  await key.fill("short");
  await key.press("Enter");
  await page().getByText("That key did not work").waitFor();
  await key.fill("not-a-real-key");
  await key.press("Enter");
  await lead("OpenCode").getByText("API key").waitFor();
  await lead("OpenCode").getByText("No known limits").waitFor();
  assert.ok(!(await crew.window.evaluate(() => JSON.stringify(localStorage))).includes("not-a-real-key"), "it is kept nowhere");
  await button("More for API key").click();
  await pick("Machines");
  await waitFor(async () => /Syncing|Ready|Not installed/.test(await machine("attic").innerText()), { message: "it says how it is" });
  await waitFor(async () => !(await page().getByText("Syncing").count()), { message: "it is on them" });
  await shot("opencode");
  await attic.stop();
  await machine("attic").getByText(/^Off/).waitFor({ timeout: 30_000 });
  await shot("machine-off");
  await button("Back to Providers").click();
  await lead("OpenCode").waitFor();
});
