import { client } from "../lib/client";
import type { SearchHit, SearchQuery } from "../lib/protocol";

/** Who looks: the palette, and each workspace's Search page, as `search <workspace>`. */
type Asker = string;
type Ask = { query: SearchQuery; settle: { resolve: (hits: SearchHit[] | null) => void; reject: (failure: unknown) => void } };

/** By asker and machine: the one that waits for the one that runs, if any does. */
const lines = new Map<string, Ask | null>();

/**
 * Asks a machine for what was said. crewd can't stop a search, and each holds its database while it lasts: so one runs at a time, and of those that
 * were typed meanwhile only the last goes after it. Null when another of the same asker took its place.
 */
export function findMessages(asker: Asker, envId: string, query: SearchQuery): Promise<SearchHit[] | null> {
  const line = `${asker} ${envId}`;
  return new Promise((resolve, reject) => {
    const ask: Ask = { query, settle: { resolve, reject } };
    if (!lines.has(line)) return void run(line, envId, ask);
    lines.get(line)?.settle.resolve(null);
    lines.set(line, ask);
  });
}

async function run(line: string, envId: string, { query, settle }: Ask) {
  lines.set(line, null);
  await client.request<SearchHit[]>("messages_search", query, envId).then(settle.resolve, settle.reject);
  const next = lines.get(line);
  lines.delete(line);
  if (next) void run(line, envId, next);
}
