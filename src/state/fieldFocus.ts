import type { Extra } from "../lib/extras";
import { matches, PHONE } from "../lib/media";

/** Where a message is written. What has the keys may be another element by the time they are given. */
export type WritingField = { element: HTMLElement; focus: () => void; hold: (extras: readonly Extra[], words?: string) => void };

/** The chat whose field takes the keys once it shows, and those that show. */
let wanted: string | null = null;
const shown = new Map<string, WritingField>();

/** Takes the keys to a chat's field, now or as soon as it shows. On a phone only a tap on it does: its keyboard would come over what was opened. */
export function toField(sessionId: string) {
  if (matches(PHONE)) return;
  const field = shown.get(sessionId);
  wanted = field ? null : sessionId;
  field?.focus();
}

/** Another session takes the place of this one. */
export function passField(from: string, to: string) {
  if (wanted === from) wanted = to;
}

/** While the field of a chat shows, it takes the keys when they are asked for it. The answer ends it. */
export function whileFieldShows(sessionId: string, field: WritingField): () => void {
  shown.set(sessionId, field);
  if (wanted === sessionId) toField(sessionId);
  return () => {
    if (shown.get(sessionId) === field) shown.delete(sessionId);
  };
}

/** The field of a chat, while it shows. */
export const fieldOf = (sessionId: string): WritingField | undefined => shown.get(sessionId);

/** The field that can be seen: the one that is `better`, if there is one. */
export function fieldSeen(better: (element: HTMLElement) => boolean): WritingField | undefined {
  const seen = [...shown.values()].filter(({ element }) => element.checkVisibility({ visibilityProperty: true }));
  return seen.find(({ element }) => better(element)) ?? seen[0];
}
