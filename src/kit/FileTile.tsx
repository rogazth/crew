import type { ReactNode } from "react";
import { nameParts } from "../lib/library";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

type FileTileProps = {
  name: string;
  /** The file drawn small (FileCover), once it is worth having. */
  cover: ReactNode;
  /** Under its name: what differs from one to the next. */
  line?: ReactNode;
  /** It is not there any more. */
  gone?: boolean;
  /** How a picture that opens in the viewer is found again, for it to go back there. */
  picture?: string | undefined;
  /** Whether the Tab key stops at it: among many, at one. */
  tab?: boolean;
  /** It was just come back from. */
  from?: boolean;
  onFocus?: () => void;
  onOpen: (from: HTMLElement) => void;
};

/** A file as a card that opens it, with its name under it. */
export function FileTile({ name, cover, line, gone = false, picture, tab = true, from = false, onFocus, onOpen }: FileTileProps) {
  const [stem, ext] = nameParts(name);
  const open = useLanding<HTMLButtonElement>(from);
  return (
    <>
      <button
        ref={open}
        type="button"
        aria-label={gone ? `Open ${name}, no longer there` : `Open ${name}`}
        data-cover
        data-picture={picture}
        tabIndex={tab ? 0 : -1}
        className="relative aspect-4/3 flex-none overflow-hidden rounded-r3 bg-card text-left shadow-lift focus-visible:shadow-[var(--focusring)] after:absolute after:inset-0 after:rounded-r3 after:transition-colors after:duration-120 hover:after:bg-hover"
        onFocus={onFocus}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <span className={`absolute inset-0 block ${gone ? "opacity-35" : ""}`}>{cover}</span>
      </button>
      <span className="flex flex-col px-0.5">
        <span onPointerEnter={({ currentTarget }) => sayCut(currentTarget.firstElementChild as HTMLElement, currentTarget)} className={`flex min-w-0 font-medium ${gone ? "text-t3" : "text-t1"}`}>
          <span className="truncate">{stem}</span>
          <span className="flex-none">{ext}</span>
        </span>
        {line && <span className="flex min-h-[18px] min-w-0 items-center gap-1.5 text-small text-t3 empty:hidden">{line}</span>}
      </span>
    </>
  );
}
