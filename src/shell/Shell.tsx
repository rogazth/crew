import { Suspense, useEffect, type CSSProperties } from "react";
import { Palette } from "../features/palette/Palette";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SettingsSide } from "../features/settings/SettingsSide";
import { NewWorkspace } from "../features/workspace/new/NewWorkspace";
import { openNewWorkspace } from "../features/workspace/new/open";
import { WorkspaceSettings } from "../features/workspace/settings/WorkspaceSettings";
import { WorkspaceSide } from "../features/workspace/settings/WorkspaceSide";
import { ahead, useAhead } from "../kit/ahead";
import { Boundary, FailedPlace } from "../kit/Failed";
import { IconButton } from "../kit/IconButton";
import { crewHost } from "../lib/host";
import { closeOver, leavePeek, startPeek, togglePanel, toggleSidebar, useFrame } from "../state/frame";
import { NARROW, TIGHT, useMedia } from "../state/media";
import { useSettings } from "../state/settings";
import { closePalette, usePalette } from "../state/palette";
import { watchSessions } from "../state/sessions";
import { activeWorkspace, useWorkspaces } from "../state/workspaces";
import { BrowserMark } from "./BrowserMark";
import { Grip } from "./Grip";
import { Over, Sheet } from "./Guard";
import { Middle } from "./Middle";
import { Notices } from "./Notices";
import { Pages } from "./Pages";
import { Panel } from "./Panel";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";
import { Sidebar } from "./Sidebar";
import { commandOf, IS_MAC, useShortcuts } from "./shortcuts";
import { WorkspaceTile } from "./WorkspaceTile";
import "./shell.css";

/** Only there while a workspace is being made. */
const making = ahead(() => import("./MakingSide").then(({ MakingSide }) => ({ default: MakingSide })));

/** What the palette takes from the shell. Its own keys and those that close a tab close it. */
const FOR_PALETTE = {
  places: PLACE,
  Mark: SessionMark,
  Tile: WorkspaceTile,
  onNewWorkspace: openNewWorkspace,
  closing: (event: KeyboardEvent) => {
    const hit = commandOf(event);
    return hit?.id === "open-palette" || hit?.id === "close" ? hit : null;
  },
  searching: (event: KeyboardEvent) => commandOf(event)?.id === "search",
};

/** Where the sidebar, or what stands in its place, would be. */
function SideFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <div className="win-head" />
      <FailedPlace title="Could not show the sidebar" onRetry={onRetry} />
    </>
  );
}

function SearchOver() {
  const open = usePalette((state) => state.open);
  return (
    <Over what="search" title="Could not show search" open={open} onClose={closePalette}>
      <Palette window={FOR_PALETTE} />
    </Over>
  );
}

/** The window: the sidebar, the middle and the right panel, and what opens and closes the two sides. */
export function Shell() {
  const { layout, sidebar, panel, sideWidth, panelWidth, peek, panelOver, moving } = useFrame();
  const narrow = useMedia(NARROW);
  const tight = useMedia(TIGHT);
  const workspaceId = useWorkspaces((state) => state.activeId);
  const workspace = useWorkspaces(activeWorkspace);
  // Over the middle and the right side, which stay as they are, as wide as they were.
  const inSettings = useSettings((state) => state.open);
  const over = useSettings((state) => state.of);

  useShortcuts();
  useAhead(making);
  useEffect(() => {
    if (workspaceId) watchSessions(workspaceId);
  }, [workspaceId]);
  useEffect(() => crewHost()?.windowButtons?.(layout), [layout]);

  const sideOn = sidebar && !narrow;
  // Open or closed is the person's, whatever tab is open. Only a window with no workspace has no panel.
  const panelAt = !workspaceId ? "off" : tight ? (panelOver ? "over" : "off") : panel ? "on" : "off";
  const seen = sideOn || peek === "yes";

  return (
    <div
      className="win"
      data-mac={IS_MAC || undefined}
      data-layout={layout}
      data-side={sideOn ? "on" : "off"}
      data-peek={sideOn ? "no" : peek}
      data-panel={panelAt}
      data-moving={moving || undefined}
      data-settings={inSettings || undefined}
      data-over={over}
      style={{ "--side-width": `${sideWidth}px`, "--panel-width": `${panelWidth}px` } as CSSProperties}
    >
      <main className="win-main" inert={inSettings} onPointerDown={closeOver}>
        <Middle workspaceId={workspaceId} />
      </main>
      {!sideOn && <div className="win-edge" onPointerEnter={() => startPeek()} />}
      <aside aria-label="Sidebar" className="win-side" inert={!seen} onPointerLeave={leavePeek}>
        <div className="win-turn">
          <div inert={inSettings}>
            <Boundary what="sidebar" fallback={(retry) => <SideFailed onRetry={retry} />}>
              <Sidebar workspaceId={workspaceId} />
            </Boundary>
          </div>
          <div inert={!inSettings}>
            <Boundary what={`side:${over}`} of={over} fallback={(retry) => <SideFailed onRetry={retry} />}>
              <Suspense fallback={<div className="win-head" />}>
                {over === "new" ? <making.Part /> : over === "workspace" ? <WorkspaceSide picture={workspace && <WorkspaceTile workspace={workspace} size={18} />} /> : <SettingsSide />}
              </Suspense>
            </Boundary>
          </div>
        </div>
      </aside>
      <aside aria-label="Right side" className="win-panel" inert={panelAt === "off" || inSettings}>
        {workspaceId && <Panel workspaceId={workspaceId} />}
      </aside>
      <Sheet of="app" label="Settings">
        {inSettings && over === "app" && <SettingsPage alone={!sideOn} />}
      </Sheet>
      <Sheet of="workspace" label="Workspace settings">
        <WorkspaceSettings alone={!sideOn} />
      </Sheet>
      <Sheet of="new" label="New workspace">
        <NewWorkspace />
      </Sheet>
      <Over what="browser" title="Could not show the browser">
        <Pages />
      </Over>
      <Over what="notices" title="Could not show notices">
        <Notices />
      </Over>
      {!seen && (
        <span className="win-mark">
          <BrowserMark over />
        </span>
      )}
      {sideOn && <Grip of="side" />}
      {panelAt === "on" && !inSettings && <Grip of="panel" />}
      <span className="win-switch" data-of="side">
        <IconButton icon="sidebar" label={sideOn ? "Hide sidebar" : "Show sidebar"} onClick={() => toggleSidebar(narrow)} />
      </span>
      {workspaceId && !inSettings && (
        <span className="win-switch" data-of="panel">
          <IconButton icon="panel" label={panelAt === "off" ? "Show the right side" : "Hide the right side"} onClick={() => togglePanel(tight)} />
        </span>
      )}
      <SearchOver />
    </div>
  );
}
