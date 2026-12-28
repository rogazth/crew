import { extOf } from "../lib/library";
import { sheetFor, toneOf, type Bar } from "../lib/librarySheet";

const INK: Record<Bar["ink"], string> = {
  strong: "fill-[color-mix(in_srgb,var(--t1)_24%,transparent)]",
  soft: "fill-[color-mix(in_srgb,var(--t1)_12%,transparent)]",
  block: "fill-[color-mix(in_srgb,var(--t1)_7%,transparent)]",
};
const INKS = Object.keys(INK) as Bar["ink"][];

/** Those of one ink in one shape: a page of files has hundreds of them. */
const shapeOf = (bars: readonly Bar[]) =>
  bars
    .map(({ x, y, w, h, ink }) => {
      const r = ink === "block" ? 2 : Math.min(w, h) / 2;
      return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;
    })
    .join("");

/** The corner that is folded, and the paper around it. */
const FOLD = 9;
const paper = (height: number) => `M5.500.5H${51.5 - FOLD}L51.500 ${0.5 + FOLD}V${height - 5.5}a5 5 0 0 1-5 5h-41a5 5 0 0 1-5-5v-${height - 11}a5 5 0 0 1 5-5z`;
const MOVES = "transition-transform duration-420 ease-out";

type FileSheetProps = {
  name: string;
  /** Its first words: undefined while they come, and null when they can't be read. */
  words?: string | null | undefined;
  /** In a row, or beside a name: its colour is there, and its type is in its name. */
  small?: boolean;
};

/** A file as a sheet of paper, with its type in the colour of its kind. In a `group/file` that is hovered it rises a little. */
export function FileSheet({ name, words, small = false }: FileSheetProps) {
  const { height, bars, path } = sheetFor(name, words);
  const color = `var(--file-${toneOf(name)})`;
  const ext = extOf(name);
  return (
    <span aria-hidden className={`relative block flex-none ${small ? "w-[22px]" : "w-[54px]"}`}>
      <span
        className={`block rounded-r1 ${small ? "" : `shadow-[0_4px_8px_-2px_rgb(0_0_0/0.08),0_2px_3px_-2px_rgb(0_0_0/0.09)] ${MOVES} group-hover/file:-translate-y-0.5 group-focus-visible/file:-translate-y-0.5`}`}
      >
        <svg viewBox={`0 0 52 ${height}`} className="block w-full overflow-visible">
          <path d={paper(height)} className="fill-pop stroke-(--imgline)" vectorEffect="non-scaling-stroke" />
          <path d={`M${51.5 - FOLD}.5v${FOLD - 3}a3 3 0 0 0 3 3h${FOLD - 3}`} className="fill-frame stroke-(--imgline)" vectorEffect="non-scaling-stroke" />
          <g className="transition-opacity duration-160 starting:opacity-0" key={bars.length > 0 ? "read" : "blank"}>
            {INKS.map((ink) => {
              const of = bars.filter((one) => one.ink === ink);
              return of.length > 0 && <path key={ink} d={shapeOf(of)} className={INK[ink]} />;
            })}
            {path && <path d={path} className={INK.strong} />}
          </g>
          {small && <rect x="-5" y={height - 27} width="30" height="15" rx="4" fill={color} />}
        </svg>
      </span>
      {!small && ext && (
        <span
          style={{ background: color, boxShadow: `0 4px 8px -3px color-mix(in srgb, ${color} 45%, transparent)` }}
          className={`absolute bottom-[15px] -left-2 max-w-[60px] truncate rounded-[3px] px-1 py-[3px] text-[9px]/[9px] font-strong tracking-[0.02em] text-(--onfile) uppercase ${MOVES} group-hover/file:-translate-x-px group-hover/file:-translate-y-[3px] group-focus-visible/file:-translate-x-px group-focus-visible/file:-translate-y-[3px]`}
        >
          {ext}
        </span>
      )}
    </span>
  );
}
