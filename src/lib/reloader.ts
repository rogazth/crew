/** How long to wait before each retry of a list that failed to load; the last one repeats. */
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export type Reloader = { load: () => void; stop: () => void };

/**
 * Loads a list the screen keeps current: only the answer to the latest load
 * lands, so a slow old one never writes over a newer one. A load that fails
 * keeps what is on screen and tries again, later each time, until one works.
 * `failed` hears whether anything ever loaded: with nothing there, the screen
 * still has to stop waiting.
 */
export function reloader<T>(
  read: () => Promise<T>,
  settle: { loaded: (value: T) => void; failed: (everLoaded: boolean) => void },
  retry: readonly number[] = RETRY_MS,
): Reloader {
  let latest = 0;
  let failures = 0;
  let everLoaded = false;
  let stopped = false;
  let again: ReturnType<typeof setTimeout> | null = null;

  const load = () => {
    if (stopped) return;
    if (again) clearTimeout(again);
    again = null;
    const mine = ++latest;
    read().then(
      (value) => {
        if (stopped || mine !== latest) return;
        failures = 0;
        everLoaded = true;
        settle.loaded(value);
      },
      () => {
        if (stopped || mine !== latest) return;
        settle.failed(everLoaded);
        const wait = retry[Math.min(failures, retry.length - 1)] ?? 30_000;
        failures += 1;
        again = setTimeout(load, wait);
      },
    );
  };

  const stop = () => {
    stopped = true;
    if (again) clearTimeout(again);
    again = null;
  };

  return { load, stop };
}
