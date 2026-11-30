import { useEffect, useRef } from "react";

/** A load quicker than this never shows the bar, so a quick navigation doesn't flash. */
const SHOW_AFTER_MS = 150;
/** The bar creeps toward this and only reaches the end when the load does. */
const CEILING = 0.9;
const STEP_MS = 300;
/** Where a navigation that committed (the new page has started arriving) stands at least. */
const COMMITTED = 0.6;

type Props = {
  loading: boolean;
  /** The page's URL: a change while loading is the navigation committing. */
  url: string;
};

/**
 * How far a load has come, under the toolbar. Chromium reports no progress to
 * a <webview>, so the bar starts on the load's start, creeps, jumps when the
 * new page commits, and fills when the load ends. It writes its own style:
 * a toolbar re-rendering a few times a second for a sliver would be waste.
 */
export function LoadingBar({ loading, url }: Props) {
  const bar = useRef<HTMLSpanElement>(null);
  const progress = useRef(0);
  const shown = useRef(false);
  const finishing = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const el = bar.current;
    const finish = finishing.current;
    if (!loading || !el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (to: number, ms: number) => {
      progress.current = to;
      el.style.transition = still ? "none" : `transform ${ms}ms ease-out, opacity 150ms`;
      el.style.transform = `scaleX(${to})`;
    };
    for (const timer of finish.splice(0)) clearTimeout(timer);
    // A load that starts while the last one is still filling begins again from the start.
    move(0, 0);
    el.style.opacity = "0";
    shown.current = false;
    const show = setTimeout(() => {
      shown.current = true;
      el.style.opacity = "1";
      move(Math.max(progress.current, 0.2), STEP_MS);
    }, SHOW_AFTER_MS);
    const creep = setInterval(() => {
      if (shown.current) move(progress.current + (CEILING - progress.current) * 0.08, STEP_MS);
    }, STEP_MS);
    return () => {
      clearTimeout(show);
      clearInterval(creep);
      if (!shown.current) return;
      move(1, 150);
      finish.push(
        setTimeout(() => {
          el.style.opacity = "0";
        }, 150),
        setTimeout(() => {
          shown.current = false;
          move(0, 0);
        }, 350),
      );
    };
  }, [loading]);

  // The first bytes of the new page are in: further along than any creep says.
  const lastUrl = useRef(url);
  useEffect(() => {
    const committed = lastUrl.current !== url;
    lastUrl.current = url;
    const el = bar.current;
    if (!committed || !loading || !el || progress.current >= COMMITTED) return;
    progress.current = COMMITTED;
    if (shown.current) el.style.transform = `scaleX(${COMMITTED})`;
  }, [url, loading]);

  useEffect(() => {
    const timers = finishing.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <span
      ref={bar}
      // The tab's spinner and the Stop button already say it.
      aria-hidden
      style={{ opacity: 0, transform: "scaleX(0)" }}
      className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 origin-left bg-accent"
    />
  );
}
