import { Mark } from "../kit/Mark";
import { BotFace } from "../state/BotFace";
import { useSessions } from "../state/sessions";

/** Who a chat is with: the bot's face, or the mark of the session's provider. */
export function SessionMark({ id, size, looks }: { id: string; size: number; looks?: boolean }) {
  const kind = useSessions((state) => state.rows[id]?.kind);
  const provider = useSessions((state) => state.rows[id]?.provider);
  if (kind === "bot") return <BotFace sessionId={id} size={size} {...(looks ? { looks } : {})} />;
  return provider ? <Mark provider={provider} /> : <span style={{ width: size, height: size }} />;
}
