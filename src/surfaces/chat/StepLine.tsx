/**
 * The one-line row every step of a transcript is drawn on: a slot for a 14px
 * icon, a gap, the sentence, then what came back. A call, a thought, a letter,
 * a later line about an agent: all sit on this, so they line up whichever
 * route draws them (the top level, a fold, an agent's thread).
 */
import { XIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The row's own layout. A row whose root must be something else (a collapsible's trigger) wears it itself. */
export const STEP_ROW = "group flex min-h-6 items-center gap-2 text-[13px] leading-[18px]";

/**
 * A failed step's cross, the only one: its red is the whole of how a failure
 * shows, the words stay grey. Lucide's X fills half its box where the other
 * icons fill most of theirs, so at their size it reads smaller and further from
 * the words: drawn at 16px with the stroke a 14px icon has, it sits closer to
 * their ink.
 */
export function FailedCross() {
  return <XIcon className="size-4 shrink-0 text-danger" strokeWidth={1.75} />;
}

/** The icon slot. `failed` puts the cross in the icon's place. */
export function StepNode({ failed = false, children }: { failed?: boolean; children?: ReactNode }) {
  return <span className="crew-node relative">{failed ? <FailedCross /> : children}</span>;
}

type Props = {
  icon?: LucideIcon;
  /** Something other than an icon in the slot. */
  glyph?: ReactNode;
  failed?: boolean;
  /** Makes the row a button. */
  open?: (() => void) | undefined;
  title?: string | undefined;
  /** The block it stands for: what a search hit is sent to. */
  id?: string | undefined;
  /** The letter it stands for: what a thread opened from elsewhere goes back to. */
  letter?: string | undefined;
  marked?: string | null;
  /** What came back, muted after the sentence. */
  suffix?: string | undefined;
  children: ReactNode;
};

export function StepLine({ icon: Glyph, glyph, failed = false, open, title, id, letter, marked = null, suffix, children }: Props) {
  const body = (
    <>
      <StepNode failed={failed}>{glyph ?? (Glyph ? <Glyph className="size-3.5" /> : null)}</StepNode>
      <span className={`flex min-w-0 items-center gap-1 transition-colors group-hover:text-text${suffix ? "" : " flex-1"}`} title={title}>
        {children}
      </span>
      {suffix ? <span className="min-w-0 flex-1 truncate text-[11px] text-placeholder">{suffix}</span> : null}
    </>
  );
  const row = `${STEP_ROW} w-full min-w-0 text-left text-text-muted${id && id === marked ? " crew-found" : ""}`;
  const mark = { ...(id ? { "data-block": id } : {}), ...(letter ? { "data-letter": letter } : {}) };
  return open ? (
    <button type="button" onClick={open} className={row} {...mark}>
      {body}
    </button>
  ) : (
    <div className={row} {...mark}>
      {body}
    </div>
  );
}
