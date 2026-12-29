import { changeView } from "../../lib/asks";
import { mateOf, type Block, type Question } from "../../lib/blocks";
import { permissionView } from "../../lib/permission";
import { seen } from "../../lib/seen";
import { headOf } from "../../state/arrange";
import { reply as send, replyKey, useAnswers, useReplies, type Reply } from "../../state/asks";
import { useSessions } from "../../state/sessions";
import { useBlock } from "../../state/transcripts";
import { Answered } from "./ask/Answered";
import { AskBody } from "./ask/AskBody";
import { Change } from "./ask/Change";
import { endOf } from "./ask/end";
import { morphs } from "./ask/morph";
import { Permission } from "./ask/Permission";
import { Questions } from "./ask/Questions";
import { QuietLine } from "./QuietLine";
import { StepBody } from "./StepBody";
import { toWriter } from "./toWriter";
import "./ask/ask.css";

type AskRowProps = { sessionId: string; blockId: string; callId: string | undefined };

/** What the agent asks. A subagent asks whoever started it, and the person sees that it did. */
export function AskRow(props: AskRowProps) {
  const asked = useSessions(({ rows }) => {
    const row = rows[props.sessionId];
    return row && headOf(row, (id) => rows[id]) !== row ? (rows[row.parentId!]?.name ?? "") : null;
  });
  return asked === null ? <AskOfPerson {...props} /> : <AskOfAgent {...props} name={asked} />;
}

/** What a subagent asked of `name`, and under it what it was told. */
function AskOfAgent({ sessionId, blockId, callId, name }: AskRowProps & { name: string }) {
  const block = useBlock(sessionId, blockId);
  const replied = useReplies((state) => state[replyKey(sessionId, blockId)]);
  if (!block) return null;
  const end = endOf(block, replied && "reply" in replied ? replied : null);
  return (
    <>
      <QuietLine sessionId={sessionId} line={`asked ${blockId}`} icon="message" what={`Asked ${name}`} text={askedIn(block)}>
        {wholeOf(block)}
      </QuietLine>
      {end && (
        <QuietLine sessionId={sessionId} line={`told ${blockId}`} icon={end.ok ? "check" : "x"} text={end.said}>
          {moreOf(sessionId, block, callId)}
        </QuietLine>
      )}
    </>
  );
}

/** What was asked, in a line. */
function askedIn(block: Block): string {
  if (block.approval) return permissionView(block).was;
  if (block.confirm) return changeView(block.confirm).title;
  return seen(block.question?.questions[0]?.question ?? block.text);
}

/** All of it, when the line does not say it. */
function wholeOf(block: Block) {
  if (block.question) return <Asked questions={block.question.questions} />;
  const { kind, body, facts, prose } = block.confirm ? changeView(block.confirm) : permissionView(block);
  return body.length + facts.length > 0 && <AskBody kind={kind} body={body} facts={facts} prose={prose} />;
}

const Asked = ({ questions }: { questions: readonly Question[] }) => (
  <dl className="grid gap-2.5">
    {questions.map(({ question, options }, at) => (
      <div key={at}>
        <dt className="whitespace-pre-wrap text-t1 wrap-anywhere">{seen(question)}</dt>
        {options.map(({ label, description }) => (
          <dd key={label} className="text-t2 wrap-anywhere">
            {seen(label)}
            {description && <span className="pl-2 text-t3">{seen(description)}</span>}
          </dd>
        ))}
      </div>
    ))}
  </dl>
);

/** What the agent asks of the person: leave to do something, a question, a change to confirm. Once answered, the card is a row with what was said. */
function AskOfPerson({ sessionId, blockId, callId }: AskRowProps) {
  const block = useBlock(sessionId, blockId);
  const id = replyKey(sessionId, blockId);
  const replied = useReplies((state) => state[id]);
  const { step } = useAnswers(id);
  const mate = block && mateOf(block);
  const provider = useSessions((state) => (mate && state.rows[mate.id]?.provider) ?? "");
  if (!block) return null;
  const mine = replied && "reply" in replied ? replied : null;
  const problem = replied && "problem" in replied ? replied.problem : undefined;
  const end = endOf(block, mine);
  const answer = (reply: Reply) => {
    void send(sessionId, block, reply);
    toWriter();
  };
  const ask = { block, problem, onReply: answer, ...(mate && { card: { from: { name: mate.name, provider } } }) };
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
