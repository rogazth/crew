import { BigCard, BigCards } from "../../kit/BigCard";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { ListPage } from "../../kit/ListPage";
import { Switch } from "../../kit/Switch";
import { followsClock, planOf, planSaid } from "../../lib/schedule";
import { zoneSaid } from "../../lib/time";
import { machineName } from "../../state/machines";
import { standingOfList } from "../../state/machineLists";
import { reloadRoutines, turnRoutine, useRoutines, useRoutinesAsked } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { goInside, NEW, subviewOf, useSubviews, wasInside } from "../../state/subviews";

export function RoutineList({ workspaceId }: { workspaceId: string }) {
  const machines = useRoutines((state) => state.lists[workspaceId]);
  const noBots = useSessions((state) => state.lists[workspaceId]?.bots.length === 0);
  const back = useSubviews((state) => wasInside(state, workspaceId, "routines"));
  return (
    <ListPage
      title="Routines"
      add={
        <Button look="main" small icon="plus" onClick={() => goInside(workspaceId, "routines", NEW)}>
          New routine
        </Button>
      }
      standing={standingOfList(machines)}
      lead={<Icon name="routines" size={20} />}
      none="No routines yet"
      why={noBots ? "A bot runs them, and this workspace has none" : null}
      off={(machines ?? []).filter(({ state }) => state === "off").map(({ envId }) => machineName(envId))}
      back={back}
      onRetry={reloadRoutines}
    >
      <BigCards label="Routines">
        {machines?.flatMap(({ envId, state, ids }) =>
          ids.map((id) => <RoutineCard key={id} id={id} workspaceId={workspaceId} machine={machines.length > 1 ? machineName(envId) : null} off={state === "off"} />),
        )}
      </BigCards>
    </ListPage>
  );
}

/** `machine`: where it is, when there is more than one to be on. */
function RoutineCard({ id, workspaceId, machine, off }: { id: string; workspaceId: string; machine: string | null; off: boolean }) {
  const routine = useRoutines((state) => state.rows[id]);
  const problem = useRoutinesAsked((state) => state.problems[id]);
  const from = useSubviews((state) => subviewOf(state, workspaceId, "routines").from === id);
  if (!routine) return null;
  const { name, enabled, schedule, timeZone } = routine;
  const plan = planOf(schedule);
  const zone = followsClock(plan) ? zoneSaid(timeZone) : null;
  return (
    <BigCard
      name={name}
      facts={[planSaid(plan), ...(zone ? [zone] : []), ...(machine ? [machine] : [])]}
      problem={problem}
      off={!enabled || off}
      from={from}
      onOpen={() => goInside(workspaceId, "routines", id)}
    >
      <Switch label={name} on={enabled} disabled={off} onChange={(on) => void turnRoutine(workspaceId, id, on)} />
    </BigCard>
  );
}
