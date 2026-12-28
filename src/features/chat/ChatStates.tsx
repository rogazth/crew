import type { ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { BotFace } from "../../state/BotFace";
import { useChatMachine, useUnlistedChat, wakeChatMachine } from "../../state/chatMachine";
import { wakeMachines } from "../../state/machines";
import { newSession } from "../../state/newSessions";
import { useSessions } from "../../state/sessions";
import { reloadChat } from "../../state/transcripts";

/** Nothing for a moment, as most open sooner, and then where the words will be. */
export function ChatLoading() {
  return (
    <div role="status" aria-label="Loading" className="chat-body chat-loading">
      {[62, 100, 92, 48, 38, 100, 84].map((width, at) => (
        <i key={at} style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}

export function ChatEmpty({ sessionId }: { sessionId: string }) {
  const name = useSessions((state) => state.rows[sessionId]?.name ?? "");
  const provider = useSessions((state) => (state.rows[sessionId]?.kind === "bot" ? null : state.rows[sessionId]?.provider));
  return (
    <Nothing>
      <Empty lead={provider ? <Mark provider={provider} /> : <BotFace sessionId={sessionId} size={26} />} title={name} />
    </Nothing>
  );
}

/** In the place of what is said. */
function Nothing({ children }: { children: ReactNode }) {
  return <div className="chat-body flex flex-1 flex-col">{children}</div>;
}

/** Nothing of it could be read, and it goes on trying: with its machine off, that is what is said. */
export function ChatFailed({ sessionId }: { sessionId: string }) {
  const off = useChatMachine(sessionId);
  // The line under it says which machine.
  if (off)
    return (
      <Nothing>
        <Empty lead={<Icon name="laptop" />} title="Nothing here yet">
          <Button onClick={() => wakeChatMachine(sessionId)}>Try again</Button>
        </Empty>
      </Nothing>
    );
  return (
    <Nothing>
      <Empty lead={<Icon name="alert" size={20} />} title="Could not open this chat">
        <Button onClick={() => reloadChat(sessionId)}>Try again</Button>
      </Empty>
    </Nothing>
  );
}

/** It is on no list. That is not to say it is nowhere: its machine may not have answered yet. */
export function ChatUnlisted({ workspaceId }: { workspaceId: string }) {
  const found = useUnlistedChat(workspaceId);
  if (found === "soon") return <ChatLoading />;
  return (
    <div className="chat-late flex min-h-0 flex-1">
      {found === "gone" ? (
        <Empty lead={<Icon name="message" />} title="This chat no longer exists">
          <Button icon="plus" onClick={() => newSession(workspaceId)}>
            New tab
          </Button>
        </Empty>
      ) : (
        <Empty lead={<Icon name="laptop" />} title={`${found.off} is off`}>
          <Button onClick={() => wakeMachines(workspaceId)}>Try again</Button>
        </Empty>
      )}
    </div>
  );
}
