import { isOff } from "../envText";
import { daemonInfo, machinesHost, type MachinesHost } from "../host";
import type { CentralJoinPair, CentralStatus, MachineInfo, RemoteEnv, SessionsDeleted, Workspace } from "../protocol";
import type { Session } from "../types";
import { isLoopback, movedTo } from "../remotes";
import { Connection, EnvDown, type ConnStatus } from "./connection";
import { DropWatch, dropText, type DropCause } from "./drops";
import { Holders } from "./holders";
import { KeptSessions } from "./kept";
import { OF_0_13_1 } from "./old";
import { LOCAL, envForPane, routeEnv, type RouteMaps } from "./route";

export { LOCAL, EnvDown };
export type { ConnStatus };
export const RAIL_ORDER = "rail_order";
/** In a daemon's hello: it keeps the list of workspaces, or a copy of Central's. */
const REGISTRY = "registry-v2";
/** In a daemon's hello: a workspace is on the machines someone put it on (`workspace_machine_set`). */
const MACHINES = "workspace-machines-v1";
/** Where this Mac keeps the machine picked to start each workspace's sessions on. */
const START = "start:";

/** What the window knows about one daemon, this Mac's included. */
export type EnvLink = {
  id: string;
  name: string;
  status: ConnStatus;
  /** Why the last attempt failed. Null while online. */
  error: string | null;
  latency: number | null;
  /** When (ms since the epoch) the daemon last answered, in this run of the app or an earlier one; null when it never did. */
  lastSeen: number | null;
  mismatch: boolean;
  version: string | null;
  home: string | null;
  socksPort: number | null;
  host: string | null;
  user: string | null;
  port: number | null;
  /** What ssh is given for it: a Host from ~/.ssh/config, or null to use `host`. */
  ssh: string | null;
  info: MachineInfo | null;
};

/** An event's payload, and the daemon that sent it. */
type Listener = (payload: unknown, env: string) => void;

const connections = new Map<string, Connection>();
const rows = new Map<string, RemoteEnv>();
const infos = new Map<string, MachineInfo>();
const sessionEnv = new Map<string, string>();
const pathEnv = new Map<string, string>();
const routineEnv = new Map<string, string>();
const processEnv = new Map<string, string>();
/** Which machines have each workspace. A remote's are kept as last seen, so the rail has them while it is off. */
const holders = new Holders(
  (env) => connections.get(env)?.status === "online",
  (env) => {
    const conn = connections.get(env);
    return !conn || isOff(conn);
  },
);
const cached = new Set<string>();
const kept = new KeptSessions((env, value) => {
  // Removed while the write waited: nothing of it stays.
  if (rows.has(env)) keep(sessionsKey(env), value);
});
globalThis.addEventListener?.("pagehide", () => kept.flush());
/** What a remote said of itself the last time it answered, for while it is off. */
type Seen = { node: string | null; at: number };
const seen = new Map<string, Seen>();
const listeners = new Map<string, Set<Listener>>();
/** Whether a session lives on the machine whose link just came back. */
export type Here = (sessionId: string) => boolean;

const reconnectHooks = new Set<(here: Here) => void>();
const connectedHooks = new Set<(envId: string) => void>();
const workspaceWatchers = new Set<() => void>();
const linkWatchers = new Set<() => void>();
/** A machine lost for longer than a blip, or back after that. */
export type MachineNews = { envId: string; machine: string; lost: boolean; text: string };
const dropWatchers = new Set<(news: MachineNews) => void>();
/** Says a machine dropped once the drop lasts, and that it is back only after that. */
const drops = new DropWatch((news) => {
  const machine = rows.get(news.envId)?.name ?? "A machine";
  for (const watcher of dropWatchers) watcher({ envId: news.envId, machine, lost: news.kind === "lost", text: dropText(news) });
});

let localProtocol: number | null = null;
let focused = LOCAL;
let booted: Promise<void> | null = null;
let remotesKnown = false;
let snapshot: EnvLink[] = [];

const local = new Connection(LOCAL, () => daemonInfo());
connections.set(LOCAL, local);
wire(local);
publish();

function cacheKey(envId: string): string {
  return `env:workspaces:${envId}`;
}

function sessionsKey(envId: string): string {
  return `env:sessions:${envId}`;
}

function seenKey(envId: string): string {
  return `env:seen:${envId}`;
}

function keep(key: string, value: string) {
  void local.request("state_set", { key, value }).catch(() => {});
}

export function setFocusEnv(envId: string) {
  focused = envId;
}

export function focusEnv(): string {
  return focused;
}

/** The workspace's active machine: where its folders are read, its commands run and its new sessions start. */
export function envOf(workspaceId: string): string {
  return holders.activeEnv(workspaceId);
}

/** The machine of the workspace with nothing on screen to say: what its tabs with no machine of their own are on. */
export function homeEnvOf(workspaceId: string): string {
  return holders.defaultEnv(workspaceId);
}

/** What `workspaceId` has on screen is on `envId`; null when nothing on screen says. */
export function showOn(workspaceId: string, envId: string | null) {
  if (holders.show(workspaceId, envId)) for (const watcher of linkWatchers) watcher();
}

/** Where the workspace's next session starts, and the machine picked for it that is off, if it is why. */
export function startOf(workspaceId: string): { env: string; away: string | null } {
  return holders.start(workspaceId);
}

/** A machine was picked by hand for the workspace's next sessions: it is remembered. */
export function pickStart(workspaceId: string, envId: string) {
  keep(START + workspaceId, envId);
  holders.pick(workspaceId, envId);
  for (const watcher of linkWatchers) watcher();
}

/** Whether a machine can get a workspace of the shared list ready for itself. One with an older Crew can't. */
export function canSetUp(envId: string): boolean {
  return envId === LOCAL || (connections.get(envId)?.caps.includes(REGISTRY) ?? false);
}

/** Whether a machine's Crew has that method. One not heard from yet has it, until it says. */
export function knows(envId: string, method: string): boolean {
  const conn = connections.get(envId);
  if (!conn || conn.protocol === null) return true;
  return (conn.methods ?? OF_0_13_1).has(method);
}

/** Whether the workspace is on that machine, or about to be. */
export function isOnMachine(workspaceId: string, envId: string): boolean {
  return holders.isOn(workspaceId, envId);
}

/** Whether a machine's Crew knows a workspace is only on the machines it was put on. One that is off has yet to say. */
export function choosesMachines(envId: string): boolean {
  const conn = connections.get(envId);
  return !!conn && (conn.caps.includes(MACHINES) || (envId !== LOCAL && conn.status !== "online"));
}

/**
 * The machine to tell that a workspace goes on `envId` or off it: the one that keeps the list, or while it is off that
 * very machine, of itself. Null when neither can be asked now. `envId` null: one this window has no link to.
 */
export function machineToTell(envId: string | null): string | null {
  for (const env of [centralOf(LOCAL), envId]) {
    if (env && connections.get(env)?.status === "online" && connections.get(env)?.caps.includes(MACHINES)) return env;
  }
  return null;
}

/** The id a machine gives itself; null until it said it. */
export function nodeOf(envId: string): string | null {
  return holders.node(envId);
}

/** The machines that have the workspace, this Mac first. */
export function envsOf(workspaceId: string): string[] {
  return holders.envs(workspaceId);
}

/** The workspace as it is on `envId`, with its folder there; null when that machine doesn't have it. */
export function workspaceOn(workspaceId: string, envId: string): Workspace | null {
  return holders.rowFor(workspaceId, envId);
}

/** Its machines and folders as the list they share has them; null when this Mac shares none. */
export function sharedList(): CentralStatus | null {
  const status = holders.sharedBy(LOCAL);
  return status?.central ? status : null;
}

/** The window's id for a machine by the id it gives itself; null for one it has no link to. */
export function envOfNode(node: string): string | null {
  return holders.envOfNode(node);
}

/** The machine keeping the list `envId` shares; null when its workspaces are its own. */
export function centralOf(envId: string): string | null {
  return holders.keeperOf(envId);
}

/** The machine that answers for what everyone shares of the workspace: Central, or while it is off one with a copy. */
export function sharedEnvOf(workspaceId: string): string {
  return holders.sharedEnv(workspaceId);
}

/** Another machine's sessions in a workspace as last heard of, for while it is off. */
export function keptSessions(envId: string, workspaceId: string): Session[] {
  return kept.of(envId, workspaceId);
}

/** Settles once this Mac lists the workspace Central just made, and knows where it is to be, or after a few seconds without it. */
export async function heardOf(workspaceId: string): Promise<void> {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    const list = await askWorkspaces(local);
    holders.put(LOCAL, list);
    if (list.some((row) => row.id === workspaceId)) return pullShared(local);
    await new Promise((resolve) => globalThis.setTimeout(resolve, 150));
  }
}

/** A session's machine, by its id or by the id of the pane its terminal runs in. */
export function envOfSession(sessionId: string): string {
  return envForPane(sessionId, maps()) ?? LOCAL;
}

/** Says which machine a session is on, or will be once it is made there. */
export function placeSession(sessionId: string, envId: string) {
  sessionEnv.set(sessionId, envId);
}

/** A session's machine, or null for one the window hasn't heard of. */
export function machineOfSession(sessionId: string): string | null {
  return sessionEnv.get(sessionId) ?? null;
}

/** A remote daemon's home, for `~` in its terminal; null for this Mac. */
export function homeFor(env: string): string | null {
  if (env !== LOCAL) return infos.get(env)?.home ?? null;
  return null;
}

export function subscribeLinks(listener: () => void): () => void {
  linkWatchers.add(listener);
  return () => linkWatchers.delete(listener);
}

export function getLinks(): EnvLink[] {
  return snapshot;
}

export function linkOf(envId: string): EnvLink | null {
  return snapshot.find((link) => link.id === envId) ?? null;
}

/** Fires when a remote's workspaces change under the rail: it came online, or it left. */
export function onWorkspacesChanged(listener: () => void): () => void {
  workspaceWatchers.add(listener);
  return () => workspaceWatchers.delete(listener);
}

/** Hears when a machine drops and stays down, and when it is back: whoever shows it says it. */
export function onMachineNews(listener: (news: MachineNews) => void): () => void {
  dropWatchers.add(listener);
  return () => dropWatchers.delete(listener);
}

/** After the Mac sleeps a socket can look open and be dead: every remote reconnects now. */
export function wakeAll() {
  drops.rewind();
  for (const [env, conn] of connections) if (env !== LOCAL) conn.wake();
}

/**
 * A restart, update or removal the user asked for takes the machine down on
 * purpose: its drop is not said until the returned release, and only if it
 * then stays down past the usual grace.
 */
export function expectDrop(envId: string, cause: DropCause): () => void {
  if (envId === LOCAL) return () => {};
  return drops.expect(envId, cause);
}

export function reconnect(envId: string) {
  connections.get(envId)?.wake();
}

/**
 * Settles once the address book was read, so every machine in it is in
 * `getLinks()`, online or not. Before that the links hold this Mac alone.
 */
export function remotesLoaded(): Promise<void> {
  return bootRemotes().catch(() => {});
}

/** The other machines that said which workspaces they have since the window opened. */
const listed = new Set<string>();

/** Whether every machine there is answers now and has said what it has: what none of them names does not exist. */
export function everyoneListed(): boolean {
  if (machinesHost() && !remotesKnown) return false;
  return [...connections].every(([env, conn]) => env === LOCAL || (conn.ready && !conn.mismatch && listed.has(env)));
}

/**
 * Whether the last read of the address book got an answer. When it didn't, a
 * machine missing from `getLinks()` wasn't removed: it just isn't known.
 */
export function remotesRead(): boolean {
  return remotesKnown;
}

/** Opens a link to each machine in the address book, and drops the ones no longer in it. */
export function refreshRemotes(): Promise<void> {
  booted = null;
  return bootRemotes();
}

export async function request<T>(method: string, params: object = {}, envId?: string): Promise<T> {
  if (envId === undefined && method === "workspace_list") return listAllWorkspaces() as Promise<T>;
  if (envId === undefined && method === "routine_list") return listAllRoutines() as Promise<T>;
  if (envId === undefined && method === "sessions_stale") return fanNumbers(method, params) as Promise<T>;
  if (envId === undefined && method === "sessions_expire") return fanStrings(method, params) as Promise<T>;

  const env = routeEnv(method, params as Record<string, unknown>, maps(), envId, focused);
  const conn = connections.get(env);
  if (!conn) throw new EnvDown(env);
  // Said, so a daemon that isn't the machine meant refuses instead of starting it.
  const sent = method === "session_create" ? { ...params, node: holders.node(env) ?? undefined } : params;
  const result = await conn.request<T>(method, sent);
  remember(env, method, params as Record<string, unknown>, result);
  return result;
}

/** One upload piece as a binary frame, routed like `request`; settles with the daemon's answer. */
export async function uploadPiece(upload: string, offset: number, bytes: Uint8Array, envId?: string): Promise<unknown> {
  const env = routeEnv("upload_piece", {}, maps(), envId, focused);
  const conn = connections.get(env);
  if (!conn) throw new EnvDown(env);
  return conn.uploadPiece(upload, offset, bytes);
}

/** Perf suite only (scripts/perf, VITE_CREW_PERF): daemon event subscriptions held. */
export function listenerStats() {
  let total = 0;
  for (const set of listeners.values()) total += set.size;
  return { events: listeners.size, total };
}

export function on(event: string, listener: Listener): () => void {
  const set = listeners.get(event) ?? new Set();
  set.add(listener);
  listeners.set(event, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(event);
  };
}

/**
 * Every time a daemon says hello: the first time since the window opened as well
 * as after a drop, so a machine that was off when the app started counts too.
 */
export function onConnected(hook: (envId: string) => void): () => void {
  connectedHooks.add(hook);
  return () => connectedHooks.delete(hook);
}

/** `hook` gets which sessions live on the machine that came back, so a caller resyncs only those. */
export function onReconnect(hook: (here: Here) => void): () => void {
  reconnectHooks.add(hook);
  return () => reconnectHooks.delete(hook);
}

export function openStream(
  id: number,
  onBytes: (bytes: Uint8Array) => void,
  sessionId?: string,
  replay = true,
): () => void {
  return owner(sessionId).openStream(id, onBytes, replay);
}

export function writeStream(id: number, bytes: Uint8Array, sessionId?: string): Promise<void> {
  return owner(sessionId).writeStream(id, bytes);
}

function owner(sessionId?: string): Connection {
  const env = sessionId ? envOfSession(sessionId) : LOCAL;
  return connections.get(env) ?? local;
}

function maps(): RouteMaps {
  return {
    workspace: {
      get: (id) => (holders.knows(id) ? holders.activeEnv(id) : undefined),
      has: (id) => holders.knows(id),
    },
    shared: (id) => holders.sharedEnv(id),
    pane: (id) => holders.defaultEnv(id),
    session: sessionEnv,
    path: pathEnv,
    routine: routineEnv,
    process: processEnv,
  };
}

function bootRemotes(): Promise<void> {
  if (!booted) {
    booted = loadRemotes().catch((error: unknown) => {
      booted = null;
      throw error;
    });
  }
  return booted;
}

async function loadRemotes() {
  const host = machinesHost();
  if (!host) return;
  let list: RemoteEnv[];
  try {
    list = await (host.list?.() ?? local.request<RemoteEnv[]>("remote_list", {}));
  } catch {
    booted = null;
    remotesKnown = false;
    return;
  }
  const ids = new Set(list.map((row) => row.id));
  let removed = false;
  for (const [id, conn] of connections) {
    if (id === LOCAL || ids.has(id)) continue;
    conn.stop();
    drops.forget(id);
    connections.delete(id);
    rows.delete(id);
    infos.delete(id);
    holders.drop(id);
    kept.drop(id);
    cached.delete(id);
    seen.delete(id);
    for (const key of [cacheKey(id), sessionsKey(id), seenKey(id)]) {
      void local.request("state_delete", { key }).catch(() => {});
    }
    removed = true;
  }
  await Promise.all([loadPicks(), ...list.map((row) => adoptRemote(row, host))]);
  remotesKnown = true;
  publish();
  if (removed) changed();
}

async function loadPicks() {
  const keys = await local.request<string[]>("state_keys", { prefix: START }).catch(() => []);
  await Promise.all(
    keys.map(async (key) => {
      const env = await local.request<string | null>("state_get", { key }).catch(() => null);
      if (env) holders.pick(key.slice(START.length), env, true);
    }),
  );
}

async function adoptRemote(row: RemoteEnv, host: MachinesHost) {
  const before = rows.get(row.id);
  rows.set(row.id, row);
  if (!cached.has(row.id)) await loadCache(row.id);
  const current = connections.get(row.id);
  const moved = before && movedTo(before, row);
  if (current && !moved) return;
  current?.stop();
  // A new address starts over: the new link says its own drops.
  if (current) drops.forget(row.id);
  const conn = new Connection(
    row.id,
    async () => {
      const token = await host.token(row.id).catch(() => null);
      if (!token) throw new Error("No token for this machine. Remove it and add it again.");
      const now = rows.get(row.id) ?? row;
      // A machine without Tailscale is reached through an ssh tunnel main opens on this dial.
      return { url: isLoopback(now.host) ? await host.endpoint(row.id) : wsUrl(now), token };
    },
    true,
  );
  connections.set(row.id, conn);
  wire(conn);
  void conn.connect().catch(() => {});
}

async function loadCache(envId: string) {
  const read = (key: string) => local.request<string | null>("state_get", { key }).catch(() => null);
  const [workspaces, sessions, last] = await Promise.all([
    read(cacheKey(envId)),
    read(sessionsKey(envId)),
    read(seenKey(envId)),
  ]);
  cached.add(envId);
  const list = parsed(workspaces);
  putWorkspaces(envId, Array.isArray(list) ? list.filter(isWorkspace) : []);
  kept.load(envId, sessions);
  for (const session of kept.all(envId)) sessionEnv.set(session.id, envId);
  const was = parsed(last);
  if (isRecord(was) && typeof was.at === "number") {
    const node = typeof was.node === "string" ? was.node : null;
    seen.set(envId, { node, at: was.at });
    holders.setNode(envId, node);
  }
}

function parsed(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? "null") as unknown;
  } catch {
    return null;
  }
}

/** The machine answered just now: when, and who it says it is, are kept for while it is off. */
function noteSeen(conn: Connection) {
  if (conn.envId === LOCAL || !rows.has(conn.envId) || conn.lastSeen === null) return;
  const now = { node: conn.node ?? seen.get(conn.envId)?.node ?? null, at: conn.lastSeen };
  seen.set(conn.envId, now);
  keep(seenKey(conn.envId), JSON.stringify(now));
}

function putWorkspaces(envId: string, list: Workspace[]) {
  holders.put(envId, list);
  for (const workspace of list) registerPath(envId, workspace);
}

/** True when they changed. This Mac's are always asked for, so only a remote's are written down. */
function storeCache(envId: string, list: Workspace[]): boolean {
  const before = JSON.stringify(holders.list(envId));
  putWorkspaces(envId, list);
  const after = JSON.stringify(holders.list(envId));
  if (before === after) return false;
  if (envId !== LOCAL) keep(cacheKey(envId), after);
  return true;
}

function wsUrl(row: RemoteEnv): string {
  const host = row.host.includes(":") && !row.host.startsWith("[") ? `[${row.host}]` : row.host;
  return `ws://${host}:${row.port}`;
}

function wire(conn: Connection) {
  let before = conn.status;
  conn.onEvent = (event, payload) => {
    noteEvent(conn.envId, event, payload);
    // The rail reads another machine's workspaces from the cache: it is brought up to date first.
    if (event === "workspace-changed" && conn.envId !== LOCAL) void pullWorkspaces(conn);
    if (event === "central-registry") void pullShared(conn);
    if (event === "workspaces-joined") join(payload as CentralJoinPair);
    for (const listener of listeners.get(event) ?? []) listener(payload, conn.envId);
  };
  conn.onReconnect = () => {
    const here: Here = (sessionId) => envOfSession(sessionId) === conn.envId;
    for (const hook of reconnectHooks) hook(here);
  };
  conn.onHello = (hello) => {
    if (conn.envId === LOCAL) {
      localProtocol = hello.protocol;
      for (const other of connections.values()) checkProtocol(other);
    } else {
      checkProtocol(conn);
    }
    holders.setNode(conn.envId, conn.node);
    noteSeen(conn);
    void pullInfo(conn);
    void pullShared(conn);
    if (conn.envId !== LOCAL) void pullWorkspaces(conn);
    // After this message is handled: a hook reads the link with its protocol checked.
    queueMicrotask(() => {
      for (const hook of connectedHooks) hook(conn.envId);
    });
  };
  conn.onChange = () => {
    const now = conn.status;
    if (conn.envId !== LOCAL && now !== before) drops.status(conn.envId, now === "online", conn.ever);
    if (conn.envId !== LOCAL && now === "offline") revive(conn);
    const turned = now !== before && (now === "online" || before === "online");
    if (turned && before === "online") noteSeen(conn);
    before = now;
    publish();
    // A workspace's folder can be on another machine that is on.
    if (turned && conn.envId !== LOCAL) changed();
  };
}

/**
 * A machine that does not answer may be up with its crewd stopped: main
 * checks over ssh, starts it, and the link tries again at once. Main keeps
 * this to once a minute per machine, so every failed retry can ask.
 */
function revive(conn: Connection) {
  const host = machinesHost();
  if (!host?.revive) return;
  void host
    .revive(conn.envId)
    .then((started) => {
      if (started) conn.wake();
    })
    .catch(() => {});
}

function checkProtocol(conn: Connection) {
  if (conn.envId === LOCAL || localProtocol === null || conn.protocol === null) return;
  const mismatch = conn.protocol !== localProtocol;
  if (mismatch === conn.mismatch) return;
  conn.mismatch = mismatch;
  publish();
}

async function pullInfo(conn: Connection) {
  if (conn.mismatch) return;
  try {
    const next = await conn.request<MachineInfo>("daemon_info", {});
    infos.set(conn.envId, next);
    publish();
  } catch {
    // The next hello asks again.
  }
}

let asks = 0;
/** By machine, the last of the asks for its workspaces that was answered. */
const answered = new Map<string, number>();

/** A machine's workspaces. It answers each ask on its own, so an old answer can come after a newer one: then what is held stands. */
async function askWorkspaces(conn: Connection): Promise<Workspace[]> {
  const ask = ++asks;
  const list = await conn.request<Workspace[]>("workspace_list", {});
  if (ask < (answered.get(conn.envId) ?? 0)) return holders.list(conn.envId);
  answered.set(conn.envId, ask);
  return list;
}

async function pullWorkspaces(conn: Connection) {
  if (conn.mismatch) return;
  try {
    const list = await askWorkspaces(conn);
    listed.add(conn.envId);
    if (storeCache(conn.envId, list)) changed();
  } catch {
    // Offline again already; the cache stands.
  }
}

/** Who keeps the machine's list of workspaces, and with it the ids and the rows it answers with. */
async function pullShared(conn: Connection) {
  if (conn.mismatch) return;
  const before = JSON.stringify(holders.sharedBy(conn.envId));
  try {
    const status = conn.caps.includes(REGISTRY) ? await conn.request<CentralStatus>("central_status", {}) : null;
    holders.setShared(conn.envId, status);
  } catch {
    // The next hello asks again.
    return;
  }
  if (conn.envId !== LOCAL) await pullWorkspaces(conn);
  if (conn.envId === LOCAL || JSON.stringify(holders.sharedBy(conn.envId)) !== before) changed();
}

function changed() {
  for (const watcher of linkWatchers) watcher();
  for (const watcher of workspaceWatchers) watcher();
}

function publish() {
  snapshot = [...connections.values()].map((conn) => {
    const machine = infos.get(conn.envId) ?? null;
    const row = rows.get(conn.envId);
    return {
      id: conn.envId,
      name: conn.envId === LOCAL ? "This Mac" : (row?.name ?? conn.envId),
      status: conn.status,
      error: conn.error,
      latency: conn.latency,
      lastSeen: conn.lastSeen ?? seen.get(conn.envId)?.at ?? null,
      mismatch: conn.mismatch,
      version: machine?.version ?? conn.version,
      home: machine?.home ?? null,
      socksPort: machine?.socksPort ?? null,
      host: row?.host ?? null,
      user: row?.user ?? null,
      port: row?.port ?? null,
      ssh: row?.ssh || null,
      info: machine,
    };
  });
  for (const watcher of linkWatchers) watcher();
}

/**
 * This Mac's workspaces and every remote's, in the rail's saved order. A remote
 * that is not online answers from its cache, so a machine that is off or slow
 * never holds up the window; `onWorkspacesChanged` fires once it answers.
 */
async function listAllWorkspaces(): Promise<Workspace[]> {
  // The order and this computer's list are on their way while the address book comes; the answer waits for all three.
  const [saved, localRows] = await Promise.all([readOrder(), askWorkspaces(local), bootRemotes().catch(() => {})]);
  const order = saved ?? [];
  noteRenumbered(holders.list(LOCAL), localRows);
  if (storeCache(LOCAL, localRows)) for (const watcher of linkWatchers) watcher();
  // Without the order that is kept, or the address book, what is missing is not known.
  const fresh = saved !== null && (remotesKnown || !machinesHost()) && [...connections].every(([env, conn]) => env === LOCAL || conn.ready);
  const byId = new Map(holders.merged().map((row) => [row.id, row]));
  const sorted: Workspace[] = [];
  for (const was of order) {
    const id = renumbered.get(was) ?? was;
    const row = byId.get(id);
    if (!row) continue;
    sorted.push(row);
    byId.delete(id);
  }
  for (const row of byId.values()) sorted.push(row);
  // Only a full answer rewrites the order: a machine still connecting keeps its places.
  const next = sorted.map((row) => row.id);
  if (fresh && next.join("\n") !== order.join("\n")) {
    void local.request("state_set", { key: RAIL_ORDER, value: JSON.stringify(next) }).catch(() => {});
  }
  return sorted;
}

/**
 * This Mac's workspaces take the ids of the list it starts to share (Home's
 * is the same on every machine), and their own again when it stops. The
 * folder says which is which.
 */
const renumbered = new Map<string, string>();

function noteRenumbered(before: Workspace[], after: Workspace[]) {
  const ids = new Set(after.map((row) => row.id));
  const byPath = new Map(after.map((row) => [row.path, row.id]));
  for (const { id, path } of before) {
    const now = path && !ids.has(id) ? byPath.get(path) : undefined;
    if (!now) continue;
    renumbered.set(id, now);
    renumbered.delete(now);
  }
}

/** The id a workspace of this Mac goes by now, when it changed since the window opened. */
export function newIdOf(workspaceId: string): string | null {
  return renumbered.get(workspaceId) ?? null;
}

/** Two workspaces are one: what the window has of `from` is of `into`, on every machine, also one that is off. */
function join({ from, into }: CentralJoinPair) {
  for (const [was, now] of renumbered) if (now === from) renumbered.set(was, into);
  renumbered.set(from, into);
  renumbered.delete(into);
  holders.join(from, into);
  kept.join(from, into);
  // Its machines still list it until they hear.
  for (const env of connections.keys()) storeCache(env, holders.list(env).filter((row) => row.id !== from));
  changed();
}

/** Nothing when it could not be read, which is not an empty one. */
async function readOrder(): Promise<string[] | null> {
  const raw = await local.request<string | null>("state_get", { key: RAIL_ORDER }).catch(() => undefined);
  if (raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Every connection that can answer now. A remote that is down adds nothing and fails nothing. */
async function fan<T>(method: string, params: object, empty: T): Promise<[string, T][]> {
  await bootRemotes().catch(() => {});
  return Promise.all(
    [...connections.entries()].map(async ([env, conn]): Promise<[string, T]> => {
      if (env !== LOCAL && (!conn.ready || conn.mismatch)) return [env, empty];
      try {
        return [env, await withTimeout(conn.request<T>(method, params), env === LOCAL ? 30_000 : 6_000)];
      } catch (error) {
        if (env === LOCAL) throw error;
        return [env, empty];
      }
    }),
  );
}

async function listAllRoutines(): Promise<unknown[]> {
  const lists = await fan<unknown[]>("routine_list", {}, []);
  for (const [env, list] of lists) for (const row of list) rememberRoutine(env, row);
  return lists.flatMap(([, list]) => list);
}

async function fanNumbers(method: string, params: object): Promise<number> {
  const values = await fan<number>(method, params, 0);
  return values.reduce((sum, [, value]) => sum + value, 0);
}

async function fanStrings(method: string, params: object): Promise<string[]> {
  return (await fan<string[]>(method, params, [])).flatMap(([, list]) => list);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error("The machine took too long to answer")), ms);
    work.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function remember(env: string, method: string, params: Record<string, unknown>, result: unknown) {
  if ((method === "workspace_create" || method === "workspace_create_new") && isWorkspace(result)) {
    const list = holders.list(env);
    if (!list.some((row) => row.id === result.id)) storeCache(env, [...list, result]);
  }
  const id = typeof params.id === "string" ? params.id : null;
  // Its folder is known there from the answer on, before the machine says anything.
  if (method === "workspace_prepare" && isWorkspace(result)) {
    if (storeCache(env, [...holders.list(env).filter((row) => row.id !== result.id), result])) changed();
  }
  if (id && method === "workspace_delete") {
    holders.forget(id);
    kept.forgetWorkspace(id);
    void local.request("state_delete", { key: START + id }).catch(() => {});
    // Every machine that hears of it later still lists it until then.
    for (const other of connections.keys()) storeCache(other, holders.list(other).filter((row) => row.id !== id));
  }
  if (id && method === "workspace_rename" && typeof params.name === "string") {
    const name = params.name;
    storeCache(env, holders.list(env).map((row) => (row.id === id ? { ...row, name } : row)));
  }
  if (method === "session_create" || method === "session_get" || method === "session_update") {
    if (isSession(result)) {
      registerSession(env, result);
      if (env !== LOCAL) kept.heard(env, result);
    }
  }
  if (method === "session_list" && Array.isArray(result)) {
    const list = result.filter(isSession);
    for (const row of list) registerSession(env, row);
    if (env !== LOCAL && typeof params.workspaceId === "string") kept.put(env, params.workspaceId, list);
  }
  if (method === "worktree_list" && Array.isArray(result)) {
    for (const row of result) {
      if (isRecord(row) && typeof row.path === "string") pathEnv.set(row.path, env);
    }
  }
  if (method === "worktree_add" && isRecord(result) && typeof result.path === "string") pathEnv.set(result.path, env);
  if (method === "routine_upsert") rememberRoutine(env, result);
  if (method.startsWith("process_")) {
    for (const row of Array.isArray(result) ? result : [result]) if (isProcess(row)) processEnv.set(row.id, env);
  }
}

function registerPath(env: string, row: { path: string }) {
  // No folder there yet: an empty path would hold every path.
  if (row.path) pathEnv.set(row.path, env);
}

function registerSession(env: string, row: { id: string }) {
  sessionEnv.set(row.id, env);
}

function rememberRoutine(env: string, row: unknown) {
  if (!isRecord(row)) return;
  const routine = isRecord(row.routine) ? row.routine : row;
  if (typeof routine.id === "string") routineEnv.set(routine.id, env);
  if (isSession(row.session)) registerSession(env, row.session);
}

function noteEvent(env: string, event: string, payload: unknown) {
  if (event === "process-changed" && isProcess(payload)) processEnv.set(payload.id, env);
  if (event === "sessions-deleted" && env !== LOCAL) kept.remove(env, (payload as SessionsDeleted).ids);
  if (event !== "session-created" && event !== "session-updated") return;
  if (!isRecord(payload) || !isSession(payload.session)) return;
  registerSession(env, payload.session);
  if (env !== LOCAL) kept.heard(env, payload.session);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function isWorkspace(value: unknown): value is Workspace {
  return isRecord(value) && typeof value.id === "string" && typeof value.path === "string" && typeof value.name === "string";
}

function isSession(value: unknown): value is Session {
  return isRecord(value) && typeof value.id === "string" && typeof value.workspaceId === "string";
}

function isProcess(value: unknown): value is { id: string; runs: unknown[] } {
  return isRecord(value) && typeof value.id === "string" && Array.isArray(value.runs);
}
