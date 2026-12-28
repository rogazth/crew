import { BigCard, BigCards } from "../../kit/BigCard";
import { Button } from "../../kit/Button";
import { ListPage } from "../../kit/ListPage";
import { Thing } from "../../kit/Thing";
import type { Service } from "../../lib/services";
import { useAway } from "../../state/away";
import { machineName, wakeMachines } from "../../state/machines";
import { standingOfList } from "../../state/machineLists";
import { reloadServices, useServices } from "../../state/services";
import { goInside, NEW, placeLeft, subviewOf, useSubviews, wasInside } from "../../state/subviews";
import { RunControl } from "./RunControl";
import { shownSpots, useRunProblem, useSpots } from "./runs";

export function ServiceList({ workspaceId }: { workspaceId: string }) {
  const machines = useServices((state) => state.lists[workspaceId]);
  const off = useAway((machines ?? []).filter(({ state }) => state === "off").map(({ envId }) => envId));
  const back = useSubviews((state) => wasInside(state, workspaceId, "services"));
  return (
    <ListPage
      title="Services"
      of={placeLeft(workspaceId, "services")}
      add={
        <Button look="main" icon="plus" onClick={() => goInside(workspaceId, "services", NEW)}>
          New service
        </Button>
      }
      standing={standingOfList(machines)}
      lead={<Thing name="services" size={30} />}
      none="No services yet"
      off={off}
      back={back}
      onRetry={reloadServices}
      onWake={() => wakeMachines(workspaceId)}
    >
      <BigCards label="Services">
        {machines?.flatMap(({ envId, state, ids }) => ids.map((id) => <ServiceCard key={id} id={id} machine={machines.length > 1 ? machineName(envId) : null} off={state === "off"} />))}
      </BigCards>
    </ListPage>
  );
}

function ServiceCard({ id, ...rest }: { id: string; machine: string | null; off: boolean }) {
  const service = useServices((state) => state.rows[id]);
  return service ? <Card service={service} {...rest} /> : null;
}

/** `machine`: where it is, when there is more than one to be on. */
function Card({ service, machine, off }: { service: Service; machine: string | null; off: boolean }) {
  const { id, workspaceId, name } = service;
  const shown = shownSpots(useSpots(service));
  const problem = useRunProblem(service);
  const from = useSubviews((state) => subviewOf(state, workspaceId, "services").from === id);
  // The main folder is the usual, and says nothing.
  const word = shown.length > 1 ? `${shown.length} places` : shown[0] && shown[0].place !== null ? shown[0].name : null;
  return (
    <BigCard
      name={name}
      picture={<Thing name="services" size={20} />}
      word={word}
      facts={machine ? [machine] : []}
      failed={shown.some(({ standing }) => standing === "failed")}
      problem={problem}
      off={shown.length === 0 || off}
      from={from}
      onOpen={() => goInside(workspaceId, "services", id)}
    >
      <RunControl service={service} disabled={off} />
    </BigCard>
  );
}
