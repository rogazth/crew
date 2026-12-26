// A chat opened at one of its messages, from the search, against the real daemon: far from its end it shows that message and what is around it,
// reads on from there in both directions with nothing missing, and stays there while the chat goes on.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const TURNS = 200;
const ids: Record<string, string> = {};

/** What was said in a chat, straight in the database: so many turns would take minutes to have. */
function keep(session: string, blocks: { role: string; text: string; extra?: object }[]) {
  const database = new DatabaseSync(path.join(crew.userData, "crew.sqlite3"));
  const insert = database.prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
  database.exec("BEGIN");
  blocks.forEach(({ role, text, extra = {} }, at) => insert.run(session, at + 1, `${session}-${at + 1}`, role, text, Date.now() - (blocks.length - at) * 1000, JSON.stringify(extra)));
  database.exec("COMMIT");
  database.close();
}
const ran = (name: string) => ({ role: "tool", text: name, extra: { tool: { callId: name, name: "Bash", title: name, status: "completed", detail: { kind: "command", command: name, output: "ok" } } } });

before(async () => {
  crew = await launchCrew();
  const workspaceId = crew.workspaces[0]!.id;
  for (const [name, kind] of [["Long talk", "terminal"], ["Keeper", "bot"], ["Other", "terminal"]] as const)
    ids[name] = (await crew.request<Session>("session_create", { workspaceId, kind, name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null })).id;
  crew = await crew.restart(async () => {
    const turns = Array.from({ length: TURNS }, (_, at) => at + 1);
    keep(ids["Long talk"]!, turns.flatMap((n) => [{ role: "user", text: n === 60 ? "Question 60 about the pelican" : `Question ${n}.` }, { role: "assistant", text: `Answer ${n}.` }]));
    keep(ids.Keeper!, turns.flatMap((n) => [
      { role: "user", text: `Task ${n}` },
      ran(`one-${n}`),
      { role: "assistant", text: n === 40 ? "The heron waits by the water" : `Note ${n}` },
      ran(`two-${n}`),
      { role: "assistant", text: `Done ${n}` },
    ])); // prettier-ignore
  });
  // A window that is not shown draws once a second, whatever is in it, and reading all of the talk takes a minute. On a Mac it stays out of the way.
  if (process.platform === "linux") await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.showInactive()));
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const talk = () => page().getByRole("log", { name: "Conversation" });
const message = (text: string) => talk().getByText(text, { exact: true });
const toEnd = () => page().getByRole("button", { name: "Go to the end" });
const ALL = Array.from({ length: TURNS }, (_, at) => [`Question ${at + 1}`, `Answer ${at + 1}`]).flat();

/**
 * Reads the talk as a person does, a screen at a time, until a message is on it: one more step only after what is on screen was read, however
 * long a frame takes. `seen`: each message that was on screen, in order. `wrong`: a message drawn twice, or a screen that does not follow the one before.
 */
const read = (way: -1 | 1, until: string) =>
  talk().evaluate(
    async (view, { way, until, all }) => {
      const seen = new Set<string>();
      const wrong: string[] = [];
      const place = new Map(all.map((name, at) => [name, at]));
      const nameOf = (row: Element) => /^(?:Question|Answer) \d+(?=\D)|^one more|^Reply/.exec(row.textContent!)?.[0] ?? row.textContent!;
      let edge: number | null = null;
      for (const deadline = performance.now() + 90_000; performance.now() < deadline; ) {
        await new Promise((painted) => requestAnimationFrame(() => setTimeout(painted)));
        const { top, bottom } = view.getBoundingClientRect();
        const rows = [...view.querySelectorAll("[data-row]")].map((row) => ({ name: nameOf(row), box: row.getBoundingClientRect() }));
        const twice = rows.find(({ name }, at) => rows.findIndex((row) => row.name === name) !== at);
        if (twice) wrong.push(`${twice.name} is there twice`);
        const screen = rows.filter(({ box }) => box.bottom > top && box.top < bottom).map(({ name }) => name);
        const places = screen.map((name) => place.get(name)!);
        if (places.some((at, index) => index > 0 && at !== places[index - 1]! + 1)) wrong.push(`one screen has ${screen.join(", ")}`);
        const [first, last] = way > 0 ? [places[0]!, places.at(-1)!] : [places.at(-1)!, places[0]!];
        if (edge !== null && (first - edge) * way > 1) wrong.push(`${all[first]} comes after ${all[edge]}`);
        edge = last;
        for (const name of screen) seen.add(name);
        if (wrong.length > 0 || screen.includes(until)) return { seen: [...seen], wrong };
        view.scrollBy(0, way * view.clientHeight * 0.8);
      }
      return { seen: [...seen], wrong: [`${until} was never on screen`] };
    },
    { way, until, all: [...ALL, "one more", "Reply"] },
  );

async function find(text: string) {
  await crew.window.keyboard.press(`${MOD}+k`);
  const field = crew.window.getByRole("dialog", { name: "Search" }).getByRole("combobox");
  await field.waitFor();
  await field.fill(text);
  await crew.window.getByRole("group", { name: "Messages" }).getByRole("option").first().waitFor();
  await field.press("Enter");
}

/** How far down the view something is, from 0 to 1, once it is still. */
async function heightOf(text: string): Promise<number> {
  const now = async () => {
    const [line, view] = [await message(text).boundingBox(), await talk().boundingBox()];
    return line && view ? (line.y - view.y) / view.height : NaN;
  };
  let was = NaN;
  return waitFor(
    async () => {
      const at = await now();
      const still = at === was;
      was = at;
      return still ? { at } : null;
    },
    { message: `"${text}" is still` },
  ).then((found) => found!.at);
}

const isAThird = (at: number) => assert.ok(at > 0.3 && at < 0.42, `it is at ${at.toFixed(2)} of the height`);

test("a message found far up is shown at a third of the height, marked for a while", async () => {
  await find("pelican");
  await message("Question 60 about the pelican").waitFor();
  assert.match((await talk().locator("[data-found]").textContent())!, /^Question 60 about the pelican/);
  isAThird(await heightOf("Question 60 about the pelican"));
  assert.equal(await toEnd().getAttribute("inert"), null);
  await waitFor(async () => (await talk().locator("[data-found]").count()) === 0, { message: "the mark goes" });
});

test("what is written at the end does not move it", async () => {
  const at = await heightOf("Question 60 about the pelican");
  await crew.request("turn_start", { sessionId: ids["Long talk"], cwd: "", text: "one more" });
  await waitFor(async () => (await crew.request<{ blocks: { text: string }[] }>("transcript_tail", { sessionId: ids["Long talk"], limit: 1 })).blocks[0]?.text.includes("one more"), { message: "it answered" });
  assert.equal(await heightOf("Question 60 about the pelican"), at);
  assert.equal(await message("one more").count(), 0);
});

test("it reads on from there, up to the start and down to the end, with nothing missing", async () => {
  // One key of the person's, and the rest from the page.
  await talk().press("ArrowUp");
  assert.deepEqual((await read(-1, "Question 1")).wrong, []);
  const { seen, wrong } = await read(1, "Reply");
  assert.deepEqual(wrong, []);
  assert.deepEqual(seen, [...ALL, "one more", "Reply"]);
});

test("one inside a line opens it, and the button goes back to the end", async () => {
  await find("heron");
  await message("The heron waits by the water").first().waitFor();
  assert.match((await talk().locator("[data-found]").textContent())!, /The heron waits by the water/);
  assert.equal(await talk().locator("[data-row]").filter({ has: crew.window.locator("[data-found]") }).getByRole("button", { expanded: true }).count(), 1);
  await toEnd().click();
  await message("Done 200").waitFor();
  assert.equal(await message("Task 40").count(), 0);
});

test("without motion the mark is there and does not fade", async () => {
  await crew.window.emulateMedia({ reducedMotion: "reduce" });
  await find("pelican");
  const mark = talk().locator("[data-found]");
  await mark.waitFor();
  const style = await mark.evaluate((row) => {
    const { animationName, opacity, backgroundColor } = getComputedStyle(row, "::before");
    return { animationName, opacity, seen: backgroundColor !== "rgba(0, 0, 0, 0)" };
  });
  assert.deepEqual(style, { animationName: "none", opacity: "1", seen: true });
  await crew.window.emulateMedia({ reducedMotion: null });
});

test("what is said from there goes to the end, with the person", async () => {
  await find("pelican");
  await message("Question 60 about the pelican").waitFor();
  const field = page().getByRole("form", { name: "Message" }).locator("textarea");
  await field.fill("back to today");
  await field.press("Enter");
  await message("back to today").waitFor();
  await message("Reply 2: back to today").or(message("Reply 1: back to today")).waitFor();
  await waitFor(async () => (await toEnd().getAttribute("inert")) !== null, { message: "it is at the end" });
});
