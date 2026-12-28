import { create } from "zustand";

/** How a list where several can be chosen shows which are: a box at the start of every row, or those rows filled (`data-fill`, styles/index.css). Of only
 *  one it is always filled. Both are there for the person to choose: the other goes, and this with it. */
export type ChosenLook = "checkbox" | "filled";

export const useChosenLook = create<{ look: ChosenLook }>()(() => ({ look: "checkbox" }));
