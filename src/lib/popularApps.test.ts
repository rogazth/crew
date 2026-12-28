import { expect, it } from "vitest";
import { appsFor, popularApps } from "./popularApps";
import type { BuiltinConnector } from "./protocol";

const google = (id: string, name: string, unavailable: string | null = null) => ({ id, name, description: "", server: "", iconUrl: null, family: "google", unavailable, tools: [] }) as BuiltinConnector;
const REST = ["Atlassian", "Supabase", "Stripe", "Airtable", "monday.com", "Webflow", "Hugging Face"];
const names = (builtins: BuiltinConnector[]) => popularApps(builtins).map(({ name }) => name);

it("offers what can be connected, the best known first", () => {
  expect(names([google("google.gmail", "Gmail"), google("google.drive", "Google Drive"), google("google.docs", "Google Docs")])).toEqual(["Gmail", "Notion", "Linear", "Google Drive", ...REST]);
  expect(names([google("google.gmail", "Gmail", "It is not set up")])).toEqual(["Notion", "Linear", ...REST]);
  expect(popularApps([])[0]!.key).toBe("registry:com.notion/mcp");
});

it("shows a chat three by chance, always the same, among the six it offers", () => {
  const apps = popularApps([google("google.gmail", "Gmail"), google("google.drive", "Google Drive")]);
  const chats = Array.from({ length: 300 }, (_, at) => `chat ${at}`);
  const seen = new Map<string, number>();
  for (const chat of chats) {
    const { shown, offered } = appsFor(chat, apps);
    expect(appsFor(chat, apps)).toEqual({ shown, offered });
    expect(shown).toHaveLength(3);
    expect(offered).toHaveLength(6);
    expect(shown.every((app) => offered.includes(app))).toBe(true);
    expect(offered).toEqual(apps.filter((app) => offered.includes(app)));
    for (const { name } of shown) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  // Each has its turn: 300 chats, three each, among eleven.
  expect(seen.size).toBe(11);
  expect(Math.min(...seen.values())).toBeGreaterThan(50);
});
