import type { Workspace } from "../lib/types";
import { CrewGlyph } from "./CrewGlyph";
import { workspaceMark } from "../lib/workspaces";
import { useWorkspaceFace } from "./workspaceProfile";

const SIZES = {
  /** A mark beside a name the rail already shows. */
  sm: "size-5 rounded-[5px] text-[8px]",
  md: "size-8 rounded-lg text-[11px] tracking-wide",
  /** Heading the workspace's settings. */
  lg: "size-12 rounded-[15px] text-[16px] tracking-wide",
};

const GLYPHS = { sm: "size-4", md: "size-6", lg: "size-10" };

/**
 * The workspace's tile, as the rail draws it: Home's glyph, else its face when
 * it has one, else its initials. `current` is the rail's one on screen, on
 * ink; the others are round, on a fill, as the rail draws them at rest.
 */
export function WorkspaceTile({ workspace, size = "md", current = true }: { workspace: Workspace; size?: keyof typeof SIZES; current?: boolean }) {
  const faceUrl = useWorkspaceFace(workspace);
  if (workspace.home) {
    return (
      <span aria-hidden className={`grid shrink-0 place-items-center ${SIZES[size]}`}>
        <CrewGlyph className={GLYPHS[size]} />
      </span>
    );
  }
  const look = current ? (faceUrl ? "" : "bg-accent text-inverse") : `rounded-full! ${faceUrl ? "" : "bg-fill text-text"}`;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center overflow-hidden font-semibold ${SIZES[size]} ${look}`}>
      {faceUrl ? <img src={faceUrl} alt="" draggable={false} className="size-full object-contain" /> : workspaceMark(workspace.name)}
    </span>
  );
}
