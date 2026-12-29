import { expect, it, vi } from "vitest";
import { closeSockets } from "./worker-sockets";

it("leaves a service worker nothing to open a socket with", () => {
  for (const name of ["WebSocket", "WebSocketStream", "WebTransport"]) vi.stubGlobal(name, class {});
  closeSockets();
  expect(["WebSocket", "WebSocketStream", "WebTransport"].filter((name) => name in globalThis)).toEqual([]);
  expect("fetch" in globalThis).toBe(true);
  vi.unstubAllGlobals();
});
