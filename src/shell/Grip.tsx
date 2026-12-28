import { useState, type PointerEvent as Press } from "react";
import { settle, setWidth, useFrame, WIDTHS, type Side } from "../state/frame";

/** How far an arrow key moves it. */
const STEP = 24;
/** In Inset the panel is drawn this much narrower than its column, by the ground around it (shell.css, --pi). */
const GROUND = 12;

/** `grows`: which way the pointer goes to make it wider. `least` and `most` as shell.css has them, --sw and --pw. */
const SIDES = {
  side: { label: "Resize the sidebar", grows: 1, least: 220, most: 400 },
  panel: { label: "Resize the right side", grows: -1, least: 332, most: window.screen.width },
};

const windowOf = (grip: Element) => grip.closest<HTMLElement>(".win")!;

/** The column's width as it is drawn: the window has the last word on what fits. */
function drawnWidth(win: HTMLElement, of: Side): number {
  const ground = of === "panel" && win.dataset.layout === "inset" ? GROUND : 0;
  return win.querySelector<HTMLElement>(`.win-${of}`)!.offsetWidth + ground;
}

const draw = (win: HTMLElement, of: Side, width: number) => win.style.setProperty(`--${of}-width`, `${width}px`);

/** Keeps what the window makes of a width. It goes in the style too: the store may hold this very width already, and then nothing draws. */
function keep(win: HTMLElement, of: Side, width: number) {
  draw(win, of, width);
  const drawn = drawnWidth(win, of);
  draw(win, of, drawn);
  setWidth(of, drawn);
}

/** The handle of a side. While it is held the width goes straight to the window's style: nothing draws until it is let go. */
export function Grip({ of }: { of: Side }) {
  const width = useFrame((state) => state[`${of}Width`]);
  const [held, setHeld] = useState(false);
  const { label, grows, least, most } = SIDES[of];

  const hold = (event: Press<HTMLDivElement>) => {
    if (event.button !== 0) return;
    settle();
    const grip = event.currentTarget;
    const win = windowOf(grip);
    const from = { x: event.clientX, width: drawnWidth(win, of) };
    let to: number | null = null;
    grip.setPointerCapture(event.pointerId);
    setHeld(true);
    const move = (moved: PointerEvent) => {
      to = from.width + (moved.clientX - from.x) * grows;
      draw(win, of, to);
    };
    const drop = () => {
      grip.removeEventListener("pointermove", move);
      setHeld(false);
      if (to !== null) keep(win, of, to);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("lostpointercapture", drop, { once: true });
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      data-of={of}
      data-held={held || undefined}
      className="win-grip no-drag"
      onPointerDown={hold}
      onDoubleClick={(event) => {
        // Its own width, not what fits today: a window that grows gives it back.
        const own = WIDTHS[`${of}Width`];
        draw(windowOf(event.currentTarget), of, own);
        setWidth(of, own);
      }}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
        const win = windowOf(event.currentTarget);
        if (by) keep(win, of, drawnWidth(win, of) + by * grows);
      }}
    />
  );
}
