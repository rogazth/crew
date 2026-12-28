import { useCentral } from "../../../state/centralMove";
import { useMachinesSeen } from "../../../state/machineList";

/** The name of the main computer while it is off, for phones go through it. Null while it is not. */
export function useMainOff(): string | null {
  const central = useCentral();
  const main = useMachinesSeen().find(({ id }) => id === central);
  return main?.standing === "off" ? main.name : null;
}
