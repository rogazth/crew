import { create } from "zustand";

/** The row whose name is typed in a tree: a new folder in `holder`, or the one that is at `path`. */
type Naming = { list: string; holder: string; path: string | null };
export const useTreeNaming = create<{ now: Naming | null }>()(() => ({ now: null }));

export const nameRow = (now: Naming) => useTreeNaming.setState({ now });
export const doneNamingRow = () => useTreeNaming.setState({ now: null });
