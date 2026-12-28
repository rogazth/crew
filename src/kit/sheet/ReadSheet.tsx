import type { DataEditorRef } from "@glideapps/glide-data-grid";
import { useRef, useState } from "react";
import type { SheetSource } from "../../lib/sheetSource";
import { pickOf } from "./clip";
import { Grid } from "./Grid";
import { SheetLine } from "./SheetLine";

/** A sheet only to read, to go through and to copy from. It fills what it is in. */
export function ReadSheet({ label, source, widths: given = {} }: { label: string; source: SheetSource; widths?: Readonly<Record<number, number>> }) {
  const grid = useRef<DataEditorRef>(null);
  const [selection, setSelection] = useState(() => pickOf(0, 0));
  const [widths, setWidths] = useState(given);
  const [column, row] = selection.current?.cell ?? [selection.columns.first() ?? 0, selection.rows.first() ?? 0];
  return (
    <>
      <SheetLine row={row} column={column} value={source.written(row, column)} onLeave={() => grid.current?.focus()} />
      <div className="relative min-h-0 flex-1">
        <Grid ref={grid} label={label} source={source} selection={selection} onSelect={setSelection} widths={widths} onWiden={(at, width) => setWidths((all) => ({ ...all, [at]: width }))} />
      </div>
    </>
  );
}
