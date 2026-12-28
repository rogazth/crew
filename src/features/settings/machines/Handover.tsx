import { AppTile } from "../../../kit/AppRow";
import { Icon } from "../../../kit/Icon";
import { Logo } from "../../../kit/Logo";
import { Tag } from "../../../kit/Tag";
import { keeperOf, useConnectors } from "../../../state/connectors";
import { LOCAL } from "../../../lib/client/registry";
import { crewHost } from "../../../lib/host";
import { iconSrc } from "../../../lib/icons";
import type { MachineNow } from "../../../state/machineList";
import { MachineTile } from "./MachineTile";
import "../network/net.css";
import "./handover.css";

const NONE: never[] = [];

/** What goes from one machine to the other: the connectors, over the line between them. */
export function Handover({ from, to, state }: { from: MachineNow; to: MachineNow; state: "asked" | "going" | "stuck" | "done" }) {
  const list = useConnectors((all) => all[keeperOf(LOCAL)]?.list) ?? NONE;
  const logos = [...new Map(list.flatMap(({ connector, logo }) => (logo ? [[connector, logo] as const] : [])))].slice(0, 3);
  const done = state === "done";
  return (
    <span aria-hidden data-live={state === "going" || undefined} data-at={state} className="net handover relative flex w-85 max-w-full items-start justify-between px-4 pt-1">
      <svg viewBox="0 0 200 2" preserveAspectRatio="none" fill="none" className="absolute inset-x-22 top-8 h-0.5">
        <path d="M0 1H200" className="net-line" pathLength={1} />
        <path d="M0 1H200" className="net-goes" pathLength={1} />
      </svg>
      <End machine={from} central={!done} />
      <span className="handover-goes absolute top-8 flex">
        {logos.map(([name, logo]) => (
          <span key={name} className="-mx-1">
            <AppTile size={32}>
              <Logo name={name} image={iconSrc(logo, crewHost() !== undefined)} size={18} />
            </AppTile>
          </span>
        ))}
        {logos.length === 0 && (
          <AppTile size={32}>
            <Icon name="connectors" size={17} />
          </AppTile>
        )}
      </span>
      <End machine={to} central={done} />
    </span>
  );
}

const End = ({ machine: { name, local, standing }, central }: { machine: MachineNow; central: boolean }) => (
  <span className="flex w-24 flex-col items-center gap-2">
    <MachineTile local={local} off={standing === "off"} size={56} />
    <span className="max-w-full truncate font-medium text-t1">{name}</span>
    <span className={`transition-opacity duration-240 ${central ? "" : "opacity-0"}`}>
      <Tag>Central</Tag>
    </span>
  </span>
);
