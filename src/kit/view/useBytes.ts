import { useEffect, useEffectEvent, useState } from "react";
import type { FileSource } from "../../lib/fileViews";

/** What a viewer is given. `onFail`: nothing can be shown of it. */
export type ViewProps = { name: string; source: FileSource; onFail: (failure: unknown) => void };

/**
 * What a viewer makes of a file, once its bytes are here. `make` hears when it is not wanted any more, and `end` ends what it made. The one before stays
 * until the next is made.
 */
export function useMade<T>(source: FileSource, onFail: (failure: unknown) => void, make: (bytes: Blob, signal: AbortSignal) => Promise<T>, end?: (made: T) => void): T | null {
  const [made, setMade] = useState<T | null>(null);
  const fail = useEffectEvent(onFail);
  const doMake = useEffectEvent(make);
  const doEnd = useEffectEvent((one: T) => end?.(one));
  useEffect(() => {
    const stop = new AbortController();
    source
      .bytes(stop.signal)
      .then((bytes) => doMake(bytes, stop.signal))
      .then(
        (one) => (stop.signal.aborted ? doEnd(one) : setMade(one)),
        (failure: unknown) => stop.signal.aborted || fail(failure),
      );
    return () => stop.abort();
  }, [source]);
  useEffect(() => (made === null ? undefined : () => doEnd(made)), [made]);
  return made;
}
