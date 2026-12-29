// What an agent does in a page is seen as it does it: its pointer goes to where it acts, with a few words by it. They are the window's, over the page, and
// what is written in a field is never in them. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { agentAtWork, allowAll, holdBar, uidOf, type Agent } from "./agents.ts";
import { html, inPage, launchBrowser, over, serveWeb, type Web } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
const FORM = html(
  "Sign in",
  `<style>body{margin:0!important;padding:60px 40px;background:#fff;color:#111} form{display:grid;gap:14px;max-width:320px} input,button,[contenteditable]{font:inherit;padding:10px 12px;border:1px solid #ccc;border-radius:8px} #edge{position:fixed;right:4px;bottom:4px}</style>
   <h1>Welcome back</h1><form onsubmit="return false"><label>Email<br><input id="email" size="28"></label><label>Password<br><input id="pass" type="password" size="28"></label><button id="go">Sign in</button>
   <div id="note" contenteditable>an old secret</div><div id="named" contenteditable role="textbox" aria-label="Note">an old secret</div><div id="box" contenteditable role="combobox">an old secret</div></form><button id="edge">At the edge</button><div style="height:3000px"></div>`,
);

let crew: Crew;
let web: Web;
let agent: Agent;
let tab: string;

before(async () => {
  web = await serveWeb({ "/form": FORM });
  crew = await launchBrowser();
  await allowAll(crew);
  agent = await agentAtWork(crew, { name: "Ada" });
  tab = await agent.open(`${web.origin}/form`);
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const hand = () => over(crew).locator(".pg-hand");
const words = () => hand().locator(".pg-does");
/** Every text it has shown since this was last asked. */
const heard = () => crew.window.evaluate(() => (window as unknown as { said: string[] }).said.splice(0));
const does = async (tool: string, ...args: string[]) => {
  const { ok, text } = await agent.crew("tabs", tool, "--tab", tab, ...args);
  assert.ok(ok, text);
  return text;
};
/** The pointer's tip, in the page's pixels. */
const tip = () =>
  hand().evaluate((node) => {
    const at = node.getBoundingClientRect();
    const box = node.closest(".pg-driven")!.getBoundingClientRect();
    return { x: at.x + 2 - box.x, y: at.y + 2 - box.y };
  });
const middleOf = (id: string) =>
  inPage<{ x: number; y: number }>(crew, `${web.origin}/form`, `(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function isOn(id: string) {
  await waitFor(async () => {
    const [at, wanted] = [await tip(), (await middleOf(id))!];
    return Math.abs(at.x - wanted.x) < 3 && Math.abs(at.y - wanted.y) < 3;
  }, { message: `the pointer is on ${id}` });
}
async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(150);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

test("before it has been anywhere, what it does is said by itself", async () => {
  await does("eval", "1 + 1");
  await words().filter({ hasText: "Running a script" }).waitFor();
  assert.equal(await hand().getAttribute("data-on"), null, "with no pointer");
  await crew.window.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => {
      const now = document.querySelector(".pg-does")?.textContent;
      if (now && now !== said.at(-1)) said.push(now);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
});

test("the pointer goes to what it acts on, saying what it does", async () => {
  const mail = await uidOf(agent, tab, 'textbox "Email"');
  await heard();
  await does("fill", mail, "ada@example.com");
  await words().filter({ hasText: "Typing in “Email”" }).waitFor();
  await isOn("email");
  await shot("agent-cursor-types");
  await does("click", await uidOf(agent, tab, 'button "Sign in"'));
  await words().filter({ hasText: "Clicking “Sign in”" }).waitFor();
  await isOn("go");
  await shot("agent-cursor-clicks");
  assert.ok(!(await heard()).join(" ").includes("ada@example.com"));
  // The bar says who, and leaves what to the pointer.
  assert.equal(await holdBar(crew).getByText("is using this page").count(), 0);
  await holdBar(crew).getByText("Ada").waitFor();
  await waitFor(async () => (await hand().getAttribute("data-does")) === null, { message: "once it is over it says nothing" });
  assert.equal(await hand().getAttribute("data-on"), "", "and stays where it was");
});

test("what is written is never in it, whatever it is written in", async () => {
  await heard();
  await does("fill", await uidOf(agent, tab, 'textbox "Password"'), "hunter2");
  await words().filter({ hasText: "Typing in “Password”" }).waitFor();
  await does("type", "hunter3");
  await words().filter({ hasText: /^Typing$/ }).waitFor();
  for (const key of ["h", "4"]) await does("press", key);
  await does("fill", await uidOf(agent, tab, 'textbox "Note"'), "hunter5");
  await does("fill", await uidOf(agent, tab, "combobox"), "hunter6");
  await does("fill", await uidOf(agent, tab, "combobox"), "hunter7");
  await does("press", "Enter");
  await words().filter({ hasText: "Pressing Enter" }).waitFor();
  const said = await heard();
  assert.ok(said.includes("Typing in “Password”") && said.includes("Typing"), said.join(" | "));
  assert.doesNotMatch(said.join(" "), /hunter|secret/);
});

test("its words stay inside the page and off the bar, and a scroll is told", async () => {
  await does("click", await uidOf(agent, tab, 'button "At the edge"'));
  await words().filter({ hasText: "At the edge" }).waitFor();
  await isOn("edge");
  // Where they come to rest: they move along with the pointer.
  await words().evaluate((node) => Promise.all([node, node.parentElement!].flatMap((one) => one.getAnimations()).map((one) => one.finished)));
  const [said, page, bar] = [(await words().boundingBox())!, (await over(crew).boundingBox())!, (await holdBar(crew).boundingBox())!];
  assert.ok(said.x >= page.x && said.x + said.width <= page.x + page.width && said.y + said.height <= bar.y, JSON.stringify({ said, page, bar }));
  await does("press", "PageDown");
  await words().filter({ hasText: "Scrolling" }).waitFor();
});

test("with less motion asked for, it is there at once", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  assert.match(await hand().evaluate((node) => getComputedStyle(node).transitionDuration), /^0s|^1e-|^0\.0/);
  await crew.window.emulateMedia({ reducedMotion: null });
});

test("it is gone as the person takes control", async () => {
  const waits = agent.crew("tabs", "wait", "--tab", tab, "never there");
  await words().filter({ hasText: "Waiting" }).waitFor();
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await hand().waitFor({ state: "detached" });
  assert.ok(!(await waits).ok);
  await agent.end();
});
