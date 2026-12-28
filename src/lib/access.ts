import type { Autonomy } from "./types";

/** What an agent may do without asking. */
export const ACCESS = [
  { id: "auto", name: "Auto", icon: "auto", means: "Asks only before what is risky" },
  { id: "full", name: "Full access", icon: "full-access", means: "Never asks" },
] as const satisfies { id: Autonomy; name: string; icon: string; means: string }[];

/** An older machine may say a level Crew no longer has: that is never more than Auto. */
export const accessOf = (value: Autonomy) => ACCESS.find(({ id }) => id === value) ?? ACCESS[0];
