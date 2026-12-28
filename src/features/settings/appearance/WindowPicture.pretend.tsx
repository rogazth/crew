import type { CSSProperties } from "react";
import type { ColorMode } from "../../../lib/colorMode";
import { lookTokens } from "../../../lib/lookTokens";

/** The half of the system's that is dark. */
const HALF = "polygon(56% 0, 100% 0, 100% 100%, 44% 100%)";

/** The window with a chat open, small, in its own colours of that theme. What follows the system is half of each. */
export function WindowPicture({ mode }: { mode: ColorMode }) {
  return (
    <span aria-hidden className="relative block h-36 @min-[720px]:h-41">
      {mode !== "dark" && <Drawn dark={false} />}
      {mode !== "light" && <Drawn dark clip={mode === "system" ? HALF : undefined} />}
    </span>
  );
}

function Drawn({ dark, clip }: { dark: boolean; clip?: string | undefined }) {
  return (
    <span style={{ ...lookTokens(dark), colorScheme: dark ? "dark" : "light", clipPath: clip } as CSSProperties} className="absolute inset-0 flex gap-2 bg-ground p-1.5 pl-2.5">
      <span className="flex w-[27%] flex-none flex-col gap-2 pt-1.5">
        <span className="mb-1.5 flex items-center gap-1.5">
          <i className="size-3 flex-none rounded-[4px] bg-ink" />
          <Line wide="55%" strong />
        </span>
        {["72%", "54%", "80%", "46%"].map((wide, at) => (
          <span key={wide} className={`-mx-1 flex h-3.5 items-center gap-1.5 rounded-[4px] px-1 ${at === 1 ? "bg-on" : ""}`}>
            <i className="size-1.5 flex-none rounded-full bg-faint" />
            <Line wide={wide} strong={at === 1} />
          </span>
        ))}
      </span>
      <span className="flex min-w-0 flex-1 flex-col rounded-r2 bg-sheet px-[9%] pt-4 pb-2.5 shadow-[0_0_0_1px_var(--line)]">
        <span className="flex w-[52%] flex-col self-end rounded-[6px] bg-box p-1.5">
          <Line wide="100%" strong />
        </span>
        <span className="mt-3 flex flex-col gap-1.5">
          <Line wide="92%" />
          <Line wide="78%" />
          <Line wide="46%" />
        </span>
        <span className="mt-auto flex h-7 items-end justify-end rounded-[7px] bg-card p-1 shadow-[0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0/0.05)]">
          <i className="size-3 rounded-full bg-ink" />
        </span>
      </span>
    </span>
  );
}

/** Words, from afar. */
const Line = ({ wide, strong = false }: { wide: string; strong?: boolean }) => <i style={{ width: wide }} className={`h-1 rounded-full ${strong ? "bg-quiet" : "bg-faint"}`} />;
