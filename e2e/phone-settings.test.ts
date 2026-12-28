// Settings' page of the machine that keeps everything: it on the person's phone, turned on and off, and what can be in the way. Tailscale is a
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

const part = () => settings(crew).locator("section").filter({ has: crew.window.getByRole("heading", { name: "Phone", exact: true }) });
const turn = () => part().getByRole("switch", { name: "Open on your phone" });
const says = (words: string | RegExp) => part().getByText(words).waitFor();
const press = (name: string) => part().getByRole("button", { name, exact: true }).click();
const ready = () => part().getByRole("img", { name: "Code to scan with your phone" }).waitFor();
const on = () => turn().getAttribute("aria-checked");

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await part().scrollIntoViewIfNeeded();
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

async function narrowed(then: () => Promise<void>) {
  const size = (width: number) => crew.app.evaluate(({ BrowserWindow }, wide) => BrowserWindow.getAllWindows()[0]!.setContentSize(wide, 800), width);
  const { width } = await crew.window.evaluate(() => ({ width: innerWidth }));
  await size(700);
  await crew.window.waitForTimeout(300);
  const [room, code] = [await part().boundingBox(), await part().getByRole("img", { name: "Code to scan with your phone" }).boundingBox()];
  assert.ok(code!.x + code!.width <= room!.x + room!.width, "it fits where there is little room");
  await then();
  await size(width);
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
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Machines" }).click();
  await settings(crew).getByRole("list", { name: "Machines" }).getByRole("listitem").first().getByRole("button").first().click();
  await part().waitFor();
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
  if ((await on()) === "true") await turn().click();
  await waitFor(async () => (await on()) === "false" && !(await crew.request<{ busy: boolean }>("phone_status")).busy, { message: "it is off" });
});

test("turned on it says how to open it, and turned off it is gone from the tailnet", async () => {
  await shot("off");
  await turn().click();
  await ready();
  await says("https://box.tail1.ts.net");
  await says("ana@example.com");
  await says("Tap Share, then Add to Home Screen");
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), `http://127.0.0.1:${port}`);
  await shot("on");
  await narrowed(() => shot("on-narrow"));
  await turn().click();
  await waitFor(async () => !existsSync(at("web/443")), { message: "it is taken out" });
  await part().getByText("Tap Share").waitFor({ state: "detached" });
});

test("where something else is already open, it takes another address and leaves that one be", async () => {
  await put("web/443", "http://127.0.0.1:3000");
  await turn().click();
  await says("https://box.tail1.ts.net:8443");
  for (const other of ["8443", "10443"]) await put(`web/${other}`, "http://127.0.0.1:3000");
  await turn().click();
  await waitFor(async () => (await on()) === "false", { message: "it is off" });
  await turn().click();
  await says(/already opens something else/);
  await shot("taken");
  await lose("web/8443");
  await ready();
  assert.equal((await readFile(at("web/443"), "utf8")).trim(), "http://127.0.0.1:3000");
});

test("HTTPS is turned on in Tailscale's page, and it goes on by itself", async () => {
  await lose("https");
  await turn().click();
  await says("HTTPS is off in your Tailscale network");
  await shot("https");
  await press("Turn it on");
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/f/serve?node=n1"), { message: "its page opens" });
  await put("https");
  await ready();
});

test("whoever may not change Tailscale is let to once they press, or is told the command", async () => {
  await lose("operator");
  await turn().click();
  await says(/^Only an administrator can change Tailscale on .+ Run this there, once:$/);
  await says(/^sudo tailscale set --operator=/);
  await shot("permission-terminal");
  // From here on, one that asks for no password.
  await tool("sudo", '#!/bin/sh\nshift\nexec "$@"\n');
  await turn().click();
  await waitFor(async () => (await on()) === "false", { message: "it is off" });
  await turn().click();
  const allow = part().getByRole("button", { name: /^Let .+ change it too$/ });
  await allow.waitFor();
  await shot("permission");
  assert.ok(!existsSync(at("operator")), "nothing is changed until it is pressed");
  await allow.click();
  await ready();
});

test("signed out, turned off, away or not there, it says so and what to do", async () => {
  await put("state", "NeedsLogin");
  await turn().click();
  await says(/ is signed out of Tailscale$/);
  await shot("sign-in");
  await press("Sign in");
  await waitFor(async () => (await externalOpens(crew)).includes("https://login.tailscale.com/a/1"), { message: "its page opens" });
  await put("signed");
  await ready();
  await turn().click();
  await waitFor(async () => (await on()) === "false", { message: "it is off" });

  await put("state", "Stopped");
  await turn().click();
  await says(/^Tailscale is turned off on /);
  await shot("connect");
  await press("Turn it on");
  await ready();
  await turn().click();
  await waitFor(async () => (await on()) === "false", { message: "it is off" });

  await put("silent");
  await turn().click();
  await says(/^Tailscale isn’t running/);
  await shot("start");
  await lose("silent");
  await ready();
});

test("what Tailscale refuses is said, and can be tried again", async () => {
  // The next call of `serve` fails, for a reason of its own.
  await tool("tailscale", `#!/bin/sh\n[ "$1 $2" = "serve --bg" ] && { echo 'error: listener already exists for port 443' >&2; exit 1; }\nexec "${at("tailscale")}" "$@"\n`);
  await turn().click();
  await says("listener already exists for port 443");
  assert.equal(await on(), "false");
  await shot("failed");
  await tool("tailscale", `#!/bin/sh\nexec "${at("tailscale")}" "$@"\n`);
  await press("Try again");
  await ready();
});

test("with nothing serving its page it is not given out", async () => {
  await new Promise((done) => page.close(done));
  await turn().click();
  await says(/^Its page isn’t running on /);
  await shot("page");
  assert.ok(!existsSync(at("web/443")));
  await new Promise<void>((done) => page.listen(port, "127.0.0.1", done));
  await ready();
});
