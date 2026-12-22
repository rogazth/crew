// A banner's click opens the session it is about, with the window up and with
// it closed: the window made for the click asks for where it leads once it
// listens.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { clickBanner, keepBanner, launchCrew, sessionTab, workspaceMark, type Crew } from "./harness.ts";

/** A session in the second workspace, which is not on screen: opening it switches workspaces too. */
async function elsewhere(crew: Crew): Promise<Session> {
  const [, other] = crew.workspaces;
  assert.ok(other);
  return crew.request<Session>("session_create", {
    workspaceId: other.id,
    kind: "terminal",
    name: "New session",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "full",
    worktree: null,
  });
}

const onScreen = (crew: Crew, session: Session) =>
  sessionTab(crew, session).and(crew.window.locator('[aria-selected="true"]')).waitFor();

test("a banner clicked opens its session", async (t) => {
  const crew = await launchCrew({ repos: ["app", "other"] });
  t.after(() => crew.close());
  const session = await elsewhere(crew);

  await keepBanner(crew, session);
  await clickBanner(crew);

  await onScreen(crew, session);
});

test("a banner clicked with the window closed opens its session in the window it makes", async (t) => {
  const crew = await launchCrew({ repos: ["app", "other"] });
  t.after(() => crew.close());
  const session = await elsewhere(crew);

  await keepBanner(crew, session);
  await crew.window.close();
  const opened = crew.app.waitForEvent("window", (page: Page) => page.url().startsWith("file:"));
  await clickBanner(crew);
  crew.window = await opened;

  await onScreen(crew, session);
});

test("a banner clicked while the window starts opens its session, whatever it was left on", async (t) => {
  const crew = await launchCrew({ repos: ["app", "other"] });
  t.after(() => crew.close());
  const { window: page } = crew;
  const session = await elsewhere(crew);
  await keepBanner(crew, session);

  // The answer that says which workspace it was left on is held.
  await page.addInitScript(() => {
    const asked = new Set<string>();
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      const id = typeof data === "string" && data.includes('"active_workspace_get"') ? /"id":(\d+)/.exec(data)?.[1] : undefined;
      if (id) asked.add(id);
      send.call(this, data);
    };
    const handler = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage")!;
    Object.defineProperty(WebSocket.prototype, "onmessage", {
      ...handler,
      set(this: WebSocket, listener: (event: MessageEvent) => void) {
        handler.set!.call(this, (event: MessageEvent) => {
          const id = typeof event.data === "string" ? /"id":(\d+)/.exec(event.data)?.[1] : undefined;
          if (id && asked.delete(id)) Object.assign(globalThis, { release: () => listener.call(this, event) });
          else listener.call(this, event);
        });
      },
    });
  });
  await page.reload();
  await page.waitForFunction(() => "release" in globalThis);
  await clickBanner(crew);
  // Meanwhile the list changes, which the window hears and reads again.
  await crew.request("workspace_rename", { id: crew.workspaces[0]?.id, name: "first" });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await page.evaluate(() => (globalThis as unknown as { release: () => void }).release());

  await onScreen(crew, session);
  await workspaceMark(crew, "first").waitFor();
});
