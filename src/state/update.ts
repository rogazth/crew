import { create } from "zustand";
import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import { appInfo, updateHost } from "../lib/host";
import type { AppInfo } from "../lib/appInfo";
import { ON_PHONE, phoneReleases } from "../lib/phoneHost";
import type { Process, PtyEntry, WindowSnapshot } from "../lib/protocol";
import { releaseReader } from "../lib/releases";
import { isOn, standingOf } from "../lib/services";
import type { ReleaseList, UpdatePhase, UpdateState } from "../lib/update";
import { workingOn } from "./machineWork";
import { openSettings } from "./settings";

/** What an update that failed was at. */
export type Failed = "check" | "download";

type Update = {
  /** Null where the app does not update itself: a phone, a page. */
  now: UpdateState | null;
  failed: Failed;
  /** The build that runs. Null outside the desktop app. */
  app: AppInfo | null;
};
export const useUpdate = create<Update>()(() => ({ now: null, failed: "check", app: null }));

const FETCHING: readonly UpdatePhase["phase"][] = ["available", "downloading", "staging"];

/** Main says only that it failed: what it was at is known by what it did before. */
export const failedAt = (before: UpdatePhase["phase"] | undefined): Failed => (before && FETCHING.includes(before) ? "download" : "check");

function take(now: UpdateState) {
  const { now: before, failed } = useUpdate.getState();
  useUpdate.setState({ now, failed: now.phase === "error" && before?.phase !== "error" ? failedAt(before?.phase) : failed });
}

/** Whether this build can be updated: one made here would turn into the published one, on its data. */
export const canUpdate = ({ now, app }: Pick<Update, "now" | "app">): boolean => now !== null && now.phase !== "unpackaged" && (app?.release === true || now.phase !== "idle");

/** Hears of updates from the start, and goes to About when the menu asks for a check, which main does. */
export function startUpdates() {
  const host = updateHost();
  if (!host) return;
  host.onState(take);
  host.onShow(() => openSettings("about"));
  // What main says meanwhile is newer.
  void host.current().then((now) => useUpdate.getState().now ?? take(now), () => {});
  void appInfo().then((app) => useUpdate.setState({ app }), () => {});
}

export const checkForUpdates = () => void updateHost()?.check();
export const restartToUpdate = () => void updateHost()?.restart();

/** What is at work here. */
export type AtWork = { chats: number; services: number; terminals: number };

export function atWorkIn(chats: number, processes: readonly Process[], terminals: readonly PtyEntry[]): AtWork {
  return {
    chats,
    services: processes.flatMap(({ runs }) => runs).filter((run) => isOn(standingOf(run))).length,
    terminals: terminals.filter(({ busy }) => busy).length,
  };
}

export async function atWorkHere(): Promise<AtWork> {
  const [chats, all, terminals] = await Promise.all([
    workingOn(LOCAL),
    client.request<WindowSnapshot>("window_snapshot", {}, LOCAL).then(({ processes }) => Object.values(processes).flat(), () => []),
    client.request<PtyEntry[]>("pty_list", {}, LOCAL).catch(() => []),
  ]);
  return atWorkIn(chats, all, terminals);
}

const counted = (count: number, one: string) => (count === 1 ? `a ${one}` : `${count} ${one}s`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What the restart does to what is at work; null with nothing. The app starts its background service anew, at its own version: that one takes its
 *  open turns up again (TurnHost::resume_interrupted), and starts no service nor terminal by itself. */
export function cutBy({ chats, services, terminals }: AtWork): string | null {
  const stops = [services > 0 && counted(services, "service"), terminals > 0 && counted(terminals, "terminal")].filter((some) => some !== false);
  const said = [
    chats > 0 && `${capital(counted(chats, "chat"))} ${chats === 1 ? "pauses, and carries on by itself." : "pause, and carry on by themselves."}`,
    stops.length > 0 && `${capital(stops.join(" and "))} ${services + terminals === 1 ? "stops, and won’t start again by itself." : "stop, and won’t start again by themselves."}`,
  ].filter((some) => some !== false);
  return said.length > 0 ? said.join(" ") : null;
}

/** The published versions; `failed` with none to show. Null until they come. */
export const useReleases = create<{ read: ReleaseList | "failed" | null }>()(() => ({ read: null }));

/** In development the page asks for itself. */
const direct = import.meta.env.DEV ? releaseReader() : null;
const ask = () => updateHost()?.releases() ?? (ON_PHONE ? phoneReleases() : direct?.());

/** Those that came stay while they are asked for again. */
export async function readReleases() {
  const list = await Promise.resolve(ask()).catch(() => undefined);
  const { read } = useReleases.getState();
  if (list && list.releases.length > 0) useReleases.setState({ read: list });
  else if (!read) useReleases.setState({ read: "failed" });
}
export function retryReleases() {
  useReleases.setState({ read: null });
  void readReleases();
}
