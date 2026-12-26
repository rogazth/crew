import { useEffect } from "react";
import { ModelMenu } from "../../kit/ModelMenu";
import { envOfSession } from "../../lib/client/registry";
import type { Choice } from "../../lib/models";
import { agentsOn, readAgents, useAgents, useChoice, useModelRows } from "../../state/models";

type ModelsProps = { sessionId: string; onChange: (change: (choice: Choice) => Choice) => void; onDone: () => void };

/** Every model it can go on with. */
export default function Models({ sessionId, onChange, onDone }: ModelsProps) {
  const env = envOfSession(sessionId);
  const rows = useModelRows(sessionId);
  const choice = useChoice(sessionId);
  const listed = useAgents((state) => agentsOn(state, env).listed);
  useEffect(() => void readAgents(env), [env]);
  return <ModelMenu rows={rows} choice={choice} listed={listed} onChange={onChange} onDone={onDone} />;
}
