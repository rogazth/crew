import { create } from "zustand";

/** What a face does once, when something happens to its bot, before it goes back to its mood. */
export type Gesture = "nods" | "shakes" | "startles" | "hops" | "laughs" | "glances" | "stretches" | "winks" | "peeks";

export type Happening = "asks" | "refused" | "failed" | "finished" | "finishedLong" | "woke" | "told" | "answered" | "handed" | "opened" | "made";

/** Of several at once the highest is seen: that it needs the person, then that it failed, then that it ended, then the rest. */
export const GESTURES: Record<Happening, { gesture: Gesture; rank: number }> = {
  asks: { gesture: "startles", rank: 5 },
  refused: { gesture: "shakes", rank: 4 },
  failed: { gesture: "shakes", rank: 4 },
  finished: { gesture: "hops", rank: 3 },
  finishedLong: { gesture: "laughs", rank: 3 },
  woke: { gesture: "stretches", rank: 2 },
  told: { gesture: "nods", rank: 1 },
  answered: { gesture: "nods", rank: 1 },
  handed: { gesture: "glances", rank: 1 },
  opened: { gesture: "winks", rank: 1 },
  made: { gesture: "peeks", rank: 1 },
};

/** Seconds each takes. */
export const GESTURE_LENGTH: Record<Gesture, number> = { nods: 0.62, shakes: 0.96, startles: 0.7, hops: 0.9, laughs: 1.05, glances: 0.74, stretches: 1.96, winks: 0.48, peeks: 1.46 };

export type Gesturing = { gesture: Gesture; rank: number; /** One of its own for each time. */ id: number; at: number };

/** Those that some bot is at, by session. Nothing is kept of one that passed: whoever comes later does not see it. */
export const useGestures = create<Record<string, Gesturing | undefined>>()(() => ({}));

/** What a gesture may be late: it is drawn first, or waits for the window to stop moving. */
const SLACK_MS = 1500;

let count = 0;

/** Shows it on the bot's face, wherever it is, unless it is at something that matters more, or at the same. */
export function gesture(sessionId: string, happening: Happening) {
  const { gesture, rank } = GESTURES[happening];
  const held = useGestures.getState()[sessionId];
  if (held && (held.rank > rank || held.gesture === gesture) && Date.now() - held.at < GESTURE_LENGTH[held.gesture] * 1000) return;
  const next = { gesture, rank, id: ++count, at: Date.now() };
  useGestures.setState({ [sessionId]: next });
  setTimeout(() => useGestures.getState()[sessionId] === next && useGestures.setState({ [sessionId]: undefined }), GESTURE_LENGTH[gesture] * 1000 + SLACK_MS);
}

/** A face that comes to the page this long after one began was not there for it. */
const FRESH_MS = 400;

export const isFresh = (one: Gesturing | undefined) => one !== undefined && Date.now() - one.at < FRESH_MS;
