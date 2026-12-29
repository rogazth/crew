import { useEffect } from "react";
import type { Block } from "../../../lib/blocks";
import { replyKey, useReplies, type Reply } from "../../../state/asks";
import { BotFace } from "../../../state/BotFace";
import { useWaitsFor, watchEnd } from "../../../state/chatEnds";
import { answerMate, useMateAnswers, type MateAnswer } from "../../../state/mateAsks";
import { useSessions } from "../../../state/sessions";
import { toWriter } from "../toWriter";
import { Answered } from "./Answered";
import { Change } from "./Change";
import { endOf } from "./end";
import { Permission } from "./Permission";
import { Questions } from "./Questions";
import { useEarly } from "./useEarly";
import "./ask.css";

/** At the end of a chat: what its subagents need and whoever started them may not decide. The chat asks it for them, and says for which. */
export default function MateAsks({ sessionId, ids }: { sessionId: string; ids: readonly string[] }) {
  return ids.map((id, at) => <Mate key={id} chat={sessionId} id={id} place={at} />);
}

function Mate({ chat, id, place }: { chat: string; id: string; place: number }) {
  useEffect(() => watchEnd(id), [id]);
  const block = useWaitsFor(id);
  const bot = useSessions((state) => state.rows[chat]?.kind === "bot");
  if (!block) return null;
  return (
    <div className="talk-row" data-by="agent" data-gap={place === 0 ? "near" : "close"}>
      <div className="ask">
        <Ask key={block.id} chat={chat} id={id} block={block} place={place} />
      </div>
      {bot && place === 0 && (
        <span className="talk-face">
          <BotFace sessionId={chat} size={22} />
        </span>
      )}
    </div>
  );
}

function Ask({ chat, id, block, place }: { chat: string; id: string; block: Block; place: number }) {
  const key = replyKey(id, block.id);
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const provider = useSessions((state) => state.rows[id]?.provider ?? "");
  const problem = useReplies((state) => {
    const held = state[key];
    return held && "problem" in held ? held.problem : undefined;
  });
  const early = useEarly(place);
  const onReply = (said: Reply) => {
    if (early) return;
    answerMate(chat, id, name, block, said);
    toWriter();
  };
  const ask = { block, problem, onReply, card: { from: { name, provider }, early } };
  return block.approval ? <Permission {...ask} /> : block.question ? <Questions id={key} {...ask} /> : <Change sessionId={id} {...ask} />;
}

/** Those that were answered while a row was the last of the chat, under it. */
export function MateEnds({ sessionId, row }: { sessionId: string; row: string }) {
  const answers = useMateAnswers((state) => state[sessionId]);
  return answers?.filter(({ after }) => after === row).map((answer) => <Ended key={answer.key} sessionId={sessionId} answer={answer} />);
}

function Ended({ sessionId, answer: { key, name, block } }: { sessionId: string; answer: MateAnswer }) {
  const replied = useReplies((state) => state[key]);
  // One that did not get there is a card again.
  const end = replied && "reply" in replied ? endOf(block, replied) : null;
  if (!end) return null;
  return (
    <div className="ask mt-2">
      <Answered sessionId={sessionId} line={key} end={{ ...end, what: `${name}: ${end.what}` }} />
    </div>
  );
}
