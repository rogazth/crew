// Settings take the window's place and give it back as it was: the tab, how far it was read, what was typed, and what runs under them.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { connectorRow, openConnectors, sections, settings } from "./connectors.ts";
import { inPage, launchBrowser, loaded, openPage, serveWeb, type Web } from "./browser.ts";
import { messageField, MOD, waitFor, wordsOf, type Crew } from "./harness.ts";
import { openTerminal, terminalOn } from "./terminals.ts";

let crew: Crew;
let site: Web;

before(async () => {
  site = await serveWeb();
  crew = await launchBrowser({ repos: ["app", "site"] });
});

after(async () => {
  await crew?.close();
  await site?.close();
});

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const chatPage = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => messageField(chatPage());
const gone = () => settings(crew).waitFor({ state: "detached" });
const press = (key: string) => crew.window.keyboard.press(key);
const spot = (name: string) => crew.window.getByRole("button", { name, exact: true }).evaluate((button) => JSON.stringify(button.getBoundingClientRect()));
/** The page under them, which nobody can reach meanwhile. */
const under = <T>(read: (main: HTMLElement) => T) => crew.window.locator(".win-main").evaluate(read as (main: SVGElement | HTMLElement) => T);

test("come in by the gear and by the keys, and leave by the arrow, Escape and the keys", async () => {
  const button = await spot("Hide sidebar");
  await openConnectors(crew);
  assert.equal(await sections(crew).getByRole("button", { name: "Connectors" }).getAttribute("aria-current"), "page");
  assert.equal(await spot("Hide sidebar"), button, "the window's own button does not move");
  assert.equal(await crew.window.getByRole("tablist").count(), 0, "no tabs");
  assert.equal(await crew.window.getByRole("complementary", { name: "Right side" }).count(), 0, "nor a right side");
  await sidebar().getByRole("button", { name: "Back from Settings" }).click();
  await gone();
  await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).waitFor();

  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  // Opened by nobody's name, they are at the first of their list, which has those of the app and then what the agents have.
  const list = sections(crew);
  assert.deepEqual(await list.getByRole("heading").allTextContents(), ["App", "Agents"]);
  assert.deepEqual(await list.getByRole("region", { name: "Agents" }).getByRole("button").allTextContents(), ["Providers", "Connectors", "Usage", "Devices"]);
  assert.equal(await list.getByRole("button").first().getAttribute("aria-current"), "page");
  await press("Escape");
  await gone();
  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  await press(`${MOD}+,`);
  await gone();
  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  // What closes a tab closes what is over it, and no tab.
  await press(`${MOD}+w`);
  await gone();
  assert.equal(await crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab").count(), 1);
});

test("the chat is as it was left: its tab, how far it was read, what was typed, and the keys in the field", async () => {
  const chat = await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Long one", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await sidebar().getByRole("button", { name: "Long one", exact: true }).click();
  await field().fill(Array.from({ length: 30 }, (_, at) => `line-${at}`).join("\n"));
  await field().press("Enter");
  await chatPage().getByText("Reply 1").waitFor();
  await waitFor(async () => (await crew.request<Session>("session_get", { id: chat.id })).status !== "working", { message: "the answer ends", timeout: 30_000 });
  const scrolled = () => under((main) => [...main.querySelectorAll("*")].filter((one) => one.scrollHeight > one.clientHeight + 40 && getComputedStyle(one).overflowY === "auto").map((one) => Math.round(one.scrollTop)).join());
  await chatPage().getByRole("log").hover();
  await crew.window.mouse.wheel(0, -500);
  await crew.window.waitForTimeout(300);
  const was = await scrolled();
  await field().fill("half a thought");
  await field().press("Home");
  for (let at = 0; at < 4; at += 1) await field().press("ArrowRight");
  await under((main) => ((main as HTMLElement & { same?: boolean }).querySelector(".chat")!.setAttribute("data-same", "")));

  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  // Nothing typed here goes to what is under it.
  await crew.window.keyboard.type("lost");
  await press(`${MOD}+,`);
  await gone();
  assert.equal(await scrolled(), was);
  assert.equal(await wordsOf(field()), "half a thought");
  await waitFor(() => field().evaluate((area) => area === document.activeElement && getSelection()!.focusOffset === 4), { message: "the keys are back in the field" });
  assert.equal(await under((main) => main.querySelectorAll("[data-same]").length), 1, "it was never drawn again");
});

test("a page and a terminal run on under them, and neither starts again", async () => {
  const at = `${site.origin}/alive`;
  await openPage(crew, at);
  await loaded(crew, at);
  await inPage(crew, at, "window.mark = 1; true");
  await openTerminal(crew, "middle");
  await crew.window.keyboard.type("n=0; while [ ! -e stop ]; do n=$((n+1)); echo $n > ticks; sleep 0.1; done");
  await press("Enter");
  const ticks = async () => Number(await readFile(path.join(crew.root, "repos/app/ticks"), "utf8").catch(() => "0"));
  await waitFor(async () => (await ticks()) > 0, { message: "something runs in it" });
  const size = await terminalOn(crew, "middle").evaluate((one) => JSON.stringify(one.getBoundingClientRect()));

  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  assert.equal(await crew.window.locator(".pg webview").first().isVisible(), false, "the page is not over Settings");
  const then = await ticks();
  await waitFor(async () => (await ticks()) > then + 3, { message: "it runs on" });
  await press("Escape");
  await gone();
  await crew.window.locator(".pg webview").first().waitFor({ state: "visible" });
  assert.equal(await inPage(crew, at, "window.mark"), 1);
  assert.equal(site.asked.filter((one) => one === "/alive").length, 1);
  assert.equal(await terminalOn(crew, "middle").evaluate((one) => JSON.stringify(one.getBoundingClientRect())), size, "it was never another size");
  await writeFile(path.join(crew.root, "repos/app/stop"), "");
});

test("going somewhere from the palette leaves them, and what is only of the window does not", async () => {
  await press(`${MOD}+,`);
  await settings(crew).waitFor();
  await press(`${MOD}+b`);
  await waitFor(async () => (await crew.window.locator(".win").getAttribute("data-side")) === "off", { message: "the sidebar closes" });
  await settings(crew).getByRole("button", { name: "Back from Settings" }).waitFor();
  await press(`${MOD}+b`);
  await settings(crew).waitFor();
  await press(`${MOD}+k`);
  await crew.window.keyboard.type("services");
  await press("Enter");
  await gone();
  await chatPage().getByRole("heading", { name: "Services" }).waitFor();
});

test("a reload stays in them, where they were", async () => {
  // Under them, Services would take this Escape for itself.
  await openConnectors(crew);
  await settings(crew).getByRole("button", { name: "Add your own" }).click();
  await settings(crew).getByRole("heading", { name: "Add your own" }).waitFor();
  await crew.window.reload();
  await settings(crew).getByRole("heading", { name: "Add your own" }).waitFor();
  await press("Escape");
  await settings(crew).getByRole("heading", { name: "Connectors", exact: true }).waitFor();
  assert.equal(await connectorRow(crew, "Nothing").count(), 0);
  await press("Escape");
  await gone();
  await chatPage().getByRole("heading", { name: "Services" }).waitFor();
});
