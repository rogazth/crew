// A banner's click opens the session it is about, with the window up and with
// it closed: the window made for the click asks for where it leads once it
// listens.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { clickBanner, keepBanner, launchCrew, sessionTab, type Crew } from "./harness.ts";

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
