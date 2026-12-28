import { DataEditor, GridCellKind, type DataEditorRef, type DrawHeaderCallback, type GridCell, type GridColumn, type GridSelection, type Item, type Rectangle, type TextCell } from "@glideapps/glide-data-grid";
import "@glideapps/glide-data-grid/dist/index.css";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import { columnName } from "../../lib/formulaRefs";
import type { SheetSource } from "../../lib/sheetSource";
import type { CellEdit } from "../../lib/sheetText";
import { CellField } from "./CellField";
import { clearedCells, copyCells, fillCells, pasteCells, pickOf } from "./clip";
import { useSheetLook } from "./look";
import "./sheet.css";

export const ROW = 28;
/** What is left to write in, past what there is. */
const SPARE = { rows: 30, columns: 3, least: 12 };
const EMPTY = 96;
const WIDE = { least: 64, most: 320, sampled: 100 };

type GridProps = {
  label: string;
  source: SheetSource;
  selection: GridSelection;
  onSelect: (selection: GridSelection) => void;
  /** The widths the person gave, by column. */
  widths: Readonly<Record<number, number>>;
  onWiden: (column: number, width: number) => void;
  /** Without it the cells are only to read. `picked`: what stays picked then. */
  onEdit?: ((edits: CellEdit[], picked?: Rectangle) => void) | undefined;
  /** What is looked for is in it, or it is the one that is shown. */
  mark?: ((row: number, column: number) => "one" | "now" | null) | undefined;
  /** Where it was left, and where it is. */
  from?: { row: number; column: number } | undefined;
  onScrolled?: (row: number, column: number) => void;
  ref?: Ref<DataEditorRef>;
};

const paper = document.createElement("canvas").getContext("2d")!;
/** What its first rows need, and some of the others. */
function widthOf(source: SheetSource, column: number, font: string): number {
  paper.font = font;
  const wide = (words: string) => paper.measureText(words.slice(0, 80)).width;
  // Its name is also read beside its letter, once scrolled.
  let widest = source.strong?.(0, column) ? wide(`${columnName(column)} ${source.shown(0, column)}`) * 1.06 : 0;
  const step = Math.max(1, Math.floor((source.rows - WIDE.sampled) / WIDE.sampled));
  for (let row = 0; row < source.rows; row += row < WIDE.sampled ? 1 : step) widest = Math.max(widest, wide(source.shown(row, column)));
  return Math.round(Math.min(WIDE.most, Math.max(WIDE.least, widest + 22)));
}

/** A sheet of cells, drawn on a canvas: only those that show are ever asked for. */
export function Grid({ label, source, selection, onSelect, widths, onWiden, onEdit, mark, from, onScrolled, ref }: GridProps) {
  const theme = useSheetLook();
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<DataEditorRef>(null);
  useImperativeHandle(ref, () => grid.current!, []);
  // Its columns keep their widths while it is written in.
  const [measured, setMeasured] = useState<Readonly<Record<number, number>>>(() => ({}));
  const width = onEdit ? Math.max(source.width + SPARE.columns, SPARE.least) : source.width;
  const fresh = Array.from({ length: source.width }, (_, column) => column).filter((column) => !(column in measured));
  // One that starts to be written in stays as wide as it was empty.
  const least = Object.keys(measured).length > 0 ? EMPTY : 0;
  if (fresh.length > 0) setMeasured({ ...measured, ...Object.fromEntries(fresh.map((column) => [column, Math.max(least, widthOf(source, column, `${theme.baseFontStyle} ${theme.fontFamily}`))])) });
  const [scrolled, setScrolled] = useState((from?.row ?? 0) > 0);

  const columns: GridColumn[] = Array.from({ length: width }, (_, column) => ({ id: String(column), title: columnName(column), width: widths[column] ?? measured[column] ?? EMPTY }));
  const cell = ([column, row]: Item): GridCell => {
    const there = row < source.rows && column < source.width;
    const marked = there && mark?.(row, column);
    const shown = there ? source.shown(row, column) : "";
    return {
      kind: GridCellKind.Text,
      data: there ? source.written(row, column) : "",
      // One line, and no more of a long text than a wide cell shows.
      displayData: shown.length > 400 ? shown.slice(0, 400) : shown,
      allowOverlay: false,
      readonly: onEdit === undefined,
      contentAlign: there && source.counts(row, column) ? "right" : "left",
      ...((marked || (there && source.strong?.(row, column))) && {
        themeOverride: { ...(there && source.strong?.(row, column) && { baseFontStyle: "600 13px" }), ...(marked && (marked === "now" ? { bgCell: theme.accentColor!, textDark: theme.accentFg! } : { bgCell: theme.accentLight! })) },
      }),
    } satisfies TextCell;
  };

  /** The letter, and once its first row is out of sight, what that says of the column. */
  const header: DrawHeaderCallback = ({ ctx, columnIndex, rect, theme: look, isSelected, hasSelectedCell }) => {
    if (columnIndex < 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width - 6, rect.height);
    ctx.clip();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = isSelected ? look.accentFg : hasSelectedCell ? look.textDark : look.textLight;
    ctx.font = `${look.headerFontStyle} ${look.fontFamily}`;
    const middle = rect.y + rect.height / 2 + 1;
    const letter = columnName(columnIndex);
    ctx.fillText(letter, rect.x + 8, middle);
    if (scrolled && source.strong?.(0, columnIndex)) {
      if (!isSelected) ctx.fillStyle = look.textDark;
      ctx.fillText(source.shown(0, columnIndex), rect.x + 14 + ctx.measureText(letter).width, middle);
    }
    ctx.restore();
  };

  /** The cell that is being written, and where it is on the page. */
  const [writing, setWriting] = useState<{ row: number; column: number; start: string; byTyping: boolean; at: Rectangle } | null>(null);
  const placeOf = (column: number, row: number): Rectangle | null => {
    const at = grid.current?.getBounds(column, row);
    const by = box.current!.getBoundingClientRect();
    return at ? { x: at.x - by.x, y: at.y - by.y, width: at.width, height: at.height } : null;
  };
  const write = ([column, row]: Item, byTyping: boolean) => {
    if (!onEdit) return;
    grid.current?.scrollTo(column, row);
    const at = placeOf(column, row);
    const start = byTyping || row >= source.rows || column >= source.width ? "" : source.written(row, column);
    if (at) setWriting({ row, column, start, byTyping, at });
  };
  const press = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLTextAreaElement || !selection.current) return;
    const { key } = event;
    const types = (key.length === 1 && ((!event.ctrlKey && !event.metaKey) || event.getModifierState("AltGraph"))) || key === "Dead" || key === "Process";
    if (!types && key !== "F2") return;
    event.stopPropagation();
    if (key === "F2") event.preventDefault();
    // Open before the browser writes the key, which then goes in it.
    flushSync(() => write(selection.current!.cell, types));
  };
  const written = (move: readonly [number, number] | null) => {
    setWriting(null);
    if (!move || !writing) return;
    const [column, row] = [Math.min(width - 1, Math.max(0, writing.column + move[0])), Math.max(0, writing.row + move[1])];
    onSelect(pickOf(column, row));
    grid.current?.focus();
    grid.current?.scrollTo(column, row);
  };

  const copy = useEffectEvent((event: ClipboardEvent) => {
    if ((event.target as Element).matches("input, textarea")) return;
    event.stopPropagation();
    copyCells(event, selection, source);
    if (event.type === "cut") onEdit?.(clearedCells(selection, source));
  });
  const paste = useEffectEvent((event: ClipboardEvent) => {
    if ((event.target as Element).matches("input, textarea")) return;
    event.stopPropagation();
    event.preventDefault();
    const words = event.clipboardData!.getData("text/plain");
    const pasted = onEdit && words ? pasteCells(words, selection, source) : null;
    if (pasted) onEdit!(pasted.edits, pasted.block);
  });
  // The grid hears these on the window, and would write cell by cell.
  useEffect(() => {
    const at = box.current!;
    const cut = (event: ClipboardEvent) => copy(event);
    const put = (event: ClipboardEvent) => paste(event);
    at.addEventListener("copy", cut);
    at.addEventListener("cut", cut);
    at.addEventListener("paste", put);
    return () => {
      at.removeEventListener("copy", cut);
      at.removeEventListener("cut", cut);
      at.removeEventListener("paste", put);
    };
  }, []);

  /** It takes the keys by itself only when another cell is picked. */
  const pressed = () => {
    if (!box.current!.contains(document.activeElement)) grid.current?.focus();
  };

  return (
    <div ref={box} role="group" aria-label={label} className="crew-grid absolute inset-0" onKeyDownCapture={press} onPointerUp={pressed}>
      <DataEditor
        ref={grid}
        width="100%"
        height="100%"
        theme={theme}
        columns={columns}
        rows={onEdit ? source.rows + SPARE.rows : source.rows}
        rowHeight={ROW}
        headerHeight={ROW}
        getCellContent={cell}
        getCellsForSelection
        rowMarkers={{ kind: "clickable-number", theme: { bgCell: theme.bgHeader!, textDark: theme.textLight! } }}
        gridSelection={selection}
        onGridSelectionChange={onSelect}
        rangeSelect="rect"
        columnSelect="multi"
        rowSelect="multi"
        drawHeader={header}
        minColumnWidth={36}
        maxColumnWidth={1200}
        onColumnResize={(_, next, column) => onWiden(column, next)}
        fillHandle={onEdit !== undefined}
        editOnType={false}
        cellActivationBehavior="double-click"
        onCellActivated={(at) => write(at, false)}
        onDelete={(picked) => {
          onEdit?.(clearedCells(picked, source));
          return false;
        }}
        onFillPattern={(event) => {
          event.preventDefault();
          onEdit?.(fillCells(event.patternSource, event.fillDestination, source), event.fillDestination);
        }}
        onVisibleRegionChanged={({ x, y }) => {
          setScrolled(y > 0);
          if (writing) setWriting({ ...writing, at: placeOf(writing.column, writing.row) ?? writing.at });
          onScrolled?.(y, x);
        }}
        {...(from && { scrollOffsetY: from.row * ROW })}
        smoothScrollX
        smoothScrollY
        keybindings={{ paste: false, search: false, downFill: false, rightFill: false }}
      />
      {writing && (
        <CellField
          key={`${writing.row}:${writing.column}`}
          label={`${columnName(writing.column)}${writing.row + 1}`}
          start={writing.start}
          byTyping={writing.byTyping}
          style={{ left: writing.at.x, top: writing.at.y, minWidth: writing.at.width, minHeight: writing.at.height, maxWidth: `calc(100% - ${Math.max(0, writing.at.x)}px)`, maxHeight: `calc(100% - ${Math.max(0, writing.at.y)}px)` }}
          onWrite={(value) => onEdit?.([{ row: writing.row, column: writing.column, value }])}
          onDone={written}
        />
      )}
    </div>
  );
}
