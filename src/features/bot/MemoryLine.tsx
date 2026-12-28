import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AskFirst } from "../../kit/AskFirst";
import { Button } from "../../kit/Button";
import { TextField } from "../../kit/Field";
import { FormField } from "../../kit/Form";
import { isLearned, tidy } from "../../lib/memory";
import type { Rule } from "../../lib/protocol";
import { dayName } from "../../lib/time";
import { useChatMachine } from "../../state/chatMachine";
import { correct, forgetRule, keepForGood, letProblemGo, remember, useMemory } from "../../state/memory";
import { changeProfile, typeOver, useBotOpen, write } from "../../state/profiles";
import { Line } from "./Line";

type MemoryLineProps = { sessionId: string; rule: Rule };

/** Something it remembers. A press opens it where it is, to put it right or to have it forgotten. */
export function MemoryLine({ sessionId, rule }: MemoryLineProps) {
  const open = useBotOpen((state) => state.open?.writing?.id === rule.id);
  const off = useChatMachine(sessionId) !== null;
  const { id, body, createdAt } = rule;
  // Closed again, the keys go on from it.
  const [was, setWas] = useState(open);
  const [back, setBack] = useState(false);
  if (was !== open) {
    setWas(open);
    setBack(was);
  }
  if (open && !off) return <Writing sessionId={sessionId} was={body} onSave={(text) => correct(sessionId, id, text)} acts={<Acts sessionId={sessionId} rule={rule} />} />;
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

type WritingProps = { sessionId: string; was: string; acts?: ReactNode; onSave: (text: string) => Promise<boolean> };

function Writing({ sessionId, was, acts, onSave }: WritingProps) {
  const text = useBotOpen((state) => state.open?.writing?.text ?? "");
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
      at.closest("[role=listitem]")!.scrollIntoView({ block: "nearest" });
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
  return (
    <div role="listitem" className="group/row scroll-my-4 [--card:var(--raised)]">
      <div className="mx-2.5 h-px bg-line group-first/row:hidden" />
      <div className="px-1 pt-2">
        <FormField name={was ? "Memory" : "New memory"}>
          <TextField ref={field} placeholder="What should this bot remember?" value={text} onChange={(event) => typeOver(event.target.value)} onKeyDown={press} />
        </FormField>
      </div>
      <div className="flex items-center gap-1 pt-1.5 pb-1">
        {acts}
        <span className="flex-1" />
        <Button small look="quiet" onClick={leave}>
          Cancel
        </Button>
        <Button small busy={saving} disabled={!can} onClick={() => void save()}>
          Save
        </Button>
      </div>
      {problem && (
        <p role="alert" className="px-2.5 pb-1.5 text-small wrap-anywhere text-bad">
          {problem}
        </p>
      )}
    </div>
  );
}
