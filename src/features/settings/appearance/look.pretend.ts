import { create } from "zustand";

/** The two ways this page can be, until one is chosen: then the other goes, and this with it. */
export const APPEARANCE_LOOKS = [
  { value: "stage", label: "Stage" },
  { value: "compact", label: "Compact" },
] as const;

export const useAppearanceLook = create<{ look: (typeof APPEARANCE_LOOKS)[number]["value"] }>()(() => ({ look: "stage" }));
