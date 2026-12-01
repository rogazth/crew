/** What a bot answers when it has nothing to tell the user. */
export const NO_REPLY = "NO_REPLY";

/** What a model wraps the marker in: bold, italics, code, quotes. A closing full stop is stripped too. */
const WRAP = /^[*_`"'“”‘’]+|[*_`"'“”‘’]+$/g;

function bare(text: string): string {
  let rest = text.trim();
  for (;;) {
    const next = rest.replace(WRAP, "").replace(/\.+$/, "").trim();
    if (next === rest) return rest;
    rest = next;
  }
}

/**
 * Whether `text` is the quiet marker and nothing else: after the spaces, the wrapping and a closing
 * full stop, exactly `NO_REPLY`, in any case. The marker next to other words is a reply.
 * Mirrors `is_no_reply` in crew-core's blocks.rs; both are tested on one table.
 */
export function isNoReply(text: string): boolean {
  return bare(text).toUpperCase() === NO_REPLY;
}

/**
 * A reply still streaming that may turn out to be the marker: what has come is a non-empty start of
 * it. The chat holds such a reply back so a bubble reading "NO_" never flashes. Case matters here
 * ("No" holds nothing), because most replies that start with an N are not the marker.
 */
export function couldBecomeNoReply(text: string): boolean {
  const start = bare(text);
  return start !== "" && NO_REPLY.startsWith(start);
}
