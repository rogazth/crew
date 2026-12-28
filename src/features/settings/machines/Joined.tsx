import type { ReactNode } from "react";
import { useMachinesSeen } from "../../../state/machineList";
import { usePhones } from "../../../state/phones";
import { Net } from "../network/Net";
import { MachineTile, PhoneTile } from "./MachineTile";

/** The new one, in the middle of those the person has. `live`: it is still being joined to them. `but`: the new one, if it is among them already. */
export function Joined({ middle, but, live = false }: { middle: ReactNode; but?: string | undefined; live?: boolean }) {
  const machines = useMachinesSeen().filter(({ id }) => id !== but);
  const phones = usePhones().phones.filter(({ id }) => id !== but);
  return (
    <Net
      snug
      live={live}
      middle={middle}
      around={[...machines.map(({ id, local, standing }) => <MachineTile key={id} local={local} off={standing === "off"} size={40} />), ...phones.map(({ id, on }) => <PhoneTile key={id} off={!on} size={40} />)]}
    />
  );
}
