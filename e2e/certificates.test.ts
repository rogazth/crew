// A site whose certificate is not valid stops at the window's own words, and only the person gets past them: the button is over the page, where neither
// its scripts nor a press inside it reach. It is remembered with the site, over a restart, and taken back from the site's card.
//
// The server is this machine's, with a certificate that signs itself, reached at its network address: on loopback any certificate is let by, for the
// servers people develop with.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { bar, html, launchBrowser, loadedPages, openPage, over, prepare, pressInPage, serveWeb, stripIs, type Web } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

const HOST = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((entry) => entry.family === "IPv4" && !entry.internal)?.address;
const skip = HOST ? false : "no network address but loopback";

let crew: Crew;
let web: Web;
let dir: string;
let url = "";

before(async () => {
  if (!HOST) return;
  dir = await mkdtemp(path.join(tmpdir(), "certs-"));
  const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
  await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", `/CN=${HOST}`]);
  const own = { key: await readFile(key), cert: await readFile(cert) };
  web = await serveWeb({ "/page": html("Inside") }, (answer) => createServer(own, answer), "0.0.0.0");
  url = `https://${HOST}:${web.port}/page`;
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await web?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const refused = () => over(crew).getByText("This site may not be who it says");
const kept = async () => JSON.parse((await crew.request<string | null>("settings_get", { key: "browser.cert_exceptions" })) ?? "[]") as string[];
const about = async () => {
  await crew.window.getByRole("button", { name: "About this site" }).click();
  return crew.window.getByRole("dialog", { name: "About this site" });
};

test("it stops there, says so, and nothing in the page gets past it", { skip }, async () => {
  await openPage(crew, url);
  await refused().waitFor();
  await over(crew).getByText("NET::ERR_CERT_AUTHORITY_INVALID").waitFor();
  const card = await about();
  await card.getByText("Its certificate is not valid").waitFor();
  assert.equal(await card.getByRole("combobox").count(), 0, "a page that did not load has nothing to be allowed");
  await crew.window.keyboard.press("Escape");

  const button = (await over(crew).getByRole("button", { name: "Open it anyway" }).boundingBox())!;
  const page = (await crew.window.locator(".pg[data-shown] webview").boundingBox())!;
  assert.equal(await loadedPages(crew), 1);
  await pressInPage(crew, "", button.x + button.width / 2 - page.x, button.y + button.height / 2 - page.y);
  await crew.window.waitForTimeout(500);
  assert.deepEqual(await kept(), []);
  await refused().waitFor();
});

test("opened anyway it loads, and does after a restart, until it is taken back", { skip }, async () => {
  await over(crew).getByRole("button", { name: "Open it anyway" }).click();
  await stripIs(crew, "[Inside]");
  await refused().waitFor({ state: "detached" });
  assert.deepEqual(await kept(), [HOST]);

  crew = await prepare(await crew.restart());
  await stripIs(crew, "[Inside]");
  await waitFor(async () => (await bar(crew, "Reload").count()) === 1, { message: "it loads" });
  assert.equal(await refused().count(), 0);
  const card = await about();
  await card.getByText("You opened it although its certificate is not valid").waitFor();
  await card.getByRole("button", { name: "Do not open it again" }).click();
  await refused().waitFor();
  assert.deepEqual(await kept(), []);
});
