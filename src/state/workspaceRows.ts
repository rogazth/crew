import type { WorkspaceIcon } from "../lib/protocol";
import type { Workspace } from "../lib/types";
import type { WorkspaceLook, WorkspaceRow } from "../lib/workspaceRows";
import { useWorkspacePlaces } from "./workspacePlaces";
import { useWorkspaces } from "./workspaces";

const lookOf = ({ id, name, home = false }: Workspace, icon: WorkspaceIcon | undefined): WorkspaceLook => ({ id, name, home, image: icon?.image ?? null, photo: icon?.choice === "upload" });

/** What a workspace is drawn with; null for one that is gone. */
export function useWorkspaceLook(id: string): WorkspaceLook | null {
  const workspace = useWorkspaces((state) => state.list.find((one) => one.id === id));
  const icon = useWorkspaces((state) => state.icons[id]);
  return workspace ? lookOf(workspace, icon) : null;
}

/** Every workspace, as the sidebar orders them: what one is chosen from (kit/WorkspacePicker). */
export function useWorkspaceRows(): WorkspaceRow[] {
  const list = useWorkspaces((state) => state.list);
  const icons = useWorkspaces((state) => state.icons);
  const places = useWorkspacePlaces();
  return list.map((workspace) => ({ ...lookOf(workspace, icons[workspace.id]), place: places[workspace.id] }));
}
