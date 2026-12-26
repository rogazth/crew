import { useSessions } from "../../state/sessions";
import { isRetired, providerName } from "../../lib/models";
import { Writer } from "./composer/Writer";
import "./composer/composer.css";

/** Where the person writes, at the foot of the chat, or in the middle of it while it is `fresh`: nothing was said in it. A chat whose provider Crew no longer runs is only read. */
export function Composer({ sessionId, fresh }: { sessionId: string; fresh: boolean }) {
  const provider = useSessions((state) => state.rows[sessionId]?.provider ?? "");
  if (isRetired(provider)) return <p className="chat-off">{providerName(provider)} is no longer available, so this chat can only be read</p>;
  return <Writer sessionId={sessionId} fresh={fresh} />;
}
