import { useState } from "react";
import { holdOrder, sameList, trimList } from "../state/arrange";
import { useSessions } from "../state/sessions";
import { isOpen, useTabs } from "../state/tabs";

/** A group longer than `most` shows its first `cut`, and any row after them that is open or wants the person. */
export type Size = { most: number; cut: number };

/** The rows of a group to draw, and whether it is long. The group reads only what changes which rows there are. */
export function useShownRows(workspaceId: string, order: string[], size: Size, all: boolean) {
  const long = order.length > size.most;
  const cut = long && !all;
  // The rows after the cut that must show, as one string: it is compared by value.
  const open = useTabs((state) => (cut ? order.slice(size.cut).find((id) => isOpen(state, workspaceId, id)) : undefined));
  const lit = useSessions((state) => (cut ? order.slice(size.cut).filter((id) => state.lights[id]).join("\n") : ""));
  const kept = new Set(lit.split("\n"));
  return { long, shown: cut ? trimList(order, size.cut, (id) => id === open || kept.has(id)) : order };
}

/** The order to draw: while `hold`, the one there was when it began, so no row moves from under the pointer. The second is for whoever
 *  moves one: from then on it holds the new order. */
export function useHeldOrder(ids: string[], hold: boolean): [string[], () => void] {
  const [held, setHeld] = useState<string[] | null>(null);
  if (hold && !held) setHeld(ids);
  if (!hold && held) setHeld(null);
  return [hold && held ? sameList(ids, holdOrder(held, ids)) : ids, () => setHeld(null)];
}
