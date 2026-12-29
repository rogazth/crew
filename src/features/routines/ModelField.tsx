import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { closesBehind } from "../../kit/closesBehind";
import { DrawerHead } from "../../kit/DrawerHead";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { ModelMenu } from "../../kit/ModelMenu";
import { FIELD, FIELD_MORE, POPUP, placed } from "../../kit/popup";
import { effortOf, EFFORTS, modelLabel, modelOf, providerName, type Choice } from "../../lib/models";
import { agentsOn, readAgent, readAgents, useAgents, useStartRows } from "../../state/models";

type ModelFieldProps = { envId: string; choice: Choice; locked: boolean; onChoose: (choice: Choice) => void };

/** Who answers in a new session, and how hard it thinks. */
export function ModelField({ envId, choice, locked, onChoose }: ModelFieldProps) {
  const [open, setOpen] = useState(false);
  const { provider, model, effort } = choice;
  const listed = useAgents((state) => agentsOn(state, envId).listed);
  const rows = useStartRows(envId, provider);
  useEffect(() => readAgent(envId, provider), [envId, provider]);
  const name = modelLabel(provider, model, listed);
  const hard = effortOf(provider, modelOf(provider, model, listed), effort);
  const level = hard && EFFORTS[hard];
  const turn = (next: boolean) => {
    if (next) void readAgents(envId);
    setOpen(next);
  };
  return (
    <Popover.Root open={open} onOpenChange={turn}>
      <Popover.Trigger disabled={locked} aria-label={`Model: ${providerName(provider)} ${name}${level ? `, ${level} effort` : ""}`} title={`${providerName(provider)} ${name}`} className={`${FIELD} flex-1`}>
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
            <ModelMenu rows={rows} choice={choice} listed={listed} noSpeed onChange={(change) => onChoose(change(choice))} onDone={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
