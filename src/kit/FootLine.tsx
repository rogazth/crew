import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Signal";

type FootLineProps = {
  icon?: IconName;
  /** It went wrong, and is read whole. */
  bad?: boolean;
  /** Something is waited for. */
  busy?: boolean;
  text: string;
  onEscape?: () => void;
  children?: ReactNode;
};

/** A line over the foot of a page that is `relative`: what has to be said about it now, and what can be done. */
export function FootLine({ icon = "alert", bad = false, busy = false, text, onEscape, children }: FootLineProps) {
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex justify-center">
      <div
        role={bad ? "alert" : "status"}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !onEscape) return;
          event.preventDefault();
          event.stopPropagation();
          onEscape();
        }}
        className="pointer-events-auto flex min-h-10 max-w-full flex-wrap items-center gap-2 rounded-r3 bg-pop py-1.5 pr-1.5 pl-3 text-t1 shadow-float transition-opacity duration-150 ease-out starting:opacity-0"
      >
        {busy ? <Spinner /> : <Icon name={icon} size={15} className={bad ? "text-bad" : "text-t3"} />}
        <span title={bad ? undefined : text} className={`min-w-0 pr-1.5 ${bad ? "leading-5 text-pretty wrap-anywhere" : "truncate"}`}>
          {text}
        </span>
        {/* Where there is little room, under what is said. */}
        {children && <span className="ml-auto flex flex-none items-center gap-2">{children}</span>}
      </div>
    </div>
  );
}
