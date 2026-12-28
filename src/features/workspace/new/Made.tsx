import { Tile } from "../../../kit/Tile";
import { initials } from "../../../kit/initials";
import { nameOf, pictureOf, useDraft } from "./draft";

/** It is made: seen for a moment, on the way into it. */
export function Made() {
  const name = useDraft(nameOf).trim();
  const picture = useDraft(pictureOf);
  return (
    <div role="status" className="flex flex-col items-center gap-4 px-5 pt-9 pb-11">
      <span className="relative transition-[scale] duration-320 ease-out starting:scale-115">
        <Tile raised fill size={84} image={picture}>
          {initials(name)}
        </Tile>
        <span className="absolute -right-2 -bottom-2 grid size-7 place-items-center rounded-full bg-ink text-onink shadow-[0_0_0_3px_var(--sheet)] transition-[scale,opacity] delay-160 duration-240 ease-out starting:scale-50 starting:opacity-0">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-4">
            <path d="M3.5 8.4 6.6 11.5 12.5 5" pathLength={1} strokeDasharray="1 2" className="transition-[stroke-dashoffset] delay-260 duration-260 ease-out starting:[stroke-dashoffset:1]" />
          </svg>
        </span>
      </span>
      <span className="max-w-full truncate text-name font-strong text-t1">
        {name}
        <span className="sr-only"> is ready</span>
      </span>
    </div>
  );
}
