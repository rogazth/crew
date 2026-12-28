import { useEffect } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { Icon } from "../../kit/Icon";
import { MenuPick } from "../../kit/Menu";
import type { Choice } from "../../lib/models";
import { machineIcon, useMachinesOf } from "../../state/machines";
import { agentProblemNow, readAgent } from "../../state/models";
import { Choose } from "./Choose";
import { Labelled } from "./Labelled";
import { ModelField } from "./ModelField";
import { PermissionsField } from "./PermissionsField";

const MENU = ahead(() => import("./StartModels"));

type RunsWithProps = {
  workspaceId: string;
  envId: string;
  choice: Choice;
  disabled: boolean;
  onChoose: (change: (choice: Choice) => Choice) => void;
  onMachine: (envId: string) => void;
};

/** What a bot runs with, in one line: its model, what it may do without asking, and its machine where there are several. */
export function RunsWith({ workspaceId, envId, choice, disabled, onChoose, onMachine }: RunsWithProps) {
  const machines = useMachinesOf(workspaceId);
  const { provider } = choice;
  useAhead(MENU);
  useEffect(() => {
    readAgent(envId, provider);
    // Back from putting it right, as signing in to it.
    const look = () => void agentProblemNow(envId, provider);
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [envId, provider]);
  const machine = machines.find(({ id }) => id === envId);
  const several = machines.length > 1;
  return (
    <div role="group" aria-label="Runs with" className={`grid gap-3 ${several ? "grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)]" : "grid-cols-2"}`}>
      <Labelled name="Model">
        <ModelField envId={envId} choice={choice} disabled={disabled} menu={(onDone) => <MENU.Part envId={envId} choice={choice} onChoose={onChoose} onDone={onDone} />} />
      </Labelled>
      <Labelled name="Permissions">
        <PermissionsField value={choice.autonomy} disabled={disabled} onChange={(autonomy) => onChoose((held) => ({ ...held, autonomy }))} />
      </Labelled>
      {several && (
        <Labelled name="Machine">
          <Choose label="Machine" now={machine?.name ?? ""} title={machine?.name} picture={<Icon name={machineIcon(envId)} size={15} />} disabled={disabled}>
            {machines.map(({ id, name, off }) => (
              <MenuPick key={id} on={id === envId} picture={<Icon name={machineIcon(id)} size={15} />} title={name} off={off} onClick={() => onMachine(id)}>
                {name}
              </MenuPick>
            ))}
          </Choose>
        </Labelled>
      )}
    </div>
  );
}
