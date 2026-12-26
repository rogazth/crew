import { lazy, Suspense } from "react";
import { browserHost } from "../lib/host";
import { useTabs } from "../state/tabs";

const PagesLoaded = lazy(() => import("./PagesLoaded"));

/** The browser's pages, over both sides: they are the window's and not a tab's, so none loads again as its tab moves. Without Electron there are none. */
export function Pages() {
  const some = useTabs(({ strips }) => Object.values(strips).some(({ middle, right }) => [...middle.tabs, ...right.tabs].some(({ kind }) => kind === "browser")));
  return (
    some &&
    browserHost() && (
      <Suspense>
        <PagesLoaded />
      </Suspense>
    )
  );
}
