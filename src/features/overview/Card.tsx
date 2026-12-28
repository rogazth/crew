import { useId, useState, type ReactNode } from "react";
import type { Kind } from "./compose";

type CardProps = {
  kind: Kind;
  title: string;
  /** How many there are, when they are more than show. */
  count?: number | undefined;
  picture: ReactNode;
  /** Of twelve columns. */
  span: number;
  /** Where there is room for two only: whether it takes both. */
  whole: boolean;
  /** It comes after the page opened. */
  late: boolean;
  /** At the end of its first line. */
  children: ReactNode;
  act?: { word: string; does: () => void } | undefined;
};

/** One of the cards: its name, and what there is. */
export function Card({ kind, title, count, picture, span, whole, late, act, children }: CardProps) {
  const id = useId();
  // Only as it comes.
  const [comes] = useState(late);
  return (
    <section aria-labelledby={id} data-card={kind} data-comes={comes || undefined} data-whole={whole || undefined} style={{ "--span": span } as React.CSSProperties} className="over-card">
      <header className="flex h-5 flex-none items-center gap-2.5 px-3.5">
        <span className="grid size-4 flex-none place-items-center">{picture}</span>
        <h2 id={id} className="min-w-0 flex-1 truncate font-medium text-t1">
          {title}
          {count !== undefined && <span className="ml-1.5 font-normal text-t3 tabular-nums">{count}</span>}
        </h2>
        {act && (
          <button type="button" data-stop onClick={act.does} className="relative -mr-1.5 h-6 flex-none rounded-r1 px-1.5 no-mouse:after:absolute no-mouse:after:-inset-x-2.5 no-mouse:after:-top-3.5 no-mouse:after:-bottom-1.5 text-small text-t3 transition-colors duration-120 hover:text-t1">
            {act.word}
          </button>
        )}
      </header>
      {children}
    </section>
  );
}

/** The rows of a card. More than fit scroll in it, so a card is as tall with thirty as with four. */
export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="list" aria-label={label} data-list data-fade className="over-rows">
      {children}
    </div>
  );
}

/** What stands for what is on its way. */
export const Shapes = ({ tiles }: { tiles: boolean }) =>
  tiles ? (
    <div aria-hidden className="over-files">
      {[60, 45, 70, 52].map((wide) => (
        <span key={wide} className="block w-32 max-w-full">
          <span className="block h-21 rounded-[10px] bg-box" />
          <span className="mt-2.5 mb-5 block h-2 rounded-full bg-box" style={{ width: `${wide}%` }} />
        </span>
      ))}
    </div>
  ) : (
    <div aria-hidden className="flex flex-col gap-4 px-3.5 pt-2 pb-3">
      {[55, 70].map((wide) => (
        <span key={wide} className="flex items-center gap-2.5">
          <span className="size-4 rounded-r1 bg-box" />
          <span className="h-2 rounded-full bg-box" style={{ width: `${wide}%` }} />
        </span>
      ))}
    </div>
  );
