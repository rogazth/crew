import type { KeyboardEvent } from "react";
import { Button } from "../../../kit/Button";
import { PickMark } from "../../../kit/Checkbox";
import { ScrollBox } from "../../../kit/ScrollBox";
import { answersOf, beside, isSaid, pressed, UNSAID, written, type Said } from "../../../lib/asks";
import type { Question } from "../../../lib/blocks";
import { seen } from "../../../lib/seen";
import { changeAnswers, useAnswers } from "../../../state/asks";
import { AskCard } from "./AskCard";
import { Option, OPTION, OptionMark } from "./Option";
import type { AskProps } from "./Permission";

/** What an agent asks, one question at a time. Each takes a choice, or some, or an answer in words. */
export function Questions({ id, block, problem, onReply, card }: AskProps & { id: string }) {
  const { step, said } = useAnswers(id);
  const questions = block.question?.questions ?? [];
  const question = questions[step];
  if (!question) return null;
  const mine = said[step] ?? UNSAID;
  const last = step === questions.length - 1;
  const say = (next: Said) => changeAnswers(id, (held) => ({ said: questions.map((_, at) => (at === step ? next : held.said[at])) }));
  const go = (by: 1 | -1) => changeAnswers(id, (held) => ({ step: held.step + by }));
  return (
    <AskCard
      {...card}
      title={seen(question.question)}
      problem={problem}
      aside={
        step > 0 && (
          <Button look="quiet" icon="back" className="-ml-2" onClick={() => go(-1)}>
            Back
          </Button>
        )
      }
      no={{ word: "Skip", act: () => onReply({ answers: null }) }}
      yes={{ word: last ? "Answer" : "Next", disabled: !isSaid(mine), act: () => (last ? onReply({ answers: answersOf(questions, said) }) : go(1)) }}
    >
      <Choices key={step} question={question} said={mine} onSay={say} />
    </AskCard>
  );
}

function Choices({ question, said, onSay }: { question: Question; said: Said; onSay: (said: Said) => void }) {
  const only = !question.multiSelect;
  const { options } = question;
  // As in any group of these, Tab goes to the one that is picked and the arrows to the others.
  const held = said.picked[0] ?? options[0]?.label;
  const press = (event: KeyboardEvent<HTMLElement>, label: string) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key] as 1 | -1 | undefined;
    if (!only || !by) return;
    event.preventDefault();
    const next = beside(question, label, by);
    onSay(pressed(question, said, next));
    event.currentTarget.parentElement!.querySelectorAll<HTMLElement>("[role=radio]")[options.findIndex((one) => one.label === next)]?.focus();
  };
  return (
    <ScrollBox role={only ? "radiogroup" : "group"} aria-label={seen(question.question)} className="ask-choices">
      {options.map(({ label, description }) => {
        const on = said.picked.includes(label);
        return (
          <Option
            key={label}
            role={only ? "radio" : "checkbox"}
            aria-checked={on}
            tabIndex={only && label !== held ? -1 : 0}
            mark={<PickMark on={on} only={only} />}
            label={label}
            description={description}
            onKeyDown={(event) => press(event, label)}
            onClick={() => onSay(pressed(question, said, label))}
          />
        );
      })}
      <label className={OPTION}>
        <OptionMark>
          <PickMark on={said.other.trim() !== ""} only={only} />
        </OptionMark>
        <textarea
          rows={1}
          value={said.other}
          placeholder={options.length ? "Something else" : "Write your answer"}
          aria-label={options.length ? "Something else" : "Your answer"}
          onChange={(event) => onSay(written(question, said, event.target.value))}
          className="field-sizing-content max-h-30 min-w-0 flex-1 resize-none leading-5 text-t1 outline-none placeholder:text-t3"
        />
      </label>
    </ScrollBox>
  );
}
