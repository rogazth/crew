import { useEffect } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../kit/Dialog";
import { envOfSession } from "../../lib/client/registry";
import { zoneSaid } from "../../lib/time";
import { changeRoutine, discardNewRoutine, fitRoutine, isSaid, leaveNewRoutine, makeRoutine, NEW_EACH, stayInNewRoutine, useMachineFor, useNewRoutine, useNotMadeRoutine, wentToRoutine, type RoutineDraft } from "../../state/newRoutines";
import { useZoneOf } from "../../state/routines";
import { RUN_IN_SESSIONS } from "../../state/sessionRoutines";
import { useSessions } from "../../state/sessions";
import { ChatField } from "./ChatField";
import { RoutineFields } from "./RoutineFields";
import { SessionFields } from "./SessionFields";

const NONE: string[] = [];
const create = () => void makeRoutine();

/** All there is to say of a routine before it is made. Only its name and what to do are needed. */
export default function NewRoutineDialog({ open, draft }: { open: boolean; draft: RoutineDraft }) {
  const { workspaceId, now } = draft;
  const { making, asking } = useNewRoutine();
  const problem = useNotMadeRoutine(draft.id);
  const bots = useSessions((state) => state.lists[workspaceId]?.bots) ?? NONE;
  const bot = useSessions((state) => state.rows[now.chat]?.kind === "bot");
  // A bot's runs by the clock of its machine; the others, by this one's.
  const zone = useZoneOf(envOfSession(now.chat));
  const envId = useMachineFor(workspaceId, now.start.envId);
  useEffect(() => void fitRoutine(), [envId, draft.id]);
  return (
    <Dialog
      open={open}
      label="New routine"
      width={600}
      tall={550}
      head={<DialogTitle>New routine</DialogTitle>}
      foot={
        <DialogFoot problem={problem} notice={null}>
          <Button small data-leaves="" onClick={leaveNewRoutine}>
            Cancel
          </Button>
          <Button small look="main" busy={making} disabled={!isSaid(now)} onClick={create}>
            Create
          </Button>
        </DialogFoot>
      }
      onSubmit={create}
      onLeave={leaveNewRoutine}
      asks={{ on: asking, question: "Discard this routine?", onStay: stayInNewRoutine, onDiscard: discardNewRoutine }}
      goesOn={wentToRoutine}
    >
      <div className="@container mx-5 pt-4 pb-2.5">
        <RoutineFields
          fresh
          said={now}
          zone={bot ? zoneSaid(zone) : null}
          locked={making}
          chat={<ChatField workspaceId={workspaceId} value={now.chat} among={{ bots, sessions: RUN_IN_SESSIONS }} locked={making} onChange={(chat) => changeRoutine({ chat })} />}
          onType={changeRoutine}
        >
          {now.chat === NEW_EACH && <SessionFields workspaceId={workspaceId} start={now.start} locked={making} onChange={(start) => changeRoutine({ start })} />}
        </RoutineFields>
      </div>
    </Dialog>
  );
}
