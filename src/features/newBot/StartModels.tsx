import { useEffect } from "react";
import { ModelMenu } from "../../kit/ModelMenu";
import type { Choice } from "../../lib/models";
import { agentsOn, readAgents, useAgents, useStartRows } from "../../state/models";

type StartModelsProps = { envId: string; choice: Choice; onChoose: (change: (choice: Choice) => Choice) => void; onDone: () => void };

/** Every model a bot can start with on a machine. */
export default function StartModels({ envId, choice, onChoose, onDone }: StartModelsProps) {
  const rows = useStartRows(envId, choice.provider);
  const listed = useAgents((state) => agentsOn(state, envId).listed);
  useEffect(() => void readAgents(envId), [envId]);
  return <ModelMenu rows={rows} choice={choice} listed={listed} onChange={onChoose} onDone={onDone} />;
}
