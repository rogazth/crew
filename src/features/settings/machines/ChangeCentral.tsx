import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { useCentralAsk } from "../../../state/centralMove";

const DIALOG = ahead(() => import("./MakeCentral"));

/** The change of main computer, over the whole window: once it moves, nothing under it is used, whatever it was opened from. */
export function ChangeCentral() {
  const open = useCentralAsk((state) => state.open);
  // It is still seen as it goes.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  useAhead(DIALOG);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part />
      </Suspense>
    )
  );
}
