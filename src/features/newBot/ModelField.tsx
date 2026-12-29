import { Popover } from "@base-ui/react/popover";
import { Suspense, useState, type ReactNode } from "react";
import { closesBehind } from "../../kit/closesBehind";
import { DrawerHead } from "../../kit/DrawerHead";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { FIELD, FIELD_MORE, POPUP, placed } from "../../kit/popup";
import { effortOf, EFFORTS, modelLabel, modelOf, providerName, type Choice } from "../../lib/models";
import { agentsOn, useAgents } from "../../state/models";

type ModelFieldProps = { envId: string; choice: Choice; disabled: boolean; /** All that can be chosen, and what to do once it is. */ menu: (onDone: () => void) => ReactNode };

/** Who answers, and how hard it thinks. */
export function ModelField({ envId, choice, disabled, menu }: ModelFieldProps) {
  const [open, setOpen] = useState(false);
  const listed = useAgents((state) => agentsOn(state, envId).listed);
  const { provider, model, effort } = choice;
  const name = modelLabel(provider, model, listed);
  const hard = effortOf(provider, modelOf(provider, model, listed), effort);
  const level = hard && EFFORTS[hard];
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger disabled={disabled} aria-label={`Model: ${providerName(provider)} ${name}${level ? `, ${level} effort` : ""}`} title={`${providerName(provider)} ${name}`} className={`${FIELD} w-full`}>
        <span className="flex-none">
          <Mark provider={provider} />
        </span>
        <span className="flex min-w-0 flex-1 gap-1.5">
          <span className="truncate">{name}</span>
          {level && <span className="flex-none text-t3">{level}</span>}
        </span>
        <Icon name="chevron-down" size={14} className={FIELD_MORE} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placed()} align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <Popover.Popup ref={closesBehind} aria-label="Model and effort" className={`${POPUP} w-62 p-0!`}>
            <DrawerHead />
            <Suspense fallback={<div className="h-72" />}>{menu(() => setOpen(false))}</Suspense>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
