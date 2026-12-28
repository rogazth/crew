/** Keys of the keyboard, one for each cap. */
export function Keys({ caps }: { caps: readonly string[] }) {
  return (
    <kbd className="flex flex-none items-center gap-0.5 font-[inherit]">
      {caps.map((cap) => (
        <kbd key={cap} className="grid h-5 min-w-5 place-items-center rounded-[5px] bg-box px-1.25 font-[inherit] text-small text-t2">
          {cap}
        </kbd>
      ))}
    </kbd>
  );
}
