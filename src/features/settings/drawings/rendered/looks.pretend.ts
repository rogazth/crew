import { create } from "zustand";
import { persist } from "../../../../state/persist";

/** The ways the drawings of Devices can be made, to choose one: the solids of Things.tsx lit, or the same things straight from the front. */
export type Made = "soft" | "front";
export const useMade = create<{ made: Made }>()(persist(() => ({ made: "soft" as Made }), { name: "crew:drawings-lit" }));
