import type { ComponentProps, ReactNode } from "react";

type RowProps = {
  /** What it is, small. Without it its name starts there. */
  lead?: ReactNode;
  name: string;
  /** What the row's end shows: its light. */
  end?: ReactNode;
  /** The one on screen. */
  current?: boolean;
  /** Said by the ink alone: one weight, so nothing moves when it is read. */
  unread?: boolean;
  quiet?: boolean;
} & Omit<ComponentProps<"button">, "name" | "children">;

/** A line of a list: what it is, its name, and one slot at its end that is always there. */
export function Row({ lead, name, end, current = false, unread = false, quiet = false, className, ...rest }: RowProps) {
  const ink = current || unread ? "text-t1" : quiet ? "text-t3" : "text-t2";
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      className={`group/item flex h-[30px] w-full items-center gap-2 rounded-r2 px-1.5 text-left transition-colors duration-120 hover:text-t1 ${ink} ${current ? "bg-on" : "hover:bg-hover"} ${className ?? ""}`}
      {...rest}
    >
      {lead && <span className="grid w-(--lead,1rem) flex-none grid-cols-[100%] place-items-center text-quiet group-aria-[current]/item:text-t1">{lead}</span>}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="grid h-[18px] min-w-4 flex-none items-center justify-items-end">{end}</span>
    </button>
  );
}
