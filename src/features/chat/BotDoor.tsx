import { BotFace } from "../../state/BotFace";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";

/** The way from a bot's chat to who it is and what it knows: its face, over what is said. */
export function BotDoor({ sessionId }: { sessionId: string }) {
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  return (
    <div className="chat-door">
      <button type="button" aria-haspopup="dialog" onClick={() => openProfile(workspaceId, sessionId)}>
        <BotFace sessionId={sessionId} size={22} />
        Profile
      </button>
    </div>
  );
}
