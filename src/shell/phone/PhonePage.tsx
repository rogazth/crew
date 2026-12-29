import { useLayoutEffect, useRef, type ReactNode } from "react";
import { PhoneBack } from "./PhoneBack";

/** The row of a page that goes up with it. Only that of the main panel stays (PhoneHead). */
export function PhoneOver() {
  return (
    <div className="phone-over">
      <PhoneBack />
    </div>
  );
}

/** A list that is a page there and in a window is in the sidebar. Come back to, it is where it was; `open` again, at its start. */
export function PhonePage({ open, children }: { open: boolean; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) page.current!.scrollTop = 0;
  }, [open]);
  return (
    <div ref={page} className="phone-page">
      <PhoneOver />
      {children}
    </div>
  );
}
