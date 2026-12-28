import http, { type IncomingHttpHeaders, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { openAt, type Reach } from "./get";

/** Where each name of the tests is said to be. No test goes there: `reachOf` takes it to a server of its own. */
export const NAMES: Record<string, string[]> = {
  "site.com": ["93.184.215.14"],
  "other.com": ["93.184.215.15"],
  "inside.com": ["192.168.1.1"],
  "tailnet.com": ["100.100.100.100"],
  "half.com": ["93.184.215.14", "127.0.0.1"],
  "nowhere.com": [],
  "box.tail1234.ts.net": ["100.101.102.103"],
};

/** A web of one server, and what was asked of it. Each connection says the address that was chosen for it. */
export async function serve(answer: RequestListener) {
  const asked: { url: string; headers: IncomingHttpHeaders }[] = [];
  const opened: string[] = [];
  const server = http.createServer((request, response) => {
    asked.push({ url: `${request.headers.host}${request.url}`, headers: request.headers });
    answer(request, response);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const reach: Reach = {
    resolve: async (host) => {
      if (!NAMES[host]) throw new Error(`no such name: ${host}`);
      return NAMES[host];
    },
    open: (url, address, accept, signal) => {
      opened.push(address);
      return openAt(url, "127.0.0.1", accept, signal, port);
    },
  };
  const close = () => {
    server.closeAllConnections();
    return new Promise((closed) => server.close(closed));
  };
  return { reach, asked, opened, close };
}
