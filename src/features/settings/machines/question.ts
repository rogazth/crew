import { LOCAL } from "../../../lib/client/registry";
import { useCan } from "../../../state/machineCan";
import { machineName } from "../../../state/machines";
import { useAdding } from "../../../state/machineAdding";
import { usePhoneStep } from "../../../state/phoneAdding";
import { useChoices } from "./choices";

/** What the step that is open asks or says, which is the dialog's title. Null where it is said under a drawing or a code. */
export function useQuestion(): string | null {
  const { stage, net, target, trouble } = useAdding();
  const { machine, none } = useChoices();
  const step = usePhoneStep();
  const able = useCan("phone_status", step?.door ?? LOCAL);
  if (step) return step.done ? null : able ? `Setting up ${step.phone.name}` : `Update ${machineName(step.door)} first`;
  if (stage === "choose") return net && (net.state !== "running" || none) ? null : machine ? "Which machine?" : "Which device?";
  if (stage === "setup") return trouble ? trouble.title : `Setting up ${target?.name ?? "it"}`;
  return null;
}
