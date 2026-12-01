import type { NotificationSource } from "./notifications";

/** News that asks something of the user, or went wrong: it stays up until they deal with it or its time runs out. */
const ACTIONABLE = new Set<NotificationSource>(["needs-input", "approval", "error"]);

export type Held = { id: string; source: NotificationSource };

/**
 * Makes room in the stack: closes the oldest toasts that ask nothing of the
 * user (finished sessions, notices) until `held` fits in `max`, never the one
 * named `keep`. Toasts that need the user are never closed here, so the stack
 * may hold more than `max` when they are what fills it. Returns the ids closed
 * and takes them out of `held`.
 */
export function makeRoom(held: Held[], max: number, keep: string): string[] {
  const closed: string[] = [];
  while (held.length > max) {
    const at = held.findIndex((entry) => entry.id !== keep && !ACTIONABLE.has(entry.source));
    if (at < 0) break;
    const [gone] = held.splice(at, 1);
    if (gone) closed.push(gone.id);
  }
  return closed;
}
