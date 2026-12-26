import { useEffect, useState } from "react";
import { AccessChip } from "../../kit/AccessChip";
import { ahead, useAhead } from "../../kit/ahead";
import { Chip } from "../../kit/Chip";
import { Icon } from "../../kit/Icon";
import { Logo } from "../../kit/Logo";
import { ModelChip } from "../../kit/ModelChip";
import { envOfSession } from "../../lib/client/registry";
import { crewHost } from "../../lib/host";
import { iconSrc } from "../../lib/icons";
import type { Choice } from "../../lib/models";
import { useChatMachine } from "../../state/chatMachine";
import { useComposing } from "../../state/composer";
import { keepConnectors, keeperOf, useConnectors } from "../../state/connectors";
import { machineIcon, machineName } from "../../state/machines";
import { agentsOn, choose, readAgent, useAgents, useChoice } from "../../state/models";
import { useSessions } from "../../state/sessions";
import { openSettings } from "../../state/settings";
import { Part } from "./Part";

const MENU = ahead(() => import("./Models"));
/** How many logos are shown. */
const LOGOS = 5;

/** What it runs with, in one line: its model, what it may do without asking, where it is and what it can use. A change is made at once. */
export function RunsWith({ sessionId }: { sessionId: string }) {
  const env = envOfSession(sessionId);
  const choice = useChoice(sessionId);
  const listed = useAgents((state) => agentsOn(state, env).listed);
  const off = useChatMachine(sessionId) !== null;
  const [open, setOpen] = useState<"model" | "access" | null>(null);
  // What goes wrong is said by the chat too: here, once something was changed from here.
  const [tried, setTried] = useState(false);
  const problem = useComposing((state) => (tried ? state.problems[sessionId] : null));
  useAhead(MENU);
  useEffect(() => readAgent(env, choice.provider), [env, choice.provider]);
  const change = (to: (choice: Choice) => Choice) => {
    setTried(true);
    void choose(sessionId, to);
  };
  return (
    <Part name="Runs with">
      {/* What the first one says starts where the rest of the page does. */}
      <div className="-mx-2 flex flex-wrap items-center gap-x-0.5 gap-y-1">
        <ModelChip choice={choice} listed={listed} disabled={off} open={open === "model"} onOpen={(on) => setOpen(on ? "model" : null)} align="start">
          <MENU.Part sessionId={sessionId} onChange={change} onDone={() => setOpen(null)} />
        </ModelChip>
        <AccessChip value={choice.autonomy} disabled={off} open={open === "access"} onOpen={(on) => setOpen(on ? "access" : null)} onChange={(autonomy) => change((held) => ({ ...held, autonomy }))} />
        <span title={`It works on ${machineName(env)}`} className="flex h-7 min-w-0 items-center gap-1.5 px-2 text-t2">
          <Icon name={machineIcon(env)} size={14} />
          <span className="truncate">{machineName(env)}</span>
        </span>
        <Connectors sessionId={sessionId} env={env} />
      </div>
      {problem && (
        <p role="alert" className="text-label text-bad">
          {problem}
        </p>
      )}
    </Part>
  );
}

/** They are its workspace's, so they are changed in Settings. */
function Connectors({ sessionId, env }: { sessionId: string; env: string }) {
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const accounts = useConnectors((state) => state[keeperOf(env)]?.list);
  useEffect(() => keepConnectors(env), [env]);
  if (!accounts) return null;
  const on = accounts.filter(({ workspaces }) => workspaces === null || workspaces.includes(workspaceId));
  return (
    <Chip title="Connectors" aria-label="Connectors" onClick={() => openSettings("connectors", env)} picture={on.length === 0 && <Icon name="connectors" size={14} />}>
      {on.length === 0 ? "Connectors" : on.slice(0, LOGOS).map(({ id, connector, logo }) => <Logo key={id} name={connector} image={logo && iconSrc(logo, crewHost() !== undefined)} size={15} />)}
    </Chip>
  );
}
