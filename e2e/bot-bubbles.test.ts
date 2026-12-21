// A bot's reply is bubbles on the left, cut at each `---` line the bot writes (plan 2026-11, work 16).
// A session's reply to the same words stays in the column. The fake claude's `bubbles` turn answers
// in three bubbles: one idea, an idea with a list, a question.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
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

/** A PNG of `width` by `height`, a diagonal blend from one colour to the other, so its shape shows in the box. */
function png(width: number, height: number, from: [number, number, number], to: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      for (let c = 0; c < 3; c++) rows[row + 1 + x * 3 + c] = Math.round(from[c]! + (to[c]! - from[c]!) * t);
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** Pictures on the agent's machine, and a reply that shows them every way an agent writes one. */
function imageReply(crew: Crew): string {
  const dir = path.join(crew.home, "shots");
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    page: png(640, 400, [70, 120, 220], [150, 210, 255]),
    form: png(480, 360, [40, 160, 120], [190, 240, 200]),
    tall: png(180, 900, [220, 120, 60], [255, 220, 150]),
    wide: png(1600, 160, [140, 80, 200], [230, 190, 255]),
    end: png(400, 400, [200, 60, 110], [255, 190, 210]),
  };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${name}.png`), data);
  const at = (name: string) => path.join(dir, `${name}.png`);
  return [
    "I opened the page and took a screenshot:",
    `![page](${at("page")})`,
    `The form loads too, here it is ![form](${at("form")}) with every field filled.`,
    "",
    "Three more, one tall, one wide, one square:",
    "",
    `![tall](${at("tall")}) ![wide](${at("wide")})`,
    `![end](${at("end")})`,
    "",
    "Anything else to check?",
  ].join("\n");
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
  await waitFor(async () => (await reply.locator(".crew-md-prose").count()) === 3 && (await reply.locator(".crew-md-prose").last().innerText()).endsWith("?"), { message: "the reply is three bubbles, the last one written" }).catch(async (error) => {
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
  // Each bubble has its own time and copy beside it, shown on hover; nothing is fixed under the reply.
  await waitFor(async () => (await reply.locator(".crew-copy-aside").count()) === 3, { message: "every bubble has its actions once the reply is written" });
  assert.equal(await crew.window.locator("[data-turn-footer]:visible").count(), 0);
  const aside = reply.locator(".crew-copy-aside").nth(1);
  assert.equal(await aside.evaluate((el) => getComputedStyle(el).opacity), "0");
  await bubbles.nth(1).hover();
  await waitFor(async () => (await aside.evaluate((el) => getComputedStyle(el).opacity)) === "1", { message: "the second bubble's actions show on hover" });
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

test("a bot's images leave its bubbles however it wrote them, and the words around them stay whole", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), imageReply(crew));
  await newTabPick(crew, "Bot");
  const dialog = crew.window.getByRole("dialog", { name: "New bot" });
  await dialog.waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill("Scout");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await dialog.waitFor({ state: "detached" });
  const bot = await waitFor(async () => (await sessions(crew, workspace.id)).find((row) => row.name === "Scout"), { message: "crewd has the bot" });
  await sessionRow(crew, bot).first().click({ force: true });
  await composerOf(crew, bot).waitFor();
  // Its first screen is a new tab's: its face and name over the composer, and no suggestions or keys under it.
  await crew.window.getByRole("heading", { name: "Scout" }).waitFor();
  assert.equal(await crew.window.locator(".ds-starter:visible, kbd:visible").count(), 0);
  await shots(crew, "bot-empty");

  await sendInChat(crew, "replyfile");
  await turnOver(crew);
  const reply = replyIn(crew);
  await waitFor(async () => /Anything else to check\?/.test(await reply.innerText()), { message: "the reply arrived" });
  await waitFor(async () => (await reply.locator(".crew-md-image img").count()) === 5, { message: "every image is drawn" });
  // No image is in a bubble, and no bubble is cut mid-sentence: the sentence around the form reads whole.
  assert.equal(await reply.locator(".crew-md-prose .crew-md-image").count(), 0);
  const bubbles = await reply.locator(".crew-md-prose").allInnerTexts();
  assert.deepEqual(bubbles.map((text) => text.trim()), [
    "I opened the page and took a screenshot:",
    "The form loads too, here it is with every field filled.",
    "Three more, one tall, one wide, one square:",
    "Anything else to check?",
  ]);
  // Images that follow each other share one row; each set sits under the words it came with.
  const rows = await reply.locator(".crew-md-wide").evaluateAll((all) => all.map((el) => el.querySelectorAll(".crew-md-image").length));
  assert.deepEqual(rows, [1, 1, 3]);
  await shots(crew, "bot-images");
  await reply.locator(".crew-md-image").first().scrollIntoViewIfNeeded();
  await crew.window.evaluate(() => document.querySelector(".crew-md.is-bot")?.scrollIntoView({ block: "start" }));
  await shots(crew, "bot-images-top");
});

test("a session's images leave its prose the same way, in the column", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  fs.writeFileSync(path.join(crew.home, "fake-claude-reply.txt"), imageReply(crew));
  await crew.window.locator("[data-workspace-start]").waitFor().catch(() => undefined);
  await shots(crew, "new-tab");
  await newSession(crew, workspace.id);
  // A new session's first screen is the new tab's: the question, the composer, nothing under it.
  await crew.window.getByRole("heading", { name: "What are we working on?" }).waitFor();
  assert.equal(await crew.window.locator(".ds-starter:visible, kbd:visible").count(), 0);
  await shots(crew, "session-empty");
  await sendInChat(crew, "replyfile");
  await turnOver(crew);
  const reply = replyIn(crew);
  await waitFor(async () => (await reply.locator(".crew-md-image img").count()) === 5, { message: "every image is drawn" });
  assert.equal(await reply.locator(".crew-md-prose .crew-md-image").count(), 0);
  await waitFor(async () => /Anything else to check\?/.test(await reply.innerText()), { message: "the reply arrived" });
  await shots(crew, "session-images");
});
