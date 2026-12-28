import type { FilePlace } from "../lib/filePlace";
import { pathForFile } from "../lib/host";
import { extensionFor, fileSource, pathSource, upload } from "../lib/upload";
import { isHere } from "./machines";

type How = {
  /** What it goes by there; without one it has an id for a name. */
  name?: string | undefined;
  sent?: ((sent: number) => void) | undefined;
  signal?: AbortSignal | undefined;
};

/** Where a file is on a machine, once it is there: where it was when it is on it already, or else a copy that is sent. `from`: one of this window, or of a machine. */
export async function bringFile(from: File | FilePlace, envId: string, { name, sent, signal }: How = {}): Promise<string> {
  if (!(from instanceof File)) {
    if (from.envId === envId) return from.path;
    return upload(await pathSource(from.path, from.envId), envId, extensionFor(name ?? from.path), sent, signal, name);
  }
  const here = pathForFile(from);
  if (here && (await isHere(envId))) return here;
  return upload(fileSource(from), envId, extensionFor(name ?? from.name, from.type), sent, signal, name);
}
