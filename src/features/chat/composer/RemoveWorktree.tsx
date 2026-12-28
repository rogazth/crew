import { useEffect, useState } from "react";
import { Glide } from "../../../kit/Glide";
import { Icon } from "../../../kit/Icon";
import { MenuHead, MenuItem } from "../../../kit/Menu";
import { LIST } from "../../../kit/popup";
import { RemoveQuestion } from "../../../kit/RemoveQuestion";
import { useMedia } from "../../../kit/useMedia";
import { failureText } from "../../../lib/failure";
import { PHONE } from "../../../lib/media";
import { lostWith, type Tree } from "../../../lib/newSession";
import { isSubagent } from "../../../state/arrange";
import { canMove, leaveTree } from "../../../state/newSessions";
import { useSessions } from "../../../state/sessions";
import { readTrees, removeTree, treeNow } from "../../../state/worktrees";

type RemoveWorktreeProps = { workspaceId: string; env: string; trees: readonly Tree[]; onDone: () => void };

/** Which worktree goes, when there are several, and the question before it does. */
export function RemoveWorktree({ workspaceId, env, trees, onDone }: RemoveWorktreeProps) {
  const [picked, setPicked] = useState(trees.length === 1 ? trees[0]!.path : null);
  const [last, setLast] = useState<Tree | undefined>();
  const tree = trees.find(({ path }) => path === picked) ?? last;
  // What is unsaved in them changes with nobody saying so.
  useEffect(() => void readTrees(workspaceId, env), [workspaceId, env]);

  // A drawer has it at its head.
  const phone = useMedia(PHONE);

  if (tree) return <Ask key={tree.path} workspaceId={workspaceId} env={env} tree={tree} onHold={setLast} onDone={onDone} />;
  return (
    <div className={LIST}>
      <Glide />
      {!phone && <MenuHead>Remove worktree</MenuHead>}
      {trees.map(({ path, name }) => (
        <MenuItem key={path} picture={<Icon name="worktree" size={15} />} closeOnClick={false} onClick={() => setPicked(path)}>
          {name}
        </MenuItem>
      ))}
    </div>
  );
}

type AskProps = { workspaceId: string; env: string; tree: Tree; /** It is on its way out: the list drops it before the card closes. */ onHold: (tree: Tree) => void; onDone: () => void };

function Ask({ workspaceId, env, tree, onHold, onDone }: AskProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const rows = useSessions((state) => state.rows);
  const chats = Object.values(rows).filter((row) => row.worktree === tree.path && !canMove(row) && !isSubagent(row)).length;

  const remove = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      await readTrees(workspaceId, env);
      const now = treeNow(workspaceId, env, tree.path);
      if (now && (now.dirty > tree.dirty || (now.locked && !tree.locked))) setProblem("It changed a moment ago");
      else {
        onHold(tree);
        if (now) {
          await leaveTree(env, tree.path);
          await removeTree(workspaceId, env, tree.path, now.dirty > 0 || now.locked);
        }
        return onDone();
      }
    } catch (failure) {
      setProblem(failureText(failure));
    }
    setBusy(false);
  };

  return <RemoveQuestion of={tree.name} verb="Remove" fact={lostWith(tree, chats)} problem={problem} busy={busy} onRemove={() => void remove()} />;
}
