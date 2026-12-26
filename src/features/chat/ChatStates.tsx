import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { BotFace } from "../../state/BotFace";
import { useChatMachine, useUnlistedChat } from "../../state/chatMachine";
import { useSessions } from "../../state/sessions";
import { reloadChat } from "../../state/transcripts";

/** Nothing for a moment, as most open sooner, and then where the words will be. */
export function ChatLoading() {
  return (
    <div role="status" aria-label="Loading" className="chat-loading">
      {[62, 100, 92, 48, 38, 100, 84].map((width, at) => (
        <i key={at} style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}

export function ChatEmpty({ sessionId }: { sessionId: string }) {
  const name = useSessions((state) => state.rows[sessionId]?.name ?? "");
  const provider = useSessions((state) => (state.rows[sessionId]?.kind === "bot" ? null : state.rows[sessionId]?.provider));
  return <Empty lead={provider ? <Mark provider={provider} vivid /> : <BotFace sessionId={sessionId} size={26} />} title={name} />;
}

/** Nothing of it could be read, and it goes on trying: with its machine off, that is what is said. */
export function ChatFailed({ sessionId }: { sessionId: string }) {
  const off = useChatMachine(sessionId);
  // The line under it says which machine.
  if (off) return <Empty lead={<Icon name="laptop" size={20} />} title="Nothing here yet" />;
  return (
    <Empty lead={<Icon name="alert" size={20} />} title="Could not open this chat">
      <Button className="mt-3" onClick={() => reloadChat(sessionId)}>
        Try again
      </Button>
    </Empty>
  );
}

/** It is on no list. That is not to say it is nowhere: its machine may not have answered yet. */
export function ChatUnlisted({ workspaceId }: { workspaceId: string }) {
  const found = useUnlistedChat(workspaceId);
  if (found === "soon") return <ChatLoading />;
  return (
    <div className="chat-late flex min-h-0 flex-1">
      {found === "gone" ? <Empty lead={<Icon name="message" size={20} />} title="This chat no longer exists" /> : <Empty lead={<Icon name="laptop" size={20} />} title={`${found.off} is off`} />}
    </div>
  );
}
