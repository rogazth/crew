import { useState } from "react";
import type { Choice } from "../../lib/models";
import { useComposing } from "../../state/composer";
import { choose } from "../../state/models";

export type Running = { problem: string | null; change: (to: (choice: Choice) => Choice) => void };

/** Changes what a bot runs with, at once. What goes wrong is said by the chat too: here, once something was changed from here. */
export function useRunning(sessionId: string): Running {
  const [tried, setTried] = useState<string | null>(null);
  const problem = useComposing((state) => (tried === sessionId ? (state.problems[sessionId] ?? null) : null));
  const change = (to: (choice: Choice) => Choice) => {
    setTried(sessionId);
    void choose(sessionId, to);
  };
  return { problem, change };
}
