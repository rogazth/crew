import type { MouseEvent } from "react";
import { IconButton } from "../../kit/IconButton";
import { siteName } from "../../lib/browser/url";
import { browserHost, openUrl } from "../../lib/host";
import { goesOut } from "../../lib/links";
import type { HistoryEntry } from "../../lib/protocol";
import { timeOfDay } from "../../lib/time";
import { openBrowser } from "../../state/browserPages";
import type { TabSide } from "../../state/tabs";
import { removeVisit } from "../../state/visits";

/** One page of the history. All of it opens the page beside, but the button that removes it. `--row` is how high it is (HistoryPage.tsx): where there is little room its site goes under its name. */
export function VisitRow({ visit: { urlKey, url, title, lastVisitedAt }, workspaceId, side }: { visit: HistoryEntry; workspaceId: string; side: TabSide }) {
  const name = title || url.replace(/^https?:\/\//, "");
  const open = (press: MouseEvent) => {
    if (goesOut(press) || !browserHost()) void openUrl(url);
    else openBrowser(workspaceId, { url, side });
  };
  const remove = (press: MouseEvent<HTMLElement>) => {
    if (press.detail === 0) keepKeys(press.currentTarget);
    removeVisit(urlKey, lastVisitedAt);
  };
  return (
    <div role="listitem" data-press className="group/row relative flex h-(--row) items-center rounded-r2 pr-1 pl-3 lit:z-1 lit:bg-lit">
      <button type="button" data-visit aria-label={name} title={url} className="absolute inset-0 scroll-my-8 rounded-r2 focus-visible:shadow-[inset_0_0_0_1px_var(--t3)]!" onClick={open} />
      {/* Over what opens it, and letting the pointer through. */}
      <time className="pointer-events-none relative w-16 flex-none text-small text-t3 tabular-nums">{timeOfDay(lastVisitedAt)}</time>
      {/* The line over it starts where the names do, and goes while it or the row before is lit. */}
      <span className="pointer-events-none relative flex h-full min-w-0 flex-1 items-center gap-2 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-lit/row:shadow-none">
        <span className="flex min-w-0 flex-1 flex-col @min-[480px]:flex-row @min-[480px]:gap-2">
          <span className="truncate text-t1">{name}</span>
          {title && <span className="truncate text-small text-t3 @min-[480px]:max-w-1/2 @min-[480px]:flex-none @min-[480px]:text-body">{siteName(url)}</span>}
        </span>
        <IconButton icon="x" label={`Remove ${name}`} className="pointer-events-auto opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 no-mouse:opacity-100" onClick={remove} />
      </span>
    </div>
  );
}

/** Whoever removes one with the keys goes on from the next, or from the search when it was the last. */
function keepKeys(from: HTMLElement) {
  const page = from.closest("[role=region]")!;
  const rows = [...page.querySelectorAll<HTMLElement>("[data-visit]")];
  const at = rows.indexOf(from.closest("[role=listitem]")!.querySelector<HTMLElement>("[data-visit]")!);
  (rows[at + 1] ?? rows[at - 1] ?? page.querySelector("input"))?.focus();
}
