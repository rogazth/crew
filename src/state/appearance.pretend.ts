import { create } from "zustand";
import type { Monospace } from "../lib/monospaces";

type Appearance = {
  /** In px. */
  chatSize: number;
  terminalFont: Monospace["name"];
  terminalSize: number;
  ligatures: boolean;
};

export const APPEARANCE: Appearance = { chatSize: 15, terminalFont: "System", terminalSize: 13, ligatures: false };

/** Acted out: how the person wants their chats and terminals to read. This window has it until it is loaded again, and nothing but its samples reads it. */
export const useAppearance = create<Appearance>()(() => APPEARANCE);
export const setAppearance = (change: Partial<Appearance>) => useAppearance.setState(change);
