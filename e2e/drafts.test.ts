// What is being written in a composer is a draft, kept in crewd's store under
// the session's or the workspace's id: it is in the same composer again after
// the window reloads, after its tab closes and after another workspace was on
// screen, and it is gone once the message it became was taken.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import {
  chatLine,
  composerOf,
  editorText,
  holdsFor,
  launchCrew,
  newSession,
  sendInChat,
  sessionRow,
  sessions,
  sessionTab,
  waitFor,
  workspaceMark,
  type Crew,
} from "./harness.ts";

type Stored = { text: string; files: unknown[]; at: number };

/** The draft crewd holds under `key`, or null. */
async function stored(crew: Crew, key: string): Promise<Stored | null> {
  const raw = await crew.request<string | null>("state_get", { key });
  return raw ? (JSON.parse(raw) as Stored) : null;
}

/** The copies of drafts the window still holds for itself: the ones crewd has not confirmed. */
const journaled = (crew: Crew) =>
  crew.window.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("crew-draft:")));

/** The start screen's composer. */
const startField = (crew: Crew) => crew.window.getByRole("textbox", { name: "Ask anything" });

/** `field` reads `text`, and goes on reading it once the stored drafts have had time to arrive. */
async function reads(field: ReturnType<typeof composerOf>, text: string, why: string): Promise<void> {
  await waitFor(async () => (await editorText(field)) === text, { message: why });
  await holdsFor(1000, async () => (await editorText(field)) === text || `it reads ${JSON.stringify(await editorText(field))}`, why);
}

test("what is typed in a session's composer is back after the window reloads", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const session = await newSession(crew, workspace.id);
  const key = `draft:session:${session.id}`;

  await composerOf(crew, session).fill("half a thought");
  // Once the typing pauses crewd has it, and the window's own copy is let go.
  await waitFor(async () => (await stored(crew, key))?.text === "half a thought", { message: "crewd holds the draft" });
  await waitFor(async () => (await journaled(crew)).length === 0, { message: "the window lets its copy go" });

  await crew.reload();
  await reads(composerOf(crew, session), "half a thought", "the draft is back after the reload");

  // Typing goes on from the end of the draft that came back, not in front of it. And a reload that does
  // not wait for the pause: the window's own copy covers the gap.
  await composerOf(crew, session).focus();
  await crew.window.keyboard.type(", and more");
  assert.equal(await editorText(composerOf(crew, session)), "half a thought, and more");
  await crew.reload();
  await reads(composerOf(crew, session), "half a thought, and more", "what was typed just before the reload is back");
  await waitFor(async () => (await stored(crew, key))?.text === "half a thought, and more", { message: "crewd holds it too, after the reload" });

  // Emptied, it leaves crewd's store.
  await composerOf(crew, session).fill("");
  await waitFor(async () => (await stored(crew, key)) === null, { message: "an empty draft is deleted" });
});

test("a session with something written in it is kept when its tab closes, and its draft is there when it opens again", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  // Nothing was said in it: without the draft, closing its tab would delete it.
  const session = await newSession(crew, workspace.id);
  await composerOf(crew, session).fill("written, not sent");

  const tab = sessionTab(crew, session);
  await tab.getByRole("button", { name: "Close tab" }).click();
  await tab.waitFor({ state: "detached" });
  await holdsFor(
    2000,
    async () => (await crew.request<Session | null>("session_get", { id: session.id })) !== null,
    "crewd deleted a session that held a draft",
  );
  assert.equal((await stored(crew, `draft:session:${session.id}`))?.text, "written, not sent");

  await sessionRow(crew, session).first().click({ force: true });
  await reads(composerOf(crew, session), "written, not sent", "the draft is in the composer the tab opens again");
  // The tab opens with the caret where the draft ends: what is typed next comes after it.
  await composerOf(crew, session).focus();
  await crew.window.keyboard.type(", yet");
  assert.equal(await editorText(composerOf(crew, session)), "written, not sent, yet");
});

test("what is typed on the start screen is back after another workspace was on screen, and after a reload", async (t) => {
  const crew = await launchCrew({ repos: ["app", "api"] });
  t.after(() => crew.close());
  const [app, api] = crew.workspaces;
  assert.ok(app && api);

  await startField(crew).fill("plan the week");
  await workspaceMark(crew, "api").click();
  // Each workspace has a start screen of its own.
  await reads(startField(crew), "", "the other workspace's start screen is empty");
  await startField(crew).fill("something else");

  await workspaceMark(crew, "app").click();
  await reads(startField(crew), "plan the week", "the draft is back with its workspace");
  await waitFor(async () => (await stored(crew, `draft:start:${app.id}`))?.text === "plan the week", { message: "crewd holds the start screen's draft" });
  assert.equal((await stored(crew, `draft:start:${api.id}`))?.text, "something else");

  await crew.reload();
  await reads(startField(crew), "plan the week", "the draft is back after the reload");

  // Sent, it starts a session with it as the first message, and nothing of it is left anywhere.
  await startField(crew).press("Enter");
  await chatLine(crew, /^Reply 1: plan the week/).waitFor({ timeout: 30_000 });
  const made = await waitFor(async () => (await sessions(crew, app.id)).find((row) => row.kind === "terminal"), {
    message: "the start screen made a session",
  });
  await waitFor(
    async () => (await stored(crew, `draft:start:${app.id}`)) === null && (await stored(crew, `draft:session:${made.id}`)) === null,
    { message: "the sent draft leaves crewd's store" },
  );
  await crew.reload();
  await reads(composerOf(crew, made), "", "the session's composer is empty after the reload");
  // The other workspace's is still its own.
  await workspaceMark(crew, "api").click();
  await reads(startField(crew), "something else", "the other workspace kept its draft");
});

test("a message that was sent is not in the composer after the window reloads", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const session = await newSession(crew, workspace.id);
  const key = `draft:session:${session.id}`;

  await composerOf(crew, session).fill("hello there");
  await waitFor(async () => (await stored(crew, key))?.text === "hello there", { message: "crewd holds the draft before it is sent" });
  await sendInChat(crew, "hello there");
  await chatLine(crew, "Reply 1: hello there").waitFor({ timeout: 30_000 });
  await waitFor(async () => (await stored(crew, key)) === null, { message: "the sent draft leaves crewd's store" });
  assert.deepEqual(await journaled(crew), [], "the window kept a copy of a sent draft");

  await crew.reload();
  await chatLine(crew, "Reply 1: hello there").waitFor({ timeout: 30_000 });
  await reads(composerOf(crew, session), "", "the composer is empty after the reload");
});
