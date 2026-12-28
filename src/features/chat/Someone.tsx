import { Mention } from "../../kit/Mention";
import { useSessions } from "../../state/sessions";
import { openSession } from "../../state/tabs";
import { Portrait } from "./Portrait";

/** A bot or a session that a message names: pressed, one goes to it. One that is not there is its name, and so is a subagent. */
export function Someone({ id, name }: { id: string; name: string }) {
  const workspaceId = useSessions(({ rows }) => (rows[id] && rows[id].kind !== "child" ? rows[id].workspaceId : null));
  if (workspaceId === null) return `@${name}`;
  return <Mention name={name} picture={<Portrait sessionId={id} />} onPress={() => openSession(workspaceId, id)} />;
}
