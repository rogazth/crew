import { Button } from "../../../kit/Button";
import { IconButton } from "../../../kit/IconButton";
import { plainMentions } from "../../../lib/crewRefs";
import type { ThreadLetter } from "../../../lib/protocol";
import { sendNow, takeBack, useComposing } from "../../../state/composer";

/** What waits for the turn to end, over the field, the next to go first. */
export function Queue({ sessionId }: { sessionId: string }) {
  const letters = useComposing((state) => state.letters[sessionId]);
  const waiting = letters?.filter((letter) => letter.queue === "waiting") ?? [];
  if (waiting.length === 0) return null;
  return (
    <ul aria-label="Waiting to be sent" className="queue">
      {waiting.map((letter) => (
        <Waiting key={letter.id} sessionId={sessionId} letter={letter} />
      ))}
    </ul>
  );
}

function Waiting({ sessionId, letter }: { sessionId: string; letter: ThreadLetter }) {
  const text = plainMentions(letter.text).trim() || (letter.files ?? []).map((path) => path.split("/").at(-1)).join(", ");
  return (
    <li className="flex h-8 items-center gap-1 pr-1 pl-3.5">
      <span title={text} className="min-w-0 flex-1 truncate text-t2">
        {text}
      </span>
      <Button small look="quiet" onClick={() => void sendNow(sessionId, letter.id)}>
        Send now
      </Button>
      <IconButton icon="edit" label="Edit" onClick={() => void takeBack(sessionId, letter)} />
    </li>
  );
}
