// While an agent holds one of the person's tabs, the tab is the agent's: the
// person watches it live but their clicks and keys never reach it, and the
// toolbar will not navigate it. The agent's own clicks and typing still land.
// The lock lifts the moment the lease goes, by release or by expiry, and
// close_tab takes the tab out of the strip as the person closing it would.
//
// The agent is a terminal session running the `crew` CLI with its own token,
// as in agent-tools.test.ts (T3), so its lease carries its session. Past the
// first command it runs the CLI from here with that token, so the held tab
// stays on screen while the agent drives it and the person types.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { BrowserLeases } from "../src/lib/protocol.ts";
import { launchCrew, newSession, savedStrip, sendInChat, turnOver, waitFor } from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");
/** crewd frees a tab its holder stopped using after two minutes; a little more for the list to arrive. */
const LEASE_IDLE_MS = 150_000;
const execCli = promisify(execFile);

// A button that fills the page, so a click anywhere on it is a click on it, and a field that wants the keys.
const PAGE = `<!doctype html><title>Lock</title>
<style>body{margin:0} button{display:block;width:100vw;height:70vh;font-size:40px}</style>
<button onclick="document.title = 'Clicked by ' + (window.agentTurn ? 'agent' : 'person')">Big</button>
<input id="field" aria-label="Field" autofocus>`;

test("a held tab takes nothing from the person, everything from the agent, and comes back when the lease goes", async (t) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/lock`;

  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const shell = await newSession(crew, workspace.id);
  const cwd = shell.worktree ?? workspace.path;
  await crew.request("session_update", {
    id: shell.id,
    name: shell.name,
    provider: shell.provider,
    model: shell.model ?? "",
    description: shell.description ?? "",
    notifications: shell.notifications,
    autonomy: "full",
  });

  let run = 0;
  const inSession = async (lines: string[]) => {
    run += 1;
    const script = path.join(cwd, `.crew-lock-${run}.sh`);
    const out = path.join(cwd, `.crew-lock-${run}.out`);
    await writeFile(script, ["set +e", `exec > '${out}.part' 2>&1`, ...lines, `mv '${out}.part' '${out}'`].join("\n"));
    await sendInChat(crew, `!sh '${script}'`);
    return waitFor(() => readFile(out, "utf8").catch(() => null), { timeout: 60_000, message: `script ${run} ends` });
  };

  /** Runs `code` in the tab's guest. */
  const inPage = <T>(code: string) =>
    crew.app.evaluate(
      async ({ webContents }, [target, source]) => {
        const guest = webContents.getAllWebContents().find((wc) => wc.getType() === "webview" && wc.getURL() === target);
        return guest ? guest.executeJavaScript(source!, true) : null;
      },
      [url, code],
    ) as Promise<T>;
  const title = () => inPage<string>("document.title");
  const field = () => inPage<string>("document.getElementById('field').value");
  const cover = () => crew.window.locator("[data-driven-cover]").filter({ visible: true });
  const bar = () => crew.window.getByRole("status").filter({ hasText: "is using this page" });
  const leased = async () => (await crew.request<BrowserLeases>("browser_leases_list")).leases.length > 0;

  // The agent opens the page in the person's browser, and holds it. Its socket and token are kept, so
  // later it drives the tab from here while the tab stays on screen, as an agent does beside the person.
  const envFile = path.join(cwd, ".crew-lock-env");
  const opening = inSession([
    `printf '%s\\n%s\\n' "$CREW_SOCKET" "$CREW_TOKEN" > '${envFile}'`,
    `'${CREW}' tabs open '${url}' --browser user`,
  ]);
  // The person's browser is theirs: the agent asks first, and the person lets it in.
  const card = crew.window.getByRole("group").filter({ hasText: "wants to use your browser" }).first();
  await card.waitFor();
  await card.getByRole("button", { name: "Allow", exact: true }).click();
  const opened = await opening;
  const tab = /Opened (browser:\S+)/.exec(opened)?.[1];
  assert.ok(tab, opened);
  const [socket, token] = (await readFile(envFile, "utf8")).split("\n");
  assert.ok(socket && token, "the session's shell names crewd");
  const { CREW_DATA_DIR: _dir, CREW_SOCKET: _socket, CREW_TOKEN: _token, ...rest } = process.env;
  const agentEnv = { ...rest, HOME: crew.home, CREW_SOCKET: socket, CREW_TOKEN: token };
  // `--tab` right after the verb: after a verb's last word (eval's expression) it would be read as more of it.
  const agent = async (group: string, verb: string, ...rest: string[]) =>
    (await execCli(CREW, [group, verb, "--tab", tab, ...rest], { env: agentEnv })).stdout;
  // A turn's end lets go of the person's tabs; the agent takes this one again from outside any turn, so it holds it
  // for as long as the test needs.
  await turnOver(crew);
  await waitFor(async () => !(await leased()), { message: "the turn's end lets go of the tab" });
  await agent("tabs", "snapshot");
  await waitFor(leased, { message: "the agent holds the tab" });

  // The person looks at it: it is live, under a cover, with the bar saying whose it is.
  await crew.window.getByRole("tab", { name: /Lock/ }).first().click();
  await cover().waitFor();
  await bar().waitFor();
  assert.match((await bar().textContent()) ?? "", /is using this page/);

  // The toolbar will not navigate it; the address reads but takes no typing.
  assert.equal(await crew.window.getByRole("button", { name: "Reload" }).isDisabled(), true);
  const address = crew.window.getByLabel("Address", { exact: true }).locator("visible=true");
  assert.notEqual(await address.getAttribute("readonly"), null);

  /** The window's keyboard is not on the page. What the page's own document thinks matters less than where keys go: the field says that. */
  const keyboardOut = async () => (await crew.window.evaluate(() => document.activeElement?.tagName)) !== "WEBVIEW";

  // The person's click and keys go nowhere.
  const webview = crew.window.locator("webview:visible").first();
  const page = await webview.boundingBox();
  assert.ok(page, "the page is on screen");
  await crew.window.mouse.click(page.x + page.width / 2, page.y + page.height / 4);
  await crew.window.keyboard.type("person");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(await title(), "Lock", "the person's click never reached the page");
  assert.equal(await field(), "", "the person's keys never reached the page");
  assert.ok(await keyboardOut(), "the page never holds the keyboard while held");

  // The page's own autofocus and window.focus() don't keep the keyboard: the person's keys still go nowhere.
  await inPage("document.getElementById('field').focus(); window.focus(); true");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await crew.window.keyboard.type("focus");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(await field(), "", "a page that focused itself took the person's keys");
  assert.ok(await keyboardOut(), "a page that focused itself kept the keyboard");

  // The agent's own click lands on the tab the person is watching: it stays on screen throughout.
  await agent("tabs", "eval", "window.agentTurn = true");
  const snap = await agent("tabs", "snapshot");
  const big = /uid=(\S+) button "Big"/.exec(snap)?.[1];
  const box = /uid=(\S+) textbox "Field"/.exec(snap)?.[1];
  assert.ok(big && box, snap);
  await agent("tabs", "click", big);
  await waitFor(async () => (await title()) === "Clicked by agent", { message: "the agent's click landed" });
  assert.ok(await webview.isVisible(), "the held tab stayed on screen while the agent clicked");

  // The person types the whole time the agent clicks into the field and types: none of their keys slip in.
  let typing = true;
  const person = (async () => {
    while (typing) await crew.window.keyboard.type("x", { delay: 5 });
  })();
  try {
    await agent("tabs", "click", box);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await agent("tabs", "type", "agent");
    await new Promise((resolve) => setTimeout(resolve, 300));
  } finally {
    typing = false;
    await person;
  }
  await waitFor(async () => (await field()) === "agent", { message: "the agent's typing landed" });
  await crew.window.keyboard.type("late");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(await field(), "agent", "the person's keys slipped in around the agent's click");
  assert.ok(await keyboardOut(), "the agent's click left the keyboard with the page");

  // Released right after a last click, as an agent finishing does: the cover goes at once and the person's click lands.
  await agent("tabs", "click", big);
  await agent("tabs", "eval", "window.agentTurn = false");
  await agent("tabs", "release");
  await cover().waitFor({ state: "detached" });
  assert.equal(await crew.window.getByRole("button", { name: "Reload" }).isDisabled(), false);
  await crew.window.mouse.click(page.x + page.width / 2, page.y + page.height / 4);
  await waitFor(async () => (await title()) === "Clicked by person", { message: "the person's click lands once released" });
  // And their keys: the checks above would pass on a page that never took a key.
  await inPage("document.getElementById('field').focus(); true");
  await crew.window.keyboard.type("z");
  await waitFor(async () => (await field()) === "agentz", { message: "the person's keys land once released" });

  // Held again, then left alone: the lease expires and the page comes back on its own.
  await agent("tabs", "snapshot");
  await cover().waitFor();
  await waitFor(async () => !(await leased()), { timeout: LEASE_IDLE_MS, interval: 1000, message: "the lease expires" });
  await cover().waitFor({ state: "detached" });

  // close_tab takes it out of the strip, as the person closing it would.
  const closed = await agent("tabs", "close");
  assert.match(closed, new RegExp(`Closed ${tab.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.`), closed);
  await waitFor(async () => !(await savedStrip(crew, workspace.id))?.ids.includes(tab), {
    message: "the tab is gone from the saved strip",
  });
});
