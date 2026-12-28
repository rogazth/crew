import type { ReactNode } from "react";
import { fileOf } from "../lib/paths";
import { lineRuns } from "../lib/fileFind";
import type { LineMatch } from "../lib/protocol";
import type { Run } from "../lib/runs";
import { FileIcon } from "./FileIcon";
import "./lines.css";
import { sayCut } from "./sayCut";
import { byMouse } from "../lib/media";

/** How high each row of what was found is, whatever it says. */
export const FOUND_ROW = 28;

type PlaceProps = { id: string; top: number };

/** A row that can be opened. The keys stay in the field that finds it (`aria-activedescendant`). */
export function FoundRow({ id, top, height, lit, onLight, onPress, carry, children }: PlaceProps & { /** When they are not all as high as FOUND_ROW. */ height?: number; lit: boolean; onLight: () => void; onPress: (twice: boolean) => void; /** What it wears to be carried (state/carry.ts). */ carry?: object | undefined; children: ReactNode }) {
  return (
    <div
      id={id}
      role="option"
      {...carry}
      aria-selected={lit}
      data-lit={lit || undefined}
      style={{ transform: `translateY(${top}px)`, height }}
      className="line-row pl-2"
      onMouseDown={(event) => event.preventDefault()}
      // Rows that come under a pointer that is still are not pointed at.
      onPointerMove={(event) => byMouse(event) && (event.movementX || event.movementY) && !lit && onLight()}
      onClick={({ detail }) => onPress(detail > 1)}
    >
      {children}
    </div>
  );
}

/** What the rows under it are, or something said of them. */
export function FoundHead({ top, note = false, children }: { top: number; note?: boolean; children: string }) {
  return (
    <span role="presentation" style={{ transform: `translateY(${top}px)` }} className={`absolute inset-x-(--inset,8px) flex h-7 px-2 ${note ? "items-center" : "items-end pb-1"}`}>
      <span onPointerEnter={(event) => sayCut(event.currentTarget)} className={`truncate ${note ? "text-label text-t3" : "text-small font-medium text-quiet"}`}>
        {children}
      </span>
    </span>
  );
}

/** A file by its name, and where it is. */
export function FoundFile({ path, folder }: { path: string; folder: string }) {
  const name = fileOf(path);
  return (
    <>
      <FileIcon name={name} className="mx-px" />
      <span className="max-w-[75%] flex-none truncate font-medium text-t1">{name}</span>
      <span title={path} className="min-w-0 truncate text-small text-t3">
        {folder}
      </span>
    </>
  );
}

/** A line of a file, under it. */
export function FoundLine({ line }: { line: LineMatch }) {
  return (
    <span className="min-w-0 truncate pl-6 font-mono text-small">
      <Marked runs={lineRuns(line)} />
    </span>
  );
}

/** A text with what was looked for marked in it. */
export const Marked = ({ runs }: { runs: readonly Run[] }) => runs.map(({ text, hit }, at) => (hit ? <mark key={at} className="found-hit">{text}</mark> : text));
