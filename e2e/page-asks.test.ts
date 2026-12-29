// What a page asks for or does by itself, and what it takes from the person: a press gives one answer, and none reaches this computer or opens tabs unasked.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { after, before, test } from "node:test";
import { bar, goTo, html, inPage, launchBrowser, loaded, openPage, over, pressInPage, serveWeb, strip, stripIs, type Web } from "./browser.ts";
import { agentAtWork, allowAll } from "./agents.ts";
import { waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
/** What people run on their computer: it answers whoever asks. */
let local: Web;

/** A service worker that says what it can open a socket with, and what came of trying. */
const SERVICE = `let tried = "opened"; try { new WebSocket("LOCAL/from-a-worker"); } catch (error) { tried = error.name; } oninstall = () => skipWaiting(); onmessage = (event) => event.source.postMessage([typeof WebSocket, typeof WebTransport, tried].join(" "));`;

before(async () => {
  web = await serveWeb({ "/boxed": html("Boxed", `<iframe id="f" sandbox="allow-scripts allow-same-origin" src="/inner"></iframe>`), "/popup": html("Sign in - Google Accounts"), "/service.js": (_, response) => void response.writeHead(200, { "content-type": "text/javascript" }).end(SERVICE.replace("LOCAL", local.origin.replace("http", "ws"))) });
  local = await serveWeb({ "/shares": html("Shares", `<script>parent.postMessage(typeof SharedWorker, "*")</script>`) }, (answer) => createServer((request, response) => (response.setHeader("access-control-allow-origin", "*"), answer(request, response))));
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
  await local?.close();
});

const at = (path: string) => web.origin + path;
const card = () => over(crew).getByRole("dialog");
const start = (url: string, code: string) => void inPage(crew, url, `void (async () => { ${code} })(); 1`).catch(() => {});
const decided = async () => JSON.parse((await crew.request<string | null>("settings_get", { key: "browser:site-permissions" })) ?? "{}") as Record<string, Record<string, string>>;

test("one double press gives one permission", async () => {
  await openPage(crew, at("/two"));
  await loaded(crew, at("/two"));
  start(at("/two"), `navigator.geolocation.getCurrentPosition(() => {}, () => {}); Notification.requestPermission();`);
  const allow = card().getByRole("button", { name: "Allow" });
  await card().filter({ hasText: "know your location" }).waitFor();
  await waitFor(() => allow.isEnabled());
  const { x, y, width, height } = (await allow.boundingBox())!;
  await crew.window.mouse.dblclick(x + width / 2, y + height / 2, { delay: 40 });
  await card().filter({ hasText: "show notifications" }).waitFor();
  await waitFor(async () => (await decided())[web.origin], { message: "the first is kept" });
  assert.deepEqual((await decided())[web.origin], { geolocation: "allow" });
  await card().getByRole("button", { name: "Block" }).click();
  await card().waitFor({ state: "detached" });
});

test("a page from elsewhere reaches this computer only if it is let", async (t) => {
  const lan = Object.values(networkInterfaces()).flat().find((one) => one && !one.internal && one.family === "IPv4")?.address;
  if (!lan) return t.skip("this computer is in no network");
  const page = createServer((request, response) => {
    if (request.url === "/sign-in") return void response.writeHead(302, { location: `${local.origin}/callback?code=1` }).end();
    response.writeHead(200, { "content-type": "text/html" }).end(html("Elsewhere"));
  });
  await new Promise<void>((resolve) => page.listen(0, lan, resolve));
  t.after(() => (page.close(), page.closeAllConnections()));
  const site = `http://${lan}:${(page.address() as { port: number }).port}`;
  await goTo(crew, `${site}/`);
  await loaded(crew, site);

  const tries = `Promise.all([
    fetch("${local.origin}/read").then((r) => r.text(), () => "no"),
    fetch("${local.origin}/blind", { mode: "no-cors", method: "POST" }).then(() => "yes", () => "no"),
    new Promise((done) => { const ws = new WebSocket("${local.origin.replace("http", "ws")}/socket"); ws.onerror = () => done("no"); ws.onopen = () => done("yes"); }),
    new Promise((done) => { const image = new Image(); image.onerror = () => done("no"); image.src = "http://localhost:${local.port}/image"; }),
  ]).then((all) => JSON.stringify(all))`;
  const first = inPage<string>(crew, site, tries);
  start(site, `const frame = document.createElement("iframe"); frame.src = "${local.origin}/frame"; document.body.append(frame); navigator.sendBeacon("${local.origin}/beacon", "x");`);
  await card().filter({ hasText: `${lan}:` }).filter({ hasText: "wants to reach apps running on this machine" }).waitFor();
  assert.equal(await card().count(), 1);
  assert.equal(local.asked.join(), "");
  await crew.window.screenshot({ path: `${crew.root}/card.png` });
  await card().getByRole("button", { name: "Block" }).click();
  assert.equal(await first, `["no","no","no","no"]`);
  assert.equal(await inPage(crew, site, tries), `["no","no","no","no"]`);
  assert.equal(local.asked.join(), "");
  assert.equal(await card().count(), 0);

  // Its own site says it, and it can be changed there.
  await crew.window.getByRole("button", { name: "About this site" }).click();
  await crew.window.getByRole("combobox", { name: "Apps on this machine" }).click();
  await crew.window.getByRole("option", { name: "Ask" }).click();
  await crew.window.keyboard.press("Escape");
  const second = inPage<string>(crew, site, tries);
  await card().getByRole("button", { name: "Allow" }).click();
  assert.equal(JSON.parse((await second)!)[1], "yes");
  assert.ok(local.asked.includes("/blind"));
  assert.deepEqual((await decided())[site], { "local-apps": "allow" });

  // A sign-in that comes back to an app here is the person going there.
  await crew.request("settings_set", { key: "browser:site-permissions", value: "{}", scope: "device" });
  await inPage(crew, site, `location.href = "/sign-in"; 1`);
  await stripIs(crew, "[/callback]");
  assert.equal(await card().count(), 0);
  // And what runs here talks to what runs here.
  assert.equal(await inPage(crew, local.origin, `fetch("${web.origin}/x", { mode: "no-cors" }).then(() => "yes", () => "no")`), "yes");
  assert.equal(await card().count(), 0);
});

// A worker with no page: its sockets are not seen as they go, so it has none, and there is none that several pages share.
test("a worker of no page does not reach this computer", async () => {
  const socket = `${local.origin.replace("http", "ws")}/from-a-worker`;
  await goTo(crew, at("/workers"));
  await loaded(crew, at("/workers"));
  const shared = `(() => { try { new SharedWorker("data:text/javascript," + encodeURIComponent('new WebSocket("${socket}"); fetch("${local.origin}/from-a-worker")')); return "made"; } catch (error) { return error.name; } })()`;
  assert.equal(await inPage(crew, at("/workers"), shared), "ReferenceError");
  // One of another site has its own process.
  const elsewhere = `new Promise((done) => { const frame = document.createElement("iframe"); frame.src = "http://localhost:${local.port}/shares"; onmessage = (event) => done(event.data); document.body.append(frame); })`;
  assert.equal(await inPage(crew, at("/workers"), elsewhere), "undefined");
  const service = `navigator.serviceWorker.register("/service.js").then(() => new Promise((done) => { navigator.serviceWorker.onmessage = (event) => done(event.data); navigator.serviceWorker.ready.then((it) => it.active.postMessage("say")); }))`;
  assert.equal(await inPage(crew, at("/workers"), service), "undefined undefined ReferenceError");
  assert.ok(!local.asked.includes("/from-a-worker"));
});

// What a page has loaded ahead of a visit goes by no card: it is not loaded at all, and the visit still is.
test("a page loads nothing ahead of a visit", async () => {
  await goTo(crew, at("/ahead"));
  await loaded(crew, at("/ahead"));
  const list = (path: string) => [{ source: "list", urls: [local.origin + path], eagerness: "immediate" }];
  const rules = JSON.stringify({ prefetch: list("/prefetched"), prerender: list("/prerendered") });
  await inPage(crew, at("/ahead"), `const link = document.createElement("link"); link.rel = "prefetch"; link.href = "${local.origin}/linked"; const script = document.createElement("script"); script.type = "speculationrules"; script.textContent = ${JSON.stringify(rules)}; document.head.append(link, script); 1`);
  await crew.window.waitForTimeout(2000);
  assert.deepEqual(local.asked.filter((path) => /^\/(prefetched|prerendered|linked)$/.test(path)), []);
  await inPage(crew, at("/ahead"), `location.href = "${local.origin}/prefetched"; 1`);
  await loaded(crew, `${local.origin}/prefetched`);
});

test("a tab for each press, and the rest is held back in sight", async () => {
  await goTo(crew, at("/flood"));
  await loaded(crew, at("/flood"));
  start(at("/flood"), `setInterval(() => window.open("/ad-" + Math.round(performance.now())), 50); document.onclick = () => { window.open("/one"); window.open("/two"); };`);
  await bar(crew, /tabs were held back/).waitFor();
  assert.equal(await strip(crew), "[/flood]");
  await pressInPage(crew, at("/flood"));
  await waitFor(async () => (await strip(crew)).split(" ").length === 2, { message: "one opened" });
  await crew.window.waitForTimeout(500);
  assert.equal((await strip(crew)).split(" ").length, 2);
  await crew.window.getByRole("tab", { name: "/flood" }).click();
  await bar(crew, /tabs were held back/).click();
  await crew.window.getByRole("dialog", { name: /held back/ }).getByRole("button").first().click();
  await waitFor(async () => (await strip(crew)).split(" ").length === 3, { message: "the one that was asked for opened" });
});

test("a window says whose it is and takes its question with it, and a boxed frame says nothing", async () => {
  await goTo(crew, at("/boxed"));
  await loaded(crew, at("/boxed"));
  await inPage(crew, at("/boxed"), `document.onmousedown = () => void window.open("/popup", "x", "width=400,height=500"); 1`);
  await pressInPage(crew, at("/boxed"));
  const popup = <T>(code: "title" | "ask" | "close") =>
    crew.app.evaluate(({ BrowserWindow }, code) => {
      const found = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().endsWith("/popup"));
      if (code === "ask") void found?.webContents.executeJavaScript("navigator.geolocation.getCurrentPosition(() => {}, () => {}); 1", true);
      if (code === "close") found?.destroy();
      return code === "title" ? (found?.getTitle() ?? "") : "";
    }, code) as Promise<T>;
  await waitFor(async () => (await popup("title")) === `${web.host}: Sign in - Google Accounts`, { message: "its title says its address" });
  await crew.request("settings_set", { key: "browser:site-permissions", value: "{}", scope: "device" });
  await popup("ask");
  await card().filter({ hasText: "know your location" }).waitFor();
  await popup("close");
  await card().waitFor({ state: "detached" });

  await inPage(crew, at("/boxed"), `document.getElementById("f").contentWindow.eval('alert("from the box")'); 1`);
  assert.equal(await card().count(), 0);
});

test("an agent that uses the page can't answer for the person", async () => {
  await allowAll(crew);
  const agent = await agentAtWork(crew, { name: "Personal" });
  // The site may, with the person in it. That is no yes for an agent.
  await crew.request("settings_set", { key: "browser:site-permissions", value: JSON.stringify({ [web.origin]: { geolocation: "allow" } }), scope: "device" });
  await agent.open(at("/asks-it"));
  await crew.window.getByRole("tab", { name: "/asks-it" }).click();
  void agent.crew("tabs", "eval", `navigator.geolocation.getCurrentPosition(() => (document.title = "it got it"), () => {}); 1`);
  const allow = card().getByRole("button", { name: "Allow" });
  await waitFor(() => allow.isEnabled(), { message: "it is asked" });
  // Where the answer is, in its page and by the keys.
  const [button, page] = [(await allow.boundingBox())!, (await over(crew).boundingBox())!];
  const [x, y] = [button.x - page.x + button.width / 2, button.y - page.y + button.height / 2];
  await agent.crew("tabs", "eval", `document.elementFromPoint(${x}, ${y})?.click(); document.querySelectorAll("button").length`);
  for (const key of ["Tab", "Enter", "Space"]) await agent.crew("tabs", "press", key);
  await crew.window.waitForTimeout(500);
  assert.equal(await card().count(), 1);
  assert.equal((await decided())[web.origin]?.geolocation, "allow");
  await card().getByRole("button", { name: "Block" }).click();
  await agent.end();
});
