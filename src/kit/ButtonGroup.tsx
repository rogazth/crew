import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Signal";

/** `raised`, off the surface it is on. `main`, filled: one a view. */
const LOOKS = {
  raised: "bg-card text-t1 shadow-lift [--parts:var(--line)]",
  main: "bg-ink text-onink [--parts:color-mix(in_srgb,var(--onink)_28%,transparent)]",
};

/** Buttons that are one thing: a single box, with a hairline between its parts. It has the corners, so any number of them make it. */
export function ButtonGroup({ look = "raised", children }: { look?: keyof typeof LOOKS; children: ReactNode }) {
  return (
    <span data-look={look} className={`group/parts flex flex-none rounded-r2 transition-opacity duration-120 not-has-[button:enabled]:opacity-45 ${LOOKS[look]}`}>
      {children}
    </span>
  );
}

type GroupButtonProps = {
  icon?: IconName;
  /** What it does, for who cannot see it. With no words, the pointer says it too. */
  label?: string;
  /** At work on what it was pressed for: it keeps its size and the focus, and takes no other press. */
  busy?: boolean;
  /** Its icon turns: what it does is being done. */
  turns?: boolean;
  /** Every word it may have, when they change: it is as wide as the longest. */
  words?: readonly string[];
  /** Where there is little room (`@container`) only its icon is left. */
  folds?: boolean;
} & Omit<ComponentProps<"button">, "aria-label">;

/** One of them. */
export function GroupButton({ icon, label, busy = false, turns = false, words = [], folds = false, className, onClick, children, ...rest }: GroupButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={children ? undefined : label}
      aria-busy={busy || undefined}
      onClick={busy ? undefined : onClick}
      className={`no-drag relative flex h-7 flex-none items-center justify-center border-(--parts) font-medium whitespace-nowrap transition-colors duration-120 not-first-of-type:border-l first-of-type:rounded-l-r2 last-of-type:rounded-r-r2 focus-visible:z-1 enabled:hover:bg-hover aria-expanded:bg-hover group-data-[look=main]/parts:enabled:hover:bg-[color-mix(in_srgb,var(--onink)_14%,transparent)] group-data-[look=main]/parts:-outline-offset-3 group-data-[look=main]/parts:outline-[color-mix(in_srgb,var(--onink)_70%,transparent)] group-data-[look=main]/parts:focus-visible:outline-1 group-data-[look=main]/parts:aria-expanded:bg-[color-mix(in_srgb,var(--onink)_14%,transparent)] group-has-[button:enabled]/parts:disabled:*:opacity-45 ${folds ? "w-7 @min-[560px]:w-auto @min-[560px]:px-2.5" : children ? "px-2.5" : "w-7"} ${className ?? ""}`}
      {...rest}
    >
      <span className={`grid justify-items-center *:[grid-area:1/1] ${busy ? "invisible" : ""}`}>
        <span className="flex items-center gap-1.5">
          {icon && <Icon name={icon} size={14} className={`group-data-[look=raised]/parts:text-t3 ${turns ? "animate-[spin_600ms_linear_infinite]" : ""}`} />}
          {folds ? <span className="hidden @min-[560px]:inline">{children}</span> : children}
        </span>
        {words.map((word) => (
          <span key={word} aria-hidden className={`invisible ${icon ? "pl-5" : ""} ${folds ? "hidden @min-[560px]:inline" : ""}`}>
            {word}
          </span>
        ))}
      </span>
      {busy && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner className="" />
        </span>
      )}
    </button>
  );
}
