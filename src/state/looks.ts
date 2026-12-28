import { create } from "zustand";
import { PRETENDS } from "../lib/pretend";
import type { InstallStep, RemoteEnv, Tailnet } from "../lib/remotes";
import type { MachineNow } from "./machineList";

/** How the person's machines and their Tailscale are looked at: as they are, or as one of the ways they could be, to see its screens. */
export type Look = "real" | "three" | "alone" | "looking" | "missing" | "signedOut" | "https" | "ready" | "phones" | "centralOff" | "unfinished";

/** What there is instead. The window's own machine is always the real one. */
type Seen = {
  others: readonly MachineNow[];
  /** Who is Central, by its id. */
  central: string;
  /** Null: it is still being looked for. */
  tailnet: Tailnet | null;
};

type Looks = {
  look: Look;
  /** Null: all as it is. */
  seen: Seen | null;
  /** Null in a release, which has no other look. */
  acts: { show(look: Look): void; /** What is done to one of those machines, which is not there. */ machine(id: string, work: "restart" | "update" | "remove" | { name: string }): Promise<boolean>; /** Sets one up that is in that Tailscale. */ install(target: { name: string; ip: string; os: string }, say: (step: InstallStep) => void): Promise<RemoteEnv>; /** Tailscale was got, or signed in to. */ join(): void; /** One more gets into that Tailscale, in a while. `machine`: a computer. */ more(machine: boolean): void } | null;
};

export const useLooks = create<Looks>()(() => ({ look: "real", seen: null, acts: null }));

if (PRETENDS) void import("./looks.pretend").then(({ begin }) => begin());

/** Who phones are asked of while it is looked at another way: nobody, so nothing real is turned on or off. */
export const NOBODY = "looked";

/** What does things to that machine, if it is only there to be looked at. */
export const actsOn = (envId: string) => {
  const { seen, acts } = useLooks.getState();
  return seen?.others.some(({ id }) => id === envId) ? acts : null;
};
