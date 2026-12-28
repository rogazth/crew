import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import type { Shown } from "../../../lib/addingMachine";

/** What is being done, part by part. Its marks, narrower than the room they are in, start where what is around it does. */
export function Doing({ steps }: { steps: readonly Shown[] }) {
  return (
    <ol aria-label="What is being done" className="-ml-[3px] flex flex-col gap-1">
      {steps.map(({ name, state, part }) => (
        <li key={name} aria-current={state === "doing" ? "step" : undefined} className={`flex h-8 items-center gap-2.5 transition-colors duration-200 ${state === "todo" ? "text-t3" : "text-t1"}`}>
          <span className="grid size-4 flex-none place-items-center">
            {state === "doing" ? <Spinner /> : state === "done" || state === "there" ? <Icon name="check" size={15} /> : <span className="size-1.5 rounded-full bg-faint" />}
          </span>
          <span className="min-w-0 truncate">{name}</span>
          {state === "there" && <span className="text-label text-t3">There already</span>}
          {part !== null && <span className="text-label text-t3 tabular-nums">{Math.round(part * 100)}%</span>}
        </li>
      ))}
    </ol>
  );
}
