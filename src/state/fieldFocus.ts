/** The chat whose field takes the keys once it shows, and those that show. */
let wanted: string | null = null;
const shown = new Map<string, () => void>();

/** Takes the keys to a chat's field, now or as soon as it shows. */
export function toField(sessionId: string) {
  const focus = shown.get(sessionId);
  wanted = focus ? null : sessionId;
  focus?.();
}

/** Another session takes the place of this one. */
export function passField(from: string, to: string) {
  if (wanted === from) wanted = to;
}

/** While the field of a chat shows, `focus` is called when it is asked for. The answer ends it. */
export function whileFieldShows(sessionId: string, focus: () => void): () => void {
  shown.set(sessionId, focus);
  if (wanted === sessionId) toField(sessionId);
  return () => {
    if (shown.get(sessionId) === focus) shown.delete(sessionId);
  };
}
