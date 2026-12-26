import { ahead, useAhead } from "../../../kit/ahead";
import { ModelChip as Chip } from "../../../kit/ModelChip";
import { envOfSession } from "../../../lib/client/registry";
import { agentsOn, useAgents, useChoice } from "../../../state/models";

const MENU = ahead(() => import("./ModelMenu"));

type ModelChipProps = { sessionId: string; disabled: boolean; open: boolean; onOpen: (open: boolean) => void };

export function ModelChip({ sessionId, disabled, open, onOpen }: ModelChipProps) {
  const choice = useChoice(sessionId);
  const listed = useAgents((state) => agentsOn(state, envOfSession(sessionId)).listed);
  useAhead(MENU);
  return (
    <Chip choice={choice} listed={listed} disabled={disabled} open={open} onOpen={onOpen}>
      <MENU.Part sessionId={sessionId} onDone={() => onOpen(false)} />
    </Chip>
  );
}
