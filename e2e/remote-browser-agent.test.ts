// An agent on a remote machine drives the tabs of its workspace, which live
// in this Mac's browser: the call goes remote crewd → this Mac's main (its
// link to that machine) → the tab's guest and back. The machine only reaches
// its own workspace's tabs, says why when no Mac is there, and picks up again
// when it restarts.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { BrowserLeases, Workspace } from "../src/lib/protocol.ts";
import { agentAtWork, allowAll, letIn } from "./agents.ts";
import { launchBrowser } from "./browser.ts";
import { addRemote, enableSsh, remoteRequest, SSH_USER, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const FORM = `<!doctype html><title>Order</title>
<h1>Order</h1>
<label>Email <input id="email" value="old@example.com"></label>
<button onclick="document.title = 'Sent ' + email.value">Send</button>`;

/** A session at work on the machine, that the person of each window let into their browser, and its tools. */
async function agentOn(machine: RemoteDaemon, workspaceId: string, name: string, windows: { crew: Crew; machine: string }[]) {
  const request = <T>(method: string, params: object = {}) => remoteRequest<T>(machine, method, params);
  await request("settings_set", { key: "browser.user_access", value: "always", scope: "global" });
  const agent = await agentAtWork(windows[0]!.crew, { name, on: { machine: machine.id, workspaceId, request } });
  for (const { crew, machine } of windows) await letIn(crew, { machine, workspaceId, sessionId: agent.session.id });
  return async (tool: string, args: object = {}): Promise<Block[]> => {
    const { ok, text, pieces } = await agent.tool(tool, args);
    if (!ok) throw new Error(text);
    return pieces as Block[];
  };
}

/** Whether the window has that page in a tab of that workspace, shown or not. */
const has = (crew: Crew, workspaceId: string, tab: string) =>
  crew.window.evaluate(([id, key]) => {
    const { strips } = (JSON.parse(localStorage.getItem("crew:tabs") ?? "{}") as { state: { strips: Record<string, { right: { tabs: { key: string }[] } }> } }).state;
    return strips[id!]?.right.tabs.some((tab) => tab.key === key) ?? false;
  }, [workspaceId, tab] as const);

const text = (blocks: Block[]) => blocks.map((block) => (block.type === "text" ? block.text : "")).join("\n");

test("an agent on a remote machine drives its workspace's tabs in this Mac's browser, and only those", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(FORM);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const crew = await launchBrowser();
  let remote: RemoteDaemon | null = null;
  let closed = false;
  try {
    // A tailnet's round trip in each direction.
    remote = await addRemote(crew, "devbox", { latencyMs: 60 });
    const machine = remote;
    const web = await crew.makeRepo("web");
    const workspace = await remoteRequest<Workspace>(machine, "workspace_create", { name: "web", path: web });
    await crew.reload();
    let tool = await agentOn(machine, workspace.id, "Far", [{ crew, machine: machine.id }]);

    // Main links to the machine once it is in the address book; until then the machine says no Mac is there.
    const opened = await waitFor(() => tool("open_tab", { url: `http://localhost:${port}/order`, browser: "user" }).catch(() => null), {
      timeout: 40_000,
      interval: 500,
      message: "open_tab reaches this Mac from the machine",
    });
    const tab = /Opened (browser:\S+)/.exec(text(opened))?.[1];
    assert.ok(tab, text(opened));
    assert.match(text(opened), /over the network/);

    // The tab is in this Mac's strip of the remote workspace, and the machine lists it from what main reports.
    await waitFor(() => has(crew, workspace.id, tab), {
      message: "the new tab is in this Mac's strip of the remote workspace",
    });
    const listed = await waitFor(async () => {
      const list = text(await tool("list_tabs"));
      return list.includes(tab) && list.includes("Order") ? list : null;
    }, { message: "the machine lists the tab with its title, as main reported it" });
    assert.match(listed, /^Crew's browser on .+, over the network/);

    // Read, filled, clicked and evaluated from the machine.
    const snapshot = text(await tool("browser_snapshot"));
    const uid = (pattern: RegExp) => {
      const found = pattern.exec(snapshot)?.[1];
      assert.ok(found, `${pattern} in:\n${snapshot}`);
      return found;
    };
    await tool("browser_act", { action: "fill", uid: uid(/uid=(\S+) textbox "Email"/), value: "ada@example.com" });
    await tool("browser_act", { action: "click", uid: uid(/uid=(\S+) button "Send"/) });
    assert.equal(text(await tool("browser_evaluate", { expression: "document.title" })), '"Sent ada@example.com"');

    // A screenshot crosses as JPEG, the smaller of the two.
    const [shot] = await tool("browser_screenshot");
    assert.equal(shot?.type, "image");
    assert.ok(shot.type === "image" && shot.mimeType === "image/jpeg", shot.type === "image" ? shot.mimeType : "");
    assert.ok(Buffer.from(shot.data, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), "JPEG bytes");

    // The machine holds the lease.
    const leases = await remoteRequest<BrowserLeases>(machine, "browser_leases_list");
    assert.deepEqual(leases.leases.map((lease) => lease.tab), [tab]);

    // This Mac's own tabs are not the machine's to drive, whatever id it names.
    await allowAll(crew);
    const localTab = await (await agentAtWork(crew, { name: "Near", shown: false })).open(`http://127.0.0.1:${port}/mine`);
    await assert.rejects(tool("browser_snapshot", { tab: localTab }), /There is no tab/);
    assert.ok(!text(await tool("list_tabs")).includes(localTab), "the machine does not see this Mac's tab");

    // A workspace made on the machine after main linked to it takes a tab at once:
    // main looks its workspaces up again rather than turning the call away.
    const api = await remoteRequest<Workspace>(machine, "workspace_create", { name: "api", path: await crew.makeRepo("api") });
    // The window shows it (the user made it there); main's own list of the machine's workspaces is still the old one.
    await crew.reload();
    // A window that loads again has no browser to give until it is up.
    const there = await agentOn(machine, api.id, "New there", [{ crew, machine: machine.id }]);
    const opening = () => there("open_tab", { url: `http://localhost:${port}/api`, browser: "user" }).catch(() => null);
    const fresh = text(await waitFor(opening, { timeout: 20_000, interval: 250, message: "open_tab reaches the window again" }));
    const freshTab = /Opened (browser:\S+)/.exec(fresh)?.[1];
    assert.ok(freshTab, fresh);
    await waitFor(() => has(crew, api.id, freshTab), {
      message: "the new workspace's tab is in its strip",
    });

    // The machine restarts: main dials it again, reports the tabs, and the tab drives as before.
    await machine.stop();
    await machine.start();
    // What it had at work went with it.
    tool = await waitFor(() => agentOn(machine, workspace.id, "Far again", [{ crew, machine: machine.id }]).catch(() => null), { timeout: 40_000, interval: 500, message: "a session is at work there again" });
    // The page may be loading again as the machine comes back, so it is read until it shows.
    await waitFor(async () => /heading "Order"/.test(text(await tool("browser_snapshot", { tab }))), {
      timeout: 40_000,
      interval: 500,
      message: "the tab drives again once the machine is back",
    });

    // By whatever address it says its own computer, that is the machine and never this one.
    for (const [at, host] of ["0.0.0.0", "127.8.8.8", "[::1]", "[::ffff:127.0.0.1]"].entries())
      assert.match(text(await tool("open_tab", { url: `http://${host}:${port}/own-${at}`, browser: "user" }).catch((error: Error) => [{ type: "text", text: error.message }])), /devbox\.localhost/, host);

    // Crew closes: the machine says no Mac is connected, rather than to open a Crew it does not have.
    await crew.close();
    closed = true;
    // The session's own way in went with the sandbox: it is the machine that answers, whoever asks.
    tool = (name, args = {}) => remoteRequest<Block[]>(machine, "browser_tool", { workspaceId: workspace.id, tool: name, args });
    const empty = await waitFor(async () => {
      const list = text(await tool("list_tabs"));
      return list.includes("No Mac with Crew open") ? list : null;
    }, { message: "the machine knows the Mac went away" });
    assert.match(empty, /No browser tabs here/);
    await assert.rejects(tool("browser_snapshot", { tab }), /was on .+, which is no longer connected/);
    await assert.rejects(tool("open_tab", { url: `http://localhost:${port}/`, browser: "user" }), /No Mac with Crew open is connected to this machine/);
  } finally {
    await remote?.stop();
    if (!closed) await crew.close();
    server.closeAllConnections();
    server.close();
  }
});

test("two Macs on one machine: a tab opens where the user was last, each drives on its own Mac, and a sleeping one fails fast", async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>${request.url}</title><h1>${request.url}</h1>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const ada = await launchBrowser();
  const studio = await launchBrowser();
  let remote: RemoteDaemon | null = null;
  let stopped: number | null = null;
  try {
    remote = await addRemote(ada, "devbox");
    const machine = remote;
    await enableSsh(studio);
    if (process.platform === "linux") await studio.app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
    const { id: other } = await studio.window.evaluate((input) => window.crewHost!.remotes!.add(input), {
      id: "",
      name: "devbox",
      host: "127.0.0.1",
      port: machine.port,
      user: SSH_USER,
      token: machine.token,
    });
    const web = await ada.makeRepo("web");
    const workspace = await remoteRequest<Workspace>(machine, "workspace_create", { name: "web", path: web });
    await ada.reload();
    await studio.reload();
    const tool = await agentOn(machine, workspace.id, "Far", [{ crew: ada, machine: machine.id }, { crew: studio, machine: other }]);
    const focus = (crew: typeof ada) =>
      crew.app.evaluate(({ app, BrowserWindow }) => void app.emit("browser-window-focus", {}, BrowserWindow.getAllWindows()[0]));
    const openOn = async (crew: typeof ada, path: string) => {
      await focus(crew);
      const out = await waitFor(() => tool("open_tab", { url: `http://localhost:${port}${path}`, browser: "user" }).catch(() => null), {
        timeout: 40_000,
        interval: 500,
        message: `open_tab ${path} reaches a Mac`,
      });
      const tab = /Opened (browser:\S+)/.exec(text(out))?.[1];
      assert.ok(tab, text(out));
      return tab;
    };
    const stripHas = (crew: typeof ada, tab: string) =>
      waitFor(() => has(crew, workspace.id, tab), { message: `${tab} is in that Mac's strip` });

    // Both Macs are hosts at once: each new tab opens on the Mac the user was at last.
    const onStudio = await openOn(studio, "/studio");
    await stripHas(studio, onStudio);
    const onAda = await openOn(ada, "/ada");
    await stripHas(ada, onAda);
    assert.ok(!(await has(studio, workspace.id, onAda)), "each tab is on one Mac only");

    // The machine lists both and drives each on its own Mac.
    const list = await waitFor(async () => {
      const listed = text(await tool("list_tabs"));
      return listed.includes(onAda) && listed.includes(onStudio) ? listed : null;
    }, { message: "both Macs' tabs are listed" });
    assert.match(list, /^Crew's browser on the user's Macs/);
    assert.match(text(await tool("browser_snapshot", { tab: onAda })), /heading "\/ada"/);
    assert.match(text(await tool("browser_snapshot", { tab: onStudio })), /heading "\/studio"/);

    // Ada's Mac goes to sleep without closing its socket: its tab fails within seconds, not the whole budget,
    // and the other Mac's tab keeps working meanwhile.
    stopped = ada.app.process().pid ?? null;
    assert.ok(stopped);
    process.kill(stopped, "SIGSTOP");
    const started = Date.now();
    await assert.rejects(tool("browser_snapshot", { tab: onAda }), /did not answer \(asleep or offline\?\)/);
    const took = Date.now() - started;
    assert.ok(took < 15_000, `failed in ${took} ms`);
    assert.match(text(await tool("browser_snapshot", { tab: onStudio })), /heading "\/studio"/);
    process.kill(stopped, "SIGCONT");
    stopped = null;
    await waitFor(() => tool("browser_snapshot", { tab: onAda }).catch(() => null), { message: "Ada's Mac answers once awake", timeout: 20_000 });

    // Studio closes: its tab says where it went; Ada's still drives.
    await studio.close();
    await waitFor(async () => {
      try {
        await tool("browser_snapshot", { tab: onStudio });
        return false;
      } catch (error) {
        return /which is no longer connected/.test(String(error));
      }
    }, { message: "Studio's tab says its Mac went away" });
    assert.match(text(await tool("browser_snapshot", { tab: onAda })), /heading "\/ada"/);
    const after = text(await tool("list_tabs"));
    assert.ok(after.includes(onAda) && !after.includes(onStudio), after);
  } finally {
    if (stopped) process.kill(stopped, "SIGCONT");
    await remote?.stop();
    await ada.close();
    await studio.close().catch(() => {});
    server.closeAllConnections();
    server.close();
  }
});
