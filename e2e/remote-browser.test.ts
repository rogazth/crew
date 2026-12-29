// A workspace on another machine: its pages' `localhost` is that machine's. It opens under the machine's name, `<machine>.localhost`, through a relay here
// and the proxy beside its crewd. The machine is a second crewd on this very computer, so a page that loads proves nothing alone; that nothing gets to the
// server while the machine is gone does, and that this computer's own pages do all the same.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { partitionFor } from "../src/lib/browser/bridge.ts";
import type { Workspace } from "../src/lib/types.ts";
import { address, addressIs, goTo, html, inPage, launchBrowser, loaded, openPage, over, serveWeb, stripIs } from "./browser.ts";
import { addRemote, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

/** A server people develop with: a page with a live socket back to it, one whose code asks plain `localhost`, one with a worker. */
const devServer = () =>
  serveWeb(
    {
      "/page": html("waiting", `<script>const live = new WebSocket("ws://" + location.host + "/live"); live.onmessage = ({ data }) => (document.title = data); live.onerror = () => (document.title = "no socket")</script>`),
      "/asks": html("asking", `<script>const ask = () => fetch("http://localhost:" + location.port + "/api").then((r) => r.text()).then((text) => (document.title = text), () => (document.title = "it failed")); ask()</script>`),
      "/api": (request, response) => void response.writeHead(200, { "access-control-allow-origin": "*" }).end(request.headers["x-crew-machine"] ? "the header got out" : "it answered"),
      "/works": html("registering", `<script>navigator.serviceWorker.register("/sw.js").then(() => (document.title = "worker"), (error) => (document.title = String(error)))</script>`),
      "/sw.js": (_, response) => void response.writeHead(200, { "content-type": "text/javascript" }).end(`oninstall = (event) => event.waitUntil(fetch("/from-worker"))`),
    },
    (answer) =>
      createServer(answer).on("upgrade", (request, socket) => {
        const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        const text = Buffer.from("live");
        socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
      }),
  );

/** How a page gets to an address. */
const route = (crew: Crew, url: string, secret = false) => crew.app.evaluate(({ session }, [partition, url]) => session.fromPartition(partition!).resolveProxy(url!), [partitionFor(secret), url]);

test("its pages open the machine's localhost, sockets, code and workers too, and only while the machine answers", async () => {
  const crew = await launchBrowser();
  const dev = await devServer();
  let remote: RemoteDaemon | null = null;
  // What the field says at rest, over what it holds.
  const atRest = address(crew).locator("..").locator("> span[aria-hidden]");
  const workspace = async (from: string, to: string) => {
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: from, exact: true }).click();
    await crew.window.getByRole("menuitemradio", { name: to }).or(crew.window.getByRole("menuitem", { name: to })).first().click();
  };
  try {
    remote = await addRemote(crew, "devbox");
    await remoteRequest<Workspace>(remote, "workspace_create", { name: "web", path: await crew.makeRepo("web") });
    await crew.reload();
    await workspace("app", "web");
    await openPage(crew, `localhost:${dev.port}/page`);
    await stripIs(crew, "[live]");
    await addressIs(crew, `http://devbox.localhost:${dev.port}/page`);
    // At rest it names the machine and reads as there; with the keys it is all of the real address, selected.
    assert.equal(await atRest.innerText(), `devbox\nlocalhost:${dev.port}/page`);
    await address(crew).click();
    assert.equal(await address(crew).evaluate((field: HTMLInputElement) => field.value.slice(field.selectionStart!, field.selectionEnd!)), `http://devbox.localhost:${dev.port}/page`);
    await crew.window.getByRole("button", { name: "About this site" }).focus();
    assert.match(await atRest.innerText(), /^devbox/);
    await crew.window.getByRole("button", { name: "About this site" }).click();
    await crew.window.getByText("Runs on devbox").waitFor();
    await crew.window.keyboard.press("Escape");

    const relay = await route(crew, "http://localhost:3000/");
    assert.match(relay, /^PROXY 127\.0\.0\.1:/);
    for (const url of ["http://127.0.0.1:3000/", "http://[::1]:3000/", "http://devbox.localhost:3000/"]) assert.equal(await route(crew, url), relay);
    assert.equal(await route(crew, "http://devbox.localhost:3000/", true), relay, "from a private page as well");
    for (const url of ["https://example.com/", "http://10.0.0.1/"]) assert.equal(await route(crew, url), "DIRECT");

    await goTo(crew, `127.0.0.1:${dev.port}/works`);
    await stripIs(crew, "[worker]");
    await waitFor(() => dev.asked.includes("/from-worker"), { message: "the worker's own request gets there" });
    await goTo(crew, `localhost:${dev.port}/asks`);
    await stripIs(crew, "[it answered]");

    // To this computer it is as a page of the web: a socket to `localhost` would come out here, since only plain HTTP says whose it is.
    const asks = `http://devbox.localhost:${dev.port}/asks`;
    const socket = (host: string) => inPage<string>(crew, asks, `new Promise((done) => { const live = new WebSocket("ws://${host}:${dev.port}/live"); live.onerror = () => done("no"); live.onopen = () => done("yes"); })`);
    assert.equal(await socket("devbox.localhost"), "yes");
    const out = socket("localhost");
    const card = over(crew).getByRole("dialog").filter({ hasText: "wants to reach apps running on this machine" });
    await card.getByRole("button", { name: "Block" }).click();
    assert.equal(await out, "no");
    assert.equal(await socket("127.0.0.1"), "no");

    await remote.stop();
    await inPage(crew, asks, "ask()");
    await stripIs(crew, "[it failed]");
    await goTo(crew, `localhost:${dev.port}/while-gone`);
    await waitFor(async () => (await over(crew).getByRole("alert").count()) + (await inPage(crew, `http://devbox.localhost:${dev.port}/while-gone`, "1").then(Number)) > 0, { message: "it comes to nothing" });
    assert.ok(!dev.asked.includes("/while-gone"));

    await workspace("web", "app");
    await openPage(crew, `localhost:${dev.port}/from-here`);
    await stripIs(crew, "[/from-here]");
    assert.equal(await address(crew).inputValue(), `http://localhost:${dev.port}/from-here`);
    await address(crew).blur();
    assert.equal(await atRest.innerText(), `localhost:${dev.port}`);
    await goTo(crew, `app.localhost:${dev.port}/sub`);
    await addressIs(crew, `http://app.localhost:${dev.port}/sub`);
    await address(crew).blur();
    assert.equal(await atRest.innerText(), `app.localhost:${dev.port}`);

    await remote.start();
    await workspace("app", "web");
    await waitFor(
      async () => {
        await goTo(crew, `localhost:${dev.port}/back`);
        await crew.window.waitForTimeout(500);
        return dev.asked.includes("/back");
      },
      { message: "it loads once the machine is back", timeout: 30_000 },
    );
    await loaded(crew, `http://devbox.localhost:${dev.port}/back`);
  } finally {
    await remote?.stop();
    await crew.close();
    await dev.close();
  }
});
