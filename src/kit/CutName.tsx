/** From this long on, a file's name may have to be cut. */
const LONG = 20;
/** What of it stays, before its ending: often a year, or a number, which tells it from another. */
const KEPT = 5;

/** A file's name that gives way in its middle: how it ends tells two apart, and what kind of file it is. */
export function CutName({ name }: { name: string }) {
  if (name.length < LONG) return <span className="truncate">{name}</span>;
  const dot = name.lastIndexOf(".");
  const end = Math.max(0, (dot > 0 && name.length - dot < 10 ? dot : name.length) - KEPT);
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name.slice(0, end)}</span>
      <span className="flex-none whitespace-pre">{name.slice(end)}</span>
    </span>
  );
}
