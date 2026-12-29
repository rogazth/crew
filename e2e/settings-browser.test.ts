// Settings' Browser: what the window's browser searches with, what opens in it, whether agents may use it, and what it keeps of each site. It is all
// kept where 0.13.1 had it, so whoever comes from there finds theirs. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { SettingRow } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork, allow, askOf, holdBar } from "./agents.ts";
import { launchBrowser, openPage, serveWeb, stripIs, type Web } from "./browser.ts";
import { sections, settings } from "./connectors.ts";
import { externalOpens, messageField, waitFor, type Crew } from "./harness.ts";
import { openPhone } from "./phone.ts";

const SHOTS = process.env.E2E_SHOTS;
/** As 0.13.1 wrote them. */
const PREFS = { searchTemplate: "https://duckduckgo.com/?q=%s", openLinksInCrew: false, devtoolsDock: "right", devtoolsWidth: 500, devtoolsHeight: 300 };
const SITES = { "https://meet.example": { camera: "allow", microphone: "allow", geolocation: "block" }, "https://maps.example": { geolocation: "allow" } };

let crew: Crew;
let web: Web;

before(async () => {
  web = await serveWeb();
  crew = await launchBrowser({ browserForAgents: false });
  await crew.request("settings_set", { key: "browser:prefs", value: JSON.stringify(PREFS), scope: "global" });
  await crew.request("settings_set", { key: "browser:site-permissions", value: JSON.stringify(SITES), scope: "device" });
  await crew.request("settings_set", { key: "browser.user_access", value: "always", scope: "global" });
  // Nobody has said anything in this window.
  await crew.window.evaluate(() => localStorage.removeItem("crew:browserForAgents"));
  await crew.reload();
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const kept = async (key: string) => (await crew.request<SettingRow[]>("settings_list")).find((row) => row.key === key)?.value ?? null;
const prefs = async () => JSON.parse((await kept("browser:prefs"))!) as typeof PREFS;
const page = () => settings(crew).getByRole("region", { name: "Browser" });
const agents = () => page().getByRole("switch", { name: "Agents can use your browser" });
const isOn = (on: boolean) => waitFor(async () => (await agents().getAttribute("aria-checked").catch(() => null)) === String(on), { message: `agents ${on ? "may" : "may not"}` });

async function open() {
  if (!(await settings(crew).count())) await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Browser", exact: true }).click();
  await page().getByRole("heading", { name: "Browser", level: 1 }).waitFor();
}
async function leave() {
  await crew.window.keyboard.press("Escape");
  await settings(crew).waitFor({ state: "detached" });
}
async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await crew.window.waitForTimeout(300);
  await crew.window.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

test("it is as it was left in 0.13.1, and agents may use it where nobody has said", async () => {
  await open();
  const names = await sections(crew).getByRole("region", { name: "App" }).getByRole("button").allTextContents();
  assert.equal(names[names.indexOf("Notifications") + 1], "Browser");
  await page().getByRole("combobox", { name: "Search engine" }).filter({ hasText: "DuckDuckGo" }).waitFor();
  assert.equal(await page().getByRole("switch", { name: "Open links in your default browser" }).getAttribute("aria-checked"), "true");
  await isOn(true);
  assert.deepEqual(await page().getByRole("list", { name: "Sites" }).getByRole("listitem").allInnerTexts().then((all) => all.map((text) => text.split("\n").filter(Boolean).join("|"))), [
    "maps.example|Location",
    "meet.example|Camera, Microphone · Blocked: Location",
  ]);
  for (const scheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme: scheme });
    await shot(`settings-browser-${scheme}`);
  }
  await crew.window.emulateMedia({ colorScheme: null });
});

test("a search goes to the engine that is chosen, and nothing else that is kept with it changes", async () => {
  await page().getByRole("combobox", { name: "Search engine" }).click();
  const list = crew.window.getByRole("listbox");
  await list.getByRole("option", { name: "Kagi" }).waitFor();
  await shot("settings-browser-engines");
  await list.getByRole("option", { name: "Brave Search" }).click();
  await waitFor(async () => (await prefs()).searchTemplate.includes("brave"), { message: "it is kept" });
  assert.deepEqual(await prefs(), { ...PREFS, searchTemplate: "https://search.brave.com/search?q=%s" });
});

test("links go where the person chose", async () => {
  await leave();
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Links", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Links", exact: true }).click();
  await messageField(crew.window).fill(`see [the document](${web.origin}/doc)`);
  await messageField(crew.window).press("Enter");
  const link = crew.window.getByRole("log", { name: "Conversation" }).getByRole("link", { name: "the document" }).last();
  await link.click();
  await waitFor(async () => (await externalOpens(crew)).includes(`${web.origin}/doc`), { message: "it goes to the default browser" });
  assert.ok(!web.asked.includes("/doc"), "and to no page here");

  await open();
  await page().getByRole("switch", { name: "Open links in your default browser" }).click();
  await waitFor(async () => (await prefs()).openLinksInCrew, { message: "it is kept" });
  await leave();
  const before = (await externalOpens(crew)).length;
  await link.click();
  await stripIs(crew, "[/doc]");
  assert.equal((await externalOpens(crew)).length, before);
});

test("what a site may use is changed here, and a site that is removed is asked again", async () => {
  await open();
  await page().getByRole("button", { name: "Change maps.example" }).click();
  const card = crew.window.getByRole("dialog", { name: "maps.example" });
  await card.getByRole("combobox", { name: "Location" }).click();
  await shot("settings-browser-site");
  await crew.window.getByRole("option", { name: "Block" }).click();
  const said = async () => JSON.parse((await kept("browser:site-permissions")) ?? "{}") as Record<string, object>;
  await waitFor(async () => JSON.stringify((await said())["https://maps.example"]) === '{"geolocation":"block"}', { message: "it is kept" });
  await crew.window.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await page().getByRole("button", { name: "Remove maps.example" }).click();
  await waitFor(async () => Object.keys(await said()).join() === "https://meet.example", { message: "it is gone" });
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.closest("[role=listitem]") !== null), { message: "the keys are on the next one" });
  await page().getByRole("button", { name: "Remove meet.example" }).click();
  await page().getByRole("list", { name: "Sites" }).waitFor({ state: "detached" });
});

test("browsing data is cleared from here", async () => {
  await leave();
  await openPage(crew, `${web.origin}/visited`);
  await stripIs(crew, "/doc [/visited]");
  const visits = async () => (await crew.request<unknown[]>("browser_history_list", { limit: 10 })).length;
  await waitFor(async () => (await visits()) > 0, { message: "there is something to clear" });
  await open();
  await page().getByRole("button", { name: "Clear" }).click();
  const card = crew.window.getByRole("dialog", { name: "Clear browsing data" });
  assert.equal(await card.getByRole("checkbox", { name: "History" }).getAttribute("aria-checked"), "true");
  await shot("settings-browser-clear");
  await card.getByRole("button", { name: "Clear", exact: true }).click();
  await card.waitFor({ state: "detached" });
  assert.equal(await visits(), 0);
});

test("with nothing said an agent asks, works in sight once it is let in, gives the page back, and is out once it is off", async () => {
  await isOn(true);
  assert.equal(await crew.window.evaluate(() => localStorage.getItem("crew:browserForAgents")), null);
  // What was said of it before is only what its crewd does: this window asks all the same.
  assert.equal(await kept("browser.user_access"), "always");
  await leave();

  const agent = await agentAtWork(crew, { name: "Ada" });
  const opening = waitFor(() => agent.open(`${web.origin}/theirs`).catch((error: Error) => (/Open Crew to use/.test(error.message) ? null : Promise.reject(error))), { timeout: 30_000, message: "it opens it" });
  await askOf(crew, "Ada").waitFor();
  assert.ok(!web.asked.includes("/theirs"), "nothing of it before the yes");
  await shot("settings-browser-asks");
  await allow(crew, "Ada");
  const tab = await opening;
  await crew.window.getByRole("complementary", { name: "Right side" }).getByRole("tab", { name: /theirs/ }).click();
  assert.ok((await agent.crew("tabs", "eval", "--tab", tab, "document.title = 'By Ada'")).ok);
  await holdBar(crew).waitFor();
  await shot("settings-browser-works");
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await waitFor(async () => !(await agent.crew("tabs", "eval", "--tab", tab, "1")).ok, { message: "it can do no more there" });
  await agent.end();
  await holdBar(crew).waitFor({ state: "detached" });

  await open();
  await crew.window.evaluate(() => Object.assign(window, { asItWas: true }));
  await agents().click();
  await waitFor(async () => (await kept("browser.user_access")) === "never", { message: "it is kept" });
  await waitFor(() => crew.window.evaluate(() => !("asItWas" in window)).catch(() => false), { message: "the window starts again" });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).waitFor();
  await open();
  await isOn(false);
  await leave();
  await crew.reload();
  await open();
  await isOn(false);
  await agent.again();
  assert.ok(!(await agent.crew("tabs", "open", `${web.origin}/after`, "--browser", "user")).ok);
  assert.ok(!web.asked.includes("/after"));
  await agent.end();
});

test("with no pages, as in a phone's browser, there is no such section", async () => {
  const phone = await openPhone(crew);
  try {
    await phone.page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).tap();
    const list = phone.page.getByRole("navigation", { name: "Settings" });
    await list.getByRole("button", { name: "Connectors" }).waitFor();
    assert.equal(await list.getByRole("button", { name: "Browser", exact: true }).count(), 0);
  } finally {
    await phone.close();
  }
});
