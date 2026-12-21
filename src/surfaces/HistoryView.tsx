import { Menu } from "@base-ui/react/menu";
import { GlobeIcon, HistoryIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Confirm } from "../chrome/ConfirmDialog";
import { Button, EmptyState, PAGE_TITLE } from "../chrome/kit";
import * as api from "../lib/api";
import { CLEAR_RANGES, clearSince, groupByDay, hostOf, type ClearRange } from "../lib/browser/history";
import type { HistoryEntry } from "../lib/protocol";
import { clock } from "../lib/time";

type Props = {
  /** Loads the page in the browser tab underneath, or a new one if there is none. */
  onOpen: (url: string) => void;
  onConfirm: (confirm: Confirm) => void;
};

/** Rows per request. One more is asked for, to know whether there is another page. */
const PAGE = 200;
const DEBOUNCE_MS = 120;

const PANEL =
  "w-44 origin-(--transform-origin) rounded-xl bg-surface p-1 text-text shadow-float outline-none transition-[opacity,scale] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0";
const ITEM =
  "flex h-8 w-full cursor-default items-center rounded-md px-2 text-left outline-none select-none data-highlighted:bg-hover";

/** Every page the browser has shown, newest first, searchable and forgettable. */
export function HistoryView({ onOpen, onConfirm }: Props) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<HistoryEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState<"list" | "older" | null>(null);
  // Bumped to read the list again after a clear.
  const [reload, setReload] = useState(0);
  // Answers can land out of order; only the newest request may paint.
  const latest = useRef(0);
  const text = query.trim();

  useEffect(() => {
    const ticket = ++latest.current;
    const timer = window.setTimeout(() => {
      void api
        .browserHistoryList({ ...(text ? { text } : {}), limit: PAGE + 1 })
        .then((found) => {
          if (latest.current !== ticket) return;
          setRows(found.slice(0, PAGE));
          setMore(found.length > PAGE);
          setFailed(null);
        })
        .catch(() => {
          if (latest.current !== ticket) return;
          setRows([]);
          setMore(false);
          setFailed("list");
        });
    }, text ? DEBOUNCE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [text, reload]);

  function loadMore() {
    const last = rows?.at(-1);
    if (!last) return;
    const ticket = ++latest.current;
    void api
      .browserHistoryList({ ...(text ? { text } : {}), before: last.lastVisitedAt, limit: PAGE + 1 })
      .then((found) => {
        if (latest.current !== ticket) return;
        setRows((shown) => [...(shown ?? []), ...found.slice(0, PAGE)]);
        setMore(found.length > PAGE);
        setFailed(null);
      })
      .catch(() => {
        if (latest.current === ticket) setFailed("older");
      });
  }

  function forget(entry: HistoryEntry) {
    setRows((shown) => shown?.filter((row) => row.urlKey !== entry.urlKey) ?? null);
    void api.browserHistoryDelete(entry.urlKey).catch(() => setReload((n) => n + 1));
  }

  function clear(range: ClearRange) {
    const what = {
      hour: "Removes the last hour.",
      today: "Removes today's pages.",
      all: "Removes all history.",
    }[range];
    onConfirm({
      title: "Clear browsing history?",
      description: `${what} Open tabs stay.`,
      action: "Clear",
      onConfirm: async () => {
        // A failure is for the confirmation to show: it stays open.
        await api.browserHistoryClear(clearSince(range));
        setReload((n) => n + 1);
      },
    });
  }

  const days = rows ? groupByDay(rows) : null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-8 pt-10 pb-16">
        <div className="flex items-center gap-3">
          <h1 className={PAGE_TITLE}>History</h1>
          <Menu.Root modal={false}>
            <Menu.Trigger render={<Button variant="secondary" className="ml-auto" />}>
              Clear
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
                <Menu.Popup className={PANEL}>
                  {CLEAR_RANGES.map((item) => (
                    <Menu.Item key={item.id} className={ITEM} onClick={() => clear(item.id)}>
                      {item.label}
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>

        <label className="crew-well flex h-11 items-center gap-3 px-4">
          <SearchIcon className="size-4 shrink-0 text-icon" />
          <input
            autoFocus
            aria-label="Search history"
            spellCheck={false}
            value={query}
            placeholder="Search by title or address"
            onChange={(event) => setQuery(event.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-placeholder"
          />
        </label>

        {days === null ? null : failed === "list" ? (
          <div data-error role="alert" className="flex flex-col items-center gap-3 py-16">
            <p className="text-[13px] text-danger">Couldn’t load your history.</p>
            <Button variant="secondary" size="sm" onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          </div>
        ) : days.length === 0 ? (
          <Blank searching={text !== ""} text={text} />
        ) : (
          <div className="flex flex-col gap-5">
            {days.map((day) => (
              <section key={day.key} className="flex flex-col">
                <h2 className="px-3 pb-1 text-[12px] font-medium text-text-muted">
                  {day.label}
                </h2>
                {day.entries.map((entry) => (
                  <Row key={entry.urlKey} entry={entry} onOpen={onOpen} onForget={forget} />
                ))}
              </section>
            ))}
            {failed === "older" && (
              <p data-error role="alert" className="self-center text-[12px] text-danger">
                Couldn’t load older pages. Try again.
              </p>
            )}
            {more && (
              <Button variant="secondary" size="sm" className="self-center" onClick={loadMore}>
                Show older
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Row({
  entry,
  onOpen,
  onForget,
}: {
  entry: HistoryEntry;
  onOpen: (url: string) => void;
  onForget: (entry: HistoryEntry) => void;
}) {
  const title = entry.title.trim() || entry.url;
  return (
    <div className="group flex items-center gap-1 rounded-chrome pr-1 transition-colors hover:bg-hover">
      <button
        type="button"
        onClick={() => onOpen(entry.url)}
        title={entry.url}
        className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left"
      >
        <GlobeIcon className="size-3.5 shrink-0 text-icon" />
        <span className="min-w-0 shrink truncate text-[13px] text-text">{title}</span>
        <span className="min-w-0 shrink-[2] truncate text-[12px] text-placeholder">{hostOf(entry.url)}</span>
        <span className="ml-auto shrink-0 pl-3 text-[11px] text-placeholder tabular-nums">
          {clock(entry.lastVisitedAt)}
        </span>
      </button>
      <button
        type="button"
        aria-label={`Remove ${title} from history`}
        title="Remove from history"
        onClick={() => onForget(entry)}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-selected hover:text-text focus-visible:opacity-100"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

function Blank({ searching, text }: { searching: boolean; text: string }) {
  if (searching) return <EmptyState title={`No results for "${text}"`} className="py-16" />;
  return <EmptyState icon={<HistoryIcon className="size-5" />} title="No history yet" className="py-20" />;
}
