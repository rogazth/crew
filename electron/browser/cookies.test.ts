import type { Session } from "electron";
import { describe, expect, it } from "vitest";
import { isIncognitoPartition, partitionFor } from "../../src/lib/browser/bridge";
import { cookieDetails, cookieForSite, importSiteCookies } from "./cookies";

const base = {
  host: ".github.com",
  name: "user_session",
  value: "abc",
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  expires: 1_900_000_000,
};

describe("cookieDetails", () => {
  it("keeps a domain cookie's domain and expiry", () => {
    expect(cookieDetails(base)).toEqual({
      url: "https://github.com/",
      name: "user_session",
      value: "abc",
      domain: ".github.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: 1_900_000_000,
    });
  });

  it("leaves the domain off a host-only cookie and the expiry off a session one", () => {
    const details = cookieDetails({ ...base, host: "app.example.com", secure: false, expires: undefined, path: "/a" });
    expect(details).toMatchObject({ url: "http://app.example.com/a", path: "/a" });
    expect(details).not.toHaveProperty("domain");
    expect(details).not.toHaveProperty("expirationDate");
  });

  it("takes a session cookie's null expiry, as the daemon writes it, for none", () => {
    const details = cookieDetails({ ...base, expires: null });
    expect(details).not.toBeNull();
    expect(details).not.toHaveProperty("expirationDate");
  });

  it("writes a __Host- cookie without a domain at path /", () => {
    const details = cookieDetails({ ...base, name: "__Host-id", path: "/x" });
    expect(details).toMatchObject({ url: "https://github.com/", path: "/" });
    expect(details).not.toHaveProperty("domain");
  });

  it("refuses malformed entries", () => {
    expect(cookieDetails(null)).toBeNull();
    expect(cookieDetails({ ...base, host: "evil.com/path" })).toBeNull();
    expect(cookieDetails({ ...base, sameSite: "none" })).toBeNull();
    expect(cookieDetails({ ...base, secure: "yes" })).toBeNull();
    expect(cookieDetails({ ...base, expires: Number.NaN })).toBeNull();
  });
});

describe("importSiteCookies", () => {
  type Held = { domain: string; hostOnly: boolean; name: string; path: string; value: string };
  function jar(failing = new Set<string>(), mine: Held[] = []) {
    const set: { name: string; domain?: string; path?: string; value?: string }[] = [];
    const partitions: string[] = [];
    const session = {
      cookies: {
        get: async ({ domain }: { domain: string }) =>
          mine.filter((c) => c.domain.replace(/^\./, "") === domain || c.domain.replace(/^\./, "").endsWith(`.${domain}`)),
        set: async (details: { name: string }) => {
          if (failing.has(details.name)) throw new Error("refused");
          set.push(details);
        },
        flushStore: async () => {},
      },
    } as unknown as Session;
    return { set, partitions, sessionFor: (partition: string) => (partitions.push(partition), session) };
  }

  it("brings only the site's own cookies, into the saved session", async () => {
    const { set, partitions, sessionFor } = jar();
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://app.example.com/x", [
      base,
      { ...base, host: ".example.com", name: "parent" },
      { ...base, host: "app.example.com", name: "own" },
      { ...base, host: "api.app.example.com", name: "child" },
      { ...base, host: ".evil.com", name: "other" },
      { ...base, host: ".com", name: "tld" },
    ]);
    expect(set.map((c) => c.name).sort()).toEqual(["child", "own", "parent"]);
    expect(result).toEqual({ imported: 3, failed: 3, skipped: 0 });
    expect(partitions.every((p) => !isIncognitoPartition(p))).toBe(true);
  });

  it("goes on past a cookie the jar refuses, and one that is malformed", async () => {
    const { set, sessionFor } = jar(new Set(["bad"]));
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://example.com/", [
      { ...base, host: ".example.com", name: "bad" },
      { ...base, host: ".example.com", name: "good" },
      { ...base, host: ".example.com", name: "broken", sameSite: "sometimes" },
    ]);
    expect(set.map((c) => c.name)).toEqual(["good"]);
    expect(result).toEqual({ imported: 1, failed: 2, skipped: 0 });
  });

  it("leaves a person already signed in to the site as they were", async () => {
    const mine = [
      { domain: ".github.com", hostOnly: false, name: "user_session", path: "/", value: "theirs" },
      { domain: "github.com", hostOnly: true, name: "logged_in", path: "/", value: "yes" },
    ];
    const { set, sessionFor } = jar(new Set(), mine);
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://github.com/", [
      { ...base, value: "attacker" },
      { ...base, host: "github.com", name: "logged_in", value: "yes" },
    ]);
    expect(set).toEqual([]);
    expect(result).toEqual({ imported: 0, failed: 0, skipped: 2 });
  });

  it("brings everything for a site the person has no cookies for", async () => {
    const { set, sessionFor } = jar(new Set(), [{ domain: ".other.com", hostOnly: false, name: "user_session", path: "/", value: "x" }]);
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://github.com/", [base, { ...base, name: "tz" }]);
    expect(set.map((c) => c.name).sort()).toEqual(["tz", "user_session"]);
    expect(result.skipped).toBe(0);
  });

  it("keeps theirs and adds only what they lack, telling a host-only cookie and another path apart", async () => {
    const mine = [{ domain: ".github.com", hostOnly: false, name: "user_session", path: "/", value: "theirs" }];
    const { set, sessionFor } = jar(new Set(), mine);
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://github.com/", [
      base,
      // The same name, host-only: another cookie to Chromium.
      { ...base, host: "github.com", value: "agent-host-only" },
      // The same name, another path: another cookie too.
      { ...base, path: "/settings", value: "agent-path" },
      { ...base, name: "tz", value: "utc" },
    ]);
    expect(set.map((c) => `${c.name}:${c.value}`).sort()).toEqual(["tz:utc", "user_session:agent-host-only", "user_session:agent-path"]);
    expect(result).toEqual({ imported: 3, failed: 0, skipped: 1 });
  });

  it("knows which hosts belong to a site", () => {
    expect(cookieForSite(".example.com", "https://www.example.com/")).toBe(true);
    expect(cookieForSite("localhost", "http://localhost:3000/")).toBe(true);
    expect(cookieForSite(".example.com.evil.io", "https://example.com/")).toBe(false);
    expect(cookieForSite(".example.com", "not a url")).toBe(false);
  });
});
