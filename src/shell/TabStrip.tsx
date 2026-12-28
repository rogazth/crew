import { ContextMenu } from "@base-ui/react/context-menu";
import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as Press, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../kit/Icon";
import { IconButton } from "../kit/IconButton";
import { heldWithout, INSET, keysOf, share, total, type Held } from "./tabLayout";
import { goOn, rowIn, whereIs } from "./tabMoves";
import { turnPage, useTabScroll } from "./tabScroll";
import { useMeasure } from "./tabSize";

export type StripTab = {
  key: string;
  name: string;
  lead: ReactNode;
  /** What its end shows until the pointer is on it. */
  end?: ReactNode;
  /** It is there to look at, until the next one of its kind: a double click keeps it. */
  onKeep?: (() => void) | null;
  /** The field in the place of its name, while it is typed. */
  naming?: ReactNode;
};

type Props = {
  label: string;
  tabs: StripTab[];
  active: string;
  /** False for a strip's one new tab: closing it would only bring another. */
  closable: boolean;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  /** A press on a tab, which may be the start of a drag. */
  onHold: (press: Press<HTMLElement>, key: string) => void;
  /** What a right click on a tab opens (kit's MenuPopup). */
  menu: (key: string) => ReactNode;
  /** Closes that menu from what is in it. */
  menuRoot: RefObject<ContextMenu.Root.Actions | null>;
  /** What its + makes. */
  newName: string;
  /** Null while the new tab is the open one: a strip has one at most. */
  onNew: (() => void) | null;
};

/**
 * A strip of tabs, in the middle and in the right panel. Each is as wide as its name; short of room names shrink and end in a fade, then the strip
 * scrolls. Its fades and its arrows follow the scroll in CSS (shell.css), and the drag moves its tabs (tabDrag.ts): neither draws.
 */
export function TabStrip({ label, tabs, active, closable, onSelect, onClose, onHold, menu, menuRoot, newName, onNew }: Props) {
  const measure = useMeasure();
  const sizes = tabs.map((tab) => measure(tab.naming ? tab.name.padEnd(ROOM_TO_TYPE, "n") : tab.name, closable));
  const [box, goal, room] = useRoom(total(sizes.map((size) => size.least)), total(sizes.map((size) => size.whole)));
  // After a close with the pointer the tabs stay as wide as they were until it leaves the strip, or they change by another way.
  const [held, setHeld] = useState<Held | null>(null);
  // Each time it is asked for it is another menu, which starts from its lines.
  const [asked, setAsked] = useState({ on: "", times: 0 });
  if (held && held.keys !== keysOf(tabs)) setHeld(null);
  const shared = share(sizes, room);
  const widths = held ? tabs.map((tab, index) => held.widths[tab.key] ?? shared[index]!) : shared;
  const list = useTabScroll(active, widths.join(" "), held !== null);

  const closeHere = (key: string) => {
    setHeld(heldWithout(tabs, widths, key, held?.tail));
    onClose(key);
  };
  const settle = (strip: HTMLElement) => {
    if (!held) return;
    const row = rowIn(strip);
    const before = whereIs(row);
    flushSync(() => setHeld(null));
    goOn(row, before);
  };

  const at = tabs.findIndex((tab) => tab.key === active);
  /** The arrows go from tab to tab and open them, as the strip is one stop of the Tab key. */
  const move = (event: KeyboardEvent<HTMLElement>) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined || !tabs[to]) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus({ preventScroll: true });
    onSelect(tabs[to].key);
  };
  const turn = (by: 1 | -1) => {
    if (list.current) turnPage(list.current, by);
  };

  return (
    <div className="win-strip" onPointerLeave={(leave) => settle(leave.currentTarget)}>
      <span ref={goal} aria-hidden className="win-strip-room" />
      <div ref={box} className="win-tabs-box" style={{ "--tabs": `${total(widths)}px`, "--full": `${total(widths) + (held?.tail ?? 0)}px` } as CSSProperties}>
        <ContextMenu.Root actionsRef={menuRoot}>
          <ContextMenu.Trigger
            ref={list}
            role="tablist"
            aria-label={label}
            onKeyDown={move}
            onContextMenu={(event) => {
              const key = (event.target as Element).closest<HTMLElement>("[data-tab]")?.dataset.tab;
              if (key) setAsked(({ times }) => ({ on: key, times: times + 1 }));
              else event.preventBaseUIHandler();
            }}
            data-by-scroll
            className="win-tabs"
            style={held ? { paddingRight: INSET + held.tail } : undefined}
          >
            {tabs.map((tab, index) => (
              <TabButton key={tab.key} tab={tab} width={widths[index]!} cut={widths[index]! < sizes[index]!.needs} open={tab.key === active} closable={closable} onSelect={onSelect} onClose={closeHere} onHold={onHold} />
            ))}
          </ContextMenu.Trigger>
          {asked.on && <Fragment key={asked.times}>{menu(asked.on)}</Fragment>}
        </ContextMenu.Root>
        <span aria-hidden className="win-tabs-still no-drag" />
        <Arrow back onClick={() => turn(-1)} />
        <Arrow onClick={() => turn(1)} />
        <span className="win-tabs-new">
          <IconButton icon="plus" label={newName} disabled={!onNew} onClick={() => onNew?.()} />
        </span>
      </div>
    </div>
  );
}

function TabButton({
  tab,
  width,
  cut,
  open,
  closable,
  onSelect,
  onClose,
  onHold,
}: { tab: StripTab; width: number; /** Its name does not fit. */ cut: boolean; open: boolean } & Pick<Props, "closable" | "onSelect" | "onClose" | "onHold">) {
  if (tab.naming)
    return (
      <div data-by-scroll style={{ width }} className="flex h-7 flex-none items-center gap-1.5 rounded-r2 bg-card px-2.5 shadow-lift">
        <span className="grid w-4 flex-none grid-cols-[100%] place-items-center">{tab.lead}</span>
        {tab.naming}
      </div>
    );
  return (
    <div
      data-tab={tab.key}
      data-by-scroll
      style={{ width }}
      className={`group relative h-7 flex-none rounded-r2 transition-colors duration-120 ${open ? "bg-card shadow-lift" : "hover:bg-hover"}`}
      // On Linux the middle button pastes too, and by then the keys are in the field of the tab that comes next.
      onMouseUp={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button === 1 && closable) onClose(tab.key);
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={open}
        tabIndex={open ? 0 : -1}
        title={tab.name}
        onPointerDown={(press) => onHold(press, tab.key)}
        onClick={() => onSelect(tab.key)}
        onDoubleClick={() => tab.onKeep?.()}
        className={`flex size-full items-center gap-1.5 rounded-r2 pl-2.5 whitespace-nowrap transition-colors duration-120 group-hover:text-t1 ${closable ? "pr-5" : "pr-2.5"} ${open ? "text-t1" : "text-t2"}`}
      >
        <span className="grid w-4 flex-none grid-cols-[100%] place-items-center">{tab.lead}</span>
        <span className={`min-w-0 overflow-hidden ${cut ? "mask-r-from-[calc(100%-14px)]" : ""} ${tab.onKeep ? "-mr-[3px] pr-[3px] italic" : ""}`}>{tab.name}</span>
      </button>
      {tab.end && <span className="peer pointer-events-none absolute top-1 right-px grid size-5 place-items-center transition-opacity duration-120 group-hover:opacity-0">{tab.end}</span>}
      {closable && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Close ${tab.name}`}
          onClick={() => onClose(tab.key)}
          className={`absolute top-1.5 right-[3px] grid size-4 place-items-center rounded-r1 text-t3 transition-[opacity,color,background-color] duration-120 before:absolute before:-inset-y-1.5 before:-right-[3px] before:left-0 hover:bg-on hover:text-t1 ${open ? "peer-[:not(:empty)]:not-group-hover:opacity-0" : "not-group-hover:opacity-0"}`}
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}

/** Only while there is more that way. */
function Arrow({ back = false, onClick }: { back?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={back ? "Earlier tabs" : "Later tabs"}
      onClick={onClick}
      data-back={back || undefined}
      data-by-scroll
      className="win-tabs-arrow no-drag grid h-5.5 place-items-center rounded-r1 text-t2 hover:bg-on hover:text-t1"
    >
      <Icon name="chevron-right" size={14} />
    </button>
  );
}

/** A name that is typed has room for these letters at least. */
const ROOM_TO_TYPE = 18;

/** The New tab button and its gap, which the tabs leave room for. */
const NEW_TAB = 30;

/**
 * The room the tabs share, from `least`, under which they scroll, to `most`, what they need: past either, a side that slides or a window
 * that changes size draws nothing.
 *
 * A side that slides changes it once. `goal` is as wide as `box` will end: with less room to come the tabs are laid out for it at the
 * start, and with more they stay as they are until it is there.
 */
function useRoom(least: number, most: number) {
  const box = useRef<HTMLDivElement>(null);
  const goal = useRef<HTMLSpanElement>(null);
  const given = useRef(Infinity);
  const [room, setRoom] = useState(0);
  // Before the paint: a tab just opened needs more than the last room kept, and would show cut for a frame.
  useLayoutEffect(() => {
    const read = () => {
      const now = box.current!.getBoundingClientRect().width;
      const end = goal.current!.getBoundingClientRect().width;
      given.current = end - now < 0.5 ? end : Math.min(given.current, now);
      setRoom(Math.max(least, Math.min(most, Math.floor(given.current) - NEW_TAB)));
    };
    const watch = new ResizeObserver(read);
    read();
    watch.observe(box.current!);
    watch.observe(goal.current!);
    return () => watch.disconnect();
  }, [least, most]);
  return [box, goal, room] as const;
}
