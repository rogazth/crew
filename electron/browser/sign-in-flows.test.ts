import { describe, expect, it } from "vitest";
import { caughtState, landsOn, signInRequest } from "./sign-in-flows";

const STATE = "s7Hq2-xYz_0123456789";
const REDIRECT = "http://127.0.0.1:53682/callback";
const flow = { state: STATE, redirectUri: REDIRECT };

describe("signInRequest", () => {
  const good = { state: STATE, authUrl: "https://mcp.notion.com/authorize?client_id=x", redirectUri: REDIRECT };

  it("keeps a well-formed request", () => {
    expect(signInRequest(good)).toEqual(good);
    expect(signInRequest({ ...good, extra: "dropped" })).toEqual(good);
  });

  it("takes http sign-in pages only on loopback", () => {
    expect(signInRequest({ ...good, authUrl: "http://127.0.0.1:9000/authorize" })).not.toBeNull();
    expect(signInRequest({ ...good, authUrl: "http://mcp.notion.com/authorize" })).toBeNull();
    expect(signInRequest({ ...good, authUrl: "javascript:alert(1)" })).toBeNull();
    expect(signInRequest({ ...good, authUrl: "https://user:pw@evil.com/" })).toBeNull();
  });

  it("takes only a loopback http redirect URI with a port and no query", () => {
    expect(signInRequest({ ...good, redirectUri: "http://[::1]:4000/cb" })).not.toBeNull();
    expect(signInRequest({ ...good, redirectUri: "https://127.0.0.1:53682/callback" })).toBeNull();
    expect(signInRequest({ ...good, redirectUri: "http://127.0.0.1/callback" })).toBeNull();
    expect(signInRequest({ ...good, redirectUri: "http://example.com:53682/callback" })).toBeNull();
    expect(signInRequest({ ...good, redirectUri: "http://127.0.0.1.nip.io:53682/callback" })).toBeNull();
    expect(signInRequest({ ...good, redirectUri: `${REDIRECT}?x=1` })).toBeNull();
  });

  it("takes a provider CLI's loopback listener on any port, and its own kind of state", () => {
    expect(signInRequest({ ...good, redirectUri: "http://127.0.0.1:17899/callback" })).not.toBeNull();
    expect(signInRequest({ ...good, redirectUri: "http://127.0.0.1:60694/callback" })).not.toBeNull();
    expect(signInRequest({ ...good, redirectUri: "http://localhost:33418/oauth/callback" })).not.toBeNull();
    expect(signInRequest({ ...good, state: "q1w2E3r4+t5y6/U7i8o9==" })).not.toBeNull();
  });

  it("refuses a short or odd state, and anything that is not an object", () => {
    expect(signInRequest({ ...good, state: "short" })).toBeNull();
    expect(signInRequest({ ...good, state: "has space in it" })).toBeNull();
    expect(signInRequest(null)).toBeNull();
    expect(signInRequest("https://mcp.notion.com")).toBeNull();
  });
});

describe("landsOn", () => {
  it("matches the origin and path whatever the query", () => {
    expect(landsOn(`${REDIRECT}?code=abc&state=${STATE}`, REDIRECT)).toBe(true);
    expect(landsOn(REDIRECT, REDIRECT)).toBe(true);
    expect(landsOn(`${REDIRECT}#frag`, REDIRECT)).toBe(true);
  });

  it("does not match another port, host, path or scheme", () => {
    expect(landsOn("http://127.0.0.1:53683/callback?code=a", REDIRECT)).toBe(false);
    expect(landsOn("http://localhost:53682/callback?code=a", REDIRECT)).toBe(false);
    expect(landsOn("http://127.0.0.1:53682/callbackx?code=a", REDIRECT)).toBe(false);
    expect(landsOn("http://127.0.0.1:53682/callback/more", REDIRECT)).toBe(false);
    expect(landsOn("https://127.0.0.1:53682/callback", REDIRECT)).toBe(false);
    expect(landsOn("not a url", REDIRECT)).toBe(false);
  });
});

describe("caughtState", () => {
  const pending = new Map([[STATE, flow]]);

  it("is the pending flow's state for its own redirect, an error one too", () => {
    expect(caughtState(`${REDIRECT}?code=abc&state=${STATE}`, pending)).toBe(STATE);
    expect(caughtState(`${REDIRECT}?error=access_denied&state=${STATE}`, pending)).toBe(STATE);
  });

  it("is null for another state, none, or another address with the right state", () => {
    expect(caughtState(`${REDIRECT}?code=abc&state=other-state-123`, pending)).toBeNull();
    expect(caughtState(`${REDIRECT}?code=abc`, pending)).toBeNull();
    expect(caughtState(`http://127.0.0.1:53683/callback?code=abc&state=${STATE}`, pending)).toBeNull();
    expect(caughtState(`http://127.0.0.1:53682/other?code=abc&state=${STATE}`, pending)).toBeNull();
    expect(caughtState("", pending)).toBeNull();
  });
});
