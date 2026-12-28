import { create } from "zustand";

/** What is made, as rows among the others, or as tiles over them. */
export type Shape = "groups" | "tiles";

/** The two there are to choose from, while one is not. Then this file goes, with ShapeLook.pretend.tsx. */
export const useShape = create<{ shape: Shape }>()(() => ({ shape: "tiles" }));

export const useHasTiles = () => useShape(({ shape }) => shape === "tiles");
