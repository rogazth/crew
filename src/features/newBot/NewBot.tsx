import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { useNewBot } from "../../state/newBots";

const DIALOG = ahead(() => import("./NewBotDialog"));

/** The dialog a bot is made in, over what one is doing. */
export function NewBot() {
  const draft = useNewBot((state) => state.draft);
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
