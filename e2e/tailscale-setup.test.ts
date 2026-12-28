// Settings' Devices on a computer without Tailscale: one press installs it and goes on to sign in, and what it waits for is said where the button was. Its site
// is a server of the test's, and Tailscale and sudo are stand-ins (crates/crew-core/src/phone/tailscale-fake.sh) in the sandbox's own folder: neither the real one
// nor what it publishes is ever touched. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, test } from "node:test";
import { sections, settings } from "./connectors.ts";
import { externalOpens, launchCrew, waitFor, type Crew } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
const SIGN_IN = "https://login.tailscale.com/a/1";
const HTTPS = "https://login.tailscale.com/f/serve?node=n1";
let crew: Crew;
let site: Server;
let page: Server;
/** What its site answers with, once it does. */
let answers: () => Promise<{ status: number; body: string }>;

const at = (name: string) => path.join(crew.root, "tailscale", name);
const put = (name: string, text = "") => writeFile(at(name), text);
const bin = (name: string) => path.join(crew.home, ".local/bin", name);
const tool = async (name: string, script: string) => {
  await writeFile(`${bin(name)}.new`, script);
  await chmod(`${bin(name)}.new`, 0o755);
  await rename(`${bin(name)}.new`, bin(name));
};
const listen = async (server: Server) => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
};
/** Something the test lets go of when it wants. */
const held = () => {
  let release!: () => void;
  const until = new Promise<void>((done) => (release = done));
  return { until, release };
};

const title = () => settings(crew).getByText("Connect your computers and your phone");
const button = (name: string) => settings(crew).getByRole("button", { name, exact: true });
const says = (words: string | RegExp) => settings(crew).getByText(words).waitFor();
const computers = () => settings(crew).getByRole("list", { name: "Computers" });
const dialog = () => crew.window.getByRole("dialog", { name: "On your phone" });
const code = () => dialog().getByRole("img", { name: "Code to scan with your phone" });
const opened = async (url: string) => (await externalOpens(crew)).filter((one) => one === url).length;

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await crew.window.emulateMedia({ colorScheme: "light" });
  await crew.window.waitForTimeout(300);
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
  await writeFile(path.join(SHOTS, `tailscale-${name}.png`), png, "base64");
}

before(async () => {
  site = createServer(async (_request, response) => {
    const { status, body } = await answers();
    response.writeHead(status).end(body);
  });
  page = createServer((_request, response) => response.end());
  process.env.CREW_TAILSCALE_FROM = `http://127.0.0.1:${await listen(site)}`;
  process.env.CREW_PHONE_PORT = String(await listen(page));
  crew = await launchCrew({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
  await mkdir(at("web"), { recursive: true });
  await copyFile(path.join(import.meta.dirname, "../crates/crew-core/src/phone/tailscale-fake.sh"), at("tailscale"));
  await chmod(at("tailscale"), 0o755);
  await tool("loginctl", "#!/bin/sh\nexit 1\n");
  await put("state", "NeedsLogin");
  // The window looks at Tailscale through the app's main: here, at how the stand-in is.
  await crew.app.evaluate(
    ({ ipcMain }, { there, state }) => {
      const { existsSync, readFileSync } = process.getBuiltinModule("node:fs");
      ipcMain.removeHandler("remotes:tailnet");
      ipcMain.handle("remotes:tailnet", () => {
        const now = !existsSync(there) ? "missing" : readFileSync(state, "utf8").trim() === "Running" ? "running" : "signedOut";
        const self = { host: "box", dns: "box.tail1.ts.net", ip: "100.64.0.1", os: "Linux", online: true, self: true, relay: false, reason: null };
        return { state: now, account: now === "running" ? "ana@example.com" : null, message: null, devices: now === "running" ? [self] : [] };
      });
    },
    { there: bin("tailscale"), state: at("state") },
  );
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Devices" }).click();
  await button("Install Tailscale").waitFor();
});

after(async () => {
  await crew?.close();
  site?.close();
  page?.close();
});

test("where nobody can be asked for a password, the command to run is told, and can be left", async () => {
  const was = await title().boundingBox();
  await button("Install Tailscale").click();
  await says("Run this in a terminal");
  await says(/^curl -fsSL https:\/\/tailscale\.com\/install\.sh \| sh/);
  assert.equal(await button("Install Tailscale").count(), 0, "the line is where the button was");
  assert.deepEqual(await title().boundingBox(), was, "nothing around it moves");
  await shot("command");
  await button("Cancel").click();
  await button("Install Tailscale").waitFor();
});

test("what fails is said, with another go and the page it is got from", async () => {
  // From here on, an administrator that takes no password.
  await tool("sudo", '#!/bin/sh\nshift\nexec "$@"\n');
  answers = async () => ({ status: 500, body: "" });
  await button("Install Tailscale").click();
  await says("Couldn’t download Tailscale: its site answered 500");
  await button("Download page").waitFor();
  await shot("failed");
  // What isn't Tailscale's is not run.
  answers = async () => ({ status: 200, body: `#!/bin/sh\ntouch ${at("ran")}\n` });
  await button("Try again").click();
  await says("What was downloaded isn’t Tailscale’s installer, so it wasn’t run");
  await assert.rejects(readFile(at("ran")), "it was run");
});

test("one press installs it and opens where to sign in, once; signed in, the computers are there", async () => {
  const download = held();
  const script = `#!/bin/sh
# Copyright (c) Tailscale Inc & contributors
set -eu
main() {
	while [ ! -e ${at("go")} ]; do sleep 0.02; done
	printf '#!/bin/sh\\nexec "${at("tailscale")}" "$@"\\n' > ${bin("tailscale")}
	chmod 755 ${bin("tailscale")}
}

main
`;
  answers = async () => {
    await download.until;
    return { status: 200, body: script };
  };
  const was = await title().boundingBox();
  const still = async (when: string) => assert.deepEqual(await title().boundingBox(), was, `${when}, nothing around it moves`);
  await button("Try again").click();
  await says("Downloading");
  await still("downloading");
  await button("Cancel").waitFor();
  download.release();
  await says("Installing");
  await still("installing");
  assert.equal(await button("Cancel").count(), 0, "what an administrator runs goes on to its end");
  await put("go");
  await says("Waiting for you to sign in");
  await still("signing in");
  await waitFor(async () => (await opened(SIGN_IN)) === 1, { message: "its page opens by itself" });
  await shot("sign-in");
  // Back here for a while without it, it is the person's turn again.
  await button("Sign in to Tailscale").waitFor();
  await shot("sign-in-again");
  await button("Sign in to Tailscale").click();
  await waitFor(async () => (await opened(SIGN_IN)) === 2, { message: "it opens again" });
  await still("opened again");
  await put("signed");
  await computers().waitFor();
  assert.equal(await opened(SIGN_IN), 2, "it opened only when pressed");
});

test("who is no admin of their Tailscale is given the link of HTTPS to send, and nothing opens", async () => {
  await put("member");
  await button("Show code").click();
  await dialog().getByText("Only a Tailscale admin can turn on HTTPS.").waitFor();
  await dialog().getByRole("button", { name: "Copy link" }).waitFor();
  await shot("not-admin");
  // Turned on by whoever can, it goes on by itself; and its code is not given out until its address opens.
  await tool("no-certificate", "");
  await put("https");
  await dialog().getByText("Getting your code ready").waitFor();
  await shot("getting-ready");
  assert.equal(await code().count(), 0, "there is no code to an address that doesn't open");
  await rm(bin("no-certificate"));
  await code().waitFor();
  await shot("code");
  assert.equal(await opened(HTTPS), 0, "nothing opened");
});
