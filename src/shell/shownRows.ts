import { useState } from "react";
import { holdOrder, sameList } from "../state/arrange";

/** The order to draw: while `hold`, the one there was when it began, so no row moves from under the pointer. The second is for whoever
 *  moves one: from then on it holds the new order. */
export function useHeldOrder(ids: string[], hold: boolean): [string[], () => void] {
  const [held, setHeld] = useState<string[] | null>(null);
  if (hold && !held) setHeld(ids);
  if (!hold && held) setHeld(null);
  return [hold && held ? sameList(ids, holdOrder(held, ids)) : ids, () => setHeld(null)];
}
