// Opening one bot and then another, the head draws the one that is open. The colour on the canvas is that face's, from the
// frame the name changes, and a canvas never keeps the other bot's. The same is asked with one of them at work, with the
// page hidden while the chat changes, and while the open bot's own face is edited.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { writeFace, type Face } from "../src/lib/botFace.ts";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

const ORANGE: Face = { shape: "triangle", coat: "flat", look: "natural", view: "auto", body: "#ff8417", eyes: "#ffffff" };
const BLUE: Face = { shape: "ghost", coat: "flat", look: "natural", view: "auto", body: "#3f4fd6", eyes: "#ffffff" };

let crew: Crew;
let ada: Session;
let bea: Session;

before(async () => {
  crew = await launchCrew();
  const make = (name: string) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  ada = await make("Ada");
  bea = await make("Bea");
  await crew.request("state_set", { key: "bot:faces", value: JSON.stringify({ [ada.id]: { seed: writeFace(ORANGE) }, [bea.id]: { seed: writeFace(BLUE) } }) });
});
after(async () => {
  await crew?.close();
});

type Pixel = { hue: string | null; vis: string; shows: string | null; w: number };
type Shot = { t: number; name: string | null; face: string | null; shown: Pixel[]; big: Pixel[] };

/** Watches the head's canvases, and a face being edited, one sample a frame, until `read` is asked. */
async function watch(page: Page) {
  await page.evaluate(() => {
    const hue = (canvas: HTMLCanvasElement): string | null => {
      const paper = document.createElement("canvas");
      paper.width = canvas.width;
      paper.height = canvas.height;
      const pen = paper.getContext("2d");
      if (!pen || canvas.width === 0) return null;
      pen.drawImage(canvas, 0, 0);
      const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 16) {
        const R = data[i]!;
        const G = data[i + 1]!;
        const B = data[i + 2]!;
        const A = data[i + 3]!;
        if (A < 180) continue;
        if (Math.max(R, G, B) - Math.min(R, G, B) < 28) continue;
        r += R;
        g += G;
        b += B;
        n++;
      }
      if (!n) return "empty";
      r /= n;
      g /= n;
      b /= n;
      if (r > 160 && r > b + 60 && g > b) return "orange";
      if (b > 90 && b > r + 20 && b > g) return "blue";
      return `other:${Math.round(r)},${Math.round(g)},${Math.round(b)}`;
    };
    const pixels = (canvas: HTMLCanvasElement): Pixel => ({ hue: hue(canvas), vis: getComputedStyle(canvas).visibility, shows: canvas.dataset.shows ?? null, w: canvas.width });
    const log: Shot[] = [];
    const began = performance.now();
    let last = "";
    const tick = () => {
      const head = document.querySelector(".phone-head");
      const name = head?.querySelector(".phone-bot-name")?.textContent ?? null;
      const face = head?.querySelector("[data-face]")?.getAttribute("data-face") ?? null;
      const shown = [...(head?.querySelectorAll("canvas") ?? [])].map((canvas) => pixels(canvas as HTMLCanvasElement));
      const big = [...document.querySelectorAll("[data-big-face] canvas")].map((canvas) => pixels(canvas as HTMLCanvasElement));
      const key = JSON.stringify({ name, face, shown, big });
      if (key !== last) {
        last = key;
        log.push({ t: Math.round(performance.now() - began), name, face, shown, big });
      }
      if (!(window as unknown as { stopFace?: boolean }).stopFace) requestAnimationFrame(tick);
    };
    (window as unknown as { faceLog: Shot[]; stopFace?: boolean }).faceLog = log;
    tick();
  });
}

const readLog = async (page: Page) => (await page.waitForTimeout(100), page.evaluate(() => (window as unknown as { faceLog: Shot[] }).faceLog));
const stopWatch = (page: Page) => page.evaluate(() => ((window as unknown as { stopFace: boolean }).stopFace = true));

const back = async (page: Page) => {
  await page.locator("button.phone-back:not([inert] *)").filter({ visible: true }).tap();
  await waitFor(async () => (await page.locator(".win").getAttribute("data-peek")) === "yes", { message: "the list is back" });
};

const openBot = async (page: Page, name: string) => {
  await page.locator(`.win-list [data-bot][aria-label="${name}"]`).tap();
  await page.locator(".phone-head .phone-bot-name", { hasText: name }).waitFor();
};

/** The list has drawn both, so a head that keeps the previous canvas has something of the other to show by mistake. */
async function drawnList(page: Page) {
  await page.locator("[data-phone]").waitFor();
  await page.locator('.win-list [data-bot][aria-label="Bea"]').waitFor();
  await waitFor(async () => {
    const hues = await page.locator(".win-list [data-bot-face] canvas").evaluateAll((all) =>
      all.map((canvas) => {
        const one = canvas as HTMLCanvasElement;
        const paper = document.createElement("canvas");
        paper.width = one.width;
        paper.height = one.height;
        const pen = paper.getContext("2d");
        if (!pen || !one.width) return "empty";
        pen.drawImage(one, 0, 0);
        const px = pen.getImageData(Math.floor(one.width / 2), Math.floor(one.height / 2), 1, 1).data;
        return px[2]! > px[0]! + 20 ? "blue" : px[0]! > 140 && px[0]! > px[2]! ? "orange" : `other:${px[0]},${px[1]},${px[2]}`;
      }),
    );
    return hues.includes("orange") && hues.includes("blue");
  }, { message: "both faces are drawn in the list", timeout: 20_000 });
}

/** The head has the picture drawn for it, not the stand-in. It waits out the page's slide, and the other bot's draw. */
const real = (page: Page, name: string) =>
  waitFor(
    () =>
      page.evaluate((name) => {
        const head = document.querySelector(".phone-head");
        return head?.querySelector(".phone-bot-name")?.textContent === name && !!head.querySelector("canvas[data-shows]");
      }, name),
    { message: `${name}'s own picture`, timeout: 20_000 },
  );

/** While this name is in the head, every sample already has its colour, never the other's, and the real picture follows at once. */
function own(log: Shot[], name: string, hue: string) {
  const rows = log.filter((row) => row.name === name);
  assert.ok(rows.length > 0, `${name} is named`);
  for (const row of rows) {
    const visible = row.shown.filter((one) => one.vis !== "hidden");
    const wrong = visible.filter((one) => one.hue !== null && one.hue !== "empty" && one.hue !== hue);
    assert.deepEqual(wrong, [], `${name} at ${row.t}ms still has another face: ${JSON.stringify(row)}`);
    assert.ok(visible.some((one) => one.hue === hue), `${name} at ${row.t}ms has no picture ${JSON.stringify(row)}`);
  }
  assert.ok(rows.some((row) => row.shown.some((one) => one.vis !== "hidden" && one.shows && one.hue === hue)), `${name}: its own picture never came ${JSON.stringify(rows.slice(-3).map((row) => [row.t, row.shown]))}`);
}

/** At rest, from Ada to Bea. The head's colour is checked against what was drawn, not against `data-face`. */
async function atRest(phone: Phone) {
  const { page } = phone;
  await drawnList(page);
  await watch(page);
  await openBot(page, "Ada");
  await real(page, "Ada");
  await back(page);
  await openBot(page, "Bea");
  await real(page, "Bea");
  const log = await readLog(page);
  own(log, "Ada", "orange");
  own(log, "Bea", "blue");
  assert.deepEqual(phone.errors, []);
}

test("at 3x the head draws the bot that was opened", async () => {
  const phone = await openPhone(crew, undefined, { scale: 3, width: 393 });
  try {
    await atRest(phone);
  } finally {
    await stopWatch(phone.page).catch(() => {});
    await phone.close();
  }
});

test("one at work, then the other at rest, and a change while the page is hidden", async () => {
  const phone = await openPhone(crew, undefined, { scale: 3, width: 393 });
  const { page } = phone;
  try {
    await drawnList(page);
    await watch(page);
    await openBot(page, "Ada");
    const field = messageField(page.locator(".win-main"));
    await field.fill("work 4");
    await page.locator(".win-main .write-send").tap();
    await page.waitForTimeout(800);
    await back(page);
    await openBot(page, "Bea");
    await real(page, "Bea");
    const worked = await readLog(page);
    own(worked, "Bea", "blue");

    await back(page);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await openBot(page, "Ada");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await real(page, "Ada");
    const hidden = await readLog(page);
    own(hidden, "Ada", "orange");
    own(hidden, "Bea", "blue");
    assert.deepEqual(phone.errors, []);
  } finally {
    await stopWatch(page).catch(() => {});
    await phone.close();
  }
});

test("editing the open bot keeps a picture up until the new colour is drawn", async () => {
  const phone = await openPhone(crew, undefined, { scale: 3, width: 393 });
  const { page } = phone;
  try {
    await drawnList(page);
    await watch(page);
    await openBot(page, "Ada");
    await page.locator(".phone-head").getByRole("button", { name: "Ada", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Ada, settings" });
    await dialog.getByRole("button", { name: "Edit face" }).tap();
    await dialog.getByRole("radiogroup", { name: "Part" }).getByRole("radio", { name: "Color" }).tap();
    await dialog.locator('[role=radio][aria-label="Honey"]').tap();
    await waitFor(async () => (await dialog.locator("[data-big-face]").first().getAttribute("data-face"))?.includes("#f5b01c") === true, { message: "the edit is honey" });
    await page.waitForTimeout(600);
    const log = await readLog(page);
    const blank = log.filter((row) => [...row.shown, ...row.big].some((one) => one.vis !== "hidden" && one.hue === "empty"));
    const other = log.filter((row) => [...row.shown, ...row.big].some((one) => one.vis !== "hidden" && one.hue === "blue"));
    assert.deepEqual(blank, [], `the picture went blank ${JSON.stringify(blank.slice(0, 3))}`);
    assert.deepEqual(other, [], `another bot's colour came up ${JSON.stringify(other.slice(0, 3))}`);
    assert.ok(log.some((row) => row.big.some((one) => one.hue === "orange")), "the edited face was drawn");
    assert.deepEqual(phone.errors, []);
  } finally {
    await stopWatch(page).catch(() => {});
    await phone.close();
  }
});

/** The face by the newest thing Ada said, as drawn: its pixels, and which act they are of. */
const faces = (page: Page) =>
  page.locator(".win-main .talk-face canvas").evaluateAll((all) => all.map((canvas) => ({ shows: (canvas as HTMLCanvasElement).dataset.shows ?? null, picture: (canvas as HTMLCanvasElement).toDataURL() })));

test("in the talk the faces rest, all the same, and only the newest moves while its bot works", async () => {
  const phone = await openPhone(crew, undefined, { scale: 3, width: 393 });
  const { page } = phone;
  try {
    await drawnList(page);
    await openBot(page, "Ada");
    const field = messageField(page.locator(".win-main"));
    const say = async (text: string) => {
      await field.fill(text);
      await page.locator(".win-main .write-send").tap();
    };
    await say("hello");
    await page.locator(".win-main .talk-face").first().waitFor();
    await say("hello again");
    await waitFor(async () => (await faces(page)).length >= 2, { message: "two answers, each with its face" });
    await waitFor(async () => (await faces(page)).every((one, _, all) => one.shows === "rests" && one.picture === all[0]!.picture), { message: "at rest every face is the same still one", timeout: 20_000 });
    await say("work 4");
    await waitFor(async () => (await faces(page)).at(-1)?.shows !== "rests", { message: "the newest face is at work", timeout: 10_000 });
    const past = (await faces(page)).slice(0, -1);
    assert.deepEqual(past.map((one) => one.shows), past.map(() => "rests"));
    assert.deepEqual(phone.errors, []);
  } finally {
    await phone.close();
  }
});
