// An agent browses in its own browser, in the daemon, where nobody sees it.
// The session shows how many pages it has open on the line under its prompt;
// the sheet there lists them, shows the one picked as it is now (view only),
// closes one or all, and hands one to the person's own browser, signed in as
// the agent was, in front, since the person asked for it.
//
// The agent is a terminal session running the `crew` CLI with its own token,
// as in agent-tools.test.ts (T3). The first page in an agent's own browser
// may wait for Chrome to download; the waits below allow for it.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AgentBrowserTabs, BrowserLeases } from "../src/lib/protocol.ts";
import { launchCrew, newSession, sendInChat, stripTabIds, waitFor, type Crew } from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");
/** Chrome may be downloaded for the agents' browser on first use. */
const OWN_BROWSER_MS = 5 * 60_000;

let crew: Crew;
let origin = "";
let server: ReturnType<typeof createServer>;
/** The cookie each request for /signed-in came with, in order. */
const signedIn: string[] = [];

before(async () => {
  server = createServer((request, response) => {
    const at = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (at === "/favicon.ico") return void response.writeHead(404).end();
    if (at === "/login") {
      response.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=agent; Path=/; HttpOnly" });
      return void response.end("<!doctype html><title>Logged in</title><h1>Logged in</h1>");
    }
    if (at === "/my-login") {
      response.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=person; Path=/; HttpOnly" });
      return void response.end("<!doctype html><title>Mine</title><h1>Mine</h1>");
    }
    if (at === "/signed-in") signedIn.push(request.headers.cookie ?? "");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><title>Page ${at}</title><h1>${at}</h1>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

let run = 0;

/** A terminal session with full autonomy; `cli` runs `crew` lines in it and resolves with their output. */
async function agent() {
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
  const cli = async (lines: string[]) => {
    run += 1;
    const script = path.join(cwd, `.crew-view-${run}.sh`);
    const out = path.join(cwd, `.crew-view-${run}.out`);
    await writeFile(script, ["set +e", `exec > '${out}.part' 2>&1`, ...lines, `mv '${out}.part' '${out}'`].join("\n"));
    await sendInChat(crew, `!sh '${script}'`);
    return waitFor(() => readFile(out, "utf8").catch(() => null), { timeout: OWN_BROWSER_MS, message: `script ${run} ends` });
  };
  return { shell, cli };
}

const tabs = async () => (await crew.request<AgentBrowserTabs>("agent_browser_tabs")).tabs;
const leases = async () => (await crew.request<BrowserLeases>("browser_leases_list")).leases;
const segment = () => crew.window.locator("[data-agent-pages]").filter({ visible: true });
const sheet = () => crew.window.locator("[data-agent-pages-sheet]");

test("the session shows its pages, a live view only preview, and closes one or all", async () => {
  const { shell, cli } = await agent();
  assert.equal(await segment().count(), 0, "no pages, no affordance");

  // With the window open, a page in the agent's own browser stays out of the person's strip: the composer counts it.
  const strip = await stripTabIds(crew);
  const first = await cli([`'${CREW}' tabs open '${origin}/one'`]);
  assert.match(first, /your own browser/, first);
  await segment().waitFor();
  assert.match((await segment().getAttribute("aria-label")) ?? "", /^1 page\b(?!s)/);
  assert.deepEqual(await stripTabIds(crew), strip, "the agent's page took no place in the strip");

  const opened = await cli([`'${CREW}' tabs open '${origin}/two'`]);
  assert.match(opened, /your own browser/, opened);
  await waitFor(async () => (await tabs()).filter((tab) => tab.sessionId === shell.id).length === 2, { message: "the daemon lists both pages" });

  await segment().waitFor();
  assert.match((await segment().getAttribute("aria-label")) ?? "", /2 pages/);
  await segment().click();
  await sheet().waitFor();
  await sheet().getByRole("option").filter({ hasText: "Page /one" }).click();
  // A frame arrives, and says it takes no input.
  await sheet().getByRole("img", { name: /What Page \/one shows now/ }).waitFor({ timeout: 30_000 });
  await sheet().getByText("View only", { exact: true }).waitFor();

  await sheet().getByRole("button", { name: "Close", exact: true }).click();
  await waitFor(async () => (await tabs()).filter((tab) => tab.sessionId === shell.id).length === 1, { message: "the page is closed" });
  await sheet().getByRole("option").filter({ hasText: "Page /one" }).waitFor({ state: "detached" });

  await sheet().getByRole("button", { name: "Close all" }).click();
  await waitFor(async () => !(await tabs()).some((tab) => tab.sessionId === shell.id), { message: "every page is closed" });
  await segment().waitFor({ state: "detached" });
});

test("a page handed to the person's browser opens in front, signed in as the agent was", async () => {
  const { shell, cli } = await agent();
  await cli([`'${CREW}' tabs open '${origin}/login'`, `'${CREW}' tabs navigate '${origin}/signed-in'`]);
  await waitFor(async () => (await tabs()).some((tab) => tab.sessionId === shell.id && tab.url.endsWith("/signed-in")), {
    message: "the agent is on the signed-in page",
  });
  assert.match(signedIn.at(-1) ?? "", /sid=agent/, "the agent's own browser holds the sign-in");
  // The agent still holds its page: the person's ask comes first all the same.
  const own = (await tabs()).find((tab) => tab.sessionId === shell.id);
  assert.ok(own);
  assert.ok((await leases()).some((lease) => lease.tab === own.tab && lease.sessionId === shell.id), "the agent holds its page");

  await segment().click();
  await sheet().getByRole("button", { name: "Open in my browser" }).click();

  // The person's browser shows it, in front, and its first request carries the agent's cookie.
  const address = crew.window.getByLabel("Address", { exact: true }).locator("visible=true");
  await waitFor(async () => (await address.inputValue().catch(() => "")) === `${origin}/signed-in`, {
    timeout: 30_000,
    message: "the page is on screen in the person's browser",
  });
  await waitFor(() => signedIn.length >= 2 && /sid=agent/.test(signedIn.at(-1) ?? ""), { message: "the person's tab came signed in" });
  // The agent's tab went with it.
  await waitFor(async () => !(await tabs()).some((tab) => tab.sessionId === shell.id), { message: "the agent's tab is closed" });
});

// Another host for the same server, so this site's cookies are its own and not those the test above handed over.
test("a page handed over where the person is signed in already keeps their sign-in, and says so", async () => {
  const site = origin.replace("127.0.0.1", "localhost");
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  // The person signs in there first, in their own browser.
  await crew.request("browser_tool", { workspaceId: workspace.id, tool: "open_tab", args: { url: `${site}/my-login`, browser: "user" } });
  await crew.request("browser_tool", { workspaceId: workspace.id, tool: "release_tab", args: {} }).catch(() => {});

  const { shell, cli } = await agent();
  await cli([`'${CREW}' tabs open '${site}/login'`, `'${CREW}' tabs navigate '${site}/signed-in'`]);
  await waitFor(async () => (await tabs()).some((tab) => tab.sessionId === shell.id && tab.url.endsWith("/signed-in")), {
    message: "the agent is on the signed-in page",
  });
  await segment().click();
  await sheet().getByRole("button", { name: "Open in my browser" }).click();

  const address = crew.window.getByLabel("Address", { exact: true }).locator("visible=true");
  await waitFor(async () => (await address.inputValue().catch(() => "")) === `${site}/signed-in`, {
    timeout: 30_000,
    message: "the page is on screen in the person's browser",
  });
  await waitFor(() => /sid=person/.test(signedIn.at(-1) ?? ""), { message: "the person's tab came with their own sign-in" });
  await crew.window.getByText("You were already signed in to this site, so the agent's session was not applied.").first().waitFor();
});
