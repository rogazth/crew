import { useEffect } from "react";
import { subviewOf, useSubviews } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { useWorkspaceLibrary, watchWorkspaceLibrary } from "../../state/workspaceLibrary";
import { FilePage } from "./FilePage";
import { Files } from "./Files";

/** Every file that went through a workspace's chats: the list, or the one that is open. */
export default function Library({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const key = useSubviews((state) => subviewOf(state, workspaceId, "library").id);
  const read = useWorkspaceLibrary((state) => state[workspaceId] !== undefined);
  useEffect(() => watchWorkspaceLibrary(workspaceId), [workspaceId]);
  return key !== null && read ? <FilePage key={key} workspaceId={workspaceId} side={side} fileKey={key} /> : <Files workspaceId={workspaceId} side={side} />;
}
