import { create } from "zustand";
import { persist } from "./persist";
import { client } from "../lib/client";
import type { PtyEntry } from "../lib/protocol";
import { folderName } from "../lib/terminalText";
import { openTab, terminalTab, type TabSide } from "./tabs";
import { openBehind } from "./tabsBehind";
import { idOf, keptOf, keyOf, onTerminalClosed, useTerminals, type KeptTerminal } from "./terminals";
import { useTerminalTabs } from "./terminalTabs";

/** Terminals of a workspace that run with no tab anywhere, as after what a window keeps was cleared. By the one that was opened there, which says it. */
export const useLeft = create<Record<string, readonly PtyEntry[]>>()(() => ({}));

/** Those the person was told of and let be. */
const useLetBe = create<{ ids: string[] }>()(persist(() => ({ ids: [] as string[] }), { name: "crew:terminals-left", version: 1 }));
const MOST = 200;

/** The ones in what a machine says it runs that are nobody's: of that workspace, with no window on them and no tab here. */
export function leftIn(entries: readonly PtyEntry[], workspaceId: string, isOurs: (id: string) => boolean): PtyEntry[] {
  return entries.filter((entry) => entry.workspaceId === workspaceId && entry.unattendedSince !== null && idOf(entry.id) !== null && !isOurs(idOf(entry.id)!));
}

/** A new terminal looks for those that were left where it is. One whose crewd can't say finds none. */
export async function lookForLeft(id: string) {
  const { workspaceId, envId } = keptOf(id)!;
  const entries = await client.request<PtyEntry[]>("pty_list", {}, envId).catch(() => []);
  const letBe = useLetBe.getState().ids;
  const isOurs = (one: string) => keptOf(one) !== undefined || letBe.includes(one) || useTerminals.getState().owed.some((owe) => idOf(owe.id) === one);
  const left = leftIn(entries, workspaceId, isOurs);
  if (left.length > 0 && keptOf(id)) useLeft.setState({ [id]: left });
}

const drop = (id: string) => useLeft.setState(({ [id]: _, ...rest }) => rest, true);
onTerminalClosed(drop);

/** They run on, and are not spoken of again. */
export function letBe(id: string) {
  const ids = (useLeft.getState()[id] ?? []).map((entry) => idOf(entry.id)!);
  useLetBe.setState((held) => ({ ids: [...held.ids, ...ids].slice(-MOST) }));
  drop(id);
}

/** Brings each back as a tab beside the one that said it, and goes to the first. */
export function openLeft(workspaceId: string, side: TabSide, id: string) {
  const { envId } = keptOf(id)!;
  const entries = (useLeft.getState()[id] ?? []).filter((entry) => !keptOf(idOf(entry.id)!));
  drop(id);
  // One at a time: one that is kept and has no tab is one that was closed, and is ended.
  for (const { id: pty, pid, program, folder } of entries) {
    const one = idOf(pty)!;
    const title = program ?? folderName(folder ?? "");
    const kept: KeptTerminal = { workspaceId, envId, folder: folder ?? "", pid, up: true, grid: { cols: 80, rows: 24 }, modes: "", title };
    useTerminals.setState((state) => ({ kept: { ...state.kept, [one]: kept } }));
    useTerminalTabs.setState(({ titles }) => ({ titles: { ...titles, [one]: title } }));
    openBehind(workspaceId, terminalTab(one), keyOf(id));
  }
  const [first] = entries;
  if (first) openTab(workspaceId, terminalTab(idOf(first.id)!), side);
}
