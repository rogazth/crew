/** Film playback rate in pictures per second. */
export const RATE = 15;

/**
 * Index and blend weight for one film frame, given continuous time t (seconds). For looping films B wraps; for
 * once-played films B clamps to the last frame and ended is true when the film is past its last frame.
 */
export function frameAt(t: number, length: number, once: boolean): { A: number; B: number; w: number; ended: boolean } {
  const f = t * RATE;
  const floor = Math.floor(f);
  if (once && floor >= length) return { A: length - 1, B: length - 1, w: 0, ended: true };
  const A = floor % length;
  const B = once ? Math.min(floor + 1, length - 1) : (floor + 1) % length;
  return { A, B, w: f - floor, ended: false };
}
