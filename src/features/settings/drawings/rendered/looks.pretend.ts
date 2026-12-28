import { create } from "zustand";
import { persist } from "../../../../state/persist";

/** The ways the drawings of Devices can be made, to choose one: drawn in isometry, the same solids lit, or things rendered by a model of pictures. */
export type Made = "isometric" | "soft" | "rendered";
export const useMade = create<{ made: Made }>()(persist(() => ({ made: "isometric" as Made }), { name: "crew:drawings" }));

export const useIsRendered = () => useMade((state) => state.made !== "isometric");
