import { ALL_WORKSPACES, type WorkspaceRow } from "../lib/workspaceRows";
import { Icon } from "./Icon";
import { Lead } from "./Menu";
import { WorkspaceTile } from "./WorkspaceTile";

type WorkspaceLineProps = {
  /** None: every one of them. */
  workspace: WorkspaceRow | null;
  /** What it is called there, when that is not its name. */
  name?: string;
  size?: number;
};

/** What a line where a workspace is chosen says: its picture, its name, and where it is when another has that name. */
export function WorkspaceLine({ workspace, name, size = 20 }: WorkspaceLineProps) {
  const place = workspace?.place;
  return (
    <>
      <Lead>{workspace ? <WorkspaceTile workspace={workspace} size={size} /> : <Icon name="workspace" size={15} />}</Lead>
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="truncate">{name ?? workspace?.name ?? ALL_WORKSPACES}</span>
        {place && <span className="max-w-24 flex-none truncate text-label text-t3">{place}</span>}
      </span>
    </>
  );
}
