import type { ReactNode } from "react";
import { shortenPath } from "../lib/workspaces";

/**
 * A folder's path on one line. When it doesn't fit, it gives way from the
 * start, so it reads "…/workspaces/online-store-2": the folder's own name,
 * the part people tell apart, always shows. The parents are muted.
 */
export function FolderPath({ path, className = "", mono = true }: { path: string; className?: string; mono?: boolean }) {
  const short = shortenPath(path);
  const cut = short.lastIndexOf("/", short.length - 2) + 1;
  return (
    <TailFirst className={`${mono ? "font-mono" : ""} text-[12px] ${className}`} title={path}>
      <span className="text-text-muted">{short.slice(0, cut)}</span>
      {short.slice(cut)}
    </TailFirst>
  );
}

/**
 * One line that, when it doesn't fit, is cut at its start with an ellipsis
 * instead of at its end. Right to left outside so the ellipsis goes first;
 * left to right inside so the text itself reads as written.
 */
export function TailFirst({ children, className = "", title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span dir="rtl" className={`block min-w-0 truncate text-left ${className}`} title={title}>
      <bdi dir="ltr">{children}</bdi>
    </span>
  );
}
