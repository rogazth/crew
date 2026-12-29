// Once the person turns it off, no agent on any machine may use this window's browser: with the switch off (src/state/browserForAgents.ts) neither the window nor main says a
// word of it to any crewd, whatever is open and whichever machines are linked. Every message that leaves is watched.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/lib/protocol.ts";
import { launchBrowser, openPage, serveWeb, stripIs } from "./browser.ts";
import { addRemote, holdsFor, remoteRequest, waitFor, type Crew } from "./harness.ts";

/** What it takes to be a browser for agents, and to be told of what they do in one. Not so what the person's own browsing keeps: its history, its pages' way back. */
const OF_AGENTS = /^(browser_(host|ack|result|access|lease|grant|tab|tool|pages_list)|agent_browser)/;

/** Every method the window and main send any crewd from now on. The window loads again, so that all of its start is heard. */
async function listen(crew: Crew): Promise<string[]> {
  await crew.app.evaluate(() => {
    const said = ((globalThis as { said?: string[] }).said = [] as string[]);
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data: Parameters<typeof send>[0]) {
      if (typeof data === "string") said.push(data);
      return send.call(this, data);
    };
  });
  const said: string[] = [];
  crew.window.on("websocket", (socket) => socket.on("framesent", ({ payload }) => void said.push(String(payload))));
  await crew.reload();
  return said;
}
const methods = (frames: string[]) => frames.flatMap((frame) => /"method":"(\w+)"/.exec(frame)?.[1] ?? []);
const fromMain = (crew: Crew) => crew.app.evaluate(() => (globalThis as { said?: string[] }).said ?? []);

for (const on of [false, true])
  test(on ? "with the switch on every machine is told" : "with the switch off no machine hears of a browser", async () => {
    const web = await serveWeb();
    const crew = await launchBrowser({ browserForAgents: on });
    const remote = await addRemote(crew, "devbox");
    try {
      const there = await remoteRequest<Workspace>(remote, "workspace_create", { name: "web", path: await crew.makeRepo("web") });
      const window = await listen(crew);
      await openPage(crew, `${web.origin}/mine`);
      await stripIs(crew, "[/mine]");
      const open = (ask: Promise<unknown>) => ask.then(() => "opened", (error: Error) => error.message);
      const here = () => open(crew.request("browser_tool", { workspaceId: crew.workspaces[0]!.id, tool: "open_tab", args: { url: `${web.origin}/theirs`, browser: "user" } }));
      const from = () => open(remoteRequest(remote, "browser_tool", { workspaceId: there.id, tool: "open_tab", args: { url: `${web.origin}/far`, browser: "user" } }));
      const all = async () => [...methods(window), ...methods(await fromMain(crew))].filter((method) => OF_AGENTS.test(method));
      if (on) {
        // The same watch hears all of it when it is on.
        await waitFor(async () => (await fromMain(crew)).filter((frame) => frame.includes("browser_host_register")).length >= 2, { timeout: 30_000, message: "both are told there is a browser" });
        // Told, and no more: this one names no session, and no window lets that in.
        assert.match(await here(), /names none/);
        await waitFor(async () => /names none/.test(await from()), { timeout: 30_000, message: "the machine reaches it" });
        assert.ok(!web.asked.includes("/theirs") && !web.asked.includes("/far"));
        const said = new Set(await all());
        for (const method of ["browser_host_register", "browser_host_pages", "browser_ack", "browser_result", "browser_access_list", "agent_browser_tabs"]) assert.ok(said.has(method), method);
        // Off again, both lose it as the window opens.
        await crew.window.evaluate(() => localStorage.setItem("crew:browserForAgents", "off"));
        await crew.reload();
      }
      await waitFor(async () => /Open Crew to use the browser/.test(await here()), { timeout: 10_000, message: "its own crewd has no browser to give" });
      await waitFor(async () => /No Mac with Crew open/.test(await from()), { timeout: 10_000, message: "nor has the machine" });
      if (on) return;
      // Longer than main takes to look for machines again.
      await holdsFor(17_000, async () => (await all()).join() || true, "something was said of a browser");
      assert.ok(methods(window).length > 10, "the window did talk, of the rest");
      assert.deepEqual(await stripNames(crew), ["/mine"]);
    } finally {
      await crew.close();
      await remote.stop();
      await web.close();
    }
  });

const stripNames = (crew: Crew) => crew.window.getByRole("tablist", { name: "Right side tabs" }).getByRole("tab").evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => tab.title));
