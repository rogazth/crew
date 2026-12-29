import type { Chat } from "../../state/transcripts";

/** When what it works on was asked: the last thing that was said to it. */
export function startedAt({ rows, blocks }: Chat): number | undefined {
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const block = blocks.get(rows[at]!);
    if (block?.role === "user") return block.at;
  }
  return undefined;
}
