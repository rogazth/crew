import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { MOST_CARRIED, type Ready } from "../src/lib/carry";

/** Where a machine's `GET /fs` answers, and what it asks for. */
export type Source = { origin: string; token: string };
export type Far = { envId: string; path: string; name: string };
type Progress = (got: number, of: number) => void;
type Wanted = { file: Far; url: string; headers: { authorization: string }; size: number };

/** The same one again within this is the copy there is. A small one is copied again: that takes nothing, and it may say something else by now. */
const SAME_MS = 5 * 60 * 1000;
const SMALL = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How much the copies take before the oldest go. One that was just made may still be read by whoever it was let go on. */
const ROOM = 1024 * 1024 * 1024;
const FRESH_MS = 10 * 60 * 1000;
/** A machine that sends nothing for this long is not there. */
const SILENT_MS = 20_000;
const AT_ONCE = 4;

class Problem extends Error {
  readonly why: Extract<Ready, { problem: string }>["problem"];
  constructor(why: Problem["why"]) {
    super(why);
    this.why = why;
  }
}

const whyOf = (error: unknown): Problem["why"] => {
  if (error instanceof Problem) return error.why;
  return /^E(?:NOSPC|DQUOT|ACCES|PERM|ROFS|IO|MFILE|NOENT)$/.test((error as NodeJS.ErrnoException)?.code ?? "") ? "disk" : "away";
};

/** Files of other machines, copied to this disk to be let go in another app: a real file, by its own name, is the one thing every app takes. */
export class CarriedFiles {
  private readonly root: string;
  private readonly reach: (envId: string) => Promise<Source | null>;
  private readonly get: (url: string, init: RequestInit) => Promise<Response>;
  private readonly kept = new Map<string, { path: string; size: number; at: number }>();

  /** `root`: a folder of its own. */
  constructor(root: string, reach: (envId: string) => Promise<Source | null>, get: (url: string, init: RequestInit) => Promise<Response>) {
    this.root = root;
    this.reach = reach;
    this.get = get;
  }

  /** Where each one is on this disk, once all are. */
  bring(files: readonly Far[], signal: AbortSignal, progress: Progress = () => {}): Promise<Ready> {
    return this.all(files, signal, progress, MOST_CARRIED, async (wanted, copy) => {
      const key = `${wanted.file.envId}:${wanted.file.path}`;
      const held = this.kept.get(key);
      if (held && held.size === wanted.size && wanted.size > SMALL && Date.now() - held.at < SAME_MS && (await stat(held.path).catch(() => null))?.size === wanted.size) return held.path;
      const folder = path.join(this.root, randomUUID());
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const to = path.join(folder, path.basename(wanted.file.name));
      try {
        await copy(to);
      } catch (error) {
        await rm(folder, { recursive: true, force: true });
        throw error;
      }
      // The temp folder of a Mac is a link.
      const real = await realpath(to);
      this.kept.set(key, { path: real, size: wanted.size, at: Date.now() });
      return real;
    });
  }

  /** The same into a folder of the person's, by a name that is free there. However large. */
  save(files: readonly Far[], folder: string, nameOf: (name: string) => string, signal: AbortSignal, progress: Progress = () => {}): Promise<Ready> {
    return this.all(files, signal, progress, Infinity, async ({ file }, copy) => {
      const { name, ext } = path.parse(nameOf(file.name));
      for (let nth = 1; ; nth++) {
        const to = path.join(folder, nth === 1 ? name + ext : `${name}-${nth}${ext}`);
        try {
          await copy(to);
          return to;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
          await rm(to, { force: true });
          throw error;
        }
      }
    });
  }

  private async all(files: readonly Far[], signal: AbortSignal, progress: Progress, most: number, put: (wanted: Wanted, copy: (to: string) => Promise<void>) => Promise<string>): Promise<Ready> {
    const stop = new AbortController();
    const signals = AbortSignal.any([signal, stop.signal]);
    try {
      const wanted = await inTurns(files, (file) => this.ask(file, signals));
      const of = wanted.reduce((all, { size }) => all + size, 0);
      if (of > most) return { problem: "large" };
      let got = 0;
      const paths = await inTurns(wanted, (one) => {
        let mine = 0;
        const heard = (bytes: number) => {
          mine += bytes;
          progress((got += bytes), of);
        };
        return put(one, async (to) => {
          got -= mine;
          mine = 0;
          await this.copy(one, to, signals, heard);
        });
      });
      return { paths };
    } catch (error) {
      stop.abort();
      return { problem: whyOf(error) };
    }
  }

  /** How large it is. It is asked for from its own folder: the machine shows nothing that is under a hidden one. */
  private async ask(file: Far, signal: AbortSignal): Promise<Wanted> {
    const source = await this.reach(file.envId);
    if (!source) throw new Problem("away");
    const url = new URL("/fs", source.origin);
    url.searchParams.set("root", path.posix.dirname(file.path));
    url.searchParams.set("path", `/${path.posix.basename(file.path)}`);
    const headers = { authorization: `Bearer ${source.token}` };
    const answer = await this.get(url.href, { method: "HEAD", headers, signal: AbortSignal.any([signal, AbortSignal.timeout(SILENT_MS)]) });
    if (!answer.ok) throw new Problem(answer.status === 404 ? "gone" : "away");
    return { file, url: url.href, headers, size: Number(answer.headers.get("content-length") ?? 0) };
  }

  private async copy({ url, headers }: Wanted, to: string, signal: AbortSignal, heard: (bytes: number) => void): Promise<void> {
    const silent = new AbortController();
    let timer = setTimeout(() => silent.abort(), SILENT_MS);
    try {
      const answer = await this.get(url, { headers, signal: AbortSignal.any([signal, silent.signal]) });
      if (!answer.ok || !answer.body) throw new Problem(answer.status === 404 ? "gone" : "away");
      const size = Number(answer.headers.get("content-length") ?? NaN);
      let got = 0;
      const count = new Transform({
        transform(chunk: Buffer, _, done) {
          clearTimeout(timer);
          timer = setTimeout(() => silent.abort(), SILENT_MS);
          got += chunk.length;
          heard(chunk.length);
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(answer.body as ReadableStream), count, createWriteStream(to, { flags: "wx", mode: 0o600 }), { signal: AbortSignal.any([signal, silent.signal]) });
      // A link that was cut ends it as if it were all.
      if (got !== size) throw new Problem("away");
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lets go of the copies of days ago, and of the oldest while they take too much. Never right after one was used: nobody says when it was read. */
  async sweep(now = Date.now()): Promise<void> {
    const names = await readdir(this.root).catch(() => [] as string[]);
    const copies = await Promise.all(
      names.map(async (name) => {
        const folder = path.join(this.root, name);
        const inside = await readdir(folder).catch(() => [] as string[]);
        const sizes = await Promise.all(inside.map((file) => stat(path.join(folder, file)).then(({ size }) => size, () => 0)));
        const at = await stat(folder).then(({ mtimeMs }) => mtimeMs, () => 0);
        return { folder, at, size: sizes.reduce((all, size) => all + size, 0) };
      }),
    );
    let room = ROOM;
    for (const { folder, at, size } of copies.toSorted((a, b) => b.at - a.at)) {
      room -= size;
      if (now - at > DAY_MS || (room < 0 && now - at > FRESH_MS)) await rm(folder, { recursive: true, force: true });
    }
  }
}

/** A few at a time, in their order. */
async function inTurns<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  let next = 0;
  const run = async () => {
    for (let at = next++; at < all.length; at = next++) done[at] = await work(all[at]!);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, run));
  return done;
}
