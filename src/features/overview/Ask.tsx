import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { mateOf, type Block } from "../../lib/blocks";
import { quickAsk, type QuickAsk } from "../../lib/quickAsk";
import { seenInLine } from "../../lib/seen";
import { askersOf, passesOn } from "../../state/arrange";
import { reply, replyKey, useReplies } from "../../state/asks";
import { useAccess, type AccessAsk } from "../../state/browserAccess";
import { useWaitsFor, watchEnd } from "../../state/chatEnds";
import { useSessions } from "../../state/sessions";
import { openSession } from "../../state/tabs";

/** Who a chat is with, drawn as in the sidebar. */
export type ChatMark = ComponentType<{ id: string; size: number }>;

type AskProps = { id: string; workspaceId: string; Mark: ChatMark; /** The button that was pressed with the keys goes away. */ onGone: (from: HTMLElement) => void };

/** What a chat waits for, itself or for one of its subagents, answered here when a press is enough. */
export function Ask({ id, workspaceId, Mark, onGone }: AskProps) {
  // The one that asks in words. The browser is asked for apart.
  const from = useSessions(({ rows }) => askersOf(rows, id).find((one) => one === id || passesOn(rows[one]!)) ?? id);
  useEffect(() => watchEnd(from), [from]);
  const block = useWaitsFor(from);
  const fromName = useSessions(({ rows }) => (from === id ? undefined : rows[from]?.name));
  const browser = useAccess((state) => state.asks.find(({ chats }) => chats.includes(id)));
  const waits = useSessions((state) => state.lights[id] === "asks");
  // The word stays while the card is used, and goes with the row.
  const [said, setSaid] = useState<string | null>(null);
  const [now, setNow] = useState<{ of: Block | AccessAsk; mate: string | undefined; what: What } | null>(null);
  const problem = useReplies((state) => {
    const held = block && state[replyKey(from, block.id)];
    return held && "problem" in held ? held.problem : undefined;
  });
  const of = block ?? (waits ? browser : undefined);
  // What was asked is still said once it is answered.
  if (of && of !== now?.of) setNow({ of, mate: "role" in of ? (mateOf(of)?.name ?? fromName) : of.sessionId === id ? undefined : of.sessionName, what: "role" in of ? whatOf(from, of) : browserWhat(of) });
  if (of && said !== null) setSaid(null);
  const open = () => openSession(workspaceId, id);
  const answer = ({ word, act }: Answer) => (event: MouseEvent<HTMLElement>) => {
    // The second click of two is not for what the first one brought.
    if (event.detail > 1) return;
    if (event.detail === 0) onGone(event.currentTarget);
    setSaid(word);
    act();
  };
  return (
    <AskLine
      key={now ? now.of.id : ""}
      id={id}
      mate={now ? now.mate : fromName}
      Mark={Mark}
      what={now?.what ?? (block === null && waits ? UNSAID : null)}
      problem={problem}
      end={of || !now ? null : <Said word={said ?? "Answered"} />}
      onAnswer={answer}
      onOpen={open}
    />
  );
}

/** It waits, and its end does not say for what. */
const UNSAID: What = { title: "Waits for your answer", detail: null, code: false, answers: [] };

type Answer = { word: string; about?: string | undefined; act: () => void };
type What = Omit<QuickAsk, "answers"> & { answers: Answer[] };

function whatOf(sessionId: string, block: Block): What {
  const quick = quickAsk(block);
  if (!quick) return UNSAID;
  return { ...quick, answers: quick.answers.map(({ reply: said, ...one }) => ({ ...one, act: () => void reply(sessionId, block, said) })) };
}

const browserWhat = (ask: AccessAsk): What => {
  const give = (said: "allow" | "deny") => () => void import("../../state/browserAccessLive").then(({ answerAccess }) => answerAccess(ask, said));
  const plain = !ask.near && !ask.signsIn && ask.why === "site";
  return { title: "Use your browser", detail: `On ${seenInLine(ask.site)}, as you`, code: false, answers: plain ? [{ word: "Deny", act: give("deny") }, { word: "Allow", act: give("allow") }] : [] }; // prettier-ignore
};

const DONE: Record<string, string> = { Allow: "Allowed", Deny: "Denied" };
const Said = ({ word }: { word: string }) => (
  <span role="status" className="flex max-w-40 min-w-0 flex-none items-center gap-1.5 text-small text-t3">
    <Icon name={word === "Deny" ? "x" : "check"} size={13} className="flex-none" />
    <span className="truncate">{DONE[word] ?? word}</span>
  </span>
);

type LineProps = {
  id: string;
  /** The subagent it is for, if it is for one. */
  mate: string | undefined;
  Mark: ChatMark;
  what: What | null;
  problem: string | undefined;
  end: ReactNode;
  onAnswer: (answer: Answer) => (event: MouseEvent<HTMLElement>) => void;
  onOpen: () => void;
};

/**
 * Its two lines, and its answers at the end of one of them: a question has the first whole, and what would be done has the second. They are there
 * only while all of it can be read: one that is cut is opened.
 */
function AskLine({ id, mate, Mark, what, problem, end, onAnswer, onOpen }: LineProps) {
  const name = useSessions(({ rows }) => `${rows[id]?.name ?? ""}${mate ? `, for ${seenInLine(mate)}` : ""}`);
  const [cut, row] = useCut();
  const answers = cut ? [] : (what?.answers ?? []);
  const detail = what?.detail;
  const ends =
    end ??
    (what && (
      <span data-answers={answers.length > 0 || undefined} className="flex flex-none gap-1.5">
        {answers.length > 0 ? (
          answers.map((one) => (
            <Button key={one.word} small data-stop title={one.about || undefined} onClick={onAnswer(one)}>
              {one.word}
            </Button>
          ))
        ) : (
          <Button small data-stop aria-label={`Open ${name}`} onClick={onOpen}>
            Open
          </Button>
        )}
      </span>
    ));
  return (
    <div role="listitem" ref={row} className="flex h-14 flex-none gap-2.5 px-2 py-1">
      <span className={`grid w-4 flex-none place-items-center ${detail ? "h-7" : "h-5"}`}>
        <Mark id={id} size={20} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span data-line className={`flex min-w-0 items-center gap-3 ${detail ? "h-7" : "h-5"}`}>
          <span className="flex min-w-0 flex-1 items-baseline gap-2 leading-5">
            <span data-read title={what?.title} className="max-w-full flex-none truncate text-t1">
              {what?.title}
            </span>
            {detail && <span className="min-w-0 truncate text-small text-t3">{name}</span>}
          </span>
          {detail && ends}
        </span>
        <span data-line className={`flex min-w-0 items-center gap-3 ${detail ? "h-5" : "h-7"}`}>
          {problem ? (
            <span role="alert" title={problem} className="min-w-0 flex-1 truncate text-small text-bad">
              {problem}
            </span>
          ) : (
            <span data-read={detail ? "" : undefined} title={detail ?? undefined} className={`min-w-0 flex-1 truncate ${detail ? "text-t2" : "text-t3"} ${what?.code ? "font-mono text-[12px]/4" : "text-small"}`}>
              {detail ?? name}
            </span>
          )}
          {!detail && ends}
        </span>
      </span>
    </div>
  );
}

/** Whether some of a row's words are cut, beside its answers if they share their line, whatever is there now. */
function useCut() {
  const [cut, setCut] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const taken = useRef(0);
  useLayoutEffect(() => {
    const all = row.current!;
    const look = () => {
      const answers = all.querySelector<HTMLElement>("[data-answers]");
      // With the gap before them.
      if (answers) taken.current = answers.offsetWidth + 12;
      const range = document.createRange();
      setCut(
        [...all.querySelectorAll("[data-read]")].some((words) => {
          range.selectNodeContents(words);
          const line = words.closest<HTMLElement>("[data-line]")!;
          const beside = line.querySelector("button, [role=status]") !== null;
          return range.getBoundingClientRect().width > line.offsetWidth - (beside ? taken.current : 0) + 0.5;
        }),
      );
    };
    const watch = new ResizeObserver(look);
    look();
    watch.observe(all);
    return () => watch.disconnect();
  }, []);
  return [cut, row] as const;
}
