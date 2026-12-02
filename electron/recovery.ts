/**
 * What brings Crew back when something it did not ask for ends a part of it:
 * an agent's `pkill` whose pattern matched the window, a renderer that
 * crashed, the app killed outright. Each part comes back on its own, a few
 * times at most, so a part that dies as it starts does not loop forever.
 */
import path from "node:path";
import type { WatchedApp } from "./daemon-agent";

/** Reloads of the window within `RELOAD_WINDOW_MS` before Crew asks the user. */
export const RELOADS = 3;
export const RELOAD_WINDOW_MS = 5 * 60_000;

/**
 * Whether one more try fits: at most `limit` in any `windowMs`. Each `true`
 * counts as a try; `reset` starts over, for a try the user asked for.
 */
export function tries(limit: number, windowMs: number): { take(now: number): boolean; reset(): void } {
  let taken: number[] = [];
  return {
    take(now) {
      taken = taken.filter((at) => now - at < windowMs);
      if (taken.length >= limit) return false;
      taken.push(now);
      return true;
    },
    reset() {
      taken = [];
    },
  };
}

/**
 * The app crewd opens again if this process goes without a quit: the bundle
 * it runs from, through `open`, as Finder would. `undefined` outside a
 * bundle, as on Linux. Only the packaged app asks: a dev build's bundle is
 * node_modules' Electron.app, which opens no Crew.
 */
export function watchedApp(pid: number, execPath: string): WatchedApp | undefined {
  // <bundle>.app/Contents/MacOS/<name>
  const bundle = path.resolve(execPath, "../../..");
  if (path.extname(bundle) !== ".app") return undefined;
  // -n: this bundle, even while another copy with the same id runs (a
  // local build beside the installed one), which plain `open` would raise.
  return { pid, relaunch: ["/usr/bin/open", "-n", bundle] };
}
