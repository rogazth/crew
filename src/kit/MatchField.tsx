import type { ComponentProps } from "react";
import type { Matching } from "../lib/matching";
import { SearchField } from "./Field";

/** How the words are matched in files, as every editor says it. */
const WAYS = [
  { id: "caseSensitive", label: "Match case", sign: "Aa" },
  { id: "wholeWord", label: "Whole word", sign: "ab" },
  { id: "regex", label: "Regular expression", sign: ".*" },
] as const satisfies readonly { id: keyof Matching; label: string; sign: string }[];

/** The field that finds something in what files say, with how it is matched at its end. Without `matching` it is only a field. */
export function MatchField({ matching, onMatching, ...rest }: { matching: Matching | null; onMatching: (to: Matching) => void } & ComponentProps<"input">) {
  return (
    <div className="relative flex flex-col">
      <SearchField className={matching ? "pr-[88px] in-data-phone:pr-34" : ""} {...rest} />
      {matching && (
        <div className="absolute inset-y-1 right-1 flex gap-0.5 in-data-phone:inset-y-0 in-data-phone:right-0 in-data-phone:gap-0">
          {WAYS.map(({ id, label, sign }) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              data-tip={label}
              aria-pressed={matching[id]}
              // The keys stay in the field.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onMatching({ ...matching, [id]: !matching[id] })}
              className="no-drag relative grid h-6 w-[26px] in-data-phone:h-full in-data-phone:w-11 in-data-phone:after:absolute in-data-phone:after:inset-x-0 in-data-phone:after:-inset-y-0.5 place-items-center rounded-r1 text-small font-medium text-t3 transition-colors duration-120 hover:bg-hover hover:text-t1 aria-pressed:bg-on aria-pressed:text-t1"
            >
              <span aria-hidden className={id === "wholeWord" ? "border-b border-current px-px leading-3.5" : id === "regex" ? "tracking-wide" : ""}>
                {sign}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
