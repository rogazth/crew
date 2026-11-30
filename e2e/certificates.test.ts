// A page whose certificate is invalid stops at Crew's own error page, and only
// the person gets past it: "Continue" is Crew's, over the page, so neither the
// page's scripts nor a CDP click on the page can press it. Getting past is
// kept (`browser.cert_exceptions`, which the daemon reads for the agents'
// browser too), outlives a restart, and is taken back from the site's card.
//
// The server is this Mac's own, over https with a self-signed certificate,
// reached at its network address: Crew lets loopback past any certificate
// (local dev servers), so 127.0.0.1 would never show the error page.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { launchCrew, stripTabIds, waitFor, type Crew } from "./harness.ts";

const run = promisify(execFile);
const KEY = "browser.cert_exceptions";
const REFUSED = "This site's certificate isn't valid.";
const CODE = "NET::ERR_CERT_AUTHORITY_INVALID";

/** This Mac's first non-loopback IPv4 address, or null on a machine with none. */
function networkAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) if (entry.family === "IPv4" && !entry.internal) return entry.address;
  }
  return null;
}

const HOST = networkAddress();
const skip = HOST ? false : "no network address but loopback, which Crew lets past any certificate";

let crew: Crew;
let server: Server;
let certs = "";
let url = "";

/** A key and a certificate that sign themselves, made with the system's openssl. */
async function selfSigned(dir: string): Promise<{ key: Buffer; cert: Buffer }> {
  const key = path.join(dir, "key.pem");
  const cert = path.join(dir, "cert.pem");
  await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", `/CN=${HOST}`]);
  return { key: await readFile(key), cert: await readFile(cert) };
}

before(async () => {
  if (!HOST) return;
  certs = await mkdtemp(path.join(tmpdir(), "crew-certs-"));
  server = createServer(await selfSigned(certs), (request, response) => {
    if (request.url === "/favicon.ico") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>Behind a bad certificate</title><h1>In</h1>");
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  url = `https://${HOST}:${(server.address() as AddressInfo).port}/page`;
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (certs) await rm(certs, { recursive: true, force: true });
});

async function openPage(target: string): Promise<void> {
  const before = (await stripTabIds(crew)).length;
  await crew.window.getByRole("button", { name: /^New tab/ }).click();
  const field = crew.window.getByRole("combobox", { name: "Open a tab" }).or(crew.window.getByLabel("Open a tab"));
  await field.first().fill(target);
  await crew.window.keyboard.press("Enter");
  await waitFor(async () => (await stripTabIds(crew)).length > before, { message: "a browser tab opens" });
}

/** The hosts kept past their certificate, as the daemon holds them. */
async function exceptions(): Promise<string[]> {
  const raw = await crew.request<string | null>("settings_get", { key: KEY });
  return raw ? (JSON.parse(raw) as string[]) : [];
}

/** Runs `code` in the guest showing the page, or Chromium's error page in its place. */
function inGuest<T = unknown>(code: string): Promise<T> {
  return crew.app.evaluate(
    async ({ webContents }, [origin, source]) => {
      const guest = webContents
        .getAllWebContents()
        .find((wc) => wc.getType() === "webview" && (wc.getURL().startsWith(origin!) || wc.getURL().startsWith("chrome-error:")));
      return guest ? guest.executeJavaScript(source!, true) : null;
    },
    [new URL(url).origin, code],
  ) as Promise<T>;
}

const refusedPage = () => crew.window.getByText(REFUSED, { exact: true }).filter({ visible: true });
const continueButton = () => crew.window.getByRole("button", { name: /^Continue to / });
const chipLabel = () => crew.window.getByText("Not secure", { exact: true }).filter({ visible: true });

async function waitForPage(message: string): Promise<void> {
  await waitFor(async () => (await inGuest<string>("document.title")) === "Behind a bad certificate", { message });
  await refusedPage().waitFor({ state: "detached" });
}

test("a self-signed page stops at Crew's error page, with its code and a not secure chip", { skip }, async () => {
  await openPage(url);
  await refusedPage().waitFor();
  await crew.window.getByText(CODE, { exact: true }).first().waitFor();
  await chipLabel().waitFor();
  await crew.window.getByRole("button", { name: "Site information" }).click();
  const card = crew.window.getByRole("dialog", { name: new URL(url).host });
  await card.getByText("Connection is not secure: this site's certificate isn't valid.").waitFor();
  // A page that never loaded has no permissions to show.
  assert.equal(await card.getByRole("combobox").count(), 0);
  await crew.window.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
});

test("neither the page's scripts nor a CDP click on it can press Continue", { skip }, async () => {
  await continueButton().waitFor();
  // The control is not in the guest's document, whatever the page looks for.
  const found = await inGuest<string[]>(
    `[...document.querySelectorAll("button, a, [role=button]")].map((el) => el.textContent ?? "").filter((text) => /continue/i.test(text))`,
  );
  assert.deepEqual(found ?? [], []);
  await inGuest(`for (const el of document.querySelectorAll("*")) el.click?.()`);

  // A click sent to the page through CDP, where the button sits on screen, lands in the page alone.
  const button = await continueButton().boundingBox();
  const page = await crew.window.locator("webview:visible").first().boundingBox();
  assert.ok(button && page, "the button and the page are on screen");
  const at = { x: button.x + button.width / 2 - page.x, y: button.y + button.height / 2 - page.y };
  await crew.app.evaluate(async ({ webContents }, point) => {
    const guest = webContents.getAllWebContents().find((wc) => wc.getType() === "webview" && wc.getURL().startsWith("chrome-error:"))
      ?? webContents.getAllWebContents().find((wc) => wc.getType() === "webview");
    if (!guest) throw new Error("no guest");
    const attached = guest.debugger.isAttached();
    if (!attached) guest.debugger.attach("1.3");
    for (const type of ["mousePressed", "mouseReleased"]) {
      await guest.debugger.sendCommand("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
    }
    if (!attached) guest.debugger.detach();
  }, at);

  await new Promise((resolve) => setTimeout(resolve, 1500));
  await refusedPage().waitFor();
  assert.deepEqual(await exceptions(), [], "nothing was kept");
});

test("Continue loads the page, keeps the host, and the chip says not secure", { skip }, async () => {
  await continueButton().click();
  await waitForPage("the page loads past its certificate");
  assert.deepEqual(await exceptions(), [HOST]);
  await chipLabel().waitFor();
  await crew.window.getByRole("button", { name: "Site information" }).click();
  const card = crew.window.getByRole("dialog", { name: new URL(url).host });
  await card.getByText(CODE, { exact: true }).waitFor();
  await card.getByRole("button", { name: "Stop trusting this site's certificate" }).waitFor();
  await crew.window.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
});

test("a restart keeps the exception", { skip }, async () => {
  crew = await crew.restart();
  await waitForPage("the restored tab loads past its certificate");
  await chipLabel().waitFor();
});

test("Stop trusting brings the error page back", { skip }, async () => {
  await crew.window.getByRole("button", { name: "Site information" }).click();
  await crew.window.getByRole("button", { name: "Stop trusting this site's certificate" }).click();
  await refusedPage().waitFor();
  await crew.window.getByText(CODE, { exact: true }).first().waitFor();
  await waitFor(async () => (await exceptions()).length === 0, { message: "the host is no longer kept" });
});
