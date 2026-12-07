import { useContext } from "react";
import { splitAgentNote } from "../../lib/agentMentions";
import { plainMentions } from "../../lib/crewRefs";
import { Trash2Icon } from "lucide-react";
import type { Block } from "../../lib/blocks";
import { heldIdOf } from "../../hooks/useHeldSends";
import type { Upload } from "../../hooks/useUploads";
import { isSteering } from "../../lib/letters";
import type { QueuedMessage } from "../../lib/queue";
import { AttachmentStrip } from "./Attachments";
import { BubbleText } from "./BubbleText";
import { QueueContext } from "./context";

/** The user's queue, and what can be done with each message. */
export type QueueScope = {
  items: QueuedMessage[];
  onDispose: (id: string) => void;
  /** Messages sent before their files finished uploading: what each still uploads, and how to drop one. */
  held?: { uploads: ReadonlyMap<string, Upload[]>; onCancel: (id: string) => void };
};

/** How to take back one of the user's messages that still waits: null once a turn has taken it, or with no queue. */
export function useDropQueued(block: Block): (() => void) | null {
  const queue = useContext(QueueContext);
  const id = block.letterId;
  const heldId = heldIdOf(block);
  if (heldId !== null) return queue?.held ? () => queue.held?.onCancel(heldId) : null;
  const waits = queue?.items.some((message) => message.id === id && !message.steering);
  return queue && id && waits ? () => queue.onDispose(id) : null;
}

/**
 * One of the user's messages at the transcript's foot. While it waits, the
 * pointer over it offers to drop it. A steer offers nothing: the running turn
 * has already taken it.
 */
export function QueuedBubble({ block }: { block: Block }) {
  const queue = useContext(QueueContext);
  // A note of ids from before the links is for the agent; the bubble shows what you wrote, a link as its `@Name`.
  const body = plainMentions(splitAgentNote(block.text ?? "").body);
  const heldId = heldIdOf(block);
  const drop = useDropQueued(block);
  const uploads = heldId !== null ? (queue?.held?.uploads.get(heldId) ?? []) : [];
  return (
    <div {...(isSteering(block) ? {} : { "data-queued-bubble": "" })} className="flex flex-col items-end gap-1.5 self-stretch">
      {/* Stretched to the row, as a sent bubble's is: shrunk to its content, the bubble's 78% would be of its own width and wrap short. */}
      <div className="crew-md-row is-user">
        {body ? (
          <div className="crew-bubble opacity-60" data-bubble>
            <BubbleText data-queued-text text={body} inline={(text, key) => <span key={key}>{text}</span>} />
          </div>
        ) : null}
        {drop && (
          <span className="ds-queued-actions">
            <button
              type="button"
              title="Delete"
              aria-label="Delete"
              onClick={drop}
              className="grid size-6 place-items-center rounded-md text-text-muted hover:bg-selected hover:text-text"
            >
              <Trash2Icon className="size-3.5" />
            </button>
          </span>
        )}
      </div>
      {(block.files && block.files.length > 0) || uploads.length > 0 ? (
        <div className="opacity-60">
          <AttachmentStrip tiles files={block.files ?? []} uploads={uploads} />
        </div>
      ) : null}
    </div>
  );
}
