import type { AgentConnector } from "../../../lib/agentConnectors";
import { connectorsNow, useAgentConnectors } from "../../../state/agentConnectors";

/** What the agents have from their own setup, of what is looked for. */
export function useAgentRows(query: string): AgentConnector[] {
  const copies = useAgentConnectors((state) => state.copies);
  const known = useAgentConnectors((state) => state.known);
  const ready = useAgentConnectors((state) => state.ready);
  const wanted = query.trim().toLowerCase();
  return ready ? connectorsNow({ copies, known }).filter(({ name }) => name.toLowerCase().includes(wanted)) : [];
}
