// A bot's face along a whole turn, with nothing of it posed: what it shows is read from its canvas as the turn goes, in its row and in its chat.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let ada: Session;
let bob: Session;

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  const make = (name: string) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  ada = await make("Ada");
  bob = await make("Bob");
  await keepDrawing(crew.window);
  await watch(crew.window);
});
after(async () => {
  await crew?.close();
});

const side = (page: Page) => page.getByRole("complementary", { name: "Sidebar" });
const row = (bot: Session) => side(crew.window).getByRole("button", { name: new RegExp(`^${bot.name}`) }).first();
const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });

const gestures = ["nods", "shakes", "startles", "hops", "laughs", "glances", "stretches", "peeks"];

/** A hidden window has one frame a second, and what lasts less than that is not seen in it. One that is being recorded has them all. */
async function keepDrawing(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ sessionId }) => void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {}));
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 1, maxWidth: 64, maxHeight: 64 });
}

/** Notes each thing Ada's face in its row shows, as it is drawn. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
    const look = () => {
      const ada = [...document.querySelectorAll('[aria-label="Sidebar"] button')].find((one) => one.textContent?.startsWith("Ada"));
      const shows = [...(ada?.querySelectorAll<HTMLElement>("canvas[data-shows]") ?? [])].at(-1)?.dataset.shows;
      if (shows && seen.at(-1) !== shows) seen.push(shows);
      requestAnimationFrame(look);
    };
    look();
  });
const seen = () => crew.window.evaluate(() => (window as unknown as { seen: string[] }).seen);
const forget = () => crew.window.evaluate(() => void ((window as unknown as { seen: string[] }).seen.length = 0));
const shows = (act: string) =>
  waitFor(async () => (await seen()).includes(act), { message: `its face ${act}`, timeout: 20_000 }).catch(async (error: Error) => {
    throw new Error(`${error.message}; it showed ${(await seen()).join(" ")}`);
  });

test("it receives, thinks, works, asks, is refused, writes and ends", async () => {
  await row(ada).click();
  const field = messageField(page());
  await field.click();
  await crew.window.keyboard.type("Round the totals whole", { delay: 40 });
  await shows("listens");
  await crew.window.keyboard.press("Enter");
  for (const act of ["thinks", "works", "asks"]) await shows(act);
  await page().getByRole("button", { name: "Deny" }).click();
  for (const act of ["shakes", "writes", "hops"]) await shows(act);
  await waitFor(async () => (await seen()).at(-1) === "rests", { message: "it is at rest", timeout: 20_000 });
  assert.match((await seen()).join(" "), /listens .*thinks .*works .*startles asks shakes .*thinks .*writes hops rests/);
});

test("what passed is not shown again as another chat is opened, nor in a window that opens", async () => {
  await forget();
  await row(bob).click();
  await row(ada).click();
  await crew.window.waitForTimeout(1500);
  assert.deepEqual((await seen()).filter((act) => gestures.includes(act)), []);
  await crew.window.reload();
  await row(ada).locator("canvas[data-shows]").first().waitFor();
  await watch(crew.window);
  await crew.window.waitForTimeout(2500);
  assert.deepEqual((await seen()).filter((act) => gestures.includes(act)), []);
});

test("without motion its look changes and nothing else", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  await forget();
  await row(ada).click();
  await messageField(page()).fill("whole");
  await messageField(page()).press("Enter");
  await shows("thinks");
  // Held still: two pictures of it, a while apart, are the same.
  const picture = () => row(ada).locator("canvas[data-shows]").first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await crew.window.waitForTimeout(400);
  const first = await picture();
  await crew.window.waitForTimeout(700);
  assert.equal(await picture(), first);
  for (const act of ["works", "asks"]) await shows(act);
  await page().getByRole("button", { name: "Deny" }).click();
  await shows("writes");
  await waitFor(async () => ["pleased", "rests"].includes((await seen()).at(-1) ?? ""), { message: "it is at rest", timeout: 20_000 });
  assert.deepEqual((await seen()).filter((act) => gestures.includes(act)), []);
});
