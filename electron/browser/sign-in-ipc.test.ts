import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNELS, type SignInOutcome } from "../../src/lib/browser/bridge";

type Handler = (event: { sender: unknown }, value: unknown) => unknown;
const handlers = new Map<string, Handler>();
const focused = vi.fn();
const openExternal = vi.fn<(url: string) => Promise<void>>(async () => {});
vi.mock("electron", () => ({
  app: { focus: vi.fn() },
  BrowserWindow: { fromWebContents: () => ({ isDestroyed: () => false, focus: focused }) },
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
}));
vi.mock("../external", () => ({ openExternal: (url: string) => openExternal(url) }));

const { registerSignInIpc } = await import("./sign-in-ipc");
registerSignInIpc();

const STATE = "s7Hq2-xYz_0123456789";

/** Crew's window, as much of it as the sign-ins use. */
function fakeWindow(type = "window") {
  const listeners = new Map<string, (details?: unknown) => void>();
  return {
    getType: () => type,
    isDestroyed: () => false,
    on: (event: string, listener: (details?: unknown) => void) => listeners.set(event, listener),
    off: (event: string) => listeners.delete(event),
    emit: (event: string, details?: unknown) => listeners.get(event)?.(details),
    listeners,
  };
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

let request: { state: string; authUrl: string; redirectUri: string };
const start = (sender: unknown) => handlers.get(CHANNELS.signIn)!({ sender }, request) as Promise<SignInOutcome>;
const opened = () => vi.waitFor(() => expect(openExternal).toHaveBeenCalled());

beforeEach(async () => {
  openExternal.mockClear();
  focused.mockClear();
  request = { state: STATE, authUrl: "https://mcp.example.com/authorize", redirectUri: `http://127.0.0.1:${await freePort()}/callback` };
});

describe("sign-ins the window waits on", () => {
  it("opens the browser and brings Crew back when the redirect arrives", async () => {
    const window = fakeWindow();
    const outcome = start(window);
    await opened();
    await fetch(`${request.redirectUri}?code=c&state=${STATE}`);
    await expect(outcome).resolves.toMatchObject({ kind: "caught" });
    expect(focused).toHaveBeenCalledOnce();
    expect(window.listeners.size).toBe(0);
  });

  it.each([
    ["reloads", "did-start-navigation", { isMainFrame: true, isSameDocument: false }],
    ["closes", "destroyed", undefined],
  ])("ends when Crew's window %s, and the same sign-in can start again", async (_, event, details) => {
    const window = fakeWindow();
    const outcome = start(window);
    await opened();
    window.emit(event, details);
    await expect(outcome).resolves.toEqual({ kind: "closed" });
    openExternal.mockClear();
    const again = start(fakeWindow());
    await opened();
    handlers.get(CHANNELS.signInAbort)!({ sender: window }, STATE);
    await fetch(`${request.redirectUri}?code=c&state=${STATE}`);
    await expect(again).resolves.toMatchObject({ kind: "caught" });
  });

  it("is cancelled only by the window that started it", async () => {
    const window = fakeWindow();
    const outcome = start(window);
    await opened();
    handlers.get(CHANNELS.signInAbort)!({ sender: window }, STATE);
    await expect(outcome).resolves.toEqual({ kind: "closed" });
  });

  it("starts nothing for a page", async () => {
    await expect(start(fakeWindow("webview"))).resolves.toEqual({ kind: "closed" });
    expect(openExternal).not.toHaveBeenCalled();
  });
});
