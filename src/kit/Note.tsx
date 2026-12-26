import type { ReactNode } from "react";

/** What a page says in the place of a list, or after one: a few words on the sheet, where the list would start. */
export function Note({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 leading-5 text-t2">
      {children}
    </div>
  );
}
