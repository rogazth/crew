import { useSyncExternalStore } from "react";
import { linkOf, LOCAL, subscribeLinks } from "../lib/client/registry";
import { machineName } from "./machines";

/**
 * What is known of a machine that does not answer. `off`: the one that serves this window answers, and that one does not. With that one
 * gone too, or with a Crew this window can't talk to, only that it can't be reached. `alone`: this device has no network at all.
 */
export type Away = "off" | "unreached" | "alone";

export function awayOf(envId: string): Away {
  if (navigator.onLine === false) return "alone";
  if (envId === LOCAL || linkOf(envId)?.mismatch || linkOf(LOCAL)?.status !== "online") return "unreached";
  return "off";
}

const all = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Says it of the machines that do not answer: the one place that words it. */
export function awayText(...envIds: readonly string[]): string {
  const of = (away: Away) => envIds.filter((envId) => awayOf(envId) === away).map(machineName);
  if (of("alone").length > 0) return "No connection";
  const [unreached, off] = [of("unreached"), of("off")];
  const parts = [unreached.length > 0 && `Can’t reach ${all(unreached)}`, off.length > 0 && `${all(off)} ${off.length > 1 ? "are" : "is"} off`];
  return parts.filter(Boolean).join(", and ");
}

/** The network of this device changes what is said, and moves no link by itself. */
export function hearAway(listener: () => void): () => void {
  const stop = subscribeLinks(listener);
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    stop();
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

/** The same, kept current; null for none. */
export const useAway = (envIds: readonly string[]): string | null => useSyncExternalStore(hearAway, () => (envIds.length > 0 ? awayText(...envIds) : null));
