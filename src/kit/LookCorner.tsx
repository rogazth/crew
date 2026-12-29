import { useRef, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Select, type Option } from "./Select";

// eslint-disable-next-line no-restricted-syntax -- asked for by the person: the one control that says it, and only while the window is developed.
const NAME = "Preview";
/** Which a dialog has while it is open. */
const DIALOG = "[role=dialog][aria-modal][data-open]";

/** What a page of settings or an editor can be looked at as, in the window's corner, on the page and over a dialog of it alike: pressed there, the dialog stays and
 *  the keys go back to where they were in it. Only while the window is developed: it goes with the last one that uses it. */
export function LookCorner<T extends string>({ options, value, className, atTop = false, onChange, children }: { options: readonly Option<T>[]; value: T; className: string; /** At the head of the window, off a phone, when what it shows comes at the foot. */ atTop?: boolean; onChange: (value: T) => void; /** What else is chosen there, after it. */ children?: ReactNode }) {
  const held = useRef<HTMLElement | null>(null);
  const hold = ({ currentTarget, target }: PointerEvent<HTMLElement>) => {
    // A press in its list is heard here too, and by then the list has them.
    if (!currentTarget.contains(target as Node)) return;
    const at = document.activeElement;
    held.current = at instanceof HTMLElement && at.closest("[role=dialog]") ? at : null;
  };
  const giveBack = ({ currentTarget, target }: FocusEvent<HTMLElement>) => {
    const dialog = document.querySelector(DIALOG);
    // Not what floats from it, which has the keys while it is open.
    if (!dialog || !currentTarget.contains(target)) return;
    // What had them may have gone with what was looked at.
    const to = held.current?.isConnected ? held.current : (dialog.querySelector<HTMLElement>("[data-first]:not(:disabled)") ?? dialog.querySelector<HTMLElement>("[data-leaves]"));
    to?.focus({ preventScroll: true });
  };
  return createPortal(
    // On a phone what is done in a dialog is at the foot of the window, so it goes over the dialog.
    <div
      data-look-corner=""
      onPointerDownCapture={hold}
      onFocus={giveBack}
      className={`no-drag pointer-events-auto fixed right-6 z-35 flex max-w-[calc(100vw-32px)] flex-wrap items-center gap-2 rounded-r3 bg-card py-1.5 pr-1.5 pl-3 text-label text-t3 shadow-float in-data-phone:right-4 in-data-phone:bottom-[calc(16px+env(safe-area-inset-bottom))] in-data-phone:[body:has([aria-modal][data-open])>&]:top-[calc(16px+env(safe-area-inset-top))] in-data-phone:[body:has([aria-modal][data-open])>&]:bottom-auto ${atTop ? "not-in-data-phone:top-5" : "bottom-5"}`}
    >
      {NAME}
      <Select label={NAME} options={options} value={value} className={className} onChange={onChange} />
      {children}
    </div>,
    document.body,
  );
}
