import { useSyncExternalStore } from "react";
import type { Block } from "../lib/blocks";
import { envOfSession, subscribeLinks } from "../lib/client/registry";
import { picturePath } from "../lib/pictures";
import { picturesIn } from "../lib/picturesIn";
import { folderOf } from "./composerCommands";
import { homeOn } from "./machines";
import { isPicture } from "./thumbnails";
import { chatOf } from "./transcripts";
import { attachedPicture, writtenPicture, type Shown } from "./viewer";

/** Where a picture a chat writes of is, on its machine. */
const pathIn = (sessionId: string, href: string) => picturePath(href, { cwd: folderOf(sessionId)?.cwd ?? null, home: homeOn(envOfSession(sessionId)) });

/** The same, for who draws it. A machine that is off may not have said where its home is. */
export const usePicturePath = (sessionId: string, href: string): string | null => useSyncExternalStore(subscribeLinks, () => pathIn(sessionId, href));

/** Every picture of a chat that is here, in its order: written of, sent, or made by a tool. Older ones that were not read are not. */
export function picturesOf(sessionId: string): Shown[] {
  const env = envOfSession(sessionId);
  const { rows, row, blocks } = chatOf(sessionId);
  const attached = ({ id, files = [] }: Block): Shown[] => files.filter(isPicture).map((file) => attachedPicture(id, file, env));
  const written = ({ id, text, at }: Block): Shown[] =>
    picturesIn(text).flatMap(({ href, words }) => {
      const path = pathIn(sessionId, href);
      return path ? [writtenPicture(id, words, { env, path, at })] : [];
    });
  return rows.flatMap((id) => {
    const one = row.get(id)!;
    const ids = one.kind === "work" ? one.steps : one.kind === "ask" ? (one.call ? [one.call] : []) : one.kind === "said" ? [id] : [];
    return ids.flatMap((id) => {
      const block = blocks.get(id);
      if (!block) return [];
      const words = one.kind === "said" && one.by === "agent" && block.role !== "tool";
      return [...(words ? written(block) : []), ...attached(block)];
    });
  });
}
