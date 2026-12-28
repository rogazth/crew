import { Suspense, useState } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { useBotOpen } from "../../state/profiles";

const DIALOG = ahead(() => import("./BotDialog"));

/** The settings of a bot, over what one is doing. */
export function Bot() {
  const open = useBotOpen((state) => state.open);
  // They are still seen as they go.
  const [seen, setSeen] = useState(open);
  if (open && open !== seen) setSeen(open);
  useAhead(DIALOG);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part open={open !== null} profile={seen} />
      </Suspense>
    )
  );
}
