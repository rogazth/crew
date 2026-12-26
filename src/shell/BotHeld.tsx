import { BotCell, BotRow } from "./BotRow";
import { SessionMark } from "./SessionMark";

/** The bot a drag carries, as a row and as a cell at once: over the grid one turns into the other, and its face grows (bots.css). */
export function BotHeld({ id, workspaceId }: { id: string; workspaceId: string }) {
  return (
    <>
      <span className="bot-held-row">
        <BotRow id={id} workspaceId={workspaceId} held />
      </span>
      <span className="bot-held-cell">
        <BotCell id={id} workspaceId={workspaceId} held />
      </span>
      <span className="bot-held-face">
        <SessionMark id={id} size={44} />
      </span>
    </>
  );
}
