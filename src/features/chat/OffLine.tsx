import { Icon } from "../../kit/Icon";
import { useChatMachine } from "../../state/chatMachine";

/** Said under what was read, while the chat's machine does not answer. */
export function OffLine({ sessionId }: { sessionId: string }) {
  const off = useChatMachine(sessionId);
  if (!off) return null;
  return (
    <p role="status" className="write-notice">
      <Icon name="laptop" size={15} className="text-t3" />
      <span className="truncate">{off}</span>
    </p>
  );
}
