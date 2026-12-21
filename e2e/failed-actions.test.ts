// What the sidebar, the palette and a bot's dialog do when the daemon refuses a
// change or is slow to answer it: nothing is shown as done that was not, what
// failed says so, and what was asked for late still lands where it was asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MOD,
  chatLine,
  composerOf,
  holdsFor,
  launchCrew,
  newSession,
  newTabPick,
  pressChord,
  sendInChat,
  sessions,
  storedStatus,
  waitFor,
  workspaceRail,
  type Crew,
} from "./harness.ts";
import type { Session, Workspace } from "../src/lib/types.ts";

type Fault = { refuse?: boolean; delayMs?: number; times?: number; match?: string };

/** From now on the window's calls of `method` are refused by crewd (asked for one it lacks), or sent late. */
async function fault(crew: Crew, method: string, how: Fault | null): Promise<void> {
  await crew.window.evaluate(
    ([method, how]) => {
      const scope = window as unknown as { faults?: Map<string, Fault> };
      if (!scope.faults) {
        const faults = (scope.faults = new Map<string, Fault>());
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          const call = typeof data === "string" ? (JSON.parse(data) as { method?: string }) : {};
          const found = call.method ? faults.get(call.method) : undefined;
          if (!found || (found.match && !String(data).includes(found.match)) || found.times === 0) return send.call(this, data);
          if (found.times !== undefined) found.times -= 1;
          const out = found.refuse ? JSON.stringify({ ...call, method: `${call.method}_refused` }) : (data as string);
          if (found.delayMs) setTimeout(() => send.call(this, out), found.delayMs);
          else send.call(this, out);
        };
      }
      if (how) scope.faults.set(method, how);
      else scope.faults.delete(method);
    },
    [method, how] as const,
  );
}

const row = (crew: Crew, id: string) => crew.window.locator(`[data-sidebar-panel] button[data-session="${id}"]`);
const tab = (crew: Crew, id: string) => crew.window.locator(`[data-tab-strip] [role="tab"][data-tab-id*="${id}"]`);
const sidebarOrder = (crew: Crew) =>
  crew.window.locator("[data-sidebar-panel] button[data-session]").evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.session));
const stored = async (crew: Crew, workspaceId: string, id: string) => (await sessions(crew, workspaceId)).find((one) => one.id === id);

async function said(crew: Crew, session: Session, text: string): Promise<void> {
  await sendInChat(crew, text);
  await chatLine(crew, `Reply 1: ${text}`).waitFor();
  await waitFor(async () => (await storedStatus(crew, session.id)) === "idle", { message: `${session.name} is idle again` });
}

async function drag(crew: Crew, from: ReturnType<typeof row>, to: ReturnType<typeof row>): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  assert.ok(a && b);
  const { mouse } = crew.window;
  await mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await mouse.down();
  await mouse.move(a.x + a.width / 2, a.y + a.height / 2 - 8, { steps: 4 });
  await mouse.move(b.x + b.width / 2, b.y + 2, { steps: 20 });
  await mouse.up();
}

test("a delete that fails keeps the session and its tab, and one made elsewhere takes both", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  const session = await newSession(crew, workspace!.id);
  await said(crew, session, "keep me");

  await fault(crew, "session_delete", { refuse: true });
  await row(crew, session.id).press(`${MOD}+Backspace`);
  const alert = crew.window.getByRole("alertdialog");
  await alert.getByRole("button", { name: "Delete", exact: true }).click();
  await alert.getByText(/session_delete_refused/).waitFor();
  assert.equal(await tab(crew, session.id).count(), 1, "its tab stays");
  assert.equal(await row(crew, session.id).count(), 1, "its row stays");

  await fault(crew, "session_delete", null);
  await alert.getByRole("button", { name: "Delete", exact: true }).click();
  await alert.waitFor({ state: "detached" });
  await tab(crew, session.id).waitFor({ state: "detached" });
  await row(crew, session.id).waitFor({ state: "detached" });

  const other = await newSession(crew, workspace!.id);
  await tab(crew, other.id).waitFor();
  await crew.request("session_delete", { id: other.id });
  await row(crew, other.id).waitFor({ state: "detached" });
  await tab(crew, other.id).waitFor({ state: "detached", timeout: 5_000 });
});

test("a new bot that could not be made says why, and one whose dialog was dismissed does not take the window", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  const session = await newSession(crew, workspace!.id);

  const open = async (name: string) => {
    await newTabPick(crew, "Bot");
    const dialog = crew.window.getByRole("dialog", { name: "New bot" });
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    return dialog;
  };

  await fault(crew, "session_create", { refuse: true });
  const refused = await open("Scout");
  await refused.getByRole("button", { name: "Create bot" }).click();
  await refused.locator("[data-error]").getByText(/session_create_refused/).waitFor({ timeout: 5_000 });
  await crew.window.keyboard.press("Escape");
  await refused.waitFor({ state: "detached" });

  await fault(crew, "session_create", { delayMs: 1500 });
  await row(crew, session.id).click();
  const slow = await open("Late");
  await slow.getByRole("button", { name: "Create bot" }).click();
  await crew.window.keyboard.press("Escape");
  await slow.waitFor({ state: "detached" });
  const made = await waitFor(async () => (await sessions(crew, workspace!.id)).find((one) => one.name === "Late"), { message: "the bot is made" });
  await row(crew, made.id).waitFor();
  await holdsFor(1_500, async () => (await tab(crew, made.id).count()) === 0, "the dismissed dialog opened its bot");
});

test("a bot's changes are written one over the other, and one refused says so, as does a rename", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  const session = await newSession(crew, workspace!.id);
  const bot = await crew.request<Session>("session_create", {
    workspaceId: workspace!.id,
    kind: "bot",
    name: "Keeper",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
  });
  await crew.reload();

  await row(crew, bot.id).press("F2");
  const dialog = crew.window.getByRole("dialog", { name: /Keeper|Bot/ });
  await dialog.getByLabel("Description", { exact: true }).waitFor();

  await fault(crew, "session_update", { delayMs: 800 });
  await dialog.getByLabel("Description", { exact: true }).fill("Keeps the ledger.");
  await dialog.getByLabel("Name", { exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Warden");
  await dialog.getByLabel("Description", { exact: true }).click();
  await waitFor(async () => (await stored(crew, workspace!.id, bot.id))?.name === "Warden", { message: "the second change lands" });
  assert.equal((await stored(crew, workspace!.id, bot.id))?.description, "Keeps the ledger.", "the first change is kept");

  await fault(crew, "session_update", { refuse: true });
  await dialog.getByLabel("Description", { exact: true }).fill("Lost.");
  await dialog.getByLabel("Name", { exact: true }).click();
  await crew.window.getByText("Could not save the bot").waitFor({ timeout: 5_000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });

  await fault(crew, "session_rename", { refuse: true });
  await row(crew, session.id).press("F2");
  const field = crew.window.locator("[data-sidebar-panel] input");
  await field.fill("Refused");
  await field.press("Enter");
  await crew.window.getByText("Could not rename", { exact: true }).waitFor({ timeout: 5_000 });
});

test("Enter pressed before the chats answer opens what was typed, and a search that failed says so", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  const walrus = await newSession(crew, workspace!.id);
  await said(crew, walrus, "the walrus keeps the ledger");
  const other = await newSession(crew, workspace!.id);
  await said(crew, other, "hello");
  // A third on screen, so the first suggestion is not the one searched for.
  await said(crew, await newSession(crew, workspace!.id), "goodbye");

  const dialog = crew.window.getByRole("dialog", { name: "Command palette" });
  const search = dialog.getByRole("textbox", { name: "Search" });
  await fault(crew, "messages_search", { delayMs: 800 });
  await pressChord(crew, `${MOD}+k`);
  await dialog.locator("button[data-index]").first().waitFor();
  await search.fill("walrus");
  await search.press("Enter");
  await dialog.waitFor({ state: "detached", timeout: 5_000 });
  await composerOf(crew, walrus).waitFor({ timeout: 5_000 });

  await fault(crew, "messages_search", { refuse: true });
  await pressChord(crew, `${MOD}+k`);
  await search.fill("ledger");
  await dialog.locator("[data-error]").getByText("Could not search messages").waitFor({ timeout: 5_000 });
});

test("a name being typed is kept when another workspace comes up", async (t) => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  t.after(() => crew.close());
  const [alpha] = crew.workspaces;
  const session = await newSession(crew, alpha!.id);

  await row(crew, session.id).press("F2");
  const field = crew.window.locator("[data-sidebar-panel] input");
  await field.fill("Typed for alpha");
  await pressChord(crew, `${MOD}+2`);
  await waitFor(async () => (await stored(crew, alpha!.id, session.id))?.name === "Typed for alpha", { timeout: 5_000, message: "the name is kept" });
  await pressChord(crew, `${MOD}+1`);
  await row(crew, session.id).waitFor();
  assert.equal(await field.count(), 0, "the field is not waiting open");
});

test("a list of sessions that did not load is asked for again", async (t) => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  t.after(() => crew.close());
  const [, beta] = crew.workspaces;
  const made = await crew.request<Session>("session_create", {
    workspaceId: beta!.id,
    kind: "terminal",
    name: "Waiting",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
  });
  await crew.reload();

  await fault(crew, "session_list", { refuse: true, times: 2, match: beta!.id });
  await pressChord(crew, `${MOD}+2`);
  await row(crew, made.id).waitFor({ timeout: 10_000 });
});

test("an order the daemon refuses goes back and says so", async (t) => {
  const crew = await launchCrew({ repos: ["alpha", "beta"] });
  t.after(() => crew.close());
  const [alpha] = crew.workspaces;
  for (const name of ["First", "Second"]) {
    await crew.request("session_create", { workspaceId: alpha!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full" });
  }
  await crew.reload();
  await crew.window.locator('[data-sidebar-panel] button[data-session][aria-label="Second"]').waitFor();
  const before = await sidebarOrder(crew);

  await fault(crew, "session_reorder", { refuse: true, delayMs: 500 });
  await drag(crew, row(crew, before[1]!), row(crew, before[0]!));
  await waitFor(async () => (await sidebarOrder(crew))[0] === before[1], { message: "the drag moved it" });
  await crew.window.getByText("Could not save the new order").waitFor({ timeout: 5_000 });
  await waitFor(async () => JSON.stringify(await sidebarOrder(crew)) === JSON.stringify(before), { timeout: 5_000, message: "the order is back" });

  const marks = workspaceRail(crew).locator("[data-rail-marks]");
  const names = () => marks.locator("button[data-nav][aria-label]").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
  const railBefore = await names();
  await fault(crew, "state_set", { refuse: true, delayMs: 500, match: "rail_order" });
  await drag(crew, marks.locator('button[data-nav][aria-label="beta"]'), marks.locator('button[data-nav][aria-label="alpha"]'));
  await waitFor(async () => (await names()).indexOf("beta") < (await names()).indexOf("alpha"), { message: "the drag moved the mark" });
  await waitFor(async () => JSON.stringify(await names()) === JSON.stringify(railBefore), { timeout: 5_000, message: "the rail is back" });
  const listed = (await crew.request<Workspace[]>("workspace_list")).map((one) => one.name);
  assert.ok(listed.includes("alpha"));
});
