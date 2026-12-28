import { useEffect, useState, useSyncExternalStore } from "react";
import { isInFront, onFront } from "../../../state/front";

const BACK_MS = 3000;

/** What a button opened to be done elsewhere: it is busy until that is done, or until the person has been back here for a while without it, to open it
 *  again. `of` is what it is for: once that is another, nothing is awaited. `opens`: that one was opened by itself, and is awaited as if it had been
 *  pressed. */
export function useElsewhere(of: string, opens = false): [awaited: boolean, open: (go: () => void) => void] {
  const [opened, setOpened] = useState<string | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  // Once that is another, it is over: back to this one later, it is not awaited still.
  if (opened !== null && opened !== of) setOpened(null);
  if (left !== null && left !== of) setLeft(null);
  const front = useSyncExternalStore(onFront, isInFront);
  const awaited = opened === of || (opens && left !== of);
  useEffect(() => {
    if (!awaited || !front) return;
    const timer = setTimeout(() => {
      setOpened(null);
      setLeft(of);
    }, BACK_MS);
    return () => clearTimeout(timer);
  }, [awaited, front, of]);
  return [
    awaited,
    (go) => {
      setOpened(of);
      setLeft(null);
      go();
    },
  ];
}
