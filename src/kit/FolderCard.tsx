import type { ComponentProps, ReactNode } from "react";
import { Button } from "./Button";
import { FolderArt } from "./FolderArt";
import { FolderNaming } from "./FolderNaming";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

type FolderCardProps = {
  name: string;
  /** How it is known from outside, where things are let go on it. */
  mark?: string;
  /** What is going on in it, in the place of how many files it has. */
  says?: { text: string; bad?: boolean } | null;
  /** How many files it has. Undefined when its machine does not say. */
  files: number | undefined;
  /** It was just come back from. */
  back?: boolean;
  onOpen: () => void;
};

export function FolderCard({ name, mark, says, files, back = false, onOpen }: FolderCardProps) {
  const open = useLanding<HTMLButtonElement>(back);
  return (
    <button
      ref={open}
      type="button"
      aria-label={name}
      data-cover
      data-folder={mark}
      data-spot
      className={`${CARD} bg-card pr-3.5 text-left shadow-lift transition-colors duration-120 hover:bg-lit data-[drop=into]:bg-[color-mix(in_srgb,var(--card),var(--info)_9%)]`}
      onPointerEnter={({ currentTarget }) => sayCut(currentTarget.querySelector("[data-name]")!, currentTarget)}
      onClick={onOpen}
    >
      <FolderArt size={28} />
      <span className="flex min-w-0 flex-col">
        <span data-name className="truncate leading-5 font-medium text-t1">
          {name}
        </span>
        {says ? <span className={`truncate text-small ${says.bad ? "text-bad" : "text-t3"}`}>{says.text}</span> : files !== undefined && <span className="text-small text-t3">{filesSaid(files)}</span>}
      </span>
    </button>
  );
}

const CARD = "flex h-14 w-full items-center gap-3 rounded-[10px] pl-3";
const filesSaid = (files: number) => (files === 0 ? "Empty" : files === 1 ? "1 file" : `${files.toLocaleString("en-US")} files`);

/** A folder's card while its name is typed on it. */
export const FolderCardNaming = ({ files = 0, ...naming }: { files?: number | undefined } & Omit<ComponentProps<typeof FolderNaming>, "look" | "under">) => (
  <div className={`${CARD} bg-card pr-3.5 shadow-field`}>
    <FolderArt size={28} />
    <FolderNaming look="card" under={filesSaid(files)} {...naming} />
  </div>
);

const GRID = "grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 @min-[640px]:grid-cols-[repeat(3,minmax(0,1fr))] @min-[900px]:grid-cols-[repeat(4,minmax(0,1fr))]";
/** Two rows of them, in as many columns as there are. */
const TWO_ROWS = "[&>:nth-child(n+5)]:hidden @min-[640px]:[&>:nth-child(n+5)]:block @min-[640px]:[&>:nth-child(n+7)]:hidden @min-[900px]:[&>:nth-child(n+7)]:block @min-[900px]:[&>:nth-child(n+9)]:hidden";

/** Folders, each in an element of its own. Not `all`, only two rows of them. */
export const FolderShelf = ({ label, all, children }: { label: string; all: boolean; children: ReactNode }) => (
  <div role="list" aria-label={label} className={`${GRID} ${all ? "" : TWO_ROWS}`}>
    {children}
  </div>
);

/** Shows the rest of the folders, where two rows are not all of them. */
export function RestOfFolders({ count, all, onAll }: { count: number; all: boolean; onAll: (all: boolean) => void }) {
  if (count <= 4) return null;
  return (
    <Button small look="quiet" className={`-mr-2.5 ${count > 8 ? "" : count > 6 ? "@min-[900px]:hidden" : "@min-[640px]:hidden"}`} aria-expanded={all} onClick={() => onAll(!all)}>
      {all ? "See fewer" : "See all"}
    </Button>
  );
}

/** What stands for folders on their way. */
export function FolderShapes() {
  return (
    <div aria-hidden className={`${GRID} transition-opacity delay-150 duration-150 starting:opacity-0`}>
      {[52, 40, 60, 46].map((wide, at) => (
        <span key={wide} className={`h-14 items-center gap-3 rounded-[10px] bg-card pl-3 shadow-lift ${at === 3 ? "flex @min-[640px]:hidden @min-[900px]:flex" : "flex"}`}>
          <span className="h-[23px] w-[28px] rounded-r1 bg-box" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-2.5 rounded-full bg-box" style={{ width: `${wide}%` }} />
            <span className="h-2 w-1/3 rounded-full bg-box" />
          </span>
        </span>
      ))}
    </div>
  );
}
