/**
 * What a service worker opens a socket with goes before its script runs. A socket of a worker with no page never comes by `webRequest`,
 * so nothing would keep it from this computer. Its page's sockets do, and what a worker fetches does.
 */
export function closeSockets(): void {
  for (const name of ["WebSocket", "WebSocketStream", "WebTransport"]) Reflect.deleteProperty(globalThis, name);
}
