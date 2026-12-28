import { useSyncExternalStore } from "react";

type Icons = typeof import("./fileIconSet");
let set: Icons | null = null;
let asked: Promise<void> | null = null;
const heard = new Set<() => void>();

const get = () =>
  (asked ??= import("./fileIconSet").then(
    (module) => {
      set = module;
      for (const hear of heard) hear();
    },
    // Away from what serves it: the next one drawn asks again.
    () => void (asked = null),
  ));

function hear(change: () => void) {
  heard.add(change);
  if (!set) void get();
  return () => heard.delete(change);
}

/** What a file is, by its name, in the colour of its kind: the same wherever one is named. Its room is there before it is. */
export function FileIcon({ name, folder = false, size = 16, className }: { name: string; folder?: boolean; size?: number; className?: string }) {
  const icons = useSyncExternalStore(hear, () => set);
  return (
    <svg aria-hidden width={size} height={size} data-file-icon className={`flex-none ${className ?? ""}`}>
      {icons && <use href={icons.drawingOf(name, folder)} />}
    </svg>
  );
}
