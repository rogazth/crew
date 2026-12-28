import type { ReactNode } from "react";

/** A card with what is so of it under it, on a tone that shows past its foot, as the composer's: as wide as the card, and with its corners. The two are one thing of a list.
 *  Without a tray it is only the card. */
export const Trayed = ({ tray, children, ...rest }: { tray: ReactNode; children: ReactNode; role?: string; title?: string | undefined }) => (
  <div className={`flex min-w-0 flex-col rounded-r3 ${tray ? "bg-tray shadow-lift" : ""}`} {...rest}>
    {children}
    {tray}
  </div>
);
