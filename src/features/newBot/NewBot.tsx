import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { useNewBot } from "../../state/newBots";

const DIALOG = ahead(() => import("./NewBotDialog"));
/** With the dialog, so the model it opens is here before the tap: otherwise that card comes up after the other has gone. */
const MODELS = ahead(() => import("./StartModels"));

/** The dialog a bot is made in, over what one is doing. */
export function NewBot() {
  const draft = useNewBot((state) => state.draft);
  // It is still seen as it goes.
  const [seen, setSeen] = useState(draft);
  if (draft && draft !== seen) setSeen(draft);
  useAhead(DIALOG);
  useAhead(MODELS);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part open={draft !== null} draft={seen} />
      </Suspense>
    )
  );
}
