import { envOfSession } from "../../lib/client/registry";
import { isPicture } from "../../state/thumbnails";
import { useChat, type Chat } from "../../state/transcripts";
import { attachedPicture } from "../../state/viewer";
import { PictureTile } from "./PictureTile";

/** How many are seen without opening the line. The rest are in its steps, and in the viewer. */
const SEEN = 4;

/** The last pictures its steps made, as one word: it is the same one while none comes. */
function lastPictures({ blocks }: Chat, steps: readonly string[]): string {
  const last: string[][] = [];
  for (let at = steps.length - 1; at >= 0 && last.length < SEEN; at -= 1) {
    const id = steps[at]!;
    for (const file of (blocks.get(id)?.files ?? []).filter(isPicture).toReversed()) if (last.length < SEEN) last.unshift([id, file.path, file.name]);
  }
  return JSON.stringify(last);
}

/** What the agent saw as it worked, under the line that says what it did: a screenshot is not to be looked for. */
export function WorkPictures({ sessionId, steps }: { sessionId: string; steps: readonly string[] }) {
  const pictures = JSON.parse(useChat(sessionId, (chat) => lastPictures(chat, steps))) as [step: string, path: string, name: string][];
  if (pictures.length === 0) return null;
  const env = envOfSession(sessionId);
  return (
    <div className="pic-row">
      {pictures.map(([step, path, name]) => (
        <PictureTile key={`${step} ${path}`} strip sessionId={sessionId} picture={attachedPicture(step, { name, path }, env)} />
      ))}
    </div>
  );
}
