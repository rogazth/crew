import { Icon } from "../kit/Icon";
import { lettersFor } from "../kit/initials";
import { Tile } from "../kit/Tile";
import type { Workspace } from "../lib/types";
import { useWorkspaces } from "../state/workspaces";

/** A workspace's picture: its image, a house for Home, or its initials. */
export function WorkspaceTile({ workspace, size }: { workspace: Workspace; size: number }) {
  const icon = useWorkspaces((state) => state.icons[workspace.id]);
  return (
    <Tile size={size} image={icon?.image} fill={icon?.choice === "upload"}>
      {workspace.home ? <Icon name="home" size={Math.round(size * 0.6)} /> : lettersFor(workspace.name, size)}
    </Tile>
  );
}
