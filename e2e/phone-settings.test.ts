// Settings' Devices, on a phone: the code it scans, which turns it on by itself, and what can be in the way of it. Tailscale is a
// stand-in (crates/crew-core/src/phone/tailscale-fake.sh): in a sandbox crewd looks for it, and for sudo, in the sandbox's own folder only. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { sections, settings } from "./connectors.ts";
import { externalOpens, launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone } from "./phone.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;
let page: Server;
let port: number;

const at = (name: string) => path.join(crew.root, "tailscale", name);
const put = (name: string, text = "") => writeFile(at(name), text);
const lose = (name: string) => rm(at(name), { force: true });
const tool = async (name: string, script: string) => {
  const file = path.join(crew.home, ".local/bin", name);
  await writeFile(`${file}.new`, script);
  await chmod(`${file}.new`, 0o755);
  await rename(`${file}.new`, file);
};

/** The devices the window finds in Tailscale. */
const inTailscale = (...phones: string[]) =>
  crew.app.evaluate(({ ipcMain }, names) => {
    ipcMain.removeHandler("remotes:tailnet");
    const device = (host: string, os: string, self = false) => ({ host, dns: `${host}.tail1.ts.net`, ip: "100.64.0.7", os, online: true, self, relay: false, reason: null });
    ipcMain.handle("remotes:tailnet", () => ({ state: "running", account: "ana@example.com", message: null, devices: [device("box", "Linux", true), ...names.map((name) => device(name, "iOS"))] }));
  }, phones);

const list = () => settings(crew).getByRole("list", { name: "Computers" });
const inPage = (name: string) => settings(crew).getByRole("button", { name, exact: true });
const banner = () => settings(crew).getByRole("region", { name: "Your chats on your phone" });
const dialog = () => crew.window.getByRole("dialog", { name: "On your phone" });
const button = (name: string | RegExp) => dialog().getByRole("button", { name, exact: true });
const says = (words: string | RegExp) => dialog().getByText(words).waitFor();
const press = (name: string | RegExp) => button(name).click();
const status = () => crew.request<{ on: boolean; busy: boolean }>("phone_status");
const getCode = () => inPage("Show code").click();
const leave = async () => {
  await crew.window.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
};
const code = () => dialog().getByRole("img", { name: "Code to scan with your phone" }).waitFor();
const isOff = (message: string) => waitFor(async () => !(await status()).on && !(await status()).busy, { message });
const hasTheKeys = (name: string) => waitFor(() => inPage(name).evaluate((one) => one === document.activeElement), { message: `the keys are on ${name}` });
/** The window has nothing to turn it off with. */
const undo = async () => {
  if (await dialog().count()) await leave();
  await crew.request("phone_off");
  await isOff("it is off");
  await waitFor(() => inPage("Show code").isEnabled(), { message: "its code can be asked for" });
};

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(300);
    // Taken by main: over Settings, Playwright's own waits for a frame that never comes under Xvfb.
    const png = await crew.app.evaluate(async ({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]!;
      // The first ones may be of a moment before.
      for (let times = 0; times < 3; times++) {
        webContents.invalidate();
        await webContents.capturePage();
        await new Promise((next) => setTimeout(next, 120));
      }
      return (await webContents.capturePage()).toPNG().toString("base64");
    });
    await writeFile(path.join(SHOTS, `cel-settings-${name}-${colorScheme}.png`), png, "base64");
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

before(async () => {
  page = createServer((socket) => socket.end());
  await new Promise<void>((done) => page.listen(0, "127.0.0.1", done));
  port = (page.address() as { port: number }).port;
  process.env.CREW_PHONE_PORT = String(port);
  crew = await launchCrew({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
  await mkdir(at("web"), { recursive: true });
  await copyFile(path.join(import.meta.dirname, "../crates/crew-core/src/phone/tailscale-fake.sh"), at("tailscale"));
  await chmod(at("tailscale"), 0o755);
  await tool("sudo", "#!/bin/sh\necho 'sudo: a password is required' >&2\nexit 1\n");
  await tool("loginctl", "#!/bin/sh\nexit 1\n");
  await tool("tailscale", `#!/bin/sh\nexec "${at("tailscale")}" "$@"\n`);
  await put("state", "Running");
  await put("https");
  await put("operator");
  // Before anything is turned on: it is the stand-in that answers.
  await crew.request("phone_status");
  assert.ok(existsSync(at("calls")), "the machine's own Tailscale is not the one asked");
  await inTailscale();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Devices" }).click();
  await waitFor(() => inPage("Show code").isEnabled(), { message: "its code can be asked for" });
});

after(async () => {
  await crew?.close();
  page?.close();
});

/** Each starts with it off, and Tailscale as it should be. The dialog is left first: while it is open it turns it on again by itself. */
beforeEach(async () => {
  if (await dialog().count()) await leave();
  for (const file of ["leaves", "silent", "signed"]) await lose(file);
  await put("state", "Running");
  await put("https");
  await put("operator");
  await inTailscale();
  if ((await status()).on) await crew.request("phone_off");
  await isOff("it is off");
  for (const port of ["443", "8443", "10443"]) await lose(`web/${port}`);
  await waitFor(() => inPage("Show code").isEnabled(), { message: "its code can be asked for" });
});

test("its code is asked for once, which turns it on, and it stays on", async () => {
  await shot("alone");
  assert.equal(await list().getByRole("listitem").count(), 1, "only this computer");
  const seen = async () => ({ at: await banner().boundingBox(), says: await banner().innerText() });
  const was = await seen();
  assert.ok(was.at!.y < (await list().boundingBox())!.y, "it is over the list");
  await getCode();
  await code();
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), `http://127.0.0.1:${port}`);
  await says("https://box.tail1.ts.net");
  await button("Copy address").waitFor();
  await says(/^Your phone needs Tailscale, signed in as/);
  await shot("code");
  await leave();
  await hasTheKeys("Show code");
  assert.ok((await status()).on, "leaving it turns nothing off");
  assert.deepEqual(await seen(), was, "on or off, it is the same");

  await getCode();
  await code();
  await press("Close");
  await dialog().waitFor({ state: "detached" });
  assert.ok((await status()).on);
});

test("a phone in Tailscale is not one of the computers, nor one to add", async () => {
  await inTailscale("anas-iphone");
  await getCode();
  await code();
  await leave();
  await inPage("Add computer").click();
  const adding = crew.window.getByRole("dialog", { name: "Add computer" });
  await adding.getByRole("heading", { name: "No new computers in your Tailscale network" }).waitFor();
  assert.equal(await crew.window.getByText("anas-iphone").count(), 0);
  await crew.window.keyboard.press("Escape");
  await adding.waitFor({ state: "detached" });
  assert.equal(await list().getByRole("listitem").count(), 1, "only this computer");
  await shot("on");
});

test("on the phone it is not offered, on or off", async () => {
  await getCode();
  await code();
  const { page: phone, close } = await openPhone(crew);
  try {
    const on = (name: string) => phone.getByRole("button", { name, exact: true });
    await on("Settings").tap();
    await phone.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Devices", exact: true }).tap();
    const has = async () => {
      await phone.getByRole("heading", { name: "Devices", level: 1 }).waitFor();
      await phone.getByRole("list", { name: "Computers" }).waitFor();
      assert.equal(await phone.getByText("Your chats on your phone").count(), 0);
      assert.equal(await on("Show code").count(), 0);
    };
    await has();
    if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, "cel-settings-on-the-phone.png") });
    await undo();
    await has();
  } finally {
    await close();
  }
});

test("where something else is already open, it takes another address and leaves that one be", async () => {
  await put("web/443", "http://127.0.0.1:3000");
  await getCode();
  await code();
  assert.ok(existsSync(at("web/8443")));
  await undo();
  for (const other of ["8443", "10443"]) await put(`web/${other}`, "http://127.0.0.1:3000");
  await getCode();
  await says(/^The address your phone needs is taken by /);
  await shot("taken");
  await lose("web/8443");
  await code();
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), "http://127.0.0.1:3000");
});

test("HTTPS is turned on in Tailscale's page, and it goes on by itself", async () => {
  const opened = async () => (await externalOpens(crew)).filter((url) => url === "https://login.tailscale.com/f/serve?node=n1");
  await lose("https");
  const said = await banner().innerText();
  await getCode();
  await says(/^Turn on HTTPS in the page that opened\./);
  await waitFor(async () => (await opened()).length === 1, { message: "its page opens by itself" });
  await shot("https");
  // Left, the banner is the same as ever, and what is in the way is said again once it is asked for.
  await leave();
  assert.equal(await banner().innerText(), said);
  await getCode();
  await waitFor(async () => (await opened()).length === 2, { message: "it opens once for each time the code is asked for" });
  // Back here for a while without it, it can be opened again.
  await press("Open Tailscale again");
  await waitFor(async () => (await opened()).length === 3, { message: "it opens again" });
  await put("https");
  await code();
});

test("whoever may not change Tailscale is let to once they press, or is told the command", async () => {
  await lose("operator");
  await getCode();
  await says(/^Only an administrator can change Tailscale/);
  await says(/^sudo tailscale set --operator=/);
  await shot("permission-terminal");
  // From here on, one that asks for no password.
  await tool("sudo", '#!/bin/sh\nshift\nexec "$@"\n');
  await undo();
  await getCode();
  const allow = button(/^Let .+ change it too$/);
  await allow.waitFor();
  await shot("permission");
  assert.ok(!existsSync(at("operator")), "nothing is changed until it is pressed");
  await allow.click();
  await code();
});

test("signed out, turned off, away or not there, it says so and what to do", async () => {
  await put("state", "NeedsLogin");
  await getCode();
  await says(/^Tailscale is signed out on /);
  await shot("sign-in");
  await press("Sign in to Tailscale");
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/a/1"), { message: "its page opens" });
  await put("signed");
  await code();
  await undo();

  await put("state", "Stopped");
  await getCode();
  await says(/^Tailscale is turned off on /);
  await shot("connect");
  await press("Turn it on");
  await code();
  await undo();

  await put("silent");
  await getCode();
  await says(/^Tailscale isn’t running/);
  await shot("start");
  await lose("silent");
  await code();
});

test("what Tailscale refuses is said, and can be tried again", async () => {
  // The next call of `serve` fails, for a reason of its own.
  await tool("tailscale", `#!/bin/sh\n[ "$1 $2" = "serve --bg" ] && { echo 'error: listener already exists for port 443' >&2; exit 1; }\nexec "${at("tailscale")}" "$@"\n`);
  await getCode();
  await says("listener already exists for port 443");
  assert.equal((await status()).on, false);
  await shot("failed");
  await tool("tailscale", `#!/bin/sh\nexec "${at("tailscale")}" "$@"\n`);
  await press("Try again");
  await code();
});

test("with nothing serving its page it is not given out", async () => {
  await new Promise((done) => page.close(done));
  await getCode();
  await says(/^The page your phone opens isn’t running on /);
  await shot("page");
  assert.ok(!existsSync(at("web/443")));
  await new Promise<void>((done) => page.listen(port, "127.0.0.1", done));
  await code();
});
