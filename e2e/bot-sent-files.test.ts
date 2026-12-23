// Files a bot sends the user (`send_message` to `user` with `files`) sit under its message as the
// user's own attachments do, on the bot's side: Crew keeps a copy, so they open after the
// original is gone. A file too big goes nowhere, and the bot is told why.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { test } from "node:test";
import { composerOf, launchCrew, newTabPick, sendInChat, sessionRow, sessions, turnOver, waitFor, type Crew } from "./harness.ts";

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

/** A PNG of `width` by `height`, a diagonal blend from one colour to the other. */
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

/** A one-page PDF that says `text`. */
function pdf(text: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${`BT /F1 18 Tf 30 100 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 18 Tf 30 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** The bot's next turn makes these `send_message` calls, for real, over Crew's bridge. */
async function botSends(crew: Crew, calls: object[]): Promise<void> {
  fs.writeFileSync(path.join(crew.home, "fake-claude-send.json"), JSON.stringify(calls));
  await sendInChat(crew, "sendfiles");
  // As the CLI has it, which takes the file away once it made the calls: the window shows no turn yet for a moment after Enter.
  await waitFor(() => !fs.existsSync(path.join(crew.home, "fake-claude-send.json")), { message: "the bot made its calls" });
  await turnOver(crew);
}

/** The last message the bot sent, and its tiles. */
function lastSent(crew: Crew) {
  const row = crew.window.locator("[data-message='assistant']:visible").last();
  return { row, tiles: row.locator("[data-file-chip]") };
}

test("a bot sends the user an image and a PDF, kept and opened after the originals are gone", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await newTabPick(crew, "Bot");
  const dialog = crew.window.getByRole("dialog", { name: "New bot" });
  await dialog.waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill("Analyst");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await dialog.waitFor({ state: "detached" });
  const bot = await waitFor(async () => (await sessions(crew, workspace.id)).find((row) => row.name === "Analyst"), { message: "crewd has the bot" });
  await sessionRow(crew, bot).first().click({ force: true });
  await composerOf(crew, bot).waitFor();

  const dir = path.join(crew.home, "out");
  fs.mkdirSync(dir, { recursive: true });
  const at = (name: string) => path.join(dir, name);
  fs.writeFileSync(at("chart.png"), png(640, 400, [70, 120, 220], [150, 210, 255]));
  fs.writeFileSync(at("Q3 sales.pdf"), pdf("Q3 sales"));

  // An image and a PDF, with a line over them.
  await botSends(crew, [{ to: "user", text: "Here is the Q3 chart and the full export.", files: [at("chart.png"), at("Q3 sales.pdf")] }]);
  const first = lastSent(crew);
  await waitFor(async () => (await first.tiles.count()) === 2, { message: "both files show under the message" });
  assert.match(await first.row.innerText(), /Here is the Q3 chart and the full export\./);
  const [imageTitle, fileTitle] = await first.tiles.evaluateAll((all) => all.map((el) => el.getAttribute("title") ?? ""));
  assert.equal(imageTitle, "chart.png");
  assert.equal(fileTitle, "Q3 sales.pdf", "the hover names the file, not where Crew keeps it");
  // An image sent is drawn as one written in the reply: the same box.
  const box = await first.tiles.first().boundingBox();
  assert.ok(box && Math.round(box.width) === 240 && Math.round(box.height) === 160, `the image keeps the reply's image box: ${JSON.stringify(box)}`);
  // On the bot's side: the tiles start where its bubble starts, not at the user's edge.
  const [bubble, strip] = await Promise.all([
    first.row.locator("[data-bubble], .crew-md-prose").first().boundingBox(),
    first.tiles.first().boundingBox(),
  ]);
  assert.ok(bubble && strip && Math.abs(bubble.x - strip.x) < 4, `tiles line up with the bubble: ${JSON.stringify({ bubble, strip })}`);
  // The originals go; the chat still opens its copies.
  fs.rmSync(dir, { recursive: true });
  await waitFor(async () => (await first.tiles.first().locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)) === 640, {
    message: "the image tile draws the kept copy",
  });
  await shots(crew, "sent-image-and-pdf");
  await first.row.getByRole("button", { name: "Open chart.png" }).click();
  const lightbox = crew.window.getByRole("dialog").last();
  await lightbox.waitFor();
  await waitFor(async () => (await lightbox.locator("img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)) === 640, { message: "the lightbox shows it" });
  await shots(crew, "sent-image-lightbox");
  await crew.window.keyboard.press("Escape");
  await lightbox.waitFor({ state: "detached" });
  await first.row.getByRole("button", { name: "Open Q3 sales.pdf" }).click();
  const viewer = crew.window.getByRole("dialog").last();
  await viewer.waitFor();
  await shots(crew, "sent-pdf-open");
  await crew.window.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });

  // One image alone, no words: the tile is the message.
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(at("dashboard.png"), png(1200, 700, [40, 160, 120], [190, 240, 200]));
  await botSends(crew, [{ to: "user", files: [at("dashboard.png")] }]);
  const alone = lastSent(crew);
  await waitFor(async () => (await alone.tiles.count()) === 1, { message: "one tile" });
  assert.equal((await alone.row.innerText()).trim(), "");
  await shots(crew, "sent-one-image");

  // Three images.
  const three = ["before.png", "after.png", "diff.png"];
  fs.writeFileSync(at(three[0]!), png(480, 360, [220, 120, 60], [255, 220, 150]));
  fs.writeFileSync(at(three[1]!), png(180, 900, [140, 80, 200], [230, 190, 255]));
  fs.writeFileSync(at(three[2]!), png(1600, 160, [200, 60, 110], [255, 190, 210]));
  await botSends(crew, [{ to: "user", text: "Before, after, and what changed.", files: three.map(at) }]);
  await waitFor(async () => (await lastSent(crew).tiles.count()) === 3, { message: "three tiles" });
  await shots(crew, "sent-three-images");

  // Beside an image the reply wrote in markdown, the sent one is its twin.
  fs.writeFileSync(at("inline.png"), png(800, 500, [90, 90, 200], [200, 200, 255]));
  fs.writeFileSync(at("sent.png"), png(800, 500, [200, 140, 60], [255, 230, 180]));
  fs.writeFileSync(at("Q3 sales.pdf"), pdf("Q3 sales"));
  await botSends(crew, [{ to: "user", text: `Written in the reply:\n\n![inline](${at("inline.png")})`, files: [at("sent.png"), at("Q3 sales.pdf")] }]);
  const twins = lastSent(crew);
  await waitFor(async () => (await twins.row.locator(".crew-md-image img").count()) === 2, { message: "the written and the sent image both draw" });
  const [written, sent] = await twins.row.locator(".crew-md-image").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => [r.x, Math.round(r.width), Math.round(r.height)]));
  assert.deepEqual(written!.slice(1), sent!.slice(1), "the same box");
  assert.ok(Math.abs(written![0]! - sent![0]!) < 2, "the same left edge");
  await shots(crew, "sent-beside-markdown");

  // A file that is not an image, under a very long name.
  const long = "Informe trimestral de ventas por región, canal y producto, con proyecciones para el próximo año fiscal y notas del equipo comercial.xlsx";
  fs.writeFileSync(at(long), "not really a spreadsheet");
  fs.writeFileSync(at("notes.md"), "# Notes\n\nShort.");
  await botSends(crew, [{ to: "user", text: "The spreadsheet and my notes.", files: [at(long), at("notes.md")] }]);
  const named = lastSent(crew);
  await waitFor(async () => (await named.tiles.count()) === 2, { message: "two file tiles" });
  // The long name stays in its card.
  const card = await named.tiles.first().boundingBox();
  assert.ok(card && card.width <= 241, `the card keeps its width: ${card?.width}`);
  await shots(crew, "sent-files-long-name");

  // Too big: nothing goes, and the bot reads why on its call.
  const big = at("raw-export.csv");
  fs.closeSync(fs.openSync(big, "w"));
  fs.truncateSync(big, 101 * 1024 * 1024);
  const before = await crew.window.locator("[data-message='assistant'] [data-file-chip]:visible").count();
  await botSends(crew, [{ to: "user", text: "The raw export.", files: [big] }]);
  // The refused call is the only red line, and why is on its hover.
  await waitFor(async () => (await crew.window.locator("[title*='100 MB']").count()) === 1, { message: "the refusal says why on the call" });
  assert.equal(await crew.window.getByText("Couldn't message").count(), 1, "only the refused send reads as failed");
  assert.equal(await crew.window.locator("[data-message='assistant'] [data-file-chip]:visible").count(), before, "nothing was sent");
  await shots(crew, "sent-too-big");

  // Each copy is in the workspace's library, by its name. Once they expire, the chat says so and nothing looks broken.
  const library = fs
    .readdirSync(crew.root, { recursive: true, encoding: "utf8" })
    .map((entry) => path.join(crew.root, entry))
    .find((entry) => entry.endsWith(path.join(".crew", "library")));
  assert.ok(library, "the workspace has a library");
  const kept = fs.readdirSync(library);
  for (const name of ["chart.png", "Q3 sales.pdf", "dashboard.png", ...three, "sent.png", long, "notes.md"]) assert.ok(kept.includes(name), `${name} is in ${kept.join(", ")}`);
  assert.ok(!kept.some((name) => name.endsWith(".part") || name.startsWith("raw-export")), `nothing half sent stays: ${kept.join(", ")}`);
  for (const name of kept) fs.rmSync(path.join(library, name));
  await crew.window.reload();
  await composerOf(crew, bot).waitFor();
  const expired = crew.window.locator("[data-message='assistant']:visible [data-gone]");
  await waitFor(async () => (await expired.count()) >= 4, { message: "the images say they expired" });
  assert.match(await expired.last().innerText(), /This image expired/);
  const report = crew.window.locator("[data-file-chip]:visible", { hasText: "notes" }).last();
  await waitFor(async () => /Expired/.test(await report.innerText()), { message: "so does a file's card" });
  await shots(crew, "sent-expired");
  await report.getByRole("button").click();
  const nothing = crew.window.getByRole("dialog").last();
  await waitFor(async () => /This file expired/.test(await nothing.innerText()), { message: "the viewer says it too" });
  assert.match(await nothing.innerText(), /cleared after 30 days/);
  await shots(crew, "sent-expired-file");
  await crew.window.keyboard.press("Escape");
  await nothing.waitFor({ state: "detached" });
  await crew.window.getByRole("button", { name: /Open .*: expired/ }).locator("[data-gone]").last().click();
  await crew.window.locator(".crew-lightbox [data-gone]").waitFor();
  await shots(crew, "sent-expired-image");
});
