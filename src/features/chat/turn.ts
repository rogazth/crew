import type { Chat } from "../../state/transcripts";

type Ends = { rows: ReadonlySet<string>; last: string | undefined };
/** By the list of rows, which is another one when any comes or goes: each row asks, and they are gone through once. */
const read = new WeakMap<readonly string[], Ends>();

function endsOf({ rows, row, blocks }: Chat): Ends {
  const ends = new Set<string>();
  let after = false;
  let last: string | undefined;
  for (const id of rows.toReversed()) {
    if (blocks.get(id)?.role === "user") after = false;
    else if (row.get(id)?.kind === "work") {
      last ??= id;
      if (!after) ends.add(id);
      after = true;
    }
  }
  return { rows: ends, last };
}

/** Whether nothing was done after that row in its turn, and the turn is over: how its work went is how it ended. */
export function endsTurn(chat: Chat, id: string): boolean {
  let ends = read.get(chat.rows);
  if (!ends) read.set(chat.rows, (ends = endsOf(chat)));
  return ends.rows.has(id) && !(chat.working && id === ends.last);
}

/** When what it works on was asked: the last thing that was said to it. */
export function startedAt({ rows, blocks }: Chat): number | undefined {
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const block = blocks.get(rows[at]!);
    if (block?.role === "user") return block.at;
  }
  return undefined;
}
