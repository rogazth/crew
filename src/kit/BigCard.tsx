import type { ReactNode } from "react";
import { PictureLight } from "./PictureLight";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

/** Big cards, two or three to a row, or one where there is little room. */
export function BigCards({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="list" aria-label={label} className="grid grid-cols-[minmax(0,1fr)] gap-3 @min-[680px]:grid-cols-[repeat(2,minmax(0,1fr))] @min-[1000px]:grid-cols-[repeat(3,minmax(0,1fr))]">
      {children}
    </div>
  );
}

type BigCardProps = {
  name: string;
  picture?: ReactNode;
  /** Beside its name: a word that is only there when it is not the usual. */
  word?: string | null;
  /** How it went the last times, before its control. */
  recent?: ReactNode;
  /** It ended, and not well: a red light on its picture. */
  failed?: boolean;
  /** Under its name, each in its own box. */
  facts?: readonly string[];
  /** At the end of the line of its facts: what is next for it. */
  next?: string | null;
  /** What went wrong with what was just pressed in it. */
  problem?: string | undefined;
  /** Not in use now. */
  off?: boolean;
  /** It was just come back from: the keys go on from it, unless they went somewhere else. */
  from?: boolean;
  onOpen: () => void;
  /** The one thing done from the card, at its corner. */
  children?: ReactNode;
};

/** One of a place's own. All of it opens it, but its control. */
export function BigCard({ name, picture, word, recent, failed = false, facts = [], next, problem, off = false, from = false, onOpen, children }: BigCardProps) {
  const open = useLanding<HTMLButtonElement>(from);
  return (
    <div role="listitem" className="relative flex flex-col gap-2.5 rounded-r3 bg-card px-3.5 py-3 shadow-lift">
      <button
        ref={open}
        type="button"
        aria-label={name}
        onPointerEnter={({ currentTarget }) => sayCut(currentTarget.parentElement!.querySelector("[data-name]")!, currentTarget)}
        className="absolute inset-0 rounded-r3 transition-colors duration-120 hover:bg-hover"
        onClick={onOpen}
      />
      {/* Over what opens it, and letting it through but for the control. In the dark, what stands on a card is lit one step more. */}
      <div className="pointer-events-none relative flex h-7 min-w-0 items-center gap-2 [--card:var(--raised)] [&_:is(button,[role=switch])]:pointer-events-auto">
        {picture && (
          <PictureLight light={failed ? "stopped" : null}>
            <span className={`block ${off ? "opacity-60" : ""}`}>{picture}</span>
          </PictureLight>
        )}
        <span className="@container/name flex min-w-0 flex-1 items-center gap-2">
          <span data-name className={`truncate font-medium ${off ? "text-t3" : "text-t1"}`}>{name}</span>
          {/* With little room the name has it all. */}
          {word && (
            <span className="hidden min-w-0 @min-[160px]/name:flex">
              <Fact>{word}</Fact>
            </span>
          )}
        </span>
        {recent}
        {children}
      </div>
      {(facts.length > 0 || next) && (
        <div className="pointer-events-none relative flex min-w-0 items-center gap-1.5">
          {facts.map((fact) => (
            <Fact key={fact}>{fact}</Fact>
          ))}
          {next && <span className="ml-auto flex-none pl-2 text-small text-t2 tabular-nums">{next}</span>}
        </div>
      )}
      {problem && (
        <p role="alert" className="pointer-events-none relative text-small text-bad wrap-anywhere">
          {problem}
        </p>
      )}
    </div>
  );
}

function Fact({ children }: { children: string }) {
  return <span className="min-w-0 truncate rounded-r1 bg-box px-1.5 py-[2.5px] text-mini text-t3">{children}</span>;
}
