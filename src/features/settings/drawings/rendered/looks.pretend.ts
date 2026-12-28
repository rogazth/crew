import { create } from "zustand";
import { persist } from "../../../../state/persist";

/** The two ways the drawings of Devices can be made, to choose one: drawn in isometry, or rendered by a model of pictures. */
export type Made = "isometric" | "rendered";
export const useMade = create<{ made: Made }>()(persist(() => ({ made: "isometric" as Made }), { name: "crew:drawings" }));

export const useIsRendered = () => useMade((state) => state.made === "rendered");
