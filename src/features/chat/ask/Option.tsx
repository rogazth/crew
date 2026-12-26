import type { ComponentProps, ReactNode } from "react";
import { seen } from "../../../lib/seen";

/** A row of what there is to choose: its mark, and beside it as many lines as it needs. */
export const OPTION = "flex w-full min-w-0 flex-none gap-2.5 rounded-r2 px-2 py-[7px] text-left transition-colors duration-120";
export const OptionMark = ({ children }: { children: ReactNode }) => <span className="grid h-5 flex-none place-items-center">{children}</span>;

type OptionProps = { mark: ReactNode; label: string; description?: string | undefined } & Omit<ComponentProps<"button">, "children">;

/** Something to choose, and what it means if that is said. */
export function Option({ mark, label, description, ...rest }: OptionProps) {
  return (
    <button type="button" className={`${OPTION} hover:bg-hover`} {...rest}>
      <OptionMark>{mark}</OptionMark>
      <span className="flex min-w-0 flex-col">
        <span className="leading-5 text-t1 wrap-anywhere">{seen(label)}</span>
        {description && <span className="text-label text-t3 wrap-anywhere">{seen(description)}</span>}
      </span>
    </button>
  );
}
