import type { KeyboardEvent, ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Icon, type IconName } from "../../../kit/Icon";
import { Mark } from "../../../kit/Mark";
import { seenInLine } from "../../../lib/seen";
import { askCard } from "../../../state/askCards";

export type AskCardProps = {
  /** The subagent it is for, when the chat asks it for one. */
  from?: { name: string; provider: string } | undefined;
  /** None on a question, which is all words: they and what is answered start at one edge. */
  icon?: IconName;
  title: string;
  /** Something of its own under the title: a fact, never an explanation. */
  line?: string | undefined;
  /** Why the last answer did not get there. */
  problem?: string | undefined;
  /** At the start of its foot. */
  aside?: ReactNode;
  no: { word: string; act: () => void };
  yes: { word: string; act: () => void; disabled?: boolean };
  /** It has just come, and takes no answer yet. */
  early?: boolean | undefined;
  children?: ReactNode;
};

/** Something an agent waits for the person to answer: what it is, what is needed to decide, and its two answers. With the focus on the card, Enter and Escape give them. */
export function AskCard({ from, icon, title, line, problem, aside, no, yes, early, children }: AskCardProps) {
  const name = from && seenInLine(from.name);
  const press = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.repeat) return;
    if (event.key === "Enter" && !yes.disabled) yes.act();
    else if (event.key === "Escape") no.act();
    else return;
    event.preventDefault();
  };
  return (
    <section ref={askCard} role="group" aria-label={name ? `${title}, for ${name}` : title} tabIndex={0} onKeyDown={press} className="ask-card">
      <header className="flex items-start gap-3">
        {icon && (
          <span className="grid size-8 flex-none place-items-center rounded-r2 text-t1 shadow-lift">
            <Icon name={icon} size={16} />
          </span>
        )}
        <span className={`flex ${icon ? "min-h-8" : ""} min-w-0 flex-1 flex-col justify-center`}>
          {from && (
            <span className="flex min-w-0 items-center gap-1 text-label text-t3">
              <Mark provider={from.provider} size={12} />
              <span title={name} className="truncate">
                For {name}
              </span>
            </span>
          )}
          <strong className="text-head font-medium whitespace-pre-wrap text-t1 wrap-anywhere">{title}</strong>
          {line && <span className="text-body text-t3 wrap-anywhere">{line}</span>}
        </span>
      </header>
      {children}
      {problem && (
        <p role="alert" className="text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
      <footer className="flex flex-wrap items-center justify-end gap-x-2 gap-y-3">
        {aside && <span className="mr-auto flex min-w-0">{aside}</span>}
        <span role={early === undefined ? undefined : "group"} aria-disabled={early} className="flex flex-none gap-2">
          <Button look="quiet" onClick={no.act}>
            {no.word}
          </Button>
          <Button look="main" disabled={yes.disabled ?? false} onClick={yes.act}>
            {yes.word}
          </Button>
        </span>
      </footer>
    </section>
  );
}
