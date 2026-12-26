import { linkOf, LOCAL } from "../lib/client/registry";

/** Whether a machine can be asked now. `soon`: it is still being reached. */
export function machineAnswers(envId: string): "yes" | "soon" | "no" {
  const link = linkOf(envId);
  if (envId === LOCAL || (link?.status === "online" && !link.mismatch)) return "yes";
  return link?.status === "connecting" && !link.mismatch ? "soon" : "no";
}
