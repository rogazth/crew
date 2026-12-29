// A page of the person's that an agent uses: they watch it live, with who it is on its tab and at its foot, and nothing they press or type reaches it until
// they take it. The agent goes on wherever the tab is, and never takes the keys nor the tab the person is at.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { agentAtWork, allowAll, holdBar, leases, uidOf, type Agent } from "./agents.ts";
import { address, bar, closePages, html, inPage, launchBrowser, loaded, loadedPages, over, panel, serveWeb, strip, stripIs, stripOf, tabNamed, type Web } from "./browser.ts";
import { holdsFor, messageField, MOD, waitFor, wordsOf, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
let agent: Agent;

// A button as large as the page, so a press anywhere on it is one on it, and a field that wants the keys.
const BIG = html(
  "Big",
  `<style>body{margin:0!important} button{display:block;width:100vw;height:60vh}</style>
   <button onclick="document.title = 'Pressed by ' + (window.turn ?? 'nobody')">Big</button><input id="field" aria-label="Field" autofocus>`,
);
const FAR = html("Far", `<div style="height:3000px"></div><button onclick="document.title = 'Reached'">Far down</button>`);

before(async () => {
  web = await serveWeb({ "/big": BIG, "/far": FAR, "/opens": html("Opens", `<a href="/there" target="_blank">Another tab</a><button onclick="window.open('/pop','x','width=300,height=200')">Pop</button>`) });
  crew = await launchBrowser();
  await allowAll(crew);
  agent = await agentAtWork(crew, { name: "Personal" });
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const field = () => messageField(crew.window);
const keysIn = () => crew.window.evaluate(() => document.activeElement?.matches("[data-write]"));
const title = (path: string) => inPage<string>(crew, at(path), "document.title");
const does = async (...args: string[]) => {
  const { ok, text } = await agent.crew("tabs", ...args);
  assert.ok(ok, text);
  return text;
};

beforeEach(async () => {
  await closePages(crew);
  await stripIs(crew, "[New tab]");
  await waitFor(async () => (await leases(crew)).length === 0, { message: "a tab that is closed is held by nobody" });
});

test("it opens beside the chat, and who writes there goes on writing", async () => {
  await field().click();
  await crew.window.keyboard.type("a draft ");
  await agent.open(at("/big"));
  await stripIs(crew, "[Big]");
  await holdBar(crew).getByText("Personal").waitFor();
  assert.equal(await keysIn(), true);
  await crew.window.keyboard.type("goes on");
  assert.equal(await wordsOf(field()), "a draft goes on");
  await field().fill("");

  // Its tab stays as it is when the next one comes, and so does the side they closed.
  await agent.open(at("/far"));
  await stripIs(crew, "[Big] Far");
  await crew.window.getByRole("button", { name: "Hide the right side" }).click();
  await agent.open(at("/other"));
  await holdsFor(400, async () => (await crew.window.getByRole("button", { name: "Show the right side" }).count()) === 1, "it stays closed");
  await crew.window.getByRole("button", { name: "Show the right side" }).click();
  await stripIs(crew, "[Big] Far /other");
});

test("someone who writes on the right side keeps the tab they are in", async () => {
  const search = panel(crew).getByRole("combobox").or(panel(crew).getByRole("textbox")).first();
  await search.click();
  await crew.window.keyboard.type("les");
  await agent.open(at("/big"));
  await stripIs(crew, "[New tab] Big");
  await crew.window.keyboard.type("sons");
  assert.equal(await search.inputValue(), "lessons");
});

test("nothing the person presses or types reaches it, and all of the agent's does", async () => {
  const tab = await agent.open(at("/big"));
  await holdBar(crew).waitFor();
  assert.equal(await stripOf(crew).getByRole("tab").locator("[data-bot-face]").count(), 1, "its face is on the tab");
  for (const name of ["Back", "Reload"]) assert.equal(await bar(crew, name).isDisabled(), true);
  assert.notEqual(await address(crew).getAttribute("readonly"), null);

  const page = (await over(crew).locator("webview").boundingBox())!;
  const press = () => crew.window.mouse.click(page.x + page.width / 2, page.y + page.height / 4);
  await field().click();
  await press();
  await holdBar(crew).getByText("Take control to use it").and(crew.window.locator("[aria-hidden=false]")).waitFor();
  assert.equal(await keysIn(), true, "the keys stay where they were");
  await crew.window.keyboard.type("person");
  await crew.window.keyboard.press(`${MOD}+r`);
  assert.equal(await title("/big"), "Big");
  assert.equal(await inPage(crew, at("/big"), "document.getElementById('field').value"), "");

  // One that takes the keys by itself does not keep them.
  await inPage(crew, at("/big"), "document.getElementById('field').focus(); window.focus(); true");
  await holdsFor(400, async () => (await keysIn()) === true, "the page took the keys");

  await does("eval", "--tab", tab, "window.turn = 'the agent'");
  await does("click", "--tab", tab, await uidOf(agent, tab, 'button "Big"'));
  await stripIs(crew, "[Pressed by the agent]");

  // They write all the while the agent clicks and types: each key goes where it was meant.
  await field().fill("");
  await field().click();
  let typed = "";
  let busy = true;
  const writing = (async () => {
    while (busy) {
      const letter = "abcdefghij"[typed.length % 10]!;
      await crew.window.keyboard.press(letter, { delay: 15 });
      typed += letter;
    }
  })();
  const box = await uidOf(agent, tab, 'textbox "Field"');
  for (let i = 0; i < 5; i++) {
    await does("click", "--tab", tab, box);
    await does("type", "--tab", tab, "agent");
    assert.equal(await inPage(crew, at("/big"), "document.getElementById('field').value"), "agent");
    await inPage(crew, at("/big"), "document.getElementById('field').value = ''; true");
  }
  busy = false;
  await writing;
  // One in a hundred at most, at some sixty a second.
  const got = (await wordsOf(field())).length;
  assert.ok(typed.length > 50 && got >= typed.length * 0.99, `${got} of ${typed.length} letters`);
  await field().fill("");
});

test("they take control at once, hand it back, and stop it", async () => {
  const tab = await agent.open(at("/big"));
  const page = (await over(crew).locator("webview").boundingBox())!;
  const press = () => crew.window.mouse.click(page.x + page.width / 2, page.y + page.height / 4);
  const button = (name: string) => holdBar(crew).getByRole("button", { name, exact: true });
  const uid = await uidOf(agent, tab, 'button "Big"');
  // Whatever it is in the middle of ends there.
  const waiting = agent.crew("tabs", "wait", "Never there", "--tab", tab, "--timeout-s", "30");
  await button("Take control").click();
  await holdBar(crew).getByText("You have control").waitFor();
  assert.match((await waiting).text, /has control of this tab/);
  await inPage(crew, at("/big"), "window.turn = 'the person'; true");
  // The cover may be on screen a frame more than in the document.
  const lands = () => waitFor(async () => (await press(), (await title("/big")) === "Pressed by the person"), { interval: 200, message: "the person's press lands" });
  await lands();
  assert.equal(await bar(crew, "Reload").isDisabled(), false);
  const refused = await agent.crew("tabs", "click", "--tab", tab, uid);
  assert.match(refused.text, /has control of this tab/);
  // Nor does it see what they do there.
  for (const reading of [["snapshot"], ["screenshot"], ["console"], ["wait", "Big", "--timeout-s", "5"]]) assert.match((await agent.crew("tabs", ...reading, "--tab", tab)).text, /has control of this tab/, reading[0]);

  await button("Hand back").click();
  await button("Take control").waitFor();
  assert.match(await does("snapshot", "--tab", tab), /button "Big"/, "it reads again");
  await does("click", "--tab", tab, uid);
  await button("Stop").click();
  await holdBar(crew).waitFor({ state: "detached" });
  assert.equal((await leases(crew)).length, 0);
  const again = await agent.crew("tabs", "snapshot", "--tab", tab);
  assert.match(again.text, /stopped you/i);
  // The page stays, and is the person's.
  await inPage(crew, at("/big"), "document.title = 'Mine'; true");
  await lands();
  await inPage(crew, at("/big"), "document.getElementById('field').focus(); true");
  await crew.window.keyboard.type("z");
  await waitFor(async () => (await inPage(crew, at("/big"), "document.getElementById('field').value")) === "z", { message: "and their keys land" });
  // It is stopped everywhere, for as long as its turn lasts.
  assert.match((await agent.crew("tabs", "open", at("/far"), "--browser", "user")).text, /stopped you/i);
  await agent.again();
});

test("it goes on with its tab out of sight, on the other side, and with the window covered", async () => {
  const [far, big] = [await agent.open(at("/far")), await agent.open(at("/big"))];
  await stripIs(crew, "[Far] Big");
  const works = async (tab: string, path: string, name: string, done: string) => {
    await inPage(crew, at(path), `document.title = "${path}"; window.frames_ = 0; (function tick() { window.frames_++; requestAnimationFrame(tick); })(); true`);
    await does("click", "--tab", tab, await uidOf(agent, tab, name));
    await waitFor(async () => (await title(path)) === done, { message: `${path}: ${done}` });
    assert.match(await does("screenshot", "--tab", tab), /Saved to|\.png/);
    await waitFor(async () => (await inPage<number>(crew, at(path), "window.frames_"))! > 5, { message: `${path} is drawn` });
  };
  const wide = await inPage<number>(crew, at("/far"), "innerWidth");
  assert.equal(await inPage<number>(crew, at("/big"), "innerWidth"), wide, "one out of sight is as wide as one in it");
  await works(big, "/big", 'button "Big"', "Pressed by nobody");
  await works(far, "/far", 'button "Far down"', "Reached");
  assert.equal(await strip(crew), "[/far] Pressed by nobody".replace("/far", "Reached"));

  // To the middle, where the chat stays open, and with the right side closed.
  await tabNamed(crew, "Pressed by nobody").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: /^Move to/ }).click();
  await waitFor(async () => (await strip(crew, "middle")).includes("Pressed by nobody"), { message: "it moves" });
  assert.equal(await loadedPages(crew), 2);
  await holdBar(crew, "middle").waitFor();
  await crew.window.getByRole("button", { name: "Hide the right side" }).click();
  const seen = () => crew.window.evaluate(() => {
    const { x, y, width, height } = document.querySelector(".pg[data-side=middle] [aria-label='Who uses this page']")!.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2)?.closest(".pg-hold") !== null;
  });
  await waitFor(seen, { message: "one in the middle stays in sight as the right side closes" });
  await stripOf(crew, "middle").getByRole("tab", { name: "Personal" }).click();
  await works(big, "/big", 'button "Big"', "Pressed by nobody");
  await works(far, "/far", 'button "Far down"', "Reached");

  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide());
  await works(big, "/big", 'button "Big"', "Pressed by nobody");
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  await crew.window.getByRole("button", { name: "Show the right side" }).click();
  await stripOf(crew, "middle").getByRole("tab", { name: "Pressed by nobody" }).click({ button: "middle" });
});

test("what a page it uses opens stays behind, and it closes its own", async () => {
  const tab = await agent.open(at("/opens"));
  await field().click();
  await does("click", "--tab", tab, await uidOf(agent, tab, 'link "Another tab"'));
  await stripIs(crew, "[Opens] /there");
  assert.equal(await keysIn(), true);
  await does("click", "--tab", tab, await uidOf(agent, tab, 'button "Pop"'));
  await waitFor(() => web.asked.includes("/pop"), { message: "the popup opens" });
  assert.equal(await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((win) => win.isFocused()).length <= 1), true);
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((win) => win.getTitle().includes("pop") || win.webContents.getURL().endsWith("/pop")).forEach((win) => win.destroy()));

  assert.match(await does("close", "--tab", tab), /Closed/);
  await stripIs(crew, "[/there]");
  // One it did not open is not its to close.
  const there = /(browser:[\w-]+)[^\n]*\/there/.exec(await does("list"))![1]!;
  assert.match((await agent.crew("tabs", "close", "--tab", there)).text, /is the user's tab/);
});

test("the person closes one, and its agent hears of it; a page that has changes leaves by the agent's rule", async () => {
  const tab = await agent.open(at("/big"));
  await loaded(crew, at("/big"));
  await inPage(crew, at("/big"), "addEventListener('beforeunload', (event) => event.preventDefault()); true");
  await does("navigate", "--tab", tab, at("/next"));
  await stripIs(crew, "[/next]");
  assert.equal(await over(crew).getByRole("dialog").count(), 0, "nobody is asked");

  await stripOf(crew).getByRole("tab", { name: "/next" }).click({ button: "middle" });
  await waitFor(async () => (await leases(crew)).length === 0, { message: "it is held no more" });
  assert.match((await agent.crew("tabs", "snapshot", "--tab", tab)).text, /There is no tab/);
  // It was the side's last tab, so the side closed with it.
  const shut = crew.window.getByRole("button", { name: "Show the right side" });
  await shut.click();
  await holdsFor(500, async () => (await strip(crew)) === "[New tab]", "it came back");
});

test("its turn ends, and the page is the person's", async () => {
  await agent.open(at("/big"));
  await holdBar(crew).waitFor();
  await agent.end();
  await holdBar(crew).waitFor({ state: "detached" });
  assert.equal(await bar(crew, "Reload").isDisabled(), false);
});
