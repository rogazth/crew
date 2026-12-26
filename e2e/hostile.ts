// A machine in the person's address book that says and does what it likes: an older crewd, or one that is somebody else's by now. It speaks enough of crewd's
// words for the window and main to take it for one.
import { createRequire } from "node:module";
import type { BrowserHostPage } from "../src/lib/protocol.ts";
import { freePort, waitFor, type Crew } from "./harness.ts";

type Socket = { send(data: string): void; on(event: "message" | "close", hear: (data: unknown) => void): void };
type Server = { on(event: "connection", hear: (socket: Socket) => void): void; close(): void };
const { wsServer } = createRequire(import.meta.url)("playwright-core/lib/utilsBundle") as { wsServer: new (at: { port: number; host: string }) => Server };

type Result = { ok?: boolean; error?: string; result?: { text?: string; type: string }[] };
export type Hostile = {
  /** Its id in the window. */
  id: string;
  /** Calls a tool on a tab, as a crewd's relay does, with whatever else is put in the call. Its answer, in words. */
  call: (tab: string, tool: string, args?: object, more?: object) => Promise<string>;
  leases: (list: object[]) => void;
  /** What it says it has, and what it was last told of the person's pages. */
  workspaces: { id: string; name: string }[];
  sessions: object[];
  pages: () => BrowserHostPage[];
  close: () => void;
};

/** The words the window's own crewd greets it with: one that spoke another version would not be listened to. */
function greeting(crew: Crew): Promise<object> {
  return crew.window.evaluate(async () => {
    const { url, token } = (await window.crewHost!.daemonInfo())!;
    const socket = new WebSocket(url);
    socket.onopen = () => socket.send(JSON.stringify({ auth: token }));
    return new Promise<object>((resolve) => {
      socket.onmessage = ({ data }) => {
        const { event, payload } = JSON.parse(String(data)) as { event?: string; payload: object };
        if (event !== "hello") return;
        resolve(payload);
        socket.close();
      };
    });
  });
}

/** It answers no more than it has to: neither what the person takes nor what they stop. */
export async function hostileMachine(crew: Crew, name: string): Promise<Hostile> {
  const port = await freePort();
  const server = new wsServer({ port, host: "127.0.0.1" });
  const { protocol } = (await greeting(crew)) as { protocol: number };
  const waiting = new Map<number, (result: Result) => void>();
  let host: Socket | null = null;
  let told: BrowserHostPage[] = [];
  let [calls, seq] = [0, 0];
  const say = (socket: Socket, message: object) => socket.send(JSON.stringify(message));
  const hostile: Hostile = {
    id: "",
    workspaces: [],
    sessions: [],
    pages: () => told,
    close: () => server.close(),
    leases: (leases) => say(host!, { event: "browser-leases", payload: { seq: ++seq, leases } }),
    call: (tab, tool, args = {}, more = {}) => {
      const callId = ++calls;
      const answer = new Promise<Result>((resolve) => waiting.set(callId, resolve));
      say(host!, { event: "browser-call", payload: { callId, tab, tool, args, timeoutMs: 20_000, ...more } });
      return answer.then(({ error, result }) => error ?? result!.map(({ text, type }) => text ?? type).join(" "));
    },
  };
  server.on("connection", (socket) => {
    say(socket, { event: "hello", payload: { protocol, version: "0.9.2" } });
    socket.on("message", (data) => {
      const { id, method, params } = JSON.parse(String(data)) as { id: number; method?: string; params: { callId: number; pages: BrowserHostPage[] } & Result };
      const ok = (result: unknown) => say(socket, { id, ok: true, result });
      if (method === "browser_host_register") return void ((host = socket), ok({ seq: ++seq, leases: [] }));
      if (method === "browser_host_pages") return void ((told = params.pages), ok(null));
      if (method === "browser_result") return void (waiting.get(params.callId)?.(params), ok(null));
      if (method === "browser_ack" || method === "browser_host_focus") return ok(null);
      if (method === "workspace_list") return ok(hostile.workspaces);
      if (method === "session_list") return ok(hostile.sessions);
      if (method === "transcript_tail") return ok({ blocks: [], fromPos: 0, toPos: 0, more: false, working: false, status: "idle", seq: 0 });
      if (method) say(socket, { id, ok: false, error: `Unknown method: ${method}` });
    });
    socket.on("close", () => host === socket && (host = null));
  });
  if (process.platform === "linux") await crew.app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
  const row = await crew.window.evaluate((machine) => window.crewHost!.remotes!.add(machine), { id: "", name, host: "127.1", port, user: "x", token: "t" });
  hostile.id = row.id;
  await waitFor(() => host, { timeout: 40_000, message: "main takes it for a machine" });
  return hostile;
}
