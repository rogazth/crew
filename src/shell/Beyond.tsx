import { useEffect, useState, type RefObject } from "react";
import { Icon } from "../kit/Icon";
import { Signal } from "../kit/Signal";
import { matches } from "../lib/media";

/** What a row out of sight says, on its `data-news`. */
export type News = "unread" | "asks" | "stopped";
type Way = "above" | "below";

const SAID: Record<News, string> = { unread: "Unread", asks: "Waiting for you", stopped: "Stopped" };
/** The list fades this much at each edge (`.win-list`), and a row there is not yet in sight. */
const FADE = { above: 16, below: 14 };
/** Further than a list is ever long: each watcher has one edge of its own, so a row that jumps from one side to the other is still told. */
const FAR = 100_000;
const MARGIN: Record<Way, string> = { above: `-${FADE.above}px 0px ${FAR}px 0px`, below: `${FAR}px 0px -${FADE.below}px 0px` };

/** The row with news nearest to each edge, of those past it. */
const nearest = (list: HTMLElement, way: Way, past: ReadonlySet<Element>) => {
  const all = [...list.querySelectorAll<HTMLElement>("[data-news]")].filter((row) => past.has(row));
  return way === "above" ? all.at(-1) : all[0];
};

/**
 * A pill at the edge of the list for a chat that waits, or has something unread, out of sight past it. Pressed, it goes to the
 * nearest. The browser watches the rows: nothing is measured as the list scrolls.
 */
export function Beyond({ list }: { list: RefObject<HTMLDivElement | null> }) {
  const [out, setOut] = useState<Partial<Record<Way, News>>>({});
  const [past] = useState(() => ({ above: new Set<Element>(), below: new Set<Element>() }));

  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- it is: the three observers are disconnected
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    const watched = new Set<Element>();
    const tell = () => {
      const next: Partial<Record<Way, News>> = {};
      for (const way of ["above", "below"] as const) {
        const news = nearest(box, way, past[way])?.dataset.news as News | undefined;
        if (news) next[way] = news;
      }
      setOut((was) => (was.above === next.above && was.below === next.below ? was : next));
    };
    const watchers = (["above", "below"] as const).map((way) => {
      const watcher = new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries) past[way][intersectionRatio < 0.5 ? "add" : "delete"](target);
          tell();
        },
        { root: box, rootMargin: MARGIN[way], threshold: 0.5 },
      );
      return watcher;
    });
    const look = () => {
      const rows = new Set(box.querySelectorAll("[data-news]"));
      for (const row of watched) {
        if (rows.has(row)) continue;
        watched.delete(row);
        for (const watcher of watchers) watcher.unobserve(row);
        past.above.delete(row);
        past.below.delete(row);
      }
      for (const row of rows) {
        if (watched.has(row)) continue;
        watched.add(row);
        for (const watcher of watchers) watcher.observe(row);
      }
      tell();
    };
    const changes = new MutationObserver(look);
    changes.observe(box, { subtree: true, childList: true, attributeFilter: ["data-news"] });
    look();
    return () => {
      changes.disconnect();
      for (const watcher of watchers) watcher.disconnect();
      past.above.clear();
      past.below.clear();
    };
  }, [list, past]);

  const go = (way: Way) => {
    const box = list.current!;
    const row = nearest(box, way, past[way]);
    if (!row) return;
    const at = row.getBoundingClientRect();
    const within = box.getBoundingClientRect();
    // To the middle of the list, and only the list moves.
    box.scrollBy({ top: at.top - within.top - (within.height - at.height) / 2, behavior: matches("(prefers-reduced-motion: reduce)") ? "auto" : "smooth" });
  };

  return (["above", "below"] as const).map((way) => {
    const news = out[way];
    if (!news) return null;
    return (
      // Only the pill takes a press. With a finger it takes one a little around it too, and that stays on the screen.
      <div key={way} className={`pointer-events-none absolute inset-x-0 z-1 flex justify-center ${way === "above" ? "top-1 no-mouse:top-1.5" : "bottom-1 no-mouse:bottom-2.5"}`}>
        <button
          type="button"
          aria-label={`${SAID[news]} ${way}`}
          onClick={() => go(way)}
          className={`pointer-events-auto relative flex h-6 items-center gap-1.5 rounded-full bg-pop pr-2.5 pl-2 text-small text-t1 shadow-lift transition-[opacity,translate] duration-180 no-mouse:after:absolute no-mouse:after:-inset-x-1 no-mouse:h-8 no-mouse:after:-inset-y-1.5 starting:opacity-0 ${way === "above" ? "starting:-translate-y-1" : "starting:translate-y-1"}`}
        >
          <Icon name={way === "above" ? "chevron-up" : "chevron-down"} size={13} className="text-quiet" />
          {news !== "unread" && (
            <span aria-hidden className="grid">
              <Signal light={news} />
            </span>
          )}
          {SAID[news]}
        </button>
      </div>
    );
  });
}
