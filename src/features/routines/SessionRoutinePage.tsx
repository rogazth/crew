import { useState } from "react";
import { Button } from "../../kit/Button";
import { ButtonGroup, GroupButton } from "../../kit/ButtonGroup";
import { EditPage } from "../../kit/EditPage";
import { MenuItem } from "../../kit/Menu";
import { More } from "../../kit/More";
import { PagePart } from "../../kit/Page";
import { isRunning } from "../../lib/routines";
import { planOf, planProblem } from "../../lib/schedule";
import { chatOfSaid, isSaid, NEW_EACH, startOfNew, type RoutineSaid } from "../../state/newRoutines";
import { useRoutinesAsked } from "../../state/routines";
import { deleteSessionRoutine, runSessionRoutine, saveSessionRoutine, turnSessionRoutine, useIsGone, useSessionRoutine, type SessionRoutine } from "../../state/sessionRoutines";
import { placeLeft, savedInside, useInside, type Edit } from "../../state/subviews";
import { openSession, type TabSide } from "../../state/tabs";
import { ChatField } from "./ChatField";
import { RunList } from "./LastRuns";
import { NextRun } from "./NextRun";
import { RoutineFields } from "./RoutineFields";
import { SessionFields } from "./SessionFields";

const saidOf = ({ name, prompt, schedule, chat }: SessionRoutine, usual: RoutineSaid["start"]): RoutineSaid => ({
  name,
  prompt,
  plan: planOf(schedule),
  chat: chat.kind === "new" ? NEW_EACH : chat.sessionId,
  start: chat.kind === "new" ? { envId: chat.envId, worktree: chat.worktree, choice: chat.choice } : usual,
});

/** A schedule nobody touched may be one that has passed. */
const canSave = ({ was, now }: Edit<RoutineSaid>) => (JSON.stringify(was.plan) === JSON.stringify(now.plan) ? Boolean(now.name.trim() && now.prompt.trim()) : isSaid(now) && planProblem(now.plan) === null);

/** The page of a routine no bot runs. */
export function SessionRoutinePage({ id, workspaceId, side }: { id: string; workspaceId: string; side: TabSide }) {
  const { edit, visit, asking, back, onUndo, onStay, onDiscard, type } = useInside<RoutineSaid>(workspaceId, "routines", side);
  const routine = useSessionRoutine(id)!;
  const problem = useRoutinesAsked((state) => state.problems[id]);
  const gone = useIsGone(id);
  const [usual] = useState(() => startOfNew(workspaceId));
  const { name, enabled, chat, runs } = routine;
  const running = isRunning(runs);
  const editing = edit !== null;
  const base = saidOf(routine, usual);
  const said = edit?.now ?? base;
  return (
    <EditPage
      title={name}
      of={placeLeft(workspaceId, "routines", id)}
      back={{ name: "Routines", go: back }}
      fact={gone && chat.kind === "session" ? <span className="text-bad">{chat.name ? `The session ${chat.name} was deleted` : "Its session was deleted"}</span> : <NextRun routine={routine} running={running} timeZone={undefined} />}
      problem={problem}
      saveProblem={undefined}
      editing={editing}
      ready={edit !== null && canSave(edit) && !(gone && edit.now.chat === base.chat)}
      onSave={async () => {
        if (!edit) return;
        const { name, prompt, plan } = edit.now;
        saveSessionRoutine(id, { name, prompt, plan, chat: chatOfSaid(edit.now) });
        savedInside(workspaceId, "routines", visit, id, edit.now);
      }}
      question="Discard your changes?"
      asking={asking}
      onCancel={onUndo}
      onStay={onStay}
      onDiscard={onDiscard}
      form={
        <RoutineFields
          said={said}
          zone={null}
          locked={false}
          chat={<ChatField workspaceId={workspaceId} value={said.chat} among={{ bots: [], sessions: true }} locked={false} onChange={(chat) => type(base, { chat })} />}
          onType={(typed) => type(base, typed)}
        >
          {said.chat === NEW_EACH && <SessionFields workspaceId={workspaceId} start={said.start} locked={false} onChange={(start) => type(base, { start })} />}
        </RoutineFields>
      }
      under={
        <PagePart
          name="Last runs"
          actions={
            chat.kind === "session" &&
            !gone && (
              <Button small look="quiet" className="-my-1 -mr-2.5" onClick={() => openSession(workspaceId, chat.sessionId)}>
                Open chat
              </Button>
            )
          }
        >
          <RunList runs={runs} told timeZone={undefined} />
        </PagePart>
      }
    >
      <ButtonGroup look={editing || gone ? "raised" : "main"}>
        <GroupButton icon="play" disabled={running || editing || gone} onClick={() => runSessionRoutine(id)}>
          Run now
        </GroupButton>
        <More of={name} problem={problem} onRemove={() => deleteSessionRoutine(id)}>
          <MenuItem icon={enabled ? "pause" : "play"} disabled={gone} onClick={() => void turnSessionRoutine(id, !enabled)}>
            {enabled ? "Pause" : "Resume"}
          </MenuItem>
        </More>
      </ButtonGroup>
    </EditPage>
  );
}
