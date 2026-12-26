import { kindOf } from "../lib/library";
import { drawingOf, isSample } from "../lib/librarySamples";
import type { LibraryFile } from "../lib/protocol";
import { HEAD, useWords } from "./fileWords";
import { useSmall } from "./thumbnails";

/** What is drawn of a file of a library on a machine, read once `near` the screen: its picture small, or its first words. */
export function useCover(env: string, file: Pick<LibraryFile, "name" | "path" | "sentAt">, near: boolean, gone = false) {
  const { name, path, sentAt } = file;
  const sample = isSample(file);
  const kind = kindOf(name);
  const source = { env, path, at: sentAt };
  const small = useSmall(source, near && !sample && !gone && kind === "picture");
  const words = useWords(source, HEAD, near && !sample && !gone && kind !== "picture" && kind !== "other");
  if (sample) return { picture: drawingOf(file), words: file.words };
  return gone ? { picture: null, words: null } : { picture: small && small.url, words };
}
