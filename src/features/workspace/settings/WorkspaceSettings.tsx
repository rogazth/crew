import { Suspense } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";

const page = ahead(() => import("./WorkspaceSettingsPage"));

/** The settings of the workspace on screen, over the window's middle and its right side. `alone`: the sidebar is out of sight, and the way back with it. */
export function WorkspaceSettings({ alone }: { alone: boolean }) {
  const open = useSettings((state) => state.open && state.of === "workspace");
  const workspaceId = useWorkspaces((state) => state.activeId);
  useAhead(page);
  return (
    open &&
    workspaceId && (
      <Suspense>
        <page.Part key={workspaceId} workspaceId={workspaceId} alone={alone} />
      </Suspense>
    )
  );
}
