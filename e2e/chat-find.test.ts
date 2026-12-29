// ⌘F in a chat, against the real daemon: it counts the messages of the whole conversation that have the words, goes from one to the next wherever
// they are, opens what one is folded in, and marks the words on screen. Run it on an older crewd too: it needs nothing new of it.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, messageField, MOD, remoteRequest, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const TURNS = 1000;
const ids: Record<string, string> = {};
const SHOTS = process.env.CHAT_FIND_SHOTS;

type Said = { role: string; text: string; extra?: object };
/** What was said in a chat, straight in the database: so many turns would take minutes to have. */
function keep(session: string, blocks: Said[], dir = crew.userData) {
  const database = new DatabaseSync(path.join(dir, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
  database.exec("BEGIN");
  blocks.forEach(({ role, text, extra = {} }, at) => insert.run(session, at + 1, `${session}-${at + 1}`, role, text, Date.now() - (blocks.length - at) * 1000, JSON.stringify(extra)));
  database.exec("COMMIT");
  database.close();
}
const ran = (name: string): Said => ({ role: "tool", text: name, extra: { tool: { callId: name, name: "Bash", title: name, status: "completed", detail: { kind: "command", command: name, output: `pelican printed by ${name}` } } } });
const me = (text: string): Said => ({ role: "user", text });
const it = (text: string): Said => ({ role: "assistant", text });
const thought = (text: string): Said => ({ role: "reasoning", text });
const LONG = Array.from({ length: 60 }, (_, at) => `Line ${at + 1} of a long answer about nothing in particular.`).join("\n\n");

before(async () => {
  crew = await launchCrew();
  const workspaceId = crew.workspaces[0]!.id;
  for (const [name, kind] of [["Long talk", "terminal"], ["Keeper", "bot"], ["Shapes", "terminal"], ["Live", "terminal"]] as const)
    ids[name] = (await crew.request<Session>("session_create", { workspaceId, kind, name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  crew = await crew.restart(async () => {
    keep(
      ids["Long talk"]!,
      Array.from({ length: TURNS }, (_, at) => at + 1).flatMap((n) => [
        me(n === 60 ? "Question 60 about the pelican" : `Question ${n}.`),
        thought(`Thinking of the pelican ${n}`),
        ran(`run-${n}`),
        ran(`again-${n}`),
        it(n === 500 ? `${LONG}\n\nAnd there it is, a **Pelícano** and a pelican.` : n === 990 ? "The pelicans came back." : `Answer ${n}, with everything in it.`),
      ]),
    );
    keep(ids.Keeper!, [
      me("Watch the heron"), ran("one"), it("The heron waits by the water"), ran("two"), it("I will tell you when it leaves"),
      { role: "user", text: "Time to look", extra: { hidden: true } }, ran("three"), it("The heron is still there"), ran("four"), it("NO_REPLY"),
      me("And now?"), it("The heron left"),
    ]); // prettier-ignore
    keep(ids.Shapes!, [
      me("I don't know where src/lib/x.ts goes, and `ibis` is a word of mine"),
      it("See [the notes](https://ibis.example.com/a) for that."),
      it("In **src/lib/x.ts**, the *ibis* goes first.\n\n| Bird | Where |\n|---|---|\n| ibis | a very long cell so that the table is wide, wider than the page is, and has to be scrolled to its side to be read whole, until the crane at the end |\n\n```ts\nconst ibis = \"in code\"; // don’t touch\n```\n\n<!-- ibis -->"),
      me("Thanks. Is the lib done?"),
      it("Yes, and x is a letter."),
    ]);
    keep(ids.Live!, [me("Hello"), it("An alphabet of words."), me("More"), it(LONG)]);
  });
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
  if (process.platform === "linux") await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.showInactive()));
  crew.window.on("pageerror", (error) => errors.push(error.message));
});
const errors: string[] = [];

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const beside = () => crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true });
const bar = (on = page()) => on.getByRole("search", { name: "Find in chat" });
const field = (on = page()) => bar(on).getByRole("textbox");
const count = (on = page()) => bar(on).getByRole("status").textContent();
const counts = (words: string, on = page()) => waitFor(async () => (await count(on)) === words, { message: `it says "${words}"` }).catch(async () => assert.equal(await count(on), words));
const open = async (name: string) => {
  await crew.window.locator(`.win-list button[title="${name}"]`).click();
  await page().locator(".talk-row").first().waitFor();
};
const shot = async (name: string) => {
  if (!SHOTS) return;
  // A change of theme takes a moment.
  await crew.window.evaluate(() => Promise.all(document.getAnimations().filter((one) => one instanceof CSSTransition).map((one) => one.finished.catch(() => {}))));
  await crew.window.screenshot({ path: path.join(SHOTS, `chatfind-${name}.png`) });
};

/** The words that are marked, in a chat, and which of them are painted where they can be read. */
const marked = (on: Locator, name: "chat-find" | "chat-find-at") =>
  on.evaluate((panel, name) => {
    const view = panel.querySelector(".talk-view")!.getBoundingClientRect();
    return [...(CSS.highlights.get(name) ?? [])].flatMap((one) => {
      if (!panel.contains(one.startContainer)) return [];
      const range = document.createRange();
      range.setStart(one.startContainer, one.startOffset);
      range.setEnd(one.endContainer, one.endOffset);
      const box = range.getBoundingClientRect();
      return [{ text: range.toString(), line: one.startContainer.parentElement!.closest("p, td, code, li, .words > div")?.textContent ?? "", seen: box.top >= view.top && box.bottom <= view.bottom && box.left >= view.left && box.right <= view.right }];
    });
  }, name);
const marks = (...words: string[]) => {
  const now = async () => [...(await marked(page(), "chat-find-at")), ...(await marked(page(), "chat-find"))].map(({ text }) => text);
  return waitFor(async () => (await now()).join() === words.join(), { message: `"${words.join('", "')}" are marked` }).catch(async () => assert.deepEqual(await now(), words));
};
/** The message that is shown, once its words are on screen. */
const shows = async (line: string, on = page()) => {
  await waitFor(async () => (await marked(on, "chat-find-at"))[0]?.line.includes(line), { message: `"${line}" is the one shown` }).catch(async () => assert.deepEqual(await marked(on, "chat-find-at"), line));
  await waitFor(async () => (await marked(on, "chat-find-at"))[0]!.seen, { message: `"${line}" can be read` });
};

test("it counts the messages of all of it, and starts at the nearest above", async () => {
  await open("Long talk");
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("pelican");
  // Not the thoughts, nor what was printed.
  await counts("3 of 3");
  await shows("The pelicans came back.");
  assert.deepEqual((await marked(page(), "chat-find-at")).map(({ text }) => text), ["pelican"]);
  await shot("inset-light");
});

test("it goes in the order of the conversation, far away too, and around its ends", async () => {
  await crew.window.keyboard.press("Shift+Enter");
  await counts("2 of 3");
  // Far down in a long answer, without its accent, and each word that is in it.
  await shows("And there it is");
  assert.deepEqual((await marked(page(), "chat-find-at")).map(({ text }) => text), ["Pelícan", "pelican"]);
  await crew.window.keyboard.press(`${MOD}+Shift+g`);
  await counts("1 of 3");
  await shows("Question 60 about the pelican");
  await crew.window.keyboard.press("Enter");
  await crew.window.keyboard.press("Enter");
  await counts("3 of 3");
  await shows("The pelicans came back.");
  await crew.window.keyboard.press(`${MOD}+g`);
  await counts("1 of 3");
  await shows("Question 60 about the pelican");
  await shot("far");
});

test("Escape takes it all away and gives the keys back", async () => {
  await crew.window.keyboard.press("Escape");
  await bar().waitFor({ state: "detached" });
  assert.deepEqual(await marked(page(), "chat-find"), []);
  assert.deepEqual(await marked(page(), "chat-find-at"), []);
  const writer = messageField(page());
  await writer.focus();
  await crew.window.keyboard.press(`${MOD}+f`);
  await field().and(crew.window.locator(":focus")).waitFor();
  await crew.window.keyboard.press("Escape");
  await writer.and(crew.window.locator(":focus")).waitFor();
});

test("what the person opened is shut once the find has gone far from it, and is where it was", async () => {
  const last = () => page().locator(`[data-row$="-${(TURNS - 1) * 5 + 2}"] > button`);
  await page().getByRole("button", { name: "Go to the end" }).click();
  await last().click();
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("question pelican");
  await counts("1 of 1");
  await shows("Question 60 about the pelican");
  assert.equal(await last().count(), 0);
  await field().fill(`with ${TURNS}`);
  await counts("1 of 1");
  await shows(`Answer ${TURNS}`);
  // What is far from the screen is not drawn, and what comes back is drawn as it is to begin with: shut.
  assert.equal(await last().getAttribute("aria-expanded"), "false");
  assert.equal(await page().locator(".work-panel").count(), 0);
  await crew.window.keyboard.press("Escape");
});

test("the palette offers it with a chat in front, and only then", async () => {
  const look = async () => {
    await crew.window.keyboard.press(`${MOD}+k`);
    await crew.window.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("find in chat");
  };
  const offer = crew.window.getByRole("option", { name: "Find in chat", exact: true });
  await look();
  await offer.click();
  await field().and(crew.window.locator(":focus")).waitFor();
  await crew.window.keyboard.type("pelican");
  assert.equal(await field().inputValue(), "pelican");
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByText("Services", { exact: true }).click();
  await look();
  await waitFor(async () => (await crew.window.getByRole("dialog", { name: "Search" }).getByRole("combobox").inputValue()) === "find in chat");
  assert.equal(await offer.count(), 0);
  // The first one is for what was typed.
  await crew.window.keyboard.press("Escape");
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("dialog", { name: "Search" }).waitFor({ state: "detached" });
});

test("a note folded in a bot's work is opened, and what it never said does not count", async () => {
  await open("Keeper");
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("heron");
  await counts("3 of 3");
  await shows("The heron left");
  await crew.window.keyboard.press("Shift+Enter");
  await counts("2 of 3");
  await shows("The heron waits by the water");
  await shot("folded");
  await crew.window.keyboard.press("Shift+Enter");
  // The first thing said is under the bar until it is gone to.
  await shows("Watch the heron");
  const [words, over] = await Promise.all([page().getByText("Watch the heron").boundingBox(), bar().boundingBox()]);
  assert.ok(words!.y >= over!.y + over!.height, "the bar is not over it");
  await shot("first");
  await field().fill("no_reply");
  await counts("None");
});

test("it reads words as the index does, and only counts what is drawn", async () => {
  await open("Shapes");
  await crew.window.keyboard.press(`${MOD}+f`);
  // Not the address of the link, nor the comment.
  await crew.window.keyboard.type("IBIS");
  await counts("2 of 2");
  await shows("the ibis goes first");
  assert.deepEqual((await marked(page(), "chat-find-at")).map(({ line }) => line), ["In src/lib/x.ts, the ibis goes first.", "ibis", "const ibis = \"in code\"; // don’t touch"]);
  assert.equal((await marked(page(), "chat-find")).length, 1);
  await shot("shapes-light");
  await crew.window.emulateMedia({ colorScheme: "dark" });
  await shot("shapes-dark");
  await crew.window.emulateMedia({ colorScheme: null });
  await field().fill("src/lib/x.ts");
  await counts("2 of 2");
  await marks("src/lib/x.ts", "src/lib/x.ts");
  await field().fill("don't");
  await marks("don’t", "don't");
  await counts("2 of 2");
  // Several words, each anywhere in the message.
  await field().fill("know wor");
  await counts("1 of 1");
  await marks("know", "wor");
  // In a cell out of sight.
  await field().fill("crane");
  await counts("1 of 1");
  await shows("until the crane");
  await field().fill("--");
  await waitFor(async () => (await count()) === "", { message: "it says nothing of what it can't look for" });
  await field().fill("walrus");
  await counts("None");
  await crew.window.keyboard.press("Escape");
});

test("while an agent writes the count follows, and what is shown stays where it is", async () => {
  await open("Live");
  // What a person says takes them to the end: they said it before.
  void crew.request("turn_start", { sessionId: ids.Live, cwd: crew.workspaces[0]!.path, text: "perfstream 12 60 4" });
  await page().getByText("perfstream 12 60 4").waitFor();
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("alphab");
  await counts("1 of 1");
  await shows("An alphabet of words.");
  // Its first letters are also in what is being written, which is the nearest over what was being read.
  await crew.window.keyboard.press("Backspace");
  await waitFor(async () => /^1 of [2-9]$/.test((await count()) ?? ""), { message: "what is being written counts" });
  await waitFor(async () => (await marked(page(), "chat-find-at")).length > 3, { message: "what is being written is marked" });
  // Around to the oldest of them: what comes after does not take it from the screen.
  await crew.window.keyboard.press("Shift+Enter");
  await shows("An alphabet of words.");
  const top = () => page().locator(".talk-text", { hasText: "An alphabet" }).evaluate((text) => text.getBoundingClientRect().top);
  const was = await top();
  const [, many] = /of (\d+)$/.exec((await count())!)!;
  await waitFor(async () => Number(/of (\d+)$/.exec((await count()) ?? "")?.[1]) > Number(many), { message: "what it writes next counts", timeout: 20_000 });
  assert.equal(await top(), was);
  await waitFor(async () => (await crew.request<{ working: boolean }>("transcript_tail", { sessionId: ids.Live, limit: 1 })).working === false, { message: "it ended" });
  await crew.window.keyboard.press("Escape");
});

test("two chats side by side have each its own, and a tab that goes takes its marks", async () => {
  await open("Shapes");
  const tab = (name: string) => crew.window.getByRole("tab", { name });
  await tab("Shapes").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the right side" }).click();
  await beside().locator(".talk-row").first().waitFor();
  await open("Keeper");
  await crew.window.keyboard.press(`${MOD}+f`);
  await field().and(crew.window.locator(":focus")).waitFor();
  await crew.window.keyboard.type("heron");
  await counts("3 of 3");
  await messageField(beside()).click();
  await crew.window.keyboard.press(`${MOD}+f`);
  await field(beside()).and(crew.window.locator(":focus")).waitFor();
  await crew.window.keyboard.type("ibis");
  await counts("2 of 2", beside());
  await counts("3 of 3");
  const texts = async (on: Locator) => [...new Set((await Promise.all((["chat-find", "chat-find-at"] as const).map((name) => marked(on, name)))).flat().map(({ text }) => text))];
  await waitFor(async () => (await texts(page())).join() === "heron" && (await texts(beside())).join() === "ibis", { message: "each has its own marks" });
  await shot("two");
  await crew.window.emulateMedia({ colorScheme: "dark" });
  await shot("two-dark");
  await crew.window.emulateMedia({ colorScheme: null });
  await tab("Shapes").click({ button: "middle" });
  const all = () => crew.window.evaluate(() => ["chat-find", "chat-find-at"].flatMap((name) => [...(CSS.highlights.get(name) ?? [])]).map((one) => ({ text: one.startContainer.textContent!.slice(one.startOffset, one.endOffset).toLowerCase(), there: one.startContainer.isConnected })));
  await waitFor(async () => (await all()).every(({ text, there }) => text === "heron" && there), { message: "the marks of the one that went are gone" });
  await open("Long talk");
  assert.deepEqual(await all(), []);
  await open("Keeper");
  assert.equal(await bar().count(), 0);
});

test("without the index it finds what is here", async () => {
  if (SHOTS) await crew.window.evaluate(() => localStorage.setItem("crew:frame", JSON.stringify({ state: { layout: "flat", panel: false }, version: 0 })));
  await crew.reload();
  await open("Long talk");
  // As a Crew from before it would answer.
  await crew.window.evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      return send.call(this, typeof data === "string" ? data.replace('"messages_search"', '"messages_search_of_later"') : data);
    };
  });
  await crew.window.keyboard.press(`${MOD}+f`);
  await crew.window.keyboard.type("pelican");
  await counts("1 of 1");
  await shows("The pelicans came back.");
  await shot("flat-light");
  await crew.window.keyboard.press("Escape");
});

test("on a machine that is off it finds what is here", async () => {
  const remote = await addRemote(crew, "devbox", { latencyMs: 20 });
  try {
    const there = await remoteRequest<Workspace>(remote, "workspace_create", { name: "far", path: await crew.makeRepo("far") });
    const { id } = await remoteRequest<Session>(remote, "session_create", { workspaceId: there.id, kind: "terminal", name: "Far away", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    await remote.stop();
    keep(id, Array.from({ length: 400 }, (_, at) => (at % 2 ? it(at === 1 ? "An old puffin" : at > 390 ? `A puffin ${at}` : "Nothing") : me("What?"))), remote.dataDir);
    await remote.start();
    remote.link(true);
    await crew.reload();
    await crew.window.keyboard.press(`${MOD}+k`);
    await crew.window.getByRole("dialog").getByRole("combobox").fill("Far away");
    await crew.window.getByRole("option", { name: /^Far away/ }).first().click();
    await page().getByText("A puffin 399").waitFor();
    await crew.window.keyboard.press(`${MOD}+f`);
    await crew.window.keyboard.type("puffin");
    await counts("6 of 6");
    // It goes while the bar is open, and then it is off when it is asked for.
    remote.link(false);
    await field().fill("a puffin");
    await counts("5 of 5");
    await shows("A puffin 399");
    await crew.window.keyboard.press("Shift+Enter");
    await shows("A puffin 397");
    await crew.window.keyboard.press("Escape");
    await page().getByText(/is off|offline|not reach|reconnect/i).first().waitFor();
    await crew.window.keyboard.press(`${MOD}+f`);
    await crew.window.keyboard.type("puffin");
    await counts("5 of 5");
    assert.equal(await crew.window.getByRole("alert").count(), 0);
    await shot("off");
  } finally {
    await remote.stop();
  }
});

test("nothing went wrong on the way", () => assert.deepEqual(errors, []));
