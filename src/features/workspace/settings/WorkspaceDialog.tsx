import { Suspense, useEffect, useState } from "react";
import { Dialog, DialogTitle } from "../../../kit/Dialog";
import { Icon } from "../../../kit/Icon";
import { Row } from "../../../kit/Row";
import { closeSettings, holdSettings, keysBeforeSettings, overIs, settingsOpen, useSettings } from "../../../state/settings";
import { useWorkspaces } from "../../../state/workspaces";
import { Context } from "./Context";
import { discard, goBack, goToSection, leaving, stay, type, useEdit } from "./edit";
import { General } from "./General";
import { Rules } from "./Rules";
import { sectionIn, sectionsOf, type SectionId, type Shared } from "./sections";

const PAGES = { general: General, context: Context, rules: Rules };

/** All that is set of a workspace, a section at a time. */
export default function WorkspaceDialog({ open, workspaceId, shared }: { open: boolean; workspaceId: string; shared: Shared }) {
  const workspace = useWorkspaces((state) => state.list.find((row) => row.id === workspaceId));
  // Deleted from here, it is still seen as it goes.
  const [seen, setSeen] = useState(workspace);
  if (workspace && workspace !== seen) setSeen(workspace);
  const home = seen?.home ?? false;
  const section = useSettings((state) => sectionIn(home, state.section));
  const asking = useEdit((state) => state.asking !== null);
  const Section = section in shared ? shared[section as keyof Shared].Part : PAGES[section as keyof typeof PAGES];

  useEffect(() => holdSettings(() => !leaving(closeSettings)), []);
  useEffect(() => {
    if (!open) return;
    return () => {
      // Still the same settings: React ran this to try it, and what a reload kept stays.
      if (!overIs("workspace") || useWorkspaces.getState().activeId !== workspaceId) type(null);
      // What opened them may be gone, as the palette is. Once what is under them can have the keys again.
      requestAnimationFrame(() => settingsOpen() || (document.activeElement === document.body && keysBeforeSettings()?.focus({ preventScroll: true })));
    };
  }, [open, workspaceId]);

  return (
    <Dialog
      open={open}
      label="Workspace settings"
      width={860}
      tall={620}
      steady
      head={<DialogTitle>{seen?.name}</DialogTitle>}
      foot={null}
      onLeave={(escape) => (escape ? goBack() : void leaving(closeSettings))}
      asks={{ on: asking, question: "Discard changes?", onStay: stay, onDiscard: discard }}
      goesOn={settingsOpen}
    >
      <div className="flex min-h-0 flex-1 max-[680px]:flex-col">
        <Sections home={home} at={section} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Suspense>
            <Section key={section} workspaceId={workspaceId} />
          </Suspense>
        </div>
      </div>
    </Dialog>
  );
}

/** At its left, or over the open one where there is little room. */
function Sections({ home, at }: { home: boolean; at: SectionId }) {
  return (
    <nav aria-label="Workspace settings" className="flex w-47 flex-none flex-col gap-px overflow-auto pt-3 pr-1 pb-5 pl-3.5 [scrollbar-width:none] max-[680px]:w-full max-[680px]:flex-row max-[680px]:gap-1 max-[680px]:px-3.5 max-[680px]:pb-1">
      {sectionsOf(home).map(({ id, name, icon }) => (
        <Row key={id} lead={<Icon name={icon} />} name={name} current={id === at} className="max-[680px]:w-auto max-[680px]:flex-none max-[680px]:px-2 max-[680px]:[&>span:last-child]:hidden" onClick={() => goToSection(id)} />
      ))}
    </nav>
  );
}
