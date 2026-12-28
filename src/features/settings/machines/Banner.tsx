import type { ReactNode } from "react";
import { Drawing } from "../drawings/Drawing";

type BannerProps = {
  of: "phone" | "computer";
  title: string;
  /** What it is for, or how it is now. */
  line: string;
  /** The line is what went wrong. */
  bad?: boolean;
  /** Something is over it. */
  still: boolean;
  /** Its one button. */
  children: ReactNode;
};

/** Something of the person's that Devices brings in, with what it is about drawn at its start. It is as high whatever it says. */
export const Banner = ({ of, title, line, bad = false, still, children }: BannerProps) => (
  <section aria-label={title} className="relative flex min-h-34 flex-none items-center overflow-hidden rounded-r3 bg-card py-3 pr-4 pl-27 shadow-lift @min-[560px]:min-h-28 @min-[560px]:pr-5 @min-[560px]:pl-35">
    {/* It stands on its lower edge, which cuts it. */}
    <div aria-hidden className="absolute bottom-0 left-0 h-28 w-27 @min-[560px]:w-35">
      <div className={`absolute top-1.5 left-1/2 origin-top-left scale-[.72] ${of === "phone" ? "-ml-[118px] @min-[560px]:-ml-[112px]" : "-ml-[108px]"}`}>
        <Drawing of={of} still={still} />
      </div>
    </div>
    <div className="flex min-w-0 flex-1 flex-col items-start gap-3 [--card:var(--raised)] @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:gap-5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="font-medium text-pretty text-t1">{title}</h2>
        <p className={`text-label text-pretty wrap-anywhere ${bad ? "text-bad" : "text-t2"}`}>{line}</p>
      </div>
      {children}
    </div>
  </section>
);
