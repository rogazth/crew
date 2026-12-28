import type { ComponentProps } from "react";
import { Thing } from "../../kit/Thing";
import { TILE } from "./geometry";
import type { Item } from "./item";

type TileProps = { item: Item; lit: boolean } & Omit<ComponentProps<"div">, "children">;

/** One of what can be made: its picture over its short name, always as high as TILE (geometry.ts). It is told by its whole name. */
export function PaletteTile({ item: { lead, name, short = name }, lit, ...rest }: TileProps) {
  return (
    <div role="option" aria-selected={lit} aria-label={name} title={name} style={{ height: TILE }} className="relative flex scroll-mt-10 flex-col items-center justify-center gap-2 text-label font-medium text-t1" {...rest}>
      {"thing" in lead && <Thing name={lead.thing} size={30} />}
      <span className="max-w-full truncate in-data-phone:text-[13px]">{short}</span>
    </div>
  );
}
