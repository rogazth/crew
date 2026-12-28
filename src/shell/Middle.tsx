import { Button } from "../kit/Button";
import { Empty } from "../kit/Empty";
import { Icon } from "../kit/Icon";
import { reloadWorkspaces, useWorkspaces } from "../state/workspaces";
import { useMedia } from "../kit/useMedia";
import { PHONE } from "../lib/media";
import { activeTab, stripOf, useTabs, type Tab } from "../state/tabs";
import { PhoneHead } from "./phone/PhoneHead";
import { SideTabs } from "./SideTabs";
import { TabPage } from "./TabPage";

/** What a page is while a side slides (shell.css): one that fills the middle, or a column in it. */
const SLIDES: Partial<Record<Tab["kind"], string>> = { browser: "fill", terminal: "fill", file: "fill", session: "chat", new: "chat" };

/** The middle of the window: its tabs, and the open one. */
export function Middle({ workspaceId }: { workspaceId: string | null }) {
  const phone = useMedia(PHONE);
  const failed = useWorkspaces((state) => state.status === "failed");
  const kind = useTabs((state) => (workspaceId ? activeTab(stripOf(state, workspaceId, "middle")).kind : null));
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
      {phone ? <PhoneHead workspaceId={workspaceId} /> : <SideTabs key={workspaceId} workspaceId={workspaceId} side="middle" label="Tabs" />}
      <section role="tabpanel" aria-label={phone ? "Page" : "Open tab"} tabIndex={-1} data-slides={(kind && SLIDES[kind]) ?? "page"} className="outline-none flex min-h-0 flex-1 flex-col">
        <TabPage workspaceId={workspaceId} side="middle" />
      </section>
    </>
  );
}
