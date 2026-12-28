// Pictures in a chat, against the real daemon and in the real window: those an agent writes of, those that were sent or that a tool made, on this
// computer and on another machine, and the viewer they open in. Nothing is asked of the web.
import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, messageField, MOD, remoteRequest, servePages, waitFor, withSystemClipboard, type Crew, type PageServer, type RemoteDaemon } from "./harness.ts";

let crew: Crew;
let web: PageServer;
let remote: RemoteDaemon;
let shots: string;
const ids: Record<string, string> = {};

/** A picture of one colour, with a dark square a quarter of the way in, to tell where it is. */
function png(width: number, height: number, [red, green, blue]: [number, number, number]): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const dark = Math.abs(x - width / 4) < width / 16 && Math.abs(y - height / 4) < height / 16;
      rows.set(dark ? [10, 10, 10] : [red, green, blue], y * (width * 3 + 1) + 1 + x * 3);
    }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

type Said = { role: string; text: string; extra?: object };
const file = (name: string, folder = shots) => ({ name, path: path.join(folder, name), kind: "image" });
const shot = (name: string): Said => ({ role: "tool", text: name, extra: { tool: { callId: name, name: "Screenshot", title: "Take a screenshot", status: "completed", detail: { kind: "output", text: "Done" } }, files: [file(name)] } });

/** What was said in a chat, straight in the database of the crewd that has it. */
function keep(dataDir: string, session: string, blocks: Said[]) {
  const database = new DatabaseSync(path.join(dataDir, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
  blocks.forEach(({ role, text, extra = {} }, at) => insert.run(session, at + 1, `${session}-${at + 1}`, role, text, Date.now() - (blocks.length - at) * 1000, JSON.stringify(extra)));
  database.close();
}

const blank = (workspaceId: string, name: string) => ({ workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });

before(async () => {
  web = await servePages();
  crew = await launchCrew();
  const workspace = crew.workspaces[0]!;
  shots = path.join(crew.root, "shots");
  await mkdir(shots);
  await mkdir(path.join(crew.home, "mine"));
  await mkdir(path.join(workspace.path, "out"));
  await writeFile(path.join(shots, "wide.png"), png(1600, 1000, [220, 90, 60]));
  await writeFile(path.join(shots, "tall.png"), png(300, 2400, [60, 140, 220]));
  await writeFile(path.join(shots, "small.png"), png(40, 40, [90, 180, 90]));
  await writeFile(path.join(shots, "one two.png"), png(800, 500, [200, 170, 60]));
  await writeFile(path.join(crew.home, "mine/home.png"), png(800, 500, [150, 80, 200]));
  await writeFile(path.join(workspace.path, "out/chart.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><image href="${web.origin}/inside.png" width="9" height="9"/><rect width="60" height="90"/></svg>`);
  for (const name of ["Pictures", "Sent", "Streaming", "Composer", "Long", "Held"]) ids[name] = (await crew.request<Session>("session_create", blank(workspace.id, name))).id;
  crew = await crew.restart(async () => {
    keep(crew.userData, ids.Pictures!, [
      { role: "user", text: "Show me" },
      { role: "assistant", text: `By its path:\n\n![The wide one](${shots}/wide.png)\n\nIn the folder and at home:\n\n![A chart](out/chart.svg) ![From home](~/mine/home.png)\n\n![With a space](file://${encodeURI(shots)}/one%20two.png)` },
      { role: "assistant", text: `Before ![The lost one](${shots}/lost.png) after, and ![From the web](${web.origin}/web.png)` },
      { role: "assistant", text: `![The tall one](${shots}/tall.png)\n\nThe end` },
    ]);
    keep(crew.userData, ids.Sent!, [
      { role: "user", text: "Like these", extra: { files: [file("wide.png"), file("gone.png")] } },
      { role: "tool", text: "ls", extra: { tool: { callId: "ls", name: "Bash", title: "ls", status: "completed", detail: { kind: "command", command: "ls", output: "ok" } } } },
      ...["small.png", "tall.png", "wide.png", "one two.png"].map(shot),
      { role: "assistant", text: "Done" },
      shot("small.png"),
      { role: "assistant", text: `![Last](${shots}/one%20two.png)` },
    ]);
    keep(crew.userData, ids.Long!, Array.from({ length: 60 }, (_, at) => ({ role: "assistant", text: `Look ${at}\n\n![Look ${at}](${shots}/wide.png)` })));
    keep(crew.userData, ids.Held!, [
      { role: "user", text: "Show me", extra: { files: [file("tall.png")] } },
      { role: "assistant", text: `One:\n\n![Alone](${shots}/tall.png)\n\nTwo:\n\n![Left](${shots}/tall.png)\n![Right](${shots}/wide.png)\n\nUnder them` },
      shot("wide.png"),
      { role: "assistant", text: "The last words" },
    ]);
  });
  crew.window.setDefaultTimeout(10_000);
  if (process.platform === "linux") await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.showInactive()));
  await listen();
  remote = await addRemote(crew, "devbox");
  await listen();
});

after(async () => {
  await crew?.close();
  await remote?.stop();
  await web?.close();
});

/** From now on, the window keeps each file it reads, and anything it tries to load that is not its own. With `held`, it keeps what it asks for until then. */
async function listen() {
  await crew.window.evaluate(() => {
    const seen = window as unknown as { reads: string[]; loads: string[]; held?: (() => void)[] };
    seen.reads = [];
    seen.loads = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && data.includes('"read_file')) {
        seen.reads.push((JSON.parse(data) as { params: { path: string } }).params.path);
        if (seen.held) return void seen.held.push(() => send.call(this, data));
      }
      send.call(this, data);
    };
    new PerformanceObserver((list) => seen.loads.push(...list.getEntries().map(({ name }) => name))).observe({ type: "resource", buffered: true });
    document.addEventListener("securitypolicyviolation", ({ blockedURI }) => seen.loads.push(blockedURI));
  });
}
const reads = () => crew.window.evaluate(() => (window as unknown as { reads: string[] }).reads);
const loads = () => crew.window.evaluate(() => (window as unknown as { loads: string[] }).loads);

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const talk = () => page().getByRole("log", { name: "Conversation" });
const picture = (name: string) => talk().getByRole("button", { name: `Open ${name}`, exact: true });
const viewer = () => crew.window.locator(".viewer");
const hold = () => crew.window.locator(".viewer-hold");
const field = () => messageField(page());
const comes = (name: string) => picture(name).first().locator("img").waitFor();

async function open(name: string) {
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
  await field().waitFor();
}
const focused = () => field().evaluate((area) => area === document.activeElement);
/** The viewer's picture, once it stopped moving. */
async function still() {
  let was = "";
  return waitFor(
    async () => {
      const box = await hold().boundingBox();
      const now = JSON.stringify(box);
      const same = now === was;
      was = now;
      return same && box;
    },
    { message: "the picture is still", interval: 80 },
  );
}
const closed = () => viewer().waitFor({ state: "detached" });
/** The colour the window shows at a point. */
async function colourAt(x: number, y: number): Promise<number[]> {
  const shown = (await crew.window.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
  return crew.window.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const paper = new OffscreenCanvas(1, 1).getContext("2d")!;
    paper.drawImage(image, 0, 0);
    return [...paper.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shown);
}
const near = (seen: number, wanted: number, by = 2) => assert.ok(Math.abs(seen - wanted) <= by, `${seen} is not ${wanted}`);

test("a picture an agent wrote is where it was written, from any path of its machine, whole and at one height", async () => {
  await open("Pictures");
  for (const name of ["The wide one", "A chart", "From home", "With a space", "The tall one"]) {
    await picture(name).scrollIntoViewIfNeeded();
    await comes(name);
  }
  const box = async (name: string) => (await picture(name).boundingBox())!;
  const [wide, tall, chart, home] = [await box("The wide one"), await box("The tall one"), await box("A chart"), await box("From home")];
  near(wide.height, 240);
  near(wide.width, 384);
  near(tall.height, 240);
  near(tall.width, 30);
  near(chart.y, home.y);
  assert.ok(chart.x + chart.width < home.x && chart.height < 240, "two written together are side by side, and lower");
  assert.equal(await talk().locator(".pic svg").count(), 0, "a drawing is an image, never part of the page");
});

test("nothing goes up or down when they come", async () => {
  await crew.window.evaluate(() => {
    const page = window as unknown as { held?: (() => void)[] };
    page.held = [];
  });
  await open("Held");
  const heights = async () => Promise.all(["One:", "Two:", "Under them", "The last words"].map(async (words) => (await talk().getByText(words, { exact: true }).boundingBox())!.y));
  await waitFor(async () => (await crew.window.evaluate(() => (window as unknown as { held: unknown[] }).held.length)) >= 2, { message: "they are asked for" });
  const before = await heights();
  assert.equal(await talk().locator(".pic img").count(), 0);
  await crew.window.evaluate(() => {
    const page = window as unknown as { held?: (() => void)[] };
    const { held = [] } = page;
    delete page.held;
    held.forEach((go) => go());
  });
  for (const name of ["Alone", "Left", "Right", "wide.png"]) await comes(name);
  assert.deepEqual(await heights(), before);
  await picture("tall.png").scrollIntoViewIfNeeded();
  await comes("tall.png");
});

test("one that is gone is its words, and comes when the file is there again", async () => {
  await open("Pictures");
  const words = talk().getByText("The lost one", { exact: true });
  await words.waitFor();
  assert.equal(await words.getAttribute("title"), path.join(shots, "lost.png"));
  assert.match((await talk().getByText("Before").textContent())!, /^Before The lost one after/);
  await writeFile(path.join(shots, "lost.png"), png(600, 400, [80, 80, 80]));
  await open("Sent");
  await open("Pictures");
  await comes("The lost one");
});

test("a picture of the web is a link, and nothing is asked for it", async () => {
  await open("Pictures");
  const link = talk().getByRole("link", { name: "From the web" });
  assert.equal(await link.getAttribute("href"), `${web.origin}/web.png`);
  assert.equal(await picture("From the web").count(), 0);
  assert.deepEqual(web.requests, []);
  assert.deepEqual((await loads()).filter((url) => url.includes(web.origin)), []);
});

test("while it is written half a path asks for nothing, and the picture comes with its last letter", async () => {
  await open("Streaming");
  const name = "a long name (of a kind).png";
  await writeFile(path.join(shots, "slow.png"), png(500, 300, [30, 160, 160]));
  const from = (await reads()).length;
  await field().fill(`words before it, one by one, ![Slow one](${shots}/slow.png) and ![Not ended](${shots}/${name}`);
  await field().press("Enter");
  await talk().getByText(/Reply 1/).waitFor();
  await picture("Slow one").waitFor();
  await comes("Slow one");
  await waitFor(async () => (await crew.request<Session>("session_get", { id: ids.Streaming })).status !== "working", { message: "it ends" });
  assert.deepEqual([...new Set((await reads()).slice(from))], [path.join(shots, "slow.png")]);
});

test("what was sent, and what a tool made without opening its line, opens in the viewer", async () => {
  await open("Sent");
  await comes("wide.png");
  await talk().getByText("gone.png").waitFor();
  assert.equal(await picture("gone.png").count(), 0);
  const line = talk().getByRole("button", { name: "Ran a command and used 4 tools" });
  assert.equal(await line.getAttribute("aria-expanded"), "false");
  // The last four its steps made.
  for (const name of ["small.png", "tall.png", "one two.png"]) await comes(name);
  await line.click();
  await talk().getByRole("button", { name: "Used 4 tools", exact: true }).click();
  await talk().getByRole("button", { name: "Take a screenshot" }).first().click();
  await comes("small.png");
  await line.click();

  await picture("tall.png").click();
  await viewer().waitFor();
  assert.equal(await viewer().getAttribute("aria-label"), "tall.png");
  await crew.window.keyboard.press("Escape");
  await closed();
});

test("the viewer shows it whole and sharp, over everything, and gives back the keys and the scroll", async () => {
  await open("Pictures");
  await picture("The wide one").scrollIntoViewIfNeeded();
  await field().click();
  await field().fill("half a thought");
  const scroll = () => talk().evaluate((view) => view.scrollTop);
  const was = await scroll();
  const at = (await picture("The wide one").boundingBox())!;
  await picture("The wide one").click();
  await viewer().waitFor();
  assert.equal(await viewer().getAttribute("aria-modal"), "true");
  await waitFor(() => hold().locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth === 1600), { message: "it is the file and not the small one" });
  const whole = await still();
  const view = await crew.window.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  near(whole.width / whole.height, 1.6, 0.01);
  assert.ok(whole.height <= view.height - 100 && whole.width <= view.width - 100);
  near(whole.x + whole.width / 2, view.width / 2);

  // Every way out goes back to the same place.
  const outs: (() => Promise<unknown>)[] = [
    () => crew.window.keyboard.press("Escape"),
    () => viewer().getByRole("button", { name: "Close" }).click(),
    () => crew.window.mouse.click(20, view.height - 60),
    () => crew.window.keyboard.press(`${MOD}+w`),
  ];
  for (const [index, out] of outs.entries()) {
    if (index > 0) {
      await picture("The wide one").click();
      await still();
    }
    await out();
    await closed();
    assert.equal(await scroll(), was);
    assert.deepEqual(await picture("The wide one").boundingBox(), at);
    await waitFor(focused, { message: "what was being written has the keys" });
    assert.equal(await crew.window.evaluate(() => document.querySelectorAll('[data-picture] img[style*="visibility"]').length), 0);
  }
  assert.equal(await crew.window.getByRole("tab", { name: "Pictures" }).count(), 1, "the keys that close a tab closed the viewer alone");
  await field().fill("");

  // By the keys, they go back to the picture.
  await picture("The wide one").focus();
  await crew.window.keyboard.press("Enter");
  await still();
  await crew.window.keyboard.press("Escape");
  await closed();
  await waitFor(() => picture("The wide one").evaluate((button) => button === document.activeElement), { message: "the picture has the keys" });
});

test("on the way out it is seen once in every frame, also when it is closed on its way in", async () => {
  await open("Pictures");
  await picture("The wide one").scrollIntoViewIfNeeded();
  await comes("The wide one");
  // By hand: behind the viewer it has no role to be found by.
  const image = (await picture("The wide one").locator("img").elementHandle())!;
  // As a file's tile in the Library eases its own (kit/FileCover.tsx).
  await image.evaluate((one) => (one.style.transition = "opacity 160ms"));
  for (const settled of [true, false]) {
    await picture("The wide one").click();
    await (settled ? still() : hold().waitFor());
    // Looking before the key is pressed: it is gone in a fifth of a second.
    await image.evaluate((one) => {
      (window as unknown as { seen: Promise<string[]> }).seen = new Promise((done) => {
        const seen: string[] = [];
        let after = 0;
        const look = () => {
          const over = document.querySelector(".viewer");
          const { visibility, opacity } = getComputedStyle(one);
          if (!over) seen.push(`page ${visibility} ${opacity}`);
          else if (over.hasAttribute("data-leaving")) seen.push(`flying ${visibility}`);
          if (!over && (after += 1) > 12) done([...new Set(seen)]);
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
    });
    await crew.window.keyboard.press("Escape");
    const frames = await crew.window.evaluate(() => (window as unknown as { seen: Promise<string[]> }).seen);
    // The first frame on its way out may come before it is put away.
    assert.deepEqual(frames.filter((frame) => frame !== "flying visible"), ["flying hidden", "page visible 1"], settled ? "once there" : "on its way in");
  }
  await image.evaluate((one) => (one.style.transition = ""));
});

test("a click zooms where it lands and another goes back; the wheel, the keys and a drag do the rest", async () => {
  await open("Pictures");
  await picture("The wide one").click();
  const whole = await still();
  const spot = { x: whole.x + whole.width / 4, y: whole.y + whole.height / 4 };
  const isDark = async () => assert.ok((await colourAt(spot.x, spot.y)).every((part) => part < 40), "the dark square is under the pointer");
  await isDark();
  await crew.window.mouse.click(spot.x, spot.y);
  const close = await still();
  assert.ok(close.width > whole.width * 1.4);
  await isDark();
  near((spot.x - close.x) / close.width, 0.25, 0.005);

  await crew.window.mouse.move(spot.x, spot.y);
  await crew.window.mouse.down();
  await crew.window.mouse.move(spot.x + 60, spot.y + 30, { steps: 3 });
  await crew.window.mouse.up();
  const dragged = await still();
  near(dragged.x - close.x, 60);
  near(dragged.y - close.y, 30);
  await crew.window.keyboard.press("ArrowRight");
  near((await still()).x - dragged.x, -80);
  await crew.window.mouse.click(spot.x, spot.y);
  assert.deepEqual(await still(), whole);

  // A pinch, as a trackpad sends it: around the pointer, as fast as before.
  await hold().dispatchEvent("wheel", { ctrlKey: true, deltaY: -10, clientX: spot.x, clientY: spot.y, bubbles: true, cancelable: true });
  const pinched = await still();
  near(pinched.width / whole.width, Math.exp(0.1), 0.01);
  near((spot.x - pinched.x) / pinched.width, 0.25, 0.005);
  await crew.window.keyboard.press("0");
  assert.deepEqual(await still(), whole);
  await crew.window.keyboard.press("+");
  near((await still()).width / whole.width, 1.5, 0.01);
  await crew.window.keyboard.press("-");
  assert.deepEqual(await still(), whole);
  await crew.window.keyboard.press("Escape");
  await closed();
});

test("a small one is never larger than it is until it is zoomed", async () => {
  await open("Sent");
  await picture("small.png").last().click();
  const { width, height } = await still();
  assert.deepEqual([width, height], [40, 40]);
  await crew.window.keyboard.press("Escape");
  await closed();
});

test("it goes through the pictures of the chat in their order, and shortcuts of the window wait", async () => {
  await open("Sent");
  await picture("wide.png").first().click();
  await still();
  const name = () => viewer().getAttribute("aria-label");
  const count = (text: string) => viewer().getByText(text, { exact: true }).waitFor();
  await count("1 of 8");
  assert.equal(await viewer().getByRole("button", { name: "Previous picture" }).isVisible(), false);
  const seen = [await name()];
  for (let at = 2; at <= 8; at += 1) {
    await crew.window.keyboard.press("ArrowRight");
    await count(`${at} of 8`);
    seen.push(await name());
  }
  assert.deepEqual(seen, ["wide.png", "gone.png", "small.png", "tall.png", "wide.png", "one two.png", "small.png", "Last"]);
  await crew.window.keyboard.press("ArrowRight");
  await count("8 of 8");
  await viewer().getByRole("button", { name: "Previous picture" }).click();
  await count("7 of 8");
  for (let at = 6; at >= 2; at -= 1) await crew.window.keyboard.press("ArrowLeft");
  await viewer().getByText("This picture can’t be read.").waitFor();
  const tabs = await crew.window.getByRole("tab", { includeHidden: true }).count();
  await crew.window.keyboard.press(`${MOD}+t`);
  await crew.window.keyboard.press(`${MOD}+k`);
  assert.equal(await crew.window.getByRole("tab", { includeHidden: true }).count(), tabs);
  assert.equal(await crew.window.getByRole("dialog", { name: "Search" }).count(), 0);
  await crew.window.keyboard.press("Escape");
  await closed();
});

test("it is copied as a picture, and saved as the file it is", async () => {
  await open("Pictures");
  await picture("With a space").click();
  await still();
  const saved = path.join(crew.root, "saved.png");
  await crew.app.evaluate(({ session }, to) => {
    session.defaultSession.once("will-download", (_event, item) => {
      (globalThis as unknown as { named: string }).named = item.getFilename();
      item.setSavePath(to);
    });
  }, saved);
  await viewer().getByRole("button", { name: "Save" }).click();
  const original = await readFile(path.join(shots, "one two.png"));
  await waitFor(async () => (await readFile(saved)).equals(original), { message: "the file is saved whole" });
  assert.equal(await crew.app.evaluate(() => (globalThis as unknown as { named: string }).named), "one two.png");
  await withSystemClipboard(async () => {
    await viewer().getByRole("button", { name: "Copy", exact: true }).click();
    await viewer().getByRole("button", { name: "Copied" }).waitFor();
    const copied = await crew.window.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const { width, height } = await createImageBitmap(await item!.getType("image/png"));
      return { width, height };
    });
    assert.deepEqual(copied, { width: 800, height: 500 });
  });
  await crew.window.keyboard.press("Escape");
  await closed();
});

test("one that goes with a message is looked at before it is sent", async () => {
  await open("Composer");
  await crew.window.evaluate(
    async ({ one, two }) => {
      const area = document.querySelector<HTMLElement>("form[aria-label=Message] [data-write]")!;
      const files = new DataTransfer();
      for (const [name, data] of [["first.png", one], ["second.png", two]] as const) files.items.add(new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], name, { type: "image/png" }));
      area.focus();
      area.dispatchEvent(new ClipboardEvent("paste", { clipboardData: files, bubbles: true, cancelable: true }));
    },
    { one: png(640, 400, [200, 60, 60]).toString("base64"), two: png(300, 300, [60, 60, 200]).toString("base64") },
  );
  const attached = page().getByRole("list", { name: "Attached files" });
  await attached.getByRole("button", { name: "Open second.png" }).click();
  const box = await still();
  assert.deepEqual([box.width, box.height], [300, 300]);
  await viewer().getByText("2 of 2").waitFor();
  await crew.window.keyboard.press("ArrowLeft");
  await viewer().getByText("1 of 2").waitFor();
  await crew.window.keyboard.press("Escape");
  await closed();
  await waitFor(focused, { message: "the field has the keys" });
  for (const name of ["first.png", "second.png"]) await attached.getByRole("button", { name: `Remove ${name}` }).click();
});

test("only the pictures near the screen are read", async () => {
  await open("Pictures");
  const from = (await reads()).length;
  await open("Long");
  await comes("Look 59");
  await waitFor(async () => (await talk().locator(".pic img").count()) >= 3, { message: "those near come" });
  const read = (await reads()).length - from;
  assert.ok(read > 0 && read < 25, `${read} pieces were read for a chat of 60`);
});

test("with less motion it is there at once, and goes at once", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  await open("Pictures");
  await picture("The wide one").click();
  await hold().waitFor();
  assert.equal(await hold().evaluate((one) => one.getAnimations({ subtree: true }).length), 0);
  await crew.window.keyboard.press("Escape");
  await closed();
  await crew.window.emulateMedia({ reducedMotion: null });
});

test("a chat of another machine shows the files of that machine, and tries again when it is back", async () => {
  // Both machines are this computer: a folder that is there only while the other one reads tells which was asked.
  const there = path.join(crew.root, "there");
  await mkdir(there);
  await writeFile(path.join(there, "far.png"), png(900, 600, [200, 120, 200]));
  const workspace = await remoteRequest<Workspace>(remote, "workspace_create", { name: "far", path: there });
  const session = await remoteRequest<Session>(remote, "session_create", blank(workspace.id, "Far away"));
  await remote.stop();
  keep(remote.dataDir, session.id, [{ role: "user", text: "Show me" }, { role: "assistant", text: `![Far](far.png)\n\n![Later](./later.png)` }]);
  await remote.start();
  await crew.reload();
  await listen();
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "app", exact: true }).click();
  await crew.window.getByRole("menuitemradio", { name: "far" }).click();
  await open("Far away");
  await comes("Far");
  assert.ok((await reads()).includes(path.join(there, "far.png")));
  await talk().getByText("Later", { exact: true }).waitFor();

  await picture("Far").click();
  await waitFor(() => hold().locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth === 900), { message: "it is read whole from there" });
  await crew.window.keyboard.press("Escape");
  await closed();

  await remote.stop();
  await writeFile(path.join(there, "part.png"), png(900, 600, [90, 200, 120]));
  await rename(path.join(there, "part.png"), path.join(there, "later.png"));
  await remote.start();
  await picture("Later").locator("img").waitFor({ timeout: 40_000 });
});
