import { useEffect } from "react";
import { useRoutines, watchRoutines } from "../../state/routines";
import { RUN_IN_SESSIONS, useHasSessionRoutine } from "../../state/sessionRoutines";
import { dropEdit, subviewOf, useSubviews } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { RoutinePage } from "./RoutinePage";
import { SessionRoutinePage } from "./SessionRoutinePage";
import { RoutineList } from "./RoutineList";

/** The work that starts by itself in a workspace: the list, or the one that is open. */
export default function Routines({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const id = useSubviews((state) => subviewOf(state, workspaceId, "routines").id);
  const there = useRoutines((state) => id !== null && id in state.rows);
  const inSession = useHasSessionRoutine(workspaceId, id);
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  // Missing only once every machine has said what it has: a window loaded again has what was typed before it has the list.
  const read = useRoutines((state) => state.lists[workspaceId]?.every((list) => list.state === "ready") ?? false);
  const gone = id !== null && !there && !inSession && read;
  useEffect(() => {
    if (gone) dropEdit(workspaceId, "routines");
  }, [gone, workspaceId]);
  if (RUN_IN_SESSIONS && inSession) return <SessionRoutinePage key={id} id={id!} workspaceId={workspaceId} side={side} />;
  // Deleted from somewhere else, there is only the list to show.
  return there ? <RoutinePage key={id} id={id!} workspaceId={workspaceId} side={side} /> : <RoutineList workspaceId={workspaceId} />;
}
