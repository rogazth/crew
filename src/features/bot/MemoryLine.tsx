import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AskFirst } from "../../kit/AskFirst";
import { Button } from "../../kit/Button";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { TextField } from "../../kit/Field";
import { FormField } from "../../kit/Form";
import { useMedia } from "../../kit/useMedia";
import { isLearned, tidy } from "../../lib/memory";
import { PHONE } from "../../lib/media";
import type { Rule } from "../../lib/protocol";
import { dayName } from "../../lib/time";
import { useChatMachine } from "../../state/chatMachine";
import { correct, forgetRule, keepForGood, letProblemGo, remember, useMemory } from "../../state/memory";
import { changeProfile, discardInProfile, stayInProfile, typeOver, useBotOpen, write } from "../../state/profiles";
import { Line } from "./Line";

type MemoryLineProps = { sessionId: string; rule: Rule };

/** Something it remembers. A press opens it where it is, to put it right or to have it forgotten. */
export function MemoryLine({ sessionId, rule }: MemoryLineProps) {
  const open = useBotOpen((state) => state.open?.writing?.id === rule.id);
  const off = useChatMachine(sessionId) !== null;
  const phone = useMedia(PHONE);
  const { id, body, createdAt } = rule;
  // Closed again, the keys go on from it.
  const [was, setWas] = useState(open);
  const [back, setBack] = useState(false);
  if (was !== open) {
    setWas(open);
    setBack(was);
  }
  if (open && !off && !phone) return <Writing sessionId={sessionId} was={body} onSave={(text) => correct(sessionId, id, text)} acts={<Acts sessionId={sessionId} rule={rule} />} />;
  return (
    <Line label={body} back={back} off={off} onPress={() => write({ id, was: body, text: body })}>
      <span className="my-2 line-clamp-4 min-w-0 flex-1 leading-5 text-pretty wrap-anywhere text-t1">{body}</span>
      {createdAt !== undefined && <span className="flex-none py-2 text-small leading-5 text-t3">{dayName(createdAt)}</span>}
    </Line>
  );
}

function Acts({ sessionId, rule }: MemoryLineProps) {
  const problem = useMemory((state) => state.problems[sessionId]);
  const done = () => changeProfile({ writing: null });
  return (
    <>
      <AskFirst icon="delete" label="Forget" question="Forget this?" yes="Forget" problem={problem} onYes={async () => (await forgetRule(sessionId, rule.id)) && done()} />
      {isLearned(rule) && (
        <Button small look="quiet" title="It may change or drop what it learned by itself. What is kept, never." onClick={async () => (await keepForGood(sessionId, rule.id)) && done()}>
          Always keep
        </Button>
      )}
    </>
  );
}

/** Something it is about to be told. */
export const NewMemory = ({ sessionId }: { sessionId: string }) => <Writing sessionId={sessionId} was="" onSave={(text) => remember(sessionId, text)} />;

/** A phone has no room to write it in the list: what is added or put right is in a drawer of its own, over that one. */
export function MemoryDrawer({ sessionId }: { sessionId: string }) {
  const writing = useBotOpen((state) => state.open?.writing ?? null);
  const asking = useBotOpen((state) => state.open?.asking != null);
  const rule = useMemory((state) => state.rules[sessionId]?.find((one) => one.id === writing?.id));
  const off = useChatMachine(sessionId) !== null;
  const open = writing !== null && !off && (writing.id === null || rule !== undefined);
  // It goes as what it was last.
  const [last, setLast] = useState({ writing, rule });
  if (open && (last.writing !== writing || last.rule !== rule)) setLast({ writing, rule });
  const { writing: seen, rule: of } = last;
  const title = seen?.id ? "Edit memory" : "New memory";
  return (
    <Dialog
      open={open}
      label={title}
      width={480}
      tall={320}
      head={<DialogTitle>{title}</DialogTitle>}
      foot={null}
      onLeave={() => write(null)}
      asks={{ on: asking, question: "Discard changes?", onStay: stayInProfile, onDiscard: discardInProfile }}
      goesOn={() => false}
    >
      {seen &&
        (of ? (
          <Writing key={of.id} inDrawer sessionId={sessionId} was={of.body} onSave={(text) => correct(sessionId, of.id, text)} acts={<Acts sessionId={sessionId} rule={of} />} />
        ) : (
          <Writing key="new" inDrawer sessionId={sessionId} was="" onSave={(text) => remember(sessionId, text)} />
        ))}
    </Dialog>
  );
}

type WritingProps = { sessionId: string; was: string; acts?: ReactNode; /** It is all of a drawer, which has its title and its way out. */ inDrawer?: boolean; onSave: (text: string) => Promise<boolean> };

function Writing({ sessionId, was, acts, inDrawer = false, onSave }: WritingProps) {
  const typed = useBotOpen((state) => state.open?.writing?.text);
  // It is still read as its drawer goes.
  const [text, setText] = useState(typed ?? "");
  if (typed !== undefined && typed !== text) setText(typed);
  const problem = useMemory((state) => state.problems[sessionId]);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const can = tidy(text) !== "" && tidy(text) !== tidy(was);
  useEffect(() => {
    const at = field.current!;
    // Come back to, the caret is where it was left.
    if (document.activeElement !== at) {
      at.focus({ preventScroll: true });
      at.setSelectionRange(at.value.length, at.value.length);
      at.closest("[role=listitem]")?.scrollIntoView({ block: "nearest" });
    }
    return () => letProblemGo(sessionId);
  }, [sessionId]);

  const leave = () => write(null);
  const save = async () => {
    if (!can || saving) return;
    setSaving(true);
    const kept = await onSave(tidy(text));
    setSaving(false);
    if (kept) changeProfile({ writing: null });
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") leave();
    // It is kept in one line, so that is what Enter ends.
    else if (event.key === "Enter" && !event.shiftKey) void save();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const input = <TextField ref={field} data-first {...(inDrawer && { "aria-label": was ? "Memory" : "New memory" })} placeholder="What should this bot remember?" value={text} onChange={(event) => typeOver(event.target.value)} onKeyDown={press} />;
  const saves = (
    <Button small={!inDrawer} busy={saving} disabled={!can} onClick={() => void save()}>
      Save
    </Button>
  );
  const wrong = problem && (
    <p role="alert" className="px-2.5 pb-1.5 text-small wrap-anywhere text-bad">
      {problem}
    </p>
  );
  if (inDrawer)
    return (
      <div className="flex flex-col gap-3 px-5 pt-3 pb-4">
        {input}
        {wrong}
        <div className="flex items-center gap-2">
          {acts}
          <span className="flex-1" />
          {saves}
        </div>
      </div>
    );
  return (
    <div role="listitem" className="group/row scroll-my-4 [--card:var(--raised)]">
      <div className="mx-2.5 h-px bg-line group-first/row:hidden" />
      <div className="px-1 pt-2">
        <FormField name={was ? "Memory" : "New memory"}>{input}</FormField>
      </div>
      <div className="flex items-center gap-1 pt-1.5 pb-1">
        {acts}
        <span className="flex-1" />
        <Button small look="quiet" onClick={leave}>
          Cancel
        </Button>
        {saves}
      </div>
      {wrong}
    </div>
  );
}
