import { useEffect } from "react";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Spinner } from "../../kit/Signal";
import { runSaid } from "../../lib/routines";
import { newPlan, planOf, planSaid, type Plan } from "../../lib/schedule";
import { useChatMachine } from "../../state/chatMachine";
import { openOver } from "../../state/profiles";
import { useRoutines, useRoutinesAsked, watchRuns, type RoutineForm } from "../../state/routines";
import { goBack, goInside, NEW, subviewOf, useSubviews } from "../../state/subviews";
import { Line } from "./Line";
import { Part } from "./Part";
import { Starts } from "../../kit/Starts";

type WorksProps = { workspaceId: string; sessionId: string };

/** Opens one of its routines in their own place, or one to be made that is already this bot's. What was typed there and not saved is asked about first. */
function openRoutine(workspaceId: string, sessionId: string, id: string, plan?: Partial<Plan>) {
  if (subviewOf(useSubviews.getState(), workspaceId, "routines").edit) goBack(workspaceId, "routines");
  else goInside(workspaceId, "routines", id, id === NEW ? ({ bot: sessionId, plan: { ...newPlan(), ...plan } } satisfies Partial<RoutineForm>) : null);
  openOver(workspaceId, sessionId, "routines");
}

/** What it does by itself, and what came of it the last time. */
export function Works({ workspaceId, sessionId }: WorksProps) {
  const machines = useRoutines((state) => state.lists[workspaceId]);
  const mine = useRoutines((state) => (state.lists[workspaceId] ?? []).flatMap(({ ids }) => ids.filter((id) => state.rows[id]?.sessionId === sessionId)).join(" "));
  const off = useChatMachine(sessionId) !== null;
  const ids = mine ? mine.split(" ") : [];
  const read = machines?.every(({ state }) => state !== "loading") ?? false;
  const add = (plan?: Partial<Plan>) => openRoutine(workspaceId, sessionId, NEW, plan);
  return (
    <Part
      name="Routines"
      add={
        read && (
          <Button small icon="plus" disabled={off} aria-label="Add a routine" onClick={() => add()}>
            Add
          </Button>
        )
      }
    >
      {ids.length > 0 ? (
        <Card role="list" aria-label="Its routines">
          {ids.map((id) => (
            <Routine key={id} id={id} onOpen={() => openRoutine(workspaceId, sessionId, id)} />
          ))}
        </Card>
      ) : (
        read &&
        !off && (
          <Starts
            label="Times it could work by itself"
            lines={[
              { name: "Every morning", icon: "history", go: () => add({ repeat: "day" }) },
              { name: "Every Monday", icon: "history", go: () => add({ repeat: "days", days: [1] }) },
              { name: "Once a month", icon: "history", go: () => add({ repeat: "month" }) },
            ]}
          />
        )
      )}
    </Part>
  );
}

function Routine({ id, onOpen }: { id: string; onOpen: () => void }) {
  const routine = useRoutines((state) => state.rows[id]);
  const runs = useRoutinesAsked((state) => state.runs[id]);
  useEffect(() => watchRuns(id), [id]);
  if (!routine) return null;
  const { name, enabled, schedule, timeZone } = routine;
  const plan = planOf(schedule);
  const last = runs?.list[0];
  const said = last && runSaid(last, runs.told, plan.repeat === "once" ? undefined : timeZone);
  return (
    <Line label={name} onPress={onOpen}>
      <span className="flex min-w-0 flex-1 flex-col py-2">
        <span className={`truncate leading-5 font-medium ${enabled ? "text-t1" : "text-t3"}`}>{name}</span>
        {said && <span className={`line-clamp-2 leading-5 wrap-anywhere ${said.word === "Failed" ? "text-bad" : "text-t2"}`}>{said.text}</span>}
        <span className="truncate text-small leading-5 text-t3">{[enabled ? planSaid(plan) : "Paused", said && last.status !== "running" && `last ran ${said.when.replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase())}`].filter(Boolean).join(", ")}</span>
      </span>
      {last?.status === "running" && (
        <span className="grid h-9 flex-none place-items-center">
          <Spinner />
        </span>
      )}
    </Line>
  );
}
