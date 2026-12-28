import { useEffect, useState } from "react";
import { filesHost } from "../lib/host";
import { kindOf } from "../lib/library";
import { viewOf } from "../lib/fileViews";
import { PRETENDS } from "../lib/pretend";
import type { LibraryFile } from "../lib/libraryContract";
import { sourceOf } from "./fileSource";
import { useWords, WHOLE } from "./fileWords";
import { isHere } from "./machines";
import * as acted from "./pretendFiles.pretend";

/** What is read of a file of a library on a machine to show it whole. */
export function useWhole(env: string, file: Pick<LibraryFile, "name" | "path" | "size" | "sentAt"> | undefined) {
  const kind = file && kindOf(file.name);
  const read = useWords({ env, path: file?.path ?? "", at: file?.sentAt ?? 0 }, WHOLE, file !== undefined && kind !== "other");
  const { path = "", name = "", sentAt = 0 } = file ?? {};
  const source = viewOf(name) ? sourceOf(env, path, sentAt) : null;
  return { words: read, source, cut: (file?.size ?? 0) > WHOLE };
}

/** Opens a file with another app of this computer; null for one that is not on it. */
export function useOpenOut(env: string, path: string): (() => Promise<string>) | null {
  const [here, setHere] = useState(false);
  useEffect(() => {
    let left = false;
    // What the window only has is not there to open.
    if (filesHost()) void isHere(env).then(async (is) => is && !(PRETENDS && (await acted.holds(env, path))) && !left && setHere(true));
    return () => {
      left = true;
      setHere(false);
    };
  }, [env, path]);
  return here ? () => filesHost()!.openExternal(path) : null;
}
