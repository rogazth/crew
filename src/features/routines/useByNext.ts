import { useState } from "react";
import { byNext } from "../../lib/routines";
import { useRoutines } from "../../state/routines";
import { sessionRoutineOf } from "../../state/sessionRoutines";

export const oneOf = (id: string) => useRoutines.getState().rows[id] ?? sessionRoutineOf(id);

/** When it runs next. One that is off does not. */
function whenOf(id: string): number {
  const one = oneOf(id);
  return one?.enabled && one.nextRunAt ? one.nextRunAt : Infinity;
}

/** By when each runs next, as they were first drawn: none moves under the pointer. */
export function useByNext(ids: readonly string[]): string[] {
  const [order, setOrder] = useState<string[]>([]);
  const now = byNext(order, ids, whenOf);
  if (now.join() !== order.join()) setOrder(now);
  return now;
}
