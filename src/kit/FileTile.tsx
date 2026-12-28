import type { ReactNode } from "react";
import { nameParts } from "../lib/library";
import { formatBytes } from "../lib/browser/downloads";
import { Icon } from "./Icon";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

/** How files are laid out. */
export type FileView = "grid" | "list";

type FileTileProps = {
  view: FileView;
  name: string;
  /** The file drawn small (FileCover), once it is worth having. */
  cover: ReactNode;
  /** Who made it and where it is, where that says something: in a tile, after when. */
  from?: ReactNode;
  /** When it came. */
  when: string;
  size: number;
  /** It is not deleted when its days are over. */
  kept?: boolean;
  /** `when` is of its end, and what keeps it is laid over the tile beside that: there is room for it. */
  soon?: boolean;
  /** It is not there any more. */
  gone?: boolean;
  /** It is chosen, maybe among others. */
  picked?: boolean;
  /** How a picture that opens in the viewer is found again, for it to go back there. */
  picture?: string | undefined;
  /** Whether the Tab key stops at it: among many, at one. */
  tab?: boolean;
  /** It was just come back from. */
  back?: boolean;
  onFocus?: () => void;
  onOpen: (from: HTMLElement) => void;
};

/** What a tile's picture is on, and a line of the list: a file on its way there has the same (ComingTile.tsx). */
export const TILE_COVER = "block h-28 rounded-r3 p-[3px] @min-[640px]:h-38";
export const TILE_LINE = "flex h-12 items-center gap-3 rounded-[10px] pr-4 pl-2.5";

/** Its line is within it, so nothing moves. */
const CHOSEN = "shadow-[inset_0_0_0_1.5px_var(--info)]";

/** A file that is opened by all of it: as a tile, or as a line of a list whose parts are under one another's. */
export function FileTile({ view, name, cover, from, when, size, kept = false, soon = false, gone = false, picked = false, picture, tab = true, back = false, onFocus, onOpen }: FileTileProps) {
  const open = useLanding<HTMLButtonElement>(back);
  const list = view === "list";
  return (
    <button
      ref={open}
      type="button"
      aria-label={`Open ${name}${gone ? ", no longer there" : ""}${picked ? ", selected" : ""}`}
      aria-description={kept ? "Kept forever" : undefined}
      data-cover
      tabIndex={tab ? 0 : -1}
      className={`group/file block w-full text-left focus-visible:shadow-none! ${list ? "" : "rounded-r3"}`}
      onFocus={onFocus}
      onPointerEnter={({ currentTarget }) => sayCut(currentTarget.querySelector("[data-stem]")!, currentTarget)}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      {list ? (
        <span className={`${TILE_LINE} transition-colors duration-120 group-focus-visible/file:shadow-[var(--focusring)] ${picked ? `${CHOSEN} bg-[color-mix(in_srgb,var(--card),var(--info)_9%)]` : "bg-card shadow-lift group-hover/file:bg-lit"}`}>
          <span data-picture={picture} className={`relative block size-8 flex-none overflow-hidden rounded-r1 ${gone ? "opacity-35" : ""} ${picture ? "after:absolute after:inset-0 after:rounded-r1 after:shadow-[inset_0_0_0_0.5px_var(--imgline)]" : "overflow-visible"}`}>
            {cover}
          </span>
          <FileTileName name={name} gone={gone} kept={kept} className="flex-1" />
          {from && <span className="hidden w-44 min-w-0 flex-none items-center gap-1.5 text-label text-t3 @min-[640px]:flex">{from}</span>}
          <span className={`w-16 flex-none text-right text-label text-t3 tabular-nums ${soon ? "" : "hidden @min-[640px]:block"}`}>{!soon && formatBytes(size)}</span>
          {/* Its ⋯ (MenuDots) takes this place. */}
          <span className="w-28 flex-none text-right text-label text-t3 tabular-nums transition-opacity duration-120 group-focus-within/card:opacity-0 group-hover/card:opacity-0">{when}</span>
        </span>
      ) : (
        <>
          <span className={`${TILE_COVER} transition-shadow duration-160 group-focus-visible/file:shadow-[var(--focusring)]! ${picked ? `${CHOSEN} bg-[color-mix(in_srgb,var(--info)_14%,transparent)]` : "bg-frame shadow-[inset_0_0_0_0.5px_var(--line)] group-hover/file:shadow-[inset_0_0_0_0.5px_var(--edge)]"}`}>
            <span data-picture={picture} className="relative block size-full overflow-hidden rounded-[10px] bg-card shadow-lift">
              <span className={`absolute inset-0 block ${gone ? "opacity-35" : ""}`}>{cover}</span>
            </span>
          </span>
          <span className="mt-2 flex flex-col">
            <FileTileName name={name} gone={gone} kept={kept} />
            <span className="flex h-[18px] min-w-0 items-center gap-[3.5px] text-small text-t3">
              <span className="flex-none">{from ? `${when},` : when}</span>
              {from}
            </span>
          </span>
        </>
      )}
    </button>
  );
}

export function FileTileName({ name, gone = false, kept = false, className = "" }: { name: string; gone?: boolean; kept?: boolean; className?: string }) {
  const [stem, ext] = nameParts(name);
  return (
    <span className={`flex min-w-0 leading-5 font-medium ${gone ? "text-t3" : "text-t1"} ${className}`}>
      <span data-stem className="truncate">
        {stem}
      </span>
      <span className="flex-none">{ext}</span>
      {kept && <Icon name="keep" size={13} className="ml-1.5 flex-none self-center text-quiet" />}
    </span>
  );
}

const GRID = "grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-1 gap-y-2 @min-[640px]:grid-cols-[repeat(3,minmax(0,1fr))] @min-[900px]:grid-cols-[repeat(4,minmax(0,1fr))]";

/** Where files are laid out. Each is in a FilePlace. */
export const FileShelf = ({ view, label, children }: { view: FileView; label: string; children: ReactNode }) => (
  <div role="list" aria-label={label} data-files className={`-m-1 ${view === "list" ? "flex flex-col" : GRID}`}>
    {children}
  </div>
);

/** What stands for files on their way: nothing at first, since most come at once. */
export function FileShapes({ view }: { view: FileView }) {
  return (
    <div aria-hidden className={`-m-1 transition-opacity delay-150 duration-150 starting:opacity-0 ${view === "list" ? "flex flex-col" : GRID}`}>
      {[60, 45, 70, 52].map((wide) =>
        view === "list" ? (
          <span key={wide} className="p-1">
            <span className="flex h-12 items-center gap-3 rounded-[10px] bg-card pl-2.5 shadow-lift">
              <span className="size-8 rounded-r1 bg-box" />
              <span className="h-2.5 rounded-full bg-box" style={{ width: `${wide / 2}%` }} />
            </span>
          </span>
        ) : (
          <span key={wide} className="p-1">
            <span className="block h-28 rounded-r3 bg-frame shadow-[inset_0_0_0_0.5px_var(--line)] @min-[640px]:h-38" />
            <span className="mt-[13px] block h-2.5 rounded-full bg-box" style={{ width: `${wide}%` }} />
            <span className="mt-2.5 mb-[3px] block h-2 w-2/5 rounded-full bg-box" />
          </span>
        ),
      )}
    </div>
  );
}
