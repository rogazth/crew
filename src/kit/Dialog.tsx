import { Dialog as Base } from "@base-ui/react/dialog";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { PHONE } from "../lib/media";
import { Button } from "./Button";
import { DrawerGrip } from "./DrawerHead";
import { followHeight } from "./followHeight";
import { IconButton } from "./IconButton";
import { InDialog } from "./inDialog";
import { useComes } from "./useComes";
import { useMedia } from "./useMedia";

type DialogProps = {
  open: boolean;
  label: string;
  width: number;
  /** About how high it is at most: it is centred for that, so its head stays where it is when what is in it changes. */
  tall: number;
  /** It is always that high, or as the window lets it: what is in it has parts that take each other's place, each with its own scroll (Page). */
  steady?: boolean;
  /** Its title (DialogTitle), or null where what is in it says it, a drawing or a code with its words and one button. Going by steps, it is what the one that is open asks, and nothing tells which one it is. */
  head: ReactNode;
  /** What stays under all of it (DialogFoot), if there is anything. */
  foot: ReactNode;
  /** ⌘ and Enter, from anywhere in it but a field that has them for itself (`data-own-submit`). */
  onSubmit?: () => void;
  /** The person's way out. `escape`: by that key, which something open inside it may take for itself. Null: there is nothing to go back to, and on a phone it is not dragged out either. */
  onLeave: ((escape: boolean) => void) | null;
  /** Its × is not there: what is in it says the way out. */
  unmarked?: boolean;
  /** Asked in its place, before what is typed is let go of. */
  asks: Asks;
  /** Whether it closed for what it made, which has the keys then. Else they go back to where they were. */
  goesOn: () => boolean;
  children: ReactNode;
};

type Asks = { on: boolean; question: string; onStay: () => void; onDiscard: () => void };

const CARD =
  "no-drag fixed inset-x-0 mx-auto rounded-r3 bg-sheet text-t2 shadow-dialog outline-none transition-[opacity,translate,scale] duration-240 ease-out group-data-ending-style/dialog:scale-98 group-data-ending-style/dialog:duration-150";
/** The one that is not there now: it goes sooner than the other comes. */
const AWAY = "scale-98 opacity-0 duration-150!";

/** A card over the window, which is dimmed: a head, what scrolls under it, and a foot. All that is seen of it is in one column, 20 from each side: its title,
 *  what starts and ends each row, the stroke of an icon with nothing around it, and its buttons. Only what lights a row goes past it (`data-flat`, Card.tsx). It is as high as what is in it. It opens with the keys on what is
 *  marked `data-first`. There is one at a time: what is asked on the way out takes its place, and it comes back as it was. */
export function Dialog({ open, label, width, tall, steady = false, head, foot, onSubmit, onLeave, unmarked = false, asks, goesOn, children }: DialogProps) {
  const popup = useRef<HTMLDivElement>(null);
  const asked = useRef<HTMLDivElement>(null);
  // It goes as what it was last.
  const [asking, setAsking] = useState(asks.on);
  if (open && asks.on !== asking) setAsking(asks.on);
  const phone = useMedia(PHONE);
  // On a phone it is not in the page until it is asked: drawn under the drawer, the keyboard brings it into sight. It comes up from the foot, and it is dropped once it has gone back down.
  const [drawn, setDrawn] = useState(false);
  const [down, setDown] = useState(false);
  if (phone && asking && !drawn) {
    setDrawn(true);
    setDown(true);
  }
  if (phone && open && !asking && drawn && !down) setDown(true);
  if (!phone && drawn) setDrawn(false);
  const { stay, hold } = useTurns(asking, !phone || !down);
  const comes = useComes(open);
  useLayoutEffect(() => {
    if (!phone || !drawn || !down || !asking) return;
    const card = asked.current;
    // Just put in the page, one frame is still its first style: it is held down for the one after that, and then comes up.
    if (card) void card.getBoundingClientRect();
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setDown(false));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(inner);
    };
  }, [phone, drawn, down, asking]);
  useLayoutEffect(() => {
    if (!phone || !drawn || !down || asking) return;
    const card = asked.current;
    if (!card) return;
    let stopped = false;
    let again = 0;
    const hide = () => {
      if (!stopped) setDrawn(false);
    };
    const leaving = () => card.getAnimations().filter((one): one is CSSTransition => one instanceof CSSTransition && (one.transitionProperty === "translate" || one.transitionProperty === "opacity"));
    const wait = (left: number) => {
      const going = leaving();
      // Not `bottom`: the keyboard moves that, and it is not this card going.
      if (going.length > 0) void Promise.all(going.map((one) => one.finished.then(() => {}, () => {}))).then(hide);
      else if (left > 0) again = requestAnimationFrame(() => wait(left - 1));
      else hide();
    };
    const frame = requestAnimationFrame(() => wait(1));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(again);
    };
  }, [phone, drawn, down, asking]);

  const press = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter") return;
    // The key that asked, still held down, does not answer.
    if (asking) return event.repeat && event.preventDefault();
    if (!onSubmit || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    const at = event.target as Element;
    // Not from a menu of it, which floats over the window.
    if (!event.currentTarget.contains(at) || at.closest("[data-own-submit]")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onSubmit();
  };
  return (
    <Base.Root
      open={comes}
      onOpenChange={(next, { reason, event }) => {
        // Neither the second press of a double one, nor the key still held down, answers what the first one asked.
        if (next || (event instanceof KeyboardEvent && event.repeat) || (event instanceof MouseEvent && event.detail > 1)) return;
        if (asking) asks.onStay();
        else onLeave?.(reason === "escape-key");
      }}
    >
      <Base.Portal>
        {/* Pressed, it does not take the keys from what is in the card. */}
        <Base.Backdrop forceRender onMouseDown={(event) => event.preventDefault()} className="no-drag fixed inset-0 z-30 bg-veil transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        {/* Only holds both cards, and the keys in them. */}
        <Base.Popup
          ref={popup}
          role="presentation"
          onKeyDownCapture={press}
          initialFocus={() => popup.current?.querySelector<HTMLElement>("[data-first]") ?? true}
          finalFocus={() => !goesOn()}
          className="group/dialog fixed inset-x-0 top-0 z-30 h-0 outline-none transition-opacity duration-240 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0"
        >
          <div
            role="dialog"
            // The window's own shortcuts look for it (shell/shortcuts.ts).
            aria-modal
            aria-label={label}
            data-open={(open && !asking) || undefined}
            // Not dragged out (drawers.ts).
            data-stays={onLeave ? undefined : ""}
            inert={asking}
            aria-hidden={asking || undefined}
            onFocusCapture={hold}
            style={{ "--top": `max(20px, calc(50vh - ${tall / 2}px))`, width: `min(${width}px, calc(100% - 32px))`, ...(steady && { height: `min(${tall}px, calc(100vh - 40px))` }) } as CSSProperties}
            className={`${CARD} [--surface:var(--sheet)] top-(--top) flex max-h-[calc(100vh-var(--top)-20px)] flex-col overflow-hidden group-data-starting-style/dialog:translate-y-2.5 group-data-starting-style/dialog:scale-98 ${asking ? AWAY : ""}`}
          >
            <DrawerGrip />
            {/* What is in it goes up to its edge as a title leaves. */}
            <div aria-hidden className={`flex-none transition-[height] duration-320 ease-out in-data-phone:transition-none motion-reduce:transition-none ${head ? "absolute h-10" : "h-0"}`} />
            {/* With no title only the way out is there, over what it holds, which has all of the card to be centred in. */}
            <header className={`z-1 flex flex-none items-start gap-3 px-5 pt-3 ${head ? "relative" : "absolute top-0 right-0"}`}>
              {head && <div className="min-h-7 min-w-0 flex-1">{head}</div>}
              {onLeave && !unmarked && <Base.Close data-leaves="" render={<IconButton icon="x" label="Close" className="-mr-[8.8px] in-data-phone:-mr-[12.8px]" />} />}
            </header>
            {steady ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <InDialog value={true}>{children}</InDialog>
              </div>
            ) : (
              <div data-flat data-fade className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain transition-[height] duration-320 ease-out [scrollbar-width:none] motion-reduce:transition-none">
                <div ref={followHeight} className="flow-root">
                  {children}
                </div>
              </div>
            )}
            {foot}
          </div>
          {(!phone || drawn) && (
            <div
              ref={asked}
              role="alertdialog"
              aria-modal
              aria-label={asks.question}
              data-open={(open && asking) || undefined}
              inert={!asking || (phone && down)}
              aria-hidden={!asking || (phone && down) || undefined}
              className={`floats ${CARD} inset-y-0 my-auto h-fit w-[min(400px,calc(100%-32px))] ${asking ? "" : `translate-y-1.5 ${AWAY}`}`}
            >
              <h2 className="px-5 pt-5 text-name font-strong text-pretty text-t1">{asks.question}</h2>
              <div className="flex justify-end gap-2 px-5 pt-5 pb-4">
                <Button ref={stay} small onClick={asks.onStay}>
                  Keep editing
                </Button>
                {/* What closes a tab, pressed again, is this one (shell/shortcuts.ts). */}
                <Button small data-discards="" onClick={(event) => event.detail < 2 && asks.onDiscard()}>
                  <span className="text-bad">Discard</span>
                </Button>
              </div>
            </div>
          )}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** As it asks, the keys go to the answer that loses nothing, and back to what had them with it. `ready`: it can take them, which on a phone it cannot while it is still at the foot. `hold`: hears what has them. */
function useTurns(asking: boolean, ready: boolean) {
  const stay = useRef<HTMLButtonElement>(null);
  const held = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!asking || !ready) return;
    stay.current?.focus({ preventScroll: true });
    return () => held.current?.focus({ preventScroll: true });
  }, [asking, ready]);
  const hold = ({ target }: { target: EventTarget }) => {
    // The way out is not what they were at.
    if (target instanceof HTMLElement && !target.closest("[data-leaves]")) held.current = target;
  };
  return { stay, hold };
}

/** What a dialog is, in its head. `onBack`: it is inside another, and that is the way back to it. */
export function DialogTitle({ onBack, children }: { onBack?: (() => void) | null; children: ReactNode }) {
  const title = <h2 className="truncate pt-[3px] text-name font-strong text-t1">{children}</h2>;
  if (!onBack) return title;
  return (
    <div className="flex min-w-0 items-start gap-1">
      <IconButton icon="back" label="Back" className="-ml-[8.8px] in-data-phone:-ml-[12.8px]" onClick={onBack} />
      {title}
    </div>
  );
}

type DialogFootProps = {
  /** Under a hairline: what is over it is one of several. */
  lined?: boolean;
  /** Why it could not be done, or what one has to know first. */
  problem: string | null;
  notice: string | null;
  /** At its other end: the way back. */
  start?: ReactNode;
  /** There is nothing more to do in it. */
  gone?: boolean;
  /** What is done from here. */
  children: ReactNode;
};

/** The way back, at the start of a dialog's foot. */
export const DialogBack = ({ disabled = false, onClick }: { disabled?: boolean; onClick: () => void }) => (
  <Button small look="quiet" icon="chevron-left" className="-ml-[10.8px] pl-1.5!" disabled={disabled} onClick={onClick}>
    Back
  </Button>
);

/** A dialog's foot, always as high, whatever it says. */
export function DialogFoot({ lined = false, problem, notice, start, gone = false, children }: DialogFootProps) {
  const said = problem ?? notice;
  return (
    <footer inert={gone} className={`grid flex-none transition-[grid-template-rows,opacity] duration-320 ease-out ${gone ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"}`}>
      <div className="min-h-0 overflow-hidden">
        <div className={`relative flex items-center gap-2 ${lined ? "h-[49px] px-5 pt-px in-data-phone:h-[57px] shadow-[inset_0_1px_var(--line)]" : "h-14 px-5 pb-1"}`}>
          {start}
          <p
            role={problem ? "alert" : "status"}
            title={said ?? undefined}
            className={`line-clamp-2 min-w-0 flex-1 text-label wrap-anywhere select-text ${problem ? "text-bad" : "text-t2"}`}
          >
            {said}
          </p>
          {children}
        </div>
      </div>
    </footer>
  );
}
