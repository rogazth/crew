import { ContextMenu } from "@base-ui/react/context-menu";
import type { DataEditorRef } from "@glideapps/glide-data-grid";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { Grid } from "../../kit/sheet/Grid";
import { SheetLine } from "../../kit/sheet/SheetLine";
import { doneAiming, useFileTabs } from "../../state/fileTabs";
import { Bars } from "./Bars";
import type { Doc } from "./doc";
import { recount } from "./finding";
import { isMarked, sheetOf, stretchOf } from "./sheet";

/** A file of rows and cells, to read and to write in. What was done in it is its doc's, so leaving the page loses nothing. */
export default function SheetPage({ doc, name, comes }: { doc: Doc; name: string; comes: boolean }) {
  const [sheet] = useState(() => sheetOf(doc, name));
  const { source, selection, widths, found } = useStore(sheet.state);
  const grid = useRef<DataEditorRef>(null);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(comes);

  useLayoutEffect(() => sheet.onPage({ show: (row, column) => grid.current?.scrollTo(column, row, "both", 0, 60), focus: () => grid.current?.focus() }), [sheet]);
  useEffect(() => {
    if (first.current) grid.current?.focus();
  }, []);

  const aim = useFileTabs((state) => state.aims[doc.key]);
  const goThere = useEffectEvent((line: number) => {
    sheet.goTo(line);
    grid.current?.focus();
    doneAiming(doc.key);
  });
  useEffect(() => {
    if (!aim) return;
    // The grid has no size until it was laid out once.
    const soon = requestAnimationFrame(() => goThere(aim.line));
    return () => cancelAnimationFrame(soon);
  }, [aim]);

  const [column, row] = selection.current?.cell ?? [selection.columns.first() ?? 0, selection.rows.first() ?? 0];
  const press = (event: KeyboardEvent) => {
    if ((event.target as Element).matches("input, textarea")) return;
    const letter = (event.metaKey || event.ctrlKey) && !event.altKey ? event.key.toLowerCase() : "";
    const way = letter === "z" ? (event.shiftKey ? "redo" : "undo") : letter === "y" ? "redo" : null;
    if (way) {
      event.preventDefault();
      event.stopPropagation();
      return sheet.back(way);
    }
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const at = grid.current?.getBounds(column, row);
      if (at) (event.target as Element).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x + at.width / 2, clientY: at.y + at.height }));
    }
  };

  const rows = stretchOf(selection, source, "row");
  const columns = stretchOf(selection, source, "column");
  const whole = { rows: selection.rows.length > 0, columns: selection.columns.length > 0 };
  const many = (count: number, one: string) => (count === 1 ? one : `${count} ${one}s`);
  const [down, across] = [rows.to - rows.from, columns.to - columns.from];
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDownCapture={press}>
      <SheetLine
        row={row}
        column={column}
        value={source.written(row, column)}
        onWrite={(value) => {
          sheet.edit([{ row, column, value }]);
          grid.current?.focus();
        }}
        onLeave={() => grid.current?.focus()}
      />
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div />} ref={box} className="relative min-h-0 flex-1">
          <Grid
            ref={grid}
            label={name}
            source={source}
            selection={selection}
            onSelect={(next) => {
              sheet.pick(next);
              if (found) recount(doc);
            }}
            widths={widths}
            onWiden={(at, width) => sheet.widen(at, width)}
            onEdit={(edits, picked) => sheet.edit(edits, picked)}
            mark={found ? (y, x) => isMarked(found, y, x) : undefined}
            from={sheet.left}
            onScrolled={(y, x) => sheet.leaveAt(y, x)}
          />
          <Bars doc={doc} />
        </ContextMenu.Trigger>
        <MenuPopup finalFocus={() => (grid.current?.focus(), false)}>
          {!whole.columns && (
            <>
              <MenuItem onClick={() => sheet.insert("row", "before")}>Insert {many(down, "row")} above</MenuItem>
              <MenuItem onClick={() => sheet.insert("row", "after")}>Insert {many(down, "row")} below</MenuItem>
            </>
          )}
          {!whole.columns && !whole.rows && <MenuLine />}
          {!whole.rows && (
            <>
              <MenuItem onClick={() => sheet.insert("column", "before")}>Insert {many(across, "column")} to the left</MenuItem>
              <MenuItem onClick={() => sheet.insert("column", "after")}>Insert {many(across, "column")} to the right</MenuItem>
            </>
          )}
          <MenuLine />
          {!whole.columns && <MenuItem onClick={() => sheet.remove("row")}>Delete {many(down, "row")}</MenuItem>}
          {!whole.rows && <MenuItem onClick={() => sheet.remove("column")}>Delete {many(across, "column")}</MenuItem>}
        </MenuPopup>
      </ContextMenu.Root>
    </div>
  );
}
