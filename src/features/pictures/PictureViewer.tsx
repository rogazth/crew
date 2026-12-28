import { Dialog as Base } from "@base-ui/react/dialog";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { Spinner } from "../../kit/Signal";
import { picturesOf } from "../../state/chatPictures";
import { useFulls, wantFull } from "../../state/fullPictures";
import { keyOf, useThumbnails } from "../../state/thumbnails";
import { leavePictures, type Pressed, type Shown } from "../../state/viewer";
import { grow, placeOnPage, shrink } from "./grow";
import { takeInHand, type Hands } from "./hands";
import { PictureActions } from "./PictureActions";
import { pictureMenu } from "./keep";
import "../../kit/webIcons";
import "./viewer.css";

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
  const small = useThumbnails((state) => ("source" in picture ? state[keyOf(picture.source)] : undefined));
  const full = useFulls((state) => state[id]);
  const drawn = full ?? small;
  const [zoomed, setZoomed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const popup = useRef<HTMLDivElement>(null);
  // It is in a portal, and there only once there is something to draw.
  const [hold, setHold] = useState<HTMLDivElement | null>(null);
  const hands = useRef<Hands | null>(null);
  const grown = useRef(false);

  // The ones beside it come once it is here, so going on is at once.
  useEffect(() => wantFull([pictures[at], pictures[at + 1], pictures[at - 1]].filter((one) => one !== undefined)), [pictures, at]);
  useEffect(() => () => wantFull([]), []);

  useLayoutEffect(() => {
    if (!hold) return;
    hands.current = takeInHand(hold, setZoomed);
    return () => {
      hands.current?.stop();
      hands.current = null;
    };
  }, [hold]);
  useLayoutEffect(() => hands.current?.start(), [id]);
  useLayoutEffect(() => {
    if (!hold || grown.current) return;
    grown.current = true;
    void grow(hold, placeOnPage(id));
  }, [hold, id]);

  const { back } = open;
  useEffect(() => () => void (back instanceof HTMLElement && back.isConnected && back.focus({ preventScroll: true })), [back]);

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
        >
          <div className="viewer-stage" onClick={(event) => event.target === event.currentTarget && void leave()}>
            {drawn ? (
              <div
                ref={setHold}
                className="viewer-hold"
                data-zoomed={zoomed || undefined}
                data-ground={small?.ground ?? undefined}
                data-width={drawn.width}
                style={{ "--w": drawn.width, "--ratio": drawn.width / drawn.height } as CSSProperties}
                onContextMenu={(event) => {
                  if (!full) return;
                  event.preventDefault();
                  void pictureMenu(full, picture.file, { x: event.clientX, y: event.clientY }).then((failed) => failed && setProblem("The picture could not be copied."));
                }}
              >
                <img key={id} src={drawn.url} alt={picture.name} draggable={false} />
              </div>
            ) : full === null ? (
              <p className="viewer-none">
                <Icon name="image" size={20} className="text-t3" />
                This picture can’t be read.
              </p>
            ) : (
              <span className="viewer-late">
                <Spinner />
              </span>
            )}
          </div>
          <header className="viewer-head">
            <h2 className="truncate text-body font-medium text-t1">{picture.name}</h2>
            <div>
              <PictureActions key={id} picture={picture} full={full ?? null} onProblem={setProblem} />
              <IconButton icon="x" label="Close" onClick={() => void leave()} />
            </div>
          </header>
          {many && (
            <>
              <IconButton icon="chevron-left" label="Previous picture" className="viewer-step left-2.5" disabled={at === 0} onClick={() => go(-1)} />
              <IconButton icon="chevron-right" label="Next picture" className="viewer-step right-2.5" disabled={at === pictures.length - 1} onClick={() => go(1)} />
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
