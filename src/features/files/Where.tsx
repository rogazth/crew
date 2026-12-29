import { WherePicker } from "../../kit/WherePicker";
import { mainFolder, pickRoot, useRootChoices, type FileRoot } from "../../state/fileRoots";
import { machineIcon } from "../../state/machines";

/** Whose files these are: the machine, and the folder on it. Each is there only when there is another to pick. */
export function Where({ workspaceId, root }: { workspaceId: string; root: FileRoot }) {
  const { machines, folders } = useRootChoices(workspaceId, root);
  if (machines.length < 2 && folders.length < 2) return null;
  return (
    <div data-where className="flex min-w-0 max-w-full">
      {machines.length > 1 && (
        <WherePicker
          chevron
          label="Machine"
          now={root.envId}
          all={machines.map(({ id, name, off }) => ({ id, icon: machineIcon(id), name, off: off ?? null }))}
          onPick={(envId) => pickRoot(workspaceId, { envId, path: mainFolder(workspaceId, envId) })}
        />
      )}
      {folders.length > 1 && (
        <WherePicker
          chevron
          label="Folder"
          now={root.path}
          all={folders.map(({ id, name }, at) => ({ id, icon: at === 0 ? "folder" : "worktree", name }))}
          onPick={(path) => pickRoot(workspaceId, { envId: root.envId, path })}
        />
      )}
    </div>
  );
}
