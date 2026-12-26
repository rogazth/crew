import type { LibraryFile } from "../../lib/protocol";
import { envOfSession } from "../../lib/client/registry";
import { useLibrary } from "../../state/library";
import type { Shown } from "../../state/viewer";
import { SAMPLES } from "../../lib/librarySamples";

export const SAMPLE_WHY = "Sample files, not this bot’s. Crew on its machine can’t list its files yet.";

/** What the library shows. `preview`: none of it is the bot's, which its machine can't say. Null until it is read. */
export function useThings(sessionId: string): { files: readonly LibraryFile[]; preview: boolean } | "failed" | null {
  const read = useLibrary((state) => state[sessionId]);
  if (read === undefined) return null;
  if (read === "failed") return read;
  return read === "untold" ? { files: SAMPLES, preview: true } : { files: read, preview: false };
}

/** A picture of the library, for the viewer. */
export const shownOf = (sessionId: string, { id, name, path, sentAt }: LibraryFile): Shown => ({ id: `library ${sessionId} ${id}`, name, file: name, source: { env: envOfSession(sessionId), path, at: sentAt } });
