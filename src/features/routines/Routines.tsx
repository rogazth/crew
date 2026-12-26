import { useEffect } from "react";
import { useRoutines, watchRoutines } from "../../state/routines";
import { dropEdit, NEW, subviewOf, useSubviews } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { RoutineDraft, RoutinePage } from "./RoutinePage";
import { RoutineList } from "./RoutineList";

/** The work a workspace's bots start on their own: the list, or the one that is open. */
export default function Routines({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const id = useSubviews((state) => subviewOf(state, workspaceId, "routines").id);
  const visit = useSubviews((state) => subviewOf(state, workspaceId, "routines").visit);
  const there = useRoutines((state) => id !== null && id in state.rows);
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  // Missing only once every machine has said what it has: a window loaded again has what was typed before it has the list.
  const read = useRoutines((state) => state.lists[workspaceId]?.every((list) => list.state === "ready") ?? false);
  const gone = id !== null && id !== NEW && !there && read;
  useEffect(() => {
    if (gone) dropEdit(workspaceId, "routines");
  }, [gone, workspaceId]);
  if (id === NEW) return <RoutineDraft key={visit} workspaceId={workspaceId} side={side} />;
  // Deleted from somewhere else, there is only the list to show.
  return there ? <RoutinePage key={id} id={id!} workspaceId={workspaceId} side={side} /> : <RoutineList workspaceId={workspaceId} />;
}
