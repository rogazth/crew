import { lazy, Suspense } from "react";
import { useOwnPages } from "../../../state/ownPages";
import { useSessions } from "../../../state/sessions";
import { ConnectorsChip } from "./ConnectorsChip";
import { ContextRing } from "./ContextRing";
import { FolderChip } from "./FolderChip";
import { MachineChip } from "./MachineChip";
import { RoutinesChip } from "./RoutinesChip";
import { SubagentsChip } from "./SubagentsChip";

/** It comes with the first page an agent has. */
const OwnPagesChip = lazy(() => import("./OwnPagesChip"));

/** What is so of the chat: where it works, whoever works for it, the pages it has open in its own browser, its connectors, and how full its context is: not a bot's, which starts anew by itself. */
export function Tray({ sessionId, fresh, off }: { sessionId: string; fresh: boolean; off: boolean }) {
  const pages = useOwnPages((all) => Object.values(all).some(({ chats }) => chats.includes(sessionId)));
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  return (
    <div className="write-tray">
      <MachineChip sessionId={sessionId} fresh={fresh} />
      <FolderChip sessionId={sessionId} fresh={fresh} />
      <SubagentsChip sessionId={sessionId} />
      <RoutinesChip sessionId={sessionId} />
      {pages && (
        <Suspense>
          <OwnPagesChip sessionId={sessionId} />
        </Suspense>
      )}
      <span className="flex-1" />
      <ConnectorsChip sessionId={sessionId} />
      {!fresh && !bot && <ContextRing sessionId={sessionId} off={off} />}
    </div>
  );
}
