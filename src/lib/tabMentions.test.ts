import { describe, expect, it } from "vitest";
import { linkMentions } from "./agentMentions";
import { splitCrewLinks } from "./crewRefs";
import { isTabRef, mentionedTabs, rememberTabs, searchTabs, tabMentions } from "./tabMentions";
import type { Session, Tab } from "./types";

const page = (id: string, title: string, url: string, extra: Partial<Extract<Tab, { kind: "browser" }>> = {}): Tab => ({
  id,
  kind: "browser",
  title,
  url,
  ...extra,
});

describe("tabMentions", () => {
  it("lists the user's pages only, by title, falling back to the site", () => {
    const tabs: Tab[] = [
      page("browser:a", "Checkout", "https://shop.test/checkout"),
      page("browser:b", "", "https://www.example.com/x"),
      page("browser:c", "", ""),
      page("browser:d", "Private", "https://p.test", { incognito: true }),
      page("browser:file:/r/a.html", "a.html", "", { file: { path: "/r/a.html", relative: "a.html" } }),
      { id: "session:s", kind: "session", sessionId: "s" },
    ];
    expect(tabMentions(tabs).map((tab) => tab.name)).toEqual(["Checkout", "example.com", "New tab"]);
  });

  it("cuts a long title and numbers a title another page has already", () => {
    const long = "A".repeat(80);
    const tabs = [
      page("browser:1", long, "https://a.test"),
      page("browser:2", "Docs", "https://one.test"),
      page("browser:3", "Docs", "https://two.test"),
      page("browser:4", "Docs", "https://two.test"),
    ];
    const names = tabMentions(tabs).map((tab) => tab.name);
    expect(names[0]).toHaveLength(40);
    expect(names[0]!.endsWith("…")).toBe(true);
    expect(names.slice(1)).toEqual(["Docs", "Docs (2)", "Docs (3)"]);
  });
});

describe("naming a tab in a message", () => {
  const tabs = tabMentions([page("browser:a", "Stripe Docs", "https://stripe.com/docs"), page("browser:b", "Lead", "https://lead.test")]);
  const lead = { id: "b-1", name: "Lead", kind: "bot", provider: "claude" } as Session;

  it("links a named tab to its id, which the chip and the agent read back", () => {
    const text = "Mira @Stripe Docs y dime";
    const sent = linkMentions(text, [], [], mentionedTabs(text, tabs));
    expect(sent).toBe("Mira [@Stripe Docs](crew:browser:a) y dime");
    const ref = splitCrewLinks(sent).find((piece) => piece.kind === "ref");
    expect(ref).toMatchObject({ id: "browser:a", name: "Stripe Docs" });
    expect(isTabRef("browser:a")).toBe(true);
    expect(isTabRef("agent:a")).toBe(false);
    expect(isTabRef("browser:file:/x")).toBe(false);
  });

  it("leaves a name an agent has too to the agent", () => {
    expect(mentionedTabs("@Lead go", tabs, [lead])).toEqual([]);
  });

  it("offers each tab once, under its current name", () => {
    const before = tabMentions([page("browser:a", "Old title", "https://a.test")]);
    const now = tabMentions([page("browser:a", "New title", "https://a.test")]);
    const known = rememberTabs(now, before);
    expect(known.map((tab) => tab.name)).toEqual(["New title", "Old title"]);
    expect(searchTabs("", known, 8).map((tab) => tab.name)).toEqual(["New title"]);
    // The name it was picked under still links to it.
    expect(mentionedTabs("@Old title", known).map((tab) => tab.id)).toEqual(["browser:a"]);
  });

  it("forgets the names of a closed tab and keeps the list when nothing changed", () => {
    const known = rememberTabs(tabMentions([page("browser:a", "A", "https://a.test")]), []);
    expect(rememberTabs(tabMentions([page("browser:a", "A", "https://a.test")]), known)).toBe(known);
    expect(rememberTabs([], known)).toEqual([]);
  });
});
