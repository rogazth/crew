import { useEffect, useState } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { EditPage } from "../../kit/EditPage";
import { MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { PagePart } from "../../kit/Page";
import { envOfSession } from "../../lib/client/registry";
import type { Routine } from "../../lib/routines";
import { planOf, planProblem } from "../../lib/schedule";
import { zoneSaid } from "../../lib/time";
import { savingOf } from "../../state/attempts";
import { useAway } from "../../state/away";
import { isOffIn } from "../../state/machineLists";
import { machineName } from "../../state/machines";
import { deleteRoutine, leaveRoutineEdit, runRoutine, saveRoutine, turnRoutine, useRoutines, useRoutinesAsked, useZoneOf, type RoutineForm } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { placeLeft, savedInside, useInside, type Edit } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { ChatField } from "./ChatField";
import { LastRuns } from "./LastRuns";
import { NextRun } from "./NextRun";
import { RoutineFields } from "./RoutineFields";

type PageProps = { workspaceId: string; side: TabSide };

const isFilled = ({ name, prompt, bot }: RoutineForm) => Boolean(name.trim() && prompt.trim() && bot);

const formOf = ({ name, prompt, sessionId, schedule }: Routine): RoutineForm => ({ name, prompt, bot: sessionId, plan: planOf(schedule) });

/** A schedule nobody touched may be one that has passed. */
const canSave = ({ was, now }: Edit<RoutineForm>) => isFilled(now) && (JSON.stringify(was.plan) === JSON.stringify(now.plan) || planProblem(now.plan) === null);

export function RoutinePage({ id, workspaceId, side }: PageProps & { id: string }) {
  const { edit, visit, asking, back, onUndo, onStay, onDiscard, type } = useInside<RoutineForm>(workspaceId, "routines", side);
  const routine = useRoutines((state) => state.rows[id]!);
  const machines = useRoutines((state) => state.lists[workspaceId]);
  const problem = useRoutinesAsked((state) => state.problems[id]);
  const saving = savingOf(id);
  const unsaved = useRoutinesAsked((state) => state.problems[saving]);
  const running = useRoutinesAsked((state) => state.runs[id]?.list[0]?.status === "running");
  const [sent, setSent] = useState(false);
  const { name, enabled, envId } = routine;
  const off = isOffIn(machines, envId);
  const away = useAway(off ? [envId] : []);
  const editing = edit !== null;
  useEffect(() => (editing ? () => leaveRoutineEdit(saving) : undefined), [editing, saving]);
  const base = formOf(routine);
  const form = edit?.now ?? base;
  // It moves among the bots of its own machine, when that machine's Crew knows how.
  const all = useSessions((state) => state.lists[workspaceId]?.bots) ?? [];
  const bots = all.filter((bot) => envOfSession(bot) === envId);
  const fixed = useRoutinesAsked((state) => state.runs[id]?.told === false);
  // It runs by the clock of its bot's machine.
  const zone = useZoneOf(envOfSession(form.bot));
  // What is said of it is by the same clock as its schedule.
  const timeZone = base.plan.repeat === "once" ? undefined : routine.timeZone;
  const run = async () => {
    setSent(true);
    await runRoutine(id);
    setSent(false);
  };
  return (
    <EditPage
      title={name}
      of={placeLeft(workspaceId, "routines", id)}
      back={{ name: "Routines", go: back }}
      fact={
        away ?? (
          <>
            <NextRun routine={routine} running={running} timeZone={timeZone} />
            {machines && machines.length > 1 && ` on ${machineName(envId)}`}
          </>
        )
      }
      problem={problem}
      saveProblem={unsaved}
      editing={editing}
      ready={!off && edit !== null && canSave(edit)}
      onSave={async () => {
        if (edit && (await saveRoutine(workspaceId, id, edit.was, edit.now))) savedInside(workspaceId, "routines", visit, id, edit.now);
      }}
      question="Discard your changes?"
      asking={asking}
      onCancel={onUndo}
      onStay={onStay}
      onDiscard={onDiscard}
      form={
        <RoutineFields
          said={form}
          zone={zoneSaid(zone)}
          locked={off}
          chat={<ChatField workspaceId={workspaceId} value={form.bot} among={{ bots, sessions: false }} locked={off || fixed} onChange={(bot) => type(base, { bot })} />}
          onType={(typed) => type(base, typed)}
        />
      }
      under={
        <PagePart name="Last runs">
          <LastRuns id={id} timeZone={timeZone} />
        </PagePart>
      }
    >
      <ButtonGroup look={editing || off ? "raised" : "main"}>
        <GroupButton icon="play" busy={sent} disabled={off || running || editing} onClick={() => void run()}>
          Run now
        </GroupButton>
        <More of={name} problem={problem} disabled={off} onRemove={() => deleteRoutine(id)}>
          <MenuItem icon={enabled ? "pause" : "play"} onClick={() => void turnRoutine(workspaceId, id, !enabled)}>
            {enabled ? "Pause" : "Resume"}
          </MenuItem>
        </More>
      </ButtonGroup>
    </EditPage>
  );
}
