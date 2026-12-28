import { create } from "zustand";
import type { Scope } from "../../state/workspaceLibrary";

/** The folder whose name is typed on a page: a new one, one of its cards by its key, or the one the page is of. */
type Naming = { scope: Scope; what: "new" | "title" | { key: string } };
export const useNaming = create<{ now: Naming | null }>()(() => ({ now: null }));

export const nameHere = (scope: Scope, what: Naming["what"]) => useNaming.setState({ now: { scope, what } });
export const doneNaming = () => useNaming.setState({ now: null });

export const useIsNaming = (scope: Scope, what: "new" | "title") => useNaming(({ now }) => now?.scope === scope && now.what === what);
export const useNamedKey = (scope: Scope) => useNaming(({ now }) => (now?.scope === scope && typeof now.what === "object" ? now.what.key : null));
