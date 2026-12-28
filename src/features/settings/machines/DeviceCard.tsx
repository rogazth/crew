import type { ReactNode } from "react";
import { sayCut } from "../../../kit/sayCut";
import { Tag } from "../../../kit/Tag";
import { useLanding } from "../../../kit/useLanding";
import { goInSettings } from "../../../state/settings";

type DeviceCardProps = {
  /** Null: it has no page. */
  id: string | null;
  name: string;
  tile: ReactNode;
  tag?: string | undefined;
  line: string;
  bad?: boolean;
  /** One that is off lies flat. */
  off: boolean;
  title?: string | undefined;
  /** It was just come back from. */
  from?: boolean;
  /** At its end: what is done from here, or where it leads. */
  end?: ReactNode;
  /** What it does, between its name and its end where there is room. */
  glance?: ReactNode;
  children?: ReactNode;
  /** At its foot: what it is for the rest of them. */
  foot?: ReactNode;
};

/** One of the person's devices, in their list. All of it opens its page, but its control. */
export function DeviceCard({ id, name, tile, tag, line, bad = false, off, title, from = false, end, glance, children, foot }: DeviceCardProps) {
  const open = useLanding<HTMLButtonElement>(from);
  return (
    <div role="listitem" title={title} className={`relative flex min-w-0 flex-col gap-3.5 rounded-r3 p-3.5 ${off ? "bg-frame shadow-[0_0_0_0.5px_var(--edge)]" : "bg-card shadow-lift"}`}>
      {id !== null && (
        <button
          ref={open}
          type="button"
          aria-label={name}
          onPointerEnter={({ currentTarget }) => sayCut(currentTarget.parentElement!.querySelector("[data-line]")!, currentTarget)}
          className="absolute inset-0 rounded-r3 transition-colors duration-120 hover:bg-hover"
          onClick={() => goInSettings(id)}
        />
      )}
      {/* Over what opens it, and letting it through but for the control. In the dark, what stands on a card is lit one step more. */}
      <div className="pointer-events-none relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-3 [--card:var(--raised)] [&_button]:pointer-events-auto">
        {tile}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className={`truncate font-medium ${off ? "text-t2" : "text-t1"}`}>{name}</span>
            {tag && <Tag>{tag}</Tag>}
          </span>
          <span data-line className={`truncate text-label ${bad ? "text-bad" : "text-t3"}`}>
            {line}
          </span>
        </span>
        {glance && <span className="order-last basis-full empty:hidden @min-[620px]:order-none @min-[620px]:basis-auto">{glance}</span>}
        {end}
      </div>
      {children && <div className="pointer-events-none relative">{children}</div>}
      {foot && <div className="pointer-events-none relative empty:hidden">{foot}</div>}
    </div>
  );
}
