import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/* Whether the dialog a workspace is made in is open. On its own, so what opens it does not load it. A reload leaves it as it was. */
export const useMaking = create<{ open: boolean }>()(persist((): { open: boolean } => ({ open: false }), { name: "crew:new-workspace", storage: createJSONStorage(() => sessionStorage) }));

export const openNewWorkspace = () => useMaking.setState({ open: true });
export const isMaking = () => useMaking.getState().open;
export const closeNewWorkspace = () => useMaking.setState({ open: false });

/** Hears each time it opens. */
export const onOpened = (hear: () => void) => useMaking.subscribe(({ open }, before) => void (open && !before.open && hear()));
