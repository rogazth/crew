// The talk of a chat ends at the first thing over the composer, on a phone and in the window: with what is waiting to be sent, with an
// agent's question, with agents working for it and with its machine off. The way back to its end covers nothing of what is over the composer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork } from "./agents.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
/** Its machine stops answering, or answers again. */
const freeze = (how: "SIGSTOP" | "SIGCONT") => process.kill((JSON.parse(readFileSync(path.join(crew.userData, "daemon.json"), "utf8")) as { pid: number }).pid, how);

before(async () => {
  crew = await launchCrew();
  const ids: string[] = [];
  for (const name of ["Queued", "Asking", "Off"]) ids.push((await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id);
  crew = await crew.restart(async () => {
    const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
    const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, '{}')");
    for (const id of ids)
      for (let at = 1; at <= 30; at++) insert.run(id, at, `${id}-${at}`, at % 2 ? "user" : "assistant", at % 2 ? `Question ${at}` : `Answer ${at}, with as many words as it takes to be more than one line on a phone.`, Date.now() - (30 - at) * 1000);
    database.close();
  });
  crew.window.setDefaultTimeout(15_000);
  const [queued, asking] = ids;
  const say = (sessionId: string, text: string, mode?: string) => crew.request("turn_start", { sessionId, cwd: "", text, nonce: crypto.randomUUID(), ...(mode && { mode }) });
  await say(queued!, `!while [ -d '${crew.root}' ]; do sleep 0.3; done`);
  for (const text of ["and then the tests", "and write down what you changed"]) await say(queued!, text, "queue");
  await say(asking!, "ask");
  const boss = await agentAtWork(crew, { name: "Team", kind: "terminal", shown: false });
  const said = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--autonomy", "auto", "--name", "Helper", "--", `!while [ -d '${crew.root}' ]; do sleep 0.3; done`);
  assert.ok(said.ok, said.text);
  opened = await openPhone(crew);
});

after(async () => {
  if (crew) freeze("SIGCONT");
  await opened?.close();
  await crew?.close();
});

const measure = (page: Page) =>
  page.evaluate(() => {
    const root = [...document.querySelectorAll<HTMLElement>(".chat")].find((chat) => chat.checkVisibility())!;
    const box = (of: string) => root.querySelector(of)?.getBoundingClientRect() ?? null;
    const view = box(".talk-view")!;
    const [writer, notice, way] = [box(".writer")!, box(".write-notice"), box(".talk-end")!];
    const said = [...root.querySelectorAll(".talk-rows > *")].map((one) => one.getBoundingClientRect()).filter((one) => one.height > 0);
    return { view: view.bottom, over: Math.min(writer.top, notice?.top ?? Infinity), notice: notice?.height ?? 0, last: Math.max(...said.map((one) => one.bottom)), way: way.bottom };
  });

async function check(page: Page, what: string, shot: string) {
  const chat = page.locator(".chat:visible");
  const view = chat.locator(".talk-view");
  await chat.locator(".talk-row").last().waitFor();
  await view.evaluate((one) => (one.scrollTop = one.scrollHeight));
  await waitFor(async () => Math.abs((await measure(page)).view - (await measure(page)).over) < 0.5, { message: `${what}: they meet, ${JSON.stringify(await measure(page))}` });
  const end = await measure(page);
  console.log(what, "gap", end.over - end.view, "under the last", Math.round(end.over - end.last), "notice", end.notice);
  assert.ok(end.last <= end.view + 0.5, `${what}: nothing said is under it, ${JSON.stringify(end)}`);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${shot}.png`) });
  if (!(await view.evaluate((one) => one.scrollHeight > one.clientHeight + 200))) return;
  // With a wheel, as a person does, and on until it is up: a hidden window hears of a scroll a second late, too late for it to be a person's.
  const back = async () => {
    if (await chat.locator(".talk-end[data-on]").count()) return true;
    await view.evaluate((one) => {
      if (one.scrollHeight - one.scrollTop - one.clientHeight > 300) return;
      one.dispatchEvent(new WheelEvent("wheel", { deltaY: -600, bubbles: true }));
      one.scrollTop -= 600;
    });
    return false;
  };
  await waitFor(back, { message: `${what}: there is a way back to the end` });
  await waitFor(async () => (await measure(page)).way <= (await measure(page)).over, { message: `${what}: the way to the end is over the talk alone, ${JSON.stringify(await measure(page))}` });
  assert.equal((await measure(page)).view, end.view, `${what}: it showing moves nothing`);
  await chat.getByRole("button", { name: "Go to the end" }).click();
  await chat.locator(".talk-end:not([data-on])").waitFor({ state: "attached" });
}

/** One of the chats in front, on a phone from its list and in the window from the sidebar. */
async function go(page: Page, name: string) {
  const back = page.getByRole("button", { name: "Back", exact: true });
  if (await back.isVisible()) await back.click();
  const list = page.getByRole("complementary", { name: "Sidebar" });
  const row = list.getByRole("button", { name: new RegExp(`^${name}\\b`) }).first();
  const more = list.getByRole("button", { name: "Show more" }).first();
  await list.waitFor();
  await waitFor(async () => (await row.count()) > 0 || ((await more.count()) > 0 && (await more.click(), false)), { message: `${name} is in the list` });
  await row.click();
}

async function states(page: Page, at: string) {
  await go(page, "Queued");
  await page.locator(".chat:visible").getByText("write down what you changed").waitFor();
  await check(page, `${at}, queued`, `fade-cola-${at}`);
  await go(page, "Asking");
  await page.locator(".chat:visible").getByRole("button", { name: "Allow", exact: true }).waitFor();
  await check(page, `${at}, a question`, `fade-pregunta-${at}`);
  await go(page, "Team");
  await page.locator(".chat:visible .deck-chip").waitFor();
  await check(page, `${at}, subagents`, `fade-subagentes-${at}`);
  await go(page, "Off");
  await page.locator(".chat:visible .talk-row").last().waitFor();
  freeze("SIGSTOP");
  await page.locator(".chat:visible .write-notice").waitFor({ timeout: 40_000 });
  await check(page, `${at}, offline`, `fade-offline-${at}`);
  freeze("SIGCONT");
  await page.locator(".chat:visible .write-notice").waitFor({ state: "detached", timeout: 40_000 });
}

test("on a phone", async () => {
  await states(opened.page, "390");
  assert.deepEqual(opened.errors, []);
});

test("in the window", async () => {
  await states(crew.window, "escritorio");
});
