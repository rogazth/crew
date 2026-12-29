// Notices, against the real daemon: each piece of news has one, in the window while the person is in it, of the system while they are not, and none
// for what they have in front of them.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Process } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork } from "./agents.ts";
import { keysInPage, loaded, openPage, pressInPage, serveWeb, type Web } from "./browser.ts";
import { holdsFor, installFakeOpencode, MOD, waitFor, type Crew } from "./harness.ts";
import { badge, clickNote, comeBack, launchQuiet, leave, makeChat, makeService, region, sounds, startService, systemEver, systemIs, toast, toasts, toastsAre, write } from "./notices.ts";
import { openTerminal, terminalOn } from "./terminals.ts";

let crew: Crew;
let web: Web;

const ask = <T>(method: string, params?: object) => crew.request<T>(method, params);
const app = () => crew.workspaces[0]!;
const other = () => crew.workspaces[1]!;
const sidebar = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const middle = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const openTab = (name: string) => crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name, exact: true, selected: true });
const chatOpen = (name: string) => openTab(name).waitFor();
const status = (chat: Session, is: string) => waitFor(async () => (await ask<Session>("session_get", { id: chat.id })).status === is, { message: `${chat.name} is ${is}` });
/** It said that in the middle, and is done: one that ends once the test has gone elsewhere is news in the middle of the next one. */
const answered = async (chat: Session, said: RegExp) => {
  await crew.window.locator(".win-main .chat").getByText(said).first().waitFor();
  await status(chat, "idle");
};
const ended = (service: Process) => waitFor(async () => (await ask<Process[]>("process_list", { workspaceId: service.workspaceId })).find(({ id }) => id === service.id)!.runs[0]?.state === "exited", { message: `${service.name} ended` });
/** Nothing of the window's, and nothing more of the system's than there was. */
const silent = async (before: string[]) => {
  await holdsFor(600, async () => (await toasts(crew)).length === 0, "no toast");
  assert.deepEqual(await systemEver(crew), before);
};
const prefs = (value: object) => ask("settings_set", { key: "notifications:prefs", value: JSON.stringify(value), scope: "device" });
/** Until what was said just now may be said again. */
const cool = () => new Promise((resolve) => setTimeout(resolve, 5100));
const clear = async () => {
  while ((await toasts(crew)).length > 0) {
    await toast(crew).first().hover();
    await toast(crew).first().getByRole("button", { name: "Dismiss" }).click();
  }
  await crew.window.mouse.move(400, 300);
};

before(async () => {
  web = await serveWeb();
  crew = await launchQuiet({ repos: ["app", "other"] });
  await installFakeOpencode(crew);
});

after(async () => {
  await crew?.close();
  await web?.close();
});

test("a service that fails with the window in front is said in the window, and never by the system", async () => {
  const site = await makeService(ask, app(), "Site", "sleep 0.2; exit 1");
  await startService(ask, site);
  await toastsAre(crew, ["Site: Ended with an error (code 1)"]);
  assert.deepEqual(await systemEver(crew), []);
  assert.deepEqual(await sounds(crew), ["thud"]);
  await toast(crew, "Site").click();
  await crew.window.getByRole("region", { name: "Site", exact: true }).getByText("Ended with an error (code 1)").waitFor();
  await toastsAre(crew, []);

  // Its page is in front of the person now, and says it.
  await cool();
  await startService(ask, site);
  await ended(site);
  await silent([]);
});

test("with the window behind, the system says it and the window does not, and it goes once the page is seen", async () => {
  const [site] = await ask<Process[]>("process_list", { workspaceId: app().id });
  await leave(crew);
  await cool();
  await startService(ask, site!);
  await systemIs(crew, ["Site: Ended with an error (code 1)"]);
  assert.deepEqual(await toasts(crew), []);
  assert.equal(await badge(crew), 0, "the badge counts chats");
  await comeBack(crew);
  await systemIs(crew, []);
  assert.deepEqual(await toasts(crew), []);
});

test("the same again so soon is not said, and one that is up again takes its notice away", async () => {
  await sidebar("Library").click();
  const api = await makeService(ask, app(), "Api", "test -f ok && exec sleep 60; exit 7");
  await startService(ask, api);
  await toastsAre(crew, ["Api: Ended with an error (code 7)"]);
  await clear();
  const before = await systemEver(crew);
  await startService(ask, api);
  await ended(api);
  await silent(before);
  await cool();
  await startService(ask, api);
  await toastsAre(crew, ["Api: Ended with an error (code 7)"]);
  await writeFile(path.join(app().path, "ok"), "");
  await startService(ask, api);
  await toastsAre(crew, []);
  await ask("process_stop", { workspaceId: api.workspaceId, id: api.id });
  await silent(before);
});

test("a chat that finished says the start of what it said, of any workspace, and a press goes to it", async () => {
  const trip = await makeChat(ask, other(), "Lisbon trip");
  await write(ask, trip, other().path, "**Book** the train");
  await toastsAre(crew, ["Lisbon trip: Reply 1: Book the train"]);
  await toast(crew, "Lisbon trip").focus();
  await crew.window.keyboard.press("Enter");
  await chatOpen("Lisbon trip");
  await toastsAre(crew, []);
  await status(trip, "idle");
  await sounds(crew);
  await cool();
  const before = await systemEver(crew);
  await write(ask, trip, other().path, "and the hotel");
  await middle().getByText("Reply 2: and the hotel").waitFor();
  await silent(before);
  assert.deepEqual(await sounds(crew), []);

  // Behind, it is said though its tab is the open one.
  await leave(crew);
  await write(ask, trip, other().path, "and the way back");
  await systemIs(crew, ["Lisbon trip: Reply 3: and the way back"]);
  assert.equal(await badge(crew), 1);
  await comeBack(crew);
  await systemIs(crew, []);
  assert.equal(await badge(crew), 0);
  await status(trip, "idle");
});

test("what waits for the person says what for, and a press on the system's goes to it", async () => {
  await leave(crew);
  const chat = await makeChat(ask, app(), "Release", { autonomy: "auto" });
  await write(ask, chat, app().path, "ask");
  await systemIs(crew, ["Release: Asks for permission: touch asked"]);
  assert.equal(await badge(crew), 1);
  await clickNote(crew);
  await chatOpen("Release");
  assert.equal(await badge(crew), 0);
  await sidebar("Library").click();

  const refunds = await makeChat(ask, app(), "Refunds", { provider: "opencode", autonomy: "auto" });
  await write(ask, refunds, app().path, "ASKQUESTION now");
  await toastsAre(crew, ["Refunds: Asks: Partial refunds over 90 days: allow them, or keep the 90-day limit?"], 20_000);
  // Answered somewhere else, it waits for nobody.
  await ask("turn_stop", { sessionId: refunds.id });
  await toastsAre(crew, []);
});

test("a bot's word on the way is news, and a subagent only when it asks: under the name of who started it", async () => {
  const boss = await agentAtWork(crew, { name: "Planner", autonomy: "auto", shown: false });
  assert.ok((await boss.tool("send_message", { to: "user", text: "Starting on **it**" })).ok);
  await toastsAre(crew, ["Planner: Starting on it"]);
  assert.ok((await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--name", "Helper", "--", "hello")).ok);
  const helper = await waitFor(async () => (await ask<Session[]>("session_list", { workspaceId: app().id })).find(({ name, status }) => name === "Helper" && status === "idle"), { message: "it ended" });
  await toastsAre(crew, []);
  await write(ask, helper, app().path, "ask");
  // It asks Planner and nobody else, who in Auto may not allow it: Planner asks the person, in its own chat.
  await waitFor(async () => /on a card in your chat/.test((await boss.tool("send_message", { to: helper.id, decision: "allow" })).text), { message: "Planner asks for it" });
  await waitFor(async () => (await toasts(crew))[0] === "Planner: Helper wants to run: touch asked", { message: "the subagent's question is said" });
  await toast(crew, "Planner").first().click();
  await chatOpen("Planner");
  await middle().getByRole("group", { name: "Run a command, for Helper" }).getByRole("button", { name: "Allow", exact: true }).and(crew.window.locator(":enabled")).click();
  await waitFor(async () => (await ask<Session[]>("session_list", { workspaceId: app().id })).find(({ id }) => id === helper.id)!.status !== "needs-input", { message: "the subagent goes on" });
  await sidebar("Library").click();
  await clear();
  await silent(await systemEver(crew));
  await boss.end();
  await waitFor(async () => /^Planner: Reply/.test((await toasts(crew))[0] ?? ""), { message: "its answer is said" });
  await clear();
});

test("a chat that asks again right after it was answered says so again", async () => {
  await sidebar("Library").click();
  const chat = await makeChat(ask, app(), "Release", { autonomy: "auto" });
  await write(ask, chat, app().path, "ask");
  await toast(crew, /Release/).click();
  await crew.window.getByRole("button", { name: "Allow", exact: true }).click();
  await crew.window.getByText("ask allowed").first().waitFor();
  await sidebar("Library").click();
  await write(ask, chat, app().path, "ask");
  await toast(crew, /Release/).waitFor({ timeout: 4_000 });
  await ask("turn_stop", { sessionId: chat.id });
  await toast(crew, /Release/).waitFor({ state: "detached" });
});

test("a chat that failed says why", async () => {
  await writeFile(path.join(crew.home, "fake-claude-signed-out"), "");
  const chat = await makeChat(ask, app(), "Invoices");
  await write(ask, chat, app().path, "go on");
  await status(chat, "error");
  await rm(path.join(crew.home, "fake-claude-signed-out"));
  await waitFor(async () => /^Invoices: \S/.test((await toasts(crew))[0] ?? ""), { message: "it says why" });
  assert.equal(await toast(crew, "Invoices").getByRole("img", { name: "Stopped" }).count(), 1);
  await clear();
});

test("the person's choices rule it: all of it, a kind, the ones in the window, a chat's own", async () => {
  const quiet = await makeChat(ask, app(), "Quiet");
  const say = async (text: string) => {
    await write(ask, quiet, app().path, text);
    await waitFor(async () => /done/.test((await ask<Session>("session_get", { id: quiet.id })).status), { message: "it finished" });
  };
  const before = await systemEver(crew);
  await sounds(crew);
  for (const off of [{ enabled: false }, { kinds: { done: { enabled: false } } }]) {
    await prefs(off);
    await say("one");
    await silent(before);
    assert.deepEqual(await sounds(crew), []);
  }
  await prefs({ toasts: false, kinds: { done: { sound: "bubble" } } });
  await say("two");
  await silent(before);
  assert.deepEqual(await sounds(crew), ["bubble"]);

  await prefs({});
  await cool();
  const { name, provider, model, description, autonomy } = quiet;
  await ask("session_update", { id: quiet.id, name, provider, model, description, autonomy, notifications: false });
  await leave(crew);
  await say("three");
  await silent(before);
  assert.equal(await badge(crew), 0);
  await comeBack(crew);
});

test("many at once are three and a count, that peek behind one another and stand apart under the pointer", async () => {
  const chats = await Promise.all(["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((name) => makeChat(ask, app(), name)));
  await Promise.all(chats.map((chat) => write(ask, chat, app().path, "work 2")));
  await waitFor(async () => (await toasts(crew))[0] === "4 more chats finished", { message: "the rest are counted" });
  const shown = region(crew).locator(".notice:not([data-ending-style], [inert])");
  assert.equal(await shown.count(), 3);
  const boxes = () => shown.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  /** Each over the last, by its top or by what is between them. */
  const apart = async (from: "top" | "bottom") => {
    const all = await boxes();
    return all.slice(1).every((one, at) => Math.round(all[at]!.top - one[from]) === 10);
  };
  await waitFor(() => apart("top"), { message: "two peek over it" });
  await shown.first().hover();
  await waitFor(() => apart("bottom"), { message: "they stand one over the other" });
  // What is beside them and between them is the page's.
  const [first] = await boxes();
  const { window } = crew;
  await window.evaluate(() => {
    const clicks: string[] = [];
    Object.assign(globalThis, { crewClicks: clicks });
    document.addEventListener("click", ({ target }) => clicks.push((target as Element).closest(".notices") ? "notice" : (target as Element).closest(".win-main") ? "page" : "else"), true);
  });
  await window.mouse.click(first!.left + 100, first!.top - 5);
  await window.mouse.click(first!.left - 14, first!.top + 20);
  await window.mouse.click(first!.right + 8, first!.top + 20);
  assert.deepEqual(await window.evaluate(() => (globalThis as unknown as { crewClicks: string[] }).crewClicks), ["page", "page", "page"]);
  assert.equal(await shown.count(), 3);
  // Their time stops while the pointer is there.
  await shown.first().hover();
  await holdsFor(6000, async () => (await shown.count()) === 3, "they stay");
  await crew.window.mouse.move(400, 300);
  await toastsAre(crew, []);
});

test("they stand in the corner of the middle, and in a chat over all of its foot as it grows", async () => {
  const { window } = crew;
  const rect = (selector: string) => window.locator(selector).first().evaluate((one) => one.getBoundingClientRect().toJSON() as DOMRect);
  const room = await makeChat(ask, app(), "Room");
  await startService(ask, await makeService(ask, app(), "Corner", "exit 1"));
  await toastsAre(crew, ["Corner: Ended with an error (code 1)"]);
  const isAt = async (bottom: () => Promise<number>) =>
    waitFor(async () => {
      const [box, main] = [await rect(".notice"), await rect(".win-main")];
      return Math.abs(main.right - 1 - box.right - 16) < 1 && Math.abs((await bottom()) - box.bottom) < 1;
    }, { message: "it is in its place" });
  const corner = async () => (await rect(".win-main")).bottom - 1 - 16;
  await isAt(corner);
  // Nothing was said in it, so its composer is in the middle of the page.
  await sidebar("Room").click();
  const field = middle().getByRole("textbox", { name: "Message" });
  await field.waitFor();
  await isAt(corner);
  await field.fill("hello");
  await field.press("Enter");
  await window.locator(".win-main .chat:not([data-fresh])").waitFor();
  await answered(room, /^Reply 1:/);
  const foot = async () => (await rect(".win-main .chat-foot")).top - 8;
  await waitFor(() => window.locator(".win-main .chat-foot").evaluate((one) => one.getAnimations().length === 0), { message: "the composer is in its place" });
  await isAt(foot);
  const before = (await rect(".notice")).bottom;
  // On no frame does it lie on what is under it.
  await window.evaluate(() => {
    const gaps: number[] = [];
    Object.assign(globalThis, { crewGaps: gaps });
    const look = () => {
      const [notice, foot] = [".notice", ".win-main .chat-foot"].map((one) => document.querySelector(one)?.getBoundingClientRect());
      if (notice && foot) gaps.push(Math.round(foot.top - notice.bottom));
      requestAnimationFrame(look);
    };
    look();
  });
  await field.fill("one\ntwo\nthree\nfour\nfive\nsix");
  await waitFor(async () => (await rect(".notice")).bottom < before - 40, { message: "it goes up with the field" });
  await isAt(foot);
  assert.deepEqual(await window.evaluate(() => [...new Set((globalThis as unknown as { crewGaps: number[] }).crewGaps)]), [8]);
  await field.fill("");
  await clear();
  await sidebar("Library").click();
});

test("in a bot's chat too, where its way to the profile floats over what is said, and with the right side lying over the window", async () => {
  const { window } = crew;
  const rect = (selector: string) => window.locator(selector).first().evaluate((one) => one.getBoundingClientRect().toJSON() as DOMRect);
  const size = (width: number, height: number) => crew.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.setContentSize(...to), [width, height] as [number, number]);
  const before = await window.evaluate(() => [innerWidth, innerHeight] as const);
  const bot = sidebar("Scout").or(window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Scout/ })).first();
  const scout = await ask<Session>("session_create", { workspaceId: app().id, kind: "bot", name: "Scout", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  /** 8 over the composer of that side's chat. */
  const overFoot = (side: string) =>
    waitFor(async () => Math.abs((await rect(`${side} .chat-foot`)).top - 8 - (await rect(".notice")).bottom) < 1, { message: `it stands over the composer of ${side}` });

  await bot.click();
  const field = middle().getByRole("textbox", { name: "Message" });
  await field.fill("hello");
  await field.press("Enter");
  await window.locator(".win-main .chat:not([data-fresh]) .chat-door button").waitFor();
  await answered(scout, /^Reply 1:/);
  await startService(ask, await makeService(ask, app(), "Door", "exit 1"));
  await toastsAre(crew, ["Door: Ended with an error (code 1)"]);
  await overFoot(".win-main");
  await clear();

  // With no room beside the middle the right side lies over it, and the chat is opened there, from its new tab.
  await window.keyboard.press(`${MOD}+w`);
  await openTab("Scout").waitFor({ state: "detached" });
  await size(900, 800);
  await waitFor(async () => (await window.locator(".win").getAttribute("data-panel")) === "off", { message: "no room for the right side" });
  await window.getByRole("button", { name: "Show the right side" }).click();
  await waitFor(async () => (await window.locator(".win").getAttribute("data-panel")) === "over", { message: "it lies over the window" });
  await window.keyboard.press(`${MOD}+t`);
  const search = window.getByRole("combobox", { name: "Search chats and places" });
  await search.fill("Scout");
  await window.getByRole("option", { name: /Scout/ }).first().waitFor();
  await search.press("Enter");
  await window.locator(".win-panel .chat:not([data-fresh]) .chat-door button").waitFor();
  await startService(ask, await makeService(ask, app(), "Over", "exit 1"));
  await toastsAre(crew, ["Over: Ended with an error (code 1)"]);
  await overFoot(".win-panel");
  await clear();
  await size(...before);
  await sidebar("Library").click();
});

test("a card that waits for an answer is never under them: they go over it, or to the chat's foot with no room there, and back when it is answered", async () => {
  const { window } = crew;
  const rect = (selector: string) => window.locator(selector).first().evaluate((one) => one.getBoundingClientRect().toJSON() as DOMRect);
  const size = (width: number, height: number) => crew.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.setContentSize(...to), [width, height] as [number, number]);
  const before = await window.evaluate(() => [innerWidth, innerHeight] as const);
  const card = ".win-main .ask-card";
  const isAt = (bottom: () => Promise<number>, message: string) => waitFor(async () => Math.abs((await bottom()) - (await rect(".notice")).bottom) < 1, { message });
  const overFoot = async () => (await rect(".win-main .chat-foot")).top - 8;
  const overCard = async () => (await rect(card)).top - 8;
  const fail = async (name: string) => {
    await startService(ask, await makeService(ask, app(), name, "exit 1"));
    await toastsAre(crew, [`${name}: Ended with an error (code 1)`]);
  };
  // So narrow that the card and the notices share their side.
  await size(900, 800);
  // It is left over the window by who had it there.
  const hide = window.getByRole("button", { name: "Hide the right side" });
  if (await hide.isVisible()) await hide.click();
  await waitFor(async () => (await window.locator(".win").getAttribute("data-panel")) === "off", { message: "the right side is not over the middle" });
  const chat = await ask<Session>("session_create", { workspaceId: app().id, kind: "terminal", name: "Asker", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await sidebar("Asker").click();
  // Longer than the view, so what comes last stands at the foot, where they are.
  await writeFile(path.join(crew.home, "fake-claude-reply.txt"), Array.from({ length: 30 }, (_, n) => `Line ${n + 1}.`).join("\n\n"));
  await write(ask, chat, app().path, "replyfile");
  await window.locator(".win-main .chat").getByText("Line 30.", { exact: true }).waitFor();
  await status(chat, "idle");

  // One is up as the card comes, and glides there.
  await fail("Early");
  await isAt(overFoot, "it stands over the composer");
  await window.evaluate(() => {
    const all: number[] = [];
    Object.assign(globalThis, { crewBottoms: all });
    const look = () => {
      const one = document.querySelector(".notice:not([data-ending-style])");
      if (!one) return;
      all.push(Math.round(one.getBoundingClientRect().bottom));
      requestAnimationFrame(look);
    };
    look();
  });
  const from = Math.round((await rect(".notice")).bottom);
  // So tall that a low window has no room for both.
  const command = Array.from({ length: 6 }, (_, n) => `echo ${n + 1}`).join("\n");
  await writeFile(path.join(crew.home, "fake-claude-asks.json"), JSON.stringify([{ tool: "Bash", input: { command, description: "Count to six" } }]));
  await write(ask, chat, app().path, "asks");
  await window.locator(card).waitFor();
  await isAt(overCard, "it goes over the card");
  const to = Math.round((await rect(".notice")).bottom);
  assert.ok(from - to > 100, "the card was in its way");
  const between = await window.evaluate(([low, high]) => new Set((globalThis as unknown as { crewBottoms: number[] }).crewBottoms.filter((one) => one > high! && one < low!)).size, [from, to]);
  assert.ok(between > 3, `it glides there: ${between} places on its way`);
  await clear();

  // The next one starts there. Nothing of the card is under it.
  await fail("Later");
  await isAt(overCard, "it is over the card");
  // With no room over the card it lies on the composer.
  await size(900, 520);
  await waitFor(async () => (await rect(".notice")).top >= (await rect(".win-main .chat-foot")).top, { message: "it lies on the chat's foot" });
  assert.ok((await rect(card)).bottom <= (await rect(".notice")).top);
  await size(900, 800);
  await isAt(overCard, "it is over the card again");
  await clear();
  // Under the right side the card is not seen, and in nobody's way.
  await window.getByRole("button", { name: "Show the right side" }).click();
  await fail("Beside");
  // Where they stand with no card: on the foot of the chat that lies over, if there is one, a pixel lower than the one under it.
  await isAt(async () => (await rect(".win-notices")).bottom, "it stands where it does");
  await hide.click();
  await isAt(overCard, "it is over the card once that is seen");
  await window.locator(card).getByRole("button", { name: "Deny", exact: true }).click();
  await window.locator(card).waitFor({ state: "detached" });
  await isAt(overFoot, "it is over the composer again");
  await clear();
  await answered(chat, /asks deny/);
  await size(...before);
  await sidebar("Library").click();
});

test("one is thrown aside, closed with its x, or left alone until its time ends", async () => {
  const id = await makeChat(ask, app(), "Notes");
  await write(ask, id, app().path, "first");
  await toastsAre(crew, ["Notes: Reply 1: first"]);
  const box = (await toast(crew, "Notes").boundingBox())!;
  const { mouse } = crew.window;
  await mouse.move(box.x + 100, box.y + 30);
  await mouse.down();
  await mouse.move(box.x + 220, box.y + 30, { steps: 6 });
  await mouse.up();
  await toastsAre(crew, []);
  assert.equal(await openTab("Notes").count(), 0, "a swipe is no press");
  await mouse.move(400, 300);
  await cool();
  await write(ask, id, app().path, "second");
  await toastsAre(crew, ["Notes: Reply 2: second"]);
  const began = Date.now();
  await toastsAre(crew, []);
  const took = Date.now() - began;
  assert.ok(took > 4000 && took < 7000, `it stayed ${took} ms`);
});

test("F8 goes to them from a terminal and from a page, Escape closes one and the last gives the focus back", async () => {
  const fall = async (name: string) => startService(ask, await makeService(ask, app(), name, "exit 1"));
  await openTerminal(crew);
  await fall("First");
  await toastsAre(crew, ["First: Ended with an error (code 1)"]);
  await fall("Second");
  await toastsAre(crew, ["Second: Ended with an error (code 1)", "First: Ended with an error (code 1)"]);
  const typing = () => terminalOn(crew).evaluate((page) => page.contains(document.activeElement));
  assert.ok(await typing(), "they do not take the focus");
  await crew.window.keyboard.press("F8");
  await waitFor(() => toast(crew, "Second").evaluate((one) => one === document.activeElement), { message: "the newest has the focus" });
  await crew.window.keyboard.press("Escape");
  await toastsAre(crew, ["First: Ended with an error (code 1)"]);
  await waitFor(() => toast(crew, "First").evaluate((one) => one === document.activeElement), { message: "the next one has it" });
  await crew.window.keyboard.press("Escape");
  await toastsAre(crew, []);
  await waitFor(typing, { message: "the terminal has the keys again" });

  // In a page the window has no focus of its own, and is still the one the person is in.
  const before = await systemEver(crew);
  await openPage(crew, `${web.origin}/page`);
  await loaded(crew, `${web.origin}/page`);
  await pressInPage(crew, `${web.origin}/page`);
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW"), { message: "the page has the focus" });
  await fall("Third");
  await toastsAre(crew, ["Third: Ended with an error (code 1)"]);
  await keysInPage(crew, `${web.origin}/page`, "F8");
  await waitFor(() => toast(crew, "Third").evaluate((one) => one === document.activeElement), { message: "it has the focus" });
  await crew.window.keyboard.press("Escape");
  await toastsAre(crew, []);
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW"), { message: "the page has it again" });
  // Four so close would be three and a count.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await fall("Fourth");
  await toastsAre(crew, ["Fourth: Ended with an error (code 1)"]);
  // Its time goes on, with the focus in the page.
  await toastsAre(crew, [], 11_000);
  assert.deepEqual(await systemEver(crew), before);
});

test("one that kept failing is said once, when it is left stopped, and what was so as the window opens is no news", async () => {
  const flaky = await makeService(ask, other(), "Flaky", "exit 1", true);
  await startService(ask, flaky);
  const before = await systemEver(crew);
  // Five times, each after a longer wait.
  await holdsFor(12_000, async () => (await toasts(crew)).length === 0, "it is still being started again");
  await toastsAre(crew, ["Flaky: Ended with an error (code 1), again and again"]);
  await crew.reload();
  await region(crew).waitFor({ state: "attached" });
  await ask("process_update", { workspaceId: flaky.workspaceId, id: flaky.id, name: "Flaky service", autoRestart: false });
  await silent(before);

  await leave(crew);
  await startService(ask, flaky);
  await systemIs(crew, ["Flaky service: Ended with an error (code 1)"]);
  await clickNote(crew);
  await crew.window.getByRole("region", { name: "Flaky service", exact: true }).getByText("Ended with an error (code 1)").waitFor();
  assert.deepEqual(await toasts(crew), []);
});
