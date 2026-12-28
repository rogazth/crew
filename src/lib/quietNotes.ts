import type { Block } from "./blocks";

/**
 * Lines that say nothing the chat does not show, or that are Crew's own housekeeping. One written now says so itself (`kind: "quiet"`);
 * these are how a line saved before that is told, and nothing writes most of them any more.
 */
const QUIET: readonly RegExp[] = [
  /^Turn ended$/,
  /^Ended after \d+ minutes? idle\./,
  /^Agent ".*" (finished|failed|was stopped)$/,
  /^A background task finished$/,
  /^Created bot .+ \(.+\)$/,
  /^Crew restarted mid-turn; the turn carries on\.$/,
  /^Description updated by itself$/,
  /^Routine(?::| \u00b7) /,
  /^New session: the cache went cold after /,
  /^Stopped$/,
  /^Interrupted$/,
  /^opencode \S+ is newer than \S+, the last one Crew was tested with\./,
  /^opencode is moving its sessions to 2\.x/,
  /^opencode finished moving its sessions to 2\.x\.$/,
  /^Restarted\. The CLI starts again with the next message\.$/,
  /^Nothing was running; the CLI starts with the next message\.$/,
  /^(Read the commands and skills again|Reloaded plugins and skills|Reloaded skills and MCP servers|Reloaded commands, skills and MCP servers): \d+ commands?, \d+ skills?\.$/,
  /^Reloaded plugins and skills\.$/,
  /^\w+ reads its commands and skills again when the session restarts\. Use \/restart\.$/,
  /^A bot reads its commands and skills when its session starts\.$/,
  /^Codex reads its skills and servers when its thread opens, with the next message\.$/,
  /^Not reloaded: .+ waits on an answer, and a reload would cancel it\. Reload once it is answered\.$/,
  // Who settled an approval: the approval's own row has it.
  /^.+ (allowed|denied): /,
  /^.+ asked the user: /,
  // The line a start leaves: the call that started it says the same, with the words it was given.
  /^(Started session|Delegated to subagent) .+ \([^()]+\)$/,
];

/** Why a bot's conversation was cut: crewd 0.13.1 and before say it with `kind: "note"`. */
const OLD_CUT = /^Started fresh because /;

/** Whether a line of Crew's own is one to say nowhere. */
export function isQuietNote(block: Block): boolean {
  if (block.role !== "system" || block.confirm) return false;
  if (OLD_CUT.test(block.text)) return true;
  return block.kind === undefined ? QUIET.some((line) => line.test(block.text)) : block.kind === "quiet";
}
