import { SideTabs } from "./SideTabs";
import { TabPage } from "./TabPage";

/** The right side: tabs of its own, whatever the middle shows, and the open one. */
export function Panel({ workspaceId }: { workspaceId: string }) {
  return (
    <>
      <SideTabs key={workspaceId} workspaceId={workspaceId} side="right" label="Right side tabs" />
      <div role="tabpanel" aria-label="Open tab on the right side" className="win-page">
        <TabPage workspaceId={workspaceId} side="right" />
      </div>
    </>
  );
}
