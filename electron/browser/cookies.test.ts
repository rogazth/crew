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

  it("brings only what the page itself would be sent, into the saved session", async () => {
    const { set, partitions, sessionFor } = jar();
    const result = await importSiteCookies(sessionFor, partitionFor(false), "https://app.example.com/x", [
      base,
      { ...base, host: ".example.com", name: "parent" },
      { ...base, host: "app.example.com", name: "own" },
      // Of a host under it, or beside it: another's.
      { ...base, host: "api.app.example.com", name: "child" },
      { ...base, host: "example.com", name: "beside" },
      { ...base, host: ".evil.com", name: "other" },
      { ...base, host: ".com", name: "tld" },
    ]);
    expect(set.map((c) => c.name).sort()).toEqual(["own", "parent"]);
    expect(result).toEqual({ imported: 2, failed: 5, kept: false });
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
    expect(result).toEqual({ imported: 1, failed: 2, kept: false });
  });

  it("brings none where the person has any of that site, whatever its name, its path or its host there", async () => {
    const theirs = [
      { domain: ".github.com", hostOnly: false, name: "user_session", path: "/", value: "theirs" },
      { domain: "github.com", hostOnly: true, name: "tz", path: "/", value: "theirs" },
      { domain: "accounts.github.com", hostOnly: true, name: "sid", path: "/", value: "theirs" },
    ];
    const brought = [base, { ...base, path: "/settings" }, { ...base, name: "other" }];
    for (const mine of theirs)
      for (const url of ["https://github.com/", "https://gist.github.com/"]) {
        const { set, sessionFor } = jar(new Set(), [mine]);
        expect(await importSiteCookies(sessionFor, partitionFor(false), url, brought)).toEqual({ imported: 0, failed: 0, kept: true });
        expect(set).toEqual([]);
      }
  });

  it("brings them where the person has none, and none from a page of a whole ending", async () => {
    const { set, sessionFor } = jar(new Set(), [{ domain: ".other.com", hostOnly: false, name: "user_session", path: "/", value: "x" }]);
    expect((await importSiteCookies(sessionFor, partitionFor(false), "https://github.com/", [base, { ...base, name: "tz" }])).kept).toBe(false);
    expect(set.map((c) => c.name).sort()).toEqual(["tz", "user_session"]);
    set.length = 0;
    for (const url of ["http://com/", "http://com./", "http://intranet/"]) await importSiteCookies(sessionFor, partitionFor(false), url, [{ ...base, host: ".bank.com" }, { ...base, host: "bank.com" }, { ...base, host: ".com" }, { ...base, host: "intranet" }]);
    expect(set).toEqual([]);
  });

  it("knows which hosts belong to a site", () => {
    expect(cookieForSite(".example.com", "https://www.example.com/")).toBe(true);
    expect(cookieForSite("localhost", "http://localhost:3000/")).toBe(true);
    expect(cookieForSite("127.0.0.1", "http://127.0.0.1:3000/")).toBe(true);
    expect(cookieForSite(".0.0.1", "http://127.0.0.1:3000/")).toBe(false);
    expect(cookieForSite(".example.com.evil.io", "https://example.com/")).toBe(false);
    expect(cookieForSite(".example.com", "not a url")).toBe(false);
  });
});
