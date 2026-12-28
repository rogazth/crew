import { Popover } from "@base-ui/react/popover";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Empty } from "../../kit/Empty";
import { SearchField } from "../../kit/Field";
import { Icon, type IconName } from "../../kit/Icon";
import { Page, PageHead } from "../../kit/Page";
import type { Day } from "../../lib/browser/visited";
import { leftKey } from "../../lib/left";
import { useTabs, type TabSide } from "../../state/tabs";
import { openBrowser } from "../../state/browserPages";
import { lookOf, readOlder, readVisits, searchVisits, useLooks, wasHistoryAsked, whileHistoryShows } from "../../state/visits";
import { ClearCard } from "./ClearCard";
import { VisitRow } from "./VisitRow";

/** The older ones are asked for this long before the last one is on screen. */
const AHEAD = "800px";

/** Everywhere the browser has been: each address once, by its last visit. */
export default function HistoryPage({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const [asked] = useState(() => wasHistoryAsked(workspaceId));
  const [lands] = useState(() => !asked && useTabs.getState().side === side);
  const field = useRef<HTMLInputElement>(null);
  const text = useLooks((looks) => lookOf(looks, workspaceId).text);
  useEffect(() => void readVisits(workspaceId), [workspaceId]);
  useEffect(() => whileHistoryShows(workspaceId, () => field.current?.select()), [workspaceId]);
  useEffect(() => {
    if (asked) field.current?.select();
  }, [asked]);

  /** The arrows go from the field to the rows, and along them. */
  const press = (event: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const at = event.target as Element;
    if (!by || event.nativeEvent.isComposing) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-visit]")];
    const row = at.closest("[role=listitem]")?.querySelector("[data-visit]");
    if (!row && at !== field.current) return;
    event.preventDefault();
    const next = (row ? rows.indexOf(row as HTMLElement) : -1) + by;
    if (next < 0) field.current?.select();
    else rows[next]?.focus();
  };

  return (
    // Come back to by the pointer or the keys with its tab already open, it has what was gone to on the other side.
    <div
      className="contents"
      onKeyDown={press}
      onPointerEnter={() => void readVisits(workspaceId)}
      onFocus={({ currentTarget, relatedTarget }) => {
        if (!currentTarget.contains(relatedTarget)) void readVisits(workspaceId);
      }}
    >
      <Page label="History" of={leftKey("history", workspaceId)} lands={lands}>
        <PageHead title="History">
          <Clear />
        </PageHead>
        <SearchField
          ref={field}
          aria-label="Search history"
          placeholder="Search history"
          value={text}
          onChange={({ target }) => searchVisits(workspaceId, target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !text) return;
            event.preventDefault();
            searchVisits(workspaceId, "");
          }}
          className="mt-5 max-w-200"
        />
        <Found workspaceId={workspaceId} side={side} />
      </Page>
    </div>
  );
}

function Clear() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={button} render={<Button small />}>
        Clear browsing data
      </Popover.Trigger>
      {open && <ClearCard anchor={button} onDone={() => setOpen(false)} />}
    </Popover.Root>
  );
}

function Found({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const read = useLooks((looks) => lookOf(looks, workspaceId).visits !== null);
  const failed = useLooks((looks) => lookOf(looks, workspaceId).failed);
  const looked = useLooks((looks) => lookOf(looks, workspaceId).found.trim() !== "");
  const days = useLooks((looks) => lookOf(looks, workspaceId).days);
  const count = useLooks((looks) => lookOf(looks, workspaceId).visits?.length ?? 0);
  const more = useLooks((looks) => lookOf(looks, workspaceId).more);
  if (count === 0) {
    if (failed)
      return (
        <None said="Your history can’t be read right now">
          <Button onClick={() => void readVisits(workspaceId)}>Try again</Button>
        </None>
      );
    if (!read) return null;
    if (looked)
      return (
        <None said="Nothing found" icon="search">
          <Button onClick={() => searchVisits(workspaceId, "")}>Show all</Button>
        </None>
      );
    return (
      <None said="No history yet">
        <Button onClick={() => openBrowser(workspaceId, { side })}>Go to a page</Button>
      </None>
    );
  }
  return (
    <div className="flex max-w-200 flex-col gap-5.5 pt-5.5 [--row:48px] @min-[480px]:[--row:36px]">
      {days.map((day) => (
        <DayList key={day.at} day={day} workspaceId={workspaceId} side={side} />
      ))}
      {more && <Older key={count} workspaceId={workspaceId} />}
    </div>
  );
}

const None = ({ said, icon = "history", children }: { said: string; icon?: IconName; children: ReactNode }) => (
  <Empty lead={<Icon name={icon} />} title={said}>
    {children}
  </Empty>
);

function DayList({ day: { name, visits }, ...where }: { day: Day; workspaceId: string; side: TabSide }) {
  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <h2 className="px-3 text-small font-medium text-quiet">{name}</h2>
      {/* A day that is far is not laid out, and has the height it will have. */}
      <Card role="list" aria-label={name} className="[content-visibility:auto]" style={{ containIntrinsicBlockSize: `calc(${visits.length} * var(--row))` }}>
        {visits.map((visit) => (
          <VisitRow key={visit.urlKey} visit={visit} {...where} />
        ))}
      </Card>
    </section>
  );
}

/** The end of what is held: as it comes near, the older ones are read. */
function Older({ workspaceId }: { workspaceId: string }) {
  return (
    <span
      ref={(end) => {
        const watch = new IntersectionObserver((seen) => seen.at(-1)!.isIntersecting && void readOlder(workspaceId), { root: end!.closest("[role=region]"), rootMargin: AHEAD });
        watch.observe(end!);
        return () => watch.disconnect();
      }}
      className="h-px"
    />
  );
}
