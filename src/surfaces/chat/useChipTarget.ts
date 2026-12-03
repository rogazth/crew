import { sessionRef } from "../../lib/botNames";
import { useChatActions } from "./context";

/** What a chip names: a bot, a session or a worktree, as the chat can tell. */
export type ChipTarget = { id: string; name: string; kind: string; provider: string };

/**
 * Who a `[@Name](crew:id)` link names, by its id, with the name it has now: the chat's other sessions and its
 * worktrees first, then any session the app has loaded. Null when the id is nobody's it knows.
 */
export function useChipTarget(id: string): ChipTarget | null {
  const { agents, worktrees } = useChatActions();
  const tree = worktrees?.find((one) => one.path === id);
  if (tree) return { id, name: tree.name, kind: "worktree", provider: "" };
  const agent = agents?.find((one) => one.id === id) ?? sessionRef(id);
  if (!agent) return null;
  return { id, name: agent.name, kind: agent.kind === "bot" ? "bot" : agent.kind === "child" || agent.kind === "subagent" ? "subagent" : "session", provider: agent.provider };
}
