import { useEffect, useState } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { EditPage } from "../../kit/EditPage";
import { MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { PagePart } from "../../kit/Page";
import type { Routine } from "../../lib/routines";
import { newPlan, planOf, planProblem } from "../../lib/schedule";
import { savingOf } from "../../state/attempts";
import { isOffIn } from "../../state/machineLists";
import { machineName } from "../../state/machines";
import { createRoutine, deleteRoutine, leaveRoutineEdit, runRoutine, saveRoutine, turnRoutine, useRoutines, useRoutinesAsked, type RoutineForm } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { NEW, savedInside, subviewOf, useInside, useSubviews, type Edit } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { LastRuns } from "./LastRuns";
import { NextRun } from "./NextRun";
import { RoutineFields } from "./RoutineFields";

type PageProps = { workspaceId: string; side: TabSide };

const isFilled = ({ name, prompt, bot }: RoutineForm) => Boolean(name.trim() && prompt.trim() && bot);

/** One that is not made yet: it is on no list until it is. */
export function RoutineDraft({ workspaceId, side }: PageProps) {
  const { edit, visit, asking, back, onStay, onDiscard, type } = useInside<RoutineForm>(workspaceId, "routines", side);
  const firstBot = useSessions((state) => state.lists[workspaceId]?.bots[0] ?? "");
  const start = useSubviews((state) => subviewOf(state, workspaceId, "routines").start as Partial<RoutineForm> | null);
  const [plan] = useState(newPlan);
  const draft = `${NEW} ${visit}`;
  const problem = useRoutinesAsked((state) => state.problems[draft]);
  const base = { name: "", prompt: "", bot: firstBot, plan, ...start };
  const form = edit?.now ?? base;
  useEffect(() => () => leaveRoutineEdit(draft), [draft]);
  return (
    <EditPage
      title="New routine"
      back={{ name: "Routines", go: back }}
      saveProblem={problem}
      editing
      ready={isFilled(form) && planProblem(form.plan) === null}
      onSave={async () => {
        const made = await createRoutine(workspaceId, draft, form);
        if (made) savedInside(workspaceId, "routines", visit, made, form);
      }}
      question="Discard this routine?"
      asking={asking}
      onCancel={back}
      onStay={onStay}
      onDiscard={onDiscard}
      form={<RoutineFields workspaceId={workspaceId} routineId={null} form={form} locked={false} onType={(typed) => type(base, typed)} />}
    />
  );
}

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
  const editing = edit !== null;
  useEffect(() => (editing ? () => leaveRoutineEdit(saving) : undefined), [editing, saving]);
  const base = formOf(routine);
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
      back={{ name: "Routines", go: back }}
      fact={
        off ? (
          `${machineName(envId)} is off`
        ) : (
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
      form={<RoutineFields workspaceId={workspaceId} routineId={id} form={edit?.now ?? base} locked={off} onType={(typed) => type(base, typed)} />}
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
