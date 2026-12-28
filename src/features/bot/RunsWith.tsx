import { useEffect } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { Icon } from "../../kit/Icon";
import { Logo } from "../../kit/Logo";
import { FIELD } from "../../kit/popup";
import { envOfSession } from "../../lib/client/registry";
import { crewHost } from "../../lib/host";
import { iconSrc } from "../../lib/icons";
import { keepConnectors, keeperOf, useConnectors } from "../../state/connectors";
import { machineIcon, machineName } from "../../state/machines";
import { readAgent, useChoice } from "../../state/models";
import { useSessions } from "../../state/sessions";
import { Labelled } from "../newBot/Labelled";
import { ModelField } from "../newBot/ModelField";
import { PermissionsField } from "../newBot/PermissionsField";
import { goToConnectors } from "./go";
import type { Running } from "./useRunning";

const MENU = ahead(() => import("./Models"));
/** How many logos are shown. */
const LOGOS = 5;

/** What it runs with: its model, what it may do without asking, where it is, which stays, and what it can use. */
export function RunsWith({ sessionId, running: { change }, disabled }: { sessionId: string; running: Running; disabled: boolean }) {
  const env = envOfSession(sessionId);
  const choice = useChoice(sessionId);
  useAhead(MENU);
  useEffect(() => readAgent(env, choice.provider), [env, choice.provider]);
  return (
    <div role="group" aria-label="Runs with" className="grid grid-cols-2 gap-x-3 gap-y-5">
      <Labelled name="Model">
        <ModelField envId={env} choice={choice} disabled={disabled} menu={(onDone) => <MENU.Part sessionId={sessionId} onChange={change} onDone={onDone} />} />
      </Labelled>
      <Labelled name="Permissions">
        <PermissionsField value={choice.autonomy} disabled={disabled} onChange={(autonomy) => change((held) => ({ ...held, autonomy }))} />
      </Labelled>
      <Labelled name="Machine">
        <span title={machineName(env)} className="flex h-8 min-w-0 items-center gap-2 text-t2">
          <Icon name={machineIcon(env)} size={15} className="flex-none text-quiet" />
          <span className="truncate">{machineName(env)}</span>
        </span>
      </Labelled>
      <Labelled name="Connectors">
        <Connectors sessionId={sessionId} env={env} />
      </Labelled>
    </div>
  );
}

/** They are its workspace's, so they are changed there. */
function Connectors({ sessionId, env }: { sessionId: string; env: string }) {
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const accounts = useConnectors((state) => state[keeperOf(env)]?.list);
  useEffect(() => keepConnectors(env), [env]);
  const on = accounts?.filter(({ workspaces }) => workspaces === null || workspaces.includes(workspaceId)) ?? [];
  const names = on.map(({ connector }) => connector).join(", ");
  return (
    <button type="button" aria-label={`Connectors: ${names || "None"}`} title={names || undefined} className={`${FIELD} w-full`} onClick={() => goToConnectors(workspaceId, env)}>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {on.slice(0, LOGOS).map(({ id, connector, logo }) => (
          <Logo key={id} name={connector} image={logo && iconSrc(logo, crewHost() !== undefined)} size={15} />
        ))}
        {on.length > LOGOS && <span className="text-small text-t3">+{on.length - LOGOS}</span>}
        {accounts && on.length === 0 && <span className="text-t3">None</span>}
      </span>
      <Icon name="chevron-right" size={14} className="flex-none text-t3" />
    </button>
  );
}
