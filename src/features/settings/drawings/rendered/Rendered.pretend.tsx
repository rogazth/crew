import type { DrawingName } from "../Drawing";
import { Front } from "./Front.pretend";
import { useMade } from "./looks.pretend";
import { Soft } from "./Soft.pretend";

/** A drawing in the way that is chosen. */
export function Rendered({ of }: { of: DrawingName }) {
  const front = useMade((state) => state.made === "front");
  return front ? <Front of={of} /> : <Soft of={of} />;
}
