import type { ReactNode } from "react";

type Source = {
  name: string;
  /** About 48 high. */
  art: ReactNode;
  /** It is still, so it rises a little as it is lit. A folder opens by itself. */
  still?: boolean;
  go: () => void;
};

/** What a workspace can be given of the person's: each way by its own drawing. */
export function Sources({ ways, disabled = false }: { ways: readonly Source[]; disabled?: boolean }) {
  return (
    <div className="grid w-full grid-cols-2 gap-2.5">
      {ways.map(({ name, art, still = false, go }) => (
        <button
          key={name}
          type="button"
          disabled={disabled}
          onClick={go}
          className="group/art flex h-31 min-w-0 flex-col items-center justify-center gap-3 rounded-r3 bg-card px-3 text-t1 shadow-lift transition-[background-color,box-shadow] duration-120 enabled:hover:bg-lit enabled:active:bg-[color-mix(in_srgb,var(--card),var(--t1)_7%)] disabled:opacity-45"
        >
          <span className="grid h-12 place-items-center">
            <span className={still ? "transition-transform duration-200 ease-out group-hover/art:-translate-y-0.5 group-focus-visible/art:-translate-y-0.5" : ""}>{art}</span>
          </span>
          <span title={name} className="line-clamp-2 max-w-full text-center font-medium text-balance">
            {name}
          </span>
        </button>
      ))}
    </div>
  );
}
