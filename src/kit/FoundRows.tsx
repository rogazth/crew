import type { ReactNode } from "react";
import { fileOf } from "../lib/paths";
import { lineRuns } from "../lib/fileFind";
import type { LineMatch } from "../lib/protocol";
import type { Run } from "../lib/runs";
import { fileIcon } from "./fileIcon";
import { Icon } from "./Icon";
import "./lines.css";
import { sayCut } from "./sayCut";

/** How high each row of what was found is, whatever it says. */
export const FOUND_ROW = 28;

type PlaceProps = { id: string; top: number };

/** A row that can be opened. The keys stay in the field that finds it (`aria-activedescendant`). */
export function FoundRow({ id, top, lit, onPress, children }: PlaceProps & { lit: boolean; onPress: (twice: boolean) => void; children: ReactNode }) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={lit}
      data-lit={lit || undefined}
      style={{ transform: `translateY(${top}px)` }}
      className="line-row pl-2"
      onMouseDown={(event) => event.preventDefault()}
      onClick={({ detail }) => onPress(detail > 1)}
    >
      {children}
    </div>
  );
}

/** What the rows under it are, or something said of them. */
export function FoundHead({ top, note = false, children }: { top: number; note?: boolean; children: string }) {
  return (
    <span role="presentation" style={{ transform: `translateY(${top}px)` }} className={`absolute inset-x-2 flex h-7 px-2 ${note ? "items-center" : "items-end pb-1"}`}>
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
      <span className="grid w-[18px] flex-none place-items-center text-quiet">
        <Icon name={fileIcon(name)} size={15} />
      </span>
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
    <span className="min-w-0 overflow-hidden pl-6 font-mono text-small">
      <Marked runs={lineRuns(line)} />
    </span>
  );
}

/** A text with what was looked for marked in it. */
export const Marked = ({ runs }: { runs: readonly Run[] }) => runs.map(({ text, hit }, at) => (hit ? <mark key={at} className="found-hit">{text}</mark> : text));
