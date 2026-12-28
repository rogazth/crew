import { useLayoutEffect, useReducer } from "react";

/**
 * Whether it is open, for what may be open from its first moment, as a dialog whose code came as it was asked for. It is shut for that one, which
 * is never painted: Base UI takes what starts open for what was there already, and does not animate it.
 */
export function useComes(open: boolean): boolean {
  const [here, come] = useReducer(() => true, false);
  useLayoutEffect(() => come(), [come]);
  return open && here;
}
