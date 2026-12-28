import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** A list on the sheet: one white card with its hairline, and nothing at all while the list is empty. What is in it has no edge of its own, but for a button. A form needs none: it
 *  goes straight on the sheet (Form.tsx). So do its rows in a dialog, in line with all else there: only what lights one goes past its sides. */
export function Card({ className, ...rest }: ComponentProps<"div">) {
  return <div className={`rounded-r3 bg-card p-1 text-t1 shadow-lift empty:hidden in-data-flat:-mx-2 in-data-flat:bg-transparent in-data-flat:p-0 in-data-flat:shadow-none ${className ?? ""}`} {...rest} />;
}

type CardRowProps = {
  /** Before all of it, where several can be chosen: its box. */
  mark?: ReactNode;
  /** What leads it, on a small soft square: an icon, or a logo. */
  lead?: IconName | { logo: ReactNode };
  name: string;
  /** Beside the name, quieter: whose it is. */
  beside?: string | null | undefined;
  /** Something that is its own, under its name: a fact, never an explanation. */
  fact?: ReactNode;
  /** The fact is what went wrong. */
  bad?: boolean;
  /** It can't be changed now. */
  off?: boolean;
  /** All of it can be pressed, so it lights under the pointer. */
  press?: boolean;
  /** Lit by the list it is in, which has the keys. */
  lit?: boolean;
  /** On a phone what it is changed with goes under the name when both do not fit in a line. */
  wraps?: boolean;
  /** What it is changed with, at its end. */
  children?: ReactNode;
};

/** A row of a card. The line over it starts where the names do, and goes while it or the row before is lit (`lit:` is in styles/index.css). */
export function CardRow({ mark, lead, name, beside, fact, bad = false, off = false, press = false, lit = false, wraps = false, className, children, ...rest }: CardRowProps & Omit<ComponentProps<"div">, keyof CardRowProps>) {
  return (
    <div
      data-press={press || undefined}
      data-lit={lit || undefined}
      className={`group/row relative flex min-h-11 gap-2.5 rounded-r2 px-2 outline-none lit:z-1 lit:bg-lit focus-visible:shadow-[inset_0_0_0_1px_var(--t3)] ${className ?? ""}`}
      {...rest}
    >
      {mark}
      {lead && (
        <span className={`grid size-7 flex-none place-items-center self-center rounded-r2 bg-box text-t2 ${off ? "opacity-60" : ""}`}>
          {typeof lead === "string" ? <Icon name={lead} size={15} /> : lead.logo}
        </span>
      )}
      {/* In the dark, what stands on a card is lit one step more than the card. */}
      <span className={`flex min-w-0 flex-1 items-center gap-3 py-1.5 shadow-[0_-1px_var(--line)] [--card:var(--raised)] in-data-flat:[--card:inherit] group-first/row:shadow-none group-lit/row:shadow-none ${wraps ? "in-data-phone:flex-wrap in-data-phone:gap-y-1.5" : ""}`}>
        <span className={`flex min-w-0 flex-1 flex-col ${wraps ? "in-data-phone:basis-40" : ""}`}>
          <span className={`leading-5 text-pretty wrap-anywhere ${lead ? "font-medium" : ""} ${off ? "text-t3" : ""}`}>
            {name}
            {beside && <span className="ml-0.5 font-normal text-t3"> {beside}</span>}
          </span>
          {fact && <span className={`truncate text-small ${bad ? "text-bad" : "text-t3"}`}>{fact}</span>}
        </span>
        {children}
      </span>
    </div>
  );
}
