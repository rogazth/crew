import { create } from "zustand";

/** Whom the person is writing to at this moment. */
export const useWritingTo = create<{ sessionId: string | null }>()(() => ({ sessionId: null }));

/** After the last key. */
const STILL_MS = 4000;

let timer: ReturnType<typeof setTimeout> | undefined;

/** A key was typed for that chat. With nothing left in the field, it is over. */
export function sayWriting(sessionId: string, text: string) {
  clearTimeout(timer);
  const to = text.trim() ? sessionId : null;
  if (useWritingTo.getState().sessionId !== to) useWritingTo.setState({ sessionId: to });
  if (to) timer = setTimeout(() => useWritingTo.setState({ sessionId: null }), STILL_MS);
}
