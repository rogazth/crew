import { useEffect, useState } from "react";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { EditPage } from "../../kit/EditPage";
import { MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { PagePart } from "../../kit/Page";
import { useLanding } from "../../kit/useLanding";
import { envOfSession } from "../../lib/client/registry";
import type { Routine } from "../../lib/routines";
import { newPlan, planOf, planProblem } from "../../lib/schedule";
import { zoneSaid } from "../../lib/time";
import { savingOf } from "../../state/attempts";
import { useAway } from "../../state/away";
import { isOffIn } from "../../state/machineLists";
import { machineName } from "../../state/machines";
import { createRoutine, deleteRoutine, leaveRoutineEdit, runRoutine, saveRoutine, turnRoutine, useRoutines, useRoutinesAsked, useZoneOf, type RoutineForm } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { NEW, type Edit } from "../../state/subviews";
import { ChatField } from "./ChatField";
import { LastRuns } from "./LastRuns";
import { NextRun } from "./NextRun";
import { RoutineFields } from "./RoutineFields";

/** What it is in, what is typed over it, and the ways out. */
type Inside = {
  workspaceId: string;
  back: { name: string; go: () => void };
  edit: Edit<RoutineForm> | null;
  asking: boolean;
  type: (base: RoutineForm, typed: Partial<RoutineForm>) => void;
  onSaved: (id: string, saved: RoutineForm) => void;
  onStay: () => void;
  onDiscard: () => void;
};

type RoutinePageProps = Inside & {
  id: string;
  /** It is in its bot's settings, which say who does it, and where. */
  ofBot?: boolean;
  /** What it is of (lib/left.ts). */
  of?: string;
  onUndo: () => void;
};

const isFilled = ({ name, prompt, bot }: RoutineForm) => Boolean(name.trim() && prompt.trim() && bot);

const formOf = ({ name, prompt, sessionId, schedule }: Routine): RoutineForm => ({ name, prompt, bot: sessionId, plan: planOf(schedule) });

/** A schedule nobody touched may be one that has passed. */
const canSave = ({ was, now }: Edit<RoutineForm>) => isFilled(now) && (JSON.stringify(was.plan) === JSON.stringify(now.plan) || planProblem(now.plan) === null);

/** One of a bot's: what it does and when, and what came of it. */
export function RoutinePage({ id, workspaceId, ofBot = false, of, back, edit, asking, type, onSaved, onUndo, onStay, onDiscard }: RoutinePageProps) {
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
      of={of}
      back={back}
      fact={
        away ?? (
          <>
            <NextRun routine={routine} running={running} timeZone={timeZone} />
            {!ofBot && machines && machines.length > 1 && ` on ${machineName(envId)}`}
          </>
        )
      }
      problem={problem}
      saveProblem={unsaved}
      editing={editing}
      ready={!off && edit !== null && canSave(edit)}
      onSave={async () => {
        if (edit && (await saveRoutine(workspaceId, id, edit.was, edit.now))) onSaved(id, edit.now);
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
          chat={!ofBot && <ChatField workspaceId={workspaceId} value={form.bot} among={{ bots, sessions: false }} locked={off || fixed} onChange={(bot) => type(base, { bot })} />}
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

/** One that is not made yet, in the settings of the bot that is to do it. */
export function NewRoutinePage({ workspaceId, sessionId, off, back, edit, asking, type, onSaved, onStay, onDiscard }: Inside & { sessionId: string; off: boolean }) {
  const [blank] = useState((): RoutineForm => ({ name: "", prompt: "", bot: sessionId, plan: newPlan() }));
  const [draft] = useState(() => `${NEW} ${crypto.randomUUID()}`);
  const first = useLanding<HTMLInputElement>(true);
  const problem = useRoutinesAsked((state) => state.problems[draft]);
  const zone = useZoneOf(envOfSession(sessionId));
  useEffect(() => () => leaveRoutineEdit(draft), [draft]);
  const form = edit?.now ?? blank;
  return (
    <EditPage
      title="New routine"
      back={back}
      saveProblem={problem}
      editing
      ready={!off && edit !== null && canSave(edit)}
      onSave={async () => {
        const made = await createRoutine(workspaceId, draft, form);
        if (made) onSaved(made, form);
      }}
      question="Discard this routine?"
      asking={asking}
      onCancel={back.go}
      onStay={onStay}
      onDiscard={onDiscard}
      form={<RoutineFields fresh nameRef={first} said={form} zone={zoneSaid(zone)} locked={off} chat={null} onType={(typed) => type(blank, typed)} />}
    />
  );
}
