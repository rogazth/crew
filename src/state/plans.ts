import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { client } from "../lib/client";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import { plansLeft, type Left } from "../lib/plans";
import { PRETENDS } from "../lib/pretend";
import type { PlanUsage, UsageSnapshot } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";

/** What each machine last read of its providers' plans. It reads them itself, as turns end: here they are only asked for. */
export const usePlans = create<Record<string, readonly PlanUsage[]>>()(() => ({}));

/** Where what is acted out is kept, beside what machines read. */
export const ACTED = "acted";

const NONE: readonly PlanUsage[] = [];
const put = (envId: string, readings: readonly PlanUsage[]) => {
  if (JSON.stringify(usePlans.getState()[envId]) !== JSON.stringify(readings)) usePlans.setState({ [envId]: readings });
};
const read = (envId: string) =>
  client.request<UsageSnapshot>("usage_read", {}, envId).then(
    ({ readings }) => put(envId, readings),
    () => put(envId, usePlans.getState()[envId] ?? NONE),
  );

/** The workspaces on screen, once for each that watches. */
const watched: string[] = [];
/** Asked since they last came to answer: from then on they tell of each change. */
const asked = new Set<string>();
let hears = false;

function look() {
  for (const envId of asked) if (machineAnswers(envId) !== "yes") asked.delete(envId);
  for (const envId of new Set(watched.flatMap(envsOf))) {
    if (asked.has(envId) || machineAnswers(envId) !== "yes") continue;
    asked.add(envId);
    void read(envId);
  }
}

/** Keeps those of a workspace's machines current while they are on screen, however many show them: each machine is asked once. The answer ends it. */
export function watchPlans(workspaceId: string): () => void {
  if (!hears) {
    hears = true;
    subscribeLinks(look);
    client.on("usage-changed", (payload, envId) => put(envId, (payload as UsageSnapshot).readings));
    if (PRETENDS) void import("./plans.pretend").then(({ begin }) => begin(usePlans));
  }
  watched.push(workspaceId);
  look();
  return () => void watched.splice(watched.indexOf(workspaceId), 1);
}

/** What is left of the plans that the workspace's machines are signed in to. */
export function useLeft(workspaceId: string, now: number): Left[] {
  const read = usePlans(useShallow((state) => envsOf(workspaceId).map((envId) => state[envId])));
  const acted = usePlans((state) => (PRETENDS ? state[ACTED] : undefined)) ?? NONE;
  const real = read.flatMap((readings) => readings ?? []);
  // Never beside real ones: only where a machine answered that it has none.
  return plansLeft(real.length === 0 && read.some(Boolean) ? acted : real, now);
}
