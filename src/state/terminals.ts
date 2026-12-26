import { create } from "zustand";
import { persist } from "./persist";
import { client } from "../lib/client";
import { envOf, machineOfSession, onConnected, workspaceOn } from "../lib/client/registry";
import type { PtyExit } from "../lib/protocol";
import type { Grid } from "../lib/terminalModes";
import type { Place } from "../lib/terminalWire";
import { useSessions } from "./sessions";
import { closeTab, sideOf, useTabs, type Sides, type TabSide } from "./tabs";
import { useTerminalTabs } from "./terminalTabs";

/** A terminal as it is kept: enough for a window that opens again to find its shell, and for a tab that comes back to start another there. */
export type KeptTerminal = {
  workspaceId: string;
  envId: string;
  /** Where its shell starts. Empty: the workspace's folder, which its machine has yet to make. */
  folder: string;
  /** The shell's process, once it has said it. */
  pid: number | null;
  /** A shell was started, and nobody has said it is over. */
  up: boolean;
  grid: Grid;
  /** What sets the screen as its programs had it, for when the start of what they printed is gone (lib/terminalModes.ts). */
  modes: string;
  title: string;
};

type Terminals = {
  kept: Record<string, KeptTerminal>;
  /** Shells of closed tabs that a machine that was off has yet to end. */
  owed: { id: string; envId: string }[];
  /** For who listens to the screen. */
  aloud: boolean;
};

/** The terminals of the tabs there are, and of the closed ones that can come back. */
export const useTerminals = create<Terminals>()(persist((): Terminals => ({ kept: {}, owed: [], aloud: false }), { name: "crew:terminals", version: 1 }));

/** How a terminal is, for what its page says over the screen. */
export type Stage =
  | { is: "opening" }
  /** `making`: its machine is making the workspace's folder first. */
  | { is: "making" }
  | { is: "up" }
  | { is: "ended"; code: number | null }
  /** Its machine has no such shell: it restarted. */
  | { is: "gone" }
  | { is: "failed"; problem: string }
  | { is: "away" };

export const useStages = create<Record<string, Stage>>()(() => ({}));
export const stageOf = (id: string): Stage | undefined => useStages.getState()[id];
export const setStage = (id: string, stage: Stage) => useStages.setState({ [id]: stage });

export const keptOf = (id: string): KeptTerminal | undefined => useTerminals.getState().kept[id];

export function keepTerminal(id: string, changes: Partial<KeptTerminal>) {
  const held = keptOf(id);
  if (!held || Object.entries(changes).every(([key, value]) => held[key as keyof KeptTerminal] === value)) return;
  useTerminals.setState(({ kept }) => ({ kept: { ...kept, [id]: { ...held, ...changes } } }));
}

export const setAloud = (aloud: boolean) => useTerminals.setState({ aloud });

export const keyOf = (id: string) => `terminal:${id}`;

/** The chat beside a terminal: the open one of the other side, else the last one its own side had open. */
function chatBeside({ middle, right }: Sides, side: TabSide): string | null {
  const other = side === "middle" ? right : middle;
  const own = side === "middle" ? middle : right;
  const near = [other.tabs.find((tab) => tab.key === other.active), ...(own.trail ?? []).toReversed().map((key) => own.tabs.find((tab) => tab.key === key))];
  return near.flatMap((tab) => (tab?.kind === "session" ? tab.sessionId : []))[0] ?? null;
}

/** The terminal of that tab. A new one goes where the chat beside it works: its machine, and its worktree. */
export function terminalFor(workspaceId: string, id: string): KeptTerminal {
  const held = keptOf(id);
  if (held) return held;
  const sides = useTabs.getState().strips[workspaceId];
  const side = sides && sideOf(sides, keyOf(id));
  const chat = side ? chatBeside(sides, side) : null;
  const envId = (chat && machineOfSession(chat)) || envOf(workspaceId);
  const folder = (chat && useSessions.getState().rows[chat]?.worktree) || workspaceOn(workspaceId, envId)?.path || "";
  const made: KeptTerminal = { workspaceId, envId, folder, pid: null, up: false, grid: { cols: 80, rows: 24 }, modes: "", title: "" };
  useTerminals.setState(({ kept }) => ({ kept: { ...kept, [id]: made } }));
  return made;
}

/** Its name on its machine, and the way there. */
export function placeOf(id: string, { workspaceId, envId }: Pick<KeptTerminal, "workspaceId" | "envId">): Place {
  return { id: ptyOf(id), envId, route: `${workspaceId}/terminal#${envId}` };
}
const ptyOf = (id: string) => `terminal:${id}`;
/** The terminal that goes by that name on its machine. Null for what is not one of a tab. */
export const idOf = (pty: string): string | null => (pty.startsWith("terminal:") ? pty.slice("terminal:".length) : null);

const goneListeners = new Set<(id: string) => void>();
/** Hears of the terminals whose tab closed, once each. */
export function onTerminalClosed(listener: (id: string) => void) {
  goneListeners.add(listener);
}

/** What is known of what goes on in a terminal without asking its machine. */
type AtWork = {
  /** Something was run in it since it started. */
  used: boolean;
  /** What it runs now, by its name. */
  program: string | null;
  /** Its machine said that nothing runs, and no key since could have started something. */
  idle?: true;
};
const atWork = new Map<string, AtWork>();
/** One from before the window opened may have been used. */
export const atWorkIn = (id: string): AtWork => atWork.get(id) ?? { used: true, program: null };
export const setAtWork = (id: string, now: AtWork) => void atWork.set(id, now);

/** Those whose end was asked for with the last thing typed: how it ended says nothing then. */
const leaving = new Set<string>();
export function setLeaving(id: string, leaves: boolean) {
  if (leaves) leaving.add(id);
  else leaving.delete(id);
}

const LAST_WORDS = 120;

/** A shell is over. One that ended well takes its tab with it. */
export function terminalEnded(id: string, code: number | null) {
  const held = keptOf(id);
  if (!held?.up) return;
  keepTerminal(id, { up: false, pid: null, modes: "" });
  const well = code === 0 || leaving.delete(id);
  const sides = useTabs.getState().strips[held.workspaceId];
  const side = well && sides && sideOf(sides, keyOf(id));
  if (side) closeTab(held.workspaceId, side, keyOf(id));
  else setStage(id, { is: "ended", code });
}

/** Ends its shell. Its machine may be off: it is told once it is back. */
function end(id: string, envId: string) {
  const owe = { id: ptyOf(id), envId };
  useTerminals.setState(({ owed }) => ({ owed: [...owed, owe] }));
  void pay(owe);
}

const pay = (owe: Terminals["owed"][number]) =>
  client.request("pty_kill", { id: owe.id }, owe.envId).then(
    () => useTerminals.setState(({ owed }) => ({ owed: owed.filter(({ id }) => id !== owe.id) })),
    () => {},
  );

function idsIn(strips: Record<string, Sides>) {
  const open = new Map<string, string>();
  const closed = new Set<string>();
  for (const [workspaceId, { middle, right, reopen = [] }] of Object.entries(strips)) {
    for (const tab of [...middle.tabs, ...right.tabs]) if (tab.kind === "terminal") open.set(tab.terminalId, workspaceId);
    for (const { tab } of reopen) if (tab.kind === "terminal") closed.add(tab.terminalId);
  }
  return { open, closed };
}

/** Ends the shells of the tabs that closed, and forgets those that can't come back. */
function follow() {
  const { open, closed } = idsIn(useTabs.getState().strips);
  const { kept } = useTerminals.getState();
  const next: Record<string, KeptTerminal> = {};
  let changed = false;
  for (const [id, held] of Object.entries(kept)) {
    const workspaceId = open.get(id);
    if (workspaceId) {
      next[id] = workspaceId === held.workspaceId ? held : { ...held, workspaceId };
      changed ||= next[id] !== held;
      continue;
    }
    if (held.up) end(id, held.envId);
    if (held.up || stageOf(id)) {
      leaving.delete(id);
      atWork.delete(id);
      for (const listener of goneListeners) listener(id);
      useStages.setState(({ [id]: _, ...rest }) => rest, true);
    }
    changed ||= held.up || !closed.has(id);
    if (closed.has(id)) next[id] = held.up ? { ...held, up: false, pid: null, modes: "" } : held;
  }
  if (changed) useTerminals.setState({ kept: next });
}

/** What is kept of a terminal that has no tab, and that nobody closed, as after the tabs were lost: it runs on, and a new one says so (terminalsLeft.ts). */
function letGo() {
  const { open, closed } = idsIn(useTabs.getState().strips);
  useTerminals.setState(({ kept }) => ({ kept: Object.fromEntries(Object.entries(kept).filter(([id]) => open.has(id) || closed.has(id))) }));
}

export function startTerminals() {
  letGo();
  useTerminalTabs.setState({ titles: Object.fromEntries(Object.entries(useTerminals.getState().kept).map(([id, { title }]) => [id, title])) });
  follow();
  useTabs.subscribe((now, before) => {
    if (now.strips !== before.strips) follow();
  });
  client.on("pty-exit", (payload, envId) => {
    const { id, code } = payload as PtyExit;
    const own = idOf(id) ?? "";
    if (keptOf(own)?.envId !== envId) return;
    // Its last words come a little after this, and may say that it was asked to end.
    if (code === 0) terminalEnded(own, code);
    else setTimeout(() => terminalEnded(own, code), LAST_WORDS);
  });
  onConnected((envId) => {
    for (const owe of useTerminals.getState().owed) if (owe.envId === envId) void pay(owe);
  });
}
