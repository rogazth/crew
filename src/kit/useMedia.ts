import { useSyncExternalStore } from "react";
import { matches, onMedia } from "../lib/media";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => onMedia(query, changed),
    () => matches(query),
  );
}
