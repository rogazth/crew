// An agent asks before it uses the person's own browser (their tabs and
// sign-ins), and the person answers from a card in the session's chat, on
// the call that waits. A yes lets the session in for a while; a no is the agent's to
// work around; a call left unanswered waits on, as an approval does, until the
// turn ends and takes the card down. On a tab the agent holds, the person can
// take control and hand it back, or stop the agent outright.
//
// The agent is a terminal session running the `crew` CLI with its own token,
// as in agent-tools.test.ts (T3). A call that waits on the person runs in the
// background of its script, so the test can answer while it waits.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserAccess, BrowserLeases } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, newSession, sendInChat, sessionRow, waitFor, type Crew } from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");
/** The longest a script here runs: none waits on the person for long, as the test answers. */
const SCRIPT_MS = 90_000;

const PAGE = `<!doctype html><title>Access</title>
<button onclick="document.title = 'Clicked'">Go</button>
<input aria-label="Field">`;

let crew: Crew;
let url = "";
let server: ReturnType<typeof createServer>;
let run = 0;
let agents = 0;

before(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/access`;
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

/** A bot, made as the new-bot dialog makes one, on the default agent. */
async function newBot(workspaceId: string): Promise<Session> {
  const made = await crew.request<Session>("session_create", {
    workspaceId,
    kind: "bot",
    name: "Courier",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
    worktree: null,
  });
  await waitFor(async () => (await sessionRow(crew, made).count()) > 0, { message: "the bot reaches the sidebar" });
  return made;
}

/**
 * A terminal session with full autonomy, and a way to run the CLI in it. A
 * line that waits on the person runs while the test answers: `start` returns
 * at once, with a function that waits for the output.
 */
async function agent(kind: "terminal" | "bot" = "terminal") {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const shell = kind === "bot" ? await newBot(workspace.id) : await newSession(crew, workspace.id);
  const cwd = shell.worktree ?? workspace.path;
  agents += 1;
  const name = `Agent ${agents}`;
  await crew.request("session_update", {
    id: shell.id,
    name,
    provider: shell.provider,
    model: shell.model ?? "",
    description: shell.description ?? "",
    notifications: shell.notifications,
    autonomy: "full",
  });
  // Each test's session has a name of its own: its tab is found by it, and the last test's session was told no.
  shell.name = name;
  const start = async (lines: string[]) => {
    run += 1;
    const script = path.join(cwd, `.crew-access-${run}.sh`);
    const out = path.join(cwd, `.crew-access-${run}.out`);
    await writeFile(script, ["set +e", `exec > '${out}.part' 2>&1`, ...lines, `mv '${out}.part' '${out}'`].join("\n"));
    // The session's own tab, wherever the test left the window: its composer runs the script.
    if (kind === "bot") await sessionRow(crew, shell).first().click({ force: true });
    else await crew.window.getByRole("tab", { name: new RegExp(shell.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
    await sendInChat(crew, `!sh '${script}'`);
    const done = () => waitFor(() => readFile(out, "utf8").catch(() => null), { timeout: SCRIPT_MS, message: `script ${run} ends` });
    /** What the script printed up to `marker`, once it has. */
    const until = (marker: string) =>
      waitFor(
        async () => {
          const text = await readFile(`${out}.part`, "utf8").catch(() => readFile(out, "utf8").catch(() => ""));
          return text.includes(marker) && text;
        },
        { timeout: 60_000, message: `script ${run} reaches ${marker}` },
      );
    return Object.assign(done, { until });
  };
  /** A script line that waits for the test to say `go(name)`: the turn, and the leases it holds, stay up meanwhile. */
  const wait = (name: string) => `while [ ! -f '${path.join(cwd, `.crew-go-${name}`)}' ]; do sleep 0.2; done`;
  const go = (name: string) => writeFile(path.join(cwd, `.crew-go-${name}`), "");
  return { shell, start, wait, go };
}

const card = () => crew.window.getByRole("group", { name: "Use your browser" });
const access = () => crew.request<BrowserAccess>("browser_access_list");
/** The bar over a held page: its buttons, not the toolbar's Stop. */
const bar = () => crew.window.getByRole("status").filter({ has: crew.window.getByRole("button", { name: "Stop" }) });
const leases = async () => (await crew.request<BrowserLeases>("browser_leases_list")).leases;

test("no answer keeps the card up while the turn waits, a stop takes it down, and a no is the agent's to work around", async () => {
  const { shell, start } = await agent();
  await start([`'${CREW}' tabs open '${url}' --browser user; echo "exit=$?"`]);
  await card().first().waitFor();
  assert.match((await card().first().textContent()) ?? "", /To open/);
  // Nobody answers: the call waits on, and the card stays up, as an approval would.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal((await access()).requests.length, 1, "still asking");
  // The turn ends unanswered: the request goes with it.
  await crew.request("turn_stop", { sessionId: shell.id });
  await card().first().waitFor({ state: "detached" });
  assert.equal((await access()).requests.length, 0);

  // Asking again is a new request, answered no.
  const refused = await start([`'${CREW}' tabs open '${url}' --browser user; echo "exit=$?"`]);
  await card().first().waitFor();
  await card().first().getByRole("button", { name: "Deny" }).click();
  await card().first().waitFor({ state: "detached" });
  const said = await refused();
  assert.match(said, /declined/i, said);
  assert.match(said, /exit=1/, said);
});

test("a yes lets the session in; take control, hand back and stop work from the page's bar", async () => {
  // One turn throughout: a session's turn ending lets go of the person's tabs. The script waits on the test between steps.
  const { start, wait, go } = await agent();
  const script = await start([
    `'${CREW}' tabs open '${url}' --browser user; echo "exit=$?"`,
    `echo "== opened"`,
    wait("held"),
    `echo "== held"; '${CREW}' tabs eval 1+1; echo "exit=$?"; echo "== held-done"`,
    wait("back"),
    `echo "== back"; '${CREW}' tabs eval 1+1; echo "== back-done"`,
    wait("stopped"),
    `echo "== again"; '${CREW}' tabs snapshot; echo "exit=$?"`,
  ]);
  await card().first().waitFor();
  await card().first().getByRole("button", { name: /^Allow/ }).click();
  await card().first().waitFor({ state: "detached" });
  const opened = await script.until("== opened");
  const tab = /Opened (browser:\S+)/.exec(opened)?.[1];
  assert.ok(tab, opened);
  assert.equal((await access()).grants.length, 1, "the session holds a grant");

  // Its tab, on screen: covered, with the bar.
  await crew.window.getByRole("tab", { name: /Access/ }).first().click();
  const cover = crew.window.locator("[data-driven-cover]").filter({ visible: true });
  await cover.waitFor();

  await bar().getByRole("button", { name: "Take control" }).click();
  await cover.waitFor({ state: "detached" });
  await crew.window.getByRole("status").filter({ hasText: "You have control" }).waitFor();
  assert.equal(await crew.window.getByRole("button", { name: "Reload" }).isDisabled(), false, "the toolbar works again");
  await waitFor(async () => (await leases()).find((lease) => lease.tab === tab)?.userControl === true, { message: "the daemon says the person has it" });
  await go("held");
  const held = (await script.until("== held-done")).split("== held")[1] ?? "";
  assert.match(held, /control of this tab/i, held);

  await bar().getByRole("button", { name: "Hand back" }).click();
  await cover.waitFor();
  await go("back");
  const back = (await script.until("== back-done")).split("== back")[1] ?? "";
  assert.match(back, /^2$/m, back);

  await bar().getByRole("button", { name: "Stop" }).click();
  await cover.waitFor({ state: "detached" });
  await waitFor(async () => !(await leases()).some((lease) => lease.tab === tab), { message: "the lease is gone" });
  await go("stopped");
  const again = (await script()).split("== again")[1] ?? "";
  assert.match(again, /stopped you/i, again);
});

test("a bot's chat shows the browser permission card, with no row for the call that waits on it", async () => {
  const { start } = await agent("bot");
  await start([`'${CREW}' tabs open '${url}' --browser user; echo "exit=$?"`]);
  await card().first().waitFor();
  // A bot's chat draws no calls: the card stands alone, and the working line gives way to it.
  assert.equal(await crew.window.getByText(/^Working( for|$)/).filter({ visible: true }).count(), 0);
  assert.equal(await crew.window.locator("[data-block]:visible button[aria-expanded]").count(), 0);
  await card().first().getByRole("button", { name: "Deny" }).click();
  await card().first().waitFor({ state: "detached" });
});
