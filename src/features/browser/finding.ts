import { create } from "zustand";

/** What is looked for in a page. `asked`: which time ⌘F was pressed, so the field is selected again. */
export type Find = { text: string; at: number; count: number; asked: number };

/** By page, while its find bar is open. */
export const useFinds = create<Record<string, Find>>()(() => ({}));

export const findFrom = (id: string) => useFinds.setState((finds) => ({ [id]: { ...(finds[id] ?? { text: "", at: 0, count: 0 }), asked: (finds[id]?.asked ?? 0) + 1 } }));

export const endFind = (id: string) => useFinds.setState(({ [id]: _, ...rest }) => rest, true);
