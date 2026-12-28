// The computers in Settings' Devices: the list with this one first, the page of one, and adding one, from the person's Tailscale to its place in the workspace it was wanted
// for. What is done on it over ssh is acted out in the app's main, so each trouble can be had: no ssh leaves the sandbox. The machine itself is
// another crewd. With E2E_REMOTE_CREWD that one is older; with E2E_SHOTS=<dir> it leaves pictures there.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { InstallInput } from "../src/lib/remotes.ts";
import type { Workspace } from "../src/lib/types.ts";
import { sections, settings } from "./connectors.ts";
import { addRemote, enableSsh, externalOpens, launchCrew, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { makeChat, makeService, startService, write } from "./notices.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;
let attic: RemoteDaemon;
let studio: RemoteDaemon;

const page = () => settings(crew);
const ofIt = () => crew.window.getByRole("dialog", { name: "Workspace settings" });
const row = (name: string) => page().getByRole("list", { name: "Computers" }).getByRole("listitem").filter({ hasText: name });
const press = (key: string) => crew.window.keyboard.press(key);
const adding = () => crew.window.getByRole("dialog", { name: "Add computer" });
const next = (name: string) => adding().getByRole("button", { name, exact: true });
/** Those in the person's Tailscale. */
const found = () => adding().getByRole("radio");

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    // Taken by main: over Settings, Playwright's own waits for a frame that never comes under Xvfb.
    const png = await crew.app.evaluate(async ({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]!;
      // The first ones may be of a moment before.
      for (let times = 0; times < 3; times++) {
        webContents.invalidate();
        await webContents.capturePage();
        await new Promise((next) => setTimeout(next, 150));
      }
      return (await webContents.capturePage()).toPNG().toString("base64");
    });
    await writeFile(path.join(SHOTS, `settings2-${name}-${colorScheme}.png`), png, "base64");
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

async function openDevices() {
  if (!(await page().count())) await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Devices" }).click();
  await page().getByRole("heading", { name: "Devices", level: 1 }).waitFor();
}

type Outcome = { fails: string; code: string; at: string; fix?: string } | { waits: true } | { host: string; port: number; token: string };
/** What setting one up comes to from now on. What it was asked with is kept. */
const willBe = (outcome: Outcome) =>
  crew.app.evaluate(({ ipcMain }, now) => {
    const held = globalThis as unknown as { asked: unknown[]; cancelled: number; giveUp?: () => void };
    held.asked ??= [];
    held.cancelled ??= 0;
    for (const channel of ["remotes:install", "remotes:cancel-install"]) ipcMain.removeHandler(channel);
    ipcMain.handle("remotes:cancel-install", () => {
      held.cancelled++;
      held.giveUp?.();
    });
    ipcMain.handle("remotes:install", async (event, input: { name: string; ssh: string; user: string }) => {
      held.asked.push(input);
      const say = (step: object) => event.sender.send("remotes:progress", { ...step, job: "install" });
      const steps = ["reach", "ssh", "existing", "upload", "service", "pair", "clis"];
      for (const id of steps) {
        say({ id, state: "running" });
        await new Promise((done) => setTimeout(done, 30));
        if ("fails" in now && now.at === id) {
          say({ id, state: "error", detail: now.fails, failure: { code: now.code, message: now.fails, hint: "", ...(now.fix && { fix: now.fix }) } });
          throw new Error(now.fails);
        }
        if ("waits" in now && id === "upload") {
          say({ id, state: "running", received: 7_000_000, total: 19_000_000 });
          await new Promise<void>((_, no) => (held.giveUp = () => no(new Error("Cancelled"))));
        }
        say({ id, state: "done", ...(id === "clis" && { detail: "claude, codex" }) });
      }
      const add = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, input: object) => Promise<unknown>> })._invokeHandlers.get("remotes:add")!;
      const { host, port, token } = now as { host: string; port: number; token: string };
      return add(event, { id: "", name: input.name, host, port, user: input.user, ssh: input.ssh, token });
    });
  }, outcome);
const asked = () => crew.app.evaluate(() => (globalThis as unknown as { asked: InstallInput[] }).asked);

before(async () => {
  crew = await launchCrew({ repos: ["app", "site"] });
  crew.window.setDefaultTimeout(15_000);
  await enableSsh(crew);
  attic = await addRemote(crew, "attic", { latencyMs: 5 });
  // Another that Crew does not know yet.
  studio = await addRemote(crew, "studio", { direct: true });
  await crew.request("remote_delete", { id: studio.id });
  // A test that fails with a move under way does not keep the app open: whoever closes it here means to.
  await crew.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () => Promise.resolve({ response: 1, checkboxChecked: false });
  });
  await crew.app.evaluate(({ ipcMain }) => {
    for (const channel of ["remotes:tailnet", "remotes:ssh-hosts"]) ipcMain.removeHandler(channel);
    const device = (host: string, ip: string, more: object = {}) => ({ host, dns: `${host}.example.ts.net`, ip, os: "Linux", online: true, self: false, relay: false, reason: null, ...more });
    ipcMain.handle("remotes:tailnet", () => ({ state: "running", account: "ana@example.com", message: null, devices: [device("this", "127.0.0.2", { self: true }), device("studio", "100.64.0.7"), device("falcon", "100.64.0.8"), device("mini", "100.64.0.10", { os: "macOS", reason: "macOS isn’t supported" }), device("anas-phone", "100.64.0.9", { os: "iOS", reason: "iOS isn’t supported" })] }));
    ipcMain.handle("remotes:ssh-hosts", () => [{ alias: "garage", hostname: "garage.example.com", user: "ana", port: 22 }, { alias: "falcon", hostname: "falcon.example.ts.net", user: "ana", port: 2222 }]);
  });
  await crew.reload();
});
after(async () => {
  await attic?.stop();
  await studio?.stop();
  await crew?.close();
});

test("the list has this one first, and each says how it is and what it runs", async () => {
  await openDevices();
  await row("attic").getByText(/^On, version \d/).waitFor();
  const lines = await page().getByRole("list", { name: "Computers" }).getByRole("listitem").allInnerTexts();
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /ersion \d/);
  assert.match(lines[1]!, /attic/);
  assert.deepEqual(lines.map((line) => /Main computer/.test(line)), [true, false], "the one that keeps everything says so");
  // It is said with its name too, and only of that one.
  assert.equal(await page().getByRole("list", { name: "Computers" }).getByRole("button", { name: /, main computer$/ }).count(), 1);
  // What that is, and where it is changed: under its card, which does not open its page.
  const strip = page().getByRole("list", { name: "Computers" }).getByRole("listitem").first().getByRole("note", { name: "Main computer" });
  await strip.getByText("Keeps your workspaces and connectors. Leave it on.").waitFor();
  await shot("machines");
  for (const name of ["this", "attic"]) {
    const one = name === "attic" ? row("attic") : page().getByRole("list", { name: "Computers" }).getByRole("listitem").first();
    for (const figure of ["CPU", "Memory", "Disk"]) await one.getByRole("meter", { name: figure }).waitFor();
  }
  // There is nothing to change of this one but what it is.
  await page().getByRole("list", { name: "Computers" }).getByRole("listitem").first().getByRole("button").first().click();
  await page().getByRole("heading", { name: "About" }).waitFor();
  assert.equal(await page().getByRole("button", { name: /^More for/ }).count(), 0);
  await press("Escape");
  await row("attic").waitFor();
});

test("the page of one: what is on it, and what it is called and how it is reached, changed", async () => {
  const folder = await crew.makeRepo("orchard");
  await remoteRequest<Workspace>(attic, "workspace_create", { name: "Orchard", path: folder });
  // A window that is loaded again stays in Settings.
  await crew.window.reload();
  await row("attic").getByRole("button", { name: "attic", exact: true }).click();
  await page().getByRole("list", { name: "Workspaces" }).getByText("Orchard").waitFor();
  // Loaded again, it is still the page of that one.
  await crew.window.reload();
  await page().getByRole("heading", { name: "attic", level: 1 }).waitFor();
  await page().getByRole("list", { name: "Workspaces" }).getByText("Orchard").waitFor();
  await shot("machine");
  await page().getByRole("button", { name: "More for attic" }).click();
  await crew.window.getByRole("menuitem", { name: "Restart", exact: true }).waitFor();
  await shot("machine-menu");
  await crew.window.getByRole("menuitem", { name: "Edit" }).click();
  const edit = crew.window.getByRole("dialog", { name: "Edit machine" });
  await edit.getByRole("textbox", { name: "Name" }).fill("The attic");
  await shot("machine-edit");
  await press("Escape");
  await crew.window.getByRole("alertdialog", { name: "Discard changes?" }).getByRole("button", { name: "Keep editing" }).click();
  await edit.getByRole("textbox", { name: "Address" }).fill("-oProxyCommand=x");
  assert.ok(await edit.getByRole("button", { name: "Save" }).isDisabled(), "ssh would take it for something else");
  await edit.getByRole("textbox", { name: "Address" }).fill("127.0.0.1");
  await edit.getByRole("textbox", { name: "Name" }).press("Enter");
  await page().getByRole("heading", { name: "The attic", level: 1 }).waitFor();
  const kept = await crew.request<{ id: string; name: string }[]>("remote_list");
  assert.equal(kept.find(({ id }) => id === attic.id)!.name, "The attic");
  await page().getByRole("button", { name: "Back to Devices" }).click();
  await waitFor(() => row("The attic").getByRole("button", { name: "The attic", exact: true }).evaluate((one) => one === document.activeElement), { message: "the keys are on it" });
});

test("the page of one: what it uses, with what was before, and the services that run on it, stopped from there", async () => {
  await row("The attic").getByRole("button", { name: "The attic", exact: true }).click();
  for (const name of ["CPU", "Memory", "Disk"]) await page().getByRole("group", { name }).getByText(/^\d+%$/).first().waitFor();
  const history = page().getByRole("slider", { name: "CPU, history" });
  await history.focus();
  await press("ArrowLeft");
  assert.match((await history.getAttribute("aria-valuetext"))!, /^\d+% at /);

  const ask = <T>(method: string, params?: object) => remoteRequest<T>(attic, method, params);
  const there = (await ask<Workspace[]>("workspace_list")).find(({ name }) => name === "Orchard")!;
  const chat = await makeChat(ask, there, "Prune");
  await startService(ask, await makeService(ask, there, "Pump", "sleep 300"));
  await write(ask, chat, there.path, "work 60");
  const services = page().getByRole("list", { name: "Services running" });
  await services.getByRole("listitem").filter({ hasText: "Pump" }).getByText("Orchard").waitFor();
  // What is installed there, each with its version.
  const providers = page().getByRole("list", { name: "Providers" });
  await providers.getByRole("listitem", { name: "Claude" }).getByText(/\d+\.\d+/).waitFor();
  // An agent at work there is not listed.
  assert.equal(await page().getByText("Prune").count(), 0);
  await shot("machine-running");
  await services.getByRole("button", { name: "Stop Pump" }).click();
  await services.waitFor({ state: "detached" });
  // With a chat at work there, a restart asks first.
  const restart = async () => {
    await page().getByRole("button", { name: "More for The attic" }).click();
    await crew.window.getByRole("menuitem", { name: "Restart", exact: true }).click();
  };
  const asking = crew.window.getByRole("dialog", { name: "Restart The attic?" });
  await restart();
  await asking.getByText("A chat is at work on The attic").waitFor();
  await shot("machine-restart");
  await press("Escape");
  await asking.waitFor({ state: "detached" });
  await ask("turn_stop", { sessionId: chat.id });
  await press("Escape");
});

test("what goes wrong says what to do, asks for what only the person knows, and is tried again", async () => {
  await openDevices();
  await page().getByRole("button", { name: "Add computer" }).click();
  await found().first().waitFor();
  assert.deepEqual((await found().allInnerTexts()).map((text) => text.split("\n")[0]), ["studio", "falcon", "mini"], "the computers in Tailscale, and no phone");
  assert.ok(await found().last().isDisabled());
  assert.equal(await adding().getByRole("textbox").count(), 0, "there is no address to type");
  await shot("add-choose");
  assert.ok(await next("Continue").isDisabled());

  await willBe({ fails: "ana@falcon: Permission denied (publickey).", code: "auth", at: "ssh", fix: "ssh-copy-id ana@falcon" });
  await found().nth(1).click();
  await next("Continue").click();
  await adding().getByRole("heading", { name: "It refused the sign-in" }).waitFor();
  await adding().getByText("ssh-copy-id ana@falcon").waitFor();
  await shot("add-trouble");
  await adding().getByRole("textbox", { name: "User" }).fill("root");
  await willBe({ fails: "Port 17877 is already in use on that machine", code: "port", at: "service" });
  await next("Try again").click();
  await adding().getByRole("heading", { name: "Its port is taken" }).waitFor();
  await willBe({ fails: "riscv64 is not a Linux architecture this runs on", code: "other", at: "existing" });
  await adding().getByRole("textbox", { name: "Port" }).fill("18000");
  await next("Try again").click();
  await adding().getByRole("heading", { name: "It can’t be set up" }).waitFor();
  const all = await asked();
  assert.deepEqual(all.map(({ ssh, user, port, sshPort, name }) => [ssh, user, port, sshPort, name]), [
    ["falcon", "ana", 17877, undefined, "falcon"],
    ["falcon", "root", 17877, undefined, "falcon"],
    ["falcon", "root", 18000, undefined, "falcon"],
  ]);

  await next("Back").click();
  assert.equal(await found().nth(1).getAttribute("aria-checked"), "true", "it is still the one");
  await willBe({ waits: true });
  const high = async () => (await adding().boundingBox())!.height;
  // It was as high as what failed, and gets there as it moves, which starts a frame later.
  const still = () =>
    adding().evaluate((card) => {
      const box = card.querySelector<HTMLElement>("[data-fade]")!;
      return box.offsetHeight === (box.firstElementChild as HTMLElement).offsetHeight && !box.getAnimations().some((one) => one instanceof CSSTransition);
    });
  await waitFor(still, { message: "it is as high as what can be chosen" });
  const before = await high();
  await next("Continue").click();
  // In one line: what is done now, and how much of it.
  await adding().getByRole("status").getByText("Installing").waitFor();
  await adding().getByText("37%").waitFor();
  assert.equal(await high(), before, "it does not shrink meanwhile");
  await shot("add-setup");
  await press("Escape");
  await adding().waitFor({ state: "detached" });
  await waitFor(() => crew.app.evaluate(() => (globalThis as unknown as { cancelled: number }).cancelled > 0), { message: "it is stopped" });
  assert.equal((await crew.request<unknown[]>("remote_list")).length, 1);
});

test("without Tailscale Devices only offers to install it, and signed out to sign in, in the same place; turned off or with nobody else in it, adding one says what to do, and all goes on by itself", async () => {
  type Net = { state: string; account: string | null; message: string | null; devices: object[] };
  const tailnetIs = (net: Net) =>
    crew.app.evaluate(({ ipcMain }, now) => {
      const held = globalThis as unknown as { tailnet?: unknown };
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers;
      held.tailnet ??= handlers.get("remotes:tailnet");
      if (now) handlers.set("remotes:tailnet", () => now);
    }, net);
  await tailnetIs({ state: "missing", account: null, message: "Tailscale is not installed", devices: [] });
  // It is all there is in Devices, and only the way to it is offered. It is looked for as the page is opened.
  await sections(crew).getByRole("button", { name: "Providers" }).click();
  await page().getByRole("heading", { name: "Providers", level: 1 }).waitFor();
  await openDevices();
  await page().getByText("Connect your computers and your phone").waitFor();
  const nothingElse = async () => {
    assert.equal(await page().getByRole("list", { name: "Computers" }).count(), 0, "no computers");
    assert.equal(await page().getByRole("region", { name: "Your chats on your phone" }).count(), 0, "no banner");
    assert.equal(await page().getByRole("button", { name: "Add computer" }).count(), 0, "nothing to add to");
  };
  const install = page().getByRole("button", { name: "Install Tailscale" });
  const signIn = page().getByRole("button", { name: "Sign in to Tailscale" });
  const title = page().getByText("Connect your computers and your phone");
  await nothingElse();
  await shot("without-tailscale");
  const were = await title.boundingBox();
  await install.click();
  // Nobody can be asked for a password in here. All it goes through is in tailscale-setup.test.ts.
  await page().getByText("Run this in a terminal").waitFor();
  assert.equal(await install.count(), 0, "what is awaited is said where the button was");
  assert.deepEqual(await title.boundingBox(), were, "waiting, nothing moves");
  await page().getByRole("button", { name: "Cancel" }).click();
  await install.waitFor();
  const signedOut = { state: "signedOut", account: null, message: "Tailscale is signed out", devices: [] };
  await tailnetIs(signedOut);
  await signIn.waitFor();
  await nothingElse();
  assert.deepEqual(await title.boundingBox(), were, "only the button's words change");
  await shot("signed-out");
  await tailnetIs({ state: "running", account: "ana@example.com", message: null, devices: [] });
  await page().getByRole("list", { name: "Computers" }).waitFor();
  // Signed out of while it is looked at, it goes back by itself.
  await tailnetIs(signedOut);
  await signIn.waitFor();
  await nothingElse();
  // Only turned off, the computers are there.
  await tailnetIs({ state: "stopped", account: null, message: "Tailscale is not running", devices: [] });
  await page().getByRole("list", { name: "Computers" }).waitFor();
  await page().getByRole("button", { name: "Add computer" }).click();
  await adding().getByRole("heading", { name: "Tailscale is off" }).waitFor();
  await tailnetIs({ state: "running", account: "ana@example.com", message: null, devices: [] });
  await adding().getByRole("heading", { name: "No new computers in your Tailscale network" }).waitFor();
  await adding().getByText("ana@example.com").waitFor();
  await shot("add-alone");
  await next("Add in Tailscale").click();
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/admin/machines"), { message: "Tailscale's own page opens" });
  await crew.app.evaluate(({ ipcMain }) => {
    (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers.set("remotes:tailnet", (globalThis as unknown as { tailnet: unknown }).tailnet);
  });
  // What is not in the list is told how to get there.
  await found().first().waitFor();
  await next("Add in Tailscale").waitFor();
  await press("Escape");
  await adding().waitFor({ state: "detached" });
});

test("one that is new is wanted for a workspace: it is there once it is in Crew, without asking twice", async () => {
  await press("Escape");
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Workspace settings" }).click();
  await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Machines" }).click();
  await ofIt().getByRole("button", { name: "Add", exact: true }).click();
  await shot("ws-machines-add");
  await crew.window.getByRole("dialog", { name: "Add", exact: true }).getByRole("option", { name: "New machine" }).click();
  // Out of it is back where it was wanted.
  await adding().getByRole("button", { name: "Close" }).click();
  await ofIt().waitFor();
  await ofIt().getByRole("button", { name: "Add", exact: true }).click();
  await crew.window.getByRole("dialog", { name: "Add", exact: true }).getByRole("option", { name: "New machine" }).click();
  await found().first().waitFor();
  await willBe({ host: "127.1", port: studio.port, token: studio.token });
  await adding().getByRole("radio", { name: /^studio/ }).click();
  await next("Continue").click();
  await adding().getByRole("heading", { name: "studio is ready" }).waitFor();
  await adding().getByRole("list", { name: "Agents" }).getByText("Codex").waitFor();
  await adding().getByRole("textbox", { name: "Name" }).fill("The studio");
  await next("Add to app").waitFor();
  await waitFor(async () => !(await next("Add to app").getAttribute("aria-busy")), { message: "it knows the workspaces", timeout: 60_000 });
  await shot("add-ready");
  await next("Add to app").click();
  await ofIt().getByRole("listitem").filter({ hasText: "The studio" }).waitFor({ timeout: 30_000 });
  await waitFor(async () => !(await ofIt().getByText("Setting up").count()), { message: "it is set up", timeout: 30_000 });
  await shot("ws-machines");
  if (!process.env.E2E_REMOTE_CREWD) await waitFor(async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).find(({ name }) => name === "app")?.path, { message: "and it has the workspace", timeout: 30_000 });
});

test("one that is off says so, comes back when it does, and is removed once it is asked", async () => {
  await press("Escape");
  await openDevices();
  await attic.stop();
  await row("The attic").getByText(/^Off/).waitFor({ timeout: 30_000 });
  await shot("machines-off");
  await row("The attic").getByRole("button", { name: "The attic", exact: true }).click();
  await page().getByRole("button", { name: "Try again" }).waitFor();
  await page().getByRole("button", { name: "More for The attic" }).click();
  await crew.window.getByRole("menuitem", { name: "Remove" }).click();
  await crew.window.getByText("Its chats and files stay.", { exact: false }).waitFor();
  await shot("machine-remove");
  await crew.window.getByRole("menuitem", { name: "Remove" }).click();
  await row("The studio").waitFor();
  await row("The attic").waitFor({ state: "detached" });
  assert.deepEqual((await crew.request<{ name: string }[]>("remote_list")).map(({ name }) => name), ["The studio"]);
  // With no chat at work there, a restart asks nothing.
  await row("The studio").getByRole("button", { name: "The studio", exact: true }).click();
  const more = page().getByRole("button", { name: "More for The studio" });
  await more.click();
  await crew.window.getByRole("menuitem", { name: "Restart", exact: true }).click();
  await waitFor(async () => (await more.isDisabled()), { message: "it restarts" });
  assert.equal(await crew.window.getByRole("dialog", { name: "Restart The studio?" }).count(), 0);
  await waitFor(() => more.isEnabled(), { message: "it is back", timeout: 30_000 });
});

test("the main computer is changed: which one, how it goes, and a move that was cut short is finished", async () => {
  const look = async (name: string) => {
    // Also over a dialog, which hides all else from who hears the page.
    await crew.window.getByRole("combobox", { name: "Preview", includeHidden: true }).click();
    await crew.window.getByRole("option", { name, exact: true, includeHidden: true }).click();
  };
  const moving = crew.window.getByRole("dialog", { name: "Change main computer" });
  const radio = (name: RegExp) => moving.getByRole("radio", { name });
  const make = moving.getByRole("button", { name: "Make main computer" });
  const change = (name: string) => row(name).getByRole("note", { name: "Main computer" }).getByRole("button", { name: "Change" });
  await openDevices();
  const phone = crew.window.getByRole("dialog", { name: "On your phone" });
  const showCode = page().getByRole("button", { name: "Show code" });
  await look("Three computers");
  await showCode.click();
  await phone.getByRole("img", { name: "Code to scan with your phone" }).waitFor();
  await press("Escape");
  await phone.waitFor({ state: "detached" });
  // From the one it is, with nothing chosen for the person.
  await page().getByRole("note", { name: "Main computer" }).getByRole("button", { name: "Change" }).click();
  await radio(/Now/).waitFor();
  assert.ok(await make.isDisabled(), "it is that one already");
  await radio(/^studio/).click();
  await moving.getByText("Your phone gets a new code to scan").waitFor();
  await shot("central-ask");
  await press("Escape");
  await moving.waitFor({ state: "detached" });

  // From another one, which is chosen then.
  await row("studio").getByRole("button", { name: "studio", exact: true }).click();
  assert.equal(await page().getByRole("note", { name: "Main computer" }).count(), 0);
  await page().getByRole("button", { name: "More for studio" }).click();
  await crew.window.getByRole("menuitem", { name: "Make main computer" }).click();
  await waitFor(() => radio(/^studio/).isChecked(), { message: "studio is chosen" });
  await make.click();
  await moving.getByRole("heading", { name: "Moving to studio" }).waitFor();
  await moving.getByRole("heading", { name: "studio is your main computer" }).waitFor();
  await moving.getByRole("img", { name: "Code to scan with your phone" }).waitFor();
  await moving.getByRole("button", { name: "Done" }).click();
  await moving.waitFor({ state: "detached" });
  await page().getByRole("note", { name: "Main computer" }).getByRole("button", { name: "Change" }).waitFor();
  await page().getByRole("button", { name: "Back to Devices" }).click();
  await change("studio").waitFor();

  // The one that is off can't be chosen, and it is said what stops meanwhile.
  await look("Main computer is off");
  const alert = page().getByRole("alert", { name: "Main computer" });
  await alert.getByText("While studio is off, your connectors are paused").waitFor();
  await alert.getByRole("button", { name: "Change" }).click();
  assert.ok(await radio(/^studio/).isDisabled());
  await press("Escape");
  await moving.waitFor({ state: "detached" });
  // The phone goes through it, and from there it is changed in a dialog in place of that one.
  await showCode.click();
  await phone.getByText("Your main computer, studio, is off.").waitFor();
  await phone.getByRole("button", { name: "Change main computer" }).click();
  await moving.waitFor();
  await phone.waitFor({ state: "detached" });
  await press("Escape");
  await moving.waitFor({ state: "detached" });

  // Under way there is no way out of it: nothing pressed closes it, or does anything under it.
  await look("Moving");
  await moving.getByRole("heading", { name: "Moving to studio" }).waitFor();
  await moving.getByText("Keep the app open until it’s done").waitFor();
  await moving.getByRole("group").getByRole("status").getByText("Moving your workspaces").waitFor();
  // The foot is there still while it goes, and takes no press nor key.
  assert.equal(await moving.locator("button:not([inert] *)").count(), 0, "nothing in it to press");
  const tabs = await crew.window.getByRole("tab", { includeHidden: true }).count();
  for (const key of ["Escape", "ControlOrMeta+k", "ControlOrMeta+t", "ControlOrMeta+w", "ControlOrMeta+,", "ControlOrMeta+1", "Tab", "Shift+Tab"]) await press(key);
  await crew.window.mouse.click(12, 200);
  assert.ok(await moving.evaluate((one) => one.contains(document.activeElement)), "the keys stay in it");
  assert.equal(await crew.window.getByRole("dialog").count(), 1, "nothing else opened");
  assert.equal(await crew.window.getByRole("tab", { includeHidden: true }).count(), tabs);
  // Hidden meanwhile from who hears the page, as all that is under a dialog.
  assert.equal(await crew.window.getByRole("heading", { name: "Devices", includeHidden: true }).count(), 1, "what is under it is as it was");
  await shot("central-moving");

  // Nor is the app closed without a question, once however many times it is told to.
  const asked = await crew.app.evaluate(async ({ app, BrowserWindow, dialog }) => {
    const was = dialog.showMessageBox;
    const said: { message: string; buttons?: string[]; defaultId?: number }[] = [];
    dialog.showMessageBox = (async (...all: unknown[]) => {
      said.push(all.at(-1) as (typeof said)[number]);
      await new Promise((then) => setTimeout(then, 300));
      return { response: 0, checkboxChecked: false };
    }) as typeof was;
    app.quit();
    BrowserWindow.getAllWindows()[0]!.close();
    await new Promise((then) => setTimeout(then, 800));
    dialog.showMessageBox = was;
    return { said, windows: BrowserWindow.getAllWindows().length };
  });
  assert.equal(asked.windows, 1, "it is open still");
  assert.deepEqual(asked.said.map(({ message, buttons, defaultId }) => [message, buttons![defaultId!]]), [["Your main computer is still moving.", "Keep open"]]);

  // One that stops is not left closed in: it is tried again, or left for later, and Devices says so from then on.
  await look("Move stops halfway");
  await moving.waitFor({ state: "detached" });
  await page().getByRole("note", { name: "Main computer" }).getByRole("button", { name: "Change" }).click();
  await radio(/^studio/).click();
  await make.click();
  await moving.getByRole("heading", { name: "Move not finished" }).waitFor();
  const again = moving.getByRole("button", { name: "Try again" });
  await waitFor(() => again.evaluate((one) => one === document.activeElement), { message: "the keys are on it" });
  await crew.window.mouse.click(12, 200);
  assert.equal(await moving.count(), 1, "a press beside it is not the way out");
  await shot("central-stuck");
  await moving.getByRole("button", { name: "Finish later" }).click();
  await moving.waitFor({ state: "detached" });
  await alert.getByText("The move to studio isn’t finished. Your connectors are paused until it is.").waitFor();

  // Taken up again it goes on by itself, also where the app was closed half way.
  await alert.getByRole("button", { name: "Try again" }).click();
  await moving.getByRole("heading", { name: "Moving to studio" }).waitFor();
  await crew.window.reload();
  await moving.getByRole("heading", { name: "Moving to studio" }).waitFor();
  await moving.getByRole("heading", { name: "studio is your main computer" }).waitFor();
  await press("Escape");
  await moving.waitFor({ state: "detached" });
  await crew.window.reload();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).waitFor();
  await crew.window.waitForTimeout(1500);
  assert.equal(await moving.count(), 0, "once over it does not come back");

  // Found stopped, it is what is seen first.
  await openDevices();
  await look("Move not finished");
  await again.click();
  await moving.getByRole("heading", { name: "studio is your main computer" }).waitFor();
  await press("Escape");
  await moving.waitFor({ state: "detached" });
});
