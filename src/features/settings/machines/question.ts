import { useAdding } from "../../../state/machineAdding";
import { useChoices } from "./choices";

/** What the step that is open asks or says, which is the dialog's title. Null where it is said under a drawing. */
export function useQuestion(): string | null {
  const { stage, net, target, trouble } = useAdding();
  const { none } = useChoices();
  if (stage === "choose") return net && (net.state !== "running" || none) ? null : "Which computer?";
  if (stage === "setup") return trouble ? trouble.title : `Setting up ${target?.name ?? "it"}`;
  return null;
}
