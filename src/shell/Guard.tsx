import type { ReactNode } from "react";
import { Pictures } from "../features/pictures/Pictures";
import { Boundary, FailedCard, FailedPlace } from "../kit/Failed";
import { closeSettings, useSettings } from "../state/settings";
import { useEscape } from "../state/subviews";
import { leavePictures, useViewer } from "../state/viewer";

/** Something over the window. `open`: the person asked for it, and `onClose` puts it away; without them it comes by itself. */
export function Over({ what, title, open, onClose, children }: { what: string; title: string; open?: boolean; onClose?: () => void; children: ReactNode }) {
  return (
    <Boundary what={what} of={open} fallback={(retry) => open !== false && <FailedCard title={title} asked={open} onRetry={retry} onClose={onClose} />}>
      {children}
    </Boundary>
  );
}

/** The viewer of pictures, over the whole window. */
export function PicturesOver() {
  const open = useViewer((state) => state.open !== null);
  return (
    <Over what="pictures" title="Could not show the picture" open={open} onClose={leavePictures}>
      <Pictures />
    </Over>
  );
}

/** One of the pages over the middle and the right side, with what it takes their place with when it cannot be shown. */
export function Sheet({ of: over, label, children }: { of: "app" | "workspace" | "new"; label: string; children: ReactNode }) {
  const open = useSettings((state) => state.open && state.of === over);
  return (
    <Boundary what={`sheet:${over}`} of={open} fallback={(retry) => open && <FailedSheet label={label} onRetry={retry} />}>
      {children}
    </Boundary>
  );
}

function FailedSheet({ label, onRetry }: { label: string; onRetry: () => void }) {
  useEscape(() => true, closeSettings);
  return (
    <main aria-label={label} className="win-settings">
      <div className="win-strip" />
      <FailedPlace title="Could not show this page" onRetry={onRetry} />
    </main>
  );
}
