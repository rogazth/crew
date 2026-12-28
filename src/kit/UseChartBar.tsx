/** How much of something that has an end is taken, as a bar in the colour of the text it stands in. It is the same however much it is. */
export function UseChartBar({ label, share, className }: { /** Where nothing beside it says what it is of. */ label?: string; share: number; className?: string }) {
  return (
    <span
      {...(label ? { role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(share * 100) } : { "aria-hidden": true })}
      className={`relative block overflow-hidden rounded-full bg-on ${className ?? "h-2"}`}
    >
      <span className="absolute inset-y-0 left-0 w-full rounded-full bg-current transition-[translate] duration-200 ease-out" style={{ translate: `${(share - 1) * 100}%` }} />
    </span>
  );
}
