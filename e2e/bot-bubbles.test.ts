// A bot's reply is bubbles on the left, cut at each `---` line the bot writes (plan 2026-11, work 16).
// A session's reply to the same words stays in the column. The fake claude's `bubbles` turn answers
// in three bubbles: one idea, an idea with a list, a question.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { composerOf, launchCrew, newSession, newTabPick, sendInChat, sessionRow, sessions, turnOver, waitFor, type Crew } from "./harness.ts";

/** The window in light and dark, when E2E_SHOTS names a folder. */
async function shots(crew: Crew, name: string) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  await crew.window.emulateMedia({ colorScheme: "light" });
  await crew.window.screenshot({ path: path.join(dir, `${name}.png`) });
  await crew.window.emulateMedia({ colorScheme: "dark" });
  await crew.window.screenshot({ path: path.join(dir, `${name}-dark.png`) });
  await crew.window.emulateMedia({ colorScheme: null });
}

/** The reply the chat on screen shows last: its bubbles, in order, as the user reads them. */
function replyIn(crew: Crew) {
  return crew.window.locator("[data-message='assistant']:visible .crew-md").last();
}

test("a bot answers in three bubbles, and no separator is ever shown", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await newTabPick(crew, "Bot");
  const dialog = crew.window.getByRole("dialog", { name: "New bot" });
  await dialog.waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill("Planner");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await dialog.waitFor({ state: "detached" });
  const bot = await waitFor(async () => (await sessions(crew, workspace.id)).find((row) => row.name === "Planner"), { message: "crewd has the bot" });
  await sessionRow(crew, bot).first().click({ force: true });
  await composerOf(crew, bot).waitFor();

  await sendInChat(crew, "bubbles");
  await turnOver(crew);
  const reply = replyIn(crew);
  await reply.waitFor();
  await waitFor(async () => (await reply.locator(".crew-md-prose").count()) === 3, { message: "the reply is three bubbles" }).catch(async (error) => {
    throw new Error(`${String(error)}\n${(await reply.evaluate((el) => el.outerHTML)).slice(0, 1500)}`);
  });

  const bubbles = reply.locator(".crew-md-prose");
  assert.match(await bubbles.nth(0).innerText(), /^First idea\.$/);
  assert.match(await bubbles.nth(1).innerText(), /^Second idea, with a list:\s+one\s+two$/);
  assert.match(await bubbles.nth(2).innerText(), /^Third: is it fine\?$/);
  // A bubble is a filled box on the left, not text on the canvas; the list stays in the bubble that introduces it.
  const looks = await bubbles.evaluateAll((all) =>
    all.map((el) => {
      const style = getComputedStyle(el);
      return { fill: style.backgroundColor, radius: parseFloat(style.borderTopLeftRadius), list: el.querySelectorAll("li").length };
    }),
  );
  for (const look of looks) {
    assert.notEqual(look.fill, "rgba(0, 0, 0, 0)", "a bubble has its fill");
    assert.equal(look.radius, 20);
  }
  assert.deepEqual(looks.map((look) => look.list), [0, 2, 0]);
  // The separator never shows: not as text, not as a rule, not as a heading.
  assert.doesNotMatch(await reply.innerText(), /---/);
  assert.equal(await reply.locator("hr, [data-streamdown='horizontal-rule'], [data-streamdown^='heading']").count(), 0);
  assert.equal(await reply.evaluate((el) => el.classList.contains("is-bot")), true);
  await shots(crew, "bot-bubbles");
});

test("a session answers the same words in the column, with no bubbles", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const session: Session = await newSession(crew, workspace.id);
  await sendInChat(crew, "bubbles");
  await turnOver(crew);
  const reply = replyIn(crew);
  await reply.waitFor();
  await waitFor(async () => /Third: is it fine/.test(await reply.innerText()), { message: "the reply arrived" });
  assert.equal(await reply.evaluate((el) => el.classList.contains("is-bot")), false);
  const fills = await reply.locator(".crew-md-prose").evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
  assert.ok(fills.length > 0 && fills.every((fill) => fill === "rgba(0, 0, 0, 0)"), `no fill on a session's prose, got ${fills.join(" ")}`);
  assert.ok(session.id);
});
