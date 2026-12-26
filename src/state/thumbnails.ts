import { useEffect } from "react";
import { create } from "zustand";
import { envOfSession, onConnected } from "../lib/client/registry";
import type { AttachedFile } from "../lib/blocks";
import { pictureType } from "../lib/pictures";
import { readFile } from "../lib/readFile";
import { smallPicture, type Small } from "../lib/smallPicture";

/** A picture on a machine. `at`: when it was shown. Agents write over the same file again and again, and each message shows it as it was. */
export type Source = { env: string; path: string; at?: number | undefined };

export const keyOf = ({ env, path, at }: Source): string => `${env}\0${path}\0${at ?? ""}`;

/** By source: the picture, small, or null for one that can't be read. Missing while it is on its way. */
export const useThumbnails = create<Record<string, Small | null>>()(() => ({}));

const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;
export const isPicture = (file: AttachedFile): boolean => file.kind === "image" || (file.kind === undefined && PICTURE.test(file.name));

/** How many are kept that nobody draws, for the chats one goes back to: a few megabytes. */
const KEPT = 200;
/** How many draw each one, the last to be drawn at the end. */
const drawn = new Map<string, number>();

/** Counts one more or one less that draws it. */
function draw(key: string, by: 1 | -1) {
  const now = (drawn.get(key) ?? 0) + by;
  drawn.delete(key);
  drawn.set(key, now);
}

let letting: ReturnType<typeof setTimeout> | undefined;
/** Lets go of the ones drawn longest ago, once what takes the place of what left the screen is there and counted. */
function letGo() {
  clearTimeout(letting);
  letting = setTimeout(() => {
    const left = { ...useThumbnails.getState() };
    // One on its way is not here to let go.
    const spare = [...drawn].flatMap(([key, count]) => (count === 0 && key in left ? [key] : []));
    const gone = spare.slice(0, Math.max(0, spare.length - KEPT));
    if (gone.length === 0) return;
    for (const key of gone) {
      if (left[key]) URL.revokeObjectURL(left[key].url);
      delete left[key];
      drawn.delete(key);
    }
    useThumbnails.setState(left, true);
  });
}

/** How many are read of one machine at once: what is said there goes by the same way. */
const AT_ONCE = 2;
const asked = new Map<string, Source>();
const queues = new Map<string, { reading: number; waiting: string[] }>();

/** Reads the last one that was asked for first: it is where the reader is now. One they went past before its turn is not read. */
function next(env: string) {
  const queue = queues.get(env)!;
  while (queue.reading < AT_ONCE && queue.waiting.length > 0) {
    const key = queue.waiting.pop()!;
    if (!drawn.get(key)) {
      asked.delete(key);
      continue;
    }
    queue.reading += 1;
    void load(key, asked.get(key)!).finally(() => {
      asked.delete(key);
      queue.reading -= 1;
      next(env);
    });
  }
}

async function load(key: string, { env, path }: Source) {
  const made = await readFile(path, env, { type: pictureType(path) ?? "" })
    .then(smallPicture)
    .catch(() => null);
  useThumbnails.setState({ [key]: made });
}

/** One that could not be read is asked for again by the next to draw it: its machine may have been off, or the file not there yet. */
function ask(source: Source) {
  const key = keyOf(source);
  if (asked.has(key) || useThumbnails.getState()[key]) return;
  asked.set(key, source);
  if (!queues.has(source.env)) queues.set(source.env, { reading: 0, waiting: [] });
  queues.get(source.env)!.waiting.push(key);
  next(source.env);
}

/** What is on screen and could not be read, to try again when its machine is back. */
const shown = new Map<string, Source>();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onConnected((env) => {
    for (const [key, source] of shown) if (source.env === env && useThumbnails.getState()[key] === null) ask(source);
  });
}

/** Has a picture here while it is on screen. The answer ends it. */
export function showThumbnail(source: Source): () => void {
  const key = keyOf(source);
  listen();
  draw(key, 1);
  shown.set(key, source);
  ask(source);
  return () => {
    draw(key, -1);
    if (!drawn.get(key)) shown.delete(key);
    letGo();
  };
}

/** A picture on a machine, small, once `near` the screen. Undefined until it comes, and null when it can't. */
export function useSmall({ env, path, at }: Source, near: boolean): Small | null | undefined {
  useEffect(() => (near ? showThumbnail({ env, path, at }) : undefined), [near, env, path, at]);
  return useThumbnails((state) => state[keyOf({ env, path, at })]);
}

/** One on a chat's machine that is on screen as long as it is drawn: its address here. */
export function useThumbnail(sessionId: string, path: string): string | null | undefined {
  const small = useSmall({ env: envOfSession(sessionId), path }, true);
  return small && small.url;
}
