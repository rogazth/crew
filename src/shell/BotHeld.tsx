import type { Sizes } from "./botLayout";
import { BotCell, BotRow } from "./BotRow";
import { SessionMark } from "./SessionMark";

/** The bot a drag carries, as a row and as a cell at once: over the grid one turns into the other, and its face grows (bots.css). */
export function BotHeld({ id, workspaceId, sizes }: { id: string; workspaceId: string; sizes: Sizes }) {
  return (
    <>
      <span className="bot-held-row">
        <BotRow id={id} size={sizes.face} workspaceId={workspaceId} held />
      </span>
      <span className="bot-held-cell">
        <BotCell id={id} size={sizes.big} workspaceId={workspaceId} held />
      </span>
      <span className="bot-held-face">
        <SessionMark id={id} size={sizes.big} />
      </span>
    </>
  );
}
