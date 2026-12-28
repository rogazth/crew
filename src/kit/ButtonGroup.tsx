import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Signal";

/** `raised`, off the surface it is on. `main`, filled: one a view. */
const LOOKS = {
  raised: "bg-card text-t1 shadow-lift [--parts:var(--line)] not-has-[button:enabled]:opacity-45",
  main: "bg-ink text-onink [--parts:color-mix(in_srgb,var(--onink)_28%,transparent)] not-has-[button:enabled]:bg-on not-has-[button:enabled]:text-t3 not-has-[button:enabled]:[--parts:var(--line)]",
};

/** Buttons that are one thing: a single box, with a hairline between its parts. It has the corners, so any number of them make it. */
export function ButtonGroup({ look = "raised", children }: { look?: keyof typeof LOOKS; children: ReactNode }) {
  return (
    <span data-look={look} className={`group/parts flex flex-none rounded-r2 transition-opacity duration-120 ${LOOKS[look]}`}>
      {children}
    </span>
  );
}

type GroupButtonProps = {
  icon?: IconName;
  /** What it does, for who cannot see it. While its words are not shown, its tip says it too. */
  label?: string;
  /** At work on what it was pressed for: it keeps its size and the focus, and takes no other press. */
  busy?: boolean;
  /** Its icon turns: what it does is being done. */
  turns?: boolean;
  /** Every word it may have, when they change: it is as wide as the longest. */
  words?: readonly string[];
  /** Where there is little room (`@container`) only its icon is left. With `phone`, on a phone. */
  folds?: boolean | "phone";
} & Omit<ComponentProps<"button">, "aria-label">;

/** One that is off among others that are not. Said by what is in it, never as `*:` of the button: that has no class to be found by, and each button that changed anywhere restyled the whole window. */
const OFF = "group-has-[button:enabled]/parts:group-disabled/part:opacity-45";

/** The words of one that folds, where there is no room for them. */
const FOLDED = { true: "hidden @min-[560px]:inline", phone: "in-data-phone:hidden" };

/** One of them. */
export function GroupButton({ icon, label, busy = false, turns = false, words = [], folds = false, className, onClick, children, ...rest }: GroupButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      aria-busy={busy || undefined}
      onClick={busy ? undefined : onClick}
      className={`group/part no-drag relative flex h-7 flex-none items-center justify-center border-(--parts) font-medium whitespace-nowrap transition-colors duration-120 not-first-of-type:border-l first-of-type:rounded-l-r2 last-of-type:rounded-r-r2 focus-visible:z-1 enabled:hover:bg-hover motion-reduce:enabled:active:bg-on aria-expanded:bg-hover group-data-[look=main]/parts:enabled:hover:bg-[color-mix(in_srgb,var(--onink)_14%,transparent)] group-data-[look=main]/parts:-outline-offset-3 group-data-[look=main]/parts:outline-[color-mix(in_srgb,var(--onink)_70%,transparent)] group-data-[look=main]/parts:focus-visible:outline-1 group-data-[look=main]/parts:aria-expanded:bg-[color-mix(in_srgb,var(--onink)_14%,transparent)] ${folds === "phone" ? "px-2.5 in-data-phone:w-11 in-data-phone:px-0" : folds ? "w-7 @min-[560px]:w-auto @min-[560px]:px-2.5" : children ? "px-2.5" : "w-7"} ${className ?? ""}`}
      {...rest}
    >
      <span className={`grid justify-items-center *:[grid-area:1/1] ${OFF} ${busy ? "invisible" : ""}`}>
        <span className="flex items-center gap-1.5">
          {icon && <Icon name={icon} size={14} className={`group-data-[look=raised]/parts:text-t3 transition-[scale] duration-120 ease-out motion-safe:group-[:enabled:active:not([aria-haspopup])]/part:scale-94 ${turns ? "animate-[spin_600ms_linear_infinite]" : ""}`} />}
          {folds ? <span className={FOLDED[`${folds}`]}>{children}</span> : children}
        </span>
        {words.map((word) => (
          <span key={word} aria-hidden className={`invisible ${icon ? "pl-5" : ""} ${folds ? FOLDED[`${folds}`] : ""}`}>
            {word}
          </span>
        ))}
      </span>
      {busy && (
        <span className={`absolute inset-0 grid place-items-center ${OFF}`}>
          <Spinner className="" />
        </span>
      )}
    </button>
  );
}
