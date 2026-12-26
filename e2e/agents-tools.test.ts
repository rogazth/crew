// Every tool an agent is handed, end to end through the real app: the browser
// tools over crewd's relay to Electron main and a tab's guest, and the process
// tools over the supervised PTYs. Three callers, as the bridge tells them
// apart: the user (the `crew` CLI with daemon.json), and a session (its own
// token, with autonomy full and with auto). The user's browser takes calls of
// sessions alone, that the user let in.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { BrowserLeases } from "../src/lib/protocol.ts";
import { agentAtWork, allowAll } from "./agents.ts";
import { launchBrowser } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");
const execFileAsync = promisify(execFile);

type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const ORDER = `<!doctype html><title>Order</title>
<h1>Order</h1>
<label>Email <input id="email" value="old@example.com"></label>
<label>Size <select id="size"><option>S</option><option>L</option></select></label>
<button onclick="document.title = 'Sent ' + email.value + ' ' + size.value">Send</button>
<form onsubmit="event.preventDefault(); document.title = 'Searched ' + q.value">
  <input id="q" aria-label="Query">
</form>
<button id="hover" onmouseover="this.textContent = 'Hovered'">Hover me</button>
<button onclick="console.log('crew-console-marker'); console.error('crew-error-marker'); fetch('/api/ping')">Log</button>
<a href="/next">Next</a>
<script>setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'late arrival' })), 1500)</script>`;

const NEXT = `<!doctype html><title>Next</title><h1>Next page</h1>`;

async function pages(t: TestContext): Promise<string> {
  const server: Server = createServer((request, response) => {
    if (request.url === "/api/ping") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"pong":true}');
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(request.url === "/next" ? NEXT : ORDER);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const text = (blocks: Block[]) => blocks.map((block) => (block.type === "text" ? block.text : "")).join("\n");

function uidOf(snapshot: string, pattern: RegExp): string {
  const found = pattern.exec(snapshot)?.[1];
  assert.ok(found, `${pattern} in:\n${snapshot}`);
  return found;
}

/** `crew` as the user outside any session: daemon.json from the sandbox's data dir. */
function crewCli(crew: Crew, cwd: string) {
  const { CREW_SOCKET: _socket, CREW_TOKEN: _token, ...env } = process.env;
  return async (...args: string[]) => {
    const { stdout } = await execFileAsync(CREW, args, {
      cwd,
      env: { ...env, HOME: crew.home, CREW_DATA_DIR: crew.userData },
      timeout: 90_000,
    });
    return stdout;
  };
}

/** A session the person let in, and its tools: each answers with what it says, or fails with it. */
async function letInto(crew: Crew) {
  await allowAll(crew);
  const agent = await agentAtWork(crew, { name: "Driver", kind: "terminal", shown: false });
  const tool = async (name: string, args: object = {}): Promise<Block[]> => {
    const { ok, text, pieces } = await agent.tool(name, args);
    if (!ok) throw new Error(text);
    return pieces as Block[];
  };
  return { agent, tool };
}

test("T1: every browser tool, by a session, on a tab behind the one on screen", async (t) => {
  const base = await pages(t);
  const crew = await launchBrowser();
  t.after(() => crew.close());
  const { agent, tool } = await letInto(crew);

  const opened = await waitFor(() => tool("open_tab", { url: `${base}/order`, browser: "user" }).catch(() => null), {
    timeout: 30_000,
    interval: 250,
    message: "open_tab reaches the browser host",
  });
  const tab = /Opened (browser:\S+)/.exec(text(opened))?.[1];
  assert.ok(tab, text(opened));

  const listed = text(await tool("list_tabs"));
  assert.ok(listed.includes(tab) && listed.includes("/order"), listed);

  await tool("browser_wait_for", { text: "late arrival", timeout_s: 10 });

  let snapshot = text(await tool("browser_snapshot"));
  assert.match(snapshot, /heading "Order" level=1/);
  await tool("browser_act", { action: "fill", uid: uidOf(snapshot, /uid=(\S+) textbox "Email"/), value: "ada@example.com" });
  await tool("browser_act", { action: "fill", uid: uidOf(snapshot, /uid=(\S+) combobox "Size"/), value: "L" });
  await tool("browser_act", { action: "click", uid: uidOf(snapshot, /uid=(\S+) button "Send"/) });
  assert.equal(text(await tool("browser_evaluate", { expression: "document.title" })), '"Sent ada@example.com L"');

  await tool("browser_act", { action: "hover", uid: uidOf(snapshot, /uid=(\S+) button "Hover me"/) });
  assert.equal(text(await tool("browser_evaluate", { expression: "document.getElementById('hover').textContent" })), '"Hovered"');

  await tool("browser_act", { action: "click", uid: uidOf(snapshot, /uid=(\S+) textbox "Query"/) });
  await tool("browser_act", { action: "type", text: "crew rocks" });
  await tool("browser_act", { action: "press", key: "Enter" });
  assert.equal(text(await tool("browser_evaluate", { expression: "document.title" })), '"Searched crew rocks"');

  await tool("browser_act", { action: "click", uid: uidOf(snapshot, /uid=(\S+) button "Log"/) });
  await waitFor(async () => text(await tool("browser_activity", { kind: "console" })).includes("crew-error-marker"), {
    message: "the console has the page's messages",
  });
  const consoleText = text(await tool("browser_activity", { kind: "console" }));
  assert.ok(consoleText.includes("crew-console-marker"), consoleText);
  await waitFor(async () => /\/api\/ping/.test(text(await tool("browser_activity", { kind: "network" }))), {
    message: "the network log has the fetch",
  });
  assert.match(text(await tool("browser_activity", { kind: "network" })), /GET.*200.*\/api\/ping|\/api\/ping.*200/);

  const path = async () => text(await tool("browser_evaluate", { expression: "location.pathname" }));
  await tool("browser_navigate", { url: `${base}/next` });
  snapshot = text(await tool("browser_snapshot"));
  assert.match(snapshot, /heading "Next page" level=1/);
  await tool("browser_navigate", { action: "back" });
  await waitFor(async () => (await path()) === '"/order"', { message: "back goes to /order" });
  await tool("browser_navigate", { action: "forward" });
  await waitFor(async () => (await path()) === '"/next"', { message: "forward goes to /next" });
  await tool("browser_navigate", { action: "reload" });
  assert.equal(await path(), '"/next"');

  for (const full_page of [false, true]) {
    const [shot] = await tool("browser_screenshot", { full_page });
    assert.equal(shot?.type, "image");
    assert.ok(shot.type === "image" && Buffer.from(shot.data, "base64").subarray(1, 4).toString() === "PNG");
  }

  const leases = () => crew.request<BrowserLeases>("browser_leases_list");
  await tool("release_tab", { tab });
  await waitFor(async () => (await leases()).leases.length === 0, { message: "release_tab frees it" });
  // Any browser tool takes the tab it acts on.
  await tool("browser_snapshot", { tab });
  assert.deepEqual((await leases()).leases.map((lease) => [lease.tab, lease.sessionId]), [[tab, agent.session.id]]);

  // Refusals an agent reads and acts on.
  await assert.rejects(tool("open_tab", { url: "file:///etc/passwd" }), /Only http\(s\) pages/);
  await assert.rejects(tool("browser_act", { action: "click", tab, uid: "nope" }), /snapshot/i);
});

test("T2: the crew CLI, as the user, runs a process's whole life and lists the tabs", async (t) => {
  const crew = await launchBrowser();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const crewCmd = crewCli(crew, workspace.path);

  const status = await crewCmd("status");
  assert.match(status, /caller\s+the user/);
  assert.match(status, /daemon\s+running/);

  // Reads a line and echoes it, so send_input has something to answer.
  const script = `echo booting; sleep 0.5; echo ready on 4000; while read line; do echo "got $line"; done`;
  await crewCmd("processes", "add", "echoer", "--", "sh", "-c", `'${script}'`);
  const listed = JSON.parse(await crewCmd("processes", "list", "--json")) as unknown;
  assert.ok(JSON.stringify(listed).includes("echoer"), JSON.stringify(listed));

  await crewCmd("processes", "start", "echoer");
  const waited = await crewCmd("processes", "wait", "echoer", "ready on", "--timeout-s", "20");
  assert.match(waited, /matched|ready on 4000/);

  await crewCmd("processes", "input", "echoer", "hello\r");
  await waitFor(async () => (await crewCmd("processes", "logs", "echoer")).includes("got hello"), { message: "send_input reaches it" });

  const grep = await crewCmd("processes", "logs", "echoer", "--grep", "ready|got");
  assert.match(grep, /ready on 4000/);
  assert.match(grep, /got hello/);
  const read = JSON.parse(await crewCmd("processes", "logs", "echoer", "-n", "10", "--json")) as unknown;
  assert.ok(JSON.stringify(read).includes("booting"), JSON.stringify(read));

  await crewCmd("processes", "pause", "echoer");
  assert.match(await crewCmd("processes", "list"), /paused/);
  await crewCmd("processes", "resume", "echoer");
  assert.match(await crewCmd("processes", "list"), /running/);
  await crewCmd("processes", "restart", "echoer");
  await crewCmd("processes", "wait", "echoer", "ready on", "--timeout-s", "20");
  await crewCmd("processes", "edit", "echoer", "--auto-restart", "true");
  await crewCmd("processes", "stop", "echoer");
  assert.match(await crewCmd("processes", "list"), /stopped|exited/);
  await crewCmd("processes", "rm", "echoer");
  assert.ok(!(await crewCmd("processes", "list")).includes("echoer"));

  // The browser from a shell: the tabs the workspace has.
  assert.match(await crewCmd("tabs", "list"), /./);
});

// The page and a cross-origin iframe in it see plain Chromium, without the
// app's token or Electron's, which sites take for an old browser. The iframe
// is the one a session's agent would miss, and Cloudflare's Turnstile fails a
// browser whose frames disagree. The agent still reads the console without the
// debugger's Runtime domain, which pages can detect.
test("a page and its cross-origin iframe see plain Chromium, and the console still reaches the agent", async (t) => {
  const frame = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><script>
      parent.postMessage({
        brands: navigator.userAgentData.brands.map((b) => b.brand),
        agent: navigator.userAgent,
      }, "*");
      setTimeout(() => console.log("frame-log"), 300);
    </script>`);
  });
  await new Promise<void>((resolve) => frame.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => frame.close(() => resolve())));
  // localhost against 127.0.0.1: another site, so the frame runs in its own process.
  const frameUrl = `http://localhost:${(frame.address() as AddressInfo).port}/frame`;
  const page = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>Host</title>
      <script>addEventListener("message", (e) => { window.fromFrame = e.data; });</script>
      <iframe src="${frameUrl}"></iframe>`);
  });
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => page.close(() => resolve())));
  const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`;

  const crew = await launchBrowser();
  t.after(() => crew.close());
  const { tool } = await letInto(crew);
  const text = (blocks: Block[]) => blocks.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  await waitFor(() => tool("open_tab", { url, browser: "user" }).catch(() => null), {
    timeout: 30_000,
    interval: 250,
    message: "open_tab reaches the browser host",
  });

  const top = JSON.parse(
    text(
      await tool("browser_evaluate", {
        expression: "({ brands: navigator.userAgentData.brands.map((b) => b.brand), agent: navigator.userAgent })",
      }),
    ),
  );
  assert.ok(!top.brands.includes("Google Chrome"), JSON.stringify(top));
  assert.ok(top.brands.includes("Chromium"), JSON.stringify(top));
  assert.doesNotMatch(top.agent, /Electron\/|crew\//i);
  assert.match(top.agent, /Chrome\/\d+\.0\.0\.0/);

  const inFrame = await waitFor(
    async () => {
      const value = text(await tool("browser_evaluate", { expression: "window.fromFrame ?? null" }));
      return value === "null" ? null : JSON.parse(value);
    },
    { timeout: 15_000, message: "the iframe reports what it sees" },
  );
  assert.ok(!inFrame.brands.includes("Google Chrome"), JSON.stringify(inFrame));
  assert.ok(inFrame.brands.includes("Chromium"), JSON.stringify(inFrame));
  assert.doesNotMatch(inFrame.agent, /Electron\/|crew\//i);
  assert.match(inFrame.agent, /Chrome\/\d+\.0\.0\.0/);

  await tool("browser_evaluate", {
    expression: "console.log('top-log'); console.warn('top-warn'); setTimeout(() => { throw new Error('top-uncaught'); }, 0); 1",
  });
  const log = await waitFor(
    async () => {
      const lines = text(await tool("browser_activity", { kind: "console" }));
      return ["top-log", "top-warn", "top-uncaught", "frame-log"].every((word) => lines.includes(word)) ? lines : null;
    },
    { timeout: 15_000, message: "console lines, an uncaught error and the iframe's log reach the agent" },
  );
  assert.match(log, /top-uncaught/);
});

test("T3: a session drives the browser and processes with its own token, gated by its autonomy", async (t) => {
  const base = await pages(t);
  const crew = await launchBrowser();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const full = await agentAtWork(crew, { name: "Full", kind: "terminal", shown: false });
  const says = async (...args: string[]) => {
    const { ok, text } = await full.crew(...args);
    assert.ok(ok, text);
    return text;
  };
  assert.match(await says("status"), /Full/);
  // Its own browser, the default: no Allow to wait for, and a turn's end does not let go of the tab.
  const tab = /Opened (agent:\S+)/.exec(await says("tabs", "open", `${base}/order`))?.[1];
  assert.ok(tab);
  assert.match(await says("tabs", "snapshot"), /heading "Order" level=1/);
  assert.equal((await says("tabs", "eval", "1+1")).trim(), "2");
  await says("processes", "add", "ticker", "--", "sh", "-c", "'while true; do echo tick; sleep 1; done'");
  await says("processes", "start", "ticker");
  await says("processes", "wait", "ticker", "tick", "--timeout-s", "20");
  await says("processes", "input", "ticker", "x");
  await says("processes", "stop", "ticker");
  await says("--data-dir", "/nowhere", "processes", "list");
  assert.equal((await full.crew("daemon", "status")).ok, false, "the daemon is the user's to ask for");
  const leases = await crew.request<BrowserLeases>("browser_leases_list");
  assert.deepEqual(leases.leases.map((lease) => [lease.tab, lease.sessionId ?? null]), [[tab, full.session.id]]);
  // Its tab is its own: the user's call waits for the lease, it is not taken.
  await assert.rejects(crew.request("browser_tool", { workspaceId: workspace.id, tool: "browser_snapshot", args: { tab } }), /in use by/);
  await full.end();

  const auto = await agentAtWork(crew, { name: "Auto", kind: "terminal", autonomy: "auto", shown: false });
  const refused = async (...args: string[]) => {
    const { ok, text } = await auto.crew(...args);
    assert.equal(ok, false, text);
    return text;
  };
  assert.ok((await auto.crew("tabs", "open", `${base}/order`)).ok);
  assert.match(await refused("tabs", "eval", "1+1"), /autonomy/);
  assert.ok((await auto.crew("tabs", "snapshot")).ok);
  assert.match(await refused("processes", "input", "ticker", "x"), /autonomy/);
  // Below full autonomy an agent runs the workspace's services but cannot define what runs: a new one would run as the user's.
  assert.match(await refused("processes", "add", "written", "--", "echo", "hi"), /full autonomy/);
  assert.ok((await auto.crew("processes", "start", "ticker")).ok);
  await auto.end();
});

test("T4: crew mcp speaks MCP on stdio and lists every tool, the browser's included", async (t) => {
  const crew = await launchBrowser();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const { CREW_SOCKET: _socket, CREW_TOKEN: _token, ...env } = process.env;
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ];
  const child = execFile(CREW, ["mcp"], { cwd: workspace.path, env: { ...env, HOME: crew.home, CREW_DATA_DIR: crew.userData } });
  let stdout = "";
  child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stdin?.write(requests.map((request) => JSON.stringify(request)).join("\n") + "\n");
  await waitFor(() => stdout.split("\n").filter(Boolean).length >= 2, { timeout: 15_000, message: "two answers" });
  child.stdin?.end();
  const [init, listed] = stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { result?: unknown });
  assert.ok(JSON.stringify(init?.result).includes("instructions"), stdout);
  // Every tool is listed directly, with its schema; there is no gateway.
  const tools = (listed?.result as { tools: { name: string; inputSchema?: unknown }[] }).tools;
  const names = tools.map((tool) => tool.name);
  for (const name of ["browser_snapshot", "list_processes", "list_peers", "send_message", "start_session"]) {
    assert.ok(names.includes(name), `${name}: ${stdout}`);
  }
  assert.ok(!names.includes("find_tool") && !names.includes("call_tool"), stdout);
  assert.ok(tools.every((tool) => tool.inputSchema), stdout);
});
