import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onScreen } from "../../kit/onScreen";
import { readWhileShown } from "../../state/transcriptRead";
import { useAccess } from "../../state/browserAccess";
import { openChat, useChat } from "../../state/transcripts";
import { draftOf, useDrafts } from "../../state/drafts";
import { useFresh } from "../../state/fresh";
import { pageOf } from "../../state/newSessions";
import { useSessions } from "../../state/sessions";
import { useUnsaid } from "../../state/unsaid";
import { BotDoor } from "./BotDoor";
import { Composer } from "./Composer";
import { ChatEmpty, ChatFailed, ChatLoading, ChatUnlisted } from "./ChatStates";
import { landFace } from "./faceMove";
import { footMove, type FootMove } from "./footMove";
import { OffLine } from "./OffLine";
import { Talk } from "./Talk";
import "./chat.css";

/** A chat, with a bot or a session: what was said, and where to answer. It is the same page in the middle and on the right side. */
export function ChatPage({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  // Until it is listed, nobody knows which machine has it.
  const known = useSessions((state) => state.rows[sessionId] !== undefined);
  // A new session that takes another's place, as once it is made, takes its page as it is.
  return known ? <Chat key={pageOf(sessionId)} sessionId={sessionId} /> : <ChatUnlisted workspaceId={workspaceId} />;
}

/** While nothing was said in a session its composer is in the middle of the page. It goes to the foot, and stays the same one, as the first words are said. */
function Chat({ sessionId }: { sessionId: string }) {
  const fresh = useFresh(sessionId);
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  const made = useUnsaid((state) => state[sessionId]?.made ?? true);
  const [began, setBegan] = useState(fresh);
  if (fresh && !began) setBegan(true);
  useEffect(() => (made ? openChat(sessionId) : undefined), [sessionId, made]);

  const page = useRef<HTMLDivElement>(null);
  const move = useRef<FootMove | null>(null);
  const was = useRef(fresh);
  useLayoutEffect(() => {
    if (was.current !== fresh) move.current?.go();
    was.current = fresh;
  }, [fresh]);
  useLayoutEffect(() => {
    move.current = footMove(page.current!);
    return () => move.current?.stop();
  }, []);
  useLayoutEffect(() => landFace(sessionId, page.current!), [sessionId]);
  useEffect(() => onScreen(page.current!, () => readWhileShown(sessionId)), [sessionId]);

  return (
    <div className="chat" data-fresh={fresh || undefined} ref={page}>
      {bot && <BotDoor sessionId={sessionId} />}
      {!fresh && <Body sessionId={sessionId} began={began} />}
      <div className="chat-foot">
        {fresh ? <h1 className="chat-next">What’s next?</h1> : <OffLine sessionId={sessionId} />}
        <Composer sessionId={sessionId} fresh={fresh} />
      </div>
    </div>
  );
}

/** `began`: it was seen before anything was said, so there is nothing to wait for. */
function Body({ sessionId, began }: { sessionId: string; began: boolean }) {
  const status = useChat(sessionId, (chat) => chat.status);
  const empty = useChat(sessionId, (chat) => chat.rows.length === 0 && !chat.working && !chat.more);
  // What is said first shows before the chat holds it.
  const saying = useDrafts((state) => draftOf(state, sessionId).out.length > 0);
  // One that has said nothing yet can wait for an answer all the same.
  const asked = useAccess((state) => state.asks.some(({ chats }) => chats.includes(sessionId)));
  if (status === "loading" && !began) return <ChatLoading />;
  if (status === "failed" && !(began && saying)) return <ChatFailed sessionId={sessionId} />;
  if (empty && !saying && !asked) return <ChatEmpty sessionId={sessionId} />;
  return <Talk sessionId={sessionId} />;
}
