import { useRef, type ComponentProps } from "react";

/** A finger that went further than this was not tapping. */
const STILL = 10;

/**
 * Presses a button with the finger itself, for what must answer while something scrolls by itself: a browser takes such a tap for the one
 * that stops the scroll, and gives it no click. A mouse, a key and a screen reader click as ever.
 */
export function useTap(act: () => void): Pick<ComponentProps<"button">, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onTouchEnd" | "onClick"> {
  const finger = useRef<{ id: number; x: number; y: number } | null>(null);
  /** The finger did it, and what the browser makes of the same tap is still to come. */
  const done = useRef(false);
  return {
    onPointerDown: ({ pointerType, isPrimary, pointerId: id, clientX: x, clientY: y }) => {
      done.current = false;
      finger.current = pointerType === "touch" && isPrimary ? { id, x, y } : null;
    },
    onPointerMove: ({ pointerId, clientX, clientY }) => {
      const from = finger.current;
      if (from?.id === pointerId && Math.hypot(clientX - from.x, clientY - from.y) > STILL) finger.current = null;
    },
    onPointerCancel: () => (finger.current = null),
    onPointerUp: ({ pointerId, clientX, clientY }) => {
      const from = finger.current;
      finger.current = null;
      if (from?.id !== pointerId || Math.hypot(clientX - from.x, clientY - from.y) > STILL) return;
      done.current = true;
      act();
    },
    // No click comes of it: the button may be gone by then, and the click would go to what is under it.
    onTouchEnd: (event) => {
      if (done.current && event.cancelable) event.preventDefault();
    },
    // One that comes all the same is the same tap. A key and a screen reader have no count.
    onClick: ({ detail }) => {
      const again = done.current && detail > 0;
      done.current = false;
      if (!again) act();
    },
  };
}
