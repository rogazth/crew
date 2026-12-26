import { useState } from "react";
import { isUnfolded, unfold } from "../../state/transcripts";

/** Whether a line of a chat is open, and what turns it. One the person opened stays open wherever they go in the chat. `shown`: it was gone to. */
export function useUnfolding(sessionId: string, line: string, shown = false): [open: boolean, turn: () => void] {
  const [open, setOpen] = useState(() => shown || isUnfolded(sessionId, line));
  const turn = () => {
    unfold(sessionId, line, !open);
    setOpen(!open);
  };
  return [open, turn];
}
