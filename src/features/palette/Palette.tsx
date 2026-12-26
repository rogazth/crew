import { Suspense, useEffect, useState } from "react";
import { ahead } from "../../kit/ahead";
import { usePalette } from "../../state/palette";
import { watchEveryChat } from "../../state/paletteReach";
import { useWorkspaces } from "../../state/workspaces";
import type { Window } from "./item";

// Not a plain lazy: it is mounted, closed, while the chat may still be on its way, and React would hold that back 300 ms with it.
const DIALOG = ahead(() => import("./PaletteDialog"));

/** The command palette. It is loaded, with the chats of every workspace, once the window has nothing else to do, so it opens at once. */
export function Palette({ window }: { window: Window }) {
  const open = usePalette((state) => state.open);
  const ready = useWorkspaces((state) => state.status === "ready");
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  useEffect(() => {
    if (!ready) return;
    const idle = requestIdleCallback(() => {
      watchEveryChat();
      // Offline from the dev server, it is asked for again when it is opened.
      DIALOG.get().then(
        () => setWanted(true),
        () => {},
      );
    });
    return () => cancelIdleCallback(idle);
  }, [ready]);
  return wanted ? (
    <Suspense>
      <DIALOG.Part window={window} />
    </Suspense>
  ) : null;
}
