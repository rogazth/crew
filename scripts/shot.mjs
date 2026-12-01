// Screenshots the window against this checkout's own crewd, on a seeded design
// profile of its own (scripts/web-design.mjs), so a change can be looked at
// without a machine with a screen.
//
//   node scripts/shot.mjs                 → out/chat.png
//   SHOT=routines node scripts/shot.mjs   → out/routines.png
//   SHOT=history node scripts/shot.mjs    → out/history.png, and checks loading earlier holds the view
//
// Needs a browser once: npx playwright-core install chromium
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { freePort } from "./design-env.mjs";

const OUT = new URL("../out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

// A profile and ports of its own, so a shot runs beside a web:design or app:design of this checkout.
const data = mkdtempSync(join(tmpdir(), "crew-shot-"));
const web = spawn(process.execPath, [new URL("./web-design.mjs", import.meta.url).pathname, "--no-tailnet"], {
  env: { ...process.env, CREW_USER_DATA: data, CREW_PORT: String(await freePort()), CREW_DEVBOX_PORT: String(await freePort()) },
  stdio: ["ignore", "ignore", "pipe"],
});
let log = "";
web.stderr.on("data", (chunk) => (log += chunk));
function stop() {
  web.kill("SIGTERM");
  return new Promise((resolve) => (web.exitCode === null ? web.once("exit", resolve) : resolve())).then(() =>
    // crewd may still be on its way out, writing its last files.
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }),
  );
}
const webFile = join(data, "web.json");
for (let waited = 0; !existsSync(webFile); waited += 300) {
  if (web.exitCode !== null || waited > 180_000) {
    process.stderr.write(log);
    await stop();
    throw new Error("web:design never came up");
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
}
const { local } = JSON.parse(readFileSync(webFile, "utf8"));

let browser;
try {
  browser = await chromium.launch();
  // The routines editor is a tall form; the rest of the app reads at 900.
  const height = process.env.SHOT === "routines" ? 1250 : 900;
  const page = await browser.newPage({ viewport: { width: 1280, height }, deviceScaleFactor: 2 });
  page.on("console", (message) => message.type() === "error" && console.log(`[page] ${message.text()}`));
  await page.goto(local, { waitUntil: "networkidle" });

  const shot = process.env.SHOT ?? "chat";
  // The first key after load lands before the shell is listening; give it focus.
  await page.mouse.click(900, 700);
  await page.waitForTimeout(300);

  if (shot === "routines") {
    await page.locator('[data-sidebar="sidebar"] button').filter({ hasText: "Routines" }).first().click();
    await page.waitForTimeout(700);
    const heading = await page.locator("h1").first().textContent();
    if (heading !== "Routines") throw new Error(`the routines page never opened (h1 was ${heading})`);
    await page.locator("text=Morning digest").first().click();
    await page.waitForTimeout(700);
    await page.locator("text=Run history").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    // A run that came due while the bot was busy gets its own mark, which is
    // neither a tick nor a cross.
    const marks = await page.locator("svg").count();
    if (marks === 0) throw new Error("the run history rendered no marks");
  } else if (shot === "history") {
    // The seed gives Archivist twice the transcript the window loads at once.
    await openBot("Archivist");
    await page.locator('button', { hasText: "Earlier messages" }).first().waitFor({ timeout: 10_000 }).catch(() => {
      throw new Error("a 400-block transcript offered no earlier messages");
    });
    // Reaching the top renders and loads what is above, the daemon's earlier
    // window included. Whatever comes in, the line being read stays put: from
    // the top, the view ends up exactly as far down as the content grew.
    const view = () =>
      page.evaluate(() => {
        const el = [...document.querySelectorAll('[data-selectable="blocks"]')].find((e) => e.clientHeight > 0);
        return el ? { height: el.scrollHeight, top: el.scrollTop, bubbles: el.querySelectorAll(".crew-bubble").length } : null;
      });
    let steps = 0;
    for (; steps < 40; steps++) {
      await page.evaluate(() => {
        const el = [...document.querySelectorAll('[data-selectable="blocks"]')].find((e) => e.clientHeight > 0);
        if (el) el.scrollTop = 0;
      });
      const before = await view();
      await settled();
      const after = await view();
      const grew = after.height - before.height;
      if (grew === 0) break;
      if (Math.abs(after.top - grew) > 4) throw new Error(`loading earlier moved the view by ${grew - after.top}px`);
    }
    const end = await view();
    if (end.bubbles !== 200) throw new Error(`the top of the transcript shows ${end.bubbles} of its 200 user messages`);
    console.log(`loaded the whole transcript in ${steps} steps, the view held at each`);
  } else {
    // The seeded transcript belongs to the first bot in the sidebar.
    await openBot("Planner");
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, 20000);
    await page.waitForTimeout(800);
    // Open the failed command so its output is in the shot.
    const failed = page.locator('button', { hasText: "npm test -- sidebarPrefs" }).first();
    if (await failed.count()) {
      await failed.click();
      await page.waitForTimeout(600);
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(400);
    }
  }

  /** Opens a bot from the sidebar, again if a click landed while the rail re-rendered. */
  async function openBot(name) {
    const selected = page.locator('[role="tab"][aria-selected="true"]', { hasText: name });
    for (let i = 0; i < 3; i++) {
      await page.locator('[data-sidebar="sidebar"] button').filter({ hasText: name }).first().click();
      if (await selected.waitFor({ timeout: 3000 }).then(() => true, () => false)) return;
    }
    throw new Error(`${name} never opened`);
  }

  /** Until the transcript in view stops growing. */
  async function settled() {
    let last = -1;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(300);
      const height = await page.evaluate(
        () => [...document.querySelectorAll('[data-selectable="blocks"]')].find((e) => e.clientHeight > 0)?.scrollHeight ?? 0,
      );
      if (height === last) return;
      last = height;
    }
  }

  const file = `${OUT}${shot}.png`;
  await page.screenshot({ path: file });
  console.log(`wrote ${file}`);
} catch (error) {
  console.error(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) await page.screenshot({ path: `${OUT}${process.env.SHOT ?? "chat"}-failed.png` }).then(() => console.error(`wrote ${OUT}${process.env.SHOT ?? "chat"}-failed.png`), () => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await stop();
}
