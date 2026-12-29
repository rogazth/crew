// The published page for the window of `npm run app:host -- --installed --still`,
// where Vite would be: on loopback, which the window reaches through ssh.
import { createServer } from "node:http";
import { pagesOf } from "./phone/releases.mjs";

/** Serves the release `home` points to, whichever it is when asked. */
export function windowServer(home) {
  const read = pagesOf(home);
  return createServer((request, response) => {
    void (async () => {
      try {
        const page = await read(decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname));
        if (!page) return void response.writeHead(404).end();
        response.writeHead(200, page.headers).end(page.body);
      } catch {
        // Gone as it was read, or an address that is none.
        response.writeHead(404).end();
      }
    })();
  });
}
