import { useEffect } from "react";
import { useHowItEnded, watchEnd } from "../../state/chatEnds";
import { useSessions } from "../../state/sessions";
import { openSession } from "../../state/tabs";
import { isAt, type At } from "./composer/team";

/** What a subagent is on, in a line: that it is at work or waits, or how it ended. `at` is null once it finished. */
export function useMate(id: string): { name: string; provider: string; at: At | null; on: string } {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const provider = useSessions((state) => state.rows[id]?.provider ?? "");
  const at = useSessions((state) => isAt(state.rows[id]));
  const ended = useHowItEnded(id);
  useEffect(() => watchEnd(id), [id]);
  return { name, provider, at, on: at === "working" ? "Working" : at === "waiting" ? "Waiting" : (ended ?? "") };
}

export function openMate(id: string) {
  const row = useSessions.getState().rows[id];
  if (row) openSession(row.workspaceId, id);
}
