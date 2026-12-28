import type { ReactNode } from "react";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

/** Apps, two to a line, or one where there is little room, straight on the sheet. `wide`: always one, for what has much to say at its end. */
export function AppRows({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div role="list" aria-label={label} className={`grid grid-cols-[minmax(0,1fr)] gap-x-8 ${wide ? "" : "@min-[680px]:grid-cols-[repeat(2,minmax(0,1fr))]"}`}>
      {children}
    </div>
  );
}

type AppRowProps = {
  logo: ReactNode;
  name: string;
  /** One line of what there is to know of it: a fact. */
  line: ReactNode;
  /** The line says what went wrong. */
  bad?: boolean;
  off?: boolean;
  /** It was just come back from: the keys go on from it, unless they went somewhere else. */
  from?: boolean;
  /** What it opens, if it has a page. */
  onOpen?: (() => void) | undefined;
  /** What it is whole, by the pointer. */
  title?: string | undefined;
  /** The one thing done from the row, at its end. */
  children?: ReactNode;
};

/** One of them. All of it opens it, but its control. */
export function AppRow({ logo, name, line, bad = false, off = false, from = false, onOpen, title, children }: AppRowProps) {
  const open = useLanding<HTMLButtonElement>(from);
  return (
    <div role="listitem" title={title} className="relative flex h-[58px] min-w-0 items-center gap-3">
      {onOpen && (
        <button
          ref={open}
          type="button"
          aria-label={name}
          onPointerEnter={({ currentTarget }) => sayCut(currentTarget.parentElement!.querySelector("[data-line]")!, currentTarget)}
          className="absolute inset-x-[-8px] inset-y-0.5 rounded-r3 transition-colors duration-120 hover:bg-hover"
          onClick={onOpen}
        />
      )}
      {/* Over what opens it, and letting it through but for the control. */}
      <span className={`pointer-events-none relative flex-none ${off ? "opacity-60" : ""}`}>{logo}</span>
      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        <span className={`truncate font-medium ${off ? "text-t3" : "text-t1"}`}>{name}</span>
        <span data-line className={`truncate text-label ${bad ? "text-bad" : "text-t3"}`}>
          {line}
        </span>
      </span>
      <span className="pointer-events-none relative flex flex-none items-center gap-1 [&_button]:pointer-events-auto">{children}</span>
    </div>
  );
}

/** An app's logo, or a thing's icon, on its own small tile, as large as its name and its line together. What a logo needs under it, the whole tile is. */
export function AppTile({ size = 32, children }: { size?: number; children: ReactNode }) {
  return (
    <span style={{ width: size, height: size }} className="grid flex-none place-items-center rounded-r2 bg-card text-t1 shadow-lift dark:has-data-[ground=light]:bg-[#fff] not-dark:has-data-[ground=dark]:bg-[#1c1c1d]">
      {children}
    </span>
  );
}

/** A group of them, or of anything a page has under a few words. */
export function AppGroup({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex flex-none flex-col gap-1.5 not-first:mt-8">
      <h2 className="leading-5 font-medium text-t1">{name}</h2>
      {children}
    </section>
  );
}
