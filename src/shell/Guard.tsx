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

/** Settings, over the middle and the right side, with what it takes their place with when it cannot be shown. */
export function Sheet({ children }: { children: ReactNode }) {
  const open = useSettings((state) => state.open && state.of === "app");
  return (
    <Boundary what="sheet:app" of={open} fallback={(retry) => open && <FailedSheet onRetry={retry} />}>
      {children}
    </Boundary>
  );
}

function FailedSheet({ onRetry }: { onRetry: () => void }) {
  useEscape(() => true, closeSettings);
  return (
    <main aria-label="Settings" className="win-settings">
      <div className="win-strip" />
      <FailedPlace title="Could not show this page" onRetry={onRetry} />
    </main>
  );
}
