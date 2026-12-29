import { Mark } from "../../kit/Mark";
import { BotFace } from "../../state/BotFace";
import { useSessions } from "../../state/sessions";

/** Whoever is named in a line of words, small and still: a bot's face, or the mark of what a session runs on. */
export function Portrait({ sessionId }: { sessionId: string }) {
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const provider = useSessions((state) => state.rows[sessionId]?.provider ?? "");
  return bot ? <BotFace sessionId={sessionId} size={16} past /> : <Mark provider={provider} />;
}
