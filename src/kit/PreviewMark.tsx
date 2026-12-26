/** Beside what is made up, to see how it will be. `why`: said by the pointer over it. */
export function PreviewMark({ why }: { why: string }) {
  return (
    <span title={why} className="rounded-r1 px-1.5 py-px text-mini text-t3 shadow-[inset_0_0_0_1px_var(--line)]">
      Preview
    </span>
  );
}
