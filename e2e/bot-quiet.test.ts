// A bot with nothing to tell the user answers exactly `NO_REPLY` (plan 2026-11, work 8): no bubble, not
// even for a moment while it arrives, no unread mark and no banner. The fake claude's `quiet` turn answers
// it; `bubbles` after it answers in three bubbles, as in bot-bubbles.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { composerOf, holdsFor, launchCrew, lightIn, newSession, newTabPick, sendInChat, sessionRow, sessionTab, sessions, storedStatus, turnOver, waitFor, type Crew } from "./harness.ts";

type Banner = { title: string; body: string };

/** Takes over the banner channel: what the window asks to show is kept, not shown. */
async function recordBanners(crew: Crew): Promise<() => Promise<Banner[]>> {
  await crew.app.evaluate(({ ipcMain }) => {
    const shown: Banner[] = [];
    (globalThis as { banners?: Banner[] }).banners = shown;
    ipcMain.removeHandler("notify");
    ipcMain.handle("notify", (_event, banner: Banner) => {
      shown.push({ title: banner.title, body: banner.body });
      return "shown";
    });
  });
  return () => crew.app.evaluate(() => [...((globalThis as { banners?: Banner[] }).banners ?? [])]);
}

test("a bot's NO_REPLY is never drawn, never unread and never rung, and its next reply is bubbles", async (t) => {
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
  const banners = await recordBanners(crew);

  // Whatever the window paints, the word never shows up in it, not even while it streams in.
  await crew.window.evaluate(() => {
    const seen = window as unknown as { sawNoReply?: boolean };
    new MutationObserver(() => {
      if (document.body.textContent?.includes("NO_REPLY")) seen.sawNoReply = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  // The turn ends out of sight: a reply would leave the row unread and ring.
  await sendInChat(crew, "work 2 quiet");
  await waitFor(async () => (await storedStatus(crew, bot.id)) === "working", { message: "the turn began" });
  const other: Session = await newSession(crew, workspace.id);
  assert.ok(other.id);
  await waitFor(async () => (await storedStatus(crew, bot.id)) === "idle" && (await lightIn(sessionRow(crew, bot))) === "Idle", { timeout: 15_000, message: "the bot's turn ended idle" });
  await holdsFor(
    2000,
    async () => (await storedStatus(crew, bot.id)) === "idle" && (await lightIn(sessionRow(crew, bot))) === "Idle" && (await banners()).length === 0,
    "the quiet turn left an unread mark or a banner",
  );

  await sessionTab(crew, bot).click();
  await composerOf(crew, bot).waitFor();
  assert.equal(await crew.window.locator("[data-message='assistant']:visible").count(), 0, "no bubble for the quiet reply");
  assert.equal(await crew.window.evaluate(() => (window as unknown as { sawNoReply?: boolean }).sawNoReply === true), false, "NO_REPLY was on screen");

  // The next turn is bubbles, as bot-bubbles has them.
  await sendInChat(crew, "bubbles");
  await turnOver(crew);
  const reply = crew.window.locator("[data-message='assistant']:visible .crew-md").last();
  await reply.waitFor();
  await waitFor(async () => (await reply.locator(".crew-md-prose").count()) === 3, { message: "the reply is three bubbles" });
});
