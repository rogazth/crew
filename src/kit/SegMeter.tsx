const PIECES = 30;

/** An amount as a row of pieces in the colour of the text it stands in, for the one that is read from afar. With any there is a piece, and with any missing one is empty. */
export function SegMeter({ label, filled, mark, className }: { label: string; filled: number; /** A point of it where something happens, from 0 to 1. */ mark?: number | undefined; className?: string }) {
  const lit = filled <= 0 ? 0 : filled >= 1 ? PIECES : Math.min(PIECES - 1, Math.max(1, Math.round(filled * PIECES)));
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(filled * 100)} className={`relative flex h-[18px] gap-0.5 ${className ?? ""}`}>
      {Array.from({ length: PIECES }, (_, at) => (
        <i key={at} className={`min-w-0 flex-1 rounded-[2px] ${at < lit ? "bg-current" : "bg-on"}`} />
      ))}
      {mark !== undefined && <i aria-hidden className="absolute -inset-y-[3px] w-0.5 -translate-x-1/2 rounded-full bg-t2 shadow-[0_0_0_1.5px_var(--card)]" style={{ left: `${mark * 100}%` }} />}
    </span>
  );
}
