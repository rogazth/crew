import { useWidth } from "./view/useWidth";

/** A cell and the air to the next, across and down. */
const PITCH = 11;
const AIR = 2;
const ROWS = 5;
const TALL = 9;

type CellFieldProps = {
  label: string;
  filled: number;
  /** A point of it where something happens, from 0 to 1. */
  mark?: number | undefined;
};

/** An amount as a field of cells in the colour of the text it stands in, for the one that is read from afar. It fills column by column, so it reads as a bar
 *  does. The cells are always as big, and there are as many as fit. With any there is a lit one, and with any missing one is empty. */
export function CellField({ label, filled, mark }: CellFieldProps) {
  const [ref, width] = useWidth();
  const columns = Math.max(1, Math.round((width + AIR) / PITCH));
  const cells = columns * ROWS;
  const lit = filled <= 0 ? 0 : filled >= 1 ? cells : Math.min(cells - 1, Math.max(1, Math.round(filled * cells)));
  // On whole pixels, so no cell is blurred, and the last ends where the field does.
  const edge = (column: number) => Math.round((column * (width + AIR)) / columns);
  const drawn = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, at) => {
      const column = Math.floor((from + at) / ROWS);
      return cell(edge(column), (ROWS - 1 - ((from + at) % ROWS)) * (TALL + AIR), edge(column + 1) - edge(column) - AIR);
    }).join("");
  const high = ROWS * (TALL + AIR) - AIR;
  return (
    <div ref={ref} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(filled * 100)} className="relative" style={{ height: high }}>
      {width > 0 && (
        <svg aria-hidden width={width} height={high} className="block">
          <path d={drawn(lit, cells)} className="fill-on" />
          <path d={drawn(0, lit)} fill="currentColor" />
        </svg>
      )}
      {/* Between two columns, so it cuts no cell. */}
      {mark !== undefined && width > 0 && <i aria-hidden className="absolute -inset-y-[3px] w-0.5 -translate-x-1/2 rounded-full bg-t2 shadow-[0_0_0_1.5px_var(--card)]" style={{ left: edge(Math.min(columns - 1, Math.max(1, Math.round(mark * columns)))) - AIR / 2 }} />}
    </div>
  );
}

/** A box with its corners a little round. */
const cell = (x: number, y: number, wide: number) => `M${x + 2} ${y}h${wide - 4}q2 0 2 2v${TALL - 4}q0 2 -2 2h${4 - wide}q-2 0 -2 -2v${4 - TALL}q0 -2 2 -2z`;
