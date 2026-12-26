import { create } from "zustand";

/** Whether the command palette is on screen, and which time it is: each starts anew, also one that comes while the last is still leaving.
 *  On its own, so what opens it does not load it. */
export const usePalette = create<{ open: boolean; time: number }>()(() => ({ open: false, time: 0 }));

export const closePalette = () => usePalette.setState({ open: false });
