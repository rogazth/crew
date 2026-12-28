import { useMachinesSeen } from "../../../state/machineList";
import { useAdding } from "../../../state/machineAdding";
import { Net } from "../network/Net";
import { TileOf } from "./ChooseStep";
import { MachineTile } from "./MachineTile";

/** The new one, in the middle of those the person has. `live`: it is still being joined to them. */
export function Joined({ os, live = false }: { os: string; live?: boolean }) {
  const made = useAdding((state) => state.made?.id);
  const others = useMachinesSeen().filter(({ id }) => id !== made);
  return <Net snug live={live} middle={<TileOf os={os} size={60} />} around={others.map(({ id, local, standing }) => <MachineTile key={id} local={local} off={standing === "off"} size={40} />)} />;
}
