import { create } from "zustand";
import type { Order } from "../lib/library";
import { persist } from "./persist";

type Look = { view: "grid" | "list"; order: Order };

/** How the person has files laid out, and in what order: the same in every library, and kept. */
export const useLibraryLook = create<Look>()(persist((): Look => ({ view: "grid", order: "last" }), { name: "crew:libraryLook" }));

export const lookAtLibrary = (look: Partial<Look>) => useLibraryLook.setState(look);
