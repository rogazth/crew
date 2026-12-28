import { useState } from "react";
import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { stopTurn } from "../../../state/composer";
import { canSend, draftOf, useDrafts } from "../../../state/drafts";
import { useChat } from "../../../state/transcripts";
import { useMedia } from "../../../kit/useMedia";
import { PHONE } from "../../../lib/media";
import { IS_MAC } from "../../../lib/platform";
import { AccessChip } from "./AccessChip";
import { AddMenu } from "./AddMenu";
import type { Added } from "./adds";
import { ModelChip } from "./ModelChip";

/** Which of its menus is open: one at a time. */
export type Pop = "model" | "access" | null;

type ToolsProps = { sessionId: string; off: boolean; adding: boolean; pop: Pop; onPop: (pop: Pop) => void; onAdd: (what?: Added) => void };

export function Tools({ sessionId, off, adding, pop, onPop, onAdd }: ToolsProps) {
  const phone = useMedia(PHONE);
  return (
    <div className="write-tools">
      {phone ? (
        <AddMenu sessionId={sessionId} onAdd={onAdd} />
      ) : (
        // The field keeps the keys, so its menu is not closed by its own button.
        <IconButton icon="plus" label="Add" aria-haspopup="listbox" aria-expanded={adding} onMouseDown={(event) => event.preventDefault()} onClick={() => onAdd()} />
      )}
      <AccessChip sessionId={sessionId} disabled={off} open={pop === "access"} onOpen={(open) => onPop(open ? "access" : null)} />
      <span className="flex-1" />
      <ModelChip sessionId={sessionId} disabled={off} open={pop === "model"} onOpen={(open) => onPop(open ? "model" : null)} />
      <SendButton sessionId={sessionId} off={off} />
    </div>
  );
}

/** Stop while it works and there is nothing to send; Send as soon as there is. */
function SendButton({ sessionId, off }: { sessionId: string; off: boolean }) {
  const blank = useDrafts((state) => !canSend(draftOf(state, sessionId)));
  const working = useChat(sessionId, (chat) => chat.working);
  const [stopping, setStopping] = useState(false);
  if (stopping && !working) setStopping(false);
  if (!working || !blank)
    return (
      <button key="send" type="submit" aria-label="Send" data-tip={working ? `Send now, or ${IS_MAC ? "⌘↵" : "Ctrl+Enter"} to queue it` : "Send"} disabled={blank || off} className="write-send">
        <Icon name="send" size={17} />
      </button>
    );
  const stop = () => {
    setStopping(true);
    void stopTurn(sessionId).then((done) => done || setStopping(false));
  };
  return (
    <button key="stop" type="button" aria-label="Stop" data-tip="Stop" disabled={stopping || off} className="write-send" onClick={stop}>
      <i />
    </button>
  );
}
