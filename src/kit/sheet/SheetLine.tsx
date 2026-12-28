import { useRef, useState, type KeyboardEvent } from "react";
import { columnName } from "../../lib/formulaRefs";

type SheetLineProps = { row: number; column: number; value: string; /** Without it, only to read. */ onWrite?: (value: string) => void; onLeave: () => void };

/** Over a sheet: the cell that is picked, with what was typed in it. One with several lines is written in its own place. */
export function SheetLine({ row, column, value, onWrite, onLeave }: SheetLineProps) {
  const name = `${columnName(column)}${row + 1}`;
  const [typed, setTyped] = useState<string | null>(null);
  const dropped = useRef(false);
  const done = () => {
    if (!dropped.current && typed !== null && typed !== value) onWrite?.(typed);
    setTyped(null);
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") done();
    else {
      dropped.current = true;
      setTyped(null);
    }
    onLeave();
  };
  return (
    <label className="flex h-9 flex-none items-center gap-3 border-y border-line pr-4 pl-4 text-body">
      <span className="min-w-10 flex-none text-t3 tabular-nums">{name}</span>
      <input
        type="text"
        aria-label={`Cell ${name}`}
        readOnly={!onWrite || value.includes("\n")}
        spellCheck={false}
        autoComplete="off"
        value={typed ?? value.replaceAll("\n", " ")}
        onChange={(event) => {
          dropped.current = false;
          setTyped(event.target.value);
        }}
        onBlur={done}
        onKeyDown={press}
        className="h-full min-w-0 flex-1 text-t1 outline-none"
      />
    </label>
  );
}
