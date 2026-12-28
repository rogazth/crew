import { create } from "zustand";
import { persist } from "./persist";

/** By workspace, the cards its new tab had the last time it showed: one that was there and takes long has its place kept. */
export const useHadCards = create<Record<string, readonly string[]>>()(persist(() => ({}), { name: "crew:had-cards", version: 1 }));

export const hadCards = (workspaceId: string): readonly string[] => useHadCards.getState()[workspaceId] ?? [];
export function sayCards(workspaceId: string, kinds: readonly string[]) {
  if (hadCards(workspaceId).join() !== kinds.join()) useHadCards.setState({ [workspaceId]: kinds });
}
