import { Suspense, useEffect, useRef, useState } from "react";
import { ahead } from "../../../kit/ahead";
import { Dialog } from "../../../kit/Dialog";
import { Icon } from "../../../kit/Icon";
import { PageHead } from "../../../kit/Page";
import { PageSoon } from "../../../kit/PageSoon";
import { Row } from "../../../kit/Row";
import { endPeek } from "../../../state/frame";
import { closeSettings, holdSettings, overIs, useSettings } from "../../../state/settings";
import { useEscape } from "../../../state/subviews";
import { useWorkspaces } from "../../../state/workspaces";
import { discard, goBack, leaving, stay, type, useEdit } from "./edit";
import { sectionIn, sectionsOf, type SectionId, type Shared } from "./sections";

/* On a phone the settings of a workspace are pages as the app's own are (features/settings): their list in the place of the sidebar, and each
   section over it. */

const OWN = {
  general: ahead(() => import("./General").then(({ General }) => ({ default: General }))),
  context: ahead(() => import("./Context").then(({ Context }) => ({ default: Context }))),
  rules: ahead(() => import("./Rules").then(({ Rules }) => ({ default: Rules }))),
};
const pageOf = (section: SectionId, shared: Shared) => ({ ...OWN, ...shared })[section];

/** What there is to set of it. */
export function WorkspaceSections({ shared }: { shared: Shared }) {
  const workspace = useWorkspaces((state) => state.list.find(({ id }) => id === state.activeId));
  const home = workspace?.home ?? false;
  useEffect(() => {
    // On its network each would be waited for.
    for (const { id } of sectionsOf(home)) void pageOf(id, shared).get().catch(() => {});
  }, [home, shared]);
  return (
    <div className="phone-menu">
      <div className="phone-top">
        <PageHead title="Workspace settings" fact={workspace?.name} />
      </div>
      <nav aria-label="Workspace settings">
        {sectionsOf(home).map(({ id, name, icon }) => (
          <Row
            key={id}
            lead={<Icon name={icon} size={24} />}
            name={name}
            current={false}
            onClick={() => {
              useSettings.setState({ section: id, inside: null, from: null });
              endPeek();
            }}
          />
        ))}
      </nav>
    </div>
  );
}

/** The open section. */
export function WorkspaceSection({ shared }: { shared: Shared }) {
  // Deleted from here, it is still seen as it goes.
  const [workspaceId] = useState(() => useWorkspaces.getState().activeId!);
  const home = useWorkspaces((state) => state.list.find(({ id }) => id === workspaceId)?.home ?? false);
  const section = useSettings((state) => sectionIn(home, state.section));
  const asking = useEdit((state) => state.asking !== null);
  const sheet = useRef<HTMLElement>(null);
  const { Part } = pageOf(section, shared);
  useEscape(() => true, goBack);
  useEffect(() => holdSettings(() => !leaving(closeSettings)), []);
  useEffect(() => {
    sheet.current!.focus({ preventScroll: true });
    // Still the same settings: React ran this to try it, and what a reload kept stays.
    return () => void (overIs("workspace") || type(null));
  }, []);
  return (
    <main ref={sheet} aria-label="Workspace settings" tabIndex={-1} className="win-settings">
      <div className="win-strip" />
      <Suspense fallback={<PageSoon title={sectionsOf(home).find(({ id }) => id === section)!.name} />}>
        <Part key={section} workspaceId={workspaceId} />
      </Suspense>
      <Dialog open={asking} label="Workspace settings" width={400} tall={200} head={null} foot={null} onLeave={stay} asks={{ on: asking, question: "Discard changes?", onStay: stay, onDiscard: discard }} goesOn={() => false}>
        {null}
      </Dialog>
    </main>
  );
}
