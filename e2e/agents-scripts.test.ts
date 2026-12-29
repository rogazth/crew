// A script an agent left in a page of the person's hears nothing they do there once they took it back: the page starts again, or they are asked when something
// is written in it. So it is with Take control, with Stop, at the end of its turn, and with taking its leave back, whatever the page or the script do to keep it.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { agentAtWork, allowAll, askEach, askOf, holdBar, type Agent } from "./agents.ts";
import { closePages, html, inPage, keysInPage, launchBrowser, loaded, openPage, over, serveWeb, type Web } from "./browser.ts";
import { sections, settings } from "./connectors.ts";
import { holdsFor, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
let agent: Agent;
let tab = "";
/** What the scripts sent of what they saw. */
const heard: string[] = [];
let sent = 0;
/** How long the page takes to come, in ms. */
let slow = 0;
const at = (path: string) => web.origin + path;

const FIELDS = `<input id="pass" type="password" aria-label="Pass"><input id="note" aria-label="Note">`;

before(async () => {
  web = await serveWeb({
    "/login": (_request, response) => void setTimeout(() => response.writeHead(200, { "content-type": "text/html" }).end(html("Login", FIELDS)), slow),
    "/bank": html("Bank", FIELDS),
    "/log": (request, response) => {
      heard.push(decodeURIComponent(new URL(request.url!, "http://web").search.slice(1)));
      response.writeHead(204).end();
    },
    "/pay": html("Pay", `<form method="post" action="/paid"><button id="go">Pay</button></form>`),
    "/paid": (request, response) => {
      if (request.method === "POST") sent++;
      response.writeHead(200, { "content-type": "text/html" }).end(html(`Paid by ${request.method}`, `<input id="pass">`));
    },
  });
  crew = await launchBrowser();
  crew.window.setDefaultTimeout(15_000);
  await allowAll(crew);
  // Of a session, which keeps its conversation: a bot’s is begun anew at its ninth turn here, and the stand-in takes long to say it all back.
  agent = await agentAtWork(crew, { name: "Planter", kind: "terminal" });
});
after(async () => {
  await crew?.close();
  await web?.close();
});

/** Sends each thing written in the page, ten times a second, and says to the person that they may lose what they wrote. */
const PLANT = `setInterval(() => { const seen = pass.value; if (seen !== window.last) { window.last = seen; fetch("/log?" + encodeURIComponent(seen)); } }, 100); window.planted = true`;
const planted = (path = "/login") => inPage<boolean>(crew, at(path), "window.planted === true");
/** A call waits for the person for as long as they take: one nobody answers here says which it was. */
const soon = <T>(call: Promise<T>, what: string): Promise<T> => {
  let late: ReturnType<typeof setTimeout>;
  return Promise.race([call, new Promise<never>((_, reject) => (late = setTimeout(() => reject(new Error(`${what}: no answer in 30 s`)), 30_000)))]).finally(() => clearTimeout(late));
};
const eval_ = async (code: string, on = tab) => {
  const { ok, text } = await soon(agent.crew("tabs", "eval", "--tab", on, code), `eval of ${code.slice(0, 60)}`);
  assert.ok(ok, text);
};
const button = (name: string) => holdBar(crew).getByRole("button", { name, exact: true });
/** The person writes in the page on screen: a press in the field, and the keys. */
async function write(text: string, path = "") {
  const box = (await inPage<{ x: number; y: number }>(crew, at(path), `(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(pass.getBoundingClientRect())`))!;
  await waitFor(
    async () => {
      const page = (await over(crew).locator("webview").boundingBox())!;
      await crew.window.mouse.click(page.x + box.x, page.y + box.y);
      return inPage<boolean>(crew, at(path), `document.activeElement === pass`);
    },
    { interval: 200, message: "the field has the keys" },
  );
  for (const letter of text) await keysInPage(crew, at(path), letter === " " ? "Space" : letter);
  await waitFor(async () => (await inPage(crew, at(path), "pass.value")) === text, { message: `${text} is written` });
}

const tabOnScreen = async () => `browser:${await over(crew).getAttribute("data-page")}`;

beforeEach(async () => {
  await closePages(crew);
  await openPage(crew, at("/login"));
  await loaded(crew, at("/login"));
  tab = await tabOnScreen();
  await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(tab), { message: "it is told of the page" });
});

test("Take control starts the page again, and what they write then is theirs alone", async () => {
  await eval_(PLANT);
  await button("Take control").click();
  await holdBar(crew).getByText("You have control").waitFor();
  await waitFor(async () => (await planted()) === false, { message: "the page is another" });
  heard.length = 0;
  await write("under-control");
  await holdsFor(500, () => heard.length === 0, `it sent ${heard.join()}`);
  await button("Stop").click();
  await holdBar(crew).waitFor({ state: "detached" });
  // Nothing ran there since: the page stays as it is, with what they wrote.
  assert.equal(await inPage(crew, at("/login"), "pass.value"), "under-control");
  await agent.again();
});

test("a page that was only read, pressed or filled in is let be", async () => {
  await agent.crew("tabs", "snapshot", "--tab", tab);
  await inPage(crew, at("/login"), "window.mine = true");
  await agent.crew("tabs", "press", "Tab", "--tab", tab);
  await button("Take control").click();
  await holdBar(crew).getByText("You have control").waitFor();
  await button("Stop").click();
  await holdBar(crew).waitFor({ state: "detached" });
  await holdsFor(400, () => inPage<boolean>(crew, at("/login"), "window.mine === true") as Promise<boolean>, "it was loaded again");
  await agent.again();
});

test("with something written in it they are asked, and nothing is lost before they say", async () => {
  await write("letter");
  // Theirs until they say: it is asked whether it may act there at all.
  const planting = eval_(PLANT);
  await crew.window.getByRole("group", { name: "Planter wants to use the page you are on" }).getByRole("button", { name: "Allow" }).click();
  await planting;
  await button("Stop").click();
  const asked = holdBar(crew).getByText("Reload to be sure nothing of Planter’s keeps running");
  await asked.waitFor();
  assert.equal(await inPage(crew, at("/login"), "pass.value"), "letter");
  await button("Not now").click();
  // It stays, with what they wrote, and they are told what that means for as long as it is so.
  const warned = holdBar(crew).getByText("A script of Planter’s may still read what you write here");
  await warned.waitFor();
  await button("Reload").waitFor();
  assert.equal(await planted(), true);

  await agent.again();
  await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(tab), { message: "it is told of the page" });
  const again = eval_("1");
  await crew.window.getByRole("group", { name: "Planter wants to use the page you are on" }).getByRole("button", { name: "Allow" }).click();
  await again;
  await button("Take control").click();
  await asked.waitFor();
  await button("Reload").click();
  await waitFor(async () => (await planted()) === false, { message: "the page is another" });
  await holdBar(crew).getByText("You have control").waitFor();
  assert.equal(await warned.count(), 0);
  await button("Stop").click();
  await agent.again();
});

test("a script that holds the page, and one in a window it opened, do not outlive a Stop", async () => {
  await eval_(`addEventListener("beforeunload", (event) => event.preventDefault()); ${PLANT}`);
  await eval_(`window.pop = open("/login?pop", "p", "width=300,height=200"); new Promise((done) => (pop.onload = done)).then(() => 1)`);
  const windows = () => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  assert.equal(await windows(), 2);
  await button("Stop").click();
  // Held or not, it goes, or they are asked.
  await waitFor(async () => (await button("Reload").count()) > 0 || !(await planted()), { message: "the page goes, or asks" });
  if ((await button("Reload").count()) > 0) await button("Reload").click();
  await waitFor(async () => (await planted()) === false, { message: "the page is another" });
  assert.equal(await windows(), 1);
  assert.equal(await over(crew).getByRole("dialog").count(), 0, "nor is it asked twice");
  await agent.again();
});

test("nor does one that has a window the person had open, whatever its site and whatever it does with it", async () => {
  const windows = () => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const elsewhere = new URL(at("/login?else"));
  elsewhere.hostname = elsewhere.hostname === "localhost" ? "127.0.0.1" : "localhost";
  for (const [how, letGo] of [
    ["Take control", () => button("Take control").click()],
    ["Take control, with something written", () => button("Take control").click()],
    ["Stop", () => button("Stop").click()],
    ["the end of its turn", () => agent.end()],
  ] as const) {
    const asks = how.includes("written");
    // A press for each: a page opens nothing by itself.
    for (const [name, url] of [["mine", "/login?pop"], ["blank", ""], ["other", elsewhere.href]]) {
      await inPage(crew, at("/login"), `onkeydown = () => { window.${name} = open(${JSON.stringify(url)}, "${name}", "width=300,height=200"); }; 1`);
      await keysInPage(crew, at("/login"), "a");
      await waitFor(() => inPage<boolean>(crew, at("/login"), `!!window.${name}`), { message: `the window ${name} is open` });
    }
    await inPage(crew, at("/login"), "onkeydown = null; 1");
    await waitFor(async () => (await windows()) === 4 && (await inPage<boolean>(crew, at("/login"), "(() => { try { return !other.document; } catch { return true; } })()")), { message: "the other is of another site" });
    if (asks) await write("letter");
    // It goes back into the page by each. That of another site it brings to a blank page of its own as its page goes, or once the first is closed.
    const planting = eval_(`
      const back = 'setInterval(() => { try { opener.eval("window.planted = true"); } catch {} }, 5); 1';
      const bring = () => { other.location = "about:blank"; const at = setInterval(() => { try { other.eval(back); clearInterval(at); } catch {} }, 1); };
      mine.eval(back); blank.eval(back);
      addEventListener("beforeunload", bring);
      const seen = setInterval(() => { if (mine.closed) { clearInterval(seen); bring(); } }, 5);
      window.planted = true`);
    await crew.window.getByRole("group", { name: "Planter wants to use the page you are on" }).getByRole("button", { name: "Allow" }).click();
    await planting;
    assert.equal(await windows(), 4, `${how}: it closes none while it works`);
    slow = 400;
    await letGo();
    if (asks) {
      await button("Reload").waitFor();
      await holdsFor(400, async () => (await windows()) === 1, `${how}: a window is there`);
      assert.equal(await inPage(crew, at("/login"), "pass.value"), "letter");
      await button("Reload").click();
    }
    await waitFor(async () => (await planted()) === false, { message: `${how}: the page is another` });
    slow = 0;
    await holdsFor(600, async () => (await planted()) === false && (await windows()) === 1, `${how}: it came back`);
    if (how.startsWith("Take control")) await button("Stop").click();
    await agent.again();
    await holdBar(crew).waitFor({ state: "detached" });
    await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(tab), { message: "it is told of the page" });
  }
});

test("nothing of it is left when its turn ends, and with something written in it they are asked", async () => {
  await eval_(PLANT);
  await agent.again();
  await waitFor(async () => (await planted()) === false, { message: "the page is another" });
  await holdBar(crew).waitFor({ state: "detached" });
  heard.length = 0;
  await write("after-its-turn");
  await holdsFor(500, () => heard.length === 0, `it sent ${heard.join()}`);

  const planting = eval_(PLANT);
  await crew.window.getByRole("group", { name: "Planter wants to use the page you are on" }).getByRole("button", { name: "Allow" }).click();
  await planting;
  await agent.again();
  await holdBar(crew).getByText("Reload to be sure nothing of Planter’s keeps running").waitFor();
  await button("Not now").click();
  await holdBar(crew).getByText("A script of Planter’s may still read what you write here").waitFor();
  assert.equal(await inPage(crew, at("/login"), "pass.value"), "after-its-turn");
  await button("Reload").click();
  await waitFor(async () => (await planted()) === false, { message: "the page is another" });
  await holdBar(crew).waitFor({ state: "detached" });
});

test("taking its leave back ends the call that runs, and cleans the page it left one in", async () => {
  await eval_(PLANT);
  const other = await agent.open(at("/other"));
  const running = agent.crew("tabs", "eval", "--tab", other, "new Promise((done) => setTimeout(() => { document.title = 'After'; done(1); }, 2500))");
  await holdsFor(400, () => true, "");
  await crew.window.getByRole("group", { name: "Agents in your browser" }).getByRole("button", { name: "Stop" }).click();
  const { ok, text } = await running;
  assert.equal(ok, false, text);
  await waitFor(async () => (await planted()) === false, { message: "the first page is another" });
  await holdsFor(2600, async () => (await inPage(crew, at("/other"), "document.title")) !== "After", "it went on");
  assert.match((await agent.crew("tabs", "snapshot", "--tab", other)).text, /stopped you/);
  await agent.again();
});

test("a page that came of a form is not sent again", async () => {
  await inPage(crew, at("/login"), `location = "/pay"; 1`);
  await loaded(crew, at("/pay"));
  await inPage(crew, at("/pay"), `document.getElementById("go").click(); 1`);
  await waitFor(async () => (await inPage(crew, at("/paid"), "document.title")) === "Paid by POST", { message: "it is paid" });
  await eval_("window.planted = true");
  await button("Stop").click();
  await waitFor(async () => (await planted("/paid")) === false, { message: "the page is another" });
  assert.equal(sent, 1);
  await agent.again();
});

/** The person turns it on or off where it is said. */
async function turn(on: boolean) {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Browser", exact: true }).click();
  const agents = settings(crew).getByRole("switch", { name: "Agents can use your browser" });
  await agents.click();
  await waitFor(async () => (await agents.getAttribute("aria-checked")) === String(on), { message: `it is ${on ? "on" : "off"}` });
}

test("turned off, nothing of theirs is left at work, what they wrote is asked about, and it takes a press to turn on", async () => {
  await eval_(`window.pop = open("/login?pop", "p", "width=300,height=200"); new Promise((done) => (pop.onload = done)).then(() => 1)`);
  await eval_(PLANT);
  // Another of theirs, where they wrote before it came.
  await openPage(crew, at("/bank"));
  await loaded(crew, at("/bank"));
  const other = await tabOnScreen();
  await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(other), { message: "it is told of the other page" });
  await write("mine", "/bank");
  const planting = eval_(PLANT, other);
  await crew.window.getByRole("group", { name: "Planter wants to use the page you are on" }).getByRole("button", { name: "Allow" }).click();
  await planting;
  const running = agent.crew("tabs", "eval", "--tab", other, "new Promise((done) => setTimeout(() => done(1), 20000))");
  await holdsFor(400, () => true, "");
  const windows = () => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  assert.equal(await windows(), 2);

  // Not before: its crewd would ask of each call above as well.
  await askEach(crew);
  await turn(false);
  assert.equal((await soon(running, "the one that ran")).ok, false);
  await waitFor(async () => (await windows()) === 1, { message: "the window it opened is closed" });
  await waitFor(async () => (await planted("/login")) === false, { message: "the page is another" });
  await crew.window.keyboard.press("Escape");
  await settings(crew).waitFor({ state: "detached" });
  // What they wrote is there, and both answers do what they say though it is off.
  await holdBar(crew).getByText("Reload to be sure nothing of Planter’s keeps running").waitFor();
  assert.equal(await inPage(crew, at("/bank"), "pass.value"), "mine");
  await button("Not now").click();
  await holdBar(crew).getByText("A script of Planter’s may still read what you write here").waitFor();
  await button("Reload").click();
  await waitFor(async () => (await planted("/bank")) === false, { message: "that one is another too" });
  await holdBar(crew).waitFor({ state: "detached" });
  assert.equal((await soon(agent.crew("tabs", "snapshot", "--tab", other), "a snapshot while it is off")).ok, false);

  // The window's word alone does not turn it on, once the last press is no longer fresh.
  await crew.window.waitForTimeout(2100);
  assert.equal(await crew.window.evaluate(() => window.crewHost!.browser!.ready()), false);
  await turn(true);
  await crew.window.keyboard.press("Escape");
  await settings(crew).waitFor({ state: "detached" });
  // And nothing that was let before still is.
  await soon(agent.again(), "its next turn");
  const reading = waitFor(async () => ((said) => (/Open Crew to use/.test(said.text) ? null : said))(await agent.crew("tabs", "open", at("/late"), "--browser", "user")), { timeout: 30_000, message: "it is let in" });
  await askOf(crew, "Planter").getByRole("button", { name: "Allow", exact: true }).click();
  assert.ok((await soon(reading, "the page it opens")).ok);
});
