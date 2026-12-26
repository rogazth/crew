import { AccessChip as Chip } from "../../../kit/AccessChip";
import { choose, useChoice } from "../../../state/models";

type AccessChipProps = { sessionId: string; disabled: boolean; open: boolean; onOpen: (open: boolean) => void };

/** A change is applied at once. */
export function AccessChip({ sessionId, disabled, open, onOpen }: AccessChipProps) {
  const { autonomy } = useChoice(sessionId);
  return <Chip value={autonomy} disabled={disabled} open={open} onOpen={onOpen} onChange={(next) => void choose(sessionId, (choice) => ({ ...choice, autonomy: next }))} />;
}
