/** The same news, said again so soon, is the same notice: an agent that asks, goes on and asks again says one thing. */
export const COOLDOWN_MS = 5000;
/** Forty chats that end together sound once, while a question still sounds through them. */
export const SOUND_GAP_MS = 800;
/** Of what comes together, so many are shown one by one. */
export const BURST = { shown: 3, ms: 1500 };

const KEPT = 50;

/** Takes `key` for `ms`: false while an earlier one holds it. */
export function claim(held: Map<string, number>, key: string, now: number, ms: number): boolean {
  if (now - (held.get(key) ?? -Infinity) < ms) return false;
  // Again, so the last ones taken are the last to go.
  held.delete(key);
  held.set(key, now);
  if (held.size > KEPT) held.delete(held.keys().next().value!);
  return true;
}

/** Whether one more is shown by itself, or is one of too many. `recent` has when each of the last ones was. */
export function fits(recent: number[], now: number): boolean {
  while (recent.length > 0 && now - recent[0]! >= BURST.ms) recent.shift();
  if (recent.length >= BURST.shown) return false;
  recent.push(now);
  return true;
}
