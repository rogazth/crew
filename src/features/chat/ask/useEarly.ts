import { useEffect, useState } from "react";

/** A press meant for what was there before the card, or for the card above it that has just gone, is no answer. */
const EARLY_MS = 500;

/** Whether a card has just come to its place among several. */
export function useEarly(place: number): boolean {
  const [ready, setReady] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setReady(place), EARLY_MS);
    return () => clearTimeout(timer);
  }, [place]);
  return ready !== place;
}
