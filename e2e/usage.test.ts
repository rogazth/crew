// What is left of the plans, at the sidebar's foot: a ring for each provider's window of now, its number in a tip, and all the limits on a press, in the words of the card under a new
// tab's composer. On a phone it is a pill over the list, with the numbers. Before anything is read it has what Settings acts out, or nothing with VITE_PRETEND=0. E2E_REMOTE_CREWD runs the other machine
// on an older crewd; with E2E_SHOTS=<dir> it leaves a picture.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { addRemote, launchCrew, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { openPhone } from "./phone.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;
let remote: RemoteDaemon | undefined;

before(async () => {
  crew = await launchCrew({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

const HOUR = 3_600_000;
/** As a machine keeps it after a turn. */
function keep(dataDir: string, provider: string, windows: [id: string, label: string, used: number][], updatedAt = Date.now()) {
  const reading = { provider, account: `${provider}@home.dev`, plan: "max", windows: windows.map(([id, label, usedPercent]) => ({ id, label, usedPercent, resetsAt: updatedAt + 72 * HOUR, windowMinutes: label === "5 hours" ? 300 : 7 * 24 * 60 })), updatedAt, source: "api" };
  const db = new DatabaseSync(path.join(dataDir, "crew.sqlite3"), { timeout: 5000 });
  db.prepare("INSERT OR REPLACE INTO usage_readings (provider, account, reading, updated_at) VALUES (?, ?, ?, ?)").run(provider, reading.account, JSON.stringify(reading), updatedAt);
  db.close();
}

const button = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Usage/ });
const card = () => crew.window.getByRole("dialog", { name: "Usage" });
const said = async () => (await button().getAttribute("aria-label")) ?? "";

test("with nothing read there is nothing at the foot, or what Settings acts out where the window acts", async () => {
  await crew.window.getByRole("button", { name: "Settings", exact: true }).waitFor();
  await crew.window.waitForTimeout(500);
  if (process.env.VITE_PRETEND === "0") return assert.equal(await button().count(), 0);
  await button().waitFor();
  assert.equal(await said(), "Usage. Claude, 5 hours: 62% left. Codex, 5 hours: 28% left");
  // The other account is spent, and only the card says so.
  await button().click();
  await card().getByRole("region", { name: "ana@example.com" }).getByText("Limit reached").first().waitFor();
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "detached" });
});

test("it says what is left of the window of now and never of a longer one, in a tip too, and the keys open all of them and close them", async () => {
  keep(crew.userData, "claude", [["five_hour", "5 hours", 90], ["seven_day", "Weekly", 28], ["seven_day_opus", "Weekly Opus", 100]]);
  await crew.reload();
  await button().waitFor();
  assert.equal(await said(), "Usage. Claude, 5 hours: 10% left");
  assert.equal(await button().innerText(), "");
  // The card under the composer, there because little is left, says the same.
  await crew.window.getByRole("list", { name: "Usage" }).getByText("10% left").waitFor();
  const tip = crew.window.getByText("Claude, 5 hours: 10% left", { exact: true });
  await button().hover();
  await tip.waitFor();
  await crew.window.mouse.move(600, 300);
  await tip.waitFor({ state: "detached" });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Settings", exact: true }).focus();
  for (let back = 0; back < 4 && !(await button().evaluate((one) => one === document.activeElement)); back++) await crew.window.keyboard.press("Shift+Tab");
  await tip.waitFor();
  await crew.window.keyboard.press("Enter");
  const plan = card().getByRole("region", { name: "Claude" });
  await plan.waitFor();
  for (const words of ["Max", "5 hours", "10% left", "Weekly", "72% left", "Weekly Opus", "Limit reached"]) await plan.getByText(words, { exact: true }).waitFor();
  assert.equal(await plan.getByText(/^Renews /).count(), 3);
  // The bars and the ring fill with what is left: 10% of the 5 hours, not the 90% that was spent.
  assert.deepEqual(await plan.getByRole("meter").evaluateAll((all) => all.map((one) => one.getAttribute("aria-valuenow"))), ["10", "72", "0"]);
  const ring = await button().locator("circle[stroke-dasharray]").evaluate((circle) => {
    const [drawn, around] = (circle.getAttribute("stroke-dasharray") ?? "").split(/[\s,]+/).map(Number);
    return drawn! / around!;
  });
  assert.ok(Math.abs(ring - 0.1) < 0.02, `the ring is ${ring}`);
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "detached" });
  assert.ok(await button().evaluate((one) => one === document.activeElement), "the keys are back on it");
});

test("on a phone it is a pill over the list with each provider's number, one with no short window has its longer one, and a tap opens all of them", async () => {
  keep(crew.userData, "grok", [["weekly", "Weekly", 32]]);
  const { page, errors, close } = await openPhone(crew);
  try {
    const pill = page.locator("#root .phone-usage");
    await pill.waitFor();
    assert.equal(await pill.getAttribute("aria-label"), "Usage. Claude, 5 hours: 10% left. Grok, Weekly: 68% left");
    assert.equal(await pill.innerText().then((said) => said.replace(/\s+/g, " ")), "10% 68%");
    // It is the only one, in the middle of the screen's foot, and the list ends over it.
    assert.equal(await page.locator("#root").getByRole("button", { name: /^Usage\./ }).count(), 1);
    const at = (await pill.boundingBox())!;
    assert.ok(Math.abs(at.x + at.width / 2 - 195) < 1 && at.y + at.height <= 844 - 12, JSON.stringify(at));
    const ends = await page.locator("#root .win-list").evaluate((list) => {
      list.scrollTo(0, list.scrollHeight);
      return list.lastElementChild!.getBoundingClientRect().bottom;
    });
    assert.ok(ends <= at.y, `the list ends at ${ends}, over ${at.y}`);
    await pill.tap();
    await page.getByRole("dialog", { name: "Usage" }).getByRole("region", { name: "Grok" }).getByText("Weekly", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

/** `usage_read` calls that ask the CLIs again, including those after a reload. */
function hearRefresh(): () => number {
  let n = 0;
  crew.window.on("websocket", (ws) => {
    ws.on("framesent", (frame) => {
      const payload = frame.payload;
      const text = typeof payload === "string" ? payload : payload.toString("utf8");
      if (!text.includes('"usage_read"')) return;
      try {
        const msg = JSON.parse(text) as { method?: string; params?: { refresh?: boolean } };
        if (msg.method === "usage_read" && msg.params?.refresh === true) n += 1;
      } catch {
        // Not one call.
      }
    });
  });
  return () => n;
}

test("an old reading is asked for once when usage is opened, and a fresh one is not", async () => {
  const asked = hearRefresh();
  keep(crew.userData, "claude", [["five_hour", "5 hours", 40]], Date.now() - 6 * 60_000);
  await crew.reload();
  await button().waitFor();
  await button().click();
  await waitFor(() => asked() === 1, { message: "the old reading is asked for once" });
  await crew.window.waitForTimeout(1000);
  assert.equal(asked(), 1, "it is not asked for again while it stays open");
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "detached" });

  const before = asked();
  keep(crew.userData, "claude", [["five_hour", "5 hours", 40]]);
  await crew.reload();
  await button().waitFor();
  await button().click();
  await crew.window.waitForTimeout(1000);
  assert.equal(asked(), before, "a fresh reading is not asked for");
  await crew.window.keyboard.press("Escape");
});

test("a workspace on another machine has that one's plans", async () => {
  remote = await addRemote(crew, "devbox");
  keep(remote.dataDir, "codex", [["primary", "5 hours", 100], ["secondary", "Weekly", 80]]);
  await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  await waitFor(async () => (await button().count()) === 1 && /^Usage\. Codex, 5 hours: out until \d+:\d\d [ap]m$/.test(await said()), { message: "it says Codex is spent" });
  await button().click();
  await card().getByRole("region", { name: "Codex" }).getByText("20% left").waitFor();
  if (process.env.E2E_SHOTS) await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS, "uso-e2e.png") });
  await crew.window.keyboard.press("Escape");
});
