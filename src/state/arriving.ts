/** Where a bot that was just made had its face, for its chat to bring it from there. */
let arriving: { sessionId: string; face: DOMRect } | null = null;

export function sayArriving(sessionId: string, face: DOMRect | null) {
  arriving = face && { sessionId, face };
}

export const isArriving = (sessionId: string): boolean => arriving?.sessionId === sessionId;

/** For the chat, once. */
export function takeArriving(sessionId: string): DOMRect | null {
  if (arriving?.sessionId !== sessionId) return null;
  const { face } = arriving;
  arriving = null;
  return face;
}
