import type { ReactNode } from "react";
import { AppTile } from "../../../kit/AppRow";
import { Mark } from "../../../kit/Mark";
import { Thing } from "../../../kit/Thing";
import type { MachineNow } from "../../../state/machineList";
import { MachineTile } from "../machines/MachineTile";
import { Net } from "../network/Net";

const Line = ({ wide }: { wide: number }) => <span style={{ width: wide }} className="block h-1 rounded-full bg-[color-mix(in_srgb,var(--t1)_13%,transparent)]" />;
const Said = ({ by, children }: { by: string; children: ReactNode }) => (
  <span className="flex items-start gap-1.5">
    <Mark provider={by} size={10} />
    <span className="flex flex-col gap-1 pt-[3px]">{children}</span>
  </span>
);

/** The person's phone with their machines around it, and what is on those where there are few. `apart`: it does not reach them yet. */
export function PhoneArt({ machines, apart = false }: { machines: readonly MachineNow[]; apart?: boolean }) {
  const tiles = machines.slice(0, 6).map(({ id, local, standing }) => <MachineTile key={id} local={local} off={standing === "off"} size={44} />);
  const things = (["chats", "terminal", "library", "browser"] as const).map((name) => (
    <AppTile key={name} size={32}>
      <Thing name={name} size={20} />
    </AppTile>
  ));
  return <Net around={[...tiles, ...things]} apart={apart} middle={<PhoneShape />} />;
}

/** One, with a chat on it. */
const PhoneShape = () => (
  <span className="flex h-46 w-[94px] flex-col rounded-[18px] bg-[#46506a] p-[3px] shadow-float">
    <span className="relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-[15px] bg-(--sheet) px-2 pt-6 pb-2">
      <span className="absolute top-2 left-1/2 h-1.5 w-6 -translate-x-1/2 rounded-full bg-[#46506a]" />
      <span className="flex w-12 flex-col gap-1 self-end rounded-r2 bg-on p-1.5">
        <Line wide={36} />
        <Line wide={22} />
      </span>
      <Said by="claude">
        <Line wide={50} />
        <Line wide={42} />
        <Line wide={28} />
      </Said>
      <span className="flex w-10 flex-col self-end rounded-r2 bg-on p-1.5">
        <Line wide={28} />
      </span>
      <Said by="codex">
        <Line wide={46} />
        <Line wide={30} />
      </Said>
      <span className="mt-auto h-4 flex-none rounded-full shadow-lift" />
    </span>
  </span>
);
