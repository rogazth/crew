import { Suspense, useEffect, type CSSProperties } from "react";
import { Palette } from "../features/palette/Palette";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SettingsSide } from "../features/settings/SettingsSide";
import { FOR_WORKSPACE } from "../features/settings/sections";
import { openNewWorkspace } from "../features/workspace/new/open";
import { WorkspaceSection, WorkspaceSections } from "../features/workspace/settings/onPhone";
import { Boundary, FailedPlace } from "../kit/Failed";
import { IconButton } from "../kit/IconButton";
import { OverPage } from "../kit/overPage";
import { crewHost } from "../lib/host";
import { closeOver, leavePeek, startPeek, toggleSidebar, useFrame } from "../state/frame";
import { useMedia } from "../kit/useMedia";
import { byMouse, NARROW, PHONE, TIGHT } from "../lib/media";
import { useSettings } from "../state/settings";
import { turnRightSide } from "../state/tabs";
import { closePalette, usePalette } from "../state/palette";
import { watchSessions } from "../state/sessions";
import { useWorkspaces } from "../state/workspaces";
import { BrowserMark } from "./BrowserMark";
import { Dialogs } from "./Dialogs";
import { Grip } from "./Grip";
import "./keysToMiddle";
import { Over, Sheet } from "./Guard";
import { Middle } from "./Middle";
import { Notices } from "./Notices";
import { Pages } from "./Pages";
import { Panel } from "./Panel";
import { PhoneBack } from "./phone/PhoneBack";
import { PhoneOver, PhonePage } from "./phone/PhonePage";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";
import { Sidebar } from "./Sidebar";
import { commandOf, IS_MAC, useShortcuts } from "./shortcuts";
import "./shell.css";

/** What the palette takes from the shell. Its own keys and those that close a tab close it. */
const FOR_PALETTE = {
  places: PLACE,
  Mark: SessionMark,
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
  const phone = useMedia(PHONE);
  const narrow = useMedia(NARROW) || phone;
  const tight = useMedia(TIGHT) || phone;
  const workspaceId = useWorkspaces((state) => state.activeId);
  // Over the middle and the right side, which stay as they are, as wide as they were.
  const inSettings = useSettings((state) => state.open && (state.of === "app" || phone));
  // The last ones that were, which are still seen as they go.
  const ofWorkspace = useSettings((state) => state.of === "workspace") && phone;

  useShortcuts();
  useEffect(() => {
    if (workspaceId) watchSessions(workspaceId);
  }, [workspaceId]);
  useEffect(() => crewHost()?.windowButtons?.(layout), [layout]);

  const sideOn = sidebar && !narrow;
  // Open or closed is the person's, whatever tab is open. Only a window with no workspace has no panel.
  const panelAt = !workspaceId ? "off" : tight ? (panelOver ? "over" : "off") : panel ? "on" : "off";
  const seen = sideOn || peek === "yes";
  const sideSettings = (
    <Suspense fallback={!phone && <div className="win-head" />}>
      {ofWorkspace ? <WorkspaceSections shared={FOR_WORKSPACE} /> : <SettingsSide />}
    </Suspense>
  );

  return (
    <div
      className="win"
      data-buttons={(IS_MAC && crewHost() !== undefined) || undefined}
      data-layout={phone ? "flat" : layout}
      data-side={sideOn ? "on" : "off"}
      data-peek={sideOn ? "no" : peek}
      data-panel={panelAt}
      data-moving={moving ?? undefined}
      data-settings={inSettings || undefined}
      style={{ "--side-width": `${sideWidth}px`, "--panel-width": `${panelWidth}px` } as CSSProperties}
    >
      <main className="win-main" inert={inSettings || (phone && seen)} onPointerDown={closeOver}>
        <Middle workspaceId={workspaceId} />
      </main>
      {!sideOn && !phone && <div className="win-edge" onPointerEnter={(event) => byMouse(event) && startPeek()} />}
      <aside aria-label="Sidebar" className="win-side" inert={!seen} onPointerLeave={(event) => byMouse(event) && leavePeek()}>
        <div className="win-turn">
          <div inert={inSettings}>
            <Boundary what="sidebar" fallback={(retry) => <SideFailed onRetry={retry} />}>
              <Sidebar workspaceId={workspaceId} />
            </Boundary>
          </div>
          <div inert={!inSettings}>
            <Boundary what="side:app" fallback={(retry) => (phone ? <PhonePage open><FailedPlace title="Could not show Settings" onRetry={retry} /></PhonePage> : <SideFailed onRetry={retry} />)}>
              {phone ? <PhonePage open={inSettings}>{sideSettings}</PhonePage> : sideSettings}
            </Boundary>
          </div>
        </div>
      </aside>
      <aside aria-label="Right side" className="win-panel" inert={panelAt === "off" || inSettings}>
        {workspaceId && !phone && <Panel workspaceId={workspaceId} />}
      </aside>
      <Sheet open={inSettings}>
        <OverPage value={phone && <PhoneOver />}>
          {inSettings && (ofWorkspace ? <WorkspaceSection shared={FOR_WORKSPACE} /> : <SettingsPage alone={!sideOn && !phone} />)}
        </OverPage>
      </Sheet>
      <span aria-hidden className="win-cap" data-of="side" />
      <span aria-hidden className="win-cap" data-of="panel" />
      <Over what="browser" title="Could not show the browser">
        <Pages />
      </Over>
      <Over what="notices" title="Could not show notices">
        <Notices />
      </Over>
      {!seen && !phone && (
        <span className="win-mark">
          <BrowserMark over />
        </span>
      )}
      {sideOn && <Grip of="side" />}
      {panelAt === "on" && !inSettings && <Grip of="panel" />}
      {phone ? (
        !seen && !inSettings && <PhoneBack />
      ) : (
        <span className="win-switch" data-of="side">
          <IconButton icon="sidebar" label={sideOn ? "Hide sidebar" : "Show sidebar"} onClick={() => toggleSidebar(narrow)} />
        </span>
      )}
      {workspaceId && !inSettings && !phone && (
        <span className="win-switch" data-of="panel">
          <IconButton icon="panel" label={panelAt === "off" ? "Show the right side" : "Hide the right side"} onClick={turnRightSide} />
        </span>
      )}
      <SearchOver />
      <Dialogs />
    </div>
  );
}
