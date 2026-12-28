import { create } from "zustand";
import { client } from "../lib/client";
import { popularApps, type App } from "../lib/popularApps";
import type { BuiltinConnector } from "../lib/protocol";
import { keeperOf } from "./connectors";

/** What can be connected in a press, by the machine that would keep it. Missing until that machine has said what it builds in. */
const useApps = create<Record<string, App[]>>()(() => ({}));
export const usePopularApps = (envId: string): App[] | undefined => useApps((apps) => apps[keeperOf(envId)]);

const asked = new Set<string>();
export function readPopularApps(envId: string) {
  const keeper = keeperOf(envId);
  if (asked.has(keeper)) return;
  asked.add(keeper);
  // An older crewd builds none in.
  void client.request<BuiltinConnector[]>("builtin_list", {}, keeper).then(
    (builtins) => useApps.setState({ [keeper]: popularApps(builtins) }),
    () => useApps.setState({ [keeper]: popularApps([]) }),
  );
}
