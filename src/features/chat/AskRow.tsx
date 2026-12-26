import type { Block } from "../../lib/blocks";
import { seen } from "../../lib/seen";
import { reply as send, replyKey, useAnswers, useReplies, type Reply } from "../../state/asks";
import { useBlock } from "../../state/transcripts";
import { Answered } from "./ask/Answered";
import { Change } from "./ask/Change";
import { endOf } from "./ask/end";
import { morphs } from "./ask/morph";
import { Permission } from "./ask/Permission";
import { Questions } from "./ask/Questions";
import { StepBody } from "./StepBody";
import { toWriter } from "./toWriter";
import "./ask/ask.css";

/** What the agent asks of the person: leave to do something, a question, a change to confirm. Once answered, the card is a row with what was said. */
export function AskRow({ sessionId, blockId, callId }: { sessionId: string; blockId: string; callId: string | undefined }) {
  const block = useBlock(sessionId, blockId);
  const id = replyKey(sessionId, blockId);
  const replied = useReplies((state) => state[id]);
  const { step } = useAnswers(id);
  if (!block) return null;
  const mine = replied && "reply" in replied ? replied : null;
  const problem = replied && "problem" in replied ? replied.problem : undefined;
  const end = endOf(block, mine);
  const answer = (reply: Reply) => {
    void send(sessionId, block, reply);
    toWriter();
  };
  const ask = { block, problem, onReply: answer };
  return (
    <div ref={(card) => morphs(card!)} className="ask" data-shows={end ? "end" : step}>
      {end ? <Answered sessionId={sessionId} line={blockId} end={end}>{moreOf(sessionId, block, callId)}</Answered> : block.approval ? <Permission {...ask} /> : block.question ? <Questions id={id} {...ask} /> : <Change sessionId={sessionId} {...ask} />}
    </div>
  );
}

/** What there is to see of one that was answered: what the call it allowed did, or each of several answers. */
function moreOf(sessionId: string, block: Block, callId = block.tool && block.id) {
  if (callId) return <StepBody sessionId={sessionId} blockId={callId} />;
  const { questions = [], answers } = block.question ?? {};
  if (!answers || questions.length < 2) return null;
  return (
    <dl className="grid gap-2.5">
      {[...new Set(questions.map(({ question }) => question))].map((question) => (
        <div key={question}>
          <dt className="text-label text-t3">{seen(question)}</dt>
          <dd className="text-t1 wrap-anywhere">{seen(answers[question] || "Not answered")}</dd>
        </div>
      ))}
    </dl>
  );
}
