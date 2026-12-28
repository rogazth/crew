// Settings' Phone: what it gives, the steps to it, which tick themselves, how it is once it is on, and what can be in the way. Tailscale is a
// stand-in (crates/crew-core/src/phone/tailscale-fake.sh): in a sandbox crewd looks for it, and for sudo, in the sandbox's own folder only. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { sections, settings } from "./connectors.ts";
import { externalOpens, launchCrew, waitFor, type Crew } from "./harness.ts";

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

const part = () => settings(crew);
const step = (name: string) => part().getByRole("list", { name: "Steps" }).getByRole("listitem", { name, exact: true });
const button = (name: string | RegExp) => part().getByRole("button", { name, exact: true });
const says = (words: string | RegExp) => part().getByText(words).waitFor();
const press = (name: string | RegExp) => button(name).click();
const code = () => part().getByRole("img", { name: "Code to scan with your phone" });
const status = () => crew.request<{ on: boolean; busy: boolean }>("phone_status");
/** The computer's side is done: it is the phone's turn. */
const phonesTurn = () => step("Tailscale on your phone").getByRole("img", { name: "Code to get Tailscale on your phone" }).waitFor();
const cancel = async () => {
  await press("Cancel");
  await button("Set up").waitFor();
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
  await sections(crew).getByRole("button", { name: "Phone" }).click();
  await button("Set up").waitFor();
});

after(async () => {
  await crew?.close();
  page?.close();
});

/** Each starts with it off, and Tailscale as it should be. */
beforeEach(async () => {
  for (const file of ["leaves", "silent", "signed", "web/443", "web/8443", "web/10443"]) await lose(file);
  await put("state", "Running");
  await put("https");
  await put("operator");
  await inTailscale();
  if (await button("Cancel").count()) await press("Cancel");
  else if (await button("Turn off").count()) await turnOff();
  await waitFor(async () => !(await status()).on && !(await status()).busy, { message: "it is off" });
  await button("Set up").waitFor();
});

async function turnOff() {
  await press("Turn off");
  await crew.window.getByRole("dialog").getByRole("button", { name: "Turn off", exact: true }).click();
  await button("Set up").waitFor();
}

test("set up step by step it says how to open it, and turned off, once asked, it is gone from the tailnet", async () => {
  await says("Your chats and all your machines on your phone");
  await shot("off");
  await press("Set up");
  await phonesTurn();
  await step("Tailscale").getByText("ana@example.com").waitFor();
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), `http://127.0.0.1:${port}`);
  await shot("get-tailscale");
  await step("Tailscale on your phone").getByRole("button", { name: "Continue" }).click();
  await step("Open it there").getByText("https://box.tail1.ts.net").waitFor();
  await says("Tap Share, then Add to Home Screen");
  await shot("open");
  await press("Done");
  await part().getByRole("list", { name: "Machines it reaches" }).getByRole("listitem").first().waitFor();
  await code().waitFor();
  await says("https://box.tail1.ts.net");
  await shot("on");
  // Another one is only its own two steps, and leaving them turns nothing off.
  await press("Add another phone");
  await phonesTurn();
  await press("Cancel");
  await code().waitFor();
  assert.ok((await status()).on);
  // It asks first.
  await press("Turn off");
  await crew.window.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok((await status()).on);
  await turnOff();
  await waitFor(async () => !existsSync(at("web/443")), { message: "it is taken out" });
});

test("a phone that is in the person's Tailscale already ticks its step", async () => {
  await press("Set up");
  await phonesTurn();
  await inTailscale("anas-iphone");
  await step("Tailscale on your phone").getByText("anas-iphone").waitFor();
  await step("Open it there").getByRole("img", { name: "Code to scan with your phone" }).waitFor();
});

test("where something else is already open, it takes another address and leaves that one be", async () => {
  await put("web/443", "http://127.0.0.1:3000");
  await press("Set up");
  await phonesTurn();
  assert.ok(existsSync(at("web/8443")));
  await cancel();
  for (const other of ["8443", "10443"]) await put(`web/${other}`, "http://127.0.0.1:3000");
  await press("Set up");
  await says(/already opens something else/);
  await shot("taken");
  await lose("web/8443");
  await phonesTurn();
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), "http://127.0.0.1:3000");
});

test("HTTPS is turned on in Tailscale's page, and it goes on by itself", async () => {
  await lose("https");
  await press("Set up");
  await step("HTTPS").getByRole("button", { name: "Turn on HTTPS" }).waitFor();
  await shot("https");
  await press("Turn on HTTPS");
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/f/serve?node=n1"), { message: "its page opens" });
  await step("HTTPS").getByText("Waiting for Tailscale").waitFor();
  await put("https");
  await phonesTurn();
});

test("whoever may not change Tailscale is let to once they press, or is told the command", async () => {
  await lose("operator");
  await press("Set up");
  await says(/^Only an administrator can change Tailscale on .+ Run this there, once:$/);
  await says(/^sudo tailscale set --operator=/);
  await shot("permission-terminal");
  // From here on, one that asks for no password.
  await tool("sudo", '#!/bin/sh\nshift\nexec "$@"\n');
  await cancel();
  await press("Set up");
  const allow = button(/^Let .+ change it too$/);
  await allow.waitFor();
  await shot("permission");
  assert.ok(!existsSync(at("operator")), "nothing is changed until it is pressed");
  await allow.click();
  await phonesTurn();
});

test("signed out, turned off, away or not there, it says so and what to do", async () => {
  await put("state", "NeedsLogin");
  await press("Set up");
  await says(/^Tailscale is signed out on /);
  await shot("sign-in");
  await press("Sign in");
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/a/1"), { message: "its page opens" });
  await put("signed");
  await phonesTurn();
  await cancel();

  await put("state", "Stopped");
  await press("Set up");
  await says(/^Tailscale is turned off on /);
  await shot("connect");
  await press("Turn it on");
  await phonesTurn();
  await cancel();

  await put("silent");
  await press("Set up");
  await says(/^Open Tailscale on /);
  await shot("start");
  await lose("silent");
  await phonesTurn();
});

test("what Tailscale refuses is said, and can be tried again", async () => {
  // The next call of `serve` fails, for a reason of its own.
  await tool("tailscale", `#!/bin/sh\n[ "$1 $2" = "serve --bg" ] && { echo 'error: listener already exists for port 443' >&2; exit 1; }\nexec "${at("tailscale")}" "$@"\n`);
  await press("Set up");
  await says("listener already exists for port 443");
  assert.equal((await status()).on, false);
  await shot("failed");
  await tool("tailscale", `#!/bin/sh\nexec "${at("tailscale")}" "$@"\n`);
  await press("Try again");
  await phonesTurn();
});

test("with nothing serving its page it is not given out", async () => {
  await new Promise((done) => page.close(done));
  await press("Set up");
  await says(/^The page your phone opens isn’t running on /);
  await shot("page");
  assert.ok(!existsSync(at("web/443")));
  await new Promise<void>((done) => page.listen(port, "127.0.0.1", done));
  await phonesTurn();
});
