import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { useNewRoutine } from "../../state/newRoutines";

const DIALOG = ahead(() => import("./NewRoutineDialog"));

/** The dialog a routine is made in, over what one is doing. */
export function NewRoutine() {
  const draft = useNewRoutine((state) => state.draft);
  // It is still seen as it goes.
  const [seen, setSeen] = useState(draft);
  if (draft && draft !== seen) setSeen(draft);
  useAhead(DIALOG);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part open={draft !== null} draft={seen} />
      </Suspense>
    )
  );
}
