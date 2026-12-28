import type { WorkspaceLook } from "../lib/workspaceRows";
import { Icon } from "./Icon";
import { lettersFor } from "./initials";
import { Tile } from "./Tile";

/** A workspace's picture, everywhere: its image, a house for Home, or its initials. */
export function WorkspaceTile({ workspace: { name, home, image, photo }, size }: { workspace: WorkspaceLook; size: number }) {
  return (
    <Tile size={size} image={image} fill={photo}>
      {home ? <Icon name="home" size={Math.round(size * 0.6)} /> : lettersFor(name, size)}
    </Tile>
  );
}
