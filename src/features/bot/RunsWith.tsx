import { useEffect, useState } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { Problem } from "../../kit/Form";
import { Icon } from "../../kit/Icon";
import { envOfSession } from "../../lib/client/registry";
import type { Choice } from "../../lib/models";
import { machineIcon, machineName, useMachinesToChoose } from "../../state/machines";
import { readAgent, useChoice } from "../../state/models";
import { Labelled } from "../newBot/Labelled";
import { ModelField } from "../newBot/ModelField";
import { PermissionsField } from "../newBot/PermissionsField";
import type { Running } from "./useRunning";

const MENU = ahead(() => import("./Models"));

type RunsWithProps = { workspaceId: string; sessionId: string; running: Running; disabled: boolean };

/** What it runs with: its model, what it may do without asking, and its machine where there are several, which stays. */
export function RunsWith({ workspaceId, sessionId, running: { problem, change }, disabled }: RunsWithProps) {
  const env = envOfSession(sessionId);
  const choice = useChoice(sessionId);
  const several = useMachinesToChoose(workspaceId, env) !== null;
  // What went wrong is said under the one that was changed.
  const [last, setLast] = useState<"model" | "permissions">("model");
  const changeModel = (to: (choice: Choice) => Choice) => {
    setLast("model");
    change(to);
  };
  useAhead(MENU);
  useEffect(() => readAgent(env, choice.provider), [env, choice.provider]);
  return (
    <div role="group" aria-label="Runs with" className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Labelled name="Model">
        <ModelField envId={env} choice={choice} disabled={disabled} menu={(onDone) => <MENU.Part sessionId={sessionId} onChange={changeModel} onDone={onDone} />} />
        {problem && last === "model" && <Problem>{problem}</Problem>}
      </Labelled>
      <Labelled name="Permissions">
        <PermissionsField
          value={choice.autonomy}
          disabled={disabled}
          onChange={(autonomy) => {
            setLast("permissions");
            change((held) => ({ ...held, autonomy }));
          }}
        />
        {problem && last === "permissions" && <Problem>{problem}</Problem>}
      </Labelled>
      {several && (
        <Labelled name="Machine">
          <span title={machineName(env)} className="flex h-8 min-w-0 items-center gap-2 text-t2">
            <Icon name={machineIcon(env)} size={15} className="flex-none text-quiet" />
            <span className="truncate">{machineName(env)}</span>
          </span>
        </Labelled>
      )}
    </div>
  );
}
