import { useSyncExternalStore } from "react";

/** Under these widths a side has no room of its own and opens over the window (shell.css has the same numbers). */
export const NARROW = "(max-width: 759px)";
export const TIGHT = "(max-width: 1079px)";

export const matches = (query: string): boolean => window.matchMedia(query).matches;

/** Hears when it starts or stops being true. The answer stops it. */
export function onMedia(query: string, changed: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => onMedia(query, changed),
    () => matches(query),
  );
}
