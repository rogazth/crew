import type { ReactNode } from "react";
import "./heldFiles.css";
import { Ring } from "./Ring";

type HeldFilesProps = {
  /** The pictures of the first ones, three at most. */
  covers: readonly ReactNode[];
  /** Its name, or how many there are. */
  name: string;
  /** How much of what is on its way has come, from 0 to 1. Null: nothing is. */
  part: number | null;
  /** What letting go of it does, why it can't be, or what is waited for. */
  says: string | null;
  /** It can't be let go here. */
  no: boolean;
  /** Over a whole place that says what it is, its picture is enough. */
  bare: boolean;
};

/** What the pointer carries: a file with its name, or several one over another and how many they are. */
export function HeldFiles({ covers, name, part, says, no, bare }: HeldFilesProps) {
  return (
    <div className="held-files" data-no={no || undefined} data-bare={bare || undefined}>
      <span className="held-covers">
        {covers.map((cover, at) => (
          <span key={at} className="held-cover" style={{ "--at": at } as React.CSSProperties}>
            {cover}
          </span>
        ))}
        {part !== null && (
          <span className="held-part">
            <Ring filled={Math.max(0.04, part)} left={1} size={16} />
          </span>
        )}
      </span>
      <span className="held-words flex min-w-0 flex-col">
        <span className="truncate leading-5 font-medium text-t1">{name}</span>
        {says && (
          <span role="status" className="truncate text-small text-t2">
            {says}
          </span>
        )}
      </span>
    </div>
  );
}
