import type { Peer } from "./Beat";

/** Who a mention names. `id` is a session's id, or a worktree's path; a name a note gave has none. */
export type MentionTarget = {
  id?: string | undefined;
  name: string;
  kind: "bot" | "session" | "subagent" | "worktree";
  provider?: string | undefined;
};

/** A session's kind as a mention draws it: a child session or a subagent is a subagent. */
export function mentionKind(kind: string | undefined): MentionTarget["kind"] {
  if (kind === "bot" || kind === "worktree" || kind === "subagent") return kind;
  return kind === "child" ? "subagent" : "session";
}

/** A party of a beat or a letter as a mention: a bot, or a session with its CLI. */
export function peerTarget(peer: Peer): MentionTarget {
  return { id: peer.id, name: peer.name, kind: peer.bot ? "bot" : "session", provider: peer.provider };
}
