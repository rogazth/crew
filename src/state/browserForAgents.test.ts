import { afterEach, beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ kept: new Map<string, string>(), access: null as string | null, host: true, starts: 0 }));

vi.mock("../lib/host", () => ({ browserHost: () => (app.host ? {} : null) }));
vi.mock("../lib/client/registry", () => ({ LOCAL: "local", EnvDown: class extends Error {}, onConnected: () => {} }));
vi.mock("../lib/client", () => ({
  client: { on: () => {}, request: async () => [{ key: "browser.user_access", value: app.access, scope: "global", revision: 1, origin: "" }] },
}));
vi.mock("./browserAgents", () => ({ startBrowserAgents: () => app.starts++ }));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (key: string) => app.kept.get(key) ?? null });
  app.kept.clear();
  Object.assign(app, { access: null, host: true, starts: 0 });
});
afterEach(() => vi.unstubAllGlobals());

async function starts(): Promise<boolean> {
  (await import("./browserForAgents")).startBrowserForAgents();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return app.starts > 0;
}

it("lets agents use the browser where nobody has said", async () => {
  expect(await starts()).toBe(true);
});
it("keeps an off that was said", async () => {
  app.kept.set("crew:browserForAgents", "off");
  expect(await starts()).toBe(false);
});
it("lets none in with never, whatever this window says", async () => {
  app.access = "never";
  app.kept.set("crew:browserForAgents", "on");
  expect(await starts()).toBe(false);
});
it("does nothing where there are no pages", async () => {
  app.host = false;
  expect(await starts()).toBe(false);
});
