import { useState, type ComponentProps, type MouseEvent } from "react";
import { EDGE, LABEL, measure, ROW, rowId, TILE } from "./geometry";
import type { Group, Item, Window } from "./item";
import { PaletteRow } from "./PaletteRow";
import { PaletteTile } from "./PaletteTile";
import { byMouse } from "../../lib/media";

type ListProps = {
  id: string;
  groups: readonly Group[];
  /** How many tiles are beside each other in the first group, or none: then it is of rows, as the others. */
  cols: number;
  window: Pick<Window, "Mark">;
  /** The row the keys are on, counted among them all. */
  at: number;
  /** What the list is of: over another one the light does not slide, it is there. */
  view: string;
  onLight: (key: string) => void;
  onPick: (item: Item, event: MouseEvent) => void;
};

/** The groups, and the light that goes through them. The tiles have their own: one that went from a tile to a row would change its shape on the way. */
export function PaletteList({ id, groups, cols, window, at, view, onLight, onPick }: ListProps) {
  const { tops, height } = measure(groups, cols);
  const tiles = cols > 0 ? groups[0]!.items.length : 0;
  const onTile = at < tiles;
  const rowTop = tops[Math.max(at, tiles)];
  const row = (item: Item, place: number): Omit<ComponentProps<typeof PaletteRow>, "window"> => ({
    item,
    lit: place === at,
    id: rowId(id, item.key),
    // The keys stay in the field.
    onMouseDown: (event) => event.preventDefault(),
    // A list that scrolls under a pointer that is still says it moved, by nothing.
    onPointerMove: (event) => byMouse(event) && (event.movementX || event.movementY) && place !== at && onLight(item.key),
    onClick: (event) => onPick(item, event),
  });
  return (
    <div
      data-fade
      style={{ height: tops.length > 0 ? height : ROW + 8 }}
      className="max-h-[min(540px,calc(86vh-88px))] overflow-y-auto overscroll-contain transition-[height] duration-160 ease-out [scrollbar-width:none]"
    >
      <div id={id} role="listbox" aria-label="Results" className="relative flex flex-col gap-1 p-1 empty:hidden">
        {rowTop !== undefined && <i key={view} aria-hidden data-glide data-on={onTile ? undefined : ""} style={{ transform: `translateY(${rowTop}px)`, height: ROW, left: EDGE, right: EDGE }} />}
        {tiles > 0 && <TileLight on={onTile} at={at} cols={cols} top={tops[at]!} />}
        {groups.map(({ label, items }, group) => {
          const first = groups.slice(0, group).reduce((sum, before) => sum + before.items.length, 0);
          return (
            <div key={label ?? (group > 0 ? "last" : "found")} role="group" aria-label={label ?? (group > 0 ? "More" : "Found")}>
              {label && (
                <span aria-hidden style={{ height: LABEL }} className="flex items-end px-2.5 pb-1.5 text-small font-medium text-quiet">
                  {label}
                </span>
              )}
              {group === 0 && tiles > 0 ? (
                <div role="presentation" className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                  {items.map((item, place) => (
                    <PaletteTile key={item.key} {...row(item, place)} />
                  ))}
                </div>
              ) : (
                items.map((item, place) => <PaletteRow key={item.key} window={window} {...row(item, first + place)} />)
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Where it is across is in parts of its own width, so nothing is measured. Off the tiles it stays at the one it left. */
function TileLight({ on, at, cols, top }: { on: boolean; at: number; cols: number; top: number }) {
  const [held, setHeld] = useState({ at, top });
  if (on && (held.at !== at || held.top !== top)) setHeld({ at, top });
  return <i aria-hidden data-glide data-on={on ? "" : undefined} style={{ transform: `translate(${(held.at % cols) * 100}%, ${held.top}px)`, width: `calc((100% - ${2 * EDGE}px) / ${cols})`, height: TILE, left: EDGE }} />;
}
