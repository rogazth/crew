import type { ReactNode } from "react";

/** A field that is a button, under its name, which the button says too. */
export function Labelled({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-2">
      <span aria-hidden className="leading-5 font-medium text-t1">
        {name}
      </span>
      {children}
    </div>
  );
}
