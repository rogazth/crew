import { afterEach, beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ kept: new Map<string, string>(), access: null as string | null, host: true, lets: true, starts: 0, said: [] as string[] }));

vi.mock("../lib/host", () => ({ browserHost: () => (app.host ? { unready: () => app.said.push("off") } : null) }));
vi.mock("../lib/client/registry", () => ({ LOCAL: "local", EnvDown: class extends Error {}, onConnected: () => {} }));
vi.mock("../lib/client", () => ({
  client: {
    on: () => {},
    request: async (method: string, { value }: { value?: string }) => {
      const row = (value: string | null, revision: number) => ({ key: "browser.user_access", value, scope: "global", revision, origin: "" });
      if (method === "settings_list") return [row(app.access, 1)];
      app.said.push(`keeps ${value}`);
      return row(value!, 2);
    },
  },
}));
vi.mock("./browserAgents", () => ({
  startBrowserAgents: async () => {
    app.starts++;
    app.said.push("on");
    return app.lets;
  },
  stopBrowserAgents: () => app.said.push("off"),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (key: string) => app.kept.get(key) ?? null, setItem: (key: string, value: string) => app.kept.set(key, value) });
  app.kept.clear();
  Object.assign(app, { access: null, host: true, lets: true, starts: 0, said: [] });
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
  expect(app.said).toEqual(["off"]);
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
it("tells main at once as it is turned off and on, and the window stays", async () => {
  await starts();
  const { letAgentsBrowse } = await import("./browserForAgents");
  await letAgentsBrowse(false);
  expect(app.said).toEqual(["on", "off", "keeps never"]);
  expect(app.kept.get("crew:browserForAgents")).toBe("off");
  await letAgentsBrowse(true);
  expect(app.said.slice(3)).toEqual(["on", "keeps ask"]);
});
it("stays off where main did not see the person press", async () => {
  app.lets = false;
  await starts();
  expect(app.said).toEqual(["on", "off"]);
  expect(app.kept.get("crew:browserForAgents")).toBe("off");
});
