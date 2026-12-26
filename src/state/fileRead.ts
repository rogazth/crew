import { useEffect, useState } from "react";
import { filesHost } from "../lib/host";
import { kindOf } from "../lib/library";
import { drawingOf, isSample } from "../lib/librarySamples";
import type { LibraryFile } from "../lib/protocol";
import { useWords, WHOLE } from "./fileWords";
import { isHere } from "./machines";

/** What is read of a file of a library on a machine to show it whole. */
export function useWhole(env: string, file: Pick<LibraryFile, "name" | "path" | "size" | "sentAt"> | undefined) {
  const sample = file !== undefined && isSample(file);
  const kind = file && kindOf(file.name);
  const read = useWords({ env, path: file?.path ?? "", at: file?.sentAt ?? 0 }, WHOLE, file !== undefined && kind !== "other" && !sample);
  if (sample) return kind === "picture" ? { words: null, picture: drawingOf(file) } : { words: file.words };
  return { words: read, cut: (file?.size ?? 0) > WHOLE };
}

/** Opens a file with another app of this computer; null for one that is not on it. */
export function useOpenOut(env: string, path: string): (() => Promise<string>) | null {
  const [here, setHere] = useState(false);
  useEffect(() => {
    let left = false;
    if (filesHost()) void isHere(env).then((is) => left || setHere(is));
    return () => void (left = true);
  }, [env]);
  return here ? () => filesHost()!.openExternal(path) : null;
}
