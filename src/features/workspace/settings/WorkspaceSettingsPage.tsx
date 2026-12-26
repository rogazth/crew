import { useEffect, useRef } from "react";
import { closeSettings, holdSettings, keysBeforeSettings, overIs, settingsOpen, useSettings } from "../../../state/settings";
import { useEscape } from "../../../state/subviews";
import { useWorkspaces } from "../../../state/workspaces";
import { goBack, leaving, type } from "./edit";
import { Connectors } from "./Connectors";
import { Folders } from "./Folders";
import { General } from "./General";
import { Machines } from "./Machines";
import { Rules } from "./Rules";
import { sectionIn } from "./sections";
import { WorkspaceBack } from "./WorkspaceSide";

const PAGES = { general: General, folders: Folders, connectors: Connectors, rules: Rules, machines: Machines };

export default function WorkspaceSettingsPage({ workspaceId, alone }: { workspaceId: string; alone: boolean }) {
  const home = useWorkspaces((state) => state.list.find((row) => row.id === workspaceId)?.home ?? false);
  const section = useSettings((state) => sectionIn(home, state.section));
  const Section = PAGES[section];
  const sheet = useRef<HTMLElement>(null);
  useEscape(() => true, goBack);
  useEffect(() => holdSettings(() => !leaving(closeSettings)), []);
  useEffect(() => {
    // Under it nothing takes the keys. A field of its own that took them already keeps them.
    if (!sheet.current!.contains(document.activeElement)) sheet.current!.focus({ preventScroll: true });
    return () => {
      // Still the same settings: React ran this to try it, and what a reload kept stays.
      if (!overIs("workspace") || useWorkspaces.getState().activeId !== workspaceId) type(null);
      // Once what is under it can have them again.
      requestAnimationFrame(() => settingsOpen() || (document.activeElement === document.body && keysBeforeSettings()?.focus({ preventScroll: true })));
    };
  }, [workspaceId]);
  return (
    <main ref={sheet} aria-label="Workspace settings" tabIndex={-1} className="win-settings">
      <div className="win-strip">{alone && <WorkspaceBack className="-ml-1.5" />}</div>
      <Section key={section} workspaceId={workspaceId} />
    </main>
  );
}
