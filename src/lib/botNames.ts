/**
 * Models name a bot however they like. `list_peers` hands them ids, so a
 * `send_message` row often carries a uuid where the reader wants a name — and
 * the row is the whole point of showing the call. The session list knows both
 * sides; this is where the chat looks one up.
 */
const names = new Map<string, string>();
const refs = new Map<string, SessionRef>();

/** What a `[@Name](crew:id)` link needs of the session behind its id. */
export type SessionRef = { id: string; name: string; kind: string; provider: string };

/** Every session the app has loaded. Anything not in it is left as it came. */
export function rememberBots(sessions: readonly { id: string; name: string; kind?: string; provider?: string }[]): void {
  for (const session of sessions) {
    names.set(session.id, session.name);
    refs.set(session.id, { id: session.id, name: session.name, kind: session.kind ?? "terminal", provider: session.provider ?? "" });
  }
}

/** The name behind an id, or the string itself when it is already a name. */
export function botLabel(idOrName: string): string {
  return names.get(idOrName) ?? idOrName;
}

/** The session behind an id, when the app has loaded it. */
export function sessionRef(id: string): SessionRef | null {
  return refs.get(id) ?? null;
}
