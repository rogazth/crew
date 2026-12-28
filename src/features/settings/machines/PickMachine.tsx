import type { ReactNode } from "react";
import { PickMark } from "../../../kit/Checkbox";
import { Tag } from "../../../kit/Tag";

type PickMachineProps = { tile: ReactNode; name: string; tag?: string | undefined; /** What it is, or why it can't be the one. */ line: string; on: boolean; disabled: boolean; /** It has the keys when the dialog opens. */ first?: boolean; onPick: () => void };

/** One of the computers there are to choose from. */
export const PickMachine = ({ tile, name, tag, line, on, disabled, first = false, onPick }: PickMachineProps) => (
  <button
    type="button"
    role="radio"
    aria-checked={on}
    data-first={first || undefined}
    disabled={disabled}
    onClick={onPick}
    className="group/row flex h-13 w-full min-w-0 items-center gap-3 rounded-r2 px-2 text-left transition-colors duration-120 enabled:hover:bg-lit disabled:opacity-60"
  >
    {tile}
    <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-t1">{name}</span>
          {tag && <Tag>{tag}</Tag>}
        </span>
        <span className="truncate text-label text-t3">{line}</span>
      </span>
      <PickMark only on={on} />
    </span>
  </button>
);
