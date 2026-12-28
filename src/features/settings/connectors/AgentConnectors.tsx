import { AppGroup, AppRow, AppRows } from "../../../kit/AppRow";
import { ConnectorLogo } from "../../../kit/ConnectorLogo";
import { Icon } from "../../../kit/Icon";
import { isOff, isOnInCrew, type AgentConnector } from "../../../lib/agentConnectors";
import { providerName } from "../../../lib/models";
import { agentChoices } from "../../../state/agentConnectors";
import { goInSettings, useSettings } from "../../../state/settings";
import { AGENTS } from "./inside";
import { useLook } from "./look";

/** What the agents have from their own setup, after all there is of Crew's. */
export function AgentConnectors({ list }: { list: readonly AgentConnector[] }) {
  if (list.length === 0) return null;
  return (
    <AppGroup name="From your agents">
      <AppRows label="From your agents">
        {list.map((one) => (
          <AgentRow key={one.key} one={one} />
        ))}
      </AppRows>
    </AppGroup>
  );
}

function AgentRow({ one }: { one: AgentConnector }) {
  const on = isOnInCrew(one, agentChoices.useValue());
  const from = useLook((look) => look.from === AGENTS + one.key);
  const inside = useSettings((state) => state.inside);
  const live = one.copies.filter((copy) => !isOff(copy));
  const out = live.find(({ state }) => state === "needs_auth");
  const failed = live.find(({ state }) => state === "failed");
  const where = [...new Set(one.copies.map(({ provider }) => providerName(provider)))].join(", ");
  const line = !on ? "Off" : out ? `Signed out in ${providerName(out.provider)}` : failed ? `Not starting in ${providerName(failed.provider)}` : where;
  return (
    <AppRow logo={<ConnectorLogo name={one.name} logo={one.registry?.iconUrl ?? null} />} name={one.name} line={line} bad={on && !out && failed !== undefined} off={!on} from={from && inside === null} onOpen={() => goInSettings(AGENTS + one.key)}>
      <span className="grid size-7 place-items-center">
        <Icon name="chevron-right" size={14} className="text-faint" />
      </span>
    </AppRow>
  );
}
