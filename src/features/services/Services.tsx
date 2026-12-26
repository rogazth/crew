import { useEffect } from "react";
import { useServices, watchServices } from "../../state/services";
import { dropEdit, NEW, subviewOf, useSubviews } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { readTrees } from "../../state/worktrees";
import { ServiceList } from "./ServiceList";
import { ServiceDraft, ServicePage } from "./ServicePage";

/** What a workspace keeps running: the list, or the one that is open. */
export default function Services({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const id = useSubviews((state) => subviewOf(state, workspaceId, "services").id);
  const visit = useSubviews((state) => subviewOf(state, workspaceId, "services").visit);
  const there = useServices((state) => id !== null && id in state.rows);
  const ready = useServices((state) => (state.lists[workspaceId] ?? []).flatMap((list) => (list.state === "ready" ? [list.envId] : [])).join("\n"));
  useEffect(() => watchServices(workspaceId), [workspaceId]);
  // Missing only once every machine has said what it has: a window loaded again has what was typed before it has the list.
  const read = useServices((state) => state.lists[workspaceId]?.every((list) => list.state === "ready") ?? false);
  const gone = id !== null && id !== NEW && !there && read;
  useEffect(() => {
    if (gone) dropEdit(workspaceId, "services");
  }, [gone, workspaceId]);
  useEffect(() => {
    for (const envId of ready.split("\n").filter(Boolean)) void readTrees(workspaceId, envId);
  }, [workspaceId, ready]);
  if (id === NEW) return <ServiceDraft key={visit} workspaceId={workspaceId} side={side} />;
  // Deleted from somewhere else, there is only the list to show.
  return there ? <ServicePage key={id} id={id!} workspaceId={workspaceId} side={side} /> : <ServiceList workspaceId={workspaceId} />;
}
