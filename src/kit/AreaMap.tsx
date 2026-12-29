import { useState, type KeyboardEvent } from "react";
import { areasOf, atLeast, type Area } from "../lib/areas";
import { byMouse } from "../lib/media";
import { useWidth } from "./view/useWidth";

/** The air between what is of one kind, and between a kind and the next. */
const AIR = 2;
const APART = 6;
/** The least that is seen, and touched, of a side. */
const THIN = 24;

/** A part of a map: `value` is how much of it there is, `said` the same in words, and `share` its part of the whole. */
export type Part = { key: string; name: string; value: number; said: string; share: string; label: string };
/** Those of one kind, in its colour. */
export type Kind = { key: string; ink: string; parts: readonly Part[] };

type AreaMapProps = {
  label: string;
  kinds: readonly Kind[];
  height: number;
  /** The one that is read. */
  lit: string | null;
  /** Null when nothing is. The element is what stands for it. */
  onLit: (key: string | null, of: Element | null) => void;
  /** On a phone, where there is no pointer to rest on one. */
  onTap: (key: string, of: Element) => void;
};

const inset = ({ x, y, width, height }: Area, room: Area, air: number): Area => {
  // Only between them: the outer ones end where the map does.
  const left = x > room.x + 0.5 ? air / 2 : 0;
  const top = y > room.y + 0.5 ? air / 2 : 0;
  const right = x + width < room.x + room.width - 0.5 ? air / 2 : 0;
  const bottom = y + height < room.y + room.height - 0.5 ? air / 2 : 0;
  return { x: x + left, y: y + top, width: Math.max(0, width - left - right), height: Math.max(0, height - top - bottom) };
};

/** A whole cut in areas, each as large as its part, but never too thin to touch: those of a kind are together and in its colour, the deeper the more there is. One with no room for its words has them in
 *  its label, and in what the page shows of the one that is lit. The arrows go from one to the next. */
export function AreaMap({ label, kinds, height, lit, onLit, onTap }: AreaMapProps) {
  const [ref, width] = useWidth();
  // The one that Tab comes to.
  const [last, setLast] = useState<string | null>(null);
  const room = { x: 0, y: 0, width, height };
  // From the most to the least, as they are laid.
  const sorted = kinds.map((kind) => ({ ...kind, whole: kind.parts.reduce((sum, { value }) => sum + value, 0) })).sort((a, b) => b.whole - a.whole);
  const cut = (values: readonly number[], room: Area) => areasOf(atLeast(values, THIN / Math.max(1, room.width, room.height)), room);
  const tiles = cut(sorted.map(({ whole }) => whole), room).flatMap((area, at) => {
    const { ink, parts } = sorted[at]!;
    const own = inset(area, room, APART);
    const most = parts[0]?.value ?? 1;
    return cut(parts.map(({ value }) => value), own).map((one, on) => ({ ...parts[on]!, ink, depth: parts[on]!.value / most, area: inset(one, own, AIR) }));
  });
  const entry = tiles.some(({ key }) => key === last) ? last : tiles[0]?.key;
  const press = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-part]")];
    const next = step && all[all.indexOf(document.activeElement as HTMLElement) + step];
    if (!step) return;
    event.preventDefault();
    if (next) next.focus();
  };
  return (
    <div ref={ref} role="group" aria-label={label} className="relative" style={{ height }} onKeyDown={press} onPointerLeave={() => onLit(null, null)}>
      {width > 0 &&
        tiles.map(({ key, name, said, share, label, ink, depth, area }) => (
          <button
            key={key}
            type="button"
            data-part=""
            aria-label={label}
            tabIndex={key === entry ? 0 : -1}
            onPointerEnter={(event) => byMouse(event) && onLit(key, event.currentTarget)}
            onFocus={({ currentTarget }) => {
              setLast(key);
              if (currentTarget.matches(":focus-visible")) onLit(key, currentTarget);
            }}
            onBlur={() => onLit(null, null)}
            onClick={({ currentTarget }) => onTap(key, currentTarget)}
            className="absolute flex cursor-default flex-col items-start overflow-hidden rounded-r2 text-left transition-[left,top,width,height,opacity] duration-220 ease-out outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--t3)]"
            style={{
              left: area.x,
              top: area.y,
              width: area.width,
              height: area.height,
              background: `color-mix(in srgb, ${ink} ${Math.round(16 + 26 * depth + (key === lit ? 14 : 0))}%, var(--card))`,
              opacity: lit !== null && key !== lit ? 0.55 : 1,
            }}
          >
            {area.width >= 64 && area.height >= 26 && (
              <span className="flex w-full min-w-0 flex-col px-2 pt-1.5">
                <span className="truncate text-label font-medium text-t1">{name}</span>
                {area.height >= 44 && <span className="truncate text-label text-t2 tabular-nums">{area.width >= 104 ? `${said} · ${share}` : said}</span>}
              </span>
            )}
          </button>
        ))}
    </div>
  );
}
