import { client } from "../lib/client";
import { fileKey } from "../lib/filePlace";
import { onDiskNews } from "./diskNews";

/** One that is not there is asked for again after this: an agent often names a file before it writes it. */
const MISSED_MS = 30_000;
/** How many are asked at once. */
const AT_ONCE = 4;
/** How many answers are kept. */
const KEPT = 5000;

type Answer = { there: boolean; at: number } | { asked: Promise<boolean> };
const answers = new Map<string, Answer>();
const waiting: (() => void)[] = [];
let asking = 0;

function next() {
  while (asking < AT_ONCE && waiting.length > 0) {
    asking += 1;
    waiting.shift()!();
  }
}

/** What is known without asking. */
export function isFileKnown(envId: string, path: string, now = Date.now()): boolean | undefined {
  const held = answers.get(fileKey({ envId, path }));
  if (!held || "asked" in held) return undefined;
  return held.there || now - held.at < MISSED_MS ? held.there : undefined;
}

/** Whether a file is there, asked once however many times a chat names it. */
export function isFile(envId: string, path: string): Promise<boolean> {
  const known = isFileKnown(envId, path);
  if (known !== undefined) return Promise.resolve(known);
  const key = fileKey({ envId, path });
  const held = answers.get(key);
  if (held && "asked" in held) return held.asked;
  const asked = new Promise<boolean>((done) => {
    waiting.push(() => {
      client
        .request<boolean>("path_is_file", { path }, envId)
        .then(
          (there) => (answers.set(key, { there, at: Date.now() }), done(there)),
          // Its machine did not say, and may the next time.
          () => (answers.delete(key), done(false)),
        )
        .finally(() => {
          asking -= 1;
          next();
        });
    });
  });
  if (answers.size >= KEPT) answers.delete(answers.keys().next().value!);
  answers.set(key, { asked });
  next();
  return asked;
}

/** The first of those places that has a file; undefined while one before it has to be asked for. */
export function firstKnown(envId: string, spots: readonly string[]): string | null | undefined {
  for (const path of spots) {
    const known = isFileKnown(envId, path);
    if (known !== false) return known ? path : undefined;
  }
  return null;
}

export async function firstFile(envId: string, spots: readonly string[]): Promise<string | null> {
  for (const path of spots) if (await isFile(envId, path)) return path;
  return null;
}

/** What is still being written is another at each letter. */
const SETTLES = 250;

/** Looks for a file in those places until it is in one: it may be written later than it is spoken of. The answer ends it. */
export function seekFile({ envId, spots }: { envId: string; spots: readonly string[] }, take: (path: string) => void): () => void {
  let left = false;
  const known = firstKnown(envId, spots);
  if (known) queueMicrotask(() => left || take(known));
  const look = () => void firstFile(envId, spots).then((path) => path && !left && take(path));
  const soon = known ? undefined : setTimeout(look, SETTLES);
  const stop = onDiskNews(envId, look);
  return () => {
    left = true;
    clearTimeout(soon);
    stop();
  };
}
