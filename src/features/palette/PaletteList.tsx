import type { ComponentProps, MouseEvent } from "react";
import { LABEL, measure, ROW, rowId } from "./geometry";
import type { Group, Item, Window } from "./item";
import { PaletteRow } from "./PaletteRow";
import { byMouse } from "../../lib/media";

type ListProps = {
  id: string;
  groups: readonly Group[];
  window: Pick<Window, "Mark" | "Tile">;
  /** The row the keys are on, counted among them all. */
  at: number;
  /** What the list is of: over another one the light does not slide, it is there. */
  view: string;
  onLight: (key: string) => void;
  onPick: (item: Item, event: MouseEvent) => void;
};

/** The groups, and one light that goes through them all. */
export function PaletteList({ id, groups, window, at, view, onLight, onPick }: ListProps) {
  const { tops, height } = measure(groups);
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
        {tops[at] !== undefined && <i key={view} aria-hidden data-glide data-on style={{ transform: `translateY(${tops[at]}px)`, height: ROW, left: 4, right: 4 }} />}
        {groups.map(({ label, items }, group) => {
          const first = groups.slice(0, group).reduce((sum, before) => sum + before.items.length, 0);
          return (
            <div key={label ?? (group > 0 ? "last" : "found")} role="group" aria-label={label ?? (group > 0 ? "More" : "Found")}>
              {label && (
                <span aria-hidden style={{ height: LABEL }} className="flex items-end px-2.5 pb-1.5 text-small font-medium text-quiet">
                  {label}
                </span>
              )}
              {items.map((item, place) => (
                <PaletteRow key={item.key} window={window} {...row(item, first + place)} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
