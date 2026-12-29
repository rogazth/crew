import { Popover } from "@base-ui/react/popover";
import { Suspense, type ReactNode } from "react";
import { effortOf, EFFORTS, modelLabel, modelOf, providerName, speedOf, type Choice, type Listed } from "../lib/models";
import { Chip } from "./Chip";
import { DrawerHead } from "./DrawerHead";
import { Icon } from "./Icon";
import { Mark } from "./Mark";
import { POPUP, placed } from "./popup";

type ModelChipProps = {
  choice: Choice;
  /** What the machine it runs on says of its models. */
  listed: Listed;
  disabled?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  side?: "top" | "bottom";
  align?: "start" | "end";
  /** The menu (ModelMenu), which may come later. */
  children: ReactNode;
};

/** Who answers, and how hard it thinks. */
export function ModelChip({ choice: { provider, model, effort, serviceTier }, listed, disabled = false, open, onOpen, side = "top", align = "end", children }: ModelChipProps) {
  const name = modelLabel(provider, model, listed);
  const running = modelOf(provider, model, listed);
  const hard = effortOf(provider, running, effort);
  const speed = speedOf(running, serviceTier);
  const level = hard && EFFORTS[hard];
  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger
        disabled={disabled}
        render={<Chip aria-label={`Model: ${providerName(provider)} ${name}${level ? `, ${level} effort` : ""}${speed ? `, ${speed}` : ""}`} title={`${providerName(provider)} ${name}`} picture={<Mark provider={provider} />} />}
      >
        <span className="truncate font-medium text-t1">{name}</span>
        {level && <span className="flex-none text-t3 @max-[420px]:hidden">{level}</span>}
        {speed && <span className="flex-none text-t3 @max-[420px]:hidden">{speed}</span>}
        <Icon name="chevron-down" size={13} className="text-t3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placed()} side={side} align={align} sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Popover.Popup aria-label="Model and effort" className={`${POPUP} w-62 p-0!`}>
            <DrawerHead />
            <Suspense fallback={<div className="h-72" />}>{children}</Suspense>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
