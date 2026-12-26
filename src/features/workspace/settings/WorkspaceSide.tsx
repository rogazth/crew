import type { ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { Row } from "../../../kit/Row";
import { closeSettings, useSettings } from "../../../state/settings";
import { activeWorkspace, useWorkspaces } from "../../../state/workspaces";
import { goToSection, leaving } from "./edit";
import { sectionIn, sectionsOf } from "./sections";

/** The way out: back to exactly where the person was. */
export function WorkspaceBack({ picture, className = "" }: { picture?: ReactNode; className?: string }) {
  const name = useWorkspaces((state) => activeWorkspace(state)?.name ?? "");
  return (
    <button
      type="button"
      aria-label={`Back to ${name}`}
      className={`no-drag group flex h-7 max-w-full min-w-0 items-center gap-2 rounded-r2 px-1.5 text-head font-medium text-t1 transition-colors duration-120 hover:bg-hover ${className}`}
      onClick={() => void leaving(closeSettings)}
    >
      <span className="grid w-4 flex-none place-items-center text-quiet group-hover:text-t1">
        <Icon name="back" />
      </span>
      {picture}
      <span className="min-w-0 truncate">{name}</span>
    </button>
  );
}

/** What the sidebar has while the settings of the workspace are open: the way back to it, and their sections. */
export function WorkspaceSide({ picture }: { picture: ReactNode }) {
  const home = useWorkspaces((state) => activeWorkspace(state)?.home ?? false);
  const at = useSettings((state) => sectionIn(home, state.section));
  return (
    <>
      <div className="win-head" />
      <WorkspaceBack picture={picture} className="mb-3 self-start" />
      <nav aria-label="Workspace settings">
        {sectionsOf(home).map(({ id, name, icon }) => (
          <Row key={id} lead={<Icon name={icon} />} name={name} current={id === at} onClick={() => goToSection(id)} />
        ))}
      </nav>
    </>
  );
}
