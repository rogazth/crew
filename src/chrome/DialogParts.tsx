// A sheet's parts, shared by every dialog in an Overlay: its header (a mark, a
// title, one line under it, a close), a body that scrolls, cards of rows and
// its footer.
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "./kit";

/** `wrap` lets a long subtitle (a server's description) run to three lines instead of one. */
export function DialogHeader({
  mark,
  title,
  subtitle,
  wrap = false,
  onClose,
}: {
  mark: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  wrap?: boolean;
  onClose: () => void;
}) {
  return (
    // A title alone sits level with the mark; with a line under it, the two hang from its top.
    <div className={`flex gap-3.5 px-5 pt-5 pb-4 ${subtitle ? "items-start" : "items-center"}`}>
      {mark}
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="truncate text-[16px] leading-6 font-semibold">{title}</h2>
        {subtitle && <p className={`text-[13px] text-text-muted ${wrap ? "line-clamp-3" : "truncate"}`}>{subtitle}</p>}
      </div>
      <IconButton icon={XIcon} label="Close" className={`-mr-1 size-7 ${subtitle ? "-mt-1" : ""}`} onClick={onClose} />
    </div>
  );
}

/** What sits between the header and the footer when it can outgrow the sheet: it scrolls, they stay. */
export function DialogBody({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>;
}

/** A labelled card of rows, the body's one building block. */
export function DialogGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 px-4 pb-5">
      {title && <p className="px-1 text-[13px] text-text-muted">{title}</p>}
      <div className="rounded-xl bg-card px-3">{children}</div>
    </div>
  );
}

/** One row in a group: what it is on the left, its control on the right. */
export function DialogRow({ icon, title, subtitle, children }: { icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 border-t border-hairline py-2 first:border-t-0">
      {icon}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{title}</span>
        {subtitle && <span className="text-[12px] text-text-muted">{subtitle}</span>}
      </div>
      {children}
    </div>
  );
}

export function DialogFooter({ start, children }: { start?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-t border-hairline px-4">
      {start}
      <span className="flex-1" />
      {children}
    </div>
  );
}
