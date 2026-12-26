import { useEffect } from "react";
import { ModelMenu as Menu } from "../../../kit/ModelMenu";
import { envOfSession } from "../../../lib/client/registry";
import { agentsOn, choose, readAgents, useAgents, useChoice, useModelRows } from "../../../state/models";

/** Every model the chat can go on with. */
export default function ModelMenu({ sessionId, onDone }: { sessionId: string; onDone: () => void }) {
  const env = envOfSession(sessionId);
  const rows = useModelRows(sessionId);
  const choice = useChoice(sessionId);
  const listed = useAgents((state) => agentsOn(state, env).listed);
  useEffect(() => void readAgents(env), [env]);
  return <Menu rows={rows} choice={choice} listed={listed} onChange={(change) => void choose(sessionId, change)} onDone={onDone} />;
}
