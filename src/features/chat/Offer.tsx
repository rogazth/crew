import { PickMark } from "../../kit/Checkbox";
import type { Block } from "../../lib/blocks";
import { isRetired } from "../../lib/models";
import { say, useComposing } from "../../state/composer";
import { draftOf, useDrafts } from "../../state/drafts";
import { useSessions } from "../../state/sessions";
import { useChat } from "../../state/transcripts";
import { isOffered } from "../../state/transcriptRows";
import { Option } from "./ask/Option";
import { toWriter } from "./toWriter";
import "./ask/ask.css";

/** What a bot offers to choose with something it said, until the person says something or it offers something else. Choosing one says it, as if it was written. */
export function Offer({ sessionId, blockId, choices }: { sessionId: string; blockId: string; choices: NonNullable<Block["choices"]> }) {
  const open = useChat(sessionId, ({ rows, row, blocks, later }) => !later && isOffered(rows, row, blocks, blockId));
  // What the person says is an answer from the moment they send it.
  const answered = useDrafts((state) => draftOf(state, sessionId).out.length > 0);
  const waiting = useComposing((state) => (state.letters[sessionId]?.length ?? 0) > 0);
  const readOnly = useSessions((state) => isRetired(state.rows[sessionId]?.provider ?? ""));
  if (!open || answered || waiting || readOnly) return null;
  const choose = (label: string) => {
    toWriter();
    say(sessionId, label);
  };
  return (
    <div role="group" aria-label="Suggested replies" className="ask p-2">
      {choices.map(({ label, description }) => (
        <Option key={label} mark={<PickMark on={false} only />} label={label} description={description} onClick={() => choose(label)} />
      ))}
    </div>
  );
}
