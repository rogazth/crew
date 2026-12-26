// The checkout's own crewd, run by the dev server, so the window works in a
// plain browser against the real daemon (`npm run web:design`). It runs as
// the app runs it in dev, a child on loopback, and the page reaches it
// through the dev server's own host: `/__crew/daemon` hands out the token and
// `/__crew/ws` carries the socket. That one port is all a browser needs,
// here or through a proxy or tunnel to this machine's localhost.
//
// Rebuilding crewd restarts it and reloads the page, as the dev app does.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, statSync, watch, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import { LAYOUT_FILE, layoutFor } from "../electron/layout-plan.ts";

type Info = { url: string; token: string };

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREWD = path.join(ROOT, "target/debug/crewd");

/** Serves the daemon of the data dir it is given. */
export function devDaemon(dataDir: string): Plugin {
  let child: ChildProcess | null = null;
  let info: Promise<Info> | null = null;
  let closing = false;

  function start(): Promise<Info> {
    const proc = spawn(CREWD, ["--data-dir", dataDir], { stdio: ["pipe", "pipe", "inherit"] });
    child = proc;
    const up = new Promise<Info>((resolve, reject) => {
      let line = "";
      proc.stdout.on("data", (chunk: Buffer) => {
        line += chunk.toString();
        const end = line.indexOf("\n");
        if (end < 0) return;
        try {
          resolve(JSON.parse(line.slice(0, end)) as Info);
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
      proc.once("exit", (code) => reject(new Error(`crewd exited ${code ?? ""} before it was up`.trim())));
    });
    void up.catch((error: unknown) => console.error(`[crewd] ${String(error)}`));
    return up;
  }

  /** SIGTERM, and crewd's stop grace (5 s) and the PTY host's second, with room. */
  function stop(): Promise<void> {
    const proc = child;
    child = null;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        proc.kill("SIGKILL");
        resolve();
      }, 8000);
      proc.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      proc.kill("SIGTERM");
    });
  }

  function restartOnRebuild(server: ViteDevServer) {
    let built = existsSync(CREWD) ? statSync(CREWD).mtimeMs : 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watcher = watch(path.dirname(CREWD), (_event, name) => {
      if (name !== path.basename(CREWD)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (closing || !existsSync(CREWD)) return;
        const mtime = statSync(CREWD).mtimeMs;
        if (mtime === built) return;
        built = mtime;
        console.log("[crewd] rebuilt, restarting it");
        void stop().then(() => {
          if (closing) return;
          info = start();
          // Its terminals went with it: the page starts over, as the app's window does.
          void info.then(() => server.ws.send({ type: "full-reload" }), () => {});
        });
      }, 500);
    });
    server.httpServer?.once("close", () => watcher.close());
  }

  return {
    name: "crew-dev-daemon",
    apply: "serve",
    configureServer(server) {
      writeLayout(dataDir);
      info = start();
      restartOnRebuild(server);
      // A dev server that dies without closing still ends crewd: its stdin
      // closes, which a dev crewd reads as its app gone.
      server.httpServer?.once("close", () => {
        closing = true;
        void stop();
      });

      server.middlewares.use("/__crew/daemon", (req, res) => {
        if (!sameOrigin(req)) {
          res.statusCode = 403;
          res.end();
          return;
        }
        const current = info;
        if (!current) {
          res.statusCode = 503;
          res.end();
          return;
        }
        current.then(
          ({ token }) => {
            res.setHeader("content-type", "application/json");
            res.setHeader("cache-control", "no-store");
            res.end(JSON.stringify({ token }));
          },
          (error: unknown) => {
            res.statusCode = 503;
            res.end(String(error));
          },
        );
      });

      server.httpServer?.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        if (req.url !== "/__crew/ws") return;
        if (!sameOrigin(req) || !info) {
          socket.destroy();
          return;
        }
        info.then(
          ({ url }) => pipeUpgrade(req, socket, head, new URL(url)),
          () => socket.destroy(),
        );
      });
    },
  };
}

/**
 * A page of another site, which a browser lets reach loopback, must
 * not read the token. Its requests name their origin; the
 * page's own same-origin ones match the host they went to, or send none.
 */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Hands the browser's upgrade request to crewd as it came, and joins the two sockets. */
function pipeUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, target: URL) {
  const upstream = connect(Number(target.port), target.hostname, () => {
    const lines = [`GET ${target.pathname || "/"} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i] ?? "";
      lines.push(`${name}: ${name.toLowerCase() === "host" ? target.host : (req.rawHeaders[i + 1] ?? "")}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
  upstream.on("close", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
}

/** `layout.json` where it has none, as the dev app's main writes it before crewd first reads it. */
function writeLayout(dataDir: string) {
  const layout = layoutFor({ release: false, local: false, home: homedir(), userData: dataDir, workDir: process.env.CREW_WORK_DIR });
  const file = path.join(dataDir, LAYOUT_FILE);
  if (!layout || existsSync(file)) return;
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(layout, null, 2)}\n`);
}
