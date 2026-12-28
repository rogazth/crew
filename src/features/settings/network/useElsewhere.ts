import { useEffect, useState, useSyncExternalStore } from "react";
import { isInFront, onFront } from "../../../state/front";

const BACK_MS = 3000;

/** What a button opened to be done elsewhere: it is busy until that is done, or until the person has been back here for a while without it, to open it
 *  again. `of` is what it is for: once that is another, nothing is awaited. */
export function useElsewhere(of: string): [awaited: boolean, open: (go: () => void) => void] {
  const [opened, setOpened] = useState<string | null>(null);
  const front = useSyncExternalStore(onFront, isInFront);
  const awaited = opened === of;
  useEffect(() => {
    if (!awaited || !front) return;
    const timer = setTimeout(() => setOpened(null), BACK_MS);
    return () => clearTimeout(timer);
  }, [awaited, front]);
  return [
    awaited,
    (go) => {
      setOpened(of);
      go();
    },
  ];
}
