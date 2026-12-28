import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { stepOpens } from "../../lib/steps";
import { chaptersOf, madeOf, type Chapter } from "../../lib/work";
import { chatOf, useChat } from "../../state/transcripts";
import { Step } from "./Step";
import { StepBody } from "./StepBody";
import { StepTile } from "./StepTile";
import { useUnfolding } from "./unfolding";

/** How many of a list are seen before the rest is asked for. */
const CHAPTERS = 6;
const ITEMS = 6;

/** What several steps were, by kinds. With one kind the line that opened it said it, and here are its steps; with one step, what it holds. */
export function Chapters({ sessionId, steps }: { sessionId: string; steps: readonly string[] }) {
  const made = madeOf(steps, chaptersOf);
  const chapters = useChat(sessionId, made);
  if (chapters.length === 1) return <Inside sessionId={sessionId} chapter={chapters[0]!} of={steps[0]!} />;
  return (
    <ul className="talk-steps">
      <Some sessionId={sessionId} line={`chapters ${steps[0]}`} most={CHAPTERS} shown={chapters.findIndex((chapter) => wentTo(sessionId, chapter)) >= CHAPTERS}>
        {chapters.map((chapter) => (
          <ChapterLine key={chapter.id} sessionId={sessionId} chapter={chapter} of={steps[0]!} />
        ))}
      </Some>
    </ul>
  );
}

/** Whether the message the chat was just opened at is in it: it is drawn open. */
function wentTo(sessionId: string, { items }: Chapter): boolean {
  const { found } = chatOf(sessionId);
  return found !== null && items.some(({ steps }) => steps.includes(found.block));
}

function ChapterLine({ sessionId, chapter, of }: { sessionId: string; chapter: Chapter; of: string }) {
  const [open, turn] = useUnfolding(sessionId, `chapter ${of} ${chapter.id}`, wentTo(sessionId, chapter));
  const { items, mark, text } = chapter;
  // Several say it each on its own line.
  const only = items.length === 1 ? items[0]! : null;
  const opens = useChat(sessionId, ({ blocks }) => items.length > 1 || items[0]!.steps.some((id) => blocks.has(id) && stepOpens(blocks.get(id)!)));
  const found = useChat(sessionId, (chat) => chat.found !== null && only !== null && only.steps.includes(chat.found.block));
  const line = (
    <>
      <StepTile sessionId={sessionId} mark={mark} />
      <span className="min-w-0 truncate">{text}</span>
      {(only?.stopped || only?.failed) && <span className="flex-none text-t3">{only.stopped ? "Stopped" : "Failed"}</span>}
      {opens && <Icon name="chevron-right" size={13} className="chat-chevron" />}
    </>
  );
  return (
    <li data-block={only?.id} data-found={found || undefined}>
      {opens ? (
        <button type="button" aria-expanded={open} onClick={turn} className="chat-line chat-chapter chat-opens">
          {line}
        </button>
      ) : (
        <div className="chat-line chat-chapter">{line}</div>
      )}
      {open && opens && (
        <div className="chat-opened">
          <Inside sessionId={sessionId} chapter={chapter} of={of} />
        </div>
      )}
    </li>
  );
}

function Inside({ sessionId, chapter: { id, items }, of }: { sessionId: string; chapter: Chapter; of: string }) {
  if (items.length === 1) return items[0]!.steps.map((step) => <StepBody key={step} sessionId={sessionId} blockId={step} />);
  return (
    <ul className="talk-steps">
      <Some sessionId={sessionId} line={`items ${of} ${id}`} most={ITEMS} shown={items.findIndex(({ steps }) => steps.includes(chatOf(sessionId).found?.block ?? "")) >= ITEMS}>
        {items.map((item) => (
          <Step key={item.id} sessionId={sessionId} item={item} />
        ))}
      </Some>
    </ul>
  );
}

/** The first of a list, and a line for the rest. One more is not worth the line. */
function Some({ sessionId, line, most, shown, children }: { sessionId: string; line: string; most: number; shown: boolean; children: ReactNode[] }) {
  const [all, turn] = useUnfolding(sessionId, line, shown);
  if (children.length <= most + 1) return children;
  return (
    <>
      {all ? children : children.slice(0, most)}
      <li>
        <button type="button" onClick={turn} className="chat-line chat-opens text-t3">
          {all ? "Show fewer" : `${children.length - most} more`}
        </button>
      </li>
    </>
  );
}
