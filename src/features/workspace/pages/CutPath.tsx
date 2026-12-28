/** A path. A long one is cut in the middle: where it starts and what it ends in both stay. */
export function CutPath({ of }: { of: string }) {
  const at = of.lastIndexOf("/");
  return (
    <span className="flex min-w-0">
      <span className="truncate">{of.slice(0, at)}</span>
      <span className="max-w-[70%] flex-none truncate">{of.slice(at)}</span>
    </span>
  );
}
