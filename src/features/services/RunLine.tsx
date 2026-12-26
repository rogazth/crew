import type { ReactNode } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { IconButton } from "../../kit/IconButton";
import { PictureLight } from "../../kit/PictureLight";
import { sayCut } from "../../kit/sayCut";
import type { Command } from "../../lib/services";
import { fromEnd, runParts, type RunHow } from "./runParts";

type RunProps = RunHow & { onRun: (command: Command) => void };

/** Stop is as wide as Start, that it takes the place of. */
const LAST = ["Start", "Stop"];

/** Its buttons as one. */
export function RunGroup({ onRun, ...run }: RunProps) {
  return (
    <ButtonGroup>
      {runParts(run).map(({ command, word, ...part }, at, all) => (
        <GroupButton key={fromEnd(at, all)} {...part} folds title={part.label} words={at === all.length - 1 ? LAST : []} onClick={() => onRun(command)}>
          {word}
        </GroupButton>
      ))}
    </ButtonGroup>
  );
}

/** One in a list of them: its picture, with a red light if it fell, its name, its buttons, and under them what went wrong with the last one pressed. */
export function RunLine({ name, picture, title, problem, onRun, ...run }: RunProps & { name: string; picture: ReactNode; /** Said by the pointer over its name. */ title?: string | undefined; problem?: string | undefined }) {
  return (
    <div className="flex flex-none flex-col">
      <div className="flex h-8 items-center gap-2 pr-0.5 pl-2.5">
        <PictureLight light={run.standing === "failed" ? "stopped" : null}>{picture}</PictureLight>
        <span
          {...(title ? { title } : { onPointerEnter: (event) => sayCut(event.currentTarget) })}
          className={`min-w-0 flex-1 truncate ${run.standing === "stopped" ? "text-t2" : "text-t1"}`}
        >
          {name}
        </span>
        {/* On every line a box would be too much: here they are icons alone. */}
        <span className="flex flex-none">
          {runParts(run).map(({ command, turns, word: _, ...part }, at, all) => (
            <IconButton key={fromEnd(at, all)} {...part} className={turns ? "[&>svg]:animate-[spin_600ms_linear_infinite]" : ""} onClick={() => onRun(command)} />
          ))}
        </span>
      </div>
      {problem && (
        <p role="alert" className="px-2.5 pb-1.5 text-small text-bad wrap-anywhere">
          {problem}
        </p>
      )}
    </div>
  );
}
