import { BigCard } from "../../kit/BigCard";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { Switch } from "../../kit/Switch";
import { isRunning, lastRunOf, runsIn, type RoutineRun } from "../../lib/routines";
import { followsClock, planOf, planSaid } from "../../lib/schedule";
import { momentOf, zoneSaid } from "../../lib/time";
import { BotFace } from "../../state/BotFace";
import { machineName } from "../../state/machines";
import { turnRoutine, useRoutines, useRoutinesAsked } from "../../state/routines";
import { machineOf, turnSessionRoutine, useIsGone, useSessionRoutine } from "../../state/sessionRoutines";
import { goInside, subviewOf, useSubviews } from "../../state/subviews";
import { RunMarks } from "./LastRuns";
import { useMinute } from "./useMinute";

/** `several`: there is more than one machine to be on, so each says its own. */
type CardProps = { id: string; workspaceId: string; several: boolean };

/** What a card says of when it runs next. Its switch says that it does not. */
function useNext({ enabled, nextRunAt, schedule, timeZone }: { enabled: boolean; nextRunAt?: number | null; schedule: string; timeZone?: string }, last: RoutineRun["status"] | undefined): string | null {
  const now = useMinute();
  if (!enabled) return null;
  if (last === "running") return "Running now";
  return nextRunAt ? momentOf(nextRunAt, now, planOf(schedule).repeat === "once" ? undefined : timeZone) : null;
}

const useCameFrom = (workspaceId: string, id: string) => useSubviews((state) => subviewOf(state, workspaceId, "routines").from === id);

/** One of a bot's. `ofBot`: it is in the settings of that one, whose face is over it, and opens there. */
export function BotCard({ id, workspaceId, several, off, ofBot }: CardProps & { off: boolean; ofBot?: { from: boolean; onOpen: () => void } }) {
  const routine = useRoutines((state) => state.rows[id]!);
  const problem = useRoutinesAsked((state) => state.problems[id]);
  const from = useCameFrom(workspaceId, id);
  const { name, enabled, schedule, timeZone, sessionId } = routine;
  const last = lastRunOf(routine)?.status;
  const next = useNext(routine, last);
  const plan = planOf(schedule);
  const zone = followsClock(plan) ? zoneSaid(timeZone) : null;
  return (
    <BigCard
      name={name}
      {...(!ofBot && { picture: <BotFace sessionId={sessionId} size={20} /> })}
      recent={<RunMarks runs={runsIn(routine.runsJson)} />}
      failed={last === "error"}
      facts={[planSaid(plan), ...(zone ? [zone] : []), ...(several ? [machineName(routine.envId)] : [])]}
      next={off ? null : next}
      problem={problem}
      off={!enabled || off}
      from={ofBot?.from ?? from}
      onOpen={ofBot?.onOpen ?? (() => goInside(workspaceId, "routines", id))}
    >
      <Switch label={name} on={enabled} disabled={off} onChange={(on) => void turnRoutine(workspaceId, id, on)} />
    </BigCard>
  );
}

/** One no bot runs: its picture is that of a new session, or of who answers in the one it goes on with. */
export function SessionCard({ id, workspaceId, several }: CardProps) {
  const routine = useSessionRoutine(id)!;
  const problem = useRoutinesAsked((state) => state.problems[id]);
  const from = useCameFrom(workspaceId, id);
  const gone = useIsGone(id);
  const { name, enabled, schedule, chat, runs } = routine;
  const next = useNext(routine, isRunning(runs) ? "running" : undefined);
  return (
    <BigCard
      name={name}
      picture={<span className="grid size-5 place-items-center text-t2">{chat.kind === "new" ? <Icon name="new-session" /> : <Mark provider={chat.provider} />}</span>}
      recent={<RunMarks runs={runs} />}
      failed={gone || runs.find(({ status }) => status !== "skipped")?.status === "error"}
      facts={[planSaid(planOf(schedule)), ...(several ? [machineName(machineOf(routine))] : [])]}
      next={gone ? "Session deleted" : next}
      problem={problem}
      off={!enabled || gone}
      from={from}
      onOpen={() => goInside(workspaceId, "routines", id)}
    >
      <Switch label={name} on={enabled && !gone} disabled={gone} onChange={(on) => void turnSessionRoutine(id, on)} />
    </BigCard>
  );
}
