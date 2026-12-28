import { Button } from "../kit/Button";
import { Empty } from "../kit/Empty";
import { Icon } from "../kit/Icon";
import { reloadWorkspaces, useWorkspaces } from "../state/workspaces";
import { SideTabs } from "./SideTabs";
import { TabPage } from "./TabPage";

/** The middle of the window: its tabs, and the open one. */
export function Middle({ workspaceId }: { workspaceId: string | null }) {
  const failed = useWorkspaces((state) => state.status === "failed");
  if (!workspaceId) {
    return (
      <>
        <div className="win-strip" />
        {failed && (
          <Empty lead={<Icon name="home" size={20} />} title="Could not load your workspaces">
            <Button onClick={reloadWorkspaces}>
              Try again
            </Button>
          </Empty>
        )}
      </>
    );
  }
  return (
    <>
      <SideTabs key={workspaceId} workspaceId={workspaceId} side="middle" label="Tabs" />
      <section role="tabpanel" aria-label="Open tab" tabIndex={-1} className="outline-none flex min-h-0 flex-1 flex-col">
        <TabPage workspaceId={workspaceId} side="middle" />
      </section>
    </>
  );
}
