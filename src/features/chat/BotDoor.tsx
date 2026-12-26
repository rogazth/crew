import { BotFace } from "../../state/BotFace";
import { openProfile, useProfileShows } from "../../state/profiles";
import { useSessions } from "../../state/sessions";

/** The way from a bot's chat to who it is and what it knows: its face, over what is said. */
export function BotDoor({ sessionId }: { sessionId: string }) {
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const open = useProfileShows(workspaceId, sessionId);
  return (
    <div className="chat-door">
      <button type="button" aria-expanded={open} onClick={() => openProfile(workspaceId, sessionId)}>
        <BotFace sessionId={sessionId} size={22} />
        Profile
      </button>
    </div>
  );
}
