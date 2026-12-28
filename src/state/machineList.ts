import { useEffect, useState, useSyncExternalStore } from "react";
import { envsOf, getLinks, isOnMachine, linkOf, LOCAL, subscribeLinks, type EnvLink } from "../lib/client/registry";
import { isOff, lastSeenText, whereOf } from "../lib/envText";
import { compareVersions } from "../lib/remotes";
import { findKeeper, keeperOf } from "./connectors";
import { isHere, machineName } from "./machines";
import { useLooks } from "./looks";
import { useWorkspaces } from "./workspaces";

/** One of the person's machines, as it is now. */
export type MachineNow = {
  id: string;
  name: string;
  local: boolean;
  standing: "on" | "off" | "connecting" | "old";
  /** Whether it can be reached. */
  how: string;
  /** The same, and what it runs. */
  line: string;
  version: string | null;
  /** The Crew it could have, when its own is behind. */
  newer: string | null;
  /** How this computer gets to it. */
  where: string;
  os: string | null;
  /** Why it can't be reached, as it was said. */
  error: string | null;
};

function nowOf(link: EnvLink): MachineNow {
  const own = linkOf(LOCAL)?.version ?? null;
  const local = link.id === LOCAL;
  const ahead = own && link.version ? compareVersions(own, link.version) : 0;
  const newer = !local && own && (ahead > 0 || (link.mismatch && ahead >= 0)) ? own : null;
  const standing = link.mismatch ? "old" : local || link.status === "online" ? "on" : link.status === "connecting" ? "connecting" : "off";
  const seen = isOff(link) ? lastSeenText(link) : null;
  const runs = link.version ? `version ${link.version}` : null;
  const how = standing === "old" ? "Can’t be used" : standing === "off" ? (seen ? `Off, ${seen}` : "Off") : standing === "connecting" ? "Connecting" : "On";
  // Of one that is off, that is enough.
  const line = standing === "off" || standing === "connecting" || !runs ? how : local ? `V${runs.slice(1)}` : `${how}, ${runs}`;
  return { id: link.id, name: machineName(link.id), local, standing, how, line, version: link.version, newer, where: whereOf(link), os: link.info?.os ?? null, error: isOff(link) && !link.mismatch ? link.error : null };
}

const listNow = (): MachineNow[] =>
  getLinks()
    .map(nowOf)
    .sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));

/** Every machine the person has added, this window's own first. */
export function useMachineList(): MachineNow[] {
  const key = useSyncExternalStore(subscribeLinks, () => JSON.stringify(listNow()));
  return JSON.parse(key) as MachineNow[];
}

/** The same as Settings show it, where they can be looked at another way (Preview). */
export function useMachinesSeen(): MachineNow[] {
  const all = useMachineList();
  const seen = useLooks((state) => state.seen);
  return seen ? [...all.filter(({ local }) => local), ...seen.others] : all;
}

/** Whether the window's own machine is the computer it is seen on. One that is called so does not need it said. */
export function useSaidHere(): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    let left = false;
    void isHere(LOCAL).then((is) => !left && setHere(is && machineName(LOCAL) !== "This Mac"));
    return () => void (left = true);
  }, []);
  return here;
}

/** The machine that keeps the list of workspaces and the connectors this one uses; null until it is known. */
export function useKeeper(): string | null {
  const [keeper, setKeeper] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    void findKeeper(LOCAL).then(
      (found) => !left && setKeeper(found.keeper),
      // It is off, and still the one.
      () => !left && setKeeper(keeperOf(LOCAL)),
    );
    return () => void (left = true);
  }, []);
  const seen = useLooks((state) => state.seen?.central);
  return seen ?? keeper;
}
export const useKeeps = (envId: string): boolean => useKeeper() === envId;

/** The same, where there is another it could be. */
export function useIsCentral(envId: string): boolean {
  const several = useMachinesSeen().length > 1;
  return useKeeps(envId) && several;
}

/** The workspaces that are on a machine, but for Home, which is on every one. */
export function useWorkspacesOn(envId: string) {
  const list = useWorkspaces((state) => state.list);
  const on = useSyncExternalStore(subscribeLinks, () =>
    useWorkspaces
      .getState()
      .list.flatMap(({ id, home }) => (!home && envsOf(id).includes(envId) && isOnMachine(id, envId) ? id : []))
      .join("\n"),
  ).split("\n");
  return list.filter(({ id }) => on.includes(id));
}
