/**
 * The files an agent gives a page. They come as what is in them, since a path of its machine is another file here, and are kept in a
 * folder of their own for as long as the page they went to is there: a page reads them when it sends them, and not before.
 */

import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import path from "node:path";
import { app, type WebContents } from "electron";
import type { GivenFile } from "./agent-tools";

const root = () => path.join(app.getPath("userData"), "tmp", "given");
const folders = new WeakMap<WebContents, string[]>();
/** What an earlier run left, if it was ended before it could clear it. */
let cleared: Promise<void> | null = null;

/** A name with nothing in it that leads anywhere. */
const plainName = (name: string) => {
  // eslint-disable-next-line no-control-regex
  const plain = path.basename(name.replace(/[\u0000-\u001f\\/]/g, "_")).slice(0, 200);
  return plain === "" || plain === "." || plain === ".." ? "file" : plain;
};

/** Writes them, and answers with their paths. */
export async function keepFor(guest: WebContents, files: readonly GivenFile[]): Promise<string[]> {
  if (!cleared) {
    cleared = rm(root(), { recursive: true, force: true }).catch(() => {});
    app.once("will-quit", () => rmSync(root(), { recursive: true, force: true }));
  }
  await cleared;
  const paths: string[] = [];
  for (const { name, data } of files) {
    // One each: two may have the same name.
    const folder = path.join(root(), randomUUID());
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const held = folders.get(guest);
    if (held) held.push(folder);
    else {
      folders.set(guest, [folder]);
      const drop = () => {
        for (const old of folders.get(guest)?.splice(0) ?? []) void rm(old, { recursive: true, force: true }).catch(() => {});
      };
      guest.on("did-navigate", drop);
      guest.once("destroyed", drop);
    }
    const file = path.join(folder, plainName(name));
    await writeFile(file, Buffer.from(data, "base64"), { mode: 0o600 });
    paths.push(file);
  }
  return paths;
}
