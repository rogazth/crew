// Settings' Providers: what to fix, what is left of each account, signing in by the browser, a code or a key, the default account, adding one, no provider at all, the workspaces of another,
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
/** What adds a provider, or another account of one. */
const adder = () => crew.window.getByRole("dialog", { name: "Add provider" });
const inAdder = (name: string) => adder().getByRole("button", { name, exact: true });
const look = async (name: string) => {
  // It is in the window's corner, out of the page.
  await crew.window.getByRole("combobox", { name: "Preview" }).click();
  await crew.window.getByRole("option", { name, exact: true }).click();
};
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
  assert.equal(await lead("Claude").getByRole("meter", { name: "Claude, 5 hours, left" }).getAttribute("aria-valuenow"), "62");
  await lead("Claude").getByText("(Max, default)").waitFor();
  await lead("Claude").getByText("62%").waitFor();
  await lead("Claude").getByText(/^Renews /).first().waitFor();
  await rest("Claude").getByText("ana@example.com").waitFor();
  await rest("Claude").getByText("Limit reached").waitFor();
  await rest("Claude").getByText("(Pro)").waitFor();
  // Of a provider with one account there is no default to say, and what one is not signed in to is not here.
  await lead("Codex").getByText("(Plus)").waitFor();
  assert.equal(await page().getByText("Grok").count(), 0);
  assert.equal(await button("Add").count(), 1);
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
  await button("Add").click();
  // Only Claude takes another account, so Codex, which has one, is not offered.
  await adder().getByRole("listitem").filter({ hasText: "Claude" }).getByText("Another account").waitFor();
  assert.equal(await inAdder("Codex").count(), 0);
  await shot("add");
  await inAdder("Grok").click();
  await shot("add-ways");
  await inAdder("In your browser").click();
  await inAdder("Cancel Grok").click();
  await inAdder("Back").click();
  await inAdder("Grok").click();
  await crew.window.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
  await inAdder("In your browser").click();
  await adder().getByText("No connection").waitFor();
  await crew.window.evaluate(() => Reflect.deleteProperty(navigator, "onLine"));
  await inAdder("Try Grok again").click();
  await adder().getByText("KXQF-RTWB").waitFor();
  await shot("add-waiting");
  await lead("Grok").getByText("SuperGrok").waitFor();
  await lead("Grok").getByText("ana@acme.com").waitFor();
  await adder().waitFor({ state: "detached" });
});

test("a code brought by hand, and one that is wrong", async () => {
  await button("Add").click();
  await inAdder("Claude").click();
  await inAdder("In your browser").click();
  await inAdder("Enter a code").click();
  const code = adder().getByRole("textbox", { name: "Code" });
  await code.fill("abc");
  await code.press("Enter");
  await adder().getByText("That code did not work").waitFor();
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
  // The one that is the default has nothing to make.
  await button("More for ana@acme.com").first().click();
  await crew.window.getByRole("menuitem", { name: "Sign in again" }).waitFor();
  assert.equal(await crew.window.getByRole("menuitem", { name: "Make default" }).count(), 0);
  await crew.window.keyboard.press("Escape");
  await button("More for ana@example.com").click();
  await pick("Make default");
  await lead("Claude").getByText("ana@example.com").waitFor();
  await lead("Claude").getByText("(Pro, default)").waitFor();
  assert.equal(await page().getByText("default)").count(), 1);
  await button("More for ana@studio.example.com").click();
  await pick("Sign out");
  await crew.window.getByText("Sign out ana@studio.example.com?").waitFor();
  assert.equal(await rest("Claude").count(), 2);
  await pick("Sign out");
  await waitFor(async () => (await rest("Claude").count()) === 1, { message: "it is gone" });
});

test("a key, and how each machine is", async () => {
  await installFakeOpencode(crew);
  // Settings is still open when the window comes back.
  await crew.window.reload();
  await button("Add").click();
  // Grok has an account by now, and takes no other.
  await inAdder("OpenCode").waitFor();
  assert.equal(await inAdder("Grok").count(), 0);
  // It has one way in: it goes to it.
  await inAdder("OpenCode").click();
  const key = adder().getByLabel("API key");
  await key.fill("short");
  await key.press("Enter");
  await adder().getByText("That key did not work").waitFor();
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

test("with no provider there is one thing to do, and what is not installed is put on this machine first", async () => {
  await look("Not installed");
  await look("No providers");
  await page().getByText("Add your first provider").waitFor();
  assert.equal(await button("Add").count(), 1);
  assert.equal(await tray("Claude").count(), 0);
  await shot("none");
  await look("Accounts");
  await button("More for API key").click();
  await pick("Sign out");
  await pick("Sign out");
  await tray("OpenCode").waitFor({ state: "detached" });
  await look("Not installed");
  await button("Add").click();
  await adder().getByRole("listitem").filter({ hasText: "OpenCode" }).getByText("Not installed").waitFor();
  await inAdder("OpenCode").click();
  await adder().getByText("OpenCode is not installed on any machine").waitFor();
  await shot("not-installed");
  await adder().getByRole("button", { name: /^Install on / }).click();
  await adder().getByText(/^Installing on /).waitFor();
  await inAdder("With an API key").click();
  await adder().getByLabel("API key").waitFor();
  await crew.window.keyboard.press("Escape");
  await adder().waitFor({ state: "detached" });
  assert.equal(await tray("OpenCode").count(), 0);
});
