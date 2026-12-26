/** What the page a bot was made in leaves to its chat, which takes its place: where its face was, and the page as it was seen. */
export type Left = { face: DOMRect; page: HTMLElement };

let arriving: { sessionId: string; left: Left } | null = null;

export function sayArriving(sessionId: string, left: Left | null) {
  arriving = left && { sessionId, left };
}

export const isArriving = (sessionId: string): boolean => arriving?.sessionId === sessionId;

/** For the chat, once. */
export function takeArriving(sessionId: string): Left | null {
  if (arriving?.sessionId !== sessionId) return null;
  const { left } = arriving;
  arriving = null;
  return left;
}
