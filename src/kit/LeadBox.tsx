import type { ReactNode } from "react";

/** What leads a row that can be picked, on a small soft square. */
export const LeadBox = ({ children }: { children: ReactNode }) => <span className="grid size-6.5 flex-none place-items-center self-center rounded-r2 bg-box text-t2">{children}</span>;
