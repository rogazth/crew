import { kindOf } from "../lib/library";
import type { LibraryFile } from "../lib/libraryContract";
import { HEAD, useWords } from "./fileWords";
import { useSmall } from "./thumbnails";

/** What is drawn of a file of a library on a machine, read once `near` the screen: its picture small, or its first words. */
export function useCover(env: string, file: Pick<LibraryFile, "name" | "path"> & { sentAt: number | undefined }, near: boolean, gone = false) {
  const { name, path, sentAt } = file;
  const kind = kindOf(name);
  const source = { env, path, at: sentAt };
  const small = useSmall(source, near && !gone && kind === "picture");
  const words = useWords(source, HEAD, near && !gone && kind !== "picture" && kind !== "other");
  return gone ? { picture: null, words: null } : { picture: small && small.url, words };
}
