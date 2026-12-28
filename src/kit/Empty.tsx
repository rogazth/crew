import type { ReactNode } from "react";

type EmptyProps = {
  /** What it is of: an icon, or a drawing. */
  lead: ReactNode;
  /** What is missing, in one line. */
  title: string;
  /**
   * Where it is in the middle of. `room`, all that is left for it. `page`, a Page with only its title over it: the middle of all that is seen, and not
   * of what is under the title. `part`, a part of a page with others after it: as high as it is.
   */
  of?: "room" | "page" | "part";
  /** The way on. */
  children?: ReactNode;
};

/** A place with nothing to show: what is missing, and what to do about it. Straight on the page, a little over its middle, where the eye has it. */
export function Empty({ lead, title, of = "room", children }: EmptyProps) {
  const said = (
    <div className="pointer-events-auto flex max-w-full min-w-0 flex-col items-center px-6 text-center text-t3">
      <span className="mb-4 grid min-h-10 place-items-center text-t3 [&>svg]:size-6">{lead}</span>
      <strong className="max-w-full font-medium text-pretty wrap-anywhere text-t1">{title}</strong>
      {children && <div className="mt-3.5 flex flex-col items-center gap-2">{children}</div>}
    </div>
  );
  if (of === "page") return <MidPage>{said}</MidPage>;
  if (of === "part") return <div className="flex flex-col items-center py-10">{said}</div>;
  return <div className="grid flex-1 grid-cols-[minmax(0,1fr)] place-items-center py-6 *:-translate-y-[2vh]">{said}</div>;
}

/** The middle of all that is seen of a Page with only its title over it. For what is empty, or the ways to begin that say it is. */
export function MidPage({ children }: { children: ReactNode }) {
  return (
    // The room it takes under the title keeps them apart in a window that is low.
    <div className="min-h-55 flex-1">
      <div className="pointer-events-none absolute inset-0 grid grid-cols-[minmax(0,1fr)] place-items-center *:-translate-y-[2vh]">{children}</div>
    </div>
  );
}
