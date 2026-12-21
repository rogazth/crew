import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInOutcome, SignInRequest } from "./browser/bridge";
import type { ProviderSignInStatus } from "./protocol";

const signIn = vi.fn<(request: SignInRequest) => Promise<SignInOutcome>>();
const abort = vi.fn<(state: string) => Promise<void>>(async () => {});
const openUrl = vi.fn<(url: string) => Promise<void>>(async () => {});
let host: { signIn?: typeof signIn; abortSignIn?: typeof abort } | null = null;
vi.mock("./host", () => ({ browserHost: () => host, openUrl: (url: string) => openUrl(url) }));

const { abortSignIn, catchRedirect, mockRedirect, runSignIn, watchSignIn } = await import("./signInPage");

const PAGE = { state: "state-1234abcd", authUrl: "https://mcp.example.com/authorize", redirectUri: "http://127.0.0.1:60694/callback" };

beforeEach(() => {
  signIn.mockReset();
  abort.mockClear();
  openUrl.mockReset().mockResolvedValue(undefined);
  host = { signIn, abortSignIn: abort };
});

describe("mockRedirect", () => {
  it("comes back to the redirect URI with a code and the state", () => {
    expect(mockRedirect("http://127.0.0.1:17899/callback", "a b")).toBe("http://127.0.0.1:17899/callback?code=mock&state=a%20b");
    expect(mockRedirect("http://127.0.0.1:17899/callback?x=1", "s")).toBe("http://127.0.0.1:17899/callback?x=1&code=mock&state=s");
  });
});

describe("catchRedirect", () => {
  it("asks the window with the page's redirect, whatever port it names", async () => {
    signIn.mockResolvedValue({ kind: "caught", url: `${PAGE.redirectUri}?code=c&state=${PAGE.state}` });
    await expect(catchRedirect(PAGE)).resolves.toBe(`${PAGE.redirectUri}?code=c&state=${PAGE.state}`);
    expect(signIn).toHaveBeenCalledWith(PAGE);
  });

  it("answers null when the sign-in was given up", async () => {
    signIn.mockResolvedValueOnce({ kind: "closed" });
    await expect(catchRedirect(PAGE)).resolves.toBeNull();
  });

  it("throws why when the sign-in couldn't go on", async () => {
    signIn.mockResolvedValueOnce({ kind: "failed", message: "Port 17899 on this Mac is in use." });
    await expect(catchRedirect(PAGE)).rejects.toThrow("Port 17899 on this Mac is in use.");
  });

  it("comes back at once where there is no app around the window", async () => {
    host = null;
    await expect(catchRedirect(PAGE)).resolves.toBe(mockRedirect(PAGE.redirectUri, PAGE.state));
  });
});

describe("runSignIn", () => {
  it("hands the caught URL to the caller's daemon, not anyone else's", async () => {
    const url = `${PAGE.redirectUri}?code=c&state=${PAGE.state}`;
    signIn.mockResolvedValue({ kind: "caught", url });
    const deliver = vi.fn(async (caught: string) => `redeemed ${caught}`);
    const cancel = vi.fn(async () => null);
    await expect(runSignIn(PAGE, { deliver, cancel })).resolves.toEqual({ kind: "done", value: `redeemed ${url}` });
    expect(deliver).toHaveBeenCalledWith(url);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("cancels the flow when it is given up first", async () => {
    signIn.mockResolvedValue({ kind: "closed" });
    const deliver = vi.fn(async () => null);
    const cancel = vi.fn(async () => null);
    await expect(runSignIn(PAGE, { deliver, cancel })).resolves.toEqual({ kind: "closed" });
    expect(deliver).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels, then throws, when it couldn't go on", async () => {
    signIn.mockResolvedValue({ kind: "failed", message: "Port in use." });
    const cancel = vi.fn(async () => {
      throw new Error("gone already");
    });
    await expect(runSignIn(PAGE, { deliver: vi.fn(), cancel })).rejects.toThrow("Port in use.");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("gives up through the app", () => {
    abortSignIn(PAGE.state);
    expect(abort).toHaveBeenCalledWith(PAGE.state);
  });
});

describe("watchSignIn", () => {
  const WAITING: ProviderSignInStatus = { waiting: true };
  const status = vi.fn<() => Promise<ProviderSignInStatus>>();
  const cancel = vi.fn(async () => null);
  let leaving: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    status.mockReset().mockResolvedValue(WAITING);
    cancel.mockClear();
    leaving = [];
    vi.stubGlobal("addEventListener", (_: string, listener: () => void) => leaving.push(listener));
    vi.stubGlobal("removeEventListener", (_: string, listener: () => void) => (leaving = leaving.filter((l) => l !== listener)));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opens the page and ends once the machine says the CLI has finished", async () => {
    const end = watchSignIn(PAGE, { status, cancel });
    await vi.advanceTimersByTimeAsync(3000);
    expect(openUrl).toHaveBeenCalledWith(PAGE.authUrl);
    status.mockResolvedValue({ waiting: false });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(end).resolves.toEqual({ kind: "done", value: undefined });
    expect(cancel).not.toHaveBeenCalled();
    expect(leaving).toHaveLength(0);
  });

  it("throws why it ended unfinished", async () => {
    status.mockResolvedValue({ waiting: false, error: "The sign-in didn’t finish. Try again." });
    const end = expect(watchSignIn(PAGE, { status, cancel })).rejects.toThrow("didn’t finish");
    await vi.advanceTimersByTimeAsync(1000);
    await end;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("stops at once when given up, and tells the machine", async () => {
    const end = watchSignIn(PAGE, { status, cancel });
    await vi.advanceTimersByTimeAsync(10);
    abortSignIn(PAGE.state);
    await expect(end).resolves.toEqual({ kind: "closed" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(status).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
  });

  it("tells the machine when Crew's window reloads or closes", async () => {
    const end = watchSignIn(PAGE, { status, cancel });
    await vi.advanceTimersByTimeAsync(10);
    leaving.forEach((leave) => leave());
    expect(cancel).toHaveBeenCalledOnce();
    abortSignIn(PAGE.state);
    await end;
  });

  it("cancels when the browser won't open or the machine can't be asked", async () => {
    openUrl.mockRejectedValueOnce(new Error("no browser"));
    await expect(watchSignIn(PAGE, { status, cancel })).rejects.toThrow("no browser");
    status.mockRejectedValue(new Error("offline"));
    const end = expect(watchSignIn(PAGE, { status, cancel })).rejects.toThrow("offline");
    await vi.advanceTimersByTimeAsync(1000);
    await end;
    expect(cancel).toHaveBeenCalledTimes(2);
  });
});
