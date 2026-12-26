import { fileAddress, previewRoot, servedRoot, type ServedRoot } from "../lib/browser/files";
import type { LoadError } from "../lib/browser/loadError";
import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import { filesHost } from "../lib/host";
import { aliasOf } from "./browserMachines";
import { homeOn } from "./machines";

/** Chromium's own numbers, for a file it was never asked for. */
const NOT_FOUND = -6;
const DENIED = -10;

/** A file as a page: where main serves it, in a session of its own with none of the person's sign-ins, and what that address is called here. */
export type ServedFile = { src: string; addressOf: (url: string) => string | null };

/**
 * A file of the machine a page is on, by its path. A page of the web never gets to one: it is only typed. What it links to beside it opens too, and nothing
 * outside its folder (electron/browser/files.ts).
 */
export async function serveFile(path: string, envId: string): Promise<ServedFile | LoadError> {
  const home = homeOn(envId);
  const whole = path.startsWith("/~/") && home ? home + path.slice(2) : path;
  const no = (code: number, description: string): LoadError => ({ code, description, url: `file://${whole.split("/").map(encodeURIComponent).join("/")}` });
  // Main reads this computer, and asks the machines it has the keys to. The window's own crewd, when it is on another one, is neither.
  if (envId === LOCAL && aliasOf(LOCAL)) return no(DENIED, "ERR_ACCESS_DENIED");
  if ((await client.request<boolean>("path_is_file", { path: whole }, envId).catch(() => true)) === false) return no(NOT_FOUND, "ERR_FILE_NOT_FOUND");
  const src = await filesHost()?.url(previewRoot(whole, whole), whole, envId);
  if (!src) return no(DENIED, "ERR_ACCESS_DENIED");
  const root: ServedRoot | null = servedRoot(src, whole);
  return { src, addressOf: (url) => fileAddress(url, root) };
}
