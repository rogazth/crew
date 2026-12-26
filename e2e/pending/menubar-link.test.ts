// The menu bar helper against a daemon that accepts its socket and never says
// hello: it gives that socket up and connects again. macOS only; no app is
// launched, and the helper's icon shows in the menu bar while this runs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../macos/menubar", import.meta.url));

test("a helper that gets no hello connects again", { skip: process.platform !== "darwin" }, async (t) => {
  execFileSync("swift", ["build", "--package-path", PACKAGE], { stdio: "ignore" });
  const sockets: Socket[] = [];
  const server = createServer();
  server.on("upgrade", (request, socket: Socket) => {
    sockets.push(socket);
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.on("error", () => {});
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const data = await mkdtemp(path.join(tmpdir(), "crew-menubar-"));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await writeFile(path.join(data, "daemon.json"), JSON.stringify({ url, token: "t" }));
  // Its stdin is the line to the app: it quits once that closes.
  const helper = spawn(path.join(PACKAGE, ".build/debug/CrewMenuBar"), ["--data-dir", data], { stdio: ["pipe", "ignore", "inherit"] });
  t.after(async () => {
    helper.kill();
    for (const socket of sockets) socket.destroy();
    server.close();
    await rm(data, { recursive: true, force: true });
  });

  const deadline = Date.now() + 15_000;
  while (sockets.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(sockets.length >= 2, `connected ${sockets.length} time(s)`);
});
