import { Dialog as Base } from "@base-ui/react/dialog";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { IconButton } from "../../kit/IconButton";
import { useMedia } from "../../kit/useMedia";
import { matches, PHONE } from "../../lib/media";
import { picturesOf } from "../../state/chatPictures";
import { useFulls, wantFull } from "../../state/fullPictures";
import { leavePictures, type Pressed, type Shown } from "../../state/viewer";
import { grow, placeOnPage, putAway, shrink } from "./grow";
import { takeInHand, type Hands } from "./hands";
import { PictureActions } from "./PictureActions";
import { Slide } from "./Slide";
import { stepOver } from "./step";
import "../../kit/webIcons";
import "./viewer.css";

/** There are fingers to go through them: the ones beside it are drawn, to come in with one. */
const FINGERS = "(any-pointer: coarse)";

/** Those it goes through. One that is not among its chat's, as when it was just written, is alone. */
function allOf(open: Pressed): readonly Shown[] {
  const all = "beside" in open ? open.beside : picturesOf(open.sessionId);
  return all.some(({ id }) => id === open.picture.id) ? all : [open.picture];
}

/** A picture whole, and as close as one wants. It comes from where it was pressed and goes back there. */
export default function PictureViewer({ open }: { open: Pressed & { back: Element | null } }) {
  const [pictures] = useState(() => allOf(open));
  const [at, setAt] = useState(() => pictures.findIndex(({ id }) => id === open.picture.id));
  const picture = pictures[at]!;
  const { id } = picture;
  const full = useFulls((state) => state[id]);
  const [zoomed, setZoomed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Of the picture alone, after a tap.
  const [bare, setBare] = useState(false);
  const [fingers] = useState(() => matches(FINGERS));
  const phone = useMedia(PHONE);
  const [problem, setProblem] = useState<string | null>(null);

  const popup = useRef<HTMLDivElement>(null);
  const [reel, setReel] = useState<HTMLDivElement | null>(null);
  // It is in a portal, and there only once there is something to draw.
  const [hold, setHold] = useState<HTMLDivElement | null>(null);
  const hands = useRef<Hands | null>(null);
  const grown = useRef(false);

  // The ones beside it come once it is here, so going on is at once. A finger goes through many.
  useEffect(() => wantFull((fingers ? [0, 1, -1, 2, -2] : [0, 1, -1]).flatMap((by) => pictures[at + by] ?? [])), [pictures, at, fingers]);
  useEffect(() => () => wantFull([]), []);

  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    if (hold) await shrink(hold, placeOnPage(id), () => flushSync(leavePictures));
    else leavePictures();
  };
  const go = (by: 1 | -1) => {
    if (!pictures[at + by]) return;
    setAt(at + by);
    setProblem(null);
  };

  const beside = useEffectEvent(() => ({ before: at > 0, after: at < pictures.length - 1 }));
  const goNow = useEffectEvent((by: 1 | -1) => flushSync(() => go(by)));
  const leaveNow = useEffectEvent(() => void leave());
  const lift = useEffectEvent((up: boolean) => putAway(up ? placeOnPage(id) : null));
  useLayoutEffect(() => {
    if (!reel) return;
    hands.current = takeInHand(reel.parentElement!, reel, setZoomed, {
      beside: () => beside(),
      go: (by) => goNow(by),
      leave: () => leaveNow(),
      tap: () => setBare((was) => !was),
      lift: (up) => lift(up),
    });
    return () => {
      hands.current?.stop();
      hands.current = null;
    };
  }, [reel]);
  useLayoutEffect(() => hands.current?.take(hold), [hold, reel]);
  useEffect(() => stepOver((shown) => (shown ? leavePictures() : leaveNow())), []);
  useLayoutEffect(() => {
    if (!hold || grown.current) return;
    grown.current = true;
    void grow(hold, placeOnPage(id));
  }, [hold, id]);

  const { back } = open;
  useEffect(() => () => void (back instanceof HTMLElement && back.isConnected && back.focus({ preventScroll: true })), [back]);

  // Heard before the dialog, which keeps the arrows for itself, and wherever the focus is.
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || leaving) return;
    if (hands.current?.key(event.key)) event.preventDefault();
    else if (event.key === "ArrowLeft") go(-1);
    else if (event.key === "ArrowRight") go(1);
  });
  useEffect(() => {
    const heard = (event: KeyboardEvent) => press(event);
    document.addEventListener("keydown", heard, true);
    return () => document.removeEventListener("keydown", heard, true);
  }, []);

  const many = pictures.length > 1;
  return (
    <Base.Root open onOpenChange={(next) => next || void leave()}>
      <Base.Portal>
        <Base.Popup
          ref={popup}
          // The window's own shortcuts look for it (shell/shortcuts.ts).
          aria-modal
          aria-label={picture.name}
          initialFocus={popup}
          finalFocus={false}
          className="viewer no-drag"
          data-zoomed={zoomed || undefined}
          data-leaving={leaving || undefined}
          data-bare={(bare && !problem) || undefined}
        >
          <div className="viewer-stage" onClick={({ target }) => target instanceof Element && !target.closest(".viewer-hold") && void leave()}>
            <div ref={setReel} className="viewer-reel">
              {pictures.map((one, i) =>
                i === at || (fingers && Math.abs(i - at) === 1) ? (
                  <Slide key={i} picture={one} side={i < at ? "before" : i > at ? "after" : null} onHold={setHold} onProblem={setProblem} />
                ) : null,
              )}
            </div>
          </div>
          <header className="viewer-head">
            <h2 className="truncate text-body font-medium text-t1">{picture.name}</h2>
            <div>
              <PictureActions key={id} picture={picture} full={full ?? null} onProblem={setProblem} />
              <IconButton icon="x" label="Close" onClick={() => void leave()} />
            </div>
          </header>
          {many && !phone && (
            <>
              <IconButton icon="chevron-left" label="Previous picture" className="viewer-step absolute left-2.5" disabled={at === 0} onClick={() => go(-1)} />
              <IconButton icon="chevron-right" label="Next picture" className="viewer-step absolute right-2.5" disabled={at === pictures.length - 1} onClick={() => go(1)} />
            </>
          )}
          <footer className="viewer-foot">
            {problem ? (
              <span role="alert" className="text-bad">
                {problem}
              </span>
            ) : (
              many && <span className="text-t3">{`${at + 1} of ${pictures.length}`}</span>
            )}
          </footer>
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}
