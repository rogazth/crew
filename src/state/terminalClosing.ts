import { create } from "zustand";
import { linkOf } from "../lib/client/registry";
import { lookAt } from "../lib/terminalShell";
import { closeTab, holdClosing, selectTab, type CloseAct, type Tab, type TabSide } from "./tabs";
import { atWorkIn, keepTerminal, keptOf, keyOf, placeOf, stageOf } from "./terminals";

/** What holds a terminal that was asked to close: its machine has yet to say what runs in it, or something does. `sure`: its machine said so. `program`: null when it has no name to give, as what runs behind the shell. */
export type Asking = { is: "looking" } | { is: "running"; sure: boolean; program: string | null };

/** The terminals that wait for the person to say whether they close, by their id. */
export const useAsking = create<Record<string, Asking>>()(() => ({}));

/** A machine that says it sooner than this is waited for with no word. */
const AT_ONCE = 200;

/** Those whose machine is being asked what runs in them, and which time that is. */
const looking = new Map<string, symbol>();
/** Those that may go now. */
const free = new Set<string>();

export function stopAsking(id: string) {
  looking.delete(id);
  useAsking.setState(({ [id]: _, ...rest }) => rest, true);
}

/** Closes a terminal, whatever runs in it. */
export function closeTerminal(workspaceId: string, side: TabSide, id: string) {
  stopAsking(id);
  free.add(id);
  closeTab(workspaceId, side, keyOf(id));
  free.delete(id);
}

/** A terminal that has something running, or may, asks first, in its own page. Closed again while it asks, it goes. */
function hold(workspaceId: string, side: TabSide, tab: Tab, { answers }: CloseAct): boolean {
  if (tab.kind !== "terminal") return false;
  const id = tab.terminalId;
  const { used, idle } = atWorkIn(id);
  if (!keptOf(id)?.up || free.has(id) || !used || idle) return false;
  if (answers && useAsking.getState()[id]?.is === "running") return stopAsking(id), false;
  if (!looking.has(id)) void look(workspaceId, side, id);
  return true;
}

async function look(workspaceId: string, side: TabSide, id: string) {
  const kept = keptOf(id)!;
  const before = atWorkIn(id);
  const ask = (asking: Asking) => {
    useAsking.setState({ [id]: asking });
    selectTab(workspaceId, side, keyOf(id));
  };
  // Nobody can say now, and waiting would not tell more.
  if (linkOf(kept.envId)?.status !== "online" || stageOf(id)?.is === "away") return ask({ is: "running", sure: false, program: before.program });

  const turn = Symbol();
  looking.set(id, turn);
  const sign = setTimeout(() => ask({ is: "looking" }), AT_ONCE);
  const found = await lookAt(placeOf(id, kept), kept.pid).catch(() => null);
  clearTimeout(sign);
  // They said something meanwhile.
  if (looking.get(id) !== turn) return;
  looking.delete(id);
  // Another one opened from this tab, once it is back, starts where this one was.
  if (found?.folder) keepTerminal(id, { folder: found.folder });
  if (!keptOf(id)?.up) return stopAsking(id);
  if (found && !found.busy && (atWorkIn(id) === before || atWorkIn(id).idle)) return closeTerminal(workspaceId, side, id);
  ask({ is: "running", sure: found?.busy ?? false, program: found?.program?.trim() || atWorkIn(id).program });
}

export const startTerminalClosing = () => holdClosing(hold);
