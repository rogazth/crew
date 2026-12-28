import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { followRead } from "../../state/newLine";
import { readWhileShown } from "../../state/transcriptRead";
import { useAccess } from "../../state/browserAccess";
import { openChat, useChat } from "../../state/transcripts";
import { draftOf, isBlank, useDrafts } from "../../state/drafts";
import { toField } from "../../state/fieldFocus";
import { useFresh } from "../../state/fresh";
import { pageOf } from "../../state/newSessions";
import { useSessions } from "../../state/sessions";
import { useUnsaid } from "../../state/unsaid";
import { BotDoor } from "./BotDoor";
import { Composer } from "./Composer";
import { ChatEmpty, ChatFailed, ChatLoading, ChatUnlisted } from "./ChatStates";
import { landFace } from "./faceMove";
import { footMove, MOVE, type FootMove } from "./footMove";
import { inView } from "./inView";
import { OffLine } from "./OffLine";
import { Talk } from "./Talk";
import "./chat.css";

/** What is under the composer of a new tab. `onLeave`: the keys go back to its field. */
export type Under = ComponentType<{ workspaceId: string; onLeave: () => void }>;

/** A chat, with a bot or a session: what was said, and where to answer. It is the same page in the middle and on the right side. */
export function ChatPage({ workspaceId, sessionId, Under }: { workspaceId: string; sessionId: string; Under: Under }) {
  // Until it is listed, nobody knows which machine has it.
  const known = useSessions((state) => state.rows[sessionId] !== undefined);
  // A new session that takes another's place, as once it is made, takes its page as it is.
  return known ? <Chat key={pageOf(sessionId)} workspaceId={workspaceId} sessionId={sessionId} Under={Under} /> : <ChatUnlisted workspaceId={workspaceId} />;
}

/** While nothing was said in a session its composer is in the middle of the page. It goes to the foot, and stays the same one, as the first words are said. */
function Chat({ workspaceId, sessionId, Under }: { workspaceId: string; sessionId: string; Under: Under }) {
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
  // After it is opened, so what is new is said as it is first drawn.
  useEffect(() => {
    const read = followRead(sessionId);
    const leave = inView(page.current!, () => {
      const stops = [readWhileShown(sessionId), read.show()];
      return () => stops.forEach((stop) => stop());
    });
    return () => {
      leave();
      read.stop();
    };
  }, [sessionId]);

  const written = useDrafts((state) => !isBlank(draftOf(state, sessionId)));
  // They go as the composer does, and are there until it is in its place.
  const [left, setLeft] = useState(false);
  useEffect(() => {
    if (fresh) return;
    const timer = setTimeout(() => setLeft(true), MOVE.duration);
    return () => clearTimeout(timer);
  }, [fresh]);
  if (fresh && left) setLeft(false);
  const goDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key, target, shiftKey, altKey, ctrlKey, metaKey } = event;
    // While a menu of the field is open the arrows are for it.
    if (key !== "ArrowDown" || !fresh || written || event.nativeEvent.isComposing || shiftKey || altKey || ctrlKey || metaKey || !(target as Element).matches("[data-write]:not([aria-expanded=true])")) return;
    const first = page.current!.querySelector<HTMLElement>(".chat-under [data-stop]:not(header *)");
    if (!first) return;
    event.preventDefault();
    first.focus();
  };

  return (
    // Before the field, which keeps every arrow.
    <div className="chat" data-fresh={fresh || undefined} ref={page} onKeyDownCapture={goDown}>
      {bot && <BotDoor sessionId={sessionId} />}
      {!fresh && <Body sessionId={sessionId} began={began} />}
      <div className="chat-foot">
        {fresh ? <h1 className="chat-next">What’s next?</h1> : <OffLine sessionId={sessionId} />}
        <Composer sessionId={sessionId} fresh={fresh} />
      </div>
      {began && !left && (
        <div className="chat-under" data-quiet={written || undefined} data-leaves={!fresh || undefined} inert={!fresh}>
          <Under workspaceId={workspaceId} onLeave={() => toField(sessionId)} />
        </div>
      )}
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
