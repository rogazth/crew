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
  return <FaceTile name={workspace.name} image={faceUrl} size={size} current={current} />;
}

/** The tile with a given image, kept as the workspace's icon or not yet; its initials with none. */
export function FaceTile({ name, image, size = "md", current = true }: { name: string; image: string | null; size?: keyof typeof SIZES; current?: boolean }) {
  const look = current ? (image ? "" : "bg-accent text-inverse") : `rounded-full! ${image ? "" : "bg-fill text-text"}`;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center overflow-hidden font-semibold ${SIZES[size]} ${look}`}>
      {image ? <img src={image} alt="" draggable={false} className="size-full object-contain" /> : workspaceMark(name)}
    </span>
  );
}
