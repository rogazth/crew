import { useEffect, useState } from "react";
import { client } from "../lib/client";

/** Enough for a small drawing of a page, and the most that is read of one to read it whole. */
export const HEAD = 3 * 1024;
export const WHOLE = 256 * 1024;

/** By file, when it was sent and how much of it: its words, or null when they can't be read. */
const read = new Map<string, Promise<string | null>>();
/** Those of a few libraries. */
const KEPT = 400;

const bytesOf = (data: string) => Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));

async function wordsOf(env: string, path: string, length: number): Promise<string | null> {
  const { data } = await client.request<{ data: string }>("read_file_range", { path, offset: 0, length }, env);
  const words = new TextDecoder().decode(bytesOf(data));
  // Not words at all, whatever its name says.
  return words.includes("\0") ? null : words;
}

/** The words of a file on a machine, from its start, once `near` the screen. Undefined until they come, and null when there are none. */
export function useWords({ env, path, at }: { env: string; path: string; at: number | undefined }, length: number, near = true): string | null | undefined {
  const key = `${env}\0${path}\0${at}\0${length}`;
  const [words, setWords] = useState<{ key: string; text: string | null }>();
  useEffect(() => {
    if (!near) return;
    let left = false;
    const going = read.get(key) ?? wordsOf(env, path, length);
    read.delete(key);
    read.set(key, going);
    if (read.size > KEPT) read.delete(read.keys().next().value!);
    going.then(
      (text) => left || setWords({ key, text }),
      () => {
        // Its machine may only have been away.
        read.delete(key);
        if (!left) setWords({ key, text: null });
      },
    );
    return () => void (left = true);
  }, [near, key, env, path, length]);
  return words?.key === key ? words.text : undefined;
}
