import { FolderArt } from "../../../kit/FolderArt";
import { Icon } from "../../../kit/Icon";
import { WherePicker, type Where } from "../../../kit/WherePicker";
import { envOfSession } from "../../../lib/client/registry";
import { folderName } from "../../../lib/newSession";
import { placeNew } from "../../../state/newSessions";
import { useSessions } from "../../../state/sessions";
import { useTreesOf } from "../../../state/worktrees";
import { NewWorktree } from "./NewWorktree";
import { RemoveWorktree } from "./RemoveWorktree";

/** The workspace's own folder has no path of a worktree. */
const MAIN: Where = { id: "", icon: "folder", art: <FolderArt size={17} />, name: "Main folder" };

/** The folder a chat works in, once there can be more than one. While it is `fresh` it can be another; later it is said only when it is a worktree. */
export function FolderChip({ sessionId, fresh }: { sessionId: string; fresh: boolean }) {
  const env = envOfSession(sessionId);
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const worktree = useSessions((state) => state.rows[sessionId]?.worktree ?? null);
  const trees = useTreesOf(workspaceId, env);
  const name = worktree && (trees?.find(({ path }) => path === worktree)?.name ?? folderName(worktree));
  if (!fresh || !trees)
    return (
      name && (
        <span title={worktree} className="flex h-7 min-w-0 items-center gap-[7px] px-2 text-t2">
          <Icon name="worktree" size={15} />
          <span className="truncate">{name}</span>
        </span>
      )
    );

  const places = [MAIN, ...trees.map(({ path, name }): Where => ({ id: path, icon: "worktree", name }))];
  // One made since they were read.
  if (worktree && !trees.some(({ path }) => path === worktree)) places.push({ id: worktree, icon: "worktree", name: name! });
  return (
    <WherePicker
      label="Folder"
      now={worktree ?? MAIN.id}
      all={places}
      onPick={(path) => void placeNew(sessionId, { envId: env, worktree: path || null })}
      more={[
        { icon: "plus", name: "New worktree", ask: (pick) => <NewWorktree workspaceId={workspaceId} env={env} onMade={pick} /> },
        ...(trees.length > 0 ? [{ icon: "delete" as const, name: "Remove worktree", bad: true, ask: (_: unknown, close: () => void) => <RemoveWorktree workspaceId={workspaceId} env={env} trees={trees} onDone={close} /> }] : []),
      ]}
    />
  );
}
