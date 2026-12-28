import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

type CellFieldProps = {
  label: string;
  style: CSSProperties;
  /** What it starts with. Opened by typing it starts empty, and the key that opened it is written by the browser: so accents and other scripts are too. */
  start: string;
  byTyping: boolean;
  onWrite: (value: string) => void;
  /** `move`: where to go on from there. None: the person went elsewhere already. */
  onDone: (move: readonly [columns: number, rows: number] | null) => void;
};

const ARROWS: Record<string, readonly [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

/** A cell being written, over its place in the grid. */
export function CellField({ label, style, start, byTyping, onWrite, onDone }: CellFieldProps) {
  const [value, setValue] = useState(start);
  const field = useRef<HTMLTextAreaElement>(null);
  const touched = useRef(false);
  const over = useRef(false);
  const type = (next: string) => {
    touched.current = true;
    setValue(next);
  };
  useLayoutEffect(() => {
    field.current!.focus();
    field.current!.setSelectionRange(start.length, start.length);
  }, [start]);
  const finish = (move: readonly [number, number] | null, keep = true) => {
    if (over.current) return;
    over.current = true;
    if (keep && touched.current && (byTyping || value !== start)) onWrite(value);
    onDone(move);
  };
  const press = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    const by = event.shiftKey ? -1 : 1;
    const arrow = byTyping && !value.startsWith("=") ? ARROWS[event.key] : undefined;
    if (event.key === "Enter" && event.altKey) {
      const { currentTarget: at } = event;
      event.preventDefault();
      at.setRangeText("\n", at.selectionStart, at.selectionEnd, "end");
      return type(at.value);
    }
    if (event.key === "Enter") finish([0, by]);
    else if (event.key === "Tab") finish([by, 0]);
    else if (event.key === "Escape") finish([0, 0], false);
    else if (arrow && !event.shiftKey) finish(arrow);
    else return;
    event.preventDefault();
  };
  return (
    <textarea
      ref={field}
      aria-label={label}
      value={value}
      rows={1}
      spellCheck={false}
      autoComplete="off"
      style={style}
      onChange={(event) => type(event.target.value)}
      onBlur={() => finish(null)}
      onKeyDown={press}
      className="crew-cell absolute z-10 bg-sheet text-t1 outline-2 -outline-offset-1 outline-info"
    />
  );
}
